/*
 * Trip cost calibration: the moment a trip is created (and whenever its
 * route, distance, truck or sub-route changes) FleetOps works out what it
 * should cost and earn, from what the system already knows:
 *
 *   Truck      → fuel consumption (profile / its own history), workshop
 *                emergencies per km from its history
 *   Route      → distance, border crossings, days, driver mileage & allowance,
 *                standard charges (toll gates, weighbridges, facilitation,
 *                border fees, parking, permits, police …)
 *   Client     → the agreed rate (or what this client paid on this route),
 *                client-specific charges
 *   History    → average actual costs of past trips on the route, for every
 *                category with no standard charge; average fines per trip
 *   Sub-routes → the trip's current distance and revenue after diversions
 *
 * The result is written as TripPlannedCharge lines (source ≠ MANUAL, so a
 * manual line stays separate and can only replace a historical estimate),
 * the trip's fuel allocation / mileage when blank, and a TripCostEstimate
 * snapshot that trip, truck and route profitability compare with actuals.
 */
import prisma from '../../config/prisma.js';
import { approvedChargeCodes, chargeCode } from '../fleet/chargeExclusion.js';
import logger from '../../config/logger.js';
import { D, round2 } from './money.js';
import { REVENUE_TRIP_STATUSES } from './constants.js';
import { converterFor, loadCostLines, revenueForTrips, TRIP_SELECT } from './ledger.service.js';
import { fallbackRate, fuelRequirement, resolveFuelProfile } from './fuelPlan.service.js';
import { BASE_CATEGORIES, loadExpenseCategories } from './expenseCategories.js';
import { gpsKmByTrip } from './gpsDistance.service.js';

export const CHARGE_BASES = ['PER_TRIP', 'PER_KM', 'PER_TONNE', 'PER_DAY', 'PER_CROSSING'];
export const AUTO_SOURCES = ['ROUTE_TEMPLATE', 'HISTORY', 'CONTINGENCY', 'DRIVER_RATE'];
// History categories treated as risk reserves rather than expected charges.
const CONTINGENCY_CODES = new Set(['FINE', 'EMERGENCY_REPAIR', 'REPAIR', 'TYRES', 'MAINTENANCE', 'OIL_LUBRICANTS', 'FILTERS', 'SPARE_PARTS']);
// Categories that are costed elsewhere in the estimate (fuel, driver pay).
const COSTED_ELSEWHERE = new Set(['FUEL', 'DRIVER_ALLOWANCE']);
const MIN_SAMPLE = 3;

/* ── Pure helpers ─────────────────────────────────────────────────────────── */

/** How many units of a charge one trip uses. */
export function templateQuantity(basis, ctx) {
  switch (basis) {
    case 'PER_KM': return Number(ctx.distanceKm) > 0 ? Number(ctx.distanceKm) : null;
    case 'PER_TONNE': return Number(ctx.tonnes) > 0 ? Number(ctx.tonnes) : null;
    case 'PER_DAY': return Number(ctx.days) > 0 ? Number(ctx.days) : null;
    case 'PER_CROSSING': return Number(ctx.crossings) > 0 ? Number(ctx.crossings) : 0;
    default: return 1;
  }
}

/**
 * Templates that apply to this trip. A template for this route beats a
 * company-wide one, and a client-specific one beats both, for the same
 * category and location.
 */
export function matchTemplates(templates, ctx) {
  const fits = templates.filter((t) => t.isActive !== false
    && (!t.routeId || t.routeId === ctx.routeId)
    && (!t.clientId || t.clientId === ctx.clientId)
    && (!t.operation || t.operation === ctx.operation)
    && (!t.loadState || t.loadState === ctx.loadState));
  const rank = (t) => (t.clientId ? 4 : 0) + (t.routeId ? 2 : 0);
  const best = new Map();
  for (const t of fits) {
    const key = `${t.code}|${String(t.location || '').trim().toLowerCase()}`;
    const cur = best.get(key);
    if (!cur || rank(t) > rank(cur)) best.set(key, t);
  }
  return [...best.values()].sort((a, b) => (a.sequence ?? 100) - (b.sequence ?? 100));
}

/** Template → estimate line. Missing quantities give a warning, not a guess. */
export function chargeLines(templates, ctx) {
  const lines = [];
  const warnings = [];
  for (const t of templates) {
    const qty = templateQuantity(t.basis, ctx);
    if (qty == null) { warnings.push(`${t.label}: no ${t.basis === 'PER_TONNE' ? 'tonnage' : t.basis === 'PER_DAY' ? 'trip days' : 'distance'} to cost it`); continue; }
    if (qty === 0) continue;
    lines.push({
      source: 'ROUTE_TEMPLATE', templateId: t.id, code: t.code, label: t.label, location: t.location || null,
      basis: t.basis, quantity: round2(qty), rate: Number(t.amount), amount: round2(D(t.amount).mul(D(qty))), currency: t.currency || 'TZS',
    });
  }
  return { lines, warnings };
}

