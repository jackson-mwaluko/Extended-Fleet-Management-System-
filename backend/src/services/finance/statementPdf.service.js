/*
 * Financial statements as a PDF (Profit & Loss, Balance Sheet, Cash Flow,
 * Trial Balance): a header band in the company's colour, the headline figures
 * in tinted boxes, then the statement table with section rows, totals and
 * highlighted results. Pure layout over the data the statements endpoint
 * returns, so screen and paper always agree.
 */
import PDFDocument from 'pdfkit';

const INK = '#111827';
const MUTED = '#6B7280';
const LINE = '#E5E7EB';
const GOOD = '#16A34A';
const BAD = '#DC2626';
const PAGE = { w: 595.28, h: 841.89, m: 36 };

// Helvetica has no arrows or true minus signs.
const plain = (s) => String(s ?? '').replace(/→/g, '-').replace(/[−–—]/g, '-').replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
const amt = (n) => {
  if (n == null || Number.isNaN(Number(n))) return '-';
  const v = Number(n);
  const s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return v < 0 ? `(${s})` : s;
};
const pct = (n) => (n == null ? '' : `${Number(n).toFixed(2)}%`);
const change = (cur, prev) => (prev == null || !Number(prev) ? null : ((Number(cur) - Number(prev)) / Math.abs(Number(prev))) * 100);
const changeText = (v) => (v == null ? '-' : `${v >= 0 ? '+' : '-'}${Math.abs(v).toFixed(1)}%`);
const day = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

/** Mix a hex colour towards white (0 = colour, 1 = white). */
function tint(hex, amount) {
  const h = String(hex || '#6D28D9').replace('#', '');
  const c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) || 0);
  return `#${c.map((v) => Math.round(v + (255 - v) * amount).toString(16).padStart(2, '0')).join('')}`;
}

export const STATEMENT_TITLES = {
  'business-overview': 'Business Overview',
  'profit-and-loss': 'Income Statement (Profit & Loss)',
  'balance-sheet': 'Balance Sheet',
  'cash-flow': 'Cash Flow Statement',
  'trial-balance': 'Trial Balance',
};

export const CASH_ACTIVITIES = [['OPERATING', 'Operating activities'], ['INVESTING', 'Investing activities'], ['FINANCING', 'Financing activities']];

/**
 * The statement as table rows and headline figures (pure; also tested).
 * Rows: { kind: 'section' | 'item' | 'total' | 'result', label, cells: [] }.
 */
