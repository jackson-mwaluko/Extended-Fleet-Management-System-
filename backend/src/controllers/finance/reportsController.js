/*
 * Finance → management reporting on existing Trips, Trucks and Routes:
 * the dashboard, trip / truck / route profitability, alerts and exports.
 * Filters: from, to, currency, vehicleId, routeId, clientId, driverId, status.
 */
import { lossesSummary } from '../../services/finance/losses.service.js';
import prisma from '../../config/prisma.js';
import { unbilledSummary } from '../../services/finance/billing.service.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { buildListWorkbook, sendWorkbook } from '../../utils/exporter.js';
import {
  COST_GROUPS, COST_GROUP_KEYS, OPEN_INVOICE_STATUSES, PAYABLE_BILL_STATUSES, REVENUE_TRIP_STATUSES,
} from '../../services/finance/constants.js';
import {
  D, ageing, convertedSum, daysOverdue, monthsBetween, periodOf, rangeFromQuery, round2, sumByGroup, truckStatements,
} from '../../services/finance/money.js';
import {
  TRIP_SELECT, converterFor, distanceForTrips, loadCostLines, loadRevenueLines, tripRevenueDate,
} from '../../services/finance/ledger.service.js';
import { allocateMaintenance, driverNames, rollup, tripFinancials } from '../../services/finance/tripFinance.service.js';
import { tripFuelPlan } from '../../services/finance/fuelPlan.service.js';
import { audit, financeScope } from '../../services/finance/guards.js';
import { costLinesFor } from '../../services/finance/payrollPrivacy.service.js';
import { cachedFinanceData } from '../../middleware/financeReadCache.js';
import { cached, scopeKey, TTL } from '../../utils/ttlCache.js';

const focusCompany = (req) => req.actingCompanyId || req.user?.companyId || null;
const OPEN_TRIP_EXCLUDE = ['CANCELLED', 'DRAFT', 'DECLINED'];
const ACTIVE_TRIP_STATUSES = ['ACCEPTED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'ALLOCATED', 'LOADING', 'LOADED', 'DEPARTED', 'IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'ARRIVED', 'OFFLOADING'];

async function context(req) {
  const [companyWhere, fx] = await Promise.all([financeScope(req), converterFor(focusCompany(req), req.query.currency)]);
  const { from, to } = rangeFromQuery(req.query);
  return { companyWhere, from, to, ...fx };
}

/** Trip-level filters from the query string (truck, route, customer, driver, status). */
export function tripFilters(query = {}) {
  const where = {};
  if (query.vehicleId) where.vehicleId = String(query.vehicleId);
  if (query.routeId) where.routeId = String(query.routeId);
  if (query.clientId) where.clientId = String(query.clientId);
  if (query.driverId) where.driverId = String(query.driverId);
  if (query.status) where.status = String(query.status);
  return where;
}
const hasTripFilter = (query) => ['routeId', 'clientId', 'driverId', 'status'].some((k) => query[k]);

/** Trips allocated in the window (trip profitability list). */
async function tripsAllocatedIn({ companyWhere, from, to }, query, take = 500) {
  return prisma.trip.findMany({
    where: {
      ...companyWhere,
      deletedAt: null,
      status: { notIn: OPEN_TRIP_EXCLUDE },
      ...tripFilters(query),
      OR: [{ allocationDate: { gte: from, lte: to } }, { allocationDate: null, createdAt: { gte: from, lte: to } }],
    },
    select: TRIP_SELECT,
    orderBy: { createdAt: 'desc' },
    take,
  });
}

/** Trips delivered in the window (route / truck / dashboard profitability). */
async function tripsDeliveredIn({ companyWhere, from, to }, query, take = 3000) {
  const range = { gte: from, lte: to };
  return prisma.trip.findMany({
    where: {
      ...companyWhere,
      deletedAt: null,
      status: { in: REVENUE_TRIP_STATUSES },
      ...tripFilters(query),
      AND: [{
        OR: [
          { offloadedAt: range },
          { offloadedAt: null, actualArrival: range },
          { offloadedAt: null, actualArrival: null, closedAt: range },
          { offloadedAt: null, actualArrival: null, closedAt: null, updatedAt: range },
        ],
      }],
    },
    select: TRIP_SELECT,
    take,
  });
}

const strip = ({ _lines, ...row }) => row;

async function vehiclesIn(companyWhere, vehicleId = null) {
  return prisma.vehicle.findMany({
    where: { ...companyWhere, deletedAt: null, ...(vehicleId ? { id: vehicleId } : {}) },
    select: { id: true, registrationNumber: true, make: true, model: true },
    orderBy: { registrationNumber: 'asc' },
  });
}

/* ── Trip profitability ───────────────────────────────────────────────────── */

/** Every trip allocated in the window, costed (before any quick filter). */
async function allTripRows(req, ctx) {
  const trips = await tripsAllocatedIn(ctx, req.query);
  let rows = await tripFinancials(trips, ctx);
  if (ctx.settings.workshopAllocation === 'DISTANCE') {
    const general = (await loadCostLines(ctx.companyWhere, { from: ctx.from, to: ctx.to })).filter((l) => l.source === 'WORKSHOP_JOB' && !l.tripId);
    rows = allocateMaintenance(rows, general, ctx.convert);
  }
  return rows;
}

// The quick filters on the trip list, and how a trip qualifies for each.
export const TRIP_QUICK_FILTERS = {
  over: (r) => r.overBudget,
  nobudget: (r) => r.noBudget,
  loss: (r) => r.contribution != null && r.contribution < 0,
  pending: (r) => r.pendingCount > 0,
  documents: (r) => r.missingReceipts > 0 || r.unreconciledFuel > 0,
  unreconciled: (r) => r.delivered && r.reconciliation.status !== 'RECONCILED',
};
const quickFilter = (rows, f) => (TRIP_QUICK_FILTERS[f] ? rows.filter(TRIP_QUICK_FILTERS[f]) : rows);

async function tripRows(req, ctx) {
  return quickFilter(await allTripRows(req, ctx), req.query.filter);
}

const sum = (rows, key) => round2(rows.reduce((s, r) => s.plus(D(r[key] || 0)), D(0)));

function tripTotals(rows) {
  const totals = {
    trips: rows.length,
    delivered: rows.filter((r) => r.delivered).length,
    budget: sum(rows, 'budget'),
    actual: sum(rows, 'totalCost'),
    fuel: sum(rows, 'fuelCost'),
    revenue: sum(rows, 'revenue'),
    pending: sum(rows, 'pendingAmount'),
    overBudget: rows.filter((r) => r.overBudget).length,
    km: sum(rows, 'distanceKm'),
    plannedContribution: sum(rows.filter((r) => r.estimate), 'estimateContribution'),
  };
  totals.variance = round2(D(totals.actual).minus(D(totals.budget)));
  totals.contribution = round2(D(totals.revenue).minus(D(totals.actual)));
  totals.marginPct = totals.revenue > 0 ? round2(D(totals.contribution).div(D(totals.revenue)).mul(100)) : null;
  totals.costPerKm = totals.km > 0 ? round2(D(totals.actual).div(D(totals.km))) : null;
  totals.revenuePerKm = totals.km > 0 && totals.revenue > 0 ? round2(D(totals.revenue).div(D(totals.km))) : null;
  return totals;
}

