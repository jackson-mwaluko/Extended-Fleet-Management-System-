/*
 * The document builder's engine: blocks + {{placeholders}} + a letterhead
 * → a PDF (pdfkit, Inter) and a Word file (docx).
 *
 * Blocks:
 *   { type: 'heading', text, level: 1|2, align }
 *   { type: 'paragraph', text, align: left|center|right|justify }
 *   { type: 'list', items: [text], ordered }
 *   { type: 'table', rows: [[text]], header: true }
 *   { type: 'signatures', signatories: [{ slot, lines: [text], stamp }] }
 *   { type: 'spacer', size: small|medium|large }
 *   { type: 'pageBreak' }
 *   { type: 'image', key, width: small|medium|large|full, align, caption }  (a picture uploaded to the document)
 *   { type: 'recipient', lines: [text] }  (the addressee block of a letter)
 * Text may use **bold**, *italic* and {{placeholders}}.
 *
 * A signatory's slot (1, 2, …) is the signer who signs there when the
 * document is sent for signature: the PDF reports where each slot's
 * signature (and stamp) box landed, so the boxes are placed for the sender.
 *
 * Letterheads: GENERATED (drawn here from the company's logo, address and
 * colours: CLASSIC, MODERN or MINIMAL) or UPLOADED (the company's own page,
 * drawn behind every page with pdf-lib; Word files fall back to GENERATED).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { PDFDocument as LibDocument } from 'pdf-lib';
import sharp from 'sharp';
import {
  AlignmentType, BorderStyle, Document, Footer, Header, ImageRun, Packer, PageBreak, PageNumber, Paragraph, ShadingType,
  Table, TableCell, TableRow, TextRun, WidthType,
} from 'docx';

export const BLOCK_TYPES = ['heading', 'paragraph', 'list', 'table', 'signatures', 'spacer', 'pageBreak', 'image', 'recipient'];
export const MARGINS = { NARROW: 42, NORMAL: 62, WIDE: 85 };
const WORD_MARGINS = { NARROW: 850, NORMAL: 1240, WIDE: 1700 };
const IMAGE_WIDTH = { small: 0.3, medium: 0.5, large: 0.75, full: 1 };
export const FIELD_TYPES = ['text', 'longText', 'date', 'number', 'employee'];
export const LETTERHEAD_STYLES = ['CLASSIC', 'MODERN', 'MINIMAL'];
const MAX_BLOCKS = 200;
const MAX_TEXT = 20000;

const A4 = { width: 595.28, height: 841.89 };
const SIDE = 62;
const MM = 72 / 25.4;
const TZ = 'Africa/Dar_es_Salaam';

const FONT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../assets/fonts');
const INTER = { regular: 'Inter-400-normal.woff', italic: 'Inter-400-italic.woff', semi: 'Inter-600-normal.woff', bold: 'Inter-700-normal.woff', heavy: 'Inter-800-normal.woff' };
const HELVETICA = { regular: 'Helvetica', italic: 'Helvetica-Oblique', semi: 'Helvetica-Bold', bold: 'Helvetica-Bold', heavy: 'Helvetica-Bold' };
function useFonts(doc) {
  try {
    for (const [name, file] of Object.entries(INTER)) doc.registerFont(`inter-${name}`, path.join(FONT_DIR, file));
    return Object.fromEntries(Object.keys(INTER).map((k) => [k, `inter-${k}`]));
  } catch {
    return HELVETICA;
  }
}

/* ── Placeholders ─────────────────────────────────────────────────────── */

/** The placeholders every document has, for the editor's "Insert" menu. */
export const BUILT_IN = [
  ['company.name', 'Company name'], ['company.address', 'Company address'], ['company.poBox', 'Company P.O. Box'],
  ['company.phone', 'Company phone'], ['company.email', 'Company email'], ['company.website', 'Company website'],
  ['company.tin', 'Company TIN'], ['company.vrn', 'Company VRN'],
  ['today', "Today's date"], ['document.reference', 'Reference number'], ['document.title', 'Document title'],
  ['sender.name', 'Your name'], ['sender.jobTitle', 'Your job title'], ['sender.email', 'Your email'],
];
export const EMPLOYEE_KEYS = [
  ['name', 'full name'], ['firstName', 'first name'], ['lastName', 'last name'], ['number', 'employee number'],
  ['position', 'position'], ['department', 'department'], ['startDate', 'start date'], ['email', 'work email'], ['phone', 'phone'],
];

