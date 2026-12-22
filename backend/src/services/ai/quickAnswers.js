/*
 * Quick questions: the suggested questions shown in each module's assistant
 * are answered by FleetOps itself, straight from the same reports the AI
 * reads (with the same permission checks), without calling Claude. They cost
 * nothing and do not count towards the daily AI limit. Questions people type
 * themselves go to Claude, which understands free wording.
 *
 * Each quick question: an id, the question as shown, the modules it appears
 * in, the report it reads and with what input (or its own run when it needs
 * two reports), and how to word the answer from the report's data.
 */
import { TOOLS, allowedTools, moduleScope } from './assistant.service.js';

/* ── Periods and wording ─────────────────────────────────────────────────── */

const ymd = (d) => d.toISOString().slice(0, 10);
const eat = (now) => new Date(now.getTime() + 3 * 3600_000);
const monthToDate = (now) => { const t = eat(now); return { from: ymd(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1))), to: ymd(t) }; };
const yearToDate = (now) => { const t = eat(now); return { from: `${t.getUTCFullYear()}-01-01`, to: ymd(t) }; };

const n0 = (v) => (v == null || Number.isNaN(Number(v)) ? '—' : Math.round(Number(v)).toLocaleString('en-GB'));
const n1 = (v) => (v == null || Number.isNaN(Number(v)) ? '—' : Number(v).toLocaleString('en-GB', { maximumFractionDigits: 1 }));
const money = (v, ccy) => (v == null ? '—' : `${ccy || 'TZS'} ${n0(v)}`);
const pct = (v) => (v == null ? '—' : `${n1(v)}%`);
const human = (k) => String(k).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());
const change = (now, before) => {
  if (now == null || before == null || Number(before) === 0) return '';
  const p = ((Number(now) - Number(before)) / Math.abs(Number(before))) * 100;
  return ` (${p >= 0 ? 'up' : 'down'} ${Math.abs(p).toFixed(0)}% on the previous period)`;
};
const bullets = (rows, fmt, max = 5) => (rows || []).slice(0, max).map((r) => `- ${fmt(r)}`);
/** The numbers of a summary (an object, or a list of {label/status, count}) as "- Label: value" lines (pure). */
export function numberLines(x, { limit = 10 } = {}) {
  if (Array.isArray(x)) return x.slice(0, limit).map((r) => `- ${human(r.label ?? r.status ?? r.name ?? r.key ?? '—')}: ${n0(r.count ?? r._count ?? r.value ?? r.total)}`);
  return Object.entries(x || {}).filter(([, v]) => typeof v === 'number').slice(0, limit).map(([k, v]) => `- ${human(k)}: ${n0(v)}`);
}
const lines = (...parts) => parts.flat().filter((l) => l != null && l !== '').join('\n');
/** What is owed and how much of it is overdue, from a report's ageing buckets (pure). */
export const owed = (ageing) => {
  const total = Number(ageing?.total ?? 0);
  return { total, overdue: Math.max(0, total - Number(ageing?.current ?? 0)) };
};

/* ── The quick questions ─────────────────────────────────────────────────── */

