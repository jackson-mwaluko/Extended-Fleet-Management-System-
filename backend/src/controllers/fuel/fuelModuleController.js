/*
 * /api/fleet/fuel-module — the Fuel module: overview, fuel prep, loaded-no-fuel,
 * on-route refuels, stations, prices, efficiency, loss & recovery, settings.
 * Fuel requests, issues, cards, vouchers, statements and depots keep their
 * existing endpoints (/fleet/fuel/*, /finance/fuel/*); the module's page uses them.
 */
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { canAccessFleetCompany, hasFleetPermission } from '../../utils/fleetAccess.js';
import { canAccessCompany } from '../../utils/companyScope.js';
import { buildListWorkbook, sendWorkbook } from '../../utils/exporter.js';
import { COSTING_VIEW_ROLES } from '../../services/finance/constants.js';
import { coordinatorTruckIds } from '../../services/fleet/coordinatorTrucks.js';
import { resolveDriverProfileId } from '../../services/fleet/dailyUpdate.service.js';
import { issueFuel } from '../../services/finance/fuelDepot.service.js';
import { D, round2 } from '../../services/finance/money.js';
import {
  CLOSED_LOSS_STATUSES, FUEL_KINDS, LOSS_ACTIONS, PREP_METHODS, PREP_METHOD_TO_PAYMENT, PRICE_SOURCES,
} from '../../services/fuel/constants.js';
import { getFuelOperationalSettings, getFuelSettings, saveFuelSettings } from '../../services/fuel/settings.service.js';
import { currentPrices, getPrice, priceChangePct } from '../../services/fuel/price.service.js';
import {
  agreedPricesOf, contractFileOf, contractFileView, contractFilesOf, creditPositions, saveAgreedPrices, setContractFile, stationData, withCredit,
} from '../../services/fuel/station.service.js';
import { checkStation, contractMilestones } from '../../services/fuel/stationAlerts.service.js';
import {
  cleanPriceMode, contractLengthDays, longerThanMonth, pricingOf, priceStatuses, setPricing,
} from '../../services/fuel/monthlyPrice.service.js';
import { deleteFile, readPrivateFile, storePrivateFile } from '../../services/storage.service.js';
import multer from 'multer';
import {
  loadedNoFuelBoard, onRouteBoard, overview as overviewData, prepBoard,
} from '../../services/fuel/boards.service.js';
import { efficiency as efficiencyData } from '../../services/fuel/efficiency.service.js';
import { dashboard as dashboardData } from '../../services/fuel/dashboard.service.js';
import { insights as insightsData } from '../../services/fuel/insights.service.js';
import {
  applyLossAction, detectForTrip, detectRecent, hrSchedule, openManualCase, recordRecovery,
} from '../../services/fuel/loss.service.js';
import { linkIssue, recordFuelIssue } from '../../services/fuel/issue.service.js';
import { listRoutePlans, saveRoutePlan } from '../../services/fuel/routePlan.service.js';
import { routeFuelAdvice } from '../../services/fuel/fuelAdvice.service.js';
import { companyRatesToTzs } from '../../utils/displayCurrency.js';

/* ── Access ───────────────────────────────────────────────────────────────── */

export const FUEL_KEYS = [
  'fleet.fuel.view', 'fleet.fuel.request', 'fleet.fuel.allocate', 'fleet.fuel.approve', 'fleet.fuel.issue', 'fleet.fuel.reconcile',
  'fleet.fuel.prep', 'fleet.fuel.station.manage', 'fleet.fuel.price.manage', 'fleet.fuel.loss.open', 'fleet.fuel.loss.decide',
  'fleet.fuel.loss.approve', 'fleet.fuel.loss.explain', 'fleet.fuel.recovery.manage', 'fleet.fuel.settings', 'fleet.fuel.route.manage',
];
// Company-wide fuel boards: everyone who runs fuel, not drivers who only request.
export const OPS_KEYS = FUEL_KEYS.filter((k) => !['fleet.fuel.request', 'fleet.fuel.loss.explain', 'fleet.fuel.recovery.manage'].includes(k));
export const LOSS_KEYS = ['fleet.fuel.view', 'fleet.fuel.loss.open', 'fleet.fuel.loss.decide', 'fleet.fuel.loss.approve', 'fleet.fuel.recovery.manage', 'fleet.fuel.loss.explain'];

const isFinance = (user) => COSTING_VIEW_ROLES.includes(user?.role);

async function hasAny(req, keys) {
  for (const k of keys) {
    // eslint-disable-next-line no-await-in-loop
    if (await hasFleetPermission(req.user, k, req.actingCompanyId || null)) return true;
  }
  return false;
}

/** Route guard: any of the fleet keys, or (when `finance`) a finance costing role. */
export const allow = (keys, { finance = false } = {}) => async (req, _res, next) => {
  try {
    if (finance && isFinance(req.user)) return next();
    if (await hasAny(req, keys)) return next();
    throw ApiError.forbidden('Your access does not include this part of the Fuel module');
  } catch (e) { return next(e); }
};

/** The one company a request works on, checked against the user's access. */
async function companyOf(req) {
  const companyId = req.query?.companyId || req.body?.companyId || req.actingCompanyId || req.user?.companyId || null;
  if (!companyId) throw ApiError.badRequest('Choose a company in the top bar');
  const ok = (await canAccessFleetCompany(req.user, companyId)) || (isFinance(req.user) && await canAccessCompany(req.user, companyId));
  if (!ok) throw ApiError.forbidden('No access to this company');
  return companyId;
}

/** A coordinator sees only the trucks they answer for. */
async function onlyOwnTrucks(req, rows) {
  const own = await coordinatorTruckIds(req.user);
  if (!own) return rows;
  const set = new Set(own);
  return rows.filter((r) => set.has(r.vehicleId));
}

