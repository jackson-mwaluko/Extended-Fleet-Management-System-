/*
 * Treasury phase 4: the documents a payment needs, on the company letterhead.
 *
 *   Payment voucher     every line, who prepared it, who released it at each
 *                       step, and (once paid) the bank references. Printable
 *                       at any stage; until released it says so across the top.
 *   Bank instruction    a letter to the paying bank: debit this account and pay
 *                       these beneficiaries. Only once released.
 *   Transfer instruction a letter to the bank to move money between the
 *                       group's accounts. Only once released.
 *   Bank file           the lines as CSV, for the bank's bulk upload.
 *
 * Each is built from the same reading the pages use (treasury.detail,
 * transfers.detail), so the access checks are theirs. The voucher, the bank
 * instruction and the transfer instruction can be sent for signature in the
 * Document Centre (docCentre/sources.service), only once released: signing
 * never stands in for the release chain.
 */
import PDFDocument from 'pdfkit';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { fetchLogo, loadBrand } from '../../utils/companyBrand.js';
import { getFinanceSettings } from '../finance/ledger.service.js';
import * as treasury from './treasury.service.js';
import * as transfers from './transfers.service.js';

export const RELEASED = ['APPROVED', 'SUBMITTED', 'COMPLETED'];
const INK = '#111827';
const MUTED = '#6B7280';
const LINE = '#E5E7EB';
const PAGE_A4 = { w: 595.28, h: 841.89 };
const METHOD = { BANK_TRANSFER: 'Bank transfer', MOBILE_MONEY: 'Mobile money', CHEQUE: 'Cheque', CASH: 'Cash', INTERNAL_TRANSFER: 'Internal transfer', OTHER: 'Other' };

const fmt = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
const plain = (s) => String(s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/[→]/g, '-').replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '');

/* ── Amount in words (pure) ───────────────────────────────────────────── */

const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function under1000(n) {
  const h = Math.floor(n / 100);
  const r = n % 100;
  const rest = r < 20 ? ONES[r] : `${TENS[Math.floor(r / 10)]}${r % 10 ? `-${ONES[r % 10]}` : ''}`;
  return [h ? `${ONES[h]} hundred` : '', rest].filter(Boolean).join(' and ');
}
/** 1234567.5, 'TZS' → "TZS one million, two hundred and thirty-four thousand, five hundred and sixty-seven and 50/100 only". */
export function amountInWords(amount, currency = 'TZS') {
  const value = Math.round(Math.abs(Number(amount || 0)) * 100) / 100;
  let whole = Math.floor(value);
  const cents = Math.round((value - whole) * 100);
  if (!whole) return `${currency} zero${cents ? ` and ${String(cents).padStart(2, '0')}/100` : ''} only`;
  const scales = ['', 'thousand', 'million', 'billion', 'trillion'];
  const parts = [];
  for (let i = 0; whole > 0 && i < scales.length; i += 1) {
    const chunk = whole % 1000;
    if (chunk) parts.unshift(`${under1000(chunk)}${scales[i] ? ` ${scales[i]}` : ''}`);
    whole = Math.floor(whole / 1000);
  }
  return `${currency} ${parts.join(', ')}${cents ? ` and ${String(cents).padStart(2, '0')}/100` : ''} only`;
}

/* ── Drawing ──────────────────────────────────────────────────────────── */

export async function letterheadFor(companyId) {
  const [brand, settings] = await Promise.all([loadBrand(companyId), getFinanceSettings(companyId).catch(() => ({}))]);
  const logo = await fetchLogo(brand.company?.logoUrl).catch(() => null);
  return { brand, settings, logo };
}

/**
 * A one-or-more page A4 document. draw(api) lays out the body with api.text,
 * api.table, api.facts, api.signatures; returns the PDF buffer.
 */
