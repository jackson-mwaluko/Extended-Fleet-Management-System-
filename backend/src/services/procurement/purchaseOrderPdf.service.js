/*
 * The purchase order as a PDF on the company letterhead, in two forms:
 *   PO   Purchase Order
 *   LPO  Local Purchase Order: the same order issued to a local supplier, under
 *        its LPO number (LPO-<year>-<n>, the order's own sequence), valid 30 days.
 * Letterhead: the company's logo, colour, address and contacts (company record,
 * utils/companyBrand.js) and its TIN (Finance settings). Then the supplier and
 * where to deliver, the lines, totals, the agreed payment terms and schedule,
 * the conditions, and who prepared and approved the order. The company stamp
 * (Finance settings) goes on an issued order, never on a cancelled one.
 */
import PDFDocument from 'pdfkit';
import prisma from '../../config/prisma.js';
import { fetchLogo, loadBrand } from '../../utils/companyBrand.js';
import { getFinanceSettings } from '../finance/ledger.service.js';
import { procurementSettings } from './procurement.service.js';
import { describePlan, partAmounts, scheduleOf } from './paymentTerms.service.js';

const INK = '#111827';
const MUTED = '#6B7280';
const LINE = '#E5E7EB';
const PAGE = { w: 595.28, h: 841.89 };
export const PO_KINDS = { PO: 'Purchase Order', LPO: 'Local Purchase Order' };
export const LPO_VALID_DAYS = 30; // unless set in procurement settings

const money = (n, dp = 2) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
const qtyText = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 3 });
const day = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
// Helvetica has no arrows, curly quotes or symbols outside Latin-1.
const plain = (s) => String(s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/→/g, '-').replace(/[^\x20-\x7E -ÿ]/g, '');
const nameOf = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email || '' : '');
function tint(hex, amount) {
  const h = hex.replace('#', '');
  const c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return `#${c.map((v) => Math.round(v + (255 - v) * amount).toString(16).padStart(2, '0')).join('')}`;
}

/** The number printed on the document (pure): an LPO uses the order's own sequence under LPO-. */
export const documentNumber = (number, kind) => (kind === 'LPO' ? String(number).replace(/^PO-/, 'LPO-') : number);

/** The standard conditions, used until the company sets its own in procurement settings. */
export const STANDARD_CONDITIONS = [
  'Quote this order number on every delivery note and invoice; invoices without it may be returned.',
  'Deliver the goods or services exactly as described, by the expected date. Late or partial delivery must be agreed in writing.',
  'Goods are inspected on delivery. Anything that fails inspection is returned at the supplier\'s cost and must be replaced.',
  'Prices are fixed as shown. No change in price, quantity or specification is accepted without a written amendment.',
  'Payment is made by the terms shown, against a correct invoice matching this order and the goods accepted.',
];

/**
 * The conditions printed on the order (pure): the company's own, else the standard
 * ones; an LPO also states how long it is valid.
 */
export function conditionsFor(kind, { conditions = null, validDays = LPO_VALID_DAYS } = {}) {
  const list = (Array.isArray(conditions) && conditions.length ? conditions : STANDARD_CONDITIONS)
    .map((c) => (kind === 'LPO' ? String(c).replace(/\bthis order number\b/gi, 'this LPO number') : String(c)));
  return [...list, ...(kind === 'LPO' ? [`This Local Purchase Order is valid for ${validDays} day${validDays === 1 ? '' : 's'} from the date of issue.`] : [])];
}

