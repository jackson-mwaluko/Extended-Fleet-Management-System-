/*
 * The customer invoice as a PDF: a clean, airy layout in the company colour, its name,
 * logo, address and contacts (from the company record), the customer's
 * details, one line per truck (offloaded tonnes × agreed rate, and the amount
 * in the invoice currency), additional charges, discount and tax, the bank
 * details and terms set in Finance Settings, and who approved it.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { env } from '../../config/env.js';
import prisma from '../../config/prisma.js';
import { loadBrand, fetchLogo } from '../../utils/companyBrand.js';
import { getFinanceSettings } from './ledger.service.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TRUCK = (() => { try { return fs.readFileSync(path.join(HERE, '..', '..', 'assets', 'invoice-truck.png')); } catch { return null; } })();

const INK = '#111827';
const MUTED = '#6B7280';
const LINE = '#E5E7EB';
const PAGE = { w: 595.28, h: 841.89, m: 36 };

const money = (n, dp = 2) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
const tonnes = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 3 });
const day = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
// Helvetica has no arrows or true minus signs.
const plain = (s) => String(s ?? '').replace(/→/g, '-').replace(/−/g, '-').replace(/[^\x20-\x7E -ÿ]/g, '');

/** Mix a hex colour towards white (0 = colour, 1 = white). */
function tint(hex, amount) {
  const h = hex.replace('#', '');
  const c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return `#${c.map((v) => Math.round(v + (255 - v) * amount).toString(16).padStart(2, '0')).join('')}`;
}

/* ── The link printed as a QR code: opens the invoice without signing in ──── */

const tokenSecret = () => `invoice-view:${process.env.INVOICE_LINK_SECRET || env.jwt.accessSecret}`;
const sign = (id) => crypto.createHmac('sha256', tokenSecret()).update(String(id)).digest('base64url').slice(0, 24);

/** An unguessable token for one invoice: its id plus a signature only this server can make. */
export const invoiceViewToken = (id) => `${id}.${sign(id)}`;

/** The invoice id a token stands for, or null when it was not made by this server. */
export function invoiceIdFromToken(token) {
  const [id, mac] = String(token || '').replace(/\.pdf$/i, '').split('.');
  if (!id || !mac) return null;
  const expected = sign(id);
  if (mac.length !== expected.length) return null;
  return crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected)) ? id : null;
}

/** Where the QR code points: the public view of this invoice. */
export function invoiceViewUrl(id) {
  const base = String(process.env.PUBLIC_API_URL || `${env.appUrl}/api`).replace(/\/$/, '');
  return `${base}/public/invoices/${invoiceViewToken(id)}.pdf`;
}

/* ── Small vector icons (Helvetica has no symbols) ────────────────────────── */

function drawIcon(doc, kind, x, y, s, color) {
  doc.save().lineWidth(Math.max(0.8, s / 12)).strokeColor(color).fillColor(color).lineJoin('round').lineCap('round');
  if (kind === 'bank') {
    doc.polygon([x + s / 2, y], [x + s, y + s * 0.3], [x, y + s * 0.3]).fill();
    for (let i = 0; i < 4; i += 1) doc.rect(x + s * (0.1 + i * 0.24), y + s * 0.38, s * 0.1, s * 0.4).fill();
    doc.rect(x, y + s * 0.84, s, s * 0.14).fill();
  } else if (kind === 'note') {
    doc.roundedRect(x + s * 0.12, y, s * 0.76, s, s * 0.1).stroke();
    for (let i = 0; i < 3; i += 1) doc.moveTo(x + s * 0.3, y + s * (0.32 + i * 0.2)).lineTo(x + s * 0.7, y + s * (0.32 + i * 0.2)).stroke();
  } else if (kind === 'person') {
    doc.circle(x + s / 2, y + s * 0.3, s * 0.22).stroke();
    doc.moveTo(x + s * 0.12, y + s).bezierCurveTo(x + s * 0.12, y + s * 0.6, x + s * 0.88, y + s * 0.6, x + s * 0.88, y + s).stroke();
  } else if (kind === 'list') {
    doc.roundedRect(x + s * 0.1, y + s * 0.08, s * 0.8, s * 0.9, s * 0.1).stroke();
    for (let i = 0; i < 3; i += 1) { doc.circle(x + s * 0.3, y + s * (0.32 + i * 0.22), s * 0.04).fill(); doc.moveTo(x + s * 0.42, y + s * (0.32 + i * 0.22)).lineTo(x + s * 0.74, y + s * (0.32 + i * 0.22)).stroke(); }
  } else if (kind === 'phone') {
    doc.roundedRect(x + s * 0.25, y, s * 0.5, s, s * 0.1).stroke();
    doc.moveTo(x + s * 0.42, y + s * 0.85).lineTo(x + s * 0.58, y + s * 0.85).stroke();
  } else if (kind === 'mail') {
    doc.roundedRect(x, y + s * 0.15, s, s * 0.7, s * 0.08).stroke();
    doc.moveTo(x + s * 0.05, y + s * 0.22).lineTo(x + s / 2, y + s * 0.55).lineTo(x + s * 0.95, y + s * 0.22).stroke();
  } else if (kind === 'globe') {
    doc.circle(x + s / 2, y + s / 2, s / 2).stroke();
    doc.ellipse(x + s / 2, y + s / 2, s * 0.2, s / 2).stroke();
    doc.moveTo(x, y + s / 2).lineTo(x + s, y + s / 2).stroke();
  }
  doc.restore();
}

/** Letters set around a circle: along the top (clockwise) or the bottom (read left to right). */
function arcText(doc, str, cx, cy, r, { size = 8, bottom = false, color, spacing = 1.1, span = null } = {}) {
  const chars = [...plain(str)];
  doc.font('Helvetica-Bold').fontSize(size).fillColor(color);
  // With a span (radians), letters are spaced out to cover it, like a real stamp.
  const natural = chars.reduce((a, c) => a + doc.widthOfString(c), 0);
  const k = span ? Math.max(1.05, Math.min(4, (span * r) / Math.max(1, natural))) : spacing;
  const widths = chars.map((c) => doc.widthOfString(c) * k);
  const total = widths.reduce((a, b) => a + b, 0) / r; // radians the text covers
  let a = bottom ? Math.PI + total / 2 : -total / 2;
  chars.forEach((c, i) => {
    const half = widths[i] / 2 / r;
    const mid = bottom ? a - half : a + half;
    const px = cx + r * Math.sin(mid);
    const py = cy - r * Math.cos(mid);
    const deg = (mid * 180) / Math.PI + (bottom ? 180 : 0);
    doc.save().rotate(deg, { origin: [px, py] });
    doc.text(c, px - doc.widthOfString(c) / 2, py - size * 0.36, { lineBreak: false });
    doc.restore();
    a = bottom ? a - 2 * half : a + 2 * half;
  });
}

/**
 * A round company stamp drawn from the company's own name and country, for
 * approved invoices when no stamp image has been uploaded.
 */
function drawStamp(doc, company, cx, cy, R, color, centre) {
  const name = plain(company.name || 'Company').toUpperCase();
  // The country round the bottom; Tanzania when the company record has none.
  const country = plain(company.country || 'Tanzania').toUpperCase();
  doc.save().rotate(-10, { origin: [cx, cy] }).opacity(0.9);
  doc.lineWidth(2.4).strokeColor(color).circle(cx, cy, R).stroke();
  doc.lineWidth(0.9).circle(cx, cy, R - 5).stroke();
  const inner = R * 0.58;
  doc.lineWidth(1).circle(cx, cy, inner).stroke();
  const ring = (R - 5 + inner) / 2;
  const nameSize = Math.max(5.5, Math.min(8.5, (R - 5 - inner) * 0.62));
  // Name across the top half, country across the bottom, a dot between them each side.
  arcText(doc, name, cx, cy, ring, { size: nameSize, color, span: Math.min(Math.PI * 0.92, Math.max(Math.PI * 0.55, name.length * 0.2)) });
  arcText(doc, country, cx, cy, ring, { size: nameSize * 0.92, bottom: true, color, span: Math.min(Math.PI * 0.62, Math.max(Math.PI * 0.35, country.length * 0.16)) });
  for (const side of [-1, 1]) doc.circle(cx + side * ring, cy, 1.3).fill(color);
  // Centre: the company logo when there is one, otherwise the truck.
  if (centre) {
    try { doc.image(centre, cx - inner * 0.82, cy - inner * 0.5, { fit: [inner * 1.64, inner], align: 'center', valign: 'center' }); } catch { /* skip */ }
  }
  doc.restore();
}