/**
 * Average actual cost per trip by category over past trips.
 * costLines: approved ledger lines of those trips; trips: how many trips.
 */
export function historyAverages(costLines, tripCount, convert) {
  if (!tripCount) return {};
  const by = {};
  for (const l of costLines) {
    const code = historyCode(l);
    if (!code) continue;
    const v = convert(l.amount, l.currency, l.date);
    if (v == null) continue;
    const row = by[code] || (by[code] = { total: D(0), trips: new Set(), label: l.label });
    row.total = row.total.plus(D(v));
    if (l.tripId) row.trips.add(l.tripId);
  }
  return Object.fromEntries(Object.entries(by).map(([code, r]) => [code, {
    perTrip: round2(r.total.div(tripCount)),
    frequency: round2(D(r.trips.size).div(tripCount).mul(100)),
    trips: r.trips.size,
  }]));
}

/** The category a past cost counts under for calibration. */
export function historyCode(line) {
  if (line.source === 'FUEL') return 'FUEL';
  if (line.source === 'DRIVER_EARNING') return 'DRIVER_ALLOWANCE';
  if (line.source === 'FINE') return 'FINE';
  if (line.source === 'WORKSHOP_JOB') return line.tripSpecific ? (line.category || 'REPAIR') : null;
  return line.category || null;
}

/** Trip duration in days for per-day charges. */
export function tripDays(trip, route) {
  if (trip.expectedDeparture && trip.expectedArrival) {
    const d = Math.ceil((new Date(trip.expectedArrival) - new Date(trip.expectedDeparture)) / 864e5);
    if (d > 0) return d;
  }
  if (Number(route?.expectedHours) > 0) return Math.max(1, Math.ceil(Number(route.expectedHours) / 24));
  return trip.planOverstayDays || route?.overstayDays || null;
}

/** Border crossings on the route ([{ borderIn, borderOut }] each counts once). */
export const borderCrossings = (route) => (Array.isArray(route?.borders) ? route.borders.length : 0);

/** Litres per 100 km actually achieved on past trips (≥ MIN_SAMPLE trips with distance and fuel). */
export function historicalConsumption(samples) {
  const usable = samples.filter((s) => Number(s.km) > 0 && Number(s.litres) > 0);
  if (usable.length < MIN_SAMPLE) return null;
  const litres = usable.reduce((s, x) => s + Number(x.litres), 0);
  const km = usable.reduce((s, x) => s + Number(x.km), 0);
  return { litresPer100Km: round2(D(litres).div(D(km)).mul(100)), trips: usable.length };
}

/**
 * Assemble the estimate from everything gathered. Pure: all inputs given.
 */
