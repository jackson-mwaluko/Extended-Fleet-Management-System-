import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { accessibleCompanyIds, canAccessCompany } from '../../utils/companyScope.js';
import { dueStatus, isDue, rollForward } from '../../services/workshop/maintenance.service.js';
import { raisePlanJobOnce } from '../../services/workshop/intake.service.js';

async function scope(req) {
  const ids = await accessibleCompanyIds(req.user);
  return ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
}

// Attach live due-status to plans, given each vehicle's current odometer.
async function withStatus(plans) {
  const vehicleIds = [...new Set(plans.map((p) => p.vehicleId))];
  const vehicles = vehicleIds.length ? await prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, currentOdometer: true, engineHours: true, engineHoursAt: true, registrationNumber: true } }) : [];
  const byId = Object.fromEntries(vehicles.map((v) => [v.id, v]));
  return plans.map((p) => {
    const v = byId[p.vehicleId];
    const status = dueStatus(p, { odometer: v?.currentOdometer != null ? Number(v.currentOdometer) : null, engineHours: v?.engineHours != null ? Number(v.engineHours) : null });
    return { ...p, vehicle: v ? { id: v.id, registrationNumber: v.registrationNumber, currentOdometer: v.currentOdometer, engineHours: v.engineHours, engineHoursAt: v.engineHoursAt } : null, due: status };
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
  if (!req.body.intervalKm && !req.body.intervalDays && !req.body.intervalHours) throw ApiError.badRequest('Set an interval in km, days and/or engine hours');
  const plan = await prisma.maintenancePlan.create({ data: {
    companyId, vehicleId, taskName, taskType: req.body.taskType || 'OTHER',
    intervalKm: req.body.intervalKm ? Number(req.body.intervalKm) : null, intervalDays: req.body.intervalDays ? Number(req.body.intervalDays) : null,
    lastServiceKm: req.body.lastServiceKm != null ? Number(req.body.lastServiceKm) : null, lastServiceDate: req.body.lastServiceDate ? new Date(req.body.lastServiceDate) : null,
    leadKm: req.body.leadKm ? Number(req.body.leadKm) : null, leadDays: req.body.leadDays ? Number(req.body.leadDays) : null, notes: req.body.notes || null, createdById: req.user.id,
    intervalHours: req.body.intervalHours ? Number(req.body.intervalHours) : null, lastServiceHours: req.body.lastServiceHours != null && req.body.lastServiceHours !== '' ? Number(req.body.lastServiceHours) : null,
    leadHours: req.body.leadHours ? Number(req.body.leadHours) : null,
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
    if (await raisePlanJobOnce(p, `Scheduled maintenance: ${p.taskName} (${p.due.reasons.join('; ')})`)) raised++;
  }
  await logActivity({ userId: req.user.id, action: 'MAINTENANCE_SCAN', entity: 'MaintenancePlan', entityId: null, metadata: { due: due.length, raised }, ipAddress: req.ip });
  res.json({ success: true, data: { due: due.length, raised } });
});

// POST /workshop/maintenance/plans/:id/complete — roll the plan forward.
export const completePlan = asyncHandler(async (req, res) => {
  const plan = await prisma.maintenancePlan.findUnique({ where: { id: req.params.id } });
  if (!plan) throw ApiError.notFound('Plan not found');
  if (!(await canAccessCompany(req.user, plan.companyId))) throw ApiError.forbidden('No access to this company');
  const vehicle = await prisma.vehicle.findUnique({ where: { id: plan.vehicleId }, select: { currentOdometer: true, engineHours: true } });
  const odometer = req.body.odometer != null ? Number(req.body.odometer) : vehicle?.currentOdometer;
  const engineHours = req.body.engineHours != null && req.body.engineHours !== '' ? Number(req.body.engineHours) : vehicle?.engineHours;
  const updated = await prisma.maintenancePlan.update({ where: { id: plan.id }, data: rollForward(plan, { odometer: odometer != null ? Number(odometer) : null, engineHours: engineHours != null ? Number(engineHours) : null, date: new Date() }) });
  await logActivity({ userId: req.user.id, action: 'MAINTENANCE_COMPLETE', entity: 'MaintenancePlan', entityId: plan.id, metadata: {}, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// PATCH /workshop/vehicles/:vehicleId/meters { odometer?, engineHours? } — record a meter reading.
// A reading may not go backwards (a meter replaced is recorded with a note in the job card).
export const recordMeters = asyncHandler(async (req, res) => {
  const v = await prisma.vehicle.findUnique({ where: { id: req.params.vehicleId }, select: { id: true, companyId: true, currentOdometer: true, engineHours: true } });
  if (!v) throw ApiError.notFound('Truck not found');
  if (!(await canAccessCompany(req.user, v.companyId))) throw ApiError.forbidden('No access to this company');
  const data = {};
  const num = (x) => (x == null || x === '' ? null : Number(x));
  const odo = num(req.body.odometer); const hrs = num(req.body.engineHours);
  if (odo != null) {
    if (!Number.isFinite(odo) || odo < 0) throw ApiError.badRequest('The odometer reading must be a positive number');
    if (v.currentOdometer != null && odo < Number(v.currentOdometer)) throw ApiError.badRequest(`The odometer cannot go below its last reading (${Number(v.currentOdometer)} km)`);
    data.currentOdometer = odo;
  }
  if (hrs != null) {
    if (!Number.isFinite(hrs) || hrs < 0) throw ApiError.badRequest('The hour meter reading must be a positive number');
    if (v.engineHours != null && hrs < Number(v.engineHours)) throw ApiError.badRequest(`The hour meter cannot go below its last reading (${Number(v.engineHours)} h)`);
    data.engineHours = hrs; data.engineHoursAt = new Date();
  }
  if (!Object.keys(data).length) throw ApiError.badRequest('Enter a reading');
  const updated = await prisma.vehicle.update({ where: { id: v.id }, data, select: { id: true, currentOdometer: true, engineHours: true, engineHoursAt: true } });
  await logActivity({ userId: req.user.id, action: 'VEHICLE_METERS', entity: 'Vehicle', entityId: v.id, metadata: data, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});