/**
 * A hand-written-looking signature for an approved invoice when no signature
 * image has been uploaded: a looped capital and flowing strokes, shaped by the
 * signer's name so each signer's mark looks the same every time.
 */
function drawSignature(doc, name, x, y, w, color) {
  const seed = [...String(name || 'Finance')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 9973, 7);
  const rnd = (i) => ((seed * (i + 3) * 37) % 100) / 100;
  const base = y + 24;
  doc.save().strokeColor(color).lineWidth(1.25).lineCap('round').lineJoin('round');
  // Looped capital.
  doc.moveTo(x + 10, base + 4)
    .bezierCurveTo(x - 2, base - 6, x + 6, y - 2, x + 22, y + 2)
    .bezierCurveTo(x + 36, y + 6, x + 24, base + 6, x + 14, base + 2)
    .bezierCurveTo(x + 26, base - 12, x + 36, base - 8, x + 42, base - 2);
  // Flowing body: small humps whose heights follow the name.
  let px = x + 42;
  const humps = 5 + Math.round(rnd(1) * 3);
  const step = (w * 0.62) / humps;
  for (let i = 0; i < humps; i += 1) {
    const hgt = 6 + rnd(i + 2) * 9;
    doc.bezierCurveTo(px + step * 0.25, base - hgt, px + step * 0.6, base - hgt, px + step * 0.7, base - 1);
    doc.bezierCurveTo(px + step * 0.78, base + 2, px + step * 0.9, base + 1, px + step, base - 2);
    px += step;
  }
  // Long tail out to the right.
  doc.bezierCurveTo(px + 10, base - 8, px + 18, base - 4, Math.min(x + w, px + 34), base - 10);
  doc.stroke();
  // The sweep underneath.
  doc.lineWidth(1).moveTo(x + 4, base + 6).bezierCurveTo(x + w * 0.35, base + 1, x + w * 0.7, base + 3, x + w * 0.95, base - 1).stroke();
  doc.restore();
}

/** Everything the invoice prints, loaded in one go. */
export async function loadInvoiceDocument(invoiceId) {
  const inv = await prisma.finInvoice.findUnique({ where: { id: invoiceId }, include: { lines: true } });
  if (!inv) return null;
  const tripIds = inv.lines.map((l) => l.tripId).filter(Boolean);
  const [brand, settings, client, trips, approver] = await Promise.all([
    loadBrand(inv.companyId),
    getFinanceSettings(inv.companyId),
    inv.clientId ? prisma.client.findUnique({ where: { id: inv.clientId }, select: { name: true, address: true, tin: true, email: true, phone: true } }).catch(() => null) : null,
    tripIds.length ? prisma.trip.findMany({ where: { id: { in: tripIds } }, select: { id: true, number: true, shipmentNumber: true, vehicleId: true, rate: true, rateBasis: true, currency: true, loadedTonnes: true, offloadedTonnes: true, loadingPoint: true, offloadingPoint: true, origin: true, destination: true, cargoDescription: true } }) : [],
    inv.approvedById ? prisma.user.findUnique({ where: { id: inv.approvedById }, select: { firstName: true, lastName: true } }).catch(() => null) : null,
  ]);
  const vehicles = trips.length ? await prisma.vehicle.findMany({ where: { id: { in: trips.map((t) => t.vehicleId).filter(Boolean) } }, select: { id: true, registrationNumber: true } }) : [];
  const approved = !['DRAFT', 'CANCELLED'].includes(inv.status);
  const [logo, signature, stamp, qr] = await Promise.all([
    fetchLogo(brand.company?.logoUrl),
    // The signature and stamp only go on an invoice that has been approved.
    approved && settings.invoiceSignatureUrl ? fetchLogo(settings.invoiceSignatureUrl) : null,
    approved && settings.invoiceStampUrl ? fetchLogo(settings.invoiceStampUrl) : null,
    QRCode.toBuffer(invoiceViewUrl(inv.id), { type: 'png', margin: 1, width: 240, errorCorrectionLevel: 'M' }).catch(() => null),
  ]);
  return { inv, brand, settings, client, trips: new Map(trips.map((t) => [t.id, t])), regs: new Map(vehicles.map((v) => [v.id, v.registrationNumber])), approver, logo, signature, stamp, qr };
}

/** The invoice designs a company can choose in Finance Settings. */
export const INVOICE_DESIGNS = ['AIRY', 'RIBBON'];

/**
 * Render the invoice in the company's chosen design (Finance Settings →
 * invoiceDesign; Airy unless set); resolves to a PDF Buffer. `design`
 * overrides the setting (the settings preview).
 */
export function renderInvoicePdf(docData, { compress = true, design = null } = {}) {
  const chosen = String(design || docData.settings?.invoiceDesign || 'AIRY').toUpperCase();
  return chosen === 'RIBBON' ? renderRibbon(docData, { compress }) : renderAiry(docData, { compress });
}

