import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';
import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import { companyScopeWhere } from '../utils/companyScope.js';
import { loadBrand as loadCompanyBrand, fetchLogo as fetchCompanyLogo } from '../utils/companyBrand.js';
import { drawPdfLetterhead, stampPdfFooters } from '../utils/pdfLetterhead.js';
import { buildWordReport } from '../utils/wordReport.js';
import { buildIctReportChartImages } from '../utils/ictReportCharts.js';

const startOfMonth = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), 1);

// Brand palette (matches the frontend theme)
const BRAND = { primary: '#0A3AA9', primaryLight: '#5b7fd6', ink: '#0f1729', muted: '#5b6478', faint: '#9aa6c0', line: '#e6e8f0', accent: '#CC9006' };

const hexish = (v, fallback) => {
  const s = String(v || '').trim();
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(s) ? s : fallback;
};
function brandFrom(company) {
  return { ...BRAND, primary: hexish(company?.brandPrimary, BRAND.primary), accent: hexish(company?.brandSecondary, BRAND.accent) };
}
function companyAddress(company) {
  return [company?.addressLine1, company?.addressLine2, company?.street, company?.poBox ? `P.O. Box ${company.poBox}` : null, [company?.city, company?.country].filter(Boolean).join(', ') || null].filter(Boolean).join(', ');
}
function companyContact(company) {
  return [company?.telephone ? `Tel: ${company.telephone}` : null, company?.email, company?.website].filter(Boolean).join('  ·  ');
}

// Gathers the figures used by both the JSON summary and the exports.
async function gatherReport(user, actingCompanyId = null) {
  const monthStart = startOfMonth();
  const scope = user ? await companyScopeWhere(user, 'companyId', actingCompanyId) : {};
  const [
    ticketsByStatus, ticketsByPriority, ticketsByCategory, assetsByType, assetsByCategory,
    newTicketsThisMonth, resolvedThisMonth, totalAssets, assignedAssets,
    expiringSubs, overdueMaintenance, lowStockItems, companies,
  ] = await Promise.all([
    prisma.ticket.groupBy({ by: ['status'], _count: true }),
    prisma.ticket.groupBy({ by: ['priority'], _count: true }),
    prisma.ticket.groupBy({ by: ['category'], _count: true }),
    prisma.asset.groupBy({ by: ['type'], _count: true, where: scope }),
    prisma.asset.groupBy({ by: ['categoryId'], _count: true, where: scope }),
    prisma.ticket.count({ where: { createdAt: { gte: monthStart } } }),
    prisma.ticket.count({ where: { resolvedAt: { gte: monthStart } } }),
    prisma.asset.count({ where: scope }),
    prisma.asset.count({ where: { ...scope, status: 'ASSIGNED' } }),
    prisma.subscription.count({ where: { status: { in: ['EXPIRING_SOON', 'EXPIRED'] } } }),
    prisma.maintenance.count({ where: { status: 'OVERDUE' } }),
    prisma.inventoryItem.findMany(),
    prisma.company.findMany({ select: { id: true, name: true } }),
  ]);

  const g = (rows, key) => rows.map((r) => ({ name: r[key], value: r._count?._all ?? r._count }));
  const lowStock = lowStockItems.filter((i) => i.quantity <= i.reorderLevel);
  const catMap = Object.fromEntries((await prisma.assetCategory.findMany({ select: { id: true, name: true } })).map((c) => [c.id, c.name]));

  return {
    period: monthStart.toLocaleString('default', { month: 'long', year: 'numeric' }),
    summary: {
      newTicketsThisMonth, resolvedThisMonth, totalAssets, assignedAssets,
      expiringSubs, overdueMaintenance, lowStock: lowStock.length,
    },
    breakdowns: {
      ticketsByStatus: g(ticketsByStatus, 'status'),
      ticketsByPriority: g(ticketsByPriority, 'priority'),
      ticketsByCategory: g(ticketsByCategory, 'category'),
      assetsByType: g(assetsByType, 'type'),
      assetsByCategory: assetsByCategory.map((r) => ({ name: catMap[r.categoryId] || 'Uncategorised', value: r._count?._all ?? r._count })),
    },
    companyCount: companies.length,
  };
}

// Fetch a branding company (the first, or a requested one) for the report header.
async function getBrandCompany(companyId) {
  if (companyId) return prisma.company.findUnique({ where: { id: companyId } });
  return prisma.company.findFirst({ orderBy: { createdAt: 'asc' } });
}