export const longDate = (d) => new Date(d).toLocaleDateString('en-GB', { timeZone: TZ, day: 'numeric', month: 'long', year: 'numeric' });

/** Values for every placeholder of this document (pure). */
export function buildContext({ company, addressLines = [], sender, reference, title, fields = [], values = {}, employees = {}, now = new Date() }) {
  const ctx = {
    'company.name': company?.name || '',
    'company.address': addressLines.join(', '),
    'company.poBox': company?.poBox ? `P.O. Box ${company.poBox}` : '',
    'company.phone': company?.telephone || '',
    'company.email': company?.email || '',
    'company.website': company?.website || '',
    'company.tin': company?.tin || '',
    'company.vrn': company?.vrn || '',
    today: longDate(now),
    'document.reference': reference || '',
    'document.title': title || '',
    'sender.name': [sender?.firstName, sender?.lastName].filter(Boolean).join(' '),
    'sender.jobTitle': sender?.jobTitle || '',
    'sender.email': sender?.email || '',
  };
  for (const f of fields) {
    const v = values?.[f.key];
    if (f.type === 'employee') {
      const e = employees[v];
      for (const [k] of EMPLOYEE_KEYS) ctx[`${f.key}.${k}`] = e?.[k] || '';
    } else if (f.type === 'date') ctx[f.key] = v ? longDate(v) : '';
    else if (f.type === 'number') ctx[f.key] = v === '' || v == null ? '' : Number(v).toLocaleString('en-GB');
    else ctx[f.key] = v == null ? '' : String(v);
  }
  return ctx;
}

/** Text with its placeholders filled; an empty or unknown one shows as [label] (pure). */
export function fill(text, ctx, labels = {}) {
  return String(text ?? '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, key) => {
    const v = ctx[key];
    return v != null && v !== '' ? String(v) : `[${labels[key] || key}]`;
  });
}

/** **bold** and *italic* runs (pure). */
export function runs(text) {
  const out = [];
  const re = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*)/g;
  let last = 0;
  for (const m of String(text).matchAll(re)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    const t = m[0];
    out.push(t.startsWith('**') ? { text: t.slice(2, -2), bold: true } : { text: t.slice(1, -1), italic: true });
    last = m.index + t.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out.length ? out : [{ text: '' }];
}

/* ── Checking what people send ────────────────────────────────────────── */

const str = (v, max = 2000) => String(v ?? '').slice(0, max);
const ALIGNS = ['left', 'center', 'right', 'justify'];

/** Clean blocks, or throws with what is wrong (pure). */
export function cleanBlocks(blocks) {
  if (!Array.isArray(blocks)) throw Object.assign(new Error('The document has no content.'), { statusCode: 400 });
  if (blocks.length > MAX_BLOCKS) throw Object.assign(new Error(`At most ${MAX_BLOCKS} blocks.`), { statusCode: 400 });
  let total = 0;
  const out = blocks.map((b) => {
    const type = BLOCK_TYPES.includes(b?.type) ? b.type : 'paragraph';
    const align = ALIGNS.includes(b?.align) ? b.align : undefined;
    switch (type) {
      case 'heading': return { type, text: str(b.text, 300), level: b.level === 2 ? 2 : 1, align };
      case 'paragraph': return { type, text: str(b.text, 5000), align };
      case 'list': return { type, ordered: !!b.ordered, items: (Array.isArray(b.items) ? b.items : []).slice(0, 60).map((x) => str(x, 1000)) };
      case 'table': return { type, header: b.header !== false, rows: (Array.isArray(b.rows) ? b.rows : []).slice(0, 60).map((r) => (Array.isArray(r) ? r : []).slice(0, 8).map((c) => str(c, 500))) };
      case 'signatures': return { type, signatories: (Array.isArray(b.signatories) ? b.signatories : []).slice(0, 3).map((s) => ({
        slot: Math.min(20, Math.max(1, Math.trunc(Number(s?.slot) || 1))), stamp: !!s?.stamp,
        lines: (Array.isArray(s?.lines) ? s.lines : []).slice(0, 4).map((l) => str(l, 120)),
      })) };
      case 'spacer': return { type, size: ['small', 'medium', 'large'].includes(b.size) ? b.size : 'medium' };
      case 'image': return { type, key: str(b.key, 300), width: IMAGE_WIDTH[b.width] ? b.width : 'medium', align: ['left', 'center', 'right'].includes(b.align) ? b.align : 'center', caption: str(b.caption, 200) };
      case 'recipient': return { type, lines: (Array.isArray(b.lines) ? b.lines : []).slice(0, 8).map((l) => str(l, 160)) };
      default: return { type };
    }
  });
  for (const b of out) total += JSON.stringify(b).length;
  if (total > MAX_TEXT * 5) throw Object.assign(new Error('The document is too long.'), { statusCode: 400 });
  return out;
}

