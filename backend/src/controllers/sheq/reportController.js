import multer from 'multer';
import { syncDispatchHold } from '../../services/sheq/dispatchHold.service.js';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { storeFile } from '../../services/storage.service.js';
import { accessibleCompanyIds, canAccessCompany, resolveWriteCompanyId } from '../../utils/companyScope.js';
import { notify } from '../../services/notification.service.js';
import { CATEGORY_CATALOGUE, resolveRouting, responsibleRolesFor } from '../../config/sheqCategories.js';
import { nextReportNumber, slaTargets, canTransition } from '../../services/sheq/report.service.js';
import { sheqClosurePrecheck } from '../../services/operationalFlow.service.js';
import { enrichReportsWithFleetContext } from '../../services/sheq/reportFleetContext.service.js';
import { getComplianceReviewEnabled } from '../../services/fleet/capacity.service.js';
import { env } from '../../config/env.js';
import { sendEmail, buildEmail } from '../../services/email.service.js';
import logger from '../../config/logger.js';
import { linkReportToComponents } from '../../services/fleet/truckComponents.service.js';


const REPORT_MANAGER_ROLES = new Set([
  'SUPER_ADMIN', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SHEQ_OFFICER', 'SHEQ_MANAGER',
  'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER',
]);
const canManageReports = (user) => REPORT_MANAGER_ROLES.has(user?.role);
const canViewCrossDepartmentWorkflow = (user, report) => user?.role === 'TRANSPORT_COORDINATOR'
  ? !!(report.relatedVehicleId || report.relatedTripId)
  : user?.role === 'COMPLIANCE_MANAGER' && report.workshopReviewStatus === 'PENDING_COMPLIANCE';
const DRIVER_ALLOWED_REPORT_AREAS = new Set(['WORKSHOP', 'FLEET', 'SAFETY', 'HEALTH', 'ENVIRONMENT', 'SECURITY']);
const SHEQ_AREAS_FOR_LINK = new Set(['SAFETY', 'HEALTH', 'ENVIRONMENT', 'QUALITY', 'SECURITY']);


// Unified issue notifications. A reporter update is a personal system alert and
// must remain visible even when a specialist module is hidden from navigation.
// Handler/team notifications stay aligned with the module that owns the work.
const reportNotificationType = (report) => {
  const area = String(report?.responsibleArea || report?.serviceArea || '').toUpperCase();
  if (area === 'ICT') return 'TICKET';
  if (area === 'FLEET' || area === 'WORKSHOP') return 'FLEET';
  if (SHEQ_AREAS_FOR_LINK.has(area) || report?.sheqLinked) return 'SHEQ';
  return 'SYSTEM';
};

const reportHandlerLink = (report, role = null) => {
  const sheqOwned = SHEQ_AREAS_FOR_LINK.has(String(report?.responsibleArea || report?.serviceArea || '').toUpperCase()) || report?.sheqLinked;
  return sheqOwned && ['SHEQ_OFFICER', 'SHEQ_MANAGER'].includes(role)
    ? `/sheq/cases/${report.id}`
    : `/issues/${report.id}`;
};

async function notifyReporterUpdate(report, { title, message, email = false } = {}) {
  if (!report?.reporterId) return;
  await notify({
    userId: report.reporterId,
    type: 'SYSTEM',
    title: title || `Update on ${report.reportNumber}`,
    message: message || 'Your reported issue has been updated.',
    link: `/issues/${report.id}`,
    email,
  }).catch(() => {});
}

const actorView = (user) => user ? {
  id: user.id,
  name: [user.firstName, user.lastName].filter(Boolean).join(' ') || user.username || user.email,
  role: user.role,
  department: user.department?.name || null,
} : null;

