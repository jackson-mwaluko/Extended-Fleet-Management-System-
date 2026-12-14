import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { canAccessCompany } from '../../utils/companyScope.js';
import { notify } from '../../services/notification.service.js';
import { nextInvestigationNumber, nextActionNumber, canActionTransition, canInvestigationTransition, canVerifyAction } from '../../services/sheq/investigation.service.js';
import { assertCompanyUser, assertCompanyRecord } from '../../services/sheq/referenceValidation.service.js';

// Mirrors the RootCauseCategory enum in schema.prisma.
export const ROOT_CAUSE_CATEGORIES = [
  'HUMAN_ERROR', 'INSUFFICIENT_TRAINING', 'FATIGUE', 'POOR_SUPERVISION', 'PROCEDURE_NOT_AVAILABLE',
  'PROCEDURE_NOT_FOLLOWED', 'INADEQUATE_RISK_ASSESSMENT', 'EQUIPMENT_FAILURE', 'POOR_MAINTENANCE',
  'DESIGN_PROBLEM', 'COMMUNICATION_FAILURE', 'INCORRECT_PLANNING', 'ENVIRONMENTAL_CONDITION',
  'SUPPLIER_FAILURE', 'CONTRACTOR_FAILURE', 'MANAGEMENT_SYSTEM_WEAKNESS', 'INADEQUATE_PPE',
  'INADEQUATE_EMERGENCY_RESPONSE', 'OTHER',
];

async function loadReport(reportId, user) {
  const report = await prisma.serviceReport.findUnique({ where: { id: reportId } });
  if (!report) throw ApiError.notFound('Report not found');
  if (!(await canAccessCompany(user, report.companyId))) throw ApiError.forbidden('No access to this company');
  return report;
}

async function notifyReporterStatus(report, status, detail = '') {
  if (!report?.reporterId) return;
  const prettyStatus = String(status || '').replace(/_/g, ' ').toLowerCase();
  await notify({
    userId: report.reporterId,
    type: 'SYSTEM',
    title: `Issue ${report.reportNumber} is now ${prettyStatus}`,
    message: detail || `Your reported issue status changed to ${prettyStatus}.`,
    link: `/issues/${report.id}`,
  }).catch(() => {});
}

// GET /sheq/reports/:id/case — investigation + root causes + actions for a report.
export const getCase = asyncHandler(async (req, res) => {
  const report = await loadReport(req.params.id, req.user);
  const [investigation, rootCauses, actions] = await Promise.all([
    prisma.sheqInvestigation.findFirst({ where: { reportId: report.id }, orderBy: { createdAt: 'desc' }, include: { members: { orderBy: { createdAt: 'asc' } }, witnesses: { orderBy: { createdAt: 'asc' } }, evidence: { orderBy: { createdAt: 'asc' } } } }),
    prisma.rootCause.findMany({ where: { reportId: report.id }, orderBy: { createdAt: 'asc' } }),
    prisma.correctiveAction.findMany({ where: { reportId: report.id }, orderBy: { createdAt: 'asc' } }),
  ]);
  let memberDirectory = [];
  if (investigation?.members?.length) {
    const ids = investigation.members.map((m) => m.userId);
    memberDirectory = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, role: true, jobTitle: true } });
  }
  res.json({ success: true, data: { investigation, rootCauses, actions, memberDirectory } });
});