/** Everything the document needs, loaded once. */
export async function loadPurchaseOrderDocument(orderId) {
  const po = await prisma.purchaseOrder.findUnique({ where: { id: String(orderId) }, include: { lines: true } });
  if (!po) return null;
  const [brand, settings, vendor, profile, warehouse, pr, creator, rules] = await Promise.all([
    loadBrand(po.companyId),
    getFinanceSettings(po.companyId).catch(() => ({})),
    po.vendorId ? prisma.vendor.findUnique({ where: { id: po.vendorId }, select: { name: true, address: true, phone: true, email: true } }).catch(() => null) : null,
    po.vendorId ? prisma.supplierProfile.findUnique({ where: { companyId_vendorId: { companyId: po.companyId, vendorId: po.vendorId } }, select: { taxNumber: true } }).catch(() => null) : null,
    po.warehouseId ? prisma.storeWarehouse.findUnique({ where: { id: po.warehouseId }, select: { name: true, location: true } }).catch(() => null) : null,
    po.requisitionId ? prisma.purchaseRequisition.findUnique({ where: { id: po.requisitionId }, select: { number: true, department: true, requestingDepartment: true, requestedById: true } }).catch(() => null) : null,
    po.createdById ? prisma.user.findUnique({ where: { id: po.createdById }, select: { firstName: true, lastName: true, email: true, jobTitle: true } }).catch(() => null) : null,
    procurementSettings(po.companyId).catch(() => ({})),
  ]);
  // Who approved: the last level of the requisition's approval, and the supplier choice when it needed the second approval.
  const events = po.requisitionId ? await prisma.purchaseEvent.findMany({ where: { requisitionId: po.requisitionId, action: { in: ['APPROVE_STEP', 'APPROVE_EMERGENCY', 'AWARD_APPROVE_STEP', 'AWARD_APPROVE_EMERGENCY'] } }, orderBy: { createdAt: 'asc' } }).catch(() => []) : [];
  const lastOf = (actions) => [...events].reverse().find((e) => actions.includes(e.action) && e.createdAt <= new Date(po.issuedAt.getTime() + 60000));
  const prApproval = lastOf(['APPROVE_STEP', 'APPROVE_EMERGENCY']);
  const awardApproval = lastOf(['AWARD_APPROVE_STEP', 'AWARD_APPROVE_EMERGENCY']);
  const ids = [prApproval?.userId, awardApproval?.userId].filter(Boolean);
  const people = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, email: true, jobTitle: true } }).catch(() => []) : [];
  const person = (id) => people.find((u) => u.id === id) || null;
  const issued = po.status !== 'CANCELLED';
  const [logo, stamp] = await Promise.all([
    fetchLogo(brand.company?.logoUrl),
    issued && settings.invoiceStampUrl ? fetchLogo(settings.invoiceStampUrl) : null,
  ]);
  return {
    po, brand, settings, logo, stamp, warehouse, pr,
    document: { conditions: rules.poConditions || null, validDays: rules.lpoValidDays || LPO_VALID_DAYS },
    supplier: { name: po.supplierName, address: vendor?.address || null, phone: vendor?.phone || null, email: vendor?.email || null, tin: profile?.taxNumber || null },
    preparedBy: creator ? { name: nameOf(creator), title: creator.jobTitle || null, at: po.issuedAt } : null,
    approvedBy: [
      prApproval ? { name: nameOf(person(prApproval.userId)), title: person(prApproval.userId)?.jobTitle || null, at: prApproval.createdAt, what: 'Purchase approved' } : null,
      awardApproval ? { name: nameOf(person(awardApproval.userId)), title: person(awardApproval.userId)?.jobTitle || null, at: awardApproval.createdAt, what: 'Supplier approved' } : null,
    ].filter(Boolean),
  };
}

