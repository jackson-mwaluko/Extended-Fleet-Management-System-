/*
 * The incident report as a PDF (pdfkit) and a Word document (docx), laid out
 * as the company's incident report form (incidentReport.service.js reportForm):
 *
 *   page 1 — INCIDENT NUMBER, category ticks, date / route / time / customer /
 *            truck / location / driver / status, type of event, actual and
 *            potential consequence, description, injuries, damages, cost,
 *            scene photographs;
 *   page 2 — preliminary and underlying causes, third party, immediate
 *            remedial actions, incident measures, recommendations, further
 *            investigation, contact, prepared by and reviewed by.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import {
  AlignmentType, BorderStyle, Document, Footer, ImageRun, Packer, PageBreak, PageNumber, Paragraph, ShadingType,
  Table, TableCell, TableLayoutType, TableRow, TextRun, UnderlineType, VerticalAlign, WidthType,
} from 'docx';

const INK = '#000000';
const RED = '#c00000';
const ORANGE = '#ed7d31';
const NAVY = '#0b1f4b';
const MUTED = '#555555';

/** Text split into paragraphs and "- " bullet points (pure). */
export function textBlocks(text) {
  const out = [];
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    if (!line) { out.push({ gap: true }); continue; }
    const b = line.match(/^[-•*]\s+(.*)$/);
    out.push(b ? { bullet: b[1] } : { text: line });
  }
  return out;
}

// The PDF's built-in fonts (WinAnsi) have no arrows: write them as text.
const pdfSafe = (v) => String(v ?? '').replace(/→/g, 'to').replace(/←/g, 'from').replace(/[←-⇿]/g, '-');

/* ── PDF ─────────────────────────────────────────────────────────────────── */

const LINE_COLOR = '#3f3f46';
const LABEL_FILL = '#f1f3f7';
const LEVEL_FILL = { Minor: '#dcfce7', Moderate: '#fef3c7', High: '#fed7aa', Major: '#fecaca', Extreme: '#fca5a5' };
const CHECK_FILL = '#e0e7ff';
const dash = (v) => (String(v ?? '').trim() ? String(v) : '—');

// Inter, the web app's typeface (SIL Open Font License, assets/fonts/Inter-LICENSE.txt).
const FONT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../assets/fonts');
const INTER = { regular: 'Inter-400-normal.woff', italic: 'Inter-400-italic.woff', semi: 'Inter-600-normal.woff', bold: 'Inter-700-normal.woff', heavy: 'Inter-800-normal.woff' };
const HELVETICA = { regular: 'Helvetica', italic: 'Helvetica-Oblique', semi: 'Helvetica-Bold', bold: 'Helvetica-Bold', heavy: 'Helvetica-Bold' };
/** Register Inter on a document; Helvetica when the font files are missing. */
function useFonts(doc) {
  try {
    for (const [name, file] of Object.entries(INTER)) doc.registerFont(`inter-${name}`, path.join(FONT_DIR, file));
    return Object.fromEntries(Object.keys(INTER).map((k) => [k, `inter-${k}`]));
  } catch {
    return HELVETICA;
  }
}

