/*
 * The consolidated financial view of existing Trips (no separate trip
 * financial record): revenue, approved and pending costs, fuel, distance,
 * per-km figures, budget variance, expense status and reconciliation checks.
 * Everything is derived from the Trip and the records linked to it.
 */
import prisma from '../../config/prisma.js';
import { D, budgetVariance, round2, sumByGroup } from './money.js';
import { REVENUE_TRIP_STATUSES } from './constants.js';
import { loadCostLines, revenueForTrips, tripBudgetLines } from './ledger.service.js';
import { fallbackRate, fuelRequirement, resolveFuelProfile } from './fuelPlan.service.js';
import { categoryIndex } from './expenseCategories.js';
import { gpsKmByTrip } from './gpsDistance.service.js';

export const RECON_STATUSES = ['PENDING', 'IN_PROGRESS', 'AWAITING_DOCUMENTS', 'AWAITING_APPROVAL', 'VARIANCE_IDENTIFIED', 'REQUIRES_REVIEW', 'RECONCILED'];

const per = (value, km) => (Number(km) > 0 && value != null ? round2(D(value).div(D(km))) : null);
const pct = (part, whole) => (Number(whole) > 0 && part != null ? round2(D(part).div(D(whole)).mul(100)) : null);

/** Display names for drivers (DriverProfile → Employee, or the external name). */
export async function driverNames(ids) {
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return new Map();
  const drivers = await prisma.driverProfile.findMany({ where: { id: { in: list } }, select: { id: true, externalName: true, employeeId: true } });
  const emps = await prisma.employee.findMany({ where: { id: { in: drivers.map((d) => d.employeeId).filter(Boolean) } }, select: { id: true, firstName: true, lastName: true } });
  const empBy = new Map(emps.map((e) => [e.id, `${e.firstName || ''} ${e.lastName || ''}`.trim()]));
  return new Map(drivers.map((d) => [d.id, empBy.get(d.employeeId) || d.externalName || 'Driver']));
}

/**
 * What still blocks financial close-out of a trip, and the status it
 * suggests. Operational completion never closes a trip financially.
 */
export function reconciliationChecks(row, tolerancePct = 5) {
  const issues = [];
  if (!row.delivered) issues.push({ code: 'NOT_DELIVERED', severity: 'block', text: 'The trip has not been delivered yet' });
  if (row.pendingCount) issues.push({ code: 'PENDING_EXPENSES', severity: 'block', text: `${row.pendingCount} expense(s) still awaiting approval` });
  if (row.missingReceipts) issues.push({ code: 'MISSING_DOCUMENTS', severity: 'block', text: `${row.missingReceipts} expense(s) without a receipt` });
  if (row.unreconciledFuel) issues.push({ code: 'FUEL_UNRECONCILED', severity: 'block', text: `${row.unreconciledFuel} fuel transaction(s) not yet reconciled` });
  if (!(row.revenue > 0)) issues.push({ code: 'NO_REVENUE', severity: 'review', text: 'No revenue recorded for the trip' });
  if (row.overBudget) issues.push({ code: 'OVER_BUDGET', severity: 'variance', text: `Spend is ${row.variancePct}% over budget` });
  if (row.fuelVariancePct != null && Math.abs(row.fuelVariancePct) > tolerancePct) issues.push({ code: 'FUEL_VARIANCE', severity: 'variance', text: `Fuel used is ${row.fuelVariancePct}% ${row.fuelVariancePct > 0 ? 'above' : 'below'} expected` });
  if (row.contribution != null && row.contribution < 0) issues.push({ code: 'LOSS', severity: 'variance', text: 'The trip made a loss' });
  if (!row.actualLines) issues.push({ code: 'NO_COSTS', severity: 'review', text: 'No costs recorded against the trip' });
  const has = (s) => issues.some((i) => i.severity === s);
  let suggested = 'PENDING';
  if (issues.some((i) => i.code === 'PENDING_EXPENSES')) suggested = 'AWAITING_APPROVAL';
  else if (issues.some((i) => i.code === 'MISSING_DOCUMENTS' || i.code === 'FUEL_UNRECONCILED')) suggested = 'AWAITING_DOCUMENTS';
  else if (has('variance')) suggested = 'VARIANCE_IDENTIFIED';
  else if (has('review')) suggested = 'REQUIRES_REVIEW';
  return { issues, blocked: has('block'), needsNote: has('variance') || has('review'), suggested };
}