/** Render the order (PO or LPO) to a PDF buffer. */
export function renderPurchaseOrderPdf(data, { kind = 'PO', compress = true } = {}) {
  const { po, brand, settings = {}, logo, stamp, warehouse, pr, supplier, preparedBy, approvedBy = [] } = data;
  const validDays = data.document?.validDays || LPO_VALID_DAYS;
  const company = brand.company || {};
  const P = `#${String(brand.brand?.primary || company.brandPrimary || '0A3AA9').replace('#', '')}`;
  const P_FAINT = tint(P, 0.94);
  const P_SOFT = tint(P, 0.85);
  const title = PO_KINDS[kind] || PO_KINDS.PO;
  const number = documentNumber(po.number, kind);
  const companyName = plain(company.name || 'Company');
  const cur = po.currency;

  const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true, compress, info: { Title: `${title} ${number}`, Author: companyName, Subject: `${title} ${number} to ${po.supplierName}` } });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const m = 40;
  const W = PAGE.w - m * 2;
  const BOTTOM = PAGE.h - 60;
  const font = (bold) => doc.font(bold ? 'Helvetica-Bold' : 'Helvetica');
  const text = (s, x, y, o = {}) => font(o.bold).fontSize(o.size || 9).fillColor(o.color || INK).text(plain(s), x, y, {
    lineBreak: !!o.width, width: o.width, align: o.align || 'left', characterSpacing: o.spacing || 0, ...(o.height ? { height: o.height, ellipsis: true } : {}),
  });
  const heightOf = (s, w, o = {}) => font(o.bold).fontSize(o.size || 9).heightOfString(plain(s), { width: w });
  const label = (s, x, y, o = {}) => text(String(s).toUpperCase(), x, y, { size: 6.8, bold: true, color: o.color || '#9CA3AF', spacing: 0.7, width: o.width, align: o.align });
  const hair = (x1, y1, x2, color = LINE, w = 0.6) => doc.save().moveTo(x1, y1).lineTo(x2, y1).lineWidth(w).stroke(color).restore();
  const soft = (x, y, w, h, fill = P_FAINT, r = 10) => doc.save().roundedRect(x, y, w, h, r).fill(fill).restore();

  /* ── Letterhead ── */
  // The full letterhead on page 1; later pages carry a slim header (name, title, number).
  const letterhead = (compact = false) => {
    doc.save().rect(0, 0, PAGE.w, 6).fill(P).restore();
    if (compact) {
      text(companyName, m, 24, { bold: true, size: 10, color: P, width: 300, height: 14 });
      text(`${title}  ·  ${kind === 'LPO' ? 'LPO' : 'PO'} No. ${number}`, PAGE.w - m - 260, 24, { bold: true, size: 10, color: INK, width: 260, align: 'right' });
      hair(m, 44, m + W);
      return 50;
    }
    let hasLogo = false;
    if (logo) { try { doc.image(logo, m, 26, { fit: [150, 46], valign: 'center' }); hasLogo = true; } catch { hasLogo = false; } }
    // No logo: the name in the company colour, shrunk to fit one line.
    if (!hasLogo) { const size = Math.max(10, Math.min(17, 17 * (290 / Math.max(1, font(true).fontSize(17).widthOfString(companyName))))); text(companyName, m, 34 + (17 - size) / 2, { bold: true, size, color: P, width: 290, height: size + 6 }); }
    const lines = [
      hasLogo ? companyName : null,
      ...brand.addressLines.filter((l) => !String(l).startsWith('Tel:')),
      [company.telephone ? `Tel: ${company.telephone}` : null, company.email].filter(Boolean).join('  ·  '),
      [company.website, settings.invoiceTin ? `TIN: ${settings.invoiceTin}` : null].filter(Boolean).join('  ·  '),
    ].filter(Boolean);
    let cy = 76;
    lines.forEach((v, i) => { text(v, m, cy, { size: 8, bold: hasLogo && i === 0, color: hasLogo && i === 0 ? INK : MUTED, width: 300, height: 11 }); cy += 11.5; });
    text(title, PAGE.w - m - 240, 28, { bold: true, size: kind === 'LPO' ? 20 : 24, color: INK, width: 240, align: 'right' });
    text(`${kind === 'LPO' ? 'LPO' : 'PO'} No. ${number}`, PAGE.w - m - 240, 60, { bold: true, size: 11, color: P, width: 240, align: 'right' });
    text(`Date: ${day(po.issuedAt)}`, PAGE.w - m - 240, 76, { size: 9, color: MUTED, width: 240, align: 'right' });
    if (po.status === 'CANCELLED') text('CANCELLED', PAGE.w - m - 240, 90, { bold: true, size: 10, color: '#B91C1C', width: 240, align: 'right' });
    return Math.max(cy, 104) + 8;
  };

  let y = letterhead();
  hair(m, y, m + W);
  y += 14;

  /* ── Supplier and delivery ── */
  const colW = (W - 16) / 2;
  const block = (x, heading, name, rows) => {
    label(heading, x, y);
    text(name, x, y + 12, { bold: true, size: 11.5, width: colW, height: 16 });
    let by = y + 30;
    for (const r of rows.filter(Boolean)) { const h = heightOf(r, colW, { size: 8.5 }); text(r, x, by, { size: 8.5, color: '#4B5563', width: colW }); by += h + 2.5; }
    return by;
  };
  const leftEnd = block(m, 'Supplier', supplier.name, [supplier.address, supplier.tin ? `TIN: ${supplier.tin}` : null, [supplier.phone, supplier.email].filter(Boolean).join('  ·  ') || null]);
  const rightEnd = block(m + colW + 16, 'Deliver to', warehouse ? warehouse.name : companyName, [warehouse?.location, !warehouse ? brand.addressLines[0] : null, pr ? `For ${pr.department || pr.requestingDepartment || ''} (${pr.number})`.replace(' ()', '') : null]);
  y = Math.max(leftEnd, rightEnd) + 10;

  /* ── Key facts ── */
  const facts = [
    ['Order date', day(po.issuedAt)],
    ['Expected delivery', po.expectedAt ? day(po.expectedAt) : 'As agreed'],
    ['Currency', cur],
    ...(pr ? [['Requisition', pr.number]] : []),
    ...(kind === 'LPO' ? [['Valid until', day(new Date(new Date(po.issuedAt).getTime() + validDays * 864e5))]] : []),
  ];
  const fw = W / facts.length;
  soft(m, y, W, 36, '#F9FAFB');
  facts.forEach(([k, v], i) => {
    const fx = m + i * fw;
    if (i) doc.save().moveTo(fx, y + 9).lineTo(fx, y + 27).lineWidth(0.6).stroke(LINE).restore();
    label(k, fx + 12, y + 7.5);
    text(v, fx + 12, y + 19, { bold: true, size: 9.5, width: fw - 18, height: 12 });
  });
  y += 48;

  /* ── Lines ── */
  const cols = [['#', 22, 'left'], ['Description', 0, 'left'], ['Qty', 52, 'right'], ['Unit', 44, 'left'], [`Unit price (${cur})`, 82, 'right'], [`Amount (${cur})`, 88, 'right']];
  const fixed = cols.reduce((t, c) => t + c[1], 0);
  cols[1][1] = W - fixed;
  const xs = [];
  cols.reduce((x, c) => { xs.push(x); return x + c[1]; }, m);
  const head = () => {
    soft(m, y, W, 22, P_SOFT, 6);
    cols.forEach(([h, w, a], i) => text(h, xs[i] + 6, y + 7, { bold: true, size: 7.5, color: INK, width: w - 12, align: a }));
    y += 26;
  };
  head();
  po.lines.forEach((l, i) => {
    const amount = Number(l.quantity) * Number(l.unitCost);
    const h = Math.max(16, heightOf(l.description, cols[1][1] - 12, { size: 8.5 }) + 8);
    if (y + h > BOTTOM - 20) { doc.addPage(); y = letterhead(true) + 6; head(); }
    if (i % 2 === 1) doc.save().rect(m, y - 3, W, h).fill('#FAFAFB').restore();
    text(String(i + 1), xs[0] + 6, y, { size: 8.5, color: MUTED, width: cols[0][1] - 8 });
    text(l.description, xs[1] + 6, y, { size: 8.5, width: cols[1][1] - 12 });
    text(qtyText(l.quantity), xs[2] + 6, y, { size: 8.5, width: cols[2][1] - 12, align: 'right' });
    text(l.unit || '', xs[3] + 6, y, { size: 8.5, color: MUTED, width: cols[3][1] - 8 });
    text(money(l.unitCost), xs[4] + 6, y, { size: 8.5, width: cols[4][1] - 12, align: 'right' });
    text(money(amount), xs[5] + 6, y, { size: 8.5, bold: true, width: cols[5][1] - 12, align: 'right' });
    y += h;
    hair(m, y - 3, m + W, '#F1F2F4');
  });

  /* ── Total ── */
  const need = (h) => { if (y + h > BOTTOM) { doc.addPage(); y = letterhead(true) + 6; } };
  need(40);
  y += 6;
  const tw = 230;
  soft(m + W - tw, y, tw, 32, P_FAINT);
  doc.save().roundedRect(m + W - tw, y, 4, 32, 2).fill(P).restore();
  label('Order total', m + W - tw + 16, y + 7, { color: P });
  text(`${cur} ${money(po.total)}`, m + W - tw + 16, y + 16, { bold: true, size: 12, width: tw - 28, align: 'right' });
  text(`${po.lines.length} line${po.lines.length === 1 ? '' : 's'}`, m, y + 12, { size: 8.5, color: MUTED });
  y += 46;

  /* ── Payment terms ── */
  const plan = po.paymentPlan || null;
  const parts = plan ? scheduleOf(plan) : [];
  need(40 + parts.length * 13);
  label('Payment terms', m, y);
  text(describePlan(plan) || po.paymentTerms || 'As agreed with the supplier', m, y + 12, { bold: true, size: 9.5, width: W });
  y += 28;
  if (parts.length > 1 || (parts.length === 1 && parts[0].trigger !== 'AFTER_DELIVERY')) {
    const amounts = partAmounts(po.total, parts);
    parts.forEach((p, i) => {
      const due = p.trigger === 'ON_DATE' ? day(p.date) : p.trigger === 'ON_ORDER' ? 'On order' : p.trigger === 'ON_DELIVERY' ? 'On delivery' : `${p.days} days after delivery`;
      text(`${p.label}`, m + 10, y, { size: 8.5, width: 250 });
      text(due, m + 270, y, { size: 8.5, color: MUTED, width: 130 });
      text(`${cur} ${money(amounts[i])}`, m + W - 140, y, { size: 8.5, bold: true, width: 140, align: 'right' });
      y += 13;
    });
    y += 4;
  }

  /* ── Notes ── */
  if (po.notes) {
    const h = heightOf(po.notes, W, { size: 8.5 });
    need(h + 24);
    label('Notes', m, y);
    text(po.notes, m, y + 12, { size: 8.5, color: '#374151', width: W });
    y += h + 22;
  }

  /* ── Conditions ── */
  const conds = conditionsFor(kind, { conditions: data.document?.conditions || null, validDays });
  const condH = conds.reduce((t, c) => t + heightOf(c, W - 14, { size: 7.8 }) + 3, 0);
  need(condH + 24);
  label('Conditions', m, y);
  y += 12;
  conds.forEach((c, i) => {
    text(`${i + 1}.`, m, y, { size: 7.8, color: MUTED, width: 12 });
    text(c, m + 14, y, { size: 7.8, color: '#4B5563', width: W - 14 });
    y += heightOf(c, W - 14, { size: 7.8 }) + 3;
  });
  y += 10;

  /* ── Sign-off (fits down to the footer) ── */
  if (y + 64 > PAGE.h - 46) { doc.addPage(); y = letterhead(true) + 10; }
  const boxes = [
    ['Prepared by', preparedBy],
    ...(approvedBy.length ? approvedBy.map((a) => [a.what === 'Supplier approved' ? 'Supplier approved by' : 'Approved by', a]) : [['Approved by', null]]),
    ['Accepted by the supplier', null],
  ].slice(0, 3);
  const bw = (W - 16 * (boxes.length - 1)) / boxes.length;
  boxes.forEach(([heading, who], i) => {
    const bx = m + i * (bw + 16);
    label(heading, bx, y);
    text(who?.name || '', bx, y + 30, { bold: true, size: 9, width: bw, height: 12 });
    hair(bx, y + 44, bx + bw, '#9CA3AF');
    text(who ? [who.title, day(who.at)].filter(Boolean).join(' · ') : 'Name, signature, date and stamp', bx, y + 48, { size: 7.5, color: MUTED, width: bw, height: 10 });
  });
  if (stamp) { try { doc.image(stamp, m + bw - 70, y - 6, { fit: [70, 70] }); } catch { /* no stamp */ } }
  y += 70;

  /* ── Footer on every page ── */
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    hair(m, PAGE.h - 40, m + W);
    text(`${companyName}  ·  ${title} ${number}`, m, PAGE.h - 32, { size: 7.5, color: MUTED, width: W - 80, height: 10 });
    text(`Page ${i - range.start + 1} of ${range.count}`, m + W - 80, PAGE.h - 32, { size: 7.5, color: MUTED, width: 80, align: 'right' });
  }
  doc.end();
  return done;
}

/** The order as a PDF buffer, or null when it does not exist. */
export async function purchaseOrderPdf(orderId, kind = 'PO') {
  const data = await loadPurchaseOrderDocument(orderId);
  if (!data) return null;
  return { buffer: await renderPurchaseOrderPdf(data, { kind: PO_KINDS[kind] ? kind : 'PO' }), number: documentNumber(data.po.number, kind), kind: PO_KINDS[kind] ? kind : 'PO' };
}