export function incidentPdf(form, photos = []) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: { Title: `${form.number} ${pdfSafe(form.title)}`, Author: form.company, Subject: 'Incident report' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const F = useFonts(doc);
    const L = 40;
    const W = doc.page.width - 80;
    const TOP = 40;
    const bottom = () => doc.page.height - 52;

    const box = (x, y, w, h, fill) => {
      if (fill) doc.rect(x, y, w, h).fill(fill);
      doc.rect(x, y, w, h).lineWidth(0.6).strokeColor(LINE_COLOR).stroke();
    };
    const tick = (x, y, on, size = 9) => {
      if (on) doc.rect(x, y, size, size).fill(NAVY);
      doc.rect(x, y, size, size).lineWidth(0.7).strokeColor(on ? NAVY : LINE_COLOR).stroke();
      if (on) doc.moveTo(x + 2, y + size / 2).lineTo(x + size * 0.42, y + size - 2.2).lineTo(x + size - 1.8, y + 2).lineWidth(1.3).strokeColor('#ffffff').stroke();
    };
    const textH = (t, w, size = 9.5, font = F.regular) => doc.font(font).fontSize(size).heightOfString(pdfSafe(t) || ' ', { width: w, lineGap: 1 });
    const richHeight = (t, w) => textBlocks(pdfSafe(dash(t))).reduce((h, b) => h + (b.gap ? 4 : textH(b.bullet ?? b.text, b.bullet ? w - 12 : w) + 2.5), 0);
    const rich = (t, x, y, w) => {
      let yy = y;
      for (const b of textBlocks(pdfSafe(dash(t)))) {
        if (b.gap) { yy += 4; continue; }
        doc.fillColor(INK).font(F.regular).fontSize(9.5);
        if (b.bullet) {
          doc.circle(x + 3, yy + 4.6, 1.6).fill(NAVY);
          doc.fillColor(INK).text(b.bullet, x + 12, yy, { width: w - 12, lineGap: 1 });
          yy += textH(b.bullet, w - 12) + 2.5;
        } else {
          doc.text(b.text, x, yy, { width: w, lineGap: 1 });
          yy += textH(b.text, w) + 2.5;
        }
      }
      return yy - y;
    };
    const newPage = () => { doc.addPage(); doc.y = TOP; return TOP; };

    /* Header: logo and company, document box, INCIDENT NUMBER. */
    const headerH = 58;
    let tx = L;
    if (form.logo) {
      try { doc.image(form.logo.data, L, TOP, { fit: [110, headerH - 6], valign: 'center' }); tx = L + 120; } catch { /* no logo */ }
    }
    const tw = W - 212 - (tx - L);
    doc.fillColor(NAVY).font(F.heavy).fontSize(14).text(form.company, tx, TOP + 2, { width: tw });
    doc.fillColor(MUTED).font(F.regular).fontSize(8).text('SHEQ · Safety, Health, Environment & Quality', tx, doc.y + 1, { width: tw });
    doc.fillColor(INK).font(F.heavy).fontSize(17).text('INCIDENT REPORT', tx, doc.y + 5, { width: tw, characterSpacing: 0.4 });
    const textBottom = doc.y;
    // Document box.
    const dx = L + W - 200;
    const docRows = [['Incident No.', form.number], ['Case No.', form.caseNumber], ['Date issued', form.preparedAt], ['Status', form.furtherInvestigation ? 'Under investigation' : 'Issued']];
    docRows.forEach(([k, v], i) => {
      const yy = TOP + i * 14.5;
      box(dx, yy, 76, 14.5, LABEL_FILL);
      box(dx + 76, yy, 124, 14.5);
      doc.fillColor(MUTED).font(F.bold).fontSize(7.5).text(k.toUpperCase(), dx + 5, yy + 4.2, { width: 70, lineBreak: false });
      doc.fillColor(INK).font(F.bold).fontSize(8.5).text(pdfSafe(dash(v)), dx + 81, yy + 3.6, { width: 118, lineBreak: false, ellipsis: true });
    });
    // The header is as tall as its tallest part: the text, the logo or the document box.
    let y = Math.max(TOP + headerH, textBottom + 4, TOP + 4 * 14.5 + 4);
    doc.rect(L, y, W, 2.2).fill(NAVY);
    y += 10;
    doc.fillColor(RED).font(F.bold).fontSize(11).text('INCIDENT NUMBER:', L, y, { underline: true, continued: true })
      .fillColor(INK).text(`  ${form.number}`, { underline: false, continued: true })
      .fillColor(MUTED).font(F.regular).fontSize(9.5).text(`   ${pdfSafe(form.title)}`, { width: W });
    y = doc.y + 6;

    /* Incident category. */
    const firstW = 74;
    doc.font(F.bold).fontSize(8.5);
    const need = form.categories.map((cat) => Math.max(...cat.label.split(/\s+/).map((w) => doc.widthOfString(w))) + 10);
    const spare = (W - firstW - need.reduce((a, b) => a + b, 0)) / form.categories.length;
    const widths = need.map((n) => n + Math.max(spare, 0));
    const catH = 30;
    box(L, y, firstW, catH + 18, LABEL_FILL);
    doc.fillColor(INK).font(F.bold).fontSize(9.5).text('Incident category', L + 6, y + 14, { width: firstW - 12 });
    form.categories.forEach((cat, i) => {
      const catW = widths[i];
      const x = L + firstW + widths.slice(0, i).reduce((a, b) => a + b, 0);
      box(x, y, catW, catH, cat.on ? CHECK_FILL : null);
      doc.fillColor(INK).font(F.bold).fontSize(8.5).text(cat.label, x + 4, y + 6, { width: catW - 6, align: 'center' });
      box(x, y + catH, catW, 18, cat.on ? CHECK_FILL : null);
      tick(x + catW / 2 - 4.5, y + catH + 4.5, cat.on);
    });
    y += catH + 18;

    /* Facts in two columns, labels shaded. */
    const half = W / 2;
    const factLabelW = 78;
    for (let i = 0; i < form.facts.length; i += 2) {
      const pair = [form.facts[i], form.facts[i + 1]];
      const h = Math.max(...pair.map(([, v]) => textH(dash(v), half - factLabelW - 10))) + 9;
      pair.forEach(([k, v], j) => {
        const x = L + j * half;
        box(x, y, factLabelW, h, LABEL_FILL);
        box(x + factLabelW, y, half - factLabelW, h);
        doc.fillColor('#334155').font(F.semi).fontSize(8).text(k, x + 6, y + 5.5, { width: factLabelW - 10, characterSpacing: 0.3 });
        doc.font(F.regular).fontSize(9.5).text(pdfSafe(dash(v)), x + factLabelW + 6, y + 4.5, { width: half - factLabelW - 10 });
      });
      y += h;
    }
    const evH = textH(dash(form.eventType), W - factLabelW * 2 - 10) + 9;
    box(L, y, factLabelW * 2, evH, LABEL_FILL);
    box(L + factLabelW * 2, y, W - factLabelW * 2, evH);
    doc.fillColor('#334155').font(F.semi).fontSize(8).text('TYPE OF EVENT', L + 6, y + 5.5, { characterSpacing: 0.3 });
    doc.font(F.bold).fontSize(9.5).text(pdfSafe(dash(form.eventType)), L + factLabelW * 2 + 6, y + 4.5, { width: W - factLabelW * 2 - 12 });
    y += evH;

    /* Consequence: Actual and Potential, the chosen level coloured. */
    const labelW = factLabelW * 2;
    const kindW = 64;
    const levelW = (W - labelW - kindW) / 5;
    box(L, y, labelW, 40, LABEL_FILL);
    doc.fillColor(INK).font(F.bold).fontSize(9.5).text('Consequence', L + 6, y + 15);
    form.consequence.forEach((row, ri) => {
      const ry = y + ri * 20;
      box(L + labelW, ry, kindW, 20, ORANGE);
      doc.fillColor('#ffffff').font(F.bold).fontSize(9).text(row.label, L + labelW + 6, ry + 6);
      row.levels.forEach((lv, li) => {
        const x = L + labelW + kindW + li * levelW;
        box(x, ry, levelW, 20, lv.on ? LEVEL_FILL[lv.label] : null);
        doc.fillColor(INK).font(lv.on ? F.bold : F.regular).fontSize(8).text(lv.label, x + 5, ry + 6.5, { lineBreak: false });
        tick(x + levelW - 13, ry + 5.5, lv.on, 8.5);
      });
    });
    y += 40;

    /* Description, injuries, damages, cost. */
    const keyW = labelW;
    doc.y = y;
    for (const [k, v] of form.rows) {
      const h = Math.max(richHeight(v, W - keyW - 12), textH(k, keyW - 12, 9.5, F.bold)) + 11;
      if (doc.y + h > bottom()) newPage();
      y = doc.y;
      box(L, y, keyW, h, LABEL_FILL);
      box(L + keyW, y, W - keyW, h);
      doc.fillColor(INK).font(F.bold).fontSize(9.5).text(k, L + 6, y + 6, { width: keyW - 12 });
      rich(v, L + keyW + 6, y + 6, W - keyW - 12);
      doc.y = y + h;
    }

    /* Scene photographs, evenly cropped and numbered. */
    if (photos.length) {
      if (doc.y + 150 > bottom()) newPage();
      y = doc.y + 8;
      box(L, y, W, 20, NAVY);
      doc.fillColor('#ffffff').font(F.bold).fontSize(10).text('SCENE PHOTOGRAPHS / DIAGRAMS', L, y + 6, { width: W, align: 'center', characterSpacing: 0.6 });
      y += 20;
      const per = photos.length <= 2 || photos.length === 4 ? 2 : 3;
      const gap = 5;
      const cw = (W - gap * (per + 1)) / per;
      const rows = Math.ceil(photos.length / per);
      const ideal = per === 2 ? cw * 0.68 : cw * 0.72;
      // Shrink the photos (to no less than 60% of their size) to keep them on this page.
      const CAPTION = 20; // the line under the photos
      const room = bottom() - y - gap * (rows + 1) - CAPTION;
      const ch = rows * ideal <= room ? ideal : Math.max(ideal * 0.6, room / rows);
      let rowTop = y + gap;
      let frameTop = y;
      photos.forEach((p, i) => {
        if (i % per === 0 && i > 0) rowTop += ch + gap;
        if (i % per === 0 && rowTop + ch + gap + CAPTION > bottom() + 0.5) {
          doc.rect(L, frameTop, W, rowTop - frameTop).lineWidth(0.6).strokeColor(LINE_COLOR).stroke();
          rowTop = newPage() + gap;
          frameTop = TOP;
        }
        const x = L + gap + (i % per) * (cw + gap);
        doc.save();
        doc.roundedRect(x, rowTop, cw, ch, 3).clip();
        doc.rect(x, rowTop, cw, ch).fill('#e5e7eb');
        try { doc.image(p.data, x, rowTop, { cover: [cw, ch], align: 'center', valign: 'center' }); } catch { /* unreadable: leave the frame */ }
        doc.restore();
        doc.roundedRect(x + 4, rowTop + 4, 18, 13, 3).fill(NAVY);
        doc.fillColor('#ffffff').font(F.bold).fontSize(7.5).text(String(i + 1), x + 4, rowTop + 7, { width: 18, align: 'center' });
      });
      const endY = rowTop + ch + gap;
      doc.rect(L, frameTop, W, endY - frameTop + 16).lineWidth(0.6).strokeColor(LINE_COLOR).stroke();
      doc.fillColor(MUTED).font(F.italic).fontSize(8.5).text(`Images showing the scenes at the incident area (${photos.length} photo${photos.length === 1 ? '' : 's'})`, L + 6, endY + 3, { width: W - 12 });
      doc.y = endY + 16;
    }

    /* Page 2: causes, actions, recommendations, investigation, sign-off. */
    y = newPage();
    doc.fillColor(RED).font(F.bold).fontSize(9).text('INCIDENT NUMBER:', L, y, { underline: true, continued: true }).fillColor(INK).text(`  ${form.number}`, { underline: false });
    y = doc.y + 6;
    const cellPad = 7;
    const section = (x, yy, w, h, title, body) => {
      box(x, yy, w, h);
      box(x, yy, w, 18, LABEL_FILL);
      doc.fillColor(NAVY).font(F.bold).fontSize(9).text(title.toUpperCase(), x + cellPad, yy + 5.5, { width: w - cellPad * 2, characterSpacing: 0.3 });
      rich(body, x + cellPad, yy + 24, w - cellPad * 2);
    };
    const sectionH = (body, w) => 32 + Math.max(richHeight(body, w - cellPad * 2), 12);
    const hPre = sectionH(form.causes.preliminary, half);
    const hUnd = sectionH(form.causes.underlying, half);
    const leftTotal = Math.max(hPre + hUnd, sectionH(form.causes.thirdParty, half));
    section(L, y, half, hPre, 'Preliminary cause/s', form.causes.preliminary);
    section(L, y + hPre, half, leftTotal - hPre, 'Underlying causes', form.causes.underlying);
    section(L + half, y, half, leftTotal, '3rd party involvement details', form.causes.thirdParty);
    y += leftTotal;
    const hAct = Math.max(sectionH(form.causes.immediate, half), sectionH(form.causes.measures, half), 64);
    section(L, y, half, hAct, 'Immediate remedial actions', form.causes.immediate);
    section(L + half, y, half, hAct, 'Incident measures', form.causes.measures);
    y += hAct;
    const hRec = sectionH(form.recommendations, W);
    section(L, y, W, hRec, 'Recommendations', form.recommendations);
    y += hRec;

    // Further investigation.
    const reason = form.furtherInvestigation === false ? form.noInvestigationReason : '';
    const invH = 56 + (reason ? textH(reason, W - 14) + 4 : 0);
    box(L, y, W, invH);
    box(L, y, W - 136, 22, LABEL_FILL);
    doc.fillColor(INK).font(F.bold).fontSize(9.5).text('Does the incident require further investigation?', L + cellPad, y + 7);
    [['Yes', true], ['No', false]].forEach(([label, val], i) => {
      const x = L + W - 136 + i * 68;
      box(x, y, 68, 22, form.furtherInvestigation === val ? CHECK_FILL : null);
      doc.fillColor(INK).font(F.bold).fontSize(9.5).text(label, x + 10, y + 7);
      tick(x + 44, y + 6.5, form.furtherInvestigation === val);
    });
    doc.fillColor(MUTED).font(F.regular).fontSize(8.5)
      .text('(If Yes) please use the incident investigation form to prepare the report', L + cellPad, y + 28)
      .text('(If No) State below why further investigation is not required:', L + cellPad, y + 40);
    if (reason) doc.fillColor(INK).fontSize(9.5).text(pdfSafe(reason), L + cellPad, y + 54, { width: W - 14 });
    y += invH;

    if (form.additionalInfo) {
      const hAdd = sectionH(form.additionalInfo, W);
      if (y + hAdd > bottom()) y = newPage();
      section(L, y, W, hAdd, 'Additional information', form.additionalInfo);
      y += hAdd;
    }

    // Contact.
    y += 16;
    if (y + 150 > bottom()) y = newPage();
    box(L, y, 150, 34, LABEL_FILL);
    doc.fillColor(INK).font(F.bold).fontSize(9.5).text('For Further Information', L + cellPad, y + 12);
    [['Name', String(form.contactName || '').toUpperCase()], ['Email', form.contactEmail]].forEach(([k, v], i) => {
      box(L + 150, y + i * 17, 60, 17, LABEL_FILL);
      box(L + 210, y + i * 17, W - 210, 17);
      doc.fillColor(INK).font(F.bold).fontSize(9).text(`${k}:`, L + 156, y + i * 17 + 5);
      doc.font(F.bold).text(pdfSafe(dash(v)), L + 216, y + i * 17 + 5, { width: W - 222, lineBreak: false, ellipsis: true });
    });
    y += 50;

    // Sign-off: Name / Signature / Date.
    const cols = [['', 90], ['Name', 170], ['Signature', 140], ['Date', W - 400]];
    let x = L;
    cols.forEach(([h, w]) => { box(x, y, w, 18, NAVY); doc.fillColor('#ffffff').font(F.bold).fontSize(8.5).text(h.toUpperCase(), x + cellPad, y + 5.5); x += w; });
    y += 18;
    [['Prepared by', form.preparedBy, form.preparedAt], ['Reviewed by', form.reviewedBy, form.reviewedAt]].forEach(([role, name, date]) => {
      x = L;
      const row = [role, name, '', date];
      row.forEach((v, i) => {
        const w = cols[i][1];
        box(x, y, w, 30, i === 0 ? LABEL_FILL : null);
        doc.fillColor(i === 1 ? '#1f3b8c' : INK).font(i === 0 ? F.bold : F.regular).fontSize(9.5).text(pdfSafe(v || ''), x + cellPad, y + 10.5, { width: w - cellPad * 2, lineBreak: false, ellipsis: true });
        if (i === 2) doc.moveTo(x + 12, y + 22).lineTo(x + w - 12, y + 22).lineWidth(0.5).strokeColor('#a1a1aa').dash(2, { space: 2 }).stroke().undash();
        x += w;
      });
      y += 30;
    });

    /* Footer on every page. */
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      doc.page.margins.bottom = 0;
      doc.rect(0, 0, doc.page.width, 6).fill(NAVY);
      doc.rect(0, 6, doc.page.width, 1.5).fill(ORANGE);
      const fy = doc.page.height - 34;
      doc.moveTo(L, fy - 6).lineTo(L + W, fy - 6).lineWidth(0.5).strokeColor('#d4d4d8').stroke();
      doc.fillColor(MUTED).font(F.regular).fontSize(7.5)
        .text(`CONFIDENTIAL · ${form.company} · ${form.number} · Generated by FleetOps`, L, fy, { width: W - 80, lineBreak: false })
        .text(`Page ${i - range.start + 1} of ${range.count}`, L + W - 80, fy, { width: 80, align: 'right', lineBreak: false });
    }
    doc.end();
  });
}