// Join the authoritative report and Workshop audit records into one shared
// cross-department case view. No workflow data is duplicated here.
async function buildReportWorkflow(report, comments, { includeInternal = true } = {}) {
  const link = await prisma.workshopLink.findUnique({ where: { reportId: report.id } });
  const job = await prisma.workshopJob.findFirst({
    where: {
      companyId: report.companyId,
      OR: [{ sourceReportId: report.id }, ...(link?.jobCardRef ? [{ jobNumber: link.jobCardRef }] : [])],
    },
    include: { history: { orderBy: { createdAt: 'asc' } } },
    orderBy: { createdAt: 'desc' },
  });
  const legacyOperationalComments = await prisma.operationalComment.findMany({
    where: { companyId: report.companyId, entityType: 'SHEQ_CASE', entityId: report.id, ...(includeInternal ? {} : { isInternal: false }) },
    orderBy: { createdAt: 'asc' },
    take: 300,
  }).catch(() => []);

  const actorIds = new Set([
    report.reporterId, report.createdById, report.assignedToId, report.complianceDecidedById,
    link?.createdById, link?.linkedById, job?.createdById, job?.assignedToId,
    job?.completedById, job?.sheqReleasedById, job?.releasedById,
    ...(report.history || []).map((row) => row.byUserId),
    ...(comments || []).map((row) => row.authorId),
    ...legacyOperationalComments.map((row) => row.userId),
    ...(job?.history || []).map((row) => row.byUserId),
  ].filter(Boolean));
  const users = actorIds.size ? await prisma.user.findMany({
    where: { id: { in: [...actorIds] } },
    select: { id: true, firstName: true, lastName: true, username: true, email: true, phone: true, role: true, department: { select: { name: true } } },
  }) : [];
  const actors = new Map(users.map((user) => [user.id, actorView(user)]));
  const withActor = (row, idField) => ({ ...row, actor: actors.get(row[idField]) || null });
  const enrichedHistory = (report.history || []).map((row) => withActor(row, 'byUserId'));
  const enrichedComments = (comments || []).map((row) => withActor(row, 'authorId'));
  const enrichedOperationalComments = legacyOperationalComments.map((row) => withActor(row, 'userId'));
  const workshopHistory = (job?.history || []).map((row) => withActor(row, 'byUserId'));

  const isWorkshopCase = !!(report.relatedVehicleId && (report.workshopPending || report.workshopReviewStatus || link || job));
  const workshopDone = !!job && ['COMPLETED', 'RELEASED'].includes(job.status);
  const returnedToFleet = !!job?.releasedAt || job?.status === 'RELEASED' || link?.status === 'CLOSED';
  const sheqReviewed = ['PENDING_COMPLIANCE', 'APPROVED', 'REJECTED'].includes(report.workshopReviewStatus) || !!job;
  const complianceDone = !!report.complianceDecision;
  const complianceSkipped = !!job && !report.complianceDecision;
  const safetyNotRequired = !!job && !job.sheqReleaseRequired;
  const safetyDone = safetyNotRequired || !!job?.sheqReleasedAt;
  const currentDepartment = returnedToFleet ? 'FLEET / OPERATIONS'
    : job && job.sheqReleaseRequired && workshopDone && !job.sheqReleasedAt ? 'SHEQ'
      : job ? 'WORKSHOP'
        : report.workshopReviewStatus === 'PENDING_COMPLIANCE' ? 'COMPLIANCE'
          : isWorkshopCase ? 'SHEQ'
            : String(report.responsibleArea || report.serviceArea || 'REPORTING').toUpperCase();

  const stages = isWorkshopCase ? [
    { key: 'REPORTED', label: 'Reported', department: 'REPORTER', state: 'COMPLETE', at: report.createdAt, actor: report.isAnonymous ? null : actors.get(report.reporterId || report.createdById) || null },
    { key: 'SHEQ_REVIEW', label: 'SHEQ review', department: 'SHEQ', state: sheqReviewed ? 'COMPLETE' : 'CURRENT', note: report.workshopReviewStatus === 'REJECTED' ? 'Workshop referral rejected' : null },
    { key: 'COMPLIANCE', label: 'Cost / insurance decision', department: 'COMPLIANCE', state: complianceDone ? 'COMPLETE' : complianceSkipped ? 'SKIPPED' : report.workshopReviewStatus === 'PENDING_COMPLIANCE' ? 'CURRENT' : 'PENDING', at: report.complianceDecidedAt, actor: actors.get(report.complianceDecidedById) || null, note: complianceDone ? `Paid by ${report.complianceDecision === 'INSURANCE' ? 'insurance' : 'company'}${report.insuranceClaimRef ? ` · Claim ${report.insuranceClaimRef}` : ''}` : complianceSkipped ? 'Compliance review not required' : null },
    { key: 'WORKSHOP', label: job ? `Repair · ${job.jobNumber}` : 'Workshop repair', department: 'WORKSHOP', state: workshopDone ? 'COMPLETE' : job ? 'CURRENT' : 'PENDING', at: job?.createdAt || null, note: job ? `Job status: ${String(job.status).replace(/_/g, ' ')}` : null },
    { key: 'SHEQ_VERIFY', label: 'Safety verification', department: 'SHEQ', state: safetyDone ? (safetyNotRequired ? 'SKIPPED' : 'COMPLETE') : job && workshopDone ? 'CURRENT' : 'PENDING', at: job?.sheqReleasedAt || null, actor: actors.get(job?.sheqReleasedById) || null, note: safetyNotRequired ? 'Not required for this repair' : null },
    { key: 'RETURNED', label: 'Returned to Fleet', department: 'FLEET / OPERATIONS', state: returnedToFleet ? 'COMPLETE' : 'PENDING', at: job?.releasedAt || null, actor: actors.get(job?.releasedById) || null },
  ] : [
    { key: 'REPORTED', label: 'Reported', department: 'REPORTER', state: 'COMPLETE', at: report.createdAt, actor: report.isAnonymous ? null : actors.get(report.reporterId || report.createdById) || null },
    { key: 'RESPONSIBLE', label: 'Department handling', department: String(report.responsibleArea || report.serviceArea || 'REPORTING').toUpperCase(), state: ['RESOLVED', 'CLOSED'].includes(report.status) ? 'COMPLETE' : 'CURRENT' },
    { key: 'CLOSED', label: 'Completed', department: String(report.responsibleArea || report.serviceArea || 'REPORTING').toUpperCase(), state: report.status === 'CLOSED' ? 'COMPLETE' : 'PENDING', at: report.closedAt || null },
  ];

  const timeline = [
    { id: `created-${report.id}`, type: 'REPORT', department: 'REPORTER', title: 'Issue reported', detail: report.description, at: report.createdAt, actor: report.isAnonymous ? null : actors.get(report.reporterId || report.createdById) || null },
    ...enrichedHistory.map((row) => ({ id: `report-status-${row.id}`, type: 'STATUS', department: 'SHEQ / REPORTING', title: `Status changed to ${String(row.toStatus).replace(/_/g, ' ')}`, detail: row.reason, at: row.createdAt, actor: row.actor })),
    ...enrichedComments.map((row) => ({ id: `comment-${row.id}`, type: 'COMMENT', department: row.actor?.department || (row.actor?.role?.includes('SHEQ') ? 'SHEQ' : row.actor?.role === 'COMPLIANCE_MANAGER' ? 'COMPLIANCE' : 'REPORTING'), title: row.isInternal ? 'Internal comment' : 'Comment added', detail: row.body, at: row.createdAt, actor: row.actor, isInternal: row.isInternal })),
    ...enrichedOperationalComments.map((row) => ({ id: `operational-comment-${row.id}`, type: 'COMMENT', department: row.actor?.department || (row.actor?.role?.includes('SHEQ') ? 'SHEQ' : 'OPERATIONS'), title: row.isInternal ? 'Internal comment' : 'Comment added', detail: row.body, at: row.createdAt, actor: row.actor, isInternal: row.isInternal })),
    ...(job ? [{ id: `job-${job.id}`, type: 'WORKSHOP', department: 'WORKSHOP', title: `Job card ${job.jobNumber} opened`, detail: job.description, at: job.createdAt, actor: actors.get(job.createdById) || null }] : []),
    ...workshopHistory.map((row) => ({ id: `job-status-${row.id}`, type: 'WORKSHOP_STATUS', department: String(row.reason || '').startsWith('SHEQ safety verification') ? 'SHEQ' : row.toStatus === 'RELEASED' ? 'FLEET / WORKSHOP' : 'WORKSHOP', title: row.fromStatus === row.toStatus ? String(row.reason || 'Workshop update').split(':')[0] : `Job status: ${String(row.fromStatus || 'OPEN').replace(/_/g, ' ')} → ${String(row.toStatus).replace(/_/g, ' ')}`, detail: row.reason, at: row.createdAt, actor: row.actor })),
  ].sort((a, b) => new Date(a.at) - new Date(b.at));

  return {
    comments: enrichedComments,
    history: enrichedHistory,
    reporter: report.isAnonymous
      ? { isAnonymous: true, name: 'Anonymous reporter' }
      : { isAnonymous: false, ...(actors.get(report.reporterId || report.createdById) || {}) },
    workflow: {
      currentDepartment,
      initiallyResponsibleDepartment: String(report.responsibleArea || report.serviceArea || 'REPORTING').toUpperCase(),
      stages,
      timeline,
      job: job ? { id: job.id, jobNumber: job.jobNumber, status: job.status, costResponsibility: job.costResponsibility, insuranceClaimRef: job.insuranceClaimRef, sheqReleaseRequired: job.sheqReleaseRequired, sheqReleasedAt: job.sheqReleasedAt, releasedAt: job.releasedAt } : null,
    },
  };
}

