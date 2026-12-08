/*
 * The customer invoice as a PDF, on the company's own letterhead: its name,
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

/** Soft hills and a faded truck above the footer, as on the letterhead. */
function drawLandscape(doc, top, bottom, P, truck) {
  const w = PAGE.w;
  const h = bottom - top;
  doc.save().opacity(1);
  doc.polygon([0, bottom], [0, top + h * 0.55], [w * 0.12, top + h * 0.3], [w * 0.22, top + h * 0.5], [w * 0.36, top + h * 0.2], [w * 0.5, top + h * 0.45], [w * 0.62, top + h * 0.25], [w * 0.78, top + h * 0.5], [w * 0.9, top + h * 0.32], [w, top + h * 0.5], [w, bottom]).fill(tint(P, 0.94));
  doc.polygon([0, bottom], [0, top + h * 0.75], [w * 0.18, top + h * 0.6], [w * 0.34, top + h * 0.72], [w * 0.5, top + h * 0.58], [w * 0.68, top + h * 0.74], [w * 0.84, top + h * 0.62], [w, top + h * 0.72], [w, bottom]).fill(tint(P, 0.9));
  doc.rect(0, bottom - h * 0.12, w, h * 0.12).fill(tint(P, 0.86));
  doc.moveTo(0, bottom - h * 0.12).lineTo(w, bottom - h * 0.12).lineWidth(0.6).stroke(tint(P, 0.78));
  if (truck) {
    doc.opacity(0.32);
    try { doc.image(truck, w / 2 - 110, bottom - h * 0.12 - 62, { fit: [220, 66], align: 'center', valign: 'bottom' }); } catch { /* skip */ }
  }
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

/** Render the invoice; resolves to a PDF Buffer. */
export function renderInvoicePdf(docData, { compress = true } = {}) {
  const { inv, brand, settings, client, trips, regs, approver, logo, qr = null } = docData;
  // Never sign or stamp an invoice that is not approved.
  const signedOff = !['DRAFT', 'CANCELLED'].includes(inv.status);
  const signature = signedOff ? docData.signature || null : null;
  const stamp = signedOff ? docData.stamp || null : null;
  const company = brand.company || {};
  // The company's own colour when it has set one; otherwise the invoice purple.
  const P = company.brandPrimary ? `#${String(company.brandPrimary).replace('#', '')}` : '#5B45E0';
  const P_DARK = '#2B2162';
  const P_SOFT = tint(P, 0.9);
  const P_FAINT = tint(P, 0.95);
  const cur = inv.currency;
  const companyName = plain(company.name || 'Company');

  const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true, compress, info: { Title: `Invoice ${inv.number}`, Author: companyName, Subject: `Invoice ${inv.number} for ${inv.customerName}` } });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const { m } = PAGE;
  // One embedded copy of the truck, reused wherever it is drawn (keeps the file small).
  const truck = TRUCK ? doc.openImage(TRUCK) : null;
  const W = PAGE.w - m * 2;
  const text = (s, x, y, o = {}) => doc.font(o.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(o.size || 9).fillColor(o.color || INK).text(plain(s), x, y, { lineBreak: o.wrap !== false && !!o.width, width: o.width, align: o.align || 'left', ...(o.height ? { height: o.height, ellipsis: true } : {}) });
  const card = (x, y, w, h, fill = P_FAINT, stroke = tint(P, 0.82), r = 10) => doc.save().roundedRect(x, y, w, h, r).lineWidth(0.8).fillAndStroke(fill, stroke).restore();

  /* ── Letterhead (a slim band) ── */
  const headerH = 74;
  doc.save().polygon([PAGE.w - 200, 0], [PAGE.w, 0], [PAGE.w, headerH], [PAGE.w - 240, headerH]).fill(P).restore();
  doc.save().polygon([PAGE.w - 176, 0], [PAGE.w, 0], [PAGE.w, headerH], [PAGE.w - 212, headerH]).fillOpacity(0.18).fill('#FFFFFF').restore();
  if (truck) doc.image(truck, PAGE.w - 188, 10, { fit: [176, 56], align: 'right', valign: 'center' });
  let hasLogo = false;
  if (logo) {
    try { doc.image(logo, m, 14, { fit: [120, 46], valign: 'center' }); hasLogo = true; } catch { hasLogo = false; }
  }
  if (!hasLogo) text(companyName, m, 26, { bold: true, size: 16, color: P_DARK, width: 140, height: 22 });
  doc.save().moveTo(m + 148, 14).lineTo(m + 148, headerH - 14).lineWidth(0.8).stroke(LINE).restore();
  // Contacts; the company name only when the logo stands in for it (never twice).
  const contacts = [
    hasLogo ? [companyName, true] : [null],
    [[company.addressLine1, company.addressLine2, company.street, company.poBox ? `P.O. Box ${company.poBox}` : null, [company.city, company.country].filter(Boolean).join(', ')].filter(Boolean).join(', ')],
    [[company.telephone, company.email].filter(Boolean).join('  ·  ')],
    [[company.website, settings.invoiceTin ? `TIN: ${settings.invoiceTin}` : null].filter(Boolean).join('  ·  ')],
  ].filter(([v]) => v);
  let cy = Math.max(12, (headerH - contacts.length * 12) / 2);
  for (const [v, bold] of contacts) { text(v, m + 160, cy, { size: 8, bold, color: bold ? INK : '#374151', width: 200, height: 11 }); cy += 12; }
  doc.save().moveTo(0, headerH).lineTo(PAGE.w, headerH).lineWidth(0.6).stroke(LINE).restore();

  /* ── Title, number and dates ── */
  let y = headerH + 16;
  text('INVOICE', m, y, { bold: true, size: 22, color: INK });
  text('Offloaded cargo invoice', m, y + 26, { size: 10, color: '#374151' });
  if (['DRAFT'].includes(inv.status)) {
    doc.save().roundedRect(m + 112, y + 3, 104, 18, 9).fill('#FEF3C7').restore();
    text('DRAFT · not approved', m + 120, y + 8, { size: 7.5, bold: true, color: '#92400E' });
  } else if (inv.status === 'CANCELLED') {
    doc.save().roundedRect(m + 112, y + 3, 70, 18, 9).fill('#FEE2E2').restore();
    text('CANCELLED', m + 122, y + 8, { size: 7.5, bold: true, color: '#991B1B' });
  }
  const bx = 300; const bw = PAGE.w - m - bx;
  card(bx, y - 4, bw, 46, '#FFFFFF', tint(P, 0.8));
  // The number on one line, however long the prefix: shrink to fit the box.
  const numSize = Math.max(8, Math.min(12, 112 / Math.max(1, doc.font('Helvetica-Bold').fontSize(12).widthOfString(plain(inv.number)) / 12)));
  doc.save().roundedRect(bx, y - 4, 124, 46, 10).fill(P_SOFT).restore();
  text('Invoice No.', bx + 10, y + 5, { size: 8.5, color: '#374151' });
  text(inv.number, bx + 10, y + 18, { bold: true, size: numSize });
  text('Issue date', bx + 132, y + 5, { size: 8, color: MUTED });
  text(day(inv.issueDate), bx + 132, y + 18, { bold: true, size: 9.5 });
  text('Due date', bx + 195, y + 5, { size: 8, color: MUTED });
  text(day(inv.dueDate), bx + 195, y + 18, { bold: true, size: 9.5 });

  /* ── Bill to and summary ── */
  y += 54;
  const tripLines = inv.lines.filter((l) => l.tripId);
  const extraLines = inv.lines.filter((l) => !l.tripId);
  const totalT = tripLines.reduce((s, l) => s + Number(trips.get(l.tripId)?.offloadedTonnes || l.quantity || 0), 0);
  // The card is as tall as what it holds (a name alone needs little room).
  const billLines = [client?.address, client?.tin ? `TIN: ${client.tin}` : null, client?.email ? `Email: ${client.email}` : null, client?.phone ? `Phone: ${client.phone}` : null].filter(Boolean).slice(0, 3);
  const summaryRows = 3 + (tripLines.some((l) => trips.get(l.tripId)?.offloadedTonnes) ? 1 : 0);
  const billH = Math.max(52 + billLines.length * 13, 26 + summaryRows * 15);
  card(m, y, 270, billH);
  drawIcon(doc, 'person', m + 12, y + 9, 11, P);
  text('Bill to (customer)', m + 28, y + 10, { bold: true, size: 10 });
  text(client?.name || inv.customerName, m + 12, y + 26, { bold: true, size: 13, width: 246, height: 18 });
  let by = y + 46;
  for (const v of billLines) { text(v, m + 12, by, { size: 8.5, color: '#374151', width: 246, height: 12 }); by += 13; }
  const sx = m + 290;
  drawIcon(doc, 'list', sx, y + 9, 12, P);
  text('Invoice summary', sx + 18, y + 10, { bold: true, size: 10 });
  const summary = [['Currency', cur], ['Truck(s)', String(tripLines.length)], ...(totalT ? [['Total offloaded', `${tonnes(totalT)} t`]] : []), ['Payment terms', `${inv.paymentTermsDays} days`]];
  summary.forEach(([k, v], i) => { text(k, sx, y + 28 + i * 15, { size: 9, color: '#374151' }); text(v, sx + 120, y + 28 + i * 15, { size: 9.5, bold: true }); });

  /* ── Trucks ── */
  y += billH + 16;
  const showOriginal = tripLines.some((l) => {
    const t = trips.get(l.tripId);
    return t?.currency && String(t.currency).toUpperCase() !== cur;
  });
  const cols = showOriginal
    ? [['#', 22, 'left'], ['Truck / registration', 118, 'left'], ['Route / cargo', 108, 'left'], ['Offloaded (t)', 60, 'right'], ['Rate', 62, 'right'], ['Amount', 68, 'right'], [`Amount (${cur})`, W - 438, 'right']]
    : [['#', 22, 'left'], ['Truck / registration', 130, 'left'], ['Route / cargo', 140, 'left'], ['Offloaded (t)', 70, 'right'], [`Rate (${cur})`, 76, 'right'], [`Amount (${cur})`, W - 438, 'right']];
  const header = (yy) => {
    doc.save().roundedRect(m, yy, W, 24, 8).fill(P).restore();
    let x = m + 8;
    cols.forEach(([label, w, align]) => { text(label, x, yy + 8, { bold: true, size: 8, color: '#FFFFFF', width: w - 8, align }); x += w; });
    return yy + 28;
  };
  y = header(y);
  const rowH = 34;
  const ensure = (need) => {
    if (y + need <= PAGE.h - 70) return;
    doc.addPage({ size: 'A4', margin: 0 });
    y = m;
    y = header(y);
  };
  tripLines.forEach((l, i) => {
    ensure(rowH + 4);
    const t = trips.get(l.tripId) || {};
    if (i % 2 === 1) doc.save().rect(m, y - 2, W, rowH).fill(P_FAINT).restore();
    const reg = regs.get(t.vehicleId) || '';
    const route = [t.loadingPoint || t.origin, t.offloadingPoint || t.destination].filter(Boolean).join(' - ');
    const tripCur = String(t.currency || cur).toUpperCase();
    const gross = Number(l.grossAmount ?? l.amount);
    const original = t.rate != null && t.offloadedTonnes != null ? Number(t.rate) * Number(t.offloadedTonnes) : null;
    const cells = showOriginal
      ? [String(i + 1), null, null, tonnes(l.quantity), t.rate != null ? `${tripCur} ${money(t.rate)}` : money(l.unitPrice), original != null ? `${tripCur} ${money(original)}` : '', money(l.amount)]
      : [String(i + 1), null, null, tonnes(l.quantity), money(l.unitPrice), money(l.amount)];
    let x = m + 8;
    cols.forEach(([, w, align], ci) => {
      if (ci === 1) {
        if (truck) doc.image(truck, x, y + 4, { fit: [34, 18] });
        text(reg || 'Truck', x + 40, y + 4, { bold: true, size: 9.5, width: w - 44, height: 12 });
        text(t.shipmentNumber ? `Shipment ${t.shipmentNumber}` : (t.number || ''), x + 40, y + 17, { size: 7.5, color: MUTED, width: w - 44, height: 10 });
      } else if (ci === 2) {
        text(route || 'Offloaded cargo', x, y + 4, { size: 8.5, width: w - 6, height: 12 });
        const loaded = t.loadedTonnes != null && Number(t.loadedTonnes) !== Number(t.offloadedTonnes) ? `Loaded ${tonnes(t.loadedTonnes)} t` : (t.cargoDescription || 'Offloaded cargo');
        text(loaded, x, y + 17, { size: 7.5, color: MUTED, width: w - 6, height: 10 });
      } else {
        text(cells[ci], x, y + 10, { size: 9, bold: ci === cols.length - 1, width: w - 8, align });
      }
      x += w;
    });
    if (Number(l.discount) > 0) text(`incl. discount -${money(l.discount)} (gross ${money(gross)})`, m + W - 220, y + 23, { size: 6.5, color: MUTED, width: 212, align: 'right' });
    y += rowH;
    doc.save().moveTo(m, y - 2).lineTo(m + W, y - 2).lineWidth(0.5).stroke(LINE).restore();
  });

  /* ── Additional charges and totals ── */
  y += 12;
  ensure(150);
  const topY = y;
  const lw = 268;
  text('Additional charges', m, y, { bold: true, size: 11 });
  y += 18;
  doc.save().roundedRect(m, y, lw, 20, 6).fill(P_SOFT).restore();
  text('#', m + 8, y + 6, { bold: true, size: 8 });
  text('Description', m + 30, y + 6, { bold: true, size: 8 });
  text(`Amount (${cur})`, m + lw - 98, y + 6, { bold: true, size: 8, width: 90, align: 'right' });
  y += 24;
  (extraLines.length ? extraLines : [null]).forEach((l, i) => {
    text(l ? String(i + 1) : '1', m + 8, y, { size: 8.5 });
    text(l ? l.description : '-', m + 30, y, { size: 8.5, width: lw - 135, height: 12 });
    text(money(l ? l.amount : 0), m + lw - 98, y, { size: 8.5, width: 90, align: 'right' });
    y += 16;
  });
  const leftBottom = y;

  const tx = m + 290; const tw = W - 290;
  let ty = topY;
  const subtotal = Number(inv.subtotal);
  const discount = Number(inv.discountAmount || 0);
  const tax = Number(inv.taxAmount || 0);
  const taxPct = subtotal - discount > 0 ? Math.round((tax / (subtotal - discount)) * 1000) / 10 : 0;
  const totals = [
    ['Subtotal', `${cur} ${money(subtotal)}`],
    ['Discount' + (inv.discountType === 'PERCENT' && inv.discountValue ? ` (${Number(inv.discountValue)}%)` : ''), `${discount ? '- ' : ''}${cur} ${money(discount)}`],
    [`Tax (${taxPct}%)`, `${cur} ${money(tax)}`],
  ];
  card(tx, ty, tw, totals.length * 18 + 14, P_FAINT, tint(P, 0.85));
  totals.forEach(([k, v], i) => { text(k, tx + 12, ty + 9 + i * 18, { size: 9.5 }); text(v, tx + 12, ty + 9 + i * 18, { size: 9.5, bold: true, width: tw - 24, align: 'right' }); });
  ty += totals.length * 18 + 18;
  doc.save().roundedRect(tx, ty, tw, 30, 8).fill(P).restore();
  text(`Total amount (${cur})`, tx + 12, ty + 10, { bold: true, size: 10.5, color: '#FFFFFF' });
  text(`${cur} ${money(inv.total)}`, tx + 12, ty + 8.5, { bold: true, size: 13, color: '#FFFFFF', width: tw - 24, align: 'right' });
  if (Number(inv.amountPaid) > 0) {
    text(`Paid ${cur} ${money(inv.amountPaid)} · balance ${cur} ${money(Number(inv.total) - Number(inv.amountPaid))}`, tx, ty + 36, { size: 8, color: MUTED, width: tw, align: 'right' });
  }
  y = Math.max(leftBottom, ty + 46) + 14;

  /* ── Payment details and terms ── */
  const bank = [
    ['Bank', settings.invoiceBankName], ['Account name', settings.invoiceAccountName || (settings.invoiceBankName ? companyName : null)],
    ['Account number', settings.invoiceAccountNumber], ['Branch', settings.invoiceBankBranch], ['SWIFT', settings.invoiceSwiftCode],
  ].filter(([, v]) => v);
  const terms = [
    `Payment is due within ${inv.paymentTermsDays} days from the invoice date (by ${day(inv.dueDate)}).`,
    ...(totalT ? [`This invoice is for ${tonnes(totalT)} tonnes of offloaded cargo.`] : []),
    'Rates, weights and amounts are based on verified offloading records.',
    ...(inv.discountReason ? [`Discount: ${inv.discountReason}.`] : []),
    ...String(settings.invoiceTerms || '').split('\n').map((s) => s.trim()).filter(Boolean),
    ...(inv.notes ? [String(inv.notes)] : []),
  ].slice(0, 8);
  const boxH = Math.max(bank.length ? bank.length * 14 + 34 : 0, terms.length * 14 + 34, 70);
  ensure(boxH + 90);
  const pw = bank.length ? 236 : 0;
  if (bank.length) {
    card(m, y, pw, boxH, '#FFFFFF', tint(P, 0.82));
    drawIcon(doc, 'bank', m + 12, y + 9, 13, P);
    text('Payment details', m + 32, y + 10, { bold: true, size: 10.5 });
    bank.forEach(([k, v], i) => { text(`${k}:`, m + 12, y + 30 + i * 14, { size: 8.5, bold: true }); text(v, m + 100, y + 30 + i * 14, { size: 8.5, width: pw - 110, height: 12 }); });
    text(`Currency: ${cur}`, m + 12, y + 30 + bank.length * 14, { size: 8.5, color: MUTED });
  }
  const nx = m + (pw ? pw + 14 : 0); const nw = W - (pw ? pw + 14 : 0);
  card(nx, y, nw, boxH, '#FFFFFF', tint(P, 0.82));
  drawIcon(doc, 'note', nx + 12, y + 9, 13, P);
  text('Notes & terms', nx + 32, y + 10, { bold: true, size: 10.5 });
  terms.forEach((t, i) => {
    doc.save().circle(nx + 15, y + 34 + i * 14, 1.4).fill(INK).restore();
    text(t, nx + 22, y + 30 + i * 14, { size: 8.2, color: '#374151', width: nw - 34, height: 12 });
  });
  y += boxH + 22;

  /* ── QR code, authorised by, signature and stamp ── */
  ensure(96);
  // The faint landscape fills the space above the footer on the last page.
  drawLandscape(doc, Math.max(y + 20, PAGE.h - 36 - 130), PAGE.h - 36, P, truck);
  if (qr) {
    card(m, y, 76, 76, '#FFFFFF', tint(P, 0.8));
    try { doc.image(qr, m + 6, y + 6, { fit: [64, 64] }); } catch { /* unreadable QR: leave the box */ }
    text('Pay or view invoice', m + 88, y + 18, { bold: true, size: 10.5 });
    text('Scan to view this invoice', m + 88, y + 34, { size: 8.5, color: '#374151' });
    text('or make a payment.', m + 88, y + 46, { size: 8.5, color: '#374151' });
  } else {
    text(`${tripLines.length} truck${tripLines.length === 1 ? '' : 's'} · ${cur} ${money(inv.total)}`, m, y + 22, { size: 9, color: MUTED });
  }
  // No stamp image uploaded: draw one from the company's name (approved invoices only).
  const autoStamp = !stamp && signedOff && settings.invoiceAutoStamp !== false;
  const sx2 = stamp || autoStamp ? PAGE.w - m - 300 : PAGE.w - m - 200;
  const signatory = settings.invoiceSignatoryName || (approver ? [approver.firstName, approver.lastName].filter(Boolean).join(' ') : null);
  text('Authorized by', sx2, y, { bold: true, size: 9.5 });
  // Over the line: the uploaded signature, otherwise a drawn one (approved invoices only).
  if (signature) {
    try { doc.image(signature, sx2, y + 10, { fit: [170, 34], valign: 'bottom' }); } catch { /* skip an unreadable image */ }
  } else if (signedOff) {
    drawSignature(doc, signatory || companyName, sx2 + 4, y + 12, 160, '#1F2937');
  }
  doc.save().moveTo(sx2, y + 50).lineTo(sx2 + 200, y + 50).lineWidth(0.7).stroke('#9CA3AF').restore();
  // Under the line: who signs (title, with the name when one is set) and the company.
  const title = settings.invoiceSignatoryTitle || 'Finance Department';
  const signLine = inv.status === 'DRAFT' ? 'Awaiting approval' : (settings.invoiceSignatoryName ? `${settings.invoiceSignatoryName}, ${title}` : title);
  text(signLine, sx2, y + 56, { size: 9, color: '#111827', width: 200 });
  text(companyName, sx2, y + 69, { size: 9, color: '#111827', width: 200 });
  if (stamp) {
    try { doc.image(stamp, PAGE.w - m - 92, y - 6, { fit: [90, 90], align: 'center', valign: 'center' }); } catch { /* skip an unreadable image */ }
  } else if (autoStamp) {
    drawStamp(doc, company, PAGE.w - m - 50, y + 40, 48, P, logo || truck);
  }

  /* ── Footer on every page ── */
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    const fy = PAGE.h - 36;
    doc.save().rect(0, fy, PAGE.w, 36).fill(P_DARK).restore();
    const parts = [['phone', company.telephone], ['mail', company.email], ['globe', company.website]].filter(([, v]) => v);
    let fx = m;
    if (!parts.length) text(companyName, fx, fy + 13, { size: 8.5, color: '#FFFFFF' });
    parts.forEach(([kind, v], k) => {
      if (k) { doc.save().moveTo(fx - 12, fy + 11).lineTo(fx - 12, fy + 25).lineWidth(0.7).stroke(tint(P, 0.45)).restore(); }
      drawIcon(doc, kind, fx, fy + 12, 10, '#FFFFFF');
      const label = plain(v);
      text(label, fx + 15, fy + 13.5, { size: 8.5, color: '#FFFFFF' });
      fx += 15 + doc.font('Helvetica').fontSize(8.5).widthOfString(label) + 24;
    });
    // FleetOps mark, with the page number when there is more than one page.
    const bx2 = PAGE.w - m - 62;
    doc.save().circle(bx2 - 9, fy + 18, 8).fill(tint(P, 0.25)).restore();
    doc.save().polygon([bx2 - 12, fy + 14], [bx2 - 5, fy + 18], [bx2 - 12, fy + 22]).fill('#FFFFFF').restore();
    text('FleetOps', bx2 + 3, fy + 11.5, { size: 12, bold: true, color: '#FFFFFF' });
    if (range.count > 1) text(`Page ${i - range.start + 1} of ${range.count}`, bx2 - 130, fy + 13.5, { size: 7.5, color: tint(P, 0.6), width: 110, align: 'right' });
  }
  doc.end();
  return done;
}

export async function invoicePdf(invoiceId) {
  const data = await loadInvoiceDocument(invoiceId);
  if (!data) return null;
  return { buffer: await renderInvoicePdf(data), invoice: data.inv };
}
