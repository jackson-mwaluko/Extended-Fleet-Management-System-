import prisma from '../../config/prisma.js';
import { syncDispatchHold } from '../../services/sheq/dispatchHold.service.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { accessibleCompanyIds, canAccessCompany } from '../../utils/companyScope.js';
import { nextReportNumber, slaTargets } from '../../services/sheq/report.service.js';
import { buildFleetReportPayload, dedupeWhere, FLEET_SOURCES } from '../../services/sheq/fleetLink.service.js';
import { createWorkshopJob } from '../../services/workshop/intake.service.js';
import { enrichReportsWithFleetContext } from '../../services/sheq/reportFleetContext.service.js';
import { getComplianceReviewEnabled } from '../../services/fleet/capacity.service.js';
import { claimFromSheqDecision } from '../../services/insurance/claims.service.js';

async function scopeWhere(req) {
  const ids = await accessibleCompanyIds(req.user);
  return ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
}

// Severity/impact derivation shared by the SHEQ approval and the Compliance
// decision (whichever of the two actually creates the WorkshopJob) so both
// paths land on the same defaults, with the same optional overrides.
function deriveJobParams(report, body) {
  const safetyCritical = body.safetyCritical != null ? !!body.safetyCritical : report.severity === 'CRITICAL';
  const severity = String(body.severity || (report.severity === 'CRITICAL' ? 'CRITICAL' : report.severity === 'SERIOUS' ? 'HIGH' : report.severity === 'MODERATE' ? 'MEDIUM' : 'LOW')).toUpperCase();
  const operationalImpact = String(body.operationalImpact || (safetyCritical ? 'GROUNDED' : report.severity === 'SERIOUS' ? 'TRIP_BLOCKER' : 'MONITOR')).toUpperCase();
  return { safetyCritical, severity, operationalImpact };
}

// Creates the WorkshopJob for an approved (and, if applicable, Compliance-
// cleared) report, links it, and marks the report APPROVED. Used by both
// decideWorkshopReferral (Compliance stage skipped/disabled) and
// decideComplianceReview (Compliance stage cleared it).
async function createJobForReport(report, req, { safetyCritical, severity, operationalImpact, source, costResponsibility = null, insuranceClaimRef = null }) {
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
    costResponsibility, insuranceClaimRef,
  });
  await prisma.workshopLink.upsert({
    where: { reportId: report.id },
    update: { status: 'LINKED', vehicleId: report.relatedVehicleId, jobCardRef: result.job.jobNumber, linkedById: req.user.id, linkedAt: new Date() },
    create: { companyId: report.companyId, reportId: report.id, vehicleId: report.relatedVehicleId, status: 'LINKED', jobCardRef: result.job.jobNumber, linkedById: req.user.id, linkedAt: new Date(), createdById: req.user.id },
  });
  const updated = await prisma.serviceReport.update({ where: { id: report.id }, data: { workshopReviewStatus: 'APPROVED', workshopPending: false } });
  return { updated, result };
}

// Move a report's workshop review status only if it is still what we read.
// A second SHEQ/Compliance decision racing the first gets a 409 instead of
// overwriting it (or raising a job card for a case that was just rejected).
async function claimWorkshopReview(report, fromStatus, data) {
  const claimed = await prisma.serviceReport.updateMany({ where: { id: report.id, workshopReviewStatus: fromStatus }, data });
  if (claimed.count !== 1) throw ApiError.conflict('Someone else has just decided this Workshop referral. Refresh to see the result.');
}