/** Clean field definitions (pure). Keys are letters, digits and _ ; 30 fields at most. */
export function cleanFields(fields) {
  const seen = new Set();
  return (Array.isArray(fields) ? fields : []).slice(0, 30).map((f) => {
    const key = String(f?.key || '').trim().replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1').slice(0, 40);
    if (!key || seen.has(key) || BUILT_IN.some(([k]) => k.split('.')[0] === key)) {
      throw Object.assign(new Error(`The field "${key || '(blank)'}" needs its own name.`), { statusCode: 400 });
    }
    seen.add(key);
    return { key, label: str(f.label || key, 80), type: FIELD_TYPES.includes(f.type) ? f.type : 'text', required: !!f.required };
  });
}

/** Labels for [missing] placeholders (pure). */
export function labelsFor(fields = []) {
  const out = Object.fromEntries(BUILT_IN);
  for (const f of fields) {
    if (f.type === 'employee') for (const [k, l] of EMPLOYEE_KEYS) out[`${f.key}.${k}`] = `${f.label} ${l}`;
    else out[f.key] = f.label;
  }
  return out;
}

/* ── Letterhead pieces ────────────────────────────────────────────────── */

const hex = (c, fallback) => {
  const s = String(c || '').trim().replace('#', '');
  return /^[0-9a-fA-F]{6}$/.test(s) ? `#${s}` : fallback;
};
const tint = (hexColour, amount) => {
  const n = parseInt(hexColour.slice(1), 16);
  const mix = (v) => Math.round(v + (255 - v) * amount);
  return `#${[n >> 16, (n >> 8) & 255, n & 255].map(mix).map((v) => v.toString(16).padStart(2, '0')).join('')}`;
};

/** The logo as PNG (whatever it was uploaded as) with its size, or null. */
export async function pngLogo(buffer) {
  if (!buffer?.length) return null;
  try {
    const { data, info } = await sharp(buffer).resize({ width: 600, height: 300, fit: 'inside', withoutEnlargement: true }).png().toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  } catch {
    return null;
  }
}

/** Space the letterhead takes on the first and later pages (points). */
function frame(lh) {
  if (lh?.kind === 'UPLOADED') {
    const top = Math.max(15, Math.min(120, lh.topMargin || 40)) * MM;
    const bottom = Math.max(10, Math.min(80, lh.bottomMargin || 30)) * MM;
    return { first: top, later: top, bottom };
  }
  const style = lh?.style || 'CLASSIC';
  return { first: style === 'MODERN' ? 132 : style === 'MINIMAL' ? 128 : 122, later: 70, bottom: 64 };
}

