import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import { accessibleCompanyIds, canAccessCompany, activeCompanyIds } from '../utils/companyScope.js';
import { buildComplianceAssetRows, buildComplianceDriverRows } from '../services/fleet/compliance.service.js';
import { getOperationalReadiness } from '../services/connectedOperations.service.js';
import { accessibleTreasuryCompanyIds, hasTreasuryPermission } from '../utils/treasuryAccess.js';
import { accessiblePayrollCompanyIds, hasPayrollPermission } from '../utils/payrollAccess.js';
import { mapLimit, DASHBOARD_CONCURRENCY } from '../utils/concurrency.js';
import { cached, cachedSoon, TTL, DASHBOARD_CACHE } from '../utils/ttlCache.js';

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
const OPEN_WORKSHOP = ['REPORTED','REVIEWED','ASSIGNED','DIAGNOSIS','AWAITING_APPROVAL','WAITING_FOR_PARTS','UNDER_REPAIR','TESTING','COMPLETED'];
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
async function operatingFinanceSnapshot(companyIds, start = null, end = null, { includeCommitments = false } = {}) {
  const ids = companyIds?.length ? companyIds : ['__none__'];
  const scope = { companyId: { in: ids } };
  const created = dateWindow(start, end);
  const purchaseWindow = dateWindow(start, end, 'purchaseDate');
  const [revenueAgg, fuelAgg, mileageAgg, allowanceAgg, tripExpenseAgg, fineAgg, workshopAgg, payrollAgg, sheqAgg, ictSubscriptionAgg, ictCapexAgg] = await Promise.all([
    safe(() => prisma.tripBilling.aggregate({ where: { ...scope, ...created }, _sum: { revenue: true } }), null),
    safe(() => prisma.fuelTransaction.aggregate({ where: { ...scope, ...created }, _sum: { totalAmount: true } }), null),
    safe(() => prisma.fleetEarning.aggregate({ where: { ...scope, ...created, kind: { in: MILEAGE_EARNINGS }, payrollExported: false }, _sum: { amount: true } }), null),
    safe(() => prisma.fleetEarning.aggregate({ where: { ...scope, ...created, kind: { notIn: MILEAGE_EARNINGS }, payrollExported: false }, _sum: { amount: true } }), null),
    safe(() => prisma.tripExpense.aggregate({ where: { ...scope, ...created, category: { not: 'FUEL' } }, _sum: { amount: true } }), null),
    safe(() => prisma.fine.aggregate({ where: { ...scope, ...created, responsibleParty: 'COMPANY', status: { not: 'CANCELLED' } }, _sum: { amount: true } }), null),
    safe(() => prisma.workshopJob.aggregate({ where: { ...scope, ...created }, _sum: { totalCost: true } }), null),
    safe(() => prisma.payrollRun.aggregate({ where: { ...scope, ...created, status: { notIn: ['DRAFT','IMPORTING_INPUTS','CALCULATING','CANCELLED','REVERSED'] } }, _sum: { totalEmployerCost: true } }), null),
    safe(() => prisma.sheqQualityNcr.aggregate({ where: { ...scope, ...created, status: { not: 'CLOSED' } }, _sum: { estimatedCost: true } }), null),
    includeCommitments ? safe(() => prisma.subscription.aggregate({
      where: { OR: [{ companyId: { in: ids } }, { allCompanies: true }], status: { in: ['ACTIVE', 'EXPIRING_SOON'] } },
      _sum: { cost: true }, _count: { _all: true },
    }), null) : null,
    includeCommitments ? safe(() => prisma.asset.aggregate({ where: { ...scope, ...purchaseWindow }, _sum: { purchaseCost: true } }), null) : null,
  ]);

  const revenue = num(revenueAgg?._sum?.revenue);
  const fuel = num(fuelAgg?._sum?.totalAmount);
  const driverMileage = num(mileageAgg?._sum?.amount);
  const driverAllowances = num(allowanceAgg?._sum?.amount);
  const tripExpenses = num(tripExpenseAgg?._sum?.amount);
  const companyFines = num(fineAgg?._sum?.amount);
  const workshopMaintenance = num(workshopAgg?._sum?.totalCost);
  const payrollEmployerCost = num(payrollAgg?._sum?.totalEmployerCost);
  const directOperatingExpenses = fuel + driverMileage + driverAllowances + tripExpenses + companyFines + workshopMaintenance + payrollEmployerCost;
  const operatingResult = revenue - directOperatingExpenses;
  const marginPercent = revenue ? Math.round((operatingResult / revenue) * 1000) / 10 : 0;

  return {
    currency: 'TZS',
    revenue,
    directOperatingExpenses,
    operatingResult,
    profit: Math.max(0, operatingResult),
    loss: Math.max(0, -operatingResult),
    marginPercent,
    resultType: operatingResult >= 0 ? 'PROFIT' : 'LOSS',
    expenseBreakdown: [
      { key: 'fuel', name: 'Fleet fuel', module: 'Fleet', value: fuel, to: '/fleet/analytics' },
      { key: 'driverMileage', name: 'Driver mileage', module: 'Fleet / Payroll', value: driverMileage, to: '/fleet/finance' },
      { key: 'driverAllowances', name: 'Driver allowances & bonuses', module: 'Fleet / Payroll', value: driverAllowances, to: '/fleet/finance' },
      { key: 'tripExpenses', name: 'Other trip expenses', module: 'Fleet', value: tripExpenses, to: '/fleet/finance' },
      { key: 'companyFines', name: 'Company fines', module: 'Fleet / Compliance', value: companyFines, to: '/fleet/fines' },
      { key: 'workshop', name: 'Workshop & maintenance', module: 'Workshop', value: workshopMaintenance, to: '/workshop/analytics' },
      { key: 'payroll', name: 'Payroll employer cost', module: 'Payroll', value: payrollEmployerCost, to: '/payroll/runs' },
    ],
    exposures: {
      sheqEstimatedLoss: num(sheqAgg?._sum?.estimatedCost),
      ictSubscriptionCommitment: includeCommitments ? num(ictSubscriptionAgg?._sum?.cost) : 0,
      ictSubscriptionCount: includeCommitments ? (ictSubscriptionAgg?._count?._all || 0) : 0,
      ictAssetPurchases: includeCommitments ? num(ictCapexAgg?._sum?.purchaseCost) : 0,
    },
    costContext: [
      { key: 'fuel', name: 'Fleet fuel', module: 'Fleet · P&L view', value: fuel, to: '/fleet/analytics' },
      { key: 'driverMileage', name: 'Driver mileage', module: 'Fleet / Payroll · P&L view', value: driverMileage, to: '/fleet/finance' },
      { key: 'driverAllowances', name: 'Driver allowances', module: 'Fleet / Payroll · P&L view', value: driverAllowances, to: '/fleet/finance' },
      { key: 'tripExpenses', name: 'Trip expenses', module: 'Fleet · P&L view', value: tripExpenses, to: '/fleet/finance' },
      { key: 'companyFines', name: 'Company fines', module: 'Compliance · P&L view', value: companyFines, to: '/fleet/fines' },
      { key: 'workshop', name: 'Maintenance cost', module: 'Workshop · P&L view', value: workshopMaintenance, to: '/workshop/analytics' },
      { key: 'payroll', name: 'Employer payroll cost', module: 'Payroll · P&L view', value: payrollEmployerCost, to: '/payroll/runs' },
      { key: 'sheqExposure', name: 'SHEQ cost exposure', module: 'SHEQ · estimated exposure', value: num(sheqAgg?._sum?.estimatedCost), to: '/sheq/quality' },
      { key: 'ictSubscriptions', name: 'ICT subscriptions', module: 'ICT · configured commitment', value: includeCommitments ? num(ictSubscriptionAgg?._sum?.cost) : 0, to: '/subscriptions' },
      { key: 'ictCapex', name: 'ICT asset purchases', module: 'ICT · MTD capex context', value: includeCommitments ? num(ictCapexAgg?._sum?.purchaseCost) : 0, to: '/assets' },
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
  if (user.role === 'GENERAL_MANAGER' && user.companyId) {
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
  const rows = await mapLimit(vehicles, DASHBOARD_CONCURRENCY,
    (v) => getOperationalReadiness({ companyId: v.companyId, vehicleId: v.id, driverId: v.assignedDriverId })
      .then((r) => (r ? { ...r, companyId: v.companyId } : null)).catch(() => null));
  const byCompany = new Map((companyIds || []).map((id) => [id, []]));
  for (const row of rows) {
    if (!row) continue;
    if (!byCompany.has(row.companyId)) byCompany.set(row.companyId, []);
    byCompany.get(row.companyId).push(row);
  }
  return byCompany;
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
async function companyPulse(company, compliance, readiness) {
  const companyId = company.id;
  const scope = { companyId };
  const ticketWhere = ticketCompanyWhere([companyId]);
  const [employees, activeTrips, delayedTrips, workshopOpen, workshopCritical, sheqOpen, sheqCritical, ictOpen, ictCritical, treasuryAgg,
    companyBank, companyPayroll, companyFinanceReview, companyGmPayments] = await Promise.all([
    safe(() => prisma.employee.count({ where: { ...scope, status: 'ACTIVE' } }), 0),
    safe(() => prisma.trip.count({ where: { ...scope, deletedAt: null, status: { in: ACTIVE_TRIPS } } }), 0),
    safe(() => prisma.trip.count({ where: { ...scope, deletedAt: null, status: 'DELAYED' } }), 0),
    safe(() => prisma.workshopJob.count({ where: { ...scope, status: { in: OPEN_WORKSHOP } } }), 0),
    safe(() => prisma.workshopJob.count({ where: { ...scope, status: { in: OPEN_WORKSHOP }, safetyCritical: true } }), 0),
    safe(() => prisma.serviceReport.count({ where: { ...scope, status: { notIn: CLOSED_SHEQ } } }), 0),
    safe(() => prisma.serviceReport.count({ where: { ...scope, status: { notIn: CLOSED_SHEQ }, severity: 'CRITICAL' } }), 0),
    safe(() => prisma.ticket.count({ where: { ...ticketWhere, status: { in: TICKET_OPEN } } }), 0),
    safe(() => prisma.ticket.count({ where: { ...ticketWhere, status: { in: TICKET_OPEN }, priority: 'CRITICAL' } }), 0),
    safe(() => prisma.paymentRequest.aggregate({ where: { ...scope, status: { in: [...PAY_APPROVAL, ...PAY_TREASURY] } }, _sum: { outstandingAmount: true }, _count: { _all: true } }), null),
    safe(() => prisma.bankAccount.aggregate({ where: { companyId, isActive: true, deletedAt: null }, _sum: { availableBalance: true, currentBalance: true } }), null),
    safe(() => prisma.payrollRun.aggregate({ where: { companyId, createdAt: { gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1) } }, _sum: { totalNet: true, totalEmployerCost: true }, _count: { _all: true } }), null),
    safe(() => prisma.paymentRequest.count({ where: { companyId, isActive: true, deletedAt: null, status: 'PENDING_FINANCE_MANAGER' } }), 0),
    safe(() => prisma.paymentRequest.count({ where: { companyId, isActive: true, deletedAt: null, status: 'PENDING_GENERAL_MANAGER' } }), 0),
  ]);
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
  const build = () => buildExecutiveDashboard({ user: req.user, actingCompanyId: req.actingCompanyId, flags });
  const data = flags.fresh
    ? await build()
    : await cached(`exec:dash:${req.user.id}:${req.actingCompanyId || 'ALL'}:${panels}`, TTL.DASHBOARD, build, DASHBOARD_CACHE);
  res.json({ success: true, data });
});

async function buildExecutiveDashboard({ user, actingCompanyId, flags }) {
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
    safe(() => prisma.attendanceRecord.count({ where: { ...scope, createdAt: { gte: startOfDay } } }), null),
    safe(() => prisma.payrollRun.count({ where: { ...scope, status: { in: ['PENDING_FINANCE_REVIEW','PENDING_FINAL_APPROVAL'] } } }), 0),
    safe(() => prisma.leaveRequest.count({ where: { ...scope, status: { in: LEAVE_PENDING } } }), 0),
    safe(() => prisma.paymentRequest.count({ where: { ...scope, status: { in: [...PAY_APPROVAL, ...PAY_TREASURY] } } }), 0),
    safe(() => prisma.salaryAdvanceRequest.count({ where: { ...scope, status: { in: ['SUBMITTED','PENDING_MANAGER','PENDING_HR','PENDING_FINANCE','PENDING_FINAL_APPROVAL'] } } }), 0),
    safe(() => prisma.paymentRequest.aggregate({ where: { ...scope, status: { in: [...PAY_APPROVAL, ...PAY_TREASURY] } }, _sum: { outstandingAmount: true } }), null),
    safe(() => prisma.workshopJob.count({ where: { ...scope, status: { in: OPEN_WORKSHOP } } }), 0),
    safe(() => prisma.workshopJob.count({ where: { ...scope, status: { in: OPEN_WORKSHOP }, safetyCritical: true } }), 0),
    safe(() => prisma.workshopJob.count({ where: { ...scope, status: 'WAITING_FOR_PARTS' } }), 0),
    safe(() => prisma.workshopJob.count({ where: { ...scope, status: { in: ['TESTING','COMPLETED'] } } }), 0),
    safe(() => prisma.serviceReport.count({ where: { ...scope, status: { notIn: CLOSED_SHEQ } } }), 0),
    safe(() => prisma.serviceReport.count({ where: { ...scope, status: { notIn: CLOSED_SHEQ }, severity: 'CRITICAL' } }), 0),
    safe(() => prisma.correctiveAction.count({ where: { ...scope, status: { notIn: OPEN_CAPA_CLOSED }, dueDate: { lt: now } } }), 0),
    safe(() => prisma.operationalActionRequest.count({ where: { ...scope, status: { in: OPEN_ACTIONS } } }), 0),
    safe(() => prisma.trip.count({ where: { ...scope, deletedAt: null, status: { in: ACTIVE_TRIPS } } }), 0),
    safe(() => prisma.trip.count({ where: { ...scope, deletedAt: null, status: 'DELAYED' } }), 0),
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
    ? await operatingFinanceSnapshot(companyIds, startOfMonth, null, { includeCommitments: true })
    : null;
  if (managementFinance) managementFinance.period = { key: 'MTD', label: now.toLocaleString('en-US', { month: 'long', year: 'numeric' }), start: startOfMonth.toISOString(), end: now.toISOString() };

  // V27: My Dashboard is the executive command surface. Finance is therefore
  // summarized alongside operations instead of requiring a separate executive page.
  const [bankAgg, payrollMtdAgg, advanceOutstandingAgg, paymentStatusRows] = includeDetails ? await Promise.all([
    safe(() => prisma.bankAccount.aggregate({
      where: { ...scope, isActive: true, deletedAt: null },
      _sum: { currentBalance: true, availableBalance: true, ledgerBalance: true }, _count: { _all: true },
    }), null),
    safe(() => prisma.payrollRun.aggregate({
      where: { ...scope, createdAt: { gte: startOfMonth } },
      _sum: { totalGross: true, totalNet: true, totalEmployerCost: true }, _count: { _all: true },
    }), null),
    safe(() => prisma.salaryAdvanceRequest.aggregate({
      where: { ...scope, status: { notIn: ['REJECTED','CANCELLED','CLOSED'] } }, _sum: { outstanding: true },
    }), null),
    safe(() => prisma.paymentRequest.groupBy({
      by: ['status'], where: { ...scope, isActive: true, deletedAt: null },
      _count: { _all: true }, _sum: { outstandingAmount: true, totalAmount: true },
    }), []),
  ]) : Array(4).fill(null);
  const showExecutiveBalances = ['GCEO','GCFO','SUPER_ADMIN'].includes(user.role);
  const [pendingFinancePayments, pendingGmPayments, failedPayments, payrollFinanceReview, payrollGmReview, payrollFinalApproval] = await Promise.all([
    safe(() => prisma.paymentRequest.count({ where: { ...scope, isActive: true, deletedAt: null, status: 'PENDING_FINANCE_MANAGER' } }), 0),
    safe(() => prisma.paymentRequest.count({ where: { ...scope, isActive: true, deletedAt: null, status: 'PENDING_GENERAL_MANAGER' } }), 0),
    safe(() => prisma.paymentRequest.count({ where: { ...scope, isActive: true, deletedAt: null, status: 'PAYMENT_FAILED' } }), 0),
    safe(() => prisma.payrollRun.count({ where: { ...scope, status: 'PENDING_FINANCE_REVIEW' } }), 0),
    safe(() => prisma.payrollRun.count({ where: { ...scope, status: 'PENDING_GENERAL_MANAGER_REVIEW' } }), 0),
    safe(() => prisma.payrollRun.count({ where: { ...scope, status: 'PENDING_FINAL_APPROVAL' } }), 0),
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
      safe(() => prisma.paymentRequest.aggregate({ where: { ...scope, createdAt: { gte: bucket.start, lt: bucket.end }, isActive: true, deletedAt: null }, _sum: { totalAmount: true, paidAmount: true } }), null),
      safe(() => prisma.payrollRun.aggregate({ where: { ...scope, createdAt: { gte: bucket.start, lt: bucket.end } }, _sum: { totalNet: true, totalEmployerCost: true } }), null),
      operatingFinanceSnapshot(companyIds, bucket.start, bucket.end),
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
  const anyRed = criticalTickets > 0 || payrollAwaiting > 0 || treasuryPending > 0 || fleetCompliance.expired > 0 || fleetCompliance.missing > 0 || fleetCompliance.rejected > 0 || fleetCompliance.dispatchHold30 > 0 || fleetReadiness.unavailable > 0 || sheqCritical > 0 || workshopCritical > 0;

  let companyComparison = [];
  if (includeCompanyComparison && isGroupExec && companies.length) {
    const rows = await mapLimit(companies.slice(0, 12), DASHBOARD_CONCURRENCY, (company) => companyPulse(
      company,
      summariseCompliance(complianceByCompany.get(company.id) || []),
      summariseReadiness(readinessByCompany.get(company.id) || []),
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
    { key: 'financeApprovals', label: user.role === 'GENERAL_MANAGER' ? 'GM Finance Approval' : 'Finance Approvals', value: user.role === 'GENERAL_MANAGER' ? financePulse.issues.pendingGmPayments : financePulse.issues.pendingFinancePayments + financePulse.issues.pendingGmPayments, severity: (user.role === 'GENERAL_MANAGER' ? financePulse.issues.pendingGmPayments : financePulse.issues.pendingFinancePayments + financePulse.issues.pendingGmPayments) ? 'warning' : 'healthy', to: '/treasury/queue' },
    { key: 'payrollApprovals', label: user.role === 'GENERAL_MANAGER' ? 'Payroll GM Review' : 'Payroll Approvals', value: user.role === 'GENERAL_MANAGER' ? financePulse.issues.payrollGmReview : financePulse.issues.payrollFinanceReview + financePulse.issues.payrollGmReview + financePulse.issues.payrollFinalApproval, severity: (user.role === 'GENERAL_MANAGER' ? financePulse.issues.payrollGmReview : financePulse.issues.payrollFinanceReview + financePulse.issues.payrollGmReview + financePulse.issues.payrollFinalApproval) ? 'warning' : 'healthy', to: '/payroll/runs' },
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
      payrollAwaiting: { value: payrollAwaiting, status: payrollAwaiting > 0 ? 'approval' : 'healthy' },
      leaveRequests: { value: leaveRequests, status: leaveRequests > 0 ? 'approval' : 'healthy' },
      treasuryPending: { value: treasuryPending, status: treasuryPending > 0 ? 'approval' : 'healthy' },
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
      people: { active: activeEmployees, total: totalEmployees, staff: staffEmployees, totalDrivers, activeDrivers, driversOnTrip, driverActivePercent: pct(activeDrivers, totalDrivers), driverUtilizationPercent: pct(driversOnTrip, activeDrivers), onLeave: employeesOnLeave, newThisMonth: newEmployeesThisMonth, attendanceToday, leavePending: leaveRequests, to: '/hr/employees' },
      finance: { payrollAwaiting, treasuryPending, treasuryOutstanding: num(treasuryValueAgg?._sum?.outstandingAmount), advancesPending, fleetExpenseMtd: expenses.mtd.total, fleetExpenseTotal: expenses.total, ...financePulse, to: '/treasury/queue' },
      governance: { openActions: openOperationalActions, changed24h: changes24h.length, to: '/my-desk' },
    },
    performance: {
      assetHealth, ictScore, fleetCompliance, fleetReadiness,
      hr: { active: activeEmployees, total: totalEmployees, staff: staffEmployees, totalDrivers, activeDrivers, driversOnTrip, driverActivePercent: pct(activeDrivers, totalDrivers), driverUtilizationPercent: pct(driversOnTrip, activeDrivers), employeesOnLeave, newThisMonth: newEmployeesThisMonth, onLeavePending: leaveRequests },
      finance: { payrollAwaiting, treasuryPending, treasuryOutstanding: num(treasuryValueAgg?._sum?.outstandingAmount), advancesPending, ...financePulse },
    },
    expenses,
    finance: { ...financePulse, trend: financeTrend, management: managementFinance },
    companyComparison,
    changes24h,
    recent: changes24h,
    generatedWindow: { since: yesterday.toISOString(), until: now.toISOString() },
  };
}

async function resolveFinanceScope(user, actingCompanyId) {
  const [treasuryIds, payrollIds] = await Promise.all([
    accessibleTreasuryCompanyIds(user).catch(() => []),
    accessiblePayrollCompanyIds(user).catch(() => []),
  ]);
  let ids;
  if (treasuryIds === 'ALL' || payrollIds === 'ALL') {
    ids = (await prisma.company.findMany({ select: { id: true }, orderBy: { name: 'asc' } })).map((x) => x.id);
  } else {
    ids = Array.from(new Set([...(treasuryIds || []), ...(payrollIds || [])]));
  }
  if (actingCompanyId && ids.includes(actingCompanyId)) ids = [actingCompanyId];
  return ids;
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
export const financeDashboard = asyncHandler(async (req, res) => {
  // Same reasoning as the executive dashboard: a read-only summary built from
  // dozens of aggregates against a remote database, so it is built once and
  // then served from memory per viewer and acting company. Written as a closure
  // over `req` so the permission checks below keep reading the live request.
  const fresh = req.query?.fresh === '1' || req.query?.fresh === 'true';
  const build = async () => {
  const companyIds = await resolveFinanceScope(req.user, req.actingCompanyId);
  const ids = companyIds.length ? companyIds : ['__none__'];
  const scope = { companyId: { in: ids } };
  const companies = await safe(() => prisma.company.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, shortName: true, code: true, brandPrimary: true, logoUrl: true },
    orderBy: { name: 'asc' },
  }), []);

  const canBalances = await hasTreasuryPermission(req.user, 'treasury.bankbalance.view');
  const canCash = await hasTreasuryPermission(req.user, 'treasury.cashposition.view');
  const canFinanceReview = await hasTreasuryPermission(req.user, 'treasury.payment.finance.review');
  const canCreatePayment = await hasTreasuryPermission(req.user, 'treasury.payment.create');
  const canPayrollReview = await hasPayrollPermission(req.user, 'payroll.run.review');
  const canPayrollApprove = await hasPayrollPermission(req.user, 'payroll.finance.approve');

  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const paymentOpen = ['SUBMITTED','PENDING_FINANCE_MANAGER','PENDING_GENERAL_MANAGER','PENDING_FINAL_APPROVAL','APPROVED','SENT_TO_TREASURY','IN_TREASURY_REVIEW','PAYMENT_PREPARED','PENDING_TREASURY_VERIFICATION','READY_FOR_PAYMENT','PROCESSING_PAYMENT','PARTIALLY_PAID','PAYMENT_FAILED'];

  const [
    paymentAgg, financeReviewCount, overduePayments, paymentStatuses, payrollAwaiting,
    payrollMtd, advancesAgg, bankAgg,
  ] = await Promise.all([
    safe(() => prisma.paymentRequest.aggregate({
      where: { ...scope, isActive: true, deletedAt: null, status: { in: paymentOpen } },
      _sum: { totalAmount: true, outstandingAmount: true, paidAmount: true }, _count: { _all: true },
    }), null),
    safe(() => prisma.paymentRequest.count({ where: { ...scope, isActive: true, deletedAt: null, status: 'PENDING_FINANCE_MANAGER' } }), 0),
    safe(() => prisma.paymentRequest.count({ where: { ...scope, isActive: true, deletedAt: null, dueDate: { lt: now }, status: { in: paymentOpen } } }), 0),
    safe(() => prisma.paymentRequest.groupBy({
      by: ['status'], where: { ...scope, isActive: true, deletedAt: null },
      _count: { _all: true }, _sum: { totalAmount: true, outstandingAmount: true },
    }), []),
    safe(() => prisma.payrollRun.count({ where: { ...scope, status: { in: ['PENDING_HR_REVIEW','PENDING_FINANCE_REVIEW','PENDING_GENERAL_MANAGER_REVIEW','PENDING_FINAL_APPROVAL'] } } }), 0),
    safe(() => prisma.payrollRun.aggregate({
      where: { ...scope, createdAt: { gte: startOfMonth } },
      _sum: { totalGross: true, totalNet: true, totalEmployerCost: true }, _count: { _all: true },
    }), null),
    safe(() => prisma.salaryAdvanceRequest.aggregate({
      where: { ...scope, status: { notIn: ['REJECTED','CANCELLED','CLOSED'] } },
      _sum: { outstanding: true }, _count: { _all: true },
    }), null),
    (canBalances || canCash) ? safe(() => prisma.bankAccount.aggregate({
      where: { ...scope, isActive: true, deletedAt: null },
      _sum: { currentBalance: true, availableBalance: true, ledgerBalance: true }, _count: { _all: true },
    }), null) : null,
  ]);

  const trend = await mapLimit(monthBuckets(6), DASHBOARD_CONCURRENCY, async (bucket) => {
    const [payments, payroll, fleet] = await Promise.all([
      safe(() => prisma.paymentRequest.aggregate({
        where: { ...scope, createdAt: { gte: bucket.start, lt: bucket.end }, isActive: true, deletedAt: null },
        _sum: { totalAmount: true, paidAmount: true },
      }), null),
      safe(() => prisma.payrollRun.aggregate({
        where: { ...scope, createdAt: { gte: bucket.start, lt: bucket.end } },
        _sum: { totalNet: true, totalEmployerCost: true },
      }), null),
      safe(() => prisma.tripExpense.aggregate({
        where: { ...scope, createdAt: { gte: bucket.start, lt: bucket.end } },
        _sum: { amount: true },
      }), null),
    ]);
    return {
      month: bucket.name,
      requested: num(payments?._sum?.totalAmount),
      paid: num(payments?._sum?.paidAmount),
      payrollNet: num(payroll?._sum?.totalNet),
      employerCost: num(payroll?._sum?.totalEmployerCost),
      tripExpenses: num(fleet?._sum?.amount),
    };
  });

  const companyWise = await mapLimit(companies, DASHBOARD_CONCURRENCY, async (company) => {
    const cs = { companyId: company.id };
    const [payments, payroll, bank, pendingReview] = await Promise.all([
      safe(() => prisma.paymentRequest.aggregate({
        where: { ...cs, isActive: true, deletedAt: null },
        _sum: { totalAmount: true, outstandingAmount: true, paidAmount: true }, _count: { _all: true },
      }), null),
      safe(() => prisma.payrollRun.aggregate({
        where: { ...cs, createdAt: { gte: startOfMonth } },
        _sum: { totalNet: true, totalEmployerCost: true }, _count: { _all: true },
      }), null),
      canBalances ? safe(() => prisma.bankAccount.aggregate({
        where: { ...cs, isActive: true, deletedAt: null },
        _sum: { currentBalance: true, availableBalance: true }, _count: { _all: true },
      }), null) : null,
      safe(() => prisma.paymentRequest.count({ where: { ...cs, isActive: true, deletedAt: null, status: 'PENDING_FINANCE_MANAGER' } }), 0),
    ]);
    return {
      company,
      paymentCount: payments?._count?._all || 0,
      requested: num(payments?._sum?.totalAmount),
      paid: num(payments?._sum?.paidAmount),
      outstanding: num(payments?._sum?.outstandingAmount),
      payrollNetMtd: num(payroll?._sum?.totalNet),
      employerCostMtd: num(payroll?._sum?.totalEmployerCost),
      bankBalance: canBalances ? num(bank?._sum?.currentBalance) : null,
      availableCash: canCash ? num(bank?._sum?.availableBalance) : null,
      pendingFinanceReview: pendingReview,
    };
  });

  const actions = [];
  if (canFinanceReview && financeReviewCount) actions.push({ key: 'payment-review', label: 'Payments awaiting Finance review', value: financeReviewCount, severity: 'warning', to: '/treasury/queue' });
  if (canPayrollApprove) {
    const count = await safe(() => prisma.payrollRun.count({ where: { ...scope, status: 'PENDING_FINANCE_REVIEW' } }), 0);
    if (count) actions.push({ key: 'payroll-review', label: 'Payroll runs awaiting Finance review', value: count, severity: 'warning', to: '/payroll/runs' });
  }
  if (overduePayments) actions.push({ key: 'overdue-payments', label: 'Overdue payment obligations', value: overduePayments, severity: 'critical', to: '/treasury/queue' });
  if (paymentStatuses.some((x) => x.status === 'PAYMENT_FAILED')) {
    actions.push({ key: 'failed-payments', label: 'Failed payments requiring follow-up', value: paymentStatuses.find((x) => x.status === 'PAYMENT_FAILED')?._count?._all || 0, severity: 'critical', to: '/treasury/queue' });
  }

  return {
    roleView: req.user.role,
    generatedAt: now.toISOString(),
    scope: { companyCount: companies.length, companies, groupWide: companies.length > 1, focusedCompanyId: req.actingCompanyId || null },
    permissions: { canBalances, canCash, canFinanceReview, canCreatePayment, canPayrollReview, canPayrollApprove },
    kpis: {
      openPayments: paymentAgg?._count?._all || 0,
      totalRequested: num(paymentAgg?._sum?.totalAmount),
      outstanding: num(paymentAgg?._sum?.outstandingAmount),
      paid: num(paymentAgg?._sum?.paidAmount),
      financeReviewCount,
      overduePayments,
      payrollAwaiting,
      payrollRunsMtd: payrollMtd?._count?._all || 0,
      payrollNetMtd: num(payrollMtd?._sum?.totalNet),
      employerCostMtd: num(payrollMtd?._sum?.totalEmployerCost),
      advancesOutstanding: num(advancesAgg?._sum?.outstanding),
      advancesOpen: advancesAgg?._count?._all || 0,
      bankAccounts: bankAgg?._count?._all || 0,
      currentBankBalance: canBalances ? num(bankAgg?._sum?.currentBalance) : null,
      availableCash: canCash ? num(bankAgg?._sum?.availableBalance) : null,
      ledgerBalance: canBalances ? num(bankAgg?._sum?.ledgerBalance) : null,
    },
    paymentStatus: (paymentStatuses || []).map((x) => ({
      status: x.status, count: x._count?._all || 0, total: num(x._sum?.totalAmount), outstanding: num(x._sum?.outstandingAmount),
    })),
    trend,
    companyWise,
    actions,
  };
  };
  const data = fresh
    ? await build()
    : await cached(`finance:dash:${req.user.id}:${req.actingCompanyId || 'ALL'}`, TTL.DASHBOARD, build, DASHBOARD_CACHE);
  res.json({ success: true, data });
});

export default { executiveDashboard, financeDashboard };
