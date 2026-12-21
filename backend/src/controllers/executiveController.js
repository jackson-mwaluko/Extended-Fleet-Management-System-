import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import { accessibleCompanyIds, canAccessCompany, activeCompanyIds } from '../utils/companyScope.js';
import { buildComplianceAssetRows, buildComplianceDriverRows } from '../services/fleet/compliance.service.js';
import { getControlTowerReadiness } from '../services/connectedOperations.service.js';
import { mapLimit, DASHBOARD_CONCURRENCY } from '../utils/concurrency.js';
import { cached, cachedSoon, scopeKey, TTL, DASHBOARD_CACHE } from '../utils/ttlCache.js';
import { resolveUserPermissions } from '../services/access/permissions.service.js';
import { fleetPermissionsForUser } from '../utils/fleetAccess.js';
import { displayCurrencyFor, displayCacheKey, convertAmount } from '../utils/displayCurrency.js';
import { filterExecutiveDashboard } from '../utils/executiveDashboardAccess.js';
import { periodsFrom, periodFigures } from './workshop/analyticsController.js';
import { tripFigures, utilisation, completedSeries, fuelPer100, safetyScore, regionsFrom, change, DONE_TRIPS } from '../services/executivePeriod.service.js';
import { fuelCostPer100, deliveredTrips, topClients, billingStatus, pctChange, ppChange } from '../services/cfoPeriod.service.js';
import { findLateTrips } from '../services/fleet/lateTrips.service.js';

async function safe(fn, fallback = null) {
  try { return await fn(); } catch { return fallback; }
}

const DAY = 86_400_000;
const TICKET_OPEN = ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_USER'];
const LEAVE_PENDING = ['SUBMITTED', 'PENDING_MANAGER', 'PENDING_HR', 'PENDING_FINAL_APPROVAL'];
const PAY_APPROVAL = ['PENDING_FINANCE_MANAGER', 'PENDING_GENERAL_MANAGER', 'PENDING_FINAL_APPROVAL'];
const PAY_TREASURY = ['SENT_TO_TREASURY', 'IN_TREASURY_REVIEW', 'PENDING_TREASURY_VERIFICATION', 'READY_FOR_PAYMENT', 'PROCESSING_PAYMENT'];
const ASSET_ATTENTION = ['IN_REPAIR', 'LOST'];
const ACTIVE_TRIPS = ['OFFERED_TO_DRIVER','ACCEPTED','PRE_TRIP_INSPECTION','READY_FOR_LOADING','LOADING','LOADED','DEPARTED','IN_TRANSIT','DELAYED','AT_BORDER','ARRIVED','OFFLOADING','DELIVERED','RETURN_JOURNEY'];
const OPEN_WORKSHOP = ['REPORTED','REVIEWED','ASSIGNED','DIAGNOSIS','AWAITING_APPROVAL','WAITING_FOR_PARTS','UNDER_REPAIR','AWAITING_PAYMENT','TESTING','COMPLETED'];
const CLOSED_SHEQ = ['RESOLVED','CLOSED','REJECTED','CANCELLED'];
const OPEN_CAPA_CLOSED = ['VERIFIED','CLOSED','REJECTED'];
const OPEN_ACTIONS = ['OPEN','ACKNOWLEDGED','IN_PROGRESS','WAITING_SOURCE','COMPLETED','RETURNED'];

const num = (v) => Number(v || 0);
const pct = (n, total) => total ? Math.round((n / total) * 100) : 0;

function ticketCompanyWhere(companyIds) {
  const ids = companyIds.length ? companyIds : ['__none__'];
  return { OR: [{ requester: { companyId: { in: ids } } }, { asset: { companyId: { in: ids } } }] };
}


const MILEAGE_EARNINGS = ['ONGOING_MILEAGE', 'RETURN_MILEAGE', 'ADDITIONAL_MILEAGE'];

function dateWindow(start, end, field = 'createdAt') {
  if (!start && !end) return {};
  return { [field]: { ...(start ? { gte: start } : {}), ...(end ? { lt: end } : {}) } };
}

/**
 * Cross-module management finance view.
 * This is deliberately labelled a management view, not a statutory P&L: it
 * combines operational revenue/cost records already captured by FleetOps modules.
 */
