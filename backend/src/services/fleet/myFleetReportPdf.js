import { drawPdfLetterhead, stampPdfFooters } from '../../utils/pdfLetterhead.js';

const INK = '#0F172A';
const MUTED = '#64748B';
const LINE = '#E2E8F0';
const ZEBRA = '#F8FAFC';
const RED = '#B42318';
const AMBER = '#B54708';
const GREEN = '#067647';

const num = (v) => (v == null || v === '' ? null : Number(v));
const tons = (v) => (num(v) == null ? '—' : `${num(v).toLocaleString(undefined, { maximumFractionDigits: 2 })}`);
const pretty = (s) => (s ? String(s).replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : '—');
const shortDate = (v) => {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString(undefined, { day: '2-digit', month: 'short' });
};
const daysUntil = (v) => (v ? Math.ceil((new Date(v).getTime() - Date.now()) / 86400000) : null);

/** Same rules as the Transport Desk row tags, so the PDF matches the screen. */
export function fleetRowAlerts(row) {
  const out = [];
  const r = row.readiness;
  if (r && r.status && r.status !== 'READY') out.push({ text: r.status === 'WARNING' ? 'Ready · warning' : pretty(r.status), level: r.eligible === false ? 'error' : 'warning' });
  if (!row.driver) out.push({ text: 'No driver', level: 'error' });
  if (!row.trailer) out.push({ text: 'No trailer', level: 'warning' });
  if (row.driver && !row.driver.licenceNumber) out.push({ text: 'Licence missing', level: 'warning' });
  const lic = daysUntil(row.driver?.licenceExpiry);
  if (row.driver?.licenceNumber && lic != null && lic < 0) out.push({ text: 'Licence expired', level: 'error' });
  else if (row.driver?.licenceNumber && lic != null && lic <= 30) out.push({ text: `Licence ${lic}d`, level: 'warning' });
  if (row.trip?.expectedArrival && new Date(row.trip.expectedArrival) < new Date() && !['COMPLETED', 'CANCELLED'].includes(row.trip.status)) out.push({ text: 'Trip overdue', level: 'error' });
  return out;
}

/**
 * Draws a table that wraps cell text, repeats its header on every page and
 * shades alternate rows. Each column: { label, width, align, value(row), color(row), bold }.
 */
function drawTable(doc, { x, y, columns, rows, bottom, topOnNewPage, empty }) {
  const pad = 4;
  const fontSize = 7.6;
  const width = columns.reduce((s, c) => s + c.width, 0);

  const header = () => {
    doc.rect(x, y, width, 18).fill(INK);
    let cx = x;
    doc.font('Helvetica-Bold').fontSize(6.6).fillColor('#FFFFFF');
    for (const c of columns) {
      doc.text(c.label.toUpperCase(), cx + pad, y + 6, { width: c.width - pad * 2, align: c.align || 'left', lineBreak: false, characterSpacing: 0.2, ellipsis: true, height: 9 });
      cx += c.width;
    }
    y += 18;
  };

  header();
  if (!rows.length) {
    doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(empty || 'Nothing to show.', x + pad, y + 8, { width: width - pad * 2 });
    return y + 28;
  }

  rows.forEach((row, i) => {
    const cells = columns.map((c) => {
      const v = c.value(row);
      return v == null || v === '' ? '—' : String(v);
    });
    doc.fontSize(fontSize);
    const height = Math.max(18, ...cells.map((text, ci) => {
      doc.font(columns[ci].bold ? 'Helvetica-Bold' : 'Helvetica');
      return doc.heightOfString(text, { width: columns[ci].width - pad * 2 }) + pad * 2 + 1;
    }));
    if (y + height > bottom) {
      doc.addPage();
      y = topOnNewPage;
      header();
    }
    if (i % 2 === 1) doc.rect(x, y, width, height).fill(ZEBRA);
    let cx = x;
    cells.forEach((text, ci) => {
      const c = columns[ci];
      doc.font(c.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize).fillColor(c.color?.(row) || INK)
        .text(text, cx + pad, y + pad + 1, { width: c.width - pad * 2, align: c.align || 'left' });
      cx += c.width;
    });
    doc.rect(x, y + height - 0.6, width, 0.6).fill(LINE);
    y += height;
  });
  return y;
}

function kpiStrip(doc, { x, y, width, items, primary }) {
  const gap = 8;
  const w = (width - gap * (items.length - 1)) / items.length;
  items.forEach((k, i) => {
    const bx = x + i * (w + gap);
    doc.roundedRect(bx, y, w, 44, 6).fillAndStroke('#FFFFFF', LINE);
    doc.rect(bx, y + 8, 3, 28).fill(k.color || primary);
    doc.font('Helvetica-Bold').fontSize(15).fillColor(k.color || INK).text(String(k.value), bx + 10, y + 8, { width: w - 16, lineBreak: false });
    doc.font('Helvetica').fontSize(7.5).fillColor(MUTED).text(k.label, bx + 10, y + 28, { width: w - 16, lineBreak: false });
  });
  return y + 44;
}

function sectionTitle(doc, text, sub, x, y, primary) {
  doc.font('Helvetica-Bold').fontSize(11.5).fillColor(primary).text(text, x, y);
  if (sub) doc.font('Helvetica').fontSize(7.8).fillColor(MUTED).text(sub, x, y + 15);
  return y + (sub ? 30 : 20);
}

