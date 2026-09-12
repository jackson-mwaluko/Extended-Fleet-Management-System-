import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { accessibleCompanyIds, canAccessCompany } from '../../utils/companyScope.js';
import { dueStatus, isDue, rollForward } from '../../services/workshop/maintenance.service.js';

async function scope(req) {
  const ids = await accessibleCompanyIds(req.user);
  return ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
}

// Attach live due-status to plans, given each vehicle's current odometer.
async function withStatus(plans) {
  const vehicleIds = [...new Set(plans.map((p) => p.vehicleId))];
  const vehicles = vehicleIds.length ? await prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, currentOdometer: true, registrationNumber: true } }) : [];
  const byId = Object.fromEntries(vehicles.map((v) => [v.id, v]));
  return plans.map((p) => {
    const v = byId[p.vehicleId];
    const status = dueStatus(p, { odometer: v?.currentOdometer != null ? Number(v.currentOdometer) : null });
    return { ...p, vehicle: v ? { id: v.id, registrationNumber: v.registrationNumber, currentOdometer: v.currentOdometer } : null, due: status };
  });
}

// GET /workshop/maintenance/plans
export const listPlans = asyncHandler(async (req, res) => {
  const where = await scope(req);
  if (req.query.vehicleId) where.vehicleId = req.query.vehicleId;
  const plans = await prisma.maintenancePlan.findMany({ where: { ...where, isActive: true }, orderBy: { createdAt: 'desc' }, take: 500 });
  res.json({ success: true, data: await withStatus(plans) });
});

// POST /workshop/maintenance/plans
export const createPlan = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  if (!companyId) throw ApiError.badRequest('companyId is required');
  if (!(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('No access to this company');
  const { vehicleId, taskName } = req.body;
  if (!vehicleId || !taskName) throw ApiError.badRequest('vehicleId and taskName are required');
  if (!req.body.intervalKm && !req.body.intervalDays) throw ApiError.badRequest('Set an interval in km and/or days');
  const plan = await prisma.maintenancePlan.create({ data: {
    companyId, vehicleId, taskName, taskType: req.body.taskType || 'OTHER',
    intervalKm: req.body.intervalKm ? Number(req.body.intervalKm) : null, intervalDays: req.body.intervalDays ? Number(req.body.intervalDays) : null,
    lastServiceKm: req.body.lastServiceKm != null ? Number(req.body.lastServiceKm) : null, lastServiceDate: req.body.lastServiceDate ? new Date(req.body.lastServiceDate) : null,
    leadKm: req.body.leadKm ? Number(req.body.leadKm) : null, leadDays: req.body.leadDays ? Number(req.body.leadDays) : null, notes: req.body.notes || null, createdById: req.user.id,
  } });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'MaintenancePlan', entityId: plan.id, metadata: { vehicleId, taskName }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: plan });
});

// GET /workshop/maintenance/due — plans currently DUE or OVERDUE.
export const listDue = asyncHandler(async (req, res) => {
  const where = await scope(req);
  const plans = await prisma.maintenancePlan.findMany({ where: { ...where, isActive: true }, take: 1000 });
  const enriched = (await withStatus(plans)).filter((p) => isDue(p.due.status));
  res.json({ success: true, data: enriched });
});

// POST /workshop/maintenance/run — auto-raise a WorkshopJob for each due plan
// that doesn't already have an open one (idempotent, spec §13).
export const runDueScan = asyncHandler(async (req, res) => {
  const where = await scope(req);
  const plans = await prisma.maintenancePlan.findMany({ where: { ...where, isActive: true }, take: 1000 });
  const due = (await withStatus(plans)).filter((p) => isDue(p.due.status));
  let raised = 0;
  for (const p of due) {
    const open = await prisma.workshopJob.findFirst({ where: { maintenancePlanId: p.id, status: { not: 'RELEASED' } } });
    if (open) continue;
    const year = new Date().getFullYear();
    const last = await prisma.workshopJob.findFirst({ where: { jobNumber: { startsWith: `WJ-${year}-` } }, orderBy: { jobNumber: 'desc' }, select: { jobNumber: true } });
    const n = last?.jobNumber ? (parseInt(last.jobNumber.split('-').pop(), 10) || 0) + 1 : 1;
    const jobNumber = `WJ-${year}-${String(n).padStart(6, '0')}`;
    await prisma.workshopJob.create({ data: { companyId: p.companyId, vehicleId: p.vehicleId, jobNumber, maintenancePlanId: p.id, description: `Scheduled maintenance: ${p.taskName} (${p.due.reasons.join('; ')})`, status: 'REPORTED' } });
    raised++;
  }
  await logActivity({ userId: req.user.id, action: 'MAINTENANCE_SCAN', entity: 'MaintenancePlan', entityId: null, metadata: { due: due.length, raised }, ipAddress: req.ip });
  res.json({ success: true, data: { due: due.length, raised } });
});

// POST /workshop/maintenance/plans/:id/complete — roll the plan forward.
export const completePlan = asyncHandler(async (req, res) => {
  const plan = await prisma.maintenancePlan.findUnique({ where: { id: req.params.id } });
  if (!plan) throw ApiError.notFound('Plan not found');
  if (!(await canAccessCompany(req.user, plan.companyId))) throw ApiError.forbidden('No access to this company');
  const odometer = req.body.odometer != null ? Number(req.body.odometer) : (await prisma.vehicle.findUnique({ where: { id: plan.vehicleId }, select: { currentOdometer: true } }))?.currentOdometer;
  const updated = await prisma.maintenancePlan.update({ where: { id: plan.id }, data: rollForward(plan, { odometer: odometer != null ? Number(odometer) : null, date: new Date() }) });
  await logActivity({ userId: req.user.id, action: 'MAINTENANCE_COMPLETE', entity: 'MaintenancePlan', entityId: plan.id, metadata: {}, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});
