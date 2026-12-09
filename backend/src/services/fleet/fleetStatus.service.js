import prisma from '../../config/prisma.js';
import { getControlTowerReadiness } from '../connectedOperations.service.js';
import { coordinatorEmployeeForUser } from './responsibility.service.js';
import { OPEN_TRIP_STATUSES, ALLOCATABLE_TRIP_STATUSES } from './tripAvailability.service.js';
import { accessibleFleetCompanyIds } from '../../utils/fleetAccess.js';
import { activeCompanyIds } from '../../utils/companyScope.js';
import { mapLimit, DASHBOARD_CONCURRENCY } from '../../utils/concurrency.js';
import { cached, scopeKey, TTL, DASHBOARD_CACHE } from '../../utils/ttlCache.js';

/*
 * One answer to "where is every truck right now?" for the role dashboards.
 *
 *  ON TRIP   — the truck has an open trip (any status until the trip is closed),
 *              because an open trip blocks a new allocation.
 *  READY     — no open trip AND the dispatch engine finds no blocker: driver
 *              assigned and allowed to drive, trailer hooked and usable, truck,
 *              trailer and driver documents valid, no workshop/SHEQ/fleet hold.
 *  NOT READY — no open trip but at least one blocker. Each truck is counted
 *              once under its first reason (`primary`) and in every reason it has.
 *
 * Every active truck in scope is evaluated (no sampling cap), with the same
 * rules the trip-creation gate uses, so the dashboard and dispatch agree.
 */

export const TRIP_STAGES = [
  { key: 'planned', label: 'Allocated / preparing', statuses: ['DRAFT', 'AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'ACCEPTED', 'DECLINED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'ALLOCATED'] },
  { key: 'loading', label: 'Loading', statuses: ['LOADING', 'LOADED'] },
  { key: 'onRoute', label: 'On route', statuses: ['DEPARTED', 'IN_TRANSIT', 'DELAYED', 'RETURN_JOURNEY'] },
  { key: 'atBorder', label: 'At border', statuses: ['AT_BORDER'] },
  { key: 'offloading', label: 'At destination / offloading', statuses: ['ARRIVED', 'OFFLOADING', 'OFFLOADED', 'DELIVERED'] },
  { key: 'suspended', label: 'Suspended', statuses: ['SUSPENDED'] },
];
const stageOf = (status) => TRIP_STAGES.find((s) => s.statuses.includes(status))?.key || 'planned';

// Readiness is worked out separately for each trip type, because compliance
// documents can apply to Local trips, Transit trips, or both.
export const OPERATIONS = ['LOCAL', 'TRANSIT'];
const OPERATION_LABELS = { LOCAL: 'Local trips', TRANSIT: 'Transit trips' };

// Order matters: the first matching reason is the truck's primary reason.
export const NOT_READY_REASONS = [
  { key: 'truckDown', label: 'Truck down (workshop / breakdown / accident status)' },
  { key: 'workshop', label: 'Open workshop job' },
  { key: 'sheq', label: 'SHEQ hold / open safety case' },
  { key: 'noDriver', label: 'No driver assigned' },
  { key: 'driverRestricted', label: 'Driver not cleared to drive (on leave, suspended, or licence / passport number missing)' },
  { key: 'noTrailer', label: 'No trailer hooked' },
  { key: 'trailerDown', label: 'Trailer unavailable' },
  { key: 'truckCompliance', label: 'Truck documents' },
  { key: 'trailerCompliance', label: 'Trailer documents' },
  { key: 'driverDocuments', label: 'Driver documents' },
  { key: 'otherHold', label: 'Other operational hold' },
];

export function reasonKey(blocker) {
  const source = String(blocker.source || '').toUpperCase();
  const code = String(blocker.code || '');
  if (code === 'VEHICLE_STATUS') return 'truckDown';
  if (code === 'NO_DRIVER') return 'noDriver';
  if (code === 'NO_TRAILER') return 'noTrailer';
  if (code === 'TRAILER_STATUS') return 'trailerDown';
  if (source === 'COMPLIANCE') {
    const owner = String(blocker.metadata?.ownerType || '').toUpperCase();
    if (owner === 'TRAILER') return 'trailerCompliance';
    if (owner === 'DRIVER') return 'driverDocuments';
    return 'truckCompliance';
  }
  if (source === 'WORKSHOP') return 'workshop';
  if (source === 'SHEQ') return 'sheq';
  if (source === 'DRIVER') return 'driverRestricted';
  return 'otherHold';
}

