/*
 * A payslip as an A4 PDF on the company letterhead: employee and period,
 * earnings, deductions (statutory first), net pay, the employer's
 * contributions shown for information, and year-to-date totals. Built from the
 * payslip's own snapshot, so it matches what was locked even if salaries
 * change later. The bank account is printed masked.
 */
import PDFDocument from 'pdfkit';
import { loadBrand, fetchLogo } from '../../utils/companyBrand.js';

const INK = '#111827';
const MUTED = '#6B7280';
const LINE = '#E5E7EB';
const M = 40;
const W = 595.28;

const money = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Helvetica covers Latin-1 only.
const plain = (s) => String(s ?? '').replace(/[–—−]/g, '-').replace(/[^\x20-\x7E\xA0-\xFF]/g, '');

function table(doc, x, y, width, title, rows, totalLabel, total, colour) {
  doc.font('Helvetica-Bold').fontSize(10).fillColor(colour).text(title.toUpperCase(), x, y, { width });
  let cy = y + 16;
  doc.moveTo(x, cy - 3).lineTo(x + width, cy - 3).strokeColor(LINE).lineWidth(0.8).stroke();
  doc.font('Helvetica').fontSize(9).fillColor(INK);
  for (const r of rows) {
    doc.text(plain(r.name), x, cy, { width: width - 90 });
    doc.text(money(r.amount), x + width - 90, cy, { width: 90, align: 'right' });
    cy += 15;
  }
  if (!rows.length) { doc.fillColor(MUTED).text('None', x, cy); cy += 15; }
  doc.moveTo(x, cy + 1).lineTo(x + width, cy + 1).strokeColor(LINE).stroke();
  doc.font('Helvetica-Bold').fillColor(INK).text(totalLabel, x, cy + 6, { width: width - 90 });
  doc.text(money(total), x + width - 90, cy + 6, { width: 90, align: 'right' });
  return cy + 24;
}

/** Render one payslip to a Buffer. payslip = Payslip row with its `data` snapshot. */
export async function renderPayslipPdf(payslip, { companyId } = {}) {
  const data = payslip.data || {};
  const { company, brand, addressLines } = await loadBrand(companyId || payslip.companyId);
  const logo = await fetchLogo(company?.logoUrl);
  const primary = `#${brand.primary}`;

  const doc = new PDFDocument({ size: 'A4', margin: M, info: { Title: `Payslip ${payslip.number}`, Author: plain(company?.name || '') } });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  // Letterhead
  let top = M;
  if (logo) { try { doc.image(logo, M, top, { fit: [70, 50] }); } catch { /* unreadable logo */ } }
  const hx = logo ? M + 82 : M;
  doc.font('Helvetica-Bold').fontSize(15).fillColor(INK).text(plain(company?.name || 'Payslip'), hx, top, { width: 300 });
  doc.font('Helvetica').fontSize(8).fillColor(MUTED).text(addressLines.map(plain).join('  |  '), hx, top + 20, { width: 300 });
  doc.font('Helvetica-Bold').fontSize(18).fillColor(primary).text('PAYSLIP', W - M - 160, top, { width: 160, align: 'right' });
  doc.font('Helvetica').fontSize(9).fillColor(INK)
    .text(plain(data.period || data.periodCode || ''), W - M - 160, top + 24, { width: 160, align: 'right' })
    .fillColor(MUTED).text(`No. ${plain(payslip.number)}`, W - M - 160, top + 37, { width: 160, align: 'right' });
  top += 64;
  doc.moveTo(M, top).lineTo(W - M, top).strokeColor(primary).lineWidth(1.5).stroke();

  // Employee block
  top += 12;
  const facts = [
    ['Employee', data.payrollName], ['Employee No.', data.employeeNo], ['Department', data.department],
    ['Category', data.category ? String(data.category).replaceAll('_', ' ') : null], ['Payment', data.paymentMethod ? String(data.paymentMethod).replaceAll('_', ' ') : null], ['Account', data.bankAccountMasked],
  ].filter(([, v]) => v);
  const colW = (W - 2 * M) / 3;
  facts.forEach(([k, v], i) => {
    const x = M + (i % 3) * colW; const y = top + Math.floor(i / 3) * 28;
    doc.font('Helvetica').fontSize(7.5).fillColor(MUTED).text(k.toUpperCase(), x, y, { width: colW - 8 });
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(INK).text(plain(v), x, y + 10, { width: colW - 8 });
  });
  top += Math.ceil(facts.length / 3) * 28 + 10;

  // Earnings | deductions
  const half = (W - 2 * M - 20) / 2;
  const earnings = data.earnings || [];
  const deductions = data.deductions || [];
  const totalDed = deductions.reduce((s, d) => s + Number(d.amount || 0), 0);
  const leftEnd = table(doc, M, top, half, 'Earnings', earnings, 'Gross pay', data.gross, primary);
  const rightEnd = table(doc, M + half + 20, top, half, 'Deductions', deductions, 'Total deductions', totalDed, primary);
  top = Math.max(leftEnd, rightEnd) + 6;

  // Net pay band
  doc.rect(M, top, W - 2 * M, 34).fill(primary);
  doc.font('Helvetica-Bold').fontSize(12).fillColor('#FFFFFF').text('NET PAY', M + 12, top + 11);
  doc.text(`${plain(data.currency || 'TZS')} ${money(data.net)}`, W - M - 252, top + 11, { width: 240, align: 'right' });
  top += 48;

  // Tax and employer info, year to date
  const third = (W - 2 * M - 20) / 2;
  table(doc, M, top, third, 'Employer contributions (not deducted)', data.employerContributions || [], 'Total', (data.employerContributions || []).reduce((s, d) => s + Number(d.amount || 0), 0), MUTED);
  const ytd = data.ytd || {};
  table(doc, M + third + 20, top, third, 'Year to date', [
    { name: 'Gross pay', amount: ytd.gross }, { name: 'Taxable income', amount: ytd.taxable },
    { name: 'PAYE', amount: ytd.paye }, { name: 'NSSF (employee)', amount: ytd.nssf },
  ].filter((r) => r.amount != null), 'Net pay', ytd.net, MUTED);

  // Footer
  doc.font('Helvetica').fontSize(7.5).fillColor(MUTED)
    .text(plain(data.footerNote || 'This payslip is confidential. Please report any error to Human Resources within 7 days.'), M, 841.89 - M - 24, { width: W - 2 * M, align: 'center' });

  doc.end();
  return done;
}

export default { renderPayslipPdf };