export function render({ brand, settings = {}, logo }, { title, number, date, banner = null, info = {}, landscape = false, numberLabel = 'No.' }, draw) {
  // A landscape page (wide reports) swaps the page's sides.
  const PAGE = landscape ? { w: PAGE_A4.h, h: PAGE_A4.w } : PAGE_A4;
  const company = brand.company || {};
  const P = `#${String(brand.brand?.primary || company.brandPrimary || '0A3AA9').replace('#', '')}`;
  const companyName = plain(company.name || 'Company');
  const doc = new PDFDocument({ size: 'A4', layout: landscape ? 'landscape' : 'portrait', margin: 0, bufferPages: true, info: { Title: `${title} ${number}`, Author: companyName, ...info } });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const m = 40;
  const W = PAGE.w - m * 2;
  const BOTTOM = PAGE.h - 70;
  const font = (bold) => doc.font(bold ? 'Helvetica-Bold' : 'Helvetica');
  const text = (s, x, yy, o = {}) => font(o.bold).fontSize(o.size || 9).fillColor(o.color || INK).text(plain(s), x, yy, { lineBreak: !!o.width, width: o.width, align: o.align || 'left' });
  const heightOf = (s, w, o = {}) => font(o.bold).fontSize(o.size || 9).heightOfString(plain(s), { width: w });
  const hair = (yy) => doc.save().moveTo(m, yy).lineTo(m + W, yy).lineWidth(0.6).stroke(LINE).restore();
  let y = 0;

  const header = (first) => {
    doc.save().rect(0, 0, PAGE.w, 6).fill(P).restore();
    if (!first) {
      text(companyName, m, 22, { bold: true, size: 10, color: P, width: 300 });
      text(`${title} · ${number}`, PAGE.w - m - 260, 22, { bold: true, size: 10, width: 260, align: 'right' });
      hair(42);
      return 54;
    }
    let hasLogo = false;
    if (logo) { try { doc.image(logo, m, 24, { fit: [140, 44], valign: 'center' }); hasLogo = true; } catch { hasLogo = false; } }
    if (!hasLogo) text(companyName, m, 32, { bold: true, size: 15, color: P, width: 290 });
    const lines = [hasLogo ? companyName : null, ...(brand.addressLines || []).filter((l) => !String(l).startsWith('Tel:')), [company.telephone ? `Tel: ${company.telephone}` : null, company.email].filter(Boolean).join('  ·  '), settings.invoiceTin ? `TIN: ${settings.invoiceTin}` : null].filter(Boolean);
    let cy = 74;
    lines.forEach((v, i) => { text(v, m, cy, { size: 8, bold: hasLogo && i === 0, color: hasLogo && i === 0 ? INK : MUTED, width: 300 }); cy += 11; });
    text(title, PAGE.w - m - 250, 28, { bold: true, size: 20, width: 250, align: 'right' });
    text(numberLabel ? `${numberLabel} ${number}` : number, PAGE.w - m - 250, 56, { bold: true, size: 11, color: P, width: 250, align: 'right' });
    text(`Date: ${day(date)}`, PAGE.w - m - 250, 72, { size: 9, color: MUTED, width: 250, align: 'right' });
    let end = Math.max(cy, 96) + 6;
    if (banner) {
      doc.save().roundedRect(m, end, W, 22, 6).fill(banner.color === 'red' ? '#FEE2E2' : '#FEF3C7').restore();
      text(banner.text, m + 10, end + 7, { bold: true, size: 9, color: banner.color === 'red' ? '#991B1B' : '#92400E', width: W - 20 });
      end += 30;
    }
    hair(end);
    return end + 12;
  };
  const room = (h) => { if (y + h > BOTTOM) { doc.addPage(); y = header(false); } };

  const api = {
    get y() { return y; },
    gap(h = 8) { y += h; },
    heading(s) { room(24); text(String(s).toUpperCase(), m, y, { bold: true, size: 7.5, color: '#9CA3AF' }); y += 13; },
    para(s, o = {}) { const h = heightOf(s, W, o); room(h + 4); text(s, m, y, { ...o, width: W }); y += h + (o.after ?? 6); },
    facts(rows) {
      const cols = 2;
      const cw = W / cols;
      for (let i = 0; i < rows.length; i += cols) {
        const slice = rows.slice(i, i + cols);
        const h = Math.max(...slice.map(([, v]) => heightOf(v || '-', cw - 110, { bold: true }))) + 6;
        room(h);
        slice.forEach(([k, v], j) => {
          text(k, m + j * cw, y, { size: 8, color: MUTED, width: 100 });
          text(v || '-', m + j * cw + 100, y, { bold: true, size: 9, width: cw - 110 });
        });
        y += h;
      }
    },
    table(cols, rows, { total = null } = {}) {
      const fixed = cols.reduce((t, c) => t + (c.w || 0), 0);
      const flex = cols.filter((c) => !c.w).length || 1;
      const widths = cols.map((c) => c.w || (W - fixed) / flex);
      const xs = [];
      widths.reduce((x, w) => { xs.push(x); return x + w; }, m);
      const head = () => {
        doc.save().roundedRect(m, y, W, 20, 4).fill('#F3F4F6').restore();
        cols.forEach((c, i) => text(c.label, xs[i] + 5, y + 6, { bold: true, size: 7.5, width: widths[i] - 10, align: c.align }));
        y += 24;
      };
      room(44); head();
      for (const r of rows) {
        const h = Math.max(...r.map((v, i) => heightOf(v ?? '', widths[i] - 10, { size: 8.5 }))) + 8;
        if (y + h > BOTTOM) { doc.addPage(); y = header(false); head(); }
        r.forEach((v, i) => text(v ?? '', xs[i] + 5, y, { size: 8.5, width: widths[i] - 10, align: cols[i].align, bold: cols[i].bold }));
        y += h;
        doc.save().moveTo(m, y - 4).lineTo(m + W, y - 4).lineWidth(0.4).stroke(LINE).restore();
      }
      if (total) {
        room(22);
        text(total.label, m, y + 2, { bold: true, size: 10, width: W - 130, align: 'right' });
        text(total.value, m + W - 125, y + 2, { bold: true, size: 10, width: 120, align: 'right' });
        y += 22;
      }
    },
    signatures(boxes) {
      const per = Math.min(3, boxes.length) || 1;
      const bw = (W - (per - 1) * 14) / per;
      for (let i = 0; i < boxes.length; i += per) {
        room(78);
        boxes.slice(i, i + per).forEach((b, j) => {
          const x = m + j * (bw + 14);
          text(b.role, x, y, { size: 7.5, bold: true, color: '#9CA3AF', width: bw });
          text(b.name || '', x, y + 13, { bold: true, size: 9.5, width: bw });
          text(b.note || '', x, y + 26, { size: 8, color: MUTED, width: bw });
          doc.save().moveTo(x, y + 62).lineTo(x + bw, y + 62).lineWidth(0.6).stroke('#9CA3AF').restore();
          text('Signature', x, y + 65, { size: 7, color: MUTED, width: bw });
        });
        y += 82;
      }
    },
  };

  y = header(true);
  draw(api);
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    text(`${companyName} · ${title} ${number} · page ${i + 1} of ${range.count}`, m, PAGE.h - 34, { size: 7, color: MUTED, width: W, align: 'center' });
  }
  doc.end();
  return done;
}