function drawGeneratedHeader(doc, F, { lh, company, addressLines, contactLine, logo, reference, first }) {
  const primary = hex(lh?.primaryColour || company?.brandPrimary, '#0A3AA9');
  const accent = hex(lh?.accentColour || company?.brandSecondary, '#CC9006');
  const W = A4.width;
  const style = lh?.style || 'CLASSIC';
  const showLogo = lh?.showLogo !== false && logo;
  const showAddress = lh?.showAddress !== false;
  if (!first) {
    doc.font(F.semi).fontSize(8.5).fillColor(primary).text(company?.name || '', SIDE, 30, { width: W / 2, lineBreak: false });
    if (reference) doc.font(F.regular).fontSize(8).fillColor('#667085').text(reference, W / 2, 30, { width: W / 2 - SIDE, align: 'right', lineBreak: false });
    doc.moveTo(SIDE, 46).lineTo(W - SIDE, 46).lineWidth(0.6).strokeColor(tint(primary, 0.6)).stroke();
    return;
  }
  const fit = (maxW, maxH) => { const s = Math.min(maxW / logo.width, maxH / logo.height); return { w: logo.width * s, h: logo.height * s }; };
  if (style === 'MODERN') {
    doc.rect(0, 0, W, 96).fill(primary);
    doc.rect(0, 96, W, 5).fill(accent);
    let x = SIDE;
    if (showLogo) {
      const { w, h } = fit(110, 54);
      doc.roundedRect(SIDE - 6, 48 - h / 2 - 6, w + 12, h + 12, 6).fill('#ffffff');
      doc.image(logo.data, SIDE, 48 - h / 2, { width: w, height: h });
      x = SIDE + w + 22;
    }
    doc.font(F.heavy).fontSize(17).fillColor('#ffffff').text(company?.name || '', x, 30, { width: W - x - SIDE, lineBreak: false });
    if (showAddress) {
      const phone = addressLines.filter((l) => /^tel/i.test(l));
      const place = addressLines.filter((l) => !/^tel/i.test(l));
      doc.font(F.regular).fontSize(8).fillColor(tint(primary, 0.8))
        .text([place.join('  ·  '), [...phone, contactLine].filter(Boolean).join('  ·  ')].filter(Boolean).join('\n'), x, 54, { width: W - x - SIDE, lineGap: 1.5 });
    }
    return;
  }
  if (style === 'MINIMAL') {
    let y = 30;
    if (showLogo) {
      const { w, h } = fit(120, 46);
      doc.image(logo.data, (W - w) / 2, y, { width: w, height: h });
      y += h + 8;
    }
    doc.font(F.bold).fontSize(12).fillColor('#101828').text((company?.name || '').toUpperCase(), SIDE, y, { width: W - 2 * SIDE, align: 'center', characterSpacing: 1.5, lineBreak: false });
    y += 17;
    if (showAddress) doc.font(F.regular).fontSize(7.5).fillColor('#667085').text([addressLines.join('  ·  '), contactLine].filter(Boolean).join('  ·  '), SIDE, y, { width: W - 2 * SIDE, align: 'center' });
    doc.moveTo(W / 2 - 40, 116).lineTo(W / 2 + 40, 116).lineWidth(1).strokeColor(accent).stroke();
    return;
  }
  // CLASSIC: logo left, name and address right, a coloured rule.
  let nameX = SIDE;
  if (showLogo) {
    const { w, h } = fit(150, 62);
    doc.image(logo.data, SIDE, 30 + (62 - h) / 2, { width: w, height: h });
    nameX = SIDE + w + 16;
  }
  const right = W - SIDE;
  doc.font(F.heavy).fontSize(15).fillColor(primary).text(company?.name || '', nameX, 32, { width: right - nameX, align: 'right', lineBreak: false });
  if (showAddress) {
    doc.font(F.regular).fontSize(7.8).fillColor('#475467')
      .text([...addressLines, contactLine].filter(Boolean).join('\n'), nameX, 52, { width: right - nameX, align: 'right', lineGap: 1 });
  }
  doc.rect(SIDE, 104, W - 2 * SIDE, 2.2).fill(primary);
  doc.rect(SIDE, 106.2, (W - 2 * SIDE) * 0.28, 2.2).fill(accent);
}

function drawGeneratedFooter(doc, F, { lh, company, n, total }) {
  const primary = hex(lh?.primaryColour || company?.brandPrimary, '#0A3AA9');
  const W = A4.width;
  const y = A4.height - 44;
  doc.moveTo(SIDE, y).lineTo(W - SIDE, y).lineWidth(0.5).strokeColor(tint(primary, 0.65)).stroke();
  const text = lh?.footerText || [company?.name, company?.tin ? `TIN ${company.tin}` : null, company?.vrn ? `VRN ${company.vrn}` : null].filter(Boolean).join('  ·  ');
  doc.font(F.regular).fontSize(7.2).fillColor('#667085').text(text, SIDE, y + 7, { width: W - 2 * SIDE - 60, lineBreak: false, ellipsis: true });
  doc.text(`Page ${n} of ${total}`, W - SIDE - 60, y + 7, { width: 60, align: 'right', lineBreak: false });
}

