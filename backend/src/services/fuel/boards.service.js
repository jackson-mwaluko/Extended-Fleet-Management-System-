/*
 * Fuel module operations boards: fuel to prepare for booked/allocated trucks,
 * trucks loaded with no fuel, refuel stops on the road, and the overview.
 * Everything is loaded in batches (one query per table, not per truck).
 */
import prisma from '../../config/prisma.js';
import { D, round2 } from '../finance/money.js';
import { fuelRequirement, resolveFuelProfile, fallbackRate } from '../finance/fuelPlan.service.js';
import { driverNames } from '../finance/tripFinance.service.js';
import {
  LOADED_STATUSES, ON_ROUTE_STATUSES, OPEN_LOSS_STATUSES, PRE_DEPARTURE_STATUSES,
} from './constants.js';
import { getFuelOperationalSettings } from './settings.service.js';
import { pickPrice } from './price.service.js';
import { creditPositions, withCredit } from './station.service.js';

const num = (v) => (v == null ? null : Number(v));
const hoursSince = (d, now = Date.now()) => (d ? Math.round(((now - new Date(d).getTime()) / 36e5) * 10) / 10 : null);
const sumBy = (rows, key) => rows.reduce((s, r) => s.plus(D(r[key])), D(0));

async function lookups(companyId, { vehicleIds = [], routeIds = [], driverIds = [] }) {
  const [vehicles, routes, names, profiles, setting] = await Promise.all([
    vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true, tankCapacity: true, kmPerLitre: true, fuelType: true } }) : [],
    routeIds.length ? prisma.route.findMany({ where: { id: { in: routeIds } }, select: { id: true, name: true, distanceKm: true, fuelStandardKmPerL: true, isCrossBorder: true, complianceOperation: true } }) : [],
    driverNames(driverIds),
    prisma.fuelProfile.findMany({ where: { companyId, isActive: true } }),
    prisma.fleetSetting.findUnique({ where: { companyId } }).catch(() => null),
  ]);
  return {
    vehicle: new Map(vehicles.map((v) => [v.id, v])),
    route: new Map(routes.map((r) => [r.id, r])),
    names,
    profiles,
    reservePct: Number(setting?.fuelReservePercent ?? 10),
  };
}

/** Litres a trip needs, from the profile (or truck / route rate) and distance. */
export function plannedFuel({ trip, vehicle, route, profiles, reservePct, tankLitres = 0 }) {
  const operation = route?.isCrossBorder || trip?.complianceOperation === 'TRANSIT' || route?.complianceOperation === 'TRANSIT' ? 'TRANSIT' : 'LOCAL';
  const profile = resolveFuelProfile(profiles, { vehicleId: vehicle?.id, routeId: route?.id, operation, loadState: 'LOADED', fuelType: vehicle?.fuelType });
  const rate = profile ? { litresPer100Km: Number(profile.litresPer100Km), source: `Profile: ${profile.name}` } : fallbackRate(vehicle, route);
  const reserve = profile ? Number(profile.reservePct) : reservePct;
  const distanceKm = num(trip?.standardDistanceKm) ?? num(route?.distanceKm);
  const req = fuelRequirement({ distanceKm, litresPer100Km: rate?.litresPer100Km, reservePct: reserve, availableLitres: tankLitres || 0, tankCapacityL: profile?.tankCapacityL ?? vehicle?.tankCapacity });
  return { ...req, distanceKm, litresPer100Km: rate?.litresPer100Km ?? null, rateSource: rate?.source || null, reservePct: reserve, operation };
}