/* ── Word ────────────────────────────────────────────────────────────────── */

const hex = (c) => c.replace('#', '');
const B = { style: BorderStyle.SINGLE, size: 4, color: hex(LINE_COLOR) };
const borders = { top: B, bottom: B, left: B, right: B };
const NONE = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
const noBorders = { top: NONE, bottom: NONE, left: NONE, right: NONE };
const run = (text, o = {}) => new TextRun({ text: String(text ?? ''), font: 'Calibri', size: o.size || 20, bold: o.bold, italics: o.italics, color: o.color ? hex(o.color) : undefined, underline: o.underline ? { type: UnderlineType.SINGLE } : undefined, characterSpacing: o.spacing });
const para = (children, o = {}) => new Paragraph({ alignment: o.align, spacing: { before: o.before ?? 30, after: o.after ?? 30 }, children: Array.isArray(children) ? children : [children] });
const box = (on) => run(on ? '☑' : '☐', { size: 24, color: on ? NAVY : MUTED });
const PAGE = 11906 - 1440;
const twips = (pct, of = PAGE) => Math.round((of * pct) / 100);
const cell = (children, o = {}) => new TableCell({
  borders: o.borders || borders, columnSpan: o.span, rowSpan: o.rowSpan, verticalAlign: o.vAlign || VerticalAlign.CENTER,
  width: o.width ? { size: twips(o.width, o.of), type: WidthType.DXA } : undefined,
  shading: o.fill ? { type: ShadingType.CLEAR, color: 'auto', fill: hex(o.fill) } : undefined,
  margins: { top: 70, bottom: 70, left: 110, right: 110 },
  children: Array.isArray(children) ? children : [children],
});
const label = (text, o = {}) => cell(para(run(text, { bold: true, size: o.size || 18 })), { fill: LABEL_FILL, ...o });
const richParas = (text) => {
  const blocks = textBlocks(dash(text)).filter((b) => !b.gap);
  return blocks.map((b) => (b.bullet ? new Paragraph({ bullet: { level: 0 }, spacing: { after: 40 }, children: [run(b.bullet)] }) : para(run(b.text))));
};
// Fixed column widths (Word otherwise sizes columns to their text), and a hair
// of space after each table so Word keeps them apart instead of merging them.
const grid = (cols, rows, of = PAGE) => new Table({ width: { size: of, type: WidthType.DXA }, columnWidths: cols.map((c) => twips(c, of)), layout: TableLayoutType.FIXED, rows });
const joiner = () => new Paragraph({ spacing: { before: 0, after: 0, line: 120 }, children: [new TextRun({ text: '', size: 2 })] });
const gap = (pt = 120) => new Paragraph({ spacing: { before: pt, after: 0 }, children: [] });