const FIN = ['finance', 'overview'];
export const QUICK_QUESTIONS = [
  /* E-Office */
  {
    id: 'office-waiting', modules: ['documents'], tool: 'office_waiting_for_me', question: 'What is waiting for me?',
    input: () => ({}),
    answer: (d) => {
      const items = d.items || [];
      if (!items.length) return 'Nothing is waiting for you in E-Office.';
      return lines(`${items.length} item${items.length === 1 ? '' : 's'} waiting for you${d.counts?.overdue ? `, ${d.counts.overdue} overdue` : ''}:`,
        ...items.slice(0, 10).map((x) => `- ${x.overdue ? 'OVERDUE: ' : ''}${x.what}: ${x.title}${x.reference ? ` (${x.reference})` : ''}${x.due ? `, due ${x.due}` : ''}${x.for ? ` — for ${x.for}` : ''}`),
        items.length > 10 ? `- and ${items.length - 10} more in the Action Centre` : '');
    },
  },
  {
    id: 'office-day', modules: ['documents'], tool: 'office_daily_briefing', question: 'What does my day look like?',
    input: () => ({}),
    answer: (d) => lines(
      d.today?.length ? `Today: ${d.today.map((e) => `${e.title} (${new Date(e.start).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dar_es_Salaam' })})`).join('; ')}.` : 'Nothing in your calendar today.',
      d.toSign?.length ? `- ${d.toSign.length} document${d.toSign.length === 1 ? '' : 's'} to sign` : '',
      d.tasks?.length ? `- ${d.tasks.length} open task${d.tasks.length === 1 ? '' : 's'}${d.tasks.some((t) => t.overdue) ? `, ${d.tasks.filter((t) => t.overdue).length} overdue` : ''}` : '',
      ...(d.deadlines || []).slice(0, 5).map((x) => `- Due ${x.due}: ${x.title}`),
    ),
  },
  {
    id: 'office-overdue-tasks', modules: ['documents'], tool: 'office_tasks', question: 'Which tasks are overdue?',
    input: () => ({}),
    answer: (d) => {
      const late = [...(d.mine || []), ...(d.given || []), ...(d.team || [])].filter((t, i, all) => t.overdue && all.findIndex((x) => x.reference === t.reference) === i);
      if (!late.length) return 'No overdue tasks for you or your team.';
      return lines(`${late.length} overdue task${late.length === 1 ? '' : 's'}:`, ...late.slice(0, 12).map((t) => `- ${t.title} (${t.reference})${t.assignee ? ` — ${t.assignee}` : ''}, due ${t.due}`));
    },
  },
  /* Finance */
  {
    id: 'fin-profit', modules: FIN, tool: 'profit_and_loss', question: 'What is our profit this month?',
    input: monthToDate,
    answer: (d) => {
      const t = d.totals || {}; const c = d.currency;
      return lines(`Net profit this month: ${money(t.netProfit, c)}${change(t.netProfit, d.previous?.totals?.netProfit)}.`,
        `- Revenue: ${money(t.revenue, c)}`, `- Direct costs: ${money(t.direct, c)}`, `- Gross profit: ${money(t.grossProfit, c)} (margin ${pct(d.margins?.gross)})`,
        `- Overheads: ${money(t.overheads, c)}`, `- Net margin: ${pct(d.margins?.net)}`);
    },
  },
  {
    id: 'fin-year', modules: FIN, tool: 'business_overview', question: 'How is this year going so far?',
    input: yearToDate,
    answer: (d) => {
      const t = d.totals || {}; const c = d.currency;
      return lines(`This year to date: revenue ${money(t.revenue, c)}${change(t.revenue, d.previous?.totals?.revenue)}, net profit ${money(t.netProfit, c)} (margin ${pct(d.margins?.net)}).`,
        `- Cash and bank: ${money(d.cash, c)}`, `- Customers owe us: ${money(d.receivables, c)} (overdue ${money(d.overdueAR, c)})`,
        `- We owe suppliers: ${money(d.payables, c)} (overdue ${money(d.overdueAP, c)})`, d.runwayMonths != null ? `- Cash runway: ${n1(d.runwayMonths)} months` : '');
    },
  },
  {
    id: 'fin-overdue-customers', modules: FIN, tool: 'receivables', question: 'Which customers are most overdue?',
    input: () => ({}),
    answer: (d) => {
      const c = d.currency;
      const overdue = [...(d.customers || [])].filter((r) => Number(r.overdue) > 0).sort((a, b) => b.overdue - a.overdue);
      const o = owed(d.ageing);
      return lines(`Customers owe ${money(o.total, c)}; overdue ${money(o.overdue, c)}${d.totals?.overdueInvoices ? ` (${n0(d.totals.overdueInvoices)} invoice${d.totals.overdueInvoices === 1 ? '' : 's'})` : ''}.`,
        overdue.length ? bullets(overdue, (r) => `${r.customer}: ${money(r.overdue, c)} overdue of ${money(r.outstanding, c)}`) : '- No customer is overdue.');
    },
  },
  {
    id: 'fin-payables', modules: ['finance'], tool: 'payables', question: 'What do we owe suppliers?',
    input: () => ({}),
    answer: (d) => {
      const o = owed(d.ageing);
      const t = d.totals || {};
      return lines(`We owe suppliers ${money(o.total, d.currency)}; overdue ${money(o.overdue, d.currency)}${t.overdueBills ? ` (${n0(t.overdueBills)} bill${t.overdueBills === 1 ? '' : 's'})` : ''}.`,
        t.dueNext7Days ? `- Due in the next 7 days: ${money(t.dueNext7Days, d.currency)}` : '',
        bullets((d.suppliers || []).filter((r) => Number(r.outstanding) > 0), (r) => `${r.supplier}: ${money(r.outstanding, d.currency)}${Number(r.overdue) > 0 ? ` (${money(r.overdue, d.currency)} overdue)` : ''}`));
    },
  },
  {
    id: 'fin-cash', modules: ['finance'], tool: 'cash_forecast', question: 'Will cash run short in the next 13 weeks?',
    input: () => ({}),
    answer: (d) => {
      const c = d.currency;
      const short = d.firstShortfall?.expected;
      const low = (d.weeks || []).reduce((m, w) => (w.closingExpected != null && (m == null || w.closingExpected < m.closingExpected) ? w : m), null);
      return lines(short ? `Yes: on the expected forecast cash goes below zero in week ${short.week} (from ${String(short.from).slice(0, 10)}), at ${money(short.closing, c)}.` : 'No: on the expected forecast cash stays above zero for 13 weeks.',
        `- Cash now: ${money(d.opening?.total, c)}`, `- In 13 weeks (expected): ${money(d.closing?.expected, c)}`, `- In 13 weeks (downside): ${money(d.closing?.downside, c)}`,
        low ? `- Lowest point: ${money(low.closingExpected, c)} in week ${low.week}` : '', d.firstShortfall?.downside && !short ? `- On the downside, cash runs short in week ${d.firstShortfall.downside.week}` : '');
    },
  },
  {
    id: 'fin-routes', modules: FIN, tool: 'route_profitability', question: 'Which routes lost money this year?',
    input: yearToDate,
    answer: (d) => {
      const rows = [...(d.routes || [])].sort((a, b) => (a.contribution ?? 0) - (b.contribution ?? 0));
      const losing = rows.filter((r) => Number(r.contribution) < 0);
      return lines(losing.length ? `${losing.length} route${losing.length === 1 ? '' : 's'} lost money this year:` : 'No route lost money this year. Lowest margins:',
        bullets(losing.length ? losing : rows, (r) => `${r.label}: ${money(r.contribution, d.currency)} on ${n0(r.trips)} trips (margin ${pct(r.marginPct)})`));
    },
  },
  {
    id: 'fin-trucks', modules: FIN, tool: 'truck_profitability', question: 'Which trucks are losing money?',
    input: yearToDate,
    answer: (d) => {
      const rows = [...(d.trucks || [])].sort((a, b) => (a.contribution ?? 0) - (b.contribution ?? 0));
      const losing = rows.filter((r) => Number(r.contribution) < 0);
      return lines(losing.length ? `${losing.length} truck${losing.length === 1 ? ' is' : 's are'} losing money this year:` : 'No truck is losing money this year. Lowest margins:',
        bullets(losing.length ? losing : rows, (r) => `${r.registrationNumber}: ${money(r.contribution, d.currency)} (margin ${pct(r.marginPct)}, ${n0(r.completedTrips)} trips)`));
    },
  },
  {
    id: 'fin-budget', modules: ['finance'], tool: 'budget_vs_actual', question: 'Where are we over budget this year?',
    input: (now) => ({ year: eat(now).getUTCFullYear() }),
    answer: (d) => {
      if (!d.budget) return 'There is no budget for this year yet.';
      const over = (d.accounts || []).filter((a) => a.toDateFavourable === false && a.type !== 'INCOME').sort((a, b) => Math.abs(b.toDateVariance) - Math.abs(a.toDateVariance));
      return lines(over.length ? `Over budget so far this year (${d.budget.name}):` : `Nothing is over budget so far this year (${d.budget.name}).`,
        bullets(over, (a) => `${a.label}: actual ${money(a.actualToDate, d.currency)} against ${money(a.budgetToDate, d.currency)} (${money(Math.abs(a.toDateVariance), d.currency)} over)`, 6));
    },
  },

  /* Fuel */
  {
    id: 'fuel-losses', modules: ['fuel', 'overview'], tool: 'fuel_losses', question: 'Which fuel loss cases are open?',
    input: () => ({ status: 'OPEN' }),
    answer: (d) => lines(`Open fuel loss cases: ${n0(d.caseCount)}.`, numberLines(d.byStatus),
      bullets(d.cases, (c) => `${c.number || c.caseNumber || ''} ${c.truck || c.vehicle || ''}${c.excessLitres != null ? ` · ${n0(c.excessLitres)} L over` : ''}${c.status ? ` · ${human(c.status)}` : ''}`.trim())),
  },
  {
    id: 'fuel-efficiency', modules: ['fuel', 'fleet'], tool: 'fuel_efficiency', question: 'Which trucks use the most fuel per 100 km this year?',
    input: (now) => ({ groupBy: 'vehicle', ...yearToDate(now) }),
    answer: (d) => {
      const rows = [...(d.rows || [])].filter((r) => r.lPer100 != null).sort((a, b) => b.lPer100 - a.lPer100);
      return rows.length ? lines('Most fuel per 100 km this year:', bullets(rows, (r) => `${r.name}: ${n1(r.lPer100)} L/100 km over ${n0(r.km)} km${Number(r.excessLitres) > 0 ? ` (${n0(r.excessLitres)} L over expected)` : ''}`)) : 'No fuel use with distance recorded this year yet.';
    },
  },
  {
    id: 'fuel-advice', modules: ['fuel', 'fleet'], tool: 'fuel_stop_advice', question: 'On our busiest route, where should trucks buy fuel to pay least?',
    // The busiest saved route first, then the fuel stop advice for it.
    async run(req, now, scope) {
      if (!(await allowedTools(req, scope)).includes('saved_routes') && !(await allowedTools(req, 'fleet')).includes('saved_routes')) return null;
      const routes = (await TOOLS.saved_routes.run(req, {})).data?.routes || [];
      const busiest = [...routes].sort((a, b) => b.trips - a.trips)[0];
      if (!busiest) return { period: 'current', data: { none: true } };
      const out = await TOOLS.fuel_stop_advice.run(req, { route: busiest.name });
      return { ...out, data: { ...out.data, busiest: busiest.name, trips: busiest.trips } };
    },
    answer: (d) => {
      if (d.none) return 'There are no saved routes yet.';
      const buy = (d.stops || []).filter((s) => Number(s.litres) > 0);
      return lines(`Busiest route: ${d.busiest} (${n0(d.trips)} trips). Cheapest plan:`,
        buy.length ? bullets(buy, (s) => `${s.name}: buy ${n0(s.litres)} L at ${n0(s.price)} a litre`, 8) : '- No refuel stops with prices on this route.',
        d.savingPerLitre ? `Saves about ${n0(d.savingPerLitre)} a litre against the current plan.` : '', (d.warnings || []).length ? `Note: ${d.warnings[0]}` : '');
    },
  },
  {
    id: 'fuel-unpriced', modules: ['fuel'], tool: 'route_fuel_plans', question: 'Which routes have refuel stops without a fuel price?',
    input: () => ({}),
    answer: (d) => {
      const rows = (d.routes || []).map((r) => ({ name: r.name, stops: (r.refuelStops || []).filter((s) => s.pricePerLitre == null) })).filter((r) => r.stops.length);
      return rows.length ? lines(`${rows.length} route${rows.length === 1 ? ' has' : 's have'} refuel stops without a price:`, bullets(rows, (r) => `${r.name}: ${r.stops.map((s) => s.stationName || s.locationName).join(', ')}`, 8)) : 'Every refuel stop has a fuel price.';
    },
  },
  {
    id: 'fuel-cheapest', modules: ['fuel', 'fleet'], tool: 'fuel_prices', question: 'Where is diesel cheapest right now?',
    input: () => ({}),
    answer: (d) => {
      const rows = [...(d.prices || [])].filter((p) => p.pricePerLitre != null).sort((a, b) => a.pricePerLitre - b.pricePerLitre);
      return rows.length ? lines(`Cheapest ${String(d.fuelType || 'diesel').toLowerCase()} now: ${rows[0].place} at ${money(rows[0].pricePerLitre, rows[0].currency)} a litre.`, bullets(rows.slice(1), (p) => `${p.place}: ${money(p.pricePerLitre, p.currency)}`, 4)) : 'No fuel prices are recorded yet.';
    },
  },
  {
    id: 'fleet-routes-no-plan', modules: ['fleet', 'fuel'], tool: 'saved_routes', question: 'Which routes have no fuel plan?',
    input: () => ({}),
    answer: (d) => {
      const rows = (d.routes || []).filter((r) => !r.plannedFuelLitres && !r.fuelStandardKmPerL);
      return rows.length ? lines(`${rows.length} route${rows.length === 1 ? ' has' : 's have'} no fuel plan:`, bullets(rows, (r) => `${r.name}${r.trips ? ` (${n0(r.trips)} trips)` : ''}`, 8)) : 'Every route has a fuel plan.';
    },
  },

  /* Stores */
  {
    id: 'stores-attention', modules: ['stores', 'overview'], tool: 'stores_overview', question: 'What needs attention in the stores today?',
    input: () => ({}),
    answer: (d) => lines('Stores today:', `- Items at or below reorder level: ${n0(d.lowCount)}`, `- Slow-moving items: ${n0(d.slowCount)}`,
      `- Requisitions waiting for approval: ${n0(d.pendingApproval)}`, `- Ready to issue: ${n0(d.toIssue)}`, `- Waiting for stock: ${n0(d.waitingStock)}`,
      `- Receipts not yet billed: ${n0(d.unbilledReceipts)}`, d.purchasing ? `- Purchases to approve: ${n0(d.purchasing.awaitingApproval)}, to order: ${n0(d.purchasing.toOrder)}, open orders: ${n0(d.purchasing.openOrders)}` : ''),
  },
  {
    id: 'stores-low', modules: ['stores', 'workshop'], tool: 'stock_items', question: 'Which items are at or below reorder level?',
    input: () => ({ filter: 'low', search: '' }),
    answer: (d) => (d.itemCount ? lines(`${n0(d.itemCount)} item${d.itemCount === 1 ? ' is' : 's are'} at or below reorder level:`, bullets(d.items, (i) => `${i.name}${i.sku ? ` (${i.sku})` : ''}: ${n1(i.onHand)} ${i.unit || ''} on hand, reorder at ${n1(i.reorderLevel)}`, 8)) : 'No item is at or below its reorder level.'),
  },
  {
    id: 'stores-usage', modules: ['stores', 'workshop'], tool: 'item_usage', question: 'What did the workshop use this month?',
    input: monthToDate,
    answer: (d) => {
      const issued = (d.items || []).map((i) => ({ item: i.item, unit: i.unit, ...(i.byKind?.ISSUE || i.byKind?.ISSUED || {}) })).filter((i) => i.value > 0 || i.quantity > 0);
      return lines(`Issued from the stores this month (${n0(d.movements)} movements):`, issued.length ? bullets(issued, (i) => `${i.item}: ${n1(i.quantity)} ${i.unit || ''} (${n0(i.value)})`, 6) : '- Nothing issued yet.',
        (d.trucks || []).length ? ['Trucks using most:', ...bullets(d.trucks, (t) => `${t.truck}: ${n0(t.value)} over ${n0(t.issues)} issues`, 4)] : []);
    },
  },
  {
    id: 'stores-control', modules: ['stores'], tool: 'stock_control', question: 'Which items run out most often, and is any stock dead?',
    input: yearToDate,
    answer: (d) => lines((d.stockOuts || []).length ? ['Run out most often this year:', ...bullets(d.stockOuts, (s) => `${s.name}: ${n0(s.times)} times, ${n0(s.daysOut)} days out${s.outNow ? ' (out now)' : ''}`)] : 'No stock-outs this year.',
      (d.deadStock || []).length ? ['Dead stock:', ...bullets(d.deadStock, (s) => `${s.name}: ${n1(s.quantity)} ${s.unit || ''} (${n0(s.value)}), idle ${n0(s.idleDays)} days`)] : 'No dead stock.'),
  },
  {
    id: 'stores-orders', modules: ['stores'], tool: 'purchasing', question: 'Which purchase orders are still waiting for delivery?',
    input: () => ({ status: 'OPEN' }),
    answer: (d) => (d.orderCount ? lines(`${n0(d.orderCount)} purchase order${d.orderCount === 1 ? ' is' : 's are'} waiting for delivery:`, bullets(d.orders, (o) => `${o.number} · ${o.supplier || '—'} · ${money(o.toReceive, o.currency)} to receive · ordered ${o.date}`, 8)) : 'No purchase order is waiting for delivery.'),
  },
  {
    id: 'stores-suppliers', modules: ['stores'], tool: 'suppliers', question: 'Which suppliers deliver on time, and which are unreliable?',
    input: () => ({}),
    answer: (d) => {
      const rated = (d.suppliers || []).filter((s) => s.performance?.onTimePct != null).sort((a, b) => b.performance.onTimePct - a.performance.onTimePct);
      if (!rated.length) return 'No supplier has delivered against an order with a due date yet.';
      return lines('On-time delivery, best first:', bullets(rated.slice(0, 3), (s) => `${s.name}: ${s.performance.onTimePct}% on time${s.performance.fillRatePct != null ? `, ${s.performance.fillRatePct}% filled` : ''}`, 3),
        rated.length > 3 ? ['Least reliable:', ...bullets(rated.slice(-3).reverse(), (s) => `${s.name}: ${s.performance.onTimePct}% on time`, 3)] : []);
    },
  },
  {
    id: 'stores-quotes', modules: ['stores'], tool: 'quotations', question: 'Which quotes are we still waiting for?',
    input: () => ({ status: 'OPEN' }),
    answer: (d) => {
      const waiting = (d.requests || []).map((r) => ({ ...r, missing: (r.quotes || []).filter((q) => !q.complete || /REQUESTED|PENDING|SENT/i.test(String(q.status))) })).filter((r) => r.missing.length);
      return waiting.length ? lines(`Waiting for quotes on ${waiting.length} request${waiting.length === 1 ? '' : 's'}:`, bullets(waiting, (r) => `${r.number} ${r.title || ''}: ${r.missing.map((q) => q.supplier).join(', ')}${r.dueAt ? ` (due ${r.dueAt})` : ''}`, 6)) : 'No quotes are outstanding.';
    },
  },

  /* Compliance */
  {
    id: 'comp-blocked', modules: ['compliance', 'overview'], tool: 'compliance_overview', question: 'Which trucks cannot be dispatched because of documents?',
    input: () => ({}),
    answer: (d) => {
      if (d.needsCompany) return 'Pick a company first: compliance is kept per company.';
      const blocking = [...(d.dueNext || []), ...(d.missing || [])].filter((r) => r.blocksTrip);
      return lines('Compliance now:', numberLines(d.summary, { limit: 10 }),
        blocking.length ? ['Blocking trips:', ...bullets(blocking, (r) => `${r.owner || '—'}: ${r.document} ${r.status ? `(${human(r.status)})` : ''}`.trim(), 8)] : []);
    },
  },
  {
    id: 'comp-renewals', modules: ['compliance'], tool: 'compliance_renewals', question: 'Which renewals are overdue, and who owns them?',
    input: () => ({}),
    answer: (d, out, now) => {
      const today = ymd(eat(now));
      const overdue = (d.tasks || []).filter((t) => t.dueAt && t.dueAt < today);
      return overdue.length ? lines(`${overdue.length} renewal${overdue.length === 1 ? ' is' : 's are'} overdue:`, bullets(overdue, (t) => `${t.owner || '—'}: ${t.document}${t.expiryDate ? ` (expires ${t.expiryDate})` : ''} · due ${t.dueAt}${t.booking ? ` · trip waiting: ${t.booking.number}` : ''}`, 8)) : `No renewal is overdue (${n0(d.total)} open).`;
    },
  },

  /* SHEQ */
  {
    id: 'sheq-critical', modules: ['sheq', 'overview'], tool: 'sheq_open_cases', question: 'Which SHEQ cases are critical or overdue?',
    input: () => ({}),
    answer: (d) => lines('SHEQ cases needing attention:', numberLines(d.counts),
      (d.critical || []).length ? ['Critical:', ...bullets(d.critical, (c) => `${c.reportNumber} · ${c.categoryLabel || human(c.serviceArea)}${c.truck ? ` · ${c.truck}` : ''} · ${human(c.status)}`)] : [],
      (d.overdue || []).length ? ['Past their resolve time:', ...bullets(d.overdue, (c) => `${c.reportNumber} · ${c.categoryLabel || human(c.serviceArea)} · due ${c.resolveBy}`)] : []),
  },
  {
    id: 'sheq-month', modules: ['sheq'], tool: 'sheq_overview', question: 'How is safety this month?',
    input: () => ({}),
    answer: (d) => lines('Safety this month:', d.thisMonth ? [`- Incidents: ${n0(d.thisMonth.incidentsMonth)}`, `- Lost-time cases: ${n0(d.thisMonth.lostTimeMonth)}`, `- Environmental: ${n0(d.thisMonth.envMonth)}`,
      `- Quality: ${n0(d.thisMonth.qualityMonth)}`, `- Corrective actions open: ${n0(d.thisMonth.capaOpen)} (overdue ${n0(d.thisMonth.capaOverdue)})`] : numberLines(d.kpis),
    d.safety?.daysSinceLastInjury != null ? `- Days since the last injury: ${n0(d.safety.daysSinceLastInjury)}` : ''),
  },
  {
    id: 'sheq-actions', modules: ['sheq'], tool: 'sheq_actions', question: 'Which corrective actions are overdue?',
    input: () => ({ mine: false }),
    answer: (d) => {
      const late = (d.actions || []).filter((a) => a.overdue);
      return lines(`Open corrective actions: ${n0(d.open)}, overdue: ${n0(d.overdue)}.`, bullets(late, (a) => `${a.actionNumber}: ${a.description}${a.due ? ` · due ${a.due}` : ''}${a.responsibleDept ? ` · ${a.responsibleDept}` : ''}`, 6));
    },
  },

  /* Workshop */
  {
    id: 'ws-grounded', modules: ['workshop', 'overview'], tool: 'workshop_open_jobs', question: 'Which trucks are in the workshop, and why?',
    input: () => ({}),
    answer: (d) => lines(`Open job cards: ${n0(d.openJobs)}${d.notYetJobCardCount ? `; ${n0(d.notYetJobCardCount)} reported problems not yet a job card` : ''}.`,
      bullets(d.jobs, (j) => `${j.truck || '—'} · ${j.jobNumber} · ${human(j.status)}${j.safetyCritical ? ' · safety critical' : ''}${j.description ? ` · ${j.description}` : ''}${j.expectedReady ? ` · ready ${j.expectedReady}` : ''}`, 6)),
  },
  {
    id: 'ws-services', modules: ['workshop'], tool: 'workshop_services_due', question: 'Which services are overdue?',
    input: () => ({}),
    answer: (d) => lines(`Services overdue: ${n0(d.overdue)}, due soon: ${n0(d.due)}.`, bullets((d.services || []).filter((s) => s.status === 'OVERDUE'), (s) => `${s.truck || '—'}: ${s.taskName}${s.dueInKm != null && s.dueInKm < 0 ? ` (${n0(-s.dueInKm)} km over)` : ''}${s.dueInDays != null && s.dueInDays < 0 ? ` (${n0(-s.dueInDays)} days over)` : ''}`, 8)),
  },
  {
    id: 'ws-month', modules: ['workshop'], tool: 'workshop_overview', question: 'How is the workshop doing this month?',
    input: monthToDate,
    answer: (d) => lines('Workshop this month:', numberLines(d.kpis, { limit: 8 }), typeof d.firstFixRate === 'number' ? `- First-fix rate: ${pct(d.firstFixRate)}` : '', numberLines(d.alerts, { limit: 5 })),
  },
  {
    id: 'ws-costs', modules: ['workshop'], tool: 'workshop_costs', question: 'Which trucks cost most to maintain this year?',
    input: yearToDate,
    answer: (d) => ((d.costPerTruck || []).length ? lines(`Workshop cost this year: ${money(d.summary?.total ?? d.summary?.totalCost, d.currency)}. Costing most:`, bullets(d.costPerTruck, (t) => `${t.truck}: ${money(t.total, d.currency)} over ${n0(t.jobs)} jobs${t.costPerKm != null ? ` (${n1(t.costPerKm)} per km)` : ''}`)) : 'No workshop costs recorded this year yet.'),
  },

  /* ICT */
  {
    id: 'ict-issues', modules: ['ict', 'overview'], tool: 'ict_overview', question: 'How many ICT issues are open, and are any past SLA?',
    input: () => ({ days: 30 }),
    answer: (d) => lines('ICT, last 30 days:', numberLines(d.cards, { limit: 10 })),
  },
  {
    id: 'ict-renewals', modules: ['ict'], tool: 'ict_renewals', question: 'Which subscriptions renew in the next 30 days?',
    input: () => ({ days: 30 }),
    answer: (d) => (d.count ? lines(`${n0(d.count)} subscription${d.count === 1 ? ' renews' : 's renew'} in the next 30 days${d.overdue ? ` (${n0(d.overdue)} already past)` : ''}:`, bullets(d.subscriptions, (s) => `${s.name}: ${s.renewalDate}${s.cost != null ? ` · ${n0(s.cost)}` : ''}${s.request ? ` · request ${human(s.request.status)}` : ' · no payment request yet'}`, 8)) : 'Nothing renews in the next 30 days.'),
  },
  {
    id: 'ict-spend', modules: ['ict'], tool: 'ict_spend', question: 'How much have we spent on ICT this year?',
    input: () => ({ from: '', to: '' }),
    answer: (d) => lines(`ICT spend this year (${d.currency || 'TZS'}):`, numberLines(d.summary, { limit: 8 })),
  },
  {
    id: 'ict-assets', modules: ['ict'], tool: 'ict_assets', question: 'How many assets are in stock or in repair?',
    input: () => ({ type: '', status: '', search: '' }),
    answer: (d) => lines(`ICT assets: ${n0(d.total)}.`, d.byStatus ? numberLines(d.byStatus) : []),
  },

  /* HR */
  {
    id: 'hr-headcount', modules: ['hr', 'overview'], tool: 'hr_overview', question: 'What is our headcount?',
    input: () => ({}),
    answer: (d) => lines(typeof d.headcount === 'number' ? `Headcount: ${n0(d.headcount)}.` : ['Headcount:', ...numberLines(d.headcount, { limit: 8 })], d.pendingLeave != null ? `- Leave requests waiting: ${n0(d.pendingLeave)}` : ''),
  },
  {
    id: 'hr-leave', modules: ['hr', 'overview'], tool: 'leave_overview', question: 'Who is on leave today, by department?',
    input: () => ({ year: 0 }),
    answer: (d) => lines(`On leave today: ${n0(d.onLeaveToday)}.`, Object.entries(d.byDepartment || {}).slice(0, 8).map(([k, v]) => `- ${k || 'No department'}: ${n0(v)}`)),
  },
  {
    id: 'hr-attendance', modules: ['hr'], tool: 'attendance_day', question: 'How was attendance today?',
    input: () => ({ date: '' }),
    answer: (d) => lines('Attendance today:', numberLines(d.byStatus), d.openExceptions != null ? `- Open exceptions: ${n0(Array.isArray(d.openExceptions) ? d.openExceptions.length : d.openExceptions)}` : '', d.overtimeHours != null ? `- Overtime hours: ${n1(d.overtimeHours)}` : ''),
  },
  {
    id: 'hr-payroll', modules: ['hr'], tool: 'payroll_runs', question: 'What did the last payroll cost?',
    input: () => ({}),
    answer: (d) => {
      const r = (d.runs || [])[0];
      return r ? lines(`Latest payroll ${r.reference || ''} (${r.period || r.created}, ${human(r.status)}): ${n0(r.employeeCount)} people.`, `- Gross: ${money(r.totalGross, r.currency)}`, `- Net pay: ${money(r.totalNet, r.currency)}`, `- PAYE: ${money(r.totalPaye, r.currency)}`, `- Employer cost: ${money(r.totalEmployerCost, r.currency)}`) : 'No payroll run yet.';
    },
  },
  {
    id: 'hr-advances', modules: ['hr'], tool: 'advances_loans', question: 'How much is outstanding on advances and loans?',
    input: () => ({}),
    answer: (d) => lines('Salary advances:', numberLines(d.advances, { limit: 6 }), 'Staff loans:', numberLines(d.loans, { limit: 6 })),
  },

  /* Treasury */
  {
    id: 'tr-cash', modules: ['treasury'], tool: 'treasury_overview', question: 'How much cash do we have, and how much is available?',
    input: () => ({}),
    answer: (d) => (d.enabled === false ? null : lines(
      'Cash now:',
      Object.keys(d.cash || {}).map((c) => `- ${c}: ${money(d.cash[c], c)} in the accounts, ${money(d.available?.[c], c)} available, ${money(d.committed?.[c], c)} committed`),
      Object.entries(d.flows || {}).map(([c, f]) => `- This month (${c}): in ${money(f.inflows, c)}, out ${money(f.outflows, c)}, net ${money(f.net, c)}`),
    )),
  },
  {
    id: 'tr-queue', modules: ['treasury'], tool: 'treasury_queue', question: 'What is waiting to be paid, and what is overdue?',
    input: () => ({}),
    answer: (d) => (!d.count ? 'Nothing is waiting in the Treasury queue.' : lines(
      `${n0(d.waitingCount)} payment${d.waitingCount === 1 ? '' : 's'} waiting for Treasury, ${n0(d.inPaymentCount)} already in a prepared payment; ${n0(d.overdueCount)} overdue, ${n0(d.urgentCount)} urgent.`,
      'By kind:', bullets(d.byKind, (k) => `${k.group}: ${n0(k.count)} · ${money(k.amount, k.currency)}`, 6),
      (d.mostOverdue || []).length ? ['Most overdue:', ...bullets(d.mostOverdue, (r) => `${r.number} (${r.kind}${r.payee ? `, ${r.payee}` : ''}): ${money(r.outstanding, r.currency)} due ${r.dueDate}`, 5)] : [],
    )),
  },
  {
    id: 'tr-release', modules: ['treasury'], tool: 'treasury_payments', question: 'Which payments are waiting for release?',
    input: () => ({}),
    answer: (d) => {
      const waiting = (d.payments || []).filter((p) => p.status === 'awaiting release');
      return waiting.length ? lines(`${n0(waiting.length)} payment${waiting.length === 1 ? ' is' : 's are'} waiting for release:`, bullets(waiting, (p) => `${p.number}: ${money(p.total, p.currency)}, ${p.lines} line${p.lines === 1 ? '' : 's'}, ${p.releaseSteps} steps done${p.payOn ? `, pay on ${p.payOn}` : ''}`, 8)) : 'No payment is waiting for release.';
    },
  },
  {
    id: 'tr-alerts', modules: ['treasury'], tool: 'treasury_liquidity', question: 'Are there any liquidity alerts?',
    input: () => ({}),
    answer: (d) => ((d.alerts || []).length ? lines(`${n0(d.alerts.length)} alert${d.alerts.length === 1 ? '' : 's'}:`, bullets(d.alerts, (a) => `${human(a.severity)}: ${a.title}${a.company ? ` (${a.company})` : ''}. ${a.message}`, 8)) : 'No liquidity alerts: every account is above its minimum and nothing is overdue.'),
  },
  {
    id: 'tr-loans', modules: ['treasury'], tool: 'treasury_financing', question: 'What do we owe on loans, and what is due next?',
    input: () => ({}),
    answer: (d) => ((d.facilities || []).length ? lines('Loans and facilities:', bullets(d.facilities.filter((f) => f.status === 'ACTIVE'), (f) => `${f.name} (${f.lender}): ${money(f.drawn, f.currency)} drawn of ${money(f.limit, f.currency)}, ${n1(f.utilisation)}% used${f.next ? `; next ${money(f.next.amount, f.currency)} on ${f.next.dueDate}` : ''}${f.overdue?.count ? `; ${money(f.overdue.amount, f.currency)} OVERDUE` : ''}`, 8)) : 'No loans or facilities are recorded in Treasury.'),
  },
];

const BY_ID = Object.fromEntries(QUICK_QUESTIONS.map((q) => [q.id, q]));
// The home dashboard's assistant covers the whole business: every quick question, home ones first.
const inModule = (q, scope) => scope === 'overview' || q.modules.includes(scope);

/** The quick questions this user can ask in a module: the ones whose report they can read. */
export async function quickQuestionsFor(req, module, { limit = 6 } = {}) {
  const scope = moduleScope(module);
  if (!scope) return [];
  const allowed = new Set(await allowedTools(req, scope));
  const fits = QUICK_QUESTIONS.filter((q) => inModule(q, scope) && allowed.has(q.tool));
  const ordered = scope === 'overview' ? [...fits.filter((q) => q.modules.includes('overview')), ...fits.filter((q) => !q.modules.includes('overview'))] : fits;
  return ordered.slice(0, limit).map((q) => ({ id: q.id, question: q.question }));
}

/**
 * Answer a quick question by its id, from its report, without Claude; null when
 * the id is unknown here, the user cannot read the report, or it has nothing to say.
 */
export async function quickAnswer(req, quickId, { module = 'overview', now = new Date() } = {}) {
  const scope = moduleScope(module);
  const q = BY_ID[quickId];
  if (!scope || !q || !inModule(q, scope) || !TOOLS[q.tool]) return null;
  if (!(await allowedTools(req, scope)).includes(q.tool)) return null;
  let out;
  try {
    out = q.run ? await q.run(req, now, scope) : await TOOLS[q.tool].run(req, q.input(now));
  } catch {
    return null; // the report failed: let Claude try
  }
  if (!out) return null;
  let answer;
  try { answer = q.answer(out.data || {}, out, now); } catch { answer = null; }
  if (!answer) return null;
  const tool = TOOLS[q.tool];
  return {
    answer,
    question: q.question,
    sources: [{ n: 1, tool: q.tool, page: tool.page, period: out.period, link: out.link || tool.link }],
    caveats: out.caveats || [],
    quick: true,
    rule: q.id,
    module: scope,
  };
}