/** Airy: white and light, a slim colour strip, the amount due in a soft card. */
function renderAiry(docData, { compress = true } = {}) {
  const { inv, brand, settings, client, trips, regs, approver, logo, qr = null } = docData;
  // Never sign or stamp an invoice that is not approved.
  const signedOff = !['DRAFT', 'CANCELLED'].includes(inv.status);
  const signature = signedOff ? docData.signature || null : null;
  const stamp = signedOff ? docData.stamp || null : null;
  const company = brand.company || {};
  // The company's own colour when it has set one; otherwise the invoice purple.
  const P = company.brandPrimary ? `#${String(company.brandPrimary).replace('#', '')}` : '#5B45E0';
  const P_DARK = '#1E1B4B';
  const P_SOFT = tint(P, 0.88);
  const P_FAINT = tint(P, 0.95);
  const SOFT_INK = '#4B5563';
  const cur = inv.currency;
  const companyName = plain(company.name || 'Company');

  const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true, compress, info: { Title: `Invoice ${inv.number}`, Author: companyName, Subject: `Invoice ${inv.number} for ${inv.customerName}` } });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const m = 40;
  const W = PAGE.w - m * 2;
  const FOOT = 46; // room kept for the footer
  // One embedded copy of the truck, reused wherever it is drawn (keeps the file small).
  const truck = TRUCK ? doc.openImage(TRUCK) : null;
  const font = (bold) => doc.font(bold ? 'Helvetica-Bold' : 'Helvetica');
  const text = (s, x, y, o = {}) => font(o.bold).fontSize(o.size || 9).fillColor(o.color || INK).text(plain(s), x, y, {
    lineBreak: o.wrap !== false && !!o.width, width: o.width, align: o.align || 'left', characterSpacing: o.spacing || 0,
    ...(o.height ? { height: o.height, ellipsis: true } : {}), ...(o.lineGap ? { lineGap: o.lineGap } : {}),
  });
  const heightOf = (s, w, o = {}) => font(o.bold).fontSize(o.size || 9).heightOfString(plain(s), { width: w, lineGap: o.lineGap || 0 });
  const widthOf = (s, size, bold) => font(bold).fontSize(size).widthOfString(plain(s));
  // Small grey capitals for labels.
  const label = (s, x, y, o = {}) => text(String(s).toUpperCase(), x, y, { size: 6.8, bold: true, color: o.color || '#9CA3AF', spacing: 0.7, width: o.width, align: o.align });
  const soft = (x, y, w, h, fill = P_FAINT, r = 12) => doc.save().roundedRect(x, y, w, h, r).fill(fill).restore();
  const hair = (x1, y1, x2, color = LINE, wdt = 0.6) => doc.save().moveTo(x1, y1).lineTo(x2, y1).lineWidth(wdt).stroke(color).restore();
  // A pill with its text centred; returns its width.
  const pill = (s, x, y, { fill, color, size = 7.5, right = false } = {}) => {
    const w = widthOf(s, size, true) + 16;
    const px = right ? x - w : x;
    doc.save().roundedRect(px, y, w, size + 9, (size + 9) / 2).fill(fill).restore();
    text(s, px + 8, y + 4.6, { size, bold: true, color });
    return w;
  };

  const now = new Date();
  const balance = Math.round((Number(inv.total) - Number(inv.amountPaid || 0)) * 100) / 100;
  const status = inv.status === 'DRAFT' ? ['DRAFT · not approved', '#FEF3C7', '#92400E']
    : inv.status === 'CANCELLED' ? ['Cancelled', '#FEE2E2', '#991B1B']
      : balance <= 0 ? ['Paid', '#DCFCE7', '#166534']
        : inv.dueDate && new Date(inv.dueDate) < now ? ['Overdue', '#FEE2E2', '#991B1B']
          : Number(inv.amountPaid) > 0 ? ['Part paid', '#DBEAFE', '#1E40AF'] : ['Payment due', P_SOFT, P_DARK];

  /* ── Header: logo and contacts left, title and number right ── */
  let hasLogo = false;
  if (logo) {
    try { doc.image(logo, m, 30, { fit: [140, 44], valign: 'center' }); hasLogo = true; } catch { hasLogo = false; }
  }
  if (!hasLogo) text(companyName, m, 38, { bold: true, size: 17, color: P_DARK, width: 280, height: 24 });
  const contacts = [
    hasLogo ? companyName : null,
    [company.addressLine1, company.addressLine2, company.street, company.poBox ? `P.O. Box ${company.poBox}` : null, [company.city, company.country].filter(Boolean).join(', ')].filter(Boolean).join(', '),
    [company.telephone, company.email].filter(Boolean).join('  ·  '),
    [company.website, settings.invoiceTin ? `TIN: ${settings.invoiceTin}` : null].filter(Boolean).join('  ·  '),
  ].filter(Boolean);
  let cy = 76;
  contacts.forEach((v, i) => { text(v, m, cy, { size: 8, bold: hasLogo && i === 0, color: hasLogo && i === 0 ? INK : '#6B7280', width: 290, height: 11 }); cy += 11.5; });

  text('Invoice', PAGE.w - m - 220, 30, { bold: true, size: 28, color: INK, width: 220, align: 'right' });
  const numSize = Math.max(8, Math.min(11, 11 * (200 / Math.max(1, widthOf(inv.number, 11, true)))));
  text(inv.number, PAGE.w - m - 220, 66, { bold: true, size: numSize, color: P, width: 220, align: 'right' });
  pill(status[0], PAGE.w - m, 84, { fill: status[1], color: status[2], right: true });

  /* ── Billed to, and the amount due ── */
  let y = Math.max(cy, 104) + 10;
  hair(m, y, m + W);
  y += 16;
  const tripLines = inv.lines.filter((l) => l.tripId);
  const extraLines = inv.lines.filter((l) => !l.tripId);
  const totalT = tripLines.reduce((s, l) => s + Number(trips.get(l.tripId)?.offloadedTonnes || l.quantity || 0), 0);
  const billW = 250;
  label('Billed to', m, y);
  text(client?.name || inv.customerName, m, y + 13, { bold: true, size: 13, width: billW, height: 18 });
  const billLines = [client?.address, client?.tin ? `TIN: ${client.tin}` : null, client?.email, client?.phone].filter(Boolean);
  let by = y + 33;
  for (const v of billLines) { const h = heightOf(v, billW, { size: 8.5 }); text(v, m, by, { size: 8.5, color: SOFT_INK, width: billW }); by += h + 3; }

  const hw = 230; const hx = PAGE.w - m - hw; const hh = 74;
  soft(hx, y - 4, hw, hh, P_FAINT, 14);
  doc.save().roundedRect(hx, y - 4, 4, hh, 2).fill(P).restore();
  const due = balance > 0 && inv.status !== 'CANCELLED';
  label(due ? 'Amount due' : 'Invoice total', hx + 18, y + 8, { color: P });
  const big = `${cur} ${money(due ? balance : inv.total)}`;
  const bigSize = Math.max(12, Math.min(21, 21 * ((hw - 36) / Math.max(1, widthOf(big, 21, true)))));
  text(big, hx + 18, y + 20, { bold: true, size: bigSize, color: P_DARK });
  text(due ? `Due by ${day(inv.dueDate)}` : (balance <= 0 ? 'Thank you, paid in full' : 'Not payable'), hx + 18, y + 47, { size: 8.5, color: SOFT_INK });
  y = Math.max(by, y + hh) + 12;

  // Key facts as a slim strip of chips.
  const facts = [['Issue date', day(inv.issueDate)], ['Due date', day(inv.dueDate)], ['Payment terms', `${inv.paymentTermsDays} days`], ['Currency', cur], ...(tripLines.length ? [['Trucks', `${tripLines.length}${totalT ? ` · ${tonnes(totalT)} t` : ''}`]] : [])];
  const fw = W / facts.length;
  soft(m, y, W, 36, '#F9FAFB', 12);
  facts.forEach(([k, v], i) => {
    const fx = m + i * fw;
    if (i) doc.save().moveTo(fx, y + 9).lineTo(fx, y + 27).lineWidth(0.6).stroke(LINE).restore();
    label(k, fx + 14, y + 7.5);
    text(v, fx + 14, y + 19, { bold: true, size: 9.5, width: fw - 20, height: 12 });
  });
  y += 46;

  /* ── Trucks and other charges ── */
  const showOriginal = tripLines.some((l) => {
    const t = trips.get(l.tripId);
    return t?.currency && String(t.currency).toUpperCase() !== cur;
  });
  const colsDef = showOriginal
    ? [['#', 24, 'left'], ['Truck', 112, 'left'], ['Route / cargo', 118, 'left'], ['Tonnes', 50, 'right'], ['Rate', 68, 'right'], ['Amount', 68, 'right'], [`Amount (${cur})`, 0, 'right']]
    : [['#', 24, 'left'], ['Truck', 126, 'left'], ['Route / cargo', 150, 'left'], ['Tonnes', 56, 'right'], [`Rate (${cur})`, 70, 'right'], [`Amount (${cur})`, 0, 'right']];
  const fixed = colsDef.reduce((s, [, w]) => s + w, 0);
  const cols = colsDef.map(([l, w, a]) => [l, w || W - fixed, a]);
  const header = (yy) => {
    let x = m;
    cols.forEach(([l, w, align]) => { label(l, x, yy, { width: w - (align === 'right' ? 0 : 6), align }); x += w; });
    hair(m, yy + 14, m + W, '#D1D5DB', 0.8);
    return yy + 22;
  };
  const ensure = (need) => {
    if (y + need <= PAGE.h - FOOT - 14) return false;
    doc.addPage({ size: 'A4', margin: 0 });
    y = 36;
    return true;
  };
  y = header(y);
  const rowH = 33;
  tripLines.forEach((l, i) => {
    if (ensure(rowH + 4)) y = header(y);
    const t = trips.get(l.tripId) || {};
    const reg = regs.get(t.vehicleId) || '';
    const route = [t.loadingPoint || t.origin, t.offloadingPoint || t.destination].filter(Boolean).join(' - ');
    const tripCur = String(t.currency || cur).toUpperCase();
    const gross = Number(l.grossAmount ?? l.amount);
    const original = t.rate != null && t.offloadedTonnes != null ? Number(t.rate) * Number(t.offloadedTonnes) : null;
    const cells = showOriginal
      ? [null, null, null, tonnes(l.quantity), t.rate != null ? `${tripCur} ${money(t.rate)}` : money(l.unitPrice), original != null ? `${tripCur} ${money(original)}` : '', money(l.amount)]
      : [null, null, null, tonnes(l.quantity), money(l.unitPrice), money(l.amount)];
    let x = m;
    cols.forEach(([, w, align], ci) => {
      if (ci === 0) {
        doc.save().circle(x + 8, y + 13, 8).fill(P_FAINT).restore();
        text(String(i + 1), x, y + 9.5, { size: 7.5, bold: true, color: P, width: 16, align: 'center' });
      } else if (ci === 1) {
        doc.save().roundedRect(x, y + 3, 30, 20, 6).fill(P_FAINT).restore();
        if (truck) doc.image(truck, x + 3, y + 6, { fit: [24, 14], align: 'center', valign: 'center' });
        text(reg || 'Truck', x + 36, y + 3, { bold: true, size: 9.5, width: w - 40, height: 12 });
        text(t.shipmentNumber ? `Shipment ${t.shipmentNumber}` : (t.number || ''), x + 36, y + 16, { size: 7.5, color: '#9CA3AF', width: w - 40, height: 10 });
      } else if (ci === 2) {
        text(route || 'Offloaded cargo', x, y + 3, { size: 8.8, width: w - 8, height: 12 });
        const loaded = t.loadedTonnes != null && Number(t.loadedTonnes) !== Number(t.offloadedTonnes) ? `Loaded ${tonnes(t.loadedTonnes)} t` : (t.cargoDescription || 'Offloaded cargo');
        text(loaded, x, y + 16, { size: 7.5, color: '#9CA3AF', width: w - 8, height: 10 });
      } else {
        text(cells[ci], x, y + 9, { size: 9, bold: ci === cols.length - 1, width: w, align });
      }
      x += w;
    });
    if (Number(l.discount) > 0) text(`incl. discount -${money(l.discount)} (gross ${money(gross)})`, m + W - 240, y + 25, { size: 6.5, color: '#9CA3AF', width: 240, align: 'right' });
    y += rowH;
    hair(m, y - 4, m + W);
  });
  // Charges that are not a truck, in the same table.
  extraLines.forEach((l) => {
    const descW = cols.slice(1, cols.length - 1).reduce((s, [, w]) => s + w, 0) - 10;
    const h = Math.max(24, heightOf(l.description || 'Additional charge', descW, { size: 8.8 }) + 14);
    if (ensure(h + 4)) y = header(y);
    doc.save().circle(m + 8, y + 9, 8).fill('#F3F4F6').restore();
    text('+', m, y + 5, { size: 9, bold: true, color: SOFT_INK, width: 16, align: 'center' });
    text(l.description || 'Additional charge', m + cols[0][1], y + 4, { size: 8.8, width: descW });
    const lastW = cols[cols.length - 1][1];
    text(money(l.amount), m + W - lastW, y + 4, { size: 9, bold: true, width: lastW, align: 'right' });
    y += h;
    hair(m, y - 4, m + W);
  });

  /* ── Totals, with a thank-you beside them ── */
  const subtotal = Number(inv.subtotal);
  const discount = Number(inv.discountAmount || 0);
  const tax = Number(inv.taxAmount || 0);
  const taxPct = subtotal - discount > 0 ? Math.round((tax / (subtotal - discount)) * 1000) / 10 : 0;
  const paid = Number(inv.amountPaid || 0);
  const rows = [
    ['Subtotal', `${cur} ${money(subtotal)}`],
    ...(discount > 0 ? [['Discount' + (inv.discountType === 'PERCENT' && inv.discountValue ? ` (${Number(inv.discountValue)}%)` : ''), `- ${cur} ${money(discount)}`]] : []),
    [`Tax (${taxPct}%)`, `${cur} ${money(tax)}`],
  ];
  const totalsH = rows.length * 18 + 30 + (paid > 0 ? 18 : 0) + 40;
  ensure(totalsH + 10);
  y += 12;
  const tw = 236; const tx = PAGE.w - m - tw;
  const topY = y;
  rows.forEach(([k, v]) => { text(k, tx, y, { size: 9, color: SOFT_INK }); text(v, tx, y, { size: 9, bold: true, width: tw, align: 'right' }); y += 16; });
  hair(tx, y - 4, tx + tw);
  y += 4;
  text('Total', tx, y, { size: 10.5, bold: true });
  text(`${cur} ${money(inv.total)}`, tx, y - 1, { size: 12, bold: true, width: tw, align: 'right' });
  y += 22;
  if (paid > 0) {
    text('Paid', tx, y, { size: 9, color: '#166534' });
    text(`- ${cur} ${money(paid)}`, tx, y, { size: 9, bold: true, color: '#166534', width: tw, align: 'right' });
    y += 18;
  }
  doc.save().roundedRect(tx, y, tw, 32, 16).fill(P).restore();
  text(paid > 0 ? 'Balance due' : `Total amount (${cur})`, tx + 16, y + 11, { bold: true, size: 9.5, color: '#FFFFFF' });
  text(`${cur} ${money(paid > 0 ? balance : inv.total)}`, tx + 16, y + 9.5, { bold: true, size: 12.5, color: '#FFFFFF', width: tw - 32, align: 'right' });
  y += 32;
  // The thank-you, with a small heart.
  const hxx = m; const hyy = topY + 4;
  doc.save().fillColor(P).moveTo(hxx + 7, hyy + 12)
    .bezierCurveTo(hxx - 3, hyy + 6, hxx + 1, hyy - 2, hxx + 7, hyy + 3)
    .bezierCurveTo(hxx + 13, hyy - 2, hxx + 17, hyy + 6, hxx + 7, hyy + 12).fill().restore();
  text('Thank you for your business!', m + 22, topY + 3, { bold: true, size: 12, color: P_DARK });
  const ask = [company.email, company.telephone].filter(Boolean).join(' or ');
  if (ask) text(`Questions about this invoice? Reach us at ${ask}.`, m + 22, topY + 21, { size: 8.5, color: SOFT_INK, width: tx - m - 40 });
  y += 16;

  /* ── Payment details and notes & terms ── */
  const bank = [
    ['Bank', settings.invoiceBankName], ['Account name', settings.invoiceAccountName || (settings.invoiceBankName ? companyName : null)],
    ['Account number', settings.invoiceAccountNumber], ['Branch', settings.invoiceBankBranch], ['SWIFT', settings.invoiceSwiftCode],
  ].filter(([, v]) => v);
  if (bank.length) bank.push(['Currency', cur]);
  const terms = [
    `Payment is due within ${inv.paymentTermsDays} days from the invoice date (by ${day(inv.dueDate)}).`,
    ...(totalT ? [`This invoice is for ${tonnes(totalT)} tonnes of offloaded cargo.`] : []),
    'Rates, weights and amounts are based on verified offloading records.',
    ...(inv.discountReason ? [`Discount: ${inv.discountReason}.`] : []),
    ...String(settings.invoiceTerms || '').split('\n').map((s) => s.trim()).filter(Boolean),
    ...(inv.notes ? [String(inv.notes)] : []),
  ].slice(0, 8);
  const pw = bank.length ? 226 : 0;
  const nx = m + (pw ? pw + 14 : 0); const nw = W - (pw ? pw + 14 : 0);
  const termH = terms.reduce((s, t) => s + heightOf(t, nw - 40, { size: 8.2, lineGap: 1 }) + 4, 0);
  const boxH = Math.max(bank.length * 14 + 40, termH + 40, 70);
  // Payment details and the sign-off stay together on one page.
  ensure(boxH + 16 + 88);
  if (bank.length) {
    soft(m, y, pw, boxH, P_FAINT, 14);
    drawIcon(doc, 'bank', m + 16, y + 14, 11, P);
    text('Payment details', m + 34, y + 14, { bold: true, size: 10 });
    bank.forEach(([k, v], i) => {
      text(k, m + 16, y + 36 + i * 14, { size: 8.2, color: '#6B7280' });
      text(v, m + 100, y + 36 + i * 14, { size: 8.4, bold: true, width: pw - 112, height: 12 });
    });
  }
  soft(nx, y, nw, boxH, '#F9FAFB', 14);
  drawIcon(doc, 'note', nx + 16, y + 14, 11, P);
  text('Notes & terms', nx + 34, y + 14, { bold: true, size: 10 });
  let ty = y + 36;
  terms.forEach((t) => {
    doc.save().circle(nx + 20, ty + 4, 1.6).fill(P).restore();
    text(t, nx + 28, ty, { size: 8.2, color: SOFT_INK, width: nw - 40, lineGap: 1 });
    ty += heightOf(t, nw - 40, { size: 8.2, lineGap: 1 }) + 4;
  });
  y += boxH + 16;

  /* ── QR code, authorised by, signature and stamp ── */
  ensure(88);
  if (qr) {
    doc.save().roundedRect(m, y, 70, 70, 12).lineWidth(0.8).fillAndStroke('#FFFFFF', LINE).restore();
    try { doc.image(qr, m + 7, y + 7, { fit: [56, 56] }); } catch { /* unreadable QR: leave the box */ }
    text('Pay or view invoice', m + 82, y + 18, { bold: true, size: 10 });
    text('Scan to view this invoice', m + 82, y + 33, { size: 8.5, color: SOFT_INK });
    text('or make a payment.', m + 82, y + 45, { size: 8.5, color: SOFT_INK });
  }
  // No stamp image uploaded: draw one from the company's name (approved invoices only).
  const autoStamp = !stamp && signedOff && settings.invoiceAutoStamp !== false;
  const sx2 = stamp || autoStamp ? PAGE.w - m - 300 : PAGE.w - m - 200;
  const signatory = settings.invoiceSignatoryName || (approver ? [approver.firstName, approver.lastName].filter(Boolean).join(' ') : null);
  text('Authorized by', sx2, y, { bold: true, size: 9, color: '#6B7280' });
  // Over the line: the uploaded signature, otherwise a drawn one (approved invoices only).
  if (signature) {
    try { doc.image(signature, sx2, y + 10, { fit: [170, 34], valign: 'bottom' }); } catch { /* skip an unreadable image */ }
  } else if (signedOff) {
    drawSignature(doc, signatory || companyName, sx2 + 4, y + 12, 160, P_DARK);
  }
  hair(sx2, y + 50, sx2 + 190, '#D1D5DB', 0.7);
  // Under the line: who signs (title, with the name when one is set) and the company.
  const title = settings.invoiceSignatoryTitle || 'Finance Department';
  const signLine = inv.status === 'DRAFT' ? 'Awaiting approval' : (settings.invoiceSignatoryName ? `${settings.invoiceSignatoryName}, ${title}` : title);
  text(signLine, sx2, y + 56, { size: 9, bold: true, width: 190 });
  text(companyName, sx2, y + 69, { size: 8.5, color: '#6B7280', width: 190 });
  if (stamp) {
    try { doc.image(stamp, PAGE.w - m - 92, y - 6, { fit: [90, 90], align: 'center', valign: 'center' }); } catch { /* skip an unreadable image */ }
  } else if (autoStamp) {
    drawStamp(doc, company, PAGE.w - m - 50, y + 40, 46, P, logo || truck);
  }

  /* ── On every page: the colour strip, a draft watermark, and the footer ── */
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    doc.save().rect(0, 0, PAGE.w, 5).fill(P).restore();
    doc.save().circle(PAGE.w + 10, -10, 70).fillOpacity(0.06).fill(P).restore();
    doc.save().circle(PAGE.w - 40, -30, 46).fillOpacity(0.05).fill(P).restore();
    if (inv.status === 'DRAFT') {
      doc.save().rotate(-30, { origin: [PAGE.w / 2, PAGE.h / 2] }).fillOpacity(0.06);
      font(true).fontSize(110).fillColor('#B45309').text('DRAFT', PAGE.w / 2 - 190, PAGE.h / 2 - 50, { lineBreak: false });
      doc.restore();
    }
    const fy = PAGE.h - FOOT + 12;
    hair(m, fy, m + W);
    const parts = [['phone', company.telephone], ['mail', company.email], ['globe', company.website]].filter(([, v]) => v);
    let fx = m;
    if (!parts.length) text(companyName, fx, fy + 11, { size: 8, color: '#6B7280' });
    parts.forEach(([kind, v]) => {
      drawIcon(doc, kind, fx, fy + 11, 8.5, P);
      const lbl = plain(v);
      text(lbl, fx + 13, fy + 11.5, { size: 7.8, color: '#6B7280' });
      fx += 13 + widthOf(lbl, 7.8, false) + 18;
    });
    const right = range.count > 1 ? `Page ${i - range.start + 1} of ${range.count}  ·  FleetOps` : 'FleetOps';
    text(right, PAGE.w - m - 200, fy + 11.5, { size: 7.8, bold: true, color: tint(P, 0.35), width: 200, align: 'right' });
    doc.save().rect(0, PAGE.h - 4, PAGE.w, 4).fill(P).restore();
  }
  doc.end();
  return done;
}