// Notify only the people responsible for a report's area (ICT→ICT, SHEQ→SHEQ,
// workshop→workshop), scoped to the report's own company so managers only hear
// about their company's issues. Group-wide roles (allCompanies / SUPER_ADMIN)
// are always included. Best-effort: never blocks report creation.
async function notifyResponsible(report, supportingAreas = []) {
  const roles = responsibleRolesFor({ responsibleArea: report.responsibleArea, workshopPending: report.workshopPending, supportingAreas });
  if (!roles.length) return;

  const recipients = await prisma.user.findMany({
    where: {
      isActive: true,
      role: { in: roles },
      OR: [
        { allCompanies: true },
        { role: 'SUPER_ADMIN' },
        { companyId: report.companyId },
        { companies: { some: { id: report.companyId } } },
      ],
    },
    select: { id: true, role: true },
  }).catch(() => []);

  const critical = report.severity === 'CRITICAL';
  const title = `${critical ? 'Critical ' : ''}${report.serviceArea} report ${report.reportNumber}`;
  const message = critical
    ? 'A critical report needs immediate attention.'
    : `A new ${report.responsibleArea} report was submitted and needs review.`;

  await Promise.all(recipients.map((u) => {
    const link = reportHandlerLink(report, u.role);
    // The alert carries the report's own severity (a critical report is no longer an INFO alert).
    return notify({ userId: u.id, type: reportNotificationType(report), title, message, link, email: critical, severity: critical ? 'CRITICAL' : report.severity === 'SERIOUS' ? 'WARNING' : 'ACTION_REQUIRED', requiresAcknowledgement: critical }).catch(() => {});
  }));
}

// Company scope for SHEQ reads: 'ALL' → no filter, else {companyId:{in:[...]}}.
async function scopeWhere(req) {
  const ids = await accessibleCompanyIds(req.user);
  return ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
}

// GET /sheq/categories?area=ICT&driver=1 — merged global + company overrides.
export const listCategories = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || null;
  const overrides = await prisma.reportCategory.findMany({ where: { isActive: true, OR: [{ companyId: null }, { companyId }] } }).catch(() => []);
  // Always include code defaults, then let database global entries and finally
  // company-specific entries override them. This makes newly added categories
  // available immediately without deleting existing company configuration.
  const merged = new Map();
  for (const c of CATEGORY_CATALOGUE.map((row) => ({ ...row, companyId: null }))) {
    merged.set(`${c.serviceArea}:${c.code}`, c);
  }
  for (const c of overrides.filter((row) => !row.companyId)) merged.set(`${c.serviceArea}:${c.code}`, c);
  for (const c of overrides.filter((row) => row.companyId)) merged.set(`${c.serviceArea}:${c.code}`, c);
  let list = [...merged.values()];
  if (req.query.area) list = list.filter((c) => c.serviceArea === req.query.area);
  if (req.query.driver === '1' || req.user.role === 'DRIVER') {
    list = list.filter((c) => c.driverVisible && DRIVER_ALLOWED_REPORT_AREAS.has(String(c.serviceArea || '').toUpperCase()));
  }
  res.json({ success: true, data: list.map((c) => ({ id: c.id, serviceArea: c.serviceArea, code: c.code, labelEn: c.labelEn, labelSw: c.labelSw, driverVisible: c.driverVisible, workshopPending: c.workshopPending, ...resolveRouting(c) })) });
});