/** Fuel to prepare: booked trucks and trips not yet departed. */
export async function prepBoard(companyId) {
  const [bookings, trips] = await Promise.all([
    prisma.truckBooking.findMany({ where: { companyId, status: { in: ['BOOKED', 'CONFIRMED'] }, tripId: null }, orderBy: [{ eta: 'asc' }, { createdAt: 'asc' }], take: 300 }),
    prisma.trip.findMany({
      where: { companyId, deletedAt: null, status: { in: PRE_DEPARTURE_STATUSES }, actualDeparture: null },
      select: { id: true, number: true, status: true, vehicleId: true, trailerId: true, driverId: true, routeId: true, origin: true, destination: true, standardDistanceKm: true, complianceOperation: true, fuelAllocationLitres: true, expectedDeparture: true, loadedAt: true, currency: true },
      orderBy: [{ expectedDeparture: 'asc' }, { createdAt: 'asc' }],
      take: 300,
    }),
  ]);
  const tripIds = trips.map((t) => t.id);
  const vehicleIds = [...new Set([...trips.map((t) => t.vehicleId), ...bookings.map((b) => b.vehicleId)].filter(Boolean))];
  const routeIds = [...new Set(trips.map((t) => t.routeId).filter(Boolean))];
  const [lk, issued, preps, tankUpdates, firstPoints, prices, stations] = await Promise.all([
    lookups(companyId, { vehicleIds, routeIds, driverIds: [...trips.map((t) => t.driverId), ...bookings.map((b) => b.driverId)] }),
    tripIds.length ? prisma.fuelTransaction.groupBy({ by: ['tripId'], where: { tripId: { in: tripIds } }, _sum: { litres: true } }) : [],
    prisma.fuelPrep.findMany({ where: { companyId, status: { in: ['PREPARED', 'ISSUED'] }, OR: [{ tripId: { in: tripIds } }, { bookingId: { in: bookings.map((b) => b.id) } }] }, orderBy: { createdAt: 'desc' } }),
    tripIds.length ? prisma.tripDailyUpdate.findMany({ where: { tripId: { in: tripIds }, fuelLevel: { not: null } }, orderBy: { updateDate: 'desc' }, select: { tripId: true, fuelLevel: true } }) : [],
    routeIds.length ? prisma.routeRefuelPoint.findMany({ where: { routeId: { in: routeIds }, isActive: true }, orderBy: { sequence: 'asc' }, select: { routeId: true, stationId: true, stationName: true, locationName: true, region: true, country: true, pricePerLitre: true, currency: true } }) : [],
    prisma.fuelPrice.findMany({ where: { companyId, effectiveFrom: { lte: new Date() } }, orderBy: { effectiveFrom: 'desc' }, take: 3000 }),
    prisma.fuelStation.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true, defaultPaymentTerm: true, paymentTerms: true } }),
  ]);
  const issuedBy = new Map(issued.map((g) => [g.tripId, Number(g._sum.litres || 0)]));
  const tankBy = new Map();
  for (const u of tankUpdates) if (!tankBy.has(u.tripId)) tankBy.set(u.tripId, Number(u.fuelLevel));
  const firstPoint = new Map();
  for (const p of firstPoints) if (!firstPoint.has(p.routeId)) firstPoint.set(p.routeId, p);
  const stationBy = new Map(stations.map((s) => [s.id, s]));
  const prepFor = (key, id) => preps.find((p) => p[key] === id) || null;

  const tripRows = trips.map((t) => {
    const vehicle = lk.vehicle.get(t.vehicleId);
    const route = lk.route.get(t.routeId);
    const tank = tankBy.get(t.id) ?? null;
    const plan = plannedFuel({ trip: t, vehicle, route, profiles: lk.profiles, reservePct: lk.reservePct, tankLitres: tank });
    const given = issuedBy.get(t.id) || 0;
    const need = num(t.fuelAllocationLitres) ?? plan.toAllocate;
    const toIssue = need == null ? null : round2(Math.max(0, need - given));
    const prep = prepFor('tripId', t.id);
    const point = firstPoint.get(t.routeId);
    const station = point?.stationId ? stationBy.get(point.stationId) : null;
    const price = pickPrice(prices, { stationId: point?.stationId, region: point?.region, country: point?.country, date: new Date() })
      || (num(point?.pricePerLitre) ? { pricePerLitre: Number(point.pricePerLitre), currency: point.currency || 'TZS', level: 'ROUTE_POINT' } : null);
    const status = need != null && given >= need && given > 0 ? 'ISSUED' : prep?.status === 'PREPARED' ? 'PREPARED' : 'TO_PREPARE';
    const flags = [];
    if (!t.routeId) flags.push('NO_ROUTE');
    if (plan.reason === 'NO_CONSUMPTION_RATE') flags.push('NO_CONSUMPTION_RATE');
    if (plan.exceedsTank) flags.push('EXCEEDS_TANK');
    return {
      kind: 'TRIP', id: t.id, tripId: t.id, bookingId: null, number: t.number, status: t.status, fuelStatus: status,
      vehicleId: t.vehicleId, horseReg: vehicle?.registrationNumber || null, driverId: t.driverId, driverName: lk.names.get(t.driverId) || null,
      routeId: t.routeId, routeName: route?.name || [t.origin, t.destination].filter(Boolean).join(' → ') || null, operation: plan.operation,
      when: t.expectedDeparture || t.loadedAt, loadedAt: t.loadedAt,
      distanceKm: plan.distanceKm, litresPer100Km: plan.litresPer100Km, rateSource: plan.rateSource, reservePct: plan.reservePct,
      plannedLitres: plan.withReserve, tankLitres: tank, allocatedLitres: num(t.fuelAllocationLitres), issuedLitres: given, litresToIssue: toIssue,
      tankCapacity: num(vehicle?.tankCapacity),
      suggestedStation: station ? { id: station.id, name: station.name, term: station.defaultPaymentTerm } : point ? { id: null, name: point.stationName || point.locationName, term: null } : null,
      pricePerLitre: price?.pricePerLitre ?? null, currency: price?.currency || t.currency || 'TZS',
      estimatedCost: price && toIssue != null ? round2(D(toIssue).mul(D(price.pricePerLitre))) : null,
      prep, flags,
    };
  });
  const bookingRows = bookings.map((b) => {
    const vehicle = lk.vehicle.get(b.vehicleId);
    const prep = prepFor('bookingId', b.id);
    return {
      kind: 'BOOKING', id: b.id, tripId: null, bookingId: b.id, number: b.number, status: b.status, fuelStatus: prep?.status === 'PREPARED' ? 'PREPARED' : 'TO_PREPARE',
      vehicleId: b.vehicleId, horseReg: vehicle?.registrationNumber || b.horseReg, driverId: b.driverId, driverName: lk.names.get(b.driverId) || b.driverName || null,
      routeId: null, routeName: null, operation: b.operation, clientName: b.clientName, when: b.eta, currentLocation: b.currentLocation,
      plannedLitres: null, tankLitres: null, issuedLitres: 0, litresToIssue: prep ? Number(prep.litresToIssue) : null, tankCapacity: num(vehicle?.tankCapacity),
      compliance: b.compliance, prep, flags: ['ROUTE_NOT_KNOWN_YET'],
    };
  });
  const rows = [...tripRows, ...bookingRows];
  return {
    rows,
    counts: {
      total: rows.length,
      toPrepare: rows.filter((r) => r.fuelStatus === 'TO_PREPARE').length,
      prepared: rows.filter((r) => r.fuelStatus === 'PREPARED').length,
      issued: rows.filter((r) => r.fuelStatus === 'ISSUED').length,
      litresToIssue: round2(sumBy(rows.filter((r) => r.fuelStatus !== 'ISSUED' && r.litresToIssue != null), 'litresToIssue')),
    },
  };
}