/** Which parts of the module this user can use; the page builds its tabs from this. */
export const myAccess = asyncHandler(async (req, res) => {
  const perms = {};
  for (const k of FUEL_KEYS) {
    // eslint-disable-next-line no-await-in-loop
    perms[k] = await hasFleetPermission(req.user, k, req.actingCompanyId || null);
  }
  res.json({ success: true, data: { permissions: perms, finance: isFinance(req.user), role: req.user.role } });
});

/* ── Overview and boards ──────────────────────────────────────────────────── */

/** The Overview tab's dashboard: month figures, trend, fuel by route, latest requests. */
export const dashboard = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  const currency = req.query.currency ? String(req.query.currency).toUpperCase().slice(0, 3) : undefined;
  res.json({ success: true, data: await dashboardData(companyId, { days: req.query.days, currency }) });
});

/** The Fuel Dashboard for a date range: figures, trend, budget, stations, alerts, trucks, drivers, latest fills. */
export const insights = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  res.json({ success: true, data: await insightsData(companyId, { from: req.query.from, to: req.query.to, granularity: req.query.granularity, currency: req.query.currency ? String(req.query.currency).toUpperCase().slice(0, 3) : undefined }) });
});

export const overview = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  res.json({ success: true, data: await overviewData(companyId, { from: req.query.from, to: req.query.to }) });
});

export const prep = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  const board = await prepBoard(companyId);
  res.json({ success: true, data: { ...board, rows: await onlyOwnTrucks(req, board.rows) } });
});

export const loadedNoFuel = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  const board = await loadedNoFuelBoard(companyId);
  res.json({ success: true, data: { ...board, noFuel: await onlyOwnTrucks(req, board.noFuel), stale: await onlyOwnTrucks(req, board.stale) } });
});

export const onRoute = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  const board = await onRouteBoard(companyId);
  res.json({ success: true, data: { ...board, rows: await onlyOwnTrucks(req, board.rows) } });
});

/* ── Fuel prep ────────────────────────────────────────────────────────────── */

export const createPrep = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  const b = req.body || {};
  const method = String(b.method || '').toUpperCase();
  if (!PREP_METHODS.includes(method)) throw ApiError.badRequest(`Method must be one of ${PREP_METHODS.join(', ')}`);
  if (!b.tripId && !b.bookingId) throw ApiError.badRequest('Choose the trip or booking');
  let vehicleId = b.vehicleId || null; let driverId = b.driverId || null;
  if (b.tripId) {
    const trip = await prisma.trip.findFirst({ where: { id: b.tripId, companyId, deletedAt: null }, select: { vehicleId: true, driverId: true } });
    if (!trip) throw ApiError.badRequest('Trip not found in this company');
    vehicleId = trip.vehicleId; driverId = trip.driverId;
  } else {
    const booking = await prisma.truckBooking.findFirst({ where: { id: b.bookingId, companyId }, select: { vehicleId: true, driverId: true } });
    if (!booking) throw ApiError.badRequest('Booking not found in this company');
    vehicleId = booking.vehicleId; driverId = booking.driverId;
  }
  if (!vehicleId) throw ApiError.badRequest('The trip has no truck yet');
  const own = await coordinatorTruckIds(req.user);
  if (own && !own.includes(vehicleId)) throw ApiError.forbidden('You can prepare fuel only for your own trucks');
  const litres = Number(b.litresToIssue);
  if (!(litres > 0)) throw ApiError.badRequest('Enter the litres to issue');
  const vehicle = await prisma.vehicle.findUnique({ where: { id: vehicleId }, select: { tankCapacity: true, registrationNumber: true } });
  const tank = Number(b.tankLitres || 0);
  if (Number(vehicle?.tankCapacity) > 0 && litres + tank > Number(vehicle.tankCapacity)) throw ApiError.badRequest(`${vehicle.registrationNumber} holds ${Number(vehicle.tankCapacity)} L: ${litres} L on top of ${tank} L will not fit`);
  if (method === 'DEPOT') {
    if (!b.depotId) throw ApiError.badRequest('Choose the depot');
    const depot = await prisma.fuelDepot.findFirst({ where: { id: b.depotId, companyId, isActive: true } });
    if (!depot) throw ApiError.badRequest('Depot not found');
    const reserved = await prisma.fuelPrep.aggregate({ where: { depotId: depot.id, status: 'PREPARED' }, _sum: { litresToIssue: true } });
    const free = Number(depot.balanceL) - Number(reserved._sum.litresToIssue || 0);
    if (litres > free) throw ApiError.badRequest(`Only ${round2(Math.max(0, free))} L of ${depot.name} is not already prepared for other trucks`);
  }
  if (['CREDIT_STATION', 'CASH'].includes(method) && !b.stationId) throw ApiError.badRequest('Choose the station');
  let station = null;
  if (b.stationId) {
    station = await prisma.fuelStation.findFirst({ where: { id: b.stationId, companyId, isActive: true } });
    if (!station) throw ApiError.badRequest('Station not found');
    if (method === 'CREDIT_STATION' && !station.paymentTerms.includes('CREDIT')) throw ApiError.badRequest(`${station.name} does not give credit`);
  }
  const price = b.pricePerLitre ? { pricePerLitre: Number(b.pricePerLitre), currency: b.currency || station?.currency || 'TZS' }
    : await getPrice(companyId, { stationId: b.stationId, depotId: b.depotId });
  if (method === 'CREDIT_STATION' && station?.creditLimit != null) {
    const pos = (await creditPositions(companyId, [station.id])).get(station.id);
    const cost = price ? litres * price.pricePerLitre : 0;
    if ((pos?.used || 0) + cost > Number(station.creditLimit)) throw ApiError.badRequest(`${station.name} credit limit would be exceeded`);
  }
  const existing = await prisma.fuelPrep.findFirst({ where: { companyId, status: 'PREPARED', ...(b.tripId ? { tripId: b.tripId } : { bookingId: b.bookingId }) } });
  if (existing) throw ApiError.conflict('Fuel is already prepared for this truck; cancel that first');
  const row = await prisma.fuelPrep.create({ data: {
    companyId, tripId: b.tripId || null, bookingId: b.tripId ? null : b.bookingId, vehicleId, driverId,
    plannedLitres: Number(b.plannedLitres || litres), tankLitres: b.tankLitres != null && b.tankLitres !== '' ? tank : null, litresToIssue: litres,
    planBasis: b.planBasis || null, method, stationId: b.stationId || null, depotId: b.depotId || null, voucherId: b.voucherId || null, fuelCardId: b.fuelCardId || null,
    pricePerLitre: price?.pricePerLitre ?? null, estimatedCost: price ? round2(D(litres).mul(D(price.pricePerLitre))) : null, currency: price?.currency || 'TZS',
    status: 'PREPARED', note: b.note ? String(b.note).slice(0, 500) : null, preparedById: req.user.id,
  } });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'FuelPrep', entityId: row.id, metadata: { tripId: row.tripId, bookingId: row.bookingId, litres, method }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