/**
 * Financial rows for a set of trips. `trips` must be selected with
 * ledger TRIP_SELECT fields. Amounts are in the converter's currency.
 */
export async function tripFinancials(trips, { convert, settings }) {
  const ids = trips.map((t) => t.id);
  if (!ids.length) return [];
  const vehicleIds = [...new Set(trips.map((t) => t.vehicleId).filter(Boolean))];
  const routeIds = [...new Set(trips.map((t) => t.routeId).filter(Boolean))];
  const clientIds = [...new Set(trips.map((t) => t.clientId).filter(Boolean))];
  const companyIds = [...new Set(trips.map((t) => t.companyId))];
  const [planned, lines, revenue, vehicles, routes, clients, compliance, reviews, profiles, fleetSettings, drivers, estimates, categoryOf, gpsBy] = await Promise.all([
    prisma.tripPlannedCharge.findMany({ where: { tripId: { in: ids } } }),
    loadCostLines({}, { tripIds: ids, includePending: true }),
    revenueForTrips(trips),
    prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true, kmPerLitre: true, fuelType: true } }),
    prisma.route.findMany({ where: { id: { in: routeIds } }, select: { id: true, name: true, distanceKm: true, fuelStandardKmPerL: true, isCrossBorder: true, complianceOperation: true } }),
    prisma.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, name: true } }),
    prisma.tripCompliance.findMany({ where: { tripId: { in: ids } }, select: { tripId: true, distanceKm: true } }).catch(() => []),
    prisma.tripFinancialReview.findMany({ where: { tripId: { in: ids } } }).catch(() => []),
    prisma.fuelProfile.findMany({ where: { companyId: { in: companyIds }, isActive: true } }).catch(() => []),
    prisma.fleetSetting.findMany({ where: { companyId: { in: companyIds } } }).catch(() => []),
    driverNames(trips.map((t) => t.driverId)),
    prisma.tripCostEstimate.findMany({ where: { tripId: { in: ids } } }).catch(() => []),
    categoryIndex(companyIds),
    gpsKmByTrip(ids), // read alongside the rest, not after it
  ]);
  const estimateBy = new Map(estimates.map((e) => [e.tripId, e]));
  const group = (rows, key) => rows.reduce((m, r) => m.set(r[key], [...(m.get(r[key]) || []), r]), new Map());
  const plannedBy = group(planned, 'tripId');
  const linesBy = group(lines, 'tripId');
  const revBy = new Map(revenue.map((r) => [r.tripId, r]));
  const vehicleBy = new Map(vehicles.map((v) => [v.id, v]));
  const routeBy = new Map(routes.map((r) => [r.id, r]));
  const clientBy = new Map(clients.map((c) => [c.id, c.name]));
  const kmBy = new Map(compliance.map((c) => [c.tripId, Number(c.distanceKm || 0) || null]));
  const reviewBy = new Map(reviews.map((r) => [r.tripId, r]));
  const reserveBy = new Map(fleetSettings.map((s) => [s.companyId, Number(s.fuelReservePercent ?? 10)]));
  const tolerance = Number(settings.budgetTolerancePct || 0);

  return trips.map((t) => {
    const all = linesBy.get(t.id) || [];
    const approved = all.filter((l) => !l.pending);
    const pending = all.filter((l) => l.pending);
    const estimate = estimateBy.get(t.id) || null;
    const budgetLines = tripBudgetLines(t, plannedBy.get(t.id) || [], settings, { estimate, categoryOf });
    const v = budgetVariance(budgetLines, approved, convert, tolerance);
    const costs = sumByGroup(approved, convert);
    const rev = revBy.get(t.id);
    const revenueValue = rev && rev.amount ? convert(rev.amount, rev.currency, rev.date) : 0;
    const vehicle = vehicleBy.get(t.vehicleId);
    const route = routeBy.get(t.routeId);
    const plannedKm = Number(t.standardDistanceKm || route?.distanceKm || 0) || null;
    const odoKm = kmBy.get(t.id) || null;
    const gpsKm = gpsBy.get(t.id) || null;
    const actualKm = odoKm || gpsKm;
    const km = actualKm || plannedKm;
    const fuelLines = approved.filter((l) => l.source === 'FUEL');
    const litres = round2(fuelLines.reduce((s, l) => s.plus(D(l.litres || 0)), D(0)));
    const fuelCost = costs.groups.FUEL;
    // Expected fuel for the distance actually covered (no reserve), from the matching profile.
    const operation = route?.isCrossBorder || t.complianceOperation === 'TRANSIT' || route?.complianceOperation === 'TRANSIT' ? 'TRANSIT' : 'LOCAL';
    const profile = resolveFuelProfile(profiles.filter((p) => p.companyId === t.companyId), { vehicleId: t.vehicleId, routeId: t.routeId, operation, loadState: 'LOADED', fuelType: vehicle?.fuelType });
    const rate = profile ? Number(profile.litresPer100Km) : fallbackRate(vehicle, route)?.litresPer100Km;
    const expected = fuelRequirement({ distanceKm: km, litresPer100Km: rate, reservePct: 0 }).base;
    const contribution = revenueValue == null ? null : round2(D(revenueValue).minus(D(costs.total)));
    const review = reviewBy.get(t.id);
    const row = {
      tripId: t.id,
      number: t.number,
      shipmentNumber: t.shipmentNumber,
      companyId: t.companyId,
      status: t.status,
      delivered: REVENUE_TRIP_STATUSES.includes(t.status),
      route: route?.name || [t.loadingPoint || t.origin, t.offloadingPoint || t.destination].filter(Boolean).join(' → ') || null,
      routeId: t.routeId,
      vehicle: vehicle?.registrationNumber || null,
      vehicleId: t.vehicleId,
      driver: drivers.get(t.driverId) || null,
      driverId: t.driverId,
      customer: clientBy.get(t.clientId) || null,
      clientId: t.clientId,
      date: t.allocationDate || t.createdAt,
      revenue: revenueValue == null ? null : round2(revenueValue),
      revenueSource: rev?.source || 'NONE',
      invoiceNumber: rev?.invoiceNumber || null,
      fuelCost,
      otherCost: round2(D(costs.total).minus(D(fuelCost))),
      totalCost: costs.total,
      costGroups: costs.groups,
      contribution,
      marginPct: revenueValue > 0 ? pct(contribution, revenueValue) : null,
      plannedKm,
      actualKm,
      distanceKm: km,
      distanceSource: odoKm ? 'ODOMETER' : gpsKm ? 'GPS' : plannedKm ? 'PLANNED' : null,
      gpsKm,
      costPerKm: per(costs.total, km),
      revenuePerKm: revenueValue > 0 ? per(revenueValue, km) : null,
      fuelCostPerKm: per(fuelCost, km),
      fuelLitres: litres,
      expectedFuelLitres: expected,
      fuelVariancePct: expected > 0 && litres > 0 ? pct(D(litres).minus(D(expected)), expected) : null,
      litresPer100Km: km > 0 && litres > 0 ? round2(D(litres).div(D(km)).mul(100)) : null,
      budget: v.budget,
      variance: v.variance,
      variancePct: v.variancePct,
      overBudget: v.overBudget,
      noBudget: v.budget === 0,
      varianceRows: v.rows,
      pendingCount: pending.length,
      pendingAmount: round2(pending.reduce((s, l) => s.plus(D(convert(l.amount, l.currency, l.date) || 0)), D(0))),
      missingReceipts: all.filter((l) => l.source === 'TRIP_EXPENSE' && l.requiresReceipt && !l.hasReceipt).length,
      unreconciledFuel: fuelLines.filter((l) => !l.reconciled).length,
      actualLines: approved.length,
      estimate: estimate ? {
        // Stored in the company currency; shown in the viewer's.
        totalCost: round2(convert(estimate.totalCost, estimate.currency) ?? 0),
        revenue: estimate.revenue == null ? null : round2(convert(estimate.revenue, estimate.currency) ?? 0),
        contribution: estimate.contribution == null ? null : round2(convert(estimate.contribution, estimate.currency) ?? 0),
        calibratedAt: estimate.calibratedAt,
        version: estimate.version,
      } : null,
      reconciliation: review ? { status: review.status, reconciledAt: review.reconciledAt, changedSince: review.status === 'RECONCILED' && Number(review.totalCost) !== costs.total } : { status: REVENUE_TRIP_STATUSES.includes(t.status) ? 'PENDING' : null },
      unconverted: { ...costs.unconverted, ...v.unconverted },
      _lines: { budget: budgetLines, approved, pending },
    };
    const checks = reconciliationChecks(row, tolerance);
    row.checks = checks;
    if (!review && row.delivered) row.reconciliation.status = checks.suggested;
    return row;
  });
}

