import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { accessibleCompanyIds, canAccessCompany } from '../../utils/companyScope.js';
import { expiryStatus, nextAuditNumber, nextDocumentNumber } from '../../services/sheq/registers.service.js';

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
function register(model, entity, mapCreate, { withExpiry } = {}) {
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
    await logActivity({ userId: req.user.id, action: 'CREATE', entity, entityId: row.id, metadata: {}, ipAddress: req.ip });
    res.status(201).json({ success: true, data: row });
  });
  return { list, create };
}

// PPE (§25)
export const ppe = register('ppeIssue', 'PpeIssue', (req) => {
  if (!req.body.ppeType) throw ApiError.badRequest('ppeType is required');
  return { ppeType: req.body.ppeType, employeeId: req.body.employeeId || null, driverId: req.body.driverId || null, quantity: Number(req.body.quantity) || 1, size: req.body.size || null, condition: req.body.condition || null, replacementDue: date(req.body.replacementDue), expiryDate: date(req.body.expiryDate), issuedById: req.user.id };
}, { withExpiry: true });

// Compliance register (§27)
export const compliance = register('complianceRequirement', 'ComplianceRequirement', (req) => {
  if (!req.body.requirement) throw ApiError.badRequest('requirement is required');
  const freq = req.body.reviewFrequencyDays ? Number(req.body.reviewFrequencyDays) : null;
  return { requirement: req.body.requirement, regulation: req.body.regulation || null, licenceRef: req.body.licenceRef || null, responsibleId: req.body.responsibleId || null, effectiveDate: date(req.body.effectiveDate), expiryDate: date(req.body.expiryDate), status: req.body.status || 'PENDING', reviewFrequencyDays: freq, nextReviewAt: freq ? new Date(Date.now() + freq * 864e5) : null, actionRequired: req.body.actionRequired || null };
}, { withExpiry: true });

// Controlled documents (§28)
export const documents = register('controlledDocument', 'ControlledDocument', async (req) => {
  if (!req.body.title) throw ApiError.badRequest('title is required');
  return { documentNumber: await nextDocumentNumber(), title: req.body.title, category: req.body.category || 'PROCEDURE', version: Number(req.body.version) || 1, ownerId: req.body.ownerId || null, approverId: req.body.approverId || null, effectiveDate: date(req.body.effectiveDate), reviewDate: date(req.body.reviewDate), expiryDate: date(req.body.expiryDate), status: req.body.status || 'DRAFT', acknowledgementRequired: !!req.body.acknowledgementRequired };
}, { withExpiry: true });

// Training requirements (§26)
export const training = register('sheqTrainingRequirement', 'SheqTrainingRequirement', (req) => {
  if (!req.body.trainingName) throw ApiError.badRequest('trainingName is required');
  return { trainingName: req.body.trainingName, employeeId: req.body.employeeId || null, required: req.body.required !== false, completedAt: date(req.body.completedAt), expiryDate: date(req.body.expiryDate), status: req.body.status || 'PENDING' };
}, { withExpiry: true });

// Emergency drills (§24)
export const drills = register('emergencyDrill', 'EmergencyDrill', (req) => {
  if (!req.body.drillType) throw ApiError.badRequest('drillType is required');
  return { drillType: req.body.drillType, location: req.body.location || null, scheduledFor: date(req.body.scheduledFor), conductedAt: date(req.body.conductedAt), attendeeCount: req.body.attendeeCount != null ? Number(req.body.attendeeCount) : null, findings: req.body.findings || null, conductedById: req.body.conductedById || null };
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
  const audit = await prisma.sheqAudit.create({ data: {
    auditNumber: await nextAuditNumber(), companyId, planId: req.body.planId || null, title: req.body.title, scope: req.body.scope || null,
    criteria: req.body.criteria || null, siteId: req.body.siteId || null, departmentId: req.body.departmentId || null,
    leadAuditorId: req.body.leadAuditorId || null, scheduledFor: date(req.body.scheduledFor), status: req.body.status || 'PLANNED', createdById: req.user.id,
  } });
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
