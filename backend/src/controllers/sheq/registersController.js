import prisma from '../../config/prisma.js';
import { eventWhen } from '../../services/sheq/sheqEventNotice.service.js';
import { notify } from '../../services/notification.service.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { accessibleCompanyIds, canAccessCompany } from '../../utils/companyScope.js';
import { expiryStatus, nextAuditNumber, nextDocumentNumber } from '../../services/sheq/registers.service.js';
import { assertCompanyUser, assertCompanyRecord, assertSiteDepartment } from '../../services/sheq/referenceValidation.service.js';
import { decideOperationalApproval, notifyOperationalApprovers, operationalLevels, operationalView, startOperationalApproval } from '../../services/approvals/operational.service.js';

async function scope(req) {
  const ids = await accessibleCompanyIds(req.user);
  return ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
}
function company(req) {
  const c = req.body.companyId || req.actingCompanyId;
  if (!c) throw ApiError.badRequest('companyId is required');
  return c;
}
async function guard(req, companyId) {
  if (!(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('No access to this company');
}
const date = (v) => (v ? new Date(v) : null);

// Generic list/create builder for the simple registers.
function register(model, entity, mapCreate, { withExpiry, afterCreate } = {}) {
  const list = asyncHandler(async (req, res) => {
    const where = await scope(req);
    if (req.query.status) where.status = req.query.status;
    const rows = await prisma[model].findMany({ where, orderBy: { createdAt: 'desc' }, take: 500 });
    const data = withExpiry ? rows.map((r) => ({ ...r, expiryStatus: expiryStatus(r.expiryDate || r.nextReviewAt || r.replacementDue) })) : rows;
    res.json({ success: true, data });
  });
  const create = asyncHandler(async (req, res) => {
    const companyId = company(req); await guard(req, companyId);
    const payload = await mapCreate(req, companyId);
    const row = await prisma[model].create({ data: { ...payload, companyId, createdById: req.user.id } });
    if (afterCreate) await afterCreate(row, req).catch(() => {});
    await logActivity({ userId: req.user.id, action: 'CREATE', entity, entityId: row.id, metadata: {}, ipAddress: req.ip });
    res.status(201).json({ success: true, data: row });
  });
  return { list, create };
}

// PPE (§25)
export const ppe = register('ppeIssue', 'PpeIssue', async (req, companyId) => {
  if (!req.body.ppeType) throw ApiError.badRequest('ppeType is required');
  if (!req.body.employeeId && !req.body.driverId) throw ApiError.badRequest('employeeId or driverId is required');
  await assertCompanyRecord(prisma.employee, req.body.employeeId, companyId, 'Employee');
  await assertCompanyRecord(prisma.driverProfile, req.body.driverId, companyId, 'Driver');
  return { ppeType: req.body.ppeType, employeeId: req.body.employeeId || null, driverId: req.body.driverId || null, quantity: Number(req.body.quantity) || 1, size: req.body.size || null, condition: req.body.condition || null, replacementDue: date(req.body.replacementDue), expiryDate: date(req.body.expiryDate), issuedById: req.user.id };
}, { withExpiry: true });

// Compliance register (§27)
export const compliance = register('complianceRequirement', 'ComplianceRequirement', async (req, companyId) => {
  if (!req.body.requirement) throw ApiError.badRequest('requirement is required');
  await assertCompanyUser(req.body.responsibleId, companyId, 'Responsible user');
  const freq = req.body.reviewFrequencyDays ? Number(req.body.reviewFrequencyDays) : null;
  return { requirement: req.body.requirement, regulation: req.body.regulation || null, licenceRef: req.body.licenceRef || null, responsibleId: req.body.responsibleId || null, effectiveDate: date(req.body.effectiveDate), expiryDate: date(req.body.expiryDate), status: req.body.status || 'PENDING', reviewFrequencyDays: freq, nextReviewAt: freq ? new Date(Date.now() + freq * 864e5) : null, actionRequired: req.body.actionRequired || null };
}, { withExpiry: true });

// Controlled documents (§28)
async function documentApproval(tx, companyId, approverId) {
  if (approverId) return null;
  return startOperationalApproval(await operationalLevels(tx, companyId, 'sheqDocument'), 'sheqDocument');
}

const tellDocumentLevel = (doc, revision) => notifyOperationalApprovers(revision.approvalProgress, doc.companyId, revision.submittedById, {
  title: `Review ${doc.documentNumber} version ${revision.version}`, link: '/sheq/registers?tab=documents', type: 'SHEQ',
}).catch(() => null);

export const documents = {
  list: asyncHandler(async (req, res) => {
    const where = await scope(req);
    const rows = await prisma.controlledDocument.findMany({ where, orderBy: { updatedAt: 'desc' }, take: 500, include: { revisions: { orderBy: { version: 'desc' }, include: { _count: { select: { acknowledgements: true } }, acknowledgements: { where: { userId: req.user.id }, select: { id: true } } } } } });
    res.json({ success: true, data: rows.map((row) => ({ ...row, expiryStatus: expiryStatus(row.expiryDate || row.reviewDate),
      revisions: row.revisions.map(({ approvalProgress, ...revision }) => ({ ...revision, approval: operationalView(approvalProgress, req.user, revision.submittedById) })),
    })) });
  }),
  create: asyncHandler(async (req, res) => {
    const companyId = company(req); await guard(req, companyId);
    if (!req.body.title) throw ApiError.badRequest('title is required');
    await assertCompanyUser(req.body.ownerId, companyId, 'Document owner');
    await assertCompanyUser(req.body.approverId, companyId, 'Document approver');
    const { row, revision } = await prisma.$transaction(async (tx) => {
      const initialStatus = req.body.fileKey ? 'UNDER_REVIEW' : 'DRAFT';
      const document = await tx.controlledDocument.create({ data: {
        documentNumber: await nextDocumentNumber(), companyId, title: req.body.title, category: req.body.category || 'PROCEDURE', version: 1,
        ownerId: req.body.ownerId || null, approverId: req.body.approverId || null, effectiveDate: date(req.body.effectiveDate),
        reviewDate: date(req.body.reviewDate), expiryDate: date(req.body.expiryDate), status: initialStatus, fileKey: req.body.fileKey || null,
        acknowledgementRequired: !!req.body.acknowledgementRequired, createdById: req.user.id,
      } });
      const approvalProgress = document.fileKey ? await documentApproval(tx, companyId, document.approverId) : null;
      const revision = await tx.controlledDocumentRevision.create({ data: { documentId: document.id, version: 1, fileKey: document.fileKey, status: initialStatus, submittedById: req.user.id, changeSummary: 'Initial issue', ...(approvalProgress && { approvalProgress }) } });
      return { row: document, revision };
    });
    await tellDocumentLevel(row, revision);
    await logActivity({ userId: req.user.id, action: 'SHEQ_DOCUMENT_CREATE', entity: 'ControlledDocument', entityId: row.id, metadata: {}, ipAddress: req.ip });
    res.status(201).json({ success: true, data: row });
  }),
};

export const createDocumentRevision = asyncHandler(async (req, res) => {
  const document = await prisma.controlledDocument.findUnique({ where: { id: req.params.id } });
  if (!document) throw ApiError.notFound('Controlled document not found');
  await guard(req, document.companyId);
  if (document.status === 'UNDER_REVIEW') throw ApiError.conflict('A revision is already waiting for approval');
  if (!req.body.fileKey) throw ApiError.badRequest('Upload the revised document before submitting it');
  // Lock the document, then re-check and number the revision under the lock:
  // two simultaneous submissions can't both open a review or share a version.
  const revision = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "ControlledDocument" WHERE id = ${document.id} FOR UPDATE`;
    const current = await tx.controlledDocument.findUnique({ where: { id: document.id } });
    if (current.status === 'UNDER_REVIEW') throw ApiError.conflict('A revision is already waiting for approval');
    const latest = await tx.controlledDocumentRevision.findFirst({ where: { documentId: document.id }, orderBy: { version: 'desc' }, select: { version: true } });
    const version = Math.max(current.version, latest?.version || 0) + 1;
    const approvalProgress = await documentApproval(tx, current.companyId, current.approverId);
    const created = await tx.controlledDocumentRevision.create({ data: { documentId: document.id, version, fileKey: req.body.fileKey, changeSummary: req.body.changeSummary || null, status: 'UNDER_REVIEW', submittedById: req.user.id, ...(approvalProgress && { approvalProgress }) } });
    await tx.controlledDocument.update({ where: { id: document.id }, data: { status: 'UNDER_REVIEW' } });
    return created;
  });
  await tellDocumentLevel(document, revision);
  await logActivity({ userId: req.user.id, action: 'SHEQ_DOCUMENT_REVISION_SUBMIT', entity: 'ControlledDocument', entityId: document.id, metadata: { version: revision.version }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: revision });
});

// Lock the document and confirm the revision is still the one under review.
// Approve and reject both go through this, so they can't both decide the
// same revision. Returns the document as it is now, with its revisions.
async function lockDocumentRevisionUnderReview(tx, documentId, revisionId) {
  await tx.$executeRaw`SELECT id FROM "ControlledDocument" WHERE id = ${documentId} FOR UPDATE`;
  const fresh = await tx.controlledDocument.findUnique({ where: { id: documentId }, include: { revisions: true } });
  const current = fresh?.revisions.find((item) => item.id === revisionId);
  if (!current || current.status !== 'UNDER_REVIEW') throw ApiError.conflict('This revision was just approved or rejected by someone else. Refresh to see the result.');
  return fresh;
}

export const approveDocumentRevision = asyncHandler(async (req, res) => {
  const document = await prisma.controlledDocument.findUnique({ where: { id: req.params.id }, include: { revisions: true } });
  if (!document) throw ApiError.notFound('Controlled document not found');
  await guard(req, document.companyId);
  const revision = document.revisions.find((item) => item.id === req.params.revisionId);
  if (!revision || revision.status !== 'UNDER_REVIEW') throw ApiError.badRequest('Revision is not awaiting approval');
  if (revision.version <= document.version && document.status !== 'UNDER_REVIEW') throw ApiError.conflict('Only the current submitted revision may be approved');
  if (!revision.fileKey) throw ApiError.badRequest('A document file is required before approval');
  if (document.approverId && document.approverId !== req.user.id) throw ApiError.forbidden('Only the assigned approver may approve this revision');
  if (revision.submittedById === req.user.id) throw ApiError.forbidden('The person who submitted a revision cannot approve it');
  const approval = await prisma.$transaction(async (tx) => {
    const fresh = await lockDocumentRevisionUnderReview(tx, document.id, revision.id);
    const current = fresh.revisions.find((item) => item.id === revision.id);
    const approval = decideOperationalApproval(current.approvalProgress, req.user, current.submittedById, { note: req.body.note });
    if (!approval.final) {
      await tx.controlledDocumentRevision.update({ where: { id: current.id }, data: { approvalProgress: approval.progress } });
      return approval;
    }
    await tx.controlledDocumentRevision.updateMany({ where: { documentId: document.id, status: 'ACTIVE' }, data: { status: 'SUPERSEDED' } });
    await tx.controlledDocumentRevision.update({ where: { id: revision.id }, data: { status: 'ACTIVE', approvedById: req.user.id, approvedAt: new Date(), ...(approval.progress && { approvalProgress: approval.progress }) } });
    await tx.controlledDocument.update({ where: { id: document.id }, data: { status: 'ACTIVE', version: revision.version, fileKey: revision.fileKey, effectiveDate: date(req.body.effectiveDate) || document.effectiveDate } });
    return approval;
  });
  if (!approval.final) await tellDocumentLevel(document, { ...revision, approvalProgress: approval.progress });
  await logActivity({ userId: req.user.id, action: approval.final ? 'SHEQ_DOCUMENT_APPROVE' : 'APPROVE_STEP', entity: 'ControlledDocument', entityId: document.id, metadata: { version: revision.version }, ipAddress: req.ip });
  res.json({ success: true, data: { ...document, status: approval.final ? 'ACTIVE' : 'UNDER_REVIEW', version: approval.final ? revision.version : document.version } });
});

export const rejectDocumentRevision = asyncHandler(async (req, res) => {
  const document = await prisma.controlledDocument.findUnique({ where: { id: req.params.id }, include: { revisions: true } });
  if (!document) throw ApiError.notFound('Controlled document not found');
  await guard(req, document.companyId);
  const revision = document.revisions.find((item) => item.id === req.params.revisionId);
  if (!revision || revision.status !== 'UNDER_REVIEW') throw ApiError.badRequest('Revision is not awaiting review');
  if (revision.version <= document.version && document.status !== 'UNDER_REVIEW') throw ApiError.conflict('Only the current submitted revision may be rejected');
  if (!String(req.body.reason || '').trim()) throw ApiError.badRequest('A rejection reason is required');
  if (document.approverId && document.approverId !== req.user.id) throw ApiError.forbidden('Only the assigned approver may reject this revision');
  if (revision.submittedById === req.user.id) throw ApiError.forbidden('The person who submitted a revision cannot reject it');
  const active = await prisma.$transaction(async (tx) => {
    const fresh = await lockDocumentRevisionUnderReview(tx, document.id, revision.id);
    const current = fresh.revisions.find((item) => item.id === revision.id);
    decideOperationalApproval(current.approvalProgress, req.user, current.submittedById, { reject: true });
    const active = fresh.revisions.filter((item) => item.status === 'ACTIVE').sort((a, b) => b.version - a.version)[0];
    await tx.controlledDocumentRevision.update({ where: { id: revision.id }, data: { status: 'REJECTED', changeSummary: `${revision.changeSummary || ''}${revision.changeSummary ? '\n' : ''}Rejected: ${String(req.body.reason).trim()}` } });
    await tx.controlledDocument.update({ where: { id: document.id }, data: { status: active ? 'ACTIVE' : 'DRAFT', version: active?.version || fresh.version, fileKey: active?.fileKey || null } });
    return active;
  });
  await logActivity({ userId: req.user.id, action: 'SHEQ_DOCUMENT_REJECT', entity: 'ControlledDocument', entityId: document.id, metadata: { version: revision.version }, ipAddress: req.ip });
  res.json({ success: true, data: { id: document.id, status: active ? 'ACTIVE' : 'DRAFT', rejectedVersion: revision.version } });
});

export const acknowledgeDocument = asyncHandler(async (req, res) => {
  const document = await prisma.controlledDocument.findUnique({ where: { id: req.params.id }, include: { revisions: { where: { status: 'ACTIVE' }, orderBy: { version: 'desc' }, take: 1 } } });
  if (!document) throw ApiError.notFound('Controlled document not found');
  await guard(req, document.companyId);
  if (!document.acknowledgementRequired) throw ApiError.badRequest('This document does not require acknowledgement');
  const revision = document.revisions[0];
  if (!revision) throw ApiError.badRequest('There is no active approved revision to acknowledge');
  const acknowledgement = await prisma.controlledDocumentAcknowledgement.upsert({ where: { revisionId_userId: { revisionId: revision.id, userId: req.user.id } }, create: { revisionId: revision.id, userId: req.user.id }, update: { acknowledgedAt: new Date() } });
  await logActivity({ userId: req.user.id, action: 'SHEQ_DOCUMENT_ACKNOWLEDGE', entity: 'ControlledDocument', entityId: document.id, metadata: { version: revision.version }, ipAddress: req.ip });
  res.json({ success: true, data: acknowledgement });
});

export const listDocumentAcknowledgements = asyncHandler(async (req, res) => {
  const document = await prisma.controlledDocument.findUnique({ where: { id: req.params.id }, include: { revisions: { orderBy: { version: 'desc' }, include: { acknowledgements: { orderBy: { acknowledgedAt: 'desc' } } } } } });
  if (!document) throw ApiError.notFound('Controlled document not found');
  await guard(req, document.companyId);
  const ids = [...new Set(document.revisions.flatMap((revision) => revision.acknowledgements.map((ack) => ack.userId)))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, email: true } }) : [];
  const byId = new Map(users.map((user) => [user.id, user]));
  res.json({ success: true, data: document.revisions.map((revision) => ({
    version: revision.version, status: revision.status,
    acknowledgements: revision.acknowledgements.map((ack) => ({ ...ack, user: byId.get(ack.userId) || null })),
  })) });
});

// Training requirements (§26)
export const training = register('sheqTrainingRequirement', 'SheqTrainingRequirement', async (req, companyId) => {
  if (!req.body.trainingName) throw ApiError.badRequest('trainingName is required');
  if (!!req.body.employeeId === !!req.body.driverId) throw ApiError.badRequest('Provide exactly one employeeId or driverId');
  await assertCompanyRecord(prisma.employee, req.body.employeeId, companyId, 'Employee');
  await assertCompanyRecord(prisma.driverProfile, req.body.driverId, companyId, 'Driver');
  return { trainingName: req.body.trainingName, employeeId: req.body.employeeId || null, driverId: req.body.driverId || null, evidenceKey: req.body.evidenceKey || null, required: req.body.required !== false, completedAt: date(req.body.completedAt), expiryDate: date(req.body.expiryDate), status: req.body.status || 'PENDING' };
}, { withExpiry: true });

// Emergency drills (§24)
export const drills = register('emergencyDrill', 'EmergencyDrill', async (req, companyId) => {
  if (!req.body.drillType) throw ApiError.badRequest('drillType is required');
  await assertCompanyUser(req.body.conductedById, companyId, 'Drill conductor');
  return { drillType: req.body.drillType, location: req.body.location || null, scheduledFor: date(req.body.scheduledFor), conductedAt: date(req.body.conductedAt), attendeeCount: req.body.attendeeCount != null ? Number(req.body.attendeeCount) : null, findings: req.body.findings || null, conductedById: req.body.conductedById || null };
}, {
  // Tell the person running a planned drill; they are reminded again the day before.
  afterCreate: async (row, req) => {
    if (!row.conductedById || row.conductedAt || row.conductedById === req.user.id) return;
    const when = row.scheduledFor ? ` on ${eventWhen(row.scheduledFor)}${row.location ? ` at ${row.location}` : ''}` : '';
    await notify({ userId: row.conductedById, type: 'SHEQ', title: 'You will run an emergency drill', message: `${String(row.drillType).replace(/_/g, ' ').toLowerCase()} drill${when}.`, link: '/sheq/governance' });
  },
});

// ── Audit management (§20) — plan, audit, findings ───────────────────────────
export const listAudits = asyncHandler(async (req, res) => {
  const where = await scope(req);
  if (req.query.status) where.status = req.query.status;
  const rows = await prisma.sheqAudit.findMany({ where, orderBy: { createdAt: 'desc' }, take: 300, include: { _count: { select: { findings: true } } } });
  res.json({ success: true, data: rows });
});
export const createAudit = asyncHandler(async (req, res) => {
  const companyId = company(req); await guard(req, companyId);
  if (!req.body.title) throw ApiError.badRequest('title is required');
  await assertSiteDepartment(companyId, { siteId: req.body.siteId, departmentId: req.body.departmentId });
  await assertCompanyUser(req.body.leadAuditorId, companyId, 'Lead auditor');
  if (req.body.planId) await assertCompanyRecord(prisma.auditPlan, req.body.planId, companyId, 'Audit plan');
  const audit = await prisma.sheqAudit.create({ data: {
    auditNumber: await nextAuditNumber(), companyId, planId: req.body.planId || null, title: req.body.title, scope: req.body.scope || null,
    criteria: req.body.criteria || null, siteId: req.body.siteId || null, departmentId: req.body.departmentId || null,
    leadAuditorId: req.body.leadAuditorId || null, scheduledFor: date(req.body.scheduledFor), status: req.body.status || 'PLANNED', createdById: req.user.id,
  } });
  if (audit.leadAuditorId && audit.leadAuditorId !== req.user.id) {
    await notify({ userId: audit.leadAuditorId, type: 'SHEQ', title: 'You are lead auditor', message: `${audit.auditNumber} · ${audit.title}${audit.scheduledFor ? ` on ${eventWhen(audit.scheduledFor)}` : ''}.`, link: '/sheq/registers' }).catch(() => {});
  }
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'SheqAudit', entityId: audit.id, metadata: {}, ipAddress: req.ip });
  res.status(201).json({ success: true, data: audit });
});
export const getAudit = asyncHandler(async (req, res) => {
  const audit = await prisma.sheqAudit.findUnique({ where: { id: req.params.id }, include: { findings: { orderBy: { createdAt: 'asc' } } } });
  if (!audit) throw ApiError.notFound('Audit not found');
  await guard(req, audit.companyId);
  res.json({ success: true, data: audit });
});
export const addAuditFinding = asyncHandler(async (req, res) => {
  const audit = await prisma.sheqAudit.findUnique({ where: { id: req.params.id } });
  if (!audit) throw ApiError.notFound('Audit not found');
  await guard(req, audit.companyId);
  if (!req.body.classification || !req.body.description) throw ApiError.badRequest('classification and description are required');
  await assertCompanyUser(req.body.responsibleId, audit.companyId, 'Finding owner');
  const f = await prisma.auditFinding.create({ data: { auditId: audit.id, classification: req.body.classification, description: req.body.description, clause: req.body.clause || null, responsibleId: req.body.responsibleId || null, dueDate: date(req.body.dueDate) } });
  res.status(201).json({ success: true, data: f });
});

// ── SHEQ-360 (§35) — one report with all its linked records ──────────────────
export const report360 = asyncHandler(async (req, res) => {
  const report = await prisma.serviceReport.findUnique({ where: { id: req.params.id }, include: { attachments: true, history: { orderBy: { createdAt: 'asc' } } } });
  if (!report) throw ApiError.notFound('Report not found');
  await guard(req, report.companyId);
  const isReporter = report.reporterId === req.user.id;
  const [comments, investigation, rootCauses, actions, workshopLink] = await Promise.all([
    prisma.serviceReportComment.findMany({ where: { reportId: report.id, ...(isReporter ? { isInternal: false } : {}) }, orderBy: { createdAt: 'asc' } }),
    prisma.sheqInvestigation.findFirst({ where: { reportId: report.id }, orderBy: { createdAt: 'desc' } }),
    prisma.rootCause.findMany({ where: { reportId: report.id } }),
    prisma.correctiveAction.findMany({ where: { reportId: report.id } }),
    prisma.workshopLink.findUnique({ where: { reportId: report.id } }).catch(() => null),
  ]);
  res.json({ success: true, data: { report: { ...report, comments }, investigation, rootCauses, actions, workshopLink, canManage: !isReporter } });
});