/** Trucks loaded or on the road with no fuel issued or prepared, and trucks with no recent fuel update. */
export async function loadedNoFuelBoard(companyId, settingsOverride) {
  const settings = settingsOverride ?? await getFuelOperationalSettings(companyId);
  const trips = await prisma.trip.findMany({
    where: { companyId, deletedAt: null, status: { in: LOADED_STATUSES }, OR: [{ loadedAt: { not: null } }, { actualDeparture: { not: null } }] },
    select: { id: true, number: true, status: true, vehicleId: true, driverId: true, coordinatorId: true, routeId: true, origin: true, destination: true, loadedAt: true, actualDeparture: true, fuelAllocationLitres: true },
    take: 500,
  });
  const ids = trips.map((t) => t.id);
  const [fills, preps, requests, pings, updates, lk] = await Promise.all([
    ids.length ? prisma.fuelTransaction.groupBy({ by: ['tripId'], where: { tripId: { in: ids } }, _sum: { litres: true }, _max: { filledAt: true }, _count: { _all: true } }) : [],
    ids.length ? prisma.fuelPrep.findMany({ where: { tripId: { in: ids }, status: 'PREPARED' }, select: { tripId: true } }) : [],
    ids.length ? prisma.fuelRequest.findMany({ where: { tripId: { in: ids }, status: { in: ['REQUESTED', 'APPROVED'] } }, select: { tripId: true, status: true } }) : [],
    ids.length ? prisma.locationPing.findMany({ where: { tripId: { in: ids } }, orderBy: { createdAt: 'desc' }, take: 2000, select: { tripId: true, gpsLat: true, gpsLng: true, createdAt: true } }) : [],
    ids.length ? prisma.tripDailyUpdate.findMany({ where: { tripId: { in: ids } }, orderBy: { updateDate: 'desc' }, select: { tripId: true, currentLocation: true, fuelLevel: true, updateDate: true } }) : [],
    lookups(companyId, { vehicleIds: trips.map((t) => t.vehicleId).filter(Boolean), routeIds: trips.map((t) => t.routeId).filter(Boolean), driverIds: trips.map((t) => t.driverId) }),
  ]);
  const fillBy = new Map(fills.map((f) => [f.tripId, f]));
  const prepped = new Set(preps.map((p) => p.tripId));
  const reqBy = new Map(requests.map((r) => [r.tripId, r.status]));
  const pingBy = new Map(); for (const p of pings) if (!pingBy.has(p.tripId)) pingBy.set(p.tripId, p);
  const updBy = new Map(); for (const u of updates) if (!updBy.has(u.tripId)) updBy.set(u.tripId, u);
  const now = Date.now();
  const noFuel = [];
  const stale = [];
  for (const t of trips) {
    const f = fillBy.get(t.id);
    const since = t.loadedAt || t.actualDeparture;
    const last = updBy.get(t.id);
    const ping = pingBy.get(t.id);
    const base = {
      tripId: t.id, number: t.number, status: t.status, vehicleId: t.vehicleId, horseReg: lk.vehicle.get(t.vehicleId)?.registrationNumber || null,
      driverId: t.driverId, driverName: lk.names.get(t.driverId) || null, coordinatorId: t.coordinatorId,
      routeName: lk.route.get(t.routeId)?.name || [t.origin, t.destination].filter(Boolean).join(' → ') || null,
      loadedAt: t.loadedAt, departedAt: t.actualDeparture, lastLocation: last?.currentLocation || null, lastUpdateAt: last?.updateDate || null,
      lastPing: ping ? { lat: Number(ping.gpsLat), lng: Number(ping.gpsLng), at: ping.createdAt } : null,
      allocatedLitres: num(t.fuelAllocationLitres), pendingRequest: reqBy.get(t.id) || null,
    };
    if (!f && !prepped.has(t.id)) {
      const hours = hoursSince(since, now);
      noFuel.push({ ...base, hoursSinceLoaded: hours, level: hours >= settings.loadedNoFuelRedHours ? 'RED' : hours >= settings.loadedNoFuelAmberHours ? 'AMBER' : 'NEW' });
    } else if (f) {
      const lastFuelAt = [f._max.filledAt, last?.fuelLevel != null ? last.updateDate : null].filter(Boolean).sort((a, b) => new Date(b) - new Date(a))[0];
      const hours = hoursSince(lastFuelAt, now);
      if (hours >= settings.noUpdateHours) stale.push({ ...base, issuedLitres: Number(f._sum.litres || 0), fills: f._count._all, lastFuelAt, hoursSinceFuelUpdate: hours });
    }
  }
  noFuel.sort((a, b) => (b.hoursSinceLoaded || 0) - (a.hoursSinceLoaded || 0));
  stale.sort((a, b) => (b.hoursSinceFuelUpdate || 0) - (a.hoursSinceFuelUpdate || 0));
  return {
    noFuel,
    stale,
    thresholds: { amberHours: settings.loadedNoFuelAmberHours, redHours: settings.loadedNoFuelRedHours, noUpdateHours: settings.noUpdateHours },
    counts: { noFuel: noFuel.length, red: noFuel.filter((r) => r.level === 'RED').length, amber: noFuel.filter((r) => r.level === 'AMBER').length, stale: stale.length },
  };
}