/**
 * Ribbon: playful and bold. A rounded colour header with soft bubbles,
 * floating cards for the amount and dates, each truck on its own pastel
 * pill, the totals on a little receipt ticket, and a wave along the foot.
 */
function renderRibbon(docData, { compress = true } = {}) {
  const { inv, brand, settings, client, trips, regs, approver, logo, qr = null } = docData;
  const signedOff = !['DRAFT', 'CANCELLED'].includes(inv.status);
  const signature = signedOff ? docData.signature || null : null;
  const stamp = signedOff ? docData.stamp || null : null;
  const company = brand.company || {};
  const P = company.brandPrimary ? `#${String(company.brandPrimary).replace('#', '')}` : '#5B45E0';
  const P_DARK = '#1E1B4B';
  const P_FAINT = tint(P, 0.94);
  const SOFT_INK = '#4B5563';
  const cur = inv.currency;
  const companyName = plain(company.name || 'Company');

  const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true, compress, info: { Title: `Invoice ${inv.number}`, Author: companyName, Subject: `Invoice ${inv.number} for ${inv.customerName}` } });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const m = 36;
  const W = PAGE.w - m * 2;
  const FOOT = 64;
  const truck = TRUCK ? doc.openImage(TRUCK) : null;
  const font = (bold) => doc.font(bold ? 'Helvetica-Bold' : 'Helvetica');
  const text = (s, x, y, o = {}) => font(o.bold).fontSize(o.size || 9).fillColor(o.color || INK).text(plain(s), x, y, {
    lineBreak: o.wrap !== false && !!o.width, width: o.width, align: o.align || 'left', characterSpacing: o.spacing || 0,
    ...(o.height ? { height: o.height, ellipsis: true } : {}), ...(o.lineGap ? { lineGap: o.lineGap } : {}),
  });
  const heightOf = (s, w, o = {}) => font(o.bold).fontSize(o.size || 9).heightOfString(plain(s), { width: w, lineGap: o.lineGap || 0 });
  const widthOf = (s, size, bold) => font(bold).fontSize(size).widthOfString(plain(s));
  const label = (s, x, y, o = {}) => text(String(s).toUpperCase(), x, y, { size: 6.8, bold: true, color: o.color || '#9CA3AF', spacing: 0.8, width: o.width, align: o.align });
  // A white card that seems to float: a soft tinted shadow under it.
  const floating = (x, y, w, h, r = 16) => {
    doc.save().roundedRect(x, y + 3, w, h, r).fill(tint(P, 0.86)).restore();
    doc.save().roundedRect(x, y, w, h, r).lineWidth(0.8).fillAndStroke('#FFFFFF', tint(P, 0.86)).restore();
  };
  const initials = (s) => plain(s).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  const avatar = (s, x, y, r = 15) => {
    doc.save().circle(x + r, y + r, r).fill(tint(P, 0.86)).restore();
    text(initials(s), x, y + r - 5, { size: 9.5, bold: true, color: P, width: r * 2, align: 'center' });
  };

  const now = new Date();
  const balance = Math.round((Number(inv.total) - Number(inv.amountPaid || 0)) * 100) / 100;
  const status = inv.status === 'DRAFT' ? 'DRAFT · not approved'
    : inv.status === 'CANCELLED' ? 'Cancelled'
      : balance <= 0 ? 'Paid'
        : inv.dueDate && new Date(inv.dueDate) < now ? 'Overdue'
          : Number(inv.amountPaid) > 0 ? 'Part paid' : 'Payment due';
  const daysLeft = inv.dueDate ? Math.ceil((new Date(inv.dueDate) - now) / 864e5) : null;
  const dueNote = balance <= 0 ? 'Paid in full' : inv.status === 'CANCELLED' ? 'Not payable'
    : daysLeft == null ? '' : daysLeft < 0 ? `${-daysLeft} day${daysLeft === -1 ? '' : 's'} overdue` : daysLeft === 0 ? 'Due today' : `in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`;

  /* ── The colour header, with bubbles ── */
  const y0 = 24; const heroH = 128;
  doc.save().roundedRect(m, y0, W, heroH, 22).clip();
  doc.rect(m, y0, W, heroH).fill(P);
  doc.circle(m + W - 30, y0 + 8, 74).fillOpacity(0.1).fill('#FFFFFF');
  doc.circle(m + W - 150, y0 + heroH + 4, 40).fillOpacity(0.08).fill('#FFFFFF');
  doc.circle(m + 18, y0 + heroH - 6, 26).fillOpacity(0.07).fill('#FFFFFF');
  [[0.42, 0.18, 2.2], [0.5, 0.74, 1.6], [0.62, 0.3, 1.8], [0.7, 0.62, 2.4], [0.36, 0.52, 1.4]].forEach(([fx, fy, r]) => doc.circle(m + W * fx, y0 + heroH * fy, r).fillOpacity(0.45).fill('#FFFFFF'));
  doc.restore();
  let hasLogo = false;
  if (logo) {
    doc.save().roundedRect(m + 20, y0 + 18, 132, 52, 14).fill('#FFFFFF').restore();
    try { doc.image(logo, m + 28, y0 + 22, { fit: [116, 44], align: 'center', valign: 'center' }); hasLogo = true; } catch { hasLogo = false; }
  }
  if (!hasLogo) text(companyName, m + 22, y0 + 24, { bold: true, size: 18, color: '#FFFFFF', width: 270, height: 24 });
  const contacts = [
    hasLogo ? companyName : null,
    [company.addressLine1, company.addressLine2, company.street, company.poBox ? `P.O. Box ${company.poBox}` : null, [company.city, company.country].filter(Boolean).join(', ')].filter(Boolean).join(', '),
    [company.telephone, company.email].filter(Boolean).join('  ·  '),
    [company.website, settings.invoiceTin ? `TIN: ${settings.invoiceTin}` : null].filter(Boolean).join('  ·  '),
  ].filter(Boolean);
  contacts.forEach((v, i) => text(v, m + 22, y0 + (hasLogo ? 74 : 50) + i * 11, { size: 7.8, bold: hasLogo && i === 0, color: tint(P, 0.82), width: 290, height: 11 }));
  label('Invoice', m + W - 222, y0 + 22, { color: tint(P, 0.78), width: 200, align: 'right' });
  const numSize = Math.max(9, Math.min(17, 17 * (200 / Math.max(1, widthOf(inv.number, 17, true)))));
  text(inv.number, m + W - 222, y0 + 34, { bold: true, size: numSize, color: '#FFFFFF', width: 200, align: 'right' });
  const sw = widthOf(status, 7.5, true) + 18;
  doc.save().roundedRect(m + W - 22 - sw, y0 + 60, sw, 17, 8.5).fill('#FFFFFF').restore();
  text(status, m + W - 22 - sw + 9, y0 + 64.6, { size: 7.5, bold: true, color: inv.status === 'DRAFT' ? '#92400E' : P });

  /* ── Floating cards: amount due, issued, due ── */
  let y = y0 + heroH - 34;
  const cardH = 64; const gap = 10;
  const smallW = 136; const bigW = W - smallW * 2 - gap * 2;
  const due = balance > 0 && inv.status !== 'CANCELLED';
  floating(m, y, bigW, cardH);
  label(due ? 'Amount due' : 'Invoice total', m + 16, y + 12, { color: P });
  const big = `${cur} ${money(due ? balance : inv.total)}`;
  text(big, m + 16, y + 25, { bold: true, size: Math.max(11, Math.min(19, 19 * ((bigW - 32) / Math.max(1, widthOf(big, 19, true))))), color: P_DARK });
  text(due ? `Due by ${day(inv.dueDate)}` : dueNote, m + 16, y + 47, { size: 7.8, color: SOFT_INK });
  [['Issued', day(inv.issueDate), `${inv.paymentTermsDays} days to pay`], ['Due', day(inv.dueDate), dueNote]].forEach(([k, v, sub], i) => {
    const x = m + bigW + gap + i * (smallW + gap);
    floating(x, y, smallW, cardH);
    label(k, x + 14, y + 12);
    text(v, x + 14, y + 25, { bold: true, size: 11, width: smallW - 24, height: 14 });
    text(sub, x + 14, y + 44, { size: 7.8, color: i === 1 && daysLeft != null && daysLeft < 0 && due ? '#B91C1C' : SOFT_INK, width: smallW - 24, height: 10 });
  });
  y += cardH + 18;

  /* ── From and billed to ── */
  const colW = (W - 16) / 2;
  const party = (x, title, name, lines) => {
    avatar(name, x, y);
    label(title, x + 40, y + 2);
    text(name, x + 40, y + 13, { bold: true, size: 11.5, width: colW - 44, height: 15 });
    let ly = y + 32;
    lines.filter(Boolean).forEach((v) => { text(v, x + 40, ly, { size: 8.2, color: SOFT_INK, width: colW - 44 }); ly += heightOf(v, colW - 44, { size: 8.2 }) + 2; });
    return ly;
  };
  const fromBottom = party(m, 'From', companyName, [
    [company.city, company.country].filter(Boolean).join(', '),
    [settings.invoiceTin ? `TIN: ${settings.invoiceTin}` : null, company.email].filter(Boolean).join('  ·  '),
  ]);
  const toBottom = party(m + colW + 16, 'Billed to', client?.name || inv.customerName, [client?.address, [client?.tin ? `TIN: ${client.tin}` : null, client?.email].filter(Boolean).join('  ·  '), client?.phone]);
  y = Math.max(fromBottom, toBottom, y + 34) + 12;

  /* ── Trucks, each on its own pill ── */
  const tripLines = inv.lines.filter((l) => l.tripId);
  const extraLines = inv.lines.filter((l) => !l.tripId);
  const totalT = tripLines.reduce((s, l) => s + Number(trips.get(l.tripId)?.offloadedTonnes || l.quantity || 0), 0);
  const showOriginal = tripLines.some((l) => {
    const t = trips.get(l.tripId);
    return t?.currency && String(t.currency).toUpperCase() !== cur;
  });
  const colsDef = showOriginal
    ? [['#', 30, 'left'], ['Truck', 112, 'left'], ['Route / cargo', 116, 'left'], ['Tonnes', 48, 'right'], ['Rate', 66, 'right'], ['Amount', 66, 'right'], [`Amount (${cur})`, 0, 'right']]
    : [['#', 30, 'left'], ['Truck', 124, 'left'], ['Route / cargo', 146, 'left'], ['Tonnes', 54, 'right'], [`Rate (${cur})`, 68, 'right'], [`Amount (${cur})`, 0, 'right']];
  const inner = W - 24; // pills have 12pt of padding each side
  const fixed = colsDef.reduce((s, [, w]) => s + w, 0);
  const cols = colsDef.map(([l, w, a]) => [l, w || inner - fixed, a]);
  const header = (yy) => {
    let x = m + 12;
    cols.forEach(([l, w, align]) => { label(l, x, yy, { width: w - (align === 'right' ? 0 : 6), align }); x += w; });
    return yy + 16;
  };
  const ensure = (need) => {
    if (y + need <= PAGE.h - FOOT - 4) return false;
    doc.addPage({ size: 'A4', margin: 0 });
    y = 34;
    return true;
  };
  text('Trucks on this invoice', m, y, { bold: true, size: 11.5, color: P_DARK });
  if (tripLines.length) {
    const chip = `${tripLines.length} truck${tripLines.length === 1 ? '' : 's'}${totalT ? ` · ${tonnes(totalT)} t` : ''}`;
    const cw = widthOf(chip, 7.5, true) + 16;
    const cx = m + widthOf('Trucks on this invoice', 11.5, true) + 10;
    doc.save().roundedRect(cx, y - 1, cw, 15, 7.5).fill(P_FAINT).restore();
    text(chip, cx + 8, y + 2.6, { size: 7.5, bold: true, color: P });
  }
  y = header(y + 22);
  const rowH = 31;
  tripLines.forEach((l, i) => {
    if (ensure(rowH + 6)) y = header(y);
    const t = trips.get(l.tripId) || {};
    const reg = regs.get(t.vehicleId) || '';
    const route = [t.loadingPoint || t.origin, t.offloadingPoint || t.destination].filter(Boolean).join(' - ');
    const tripCur = String(t.currency || cur).toUpperCase();
    const gross = Number(l.grossAmount ?? l.amount);
    const original = t.rate != null && t.offloadedTonnes != null ? Number(t.rate) * Number(t.offloadedTonnes) : null;
    const cells = showOriginal
      ? [null, null, null, tonnes(l.quantity), t.rate != null ? `${tripCur} ${money(t.rate)}` : money(l.unitPrice), original != null ? `${tripCur} ${money(original)}` : '', money(l.amount)]
      : [null, null, null, tonnes(l.quantity), money(l.unitPrice), money(l.amount)];
    if (i % 2 === 0) doc.save().roundedRect(m, y, W, rowH, 14).fill(P_FAINT).restore();
    else doc.save().roundedRect(m, y, W, rowH, 14).lineWidth(0.7).fillAndStroke('#FFFFFF', tint(P, 0.9)).restore();
    let x = m + 12;
    cols.forEach(([, w, align], ci) => {
      if (ci === 0) {
        doc.save().circle(x + 9, y + rowH / 2, 9).fill(P).restore();
        text(String(i + 1), x, y + rowH / 2 - 3.6, { size: 7.5, bold: true, color: '#FFFFFF', width: 18, align: 'center' });
      } else if (ci === 1) {
        if (truck) doc.image(truck, x, y + 8, { fit: [24, 14], align: 'center', valign: 'center' });
        text(reg || 'Truck', x + 30, y + 5, { bold: true, size: 9.5, width: w - 34, height: 12 });
        text(t.shipmentNumber ? `Shipment ${t.shipmentNumber}` : (t.number || ''), x + 30, y + 17.5, { size: 7.3, color: '#9CA3AF', width: w - 34, height: 10 });
      } else if (ci === 2) {
        text(route || 'Offloaded cargo', x, y + 5, { size: 8.6, width: w - 8, height: 12 });
        const loaded = t.loadedTonnes != null && Number(t.loadedTonnes) !== Number(t.offloadedTonnes) ? `Loaded ${tonnes(t.loadedTonnes)} t` : (t.cargoDescription || 'Offloaded cargo');
        text(loaded, x, y + 17.5, { size: 7.3, color: '#9CA3AF', width: w - 8, height: 10 });
      } else {
        text(cells[ci], x, y + 11, { size: 9, bold: ci === cols.length - 1, color: ci === cols.length - 1 ? P_DARK : INK, width: w, align });
      }
      x += w;
    });
    if (Number(l.discount) > 0) text(`incl. discount -${money(l.discount)} (gross ${money(gross)})`, m + W - 252, y + rowH - 9, { size: 6.3, color: '#9CA3AF', width: 240, align: 'right' });
    y += rowH + 4;
  });
  extraLines.forEach((l) => {
    const descW = cols.slice(1, cols.length - 1).reduce((s, [, w]) => s + w, 0) - 10;
    const h = Math.max(28, heightOf(l.description || 'Additional charge', descW, { size: 8.6 }) + 16);
    if (ensure(h + 6)) y = header(y);
    doc.save().roundedRect(m, y, W, h, 14).dash(2.5, { space: 2.5 }).lineWidth(0.8).stroke(tint(P, 0.75)).undash().restore();
    doc.save().circle(m + 21, y + h / 2, 9).fill(tint(P, 0.86)).restore();
    text('+', m + 12, y + h / 2 - 4.5, { size: 9.5, bold: true, color: P, width: 18, align: 'center' });
    text(l.description || 'Additional charge', m + 12 + cols[0][1], y + 8, { size: 8.6, width: descW });
    const lastW = cols[cols.length - 1][1];
    text(money(l.amount), m + W - 12 - lastW, y + h / 2 - 4.5, { size: 9, bold: true, color: P_DARK, width: lastW, align: 'right' });
    y += h + 5;
  });
  y += 10;

  /* ── Payment details beside the totals ticket ── */
  const subtotal = Number(inv.subtotal);
  const discount = Number(inv.discountAmount || 0);
  const tax = Number(inv.taxAmount || 0);
  const taxPct = subtotal - discount > 0 ? Math.round((tax / (subtotal - discount)) * 1000) / 10 : 0;
  const paid = Number(inv.amountPaid || 0);
  const rows = [
    ['Subtotal', `${cur} ${money(subtotal)}`],
    ...(discount > 0 ? [['Discount' + (inv.discountType === 'PERCENT' && inv.discountValue ? ` (${Number(inv.discountValue)}%)` : ''), `- ${cur} ${money(discount)}`]] : []),
    [`Tax (${taxPct}%)`, `${cur} ${money(tax)}`],
    ...(paid > 0 ? [['Total', `${cur} ${money(inv.total)}`], ['Paid', `- ${cur} ${money(paid)}`]] : []),
  ];
  const bank = [
    ['Bank', settings.invoiceBankName], ['Account name', settings.invoiceAccountName || (settings.invoiceBankName ? companyName : null)],
    ['Account number', settings.invoiceAccountNumber], ['Branch', settings.invoiceBankBranch], ['SWIFT', settings.invoiceSwiftCode],
  ].filter(([, v]) => v);
  if (bank.length) bank.push(['Currency', cur]);
  const ticketW = 258; const tx = m + W - ticketW;
  const ticketH = 16 + rows.length * 16 + 18 + 30;
  const bankH = bank.length ? 36 + bank.length * 13 : 0;
  const blockH = Math.max(ticketH, bankH);
  ensure(blockH + 8);
  // The receipt ticket: notches cut where the dashed line runs.
  doc.save().roundedRect(tx, y, ticketW, ticketH, 16).fill(P_FAINT).restore();
  let ry = y + 14;
  rows.forEach(([k, v]) => {
    const isPaid = k === 'Paid';
    text(k, tx + 18, ry, { size: 8.8, color: isPaid ? '#166534' : SOFT_INK });
    text(v, tx + 18, ry, { size: 8.8, bold: true, color: isPaid ? '#166534' : INK, width: ticketW - 36, align: 'right' });
    ry += 16;
  });
  const cutY = ry + 6;
  doc.save().moveTo(tx + 14, cutY).lineTo(tx + ticketW - 14, cutY).dash(3, { space: 3 }).lineWidth(1).stroke(tint(P, 0.7)).undash().restore();
  doc.save().circle(tx, cutY, 8).fill('#FFFFFF').restore();
  doc.save().circle(tx + ticketW, cutY, 8).fill('#FFFFFF').restore();
  text(paid > 0 ? 'Balance due' : `Total amount (${cur})`, tx + 18, cutY + 13, { size: 9.5, bold: true, color: P_DARK });
  const finalAmt = `${cur} ${money(paid > 0 ? balance : inv.total)}`;
  text(finalAmt, tx + 18, cutY + 10, { size: Math.max(10, Math.min(15, 15 * ((ticketW - 130) / Math.max(1, widthOf(finalAmt, 15, true))))), bold: true, color: P, width: ticketW - 36, align: 'right' });
  if (bank.length) {
    const bw = W - ticketW - 16;
    doc.save().roundedRect(m, y, bw, blockH, 16).lineWidth(0.8).fillAndStroke('#FFFFFF', tint(P, 0.86)).restore();
    doc.save().circle(m + 24, y + 22, 11).fill(tint(P, 0.86)).restore();
    drawIcon(doc, 'bank', m + 18, y + 16, 12, P);
    text('Payment details', m + 42, y + 17, { bold: true, size: 10 });
    bank.forEach(([k, v], i) => {
      text(k, m + 18, y + 38 + i * 13, { size: 8.2, color: '#6B7280' });
      text(v, m + 108, y + 38 + i * 13, { size: 8.4, bold: true, width: bw - 120, height: 12 });
    });
  }
  y += blockH + 12;

  /* ── Notes & terms ── */
  const terms = [
    `Payment is due within ${inv.paymentTermsDays} days from the invoice date (by ${day(inv.dueDate)}).`,
    ...(totalT ? [`This invoice is for ${tonnes(totalT)} tonnes of offloaded cargo.`] : []),
    'Rates, weights and amounts are based on verified offloading records.',
    ...(inv.discountReason ? [`Discount: ${inv.discountReason}.`] : []),
    ...String(settings.invoiceTerms || '').split('\n').map((s) => s.trim()).filter(Boolean),
    ...(inv.notes ? [String(inv.notes)] : []),
  ].slice(0, 8);
  const tw = W - 52;
  const termsH = terms.reduce((s, t) => s + heightOf(t, tw, { size: 8.1, lineGap: 1 }) + 3, 0) + 32;
  // Notes and the sign-off stay together on one page.
  ensure(termsH + 12 + 80);
  doc.save().roundedRect(m, y, W, termsH, 16).fill('#F9FAFB').restore();
  drawIcon(doc, 'note', m + 18, y + 13, 11, P);
  text('Notes & terms', m + 36, y + 13, { bold: true, size: 10 });
  let ny = y + 29;
  terms.forEach((t) => {
    doc.save().circle(m + 23, ny + 4, 2).fill(tint(P, 0.55)).restore();
    text(t, m + 32, ny, { size: 8.1, color: SOFT_INK, width: tw, lineGap: 1 });
    ny += heightOf(t, tw, { size: 8.1, lineGap: 1 }) + 3;
  });
  y += termsH + 12;

  /* ── QR code, authorised by, signature and stamp ── */
  if (qr) {
    floating(m, y, 70, 70, 14);
    try { doc.image(qr, m + 7, y + 7, { fit: [56, 56] }); } catch { /* unreadable QR: leave the box */ }
    text('Pay or view invoice', m + 84, y + 16, { bold: true, size: 10, color: P_DARK });
    text('Scan to view this invoice', m + 84, y + 31, { size: 8.5, color: SOFT_INK });
    text('or make a payment.', m + 84, y + 43, { size: 8.5, color: SOFT_INK });
  }
  const autoStamp = !stamp && signedOff && settings.invoiceAutoStamp !== false;
  const sx2 = stamp || autoStamp ? PAGE.w - m - 296 : PAGE.w - m - 196;
  const signatory = settings.invoiceSignatoryName || (approver ? [approver.firstName, approver.lastName].filter(Boolean).join(' ') : null);
  text('Authorized by', sx2, y, { bold: true, size: 9, color: '#6B7280' });
  if (signature) {
    try { doc.image(signature, sx2, y + 10, { fit: [170, 34], valign: 'bottom' }); } catch { /* skip an unreadable image */ }
  } else if (signedOff) {
    drawSignature(doc, signatory || companyName, sx2 + 4, y + 12, 160, P_DARK);
  }
  doc.save().moveTo(sx2, y + 50).lineTo(sx2 + 186, y + 50).dash(2, { space: 2 }).lineWidth(0.8).stroke(tint(P, 0.6)).undash().restore();
  const title = settings.invoiceSignatoryTitle || 'Finance Department';
  const signLine = inv.status === 'DRAFT' ? 'Awaiting approval' : (settings.invoiceSignatoryName ? `${settings.invoiceSignatoryName}, ${title}` : title);
  text(signLine, sx2, y + 56, { size: 9, bold: true, width: 186 });
  text(companyName, sx2, y + 69, { size: 8.5, color: '#6B7280', width: 186 });
  if (stamp) {
    try { doc.image(stamp, PAGE.w - m - 92, y - 6, { fit: [90, 90], align: 'center', valign: 'center' }); } catch { /* skip an unreadable image */ }
  } else if (autoStamp) {
    drawStamp(doc, company, PAGE.w - m - 50, y + 40, 46, P, logo || truck);
  }

  /* ── On every page: the wave footer, a draft watermark, a strip on later pages ── */
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    if (i > range.start) doc.save().roundedRect(m, 14, W, 6, 3).fill(P).restore();
    if (inv.status === 'DRAFT') {
      doc.save().rotate(-30, { origin: [PAGE.w / 2, PAGE.h / 2] }).fillOpacity(0.06);
      font(true).fontSize(110).fillColor('#B45309').text('DRAFT', PAGE.w / 2 - 190, PAGE.h / 2 - 50, { lineBreak: false });
      doc.restore();
    }
    const H = PAGE.h; const w = PAGE.w;
    doc.save().moveTo(0, H - 46).bezierCurveTo(w * 0.25, H - 64, w * 0.5, H - 30, w * 0.75, H - 50).bezierCurveTo(w * 0.88, H - 60, w * 0.95, H - 52, w, H - 56).lineTo(w, H).lineTo(0, H).fill(tint(P, 0.86)).restore();
    doc.save().moveTo(0, H - 32).bezierCurveTo(w * 0.3, H - 46, w * 0.55, H - 18, w * 0.8, H - 36).bezierCurveTo(w * 0.9, H - 42, w * 0.96, H - 38, w, H - 40).lineTo(w, H).lineTo(0, H).fill(P).restore();
    const parts = [['phone', company.telephone], ['mail', company.email], ['globe', company.website]].filter(([, v]) => v);
    let fx = m;
    const fy = H - 19;
    if (!parts.length) text(companyName, fx, fy, { size: 8, color: '#FFFFFF' });
    parts.forEach(([kind, v]) => {
      drawIcon(doc, kind, fx, fy - 0.5, 8.5, '#FFFFFF');
      const lbl = plain(v);
      text(lbl, fx + 13, fy, { size: 7.8, color: '#FFFFFF' });
      fx += 13 + widthOf(lbl, 7.8, false) + 16;
    });
    const thanks = range.count > 1 ? `Page ${i - range.start + 1} of ${range.count}  ·  Thank you!` : 'Thank you!';
    const tW = widthOf(thanks, 8.5, true);
    text(thanks, w - m - tW, fy - 0.5, { size: 8.5, bold: true, color: '#FFFFFF' });
    const hx = w - m - tW - 16; const hy = fy;
    doc.save().fillColor('#FFFFFF').moveTo(hx + 5.5, hy + 9)
      .bezierCurveTo(hx - 2, hy + 4.5, hx + 1, hy - 1.5, hx + 5.5, hy + 2.2)
      .bezierCurveTo(hx + 10, hy - 1.5, hx + 13, hy + 4.5, hx + 5.5, hy + 9).fill().restore();
  }
  doc.end();
  return done;
}

