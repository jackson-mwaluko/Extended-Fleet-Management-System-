/*
 * Finance → Fuel. Builds on Fleet's fuel requests, transactions and trip fuel
 * points: consumption profiles, the trip fuel requirement and allocation,
 * fuel cost and consumption by truck, and reconciliation of fuel
 * transactions (card / voucher / cash / depot) against receipts.
 */
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { D, monthsBetween, periodOf, rangeFromQuery, round2 } from '../../services/finance/money.js';
import { converterFor } from '../../services/finance/ledger.service.js';
import { tripFuelPlan } from '../../services/finance/fuelPlan.service.js';
import { audit, financeScope, loadOwned, writeCompany } from '../../services/finance/guards.js';
import { driverNames } from '../../services/finance/tripFinance.service.js';
import { gpsKmByTrip } from '../../services/finance/gpsDistance.service.js';

const OPERATIONS = ['LOCAL', 'TRANSIT'];
const LOAD_STATES = ['LOADED', 'EMPTY'];
export const FUEL_PAYMENT_METHODS = ['FUEL_CARD', 'VOUCHER', 'CASH', 'DEPOT', 'ACCOUNT'];

/* ── Profiles ─────────────────────────────────────────────────────────────── */

export const listProfiles = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const rows = await prisma.fuelProfile.findMany({ where: { ...companyWhere, ...(req.query.all === 'true' ? {} : { isActive: true }) }, orderBy: [{ isActive: 'desc' }, { name: 'asc' }] });
  const [vehicles, routes] = await Promise.all([
    prisma.vehicle.findMany({ where: { id: { in: rows.map((r) => r.vehicleId).filter(Boolean) } }, select: { id: true, registrationNumber: true } }),
    prisma.route.findMany({ where: { id: { in: rows.map((r) => r.routeId).filter(Boolean) } }, select: { id: true, name: true } }),
  ]);
  const reg = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const rname = new Map(routes.map((r) => [r.id, r.name]));
  res.json({ success: true, data: rows.map((r) => ({ ...r, vehicle: reg.get(r.vehicleId) || null, route: rname.get(r.routeId) || null })) });
});

function profileData(body) {
  const rate = Number(body.litresPer100Km);
  if (!(rate > 0 && rate < 200)) throw ApiError.badRequest('Consumption must be litres per 100 km, between 0 and 200');
  const reserve = body.reservePct == null || body.reservePct === '' ? 10 : Number(body.reservePct);
  if (!(reserve >= 0 && reserve <= 100)) throw ApiError.badRequest('Reserve must be between 0 and 100%');
  const tank = body.tankCapacityL == null || body.tankCapacityL === '' ? null : Number(body.tankCapacityL);
  if (tank != null && !(tank > 0)) throw ApiError.badRequest('Tank capacity must be positive');
  const opt = (v, list) => { const u = String(v || '').toUpperCase(); return list.includes(u) ? u : null; };
  return {
    name: String(body.name || '').trim() || 'Fuel profile',
    vehicleId: body.vehicleId || null,
    routeId: body.routeId || null,
    operation: opt(body.operation, OPERATIONS),
    loadState: opt(body.loadState, LOAD_STATES),
    fuelType: body.fuelType ? String(body.fuelType).toUpperCase() : null,
    litresPer100Km: rate,
    tankCapacityL: tank,
    reservePct: reserve,
  };
}

export const createProfile = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.body?.companyId);
  const row = await prisma.fuelProfile.create({ data: { companyId, ...profileData(req.body || {}), createdById: req.user.id } });
  await audit(req, 'CREATE', 'FuelProfile', row.id, row);
  res.status(201).json({ success: true, data: row });
});

export const updateProfile = asyncHandler(async (req, res) => {
  const row = await loadOwned(req, 'fuelProfile', req.params.id);
  const data = req.body?.isActive !== undefined && Object.keys(req.body).length === 1 ? { isActive: !!req.body.isActive } : { ...profileData({ ...row, ...req.body }), isActive: req.body?.isActive ?? row.isActive };
  const updated = await prisma.fuelProfile.update({ where: { id: row.id }, data });
  await audit(req, 'UPDATE', 'FuelProfile', row.id, { before: row, after: data });
  res.json({ success: true, data: updated });
});