/** Every trip on the road, its refuel stops, price at each, and credit or cash. */
export async function onRouteBoard(companyId) {
  const settings = await getFuelOperationalSettings(companyId);
  const trips = await prisma.trip.findMany({
    where: { companyId, deletedAt: null, status: { in: ON_ROUTE_STATUSES } },
    select: { id: true, number: true, status: true, vehicleId: true, driverId: true, routeId: true, origin: true, destination: true, actualDeparture: true, fuelAllocationLitres: true, currency: true },
    orderBy: { actualDeparture: 'asc' },
    take: 400,
  });
  const ids = trips.map((t) => t.id);
  const routeIds = [...new Set(trips.map((t) => t.routeId).filter(Boolean))];
  const [tripPoints, routePoints, fills, stations, prices, lk, updates] = await Promise.all([
    ids.length ? prisma.tripFuelPoint.findMany({ where: { tripId: { in: ids } }, orderBy: { sequence: 'asc' } }) : [],
    routeIds.length ? prisma.routeRefuelPoint.findMany({ where: { routeId: { in: routeIds }, isActive: true }, orderBy: { sequence: 'asc' } }) : [],
    ids.length ? prisma.fuelTransaction.findMany({ where: { tripId: { in: ids } }, select: { id: true, tripId: true, fuelPointId: true, stationId: true, stationName: true, litres: true, totalAmount: true, currency: true, filledAt: true, paymentMethod: true } }) : [],
    prisma.fuelStation.findMany({ where: { companyId } }),
    prisma.fuelPrice.findMany({ where: { companyId, effectiveFrom: { lte: new Date() } }, orderBy: { effectiveFrom: 'desc' }, take: 3000 }),
    lookups(companyId, { vehicleIds: trips.map((t) => t.vehicleId).filter(Boolean), routeIds, driverIds: trips.map((t) => t.driverId) }),
    ids.length ? prisma.tripDailyUpdate.findMany({ where: { tripId: { in: ids } }, orderBy: { updateDate: 'desc' }, select: { tripId: true, currentLocation: true, fuelLevel: true, updateDate: true, remainingDistance: true } }) : [],
  ]);
  const credit = await creditPositions(companyId, stations.map((s) => s.id));
  const stationBy = new Map(stations.map((s) => [s.id, withCredit(s, credit.get(s.id), settings.creditAlertPercent)]));
  const stationByName = new Map(stations.map((s) => [s.name.trim().toLowerCase(), s.id]));
  const updBy = new Map(); for (const u of updates) if (!updBy.has(u.tripId)) updBy.set(u.tripId, u);
  const rows = trips.map((t) => {
    const own = tripPoints.filter((p) => p.tripId === t.id);
    const points = own.length ? own : routePoints.filter((p) => p.routeId === t.routeId);
    const tFills = fills.filter((f) => f.tripId === t.id);
    const used = new Set();
    const stops = points.map((p) => {
      const sid = p.stationId || stationByName.get(String(p.stationName || '').trim().toLowerCase()) || null;
      const st = sid ? stationBy.get(sid) : null;
      const fill = tFills.find((f) => !used.has(f.id) && ((own.length && f.fuelPointId === p.id) || (sid && f.stationId === sid)));
      if (fill) used.add(fill.id);
      const price = pickPrice(prices, { stationId: sid, region: p.region, country: p.country })
        || (num(p.pricePerLitre) ? { pricePerLitre: Number(p.pricePerLitre), currency: p.currency || 'TZS', level: 'ROUTE_POINT' } : null);
      return {
        id: p.id, sequence: p.sequence, locationName: p.locationName, region: p.region, country: p.country, expectedLitres: num(p.expectedLitres),
        station: st ? { id: st.id, name: st.name, brand: st.brand, terms: st.paymentTerms, defaultTerm: st.defaultPaymentTerm, creditAvailable: st.creditAvailable, creditAlert: st.creditAlert, contacts: st.contacts } : { id: null, name: p.stationName || null },
        pricePerLitre: price?.pricePerLitre ?? null, currency: price?.currency || null, priceLevel: price?.level || null,
        expectedCost: price && num(p.expectedLitres) ? round2(D(p.expectedLitres).mul(D(price.pricePerLitre))) : null,
        done: !!fill, fill: fill ? { id: fill.id, litres: Number(fill.litres), amount: Number(fill.totalAmount), currency: fill.currency, at: fill.filledAt, method: fill.paymentMethod } : null,
      };
    });
    const next = stops.find((s) => !s.done) || null;
    const offPlan = tFills.filter((f) => !used.has(f.id)).map((f) => ({ id: f.id, stationName: f.stationName, litres: Number(f.litres), amount: Number(f.totalAmount), currency: f.currency, at: f.filledAt }));
    const u = updBy.get(t.id);
    return {
      tripId: t.id, number: t.number, status: t.status, vehicleId: t.vehicleId, horseReg: lk.vehicle.get(t.vehicleId)?.registrationNumber || null,
      driverName: lk.names.get(t.driverId) || null, routeName: lk.route.get(t.routeId)?.name || [t.origin, t.destination].filter(Boolean).join(' → ') || null,
      departedAt: t.actualDeparture, lastLocation: u?.currentLocation || null, tankLitres: num(u?.fuelLevel), remainingKm: num(u?.remainingDistance),
      allocatedLitres: num(t.fuelAllocationLitres), issuedLitres: round2(sumBy(tFills, 'litres')),
      stops, nextStop: next, stopsDone: stops.filter((s) => s.done).length, offPlan, planSource: own.length ? 'TRIP' : points.length ? 'ROUTE' : 'NONE',
    };
  });
  return {
    rows,
    counts: {
      trips: rows.length,
      withNextStop: rows.filter((r) => r.nextStop).length,
      offPlanFills: rows.reduce((s, r) => s + r.offPlan.length, 0),
      noPlan: rows.filter((r) => r.planSource === 'NONE').length,
      creditStops: rows.filter((r) => r.nextStop?.station?.defaultTerm === 'CREDIT').length,
    },
  };
}