export function statementLayout(kind, d) {
  const item = (label, cells) => ({ kind: 'item', label, cells });
  const section = (label) => ({ kind: 'section', label, cells: [] });
  const total = (label, cells) => ({ kind: 'total', label, cells });
  const result = (label, cells) => ({ kind: 'result', label, cells });

  if (kind === 'business-overview') {
    const pipeline = d.quotationPipeline;
    return {
      columns: ['Count', 'Amount'],
      rows: [
        section('Performance'), item('Revenue', ['', amt(d.totals.revenue)]), item('Net profit', ['', amt(d.totals.netProfit)]),
        item('Cash & bank', ['', amt(d.cash)]), item('Supplier and other payables', ['', amt(d.payables)]),
        section('Customer quotation pipeline'),
        ...pipeline.stages.map((row) => item(row.status[0] + row.status.slice(1).toLowerCase(), [String(row.count), amt(row.amount)])),
        ...(pipeline.unconverted.length ? [item(`Quotation values omitted without rates (${pipeline.unconverted.join(', ')})`, ['', ''])] : []),
        section('Top customers by invoiced value'),
        ...d.topInvoicedCustomers.map((row) => item(row.name, ['', amt(row.amount)])),
      ],
      kpis: [
        { label: 'Total invoiced', value: d.totalInvoiced },
        { label: 'Customers owe', value: d.receivables },
        { label: 'Open pipeline', value: pipeline.openValue },
      ],
    };
  }

  if (kind === 'profit-and-loss') {
    const prev = d.previous || {};
    const rev = d.totals.revenue;
    const share = (n) => (rev ? pct((n / rev) * 100) : '');
    const before = (key, label) => (prev[key] || []).find((x) => x.label === label)?.amount ?? 0;
    const line = (cur, was) => [amt(cur), share(cur), amt(was), changeText(change(cur, was))];
    const costly = (row) => ({ ...row, costs: true });
    const block = (title, key, costs = false) => [
      section(title),
      ...(d[key].length ? d[key].map((r) => item(r.label, line(r.amount, before(key, r.label)))) : [item('None', line(0, 0))]).map((r) => (costs ? costly(r) : r)),
    ];
    const t = prev.totals || {};
    return {
      columns: ['This period', '% of revenue', 'Period before', 'Change'],
      rows: [
        ...block('Revenue', 'revenue'), total('Total revenue', line(rev, t.revenue)),
        ...block('Direct trip costs', 'direct', true), costly(total('Total direct costs', line(d.totals.direct, t.direct))),
        result('Gross profit', line(d.totals.grossProfit, t.grossProfit)),
        ...block('Operating expenses (overheads)', 'overheads', true), costly(total('Total operating expenses', line(d.totals.overheads, t.overheads))),
        ...(d.otherIncome.length ? [...block('Other income', 'otherIncome'), total('Total other income', line(d.totals.otherIncome, t.otherIncome))] : []),
        result('Net profit', line(d.totals.netProfit, t.netProfit)),
      ],
      kpis: [
        { label: 'Total revenue', value: rev, change: change(rev, t.revenue) },
        { label: 'Total costs', value: d.totals.direct + d.totals.overheads, change: change(d.totals.direct + d.totals.overheads, (t.direct || 0) + (t.overheads || 0)), costs: true },
        { label: 'Gross profit', value: d.totals.grossProfit, change: change(d.totals.grossProfit, t.grossProfit) },
        { label: 'Net profit', value: d.totals.netProfit, note: d.margins?.net != null ? `${d.margins.net}% margin` : null },
      ],
    };
  }
  if (kind === 'balance-sheet') {
    const side = (title, s) => [
      section(title),
      ...s.groups.flatMap((g) => [{ kind: 'group', label: g.group, cells: [amt(g.total)] }, ...g.items.map((i) => item(i.label, [amt(i.amount)]))]),
      total(`Total ${title.toLowerCase()}`, [amt(s.total)]),
    ];
    return {
      columns: ['Amount'],
      rows: [...side('Assets', d.assets), ...side('Liabilities', d.liabilities), ...side('Equity', d.equity), result('Liabilities and equity', [amt(d.liabilitiesAndEquity)])],
      kpis: [
        { label: 'Total assets', value: d.assets.total, change: change(d.assets.total, d.previous?.assets) },
        { label: 'Total liabilities', value: d.liabilities.total, change: change(d.liabilities.total, d.previous?.liabilities), costs: true },
        { label: "Owners' equity", value: d.equity.total, change: change(d.equity.total, d.previous?.equity) },
        { label: 'Status', text: d.balanced ? 'Balanced' : 'Does not balance', tone: d.balanced ? GOOD : BAD },
      ],
    };
  }
  if (kind === 'cash-flow') {
    const acts = d.activities || [];
    return {
      columns: ['Amount'],
      rows: [
        item('Cash and bank at the start', [amt(d.opening)]),
        ...CASH_ACTIVITIES.flatMap(([key, label]) => {
          const a = acts.find((x) => x.key === key) || { inflows: [], outflows: [], net: 0 };
          if (!a.inflows.length && !a.outflows.length) return [];
          return [
            section(label),
            ...a.inflows.map((r) => item(r.label, [amt(r.amount)])),
            ...a.outflows.map((r) => item(r.label, [amt(-r.amount)])),
            total(`Net cash from ${label.toLowerCase()}`, [amt(a.net)]),
          ];
        }),
        result('Net change in cash', [amt(d.net)]),
        result('Cash and bank at the end', [amt(d.closing)]),
      ],
      kpis: [
        { label: 'Opening cash', value: d.opening },
        { label: 'Cash in', value: d.totalIn, change: change(d.totalIn, d.previous?.totalIn) },
        { label: 'Cash out', value: d.totalOut, change: change(d.totalOut, d.previous?.totalOut), costs: true },
        { label: 'Closing cash', value: d.closing, change: change(d.closing, d.previous?.closing) },
      ],
    };
  }
  return {
    columns: ['Debit', 'Credit'],
    rows: [
      ...d.rows.map((r) => item(`${r.label}  ·  ${r.group}`, [r.debit ? amt(r.debit) : '-', r.credit ? amt(r.credit) : '-'])),
      result('Total', [amt(d.debit), amt(d.credit)]),
    ],
    kpis: [
      { label: 'Total debits', value: d.debit },
      { label: 'Total credits', value: d.credit },
      { label: 'Difference', value: Math.round((d.debit - d.credit) * 100) / 100 },
      { label: 'Status', text: d.balanced ? 'Balanced' : 'Does not balance', tone: d.balanced ? GOOD : BAD },
    ],
  };
}