// Turn a possibly-remote logo URL into a buffer PDFKit/ExcelJS can embed.
async function fetchLogoBuffer(url) {
  if (!url) return null;
  try {
    if (/^https?:\/\//i.test(url)) {
      const res = await fetch(url);
      if (!res.ok) return null;
      return Buffer.from(await res.arrayBuffer());
    }
    // Local path like /api/files/company-logo/xxx
    const fs = await import('fs');
    const path = await import('path');
    const m = url.match(/\/files\/([^/]+)\/([^/?#]+)/);
    if (!m) return null;
    const p = path.join(process.env.UPLOAD_DIR || 'uploads', m[1], m[2]);
    if (fs.existsSync(p)) return fs.readFileSync(p);
  } catch { /* ignore */ }
  return null;
}

// GET /api/reports/monthly — JSON summary for the UI
export const monthlyReport = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await gatherReport(req.user, req.actingCompanyId) });
});

// GET /api/reports/export.pdf — standard company-level letterhead PDF.
export const exportPdf = asyncHandler(async (req, res) => {
  const report = await gatherReport(req.user, req.actingCompanyId);
  const loaded = await loadCompanyBrand(req.query.companyId || req.actingCompanyId);
  const context = { ...loaded, logo: await fetchCompanyLogo(loaded.company?.logoUrl) };
  const preparedBy = [req.user?.firstName, req.user?.lastName].filter(Boolean).join(' ') || req.user?.username || 'System user';
  const title = 'ICT Operations Report';

  const doc = new PDFDocument({ margin: 0, size: 'A4', bufferPages: true });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="fleetops-report-${Date.now()}.pdf"`);
  doc.pipe(res);

  const M = 42;
  const CW = doc.page.width - M * 2;
  const primary = `#${context.brand.primary}`;
  const ink = '#0F1729';
  const muted = '#5B6478';
  const line = '#E6E8F0';
  const pageBottom = () => doc.page.height - 74;
  let y = drawPdfLetterhead(doc, context, { title, reportPeriod: report.period, preparedBy }).bodyY + 7;

  const addPage = (continuedSection = null) => {
    doc.addPage();
    y = drawPdfLetterhead(doc, context, { title: `${title} — continued`, generatedAt: false }).bodyY + 7;
    if (continuedSection) {
      doc.fillColor(primary).font('Helvetica-Bold').fontSize(12).text(continuedSection, M, y);
      y += 20;
    }
  };

  doc.fillColor(ink).fontSize(13).font('Helvetica-Bold').text('At a glance', M, y);
  y += 22;
  const summary = report.summary;
  const tiles = [
    ['New tickets', summary.newTicketsThisMonth],
    ['Resolved', summary.resolvedThisMonth],
    ['Total assets', summary.totalAssets],
    ['Assigned assets', summary.assignedAssets],
    ['Expiring licenses', summary.expiringSubs],
    ['Overdue maintenance', summary.overdueMaintenance],
    ['Low stock', summary.lowStock],
    ['Companies', report.companyCount],
  ];
  const cols = 4;
  const gap = 10;
  const tileW = (CW - gap * (cols - 1)) / cols;
  const tileH = 55;
  tiles.forEach(([label, value], index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const x = M + col * (tileW + gap);
    const yy = y + row * (tileH + gap);
    doc.roundedRect(x, yy, tileW, tileH, 6).fillAndStroke('#F8FAFC', line);
    doc.rect(x, yy, 3, tileH).fill(primary);
    doc.fillColor(ink).fontSize(18).font('Helvetica-Bold').text(String(value), x + 11, yy + 10, { width: tileW - 18 });
    doc.fillColor(muted).fontSize(7.5).font('Helvetica').text(label.toUpperCase(), x + 11, yy + 35, { width: tileW - 18 });
  });
  y += Math.ceil(tiles.length / cols) * (tileH + gap) + 10;

  const chartImages = await buildIctReportChartImages(report.breakdowns, { width: 520, height: 280 });
  if (chartImages.length) {
    if (y + 24 > pageBottom()) addPage();
    doc.fillColor(ink).fontSize(13).font('Helvetica-Bold').text('Visual breakdown', M, y);
    y += 20;
    const chartGap = 12;
    const chartW = (CW - chartGap) / 2;
    const chartH = 168;
    const titleH = 13;
    const blockH = titleH + chartH + 12;
    for (let i = 0; i < chartImages.length; i += 2) {
      if (y + blockH > pageBottom()) addPage('Visual breakdown');
      for (let col = 0; col < 2; col++) {
        const chart = chartImages[i + col];
        if (!chart) break;
        const x = M + col * (chartW + chartGap);
        doc.fillColor(muted).fontSize(8).font('Helvetica-Bold').text(chart.title.toUpperCase(), x, y, { width: chartW });
        doc.image(chart.buffer, x, y + titleH, { width: chartW, height: chartH });
      }
      y += blockH;
    }
    y += 6;
  }

  const table = (sectionTitle, rows) => {
    if (y + 48 > pageBottom()) addPage(sectionTitle);
    doc.fillColor(primary).fontSize(12).font('Helvetica-Bold').text(sectionTitle, M, y);
    y += 19;
    if (!rows.length) {
      doc.fillColor(muted).fontSize(9).font('Helvetica').text('No data', M, y);
      y += 20;
      return;
    }
    const total = rows.reduce((sum, row) => sum + Number(row.value || 0), 0) || 1;
    rows.forEach((row, index) => {
      if (y + 24 > pageBottom()) addPage(sectionTitle);
      doc.rect(M, y, CW, 22).fillAndStroke(index % 2 ? '#FFFFFF' : '#F8FAFC', line);
      const name = String(row.name).replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
      doc.fillColor(ink).fontSize(8.5).font('Helvetica').text(name, M + 7, y + 7, { width: CW - 240, ellipsis: true });
      const barMax = 150;
      const barX = M + CW - 196;
      const barW = Math.max(2, (Number(row.value || 0) / total) * barMax);
      doc.roundedRect(barX, y + 8, barMax, 7, 3).fill('#E9EDF5');
      doc.roundedRect(barX, y + 8, barW, 7, 3).fill(primary);
      doc.fillColor(ink).fontSize(8.5).font('Helvetica-Bold').text(String(row.value), M + CW - 38, y + 6, { width: 30, align: 'right' });
      y += 22;
    });
    y += 12;
  };

  table('Tickets by Status', report.breakdowns.ticketsByStatus);
  table('Tickets by Priority', report.breakdowns.ticketsByPriority);
  table('Tickets by Category', report.breakdowns.ticketsByCategory);
  table('Assets by Type', report.breakdowns.assetsByType);
  table('Assets by Category', report.breakdowns.assetsByCategory);

  stampPdfFooters(doc, context, { reportTitle: title });
  doc.end();
});