export const tripCosting = asyncHandler(async (req, res) => {
  const ctx = await context(req);
  const all = (await allTripRows(req, ctx)).map((r) => ({ ...r, estimateContribution: r.estimate?.contribution ?? 0 }));
  const rows = quickFilter(all, req.query.filter);
  const totals = tripTotals(rows);
  // How many trips each quick filter would show.
  const counts = Object.fromEntries([['all', all.length], ...Object.entries(TRIP_QUICK_FILTERS).map(([k, fn]) => [k, all.filter(fn).length])]);

  // Day by day (month by month beyond ~2 months), by the trip's allocation date.
  const span = ctx.to.getTime() - ctx.from.getTime();
  const daily = span <= 62 * 864e5;
  const bucketOf = (d) => (daily ? new Date(new Date(d).getTime() + 3 * 36e5).toISOString().slice(0, 10) : periodOf(d));
  const buckets = [];
  if (daily) {
    for (let t = new Date(ctx.from.getTime() + 3 * 36e5); t <= new Date(ctx.to.getTime() + 3 * 36e5); t = new Date(t.getTime() + 864e5)) buckets.push(t.toISOString().slice(0, 10));
  } else buckets.push(...monthsBetween(ctx.from, ctx.to));
  const series = buckets.map((bk) => {
    const inB = rows.filter((r) => bucketOf(r.date) === bk);
    const revenue = sum(inB, 'revenue');
    const cost = sum(inB, 'totalCost');
    return { bucket: bk, trips: inB.length, revenue, cost, budget: sum(inB, 'budget'), contribution: round2(D(revenue).minus(D(cost))) };
  });

  // Where the trips' money goes, by cost group.
  const costMix = COST_GROUP_KEYS.map((g) => ({ group: g, label: COST_GROUPS[g], amount: round2(rows.reduce((s2, r) => s2.plus(D(r.costGroups?.[g] || 0)), D(0))) })).filter((g) => g.amount > 0);

  // The same length of time just before, for the "vs last period" changes.
  const prevTo = new Date(ctx.from.getTime() - 1);
  const prevFrom = new Date(prevTo.getTime() - span);
  const prevReq = Object.assign(Object.create(Object.getPrototypeOf(req)), req, { query: { ...req.query, from: prevFrom.toISOString(), to: prevTo.toISOString() } });
  const prevCtx = { ...ctx, from: prevFrom, to: prevTo };
  const previous = { from: prevFrom, to: prevTo, ...tripTotals(quickFilter((await allTripRows(prevReq, prevCtx)).map((r) => ({ ...r, estimateContribution: r.estimate?.contribution ?? 0 })), req.query.filter)) };

  res.json({
    success: true,
    data: {
      currency: ctx.currency, from: ctx.from, to: ctx.to, tolerancePct: Number(ctx.settings.budgetTolerancePct || 0), workshopAllocation: ctx.settings.workshopAllocation || 'NONE',
      totals, previous, counts, series: { granularity: daily ? 'DAY' : 'MONTH', points: series }, costMix,
      rows: rows.map(({ estimateContribution, ...r }) => strip(r)),
    },
  });
});

export const tripCostDetail = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const trip = await prisma.trip.findFirst({ where: { ...companyWhere, id: req.params.tripId }, select: TRIP_SELECT });
  if (!trip) throw ApiError.notFound('Trip not found');
  const fx = await converterFor(trip.companyId, req.query.currency);
  const [row] = await tripFinancials([trip], fx);
  const [fuel, review, expenses] = await Promise.all([
    tripFuelPlan(trip.id),
    prisma.tripFinancialReview.findUnique({ where: { tripId: trip.id } }).catch(() => null),
    prisma.tripExpense.findMany({ where: { tripId: trip.id }, orderBy: { createdAt: 'asc' }, include: { history: { orderBy: { createdAt: 'asc' } } } }),
  ]);
  const label = (l) => ({ ...l, groupLabel: COST_GROUPS[l.group] || l.group });
  res.json({
    success: true,
    data: {
      currency: fx.currency,
      ...strip(row),
      budgetLines: row._lines.budget,
      actualLines: row._lines.approved.map(label),
      pendingLines: row._lines.pending.map(label),
      fuel: fuel && { ...fuel, requests: undefined, transactions: fuel.transactions },
      review,
      expenses,
    },
  });
});

/* ── Truck profitability ──────────────────────────────────────────────────── */

async function reportPeriod(ctx, query) {
  const [revenue, costs] = await Promise.all([
    loadRevenueLines(ctx.companyWhere, ctx.from, ctx.to, tripFilters(query)),
    loadCostLines(ctx.companyWhere, { from: ctx.from, to: ctx.to }),
  ]);
  // Route, customer, driver and status filters count costs of the matching trips.
  if (!hasTripFilter(query)) return { revenue, costs };
  const tripIds = new Set(revenue.map((line) => line.tripId));
  return { revenue, costs: costs.filter((line) => line.tripId && tripIds.has(line.tripId)) };
}

async function truckData(req, ctxIn = null, { period = null, includeEstimates = true } = {}) {
  const ctx = ctxIn || await context(req);
  const [vehicles, { revenue: trips, costs: scopedCosts }, allTrips] = await Promise.all([
    vehiclesIn(ctx.companyWhere, req.query.vehicleId),
    period ?? reportPeriod(ctx, req.query),
    includeEstimates ? prisma.trip.groupBy({ by: ['vehicleId'], where: { ...ctx.companyWhere, deletedAt: null, status: { notIn: OPEN_TRIP_EXCLUDE }, ...tripFilters(req.query), OR: [{ allocationDate: { gte: ctx.from, lte: ctx.to } }, { allocationDate: null, createdAt: { gte: ctx.from, lte: ctx.to } }] }, _count: { _all: true } }) : [],
  ]);
  const { rows, unassigned } = truckStatements(vehicles, trips, scopedCosts, ctx.convert);
  const data = { ...ctx, rows, unassigned, revenue: trips, costs: scopedCosts };
  if (!includeEstimates) return data;
  const totalTrips = new Map(allTrips.map((g) => [g.vehicleId, g._count._all]));
  // Planned (calibrated at trip creation) vs actual, for the delivered trips.
  const estimates = trips.length ? await prisma.tripCostEstimate.findMany({ where: { tripId: { in: trips.map((t) => t.tripId) } } }).catch(() => []) : [];
  const vehicleOfTrip = new Map(trips.map((t) => [t.tripId, t.vehicleId]));
  const planned = new Map();
  for (const e of estimates) {
    const v = vehicleOfTrip.get(e.tripId);
    const p = planned.get(v) || { cost: D(0), contribution: D(0), trips: 0 };
    p.cost = p.cost.plus(D(ctx.convert(e.totalCost, e.currency) || 0));
    p.contribution = p.contribution.plus(D(e.contribution == null ? 0 : ctx.convert(e.contribution, e.currency) || 0));
    p.trips += 1;
    planned.set(v, p);
  }
  const catSum = (vehicleId, cats) => round2(scopedCosts.filter((c) => c.vehicleId === vehicleId && cats.includes(c.category)).reduce((s, c) => s.plus(D(ctx.convert(c.amount, c.currency, c.date) || 0)), D(0)));
  for (const r of rows) {
    const litres = scopedCosts.filter((c) => c.vehicleId === r.vehicleId && c.source === 'FUEL').reduce((s, c) => s + (c.litres || 0), 0);
    r.totalTrips = totalTrips.get(r.vehicleId) || 0;
    r.fuelLitres = round2(litres);
    r.litresPer100Km = r.distanceKm > 0 && litres > 0 ? round2(D(litres).div(D(r.distanceKm)).mul(100)) : null;
    r.costPerKm = r.distanceKm > 0 ? round2(D(r.totalCost).div(D(r.distanceKm))) : null;
    r.oilFilters = catSum(r.vehicleId, ['OIL_LUBRICANTS', 'FILTERS']);
    r.tyres = catSum(r.vehicleId, ['TYRES']);
    const p = planned.get(r.vehicleId);
    r.plannedCost = p ? round2(p.cost) : null;
    r.plannedContribution = p ? round2(p.contribution) : null;
    r.plannedTrips = p?.trips || 0;
    r.tripExpenses = round2(scopedCosts.filter((c) => c.vehicleId === r.vehicleId && c.source === 'TRIP_EXPENSE').reduce((s, c) => s.plus(D(ctx.convert(c.amount, c.currency, c.date) || 0)), D(0)));
  }
  return data;
}

function truckTotals(active) {
  const totals = {
    revenue: sum(active, 'revenue'),
    cost: sum(active, 'totalCost'),
    trips: active.reduce((s, r) => s + r.completedTrips, 0),
    km: sum(active, 'distanceKm'),
    lossMaking: active.filter((r) => !r.profitable).length,
  };
  totals.contribution = round2(D(totals.revenue).minus(D(totals.cost)));
  totals.costPerKm = totals.km > 0 ? round2(D(totals.cost).div(D(totals.km))) : null;
  return totals;
}