/**
 * Spread a truck's general maintenance (workshop costs not tied to a trip)
 * over its trips in the period by distance. Only used when the Finance
 * setting workshopAllocation = DISTANCE; off by default.
 */
export function allocateMaintenance(rows, generalLines, convert) {
  const byVehicle = new Map();
  for (const l of generalLines) {
    if (l.tripId || !l.vehicleId) continue;
    const v = convert(l.amount, l.currency, l.date);
    if (v == null) continue;
    byVehicle.set(l.vehicleId, D(byVehicle.get(l.vehicleId) || 0).plus(D(v)));
  }
  const kmBy = new Map();
  for (const r of rows) if (r.vehicleId && r.distanceKm) kmBy.set(r.vehicleId, D(kmBy.get(r.vehicleId) || 0).plus(D(r.distanceKm)));
  for (const r of rows) {
    const pool = byVehicle.get(r.vehicleId);
    const km = kmBy.get(r.vehicleId);
    r.allocatedMaintenance = pool && km?.gt(0) && r.distanceKm ? round2(pool.mul(D(r.distanceKm)).div(km)) : 0;
    if (r.allocatedMaintenance) {
      r.totalCost = round2(D(r.totalCost).plus(D(r.allocatedMaintenance)));
      r.contribution = r.revenue == null ? null : round2(D(r.revenue).minus(D(r.totalCost)));
      r.marginPct = r.revenue > 0 ? pct(r.contribution, r.revenue) : null;
      r.costPerKm = per(r.totalCost, r.distanceKm);
    }
  }
  return rows;
}