/** Headline figures for the Overview tab. */
export async function overview(companyId, { from, to } = {}) {
  const end = to ? new Date(to) : new Date();
  const start = from ? new Date(from) : new Date(end.getFullYear(), end.getMonth(), 1);
  const settings = await getFuelOperationalSettings(companyId);
  const [byCurrency, byMethod, requests, lossOpen, lossHr, lossRecovering, depots, stations, recentPrices, prep, noFuel] = await Promise.all([
    prisma.fuelTransaction.groupBy({ by: ['currency'], where: { companyId, filledAt: { gte: start, lte: end } }, _sum: { litres: true, totalAmount: true }, _count: { _all: true } }),
    prisma.fuelTransaction.groupBy({ by: ['paymentMethod'], where: { companyId, filledAt: { gte: start, lte: end } }, _sum: { litres: true } }),
    prisma.fuelRequest.groupBy({ by: ['status'], where: { companyId, status: { in: ['REQUESTED', 'APPROVED'] } }, _count: { _all: true } }),
    prisma.fuelLossCase.groupBy({ by: ['currency'], where: { companyId, status: { in: OPEN_LOSS_STATUSES } }, _sum: { excessAmount: true, excessLitres: true }, _count: { _all: true } }),
    prisma.fuelLossCase.groupBy({ by: ['currency'], where: { companyId, status: 'READY_FOR_HR' }, _sum: { excessAmount: true }, _count: { _all: true } }),
    prisma.fuelLossCase.groupBy({ by: ['currency'], where: { companyId, status: 'RECOVERING' }, _sum: { balance: true, recoveredAmount: true }, _count: { _all: true } }),
    prisma.fuelDepot.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true, balanceL: true, capacityL: true } }),
    prisma.fuelStation.findMany({ where: { companyId, isActive: true } }),
    prisma.fuelPrice.findMany({ where: { companyId, createdAt: { gte: new Date(Date.now() - 14 * 864e5) } }, orderBy: { effectiveFrom: 'desc' }, take: 200 }),
    prepBoard(companyId).then((b) => b.counts).catch(() => null),
    loadedNoFuelBoard(companyId, settings).then((b) => b.counts).catch(() => null),
  ]);
  const credit = await creditPositions(companyId, stations.map((s) => s.id));
  const creditAlerts = stations.map((s) => withCredit(s, credit.get(s.id), settings.creditAlertPercent)).filter((s) => s.creditAlert).map((s) => ({ id: s.id, name: s.name, creditUsedPct: s.creditUsedPct, creditAlert: s.creditAlert, creditAvailable: s.creditAvailable, currency: s.currency }));
  const lowDepots = depots.filter((d) => num(d.capacityL) > 0 && Number(d.balanceL) / Number(d.capacityL) < 0.2).map((d) => ({ id: d.id, name: d.name, balanceL: Number(d.balanceL), capacityL: Number(d.capacityL) }));
  const ccy = (rows, key) => rows.map((r) => ({ currency: r.currency, amount: round2(r._sum[key] || 0), count: r._count?._all ?? null }));
  return {
    period: { from: start, to: end },
    fuel: {
      byCurrency: byCurrency.map((r) => ({ currency: r.currency, litres: round2(r._sum.litres || 0), amount: round2(r._sum.totalAmount || 0), fills: r._count._all })),
      litres: round2(byCurrency.reduce((s, r) => s + Number(r._sum.litres || 0), 0)),
      fills: byCurrency.reduce((s, r) => s + r._count._all, 0),
      byMethod: byMethod.map((r) => ({ method: r.paymentMethod || 'UNKNOWN', litres: round2(r._sum.litres || 0) })),
    },
    requests: { requested: requests.find((r) => r.status === 'REQUESTED')?._count._all || 0, approved: requests.find((r) => r.status === 'APPROVED')?._count._all || 0 },
    prep,
    loadedNoFuel: noFuel,
    loss: {
      open: ccy(lossOpen, 'excessAmount'), openCount: lossOpen.reduce((s, r) => s + r._count._all, 0), openLitres: round2(lossOpen.reduce((s, r) => s + Number(r._sum.excessLitres || 0), 0)),
      readyForHr: ccy(lossHr, 'excessAmount'), readyForHrCount: lossHr.reduce((s, r) => s + r._count._all, 0),
      recovering: ccy(lossRecovering, 'balance'), recovered: ccy(lossRecovering, 'recoveredAmount'), recoveringCount: lossRecovering.reduce((s, r) => s + r._count._all, 0),
    },
    creditAlerts,
    lowDepots,
    recentPriceChanges: recentPrices.length,
    stations: stations.length,
  };
}