// POST /sheq/reports — anyone authenticated may report (company-scoped).
export const createReport = asyncHandler(async (req, res) => {
  const b = { ...req.body };
  let driverContext = null;
  if (req.user.role === 'DRIVER') {
    b.serviceArea = String(b.serviceArea || '').toUpperCase();
    if (!DRIVER_ALLOWED_REPORT_AREAS.has(b.serviceArea)) {
      throw ApiError.forbidden('Drivers can only report Fleet, Workshop, safety, health, environment or security issues');
    }
    const employee = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null }, select: { id: true, companyId: true } });
    const driver = employee ? await prisma.driverProfile.findFirst({ where: { employeeId: employee.id, deletedAt: null, isActive: true } }) : null;
    if (!driver) throw ApiError.forbidden('Your login is not linked to an active driver profile');
    driverContext = { employee, driver };
    b.companyId = driver.companyId;
  }
  const companyId = await resolveWriteCompanyId(req.user, {
    bodyCompanyId: b.companyId,
    actingCompanyId: req.actingCompanyId,
    required: true,
  });
  if (!b.serviceArea || !b.description) throw ApiError.badRequest('serviceArea and description are required');

  // Resolve category with the current company's override first, then the
  // global database configuration, then the built-in catalogue.
  let cat = null;
  if (b.categoryCode) {
    cat = await prisma.reportCategory.findFirst({ where: { code: b.categoryCode, serviceArea: b.serviceArea, companyId } })
      || await prisma.reportCategory.findFirst({ where: { code: b.categoryCode, serviceArea: b.serviceArea, companyId: null } })
      || CATEGORY_CATALOGUE.find((c) => c.code === b.categoryCode && c.serviceArea === b.serviceArea)
      || null;
  }
  if (driverContext) {
    if (!cat || !cat.driverVisible) throw ApiError.forbidden('Drivers can only submit categories enabled for the driver workspace');
    let ownTrip = null;
    if (b.relatedTripId) {
      ownTrip = await prisma.trip.findFirst({ where: { id: b.relatedTripId, driverId: driverContext.driver.id, companyId, deletedAt: null }, select: { id: true, vehicleId: true } });
      if (!ownTrip) throw ApiError.forbidden('You can only link an issue to your own trip');
    } else {
      // Driver quick reports should land on the correct Fleet record even when
      // the driver opens Report an Issue without a trip deep-link. Prefer the
      // driver's live journey; fall back to their currently assigned truck.
      ownTrip = await prisma.trip.findFirst({
        where: {
          driverId: driverContext.driver.id, companyId, deletedAt: null,
          status: { in: ['ACCEPTED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'LOADING', 'LOADED', 'DEPARTED', 'IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'ARRIVED', 'OFFLOADING', 'RETURN_JOURNEY', 'SUSPENDED'] },
        },
        select: { id: true, vehicleId: true },
        orderBy: { updatedAt: 'desc' },
      });
      if (ownTrip) b.relatedTripId = ownTrip.id;
    }
    b.relatedDriverId = driverContext.driver.id;
    b.relatedEmployeeId = driverContext.employee.id;
    b.relatedVehicleId = ownTrip?.vehicleId || driverContext.driver.assignedVehicleId || null;
    b.vehicleInvolved = !!b.relatedVehicleId;
  }
  // Report link IDs are plain strings in the schema; verify tenant ownership
  // and trip relationships here so imports and ordinary users share the same guard.
  let linkedTrip = null;
  if (b.relatedTripId) {
    linkedTrip = await prisma.trip.findFirst({ where: { id: b.relatedTripId, companyId, deletedAt: null }, select: { id: true, vehicleId: true, driverId: true } });
    if (!linkedTrip) throw ApiError.badRequest('Linked trip was not found in this company');
    if (b.relatedVehicleId && linkedTrip.vehicleId !== b.relatedVehicleId) throw ApiError.badRequest('Linked vehicle does not match the selected trip');
    if (b.relatedDriverId && linkedTrip.driverId !== b.relatedDriverId) throw ApiError.badRequest('Linked driver does not match the selected trip');
    b.relatedVehicleId ||= linkedTrip.vehicleId;
    b.relatedDriverId ||= linkedTrip.driverId;
  }
  if (b.relatedVehicleId && !await prisma.vehicle.findFirst({ where: { id: b.relatedVehicleId, companyId, deletedAt: null }, select: { id: true } })) throw ApiError.badRequest('Linked vehicle was not found in this company');
  if (b.relatedDriverId && !await prisma.driverProfile.findFirst({ where: { id: b.relatedDriverId, companyId, deletedAt: null }, select: { id: true } })) throw ApiError.badRequest('Linked driver was not found in this company');
  if (b.relatedAssetId) {
    const asset = await prisma.asset.findUnique({ where: { id: b.relatedAssetId }, select: { id: true, companyId: true } });
    if (!asset || (asset.companyId && asset.companyId !== companyId)) throw ApiError.badRequest('Linked asset was not found in this company');
  }
  let routing = cat ? resolveRouting(cat) : { responsibleArea: b.serviceArea, workshopPending: false, supportingAreas: [] };
  // A driver's maintenance/defect report is a SHEQ review item first. It must
  // not appear in the Workshop queue until SHEQ approves it.
  const driverWorkshopReview = !!driverContext && (routing.workshopPending || routing.responsibleArea === 'WORKSHOP' || b.serviceArea === 'WORKSHOP');
  if (driverWorkshopReview) {
    routing = {
      ...routing, responsibleArea: 'SAFETY', workshopPending: false,
      supportingAreas: [...new Set([...(Array.isArray(routing.supportingAreas) ? routing.supportingAreas : []), 'FLEET'])],
    };
  }
  const supportingAreas = Array.isArray(routing.supportingAreas) ? routing.supportingAreas : [];
  const sheqLinked = driverWorkshopReview || SHEQ_AREAS_FOR_LINK.has(String(b.serviceArea || '').toUpperCase()) || supportingAreas.some((a) => SHEQ_AREAS_FOR_LINK.has(String(a || '').toUpperCase()));
  const severity = b.severity || 'MINOR';
  const { slaAckBy, slaResolveBy } = slaTargets(severity);
  const reportNumber = await nextReportNumber();
  const anon = !!b.isAnonymous;

  const report = await prisma.$transaction(async (tx) => {
    const createdReport = await tx.serviceReport.create({ data: {
      reportNumber, companyId, branchId: b.branchId || null, departmentId: b.departmentId || null,
      serviceArea: b.serviceArea, categoryId: cat?.id || null, categoryCode: b.categoryCode || null,
      categoryLabel: cat ? cat.labelEn : (b.categoryLabel || null), location: b.location || null,
      reporterId: anon ? null : req.user.id, isAnonymous: anon,
      responsibleArea: routing.responsibleArea, workshopPending: routing.workshopPending,
      workshopReviewStatus: driverWorkshopReview ? 'SHEQ_REVIEW' : null,
      severity, urgency: b.urgency || 'MEDIUM', status: 'SUBMITTED', description: b.description,
      immediateAction: b.immediateAction || null,
      anyoneInjured: b.anyoneInjured ?? null, firstAidGiven: b.firstAidGiven ?? null, propertyDamaged: b.propertyDamaged ?? null,
      vehicleInvolved: b.vehicleInvolved ?? null, environmentAffected: b.environmentAffected ?? null, workStopped: b.workStopped ?? null,
      emergencyResponse: b.emergencyResponse ?? null, policeRef: b.policeRef || null,
      eventAt: b.eventAt ? new Date(b.eventAt) : null, thirdPartyInvolved: b.thirdPartyInvolved ?? null, thirdPartyDetails: b.thirdPartyDetails || null,
      witnessDetails: b.witnessDetails || null, medicalTreatment: b.medicalTreatment ?? null, lostTimeCase: b.lostTimeCase ?? null, lostDays: b.lostDays !== '' && b.lostDays != null ? Math.max(0, Number(b.lostDays) || 0) : null,
      fatalityCount: Math.max(0, Number(b.fatalityCount || 0)), regulatorNotified: b.regulatorNotified ?? null, regulatorReference: b.regulatorReference || null,
      estimatedLoss: b.estimatedLoss !== '' && b.estimatedLoss != null && Number.isFinite(Number(b.estimatedLoss)) ? Number(b.estimatedLoss) : null, immediateRiskControlled: b.immediateRiskControlled ?? null,
      sheqLinked, sheqLinkedAt: sheqLinked ? new Date() : null, sheqLinkReason: sheqLinked ? (SHEQ_AREAS_FOR_LINK.has(String(b.serviceArea || "").toUpperCase()) ? "Direct SHEQ report" : `Supporting area: ${supportingAreas.join(", ")}`) : null,
      relatedAssetId: b.relatedAssetId || null, relatedEmployeeId: b.relatedEmployeeId || null, relatedDriverId: b.relatedDriverId || null,
      relatedVehicleId: b.relatedVehicleId || null, relatedTripId: b.relatedTripId || null,
      gpsLat: b.gpsLat ?? null, gpsLng: b.gpsLng ?? null, slaAckBy, slaResolveBy, createdById: req.user.id,
    } });
    await tx.serviceReportStatusHistory.create({ data: { reportId: createdReport.id, toStatus: 'SUBMITTED', byUserId: req.user.id } });

    // Specialist records are part of the report's initial write. A failure to
    // create one rolls back the report too, so no environment/quality report
    // can be left without its corresponding structured register record.
    if (createdReport.serviceArea === 'ENVIRONMENT' || supportingAreas.includes('ENVIRONMENT')) {
      const code = String(createdReport.categoryCode || '').toUpperCase();
      const type = code.includes('SPILL') ? 'SPILL' : code.includes('LEAK') ? 'LEAK' : code.includes('NOISE') ? 'NOISE' : code.includes('WASTE') ? 'WASTE_NONCONFORMITY' : 'OTHER';
      await tx.sheqEnvironmentalEvent.create({ data: {
        eventNumber: `ENV-${createdReport.reportNumber}`, companyId: createdReport.companyId, type, severity: createdReport.severity,
        reportId: createdReport.id, relatedTripId: createdReport.relatedTripId, relatedVehicleId: createdReport.relatedVehicleId, relatedDriverId: createdReport.relatedDriverId,
        location: createdReport.location, gpsLat: createdReport.gpsLat, gpsLng: createdReport.gpsLng, occurredAt: createdReport.eventAt || createdReport.createdAt,
        immediateContainment: createdReport.immediateAction, environmentalImpact: createdReport.description, createdById: req.user.id,
      } });
    }
    if (createdReport.serviceArea === 'QUALITY' || supportingAreas.includes('QUALITY')) {
      const code = String(createdReport.categoryCode || '').toUpperCase();
      const type = code.includes('CARGO') ? 'CARGO_DAMAGE' : code.includes('CUSTOMER') ? 'CUSTOMER_COMPLAINT' : code.includes('SERVICE') ? 'SERVICE_FAILURE' : 'NON_CONFORMITY';
      await tx.sheqQualityNcr.create({ data: {
        ncrNumber: `NCR-${createdReport.reportNumber}`, companyId: createdReport.companyId, type, severity: createdReport.severity, reportId: createdReport.id,
        relatedTripId: createdReport.relatedTripId, relatedVehicleId: createdReport.relatedVehicleId, relatedDriverId: createdReport.relatedDriverId,
        source: 'Unified Report an Issue', nonconformity: createdReport.description, immediateContainment: createdReport.immediateAction, createdById: req.user.id,
      } });
    }
    if (Array.isArray(b.attachments) && b.attachments.length) {
      await tx.serviceReportAttachment.createMany({ data: b.attachments.map((attachment) => ({
        reportId: createdReport.id, fileKey: attachment.fileKey, fileName: attachment.fileName || null,
        mimeType: attachment.mimeType || null, kind: attachment.kind || null, uploadedById: req.user.id,
      })) });
    }
    return createdReport;
  });
  // Accident, breakdown and serious cases put the truck (and crew) on a dispatch hold.
  await syncDispatchHold(report.id, req.user.id);

  // A defect reported against a part of the 3D truck is pinned to that part.
  // Best-effort and outside the transaction: the report is the record that
  // matters, and it must never fail because the part link could not be saved.
  // Several parts may be named (`components`); `component` is the older single form.
  const named = [...(Array.isArray(b.components) ? b.components : []), ...(b.component ? [b.component] : [])];
  if (named.length) {
    await linkReportToComponents({ report, components: named, userId: req.user.id })
      .catch((err) => logger.warn({ err, reportId: report.id }, 'Could not pin report to its truck components'));
  }

  // One authoritative Workshop queue: any report routed or linked to Workshop
  // receives an idempotent pending bridge record. Fleet/Workshop can later add
  // a job card without creating a duplicate issue.
  if (routing.workshopPending || routing.responsibleArea === 'WORKSHOP') {
    await prisma.workshopLink.upsert({
      where: { reportId: report.id },
      update: {},
      create: {
        companyId: report.companyId, reportId: report.id,
        vehicleId: report.relatedVehicleId || null, status: 'PENDING',
        createdById: req.user.id,
      },
    }).catch(() => {});
  }

  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'ServiceReport', entityId: report.id, metadata: { area: report.serviceArea, severity, anon }, ipAddress: req.ip });

  // Route the report to the RIGHT people only: ICT reports reach ICT staff,
  // SHEQ reports reach the SHEQ/management owners, workshop items reach workshop
  // owners — never everyone. Scoped to the report's company so a manager only
  // hears about their own company's issues.
  await notifyResponsible(report, supportingAreas).catch(() => {});

  if (String(severity).toUpperCase() === 'CRITICAL' && env.notificationEmails.criticalIncidents.length) {
    const link = `${env.appUrl}/issues/${report.id}`;
    void sendEmail({
      to: env.notificationEmails.criticalIncidents,
      subject: `[CRITICAL INCIDENT] ${report.reportNumber} · ${report.serviceArea}`,
      html: buildEmail({
        icon: 'alert', brand: '#dc2626', title: 'Critical Incident Reported',
        subtitle: 'A critical incident was reported in FleetOps and needs attention now.',
        details: [
          { label: 'Reference', value: report.reportNumber },
          { label: 'Area', value: String(report.serviceArea || '').replace(/_/g, ' '), pill: true },
          { label: 'Location', value: report.location || 'Not provided' },
        ],
        ctaUrl: link, ctaLabel: 'Open Incident Report',
        note: 'You get this alert because your address is on the critical-incident list.',
      }),
      text: `Critical incident ${report.reportNumber} (${report.serviceArea}, ${report.severity}). Location: ${report.location || 'Not provided'}. Open: ${link}`,
    }).catch((error) => logger.warn({ err: error, reportId: report.id }, 'Critical incident email failed'));
  }

  res.status(201).json({ success: true, data: report });
});