/* ── Payments ─────────────────────────────────────────────────────────── */

const bankLine = (l) => [l.bankName, l.accountNumber].filter(Boolean).join(' ') || '-';
const approvalsOf = (d) => d.release?.approvals || [];
const bankLines = (d) => d.lines.filter((line) => !['REMOVED', 'FAILED', 'REVERSED'].includes(line.status));
const voucherLineNote = (line) => {
  if (line.status === 'REVERSED') return ['Reversed', day(line.reversedAt), line.reversalReason].filter(Boolean).join(' · ');
  if (line.status === 'PAID' && line.reference) return `Paid, ref ${line.reference}`;
  if (line.status === 'FAILED') return `Failed: ${line.failureReason || ''}`;
  return null;
};

export async function voucherPdf(req, id) {
  const d = await treasury.detail(req, id);
  const head = await letterheadFor(d.company.id);
  const released = RELEASED.includes(d.status);
  const banner = d.status === 'CANCELLED' ? { text: `CANCELLED${d.cancelReason ? `: ${d.cancelReason}` : ''}`, color: 'red' }
    : !released ? { text: 'NOT YET RELEASED: do not pay on this voucher until every release step is signed off.', color: 'amber' } : null;
  const lines = d.lines.filter((l) => l.status !== 'REMOVED');
  const destinationLabel = d.method === 'CASH' ? 'Cash handover' : d.method === 'MOBILE_MONEY' ? 'Network / mobile' : 'Bank / account';
  const buffer = await render(head, { title: 'Payment Voucher', number: d.number, date: d.payOn || d.createdAt, banner, info: { Subject: d.name } }, (pdf) => {
    pdf.facts([
      ['Company', d.company.name], ['Pay on', day(d.payOn) || 'As soon as released'],
      ['Paid from', d.account ? `${d.account.name}${d.account.accountNumber ? ` (${d.account.accountNumber})` : ''}` : '-'], ['Method', METHOD[d.method] || d.method],
      ['Priority', d.priority === 'NORMAL' ? 'Normal' : d.priority], ['Status', { DRAFT: 'Draft', PENDING_APPROVAL: 'Awaiting release', APPROVED: 'Released', SUBMITTED: 'Sent to the bank', COMPLETED: 'Completed', CANCELLED: 'Cancelled' }[d.status] || d.status],
    ]);
    pdf.gap(6);
    pdf.heading('Payments');
    pdf.table([
      { label: '#', w: 22 }, { label: 'Beneficiary' }, { label: destinationLabel, w: 110 }, { label: 'For' }, { label: `Amount (${d.currency})`, w: 92, align: 'right', bold: true },
    ], lines.map((l, i) => [String(i + 1), l.beneficiaryName || '-', l.cashRecipientName ? `Cash recipient: ${l.cashRecipientName}` : bankLine(l), [l.sourceNumber, l.description, l.paymentControlNumber ? `Control number: ${l.paymentControlNumber}` : null, voucherLineNote(l)].filter(Boolean).join(' · '), fmt(l.amount)]),
    { total: { label: `Total (${d.currency})`, value: fmt(lines.reduce((s, l) => s + l.amount, 0)) } });
    pdf.para(`Amount in words: ${amountInWords(lines.reduce((s, l) => s + l.amount, 0), d.currency)}.`, { size: 8.5, color: MUTED, after: 10 });
    if (d.notes) pdf.para(`Notes: ${d.notes}`, { size: 8.5 });
    pdf.gap(8);
    pdf.heading('Authorisation');
    pdf.signatures([
      { role: 'Prepared by', name: d.preparedBy, note: day(d.createdAt) },
      ...(d.release?.levels || []).map((l) => {
        const a = approvalsOf(d).find((x) => x.step === l.step);
        return { role: `Released: ${l.label}`, name: a?.by?.name || '', note: a ? `${day(a.at)}${a.emergency ? ' (emergency)' : ''}` : 'Not yet' };
      }),
    ]);
  });
  return { buffer, name: `${d.number}-voucher.pdf`, companyId: d.company.id, title: `Payment voucher ${d.number} · ${d.name}`, status: d.status };
}

