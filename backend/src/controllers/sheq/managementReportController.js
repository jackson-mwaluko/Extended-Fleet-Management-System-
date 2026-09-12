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
const periodText = (req) => req.query.dateFrom || req.query.dateTo ? `${req.query.dateFrom || 'Beginning'} – ${req.query.dateTo || 'Present'}` : 'All available records';
const dateFilter = (req, field='createdAt') => {
  const from = req.query.dateFrom ? new Date(req.query.dateFrom) : null; const to = req.query.dateTo ? new Date(req.query.dateTo) : null;
  if (to && !Number.isNaN(to.getTime())) to.setHours(23,59,59,999);
  return (!from || Number.isNaN(from.getTime())) && (!to || Number.isNaN(to.getTime())) ? {} : { [field]: { ...(from && !Number.isNaN(from.getTime()) ? { gte: from } : {}), ...(to && !Number.isNaN(to.getTime()) ? { lte: to } : {}) } };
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
    prisma.inspection.count({ where: { companyId, ...d, status: 'COMPLETED' } }),
    prisma.inspection.count({ where: { companyId, ...d, failCount: { gt: 0 } } }),
    prisma.sheqPpeStockItem.findMany({ where: { companyId, isActive: true }, select: { quantityOnHand: true, reorderLevel: true } }).catch(() => []),
    prisma.sheqTrainingRequirement.findMany({ where: { companyId }, select: { completedAt: true, expiryDate: true } }),
    prisma.sheqEmergencyEquipment.findMany({ where: { companyId }, select: { status: true, nextInspectionAt: true, expiryDate: true } }).catch(() => []),
  ]);
  const rows = [
    ['SHEQ cases', cases, 'Reported during selected period'], ['Critical cases open', critical, 'Immediate management attention'],
    ['Injury cases', injuries, 'Cases marked anyone injured'], ['Near misses', nearMiss, 'Leading indicator'],
    ['Environmental events', env, 'Spills/leaks/environment records'], ['Quality NCRs', quality, 'Non-conformity / complaint records'],
    ['Open CAPA', capa, 'Corrective/preventive actions'], ['Overdue CAPA', capaOverdue, 'Past target date'],
    ['Inspections completed', inspections, 'Selected period'], ['Inspections with findings', failedInspections, 'At least one failed item'],
    ['PPE stock lines below reorder', ppeStock.filter(x => x.quantityOnHand <= x.reorderLevel).length, 'Replenishment required'],
    ['Training expired', training.filter(x => x.expiryDate && new Date(x.expiryDate) < now).length, 'Competency renewal required'],
    ['Training incomplete', training.filter(x => !x.completedAt).length, 'Mandatory/assigned training pending'],
    ['Emergency equipment attention', emergency.filter(x => ['DEFECTIVE','OUT_OF_SERVICE','EXPIRED'].includes(x.status) || (x.nextInspectionAt && new Date(x.nextInspectionAt) < now) || (x.expiryDate && new Date(x.expiryDate) < now)).length, 'Inspection/service/expiry attention'],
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
  const wb = await buildListWorkbook({ title:'SHEQ Management Report', columns:[{header:'Metric',key:'metric',width:30},{header:'Value',key:'value',width:14},{header:'Management note',key:'note',width:42}], rows:data.rows, companyName:ctx.company?.name, brand:ctx.brand, addressLines:ctx.addressLines, logoBuffer:ctx.logo });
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