async function loadPrep(req) {
  const row = await prisma.fuelPrep.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Prepared fuel not found');
  if (!(await canAccessFleetCompany(req.user, row.companyId))) throw ApiError.notFound('Prepared fuel not found');
  const own = await coordinatorTruckIds(req.user);
  if (own && !own.includes(row.vehicleId)) throw ApiError.forbidden('Not one of your trucks');
  return row;
}

export const cancelPrep = asyncHandler(async (req, res) => {
  const row = await loadPrep(req);
  const reason = String(req.body?.reason || '').trim();
  if (!reason) throw ApiError.badRequest('Give the reason');
  const done = await prisma.fuelPrep.updateMany({ where: { id: row.id, status: 'PREPARED' }, data: { status: 'CANCELLED', cancelReason: reason.slice(0, 500) } });
  if (!done.count) throw ApiError.conflict('This fuel is no longer prepared');
  res.json({ success: true, data: { id: row.id, status: 'CANCELLED' } });
});

/** Fill the truck with the prepared fuel: a depot issue, or a fill at the station / by voucher / card. */
export const issuePrep = asyncHandler(async (req, res) => {
  const row = await loadPrep(req);
  if (row.status !== 'PREPARED') throw ApiError.conflict(`This fuel is ${row.status.toLowerCase()}`);
  if (!row.tripId) throw ApiError.badRequest('Fuel is issued to a trip: allocate the booked truck to a trip first');
  const b = req.body || {};
  const litres = Number(b.litres || row.litresToIssue);
  let txn;
  if (row.method === 'DEPOT') {
    const out = await issueFuel({ companyId: row.companyId, depotId: row.depotId, litres, vehicleId: row.vehicleId, tripId: row.tripId, odometer: b.odometer ? Number(b.odometer) : null, reference: b.reference || null, note: b.note || 'Fuel prep', userId: req.user.id });
    txn = out.transaction;
    await linkIssue(txn, { prepId: row.id });
  } else {
    txn = await recordFuelIssue({
      companyId: row.companyId,
      user: req.user,
      input: {
        tripId: row.tripId, vehicleId: row.vehicleId, driverId: row.driverId, litres, pricePerLitre: b.pricePerLitre ?? row.pricePerLitre, currency: b.currency || row.currency,
        stationId: row.stationId, paymentMethod: PREP_METHOD_TO_PAYMENT[row.method], fuelCardId: row.fuelCardId, voucherNumber: b.voucherNumber || null,
        receiptKey: b.receiptKey || null, odometer: b.odometer ?? null, tankLevelBefore: b.tankLevelBefore, tankLevelAfter: b.tankLevelAfter, filledAt: b.filledAt, prepId: row.id,
      },
    });
  }
  await logActivity({ userId: req.user.id, action: 'ISSUE', entity: 'FuelPrep', entityId: row.id, metadata: { transactionId: txn.id, litres }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: { prepId: row.id, transaction: txn } });
});

/* ── Stations ─────────────────────────────────────────────────────────────── */

export const listStations = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  const settings = await getFuelOperationalSettings(companyId);
  const where = { companyId, ...(req.query.active === 'false' ? {} : { isActive: true }) };
  const stations = await prisma.fuelStation.findMany({ where, orderBy: { name: 'asc' } });
  const ids = stations.map((s) => s.id);
  const [credit, prices, routes, agreed, files] = await Promise.all([
    creditPositions(companyId, ids),
    currentPrices(companyId),
    prisma.routeRefuelPoint.findMany({ where: { companyId, stationId: { in: stations.map((s) => s.id) }, isActive: true }, select: { stationId: true, route: { select: { id: true, name: true } } } }),
    agreedPricesOf(companyId, ids),
    contractFilesOf(ids),
  ]);
  const [modes, priceStates] = await Promise.all([pricingOf(ids), priceStatuses(companyId, stations)]);
  const priceBy = new Map(prices.filter((p) => p.stationId).map((p) => [p.stationId, p]));
  const routesBy = new Map();
  for (const r of routes) routesBy.set(r.stationId, [...(routesBy.get(r.stationId) || []), r.route]);
  res.json({
    success: true,
    data: stations.map((s) => ({
      ...withCredit(s, credit.get(s.id), settings.creditAlertPercent),
      gpsLat: s.gpsLat == null ? null : Number(s.gpsLat), gpsLng: s.gpsLng == null ? null : Number(s.gpsLng),
      currentPrice: priceBy.get(s.id) || null,
      agreedPrices: agreed.get(s.id) || {},
      contractFile: contractFileView(files.get(s.id)),
      ...pricingView(s, modes, priceStates),
      routes: [...new Map((routesBy.get(s.id) || []).map((r) => [r.id, r])).values()],
    })),
  });
});

