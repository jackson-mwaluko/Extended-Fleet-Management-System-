import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { accessibleCompanyIds, canAccessCompany } from '../../utils/companyScope.js';
import { nextAssessmentNumber, nextInspectionNumber, assessRisk, tallyInspection } from '../../services/sheq/risk.service.js';

async function scopeWhere(req) {
  const ids = await accessibleCompanyIds(req.user);
  return ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
}
function resolveCompany(req) {
  const companyId = req.body.companyId || req.actingCompanyId;
  if (!companyId) throw ApiError.badRequest('companyId is required');
  return companyId;
}

// ── Hazard register (§18) ────────────────────────────────────────────────────
export const listHazards = asyncHandler(async (req, res) => {
  const where = await scopeWhere(req);
  if (req.query.category) where.category = req.query.category;
  const rows = await prisma.hazardRegister.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500 });
  res.json({ success: true, data: rows });
});
export const createHazard = asyncHandler(async (req, res) => {
  const companyId = resolveCompany(req);
  if (!(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('No access to this company');
  if (!req.body.name || !req.body.category) throw ApiError.badRequest('name and category are required');
  const freq = req.body.reviewFrequencyDays ? Number(req.body.reviewFrequencyDays) : null;
  const h = await prisma.hazardRegister.create({ data: {
    companyId, name: req.body.name, category: req.body.category, description: req.body.description || null,
    siteId: req.body.siteId || null, departmentId: req.body.departmentId || null, relatedTask: req.body.relatedTask || null,
    existingControls: req.body.existingControls || null, riskScore: req.body.riskScore ?? null, ownerId: req.body.ownerId || null,
    reviewFrequencyDays: freq, nextReviewAt: freq ? new Date(Date.now() + freq * 864e5) : null, createdById: req.user.id,
  } });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'HazardRegister', entityId: h.id, metadata: { category: h.category }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: h });
});

// ── Risk assessment (§17) ────────────────────────────────────────────────────
export const listAssessments = asyncHandler(async (req, res) => {
  const where = await scopeWhere(req);
  if (req.query.status) where.status = req.query.status;
  const rows = await prisma.riskAssessment.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500, include: { controls: true } });
  res.json({ success: true, data: rows });
});
export const createAssessment = asyncHandler(async (req, res) => {
  const companyId = resolveCompany(req);
  if (!(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('No access to this company');
  const { title, likelihood, impact } = req.body;
  if (!title || likelihood == null || impact == null) throw ApiError.badRequest('title, likelihood and impact are required');
  const matrixSize = req.body.matrixSize === 3 ? 3 : 5;
  let initial;
  try { initial = assessRisk(Number(likelihood), Number(impact), matrixSize); }
  catch (e) { throw ApiError.badRequest(e.message); }

  // Residual (optional).
  let residual = { residualScore: null, residualRating: null };
  if (req.body.residualLikelihood != null && req.body.residualImpact != null) {
    try { const r = assessRisk(Number(req.body.residualLikelihood), Number(req.body.residualImpact), matrixSize); residual = { residualScore: r.score, residualRating: r.rating }; }
    catch (e) { throw ApiError.badRequest(`Residual: ${e.message}`); }
  }

  const ra = await prisma.riskAssessment.create({ data: {
    assessmentNumber: await nextAssessmentNumber(), companyId, type: req.body.type || 'GENERAL_WORKPLACE', title,
    hazardId: req.body.hazardId || null, hazard: req.body.hazard || null, whoMayBeHarmed: req.body.whoMayBeHarmed || null,
    existingControls: req.body.existingControls || null, matrixSize, likelihood: Number(likelihood), impact: Number(impact),
    initialScore: initial.score, initialRating: initial.rating, additionalControls: req.body.additionalControls || null,
    responsibleUserId: req.body.responsibleUserId || null, targetDate: req.body.targetDate ? new Date(req.body.targetDate) : null,
    residualLikelihood: req.body.residualLikelihood != null ? Number(req.body.residualLikelihood) : null,
    residualImpact: req.body.residualImpact != null ? Number(req.body.residualImpact) : null,
    residualScore: residual.residualScore, residualRating: residual.residualRating,
    reviewDate: req.body.reviewDate ? new Date(req.body.reviewDate) : null, createdById: req.user.id,
  } });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'RiskAssessment', entityId: ra.id, metadata: { score: ra.initialScore, rating: ra.initialRating }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: ra });
});