export const truckProfitability = asyncHandler(async (req, res) => {
  const { rows, unassigned, currency, from, to } = await truckData(req);
  const active = req.query.all === 'true' ? rows : rows.filter((r) => r.revenue || r.totalCost || r.totalTrips);
  const totals = { ...truckTotals(active), fleetSize: rows.length };
  // The same length of time just before, for the "vs last period" changes.
  const prevTo = new Date(from.getTime() - 1);
  const prevFrom = new Date(prevTo.getTime() - (to.getTime() - from.getTime()));
  const prevReq = Object.assign(Object.create(Object.getPrototypeOf(req)), req, { query: { ...req.query, from: prevFrom.toISOString(), to: prevTo.toISOString() } });
  const prev = await truckData(prevReq);
  const previous = { from: prevFrom, to: prevTo, ...truckTotals(prev.rows.filter((r) => r.revenue || r.totalCost || r.totalTrips)) };
  res.json({ success: true, data: { currency, from, to, totals, previous, unassigned, groups: COST_GROUPS, rows: active } });
});

export const truckStatement = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const vehicle = await prisma.vehicle.findFirst({ where: { ...companyWhere, id: req.params.vehicleId }, select: { id: true, registrationNumber: true, make: true, model: true, companyId: true } });
  if (!vehicle) throw ApiError.notFound('Truck not found');
  const { from, to } = rangeFromQuery(req.query);
  const { convert, currency } = await converterFor(vehicle.companyId, req.query.currency);
  const [revenue, costs] = await Promise.all([
    loadRevenueLines(companyWhere, from, to, { vehicleId: vehicle.id }),
    loadCostLines(companyWhere, { from, to, vehicleId: vehicle.id }),
  ]);
  const { rows } = truckStatements([vehicle], revenue, costs, convert);
  const shownCosts = await costLinesFor(req.user, costs, vehicle.companyId);
  const months = monthsBetween(from, to).map((m) => {
    const rev = convertedSum(revenue.filter((r) => periodOf(r.date) === m), convert).total;
    const monthCosts = costs.filter((c) => periodOf(c.date) === m);
    const cost = sumByGroup(monthCosts, convert);
    const km = revenue.filter((r) => periodOf(r.date) === m).reduce((s, r) => s + (r.distanceKm || 0), 0);
    return { month: m, revenue: rev, cost: cost.total, fuel: cost.groups.FUEL, workshop: cost.groups.WORKSHOP, contribution: round2(D(rev).minus(D(cost.total))), trips: revenue.filter((r) => periodOf(r.date) === m).length, costPerKm: km > 0 ? round2(D(cost.total).div(D(km))) : null };
  });
  res.json({
    success: true,
    data: {
      currency, from, to, vehicle, statement: rows[0], months,
      trips: revenue.map((r) => ({ ...r, value: convert(r.amount, r.currency, r.date) })).sort((a, b) => new Date(b.date) - new Date(a.date)),
      costs: shownCosts.map((c) => ({ ...c, groupLabel: COST_GROUPS[c.group] || c.group, value: convert(c.amount, c.currency, c.date) })).sort((a, b) => new Date(b.date) - new Date(a.date)),
    },
  });
});

/* ── Route profitability ──────────────────────────────────────────────────── */

async function routeData(req) {
  const ctx = await context(req);
  const trips = await tripsDeliveredIn(ctx, req.query);
  const rows = await tripFinancials(trips, ctx);
  const routes = rollup(rows, (r) => r.routeId || (r.route ? `adhoc:${r.route}` : null), (r) => r.route || 'No route');
  // Monthly contribution per route, for the trend. Rows are grouped by route
  // and month once (it used to search every trip for every row, every month).
  const monthOf = new Map(trips.map((t) => [t.id, periodOf(tripRevenueDate(t))]));
  const byRoute = new Map();
  for (const r of rows) {
    const key = r.routeId || `adhoc:${r.route}`;
    if (!byRoute.has(key)) byRoute.set(key, []);
    byRoute.get(key).push(r);
  }
  const months = monthsBetween(ctx.from, ctx.to);
  for (const route of routes) {
    const mine = byRoute.get(route.key) || [];
    route.months = months.map((m) => {
      const inMonth = mine.filter((r) => monthOf.get(r.tripId) === m);
      return { month: m, trips: inMonth.length, revenue: sum(inMonth, 'revenue'), cost: sum(inMonth, 'totalCost'), contribution: round2(D(sum(inMonth, 'revenue')).minus(D(sum(inMonth, 'totalCost')))) };
    });
    route.isAdHoc = String(route.key).startsWith('adhoc:');
  }
  return { ...ctx, routes, rows };
}

function routeTotals(routes) {
  const totals = { routes: routes.length, trips: routes.reduce((s, r) => s + r.trips, 0), revenue: sum(routes, 'revenue'), cost: sum(routes, 'totalCost'), km: sum(routes, 'distanceKm') };
  totals.contribution = round2(D(totals.revenue).minus(D(totals.cost)));
  return totals;
}

/*
 * GET /finance/routes. The report and its "vs last period" figures are built
 * side by side rather than one after the other. Cached by the finance read
 * cache on the route (middleware/financeReadCache.js).
 */
export const routeProfitability = asyncHandler(async (req, res) => {
  const { fresh: _fresh, ...query } = req.query;
  res.json({ success: true, data: await buildRouteProfitability(req, query) });
});

const withQuery = (req, query) => Object.assign(Object.create(Object.getPrototypeOf(req)), req, { query });

async function buildRouteProfitability(req, query) {
  // The same length of time just before, for the "vs last period" changes (skipped with compare=false).
  const range = rangeFromQuery(query);
  const prevTo = new Date(range.from.getTime() - 1);
  const prevFrom = new Date(prevTo.getTime() - (range.to.getTime() - range.from.getTime()));
  const [current, prior] = await Promise.all([
    routeData(withQuery(req, query)),
    query.compare !== 'false'
      ? routeData(withQuery(req, { ...query, from: prevFrom.toISOString(), to: prevTo.toISOString() }))
      : null,
  ]);
  const { routes, currency, from, to } = current;
  const totals = routeTotals(routes);
  // All routes together, month by month, for the trend chart.
  const byMonth = new Map();
  for (const r of routes) {
    for (const m of r.months || []) {
      const row = byMonth.get(m.month) || { month: m.month, trips: 0, revenue: D(0), cost: D(0) };
      row.trips += m.trips; row.revenue = row.revenue.plus(D(m.revenue)); row.cost = row.cost.plus(D(m.cost));
      byMonth.set(m.month, row);
    }
  }
  const trend = monthsBetween(from, to).map((m) => {
    const row = byMonth.get(m);
    return row ? { month: m, trips: row.trips, revenue: round2(row.revenue), cost: round2(row.cost), contribution: round2(row.revenue.minus(row.cost)) } : { month: m, trips: 0, revenue: 0, cost: 0, contribution: 0 };
  });
  const previous = prior ? { from: prevFrom, to: prevTo, ...routeTotals(prior.routes) } : null;
  return { currency, from, to, totals, previous, trend, rows: routes };
}

/* ── Alerts ───────────────────────────────────────────────────────────────── */

