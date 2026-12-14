// Workshop & Stores phase 4: requests from SHEQ and Compliance, workshop fuel,
// reports and the maintenance budget.
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { canAccessCompany, accessibleCompanyIds } from '../../utils/companyScope.js';
import { logActivity } from '../../utils/activity.js';
import {
  sheqWorkshopRequest, jobsForSources, complianceWorkshopRequest, recordWorkshopFuel, removeWorkshopFuel, SHEQ_SOURCES,
} from '../../services/workshop/integrations.service.js';
import { workshopReports, getBudget, saveBudget } from '../../services/workshop/reports.service.js';

const BUDGET_EDITORS = ['SUPER_ADMIN', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER', 'FINANCE_MANAGER'];

async function guard(user, companyId) {
  if (!companyId || !(await canAccessCompany(user, companyId))) throw ApiError.forbidden('No access to this company');
}
const companyOf = (req) => req.query.companyId || req.body?.companyId || req.actingCompanyId || req.user.companyId;

async function sourceCompany(kind, id) {
  const k = String(kind || '').toUpperCase();
  const row = k === 'NCR' ? await prisma.sheqQualityNcr.findUnique({ where: { id }, select: { companyId: true } })
    : k === 'CORRECTIVE_ACTION' ? await prisma.correctiveAction.findUnique({ where: { id }, select: { companyId: true } })
      : k === 'INSPECTION_FINDING' ? await prisma.inspectionFinding.findUnique({ where: { id }, select: { inspection: { select: { companyId: true } } } }).then((f) => (f ? { companyId: f.inspection.companyId } : null))
        : null;
  if (!row) throw ApiError.notFound('Record not found');
  return row.companyId;
}

// POST /workshop/sheq-requests { kind: NCR|CORRECTIVE_ACTION|INSPECTION_FINDING, id, vehicleId?, operationalImpact?, safetyCritical? }
export const sheqRequest = asyncHandler(async (req, res) => {
  const { kind, id } = req.body || {};
  if (!id) throw ApiError.badRequest('Which record?');
  await guard(req.user, await sourceCompany(kind, id));
  const out = await sheqWorkshopRequest(kind, id, req.body, req.user);
  await logActivity({ userId: req.user.id, action: 'WORKSHOP_FROM_SHEQ', entity: 'WorkshopJob', entityId: out.job.id, metadata: { kind, id, created: out.created } }).catch(() => null);
  res.status(out.created ? 201 : 200).json({ success: true, data: out });
});

// GET /workshop/sheq-requests/links?kind=NCR&refs=NCR-1,NCR-2 → which records already have a job card.
export const sheqLinks = asyncHandler(async (req, res) => {
  const source = SHEQ_SOURCES[String(req.query.kind || '').toUpperCase()];
  if (!source) throw ApiError.badRequest('kind is NCR, CORRECTIVE_ACTION or INSPECTION_FINDING');
  // Without a company, look across every company the user can open.
  let scope = null;
  if (req.query.companyId) { await guard(req.user, req.query.companyId); scope = req.query.companyId; }
  else { const ids = await accessibleCompanyIds(req.user); scope = ids === 'ALL' ? null : { in: ids.length ? ids : ['__none__'] }; }
  const refs = String(req.query.refs || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 500);
  res.json({ success: true, data: await jobsForSources(scope, source, refs) });
});

// POST /workshop/compliance-requests { vehicleId, defect, documentId?, patrolId?, blocksTrip? }
export const complianceRequest = asyncHandler(async (req, res) => {
  const v = req.body?.vehicleId ? await prisma.vehicle.findUnique({ where: { id: req.body.vehicleId }, select: { companyId: true } }) : null;
  if (!v) throw ApiError.badRequest('Choose the truck');
  await guard(req.user, v.companyId);
  const out = await complianceWorkshopRequest(req.body, req.user);
  await logActivity({ userId: req.user.id, action: 'WORKSHOP_FROM_COMPLIANCE', entity: 'WorkshopJob', entityId: out.job.id, metadata: { created: out.created } }).catch(() => null);
  res.status(out.created ? 201 : 200).json({ success: true, data: out });
});

async function loadJob(req) {
  const job = await prisma.workshopJob.findUnique({ where: { id: req.params.id } });
  if (!job) throw ApiError.notFound('Job not found');
  await guard(req.user, job.companyId);
  return job;
}

// POST /workshop/jobs/:id/fuel { litres, pricePerLitre, odometer?, stationName?, paymentMethod? }
export const addFuel = asyncHandler(async (req, res) => {
  const job = await loadJob(req);
  const row = await recordWorkshopFuel(job, req.body, req.user);
  await logActivity({ userId: req.user.id, action: 'WORKSHOP_FUEL', entity: 'WorkshopJob', entityId: job.id, metadata: { fuelId: row.id, litres: Number(row.litres) } }).catch(() => null);
  res.status(201).json({ success: true, data: row });
});
export const removeFuel = asyncHandler(async (req, res) => {
  const job = await loadJob(req);
  await removeWorkshopFuel(job, req.params.fuelId);
  res.json({ success: true });
});

// GET /workshop/reports?companyId&from&to
export const reports = asyncHandler(async (req, res) => {
  const companyId = companyOf(req);
  await guard(req.user, companyId);
  res.json({ success: true, data: await workshopReports(companyId, { from: req.query.from || null, to: req.query.to || null }) });
});

// GET/PUT /workshop/settings/budget
export const getBudgetHandler = asyncHandler(async (req, res) => {
  const companyId = companyOf(req);
  await guard(req.user, companyId);
  res.json({ success: true, data: { budget: await getBudget(companyId), canEdit: BUDGET_EDITORS.includes(req.user.role) } });
});
export const putBudgetHandler = asyncHandler(async (req, res) => {
  if (!BUDGET_EDITORS.includes(req.user.role)) throw ApiError.forbidden('Only the Workshop Manager or Finance can set the maintenance budget');
  const companyId = companyOf(req);
  await guard(req.user, companyId);
  const value = await saveBudget(companyId, req.body, req.user);
  await logActivity({ userId: req.user.id, action: 'WORKSHOP_BUDGET', entity: 'Setting', entityId: `workshop.budget.${companyId}`, metadata: { monthly: value.monthly } }).catch(() => null);
  res.json({ success: true, data: value });
});