// GET /sheq/reports?scope=mine|team — company-scoped list.
export const listReports = asyncHandler(async (req, res) => {
  const base = await scopeWhere(req);
  const where = { ...base };
  const manager = canManageReports(req.user);
  // Ordinary employees always receive only their own reports, even if they
  // manually request team/assigned scopes in the URL.
  if (!manager || req.query.scope === 'mine') where.reporterId = req.user.id;
  else if (req.query.scope === 'assigned') where.assignedToId = req.user.id;
  if (req.query.areas) {
    const areas = String(req.query.areas).split(',').map((v) => v.trim()).filter(Boolean).slice(0, 20);
    if (areas.length) {
      const asksSheq = areas.some((a) => SHEQ_AREAS_FOR_LINK.has(a));
      if (asksSheq) where.OR = [{ serviceArea: { in: areas } }, { sheqLinked: true }];
      else where.serviceArea = { in: areas };
    }
  } else if (req.query.area) {
    where.serviceArea = req.query.area;
  }
  if (req.query.status) where.status = req.query.status;
  const rows = await prisma.serviceReport.findMany({ where, orderBy: { createdAt: 'desc' }, take: 300, include: { _count: { select: { attachments: true, comments: true } } } });
  const enriched = await enrichReportsWithFleetContext(rows);
  res.json({ success: true, data: enriched });
});