async function buildAlerts(ctx, tripList, trucks = null) {
  const now = new Date();
  const alerts = [];
  for (const r of tripList) {
    if (r.overBudget) alerts.push({ type: 'TRIP_OVER_BUDGET', severity: 'high', tripId: r.tripId, title: `Trip ${r.number} is over budget`, detail: `${r.variancePct}% over (${r.totalCost.toLocaleString()} vs ${r.budget.toLocaleString()})` });
    if (r.fuelVariancePct != null && r.fuelVariancePct > Number(ctx.settings.budgetTolerancePct || 5)) alerts.push({ type: 'FUEL_OVERCONSUMPTION', severity: 'high', tripId: r.tripId, title: `Trip ${r.number} used ${r.fuelVariancePct}% more fuel than expected`, detail: `${r.fuelLitres} L vs ${r.expectedFuelLitres} L expected` });
    if (r.delivered && !r.actualLines) alerts.push({ type: 'TRIP_NO_EXPENSES', severity: 'medium', tripId: r.tripId, title: `Trip ${r.number} delivered with no expenses recorded`, detail: 'Fuel and trip expenses have not been accounted for.' });
    if (r.missingReceipts) alerts.push({ type: 'MISSING_RECEIPT', severity: 'medium', tripId: r.tripId, title: `Trip ${r.number}: ${r.missingReceipts} expense(s) without a receipt`, detail: 'Supporting evidence is missing.' });
    if (r.pendingCount && r.delivered) alerts.push({ type: 'PENDING_EXPENSES', severity: 'low', tripId: r.tripId, title: `Trip ${r.number}: ${r.pendingCount} expense(s) awaiting approval`, detail: `${r.pendingAmount.toLocaleString()} pending` });
  }
  const [overdueInvoices, overdueBills, extraFuel] = await Promise.all([
    prisma.finInvoice.findMany({ where: { ...ctx.companyWhere, status: { in: OPEN_INVOICE_STATUSES }, dueDate: { lt: now } }, select: { id: true, number: true, customerName: true, total: true, amountPaid: true, currency: true, dueDate: true }, take: 50 }),
    prisma.finSupplierBill.findMany({ where: { ...ctx.companyWhere, status: { in: PAYABLE_BILL_STATUSES }, dueDate: { lt: now } }, select: { id: true, number: true, supplierName: true, amount: true, amountPaid: true, currency: true, dueDate: true }, take: 50 }),
    prisma.fuelRequest.findMany({ where: { ...ctx.companyWhere, isAdditional: true, status: 'REQUESTED' }, select: { id: true, tripId: true, requestedLitres: true, reason: true }, take: 50 }).catch(() => []),
  ]);
  for (const i of overdueInvoices) alerts.push({ type: 'INVOICE_OVERDUE', severity: daysOverdue(i.dueDate, now) > 60 ? 'high' : 'medium', invoiceId: i.id, title: `Invoice ${i.number} (${i.customerName}) is overdue`, detail: `${daysOverdue(i.dueDate, now)} days · ${round2(D(i.total).minus(D(i.amountPaid))).toLocaleString()} ${i.currency} outstanding` });
  for (const b of overdueBills) alerts.push({ type: 'BILL_OVERDUE', severity: 'medium', billId: b.id, title: `Supplier bill ${b.number} (${b.supplierName}) is past due`, detail: `${daysOverdue(b.dueDate, now)} days · ${round2(D(b.amount).minus(D(b.amountPaid))).toLocaleString()} ${b.currency} unpaid` });
  for (const f of extraFuel) alerts.push({ type: 'ADDITIONAL_FUEL', severity: 'medium', tripId: f.tripId, title: `Additional fuel requested: ${Number(f.requestedLitres || 0)} L`, detail: f.reason || 'Driver requested more fuel than allocated' });
  if (trucks) {
    for (const t of trucks.filter((r) => r.totalCost > 0 && r.contribution < 0)) alerts.push({ type: 'TRUCK_LOSS', severity: 'high', vehicleId: t.vehicleId, title: `${t.registrationNumber} is operating at a loss`, detail: `Costs ${t.totalCost.toLocaleString()} exceed revenue ${t.revenue.toLocaleString()}` });
  }
  const order = { high: 0, medium: 1, low: 2 };
  return alerts.sort((a, b) => order[a.severity] - order[b.severity]);
}

export const alerts = asyncHandler(async (req, res) => {
  const ctx = await context(req);
  const rows = await tripFinancials(await tripsAllocatedIn(ctx, req.query, 300), ctx);
  res.json({ success: true, data: await buildAlerts(ctx, rows) });
});

/* ── Dashboard ────────────────────────────────────────────────────────────── */

const tripIdsForCosts = (revenue, costs) => [...new Set([...revenue, ...costs].map((line) => line.tripId).filter(Boolean))];

async function dashboardPeriod(req, ctx) {
  const { companyWhere, from, to, currency } = ctx;
  const filters = tripFilters(req.query);
  const scope = [companyWhere, from.toISOString(), to.toISOString(), currency, focusCompany(req), filters];
  return cachedFinanceData(req, 'dashboard-period', scope, async () => {
    const [period, activeTrips] = await Promise.all([
      reportPeriod(ctx, req.query),
      prisma.trip.count({ where: { ...companyWhere, deletedAt: null, status: { in: ACTIVE_TRIP_STATUSES }, ...filters } }),
    ]);
    const overview = await dashboardOverview(ctx, period, activeTrips);
    return { ...period, overview };
  });
}

async function dashboardOverview({ currency, from, to, convert }, data, activeTrips) {
  const revenue = convertedSum(data.revenue, convert);
  const costs = sumByGroup(data.costs, convert);
  const contribution = round2(D(revenue.total).minus(D(costs.total)));
  const km = round2(data.revenue.reduce((sum, line) => sum.plus(D(line.distanceKm || 0)), D(0)));
  // Include every trip with costs, even when it hasn't delivered yet.
  const knownDistances = new Map(data.revenue.filter((line) => line.distanceKm).map((line) => [line.tripId, line.distanceKm]));
  const remainingDistances = await distanceForTrips(tripIdsForCosts(data.revenue, data.costs).filter((id) => !knownDistances.has(id)));
  const costKm = round2([...knownDistances.values(), ...remainingDistances.values()].reduce((sum, distance) => sum + distance, 0));
  const tripCost = round2(sumByGroup(data.costs.filter((line) => line.tripId), convert).total);
  const span = to.getTime() - from.getTime();
  // Day by day within the period (month by month beyond ~2 months), for the trend chart.
  const daily = span <= 62 * 864e5;
  const bucketOf = (d) => (daily ? new Date(new Date(d).getTime() + 3 * 36e5).toISOString().slice(0, 10) : periodOf(d));
  const buckets = [];
  if (daily) {
    for (let t = new Date(from.getTime() + 3 * 36e5); t <= new Date(to.getTime() + 3 * 36e5); t = new Date(t.getTime() + 864e5)) buckets.push(t.toISOString().slice(0, 10));
  } else buckets.push(...monthsBetween(from, to));
  const series = buckets.map((b) => {
    const rev = convertedSum(data.revenue.filter((r) => bucketOf(r.date) === b), convert).total;
    const cost = sumByGroup(data.costs.filter((x) => bucketOf(x.date) === b), convert);
    return { bucket: b, revenue: rev, cost: cost.total, fuel: cost.groups.FUEL, profit: round2(D(rev).minus(D(cost.total))) };
  });
  return {
    currency, from, to,
    kpis: {
      revenue: revenue.total,
      operatingCost: costs.total,
      fuelCost: costs.groups.FUEL,
      otherCost: round2(D(costs.total).minus(D(costs.groups.FUEL))),
      contribution,
      marginPct: revenue.total > 0 ? round2(D(contribution).div(D(revenue.total)).mul(100)) : null,
      completedTrips: data.revenue.length,
      activeTrips,
      distanceKm: km,
      costDistanceKm: costKm,
      costTrips: knownDistances.size + remainingDistances.size,
      costPerKm: costKm > 0 ? round2(D(tripCost).div(D(costKm))) : null,
      revenuePerKm: km > 0 && revenue.total > 0 ? round2(D(revenue.total).div(D(km))) : null,
      fuelSharePct: costs.total > 0 ? round2(D(costs.groups.FUEL).div(D(costs.total)).mul(100)) : null,
    },
    series: { granularity: daily ? 'DAY' : 'MONTH', points: series },
    costMix: COST_GROUP_KEYS.map((g) => ({ group: g, label: COST_GROUPS[g], amount: costs.groups[g] })).filter((g) => g.amount > 0),
    unconverted: { ...revenue.unconverted, ...costs.unconverted },
  };
}