export function buildEstimate(input) {
  const { convert, currency, distanceKm, fuel, driver, templateLines, history, contingencies, revenue, manualCodes = new Set(), settings } = input;
  const warnings = [...(input.warnings || [])];
  const lines = [];
  const value = (amount, ccy) => { const v = convert(amount, ccy); if (v == null) warnings.push(`No exchange rate for ${ccy}`); return v == null ? 0 : round2(v); };

  if (fuel?.litres > 0 && fuel.pricePerLitre > 0) {
    lines.push({ source: 'FUEL', code: 'FUEL', group: 'FUEL', label: `Fuel ${round2(fuel.litres)} L × ${fuel.pricePerLitre} (${fuel.rateSource})`, basis: 'PER_KM', quantity: round2(fuel.litres), rate: fuel.pricePerLitre, amount: round2(D(fuel.litres).mul(D(fuel.pricePerLitre))), currency: fuel.priceCurrency });
  } else warnings.push('Fuel could not be costed (no distance, consumption rate or fuel price)');

  for (const d of driver || []) lines.push({ ...d, group: 'DRIVER' });

  const templateCodes = new Set();
  for (const l of templateLines) {
    templateCodes.add(l.code);
    if (l.excluded || (!l.templateId && manualCodes.has(l.code))) continue;
    lines.push(l);
  }
  // Calibrated from past trips on the route: categories with no standard charge.
  for (const [code, h] of Object.entries(history || {})) {
    if (COSTED_ELSEWHERE.has(code) || templateCodes.has(code) || manualCodes.has(code)) continue;
    if (!(h.perTrip > 0) || h.frequency < (settings?.historyMinFrequencyPct ?? 25)) continue;
    const contingency = CONTINGENCY_CODES.has(code);
    if (contingency && settings?.includeContingencies === false) continue;
    lines.push({ source: contingency ? 'CONTINGENCY' : 'HISTORY', code, label: `${code.replace(/_/g, ' ').toLowerCase()} (average of past trips, ${h.frequency}% of trips)`, basis: 'AVERAGE', quantity: 1, rate: h.perTrip, amount: h.perTrip, currency });
  }
  if (settings?.includeContingencies !== false) {
    for (const c of contingencies || []) if (!manualCodes.has(c.code) && !lines.some((l) => l.code === c.code)) lines.push({ ...c, source: 'CONTINGENCY' });
  }

  const withValue = lines.map((l) => ({ ...l, value: value(l.amount, l.currency) }));
  const sum = (pred) => round2(withValue.filter(pred).reduce((s, l) => s.plus(D(l.value)), D(0)));
  const fuelCost = sum((l) => l.source === 'FUEL');
  const driverCost = sum((l) => l.group === 'DRIVER');
  const contingencyCost = sum((l) => l.source === 'CONTINGENCY');
  const chargesCost = sum((l) => ['ROUTE_TEMPLATE', 'HISTORY'].includes(l.source));
  const manualCost = round2(D(input.manualTotal || 0));
  const totalCost = round2(D(fuelCost).plus(D(driverCost)).plus(D(chargesCost)).plus(D(contingencyCost)).plus(D(manualCost)));
  const revenueValue = revenue?.amount > 0 ? convert(revenue.amount, revenue.currency) : null;
  if (!revenueValue) warnings.push('No agreed rate or revenue for this trip yet');
  const contribution = revenueValue != null ? round2(D(revenueValue).minus(D(totalCost))) : null;
  return {
    currency,
    distanceKm,
    revenue: revenueValue != null ? round2(revenueValue) : null,
    revenueSource: revenue?.source || null,
    fuelLitres: fuel?.litres ? round2(fuel.litres) : null,
    fuelPricePerLitre: fuel?.pricePerLitre || null,
    fuelCost, driverCost, chargesCost, contingencyCost, manualCost, totalCost, contribution,
    marginPct: revenueValue > 0 && contribution != null ? round2(D(contribution).div(D(revenueValue)).mul(100)) : null,
    costPerKm: distanceKm > 0 ? round2(D(totalCost).div(D(distanceKm))) : null,
    lines: withValue,
    warnings: [...new Set(warnings)],
  };
}

/* ── Loading what the system knows ────────────────────────────────────────── */

const pastWindow = (settings) => new Date(Date.now() - Number(settings.historyDays || 180) * 864e5);

async function pastTrips(where, excludeId, settings, take = 40) {
  return prisma.trip.findMany({
    where: { ...where, id: { not: excludeId }, deletedAt: null, status: { in: REVENUE_TRIP_STATUSES }, createdAt: { gte: pastWindow(settings) } },
    select: TRIP_SELECT,
    orderBy: { createdAt: 'desc' },
    take,
  });
}

/** Actual km per past trip (odometer, else planned) and litres issued. */
async function tripUsage(trips, lines) {
  const ids = trips.map((t) => t.id);
  const odometer = ids.length ? await prisma.tripCompliance.findMany({ where: { tripId: { in: ids } }, select: { tripId: true, distanceKm: true } }).catch(() => []) : [];
  const gps = await gpsKmByTrip(ids);
  const kmBy = new Map(ids.map((id) => [id, Number(odometer.find((o) => o.tripId === id)?.distanceKm || 0) || gps.get(id) || 0]));
  return trips.map((t) => ({
    tripId: t.id,
    km: kmBy.get(t.id) || Number(t.standardDistanceKm || 0),
    litres: lines.filter((l) => l.tripId === t.id && l.source === 'FUEL').reduce((s, l) => s + (l.litres || 0), 0),
  }));
}

/** Litre-weighted average price paid for fuel in the last 30 days. */
export async function recentFuelPrice(companyId) {
  const rows = await prisma.fuelTransaction.findMany({
    where: { companyId, filledAt: { gte: new Date(Date.now() - 30 * 864e5) }, litres: { gt: 0 } },
    select: { litres: true, totalAmount: true, currency: true },
    take: 500,
  }).catch(() => []);
  const byCcy = {};
  for (const r of rows) {
    const c = byCcy[r.currency] || (byCcy[r.currency] = { litres: 0, amount: 0, n: 0 });
    c.litres += Number(r.litres); c.amount += Number(r.totalAmount); c.n += 1;
  }
  const [ccy, best] = Object.entries(byCcy).sort((a, b) => b[1].litres - a[1].litres)[0] || [];
  return best && best.litres > 0 ? { pricePerLitre: round2(best.amount / best.litres), currency: ccy, transactions: best.n } : null;
}