/* ── PDF ──────────────────────────────────────────────────────────────── */

/**
 * Renders the document. input: { blocks, ctx, labels, letterhead, company, addressLines, contactLine, logo, background, title, reference }
 * background: the UPLOADED letterhead's PDF bytes. Returns { pdf, slots }.
 */
export async function renderPdf(input) {
  const { blocks, ctx, labels = {}, letterhead: lh, company, addressLines = [], contactLine = '', logo, background, title, reference, images = {}, margin = 'NORMAL' } = input;
  const side = MARGINS[margin] || SIDE;
  const space = frame(lh);
  const primary = hex(lh?.primaryColour || company?.brandPrimary, '#0A3AA9');
  const slots = [];

  const content = await new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', bufferPages: true, margins: { top: space.first, bottom: space.bottom, left: side, right: side }, info: { Title: title || '', Author: company?.name || '', Subject: reference || '' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const F = useFonts(doc);
    const W = A4.width - 2 * side;
    const bottom = () => A4.height - space.bottom;
    doc.on('pageAdded', () => { doc.page.margins.top = space.later; doc.y = space.later; });
    const ensure = (h) => { if (doc.y + h > bottom()) doc.addPage(); };
    const page = () => doc.bufferedPageRange().start + doc.bufferedPageRange().count;

    const write = (text, { size = 10.5, align: alignIn = 'left', x = side, width = W, color = '#101828', base = 'regular', gap = 4 } = {}) => {
      let align = alignIn;
      const parts = runs(fill(text, ctx, labels));
      // pdfkit drops a run's leading space: carry it to the end of the run before.
      for (let i = 1; i < parts.length; i += 1) {
        const lead = parts[i].text.match(/^\s+/);
        if (lead) { parts[i - 1].text += lead[0]; parts[i].text = parts[i].text.slice(lead[0].length); }
      }
      // pdfkit justifies the last line of every run: mixed bold/italic text is set left instead.
      if (align === 'justify' && parts.length > 1) align = 'left';
      doc.fillColor(color).fontSize(size);
      parts.forEach((p, i) => {
        doc.font(p.bold ? F.bold : p.italic ? F.italic : F[base]);
        const opts = { continued: i < parts.length - 1, align, width, lineGap: 2.2 };
        if (i === 0) doc.text(p.text, x, doc.y, opts); else doc.text(p.text, opts);
      });
      doc.moveDown(gap / 10.5);
    };

    doc.x = side;
    for (const b of blocks) {
      switch (b.type) {
        case 'heading':
          ensure(40);
          doc.moveDown(0.3);
          write(b.text, { size: b.level === 2 ? 11.5 : 14, base: 'bold', align: b.align || 'left', color: b.level === 2 ? '#101828' : primary, gap: 6 });
          break;
        case 'paragraph':
          if (!String(b.text || '').trim()) { doc.moveDown(0.6); break; }
          ensure(16);
          write(b.text, { align: b.align || 'left', gap: 7 });
          break;
        case 'list':
          b.items.forEach((item, i) => {
            ensure(16);
            const y = doc.y;
            doc.font(F.regular).fontSize(10.5).fillColor('#101828').text(b.ordered ? `${i + 1}.` : '•', side + 6, y, { width: 18, lineBreak: false });
            doc.y = y;
            write(item, { x: side + 24, width: W - 24, gap: 3 });
          });
          doc.moveDown(0.3);
          break;
        case 'table': {
          const rows = b.rows.filter((r) => r.length);
          if (!rows.length) break;
          const cols = Math.max(...rows.map((r) => r.length));
          const cw = W / cols;
          rows.forEach((r, ri) => {
            const head = b.header && ri === 0;
            const cells = Array.from({ length: cols }, (_, ci) => fill(r[ci] ?? '', ctx, labels).replace(/\*\*|\*/g, ''));
            doc.font(head ? F.bold : F.regular).fontSize(9.5);
            const h = Math.max(...cells.map((c) => doc.heightOfString(c, { width: cw - 12, lineGap: 1.5 }))) + 10;
            ensure(h);
            const y = doc.y;
            if (head) doc.rect(side, y, W, h).fill(tint(primary, 0.88));
            cells.forEach((c, ci) => {
              doc.rect(side + ci * cw, y, cw, h).lineWidth(0.5).strokeColor('#d0d5dd').stroke();
              doc.font(head ? F.bold : F.regular).fontSize(9.5).fillColor('#101828').text(c, side + ci * cw + 6, y + 5, { width: cw - 12, lineGap: 1.5 });
            });
            doc.y = y + h;
          });
          doc.x = side;
          doc.moveDown(0.8);
          break;
        }
        case 'signatures': {
          const list = b.signatories.length ? b.signatories : [{ slot: 1, lines: [] }];
          const lineCount = Math.max(...list.map((s) => s.lines.length));
          const need = 64 + lineCount * 13 + 14;
          ensure(need);
          doc.moveDown(0.6);
          const top = doc.y;
          const gapX = 22;
          const cw = (W - gapX * (list.length - 1)) / list.length;
          const pg = page();
          list.forEach((s, i) => {
            const x = side + i * (cw + gapX);
            const sigW = Math.min(cw, 190);
            slots.push({ slot: s.slot, kind: 'SIGNATURE', page: pg, x, y: top, width: sigW, height: 52 });
            if (s.stamp) {
              const sw = Math.min(96, cw * 0.55);
              slots.push({ slot: s.slot, kind: 'STAMP', page: pg, x: x + cw - sw, y: top - 10, width: sw, height: 74 });
            }
            doc.moveTo(x, top + 56).lineTo(x + Math.min(cw, 200), top + 56).lineWidth(0.7).strokeColor('#98a2b3').stroke();
            s.lines.forEach((l, li) => {
              doc.font(li === 0 ? F.semi : F.regular).fontSize(9.5).fillColor(li === 0 ? '#101828' : '#475467')
                .text(fill(l, ctx, labels).replace(/\*\*|\*/g, ''), x, top + 62 + li * 13, { width: cw, lineBreak: false, ellipsis: true });
            });
          });
          doc.x = side;
          doc.y = top + need - 4;
          break;
        }
        case 'spacer':
          doc.moveDown(b.size === 'small' ? 0.6 : b.size === 'large' ? 3 : 1.5);
          break;
        case 'pageBreak':
          doc.addPage();
          break;
        case 'recipient': {
          const lines = b.lines.filter((l) => String(l).trim());
          if (!lines.length) break;
          ensure(lines.length * 14 + 10);
          lines.forEach((l, i) => write(l, { base: i === 0 ? 'semi' : 'regular', gap: 0.5 }));
          doc.moveDown(0.8);
          break;
        }
        case 'image': {
          const img = images[b.key];
          if (!img) break;
          const w = Math.min(W * (IMAGE_WIDTH[b.width] || 0.5), img.width);
          const h = (img.height / img.width) * w;
          const maxH = bottom() - space.later - 30;
          const scale = h > maxH ? maxH / h : 1;
          const dw = w * scale;
          const dh = h * scale;
          ensure(dh + (b.caption ? 18 : 6));
          const x = b.align === 'left' ? side : b.align === 'right' ? side + W - dw : side + (W - dw) / 2;
          doc.image(img.data, x, doc.y, { width: dw, height: dh });
          doc.y += dh + 4;
          if (b.caption) write(b.caption, { size: 8.5, color: '#667085', align: b.align === 'left' ? 'left' : b.align === 'right' ? 'right' : 'center', gap: 4 });
          doc.x = side;
          doc.moveDown(0.5);
          break;
        }
        default:
      }
    }

    // Letterhead (GENERATED) on every page, and page numbers.
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      const keepBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      if (lh?.kind !== 'UPLOADED') {
        drawGeneratedHeader(doc, F, { lh, company, addressLines, contactLine, logo, reference, first: i === range.start });
        drawGeneratedFooter(doc, F, { lh, company, n: i - range.start + 1, total: range.count });
      } else if (range.count > 1) {
        doc.font(F.regular).fontSize(7.5).fillColor('#667085').text(`Page ${i - range.start + 1} of ${range.count}`, SIDE, A4.height - space.bottom + 8, { width: A4.width - 2 * SIDE, align: 'right', lineBreak: false });
      }
      doc.page.margins.bottom = keepBottom;
    }
    doc.end();
  });

  const fractions = slots.map((s) => ({ ...s, x: s.x / A4.width, y: Math.max(0, s.y / A4.height), width: s.width / A4.width, height: s.height / A4.height }));
  if (lh?.kind !== 'UPLOADED' || !background) return { pdf: content, slots: fractions };
  return { pdf: await onBackground(content, background), slots: fractions };
}