export const dashboard = asyncHandler(async (req, res) => {
  // Everything that does not depend on the period's figures starts at once
  // (trend, open documents, the period before): one after another they took
  // longer than the browser waits on a slow database connection.
  const ctx = await context(req);
  const { companyWhere, from, to, convert, currency } = ctx;
  const period = dashboardPeriod(req, ctx);
  if (req.query.view === 'summary') {
    const { overview } = await period;
    return res.json({ success: true, data: overview });
  }
  const includeTrend = req.query.view !== 'web';
  const now = new Date();
  const trendFrom = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth() - 5, 1));
  const span = to.getTime() - from.getTime();
  const prevTo = new Date(from.getTime() - 1);
  const prevFrom = new Date(prevTo.getTime() - span);
  const unbilledP = unbilledSummary(companyWhere);
  // This month's maintenance budget against actual (Workshop & Stores).
  const maintenanceP = import('../../services/workshop/reports.service.js').then((m) => m.maintenanceBudgetSummary(focusCompany(req), now)).catch(() => null);
  const sideP = Promise.all([
    includeTrend ? loadRevenueLines(companyWhere, trendFrom, to, tripFilters(req.query)) : [],
    includeTrend ? loadCostLines(companyWhere, { from: trendFrom, to, vehicleId: req.query.vehicleId || null }) : [],
    prisma.finInvoice.findMany({ where: { ...companyWhere, status: { in: OPEN_INVOICE_STATUSES } }, select: { total: true, amountPaid: true, currency: true, dueDate: true } }),
    prisma.finSupplierBill.findMany({ where: { ...companyWhere, status: { in: PAYABLE_BILL_STATUSES } }, select: { amount: true, amountPaid: true, currency: true, dueDate: true } }),
    prisma.finAccount.findMany({ where: { ...companyWhere, isActive: true }, include: { transactions: { select: { direction: true, amount: true } } } }),
  ]);
  const prevP = Promise.all([
    loadRevenueLines(companyWhere, prevFrom, prevTo, tripFilters(req.query)),
    loadCostLines(companyWhere, { from: prevFrom, to: prevTo, vehicleId: req.query.vehicleId || null }),
  ]);
  // A failure in one of these must not leave the others unhandled.
  const lossesP = lossesSummary(companyWhere, from, to, convert).catch(() => null);
  // Bank and cash lines not yet ticked off against a statement (Requires Attention).
  const unreconciledP = prisma.finCashTransaction.count({ where: { ...companyWhere, reconciled: false } }).catch(() => null);
  // Money received and paid in the period, for Recent Financial Transactions.
  const movementsP = (async () => Promise.all([
    prisma.finReceipt.findMany({
      where: { ...companyWhere, reversedAt: null, receivedAt: { gte: from, lte: to } },
      orderBy: { receivedAt: 'desc' }, take: RECENT_TRANSACTIONS,
      select: { id: true, number: true, amount: true, currency: true, receivedAt: true, invoice: { select: { number: true, customerName: true } } },
    }),
    prisma.finSupplierPayment.findMany({
      // An advance applied to a bill is not money paid out (that was the advance itself).
      where: { ...companyWhere, reversedAt: null, method: { not: 'ADVANCE' }, paidAt: { gte: from, lte: to } },
      orderBy: { paidAt: 'desc' }, take: RECENT_TRANSACTIONS,
      select: { id: true, number: true, amount: true, currency: true, paidAt: true, bill: { select: { supplierName: true } } },
    }),
  ]))().catch(() => [[], []]);
  unbilledP.catch(() => {});
  const tripRowsP = Promise.all([tripsDeliveredIn(ctx, req.query), tripsAllocatedIn(ctx, req.query, 300)])
    .then(async ([delivered, allocated]) => {
      const unique = [...new Map([...delivered, ...allocated].map((trip) => [trip.id, trip])).values()];
      const byId = new Map((await tripFinancials(unique, ctx)).map((row) => [row.tripId, row]));
      return [delivered.map((trip) => byId.get(trip.id)), allocated.map((trip) => byId.get(trip.id))];
    });
  const [data, { overview }, [trendRevenue, trendCosts, openInvoices, openBills, accounts], [deliveredRows, allocatedRows], [prevRevenue, prevCosts, pKmByTrip]] = await Promise.all([
    truckData(req, ctx, { period, includeEstimates: includeTrend }),
    period,
    sideP,
    tripRowsP,
    prevP.then(async ([revenue, costs]) => [revenue, costs, await distanceForTrips(tripIdsForCosts(revenue, costs))]),
  ]);
  const { rows } = data;

  const trend = includeTrend ? monthsBetween(trendFrom, to).map((m) => {
    const rev = convertedSum(trendRevenue.filter((r) => periodOf(r.date) === m), convert).total;
    const c = sumByGroup(trendCosts.filter((x) => periodOf(x.date) === m), convert);
    return { month: m, revenue: rev, cost: c.total, fuel: c.groups.FUEL, other: round2(D(c.total).minus(D(c.groups.FUEL))), contribution: round2(D(rev).minus(D(c.total))) };
  }) : [];
  const routes = rollup(deliveredRows, (r) => r.routeId || (r.route ? `adhoc:${r.route}` : null), (r) => r.route || 'No route');
  const receivable = ageing(openInvoices.map((i) => ({ dueDate: i.dueDate, outstanding: D(i.total).minus(D(i.amountPaid)).toNumber(), currency: i.currency })), convert, now);
  const payable = ageing(openBills.map((b) => ({ dueDate: b.dueDate, outstanding: D(b.amount).minus(D(b.amountPaid)).toNumber(), currency: b.currency })), convert, now);
  const balances = accounts.map((a) => {
    const balance = a.transactions.reduce((s, t) => (t.direction === 'IN' ? s.plus(D(t.amount)) : s.minus(D(t.amount))), D(a.openingBalance));
    return { id: a.id, name: a.name, kind: a.kind, currency: a.currency, balance: round2(balance), converted: convert(balance.toNumber(), a.currency) };
  });
  const alertList = await buildAlerts(data, allocatedRows, rows);
  const unreconciled = await unreconciledP;
  const [receipts, supplierPayments] = await movementsP;
  // Line by line, so payroll is merged for users who may not see salaries.
  const shownCosts = await costLinesFor(req.user, data.costs, req.actingCompanyId || null);

  // The same length of time just before, for the "vs last period" changes.
  const pRev = convertedSum(prevRevenue, convert).total;
  const pCost = sumByGroup(prevCosts, convert);
  const pKm = prevRevenue.reduce((s2, r) => s2 + (r.distanceKm || 0), 0);
  const pCostKm = [...pKmByTrip.values()].reduce((s2, v) => s2 + v, 0);
  const pTripCost = sumByGroup(prevCosts.filter((l) => l.tripId), convert).total;
  const pProfit = round2(D(pRev).minus(D(pCost.total)));
  const previous = {
    from: prevFrom, to: prevTo,
    revenue: pRev, operatingCost: pCost.total, contribution: pProfit, fuelCost: pCost.groups.FUEL,
    marginPct: pRev > 0 ? round2(D(pProfit).div(D(pRev)).mul(100)) : null,
    completedTrips: prevRevenue.length,
    costPerKm: pCostKm > 0 ? round2(D(pTripCost).div(D(pCostKm))) : null,
    revenuePerKm: pKm > 0 && pRev > 0 ? round2(D(pRev).div(D(pKm))) : null,
  };

  res.json({
    success: true,
    data: {
      currency, from, to,
      kpis: {
        ...overview.kpis,
        pendingReconciliation: deliveredRows.filter((r) => r.reconciliation.status !== 'RECONCILED').length,
        pendingReview: deliveredRows.filter((r) => ['VARIANCE_IDENTIFIED', 'REQUIRES_REVIEW'].includes(r.reconciliation.status)).length,
        pendingExpenses: sum(allocatedRows, 'pendingAmount'),
        receivable: receivable.total,
        overdueReceivable: round2(D(receivable.total).minus(D(receivable.current))),
        payable: payable.total,
        cash: round2(balances.reduce((s, b) => s.plus(D(b.converted || 0)), D(0))),
        tripsOverBudget: allocatedRows.filter((r) => r.overBudget).length,
      },
      previous,
      // Offloaded trucks still waiting for an invoice (whenever they offloaded).
      unbilled: await unbilledP,
      // Fuel lost and recovered, and fines (company and drivers'), for the period.
      losses: await lossesP,
      maintenance: await maintenanceP,
      series: overview.series,
      costMix: overview.costMix,
      trend,
      topTrucks: rows.filter((r) => r.revenue || r.totalCost).slice(0, 5),
      costliestTrucks: [...rows].sort((a, b) => b.totalCost - a.totalCost).filter((r) => r.totalCost > 0).slice(0, 5),
      topRoutes: routes.slice(0, 5),
      costliestRoutes: [...routes].sort((a, b) => b.totalCost - a.totalCost).slice(0, 5),
      receivableAgeing: receivable,
      payableAgeing: payable,
      accounts: balances,
      alerts: alertList.slice(0, 25),
      recentTransactions: recentTransactions({ costs: shownCosts, revenue: data.revenue, receipts, supplierPayments, rows, convert }),
      unconverted: overview.unconverted,
      // Counts for the Requires Attention panel (open documents, whatever the period).
      attention: (() => {
        const dueSoon = new Date(now.getTime() + 7 * 86400000);
        const owing = (d, paid) => D(d).minus(D(paid || 0)).toNumber();
        const overdue = openInvoices.filter((i) => i.dueDate && new Date(i.dueDate) < now);
        const billsDue = openBills.filter((b) => b.dueDate && new Date(b.dueDate) <= dueSoon);
        const total = (docs, field) => round2(docs.reduce((s, d) => s.plus(D(convert(owing(d[field], d.amountPaid), d.currency) || 0)), D(0)));
        return {
          openInvoices: { count: openInvoices.length, amount: receivable.total },
          overdueReceivables: { count: overdue.length, amount: total(overdue, 'total') },
          supplierPaymentsDue: { count: billsDue.length, amount: total(billsDue, 'amount') },
          unreconciledTransactions: { count: unreconciled },
        };
      })(),
    },
  });
});