/** Renders one statement; resolves to the PDF bytes. */
export function renderStatementPdf({ kind, data, currency, from, to, companyName, primary = '#6D28D9', sourceLabel }) {
  const layout = statementLayout(kind, data);
  const title = STATEMENT_TITLES[kind];
  const asAt = kind === 'balance-sheet' || kind === 'trial-balance';
  const period = asAt ? `As at ${day(to)}` : `${day(from)} to ${day(to)}`;
  const doc = new PDFDocument({ size: 'A4', margin: PAGE.m, bufferPages: true, info: { Title: title, Author: plain(companyName || 'Finance') } });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const W = PAGE.w - PAGE.m * 2;
  const X = PAGE.m;

  // Header band.
  doc.rect(0, 0, PAGE.w, 104).fill(primary);
  doc.fillColor(tint(primary, 0.75)).font('Helvetica-Bold').fontSize(9).text(plain(companyName || 'Finance').toUpperCase(), X, 24, { width: W, characterSpacing: 0.8 });
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(20).text(plain(title), X, 40, { width: W - 150 });
  doc.font('Helvetica').fontSize(10).fillColor(tint(primary, 0.82)).text(plain([period, currency, sourceLabel].filter(Boolean).join('  ·  ')), X, 70, { width: W - 150 });
  doc.fontSize(8).text(plain(`Generated ${new Date().toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`), X, 72, { width: W, align: 'right' });

  // Headline figures.
  let y = 120;
  const n = layout.kpis.length;
  const gap = 8;
  const bw = (W - gap * (n - 1)) / n;
  layout.kpis.forEach((k, i) => {
    const bx = X + i * (bw + gap);
    doc.roundedRect(bx, y, bw, 58, 8).fill(tint(k.tone || primary, 0.92));
    doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(7.5).text(plain(k.label).toUpperCase(), bx + 10, y + 10, { width: bw - 20, characterSpacing: 0.4 });
    doc.fillColor(k.tone || INK).font('Helvetica-Bold').fontSize(k.text ? 13 : 12).text(plain(k.text || `${currency} ${amt(k.value)}`), bx + 10, y + 23, { width: bw - 20 });
    const foot = k.note || (k.change == null ? null : `${changeText(k.change)} vs before`);
    if (foot) {
      const up = (k.change || 0) >= 0;
      const good = k.costs ? !up : up;
      doc.fillColor(k.note ? MUTED : good ? GOOD : BAD).font('Helvetica').fontSize(7.5).text(plain(foot), bx + 10, y + 42, { width: bw - 20 });
    }
  });
  y += 76;

  // The statement table.
  const cols = layout.columns;
  const numW = cols.length > 2 ? 78 : 110;
  const labelW = W - numW * cols.length;
  const head = () => {
    doc.roundedRect(X, y, W, 22, 5).fill(tint(primary, 0.9));
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(8).text('DESCRIPTION', X + 10, y + 7, { width: labelW - 10 });
    cols.forEach((c, i) => doc.text(plain(c).toUpperCase(), X + labelW + i * numW, y + 7, { width: numW - 8, align: 'right' }));
    y += 26;
  };
  head();
  for (const r of layout.rows) {
    const h = r.kind === 'section' ? 22 : r.kind === 'result' ? 22 : 17;
    if (y + h > PAGE.h - 50) { doc.addPage(); y = PAGE.m; head(); }
    if (r.kind === 'section') {
      doc.fillColor(primary).font('Helvetica-Bold').fontSize(8.5).text(plain(r.label).toUpperCase(), X + 10, y + 9, { width: W - 20, characterSpacing: 0.5 });
      y += h;
      continue;
    }
    if (r.kind === 'result') doc.roundedRect(X, y, W, h - 2, 5).fill(tint(primary, 0.85));
    else if (r.kind === 'total') doc.moveTo(X, y).lineTo(X + W, y).lineWidth(0.6).strokeColor(LINE).stroke();
    const bold = r.kind !== 'item';
    const ty = y + (r.kind === 'result' ? 6 : 4);
    doc.fillColor(INK).font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9)
      .text(plain(r.label), X + (r.kind === 'item' ? 20 : r.kind === 'group' ? 14 : 10), ty, { width: labelW - 24, lineBreak: false, ellipsis: true });
    r.cells.forEach((c, i) => {
      const isChange = cols[i] === 'Change' && c !== '-';
      // A cost going up is bad news, revenue or profit going up good.
      doc.fillColor(isChange ? ((c.startsWith('-') !== !!r.costs) ? BAD : GOOD) : i > 0 && cols[i] !== 'Credit' ? MUTED : INK)
        .font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9)
        .text(plain(c), X + labelW + i * numW, ty, { width: numW - 8, align: 'right', lineBreak: false });
    });
    y += h;
    if (r.kind === 'item') doc.moveTo(X + 10, y - 1).lineTo(X + W, y - 1).lineWidth(0.3).strokeColor('#F1F2F4').stroke();
  }

  // Footer on every page.
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i += 1) {
    doc.switchToPage(range.start + i);
    doc.page.margins.bottom = 0; // the footer sits below the text area; without this pdfkit starts a new page
    doc.fillColor(MUTED).font('Helvetica').fontSize(7.5)
      .text('Other currencies are converted using the Finance exchange rate for each entry date.', X, PAGE.h - 34, { width: W - 60, lineBreak: false })
      .text(`Page ${i + 1} of ${range.count}`, X, PAGE.h - 34, { width: W, align: 'right', lineBreak: false });
  }
  doc.end();
  return done;
}