/** Each content page drawn over the letterhead page (page 2 of the letterhead for later pages, when it has one). */
export async function onBackground(contentBytes, backgroundBytes) {
  const out = await LibDocument.create();
  const [content, bg] = await Promise.all([LibDocument.load(contentBytes), LibDocument.load(backgroundBytes)]);
  const bgPages = await out.embedPages(bg.getPages().slice(0, 2));
  const pages = await out.embedPages(content.getPages());
  pages.forEach((p, i) => {
    const page = out.addPage([A4.width, A4.height]);
    const back = bgPages[i === 0 ? 0 : bgPages.length - 1];
    page.drawPage(back, { x: 0, y: 0, width: A4.width, height: A4.height });
    page.drawPage(p, { x: 0, y: 0 });
  });
  out.setTitle(content.getTitle() || '');
  out.setProducer('FleetOps E-Office');
  return Buffer.from(await out.save());
}

/* ── Word ─────────────────────────────────────────────────────────────── */

const W_ALIGN = { left: AlignmentType.LEFT, center: AlignmentType.CENTER, right: AlignmentType.RIGHT, justify: AlignmentType.JUSTIFIED };
const wordRuns = (text, ctx, labels, extra = {}) => runs(fill(text, ctx, labels)).map((r) => new TextRun({ text: r.text, bold: r.bold || extra.bold, italics: r.italic, size: extra.size || 21, color: extra.color, font: 'Calibri' }));
const plain = (text, opts = {}) => new TextRun({ text, font: 'Calibri', size: 21, ...opts });
const NONE = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
const NO_BORDERS = { top: NONE, bottom: NONE, left: NONE, right: NONE, insideHorizontal: NONE, insideVertical: NONE };