const RECENT_TRANSACTIONS = 10;
const COST_SOURCE = {
  FUEL: 'Fuel', DRIVER_EARNING: 'Driver earning', TRIP_EXPENSE: 'Trip expense', FINE: 'Fine', WORKSHOP_JOB: 'Workshop',
  FIN_EXPENSE: 'Expense', SUPPLIER_BILL: 'Supplier bill', PAYROLL: 'Payroll', DEPOT_LOSS: 'Depot stock',
};

/**
 * The latest money movements in the period, newest first: costs, trip
 * revenue, money received from customers and paid to suppliers. Amounts are
 * in the viewing currency; `link` is the page that shows the entry.
 */
export function recentTransactions(input) {
  return transactionList(input).slice(0, RECENT_TRANSACTIONS);
}

/** Every money movement in the inputs, newest first (see recentTransactions). */
export function transactionList({ costs = [], revenue = [], receipts = [], supplierPayments = [], rows = [], convert }) {
  const plate = new Map(rows.map((r) => [r.vehicleId, r.registrationNumber]));
  const truck = (id) => (plate.get(id) ? ` · ${plate.get(id)}` : '');
  const items = [
    ...costs.map((l, i) => ({
      key: `cost:${l.source}:${l.sourceId ?? i}`,
      date: l.date,
      description: `${COST_SOURCE[l.source] || 'Cost'} · ${l.label || ''}${truck(l.vehicleId)}`.replace(/ · $/, ''),
      category: `${COST_GROUPS[l.group] || l.group || 'Cost'}`,
      type: 'COST', direction: 'OUT',
      amount: convert(l.amount, l.currency, l.date), original: { amount: l.amount, currency: l.currency },
      status: l.pending ? 'PENDING' : 'COMPLETED',
      link: l.tripId ? `/finance/trips?trip=${l.tripId}` : '/finance/expenses',
    })),
    ...revenue.filter((r) => Number(r.amount) > 0).map((r) => ({
      key: `revenue:${r.tripId}`,
      date: r.date,
      description: `Trip revenue · ${r.tripNumber}${truck(r.vehicleId)}`,
      category: 'Revenue',
      type: 'REVENUE', direction: 'IN',
      amount: convert(r.amount, r.currency, r.date), original: { amount: r.amount, currency: r.currency },
      status: r.invoiceNumber ? 'INVOICED' : 'NOT_BILLED',
      link: `/finance/trips?trip=${r.tripId}`,
    })),
    ...receipts.map((x) => ({
      key: `receipt:${x.id}`,
      date: x.receivedAt,
      description: `Customer payment · ${x.invoice?.number || x.number}${x.invoice?.customerName ? ` · ${x.invoice.customerName}` : ''}`,
      category: 'Receivable',
      type: 'RECEIPT', direction: 'IN',
      amount: convert(Number(x.amount), x.currency, x.receivedAt), original: { amount: Number(x.amount), currency: x.currency },
      status: 'RECEIVED',
      link: '/finance/receivables',
    })),
    ...supplierPayments.map((x) => ({
      key: `payment:${x.id}`,
      date: x.paidAt,
      description: `Supplier payment · ${x.bill?.supplierName || x.number}`,
      category: 'Payable',
      type: 'PAYMENT', direction: 'OUT',
      amount: convert(Number(x.amount), x.currency, x.paidAt), original: { amount: Number(x.amount), currency: x.currency },
      status: 'PAID',
      link: '/finance/payables',
    })),
  ];
  return items
    .filter((t) => t.date)
    .sort((a, b) => new Date(b.date) - new Date(a.date));
}

const MAX_TRANSACTIONS = 3000;

/**
 * All Transactions (View All from the dashboard): every cost, trip revenue,
 * customer receipt and supplier payment in the period, newest first, with
 * money in, money out and counts by kind. Truck and trip filters apply.
 */
export const transactions = asyncHandler(async (req, res) => {
  const { companyWhere, from, to, convert, currency } = await context(req);
  const vehicleId = req.query.vehicleId || null;
  const [revenue, costs, receipts, supplierPayments] = await Promise.all([
    loadRevenueLines(companyWhere, from, to, tripFilters(req.query)),
    loadCostLines(companyWhere, { from, to, vehicleId }),
    vehicleId ? [] : prisma.finReceipt.findMany({
      where: { ...companyWhere, reversedAt: null, receivedAt: { gte: from, lte: to } },
      orderBy: { receivedAt: 'desc' }, take: MAX_TRANSACTIONS,
      select: { id: true, number: true, amount: true, currency: true, receivedAt: true, invoice: { select: { number: true, customerName: true } } },
    }),
    vehicleId ? [] : prisma.finSupplierPayment.findMany({
      where: { ...companyWhere, reversedAt: null, method: { not: 'ADVANCE' }, paidAt: { gte: from, lte: to } },
      orderBy: { paidAt: 'desc' }, take: MAX_TRANSACTIONS,
      select: { id: true, number: true, amount: true, currency: true, paidAt: true, bill: { select: { supplierName: true } } },
    }),
  ]);
  // Trip filters (route, customer, driver, status) narrow the costs to those trips.
  const tripIds = hasTripFilter(req.query) ? new Set(revenue.map((r) => r.tripId)) : null;
  const shownCosts = await costLinesFor(req.user, tripIds ? costs.filter((l) => l.tripId && tripIds.has(l.tripId)) : costs, req.actingCompanyId || null);
  const vehicleIds = [...new Set([...shownCosts, ...revenue].map((l) => l.vehicleId).filter(Boolean))];
  const vehicles = vehicleIds.length ? await prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } }) : [];
  const list = transactionList({
    costs: shownCosts, revenue, receipts: tripIds ? [] : receipts, supplierPayments: tripIds ? [] : supplierPayments,
    rows: vehicles.map((v) => ({ vehicleId: v.id, registrationNumber: v.registrationNumber })), convert,
  });
  const totals = { in: D(0), out: D(0), unconverted: 0, byType: { COST: 0, REVENUE: 0, RECEIPT: 0, PAYMENT: 0 } };
  for (const t of list) {
    totals.byType[t.type] += 1;
    if (t.amount == null) totals.unconverted += 1;
    else if (t.direction === 'IN') totals.in = totals.in.plus(D(t.amount));
    else totals.out = totals.out.plus(D(t.amount));
  }
  res.json({
    success: true,
    data: {
      currency, from, to,
      count: list.length,
      totals: { in: round2(totals.in), out: round2(totals.out), net: round2(totals.in.minus(totals.out)), unconverted: totals.unconverted, byType: totals.byType },
      rows: list.slice(0, MAX_TRANSACTIONS),
    },
  });
});

/** Options for the filter bar: trucks, routes, customers, drivers. */
export const filterOptions = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  // The picker lists change rarely; one copy per company scope, kept 60s.
  const data = await cached(`finance:filters:${scopeKey(companyWhere)}`, TTL.COMPANY_LIST, () => buildFilterOptions(companyWhere));
  res.json({ success: true, data });
});

