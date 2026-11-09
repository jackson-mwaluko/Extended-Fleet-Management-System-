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
function periodBounds(req) {
  const now = new Date();
  const from = req.query.dateFrom ? new Date(req.query.dateFrom) : (!req.query.dateTo ? new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1)) : null);
  const to = req.query.dateTo ? new Date(req.query.dateTo) : (!req.query.dateFrom ? new Date(Date.UTC(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999)) : null);
  if (from && Number.isNaN(from.getTime())) return periodBounds({ query: { ...req.query, dateFrom: undefined } });
  if (to && Number.isNaN(to.getTime())) return periodBounds({ query: { ...req.query, dateTo: undefined } });
  if (from && to && from > to) throw ApiError.badRequest('dateFrom must be on or before dateTo');
  if (to) to.setUTCHours(23, 59, 59, 999);
  return { from, to };
}
const periodText = (req) => {
  const { from, to } = periodBounds(req);
  return `${from ? from.toISOString().slice(0, 10) : 'Beginning'} – ${to ? to.toISOString().slice(0, 10) : 'Present'}`;
};
const dateFilter = (req, field='createdAt') => {
  const { from, to } = periodBounds(req);
  return { [field]: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } };
};
async function context(req) {
  const companyId = req.query.companyId || req.actingCompanyId || req.user.companyId;
  if (!companyId) throw ApiError.badRequest('Select a company before exporting the SHEQ report');
  if (!(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('No access to this company');
  const loaded = await loadBrand(companyId); return { companyId, ...loaded, logo: await fetchLogo(loaded.company?.logoUrl) };
}
async function reportData(req, companyId) {
  const d = dateFilter(req); const now = new Date();
  const [cases, critical, injuries, nearMiss, env, quality, capa, capaOverdue, inspections, failedInspections, ppeStock, training, emergency] = await Promise.all([
    prisma.serviceReport.count({ where: { companyId, ...d, OR: [{ serviceArea: { in: ['SAFETY','HEALTH','ENVIRONMENT','QUALITY','SECURITY'] } }, { sheqLinked: true }] } }),
    prisma.serviceReport.count({ where: { companyId, ...d, severity: 'CRITICAL', status: { in: OPEN_REPORT } } }),
    prisma.serviceReport.count({ where: { companyId, ...d, anyoneInjured: true } }),
    prisma.serviceReport.count({ where: { companyId, ...d, categoryCode: { contains: 'NEAR_MISS' } } }),
    prisma.sheqEnvironmentalEvent.count({ where: { companyId, ...d } }).catch(() => 0),
    prisma.sheqQualityNcr.count({ where: { companyId, ...d } }).catch(() => 0),
    prisma.correctiveAction.count({ where: { companyId, status: { in: OPEN_CAPA } } }),
    prisma.correctiveAction.count({ where: { companyId, status: { in: OPEN_CAPA }, dueDate: { lt: now } } }),
    prisma.inspection.count({ where: { companyId, ...dateFilter(req, 'performedAt'), status: 'COMPLETED' } }),
    prisma.inspection.count({ where: { companyId, ...dateFilter(req, 'performedAt'), status: 'COMPLETED', failCount: { gt: 0 } } }),
    prisma.sheqPpeStockItem.findMany({ where: { companyId, isActive: true }, select: { quantityOnHand: true, reorderLevel: true } }).catch(() => []),
    prisma.sheqTrainingRequirement.findMany({ where: { companyId }, select: { required: true, status: true, completedAt: true, dueAt: true, sessionAt: true, expiryDate: true } }),
    prisma.sheqEmergencyEquipment.findMany({ where: { companyId }, select: { status: true, nextInspectionAt: true, expiryDate: true } }).catch(() => []),
  ]);
  const expiringSoon = new Date(now.getTime() + 45 * 86400000);
  const rows = [
    ['SHEQ cases reported', cases, 'Events created during the report period'], ['Critical cases still open', critical, 'Created during the report period; unresolved at export time'],
    ['Injury cases reported', injuries, 'Cases created during the report period and marked as involving injury'], ['Near misses reported', nearMiss, 'Near-miss cases created during the report period'],
    ['Environmental events recorded', env, 'Events created during the report period'], ['Quality NCRs recorded', quality, 'Non-conformities / complaints created during the report period'],
    ['Current open CAPA', capa, 'Current caseload as of export time; not limited to the report period'], ['Current overdue CAPA', capaOverdue, 'Current open actions past their due date as of export time'],
    ['Inspections completed', inspections, 'Inspections performed during the report period'], ['Inspections with findings', failedInspections, 'Inspections performed during the report period with at least one failed item'],
    ['Current PPE stock lines below reorder', ppeStock.filter(x => x.quantityOnHand <= x.reorderLevel).length, 'Current stock snapshot as of export time'],
    ['Current expired required training', training.filter(x => x.required && x.status === 'COMPLETED' && x.expiryDate && new Date(x.expiryDate) < now).length, 'Required certifications with a completion record that are expired as of export time'],
    ['Required training overdue', training.filter(x => x.required && x.status === 'PENDING' && (x.dueAt || x.sessionAt) && new Date(x.dueAt || x.sessionAt) < now).length, 'Required training not passed or completed after its due date'],
    ['Current incomplete training', training.filter(x => x.status !== 'COMPLETED').length, 'Assigned training not yet passed as of export time'],
    ['Required training expiring within 45 days', training.filter(x => x.required && x.status === 'COMPLETED' && x.expiryDate && new Date(x.expiryDate) >= now && new Date(x.expiryDate) <= expiringSoon).length, 'Required completed certifications due to expire within 45 days of export time'],
    ['Current emergency equipment attention', emergency.filter(x => ['DEFECTIVE','OUT_OF_SERVICE','EXPIRED'].includes(x.status) || (x.nextInspectionAt && new Date(x.nextInspectionAt) < now) || (x.expiryDate && new Date(x.expiryDate) < now)).length, 'Current inspection/service/expiry status as of export time'],
  ].map(([metric,value,note]) => ({ metric, value, note }));
  return { rows, summary: Object.fromEntries(rows.slice(0,8).map(r => [r.metric, r.value])) };
}

export const word = asyncHandler(async (req, res) => {
  const ctx = await context(req); const data = await reportData(req, ctx.companyId);
  const buf = await buildWordReport({ companyId: ctx.companyId, title: 'SHEQ Management Performance Report', columns: [{header:'Metric',key:'metric'},{header:'Value',key:'value'},{header:'Management note',key:'note'}], rows: data.rows, summary: data.summary, reportPeriod: periodText(req), preparedBy: `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() });
  res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.wordprocessingml.document'); res.setHeader('Content-Disposition','attachment; filename="SHEQ_Management_Report.docx"'); res.send(buf);
});
export const excel = asyncHandler(async (req, res) => {
  const ctx = await context(req); const data = await reportData(req, ctx.companyId);
  const wb = await buildListWorkbook({ title:'SHEQ Management Report', subtitle:`Report period: ${periodText(req)}. Current-state metrics are snapshots at export time.`, columns:[{header:'Metric',key:'metric',width:34},{header:'Value',key:'value',width:14},{header:'Management note',key:'note',width:52}], rows:data.rows, companyName:ctx.company?.name, brand:ctx.brand, addressLines:ctx.addressLines, logoBuffer:ctx.logo });
  await sendWorkbook(res, wb, 'SHEQ_Management_Report.xlsx');
});
export const pdf = asyncHandler(async (req, res) => {
  const ctx = await context(req); const data = await reportData(req, ctx.companyId); const doc = new PDFDocument({ size:'A4', margin:42, bufferPages:true });
  res.setHeader('Content-Type','application/pdf'); res.setHeader('Content-Disposition','attachment; filename="SHEQ_Management_Report.pdf"'); doc.pipe(res);
  let y = drawPdfLetterhead(doc, ctx, { title:'SHEQ Management Performance Report', reportPeriod:periodText(req), preparedBy:`${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() }).bodyY + 8;
  const rowH=28, x=42, widths=[250,70,190];
  const header=()=>{ doc.rect(x,y,widths.reduce((a,b)=>a+b,0),rowH).fill(`#${ctx.brand.primary}`); doc.fillColor('white').font('Helvetica-Bold').fontSize(9); ['Metric','Value','Management note'].forEach((t,i)=>doc.text(t,x+widths.slice(0,i).reduce((a,b)=>a+b,0)+7,y+9,{width:widths[i]-14})); y+=rowH; };
  header();
  data.rows.forEach((r,idx)=>{ if(y>720){ doc.addPage(); y=drawPdfLetterhead(doc,ctx,{title:'SHEQ Management Performance Report',reportPeriod:periodText(req)}).bodyY+8; header(); } if(idx%2===0) doc.rect(x,y,widths.reduce((a,b)=>a+b,0),rowH).fill('#F8FAFC'); doc.fillColor('#0F172A').font('Helvetica').fontSize(8.5); doc.text(r.metric,x+7,y+8,{width:widths[0]-14}); doc.font('Helvetica-Bold').text(String(r.value),x+widths[0]+7,y+8,{width:widths[1]-14}); doc.font('Helvetica').fillColor('#475569').text(r.note,x+widths[0]+widths[1]+7,y+8,{width:widths[2]-14}); y+=rowH; });
  stampPdfFooters(doc,ctx,{reportTitle:'SHEQ Management Report'}); doc.end();
});
export default { pdf, word, excel };