// GET /sheq/reports/:id — reporter sees their own; team members with scope see it.
// Internal comments are hidden from the plain reporter.
export const getReport = asyncHandler(async (req, res) => {
  const report = await prisma.serviceReport.findUnique({ where: { id: req.params.id }, include: { attachments: true, responses: { orderBy: { createdAt: 'asc' } }, history: { orderBy: { createdAt: 'asc' } } } });
  if (!report) throw ApiError.notFound('Report not found');
  if (!(await canAccessCompany(req.user, report.companyId))) throw ApiError.forbidden('No access to this company');
  const isReporter = report.reporterId === req.user.id;
  const canManage = canManageReports(req.user) || report.assignedToId === req.user.id;
  const crossDepartment = canViewCrossDepartmentWorkflow(req.user, report);
  if (!isReporter && !canManage && !crossDepartment) throw ApiError.forbidden('You do not have access to this report');
  const comments = await prisma.serviceReportComment.findMany({ where: { reportId: report.id, ...(!canManage ? { isInternal: false } : {}) }, orderBy: { createdAt: 'asc' } });
  const [enriched] = await enrichReportsWithFleetContext([report]);
  const workflowView = await buildReportWorkflow(report, comments, { includeInternal: canManage });
  const complianceReviewEnabled = await getComplianceReviewEnabled();
  // Workshop job cards raised from this case, so SHEQ can test & release from here.
  const workshopJobs = await prisma.workshopJob.findMany({
    where: { sourceReportId: report.id }, orderBy: { createdAt: 'desc' },
    select: { id: true, jobNumber: true, status: true, reworkCount: true, sentToSheqAt: true, releasedAt: true, sheqReturnReason: true, defect: true, description: true, diagnosis: true, safetyCritical: true },
  }).catch(() => []);
  // The part of the truck this defect was reported against, when it was.
  // The parts of the truck this defect was reported against; `component` stays the first, for older screens.
  const components = await prisma.vehicleComponentReport.findMany({
    where: { reportId: report.id }, orderBy: { createdAt: 'asc' }, select: { componentCode: true, componentName: true, section: true, trailerId: true },
  }).catch(() => []);
  const component = components[0] || null;
  const safeReport = crossDepartment && !canManage ? {
    ...enriched,
    thirdPartyDetails: null, witnessDetails: null, medicalTreatment: null,
    lostDays: null, fatalityCount: null, regulatorReference: null,
    fleetContext: enriched.fleetContext ? { ...enriched.fleetContext, driver: enriched.fleetContext.driver ? { ...enriched.fleetContext.driver, phone: null } : null } : null,
  } : enriched;
  res.json({ success: true, data: { ...safeReport, ...workflowView, canManage, complianceReviewEnabled, workshopJobs, component, components } });
});

