/*
 * SHEQ incident reports (services/sheq/incidentReport.service.js): prepare
 * (what is missing, the photos), an AI draft, issue, download as PDF or Word,
 * and share with people inside the company.
 */
import prisma from '../../config/prisma.js';
import { env } from '../../config/env.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessCompany } from '../../utils/companyScope.js';
import { logActivity } from '../../utils/activity.js';
import { notify } from '../../services/notification.service.js';
import { sendEmail } from '../../services/email.service.js';
import { aiEnabled } from '../../services/finance/budgetAi.service.js';
import { aiPolicyFor } from '../../services/ai/aiSettings.service.js';
import { CONSEQUENCE_LEVELS, INCIDENT_CATEGORIES, aiDraft, defaultDetails, gatherCase, imageInfo, issueReport, loadPhotos, missingFacts, photoBytes, reportForm } from '../../services/sheq/incidentReport.service.js';
import { incidentDocx, incidentPdf } from '../../services/sheq/incidentReportFiles.js';

// Who prepares, issues and shares incident reports (the SHEQ case managers).
export const INCIDENT_REPORT_ROLES = ['SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO'];
const isPreparer = (user) => INCIDENT_REPORT_ROLES.includes(user.role);
const fullName = (u) => (u ? [u.firstName, u.lastName].filter(Boolean).join(' ') : '');

async function caseFor(reportId, user) {
  const c = await gatherCase(reportId);
  if (!(await canAccessCompany(user, c.report.companyId))) throw ApiError.forbidden('No access to this company');
  return c;
}

/** An issued report the user may open: its preparers, the person who issued it, or someone it was shared with. */
export async function openable(id, user) {
  const ir = await prisma.sheqIncidentReport.findUnique({ where: { id } });
  if (!ir) throw ApiError.notFound('Incident report not found');
  const shared = ir.sharedWithIds.includes(user.id) || ir.generatedById === user.id;
  if (!shared && !(isPreparer(user) && await canAccessCompany(user, ir.companyId))) throw ApiError.notFound('Incident report not found');
  return ir;
}

const issuedShape = (ir, who = {}) => ({
  id: ir.id, number: ir.number, title: ir.title, summary: ir.summary, nextSteps: ir.nextSteps, additionalInfo: ir.additionalInfo,
  details: ir.details || null, photoCount: ir.photoIds.length, sharedWith: ir.sharedWithIds.map((uid) => ({ id: uid, name: who[uid] || '' })),
  generatedBy: who[ir.generatedById] || null, createdAt: ir.createdAt, reportId: ir.reportId,
});

async function names(ids) {
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return {};
  const users = await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, firstName: true, lastName: true } });
  return Object.fromEntries(users.map((u) => [u.id, fullName(u)]));
}

// GET /sheq/reports/:id/incident-report — what is missing, the photos, and reports already issued.
export const prepare = asyncHandler(async (req, res) => {
  const c = await caseFor(req.params.id, req.user);
  const issued = await prisma.sheqIncidentReport.findMany({ where: { reportId: c.report.id }, orderBy: { createdAt: 'desc' } });
  const who = await names(issued.flatMap((ir) => [ir.generatedById, ...ir.sharedWithIds]));
  const policy = aiEnabled() ? await aiPolicyFor(req, 'sheq') : null;
  res.json({ success: true, data: {
    caseNumber: c.report.reportNumber,
    suggestedTitle: [c.report.categoryLabel || 'Incident', c.vehicle?.registrationNumber, c.report.location].filter(Boolean).join(', '),
    questions: missingFacts(c),
    photos: c.photos.map((p) => ({ id: p.id, name: p.fileName || 'Photo', url: p.fileKey, at: p.createdAt })),
    issued: issued.map((ir) => issuedShape(ir, who)),
    aiAvailable: !!policy?.enabled,
    // The incident report form, filled in from the case, and its choices.
    defaults: defaultDetails(c, await prisma.user.findUnique({ where: { id: req.user.id }, select: { firstName: true, lastName: true, email: true } }).catch(() => null)),
    categories: INCIDENT_CATEGORIES.map(([value, label]) => ({ value, label })),
    consequenceLevels: CONSEQUENCE_LEVELS.map(([value, label]) => ({ value, label })),
  } });
});

// POST /sheq/reports/:id/incident-report/draft { answers } — AI drafts the title, summary and next steps.
export const draft = asyncHandler(async (req, res) => {
  const c = await caseFor(req.params.id, req.user);
  res.json({ success: true, data: await aiDraft(req, c, req.body?.answers || {}) });
});

// POST /sheq/reports/:id/incident-reports { title, summary, nextSteps, additionalInfo, answers, photoIds } — issue it.
export const issue = asyncHandler(async (req, res) => {
  const c = await caseFor(req.params.id, req.user);
  const ir = await issueReport(c, req.body || {}, req.user);
  await logActivity({ userId: req.user.id, action: 'INCIDENT_REPORT_ISSUE', entity: 'SheqIncidentReport', entityId: ir.id, metadata: { reportId: c.report.id, number: ir.number }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: issuedShape(ir, await names([ir.generatedById])) });
});

