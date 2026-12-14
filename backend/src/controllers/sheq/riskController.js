import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { accessibleCompanyIds, canAccessCompany } from '../../utils/companyScope.js';
import { nextAssessmentNumber, nextInspectionNumber, assessRisk, tallyInspection, normaliseFindings, priorityForSeverity } from '../../services/sheq/risk.service.js';
import { nextReportNumber } from '../../services/sheq/report.service.js';
import { nextActionNumber } from '../../services/sheq/investigation.service.js';
import { notify } from '../../services/notification.service.js';
import { assertCompanyUser, assertSiteDepartment, assertCompanyRecord } from '../../services/sheq/referenceValidation.service.js';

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
  await assertSiteDepartment(companyId, req.body);
  await assertCompanyUser(req.body.ownerId, companyId, 'Hazard owner');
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
  await assertCompanyRecord(prisma.hazardRegister, req.body.hazardId, companyId, 'Linked hazard');
  await assertCompanyUser(req.body.responsibleUserId, companyId, 'Responsible person');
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
  if (req.body.templateId) {
    const template = await prisma.inspectionTemplate.findFirst({ where: { id: req.body.templateId, isActive: true, OR: [{ companyId }, { companyId: null }] }, select: { id: true } });
    if (!template) throw ApiError.badRequest('Inspection template was not found in this company');
  }
  await assertSiteDepartment(companyId, { siteId: req.body.siteId });
  await assertCompanyUser(req.body.inspectorId, companyId, 'Inspector');
  const findings = normaliseFindings(req.body.findings);
  for (const finding of findings) await assertCompanyUser(finding.responsibleUserId, companyId, 'Finding owner');
  const tally = tallyInspection(findings);
  const completed = findings.length > 0;

  const insp = await prisma.inspection.create({ data: {
    inspectionNumber: await nextInspectionNumber(), companyId, templateId: req.body.templateId || null, inspectionType: req.body.inspectionType,
    siteId: req.body.siteId || null, location: req.body.location || null, inspectorId: req.body.inspectorId || req.user.id,
    scheduledFor: req.body.scheduledFor ? new Date(req.body.scheduledFor) : null, performedAt: completed ? new Date() : null,
    status: completed ? 'COMPLETED' : 'SCHEDULED', score: tally.score, passCount: tally.passCount, failCount: tally.failCount, naCount: tally.naCount,
    notes: req.body.notes || null, createdById: req.user.id,
    findings: { create: findings },
  }, include: { findings: true } });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'Inspection', entityId: insp.id, metadata: { type: insp.inspectionType, score: insp.score, fails: insp.failCount }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: insp });
});

