/*
 * The PDF side of signing (pdf-lib):
 *  - prepare(): checks an upload can be signed, turns rotated pages upright
 *    (so a box placed on screen lands in the same spot on paper), and reads
 *    each page's size.
 *  - applyMarks(): draws signatures and stamps into their boxes, with the
 *    signer's name, designation and time under a signature.
 *  - sealPdf(): on completion, a verification line on every page and a
 *    signing certificate page with the QR code that opens the verify page.
 *
 * Boxes are fractions of the page (0–1) measured from the top-left corner.
 */
import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib';
import QRCode from 'qrcode';
import ApiError from '../../utils/ApiError.js';

export const MAX_PAGES = 300;
const TZ = 'Africa/Dar_es_Salaam';

/** Standard PDF fonts only cover Latin-1: anything else becomes "?". */
export const latin = (s) => String(s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');

export const when = (d) => new Date(d).toLocaleString('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

async function load(bytes) {
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    doc.getPages().forEach((p) => p.getCropBox()); // a damaged file fails here, not later
    return doc;
  } catch (e) {
    if (/encrypt/i.test(e.message)) throw ApiError.badRequest('This PDF is password-protected. Remove the password and upload it again.');
    throw ApiError.badRequest('This PDF could not be read. It may be damaged.');
  }
}

const sizeOf = (page) => {
  const b = page.getCropBox();
  return { width: Math.round(b.width * 100) / 100, height: Math.round(b.height * 100) / 100 };
};

/** The upload, upright, with each page's size. */
export async function prepare(bytes) {
  const doc = await load(bytes);
  const pages = doc.getPages();
  if (!pages.length) throw ApiError.badRequest('The PDF has no pages.');
  if (pages.length > MAX_PAGES) throw ApiError.badRequest(`The PDF has ${pages.length} pages. ${MAX_PAGES} is the most we can sign.`);
  if (!pages.some((p) => p.getRotation().angle % 360)) return { bytes: Buffer.from(bytes), pageSizes: pages.map(sizeOf) };

  // Redraw rotated pages upright on new pages of the size they are viewed at.
  const out = await PDFDocument.create();
  for (const page of pages) {
    const rot = ((page.getRotation().angle % 360) + 360) % 360;
    const embedded = await out.embedPage(page);
    const { width: w, height: h } = embedded;
    if (!rot) { out.addPage([w, h]).drawPage(embedded, { x: 0, y: 0 }); continue; }
    const turned = rot % 180 !== 0;
    const np = out.addPage(turned ? [h, w] : [w, h]);
    const at = { 90: { x: 0, y: w }, 180: { x: w, y: h }, 270: { x: h, y: 0 } }[rot];
    np.drawPage(embedded, { ...at, rotate: degrees(-rot) });
  }
  const saved = Buffer.from(await out.save());
  return { bytes: saved, pageSizes: out.getPages().map(sizeOf) };
}

/** Page count and sizes of a PDF that is already prepared. */
export async function pageSizesOf(bytes) {
  return (await load(bytes)).getPages().map(sizeOf);
}

/**
 * Draws marks: [{ page (1-based), x, y, width, height, png, lines: [text] }].
 * The image is fitted inside the box, above its caption lines.
 */
export async function applyMarks(bytes, marks) {
  const doc = await load(bytes);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  for (const m of marks) {
    const page = pages[m.page - 1];
    if (!page) continue;
    const box = page.getCropBox();
    const bw = m.width * box.width;
    const bh = m.height * box.height;
    const left = box.x + m.x * box.width;
    const top = box.y + box.height - m.y * box.height;
    const lines = (m.lines || []).filter(Boolean).map(latin);
    const fontSize = Math.max(4.5, Math.min(7, bh / 9));
    const captionH = lines.length ? lines.length * (fontSize + 1) + 2 : 0;
    const imgArea = Math.max(bh - captionH, bh * 0.45);
    const img = await doc.embedPng(m.png);
    const scale = Math.min(bw / img.width, imgArea / img.height);
    const iw = img.width * scale;
    const ih = img.height * scale;
    page.drawImage(img, { x: left + (bw - iw) / 2, y: top - imgArea + (imgArea - ih) / 2, width: iw, height: ih });
    lines.forEach((t, i) => {
      let text = t;
      while (text.length > 4 && font.widthOfTextAtSize(text, fontSize) > bw) text = text.slice(0, -1);
      page.drawText(text, { x: left, y: top - imgArea - (i + 1) * (fontSize + 1), size: fontSize, font, color: rgb(0.15, 0.15, 0.2) });
    });
  }
  return Buffer.from(await doc.save());
}

/**
 * The completed document: a verification line on every page and a signing
 * certificate page at the end.
 * info: { number, title, company, verifyUrl, verifyCode, completedAt, originalHash, signers: [{ name, designation, action, at, stamp }] }
 */
export async function sealPdf(bytes, info) {
  const doc = await load(bytes);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const grey = rgb(0.4, 0.42, 0.48);
  const ink = rgb(0.12, 0.13, 0.18);

  const footer = latin(`Electronically signed - ${info.number} - verify at ${info.verifyUrl} (code ${info.verifyCode})`);
  for (const page of doc.getPages()) {
    const box = page.getCropBox();
    const size = 5.5;
    const w = font.widthOfTextAtSize(footer, size);
    page.drawText(footer, { x: box.x + Math.max(8, (box.width - w) / 2), y: box.y + 6, size, font, color: grey });
  }

  // Certificate page (A4).
  const W = 595.28; const H = 841.89; const M = 48;
  let page = doc.addPage([W, H]);
  let y = H - M;
  const text = (t, { x = M, size = 9.5, f = font, color = ink } = {}) => { page.drawText(latin(t), { x, y, size, font: f, color }); };
  const wrap = (t, width, size, f = font) => {
    const words = latin(t).split(/\s+/); const out = []; let line = '';
    for (const wd of words) {
      const next = line ? `${line} ${wd}` : wd;
      if (f.widthOfTextAtSize(next, size) > width && line) { out.push(line); line = wd; } else line = next;
    }
    if (line) out.push(line);
    return out;
  };

  page.drawRectangle({ x: 0, y: H - 6, width: W, height: 6, color: rgb(0.16, 0.33, 0.66) });
  text('Signing certificate', { size: 18, f: bold });
  y -= 16; text(info.company || '', { size: 10, color: grey });

  const qr = await doc.embedPng(await QRCode.toBuffer(info.verifyUrl, { margin: 1, width: 300, errorCorrectionLevel: 'M' }));
  page.drawImage(qr, { x: W - M - 96, y: H - M - 92, width: 96, height: 96 });

  y -= 34;
  const facts = [
    ['Document', info.title],
    ['Number', info.number],
    ['Completed', `${when(info.completedAt)} (East Africa Time)`],
    ['Verification code', info.verifyCode],
    ['Verify online', info.verifyUrl],
  ];
  for (const [k, v] of facts) {
    text(k, { size: 8.5, color: grey });
    const lines = wrap(v, W - 2 * M - 230, 9.5);
    lines.forEach((l, i) => { page.drawText(l, { x: M + 110, y: y - i * 12, size: 9.5, font: bold, color: ink }); });
    y -= 12 * lines.length + 6;
  }

  y -= 10;
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: rgb(0.85, 0.86, 0.9) });
  y -= 20;
  text('Signatures and stamps', { size: 11, f: bold });
  y -= 18;
  const cols = [M, M + 150, M + 290, M + 380];
  ['Name', 'Designation', 'Action', 'Date and time'].forEach((h, i) => text(h, { x: cols[i], size: 8, f: bold, color: grey }));
  y -= 14;
  for (const s of info.signers || []) {
    if (y < M + 90) { page = doc.addPage([W, H]); y = H - M; }
    const action = s.action === 'SIGN_AND_STAMP' ? 'Signed and stamped' : s.action === 'STAMP' ? 'Stamped' : 'Signed';
    const cells = [s.name, s.designation || '-', s.stamp ? `${action} (${s.stamp})` : action, when(s.at)];
    const wrapped = cells.map((c, i) => wrap(c, (cols[i + 1] || W - M) - cols[i] - 8, 8.5));
    const rows = Math.max(...wrapped.map((l) => l.length));
    wrapped.forEach((ls, i) => ls.forEach((l, j) => page.drawText(l, { x: cols[i], y: y - j * 11, size: 8.5, font, color: ink })));
    y -= rows * 11 + 8;
  }

  y -= 14;
  if (y < M + 80) { page = doc.addPage([W, H]); y = H - M; }
  text('Fingerprint of the original upload (SHA-256)', { size: 8, f: bold, color: grey });
  y -= 12;
  text(info.originalHash, { size: 7.5, color: ink });
  y -= 22;
  for (const l of wrap('This document was signed electronically in FleetOps. Each signer confirmed their identity with their PIN or app password. Scan the QR code or open the link to see the signing record and to check that a copy has not been changed since it was completed.', W - 2 * M, 8)) {
    text(l, { size: 8, color: grey }); y -= 11;
  }

  doc.setTitle(latin(info.title));
  doc.setSubject(latin(`${info.number} - verification code ${info.verifyCode}`));
  doc.setProducer('FleetOps Document Centre');
  doc.setModificationDate(new Date(info.completedAt));
  return Buffer.from(await doc.save());
}