export async function bankInstructionPdf(req, id) {
  const d = await treasury.detail(req, id);
  if (!RELEASED.includes(d.status)) throw ApiError.conflict('The bank instruction is issued once the payment is released.');
  if (d.method === 'CASH') throw ApiError.conflict('Use the payment voucher for a cash handover.');
  if (!d.account) throw ApiError.badRequest('Choose the account the payment is made from first.');
  const lines = bankLines(d);
  if (!lines.length) throw ApiError.conflict('There are no lines to include in this bank instruction.');
  const head = await letterheadFor(d.company.id);
  const total = lines.reduce((s, l) => s + l.amount, 0);
  const buffer = await render(head, { title: 'Payment Instruction', number: d.number, date: d.releasedAt || d.payOn, info: { Subject: `Payment instruction to ${d.account.bankName || 'the bank'}` } }, (pdf) => {
    pdf.para('The Manager', { bold: true, after: 1 });
    pdf.para(d.account.bankName || 'Our bank', { after: 12 });
    pdf.para(`Re: Payment instruction ${d.number}`, { bold: true, size: 10.5, after: 8 });
    pdf.para(`Please debit our account ${d.account.name}${d.account.accountNumber ? `, number ${d.account.accountNumber}` : ''}, with ${d.currency} ${fmt(total)} (${amountInWords(total, d.currency)}) and pay the beneficiar${lines.length === 1 ? 'y' : 'ies'} below by ${(METHOD[d.method] || 'transfer').toLowerCase()}${d.payOn ? ` on ${day(d.payOn)}` : ''}, quoting the reference shown.`, { after: 10 });
    pdf.table([
      { label: '#', w: 22 }, { label: 'Beneficiary' }, { label: 'Bank', w: 100 }, { label: 'Account', w: 90 }, { label: 'Reference', w: 80 }, { label: `Amount (${d.currency})`, w: 88, align: 'right', bold: true },
    ], lines.map((l, i) => [String(i + 1), l.beneficiaryName || '-', l.bankName || '-', l.accountNumber || '-', l.paymentControlNumber || l.sourceNumber || d.number, fmt(l.amount)]),
    { total: { label: `Total (${d.currency})`, value: fmt(total) } });
    pdf.para('Please confirm execution with the bank reference for each payment.', { after: 16 });
    pdf.para('Yours faithfully,', { after: 6 });
    pdf.para(`For and on behalf of ${d.company.name}`, { bold: true, after: 8 });
    pdf.signatures([{ role: 'Authorised signatory', name: '' }, { role: 'Authorised signatory', name: '' }]);
  });
  return { buffer, name: `${d.number}-bank-instruction.pdf`, companyId: d.company.id, title: `Bank instruction ${d.number} · ${d.account.bankName || d.account.name}`, status: d.status };
}