/** Pure classification so it can be unit tested without a database. */
export function classifyTruck({ openTrip, readiness }) {
  if (openTrip) return { state: 'ON_TRIP', stage: stageOf(openTrip.status), reasons: [] };
  const keys = new Set((readiness?.blockers || []).map(reasonKey));
  if (!readiness) keys.add('otherHold');
  if (!keys.size) return { state: 'READY', reasons: [] };
  const reasons = NOT_READY_REASONS.map((r) => r.key).filter((k) => keys.has(k));
  return { state: 'NOT_READY', reasons, primary: reasons[0] };
}

async function scope(user, actingCompanyId) {
  if (user.role === 'DRIVER') return { companyIds: [], vehicleWhere: { id: '__none__' }, coordinator: true };
  if (user.role === 'TRANSPORT_COORDINATOR') {
    const employee = await coordinatorEmployeeForUser(user.id).catch(() => null);
    if (!employee) return { companyIds: [], vehicleWhere: { id: '__none__' }, coordinator: true };
    const now = new Date();
    const incoming = await prisma.fleetHandoverVehicle.findMany({
      where: { temporaryCoordinatorId: employee.id, status: 'TEMPORARILY_ASSIGNED', invite: { status: 'ACCEPTED', handover: { companyId: employee.companyId, startDate: { lte: now }, endDate: { gte: now } } } },
      select: { vehicleId: true },
    }).catch(() => []);
    return {
      companyIds: [employee.companyId], coordinator: true, coordinatorId: employee.id,
      vehicleWhere: { companyId: employee.companyId, OR: [{ assignedCoordinatorId: employee.id }, { id: { in: incoming.map((x) => x.vehicleId) } }] },
    };
  }
  let ids = await accessibleFleetCompanyIds(user);
  if (ids === 'ALL') ids = actingCompanyId ? [actingCompanyId] : await activeCompanyIds();
  else if (actingCompanyId && ids.includes(actingCompanyId)) ids = [actingCompanyId];
  return { companyIds: ids, vehicleWhere: { companyId: { in: ids.length ? ids : ['__none__'] } }, coordinator: false };
}

const driverName = (d) => d?.operationalName || [d?.employee?.firstName, d?.employee?.lastName].filter(Boolean).join(' ') || d?.externalName || null;