// Escalate a Fleet record to a SHEQ ServiceReport — idempotent: a second call
// returns the SAME report (spec §29: no duplicate incident records).
async function escalate(req, res, sourceType, loader, lockSource) {
  const source = await loader(req.params.id);
  if (!source) throw ApiError.notFound('Fleet record not found');
  if (!(await canAccessCompany(req.user, source.companyId))) throw ApiError.forbidden('No access to this company');

  const existing = await prisma.serviceReport.findFirst({ where: dedupeWhere(sourceType, source.id) });
  if (existing) return res.json({ success: true, data: existing, created: false });

  const payload = buildFleetReportPayload({ sourceType, source, actorId: req.user.id });
  const { slaAckBy, slaResolveBy } = slaTargets(payload.severity);
  const reportNumber = await nextReportNumber();
  // Lock the Fleet record and re-run the dedupe under the lock, so two
  // simultaneous escalations of the same record create one SHEQ case.
  const { report, duplicate } = await prisma.$transaction(async (tx) => {
    await lockSource(tx, source.id);
    const dup = await tx.serviceReport.findFirst({ where: dedupeWhere(sourceType, source.id) });
    if (dup) return { report: dup, duplicate: true };
    const report = await tx.serviceReport.create({ data: {
      ...payload, reportNumber, status: 'SUBMITTED', urgency: 'HIGH', slaAckBy, slaResolveBy,
    } });
    await tx.serviceReportStatusHistory.create({ data: { reportId: report.id, toStatus: 'SUBMITTED', byUserId: req.user.id, reason: `Linked from ${sourceType} ${source.id}` } });
    return { report, duplicate: false };
  });
  if (duplicate) return res.json({ success: true, data: report, created: false });
  await syncDispatchHold(report.id, req.user.id);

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
export const fromEmergency = asyncHandler((req, res) => escalate(req, res, 'EMERGENCY_REPORT', (id) => prisma.emergencyReport.findUnique({ where: { id } }),
  (tx, id) => tx.$executeRaw`SELECT id FROM "EmergencyReport" WHERE id = ${id} FOR UPDATE`));
// POST /sheq/from-fleet/vehicle-issue/:id
export const fromVehicleIssue = asyncHandler((req, res) => escalate(req, res, 'VEHICLE_ISSUE', (id) => prisma.vehicleIssue.findUnique({ where: { id } }),
  (tx, id) => tx.$executeRaw`SELECT id FROM "VehicleIssue" WHERE id = ${id} FOR UPDATE`));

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
    await claimWorkshopReview(report, report.workshopReviewStatus, { workshopReviewStatus: 'REJECTED', workshopPending: false });
    const updated = await prisma.serviceReport.findUnique({ where: { id: report.id } });
    await prisma.serviceReportComment.create({ data: { reportId: report.id, authorId: req.user.id, body: `Workshop referral rejected by SHEQ: ${String(req.body.reason).trim()}`, isInternal: false } }).catch(() => {});
    await logActivity({ userId: req.user.id, action: 'SHEQ_REJECT_WORKSHOP_REFERRAL', entity: 'ServiceReport', entityId: report.id, metadata: { reason: req.body.reason }, ipAddress: req.ip });
    return res.json({ success: true, data: { report: updated, job: null, decision: 'REJECTED' } });
  }

  const jobParams = deriveJobParams(report, req.body);
  const source = report.workshopReviewStatus === 'SHEQ_REVIEW' ? 'DRIVER_REPORT' : 'SHEQ';

  const complianceEnabled = await getComplianceReviewEnabled();
  if (complianceEnabled && req.body.routeToCompliance) {
    await claimWorkshopReview(report, report.workshopReviewStatus, { workshopReviewStatus: 'PENDING_COMPLIANCE' });
    const updated = await prisma.serviceReport.findUnique({ where: { id: report.id } });
    await prisma.serviceReportStatusHistory.create({ data: { reportId: report.id, fromStatus: report.status, toStatus: report.status, byUserId: req.user.id, reason: 'SHEQ approved workshop referral — routed to Compliance for insurance/cost review' } }).catch(() => {});
    await prisma.serviceReportComment.create({ data: { reportId: report.id, authorId: req.user.id, body: 'SHEQ approved this case for Workshop, pending Compliance review of insurance/cost responsibility.', isInternal: false } }).catch(() => {});
    await logActivity({ userId: req.user.id, action: 'SHEQ_APPROVE_WORKSHOP_REFERRAL', entity: 'ServiceReport', entityId: report.id, metadata: { routedToCompliance: true }, ipAddress: req.ip });
    return res.json({ success: true, data: { report: updated, job: null, decision: 'PENDING_COMPLIANCE' } });
  }

  // Claim the approval before the job card is raised; put the old status
  // back if raising it fails, so the case can be decided again.
  await claimWorkshopReview(report, report.workshopReviewStatus, { workshopReviewStatus: 'APPROVED' });
  let created;
  try {
    created = await createJobForReport(report, req, { ...jobParams, source });
  } catch (err) {
    await prisma.serviceReport.updateMany({ where: { id: report.id, workshopReviewStatus: 'APPROVED' }, data: { workshopReviewStatus: report.workshopReviewStatus } }).catch(() => {});
    throw err;
  }
  const { updated, result } = created;
  await prisma.serviceReportComment.create({ data: { reportId: report.id, authorId: req.user.id, body: `SHEQ approved Workshop referral. Job card ${result.job.jobNumber} created.`, isInternal: false } }).catch(() => {});
  await logActivity({ userId: req.user.id, action: 'SHEQ_APPROVE_WORKSHOP_REFERRAL', entity: 'ServiceReport', entityId: report.id, metadata: { jobNumber: result.job.jobNumber, source }, ipAddress: req.ip });
  res.status(result.created ? 201 : 200).json({ success: true, data: { report: updated, job: result.job, decision: 'APPROVED' }, created: result.created });
});