// GET /api/reports/export.xlsx — branded, downloadable Excel workbook
export const exportExcel = asyncHandler(async (req, res) => {
  const report = await gatherReport(req.user, req.actingCompanyId);
  const company = await getBrandCompany(req.query.companyId);
  const chartImages = await buildIctReportChartImages(report.breakdowns, { width: 520, height: 280 });
  const wb = new ExcelJS.Workbook();
  wb.creator = company?.name || 'FleetOps';
  wb.created = new Date();

  const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4F46E5' } };
  const TITLE_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF0FB' } };
  const styleHeaderRow = (row) => {
    row.eachCell((cell) => {
      cell.fill = HEADER_FILL;
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
      cell.alignment = { vertical: 'middle' };
      cell.border = { bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } } };
    });
    row.height = 22;
  };

  // ── Summary sheet ──
  const summary = wb.addWorksheet('Summary', { properties: { defaultRowHeight: 18 } });
  summary.mergeCells('A1:B1');
  const titleCell = summary.getCell('A1');
  titleCell.value = `${company?.name || 'FleetOps'} — ICT Operations Report`;
  titleCell.font = { bold: true, size: 16, color: { argb: 'FF4F46E5' } };
  summary.getRow(1).height = 26;
  summary.mergeCells('A2:B2');
  summary.getCell('A2').value = `${report.period}  ·  Generated ${new Date().toLocaleString()}`;
  summary.getCell('A2').font = { italic: true, size: 10, color: { argb: 'FF64748B' } };
  summary.addRow([]);

  summary.columns = [{ key: 'metric', width: 34 }, { key: 'value', width: 18 }];
  const hRow = summary.addRow(['Metric', 'Value']);
  styleHeaderRow(hRow);
  const s = report.summary;
  const summaryRows = [
    ['New tickets this month', s.newTicketsThisMonth],
    ['Resolved this month', s.resolvedThisMonth],
    ['Total assets', s.totalAssets],
    ['Assigned assets', s.assignedAssets],
    ['Expiring/expired licenses', s.expiringSubs],
    ['Overdue maintenance', s.overdueMaintenance],
    ['Low-stock items', s.lowStock],
  ];
  summaryRows.forEach((r, i) => {
    const row = summary.addRow(r);
    if (i % 2 === 0) row.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8F9FD' } }; });
    row.getCell(2).font = { bold: true };
  });

  const addBreakdown = (name, rows) => {
    const ws = wb.addWorksheet(name);
    ws.columns = [{ header: 'Category', key: 'name', width: 30 }, { header: 'Count', key: 'value', width: 14 }];
    styleHeaderRow(ws.getRow(1));
    rows.forEach((r, i) => {
      const row = ws.addRow({ name: String(r.name).replace(/_/g, ' '), value: r.value });
      if (i % 2 === 0) row.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8F9FD' } }; });
    });
    // total row
    const totalRow = ws.addRow({ name: 'Total', value: rows.reduce((a, r) => a + (r.value || 0), 0) });
    totalRow.eachCell((c) => { c.font = { bold: true }; c.fill = TITLE_FILL; });
  };
  addBreakdown('Tickets by Status', report.breakdowns.ticketsByStatus);
  addBreakdown('Tickets by Priority', report.breakdowns.ticketsByPriority);
  addBreakdown('Tickets by Category', report.breakdowns.ticketsByCategory);
  addBreakdown('Assets by Type', report.breakdowns.assetsByType);
  addBreakdown('Assets by Category', report.breakdowns.assetsByCategory);

  if (chartImages.length) {
    const chartsWs = wb.addWorksheet('Charts');
    chartsWs.mergeCells('A1:H1');
    chartsWs.getCell('A1').value = 'Visual breakdown';
    chartsWs.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FF4F46E5' } };
    chartsWs.getRow(1).height = 24;
    const slots = [
      { col: 0.2, row: 1.5 },
      { col: 4.2, row: 1.5 },
      { col: 0.2, row: 17.5 },
      { col: 4.2, row: 17.5 },
    ];
    chartImages.forEach((chart, index) => {
      const slot = slots[index] || { col: 0.2, row: 1.5 + index * 16 };
      const titleRow = Math.floor(slot.row);
      chartsWs.getCell(titleRow + 1, Math.floor(slot.col) + 1).value = chart.title;
      chartsWs.getCell(titleRow + 1, Math.floor(slot.col) + 1).font = { bold: true, size: 11 };
      const imageId = wb.addImage({ buffer: chart.buffer, extension: 'png' });
      chartsWs.addImage(imageId, {
        tl: { col: slot.col, row: slot.row + 0.6 },
        ext: { width: 420, height: 230 },
      });
    });
  }

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="fleetops-report-${Date.now()}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
});