async function buildFleetStatus({ user, actingCompanyId }) {
  const { companyIds, vehicleWhere, coordinator, coordinatorId = null } = await scope(user, actingCompanyId);
  const vehicles = await prisma.vehicle.findMany({ where: { ...vehicleWhere, deletedAt: null, isActive: true }, orderBy: { registrationNumber: 'asc' } }).catch(() => []);
  const vehicleIds = vehicles.map((v) => v.id);
  const [openTrips, companies, tripsWaiting] = await Promise.all([
    vehicleIds.length ? prisma.trip.findMany({
      where: { vehicleId: { in: vehicleIds }, deletedAt: null, status: { in: OPEN_TRIP_STATUSES } },
      select: { id: true, number: true, status: true, vehicleId: true, driverId: true, origin: true, destination: true, loadingPoint: true, offloadingPoint: true, expectedArrival: true, updatedAt: true },
      orderBy: { createdAt: 'desc' },
    }).catch(() => []) : [],
    prisma.company.findMany({ where: { id: { in: companyIds.length ? companyIds : ['__none__'] } }, select: { id: true, name: true } }).catch(() => []),
    // Demand side: open trips with no truck yet (same rule as the allocate dialog).
    prisma.trip.count({ where: {
      companyId: { in: companyIds.length ? companyIds : ['__none__'] }, deletedAt: null, vehicleId: null, status: { in: ALLOCATABLE_TRIP_STATUSES },
      ...(coordinatorId ? { OR: [{ coordinatorId }, { coordinatorId: null }] } : {}),
    } }).catch(() => 0),
  ]);
  const tripByVehicle = new Map();
  const openTripCount = new Map();
  for (const t of openTrips) {
    if (!tripByVehicle.has(t.vehicleId)) tripByVehicle.set(t.vehicleId, t);
    openTripCount.set(t.vehicleId, (openTripCount.get(t.vehicleId) || 0) + 1);
  }

  // Readiness only matters for idle trucks; trucks on a trip are not allocatable anyway.
  const idle = vehicles.filter((v) => !tripByVehicle.has(v.id));
  const byCompany = new Map();
  for (const v of idle) { if (!byCompany.has(v.companyId)) byCompany.set(v.companyId, []); byCompany.get(v.companyId).push(v); }
  // Compliance documents are scoped to Local and/or Transit (e.g. C28 is
  // Transit only), so a truck can be ready for one and not the other.
  const readinessFor = async (operation) => {
    const rows = (await mapLimit([...byCompany.entries()], DASHBOARD_CONCURRENCY, ([companyId, list]) =>
      getControlTowerReadiness(companyId, list.map((v) => v.id), { vehicles: list, operation }).catch(() => []))).flat().filter(Boolean);
    return new Map(rows.map((r) => [r.vehicleId || r.vehicle?.id, r]));
  };
  const readinessByOperation = Object.fromEntries(await Promise.all(OPERATIONS.map(async (op) => [op, await readinessFor(op)])));

  const trailerAssignments = vehicleIds.length ? await prisma.vehicleTrailerAssignment.findMany({
    where: { vehicleId: { in: vehicleIds }, unassignedAt: null }, orderBy: { assignedAt: 'desc' },
    select: { vehicleId: true, trailerId: true },
  }).catch(() => []) : [];
  const hookedIds = [...new Set(trailerAssignments.map((a) => a.trailerId))];
  const trailers = hookedIds.length ? await prisma.trailer.findMany({ where: { id: { in: hookedIds } }, select: { id: true, registrationNumber: true } }).catch(() => []) : [];
  const trailerById = new Map(trailers.map((t) => [t.id, t]));
  const trailerByVehicle = new Map();
  for (const a of trailerAssignments) if (!trailerByVehicle.has(a.vehicleId) && trailerById.has(a.trailerId)) trailerByVehicle.set(a.vehicleId, trailerById.get(a.trailerId));
  const driverIds = [...new Set([...vehicles.map((v) => v.assignedDriverId), ...openTrips.map((t) => t.driverId)].filter(Boolean))];
  const drivers = driverIds.length ? await prisma.driverProfile.findMany({
    where: { id: { in: driverIds } }, select: { id: true, operationalName: true, externalName: true, employeeId: true },
  }).catch(() => []) : [];
  const employeeIds = drivers.map((d) => d.employeeId).filter(Boolean);
  const employees = employeeIds.length ? await prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, firstName: true, lastName: true } }).catch(() => []) : [];
  const employeeById = new Map(employees.map((e) => [e.id, e]));
  const driverById = new Map(drivers.map((d) => [d.id, { ...d, employee: employeeById.get(d.employeeId) }]));
  const companyName = new Map(companies.map((c) => [c.id, c.name]));

  const stages = Object.fromEntries(TRIP_STAGES.map((s) => [s.key, 0]));
  const perOperation = Object.fromEntries(OPERATIONS.map((op) => [op, {
    ready: [], notReady: [],
    reasonCounts: Object.fromEntries(NOT_READY_REASONS.map((r) => [r.key, 0])),
    primaryCounts: Object.fromEntries(NOT_READY_REASONS.map((r) => [r.key, 0])),
  }]));
  const perCompany = new Map();
  const lists = { onTrip: [] };
  let delayed = 0;

  for (const v of vehicles) {
    const trip = tripByVehicle.get(v.id) || null;
    const driverId = trip?.driverId || v.assignedDriverId;
    const base = {
      id: v.id, registrationNumber: v.registrationNumber, status: v.status, companyId: v.companyId, company: companyName.get(v.companyId) || null,
      driver: driverId ? { id: driverId, name: driverName(driverById.get(driverId)) } : null,
      trailer: trailerByVehicle.get(v.id) || null,
    };
    const pc = perCompany.get(v.companyId) || { id: v.companyId, name: companyName.get(v.companyId) || '—', fleet: 0, onTrip: 0, ready: 0, notReady: 0, readyTransit: 0, notReadyTransit: 0 };
    pc.fleet++;
    if (trip) {
      const c = classifyTruck({ openTrip: trip, readiness: null });
      pc.onTrip++; stages[c.stage]++;
      if (trip.status === 'DELAYED') delayed++;
      lists.onTrip.push({ ...base, stage: c.stage, openTrips: openTripCount.get(v.id) || 1, trip: { id: trip.id, number: trip.number, status: trip.status, from: trip.origin || trip.loadingPoint, to: trip.destination || trip.offloadingPoint, expectedArrival: trip.expectedArrival, updatedAt: trip.updatedAt } });
    } else {
      for (const op of OPERATIONS) {
        const readiness = readinessByOperation[op].get(v.id) || null;
        const c = classifyTruck({ openTrip: null, readiness });
        const bucket = perOperation[op];
        const suffix = op === 'TRANSIT' ? 'Transit' : '';
        if (c.state === 'READY') {
          pc[`ready${suffix}`]++;
          bucket.ready.push({ ...base, warnings: (readiness?.warnings || []).length });
        } else {
          pc[`notReady${suffix}`]++;
          for (const k of c.reasons) bucket.reasonCounts[k]++;
          bucket.primaryCounts[c.primary]++;
          bucket.notReady.push({ ...base, reasons: c.reasons, primary: c.primary,
            blockers: (readiness?.blockers || []).map((b) => ({ key: reasonKey(b), code: b.code || null, title: b.title, reason: b.reason, link: b.link || null })) });
        }
      }
    }
    perCompany.set(v.companyId, pc);
  }

  const total = vehicles.length;
  const pct = (x) => (total ? Math.round((x / total) * 100) : 0);
  const onTrip = lists.onTrip.length;
  const operationSummary = (op) => {
    const b = perOperation[op];
    const opReady = b.ready.length, opNotReady = b.notReady.length;
    return {
      operation: op, label: OPERATION_LABELS[op],
      totals: { ready: opReady, notReady: opNotReady, readyPercent: pct(opReady), notReadyPercent: pct(opNotReady), idle: opReady + opNotReady, idleReadyPercent: opReady + opNotReady ? Math.round((opReady / (opReady + opNotReady)) * 100) : 0 },
      reasons: NOT_READY_REASONS.map((r) => ({ ...r, value: b.reasonCounts[r.key], primary: b.primaryCounts[r.key] })),
      lists: { ready: b.ready, notReady: b.notReady },
    };
  };
  const operations = Object.fromEntries(OPERATIONS.map((op) => [op, operationSummary(op)]));
  // Top-level ready / not-ready keep meaning Local, as before, for older clients.
  const local = operations.LOCAL;
  const ready = local.totals.ready, notReady = local.totals.notReady;
  const [trailerTotal, driverTotal] = coordinator ? [trailerByVehicle.size, new Set(vehicles.map((v) => v.assignedDriverId).filter(Boolean)).size] : await Promise.all([
    prisma.trailer.count({ where: { companyId: { in: companyIds.length ? companyIds : ['__none__'] }, deletedAt: null } }).catch(() => 0),
    prisma.driverProfile.count({ where: { companyId: { in: companyIds.length ? companyIds : ['__none__'] }, deletedAt: null, isActive: true } }).catch(() => 0),
  ]);
  const hookedTrailers = trailerByVehicle.size;
  const assignedDrivers = new Set(vehicles.map((v) => v.assignedDriverId).filter(Boolean)).size;

  return {
    generatedAt: new Date().toISOString(),
    scope: coordinator ? 'MY_TRUCKS' : 'FLEET',
    totals: { fleet: total, openTrips: openTrips.length, tripsWaiting, trucksWithSeveralTrips: [...openTripCount.values()].filter((x) => x > 1).length, onTrip, ready, notReady, delayed, readyPercent: pct(ready), onTripPercent: pct(onTrip), notReadyPercent: pct(notReady), idle: ready + notReady, idleReadyPercent: ready + notReady ? Math.round((ready / (ready + notReady)) * 100) : 0 },
    stages: TRIP_STAGES.map((s) => ({ key: s.key, label: s.label, value: stages[s.key] })),
    reasons: local.reasons,
    operations,
    assets: { trucks: total, trailers: trailerTotal, hookedTrailers, drivers: driverTotal, assignedDrivers, trucksWithoutDriver: vehicles.filter((v) => !v.assignedDriverId).length, trucksWithoutTrailer: total - hookedTrailers },
    companies: [...perCompany.values()].sort((a, b) => b.fleet - a.fleet),
    lists: {
      ready: local.lists.ready,
      notReady: local.lists.notReady,
      // Data problems first (several open trips on one truck), then delayed trips.
      onTrip: lists.onTrip.sort((a, b) => (b.openTrips - a.openTrips) || ((b.trip.status === 'DELAYED') - (a.trip.status === 'DELAYED'))),
    },
  };
}

export async function getFleetStatus({ user, actingCompanyId = null, fresh = false }) {
  if (fresh) return buildFleetStatus({ user, actingCompanyId });
  // Built from the resolved scope only (a TC's own trucks included), so shared by everyone with the same scope.
  return cached(`fleetstatus:${scopeKey(await scope(user, actingCompanyId))}`, TTL.DASHBOARD,
    () => buildFleetStatus({ user, actingCompanyId }), DASHBOARD_CACHE);
}

export default { getFleetStatus, classifyTruck, reasonKey };