/* ── Customer and vendor ledgers ──────────────────────────────────────── */

const LEDGER_TYPES = {
  INVOICE: 'Invoice', INVOICE_CANCEL: 'Invoice cancelled', RECEIPT: 'Receipt', RECEIPT_REVERSAL: 'Receipt reversed',
  BILL: 'Bill', PAYMENT: 'Payment', PAYMENT_REVERSAL: 'Payment reversed',
};
const AGEING = [['current', 'Not yet due', '#22C55E'], ['d1_30', '1-30 days', '#EAB308'], ['d31_60', '31-60 days', '#F97316'], ['d61_90', '61-90 days', '#EF4444'], ['d90_plus', '90+ days', '#991B1B']];

/**
 * One customer's or supplier's ledger as a landscape PDF: for each currency,
 * the headline figures, every line with its running balance between the
 * balance brought forward and carried down, the ageing of what is open and
 * the open invoices or bills.
 */
export function renderLedgerPdf({ side, books, from, to, companyName, primary = '#6D28D9' }) {
  const customers = side === 'customers';
  const name = books[0]?.name || '';
  const title = `${customers ? 'Customer' : 'Vendor'} ledger`;
  const PW = PAGE.h; // landscape
  const PH = PAGE.w;
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: PAGE.m, bufferPages: true, info: { Title: plain(`${name} - ${title}`), Author: plain(companyName || 'Finance') } });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const W = PW - PAGE.m * 2;
  const X = PAGE.m;
  const bottom = PH - 50;

  // Header band.
  doc.rect(0, 0, PW, 96).fill(primary);
  doc.fillColor(tint(primary, 0.75)).font('Helvetica-Bold').fontSize(9).text(plain(`${companyName || 'Finance'}  ·  ${title}`).toUpperCase(), X, 22, { width: W, characterSpacing: 0.8 });
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(20).text(plain(name), X, 38, { width: W - 200, lineBreak: false, ellipsis: true });
  doc.font('Helvetica').fontSize(10).fillColor(tint(primary, 0.82)).text(plain(`${day(from)} to ${day(to)}  ·  ${books.map((b) => b.currency).join(', ')}`), X, 66, { width: W - 200 });
  doc.fontSize(8).text(plain(`Generated ${new Date().toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`), X, 68, { width: W, align: 'right' });
  let y = 112;

  const cols = [['Date', 70, 'left'], ['Type', 95, 'left'], ['Number', 95, 'left'], ['Details', 0, 'left'], ['Debit', 95, 'right'], ['Credit', 95, 'right'], ['Balance', 100, 'right']];
  const fixed = cols.reduce((t, c) => t + c[1], 0);
  cols[3][1] = W - fixed;
  const xs = cols.reduce((acc, c, i) => [...acc, i ? acc[i - 1] + cols[i - 1][1] : X], []);
  const ensure = (h, withHead) => {
    if (y + h <= bottom) return;
    doc.addPage(); y = PAGE.m;
    if (withHead) withHead();
  };

  for (const b of books) {
    const billed = customers ? ['Invoiced', b.invoiced ?? b.debit] : ['Billed', b.billed ?? b.credit];
    const paid = customers ? ['Received', b.received ?? b.credit] : ['Paid', b.paid ?? b.debit];
    ensure(150);
    if (books.length > 1) {
      doc.fillColor(primary).font('Helvetica-Bold').fontSize(11).text(plain(`Ledger in ${b.currency}`), X, y);
      y += 18;
    }
    // Headline figures.
    const kpis = [
      ['Brought forward', b.opening, MUTED],
      [...billed, primary],
      [...paid, GOOD],
      [customers ? 'Owed to us' : 'We owe', b.closing, primary],
      ['Overdue', (b.ageing?.total || 0) - (b.ageing?.current || 0), BAD],
    ];
    const gap = 8;
    const bw = (W - gap * (kpis.length - 1)) / kpis.length;
    kpis.forEach(([label, v, tone], i) => {
      const bx = X + i * (bw + gap);
      doc.roundedRect(bx, y, bw, 48, 8).fill(tint(tone, 0.92));
      doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(7.5).text(plain(label).toUpperCase(), bx + 10, y + 10, { width: bw - 20, characterSpacing: 0.4 });
      doc.fillColor(tone === MUTED ? INK : tone).font('Helvetica-Bold').fontSize(12).text(plain(`${b.currency} ${amt(v)}`), bx + 10, y + 25, { width: bw - 20, lineBreak: false });
    });
    y += 62;

    // The ledger table.
    const head = () => {
      doc.roundedRect(X, y, W, 22, 5).fill(tint(primary, 0.9));
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(8);
      cols.forEach(([label, w, align], i) => doc.text(label.toUpperCase(), xs[i] + (align === 'left' ? 8 : 0), y + 7, { width: w - 8, align, lineBreak: false }));
      y += 26;
    };
    const line = (cells, { kind = 'item' } = {}) => {
      const h = kind === 'item' ? 17 : 21;
      ensure(h, head);
      if (kind === 'result') doc.roundedRect(X, y, W, h - 2, 5).fill(tint(primary, 0.85));
      else if (kind === 'total') doc.roundedRect(X, y, W, h - 2, 5).fill('#F5F6F8');
      const ty = y + (kind === 'item' ? 4 : 6);
      const bold = kind !== 'item';
      cells.forEach((c, i) => {
        if (c == null || c === '') return;
        const [, w, align] = cols[i];
        const colour = !bold && i === 5 && c !== '-' ? GOOD : !bold && i === 0 ? MUTED : INK;
        doc.fillColor(colour).font(bold || i === 6 ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5)
          .text(plain(c), xs[i] + (align === 'left' ? 8 : 0), ty, { width: w - 12, align, lineBreak: false, ellipsis: true });
      });
      y += h;
      if (kind === 'item') doc.moveTo(X + 8, y - 1).lineTo(X + W, y - 1).lineWidth(0.3).strokeColor('#F1F2F4').stroke();
    };
    head();
    // A label spanning the first columns sits in the Date cell's place.
    const span = (label, rest, kind) => {
      const h = 21;
      ensure(h, head);
      doc.roundedRect(X, y, W, h - 2, 5).fill(kind === 'result' ? tint(primary, 0.85) : '#F5F6F8');
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(8.5).text(plain(label), X + 8, y + 6, { width: xs[4] - X - 16, lineBreak: false });
      rest.forEach((c, j) => {
        const i = 4 + j;
        if (c != null) doc.text(plain(c), xs[i], y + 6, { width: cols[i][1] - 12, align: 'right', lineBreak: false });
      });
      y += h;
    };
    span('Balance brought forward', [null, null, amt(b.opening)], 'total');
    for (const l of b.lines || []) {
      line([day(l.date), LEDGER_TYPES[l.type] || String(l.type || '').replace(/_/g, ' ').toLowerCase(), l.number, l.memo, l.debit ? amt(l.debit) : '-', l.credit ? amt(l.credit) : '-', amt(l.balance)]);
    }
    if (!(b.lines || []).length) {
      ensure(20, head);
      doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text('No movement in this period.', X, y + 5, { width: W, align: 'center' });
      y += 20;
    }
    span('Balance carried down', [amt(b.debit), amt(b.credit), amt(b.closing)], 'result');
    y += 16;

    // Ageing and open items.
    const open = b[customers ? 'openInvoices' : 'openBills'] || [];
    const rowsNeeded = Math.max(AGEING.length, Math.min(open.length, 12)) * 16 + 40;
    ensure(rowsNeeded);
    const half = (W - 20) / 2;
    const top = y;
    doc.fillColor(primary).font('Helvetica-Bold').fontSize(8.5).text('AGEING OF WHAT IS OPEN', X, y, { characterSpacing: 0.5 });
    let ay = y + 18;
    const total = b.ageing?.total || 0;
    for (const [key, label, colour] of AGEING) {
      const v = b.ageing?.[key] || 0;
      doc.roundedRect(X, ay + 2, 8, 8, 2).fill(colour);
      doc.fillColor(INK).font('Helvetica').fontSize(8.5).text(label, X + 14, ay, { width: 110, lineBreak: false });
      const barX = X + 120;
      const barW = half - 120 - 130;
      doc.roundedRect(barX, ay + 2, barW, 7, 3).fill('#F1F2F4');
      if (total > 0 && v > 0) doc.roundedRect(barX, ay + 2, Math.max(3, (v / total) * barW), 7, 3).fill(colour);
      doc.fillColor(INK).font('Helvetica-Bold').text(amt(v), barX + barW + 8, ay, { width: 82, align: 'right', lineBreak: false });
      doc.fillColor(MUTED).font('Helvetica').text(total ? `${Math.round((v / total) * 100)}%` : '-', barX + barW + 92, ay, { width: 30, align: 'right', lineBreak: false });
      ay += 16;
    }
    doc.moveTo(X, ay + 2).lineTo(X + half, ay + 2).lineWidth(0.6).strokeColor(LINE).stroke();
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(8.5).text('Total open', X + 14, ay + 6).text(`${b.currency} ${amt(total)}`, X, ay + 6, { width: half - 38, align: 'right' });

    const ox = X + half + 20;
    let oy = top;
    doc.fillColor(primary).font('Helvetica-Bold').fontSize(8.5).text(`OPEN ${customers ? 'INVOICES' : 'BILLS'}`, ox, oy, { characterSpacing: 0.5 });
    oy += 18;
    const now = new Date();
    for (const o of open.slice(0, 12)) {
      const late = new Date(o.dueDate) < now;
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(8.5).text(plain(o.number), ox, oy, { width: 120, lineBreak: false, ellipsis: true });
      doc.fillColor(late ? BAD : MUTED).font(late ? 'Helvetica-Bold' : 'Helvetica').text(`due ${day(o.dueDate)}${late ? ' (late)' : ''}`, ox + 125, oy, { width: 150, lineBreak: false });
      doc.fillColor(INK).font('Helvetica-Bold').text(amt(o.open), ox, oy, { width: half, align: 'right', lineBreak: false });
      oy += 16;
    }
    if (!open.length) { doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text('Nothing open.', ox, oy); oy += 16; }
    if (open.length > 12) { doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(`and ${open.length - 12} more`, ox, oy); oy += 16; }
    y = Math.max(ay + 24, oy) + 24;
  }

  // Footer on every page.
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i += 1) {
    doc.switchToPage(range.start + i);
    doc.page.margins.bottom = 0;
    doc.fillColor(MUTED).font('Helvetica').fontSize(7.5)
      .text(plain(`${name} - ${title}, ${day(from)} to ${day(to)}. Debits raise and credits lower the balance ${customers ? 'owed to us' : 'we owe'}.`), X, PH - 30, { width: W - 80, lineBreak: false })
      .text(`Page ${i + 1} of ${range.count}`, X, PH - 30, { width: W, align: 'right', lineBreak: false });
  }
  doc.end();
  return done;
}
