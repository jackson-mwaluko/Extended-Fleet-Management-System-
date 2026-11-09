import PDFDocument from 'pdfkit';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessCompany } from '../../utils/companyScope.js';
import { loadBrand, fetchLogo } from '../../utils/companyBrand.js';
import { buildWordReport } from '../../utils/wordReport.js';
import { buildListWorkbook, sendWorkbook } from '../../utils/exporter.js';
import { drawPdfLetterhead, stampPdfFooters } from '../../utils/pdfLetterhead.js';

const OPEN_REPORT = ['SUBMITTED','ACKNOWLEDGED','ASSIGNED','IN_PROGRESS','WAITING_REPORTER','WAITING_EXTERNAL','CONTAINED','UNDER_INVESTIGATION','CORRECTIVE_ACTION_REQUIRED','PENDING_VERIFICATION','REOPENED'];
const OPEN_CAPA = ['PROPOSED','APPROVED','ASSIGNED','IN_PROGRESS','AWAITING_EVIDENCE','PENDING_VERIFICATION','OVERDUE'];
const OPEN_OBS = ['OPEN','ASSIGNED','ACTION_IN_PROGRESS','AWAITING_VERIFICATION'];
const OPEN_COACH = ['ASSIGNED','ACKNOWLEDGED','IN_PROGRESS','AWAITING_VERIFICATION','ESCALATED'];
const startOfMonth = (d = new Date()) => new Date(Date.UTC(d.getFullYear(), d.getMonth(), 1));
const endOfMonth = (d = new Date()) => new Date(Date.UTC(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999));
const periodText = (req) => req.query.dateFrom || req.query.dateTo ? `${req.query.dateFrom || 'Beginning'} – ${req.query.dateTo || 'Present'}` : new Date().toLocaleString('en', { month: 'long', year: 'numeric' });