/* ── Trip fuel plan & allocation ──────────────────────────────────────────── */

async function ownTrip(req) {
  const companyWhere = await financeScope(req);
  const trip = await prisma.trip.findFirst({ where: { ...companyWhere, id: req.params.tripId }, select: { id: true, companyId: true, fuelAllocationLitres: true, number: true } });
  if (!trip) throw ApiError.notFound('Trip not found');
  return trip;
}

export const tripPlan = asyncHandler(async (req, res) => {
  const trip = await ownTrip(req);
  const plan = await tripFuelPlan(trip.id, {
    availableLitres: req.query.availableLitres != null ? Number(req.query.availableLitres) : null,
    loadState: req.query.loadState ? String(req.query.loadState).toUpperCase() : null,
  });
  const { convert, currency } = await converterFor(trip.companyId, req.query.currency);
  const cost = round2(plan.issuedCost.reduce((s, c) => s.plus(D(convert(c.amount, c.currency, c.date) || 0)), D(0)));
  res.json({ success: true, data: { ...plan, issuedCost: cost, currency } });
});

/**
 * Set the trip's fuel allocation (Trip.fuelAllocationLitres, the field Fleet
 * already uses) from the calculated requirement or an explicit figure.
 */
export const applyAllocation = asyncHandler(async (req, res) => {
  const trip = await ownTrip(req);
  let litres = req.body?.litres != null && req.body.litres !== '' ? Number(req.body.litres) : null;
  if (litres == null) {
    const plan = await tripFuelPlan(trip.id, { availableLitres: Number(req.body?.availableLitres || 0), loadState: req.body?.loadState });
    litres = plan.requirement.toAllocate;
    if (litres == null) throw ApiError.badRequest(plan.requirement.reason === 'NO_DISTANCE' ? 'The trip has no distance: set the route distance first' : 'No consumption rate: add a fuel profile or the truck’s km per litre');
  }
  if (!(litres >= 0 && litres < 20000)) throw ApiError.badRequest('Litres must be between 0 and 20,000');
  const updated = await prisma.trip.update({ where: { id: trip.id }, data: { fuelAllocationLitres: litres, updatedById: req.user.id } });
  await audit(req, 'FUEL_ALLOCATE', 'Trip', trip.id, { from: trip.fuelAllocationLitres == null ? null : Number(trip.fuelAllocationLitres), to: litres, availableLitres: req.body?.availableLitres ?? null });
  res.json({ success: true, data: { tripId: trip.id, fuelAllocationLitres: Number(updated.fuelAllocationLitres) } });
});

/* ── Fuel by truck & transactions ─────────────────────────────────────────── */