// GET /sheq/compliance-review-queue — reports SHEQ routed to Compliance for
// an insurance-vs-company cost decision before Workshop gets the job card.
export const listComplianceReviewQueue = asyncHandler(async (req, res) => {
  const scope = await scopeWhere(req);
  const reports = await prisma.serviceReport.findMany({
    where: { ...scope, workshopReviewStatus: 'PENDING_COMPLIANCE' },
    orderBy: { createdAt: 'desc' },
    take: 300,
    select: { id: true, reportNumber: true, serviceArea: true, severity: true, status: true, categoryLabel: true, categoryCode: true, description: true, relatedVehicleId: true, relatedDriverId: true, relatedTripId: true, createdAt: true },
  });
  const enriched = await enrichReportsWithFleetContext(reports);
  res.json({ success: true, data: enriched });
});

// POST /sheq/reports/:id/compliance-decision { decision, policyRef?, claimRef?, notes? }
// Compliance decides whether the repair is covered by insurance or the
// company, then creates the WorkshopJob (mirrors decideWorkshopReferral's
// APPROVE path, which this case skipped in favour of this review).
export const decideComplianceReview = asyncHandler(async (req, res) => {
  const report = await prisma.serviceReport.findUnique({ where: { id: req.params.id } });
  if (!report) throw ApiError.notFound('Report not found');
  if (!(await canAccessCompany(req.user, report.companyId))) throw ApiError.forbidden('No access to this company');
  if (report.workshopReviewStatus !== 'PENDING_COMPLIANCE') throw ApiError.badRequest('This report is not awaiting a Compliance decision');
  const decision = String(req.body.decision || '').toUpperCase();
  if (!['COMPANY', 'INSURANCE'].includes(decision)) throw ApiError.badRequest('decision must be COMPANY or INSURANCE');
  if (decision === 'INSURANCE' && !String(req.body.claimRef || req.body.policyRef || '').trim()) {
    throw ApiError.badRequest('Provide a policy or claim reference for an insurance-covered repair');
  }

  // Only the first Compliance decision wins: the claim moves the case out of
  // PENDING_COMPLIANCE, so a second click gets a 409 and no second job card.
  await claimWorkshopReview(report, 'PENDING_COMPLIANCE', {
    workshopReviewStatus: 'APPROVED',
    complianceDecision: decision,
    complianceDecidedById: req.user.id,
    complianceDecidedAt: new Date(),
    insurancePolicyRef: req.body.policyRef || null,
    insuranceClaimRef: req.body.claimRef || null,
    complianceNotes: req.body.notes || null,
  });
  const paidBy = decision === 'INSURANCE' ? 'insurance' : 'the company';
  await prisma.serviceReportStatusHistory.create({ data: { reportId: report.id, fromStatus: report.status, toStatus: report.status, byUserId: req.user.id, reason: `Compliance decision: repair cost covered by ${paidBy}${req.body.notes ? ` — ${req.body.notes}` : ''}` } }).catch(() => {});
  await prisma.serviceReportComment.create({ data: { reportId: report.id, authorId: req.user.id, body: `Compliance decision: repair cost covered by ${paidBy}.${req.body.claimRef ? ` Claim ref: ${req.body.claimRef}.` : ''}${req.body.notes ? ` ${req.body.notes}` : ''}`, isInternal: false } }).catch(() => {});

  const refreshed = await prisma.serviceReport.findUnique({ where: { id: report.id } });
  const jobParams = deriveJobParams(refreshed, req.body);
  const source = refreshed.workshopReviewStatus === 'SHEQ_REVIEW' ? 'DRIVER_REPORT' : 'SHEQ';
  let created;
  try {
    created = await createJobForReport(refreshed, req, { ...jobParams, source, costResponsibility: decision, insuranceClaimRef: req.body.claimRef || null });
  } catch (err) {
    // Raising the job card failed: hand the case back to Compliance.
    await prisma.serviceReport.updateMany({ where: { id: report.id, workshopReviewStatus: 'APPROVED' }, data: { workshopReviewStatus: 'PENDING_COMPLIANCE' } }).catch(() => {});
    throw err;
  }
  const { updated, result } = created;
  await prisma.serviceReportComment.create({ data: { reportId: report.id, authorId: req.user.id, body: `Compliance cleared this case for Workshop. Job card ${result.job.jobNumber} created.`, isInternal: false } }).catch(() => {});
  // Insured repair: draft the insurance claim, linked to the case and the job card.
  const claim = decision === 'INSURANCE'
    ? await claimFromSheqDecision(refreshed, result.job, req.user, { policyRef: req.body.policyRef || null, claimRef: req.body.claimRef || null, notes: req.body.notes || null })
    : null;
  await logActivity({ userId: req.user.id, action: 'COMPLIANCE_DECIDE_WORKSHOP_REFERRAL', entity: 'ServiceReport', entityId: report.id, metadata: { decision, jobNumber: result.job.jobNumber }, ipAddress: req.ip });
  res.status(result.created ? 201 : 200).json({ success: true, data: { report: updated, job: result.job, decision, claim: claim ? { id: claim.id, number: claim.number, status: claim.status } : null } });
});