export const getStation = asyncHandler(async (req, res) => {
  const s = await prisma.fuelStation.findUnique({ where: { id: req.params.id }, include: { prices: { orderBy: { effectiveFrom: 'desc' }, take: 50 } } });
  if (!s || !(await canAccessFleetCompany(req.user, s.companyId) || (isFinance(req.user) && await canAccessCompany(req.user, s.companyId)))) throw ApiError.notFound('Station not found');
  const settings = await getFuelOperationalSettings(s.companyId);
  const [credit, fills, agreed, file] = await Promise.all([
    creditPositions(s.companyId, [s.id]),
    prisma.fuelTransaction.findMany({ where: { stationId: s.id }, orderBy: { filledAt: 'desc' }, take: 100, select: { id: true, tripId: true, vehicleId: true, litres: true, pricePerLitre: true, totalAmount: true, currency: true, paymentMethod: true, filledAt: true, reconciled: true } }),
    agreedPricesOf(s.companyId, [s.id]),
    contractFileOf(s.id),
  ]);
  const [modes, priceStates] = await Promise.all([pricingOf([s.id]), priceStatuses(s.companyId, [s])]);
  res.json({ success: true, data: { ...withCredit(s, credit.get(s.id), settings.creditAlertPercent), fills, agreedPrices: agreed.get(s.id) || {}, contractFile: contractFileView(file), ...pricingView(s, modes, priceStates) } });
});

export const saveStation = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  const editing = req.params.id ? await prisma.fuelStation.findFirst({ where: { id: req.params.id, companyId } }) : null;
  if (req.params.id && !editing) throw ApiError.notFound('Station not found');
  const data = stationData(req.body || {}, { partial: !!editing });
  if (editing && data.paymentTerms?.includes('CREDIT') && data.creditLimit === undefined && editing.creditLimit == null) throw ApiError.badRequest('A credit station needs a credit limit');
  if (data.name) {
    const clash = await prisma.fuelStation.findFirst({ where: { companyId, name: { equals: data.name, mode: 'insensitive' }, ...(editing ? { id: { not: editing.id } } : {}) }, select: { id: true } });
    if (clash) throw ApiError.conflict(`A station called ${data.name} already exists`);
  }
  const dates = { contractStart: data.contractStart !== undefined ? data.contractStart : editing?.contractStart, contractEnd: data.contractEnd !== undefined ? data.contractEnd : editing?.contractEnd };
  const priceMode = req.body?.priceMode !== undefined || !editing ? cleanPriceMode(req.body?.priceMode, dates) : null;
  const row = editing
    ? await prisma.fuelStation.update({ where: { id: editing.id }, data: { ...data, updatedById: req.user.id } })
    : await prisma.fuelStation.create({ data: { ...data, companyId, createdById: req.user.id } });
  // Fixed or monthly price: only a contract longer than a month can change monthly.
  if (priceMode) await setPricing(row.id, priceMode, req.user.id);
  else if ((await pricingOf([row.id])).get(row.id)?.priceMode === 'MONTHLY' && !longerThanMonth(row.contractStart, row.contractEnd)) {
    // The contract was shortened to a month or less: the price is fixed again.
    await setPricing(row.id, 'FIXED', req.user.id);
  }
  const monthlyDue = req.body?.agreedPrices ? ['DUE', 'BLOCKED'].includes((await priceStatuses(companyId, [row])).get(row.id)?.state) : false;
  const pricesAdded = req.body?.agreedPrices ? await saveAgreedPrices(row, req.body.agreedPrices, req.user.id, { always: monthlyDue }) : 0;
  await logActivity({ userId: req.user.id, action: editing ? 'UPDATE' : 'CREATE', entity: 'FuelStation', entityId: row.id, metadata: { name: row.name, pricesAdded }, ipAddress: req.ip });
  // A new contract end date or credit limit may already be inside an alert step.
  if (row.isActive) {
    creditPositions(companyId, [row.id]).then((c) => checkStation(row, { position: c.get(row.id) })).catch(() => null);
  }
  res.status(editing ? 200 : 201).json({ success: true, data: row });
});

/**
 * Stations to pick from when fuel is requested, prepared or issued anywhere in
 * Fleet: payment terms, credit left, agreed and current price per fuel type.
 */
/**
 * GET /fx-rates: Finance's exchange rates (TZS per 1 unit, latest first), so
 * fuel officers can convert a station price into the currency they pay in.
 * The rates only, none of Finance's figures.
 */
export const fxRates = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  const fx = await companyRatesToTzs(companyId);
  const rates = Object.entries(fx?.toTzs || {}).filter(([c]) => c !== 'TZS').map(([currency, tzsPerUnit]) => ({
    currency, tzsPerUnit, effectiveFrom: fx.meta?.[currency]?.effectiveFrom || null,
  })).sort((a, b) => a.currency.localeCompare(b.currency));
  res.json({ success: true, data: { rates } });
});