/** The document as Word, with a GENERATED-style letterhead in its first-page header. */
export async function renderDocx({ blocks, ctx, labels = {}, letterhead: lh, company, addressLines = [], contactLine = '', logo, reference, title, images = {}, margin = 'NORMAL' }) {
  const primary = hex(lh?.primaryColour || company?.brandPrimary, '#0A3AA9').slice(1);
  const children = [];
  for (const b of blocks) {
    switch (b.type) {
      case 'heading':
        children.push(new Paragraph({ alignment: W_ALIGN[b.align] || AlignmentType.LEFT, spacing: { before: 160, after: 100 }, children: wordRuns(b.text, ctx, labels, { bold: true, size: b.level === 2 ? 23 : 28, color: b.level === 2 ? undefined : primary }) }));
        break;
      case 'paragraph':
        children.push(new Paragraph({ alignment: W_ALIGN[b.align] || AlignmentType.LEFT, spacing: { after: 140, line: 300 }, children: wordRuns(b.text, ctx, labels) }));
        break;
      case 'list':
        b.items.forEach((item, i) => children.push(new Paragraph({ indent: { left: 420, hanging: 280 }, spacing: { after: 60 }, children: [plain(`${b.ordered ? `${i + 1}.` : '•'}\t`), ...wordRuns(item, ctx, labels)] })));
        break;
      case 'table': {
        const rows = b.rows.filter((r) => r.length);
        if (!rows.length) break;
        const cols = Math.max(...rows.map((r) => r.length));
        children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: rows.map((r, ri) => new TableRow({ children: Array.from({ length: cols }, (_, ci) => new TableCell({
          shading: b.header && ri === 0 ? { type: ShadingType.CLEAR, fill: 'E8EEFB', color: 'auto' } : undefined,
          margins: { top: 60, bottom: 60, left: 90, right: 90 },
          children: [new Paragraph({ children: wordRuns(r[ci] ?? '', ctx, labels, { bold: b.header && ri === 0, size: 19 }) })],
        })) })) }));
        children.push(new Paragraph({ children: [] }));
        break;
      }
      case 'signatures': {
        const list = b.signatories.length ? b.signatories : [{ slot: 1, lines: [] }];
        children.push(new Paragraph({ spacing: { before: 240 }, children: [] }));
        children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, borders: NO_BORDERS, rows: [new TableRow({ children: list.map((s) => new TableCell({
          borders: NO_BORDERS,
          children: [
            new Paragraph({ spacing: { before: 720 }, children: [plain('______________________________', { color: '98A2B3' })] }),
            ...s.lines.map((l, li) => new Paragraph({ children: wordRuns(l, ctx, labels, { bold: li === 0, size: 19 }) })),
          ],
        })) })] }));
        break;
      }
      case 'spacer':
        children.push(new Paragraph({ spacing: { after: b.size === 'small' ? 120 : b.size === 'large' ? 720 : 360 }, children: [] }));
        break;
      case 'pageBreak':
        children.push(new Paragraph({ children: [new PageBreak()] }));
        break;
      case 'recipient':
        b.lines.filter((l) => String(l).trim()).forEach((l, i) => children.push(new Paragraph({ spacing: { after: 20 }, children: wordRuns(l, ctx, labels, { bold: i === 0 }) })));
        children.push(new Paragraph({ children: [] }));
        break;
      case 'image': {
        const img = images[b.key];
        if (!img) break;
        const w = Math.round(Math.min(600 * (IMAGE_WIDTH[b.width] || 0.5), img.width));
        children.push(new Paragraph({ alignment: W_ALIGN[b.align] || AlignmentType.CENTER, children: [new ImageRun({ type: 'png', data: img.data, transformation: { width: w, height: Math.round((img.height / img.width) * w) } })] }));
        if (b.caption) children.push(new Paragraph({ alignment: W_ALIGN[b.align] || AlignmentType.CENTER, children: [plain(b.caption, { size: 16, color: '667085' })] }));
        break;
      }
      default:
    }
  }

  const logoRun = lh?.showLogo !== false && logo ? (() => {
    const s = Math.min(150 / logo.width, 60 / logo.height, 1);
    return new ImageRun({ type: 'png', data: logo.data, transformation: { width: Math.round(logo.width * s), height: Math.round(logo.height * s) } });
  })() : null;
  const firstHeader = new Header({ children: [
    new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, borders: NO_BORDERS, rows: [new TableRow({ children: [
      new TableCell({ borders: NO_BORDERS, width: { size: 40, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: logoRun ? [logoRun] : [] })] }),
      new TableCell({ borders: NO_BORDERS, width: { size: 60, type: WidthType.PERCENTAGE }, children: [
        new Paragraph({ alignment: AlignmentType.RIGHT, children: [plain(company?.name || '', { bold: true, size: 30, color: primary })] }),
        ...(lh?.showAddress === false ? [] : [...addressLines, contactLine].filter(Boolean).map((l) => new Paragraph({ alignment: AlignmentType.RIGHT, children: [plain(l, { size: 16, color: '475467' })] }))),
      ] }),
    ] })] }),
    new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 14, color: primary, space: 4 } }, children: [] }),
  ] });
  const laterHeader = new Header({ children: [new Paragraph({ children: [plain(company?.name || '', { size: 16, bold: true, color: primary }), plain(reference ? `    ${reference}` : '', { size: 16, color: '667085' })] })] });
  const footerText = lh?.footerText || [company?.name, company?.tin ? `TIN ${company.tin}` : null].filter(Boolean).join('  ·  ');
  const footer = new Footer({ children: [new Paragraph({ border: { top: { style: BorderStyle.SINGLE, size: 4, color: 'D0D5DD', space: 4 } }, children: [
    plain(footerText, { size: 15, color: '667085' }), plain('\tPage ', { size: 15, color: '667085' }), new TextRun({ children: [PageNumber.CURRENT], size: 15, color: '667085', font: 'Calibri' }),
  ] })] });

  const doc = new Document({
    title: title || '', creator: company?.name || 'FleetOps', description: reference || '',
    sections: [{
      properties: { titlePage: true, page: { margin: { top: 1300, bottom: 1100, left: WORD_MARGINS[margin] || 1240, right: WORD_MARGINS[margin] || 1240, header: 500, footer: 450 } } },
      headers: { first: firstHeader, default: laterHeader },
      footers: { first: footer, default: footer },
      children,
    }],
  });
  return Packer.toBuffer(doc);
}