async function context(req) {
  const companyId = req.query.companyId || req.actingCompanyId || req.user.companyId;
  if (!companyId) throw ApiError.badRequest('Select a company before exporting the SHEQ Board / BRM report');
  if (!(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('No access to this company');
  const loaded = await loadBrand(companyId);
  return { companyId, ...loaded, logo: await fetchLogo(loaded.company?.logoUrl) };
}

async function boardData(companyId, req) {
  const hasFrom = !!req.query.dateFrom;
  const hasTo = !!req.query.dateTo;
  let from = hasFrom ? new Date(req.query.dateFrom) : (hasTo ? null : startOfMonth());
  let to = hasTo ? new Date(req.query.dateTo) : (hasFrom ? new Date() : endOfMonth());
  if (from && Number.isNaN(from.getTime())) from = startOfMonth();
  if (to && Number.isNaN(to.getTime())) to = endOfMonth();
  to.setUTCHours(23,59,59,999);
  if (from && from > to) throw ApiError.badRequest('dateFrom must be on or before dateTo');
  const period = { ...(from ? { gte: from } : {}), lte: to };
  const now = new Date();
  const [
    cases, openCases, critical, injuries, lostTime, nearMiss, observations, positiveObs, unsafeOpen,
    capaOpen, capaOverdue, inspections, failedInspections, activePermits, highRiskJsa,
    coachingOpen, coachingOverdue, contractorAttention, meetingActionsOverdue, drills, poorDrills,
    environmental, quality,
  ] = await Promise.all([
    prisma.serviceReport.count({ where: { companyId, createdAt: period, OR: [{ serviceArea: { in: ['SAFETY','HEALTH','ENVIRONMENT','QUALITY','SECURITY'] } }, { sheqLinked: true }] } }),
    prisma.serviceReport.count({ where: { companyId, status: { in: OPEN_REPORT }, OR: [{ serviceArea: { in: ['SAFETY','HEALTH','ENVIRONMENT','QUALITY','SECURITY'] } }, { sheqLinked: true }] } }),
    prisma.serviceReport.count({ where: { companyId, createdAt: period, severity: 'CRITICAL', OR: [{ serviceArea: { in: ['SAFETY','HEALTH','ENVIRONMENT','QUALITY','SECURITY'] } }, { sheqLinked: true }] } }),
    prisma.serviceReport.count({ where: { companyId, createdAt: period, anyoneInjured: true } }),
    prisma.serviceReport.count({ where: { companyId, createdAt: period, lostTimeCase: true } }),
    prisma.serviceReport.count({ where: { companyId, createdAt: period, categoryCode: { contains: 'NEAR_MISS' } } }),
    prisma.sheqSafetyObservation.count({ where: { companyId, createdAt: period } }).catch(() => 0),
    prisma.sheqSafetyObservation.count({ where: { companyId, createdAt: period, type: { in: ['SAFE_ACT','POSITIVE_PRACTICE'] } } }).catch(() => 0),
    prisma.sheqSafetyObservation.count({ where: { companyId, status: { in: OPEN_OBS }, type: { in: ['UNSAFE_ACT','UNSAFE_CONDITION','NEAR_MISS'] } } }).catch(() => 0),
    prisma.correctiveAction.count({ where: { companyId, status: { in: OPEN_CAPA } } }),
    prisma.correctiveAction.count({ where: { companyId, status: { in: OPEN_CAPA }, dueDate: { lt: now } } }),
    prisma.inspection.count({ where: { companyId, performedAt: period, status: 'COMPLETED' } }),
    prisma.inspection.count({ where: { companyId, performedAt: period, failCount: { gt: 0 } } }),
    prisma.sheqPermitToWork.count({ where: { companyId, status: 'ACTIVE' } }).catch(() => 0),
    prisma.sheqJobSafetyAnalysis.count({ where: { companyId, status: { in: ['UNDER_REVIEW','APPROVED','ACTIVE'] }, OR: [{ overallResidualRating: { in: ['HIGH','EXTREME'] } }, { overallResidualRating: null, overallInitialRating: { in: ['HIGH','EXTREME'] } }] } }).catch(() => 0),
    prisma.sheqDriverCoaching.count({ where: { companyId, status: { in: OPEN_COACH } } }).catch(() => 0),
    prisma.sheqDriverCoaching.count({ where: { companyId, status: { in: OPEN_COACH }, dueDate: { lt: now } } }).catch(() => 0),
    prisma.sheqContractorProfile.count({ where: { companyId, OR: [{ status: { in: ['SUSPENDED','EXPIRED','REJECTED'] } }, { riskLevel: { in: ['HIGH','CRITICAL'] }, status: { not: 'APPROVED' } }] } }).catch(() => 0),
    prisma.sheqMeetingAction.count({ where: { meeting: { is: { companyId } }, status: { in: ['OPEN','IN_PROGRESS','OVERDUE'] }, dueDate: { lt: now } } }).catch(() => 0),
    prisma.emergencyDrill.count({ where: { companyId, conductedAt: period } }),
    prisma.sheqDrillEvaluation.count({ where: { companyId, createdAt: period, rating: { in: ['POOR','CRITICAL'] } } }).catch(() => 0),
    prisma.sheqEnvironmentalEvent.count({ where: { companyId, createdAt: period } }).catch(() => 0),
    prisma.sheqQualityNcr.count({ where: { companyId, createdAt: period } }).catch(() => 0),
  ]);

  const rows = [
    ['Lagging', 'SHEQ cases reported', cases, 'All incident / health / environment / quality / security cases in the period'],
    ['Lagging', 'Open SHEQ cases', openCases, 'Current unresolved caseload as of report generation; not limited to the report period'],
    ['Lagging', 'Critical cases', critical, 'Critical cases raised during the period'],
    ['Lagging', 'Injury cases', injuries, 'Cases marked with an injury'],
    ['Lagging', 'Lost-time cases', lostTime, 'Cases marked as lost-time'],
    ['Leading', 'Near misses', nearMiss, 'Early warning / learning opportunity'],
    ['Leading', 'Safety observations', observations, 'Safe acts, unsafe acts/conditions and positive practices recorded'],
    ['Leading', 'Positive observations', positiveObs, 'Safe acts and positive practices recognised'],
    ['Leading', 'Unsafe observations open', unsafeOpen, 'Current unverified unsafe acts/conditions or near misses; snapshot at report generation'],
    ['Control', 'Active permits to work', activePermits, 'Current permits controlling active work; snapshot at report generation'],
    ['Control', 'High / extreme JSA risks', highRiskJsa, 'Current JSA records retaining high or extreme effective risk'],
    ['Control', 'Open driver coaching', coachingOpen, 'Current Fleet safety coaching caseload'],
    ['Control', 'Overdue driver coaching', coachingOverdue, 'Current coaching actions past target date'],
    ['Assurance', 'Open CAPA', capaOpen, 'Current corrective/preventive actions requiring follow-up'],
    ['Assurance', 'Overdue CAPA', capaOverdue, 'Current actions past due date'],
    ['Assurance', 'Inspections completed', inspections, 'Completed SHEQ inspections in the period'],
    ['Assurance', 'Inspections with failures', failedInspections, 'Completed inspections with at least one failed item'],
    ['Assurance', 'Contractor SHEQ attention', contractorAttention, 'Current suspended/expired/rejected or high-risk contractors not fully approved'],
    ['Governance', 'Overdue meeting actions', meetingActionsOverdue, 'Current safety committee / management-review actions past due'],
    ['Preparedness', 'Emergency drills completed', drills, 'Emergency exercises conducted in the period'],
    ['Preparedness', 'Poor / critical drill evaluations', poorDrills, 'Drills requiring management follow-up'],
    ['Environment', 'Environmental events', environmental, 'Environmental events recorded in the period'],
    ['Quality', 'Quality NCRs', quality, 'Quality non-conformities / complaints recorded in the period'],
  ].map(([category, metric, value, note]) => ({ category, metric, value, note }));

  const sixMonthsAgo = new Date(to.getFullYear(), to.getMonth() - 5, 1);
  const [caseTrend, observationTrend] = await Promise.all([
    prisma.serviceReport.findMany({ where: { companyId, createdAt: { gte: sixMonthsAgo, lte: to }, OR: [{ serviceArea: { in: ['SAFETY','HEALTH','ENVIRONMENT','QUALITY','SECURITY'] } }, { sheqLinked: true }] }, select: { createdAt: true } }),
    prisma.sheqSafetyObservation.findMany({ where: { companyId, createdAt: { gte: sixMonthsAgo, lte: to } }, select: { createdAt: true, type: true } }).catch(() => []),
  ]);
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(to.getFullYear(), to.getMonth() - i, 1);
    months.push({ key: `${d.getFullYear()}-${d.getMonth()}`, month: d.toLocaleString('en', { month: 'short', year: '2-digit' }), cases: 0, observations: 0, positive: 0 });
  }
  const idx = Object.fromEntries(months.map((m, i) => [m.key, i]));
  for (const x of caseTrend) { const d = new Date(x.createdAt); const k = `${d.getFullYear()}-${d.getMonth()}`; if (k in idx) months[idx[k]].cases++; }
  for (const x of observationTrend) { const d = new Date(x.createdAt); const k = `${d.getFullYear()}-${d.getMonth()}`; if (k in idx) { months[idx[k]].observations++; if (['SAFE_ACT','POSITIVE_PRACTICE'].includes(x.type)) months[idx[k]].positive++; } }

  const executive = {
    'Cases reported': cases,
    'Critical cases': critical,
    'Lost-time cases': lostTime,
    'Safety observations': observations,
    'Overdue CAPA': capaOverdue,
    'High-risk JSA': highRiskJsa,
    'Driver coaching overdue': coachingOverdue,
    'Contractor attention': contractorAttention,
  };
  return { rows, trend: months, executive };
}

export const word = asyncHandler(async (req, res) => {
  const ctx = await context(req); const data = await boardData(ctx.companyId, req);
  const rows = [...data.rows, ...data.trend.map((x) => ({ category: '6-Month Trend', metric: x.month, value: `Cases ${x.cases} | Observations ${x.observations}`, note: `Positive observations: ${x.positive}` }))];
  const buf = await buildWordReport({ companyId: ctx.companyId, title: 'Monthly SHEQ Board / BRM Report', columns: [{header:'Category',key:'category'},{header:'Metric',key:'metric'},{header:'Value',key:'value'},{header:'Management note',key:'note'}], rows, summary: data.executive, reportPeriod: periodText(req), preparedBy: `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() });
  res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.wordprocessingml.document'); res.setHeader('Content-Disposition','attachment; filename="SHEQ_Board_BRM_Report.docx"'); res.send(buf);
});

export const excel = asyncHandler(async (req, res) => {
  const ctx = await context(req); const data = await boardData(ctx.companyId, req);
  const rows = [...data.rows, ...data.trend.map((x) => ({ category: '6-Month Trend', metric: x.month, value: `Cases ${x.cases}; Observations ${x.observations}`, note: `Positive observations ${x.positive}` }))];
  const wb = await buildListWorkbook({ title:'Monthly SHEQ Board / BRM Report', subtitle:`Report period: ${periodText(req)}. Current-state metrics are snapshots at export time.`, columns:[{header:'Category',key:'category',width:18},{header:'Metric',key:'metric',width:32},{header:'Value',key:'value',width:22},{header:'Management note',key:'note',width:52}], rows, companyName:ctx.company?.name, brand:ctx.brand, addressLines:ctx.addressLines, logoBuffer:ctx.logo });
  await sendWorkbook(res, wb, 'SHEQ_Board_BRM_Report.xlsx');
});

export const pdf = asyncHandler(async (req, res) => {
  const ctx = await context(req); const data = await boardData(ctx.companyId, req); const doc = new PDFDocument({ size:'A4', margin:42, bufferPages:true });
  res.setHeader('Content-Type','application/pdf'); res.setHeader('Content-Disposition','attachment; filename="SHEQ_Board_BRM_Report.pdf"'); doc.pipe(res);
  let y = drawPdfLetterhead(doc, ctx, { title:'Monthly SHEQ Board / BRM Report', reportPeriod:periodText(req), preparedBy:`${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() }).bodyY + 6;
  const x=42, widths=[74,180,70,190], rowH=26;
  const header=()=>{doc.rect(x,y,widths.reduce((a,b)=>a+b,0),rowH).fill(`#${ctx.brand.primary}`);doc.fillColor('white').font('Helvetica-Bold').fontSize(8);['Category','Metric','Value','Management note'].forEach((t,i)=>doc.text(t,x+widths.slice(0,i).reduce((a,b)=>a+b,0)+6,y+8,{width:widths[i]-12}));y+=rowH;};
  header();
  data.rows.forEach((r,i)=>{if(y>710){doc.addPage();y=drawPdfLetterhead(doc,ctx,{title:'Monthly SHEQ Board / BRM Report',reportPeriod:periodText(req)}).bodyY+6;header();}if(i%2===0)doc.rect(x,y,widths.reduce((a,b)=>a+b,0),rowH).fill('#F8FAFC');doc.fillColor('#0F172A').font('Helvetica').fontSize(7.8);doc.text(r.category,x+6,y+7,{width:widths[0]-12});doc.text(r.metric,x+widths[0]+6,y+7,{width:widths[1]-12});doc.font('Helvetica-Bold').text(String(r.value),x+widths[0]+widths[1]+6,y+7,{width:widths[2]-12});doc.font('Helvetica').fillColor('#475569').text(r.note,x+widths[0]+widths[1]+widths[2]+6,y+7,{width:widths[3]-12});y+=rowH;});
  if(y>610){doc.addPage();y=drawPdfLetterhead(doc,ctx,{title:'Monthly SHEQ Board / BRM Report',reportPeriod:periodText(req)}).bodyY+12;}
  doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(11).text('Six-month leading-indicator trend',42,y); y+=18;
  data.trend.forEach((t)=>{doc.font('Helvetica').fontSize(8.5).fillColor('#334155').text(`${t.month}: ${t.cases} cases | ${t.observations} observations | ${t.positive} positive observations`,50,y);y+=15;});
  stampPdfFooters(doc,ctx,{reportTitle:'SHEQ Board / BRM Report'});doc.end();
});

export default { pdf, word, excel };