export const stationOptions = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  const settings = await getFuelOperationalSettings(companyId);
  const stations = await prisma.fuelStation.findMany({ where: { companyId, isActive: true }, orderBy: { name: 'asc' } });
  const ids = stations.map((s) => s.id);
  const [credit, agreed, current, modes, priceStates] = await Promise.all([
    creditPositions(companyId, ids),
    agreedPricesOf(companyId, ids),
    pricingOf(ids),
    priceStatuses(companyId, stations),
    Promise.all(['DIESEL', 'PETROL', 'GAS'].map((fuelType) => currentPrices(companyId, { fuelType }).then((rows) => [fuelType, rows]))),
  ]);
  const currentBy = new Map();
  for (const [fuelType, rows] of current) {
    for (const p of rows.filter((x) => x.stationId)) currentBy.set(`${p.stationId}:${fuelType}`, p);
  }
  // Stations typed on routes (Fleet or the Fuel module) that are not in the list yet,
  // so the fuel team sees them too. Newest price first.
  const typed = await prisma.routeRefuelPoint.findMany({
    where: { companyId, isActive: true, stationId: null, stationName: { not: null } },
    orderBy: { updatedAt: 'desc' },
    select: { stationName: true, locationName: true, region: true, country: true, pricePerLitre: true, currency: true, route: { select: { name: true } } },
  }).catch(() => []);
  const listed = new Set(stations.map((s) => s.name.trim().toLowerCase()));
  const fromRoutes = new Map();
  for (const p of typed) {
    const k = p.stationName.trim().toLowerCase();
    if (!k || listed.has(k)) continue;
    const e = fromRoutes.get(k) || { id: null, fromRoute: true, name: p.stationName.trim(), town: p.locationName, region: p.region, country: p.country, paymentTerms: [], prices: {}, routes: [] };
    if (!e.prices.DIESEL && p.pricePerLitre != null) e.prices.DIESEL = { pricePerLitre: Number(p.pricePerLitre), currency: p.currency || 'TZS', source: 'ROUTE_POINT' };
    if (p.route?.name && !e.routes.includes(p.route.name)) e.routes.push(p.route.name);
    fromRoutes.set(k, e);
  }
  res.json({
    success: true,
    data: [...stations.map((s) => {
      const c = withCredit(s, credit.get(s.id), settings.creditAlertPercent);
      const prices = {};
      for (const k of s.fuelTypes || ['DIESEL']) {
        const a = agreed.get(s.id)?.[k];
        const p = currentBy.get(`${s.id}:${k}`);
        const use = p || a;
        if (use) prices[k] = { pricePerLitre: Number(use.pricePerLitre), currency: use.currency, agreed: a ? a.pricePerLitre : null, source: p?.source || 'CONTRACT' };
      }
      return {
        id: s.id, name: s.name, brand: s.brand, town: s.town, region: s.region, country: s.country,
        paymentTerms: s.paymentTerms, defaultPaymentTerm: s.defaultPaymentTerm, currency: s.currency, fuelTypes: s.fuelTypes,
        accountNumber: s.accountNumber, creditLimit: c.creditLimit, creditUsed: c.creditUsed, creditAvailable: c.creditAvailable,
        creditUsedPct: c.creditUsedPct, creditAlert: c.creditAlert, contractEnd: s.contractEnd, contractExpired: c.contractExpired, prices,
        ...pricingView(s, modes, priceStates),
      };
    }), ...fromRoutes.values()],
  });
});

/** Fixed or monthly price, this month's price status, and the contract alert steps. */
function pricingView(s, modes, priceStates) {
  return {
    priceMode: modes.get(s.id)?.priceMode || 'FIXED',
    priceStatus: priceStates.get(s.id) || null,
    contractAlertDays: s.contractEnd ? contractMilestones(contractLengthDays(s.contractStart, s.contractEnd)) : [],
  };
}

/* ── Signed contract ──────────────────────────────────────────────────────── */

export const uploadContract = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/\.(pdf|png|jpe?g|webp|docx?)$/i.test(file.originalname)) cb(null, true);
    else cb(new ApiError(400, 'The contract must be a PDF, Word file or a photo (PNG, JPG, WEBP).'));
  },
});

async function stationForContract(req) {
  const s = await prisma.fuelStation.findUnique({ where: { id: req.params.id } });
  if (!s || !(await canAccessFleetCompany(req.user, s.companyId) || (isFinance(req.user) && await canAccessCompany(req.user, s.companyId)))) throw ApiError.notFound('Station not found');
  return s;
}

// POST /fleet/fuel-module/stations/:id/contract (field "file")
export const setContract = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('Choose the signed contract to upload.');
  const s = await stationForContract(req);
  const stored = await storePrivateFile({ bucket: 'fuel-contract', buffer: req.file.buffer, originalName: req.file.originalname, mimeType: req.file.mimetype });
  const before = await contractFileOf(s.id);
  const file = await setContractFile(s.id, { key: stored.key, fileName: req.file.originalname.slice(0, 200), mimeType: req.file.mimetype, sizeBytes: req.file.size, uploadedAt: new Date().toISOString(), uploadedById: req.user.id });
  if (before?.key && before.key !== stored.key) await deleteFile(before.key).catch(() => null);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'FuelStation', entityId: s.id, metadata: { contractFile: file.fileName }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: contractFileView(file) });
});

// GET /fleet/fuel-module/stations/:id/contract — streams the private file.
export const getContract = asyncHandler(async (req, res) => {
  const s = await stationForContract(req);
  const file = await contractFileOf(s.id);
  if (!file?.key) throw ApiError.notFound('No signed contract uploaded');
  const buffer = await readPrivateFile(file.key);
  if (!buffer) throw ApiError.notFound('The stored file could not be found');
  const safe = String(file.fileName || 'contract').replace(/[^\w.\- ]+/g, '_');
  res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${safe}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(buffer);
});

export const deleteContract = asyncHandler(async (req, res) => {
  const s = await stationForContract(req);
  const file = await contractFileOf(s.id);
  await setContractFile(s.id, null);
  if (file?.key) await deleteFile(file.key).catch(() => null);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'FuelStation', entityId: s.id, metadata: { contractFile: null }, ipAddress: req.ip });
  res.json({ success: true });
});

/* ── Route fuel plans ─────────────────────────────────────────────────────── */

export const listRoutes = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  res.json({ success: true, data: await listRoutePlans(companyId) });
});