// POST /sheq/reports/:id/investigation — open an investigation (report → UNDER_INVESTIGATION).
export const createInvestigation = asyncHandler(async (req, res) => {
  const report = await loadReport(req.params.id, req.user);
  await assertCompanyUser(req.body.leadInvestigatorId || req.user.id, report.companyId, 'Lead investigator');
  const openWhere = { reportId: report.id, status: { in: ['DRAFT', 'IN_PROGRESS', 'PENDING_APPROVAL'] } };
  const existing = await prisma.sheqInvestigation.findFirst({ where: openWhere });
  if (existing) throw ApiError.conflict('An open investigation already exists for this report');
  const investigationNumber = await nextInvestigationNumber();
  // Lock the case and re-check under the lock: two officers opening an
  // investigation at once get one investigation, not two.
  const { inv, movedFrom } = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "ServiceReport" WHERE id = ${report.id} FOR UPDATE`;
    if (await tx.sheqInvestigation.findFirst({ where: openWhere, select: { id: true } })) throw ApiError.conflict('An open investigation already exists for this report');
    const current = await tx.serviceReport.findUnique({ where: { id: report.id }, select: { status: true } });
    const inv = await tx.sheqInvestigation.create({ data: {
      investigationNumber, companyId: report.companyId, reportId: report.id,
      leadInvestigatorId: req.body.leadInvestigatorId || req.user.id, method: req.body.method || null,
      scope: req.body.scope || null, summary: req.body.summary || null, status: 'IN_PROGRESS', createdById: req.user.id,
    } });
    if (current.status === 'UNDER_INVESTIGATION') return { inv, movedFrom: null };
    await tx.serviceReport.update({ where: { id: report.id }, data: { status: 'UNDER_INVESTIGATION' } });
    await tx.serviceReportStatusHistory.create({ data: { reportId: report.id, fromStatus: current.status, toStatus: 'UNDER_INVESTIGATION', byUserId: req.user.id, reason: `Investigation ${inv.investigationNumber} opened` } });
    return { inv, movedFrom: current.status };
  });
  if (movedFrom && report.reporterId !== req.user.id) await notifyReporterStatus(report, 'UNDER_INVESTIGATION', `Investigation ${inv.investigationNumber} has been opened for your reported issue.`);
  if (inv.leadInvestigatorId && inv.leadInvestigatorId !== req.user.id) await notify({ userId: inv.leadInvestigatorId, type: 'SHEQ', title: `Investigation ${inv.investigationNumber}`, message: `You are lead investigator on ${report.reportNumber}.`, link: `/sheq/cases/${report.id}` }).catch(() => {});
  await logActivity({ userId: req.user.id, action: 'INVESTIGATION_OPEN', entity: 'SheqInvestigation', entityId: inv.id, metadata: { reportId: report.id }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: inv });
});

// PATCH /sheq/investigations/:id — update fields / advance status (conclude, approve).
export const updateInvestigation = asyncHandler(async (req, res) => {
  const inv = await prisma.sheqInvestigation.findUnique({ where: { id: req.params.id } });
  if (!inv) throw ApiError.notFound('Investigation not found');
  if (!(await canAccessCompany(req.user, inv.companyId))) throw ApiError.forbidden('No access to this company');
  const data = {};
  for (const k of ['method', 'scope', 'summary', 'timeline', 'conclusion']) if (k in req.body) data[k] = req.body[k];
  if (req.body.status) {
    if (!canInvestigationTransition(inv.status, req.body.status)) throw ApiError.badRequest(`Cannot move ${inv.status} → ${req.body.status}`);
    data.status = req.body.status;
    if (req.body.status === 'APPROVED') { data.approvedById = req.user.id; data.approvedAt = new Date(); }
  }
  // Write only from the status we validated against.
  const moved = await prisma.sheqInvestigation.updateMany({ where: { id: inv.id, status: inv.status }, data });
  if (moved.count !== 1) throw ApiError.conflict('This investigation was just changed by someone else. Refresh and try again.');
  const updated = await prisma.sheqInvestigation.findUnique({ where: { id: inv.id } });
  await logActivity({ userId: req.user.id, action: 'INVESTIGATION_UPDATE', entity: 'SheqInvestigation', entityId: inv.id, metadata: { status: updated.status }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// POST /sheq/reports/:id/root-causes — add one (spec §15).
export const addRootCause = asyncHandler(async (req, res) => {
  const report = await loadReport(req.params.id, req.user);
  if (!req.body.category || !req.body.description) throw ApiError.badRequest('category and description are required');
  if (!ROOT_CAUSE_CATEGORIES.includes(req.body.category)) throw ApiError.badRequest(`Unknown root-cause category. Use one of: ${ROOT_CAUSE_CATEGORIES.join(', ')}`);
  const inv = await prisma.sheqInvestigation.findFirst({ where: { reportId: report.id }, orderBy: { createdAt: 'desc' } });
  const rc = await prisma.rootCause.create({ data: {
    companyId: report.companyId, reportId: report.id, investigationId: inv?.id || null,
    category: req.body.category, description: req.body.description,
    isPrimary: !!req.body.isPrimary, isContributing: !!req.body.isContributing, createdById: req.user.id,
  } });
  await logActivity({ userId: req.user.id, action: 'ROOT_CAUSE_ADD', entity: 'RootCause', entityId: rc.id, metadata: { reportId: report.id, category: rc.category }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: rc });
});

// POST /sheq/reports/:id/actions — create a corrective/preventive action (§16).
export const createAction = asyncHandler(async (req, res) => {
  const report = await loadReport(req.params.id, req.user);
  if (!req.body.description) throw ApiError.badRequest('description is required');
  await assertCompanyUser(req.body.responsibleUserId, report.companyId, 'Action owner');
  const inv = await prisma.sheqInvestigation.findFirst({ where: { reportId: report.id }, orderBy: { createdAt: 'desc' } });
  const action = await prisma.correctiveAction.create({ data: {
    actionNumber: await nextActionNumber(), companyId: report.companyId, reportId: report.id, investigationId: inv?.id || null,
    type: req.body.type || 'CORRECTIVE', description: req.body.description, responsibleUserId: req.body.responsibleUserId || null,
    responsibleDept: req.body.responsibleDept || null, dueDate: req.body.dueDate ? new Date(req.body.dueDate) : null,
    priority: req.body.priority || 'MEDIUM', requiredEvidence: req.body.requiredEvidence || null,
    verificationRequired: req.body.verificationRequired !== false, status: 'PROPOSED', createdById: req.user.id,
  } });
  // Move the report to CORRECTIVE_ACTION_REQUIRED if it isn't already past it.
  // Conditional on the status we read, so a concurrent move isn't overwritten.
  const advanced = ['ASSIGNED', 'IN_PROGRESS', 'UNDER_INVESTIGATION', 'ACKNOWLEDGED'].includes(report.status)
    ? await prisma.serviceReport.updateMany({ where: { id: report.id, status: report.status }, data: { status: 'CORRECTIVE_ACTION_REQUIRED' } }).catch(() => ({ count: 0 }))
    : { count: 0 };
  if (advanced.count === 1) {
    await prisma.serviceReportStatusHistory.create({ data: { reportId: report.id, fromStatus: report.status, toStatus: 'CORRECTIVE_ACTION_REQUIRED', byUserId: req.user.id, reason: `Action ${action.actionNumber} created` } }).catch(() => {});
    if (report.reporterId !== req.user.id) await notifyReporterStatus(report, 'CORRECTIVE_ACTION_REQUIRED', `Corrective action ${action.actionNumber} has been opened for your reported issue.`);
  }
  if (action.responsibleUserId) await notify({ userId: action.responsibleUserId, type: 'SHEQ', title: `Action ${action.actionNumber} assigned`, message: `A ${action.type.toLowerCase()} action is assigned to you.`, link: `/sheq/cases/${report.id}` }).catch(() => {});
  await logActivity({ userId: req.user.id, action: 'CAPA_CREATE', entity: 'CorrectiveAction', entityId: action.id, metadata: { reportId: report.id, type: action.type }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: action });
});

// PATCH /sheq/actions/:id — progress / complete / verify / close.
export const updateAction = asyncHandler(async (req, res) => {
  const action = await prisma.correctiveAction.findUnique({ where: { id: req.params.id } });
  if (!action) throw ApiError.notFound('Action not found');
  if (!(await canAccessCompany(req.user, action.companyId))) throw ApiError.forbidden('No access to this company');
  if ('responsibleUserId' in req.body) await assertCompanyUser(req.body.responsibleUserId, action.companyId, 'Action owner');
  const data = {};
  for (const k of ['description', 'responsibleUserId', 'responsibleDept', 'priority', 'requiredEvidence', 'completionNotes', 'effectivenessReview', 'closureComments']) if (k in req.body) data[k] = req.body[k];
  if ('dueDate' in req.body) data.dueDate = req.body.dueDate ? new Date(req.body.dueDate) : null;
  if ('completionPct' in req.body) data.completionPct = Math.max(0, Math.min(100, Number(req.body.completionPct) || 0));

  const to = req.body.status;
  if (to) {
    if (!canActionTransition(action.status, to)) throw ApiError.badRequest(`Cannot move ${action.status} → ${to}`);
    if (to === 'CLOSED' && action.verificationRequired && action.status !== 'VERIFIED') {
      throw ApiError.badRequest('This action requires independent verification before it can be closed');
    }
    if (to === 'CLOSED' && !action.verificationRequired && action.status !== 'COMPLETED' && action.status !== 'VERIFIED') {
      throw ApiError.badRequest('Complete this action before closing it');
    }
    // Verification enforces separation of duties (spec §16).
    if (to === 'VERIFIED') {
      const check = canVerifyAction(action, req.user.id);
      if (!check.ok) throw ApiError.forbidden(check.reason === 'separation-of-duties'
        ? 'You cannot verify an action you created, completed or are responsible for'
        : `Cannot verify: ${check.reason}`);
      data.verifiedById = req.user.id; data.verifiedAt = new Date();
    }
    if (to === 'COMPLETED') { data.completedById = req.user.id; data.completedAt = new Date(); data.completionPct = 100; }
    data.status = to;
  }
  // Write only from the status we validated against (verification and
  // closure rules above all depend on it).
  const moved = await prisma.correctiveAction.updateMany({ where: { id: action.id, status: action.status }, data });
  if (moved.count !== 1) throw ApiError.conflict('This action was just changed by someone else. Refresh and try again.');
  const updated = await prisma.correctiveAction.findUnique({ where: { id: action.id } });
  await logActivity({ userId: req.user.id, action: 'CAPA_UPDATE', entity: 'CorrectiveAction', entityId: action.id, metadata: { status: updated.status, pct: updated.completionPct }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});


// POST /sheq/investigations/:id/members — create a formal investigation team.
export const addInvestigationMember = asyncHandler(async (req, res) => {
  const inv = await prisma.sheqInvestigation.findUnique({ where: { id: req.params.id } });
  if (!inv) throw ApiError.notFound('Investigation not found');
  if (!(await canAccessCompany(req.user, inv.companyId))) throw ApiError.forbidden('No access to this company');
  if (!req.body.userId) throw ApiError.badRequest('userId is required');
  await assertCompanyUser(req.body.userId, inv.companyId, 'Investigation member');
  const member = await prisma.sheqInvestigationMember.upsert({
    where: { investigationId_userId: { investigationId: inv.id, userId: req.body.userId } },
    update: { role: req.body.role || 'MEMBER', responsibility: req.body.responsibility || null },
    create: { investigationId: inv.id, userId: req.body.userId, role: req.body.role || 'MEMBER', responsibility: req.body.responsibility || null, addedById: req.user.id },
  });
  if (member.userId !== req.user.id) await notify({ userId: member.userId, type: 'SHEQ', title: `Investigation team · ${inv.investigationNumber}`, message: 'You were added to a SHEQ investigation team.', link: `/sheq/cases/${inv.reportId}` }).catch(() => {});
  await logActivity({ userId: req.user.id, action: 'INVESTIGATION_MEMBER_ADD', entity: 'SheqInvestigationMember', entityId: member.id, metadata: { investigationId: inv.id, role: member.role }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: member });
});

// POST /sheq/reports/:id/witnesses — structured witness statement.
export const addWitnessStatement = asyncHandler(async (req, res) => {
  const report = await loadReport(req.params.id, req.user);
  if (!req.body.witnessName || !req.body.statement) throw ApiError.badRequest('witnessName and statement are required');
  await assertCompanyRecord(prisma.employee, req.body.witnessEmployeeId, report.companyId, 'Witness employee');
  await assertCompanyRecord(prisma.driverProfile, req.body.witnessDriverId, report.companyId, 'Witness driver');
  const inv = await prisma.sheqInvestigation.findFirst({ where: { reportId: report.id }, orderBy: { createdAt: 'desc' } });
  const row = await prisma.sheqWitnessStatement.create({ data: {
    reportId: report.id, investigationId: inv?.id || null, witnessName: req.body.witnessName,
    witnessEmployeeId: req.body.witnessEmployeeId || null, witnessDriverId: req.body.witnessDriverId || null,
    contactRef: req.body.contactRef || null, statement: req.body.statement, statementAt: req.body.statementAt ? new Date(req.body.statementAt) : new Date(),
    signedAt: req.body.signed ? new Date() : null, signatureKey: req.body.signatureKey || null, recordedById: req.user.id,
  } });
  await logActivity({ userId: req.user.id, action: 'INVESTIGATION_WITNESS_ADD', entity: 'SheqWitnessStatement', entityId: row.id, metadata: { reportId: report.id }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

// POST /sheq/investigations/:id/evidence — evidence index. File uploads remain
// on the authoritative ServiceReport attachment endpoint; this index can point
// to those files, GPS/telematics refs, police refs, Workshop records, etc.
export const addInvestigationEvidence = asyncHandler(async (req, res) => {
  const inv = await prisma.sheqInvestigation.findUnique({ where: { id: req.params.id } });
  if (!inv) throw ApiError.notFound('Investigation not found');
  if (!(await canAccessCompany(req.user, inv.companyId))) throw ApiError.forbidden('No access to this company');
  if (!req.body.type || !req.body.title) throw ApiError.badRequest('type and title are required');
  const row = await prisma.sheqInvestigationEvidence.create({ data: {
    investigationId: inv.id, reportId: inv.reportId, type: req.body.type, title: req.body.title, description: req.body.description || null,
    fileKey: req.body.fileKey || null, externalRef: req.body.externalRef || null,
    gpsLat: req.body.gpsLat === '' || req.body.gpsLat == null ? null : Number(req.body.gpsLat),
    gpsLng: req.body.gpsLng === '' || req.body.gpsLng == null ? null : Number(req.body.gpsLng),
    collectedAt: req.body.collectedAt ? new Date(req.body.collectedAt) : new Date(), collectedById: req.user.id,
  } });
  await logActivity({ userId: req.user.id, action: 'INVESTIGATION_EVIDENCE_ADD', entity: 'SheqInvestigationEvidence', entityId: row.id, metadata: { investigationId: inv.id, type: row.type }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});
