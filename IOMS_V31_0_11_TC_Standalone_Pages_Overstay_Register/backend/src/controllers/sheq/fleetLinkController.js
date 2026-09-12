import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { accessibleCompanyIds, canAccessCompany } from '../../utils/companyScope.js';
import { nextReportNumber, slaTargets } from '../../services/sheq/report.service.js';
import { buildFleetReportPayload, dedupeWhere, FLEET_SOURCES } from '../../services/sheq/fleetLink.service.js';
import { createWorkshopJob } from '../../services/workshop/intake.service.js';
import { enrichReportsWithFleetContext } from '../../services/sheq/reportFleetContext.service.js';

async function scopeWhere(req) {
  const ids = await accessibleCompanyIds(req.user);
  return ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
}

// Escalate a Fleet record to a SHEQ ServiceReport — idempotent: a second call
// returns the SAME report (spec §29: no duplicate incident records).
async function escalate(req, res, sourceType, loader) {
  const source = await loader(req.params.id);
  if (!source) throw ApiError.notFound('Fleet record not found');
  if (!(await canAccessCompany(req.user, source.companyId))) throw ApiError.forbidden('No access to this company');

  const existing = await prisma.serviceReport.findFirst({ where: dedupeWhere(sourceType, source.id) });
  if (existing) return res.json({ success: true, data: existing, created: false });

  const payload = buildFleetReportPayload({ sourceType, source, actorId: req.user.id });
  const { slaAckBy, slaResolveBy } = slaTargets(payload.severity);
  const report = await prisma.serviceReport.create({ data: {
    ...payload, reportNumber: await nextReportNumber(), status: 'SUBMITTED', urgency: 'HIGH', slaAckBy, slaResolveBy,
  } });
  await prisma.serviceReportStatusHistory.create({ data: { reportId: report.id, toStatus: 'SUBMITTED', byUserId: req.user.id, reason: `Linked from ${sourceType} ${source.id}` } });

  // Workshop-pending items get a WorkshopLink so the future Workshop module
  // attaches a job card instead of recreating the report (§30).
  if (payload.workshopPending) {
    await prisma.workshopLink.upsert({
      where: { reportId: report.id },
      update: {},
      create: { companyId: report.companyId, reportId: report.id, vehicleId: payload.relatedVehicleId, status: 'PENDING', createdById: req.user.id },
    }).catch(() => {});
  }
  await logActivity({ userId: req.user.id, action: 'LINK_FROM_FLEET', entity: 'ServiceReport', entityId: report.id, metadata: { sourceType, sourceId: source.id }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: report, created: true });
}

// POST /sheq/from-fleet/emergency/:id
export const fromEmergency = asyncHandler((req, res) => escalate(req, res, 'EMERGENCY_REPORT', (id) => prisma.emergencyReport.findUnique({ where: { id } })));
// POST /sheq/from-fleet/vehicle-issue/:id
export const fromVehicleIssue = asyncHandler((req, res) => escalate(req, res, 'VEHICLE_ISSUE', (id) => prisma.vehicleIssue.findUnique({ where: { id } })));

// GET /sheq/workshop-pending — reports awaiting Workshop-module linkage.
export const listWorkshopPending = asyncHandler(async (req, res) => {
  const scope = await scopeWhere(req);
  const links = await prisma.workshopLink.findMany({ where: { ...scope, status: 'PENDING' }, orderBy: { createdAt: 'desc' }, take: 300 });
  const reportIds = links.map((l) => l.reportId);
  const reports = reportIds.length ? await prisma.serviceReport.findMany({ where: { id: { in: reportIds } }, select: { id: true, reportNumber: true, serviceArea: true, severity: true, status: true, categoryLabel: true, categoryCode: true, description: true, relatedVehicleId: true, relatedDriverId: true, relatedTripId: true, createdAt: true } }) : [];
  const enriched = await enrichReportsWithFleetContext(reports);
  const byId = Object.fromEntries(enriched.map((r) => [r.id, r]));
  res.json({ success: true, data: links.map((l) => ({ ...l, report: byId[l.reportId] || null })) });
});

// POST /sheq/reports/:id/workshop-link { jobCardRef } — the Workshop module
// attaches a job card; the original report is preserved and just linked (§30).
export const attachWorkshopJob = asyncHandler(async (req, res) => {
  const report = await prisma.serviceReport.findUnique({ where: { id: req.params.id } });
  if (!report) throw ApiError.notFound('Report not found');
  if (!(await canAccessCompany(req.user, report.companyId))) throw ApiError.forbidden('No access to this company');
  if (!req.body.jobCardRef) throw ApiError.badRequest('jobCardRef is required');
  const link = await prisma.workshopLink.upsert({
    where: { reportId: report.id },
    update: { status: 'LINKED', jobCardRef: req.body.jobCardRef, linkedById: req.user.id, linkedAt: new Date() },
    create: { companyId: report.companyId, reportId: report.id, vehicleId: report.relatedVehicleId, status: 'LINKED', jobCardRef: req.body.jobCardRef, linkedById: req.user.id, linkedAt: new Date(), createdById: req.user.id },
  });
  await prisma.serviceReport.update({ where: { id: report.id }, data: { workshopPending: false } }).catch(() => {});
  await logActivity({ userId: req.user.id, action: 'WORKSHOP_LINK', entity: 'ServiceReport', entityId: report.id, metadata: { jobCardRef: req.body.jobCardRef }, ipAddress: req.ip });
  res.json({ success: true, data: link });
});