/** A4 landscape Transport Desk report: KPIs, current fleet, safari milestones and tonnage. */
export function renderMyFleetReport(doc, { context, fleet, safari, preparedBy }) {
  const margin = 32;
  const head = drawPdfLetterhead(doc, context, { title: 'Transport Desk — Fleet & Safari Report', preparedBy, margin });
  const x = margin;
  const width = head.contentWidth;
  const bottom = doc.page.height - 66;
  const top = 40;
  let y = head.bodyY + 2;

  const rows = fleet.rows || [];
  const withAlerts = rows.map((r) => ({ ...r, alerts: fleetRowAlerts(r) }));
  const attention = withAlerts.filter((r) => r.alerts.length).length;
  const onSafari = rows.filter((r) => r.trip).length;
  const s = safari.summary || {};
  const net = num(s.netDifferenceTonnes) || 0;

  y = kpiStrip(doc, {
    x, y, width, primary: head.primary,
    items: [
      { label: 'Trucks', value: rows.length },
      { label: 'Drivers', value: rows.filter((r) => r.driver).length },
      { label: 'On safari', value: onSafari },
      { label: 'Available', value: rows.length - onSafari, color: GREEN },
      { label: 'Need attention', value: attention, color: attention ? AMBER : GREEN },
      { label: 'Loaded (t)', value: tons(s.loadedTonnes) },
      { label: 'Offloaded (t)', value: tons(s.offloadedTonnes) },
      { label: 'Net difference (t)', value: tons(net), color: Math.abs(net) > 0.5 ? RED : GREEN },
    ],
  }) + 16;

  y = sectionTitle(doc, `Current fleet (${rows.length})`, 'Every truck under this coordinator, with its trailer, driver, journey and anything that needs attention.', x, y, head.primary);
  const statusColor = (r) => (!r.trip ? GREEN : INK);
  y = drawTable(doc, {
    x, y, bottom, topOnNewPage: top, empty: 'No trucks are currently assigned.',
    rows: withAlerts,
    columns: [
      { label: '#', width: 22, align: 'right', value: (r) => withAlerts.indexOf(r) + 1, color: () => MUTED },
      { label: 'Truck', width: 62, bold: true, value: (r) => r.vehicle?.registrationNumber },
      { label: 'Trailer', width: 62, value: (r) => r.trailer?.registrationNumber || 'No trailer', color: (r) => (r.trailer ? INK : AMBER) },
      { label: 'Driver', width: 130, value: (r) => r.driver?.displayName || 'No driver', color: (r) => (r.driver ? INK : RED) },
      { label: 'Phone', width: 78, value: (r) => r.driver?.phone },
      { label: 'Status', width: 70, value: (r) => (r.trip ? pretty(r.trip.status) : 'Available'), color: statusColor, bold: true },
      { label: 'Route', width: 112, value: (r) => (r.trip ? `${r.trip.origin || '—'} – ${r.trip.destination || '—'}` : '—') },
      { label: 'Load (t)', width: 42, align: 'right', value: (r) => (r.trip?.loadedTonnes != null ? tons(r.trip.loadedTonnes) : '—') },
      { label: 'Location', width: 86, value: (r) => r.currentLocation?.label || 'Pending', color: (r) => (r.currentLocation?.label ? INK : MUTED) },
      { label: 'Attention', width: width - 664, value: (r) => r.alerts.map((a) => a.text).join(' · ') || 'All good', color: (r) => (r.alerts.some((a) => a.level === 'error') ? RED : r.alerts.length ? AMBER : GREEN) },
    ],
  });

  // Safari section on a fresh page when there isn't room for the title and a few rows.
  if (y + 120 > bottom) { doc.addPage(); y = top; } else y += 18;
  const safRows = safari.rows || [];
  y = sectionTitle(doc, `Safari milestones & tonnage (${safRows.length})`, 'Difference = loaded - offloaded tonnes. Red means more than 0.5 t is unaccounted for; a negative value means more was offloaded than loaded.', x, y, head.primary);
  const diffColor = (r) => (r.tonnageDifference == null ? MUTED : Math.abs(r.tonnageDifference) > 0.5 ? RED : GREEN);
  drawTable(doc, {
    x, y, bottom, topOnNewPage: top, empty: 'No safari history found.',
    rows: safRows,
    columns: [
      { label: 'Truck', width: 58, bold: true, value: (r) => r.truck },
      { label: 'Trailer', width: 56, value: (r) => r.trailer },
      { label: 'Driver', width: 108, value: (r) => r.driver },
      { label: 'Route', width: 106, value: (r) => `${r.origin || '—'} – ${r.destination || '—'}` },
      { label: 'Loaded', width: 44, value: (r) => shortDate(r.loadedAt) },
      { label: 'Left', width: 46, value: (r) => shortDate(r.journeyStartedAt) },
      { label: 'Bdr in', width: 46, value: (r) => shortDate(r.borderArrivalAt) },
      { label: 'Bdr out', width: 48, value: (r) => shortDate(r.borderExitAt) },
      { label: 'Arrived', width: 44, value: (r) => shortDate(r.destinationArrivalAt) },
      { label: 'Offload', width: 48, value: (r) => shortDate(r.offloadingCompletedAt || r.offloadingStartedAt) },
      { label: 'Load t', width: 42, align: 'right', value: (r) => tons(r.loadedTonnes) },
      { label: 'Off t', width: 38, align: 'right', value: (r) => tons(r.offloadedTonnes) },
      { label: 'Diff t', width: 38, align: 'right', bold: true, value: (r) => tons(r.tonnageDifference), color: diffColor },
      { label: 'Stage', width: width - 722, value: (r) => r.stage || pretty(r.status), color: (r) => (r.status === 'COMPLETED' ? GREEN : INK) },
    ],
  });

  stampPdfFooters(doc, context, { reportTitle: 'Transport Desk — Fleet & Safari Report', margin });
}