// PATCH /sheq/reports/:id/assign
export const assignReport = asyncHandler(async (req, res) => {
  const report = await prisma.serviceReport.findUnique({ where: { id: req.params.id } });
  if (!report) throw ApiError.notFound('Report not found');
  if (!(await canAccessCompany(req.user, report.companyId))) throw ApiError.forbidden('No access to this company');
  let assigneeRole = null;
  if (req.body.assignedToId) {
    const assignee = await prisma.user.findFirst({
      where: {
        id: req.body.assignedToId, isActive: true,
        OR: [{ companyId: report.companyId }, { allCompanies: true }, { companies: { some: { id: report.companyId } } }],
      },
      select: { id: true, role: true, firstName: true, lastName: true },
    });
    if (!assignee) throw ApiError.badRequest('Selected assignee is not active in this company');
    assigneeRole = assignee.role;
  }
  const nextAssigneeId = req.body.assignedToId || null;
  const assignmentChanged = (report.assignedToId || null) !== nextAssigneeId;
  const updated = await prisma.serviceReport.update({ where: { id: report.id }, data: {
    assignedToId: nextAssigneeId, managerId: req.user.id,
    status: report.status === 'SUBMITTED' || report.status === 'ACKNOWLEDGED' ? 'ASSIGNED' : report.status,
    ...(report.status === 'SUBMITTED' && !report.acknowledgedAt ? { acknowledgedAt: new Date() } : {}),
  } });
  if (updated.status !== report.status) await prisma.serviceReportStatusHistory.create({ data: { reportId: report.id, fromStatus: report.status, toStatus: updated.status, byUserId: req.user.id, reason: 'Assigned' } });
  if (req.body.assignedToId) {
    const assignee = await prisma.user.findUnique({ where: { id: req.body.assignedToId }, select: { firstName: true, lastName: true, role: true } }).catch(() => null);
    const assigneeName = [assignee?.firstName, assignee?.lastName].filter(Boolean).join(' ') || 'a team member';
    if (assignmentChanged && req.body.assignedToId !== req.user.id) {
      await notify({
        userId: req.body.assignedToId,
        type: reportNotificationType(report),
        title: `Assigned: ${report.reportNumber}`,
        message: `A ${report.serviceArea} report was assigned to you.`,
        link: reportHandlerLink(report, assignee?.role || assigneeRole),
      }).catch(() => {});
    }
    if (assignmentChanged && report.reporterId && report.reporterId !== req.user.id) {
      await notifyReporterUpdate(report, {
        title: `Your issue ${report.reportNumber} has been assigned`,
        message: `${assigneeName} is now responsible for your ${String(report.serviceArea || 'reported').toLowerCase()} issue.`,
      });
    }
  } else if (assignmentChanged && report.reporterId && report.reporterId !== req.user.id) {
    await notifyReporterUpdate(report, {
      title: `Assignment updated · ${report.reportNumber}`,
      message: 'Your issue is currently unassigned and remains in the team queue.',
    });
  }
  await logActivity({ userId: req.user.id, action: 'ASSIGN', entity: 'ServiceReport', entityId: report.id, metadata: { assignedToId: req.body.assignedToId }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// PATCH /sheq/reports/:id/transition { toStatus, reason }
export const transitionReport = asyncHandler(async (req, res) => {
  const report = await prisma.serviceReport.findUnique({ where: { id: req.params.id } });
  if (!report) throw ApiError.notFound('Report not found');
  if (!(await canAccessCompany(req.user, report.companyId))) throw ApiError.forbidden('No access to this company');
  // ICT staff may move ICT issues only.
  if (['ICT_ADMIN', 'ICT_TECHNICIAN'].includes(req.user.role) && report.serviceArea !== 'ICT' && report.responsibleArea !== 'ICT') {
    throw ApiError.forbidden('ICT staff can only change the status of ICT issues');
  }
  const to = req.body.toStatus;
  if (!canTransition(report.status, to)) throw ApiError.badRequest(`Cannot move ${report.status} → ${to}`);
  // Return/reject/close-type transitions require a reason.
  if (['REJECTED', 'REOPENED', 'CANCELLED', 'WAITING_REPORTER'].includes(to) && !req.body.reason) throw ApiError.badRequest('A reason is required for this transition');
  const timeData = {};
  if (to === 'ACKNOWLEDGED') timeData.acknowledgedAt = new Date();
  else if (report.status === 'SUBMITTED') timeData.acknowledgedAt = new Date();
  if (to === 'CONTAINED') timeData.containedAt = new Date();
  if (to === 'RESOLVED') timeData.resolvedAt = new Date();
  if (to === 'CLOSED') timeData.closedAt = new Date();
  if (to === 'REOPENED') {
    timeData.closedAt = null; timeData.resolvedAt = null;
    timeData.slaResolveBy = slaTargets(report.severity).slaResolveBy;
    timeData.slaResolveEscalatedAt = null;
    timeData.slaResolveRemindedAt = null;
  }
  // Lock the case, confirm nobody moved it since canTransition was checked,
  // run the closure gate under the lock, then move it with its history.
  const updated = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "ServiceReport" WHERE id = ${report.id} FOR UPDATE`;
    const current = await tx.serviceReport.findUnique({ where: { id: report.id }, select: { status: true } });
    if (current?.status !== report.status) throw ApiError.conflict(`This case was just moved to ${current?.status} by someone else. Refresh and try again.`);
    // V23 pre-check before a final SHEQ closure: do not let the user discover
    // missing investigation/CAPA requirements only after clicking Close.
    if (to === 'CLOSED') {
      const check = await sheqClosurePrecheck({ companyId: report.companyId, reportId: report.id });
      if (!check.eligible) {
        const failed = check.checks.filter((x) => !x.passed).map((x) => `${x.label}: ${x.reason}`).join(' | ');
        throw ApiError.badRequest(`SHEQ closure readiness ${check.score} passed. ${failed}`);
      }
    }
    const updated = await tx.serviceReport.update({ where: { id: report.id }, data: { status: to, ...timeData } });
    await tx.serviceReportStatusHistory.create({ data: { reportId: report.id, fromStatus: report.status, toStatus: to, byUserId: req.user.id, reason: req.body.reason || null } });
    return updated;
  }, { timeout: 20000 });
  await syncDispatchHold(report.id, req.user.id);
  await logActivity({ userId: req.user.id, action: 'STATUS', entity: 'ServiceReport', entityId: report.id, metadata: { from: report.status, to }, ipAddress: req.ip });

  const prettyStatus = String(to || '').replace(/_/g, ' ').toLowerCase();
  if (report.reporterId && report.reporterId !== req.user.id) {
    await notifyReporterUpdate(report, {
      title: `Issue ${report.reportNumber} is now ${prettyStatus}`,
      message: req.body.reason ? `Status changed to ${prettyStatus}. Note: ${String(req.body.reason).slice(0, 180)}` : `Status changed from ${String(report.status).replace(/_/g, ' ').toLowerCase()} to ${prettyStatus}.`,
      email: ['RESOLVED', 'CLOSED'].includes(to),
    });
  }
  if (report.assignedToId && report.assignedToId !== req.user.id && report.assignedToId !== report.reporterId) {
    await notify({
      userId: report.assignedToId,
      type: reportNotificationType(report),
      title: `${report.reportNumber} status changed`,
      message: `Status is now ${prettyStatus}${req.body.reason ? ` · ${String(req.body.reason).slice(0, 140)}` : ''}.`,
      link: reportHandlerLink(report),
    }).catch(() => {});
  }
  res.json({ success: true, data: updated });
});

// ── Attachments ──────────────────────────────────────────────────────────
// Screenshots / photos / documents on a report. Uses the SAME storage path as
// legacy ICT issues (ticket-image / ticket-document buckets) so images and files
// use the existing attachment storage implementation.
const MAX_MB = Number(process.env.MAX_FILE_SIZE_MB) || 25;
const ATTACH_RE = /\.(png|jpe?g|gif|webp|pdf|docx?|xlsx?|pptx?|txt|csv|zip)$/i;
const isImageName = (name) => /\.(png|jpe?g|gif|webp)$/i.test(name || '');
const ATTACH_SIGNATURES = [
  { ext: /\.png$/i, bytes: [0x89, 0x50, 0x4e, 0x47] },
  { ext: /\.jpe?g$/i, bytes: [0xff, 0xd8, 0xff] },
  { ext: /\.gif$/i, bytes: [0x47, 0x49, 0x46, 0x38] },
  { ext: /\.pdf$/i, bytes: [0x25, 0x50, 0x44, 0x46] },
  { ext: /\.(zip|docx|xlsx|pptx)$/i, bytes: [0x50, 0x4b] },
];
const verifyAttachmentBytes = (file) => {
  const signature = ATTACH_SIGNATURES.find((row) => row.ext.test(file.originalname));
  if (!signature) return;
  if (!signature.bytes.every((byte, index) => file.buffer[index] === byte)) {
    throw ApiError.badRequest('File content does not match its extension');
  }
};

export const reportUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_MB * 1024 * 1024 },
  fileFilter: (_req, file, cb) => (ATTACH_RE.test(file.originalname) ? cb(null, true) : cb(new ApiError(400, 'Unsupported file type'))),
});

// POST /sheq/uploads   (field name: "file") — a loose SHEQ photo/document
// (inspection finding, toolbox talk, CAPA evidence) referenced by key later.
export const uploadSheqFile = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('No file uploaded');
  verifyAttachmentBytes(req.file);
  const { url } = await storeFile({
    mediaType: isImageName(req.file.originalname) ? 'ticket-image' : 'ticket-document',
    buffer: req.file.buffer,
    originalName: req.file.originalname,
    mimeType: req.file.mimetype,
  });
  // Ticket attachments render from the full URL, so it doubles as the key.
  res.status(201).json({ success: true, data: { key: url, url, fileName: req.file.originalname, mimeType: req.file.mimetype, size: req.file.size } });
});

// POST /sheq/reports/:id/attachments   (field name: "file")
export const uploadReportAttachment = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('No file uploaded');
  const report = await prisma.serviceReport.findUnique({ where: { id: req.params.id } });
  if (!report) throw ApiError.notFound('Report not found');
  if (!(await canAccessCompany(req.user, report.companyId))) throw ApiError.forbidden('No access to this company');
  const ownsOrManages = report.reporterId === req.user.id || report.createdById === req.user.id || report.assignedToId === req.user.id || canManageReports(req.user);
  if (!ownsOrManages) throw ApiError.forbidden('You do not have access to this report');

  verifyAttachmentBytes(req.file);
  const image = isImageName(req.file.originalname);
  const { url } = await storeFile({
    mediaType: image ? 'ticket-image' : 'ticket-document',
    buffer: req.file.buffer,
    originalName: req.file.originalname,
    mimeType: req.file.mimetype,
  });

  const attachment = await prisma.serviceReportAttachment.create({
    data: {
      reportId: report.id,
      fileKey: url, // full URL — same shape ticket attachments render from
      fileName: req.file.originalname,
      mimeType: req.file.mimetype,
      kind: image ? 'IMAGE' : 'DOCUMENT',
      uploadedById: req.user.id,
    },
  });
  await logActivity({ userId: req.user.id, action: 'UPLOAD', entity: 'ServiceReportAttachment', entityId: attachment.id });
  res.status(201).json({ success: true, data: attachment });
});

// POST /sheq/reports/:id/comments { body, isInternal }
export const addComment = asyncHandler(async (req, res) => {
  const report = await prisma.serviceReport.findUnique({ where: { id: req.params.id } });
  if (!report) throw ApiError.notFound('Report not found');
  if (!(await canAccessCompany(req.user, report.companyId))) throw ApiError.forbidden('No access to this company');
  const isReporter = report.reporterId === req.user.id;
  const canManage = canManageReports(req.user) || report.assignedToId === req.user.id;
  const crossDepartment = canViewCrossDepartmentWorkflow(req.user, report);
  if (!isReporter && !canManage && !crossDepartment) throw ApiError.forbidden('You do not have access to this report');
  if (!req.body.body) throw ApiError.badRequest('body is required');
  // A plain reporter can never post an internal (investigation) note.
  const isInternal = !!req.body.isInternal && canManage;
  const c = await prisma.serviceReportComment.create({ data: { reportId: report.id, authorId: req.user.id, body: req.body.body, isInternal } });
  res.status(201).json({ success: true, data: c });
});