async function operatingFinanceSnapshot(companyIds, start = null, end = null, { includeCommitments = false, display = null } = {}) {
  const ids = companyIds?.length ? companyIds : ['__none__'];
  const scope = { companyId: { in: ids } };
  const created = dateWindow(start, end);
  const purchaseWindow = dateWindow(start, end, 'purchaseDate');
  const [billingByCurrency, fuelAgg, mileageAgg, allowanceAgg, tripExpenseAgg, fineAgg, workshopAgg, payrollAgg, sheqAgg, ictSubscriptionAgg, ictCapexAgg] = await Promise.all([
    safe(() => prisma.tripBilling.groupBy({ by: ['currency'], where: { ...scope, ...created }, _sum: { revenue: true } }), []),
    safe(() => prisma.fuelTransaction.aggregate({ where: { ...scope, ...created }, _sum: { totalAmount: true } }), null),
    safe(() => prisma.fleetEarning.aggregate({ where: { ...scope, ...created, kind: { in: MILEAGE_EARNINGS }, payrollExported: false }, _sum: { amount: true } }), null),
    safe(() => prisma.fleetEarning.aggregate({ where: { ...scope, ...created, kind: { notIn: MILEAGE_EARNINGS }, payrollExported: false }, _sum: { amount: true } }), null),
    safe(() => prisma.tripExpense.aggregate({ where: { ...scope, ...created, category: { not: 'FUEL' } }, _sum: { amount: true } }), null),
    safe(() => prisma.fine.aggregate({ where: { ...scope, ...created, responsibleParty: 'COMPANY', status: { not: 'CANCELLED' } }, _sum: { amount: true } }), null),
    safe(() => prisma.workshopJob.aggregate({ where: { ...scope, ...created }, _sum: { totalCost: true } }), null),
    Promise.resolve(null),
    safe(() => prisma.sheqQualityNcr.aggregate({ where: { ...scope, ...created, status: { not: 'CLOSED' } }, _sum: { estimatedCost: true } }), null),
    includeCommitments ? safe(() => prisma.subscription.aggregate({
      where: { OR: [{ companyId: { in: ids } }, { allCompanies: true }], status: { in: ['ACTIVE', 'EXPIRING_SOON'] } },
      _sum: { cost: true }, _count: { _all: true },
    }), null) : null,
    includeCommitments ? safe(() => prisma.asset.aggregate({ where: { ...scope, ...purchaseWindow }, _sum: { purchaseCost: true } }), null) : null,
  ]);

  // Offloaded trips carry their own revenue (rate × delivered quantity). Count
  // it by offload date for trips without a billing record, so a journey is
  // never counted twice.
  const billed = await safe(() => prisma.tripBilling.findMany({ where: scope, select: { tripId: true } }), []);
  const tripRevenue = await safe(() => prisma.trip.groupBy({
    by: ['currency'],
    where: {
      ...scope, deletedAt: null, actualRevenue: { not: null },
      ...(billed.length ? { id: { notIn: billed.map((b) => b.tripId) } } : {}),
      offloadingRecords: { some: dateWindow(start, end, 'offloadedDate') },
    },
    _sum: { actualRevenue: true },
  }), []);
  const revenueParts = [
    ...(billingByCurrency || []).map((r) => ({ currency: r.currency || 'TZS', amount: num(r._sum.revenue) })),
    ...(tripRevenue || []).map((r) => ({ currency: r.currency || 'USD', amount: num(r._sum.actualRevenue) })),
  ].filter((p) => p.amount);

  // Revenue by recorded currency, always returned so nothing is hidden.
  const revenueByCurrency = [...revenueParts.reduce((m, p) => m.set(p.currency, (m.get(p.currency) || 0) + p.amount), new Map())]
    .map(([currency, amount]) => ({ currency, amount }));
  // With a rate (company rate set by Finance, or the viewer's own for today)
  // revenue and costs (recorded in TZS) are converted into one currency. A
  // currency without a rate is left out of the total and listed instead.
  let revenueCurrency;
  let revenue;
  const unconverted = [];
  if (display) {
    revenueCurrency = display.currency;
    revenue = 0;
    for (const p of revenueByCurrency) {
      const v = convertAmount(p.amount, p.currency, display);
      if (v == null) unconverted.push(p);
      else revenue += v;
    }
  } else {
    const byCurrency = new Map();
    for (const p of revenueParts) byCurrency.set(p.currency, (byCurrency.get(p.currency) || 0) + p.amount);
    revenueCurrency = [...byCurrency.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'USD';
    revenue = byCurrency.get(revenueCurrency) || 0;
  }
  const cost = (v) => (display ? convertAmount(num(v), 'TZS', display) ?? num(v) : num(v));
  const fuel = cost(fuelAgg?._sum?.totalAmount);
  const driverMileage = cost(mileageAgg?._sum?.amount);
  const driverAllowances = cost(allowanceAgg?._sum?.amount);
  const tripExpenses = cost(tripExpenseAgg?._sum?.amount);
  const companyFines = cost(fineAgg?._sum?.amount);
  const workshopMaintenance = cost(workshopAgg?._sum?.totalCost);
  const payrollEmployerCost = cost(payrollAgg?._sum?.totalEmployerCost);
  const directOperatingExpenses = fuel + driverMileage + driverAllowances + tripExpenses + companyFines + workshopMaintenance + payrollEmployerCost;
  const operatingResult = revenue - directOperatingExpenses;
  const marginPercent = revenue ? Math.round((operatingResult / revenue) * 1000) / 10 : 0;

  const sheqLoss = cost(sheqAgg?._sum?.estimatedCost);
  const ictSubscriptions = includeCommitments ? cost(ictSubscriptionAgg?._sum?.cost) : 0;
  const ictCapex = includeCommitments ? cost(ictCapexAgg?._sum?.purchaseCost) : 0;

  return {
    currency: display?.currency || 'TZS',
    revenueCurrency,
    revenueByCurrency,
    unconvertedRevenue: unconverted,
    exchangeRate: display ? { usdTzs: display.rate, source: display.source, toTzs: display.toTzs, meta: display.rateMeta || {} } : null,
    revenue,
    directOperatingExpenses,
    operatingResult,
    profit: Math.max(0, operatingResult),
    loss: Math.max(0, -operatingResult),
    marginPercent,
    resultType: operatingResult >= 0 ? 'PROFIT' : 'LOSS',
    expenseBreakdown: [
      { key: 'fuel', name: 'Fleet fuel', module: 'Fleet', value: fuel, to: '/fleet/analytics' },
      { key: 'driverMileage', name: 'Driver mileage', module: 'Fleet', value: driverMileage, to: '/fleet/finance' },
      { key: 'driverAllowances', name: 'Driver allowances & bonuses', module: 'Fleet', value: driverAllowances, to: '/fleet/finance' },
      { key: 'tripExpenses', name: 'Other trip expenses', module: 'Fleet', value: tripExpenses, to: '/fleet/finance' },
      { key: 'companyFines', name: 'Company fines', module: 'Fleet / Compliance', value: companyFines, to: '/fleet/fines' },
      { key: 'workshop', name: 'Workshop & maintenance', module: 'Workshop', value: workshopMaintenance, to: '/workshop/analytics' },
    ],
    exposures: {
      sheqEstimatedLoss: sheqLoss,
      ictSubscriptionCommitment: ictSubscriptions,
      ictSubscriptionCount: includeCommitments ? (ictSubscriptionAgg?._count?._all || 0) : 0,
      ictAssetPurchases: ictCapex,
    },
    costContext: [
      { key: 'fuel', name: 'Fleet fuel', module: 'Fleet · P&L view', value: fuel, to: '/fleet/analytics' },
      { key: 'driverMileage', name: 'Driver mileage', module: 'Fleet · P&L view', value: driverMileage, to: '/fleet/finance' },
      { key: 'driverAllowances', name: 'Driver allowances', module: 'Fleet · P&L view', value: driverAllowances, to: '/fleet/finance' },
      { key: 'tripExpenses', name: 'Trip expenses', module: 'Fleet · P&L view', value: tripExpenses, to: '/fleet/finance' },
      { key: 'companyFines', name: 'Company fines', module: 'Compliance · P&L view', value: companyFines, to: '/fleet/fines' },
      { key: 'workshop', name: 'Maintenance cost', module: 'Workshop · P&L view', value: workshopMaintenance, to: '/workshop/analytics' },
      { key: 'sheqExposure', name: 'SHEQ cost exposure', module: 'SHEQ · estimated exposure', value: sheqLoss, to: '/sheq/quality' },
      { key: 'ictSubscriptions', name: 'ICT subscriptions', module: 'ICT · configured commitment', value: ictSubscriptions, to: '/subscriptions' },
      { key: 'ictCapex', name: 'ICT asset purchases', module: 'ICT · MTD capex context', value: ictCapex, to: '/assets' },
    ],
    note: 'Management operating view from FleetOps module records; it is not a statutory/general-ledger P&L.',
  };
}

async function resolveExecutiveScope(user, actingCompanyId) {
  const accessible = await accessibleCompanyIds(user);
  if (actingCompanyId && await canAccessCompany(user, actingCompanyId)) {
    const exists = await prisma.company.findUnique({ where: { id: actingCompanyId }, select: { id: true } }).catch(() => null);
    if (exists) return { companyIds: [actingCompanyId], focusedCompanyId: actingCompanyId, groupWide: false };
  }

  // General Managers get a deliberately focused company view by default. They can
  // only widen it when their access model explicitly assigns another company and
  // they select that company from the top-bar switcher.
  if (user.role === 'GENERAL_MANAGER' && user.companyId && accessible.includes(user.companyId)) {
    return { companyIds: [user.companyId], focusedCompanyId: user.companyId, groupWide: false };
  }

  if (accessible === 'ALL') {
    const companies = await activeCompanyIds();
    if (companies.length === 1) {
      return { companyIds: companies, focusedCompanyId: companies[0], groupWide: false };
    }
    return { companyIds: companies, focusedCompanyId: null, groupWide: companies.length > 1 };
  }
  return { companyIds: accessible, focusedCompanyId: accessible.length === 1 ? accessible[0] : null, groupWide: accessible.length > 1 };
}

// Build the compliance rows for each company once, in parallel. Returned as a
// Map so a group-wide caller can summarise the whole group AND each company
// without paying for the same rows twice.
async function complianceRowsByCompany(companyIds) {
  const entries = await mapLimit(companyIds || [], DASHBOARD_CONCURRENCY, async (companyId) => {
    const [trucks, trailers, drivers] = await Promise.all([
      buildComplianceAssetRows({ companyId, ownerType: 'VEHICLE' }).catch(() => []),
      buildComplianceAssetRows({ companyId, ownerType: 'TRAILER' }).catch(() => []),
      buildComplianceDriverRows({ companyId }).catch(() => []),
    ]);
    return [companyId, [...trucks, ...trailers, ...drivers]];
  });
  return new Map(entries);
}

function summariseCompliance(assets) {
  const total = assets.length;
  const compliant = assets.filter((x) => x.overallStatus === 'COMPLIANT').length;
  const expiring = assets.filter((x) => x.overallStatus === 'EXPIRING').length;
  const expired = assets.filter((x) => x.overallStatus === 'EXPIRED').length;
  const missing = assets.filter((x) => x.overallStatus === 'MISSING').length;
  const unverified = assets.filter((x) => x.overallStatus === 'UNVERIFIED').length;
  const rejected = assets.filter((x) => x.overallStatus === 'REJECTED').length;
  const dispatchHold30 = assets.filter((x) => (x.renewalHold30Count || 0) > 0).length;
  return {
    assets: total, compliant, expiring, expired, missing, unverified, rejected, dispatchHold30,
    compliantPercent: total ? pct(compliant, total) : 100,
    expiringPercent: pct(expiring, total), expiredPercent: pct(expired, total), missingPercent: pct(missing, total),
    unverifiedPercent: pct(unverified, total), rejectedPercent: pct(rejected, total), dispatchHold30Percent: pct(dispatchHold30, total),
  };
}

// Evaluate readiness for every in-scope vehicle once, keyed by company. Readiness
// is ~8 queries per vehicle, so this is the most expensive thing on the page —
// it must run exactly once per request and be shared by every consumer.
async function readinessRowsByCompany(companyIds) {
  const vehicles = await prisma.vehicle.findMany({
    where: { companyId: { in: companyIds?.length ? companyIds : ['__none__'] }, deletedAt: null, isActive: true },
    select: { id: true, companyId: true, assignedDriverId: true }, take: 500,
  }).catch(() => []);
  const vehiclesByCompany = new Map();
  for (const vehicle of vehicles) {
    if (!vehiclesByCompany.has(vehicle.companyId)) vehiclesByCompany.set(vehicle.companyId, []);
    vehiclesByCompany.get(vehicle.companyId).push(vehicle.id);
  }
  const rowsByCompany = await mapLimit([...vehiclesByCompany.entries()], DASHBOARD_CONCURRENCY, async ([companyId, ids]) => {
    const rows = await getControlTowerReadiness(companyId, ids).catch(() => []);
    return rows.map((row) => ({ ...row, companyId }));
  });
  const byCompany = new Map((companyIds || []).map((id) => [id, []]));
  for (const rows of rowsByCompany) {
    for (const row of rows) {
      if (!byCompany.has(row.companyId)) byCompany.set(row.companyId, []);
      byCompany.get(row.companyId).push(row);
    }
  }
  return byCompany;
}

export async function companyPulseCounts(companyIds) {
  if (!companyIds.length) return new Map();
  const scope = { companyId: { in: companyIds } };
  const [employees, trips, workshop, sheq, lateTrips] = await Promise.all([
    safe(() => prisma.employee.groupBy({ by: ['companyId'], where: { ...scope, status: 'ACTIVE' }, _count: { _all: true } }), []),
    safe(() => prisma.trip.groupBy({ by: ['companyId', 'status'], where: { ...scope, deletedAt: null, status: { in: ACTIVE_TRIPS } }, _count: { _all: true } }), []),
    safe(() => prisma.workshopJob.groupBy({ by: ['companyId', 'status', 'safetyCritical'], where: { ...scope, status: { in: OPEN_WORKSHOP } }, _count: { _all: true } }), []),
    safe(() => prisma.serviceReport.groupBy({ by: ['companyId', 'status', 'severity'], where: { ...scope, status: { notIn: CLOSED_SHEQ } }, _count: { _all: true } }), []),
    // Marked delayed, past a leg allowance or past the route's overstay limit.
    safe(() => findLateTrips(scope), []),
  ]);
  const counts = new Map(companyIds.map((id) => [id, { employees: 0, activeTrips: 0, delayedTrips: 0, workshopOpen: 0, workshopCritical: 0, sheqOpen: 0, sheqCritical: 0 }]));
  const countOf = (row) => row._count?._all || 0;
  for (const row of employees) counts.get(row.companyId).employees += countOf(row);
  for (const row of trips) {
    const target = counts.get(row.companyId);
    target.activeTrips += countOf(row);
  }
  for (const row of lateTrips) {
    const target = counts.get(row.companyId);
    if (target) target.delayedTrips++;
  }
  for (const row of workshop) {
    const target = counts.get(row.companyId);
    target.workshopOpen += countOf(row);
    if (row.safetyCritical) target.workshopCritical += countOf(row);
  }
  for (const row of sheq) {
    const target = counts.get(row.companyId);
    target.sheqOpen += countOf(row);
    if (row.severity === 'CRITICAL') target.sheqCritical += countOf(row);
  }
  return counts;
}

function summariseReadiness(valid) {
  const ready = valid.filter((x) => x.eligible).length;
  const warnings = valid.filter((x) => x.status === 'WARNING').length;
  const byStatus = {};
  for (const x of valid) byStatus[x.status] = (byStatus[x.status] || 0) + 1;
  return { total: valid.length, ready, warnings, unavailable: Math.max(0, valid.length - ready), percent: valid.length ? pct(ready, valid.length) : 100, byStatus };
}

/*
 * The compliance + readiness pass is by far the most expensive thing behind any
 * fleet dashboard, and it depends only on which companies are in scope — not on
 * who is looking. So it is cached under the company set and shared by every
 * viewer: one build serves all executives, and a stale window keeps it off the
 * request path entirely while it refreshes behind them.
 */
function fleetScanKey(companyIds) {
  return `exec:fleetscan:${[...(companyIds || [])].sort().join(',') || 'none'}`;
}

async function buildFleetScan(companyIds) {
  const [complianceByCompany, readinessByCompany] = await Promise.all([
    safe(() => complianceRowsByCompany(companyIds), new Map()),
    safe(() => readinessRowsByCompany(companyIds), new Map()),
  ]);
  return { complianceByCompany, readinessByCompany };
}

const EMPTY_FLEET_SCAN = { complianceByCompany: new Map(), readinessByCompany: new Map() };

// `compliance` and `readiness` are passed in: the group-level pass has already
// evaluated every company's documents and every vehicle's readiness, so pulling
// them apart per company here is free. Recomputing them was the single biggest
// cost on this endpoint.
async function companyPulse(company, compliance, readiness, counts) {
  const companyId = company.id;
  const ticketWhere = ticketCompanyWhere([companyId]);
  const [ictOpen, ictCritical] = await Promise.all([
    safe(() => prisma.ticket.count({ where: { ...ticketWhere, status: { in: TICKET_OPEN } } }), 0),
    safe(() => prisma.ticket.count({ where: { ...ticketWhere, status: { in: TICKET_OPEN }, priority: 'CRITICAL' } }), 0),
  ]);
  const { employees, activeTrips, delayedTrips, workshopOpen, workshopCritical, sheqOpen, sheqCritical } = counts;
  const workshopHealth = Math.max(0, 100 - workshopOpen * 4 - workshopCritical * 12);
  const incidentHealth = Math.max(0, 100 - sheqCritical * 18 - ictCritical * 12 - delayedTrips * 4);
  const healthScore = Math.round((readiness.percent * 0.4) + (compliance.compliantPercent * 0.3) + (workshopHealth * 0.15) + (incidentHealth * 0.15));
  return {
    company: { id: company.id, name: company.name, shortName: company.shortName || company.code || company.name, code: company.code, brandPrimary: company.brandPrimary, logoUrl: company.logoUrl },
    healthScore,
    formula: '40% readiness + 30% compliance + 15% workshop health + 15% incident/ICT health',
    employees, activeTrips, delayedTrips, workshopOpen, workshopCritical, sheqOpen, sheqCritical, ictOpen, ictCritical,
    treasuryPending: treasuryAgg?._count?._all || 0,
    treasuryOutstanding: num(treasuryAgg?._sum?.outstandingAmount),
    compliancePercent: compliance.compliantPercent,
    complianceHolds: compliance.dispatchHold30 || 0,
    readinessPercent: readiness.percent,
    readyTrucks: readiness.ready,
    fleetTotal: readiness.total,
    holds: readiness.unavailable,
    finance: {
      availableCash: num(companyBank?._sum?.availableBalance), currentBankBalance: num(companyBank?._sum?.currentBalance),
      payrollNetMtd: num(companyPayroll?._sum?.totalNet), payrollEmployerCostMtd: num(companyPayroll?._sum?.totalEmployerCost), payrollRunsMtd: companyPayroll?._count?._all || 0,
      pendingFinanceReview: companyFinanceReview, pendingGmApproval: companyGmPayments,
    },
  };
}

/*
 * The payload is cached per viewer, acting company and requested panels.
 *
 * Even the "cheap" half of this endpoint is ~40 aggregate queries against a
 * remote database (~145ms per round trip), which is about a second of waiting
 * that no amount of parallelism removes. Since these are read-only summaries,
 * the first viewer pays for the build and everyone after that — including the
 * same person reopening the dashboard — is served from memory while it
 * refreshes behind them.
 */
export const executiveDashboard = asyncHandler(async (req, res) => {
  const flags = {
    includeDetails: req.query.includeDetails === 'true',
    includeCompanyComparison: req.query.includeCompanyComparison === 'true',
    includeReadiness: req.query.includeReadiness === 'true',
    fresh: req.query.fresh === '1' || req.query.fresh === 'true',
  };
  const panels = `${flags.includeDetails ? 'd' : ''}${flags.includeCompanyComparison ? 'c' : ''}${flags.includeReadiness ? 'r' : ''}` || 'core';
  const display = await displayCurrencyFor(req.user);
  const build = () => buildExecutiveDashboard({ user: req.user, actingCompanyId: req.actingCompanyId, flags, display });
  const data = flags.fresh
    ? await build()
    // Built from the role and the resolved company scope: shared by viewers who have both the same.
    : await cached(`exec:dash:${scopeKey(req.user.role, await resolveExecutiveScope(req.user, req.actingCompanyId))}:${panels}:${displayCacheKey(display)}`, TTL.DASHBOARD, build, DASHBOARD_CACHE);
  if (['GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(req.user.role)) {
    const [permissions, fleetPermissions] = await Promise.all([
      resolveUserPermissions(req.user.id, req.actingCompanyId), fleetPermissionsForUser(req.user, req.actingCompanyId),
    ]);
    return res.json({ success: true, data: filterExecutiveDashboard(data, permissions, fleetPermissions) });
  }
  res.json({ success: true, data });
});

async function buildExecutiveDashboard({ user, actingCompanyId, flags, display = null }) {
  // The command surface only needs the current operational pulse.  Historical
  // finance series and the per-company drill-down are substantially more
  // expensive (especially for an ALL-companies Super Admin), so callers opt
  // into those secondary panels instead of holding up first paint.
  const includeDetails = flags.includeDetails;
  const includeCompanyComparison = flags.includeCompanyComparison;
  // Fleet readiness/compliance is the one panel that cannot be derived from
  // cheap counts, so the page opts into it separately once it has painted.
  const includeReadiness = flags.includeReadiness;
  // A Refresh press must bypass every cache and re-read the database.
  const fresh = flags.fresh;
  const scopeInfo = await resolveExecutiveScope(user, actingCompanyId);
  const companyIds = scopeInfo.companyIds;
  const scope = { companyId: { in: companyIds.length ? companyIds : ['__none__'] } };
  const ticketWhere = ticketCompanyWhere(companyIds);
  const now = new Date();
  const soon = new Date(now.getTime() + 30 * DAY);
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const yesterday = new Date(now.getTime() - DAY);
  const isGroupExec = ['GCEO', 'GCFO', 'SUPER_ADMIN'].includes(user.role) && scopeInfo.groupWide;
  const roleView = user.role === 'GENERAL_MANAGER' ? 'GENERAL_MANAGER' : isGroupExec ? 'GROUP_EXECUTIVE' : 'EXECUTIVE_FOCUSED';

  const companies = await prisma.company.findMany({
    where: { id: { in: companyIds.length ? companyIds : ['__none__'] } },
    select: { id: true, name: true, shortName: true, code: true, brandPrimary: true, logoUrl: true },
    orderBy: { name: 'asc' },
  }).catch(() => []);

  const [
    activeEmployees, newEmployeesThisMonth, totalEmployees, totalDrivers, activeDrivers, staffEmployees, employeesOnLeave,
    openTickets, criticalTickets,
    totalAssets, assetsInRepair, assetsWarrantyExpiring,
    expiringLicenses, attendanceToday,
    payrollAwaiting, leaveRequests, treasuryPending, advancesPending,
    treasuryValueAgg, openWorkshop, workshopCritical, workshopWaitingParts, workshopRelease,
    sheqOpen, sheqCritical, overdueCapa, openOperationalActions,
    activeTrips, delayedTrips, driversOnTrip, activeFleet, borderDelays, deliveriesToday, trackingAssets,
  ] = await Promise.all([
    safe(() => prisma.employee.count({ where: { ...scope, status: 'ACTIVE' } }), 0),
    safe(() => prisma.employee.count({ where: { ...scope, createdAt: { gte: startOfMonth } } }), 0),
    safe(() => prisma.employee.count({ where: scope }), 0),
    safe(() => prisma.employee.count({ where: { ...scope, staffType: 'DRIVER', status: { notIn: ['RESIGNED','TERMINATED','RETIRED','DECEASED'] } } }), 0),
    safe(() => prisma.driverProfile.count({ where: { ...scope, deletedAt: null, isActive: true } }), 0),
    safe(() => prisma.employee.count({ where: { ...scope, staffType: { not: 'DRIVER' }, status: 'ACTIVE' } }), 0),
    safe(() => prisma.employee.count({ where: { ...scope, status: 'ON_LEAVE' } }), 0),
    safe(() => prisma.ticket.count({ where: { ...ticketWhere, status: { in: TICKET_OPEN } } }), 0),
    safe(() => prisma.ticket.count({ where: { ...ticketWhere, status: { in: TICKET_OPEN }, priority: 'CRITICAL' } }), 0),
    safe(() => prisma.asset.count({ where: scope }), 0),
    safe(() => prisma.asset.count({ where: { ...scope, status: { in: ASSET_ATTENTION } } }), 0),
    safe(() => prisma.asset.count({ where: { ...scope, warrantyEnd: { not: null, lte: soon } } }), 0),
    safe(() => prisma.subscription.count({ where: { ...scope, OR: [{ expiryDate: { not: null, lte: soon } }, { renewalDate: { not: null, lte: soon } }] } }), 0),
    Promise.resolve(null),
    Promise.resolve(0),
    Promise.resolve(0),
    Promise.resolve(0),
    Promise.resolve(0),
    Promise.resolve(null),
    safe(() => prisma.workshopJob.count({ where: { ...scope, status: { in: OPEN_WORKSHOP } } }), 0),
    safe(() => prisma.workshopJob.count({ where: { ...scope, status: { in: OPEN_WORKSHOP }, safetyCritical: true } }), 0),
    safe(() => prisma.workshopJob.count({ where: { ...scope, status: 'WAITING_FOR_PARTS' } }), 0),
    safe(() => prisma.workshopJob.count({ where: { ...scope, status: { in: ['TESTING','COMPLETED'] } } }), 0),
    safe(() => prisma.serviceReport.count({ where: { ...scope, status: { notIn: CLOSED_SHEQ } } }), 0),
    safe(() => prisma.serviceReport.count({ where: { ...scope, status: { notIn: CLOSED_SHEQ }, severity: 'CRITICAL' } }), 0),
    safe(() => prisma.correctiveAction.count({ where: { ...scope, status: { notIn: OPEN_CAPA_CLOSED }, dueDate: { lt: now } } }), 0),
    safe(() => prisma.operationalActionRequest.count({ where: { ...scope, status: { in: OPEN_ACTIONS } } }), 0),
    safe(() => prisma.trip.count({ where: { ...scope, deletedAt: null, status: { in: ACTIVE_TRIPS } } }), 0),
    safe(() => findLateTrips(scope).then((rows) => rows.length), 0),
    safe(() => prisma.driverProfile.count({ where: { ...scope, deletedAt: null, isActive: true, opStatus: 'ON_TRIP' } }), 0),
    safe(() => prisma.vehicle.count({ where: { ...scope, deletedAt: null, isActive: true } }), 0),
    safe(() => prisma.trip.count({ where: { ...scope, deletedAt: null, status: 'AT_BORDER' } }), 0),
    safe(() => prisma.trip.count({ where: { ...scope, deletedAt: null, expectedArrival: { gte: startOfDay, lt: new Date(startOfDay.getTime() + DAY) }, status: { in: ACTIVE_TRIPS } } }), 0),
    safe(() => prisma.asset.findMany({ where: { ...scope, fleetTechnologyRole: { in: ['GPS_TRACKER', 'TRACKING_UNIT', 'GPS', 'TELEMATICS'] } }, select: { technologyStatus: true, lastTelemetryAt: true } }), []),
  ]);

  // Evaluate compliance + readiness ONCE for the whole scope, keep the per-company
  // breakdown, and derive both the group totals and the company comparison from it.
  //
  // First paint never blocks on this scan: it is taken only if a shared cached
  // copy already exists, otherwise the build starts behind the response and the
  // page asks again with includeReadiness once it has painted. A caller that
  // genuinely needs the numbers in the response (that follow-up, the company
  // drill-down, or an explicit refresh) waits for the same single build.
  const needsFleetScan = includeReadiness || includeCompanyComparison || fresh;
  const scanKey = fleetScanKey(companyIds);
  const fleetScan = needsFleetScan
    ? (fresh
      ? await buildFleetScan(companyIds)
      : await cached(scanKey, TTL.DASHBOARD, () => buildFleetScan(companyIds), DASHBOARD_CACHE))
    : cachedSoon(scanKey, TTL.DASHBOARD, () => buildFleetScan(companyIds), DASHBOARD_CACHE);
  const readinessPending = !fleetScan;
  const { complianceByCompany, readinessByCompany } = fleetScan || EMPTY_FLEET_SCAN;
  const fleetCompliance = summariseCompliance([...complianceByCompany.values()].flat());
  const fleetReadiness = summariseReadiness([...readinessByCompany.values()].flat());

  const [fuelAll, fuelMtd, earnAll, earnMtd, expAll, expMtd, fineAll, fineMtd, workshopCostMtd] = includeDetails ? await Promise.all([
    safe(() => prisma.fuelTransaction.aggregate({ where: scope, _sum: { totalAmount: true } }), null),
    safe(() => prisma.fuelTransaction.aggregate({ where: { ...scope, createdAt: { gte: startOfMonth } }, _sum: { totalAmount: true } }), null),
    safe(() => prisma.fleetEarning.aggregate({ where: scope, _sum: { amount: true } }), null),
    safe(() => prisma.fleetEarning.aggregate({ where: { ...scope, createdAt: { gte: startOfMonth } }, _sum: { amount: true } }), null),
    safe(() => prisma.tripExpense.aggregate({ where: scope, _sum: { amount: true } }), null),
    safe(() => prisma.tripExpense.aggregate({ where: { ...scope, createdAt: { gte: startOfMonth } }, _sum: { amount: true } }), null),
    safe(() => prisma.fine.aggregate({ where: scope, _sum: { amount: true } }), null),
    safe(() => prisma.fine.aggregate({ where: { ...scope, createdAt: { gte: startOfMonth } }, _sum: { amount: true } }), null),
    safe(() => prisma.workshopJob.aggregate({ where: { ...scope, createdAt: { gte: startOfMonth } }, _sum: { totalCost: true } }), null),
  ]) : Array(9).fill(null);
  const expenses = {
    fuel: num(fuelAll?._sum?.totalAmount), driverEarnings: num(earnAll?._sum?.amount), tripExpenses: num(expAll?._sum?.amount), fines: num(fineAll?._sum?.amount),
    mtd: { fuel: num(fuelMtd?._sum?.totalAmount), driverEarnings: num(earnMtd?._sum?.amount), tripExpenses: num(expMtd?._sum?.amount), fines: num(fineMtd?._sum?.amount) },
  };
  expenses.total = expenses.fuel + expenses.driverEarnings + expenses.tripExpenses + expenses.fines;
  expenses.mtd.total = expenses.mtd.fuel + expenses.mtd.driverEarnings + expenses.mtd.tripExpenses + expenses.mtd.fines;
  expenses.breakdown = [
    { key: 'fuel', name: 'Fuel', value: expenses.fuel, mtd: expenses.mtd.fuel },
    { key: 'earnings', name: 'Driver allowances', value: expenses.driverEarnings, mtd: expenses.mtd.driverEarnings },
    { key: 'expenses', name: 'Trip expenses', value: expenses.tripExpenses, mtd: expenses.mtd.tripExpenses },
    { key: 'fines', name: 'Fines', value: expenses.fines, mtd: expenses.mtd.fines },
  ];

  const managementFinance = includeDetails
    ? await operatingFinanceSnapshot(companyIds, startOfMonth, null, { includeCommitments: true, display })
    : null;
  if (managementFinance) managementFinance.period = { key: 'MTD', label: now.toLocaleString('en-US', { month: 'long', year: 'numeric' }), start: startOfMonth.toISOString(), end: now.toISOString() };

  // V27: My Dashboard is the executive command surface. Finance is therefore
  // summarized alongside operations instead of requiring a separate executive page.
  const [bankAgg, payrollMtdAgg, advanceOutstandingAgg, paymentStatusRows] = includeDetails ? await Promise.all([
    Promise.resolve(null),
    Promise.resolve(null),
    Promise.resolve(null),
    Promise.resolve([]),
  ]) : Array(4).fill(null);
  const showExecutiveBalances = ['GCEO','GCFO','SUPER_ADMIN'].includes(user.role);
  const [pendingFinancePayments, pendingGmPayments, failedPayments, payrollFinanceReview, payrollGmReview, payrollFinalApproval] = await Promise.all([
    Promise.resolve(0), Promise.resolve(0), Promise.resolve(0), Promise.resolve(0), Promise.resolve(0), Promise.resolve(0),
  ]);
  const financePulse = {
    bankAccounts: bankAgg?._count?._all || 0,
    currentBankBalance: showExecutiveBalances ? num(bankAgg?._sum?.currentBalance) : null,
    availableCash: showExecutiveBalances ? num(bankAgg?._sum?.availableBalance) : null,
    ledgerBalance: showExecutiveBalances ? num(bankAgg?._sum?.ledgerBalance) : null,
    payrollRunsMtd: payrollMtdAgg?._count?._all || 0,
    payrollGrossMtd: num(payrollMtdAgg?._sum?.totalGross),
    payrollNetMtd: num(payrollMtdAgg?._sum?.totalNet),
    payrollEmployerCostMtd: num(payrollMtdAgg?._sum?.totalEmployerCost),
    advanceOutstanding: num(advanceOutstandingAgg?._sum?.outstanding),
    paymentStatus: (paymentStatusRows || []).map((r) => ({ status: r.status, count: r._count?._all || 0, outstanding: num(r._sum?.outstandingAmount), total: num(r._sum?.totalAmount) })),
    issues: { pendingFinancePayments, pendingGmPayments, failedPayments, payrollFinanceReview, payrollGmReview, payrollFinalApproval },
    balanceVisibility: showExecutiveBalances ? 'FULL' : 'RESTRICTED',
  };

  // The six month buckets are independent of one another, so they run as one
  // fan-out instead of six chained round trips.
  const financeTrend = includeDetails ? await mapLimit(monthBuckets(6), DASHBOARD_CONCURRENCY, async (bucket) => {
    const [pay, payroll, operating] = await Promise.all([
      Promise.resolve(null),
      Promise.resolve(null),
      operatingFinanceSnapshot(companyIds, bucket.start, bucket.end, { display }),
    ]);
    return {
      month: bucket.name, requested: num(pay?._sum?.totalAmount), paid: num(pay?._sum?.paidAmount),
      payrollNet: num(payroll?._sum?.totalNet), employerCost: num(payroll?._sum?.totalEmployerCost),
      revenue: operating.revenue, operatingExpenses: operating.directOperatingExpenses, operatingResult: operating.operatingResult,
    };
  }) : [];
  const assetAttention = assetsInRepair + assetsWarrantyExpiring;
  const assetHealth = totalAssets > 0 ? Math.max(0, Math.round((1 - assetAttention / totalAssets) * 100)) : 100;
  const ictScore = Math.max(0, 100 - (criticalTickets * 8) - (Math.max(0, openTickets - criticalTickets) * 1) - (expiringLicenses * 3) - (assetsInRepair * 2));
  // Do not call getMorningControlTower here. It performs another full
  // vehicle-by-vehicle readiness scan, duplicating the scan above and making
  // the executive landing page wait several seconds. The dashboard already
  // has all data needed for its headline, so derive the lightweight brief from
  // these shared aggregates instead.
  const readinessByStatus = fleetReadiness.byStatus || {};
  const statusCount = (...statuses) => statuses.reduce((total, status) => total + Number(readinessByStatus[status] || 0), 0);
  const trackerOffline = (trackingAssets || []).filter((asset) => !asset.lastTelemetryAt
    || (now.getTime() - new Date(asset.lastTelemetryAt).getTime()) > 180 * 60 * 1000
    || ['OFFLINE', 'FAILED', 'IN_REPAIR'].includes(String(asset.technologyStatus || '').toUpperCase())).length;
  const h = {
    fleet: activeFleet, onTrip: activeTrips, ready: fleetReadiness.ready,
    workshopHold: statusCount('WORKSHOP_HOLD'), complianceHold: statusCount('COMPLIANCE_HOLD'),
    sheqHold: statusCount('SHEQ_HOLD'), driverHold: statusCount('DRIVER_HOLD'), ictHold: statusCount('ICT_HOLD'),
  };
  const p = {
    deliveriesToday, borderDelays, criticalExceptions: criticalTickets + sheqCritical + workshopCritical,
    fuelExceptions: 0, workshopReleases: workshopRelease,
    documents30: fleetCompliance.expiring + fleetCompliance.expired + fleetCompliance.missing,
    ictTrackingHealthy: Math.max(0, trackingAssets.length - trackerOffline), ictTrackingTotal: trackingAssets.length,
  };
  const brief = { headline: h, pulse: p, changedSinceYesterday: [] };
  const anyRed = criticalTickets > 0 || fleetCompliance.expired > 0 || fleetCompliance.missing > 0 || fleetCompliance.rejected > 0 || fleetCompliance.dispatchHold30 > 0 || fleetReadiness.unavailable > 0 || sheqCritical > 0 || workshopCritical > 0;

  let companyComparison = [];
  if (includeCompanyComparison && isGroupExec && companies.length) {
    const comparisonCompanies = companies.slice(0, 12);
    const pulseCounts = await companyPulseCounts(comparisonCompanies.map((company) => company.id));
    const rows = await mapLimit(comparisonCompanies, DASHBOARD_CONCURRENCY, (company) => companyPulse(
      company,
      summariseCompliance(complianceByCompany.get(company.id) || []),
      summariseReadiness(readinessByCompany.get(company.id) || []),
      pulseCounts.get(company.id),
    ));
    companyComparison = rows.sort((a, b) => a.healthScore - b.healthScore);
  }

  const attention = [
    { key: 'criticalExceptions', label: 'Critical Exceptions', value: p.criticalExceptions || 0, severity: (p.criticalExceptions || 0) ? 'critical' : 'healthy', to: '/fleet/operations-control-tower' },
    { key: 'borderDelays', label: 'Border Delays', value: p.borderDelays || 0, severity: (p.borderDelays || 0) ? 'warning' : 'healthy', to: '/fleet/trips?status=AT_BORDER' },
    { key: 'fuelExceptions', label: 'Fuel Exceptions', value: p.fuelExceptions || 0, severity: (p.fuelExceptions || 0) ? 'warning' : 'healthy', to: '/fleet/analytics' },
    { key: 'workshopReleases', label: 'Workshop Releases', value: p.workshopReleases || 0, severity: (p.workshopReleases || 0) ? 'info' : 'healthy', to: '/workshop/issues' },
    { key: 'documents30', label: 'Documents ≤30d', value: p.documents30 || fleetCompliance.dispatchHold30 || 0, severity: (p.documents30 || fleetCompliance.dispatchHold30) ? 'warning' : 'healthy', to: '/compliance' },
    { key: 'ictTracking', label: 'ICT / Tracking Health', value: `${p.ictTrackingHealthy || 0}/${p.ictTrackingTotal || 0}`, severity: (p.ictTrackingHealthy || 0) < (p.ictTrackingTotal || 0) ? 'warning' : 'healthy', to: '/assets' },
    { key: 'financeApprovals', label: user.role === 'GENERAL_MANAGER' ? 'GM Finance Approval' : 'Fleet Finance Approvals', value: user.role === 'GENERAL_MANAGER' ? financePulse.issues.pendingGmPayments : financePulse.issues.pendingFinancePayments + financePulse.issues.pendingGmPayments, severity: (user.role === 'GENERAL_MANAGER' ? financePulse.issues.pendingGmPayments : financePulse.issues.pendingFinancePayments + financePulse.issues.pendingGmPayments) ? 'warning' : 'healthy', to: '/fleet/finance' },
  ];

  const changes24h = (brief.changedSinceYesterday || []).slice(0, 12);
  const companyLabel = scopeInfo.focusedCompanyId ? companies.find((c) => c.id === scopeInfo.focusedCompanyId)?.name || 'Focused company' : `${companies.length} companies`;

  return {
    overall: anyRed ? 'attention' : 'healthy', generatedAt: now.toISOString(), roleView,
    // Tells the page that every readiness/compliance-derived figure below is not
    // yet known (rather than genuinely zero), so it can show those tiles as
    // still calculating and ask again with includeReadiness=true.
    readinessPending,
    scope: { groupWide: isGroupExec, focusedCompanyId: scopeInfo.focusedCompanyId, companyCount: companies.length, label: companyLabel, companies },
    principle: 'What requires my action, what is blocked because of my department, what is coming next, and what changed since yesterday?',
    morning: brief,
    kpis: {
      activeEmployees: { value: activeEmployees, delta: newEmployeesThisMonth, deltaLabel: 'this month', status: 'healthy' },
      openTickets: { value: openTickets, sub: `${criticalTickets} critical`, status: criticalTickets > 0 ? 'critical' : openTickets > 0 ? 'warning' : 'healthy' },
      criticalAssets: { value: assetAttention, sub: `${assetsInRepair} in repair`, status: assetAttention > 0 ? 'warning' : 'healthy' },
      expiringLicenses: { value: expiringLicenses, sub: 'within 30 days', status: expiringLicenses > 0 ? 'warning' : 'healthy' },
      attendanceToday: { value: attendanceToday, sub: attendanceToday == null ? 'n/a' : 'records today', status: 'info' },
      fleetCompliance: { value: fleetCompliance.compliantPercent, unit: '%', sub: `${fleetCompliance.dispatchHold30} dispatch hold`, status: fleetCompliance.expired || fleetCompliance.missing || fleetCompliance.rejected ? 'critical' : fleetCompliance.dispatchHold30 || fleetCompliance.expiring ? 'warning' : 'healthy' },
      fleetReadiness: { value: fleetReadiness.percent, unit: '%', sub: `${fleetReadiness.ready}/${fleetReadiness.total} ready`, status: fleetReadiness.unavailable > 0 ? 'warning' : 'healthy' },
    },
    headline: {
      fleet: h.fleet || fleetReadiness.total || 0, onTrip: h.onTrip || activeTrips, ready: h.ready || fleetReadiness.ready || 0,
      workshopHold: h.workshopHold || 0, complianceHold: h.complianceHold || 0, sheqHold: h.sheqHold || 0, driverHold: h.driverHold || 0, ictHold: h.ictHold || 0,
    },
    attention,
    modules: {
      fleet: { total: h.fleet || fleetReadiness.total || 0, onTrip: h.onTrip || activeTrips, ready: h.ready || fleetReadiness.ready || 0, delayed: delayedTrips, driversOnTrip, deliveriesToday: p.deliveriesToday || 0, borderDelays: p.borderDelays || 0, fuelExceptions: p.fuelExceptions || 0, readinessPercent: fleetReadiness.percent, to: '/fleet/operations-control-tower' },
      workshop: { openJobs: openWorkshop, safetyCritical: workshopCritical, waitingParts: workshopWaitingParts, awaitingRelease: workshopRelease, mtdCost: num(workshopCostMtd?._sum?.totalCost), to: '/workshop/issues' },
      compliance: { ...fleetCompliance, documents30: p.documents30 || 0, to: '/compliance' },
      sheq: { openCases: sheqOpen, criticalOpen: sheqCritical, overdueCapa, to: '/sheq/desk' },
      ict: { openIssues: openTickets, criticalIssues: criticalTickets, assetHealth, assetsAttention: assetAttention, expiringLicenses, trackingHealthy: p.ictTrackingHealthy || 0, trackingTotal: p.ictTrackingTotal || 0, score: ictScore, to: '/ict/issues' },
      people: { active: activeEmployees, total: totalEmployees, staff: staffEmployees, totalDrivers, activeDrivers, driversOnTrip, driverActivePercent: pct(activeDrivers, totalDrivers), driverUtilizationPercent: pct(driversOnTrip, activeDrivers), onLeave: employeesOnLeave, newThisMonth: newEmployeesThisMonth, to: '/fleet/drivers' },
      finance: { fleetExpenseMtd: expenses.mtd.total, fleetExpenseTotal: expenses.total, ...financePulse, to: '/fleet/finance' },
      governance: { openActions: openOperationalActions, changed24h: changes24h.length, to: '/my-desk' },
    },
    performance: {
      assetHealth, ictScore, fleetCompliance, fleetReadiness,
      fleetPeople: { active: activeEmployees, total: totalEmployees, totalDrivers, activeDrivers, driversOnTrip, driverActivePercent: pct(activeDrivers, totalDrivers), driverUtilizationPercent: pct(driversOnTrip, activeDrivers), newThisMonth: newEmployeesThisMonth },
      finance: { ...financePulse },
    },
    expenses,
    finance: { ...financePulse, trend: financeTrend, management: managementFinance },
    companyComparison,
    changes24h,
    recent: changes24h,
    generatedWindow: { since: yesterday.toISOString(), until: now.toISOString() },
  };
}

function monthBuckets(months = 6) {
  const now = new Date();
  const out = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const start = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const end = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
    out.push({
      key: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}`,
      name: start.toLocaleString('en-US', { month: 'short' }),
      start,
      end,
    });
  }
  return out;
}

/**
 * Finance-only My Dashboard for Finance Manager and Finance Assistant.
 * It intentionally contains no Fleet/SHEQ/Workshop/ICT operational cards.
 * Confidential balance values are only populated when the caller has the
 * corresponding Treasury grant; approval actions remain stage-specific.
 */
export const financeDashboard = asyncHandler(async (_req, res) => {
  res.json({ success: true, data: { removed: true, message: 'Finance dashboard removed with Payroll and Treasury modules.' } });
});

/*
 * CFO dashboard, shared by GCFO and Finance Manager: fleet size, trips in
 * progress and the management operating P&L (revenue vs direct cost) for the
 * companies in scope. Figures come from operatingFinanceSnapshot so they
 * reconcile with the executive finance panel.
 */
const CFO_ACTIVE_TRIPS = ['ACCEPTED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'LOADING', 'LOADED', 'DEPARTED', 'IN_TRANSIT', 'AT_BORDER', 'DELAYED', 'ARRIVED', 'OFFLOADING', 'RETURN_JOURNEY'];

const pnl = (s) => ({ revenue: s.revenue, cost: s.directOperatingExpenses, result: s.operatingResult, marginPercent: s.marginPercent, resultType: s.resultType });

async function fleetCounts(companyIds) {
  const scope = { companyId: { in: companyIds.length ? companyIds : ['__none__'] } };
  const vWhere = { ...scope, deletedAt: null, isActive: true };
  const [byStatus, activeTrips, delayedTrips, atBorder] = await Promise.all([
    safe(() => prisma.vehicle.groupBy({ by: ['status'], where: vWhere, _count: { _all: true } }), []),
    safe(() => prisma.trip.count({ where: { ...scope, deletedAt: null, status: { in: CFO_ACTIVE_TRIPS } } }), 0),
    safe(() => findLateTrips(scope).then((rows) => rows.length), 0),
    safe(() => prisma.trip.count({ where: { ...scope, deletedAt: null, status: 'AT_BORDER' } }), 0),
  ]);
  const status = Object.fromEntries(byStatus.map((r) => [r.status, r._count?._all || 0]));
  const totalTrucks = Object.entries(status).filter(([k]) => k !== 'RETIRED').reduce((t, [, v]) => t + v, 0);
  const inTransit = status.IN_TRANSIT || 0;
  return {
    totalTrucks, available: status.AVAILABLE || 0, inTransit, underMaintenance: status.UNDER_MAINTENANCE || 0, retired: status.RETIRED || 0,
    activeTrips, delayedTrips, atBorder,
    utilisationPercent: pct(Math.max(inTransit, Math.min(activeTrips, totalTrucks)), totalTrucks),
  };
}

async function buildCfoDashboard({ user, actingCompanyId, display = null }) {
  const scopeInfo = await resolveExecutiveScope(user, actingCompanyId);
  const { companyIds } = scopeInfo;
  const now = new Date();
  const startOfYear = new Date(now.getFullYear(), 0, 1);
  const buckets = monthBuckets(6);

  const [companies, fleet, trend, ytd] = await Promise.all([
    prisma.company.findMany({
      where: { id: { in: companyIds.length ? companyIds : ['__none__'] } },
      select: { id: true, name: true, shortName: true, code: true, brandPrimary: true },
      orderBy: { name: 'asc' },
    }).catch(() => []),
    fleetCounts(companyIds),
    mapLimit(buckets, DASHBOARD_CONCURRENCY, async (b) => ({ key: b.key, month: b.name, snapshot: await operatingFinanceSnapshot(companyIds, b.start, b.end, { display }) })),
    operatingFinanceSnapshot(companyIds, startOfYear, null, { display }),
  ]);

  const current = trend[trend.length - 1].snapshot;
  const previous = trend[trend.length - 2]?.snapshot;
  const mtd = { ...pnl(current), breakdown: current.expenseBreakdown.filter((x) => x.value > 0).sort((a, b) => b.value - a.value) };

  let companyBreakdown = [];
  if (scopeInfo.groupWide && companies.length > 1) {
    companyBreakdown = await mapLimit(companies.slice(0, 12), DASHBOARD_CONCURRENCY, async (c) => {
      const [f, s] = await Promise.all([fleetCounts([c.id]), operatingFinanceSnapshot([c.id], buckets[buckets.length - 1].start, null, { display })]);
      return { company: { id: c.id, name: c.name, shortName: c.shortName || c.code || c.name, brandPrimary: c.brandPrimary }, trucks: f.totalTrucks, activeTrips: f.activeTrips, ...pnl(s) };
    });
    companyBreakdown.sort((a, b) => b.revenue - a.revenue);
  }

  return {
    generatedAt: now.toISOString(),
    currency: current.currency,
    revenueCurrency: current.revenueCurrency,
    period: { label: now.toLocaleString('en-US', { month: 'long', year: 'numeric' }), start: buckets[buckets.length - 1].start.toISOString() },
    scope: {
      groupWide: scopeInfo.groupWide, focusedCompanyId: scopeInfo.focusedCompanyId, companyCount: companies.length,
      label: scopeInfo.focusedCompanyId ? companies.find((c) => c.id === scopeInfo.focusedCompanyId)?.name || 'Focused company' : `${companies.length} companies`,
    },
    fleet,
    finance: {
      mtd,
      previous: previous ? pnl(previous) : null,
      ytd: pnl(ytd),
      perTruck: { revenue: fleet.totalTrucks ? Math.round(current.revenue / fleet.totalTrucks) : 0, cost: fleet.totalTrucks ? Math.round(current.directOperatingExpenses / fleet.totalTrucks) : 0 },
      trend: trend.map((b) => ({ key: b.key, month: b.month, revenue: b.snapshot.revenue, cost: b.snapshot.directOperatingExpenses, result: b.snapshot.operatingResult })),
      exposures: { sheqEstimatedLoss: current.exposures.sheqEstimatedLoss },
      note: current.note,
    },
    companies: companyBreakdown,
  };
}

export const cfoDashboard = asyncHandler(async (req, res) => {
  const fresh = req.query.fresh === '1' || req.query.fresh === 'true';
  const display = await displayCurrencyFor(req.user);
  const build = () => buildCfoDashboard({ user: req.user, actingCompanyId: req.actingCompanyId, display });
  const data = fresh ? await build() : await cached(`cfo:dash:${scopeKey(await resolveExecutiveScope(req.user, req.actingCompanyId))}:${displayCacheKey(display)}`, TTL.DASHBOARD, build, DASHBOARD_CACHE);
  // GCFO visibility follows the leadership matrix, so a revoked grant hides the
  // figures immediately even while the cached aggregate is still warm.
  if (req.user.role === 'GCFO') {
    const fleetPermissions = await fleetPermissionsForUser(req.user, req.actingCompanyId);
    const result = { ...data };
    if (!fleetPermissions.includes('fleet.dashboard.view')) {
      result.fleet = null;
      result.companies = (result.companies || []).map(({ trucks, activeTrips, ...row }) => row);
    }
    if (!fleetPermissions.includes('fleet.finance.view')) { result.finance = null; result.companies = []; }
    return res.json({ success: true, data: result });
  }
  res.json({ success: true, data });
});

/*
 * Expected (at loading) vs actual (at offload) revenue for deliveries
 * offloaded in the window: totals, a breakdown by reason, and the trips with
 * the biggest gaps. Amounts are converted like the rest of Financials.
 */
async function revenueVarianceSummary(companyIds, start, end, display) {
  const rows = await safe(() => prisma.offloadingRecord.findMany({
    where: {
      companyId: { in: companyIds.length ? companyIds : ['__none__'] },
      ...dateWindow(start, end, 'offloadedDate'),
      OR: [{ revenueVariance: { not: null } }, { revenueVarianceReason: { in: ['NO_RATE', 'NO_EXPECTED'] } }],
    },
    select: {
      id: true, tripId: true, offloadedDate: true, offloadedTonnes: true, currency: true,
      expectedRevenue: true, actualRevenue: true, revenueVariance: true, revenueVariancePercent: true, revenueVarianceReason: true,
      trip: { select: { number: true, shipmentNumber: true, loadedTonnes: true, currency: true, vehicleId: true, clientId: true } },
    },
    orderBy: { offloadedDate: 'desc' },
    take: 2000,
  }), []);
  const vehicleIds = [...new Set(rows.map((r) => r.trip?.vehicleId).filter(Boolean))];
  const clientIds = [...new Set(rows.map((r) => r.trip?.clientId).filter(Boolean))];
  const [vehicles, clients] = await Promise.all([
    vehicleIds.length ? safe(() => prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } }), []) : [],
    clientIds.length ? safe(() => prisma.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, name: true } }), []) : [],
  ]);
  const plate = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const clientName = new Map(clients.map((c) => [c.id, c.name]));
  const conv = (v, ccy) => (v == null ? null : convertAmount(Number(v), ccy, display));
  const byReason = {};
  let expected = 0; let actual = 0; let variance = 0; let compared = 0; let unpriced = 0;
  const items = [];
  for (const r of rows) {
    const ccy = r.currency || r.trip?.currency || 'USD';
    const reason = r.revenueVarianceReason || 'OTHER';
    byReason[reason] = (byReason[reason] || 0) + 1;
    if (reason === 'NO_RATE') unpriced += 1;
    const e = conv(r.expectedRevenue, ccy); const a = conv(r.actualRevenue, ccy); const v = conv(r.revenueVariance, ccy);
    if (v != null && e != null && a != null) { expected += e; actual += a; variance += v; compared += 1; }
    items.push({
      offloadingId: r.id, tripId: r.tripId, tripNumber: r.trip?.shipmentNumber || r.trip?.number || null,
      truck: plate.get(r.trip?.vehicleId) || null, client: clientName.get(r.trip?.clientId) || null,
      offloadedDate: r.offloadedDate, loadedTonnes: r.trip?.loadedTonnes == null ? null : Number(r.trip.loadedTonnes),
      deliveredTonnes: r.offloadedTonnes == null ? null : Number(r.offloadedTonnes), recordedCurrency: ccy,
      expectedRevenue: e, actualRevenue: a, variance: v,
      variancePercent: r.revenueVariancePercent == null ? null : Number(r.revenueVariancePercent), reason,
    });
  }
  items.sort((x, y) => (x.variance ?? 0) - (y.variance ?? 0)); // biggest shortfalls first
  return {
    currency: display?.currency || null,
    compared, unpriced, expected, actual, variance,
    variancePercent: expected ? Math.round((variance / expected) * 1000) / 10 : null,
    byReason: Object.entries(byReason).map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    worst: items.filter((x) => x.variance != null && x.variance < 0).slice(0, 15),
    unpricedTrips: items.filter((x) => x.reason === 'NO_RATE').slice(0, 15),
  };
}

/*
 * Financials workspace: a monthly series of revenue, each direct-cost line and
 * trip volume, so the page can chart, correlate and forecast client-side.
 */
async function buildCfoAnalytics({ user, actingCompanyId, months, display = null }) {
  const scopeInfo = await resolveExecutiveScope(user, actingCompanyId);
  const { companyIds } = scopeInfo;
  const scope = { companyId: { in: companyIds.length ? companyIds : ['__none__'] } };
  const buckets = monthBuckets(months);
  const rangeStart = buckets[0].start;

  const [companies, series] = await Promise.all([
    prisma.company.findMany({
      where: { id: { in: companyIds.length ? companyIds : ['__none__'] } },
      select: { id: true, name: true, shortName: true, code: true, brandPrimary: true },
      orderBy: { name: 'asc' },
    }).catch(() => []),
    mapLimit(buckets, DASHBOARD_CONCURRENCY, async (b) => {
      const [s, trips] = await Promise.all([
        operatingFinanceSnapshot(companyIds, b.start, b.end, { display }),
        safe(() => prisma.trip.count({ where: { ...scope, deletedAt: null, createdAt: { gte: b.start, lt: b.end } } }), 0),
      ]);
      const costs = Object.fromEntries(s.expenseBreakdown.map((x) => [x.key, x.value]));
      return {
        key: b.key, month: b.name, label: b.start.toLocaleString('en-US', { month: 'short', year: '2-digit' }),
        revenue: s.revenue, revenueCurrency: s.revenueCurrency, revenueByCurrency: s.revenueByCurrency, unconvertedRevenue: s.unconvertedRevenue,
        cost: s.directOperatingExpenses, result: s.operatingResult, marginPercent: s.marginPercent, trips,
        ...costs,
      };
    }),
  ]);

  let companyTotals = [];
  if (scopeInfo.groupWide && companies.length > 1) {
    companyTotals = await mapLimit(companies.slice(0, 12), DASHBOARD_CONCURRENCY, async (c) => {
      const s = await operatingFinanceSnapshot([c.id], rangeStart, null, { display });
      return { id: c.id, name: c.shortName || c.code || c.name, brandPrimary: c.brandPrimary, ...pnl(s) };
    });
    companyTotals.sort((a, b) => b.revenue - a.revenue);
  }

  // Revenue that could not be converted (no rate for its currency), totalled.
  const unconverted = [...series.flatMap((r) => r.unconvertedRevenue || []).reduce((m, p) => m.set(p.currency, (m.get(p.currency) || 0) + p.amount), new Map())]
    .map(([currency, amount]) => ({ currency, amount }));
  const revenueByCurrency = [...series.flatMap((r) => r.revenueByCurrency || []).reduce((m, p) => m.set(p.currency, (m.get(p.currency) || 0) + p.amount), new Map())]
    .map(([currency, amount]) => ({ currency, amount }));
  const revenueVariance = await revenueVarianceSummary(companyIds, rangeStart, null, display);

  return {
    generatedAt: new Date().toISOString(),
    // Converted: one currency for revenue and cost. Not converted (no rate at
    // all): revenue is in its own currency and costs in TZS.
    converted: !!display,
    currency: display?.currency || 'TZS',
    revenueCurrency: display?.currency || series.find((r) => r.revenue > 0)?.revenueCurrency || series[series.length - 1]?.revenueCurrency || 'USD',
    exchangeRate: display ? { usdTzs: display.rate, source: display.source, toTzs: display.toTzs, meta: display.rateMeta || {} } : null,
    revenueByCurrency,
    unconvertedRevenue: unconverted,
    revenueVariance,
    months,
    scope: {
      groupWide: scopeInfo.groupWide, companyCount: companies.length,
      label: scopeInfo.focusedCompanyId ? companies.find((c) => c.id === scopeInfo.focusedCompanyId)?.name || 'Focused company' : `${companies.length} companies`,
    },
    costLines: [
      { key: 'fuel', name: 'Fuel' }, { key: 'driverMileage', name: 'Driver mileage' }, { key: 'driverAllowances', name: 'Allowances & bonuses' },
      { key: 'tripExpenses', name: 'Trip expenses' }, { key: 'companyFines', name: 'Company fines' }, { key: 'workshop', name: 'Workshop & maintenance' },
    ],
    series,
    companies: companyTotals,
    note: 'Management operating view from FleetOps module records; it is not a statutory/general-ledger P&L.',
  };
}

export const cfoAnalytics = asyncHandler(async (req, res) => {
  const months = [6, 12, 24].includes(Number(req.query.months)) ? Number(req.query.months) : 12;
  // Access is the `fleet.financials.view` matrix permission (checked on the
  // route); company scope follows the viewer's own company access.
  const fresh = req.query.fresh === '1' || req.query.fresh === 'true';
  const display = await displayCurrencyFor(req.user);
  const build = () => buildCfoAnalytics({ user: req.user, actingCompanyId: req.actingCompanyId, months, display });
  const data = fresh ? await build() : await cached(`cfo:analytics:${scopeKey(await resolveExecutiveScope(req.user, req.actingCompanyId))}:${months}:${displayCacheKey(display)}`, TTL.DASHBOARD, build, DASHBOARD_CACHE);
  res.json({ success: true, data });
});

/*
 * The executive dashboard's period view: completed trips, on-time arrival,
 * fleet use, transport cost, fuel, workshop turnaround and safety for the dates
 * asked for, each beside the same-length period just before. Live figures
 * (fleet now, holds, readiness) stay on /dashboard/executive.
 */
async function buildExecutivePeriod({ user, actingCompanyId, query, display = null }) {
  const { companyIds } = await resolveExecutiveScope(user, actingCompanyId);
  const scope = { companyId: { in: companyIds.length ? companyIds : ['__none__'] } };
  const now = new Date();
  const { from, to, prevFrom, prevTo } = periodsFrom({ from: query.from || new Date(now.getTime() - 30 * DAY).toISOString().slice(0, 10), to: query.to }, now);
  const span = { gte: prevFrom, lt: to };
  const finishedInSpan = { OR: [{ offloadedAt: span }, { actualArrival: span }, { closedAt: span }] };
  const onRoadBefore = { OR: [{ actualDeparture: { lt: to } }, { inTransitAt: { lt: to } }, { loadedAt: { lt: to } }] };

  const [fleetSize, addedInPeriod, activeTrips, delayedTrips, trips, fills, jobs, cases, fines, finesPrev, updates, downTrucks, seriousCases] = await Promise.all([
    safe(() => prisma.vehicle.count({ where: { ...scope, deletedAt: null, isActive: true } }), 0),
    safe(() => prisma.vehicle.count({ where: { ...scope, deletedAt: null, isActive: true, createdAt: { gte: from, lt: to } } }), 0),
    safe(() => prisma.trip.count({ where: { ...scope, deletedAt: null, status: { in: ACTIVE_TRIPS } } }), 0),
    safe(() => findLateTrips(scope).then((rows) => rows.length), 0),
    safe(() => prisma.trip.findMany({
      where: { ...scope, deletedAt: null, status: { notIn: ['DRAFT', 'CANCELLED', 'DECLINED'] }, OR: [finishedInSpan, { AND: [onRoadBefore, { status: { in: ACTIVE_TRIPS } }] }] },
      select: { id: true, status: true, vehicleId: true, expectedArrival: true, actualArrival: true, offloadedAt: true, closedAt: true, actualDeparture: true, inTransitAt: true, loadedAt: true },
      take: 20000,
    }), []),
    safe(() => prisma.fuelTransaction.findMany({ where: { ...scope, filledAt: span }, select: { vehicleId: true, odometer: true, litres: true, filledAt: true }, take: 50000 }), []),
    safe(() => prisma.workshopJob.findMany({ where: { ...scope, OR: [{ releasedAt: span }, { createdAt: span }] }, select: { id: true, vehicleId: true, totalCost: true, createdAt: true, releasedAt: true, reworkCount: true }, take: 10000 }), []),
    safe(() => prisma.serviceReport.findMany({ where: { ...scope, createdAt: span, relatedTripId: { not: null } }, select: { relatedTripId: true, severity: true, createdAt: true }, take: 10000 }), []),
    safe(() => prisma.fine.count({ where: { ...scope, createdAt: { gte: from, lt: to }, approvalStatus: { not: 'REJECTED' } } }), 0),
    safe(() => prisma.fine.count({ where: { ...scope, createdAt: { gte: prevFrom, lt: prevTo }, approvalStatus: { not: 'REJECTED' } } }), 0),
    safe(() => prisma.tripDailyUpdate.findMany({
      where: { ...scope, trip: { status: { in: ACTIVE_TRIPS }, deletedAt: null }, updateDate: { gte: new Date(now.getTime() - 14 * DAY) } },
      select: { tripId: true, updateDate: true, currentRegion: true, currentLocation: true }, take: 20000,
    }), []),
    safe(() => prisma.vehicle.findMany({ where: { ...scope, deletedAt: null, isActive: true, status: { in: ['BREAKDOWN', 'ACCIDENT'] } }, select: { id: true, registrationNumber: true, status: true, updatedAt: true }, orderBy: { updatedAt: 'desc' }, take: 5 }), []),
    safe(() => prisma.serviceReport.findMany({
      where: { ...scope, createdAt: { gte: from, lt: to }, severity: { in: ['SERIOUS', 'CRITICAL'] } },
      select: { id: true, reportNumber: true, categoryLabel: true, severity: true, location: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 5,
    }), []),
  ]);

  const tNow = tripFigures(trips, from, to);
  const tPrev = tripFigures(trips, prevFrom, prevTo);
  const wNow = periodFigures(jobs, from, to);
  const wPrev = periodFigures(jobs, prevFrom, prevTo);
  const fillsIn = (a, b) => fills.filter((r) => new Date(r.filledAt) >= a && new Date(r.filledAt) < b);

  const [costNow, costPrev, costTrend] = await Promise.all([
    operatingFinanceSnapshot(companyIds, from, to, { display }),
    operatingFinanceSnapshot(companyIds, prevFrom, prevTo, { display }),
    mapLimit(monthBuckets(6), DASHBOARD_CONCURRENCY, async (b) => ({ key: b.key, month: b.name, cost: (await operatingFinanceSnapshot(companyIds, b.start, b.end, { display })).directOperatingExpenses })),
  ]);
  const perTrip = (cost, n) => (n ? Math.round(cost / n) : null);

  const alerts = [
    ...downTrucks.map((v) => ({ key: `v-${v.id}`, kind: 'TRUCK', severity: 'critical', title: `${v.registrationNumber} – off the road (${v.status === 'ACCIDENT' ? 'accident' : 'breakdown'})`, at: v.updatedAt, to: '/fleet/operations-control-tower' })),
    ...seriousCases.map((c) => ({ key: `s-${c.id}`, kind: 'SAFETY', severity: c.severity === 'CRITICAL' ? 'critical' : 'warning', title: `${c.categoryLabel || 'Safety case'} – ${c.reportNumber}${c.location ? ` · ${c.location}` : ''}`, at: c.createdAt, to: '/sheq/desk' })),
  ].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 6);

  return {
    generatedAt: now.toISOString(),
    currency: costNow.currency,
    period: { from: from.toISOString(), to: to.toISOString(), days: Math.max(1, Math.round((to - from) / DAY)) },
    previous: { from: prevFrom.toISOString(), to: prevTo.toISOString() },
    fleet: { total: fleetSize, addedInPeriod, activeTrips, delayedTrips },
    trips: {
      completed: tNow.completed, previous: tPrev.completed, change: change(tNow.completed, tPrev.completed),
      onTimePercent: tNow.onTimePercent, previousOnTime: tPrev.onTimePercent, onTimeChange: change(tNow.onTimePercent, tPrev.onTimePercent, { points: true }),
      series: completedSeries(trips, from, to),
    },
    utilisation: { percent: utilisation(trips, fleetSize, from, to), previous: utilisation(trips, fleetSize, prevFrom, prevTo) },
    cost: {
      total: costNow.directOperatingExpenses, previous: costPrev.directOperatingExpenses, change: change(costNow.directOperatingExpenses, costPrev.directOperatingExpenses),
      perTrip: perTrip(costNow.directOperatingExpenses, tNow.completed), previousPerTrip: perTrip(costPrev.directOperatingExpenses, tPrev.completed),
      trend: costTrend,
    },
    fuel: { litresPer100Km: fuelPer100(fillsIn(from, to)), previous: fuelPer100(fillsIn(prevFrom, prevTo)) },
    workshop: { turnaroundDays: wNow.turnaroundDays, previous: wPrev.turnaroundDays, completed: wNow.completed },
    safety: {
      score: safetyScore(trips, cases, from, to), previous: safetyScore(trips, cases, prevFrom, prevTo),
      cases: cases.filter((c) => new Date(c.createdAt) >= from).length,
      fines, previousFines: finesPrev,
    },
    regions: regionsFrom(updates).slice(0, 8),
    alerts,
  };
}

export const executivePeriod = asyncHandler(async (req, res) => {
  const display = await displayCurrencyFor(req.user);
  const key = `exec:period:${req.user.id}:${req.actingCompanyId || 'ALL'}:${req.query.from || ''}:${req.query.to || ''}:${displayCacheKey(display)}`;
  const build = () => buildExecutivePeriod({ user: req.user, actingCompanyId: req.actingCompanyId, query: req.query, display });
  const data = req.query.fresh ? await build() : await cached(key, TTL.DASHBOARD, build, DASHBOARD_CACHE);
  if (['GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(req.user.role)) {
    const [permissions, fleetPermissions] = await Promise.all([
      resolveUserPermissions(req.user.id, req.actingCompanyId), fleetPermissionsForUser(req.user, req.actingCompanyId),
    ]);
    return res.json({ success: true, data: filterExecutivePeriod(data, permissions, fleetPermissions) });
  }
  res.json({ success: true, data });
});

/** Drop what the viewer's grants do not cover; checked on every response so a revoked grant hides it at once. */
export function filterExecutivePeriod(data, permissions, fleetPermissions) {
  const can = (key) => permissions.has('*') || permissions.has(key);
  const fleet = (key) => fleetPermissions.includes(key);
  const result = structuredClone(data);
  if (!fleet('fleet.dashboard.view')) {
    result.fleet = null; result.trips = null; result.utilisation = null; result.fuel = null; result.regions = [];
    result.alerts = result.alerts.filter((a) => a.kind !== 'TRUCK');
  }
  if (!fleet('fleet.finance.view')) result.cost = null;
  if (!can('workshop.view')) result.workshop = null;
  if (!can('sheq.dashboard.view')) {
    result.safety = null;
    result.alerts = result.alerts.filter((a) => a.kind !== 'SAFETY');
  }
  return result;
}

/*
 * The GCFO dashboard's period view. Everything comes from FleetOps operating
 * records (trip revenue and billing, fuel, driver pay, trip expenses, fines,
 * workshop) — a management view, not the general ledger. Each figure is set
 * beside the same-length period just before.
 */
async function buildCfoPeriod({ user, actingCompanyId, query, display = null }) {
  const { companyIds } = await resolveExecutiveScope(user, actingCompanyId);
  const scope = { companyId: { in: companyIds.length ? companyIds : ['__none__'] } };
  const now = new Date();
  const { from, to, prevFrom, prevTo } = periodsFrom({ from: query.from || new Date(now.getTime() - 29 * DAY).toISOString().slice(0, 10), to: query.to }, now);
  const span = { gte: prevFrom, lt: to };

  const [fin, finPrev, trend, variance, fleetSize, trips, fills] = await Promise.all([
    operatingFinanceSnapshot(companyIds, from, to, { display }),
    operatingFinanceSnapshot(companyIds, prevFrom, prevTo, { display }),
    mapLimit(monthBuckets(6), DASHBOARD_CONCURRENCY, async (b) => {
      const x = await operatingFinanceSnapshot(companyIds, b.start, b.end, { display });
      return { key: b.key, month: b.name, revenue: x.revenue, cost: x.directOperatingExpenses, profit: x.operatingResult };
    }),
    revenueVarianceSummary(companyIds, from, to, display),
    safe(() => prisma.vehicle.count({ where: { ...scope, deletedAt: null, isActive: true } }), 0),
    safe(() => prisma.trip.findMany({
      where: { ...scope, deletedAt: null, status: { in: DONE_TRIPS }, OR: [{ offloadedAt: span }, { actualArrival: span }, { closedAt: span }] },
      select: { id: true, status: true, clientId: true, currency: true, actualRevenue: true, offloadedTonnes: true, offloadedAt: true, actualArrival: true, closedAt: true },
      take: 20000,
    }), []),
    safe(() => prisma.fuelTransaction.findMany({ where: { ...scope, filledAt: span }, select: { vehicleId: true, odometer: true, totalAmount: true, filledAt: true }, take: 50000 }), []),
  ]);
  const billings = trips.length ? await safe(() => prisma.tripBilling.findMany({ where: { tripId: { in: trips.map((t) => t.id) } }, select: { tripId: true, revenue: true, currency: true, invoiceNumber: true } }), []) : [];
  const conv = (v, ccy) => (display ? convertAmount(v, ccy || 'TZS', display) : (String(ccy || 'TZS').toUpperCase() === fin.revenueCurrency ? v : null));
  const done = deliveredTrips(trips, billings, from, to, conv);
  const donePrev = deliveredTrips(trips, billings, prevFrom, prevTo, conv);
  const clientIds = [...new Set(done.map((t) => t.clientId).filter(Boolean))];
  const clients = clientIds.length ? await safe(() => prisma.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, name: true } }), []) : [];
  const fillsIn = (a, b) => fills.filter((r) => new Date(r.filledAt) >= a && new Date(r.filledAt) < b);

  const figures = (f, d, fuel) => {
    const tonnes = d.reduce((sum, t) => sum + (t.tonnes || 0), 0);
    const workshop = f.expenseBreakdown.find((x) => x.key === 'workshop')?.value || 0;
    const fuelCost = f.expenseBreakdown.find((x) => x.key === 'fuel')?.value || 0;
    return {
      revenue: f.revenue, cost: f.directOperatingExpenses, profit: f.operatingResult, marginPercent: f.revenue ? f.marginPercent : null,
      trips: d.length, tonnes: Math.round(tonnes * 10) / 10,
      costPerTrip: d.length ? Math.round(f.directOperatingExpenses / d.length) : null,
      costPerTonne: tonnes ? Math.round(f.directOperatingExpenses / tonnes) : null,
      revenuePerTruck: fleetSize ? Math.round(f.revenue / fleetSize) : null,
      maintenancePerTruck: fleetSize ? Math.round(workshop / fleetSize) : null,
      fuelPer100Km: fuelCostPer100(fuel),
      costToRevenue: f.revenue ? Math.round((f.directOperatingExpenses / f.revenue) * 1000) / 10 : null,
      fuelShare: f.directOperatingExpenses ? Math.round((fuelCost / f.directOperatingExpenses) * 1000) / 10 : null,
    };
  };
  const nowF = figures(fin, done, fillsIn(from, to));
  const prevF = figures(finPrev, donePrev, fillsIn(prevFrom, prevTo));

  const prevLine = Object.fromEntries(finPrev.expenseBreakdown.map((x) => [x.key, x.value]));
  const breakdown = fin.expenseBreakdown.map((x) => ({ key: x.key, name: x.name, value: x.value, previous: prevLine[x.key] || 0, change: pctChange(x.value, prevLine[x.key] || 0), to: x.to }));
  const billing = billingStatus(done);

  const alerts = [];
  if (billing.unpriced.trips) alerts.push({ key: 'unpriced', severity: 'critical', title: `${billing.unpriced.trips} delivered trip${billing.unpriced.trips === 1 ? '' : 's'} with no price — revenue not counted`, to: '/fleet/trips' });
  if (variance.variance < 0) alerts.push({ key: 'short', severity: 'warning', title: `Revenue ${Math.abs(variance.variancePercent ?? 0)}% below expected on ${variance.compared} delivered trips`, to: '/fleet/finance' });
  if (billing.toInvoice.trips) alerts.push({ key: 'invoice', severity: 'info', title: `${billing.toInvoice.trips} delivered trip${billing.toInvoice.trips === 1 ? '' : 's'} waiting for an invoice number`, to: '/fleet/finance' });
  for (const line of breakdown) {
    if (line.change != null && line.change >= 10 && line.value > 0) alerts.push({ key: `up-${line.key}`, severity: 'warning', title: `${line.name} up ${line.change}% on the period before`, to: line.to });
  }

  return {
    generatedAt: now.toISOString(),
    currency: fin.currency,
    revenueCurrency: fin.revenueCurrency,
    converted: Boolean(display),
    unconvertedRevenue: fin.unconvertedRevenue,
    period: { from: from.toISOString(), to: to.toISOString() },
    previous: { from: prevFrom.toISOString(), to: prevTo.toISOString() },
    fleetSize,
    now: nowF,
    before: prevF,
    change: {
      revenue: pctChange(nowF.revenue, prevF.revenue), cost: pctChange(nowF.cost, prevF.cost), profit: pctChange(nowF.profit, prevF.profit),
      marginPercent: ppChange(nowF.marginPercent, prevF.marginPercent), costPerTrip: pctChange(nowF.costPerTrip, prevF.costPerTrip),
      costPerTonne: pctChange(nowF.costPerTonne, prevF.costPerTonne), revenuePerTruck: pctChange(nowF.revenuePerTruck, prevF.revenuePerTruck),
      maintenancePerTruck: pctChange(nowF.maintenancePerTruck, prevF.maintenancePerTruck), fuelPer100Km: pctChange(nowF.fuelPer100Km, prevF.fuelPer100Km),
      costToRevenue: ppChange(nowF.costToRevenue, prevF.costToRevenue), fuelShare: ppChange(nowF.fuelShare, prevF.fuelShare),
    },
    trend,
    breakdown,
    revenueCheck: { expected: variance.expected, actual: variance.actual, variance: variance.variance, variancePercent: variance.variancePercent, compared: variance.compared, unpriced: variance.unpriced },
    billing,
    clients: topClients(done, new Map(clients.map((c) => [c.id, c.name]))),
    alerts: alerts.slice(0, 6),
    note: fin.note,
  };
}

export const cfoPeriod = asyncHandler(async (req, res) => {
  const display = await displayCurrencyFor(req.user);
  const key = `cfo:period:${req.user.id}:${req.actingCompanyId || 'ALL'}:${req.query.from || ''}:${req.query.to || ''}:${displayCacheKey(display)}`;
  const build = () => buildCfoPeriod({ user: req.user, actingCompanyId: req.actingCompanyId, query: req.query, display });
  const data = req.query.fresh ? await build() : await cached(key, TTL.DASHBOARD, build, DASHBOARD_CACHE);
  // A GCFO sees money only while the leadership matrix grants it.
  if (req.user.role === 'GCFO') {
    const fleetPermissions = await fleetPermissionsForUser(req.user, req.actingCompanyId);
    if (!fleetPermissions.includes('fleet.finance.view')) return res.json({ success: true, data: { restricted: true, generatedAt: data.generatedAt } });
  }
  res.json({ success: true, data });
});

export default { executiveDashboard, executivePeriod, financeDashboard, cfoDashboard, cfoPeriod, cfoAnalytics };