// ── Inspections (§19) ────────────────────────────────────────────────────────
export const listTemplates = asyncHandler(async (req, res) => {
  const ids = await accessibleCompanyIds(req.user);
  const or = [{ companyId: null }];
  if (ids === 'ALL') or.push({ companyId: { not: null } }); else or.push({ companyId: { in: ids.length ? ids : ['__none__'] } });
  const rows = await prisma.inspectionTemplate.findMany({ where: { isActive: true, OR: or }, orderBy: { name: 'asc' } });
  res.json({ success: true, data: rows });
});
export const createTemplate = asyncHandler(async (req, res) => {
  if (!req.body.name || !req.body.inspectionType || !Array.isArray(req.body.items)) throw ApiError.badRequest('name, inspectionType and items[] are required');
  const companyId = req.body.companyId || req.actingCompanyId || null;
  if (companyId && !(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('No access to this company');
  const t = await prisma.inspectionTemplate.create({ data: { companyId, name: req.body.name, inspectionType: req.body.inspectionType, items: req.body.items, createdById: req.user.id } });
  res.status(201).json({ success: true, data: t });
});

export const listInspections = asyncHandler(async (req, res) => {
  const where = await scopeWhere(req);
  if (req.query.status) where.status = req.query.status;
  const rows = await prisma.inspection.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500, include: { _count: { select: { findings: true } } } });
  res.json({ success: true, data: rows });
});

// POST /sheq/inspections — perform an inspection (findings computed → score).
export const createInspection = asyncHandler(async (req, res) => {
  const companyId = resolveCompany(req);
  if (!(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('No access to this company');
  if (!req.body.inspectionType) throw ApiError.badRequest('inspectionType is required');
  const findings = Array.isArray(req.body.findings) ? req.body.findings : [];
  const tally = tallyInspection(findings);
  const completed = findings.length > 0;

  const insp = await prisma.inspection.create({ data: {
    inspectionNumber: await nextInspectionNumber(), companyId, templateId: req.body.templateId || null, inspectionType: req.body.inspectionType,
    siteId: req.body.siteId || null, location: req.body.location || null, inspectorId: req.body.inspectorId || req.user.id,
    scheduledFor: req.body.scheduledFor ? new Date(req.body.scheduledFor) : null, performedAt: completed ? new Date() : null,
    status: completed ? 'COMPLETED' : 'SCHEDULED', score: tally.score, passCount: tally.passCount, failCount: tally.failCount, naCount: tally.naCount,
    notes: req.body.notes || null, createdById: req.user.id,
    findings: { create: findings.map((f) => ({ itemText: f.itemText || '', result: f.result || 'NOT_APPLICABLE', comment: f.comment || null, severity: f.severity || null, responsibleUserId: f.responsibleUserId || null, dueDate: f.dueDate ? new Date(f.dueDate) : null })) },
  }, include: { findings: true } });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'Inspection', entityId: insp.id, metadata: { type: insp.inspectionType, score: insp.score, fails: insp.failCount }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: insp });
});

export const getInspection = asyncHandler(async (req, res) => {
  const insp = await prisma.inspection.findUnique({ where: { id: req.params.id }, include: { findings: true } });
  if (!insp) throw ApiError.notFound('Inspection not found');
  if (!(await canAccessCompany(req.user, insp.companyId))) throw ApiError.forbidden('No access to this company');
  res.json({ success: true, data: insp });
});