export async function incidentDocx(form, photos = []) {
  const children = [];

  // Header: logo and company, document box.
  const logo = form.logo ? (() => {
    const scale = Math.min(140 / form.logo.width, 56 / form.logo.height, 1);
    return new ImageRun({ type: form.logo.type, data: form.logo.data, transformation: { width: Math.round(form.logo.width * scale), height: Math.round(form.logo.height * scale) } });
  })() : null;
  const docRows = [['INCIDENT NO.', form.number], ['CASE NO.', form.caseNumber], ['DATE ISSUED', form.preparedAt], ['STATUS', form.furtherInvestigation ? 'Under investigation' : 'Issued']];
  children.push(grid([60, 40], [new TableRow({ children: [
      cell([
        ...(logo ? [para(logo)] : []),
        para(run(form.company, { bold: true, size: 30, color: NAVY })),
        para(run('Safety, Health, Environment & Quality (SHEQ)', { size: 17, color: MUTED })),
        para(run('INCIDENT REPORT', { bold: true, size: 36, spacing: 10 })),
      ], { borders: noBorders, width: 60, vAlign: VerticalAlign.TOP }),
      cell(grid([40, 60], docRows.map(([k, v]) => new TableRow({ children: [label(k, { size: 15, width: 40, of: twips(40) }), cell(para(run(dash(v), { bold: true, size: 17 })), { width: 60, of: twips(40) })] })), twips(40) - 220),
      { borders: noBorders, width: 40, vAlign: VerticalAlign.TOP }),
    ] })]));
  children.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 18, color: hex(NAVY), space: 1 } }, spacing: { after: 120 }, children: [] }));
  children.push(para([run('INCIDENT NUMBER:', { bold: true, color: RED, underline: true, size: 22 }), run(`  ${form.number}`, { bold: true, size: 22 }), run(`   ${form.title}`, { size: 18, color: MUTED })], { after: 80 }));

  // Category ticks.
  const catCols = [14, 10, 10, 15, 11, 12, 16, 12];
  children.push(grid(catCols, [
    new TableRow({ children: [label('Incident category', { rowSpan: 2, width: 14, size: 19 }), ...form.categories.map((c) => cell(para(run(c.label, { bold: true, size: 17 }), { align: AlignmentType.CENTER }), { fill: c.on ? CHECK_FILL : null }))] }),
    new TableRow({ children: form.categories.map((c) => cell(para(box(c.on), { align: AlignmentType.CENTER }), { fill: c.on ? CHECK_FILL : null })) }),
  ]));
  children.push(joiner());

  // Facts and type of event.
  const factRows = [];
  for (let i = 0; i < form.facts.length; i += 2) {
    factRows.push(new TableRow({ children: [form.facts[i], form.facts[i + 1]].flatMap(([k, v]) => [label(k, { width: 15, size: 16 }), cell(para(run(dash(v))), { width: 35 })]) }));
  }
  factRows.push(new TableRow({ children: [label('TYPE OF EVENT', { span: 2, size: 16 }), cell(para(run(dash(form.eventType), { bold: true })), { span: 2 })] }));
  children.push(grid([15, 35, 15, 35], factRows));
  children.push(joiner());

  // Consequence.
  children.push(grid([22, 12, 13.2, 13.2, 13.2, 13.2, 13.2], form.consequence.map((row, ri) => new TableRow({ children: [
    ...(ri === 0 ? [label('Consequence', { rowSpan: 2, width: 22, size: 19 })] : []),
    cell(para(run(row.label, { bold: true, color: '#ffffff' })), { fill: ORANGE, width: 12 }),
    ...row.levels.map((lv) => cell(para([run(`${lv.label} `, { bold: lv.on, size: 17 }), box(lv.on)]), { width: 13.2, fill: lv.on ? LEVEL_FILL[lv.label] : null })),
  ] }))));
  children.push(joiner());

  // Description, injuries, damages, cost.
  children.push(grid([22, 78], form.rows.map(([k, v]) => new TableRow({ children: [label(k, { width: 22, size: 19, vAlign: VerticalAlign.TOP }), cell(richParas(v), { width: 78, vAlign: VerticalAlign.TOP })] }))));

  // Photos, numbered.
  if (photos.length) {
    const per = photos.length <= 2 || photos.length === 4 ? 2 : 3;
    const widthPx = per === 2 ? 315 : 205;
    const rows = [new TableRow({ tableHeader: true, cantSplit: true, children: [cell(new Paragraph({ keepNext: true, alignment: AlignmentType.CENTER, children: [run('SCENE PHOTOGRAPHS / DIAGRAMS', { bold: true, color: '#ffffff', spacing: 10 })] }), { span: per, fill: NAVY })] })];
    for (let i = 0; i < photos.length; i += per) {
      const slice = photos.slice(i, i + per);
      rows.push(new TableRow({ cantSplit: true, children: Array.from({ length: per }, (_, j) => {
        const p = slice[j];
        if (!p) return cell(para(run('')));
        const scale = Math.min(widthPx / p.width, (widthPx * 0.72) / p.height);
        return cell([
          para(new ImageRun({ type: p.type, data: p.data, transformation: { width: Math.round(p.width * scale), height: Math.round(p.height * scale) } }), { align: AlignmentType.CENTER }),
          para(run(`Photo ${i + j + 1}`, { size: 15, color: MUTED }), { align: AlignmentType.CENTER, before: 0 }),
        ]);
      }) }));
    }
    rows.push(new TableRow({ children: [cell(para(run(`Images showing the scenes at the incident area (${photos.length} photo${photos.length === 1 ? '' : 's'})`, { italics: true, color: MUTED, size: 17 })), { span: per })] }));
    children.push(gap(160));
    children.push(grid(Array.from({ length: per }, () => 100 / per), rows));
  }

  children.push(new Paragraph({ children: [new PageBreak()] }));
  children.push(para([run('INCIDENT NUMBER:', { bold: true, color: RED, underline: true, size: 18 }), run(`  ${form.number}`, { bold: true, size: 18 })], { after: 80 }));

  // Causes and actions.
  const head = (t) => para(run(t.toUpperCase(), { bold: true, color: NAVY, size: 17, spacing: 6 }));
  const titled = (t, body) => [head(t), ...richParas(body)];
  children.push(grid([50, 50], [
    new TableRow({ children: [cell(titled('Preliminary cause/s', form.causes.preliminary), { width: 50, vAlign: VerticalAlign.TOP }), cell(titled('3rd party involvement details', form.causes.thirdParty), { width: 50, rowSpan: 2, vAlign: VerticalAlign.TOP })] }),
    new TableRow({ children: [cell(titled('Underlying causes', form.causes.underlying), { vAlign: VerticalAlign.TOP })] }),
    new TableRow({ children: [cell(titled('Immediate remedial actions', form.causes.immediate), { vAlign: VerticalAlign.TOP }), cell(titled('Incident measures', form.causes.measures), { vAlign: VerticalAlign.TOP })] }),
    new TableRow({ children: [cell(titled('Recommendations', form.recommendations), { span: 2, vAlign: VerticalAlign.TOP })] }),
    new TableRow({ children: [cell([
      para([run('Does the incident require further investigation?   ', { bold: true, italics: true }), run('Yes ', { bold: true }), box(form.furtherInvestigation === true), run('      No ', { bold: true }), box(form.furtherInvestigation === false)]),
      para(run('(If Yes) please use the incident investigation form to prepare the report', { size: 17, color: MUTED })),
      para(run('(If No) State below why further investigation is not required:', { size: 17, color: MUTED })),
      ...(form.furtherInvestigation === false && form.noInvestigationReason ? [para(run(form.noInvestigationReason))] : []),
    ], { span: 2, vAlign: VerticalAlign.TOP })] }),
    ...(form.additionalInfo ? [new TableRow({ children: [cell(titled('Additional information', form.additionalInfo), { span: 2, vAlign: VerticalAlign.TOP })] })] : []),
  ]));

  // Contact.
  children.push(gap(240));
  children.push(grid([30, 12, 58], [
    new TableRow({ children: [label('For Further Information', { rowSpan: 2, width: 30, size: 19 }), label('Name:', { width: 12, size: 18 }), cell(para(run(String(form.contactName || '').toUpperCase() || '—', { bold: true })), { width: 58 })] }),
    new TableRow({ children: [label('Email:', { size: 18 }), cell(para(run(dash(form.contactEmail), { bold: true })))] }),
  ]));

  // Sign-off.
  children.push(gap(240));
  const headCell = (t, w) => cell(para(run(t, { bold: true, color: '#ffffff', size: 17 })), { fill: NAVY, width: w });
  children.push(grid([18, 32, 28, 22], [
    new TableRow({ children: [headCell('', 18), headCell('NAME', 32), headCell('SIGNATURE', 28), headCell('DATE', 22)] }),
    ...[['Prepared by', form.preparedBy, form.preparedAt], ['Reviewed by', form.reviewedBy, form.reviewedAt]].map(([role, name, date]) => new TableRow({ height: { value: 560, rule: 'atLeast' }, children: [
      label(role, { size: 19 }), cell(para(run(name || '', { color: '#1f3b8c' }))), cell(para(run(''))), cell(para(run(date || ''))),
    ] })),
  ]));

  const doc = new Document({
    creator: form.company, title: `${form.number} ${form.title}`, subject: 'Incident report',
    sections: [{
      properties: { page: { margin: { top: 720, bottom: 720, left: 720, right: 720 } } },
      footers: { default: new Footer({ children: [new Paragraph({ border: { top: { style: BorderStyle.SINGLE, size: 4, color: 'D4D4D8', space: 4 } }, children: [
        run(`CONFIDENTIAL · ${form.company} · ${form.number}          Page `, { size: 14, color: MUTED }),
        new TextRun({ children: [PageNumber.CURRENT], font: 'Calibri', size: 14, color: hex(MUTED) }),
        run(' of ', { size: 14, color: MUTED }),
        new TextRun({ children: [PageNumber.TOTAL_PAGES], font: 'Calibri', size: 14, color: hex(MUTED) }),
      ] })] }) },
      children,
    }],
  });
  return Packer.toBuffer(doc);
}