export const fuelSummary = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const { from, to } = rangeFromQuery(req.query);
  const { convert, currency } = await converterFor(req.actingCompanyId || req.user.companyId, req.query.currency);
  const where = { ...companyWhere, filledAt: { gte: from, lte: to }, ...(req.query.vehicleId ? { vehicleId: String(req.query.vehicleId) } : {}) };
  const txns = await prisma.fuelTransaction.findMany({ where, orderBy: { filledAt: 'desc' }, take: 3000 });
  const vehicleIds = [...new Set(txns.map((t) => t.vehicleId).filter(Boolean))];
  const tripIds = [...new Set(txns.map((t) => t.tripId).filter(Boolean))];
  const [vehicles, trips, odometer, names] = await Promise.all([
    prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true, kmPerLitre: true } }),
    prisma.trip.findMany({ where: { id: { in: tripIds } }, select: { id: true, number: true, standardDistanceKm: true, fuelAllocationLitres: true } }),
    prisma.tripCompliance.findMany({ where: { tripId: { in: tripIds } }, select: { tripId: true, distanceKm: true } }).catch(() => []),
    driverNames(txns.map((t) => t.driverId)),
  ]);
  const reg = new Map(vehicles.map((v) => [v.id, v]));
  const tripBy = new Map(trips.map((t) => [t.id, t]));
  const gps = await gpsKmByTrip(tripIds);
  const kmBy = new Map(tripIds.map((id) => [id, Number(odometer.find((o) => o.tripId === id)?.distanceKm || 0) || gps.get(id) || 0]));
  const byTruck = new Map();
  for (const t of txns) {
    const key = t.vehicleId || 'none';
    const row = byTruck.get(key) || { vehicleId: t.vehicleId, registrationNumber: reg.get(t.vehicleId)?.registrationNumber || 'No truck', litres: 0, cost: 0, transactions: 0, additionalLitres: 0, unreconciled: 0, trips: new Set(), allocated: 0, km: 0 };
    row.litres += Number(t.litres);
    row.cost += convert(t.totalAmount, t.currency, t.filledAt) || 0;
    row.transactions += 1;
    if (t.isAdditional) row.additionalLitres += Number(t.litres);
    if (!t.reconciled) row.unreconciled += 1;
    if (t.tripId && !row.trips.has(t.tripId)) {
      row.trips.add(t.tripId);
      const trip = tripBy.get(t.tripId);
      row.allocated += Number(trip?.fuelAllocationLitres || 0);
      row.km += kmBy.get(t.tripId) || Number(trip?.standardDistanceKm || 0);
    }
    byTruck.set(key, row);
  }
  const trucks = [...byTruck.values()].map((r) => ({
    ...r,
    trips: r.trips.size,
    litres: round2(r.litres),
    cost: round2(r.cost),
    allocated: round2(r.allocated),
    km: round2(r.km),
    varianceLitres: r.allocated ? round2(r.litres - r.allocated) : null,
    litresPer100Km: r.km > 0 ? round2((r.litres / r.km) * 100) : null,
    costPerKm: r.km > 0 ? round2(r.cost / r.km) : null,
    standardLitresPer100Km: reg.get(r.vehicleId)?.kmPerLitre ? round2(100 / Number(reg.get(r.vehicleId).kmPerLitre)) : null,
  })).sort((a, b) => b.cost - a.cost);
  // Day by day (month by month beyond ~2 months) and by how the fuel was paid.
  const span = to.getTime() - from.getTime();
  const daily = span <= 62 * 864e5;
  const bucketOf = (d) => (daily ? new Date(new Date(d).getTime() + 3 * 36e5).toISOString().slice(0, 10) : periodOf(d));
  const buckets = [];
  if (daily) {
    for (let t = new Date(from.getTime() + 3 * 36e5); t <= new Date(to.getTime() + 3 * 36e5); t = new Date(t.getTime() + 864e5)) buckets.push(t.toISOString().slice(0, 10));
  } else buckets.push(...monthsBetween(from, to));
  const seriesBy = new Map(buckets.map((b) => [b, { bucket: b, litres: 0, cost: 0, fills: 0 }]));
  const methodBy = new Map();
  for (const t of txns) {
    const value = convert(t.totalAmount, t.currency, t.filledAt) || 0;
    const b = seriesBy.get(bucketOf(t.filledAt));
    if (b) { b.litres += Number(t.litres); b.cost += value; b.fills += 1; }
    const m = t.paymentMethod || 'UNKNOWN';
    const row = methodBy.get(m) || { method: m, litres: 0, cost: 0, fills: 0 };
    row.litres += Number(t.litres); row.cost += value; row.fills += 1;
    methodBy.set(m, row);
  }
  const series = [...seriesBy.values()].map((x) => ({ ...x, litres: round2(x.litres), cost: round2(x.cost), pricePerLitre: x.litres > 0 ? round2(x.cost / x.litres) : null }));
  const byMethod = [...methodBy.values()].map((x) => ({ ...x, litres: round2(x.litres), cost: round2(x.cost) })).sort((a, b) => b.cost - a.cost);

  // The same length of time just before, for the "vs last period" changes.
  const prevTo = new Date(from.getTime() - 1);
  const prevFrom = new Date(prevTo.getTime() - span);
  const prevTxns = await prisma.fuelTransaction.findMany({ where: { ...where, filledAt: { gte: prevFrom, lte: prevTo } }, select: { litres: true, totalAmount: true, currency: true, reconciled: true, filledAt: true } });
  const prevLitres = round2(prevTxns.reduce((x, t) => x + Number(t.litres), 0));
  const prevCost = round2(prevTxns.reduce((x, t) => x + (convert(t.totalAmount, t.currency, t.filledAt) || 0), 0));
  const previous = { from: prevFrom, to: prevTo, litres: prevLitres, cost: prevCost, transactions: prevTxns.length, pricePerLitre: prevLitres > 0 ? round2(prevCost / prevLitres) : null };

  const totalLitres = round2(trucks.reduce((x, r) => x + r.litres, 0));
  const totalCost = round2(trucks.reduce((x, r) => x + r.cost, 0));
  const kmWithFuel = trucks.reduce((x, r) => x + (r.km || 0), 0);
  const litresOnTrips = trucks.filter((r) => r.km > 0).reduce((x, r) => x + r.litres, 0);

  let list = txns;
  if (req.query.reconciled === 'false') list = list.filter((t) => !t.reconciled);
  if (req.query.reconciled === 'true') list = list.filter((t) => t.reconciled);
  res.json({
    success: true,
    data: {
      currency,
      totals: {
        litres: totalLitres, cost: totalCost, transactions: txns.length, unreconciled: txns.filter((t) => !t.reconciled).length,
        additionalLitres: round2(trucks.reduce((x, r) => x + r.additionalLitres, 0)),
        pricePerLitre: totalLitres > 0 ? round2(totalCost / totalLitres) : null,
        km: round2(kmWithFuel),
        litresPer100Km: kmWithFuel > 0 ? round2((litresOnTrips / kmWithFuel) * 100) : null,
        trucks: trucks.filter((r) => r.vehicleId).length,
      },
      previous,
      series: { granularity: daily ? 'DAY' : 'MONTH', points: series },
      byMethod,
      trucks,
      transactions: list.slice(0, 1000).map((t) => ({
        ...t,
        litres: Number(t.litres), pricePerLitre: Number(t.pricePerLitre), totalAmount: Number(t.totalAmount),
        vehicle: reg.get(t.vehicleId)?.registrationNumber || null, trip: tripBy.get(t.tripId)?.number || null, driver: names.get(t.driverId) || null,
        hasEvidence: !!(t.receiptKey || t.voucherNumber),
      })),
    },
  });
});