// GET /sheq/incident-reports/:irId — the issued report (for the people it was shared with).
export const getIssued = asyncHandler(async (req, res) => {
  const ir = await openable(req.params.irId, req.user);
  const c = await gatherCase(ir.reportId);
  const who = await names([ir.generatedById, ...ir.sharedWithIds]);
  res.json({ success: true, data: { ...issuedShape(ir, who), caseNumber: c.report.reportNumber, severity: c.report.severity, eventAt: c.report.eventAt, location: c.report.location, canShare: isPreparer(req.user) } });
});

/** An issued incident report as a PDF or Word file (also used to send it for signature). */
export async function incidentReportFile(ir, format = 'pdf') {
  const c = await gatherCase(ir.reportId);
  const form = reportForm(c, ir);
  const [photos, logoBytes] = await Promise.all([loadPhotos(c, ir.photoIds), c.company?.logoUrl ? photoBytes(c.company.logoUrl) : null]);
  const logoInfo = imageInfo(logoBytes);
  if (logoInfo) form.logo = { ...logoInfo, data: logoBytes };
  const buf = format === 'docx' ? await incidentDocx(form, photos) : await incidentPdf(form, photos);
  return { buf, c };
}

// GET /sheq/incident-reports/:irId/file?format=pdf|docx
export const file = asyncHandler(async (req, res) => {
  const ir = await openable(req.params.irId, req.user);
  const word = String(req.query.format || 'pdf').toLowerCase() === 'docx';
  const { buf, c } = await incidentReportFile(ir, word ? 'docx' : 'pdf');
  const name = `${ir.number}_${c.report.reportNumber}`.replace(/[^A-Za-z0-9_-]/g, '_');
  res.setHeader('Content-Type', word ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="Incident_Report_${name}.${word ? 'docx' : 'pdf'}"`);
  await logActivity({ userId: req.user.id, action: 'INCIDENT_REPORT_DOWNLOAD', entity: 'SheqIncidentReport', entityId: ir.id, metadata: { format: word ? 'docx' : 'pdf' } }).catch(() => {});
  res.send(buf);
});

// GET /sheq/incident-reports/people?reportId= — who it can be shared with: active people in the case's company.
export const people = asyncHandler(async (req, res) => {
  const c = await caseFor(String(req.query.reportId || ''), req.user);
  const users = await prisma.user.findMany({
    where: { isActive: true, OR: [{ companyId: c.report.companyId }, { companies: { some: { id: c.report.companyId } } }] },
    select: { id: true, firstName: true, lastName: true, role: true, jobTitle: true, email: true },
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    take: 500,
  });
  res.json({ success: true, data: users.map((u) => ({ id: u.id, name: fullName(u), role: u.role, jobTitle: u.jobTitle, hasEmail: !!u.email })) });
});

// POST /sheq/incident-reports/:irId/share { userIds, note } — tell them in the app and by email, with the link.
export const share = asyncHandler(async (req, res) => {
  const ir = await openable(req.params.irId, req.user);
  if (!isPreparer(req.user)) throw ApiError.forbidden('Only SHEQ can share incident reports');
  const ids = [...new Set((Array.isArray(req.body?.userIds) ? req.body.userIds : []).filter((x) => typeof x === 'string'))].slice(0, 50);
  if (!ids.length) throw ApiError.badRequest('Choose who to share it with');
  const users = await prisma.user.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true, firstName: true, lastName: true, email: true, companyId: true, role: true } });
  const allowed = [];
  for (const u of users) if (await canAccessCompany(u, ir.companyId)) allowed.push(u); // eslint-disable-line no-await-in-loop
  if (!allowed.length) throw ApiError.badRequest('None of those people work in this company');
  const updated = await prisma.sheqIncidentReport.update({ where: { id: ir.id }, data: { sharedWithIds: [...new Set([...ir.sharedWithIds, ...allowed.map((u) => u.id)])] } });
  const note = String(req.body?.note || '').trim().slice(0, 1000);
  const from = fullName(req.user) || 'SHEQ';
  const link = `/incident-reports/${ir.id}`; // outside /sheq so people without the SHEQ menu can open it
  const appUrl = String(env.appUrl || '').replace(/\/$/, '');
  await Promise.all(allowed.map(async (u) => {
    await notify({ userId: u.id, type: 'SHEQ', title: `Incident report ${ir.number}`, message: `${from} shared "${ir.title}" with you.${note ? ` ${note}` : ''}`, link, severity: 'INFO', email: false }).catch(() => {});
    if (u.email) {
      await sendEmail({
        to: u.email,
        subject: `Incident report ${ir.number}: ${ir.title}`,
        text: `${from} shared an incident report with you.\n\n${ir.title}\n${note ? `\n${note}\n` : ''}\nOpen it, and download the PDF or Word file: ${appUrl}${link}`,
        html: `<p>${from} shared an incident report with you.</p><p><b>${ir.number}: ${ir.title}</b></p>${note ? `<p>${note.replace(/</g, '&lt;')}</p>` : ''}<p><a href="${appUrl}${link}">Open the report</a> to read it and download the PDF or Word file.</p>`,
      }).catch(() => {});
    }
  }));
  await logActivity({ userId: req.user.id, action: 'INCIDENT_REPORT_SHARE', entity: 'SheqIncidentReport', entityId: ir.id, metadata: { userIds: allowed.map((u) => u.id) }, ipAddress: req.ip });
  const who = await names([updated.generatedById, ...updated.sharedWithIds]);
  res.json({ success: true, data: issuedShape(updated, who) });
});