export const saveRoute = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  const out = await saveRoutePlan(companyId, req.params.id, req.body || {}, req.user.id);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'RouteFuelPlan', entityId: req.params.id, metadata: { plannedFuelLitres: out.plan?.plannedFuelLitres, points: out.plan?.refuelPoints?.length, updatedTrips: out.updatedTrips }, ipAddress: req.ip });
  res.json({ success: true, data: out.plan, updatedTrips: out.updatedTrips });
});

/* ── Prices ───────────────────────────────────────────────────────────────── */

export const listPrices = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  const fuelType = FUEL_KINDS.includes(String(req.query.fuelType || '').toUpperCase()) ? String(req.query.fuelType).toUpperCase() : 'DIESEL';
  const [current, history, stations, depots] = await Promise.all([
    currentPrices(companyId, { fuelType }),
    prisma.fuelPrice.findMany({ where: { companyId, fuelType, ...(req.query.stationId ? { stationId: req.query.stationId } : {}) }, orderBy: { effectiveFrom: 'desc' }, take: 300 }),
    prisma.fuelStation.findMany({ where: { companyId }, select: { id: true, name: true, region: true, country: true } }),
    prisma.fuelDepot.findMany({ where: { companyId }, select: { id: true, name: true, avgCost: true, currency: true } }),
  ]);
  const st = new Map(stations.map((s) => [s.id, s]));
  const dp = new Map(depots.map((d) => [d.id, d]));
  const label = (p) => (p.stationId ? st.get(p.stationId)?.name : p.depotId ? dp.get(p.depotId)?.name : [p.region, p.country].filter(Boolean).join(', ')) || '—';
  res.json({
    success: true,
    data: {
      fuelType,
      current: current.map((p) => ({ ...p, place: label(p), kind: p.stationId ? 'STATION' : p.depotId ? 'DEPOT' : 'REGION' })).sort((a, b) => a.place.localeCompare(b.place)),
      history: history.map((p) => ({ ...p, pricePerLitre: Number(p.pricePerLitre), place: label(p) })),
      depots: depots.map((d) => ({ id: d.id, name: d.name, avgCost: Number(d.avgCost), currency: d.currency })),
    },
  });
});

export const addPrice = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  const b = req.body || {};
  const price = Number(b.pricePerLitre);
  if (!(price > 0)) throw ApiError.badRequest('Enter the price per litre');
  if (!b.stationId && !b.depotId && !b.region && !b.country) throw ApiError.badRequest('Say where the price applies: a station, a depot, a region or a country');
  const fuelType = String(b.fuelType || 'DIESEL').toUpperCase();
  if (!FUEL_KINDS.includes(fuelType)) throw ApiError.badRequest('Unknown fuel type');
  const source = String(b.source || 'MANUAL').toUpperCase();
  if (!PRICE_SOURCES.includes(source)) throw ApiError.badRequest('Unknown price source');
  let station = null;
  if (b.stationId) {
    station = await prisma.fuelStation.findFirst({ where: { id: b.stationId, companyId } });
    if (!station) throw ApiError.badRequest('Station not found');
  }
  if (b.depotId && !(await prisma.fuelDepot.findFirst({ where: { id: b.depotId, companyId }, select: { id: true } }))) throw ApiError.badRequest('Depot not found');
  const effectiveFrom = b.effectiveFrom ? new Date(b.effectiveFrom) : new Date();
  if (Number.isNaN(effectiveFrom.getTime())) throw ApiError.badRequest('Invalid date');
  const before = await getPrice(companyId, { stationId: b.stationId, depotId: b.depotId, region: b.region, country: b.country, fuelType, date: effectiveFrom });
  const row = await prisma.fuelPrice.create({ data: {
    companyId, stationId: b.stationId || null, depotId: b.depotId || null, region: b.stationId ? station.region : (b.region || null), country: b.stationId ? station.country : (b.country || null),
    fuelType, pricePerLitre: price, currency: String(b.currency || station?.currency || 'TZS').toUpperCase(), effectiveFrom, source, note: b.note ? String(b.note).slice(0, 300) : null, enteredById: req.user.id,
  } });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'FuelPrice', entityId: row.id, metadata: { price, stationId: row.stationId, region: row.region }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: { ...row, previousPrice: before?.pricePerLitre ?? null, changePct: before ? priceChangePct(before.pricePerLitre, price) : null } });
});

/* ── Efficiency ───────────────────────────────────────────────────────────── */

export const efficiency = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  const groupBy = ['vehicle', 'driver', 'route'].includes(req.query.groupBy) ? req.query.groupBy : 'vehicle';
  res.json({ success: true, data: await efficiencyData(companyId, { from: req.query.from, to: req.query.to, groupBy }) });
});

/* ── Loss & recovery ──────────────────────────────────────────────────────── */

/** A driver who only explains sees their own cases; everyone else sees the company's. */
async function lossScope(req) {
  if (await hasAny(req, LOSS_KEYS.filter((k) => k !== 'fleet.fuel.loss.explain'))) return null;
  const driverId = await resolveDriverProfileId(req.user.id);
  return driverId || '__none__';
}

export const listLoss = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  const ownDriver = await lossScope(req);
  const where = { companyId };
  if (ownDriver) where.driverId = ownDriver;
  if (req.query.status === 'OPEN') where.status = { notIn: CLOSED_LOSS_STATUSES };
  else if (req.query.status) where.status = String(req.query.status).toUpperCase();
  if (req.query.driverId && !ownDriver) where.driverId = req.query.driverId;
  if (req.query.vehicleId) where.vehicleId = req.query.vehicleId;
  if (req.query.routeId) where.routeId = req.query.routeId;
  if (req.query.q) {
    const q = String(req.query.q).trim();
    where.OR = [{ number: { contains: q, mode: 'insensitive' } }, { tripNumber: { contains: q, mode: 'insensitive' } }, { horseReg: { contains: q, mode: 'insensitive' } }, { driverName: { contains: q, mode: 'insensitive' } }];
  }
  const rows = await prisma.fuelLossCase.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500 });
  const counts = await prisma.fuelLossCase.groupBy({ by: ['status'], where: { companyId, ...(ownDriver ? { driverId: ownDriver } : {}) }, _count: { _all: true }, _sum: { excessAmount: true, balance: true } });
  res.json({ success: true, data: { rows, counts: counts.map((c) => ({ status: c.status, count: c._count._all, amount: round2(c._sum.excessAmount || 0), balance: round2(c._sum.balance || 0) })) } });
});