// ── Word (.docx) export ────────────────────────────────────────────────
// Uses the same reusable company-level letterhead as Fleet and asset reports.
export const exportWord = asyncHandler(async (req, res) => {
  const report = await gatherReport(req.user, req.actingCompanyId);
  const companyId = req.query.companyId || req.actingCompanyId;
  const loadedBrand = await loadCompanyBrand(companyId);
  const preparedBy = [req.user?.firstName, req.user?.lastName].filter(Boolean).join(' ') || req.user?.username || 'System user';
  const sectionLabels = {
    ticketsByStatus: 'Tickets by Status',
    ticketsByPriority: 'Tickets by Priority',
    ticketsByCategory: 'Tickets by Category',
    assetsByType: 'Assets by Type',
    assetsByCategory: 'Assets by Category',
  };
  const rows = Object.entries(report.breakdowns).flatMap(([section, values]) => values.map((item) => ({
    section: sectionLabels[section] || section,
    item: String(item.name).replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase()),
    count: item.value,
  })));
  const chartImages = await buildIctReportChartImages(report.breakdowns, { width: 520, height: 280 });
  const summary = {
    'New tickets this month': report.summary.newTicketsThisMonth,
    'Resolved this month': report.summary.resolvedThisMonth,
    'Total assets': report.summary.totalAssets,
    'Assigned assets': report.summary.assignedAssets,
    'Expiring / expired licenses': report.summary.expiringSubs,
    'Overdue maintenance': report.summary.overdueMaintenance,
    'Low-stock items': report.summary.lowStock,
    'Companies in scope': report.companyCount,
  };
  const buffer = await buildWordReport({
    companyId,
    title: 'ICT Operations Report',
    reportPeriod: report.period,
    preparedBy,
    emergencyContacts: loadedBrand.company?.telephone || null,
    summary,
    columns: [
      { header: 'Report Section', key: 'section' },
      { header: 'Category / Item', key: 'item' },
      { header: 'Count', key: 'count' },
    ],
    rows,
    chartImages,
  });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  res.setHeader('Content-Disposition', `attachment; filename="fleetops-report-${Date.now()}.docx"`);
  res.end(buffer);
});