export async function invoicePdf(invoiceId) {
  const data = await loadInvoiceDocument(invoiceId);
  if (!data) return null;
  return { buffer: await renderInvoicePdf(data), invoice: data.inv };
}

/**
 * A sample invoice in the company's own colours, logo, bank details,
 * signature and stamp, with a made-up customer and trucks: what Finance
 * Settings shows before a design is chosen. Nothing real is read or saved.
 */
export async function invoicePreviewPdf(companyId, design) {
  const [brand, settings] = await Promise.all([loadBrand(companyId), getFinanceSettings(companyId)]);
  const [logo, signature, stamp, qr] = await Promise.all([
    fetchLogo(brand.company?.logoUrl),
    settings.invoiceSignatureUrl ? fetchLogo(settings.invoiceSignatureUrl) : null,
    settings.invoiceStampUrl ? fetchLogo(settings.invoiceStampUrl) : null,
    QRCode.toBuffer(invoiceViewUrl('preview'), { type: 'png', margin: 1, width: 240, errorCorrectionLevel: 'M' }).catch(() => null),
  ]);
  const cur = String(settings.reportingCurrency || 'USD').toUpperCase() === 'TZS' ? 'TZS' : 'USD';
  const rate = cur === 'TZS' ? 821500 : 310;
  const sample = [['T146EQH', 29.2, 'Dar es Salaam', 'Lubumbashi', 30], ['T512DKL', 31.05, 'Dar es Salaam', 'Lusaka', 31.05]];
  const trips = new Map(); const regs = new Map();
  const lines = sample.map(([reg, t, from, to, loaded], i) => {
    trips.set(`t${i}`, { id: `t${i}`, shipmentNumber: `SAMPLE-${i + 1}`, vehicleId: `v${i}`, rate, currency: cur, offloadedTonnes: t, loadedTonnes: loaded, loadingPoint: from, offloadingPoint: to, cargoDescription: 'Sample cargo' });
    regs.set(`v${i}`, reg);
    return { tripId: `t${i}`, quantity: t, unitPrice: rate, amount: Math.round(t * rate * 100) / 100, discount: 0 };
  });
  lines.push({ tripId: null, description: 'Border clearance fee', amount: cur === 'TZS' ? 1200000 : 450 });
  const subtotal = lines.reduce((s, l) => s + l.amount, 0);
  const taxPct = Number(settings.taxRatePct || 0);
  const tax = Math.round(subtotal * taxPct) / 100;
  const issue = new Date();
  const terms = Number(settings.defaultPaymentTermsDays || 30);
  const inv = {
    id: 'preview', number: `${settings.invoicePrefix || 'INV'}-SAMPLE`, status: 'APPROVED', customerName: 'Sample Customer Ltd', currency: cur,
    issueDate: issue, dueDate: new Date(issue.getTime() + terms * 864e5), paymentTermsDays: terms,
    subtotal, discountAmount: 0, taxAmount: tax, total: subtotal + tax, amountPaid: 0, lines,
  };
  const client = { name: 'Sample Customer Ltd', address: 'P.O. Box 100, Dar es Salaam', tin: '000-000-000', email: 'accounts@customer.example' };
  return renderInvoicePdf({ inv, brand, settings, client, trips, regs, approver: null, logo, signature, stamp, qr }, { design });
}