// POST /sheq/reports/:id/workshop-decision
// SHEQ is the control gate for driver-raised maintenance defects. The same
// endpoint also lets SHEQ send any vehicle-linked case directly to Workshop.
export const decideWorkshopReferral = asyncHandler(async (req, res) => {
  const report = await prisma.serviceReport.findUnique({ where: { id: req.params.id } });
  if (!report) throw ApiError.notFound('Report not found');
  if (!(await canAccessCompany(req.user, report.companyId))) throw ApiError.forbidden('No access to this company');
  const action = String(req.body.action || 'APPROVE').toUpperCase();
  if (!['APPROVE', 'REJECT'].includes(action)) throw ApiError.badRequest('action must be APPROVE or REJECT');
  if (!report.relatedVehicleId) throw ApiError.badRequest('Link a truck to this SHEQ case before sending it to Workshop');

  if (action === 'REJECT') {
    if (!String(req.body.reason || '').trim()) throw ApiError.badRequest('A rejection reason is required');
    const updated = await prisma.serviceReport.update({ where: { id: report.id }, data: { workshopReviewStatus: 'REJECTED', workshopPending: false } });
    await prisma.serviceReportComment.create({ data: { reportId: report.id, authorId: req.user.id, body: `Workshop referral rejected by SHEQ: ${String(req.body.reason).trim()}`, isInternal: false } }).catch(() => {});
    await logActivity({ userId: req.user.id, action: 'SHEQ_REJECT_WORKSHOP_REFERRAL', entity: 'ServiceReport', entityId: report.id, metadata: { reason: req.body.reason }, ipAddress: req.ip });
    return res.json({ success: true, data: { report: updated, job: null, decision: 'REJECTED' } });
  }

  const safetyCritical = req.body.safetyCritical != null ? !!req.body.safetyCritical : report.severity === 'CRITICAL';
  const severity = String(req.body.severity || (report.severity === 'CRITICAL' ? 'CRITICAL' : report.severity === 'SERIOUS' ? 'HIGH' : report.severity === 'MODERATE' ? 'MEDIUM' : 'LOW')).toUpperCase();
  const operationalImpact = String(req.body.operationalImpact || (safetyCritical ? 'GROUNDED' : report.severity === 'SERIOUS' ? 'TRIP_BLOCKER' : 'MONITOR')).toUpperCase();
  const source = report.workshopReviewStatus === 'SHEQ_REVIEW' ? 'DRIVER_REPORT' : 'SHEQ';
  const result = await createWorkshopJob({
    companyId: report.companyId, vehicleId: report.relatedVehicleId,
    description: req.body.description || `${report.reportNumber}: ${report.description}`,
    category: req.body.category || report.categoryCode || report.categoryLabel || null,
    defect: req.body.defect || report.categoryLabel || null,
    severity, operationalImpact, safetyCritical,
    sheqReleaseRequired: req.body.sheqReleaseRequired ?? safetyCritical,
    source, sourceReportId: report.id, sourceRef: report.reportNumber,
    sourceTripId: report.relatedTripId || null, sourceDriverId: report.relatedDriverId || null,
    createdById: req.user.id, createdByRole: req.user.role,
  });
  await prisma.workshopLink.upsert({
    where: { reportId: report.id },
    update: { status: 'LINKED', vehicleId: report.relatedVehicleId, jobCardRef: result.job.jobNumber, linkedById: req.user.id, linkedAt: new Date() },
    create: { companyId: report.companyId, reportId: report.id, vehicleId: report.relatedVehicleId, status: 'LINKED', jobCardRef: result.job.jobNumber, linkedById: req.user.id, linkedAt: new Date(), createdById: req.user.id },
  });
  const updated = await prisma.serviceReport.update({ where: { id: report.id }, data: { workshopReviewStatus: 'APPROVED', workshopPending: false } });
  await prisma.serviceReportComment.create({ data: { reportId: report.id, authorId: req.user.id, body: `SHEQ approved Workshop referral. Job card ${result.job.jobNumber} created.`, isInternal: false } }).catch(() => {});
  await logActivity({ userId: req.user.id, action: 'SHEQ_APPROVE_WORKSHOP_REFERRAL', entity: 'ServiceReport', entityId: report.id, metadata: { jobNumber: result.job.jobNumber, source }, ipAddress: req.ip });
  res.status(result.created ? 201 : 200).json({ success: true, data: { report: updated, job: result.job, decision: 'APPROVED' }, created: result.created });
});