// PATCH /sheq/inspections/:id/complete — record the checklist on a scheduled
// (or in-progress) inspection, e.g. one generated by a recurring schedule.
export const completeInspection = asyncHandler(async (req, res) => {
  const insp = await prisma.inspection.findUnique({ where: { id: req.params.id } });
  if (!insp) throw ApiError.notFound('Inspection not found');
  if (!(await canAccessCompany(req.user, insp.companyId))) throw ApiError.forbidden('No access to this company');
  if (!['SCHEDULED', 'IN_PROGRESS'].includes(insp.status)) throw ApiError.badRequest(`Inspection is already ${insp.status.toLowerCase()}`);
  const findings = normaliseFindings(req.body.findings).filter((f) => f.itemText);
  if (!findings.length) throw ApiError.badRequest('Record at least one checklist item');
  for (const finding of findings) await assertCompanyUser(finding.responsibleUserId, insp.companyId, 'Finding owner');
  const tally = tallyInspection(findings);
  // Lock the inspection and re-check it is still open, then replace the
  // findings and complete it in the same transaction: two people completing
  // it at once can't interleave their findings.
  const updated = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "Inspection" WHERE id = ${insp.id} FOR UPDATE`;
    const current = await tx.inspection.findUnique({ where: { id: insp.id } });
    if (!['SCHEDULED', 'IN_PROGRESS'].includes(current?.status)) throw ApiError.conflict(`Inspection was just ${String(current?.status || 'changed').toLowerCase()} by someone else`);
    return tx.inspection.update({ where: { id: insp.id }, data: {
      status: 'COMPLETED', performedAt: new Date(), inspectorId: current.inspectorId || req.user.id,
      score: tally.score, passCount: tally.passCount, failCount: tally.failCount, naCount: tally.naCount,
      location: req.body.location || current.location, notes: req.body.notes ?? current.notes,
      findings: { deleteMany: {}, create: findings },
    }, include: { findings: true } });
  });
  await logActivity({ userId: req.user.id, action: 'COMPLETE', entity: 'Inspection', entityId: insp.id, metadata: { score: updated.score, fails: updated.failCount }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// POST /sheq/inspections/:id/findings/:findingId/action — a failed checklist
// item becomes a SHEQ case plus a corrective action (every CAPA belongs to a
// case). The finding links to both, so raising it twice is refused.
// A SHEQ record that needs a repair on a truck opens a workshop request (phase 4).
// The record is saved either way; a failure here comes back as workshopError.
async function toWorkshop(kind, id, body, user) {
  if (!body?.sendToWorkshop) return {};
  try {
    const { sheqWorkshopRequest } = await import('../../services/workshop/integrations.service.js');
    const out = await sheqWorkshopRequest(kind, id, { vehicleId: body.vehicleId || null, operationalImpact: body.operationalImpact || undefined }, user);
    return { workshopJob: { id: out.job.id, jobNumber: out.job.jobNumber, status: out.job.status, created: out.created } };
  } catch (err) { return { workshopError: err.message }; }
}

export const raiseFindingAction = asyncHandler(async (req, res) => {
  const finding = await prisma.inspectionFinding.findUnique({ where: { id: req.params.findingId }, include: { inspection: true } });
  if (!finding || finding.inspectionId !== req.params.id) throw ApiError.notFound('Finding not found');
  const insp = finding.inspection;
  if (!(await canAccessCompany(req.user, insp.companyId))) throw ApiError.forbidden('No access to this company');
  if (finding.result !== 'FAIL') throw ApiError.badRequest('Only failed items need a corrective action');
  if (finding.correctiveActionId) throw ApiError.badRequest('A corrective action was already raised for this finding');

  const severity = req.body.severity || finding.severity || 'MODERATE';
  await assertCompanyUser(req.body.responsibleUserId || finding.responsibleUserId, insp.companyId, 'Corrective action owner');
  const reportNumber = finding.serviceReportId ? null : await nextReportNumber();
  const actionNumber = await nextActionNumber();
  // Lock the finding and re-check it under the lock, so a double click
  // raises one case + action, not two.
  const { report, action } = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "InspectionFinding" WHERE id = ${finding.id} FOR UPDATE`;
    const current = await tx.inspectionFinding.findUnique({ where: { id: finding.id } });
    if (current?.correctiveActionId) throw ApiError.conflict('A corrective action was already raised for this finding');
    const serviceReportId = current?.serviceReportId || finding.serviceReportId;
    const report = serviceReportId
      ? await tx.serviceReport.findFirst({ where: { id: serviceReportId, companyId: insp.companyId } })
      : await tx.serviceReport.create({ data: {
        reportNumber: reportNumber || await nextReportNumber(), companyId: insp.companyId, serviceArea: 'SAFETY', responsibleArea: 'SAFETY',
        categoryCode: 'INSPECTION_FINDING', categoryLabel: 'Inspection finding', location: insp.location,
        reporterId: req.user.id, assignedToId: req.user.id, severity, urgency: ['SERIOUS', 'CRITICAL'].includes(severity) ? 'HIGH' : 'MEDIUM', status: 'ASSIGNED',
        description: `${insp.inspectionNumber} · ${insp.inspectionType} — failed: ${finding.itemText}${finding.comment ? `\n\n${finding.comment}` : ''}`,
        relatedIncidentId: finding.id, relatedIncidentType: 'SHEQ_INSPECTION_FINDING',
        sheqLinked: true, sheqLinkedAt: new Date(), sheqLinkReason: 'Raised from a failed inspection item', createdById: req.user.id,
      } });
    if (!report) throw ApiError.badRequest('Linked SHEQ case was not found in this company');
    const action = await tx.correctiveAction.create({ data: {
      actionNumber, companyId: insp.companyId, reportId: report.id, type: 'CORRECTIVE',
      description: String(req.body.description || '').trim() || `Rectify: ${finding.itemText}`,
      responsibleUserId: req.body.responsibleUserId || finding.responsibleUserId || null, responsibleDept: req.body.responsibleDept || null,
      dueDate: req.body.dueDate ? new Date(req.body.dueDate) : finding.dueDate, priority: priorityForSeverity(severity),
      requiredEvidence: req.body.requiredEvidence || 'Photo of the rectified item', status: 'PROPOSED', createdById: req.user.id,
    } });
    await tx.serviceReport.update({ where: { id: report.id }, data: { status: 'CORRECTIVE_ACTION_REQUIRED' } });
    await tx.inspectionFinding.update({ where: { id: finding.id }, data: { serviceReportId: report.id, correctiveActionId: action.id, severity, dueDate: action.dueDate, responsibleUserId: action.responsibleUserId } });
    return { report, action };
  });
  if (action.responsibleUserId) await notify({ userId: action.responsibleUserId, type: 'SHEQ', title: `Action ${action.actionNumber} assigned`, message: action.description, link: `/sheq/cases/${report.id}` }).catch(() => {});
  await logActivity({ userId: req.user.id, action: 'CAPA_CREATE', entity: 'CorrectiveAction', entityId: action.id, metadata: { inspectionId: insp.id, findingId: finding.id, reportId: report.id }, ipAddress: req.ip });
  const workshop = await toWorkshop('INSPECTION_FINDING', finding.id, req.body, req.user);
  res.status(201).json({ success: true, data: { report, action, ...workshop } });
});

export const getInspection = asyncHandler(async (req, res) => {
  const insp = await prisma.inspection.findUnique({ where: { id: req.params.id }, include: { findings: true } });
  if (!insp) throw ApiError.notFound('Inspection not found');
  if (!(await canAccessCompany(req.user, insp.companyId))) throw ApiError.forbidden('No access to this company');
  res.json({ success: true, data: insp });
});