/** Group trip rows (route, truck, driver, customer) into profitability rows. */
export function rollup(rows, keyOf, labelOf) {
  const by = new Map();
  for (const r of rows) {
    const key = keyOf(r);
    if (!key) continue;
    const g = by.get(key) || { key, label: labelOf(r), trips: 0, deliveredTrips: 0, revenue: D(0), fuelCost: D(0), totalCost: D(0), km: D(0), litres: D(0), plannedCost: D(0), plannedContribution: D(0), planned: 0 };
    if (r.estimate) { g.plannedCost = g.plannedCost.plus(D(r.estimate.totalCost || 0)); g.plannedContribution = g.plannedContribution.plus(D(r.estimate.contribution || 0)); g.planned += 1; }
    g.trips += 1;
    if (r.delivered) g.deliveredTrips += 1;
    g.revenue = g.revenue.plus(D(r.revenue || 0));
    g.fuelCost = g.fuelCost.plus(D(r.fuelCost || 0));
    g.totalCost = g.totalCost.plus(D(r.totalCost || 0));
    g.km = g.km.plus(D(r.distanceKm || 0));
    g.litres = g.litres.plus(D(r.fuelLitres || 0));
    by.set(key, g);
  }
  return [...by.values()].map((g) => {
    const revenue = round2(g.revenue);
    const totalCost = round2(g.totalCost);
    const contribution = round2(g.revenue.minus(g.totalCost));
    const km = round2(g.km);
    return {
      key: g.key,
      label: g.label,
      trips: g.trips,
      deliveredTrips: g.deliveredTrips,
      revenue,
      fuelCost: round2(g.fuelCost),
      otherCost: round2(g.totalCost.minus(g.fuelCost)),
      totalCost,
      contribution,
      marginPct: revenue > 0 ? pct(contribution, revenue) : null,
      distanceKm: km,
      avgCostPerTrip: g.trips ? round2(g.totalCost.div(g.trips)) : 0,
      avgRevenuePerTrip: g.trips ? round2(g.revenue.div(g.trips)) : 0,
      costPerKm: per(totalCost, km),
      revenuePerKm: revenue > 0 ? per(revenue, km) : null,
      litresPer100Km: km > 0 && g.litres.gt(0) ? round2(g.litres.div(g.km).mul(100)) : null,
      plannedCost: g.planned ? round2(g.plannedCost) : null,
      plannedContribution: g.planned ? round2(g.plannedContribution) : null,
    };
  }).sort((a, b) => b.contribution - a.contribution);
}