/**
 * Reconcile fuel transactions: Finance confirms each matches its receipt,
 * voucher or card statement. A transaction with no receipt or voucher needs a note.
 */
export const reconcileTransactions = asyncHandler(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
  if (!ids.length) throw ApiError.badRequest('Choose at least one fuel transaction');
  const undo = req.body?.reconciled === false;
  const note = String(req.body?.note || '').trim() || null;
  const companyWhere = await financeScope(req);
  const rows = await prisma.fuelTransaction.findMany({ where: { ...companyWhere, id: { in: ids } }, select: { id: true, receiptKey: true, voucherNumber: true } });
  if (!undo && !note) {
    const bare = rows.filter((r) => !r.receiptKey && !r.voucherNumber);
    if (bare.length) throw ApiError.badRequest(`${bare.length} transaction(s) have no receipt or voucher: add a note explaining how they were verified`);
  }
  const result = await prisma.fuelTransaction.updateMany({
    where: { id: { in: rows.map((r) => r.id) } },
    data: undo ? { reconciled: false, reconciledAt: null, reconciledById: null, reconcileNote: note } : { reconciled: true, reconciledAt: new Date(), reconciledById: req.user.id, reconcileNote: note },
  });
  await audit(req, undo ? 'FUEL_UNRECONCILE' : 'FUEL_RECONCILE', 'FuelTransaction', null, { count: result.count, ids: rows.map((r) => r.id), note });
  res.json({ success: true, data: { count: result.count } });
});