async function loadCase(req) {
  const c = await prisma.fuelLossCase.findUnique({ where: { id: req.params.id }, include: { transactions: { orderBy: { filledAt: 'asc' } }, recoveries: { orderBy: { createdAt: 'asc' } }, events: { orderBy: { createdAt: 'asc' } } } });
  if (!c || !(await canAccessFleetCompany(req.user, c.companyId))) throw ApiError.notFound('Fuel loss case not found');
  const ownDriver = await lossScope(req);
  if (ownDriver && c.driverId !== ownDriver) throw ApiError.notFound('Fuel loss case not found');
  return { c, ownDriver };
}

/** GET /routes/:id/advice?vehicleId=&startLitres= — litres to buy at each refuel stop for the least cost. */
export const routeAdvice = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  res.json({ success: true, data: await routeFuelAdvice(companyId, req.params.id, { vehicleId: req.query.vehicleId || null, startLitres: req.query.startLitres ?? null }) });
});

export const getLoss = asyncHandler(async (req, res) => {
  const { c } = await loadCase(req);
  const userIds = [...new Set(c.events.map((e) => e.userId).concat(c.recoveries.map((r) => r.recordedById)).filter(Boolean))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true, email: true } }).catch(() => []) : [];
  const who = new Map(users.map((u) => [u.id, `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email]));
  res.json({ success: true, data: { ...c, events: c.events.map((e) => ({ ...e, userName: who.get(e.userId) || null })), recoveries: c.recoveries.map((r) => ({ ...r, recordedByName: who.get(r.recordedById) || null })) } });
});

export const detect = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  if (req.body?.tripId) {
    const trip = await prisma.trip.findFirst({ where: { id: req.body.tripId, companyId }, select: { id: true } });
    if (!trip) throw ApiError.badRequest('Trip not found in this company');
    const out = await detectForTrip(trip.id, { userId: req.user.id, detectedBy: 'MANUAL' });
    return res.json({ success: true, data: out });
  }
  const days = Math.min(180, Math.max(1, Number(req.body?.days || 30)));
  res.json({ success: true, data: await detectRecent(companyId, { days, userId: req.user.id }) });
});

export const openLoss = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  const row = await openManualCase(companyId, req.body || {}, req.user.id);
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'FuelLossCase', entityId: row.id, metadata: { number: row.number }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

export const lossAction = asyncHandler(async (req, res) => {
  const action = String(req.body?.action || '').toUpperCase();
  const rule = LOSS_ACTIONS[action];
  if (!rule) throw ApiError.badRequest('Unknown action');
  if (!(await hasAny(req, [rule.perm]))) throw ApiError.forbidden('Your access does not include this step');
  const { c } = await loadCase(req);
  if (action === 'EXPLAIN') {
    const me = await resolveDriverProfileId(req.user.id);
    if (!me || me !== c.driverId) throw ApiError.forbidden('Only the driver of the trip can explain');
  }
  const out = await applyLossAction(c.id, action, req.body || {}, req.user);
  await logActivity({ userId: req.user.id, action: `FUEL_LOSS_${action}`, entity: 'FuelLossCase', entityId: c.id, metadata: { from: c.status, to: out.status }, ipAddress: req.ip });
  res.json({ success: true, data: out });
});

export const addRecovery = asyncHandler(async (req, res) => {
  const { c } = await loadCase(req);
  const row = await recordRecovery(c.id, req.body || {}, req.user);
  await logActivity({ userId: req.user.id, action: 'FUEL_LOSS_RECOVERY', entity: 'FuelLossCase', entityId: c.id, metadata: { amount: Number(row.amount), period: row.period }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

const thisPeriod = () => new Date().toISOString().slice(0, 7);

export const hrScheduleList = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  res.json({ success: true, data: await hrSchedule(companyId, req.query.period || thisPeriod()) });
});

/* ── Settings ─────────────────────────────────────────────────────────────── */

export const getSettings = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await getFuelSettings(await companyOf(req)) });
});

export const putSettings = asyncHandler(async (req, res) => {
  const companyId = await companyOf(req);
  const out = await saveFuelSettings(companyId, req.body || {}, req.user.id);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'FuelModuleSetting', entityId: companyId, metadata: req.body, ipAddress: req.ip });
  res.json({ success: true, data: out });
});

/* ── Exports ──────────────────────────────────────────────────────────────── */

const d = (v) => (v ? new Date(v).toISOString().slice(0, 10) : '');
const EXPORTS = {
  loss: {
    title: 'Fuel loss cases',
    keys: LOSS_KEYS.filter((k) => k !== 'fleet.fuel.loss.explain'),
    columns: [['Case', 'number', 16], ['Status', 'status', 16], ['Driver', 'driverName', 24], ['Truck', 'horseReg', 12], ['Trip', 'tripNumber', 16], ['Route', 'routeName', 26], ['Trip end', 'tripEnd', 12], ['Km', 'km', 9], ['Issued L', 'issuedLitres', 10], ['Used L', 'usedLitres', 10], ['Expected L', 'expectedLitres', 11], ['Excess L', 'excessLitres', 10], ['Over-ratio', 'overRatio', 10], ['Price/L', 'pricePerLitre', 10], ['Amount', 'excessAmount', 12], ['Currency', 'currency', 8], ['Cause', 'cause', 18], ['Recovered', 'recoveredAmount', 12], ['Balance', 'balance', 12]],
    rows: async (companyId) => (await prisma.fuelLossCase.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: 5000 })).map((c) => ({
      ...c, tripEnd: d(c.tripEnd), km: Number(c.actualKm ?? c.plannedKm ?? 0), issuedLitres: Number(c.issuedLitres), usedLitres: c.usedLitres == null ? '' : Number(c.usedLitres), expectedLitres: c.expectedLitres == null ? '' : Number(c.expectedLitres),
      excessLitres: Number(c.excessLitres), overRatio: c.overRatio == null ? '' : Number(c.overRatio), pricePerLitre: c.pricePerLitre == null ? '' : Number(c.pricePerLitre), excessAmount: Number(c.excessAmount), recoveredAmount: Number(c.recoveredAmount), balance: c.balance == null ? '' : Number(c.balance),
    })),
  },
  hr: {
    title: 'Fuel loss recovery schedule',
    keys: ['fleet.fuel.recovery.manage', 'fleet.fuel.loss.decide'],
    columns: [['Case', 'number', 16], ['Employee ID', 'employeeId', 26], ['Driver', 'driverName', 24], ['Truck', 'horseReg', 12], ['Trip', 'tripNumber', 16], ['Route', 'routeName', 26], ['Excess L', 'excessLitres', 10], ['To recover', 'recoveryAmount', 12], ['Monthly', 'monthlyAmount', 12], ['Balance', 'balance', 12], ['Due this month', 'dueThisMonth', 14], ['Currency', 'currency', 8]],
    rows: async (companyId, q) => hrSchedule(companyId, q.period || thisPeriod()),
  },
  stations: {
    title: 'Fuel stations',
    keys: OPS_KEYS,
    finance: true,
    columns: [['Station', 'name', 28], ['Brand', 'brand', 16], ['Region', 'region', 16], ['Country', 'country', 12], ['Terms', 'terms', 22], ['Default', 'defaultPaymentTerm', 10], ['Credit limit', 'creditLimit', 14], ['Credit used', 'creditUsed', 14], ['Available', 'creditAvailable', 14], ['Credit days', 'creditDays', 10], ['Account', 'accountNumber', 16], ['Contract ends', 'contractEnd', 13], ['Contacts', 'contactText', 40]],
    rows: async (companyId) => {
      const stations = await prisma.fuelStation.findMany({ where: { companyId }, orderBy: { name: 'asc' } });
      const credit = await creditPositions(companyId, stations.map((s) => s.id));
      return stations.map((s) => withCredit(s, credit.get(s.id))).map((s) => ({ ...s, terms: (s.paymentTerms || []).join(', '), contractEnd: d(s.contractEnd), contactText: (s.contacts || []).map((c) => [c.name, c.phone].filter(Boolean).join(' ')).join('; ') }));
    },
  },
  prep: {
    title: 'Fuel to prepare',
    keys: OPS_KEYS,
    columns: [['Kind', 'kind', 9], ['Number', 'number', 16], ['Truck', 'horseReg', 12], ['Driver', 'driverName', 24], ['Route', 'routeName', 28], ['When', 'whenText', 12], ['Planned L', 'plannedLitres', 10], ['In tank L', 'tankLitres', 10], ['Issued L', 'issuedLitres', 10], ['To issue L', 'litresToIssue', 11], ['Station', 'stationText', 24], ['Price/L', 'pricePerLitre', 10], ['Est. cost', 'estimatedCost', 12], ['Fuel status', 'fuelStatus', 12]],
    rows: async (companyId) => (await prepBoard(companyId)).rows.map((r) => ({ ...r, whenText: d(r.when), stationText: r.suggestedStation?.name || '' })),
  },
  'loaded-no-fuel': {
    title: 'Loaded with no fuel',
    keys: OPS_KEYS,
    columns: [['Trip', 'number', 16], ['Status', 'status', 12], ['Truck', 'horseReg', 12], ['Driver', 'driverName', 24], ['Route', 'routeName', 28], ['Loaded', 'loadedText', 12], ['Hours', 'hoursSinceLoaded', 8], ['Level', 'level', 8], ['Last location', 'lastLocation', 24], ['Request', 'pendingRequest', 12]],
    rows: async (companyId) => (await loadedNoFuelBoard(companyId)).noFuel.map((r) => ({ ...r, loadedText: d(r.loadedAt || r.departedAt) })),
  },
  efficiency: {
    title: 'Fuel efficiency',
    keys: OPS_KEYS,
    columns: [['Name', 'label', 26], ['Trips', 'trips', 8], ['Km', 'km', 10], ['Litres', 'litres', 10], ['Expected L', 'expectedLitres', 11], ['L/100km', 'lPer100', 9], ['km/L', 'kmPerL', 8], ['Over-ratio', 'overRatio', 10], ['Excess L', 'excessLitres', 10]],
    rows: async (companyId, q) => (await efficiencyData(companyId, { from: q.from, to: q.to, groupBy: ['vehicle', 'driver', 'route'].includes(q.groupBy) ? q.groupBy : 'vehicle' })).rows,
  },
};

export const exportList = asyncHandler(async (req, res) => {
  const spec = EXPORTS[req.params.kind];
  if (!spec) throw ApiError.notFound('Unknown export');
  if (!((spec.finance && isFinance(req.user)) || await hasAny(req, spec.keys))) throw ApiError.forbidden('Your access does not include this export');
  const companyId = await companyOf(req);
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }).catch(() => null);
  const rows = await spec.rows(companyId, req.query);
  const wb = await buildListWorkbook({ title: spec.title, companyName: company?.name || 'FleetOps', columns: spec.columns.map(([header, key, width]) => ({ header, key, width })), rows });
  return sendWorkbook(res, wb, `${req.params.kind}-${new Date().toISOString().slice(0, 10)}.xlsx`);
});