/** Work out a trip's estimate. Read-only: nothing is saved. */
export async function estimateTrip(tripId) {
  const trip = await prisma.trip.findUnique({ where: { id: tripId } });
  if (!trip) return null;
  const fx = await converterFor(trip.companyId, null);
  const { settings, convert, currency } = fx;
  const [route, vehicle, templates, profiles, fleetSetting, planned, subRoutes, recentPrice, categories] = await Promise.all([
    trip.routeId ? prisma.route.findUnique({ where: { id: trip.routeId } }) : null,
    trip.vehicleId ? prisma.vehicle.findUnique({ where: { id: trip.vehicleId }, select: { id: true, registrationNumber: true, kmPerLitre: true, tankCapacity: true, fuelType: true } }) : null,
    prisma.routeChargeTemplate.findMany({ where: { companyId: trip.companyId, isActive: true, OR: [{ routeId: null }, ...(trip.routeId ? [{ routeId: trip.routeId }] : [])] } }).catch(() => []),
    prisma.fuelProfile.findMany({ where: { companyId: trip.companyId, isActive: true } }).catch(() => []),
    prisma.fleetSetting.findUnique({ where: { companyId: trip.companyId } }).catch(() => null),
    prisma.tripPlannedCharge.findMany({ where: { tripId } }),
    prisma.tripSubRoute.findMany({ where: { tripId }, orderBy: { sequence: 'asc' } }).catch(() => []),
    settings.fuelPriceSource === 'SETTING' ? null : recentFuelPrice(trip.companyId),
    loadExpenseCategories(trip.companyId),
  ]);
  const warnings = [];
  const operation = route?.isCrossBorder || ['TRANSIT', 'CROSS_BORDER'].includes(trip.complianceOperation) ? 'TRANSIT' : 'LOCAL';
  const distanceKm = Number(trip.standardDistanceKm || route?.distanceKm || 0) || null;
  if (!distanceKm) warnings.push('The trip has no distance: per-km costs and fuel are missing');
  const tonnes = Number(trip.loadedTonnes || trip.cargoWeight || trip.billableQuantity || 0) || null;
  const ctx = { routeId: trip.routeId, clientId: trip.clientId, operation, loadState: 'LOADED', distanceKm, tonnes, days: tripDays(trip, route), crossings: borderCrossings(route) };

  // History: the route (for charges and fines) and the truck (consumption, workshop emergencies).
  const [routeTrips, truckTrips] = await Promise.all([
    trip.routeId ? pastTrips({ companyId: trip.companyId, routeId: trip.routeId }, trip.id, settings) : [],
    trip.vehicleId ? pastTrips({ companyId: trip.companyId, vehicleId: trip.vehicleId }, trip.id, settings) : [],
  ]);
  const allPast = [...new Map([...routeTrips, ...truckTrips].map((t) => [t.id, t])).values()];
  const pastLines = allPast.length ? await loadCostLines({}, { tripIds: allPast.map((t) => t.id) }) : [];
  const routeIds = new Set(routeTrips.map((t) => t.id));
  const routeLines = pastLines.filter((l) => routeIds.has(l.tripId));
  const history = routeTrips.length >= MIN_SAMPLE ? historyAverages(routeLines, routeTrips.length, convert) : {};
  if (trip.routeId && routeTrips.length < MIN_SAMPLE) warnings.push(`Only ${routeTrips.length} past trip(s) on this route: history calibration needs ${MIN_SAMPLE}`);

  // Fuel: explicit profile › this truck on this route › this route › truck/route standard.
  const profile = resolveFuelProfile(profiles, { vehicleId: trip.vehicleId, routeId: trip.routeId, operation, loadState: 'LOADED', fuelType: vehicle?.fuelType });
  const usage = await tripUsage(allPast, pastLines);
  const truckOnRoute = historicalConsumption(usage.filter((u) => routeIds.has(u.tripId) && truckTrips.some((t) => t.id === u.tripId)));
  const onRoute = historicalConsumption(usage.filter((u) => routeIds.has(u.tripId)));
  const fallback = fallbackRate(vehicle, route);
  let rate = null; let rateSource = null;
  if (profile) { rate = Number(profile.litresPer100Km); rateSource = `profile ${profile.name}`; }
  else if (truckOnRoute) { rate = truckOnRoute.litresPer100Km; rateSource = `this truck on this route, ${truckOnRoute.trips} trips`; }
  else if (onRoute) { rate = onRoute.litresPer100Km; rateSource = `this route, ${onRoute.trips} trips`; }
  else if (fallback) { rate = fallback.litresPer100Km; rateSource = fallback.source === 'ROUTE_STANDARD' ? 'route standard' : 'truck km per litre'; }
  const reservePct = profile ? Number(profile.reservePct) : Number(fleetSetting?.fuelReservePercent ?? 10);
  const req = fuelRequirement({ distanceKm, litresPer100Km: rate, reservePct, tankCapacityL: profile?.tankCapacityL ?? vehicle?.tankCapacity });
  const stations = route ? await prisma.routeRefuelPoint.findMany({ where: { routeId: route.id, isActive: true, pricePerLitre: { gt: 0 }, expectedLitres: { gt: 0 } } }).catch(() => []) : [];
  const stationLitres = stations.reduce((s, p) => s + Number(p.expectedLitres), 0);
  const stationCcy = stations[0]?.currency || 'TZS';
  const stationPrice = stationLitres > 0 && stations.every((p) => (p.currency || 'TZS') === stationCcy)
    ? { pricePerLitre: round2(stations.reduce((s, p) => s + Number(p.expectedLitres) * Number(p.pricePerLitre), 0) / stationLitres), currency: stationCcy, transactions: stations.length, route: true }
    : null;
  const price = stationPrice || (recentPrice?.pricePerLitre > 0 ? recentPrice : { pricePerLitre: Number(settings.fuelPricePerLitre || 0), currency: settings.fuelPriceCurrency || 'TZS' });
  const fuel = { litres: req.base, withReserve: req.withReserve, rate, rateSource: rateSource || 'none', reservePct, pricePerLitre: price.pricePerLitre, priceCurrency: price.currency, priceSource: stationPrice ? `route station prices (${stations.length} stations)` : recentPrice ? `average of ${recentPrice.transactions} fills, last 30 days` : 'Finance settings' };

  // Driver: mileage (trip value, else route rate × km) and the route allowance.
  const driver = [];
  const mileage = trip.mileageAllowance != null ? Number(trip.mileageAllowance) : (Number(route?.mileageRate) > 0 && distanceKm ? round2(D(route.mileageRate).mul(D(distanceKm))) : null);
  if (mileage) driver.push({ source: 'DRIVER_RATE', code: 'DRIVER_MILEAGE', label: trip.mileageAllowance != null ? 'Driver mileage (trip)' : `Driver mileage ${route.mileageRate}/km × ${distanceKm} km`, basis: trip.mileageAllowance != null ? 'PER_TRIP' : 'PER_KM', quantity: trip.mileageAllowance != null ? 1 : distanceKm, rate: trip.mileageAllowance != null ? mileage : Number(route.mileageRate), amount: mileage, currency: route?.currency || 'TZS' });
  if (Number(trip.returnMileageAllowance) > 0) driver.push({ source: 'DRIVER_RATE', code: 'DRIVER_RETURN_MILEAGE', label: 'Return mileage (trip)', basis: 'PER_TRIP', quantity: 1, rate: Number(trip.returnMileageAllowance), amount: Number(trip.returnMileageAllowance), currency: 'TZS' });
  if (Number(route?.allowanceRate) > 0) driver.push({ source: 'DRIVER_RATE', code: 'DRIVER_ALLOWANCE', label: 'Route allowance', basis: 'PER_TRIP', quantity: 1, rate: Number(route.allowanceRate), amount: Number(route.allowanceRate), currency: route.currency || 'TZS' });
  if (!driver.length) warnings.push('No driver mileage or allowance rate on the trip or route');

  // Standard route / client charges.
  const { lines: templateLines, warnings: tw } = chargeLines(matchTemplates(templates, ctx), ctx);
  warnings.push(...tw);
  if (templateLines.length) {
    const exclusions = await approvedChargeCodes(prisma, tripId);
    for (const line of templateLines) {
      if (exclusions.has(chargeCode(trip, line))) line.excluded = true;
    }
  }

  // Workshop emergencies: this truck's trip-specific repair cost per km × this trip's km.
  const contingencies = [];
  const truckUsage = usage.filter((u) => truckTrips.some((t) => t.id === u.tripId));
  const truckKm = truckUsage.reduce((s, u) => s + u.km, 0);
  if (truckTrips.length >= MIN_SAMPLE && truckKm > 0 && distanceKm) {
    const truckIds = new Set(truckTrips.map((t) => t.id));
    const repairs = pastLines.filter((l) => truckIds.has(l.tripId) && (l.source === 'WORKSHOP_JOB' || (l.group === 'WORKSHOP' && l.source !== 'FUEL')));
    const total = repairs.reduce((s, l) => s.plus(D(convert(l.amount, l.currency, l.date) || 0)), D(0));
    if (total.gt(0)) {
      const perKm = total.div(D(truckKm));
      contingencies.push({ code: 'EMERGENCY_REPAIR', label: `Workshop emergencies (${vehicle?.registrationNumber || 'truck'} history: ${round2(perKm)}/km over ${truckTrips.length} trips)`, basis: 'PER_KM', quantity: distanceKm, rate: round2(perKm), amount: round2(perKm.mul(D(distanceKm))), currency });
    }
  }

  // Revenue: the agreed rate on the trip (after sub-routes), else what this client paid on this route.
  const [rev] = await revenueForTrips([trip]);
  let revenue = rev?.amount > 0 ? { amount: rev.amount, currency: rev.currency, source: rev.source } : null;
  if (!revenue && trip.clientId && routeTrips.length) {
    const same = routeTrips.filter((t) => t.clientId === trip.clientId);
    const revs = (await revenueForTrips(same)).filter((r) => r.amount > 0);
    if (revs.length) {
      const avg = revs.reduce((s, r) => s.plus(D(convert(r.amount, r.currency, r.date) || 0)), D(0)).div(revs.length);
      revenue = { amount: round2(avg), currency, source: `CLIENT_ROUTE_AVERAGE (${revs.length} trips)` };
      warnings.push('No agreed rate: revenue is this client’s average on this route');
    }
  }

  const manual = planned.filter((p) => (p.source || 'MANUAL') === 'MANUAL');
  const manualCodes = new Set(manual.map((p) => p.categoryCode || p.category));
  const manualTotal = manual.reduce((s, p) => s.plus(D(convert(p.plannedAmount, p.currency) || 0)), D(0));
  const estimate = buildEstimate({ convert, currency, distanceKm, fuel, driver, templateLines, history, contingencies, revenue, manualCodes, manualTotal, settings, warnings });
  // Planned-charge rows to write: everything except fuel and driver pay, which live on the trip itself.
  // TripPlannedCharge.category is the Fleet base enum; the configurable code rides alongside.
  estimate.chargeRows = estimate.lines.filter((l) => ['ROUTE_TEMPLATE', 'HISTORY', 'CONTINGENCY'].includes(l.source)).map((l) => {
    const config = categories.find((c) => c.code === l.code);
    return { ...l, category: config && BASE_CATEGORIES.includes(config.baseCategory) ? config.baseCategory : 'OTHER', categoryCode: l.code };
  });
  estimate.inputs = {
    truck: vehicle?.registrationNumber || null,
    route: route?.name || null,
    clientId: trip.clientId,
    operation,
    tonnes,
    days: ctx.days,
    crossings: ctx.crossings,
    fuel,
    fuelAllocation: { current: trip.fuelAllocationLitres == null ? null : Number(trip.fuelAllocationLitres), suggested: req.withReserve },
    history: { routeTrips: routeTrips.length, truckTrips: truckTrips.length, days: Number(settings.historyDays || 180), averages: history },
    subRoutes: subRoutes.map((s) => ({ sequence: s.sequence, toPoint: s.toPoint, extraKm: s.extraKm == null ? null : Number(s.extraKm), newRevenue: s.newRevenue == null ? null : Number(s.newRevenue) })),
    manualLines: manual.length,
  };
  return { trip, estimate };
}