/** The lines as CSV for the bank's bulk upload: one row per beneficiary still to pay (or paid). */
export async function bankFileCsv(req, id) {
  const d = await treasury.detail(req, id);
  if (!RELEASED.includes(d.status)) throw ApiError.conflict('The bank file is made once the payment is released.');
  if (d.method === 'CASH') throw ApiError.conflict('Use the payment voucher for a cash handover.');
  const lines = bankLines(d);
  if (!lines.length) throw ApiError.conflict('There are no lines to include in this bank file.');
  if (lines.some((line) => line.paymentControlNumber && !line.accountNumber)) throw ApiError.conflict('Pay control-number-only lines through the bank or payment portal using the control number.');
  const q = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = [['Beneficiary', 'Bank', 'Account number', 'Amount', 'Currency', 'Reference', 'Narration', 'Pay on']];
  for (const l of lines) {
    rows.push([l.beneficiaryName, l.bankName, l.accountNumber, Number(l.amount).toFixed(2), l.currency || d.currency, l.paymentControlNumber || l.sourceNumber || d.number, `${d.number} ${l.description || ''}`.slice(0, 120), d.payOn ? new Date(d.payOn).toISOString().slice(0, 10) : '']);
  }
  return { csv: rows.map((r) => r.map(q).join(',')).join('\r\n'), name: `${d.number}-bank-file.csv` };
}

/* ── Transfers ────────────────────────────────────────────────────────── */

export async function transferInstructionPdf(req, id) {
  const t = await transfers.detail(req, id);
  if (!['APPROVED', 'COMPLETED'].includes(t.status)) throw ApiError.conflict('The transfer instruction is issued once the transfer is released.');
  const head = await letterheadFor(t.from.companyId);
  const fromAcc = await prisma.finAccount.findUnique({ where: { id: t.from.accountId }, select: { bankName: true, accountNumber: true } });
  const buffer = await render(head, { title: 'Transfer Instruction', number: t.number, date: t.valueDate }, (pdf) => {
    pdf.para('The Manager', { bold: true, after: 1 });
    pdf.para(fromAcc?.bankName || 'Our bank', { after: 12 });
    pdf.para(`Re: Transfer instruction ${t.number}`, { bold: true, size: 10.5, after: 8 });
    pdf.para(`Please transfer ${t.currency} ${fmt(t.amount)} (${amountInWords(t.amount, t.currency)}) on ${day(t.valueDate)} as follows:`, { after: 8 });
    pdf.facts([
      ['From account', `${t.from.account}${fromAcc?.accountNumber ? ` (${fromAcc.accountNumber})` : ''}`], ['Account holder', t.from.company],
      ['To account', `${t.to.account}${t.to.accountNumber ? ` (${t.to.accountNumber})` : ''}`], ['Account holder', t.to.company],
      ['To bank', t.to.bankName || '-'], ['Reference', t.number],
      ...(t.toCurrency !== t.currency ? [['Amount received', `${t.toCurrency} ${fmt(t.toAmount)}`]] : []),
    ]);
    if (t.reason) pdf.para(`Purpose: ${t.reason}`, { size: 9, after: 10 });
    pdf.gap(8);
    pdf.para('Yours faithfully,', { after: 6 });
    pdf.para(`For and on behalf of ${t.from.company}`, { bold: true, after: 8 });
    pdf.signatures([{ role: 'Authorised signatory', name: '' }, { role: 'Authorised signatory', name: '' }]);
  });
  return { buffer, name: `${t.number}-instruction.pdf`, companyId: t.from.companyId, title: `Transfer instruction ${t.number}`, status: t.status };
}