async function buildFilterOptions(companyWhere) {
  const [vehicles, routes, clients, trips] = await Promise.all([
    vehiclesIn(companyWhere),
    prisma.route.findMany({ where: { ...companyWhere, isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.client.findMany({ where: { ...companyWhere, isActive: true, deletedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.trip.findMany({ where: { ...companyWhere, deletedAt: null, driverId: { not: null } }, select: { driverId: true }, distinct: ['driverId'], take: 500 }),
  ]);
  const names = await driverNames(trips.map((t) => t.driverId));
  return {
    vehicles: vehicles.map((v) => ({ id: v.id, label: v.registrationNumber })),
    routes: routes.map((r) => ({ id: r.id, label: r.name })),
    clients: clients.map((c) => ({ id: c.id, label: c.name })),
    drivers: [...names.entries()].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label)),
  };
}

/* ── Exports ──────────────────────────────────────────────────────────────── */

async function exportWith(req, res, { title, columns, rows, filename }) {
  const wb = await buildListWorkbook({ title, columns, rows, companyName: 'FleetOps Finance' });
  await audit(req, 'EXPORT', 'Finance', null, { report: filename });
  return sendWorkbook(res, wb, filename);
}

const col = (header, key, width = 14) => ({ header, key, width });
const TRIP_COLUMNS = [
  col('Trip', 'number', 16), col('Truck', 'vehicle'), col('Driver', 'driver', 22), col('Customer', 'customer', 24), col('Route', 'route', 28), col('Status', 'status'),
  col('Km', 'distanceKm', 10), col('Km source', 'distanceSource', 11), col('Revenue', 'revenue'), col('Fuel cost', 'fuelCost'), col('Other costs', 'otherCost'), col('Total cost', 'totalCost'),
  col('Contribution', 'contribution'), col('Margin %', 'marginPct', 10), col('Cost / km', 'costPerKm', 10), col('Revenue / km', 'revenuePerKm', 11), col('Fuel / km', 'fuelCostPerKm', 10),
  col('Budget', 'budget'), col('Variance', 'variance'), col('Variance %', 'variancePct', 10), col('Fuel L', 'fuelLitres', 10), col('Expected L', 'expectedFuelLitres', 11),
  col('Pending', 'pendingAmount'), col('Reconciliation', 'reconStatus', 18),
];
const ROLLUP_COLUMNS = (label) => [
  col(label, 'label', 30), col('Trips', 'trips', 8), col('Km', 'distanceKm', 10), col('Revenue', 'revenue'), col('Fuel', 'fuelCost'), col('Other costs', 'otherCost'),
  col('Total cost', 'totalCost'), col('Contribution', 'contribution'), col('Margin %', 'marginPct', 10), col('Avg cost / trip', 'avgCostPerTrip'), col('Avg revenue / trip', 'avgRevenuePerTrip'),
  col('Cost / km', 'costPerKm', 10), col('Revenue / km', 'revenuePerKm', 11), col('L / 100 km', 'litresPer100Km', 10),
];

export const exportReport = asyncHandler(async (req, res) => {
  const kind = String(req.params.kind || '');
  const stamp = new Date().toISOString().slice(0, 10);
  const tripExport = (rows, title, filename) => exportWith(req, res, { title, filename, columns: TRIP_COLUMNS, rows: rows.map((r) => ({ ...r, reconStatus: r.reconciliation?.status })) });

  if (kind === 'trucks' || kind === 'monthly-trucks') {
    const data = await truckData(req);
    if (kind === 'trucks') {
      return exportWith(req, res, {
        title: `Truck profitability (${data.currency})`,
        filename: `truck-profitability-${stamp}.xlsx`,
        columns: [
          col('Truck', 'registrationNumber', 16), col('Trips', 'totalTrips', 8), col('Completed', 'completedTrips', 10), col('Km', 'distanceKm', 10), col('Revenue', 'revenue'),
          ...COST_GROUP_KEYS.map((g) => col(COST_GROUPS[g], `c_${g}`, 16)), col('Oil & filters', 'oilFilters'), col('Tyres', 'tyres'), col('Total cost', 'totalCost'),
          col('Contribution', 'contribution'), col('Margin %', 'marginPct', 10), col('Cost / km', 'costPerKm', 10), col('Revenue / km', 'revenuePerKm', 11), col('L / 100 km', 'litresPer100Km', 10),
        ],
        rows: data.rows.map((r) => ({ ...r, ...Object.fromEntries(COST_GROUP_KEYS.map((g) => [`c_${g}`, r.costs[g]])) })),
      });
    }
    // Monthly truck performance: one row per truck per month.
    const rows = [];
    for (const m of monthsBetween(data.from, data.to)) {
      const rev = data.revenue.filter((r) => periodOf(r.date) === m);
      const cst = data.costs.filter((c) => periodOf(c.date) === m);
      for (const v of truckStatements(await vehiclesIn(data.companyWhere, req.query.vehicleId), rev, cst, data.convert).rows) {
        if (v.revenue || v.totalCost) rows.push({ month: m, ...v });
      }
    }
    return exportWith(req, res, {
      title: `Monthly truck financial performance (${data.currency})`,
      filename: `monthly-truck-performance-${stamp}.xlsx`,
      columns: [col('Month', 'month', 10), col('Truck', 'registrationNumber', 16), col('Trips', 'completedTrips', 8), col('Km', 'distanceKm', 10), col('Revenue', 'revenue'), col('Total cost', 'totalCost'), col('Contribution', 'contribution'), col('Margin %', 'marginPct', 10), col('Revenue / km', 'revenuePerKm', 11)],
      rows,
    });
  }
  if (['trips', 'variance', 'reconciliation', 'cost-per-km'].includes(kind)) {
    const ctx = await context(req);
    let rows = await tripRows(req, ctx);
    if (kind === 'variance') rows = rows.filter((r) => r.overBudget || (r.fuelVariancePct != null && Math.abs(r.fuelVariancePct) > Number(ctx.settings.budgetTolerancePct || 5)));
    if (kind === 'reconciliation') rows = rows.filter((r) => r.delivered && r.reconciliation.status !== 'RECONCILED');
    const titles = { trips: 'Trip profitability', variance: 'Trip financial variance', reconciliation: 'Completed trips pending reconciliation', 'cost-per-km': 'Cost & revenue per kilometre' };
    return tripExport(rows, `${titles[kind]} (${ctx.currency})`, `${kind}-${stamp}.xlsx`);
  }
  if (kind === 'routes') {
    const { routes, currency } = await routeData(req);
    return exportWith(req, res, { title: `Route profitability (${currency})`, filename: `route-profitability-${stamp}.xlsx`, columns: ROLLUP_COLUMNS('Route'), rows: routes });
  }
  if (kind === 'monthly-fleet') {
    const ctx = await context(req);
    const [rev, cst] = await Promise.all([loadRevenueLines(ctx.companyWhere, ctx.from, ctx.to, tripFilters(req.query)), loadCostLines(ctx.companyWhere, { from: ctx.from, to: ctx.to })]);
    const rows = monthsBetween(ctx.from, ctx.to).map((m) => {
      const r = rev.filter((x) => periodOf(x.date) === m);
      const c = sumByGroup(cst.filter((x) => periodOf(x.date) === m), ctx.convert);
      const revenue = convertedSum(r, ctx.convert).total;
      const km = r.reduce((s, x) => s + (x.distanceKm || 0), 0);
      return { month: m, trips: r.length, km, revenue, ...Object.fromEntries(COST_GROUP_KEYS.map((g) => [`c_${g}`, c.groups[g]])), totalCost: c.total, contribution: round2(D(revenue).minus(D(c.total))), costPerKm: km ? round2(D(c.total).div(D(km))) : null, revenuePerKm: km ? round2(D(revenue).div(D(km))) : null };
    });
    return exportWith(req, res, {
      title: `Monthly fleet financial performance (${ctx.currency})`,
      filename: `monthly-fleet-${stamp}.xlsx`,
      columns: [col('Month', 'month', 10), col('Trips', 'trips', 8), col('Km', 'km', 10), col('Revenue', 'revenue'), ...COST_GROUP_KEYS.map((g) => col(COST_GROUPS[g], `c_${g}`, 16)), col('Total cost', 'totalCost'), col('Contribution', 'contribution'), col('Cost / km', 'costPerKm', 10), col('Revenue / km', 'revenuePerKm', 11)],
      rows,
    });
  }
  if (['expenses', 'fuel', 'driver-expenses', 'workshop', 'trip-expenses'].includes(kind)) {
    const ctx = await context(req);
    let costs = await loadCostLines(ctx.companyWhere, { from: ctx.from, to: ctx.to, includePending: true, vehicleId: req.query.vehicleId || null });
    if (kind === 'fuel') costs = costs.filter((c) => c.source === 'FUEL');
    if (kind === 'workshop') costs = costs.filter((c) => c.group === 'WORKSHOP');
    if (kind === 'trip-expenses') costs = costs.filter((c) => c.tripId);
    if (kind === 'driver-expenses') costs = costs.filter((c) => c.driverId && ['DRIVER_EARNING', 'TRIP_EXPENSE', 'FINE'].includes(c.source));
    costs = await costLinesFor(req.user, costs, req.actingCompanyId || null);
    const [vehicles, names, trips] = await Promise.all([
      vehiclesIn(ctx.companyWhere),
      driverNames(costs.map((c) => c.driverId)),
      prisma.trip.findMany({ where: { id: { in: [...new Set(costs.map((c) => c.tripId).filter(Boolean))] } }, select: { id: true, number: true } }),
    ]);
    const reg = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
    const tripNo = new Map(trips.map((t) => [t.id, t.number]));
    const titles = { expenses: 'Expense report', fuel: 'Fuel expense report', 'driver-expenses': 'Driver trip expenses', workshop: 'Workshop costs by truck', 'trip-expenses': 'Trip expense report' };
    const rows = costs
      .map((c) => ({ ...c, date: new Date(c.date).toISOString().slice(0, 10), truck: reg.get(c.vehicleId) || '', trip: tripNo.get(c.tripId) || '', driver: names.get(c.driverId) || '', groupLabel: COST_GROUPS[c.group] || c.group, value: ctx.convert(c.amount, c.currency, c.date), state: c.pending ? 'Pending approval' : 'Approved', tripLink: c.source === 'WORKSHOP_JOB' ? (c.tripSpecific ? 'Trip-specific' : 'General maintenance') : '' }))
      .sort((a, b) => (kind === 'workshop' ? a.truck.localeCompare(b.truck) || a.date.localeCompare(b.date) : a.date.localeCompare(b.date)));
    return exportWith(req, res, {
      title: `${titles[kind]} (${ctx.currency})`,
      filename: `${kind}-${stamp}.xlsx`,
      columns: [
        col('Date', 'date', 12), col('Truck', 'truck'), col('Trip', 'trip'), col('Driver', 'driver', 22), col('Category', 'groupLabel', 26), col('Type', 'category', 18),
        col('Source', 'source', 16), col('Description', 'label', 34), ...(kind === 'fuel' ? [col('Litres', 'litres', 10)] : []), ...(kind === 'workshop' ? [col('Trip link', 'tripLink', 18)] : []),
        col('Amount', 'amount'), col('Currency', 'currency', 8), col(`Amount (${ctx.currency})`, 'value', 16), col('Status', 'state', 16),
      ],
      rows,
    });
  }
  if (kind === 'customers' || kind === 'suppliers') {
    const companyWhere = await financeScope(req);
    const docs = kind === 'customers'
      ? await prisma.finInvoice.findMany({ where: { ...companyWhere, status: { not: 'CANCELLED' } }, select: { customerName: true, total: true, amountPaid: true, currency: true, dueDate: true, status: true } })
      : await prisma.finSupplierBill.findMany({ where: { ...companyWhere, status: { notIn: ['CANCELLED', 'REJECTED'] } }, select: { supplierName: true, amount: true, amountPaid: true, currency: true, dueDate: true, status: true } });
    const by = new Map();
    for (const d of docs) {
      const name = d.customerName || d.supplierName;
      const key = `${name}|${d.currency}`;
      const row = by.get(key) || { name, currency: d.currency, documents: 0, billed: 0, paid: 0, outstanding: 0, overdue: 0 };
      const total = Number(d.total ?? d.amount);
      const out = total - Number(d.amountPaid);
      row.documents += 1; row.billed += total; row.paid += Number(d.amountPaid);
      if (!['DRAFT', 'SUBMITTED', 'VERIFIED'].includes(d.status)) { row.outstanding += out; if (daysOverdue(d.dueDate) > 0) row.overdue += out; }
      by.set(key, row);
    }
    return exportWith(req, res, {
      title: kind === 'customers' ? 'Customer report' : 'Supplier report',
      filename: `${kind}-${stamp}.xlsx`,
      columns: [col(kind === 'customers' ? 'Customer' : 'Supplier', 'name', 32), col('Currency', 'currency', 8), col('Documents', 'documents', 10), col(kind === 'customers' ? 'Invoiced' : 'Billed', 'billed', 16), col('Paid', 'paid', 16), col('Outstanding', 'outstanding', 16), col('Overdue', 'overdue', 16)],
      rows: [...by.values()].map((r) => ({ ...r, billed: round2(r.billed), paid: round2(r.paid), outstanding: round2(r.outstanding), overdue: round2(r.overdue) })),
    });
  }
  if (kind === 'accounting') {
    const { companyWhere, from, to } = await context(req);
    const [invoices, receipts, bills, payments, expenses] = await Promise.all([
      prisma.finInvoice.findMany({ where: { ...companyWhere, status: { notIn: ['DRAFT', 'CANCELLED'] }, issueDate: { gte: from, lte: to } } }),
      prisma.finReceipt.findMany({ where: { ...companyWhere, receivedAt: { gte: from, lte: to } }, include: { invoice: { select: { number: true, customerName: true } } } }),
      prisma.finSupplierBill.findMany({ where: { ...companyWhere, status: { in: ['APPROVED', 'PARTIALLY_PAID', 'PAID'] }, billDate: { gte: from, lte: to } } }),
      prisma.finSupplierPayment.findMany({ where: { ...companyWhere, paidAt: { gte: from, lte: to } }, include: { bill: { select: { number: true, supplierName: true } } } }),
      prisma.finExpense.findMany({ where: { ...companyWhere, status: { in: ['APPROVED', 'REVERSED'] }, expenseDate: { gte: from, lte: to } } }),
    ]);
    const d = (v) => new Date(v).toISOString().slice(0, 10);
    const rows = [
      ...invoices.map((i) => ({ date: d(i.issueDate), type: 'SALES_INVOICE', reference: i.number, party: i.customerName, category: 'Transport revenue', amount: Number(i.total), currency: i.currency, status: i.status })),
      ...receipts.map((r) => ({ date: d(r.receivedAt), type: r.reversedAt ? 'CUSTOMER_RECEIPT_REVERSED' : 'CUSTOMER_RECEIPT', reference: r.number, party: r.invoice.customerName, category: `Against ${r.invoice.number}`, amount: Number(r.amount), currency: r.currency, status: r.method })),
      ...bills.map((b) => ({ date: d(b.billDate), type: 'PURCHASE_INVOICE', reference: b.supplierInvoiceNo || b.number, party: b.supplierName, category: COST_GROUPS[b.category] || b.category, amount: Number(b.amount), currency: b.currency, status: b.status })),
      ...payments.map((p) => ({ date: d(p.paidAt), type: p.method === 'ADVANCE' ? (p.reversedAt ? 'SUPPLIER_ADVANCE_APPLIED_REVERSED' : 'SUPPLIER_ADVANCE_APPLIED') : p.reversedAt ? 'SUPPLIER_PAYMENT_REVERSED' : 'SUPPLIER_PAYMENT', reference: p.number, party: p.bill.supplierName, category: `Against ${p.bill.number}`, amount: Number(p.amount), currency: p.currency, status: p.method })),
      ...expenses.map((e) => ({ date: d(e.expenseDate), type: e.status === 'REVERSED' ? 'EXPENSE_REVERSED' : 'EXPENSE', reference: e.number, party: e.payee || '', category: COST_GROUPS[e.category] || e.category, amount: Number(e.amount), currency: e.currency, status: e.status })),
    ].sort((a, b) => a.date.localeCompare(b.date));
    return exportWith(req, res, {
      title: 'Accounting export',
      filename: `accounting-export-${stamp}.xlsx`,
      columns: [col('Date', 'date', 12), col('Type', 'type', 24), col('Reference', 'reference', 18), col('Party', 'party', 28), col('Category / memo', 'category', 30), col('Amount', 'amount'), col('Currency', 'currency', 8), col('Status', 'status')],
      rows,
    });
  }
  throw ApiError.badRequest('Unknown report');
});