/**
 * Save the estimate: replace this trip's calibrated planned charges (never
 * manual ones), fill a blank fuel allocation / mileage, and store the snapshot.
 */
export async function calibrateTrip(tripId, { actorId = null } = {}) {
  // Our own writes to the trip must not queue another calibration.
  const mine = !calibrating.has(tripId);
  calibrating.add(tripId);
  try {
    return await calibrateTripNow(tripId, { actorId });
  } finally {
    if (mine) calibrating.delete(tripId);
  }
}

async function calibrateTripNow(tripId, { actorId = null } = {}) {
  const result = await estimateTrip(tripId);
  if (!result) return null;
  const { trip, estimate } = result;
  const fuelLine = estimate.lines.find((l) => l.source === 'FUEL');
  const mileageLine = estimate.lines.find((l) => l.code === 'DRIVER_MILEAGE');
  const saved = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "Trip" WHERE id = ${tripId} FOR UPDATE`;
    // Approval can race the read-only estimate. Do not restore an excluded row.
    const standard = estimate.chargeRows.filter((line) => line.templateId);
    if (standard.length) {
      const exclusions = await approvedChargeCodes(tx, tripId);
      if (standard.some((line) => exclusions.has(chargeCode(trip, line)))) return null;
    }
    await tx.tripPlannedCharge.deleteMany({ where: { tripId, source: { in: AUTO_SOURCES } } });
    if (estimate.chargeRows.length) {
      await tx.tripPlannedCharge.createMany({
        data: estimate.chargeRows.map((l) => ({
          companyId: trip.companyId, tripId, category: l.category, categoryCode: l.categoryCode, description: l.label, location: l.location || null,
          plannedAmount: l.amount, currency: l.currency, source: l.source, basis: l.basis, quantity: l.quantity ?? null, rate: l.rate ?? null,
          templateId: l.templateId || null, createdById: actorId,
        })),
      });
    }
    const tripData = {};
    if (trip.fuelAllocationLitres == null && estimate.inputs.fuelAllocation.suggested > 0) tripData.fuelAllocationLitres = estimate.inputs.fuelAllocation.suggested;
    if (trip.mileageAllowance == null && mileageLine) tripData.mileageAllowance = mileageLine.amount;
    if (Object.keys(tripData).length) await tx.trip.update({ where: { id: tripId }, data: tripData });
    const data = {
      companyId: trip.companyId, currency: estimate.currency, revenue: estimate.revenue, revenueSource: estimate.revenueSource, distanceKm: estimate.distanceKm,
      fuelLitres: fuelLine ? estimate.fuelLitres : null, fuelPricePerLitre: estimate.fuelPricePerLitre, fuelCost: estimate.fuelCost, driverCost: estimate.driverCost,
      chargesCost: estimate.chargesCost, contingencyCost: estimate.contingencyCost, totalCost: estimate.totalCost, contribution: estimate.contribution,
      marginPct: estimate.marginPct, lines: estimate.lines, inputs: estimate.inputs, warnings: estimate.warnings, calibratedAt: new Date(), calibratedById: actorId,
    };
    return tx.tripCostEstimate.upsert({ where: { tripId }, update: { ...data, version: { increment: 1 } }, create: { tripId, ...data } });
  });
  return saved ? { estimate: saved, preview: estimate } : null;
}

/* ── Background queue: calibrate after a trip is created or changed ────────── */

const queue = new Map(); // tripId -> { actorId, attempts, due }
const calibrating = new Set(); // trips being written by calibration (ignore our own updates)
let timer = null;
const RETRY_MS = [1500, 4000, 10000]; // a trip created inside a transaction appears once it commits

/** Queue a trip for calibration. Never throws; never delays the caller. */
export function scheduleCalibration(tripId, actorId = null, delayMs = RETRY_MS[0]) {
  if (!tripId || process.env.NODE_ENV === 'test' || calibrating.has(tripId)) return;
  const cur = queue.get(tripId);
  queue.set(tripId, { actorId: actorId ?? cur?.actorId ?? null, attempts: 0, due: Date.now() + delayMs });
  arm();
}

function arm() {
  if (timer || !queue.size) return;
  const next = Math.min(...[...queue.values()].map((q) => q.due));
  timer = setTimeout(drain, Math.max(0, next - Date.now()));
  timer.unref?.();
}

async function drain() {
  timer = null;
  const now = Date.now();
  for (const [tripId, job] of [...queue.entries()].filter(([, j]) => j.due <= now)) {
    queue.delete(tripId);
    calibrating.add(tripId);
    try {
      const done = await calibrateTrip(tripId, { actorId: job.actorId });
      // Not visible yet (still committing) — try again a little later; a rolled-back trip never appears.
      if (!done && job.attempts + 1 < RETRY_MS.length) queue.set(tripId, { ...job, attempts: job.attempts + 1, due: Date.now() + RETRY_MS[job.attempts + 1] });
    } catch (err) {
      logger.warn({ err: err.message, tripId }, 'Trip cost calibration failed');
    } finally {
      calibrating.delete(tripId);
    }
  }
  arm();
}

// Trip fields that change what a trip should cost or earn.
export const COST_FIELDS = ['routeId', 'standardDistanceKm', 'vehicleId', 'clientId', 'complianceOperation', 'expectedRevenue', 'actualRevenue', 'rate', 'billableQuantity', 'loadedTonnes', 'cargoWeight', 'mileageAllowance', 'returnMileageAllowance', 'expectedDeparture', 'expectedArrival'];

/** Does this Prisma call change a trip's cost? Returns the trip ids to recalibrate. */
export function tripsToCalibrate(params, result) {
  const { model, action, args = {} } = params;
  if (model === 'Trip' && action === 'create') return [result?.id];
  if (model === 'Trip' && action === 'update') {
    const keys = Object.keys(args.data || {});
    return keys.some((k) => COST_FIELDS.includes(k)) ? [result?.id || args.where?.id] : [];
  }
  if (model === 'TripSubRoute' && action === 'create') return [result?.tripId || args.data?.tripId];
  // Manual lines in the trip plan change the estimate (calibrated lines are written by us).
  if (model === 'TripPlannedCharge' && action === 'createMany') {
    const rows = Array.isArray(args.data) ? args.data : [args.data];
    return [...new Set(rows.filter((r) => !r?.source || r.source === 'MANUAL').map((r) => r?.tripId))];
  }
  return [];
}

/**
 * Calibrate every trip as it is created, however it was created (dispatch,
 * cargo allocation, booking, sheet import…), and again when its route,
 * distance, truck, client, revenue, tonnage, sub-route or manual charges change.
 */
export function installTripCalibration(client = prisma) {
  if (typeof client?.$use !== 'function' || client.__tripCalibration) return false;
  client.__tripCalibration = true;
  client.$use(async (params, next) => {
    const result = await next(params);
    try {
      for (const id of tripsToCalibrate(params, result)) {
        if (id) scheduleCalibration(id, params.model === 'Trip' && params.action === 'create' ? result?.createdById : null);
      }
    } catch { /* calibration must never affect the write itself */ }
    return result;
  });
  return true;
}

/** Safety net: calibrate open trips that have no estimate yet. */
export async function calibrateMissing({ companyWhere = {}, limit = 200 } = {}) {
  const trips = await prisma.trip.findMany({
    where: { ...companyWhere, deletedAt: null, status: { notIn: ['CANCELLED', 'DECLINED'] }, createdAt: { gte: new Date(Date.now() - 60 * 864e5) } },
    select: { id: true },
    orderBy: { createdAt: 'desc' },
    take: 2000,
  });
  const have = new Set((await prisma.tripCostEstimate.findMany({ where: { tripId: { in: trips.map((t) => t.id) } }, select: { tripId: true } }).catch(() => [])).map((e) => e.tripId));
  let done = 0;
  for (const t of trips) {
    if (have.has(t.id)) continue;
    if (done >= limit) break;
    try { await calibrateTrip(t.id); done += 1; } catch (err) { logger.warn({ err: err.message, tripId: t.id }, 'Trip cost calibration failed'); }
  }
  return done;
}

/* ── The baseline: the plan frozen when the truck leaves ─────────────────── */

/**
 * Freeze the trip's plan as its baseline the first time it leaves: expected
 * revenue, costs and profit as they stood then. Calibration keeps refining the
 * live estimate; the baseline never moves, so actual results are compared with
 * what was planned at departure. Never throws.
 */
export async function freezeBaseline(tripId, { actorId = null } = {}) {
  try {
    const existing = await prisma.tripCostEstimate.findUnique({ where: { tripId }, select: { baseline: true } });
    if (existing?.baseline) return existing;
    // Worked out afresh as the truck leaves (rate, tonnes and plan as they stand now).
    const est = (await calibrateTrip(tripId, { actorId }))?.estimate || await prisma.tripCostEstimate.findUnique({ where: { tripId } });
    if (!est || est.baseline) return est;
    const n = (v) => (v == null ? null : Number(v));
    const baseline = {
      currency: est.currency, revenue: n(est.revenue), revenueSource: est.revenueSource, totalCost: n(est.totalCost),
      fuelCost: n(est.fuelCost), fuelLitres: n(est.fuelLitres), driverCost: n(est.driverCost), chargesCost: n(est.chargesCost), contingencyCost: n(est.contingencyCost),
      contribution: n(est.contribution), marginPct: n(est.marginPct), distanceKm: n(est.distanceKm), version: est.version,
    };
    // The expected revenue in the rate's own currency too, so it is kept even without an exchange rate.
    const trip = await prisma.trip.findUnique({ where: { id: tripId }, select: { expectedRevenue: true, currency: true, rate: true, rateBasis: true, rateMinimum: true } });
    if (trip?.expectedRevenue != null) baseline.expectedRevenue = { amount: Number(trip.expectedRevenue), currency: trip.currency, rate: n(trip.rate), rateBasis: trip.rateBasis, minimum: n(trip.rateMinimum) };
    return await prisma.tripCostEstimate.update({ where: { tripId }, data: { baseline, baselineAt: new Date() } });
  } catch (err) {
    logger.warn({ err: err.message, tripId }, 'Trip baseline not frozen');
    return null;
  }
}
