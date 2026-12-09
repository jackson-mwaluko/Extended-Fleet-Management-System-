import { driverCargoMetrics } from '../../services/fleet/driverCargoMetrics.js';
import { coordinatorTeamSummary } from '../../services/fleet/coordinatorTeams.service.js';
import { tripStage, stageCounts } from '../../services/fleet/tripStage.js';
import PDFDocument from 'pdfkit';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { fleetScopeWhere, canAccessFleetCompany } from '../../utils/fleetAccess.js';
import { logActivity } from '../../utils/activity.js';
import { computeTripOverstay } from '../../services/fleet/overstay.service.js';
import {
  activeTemporaryAssignmentsForCoordinator,
  activeOutgoingAssignmentsForCoordinator,
  canCoordinatorOperateVehicle,
  canCoordinatorViewVehicle,
  operationalCoordinatorIdForVehicle,
} from '../../services/fleet/responsibility.service.js';
import { findOrCreateDriverThread } from '../../services/fleet/driverChat.service.js';
import { buildMaintenanceHistory } from './maintenanceHistoryController.js';
import { loadBrand, fetchLogo } from '../../utils/companyBrand.js';
import { drawPdfLetterhead, stampPdfFooters } from '../../utils/pdfLetterhead.js';
import { renderMyFleetReport } from '../../services/fleet/myFleetReportPdf.js';
import { buildMyFleetWorkbook } from '../../services/fleet/myFleetReportXlsx.js';
import { sendWorkbook } from '../../utils/exporter.js';
import { getOperationalReadiness, getControlTowerReadiness } from '../../services/connectedOperations.service.js';
import { cached, invalidate, TTL, DASHBOARD_CACHE } from '../../utils/ttlCache.js';
import { mapLimit } from '../../utils/concurrency.js';
import { notifyHrDriverProfileUpdated } from '../../services/hrClient.js';
import logger from '../../config/logger.js';

const ACTIVE_TRIP_STATUSES = [
  'DRAFT', 'AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'ACCEPTED', 'PRE_TRIP_INSPECTION',
  'READY_FOR_LOADING', 'LOADING', 'LOADED', 'DEPARTED', 'IN_TRANSIT', 'DELAYED',
  'AT_BORDER', 'ARRIVED', 'OFFLOADING', 'DELIVERED', 'RETURN_JOURNEY', 'SUSPENDED',
];
const MILEAGE_EARNING_KINDS = new Set(['ONGOING_MILEAGE', 'RETURN_MILEAGE', 'ADDITIONAL_MILEAGE']);

const num = (v) => v == null ? 0 : Number(v);
const pretty = (v) => v == null ? '—' : String(v).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const dt = (v) => v ? new Date(v).toLocaleString('en-GB') : '—';
const money = (v, ccy = 'TZS') => `${ccy} ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

async function employeeForUser(userId) {
  return prisma.employee.findFirst({
    where: { userId, deletedAt: null, isActive: true },
    select: { id: true, companyId: true, employeeNo: true, firstName: true, middleName: true, lastName: true, personalPhone: true },
  });
}

function photoFromJson(photos) {
  if (!photos) return null;
  if (Array.isArray(photos)) {
    const first = photos[0];
    if (typeof first === 'string') return first;
    if (first && typeof first === 'object') return first.url || first.fileUrl || null;
  }
  if (typeof photos === 'object') return photos.url || photos.fileUrl || null;
  return null;
}

function driverDisplay(profile, employee) {
  return profile?.operationalName
    || (employee ? [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(' ') : null)
    || profile?.externalName
    || 'Driver';
}

function driverPhone(profile, employee) {
  return profile?.operationalPhone || employee?.personalPhone || profile?.externalPhone || null;
}

function fuelEfficiency(transactions = []) {
  const rows = [...transactions]
    .filter((x) => x.odometer != null && Number(x.litres || 0) > 0)
    .sort((a, b) => new Date(a.filledAt || a.createdAt) - new Date(b.filledAt || b.createdAt));
  const buckets = {
    LOADED: { distance: 0, litres: 0, segments: 0 },
    EMPTY: { distance: 0, litres: 0, segments: 0 },
    UNKNOWN: { distance: 0, litres: 0, segments: 0 },
  };
  for (let i = 1; i < rows.length; i += 1) {
    const previous = num(rows[i - 1].odometer);
    const current = num(rows[i].odometer);
    const distance = current - previous;
    if (!(distance > 0) || distance > 5000) continue;
    const state = ['LOADED', 'EMPTY'].includes(rows[i].loadState) ? rows[i].loadState : 'UNKNOWN';
    buckets[state].distance += distance;
    buckets[state].litres += num(rows[i].litres);
    buckets[state].segments += 1;
  }
  const metric = (bucket) => ({
    distanceKm: bucket.distance,
    litres: bucket.litres,
    kmPerLitre: bucket.litres > 0 ? Math.round((bucket.distance / bucket.litres) * 100) / 100 : null,
    segments: bucket.segments,
  });
  const all = Object.values(buckets).reduce((a, b) => ({ distance: a.distance + b.distance, litres: a.litres + b.litres, segments: a.segments + b.segments }), { distance: 0, litres: 0, segments: 0 });
  return { loaded: metric(buckets.LOADED), empty: metric(buckets.EMPTY), unknown: metric(buckets.UNKNOWN), overall: metric(all) };
}

async function coordinatorVisibility(req) {
  if (req.user.role !== 'TRANSPORT_COORDINATOR') return null;
  const employee = await employeeForUser(req.user.id);
  if (!employee) throw ApiError.forbidden('Your employee profile is not linked to this Transport Coordinator login');
  const [incoming, outgoing] = await Promise.all([
    activeTemporaryAssignmentsForCoordinator({ companyId: employee.companyId, coordinatorId: employee.id }),
    activeOutgoingAssignmentsForCoordinator({ companyId: employee.companyId, coordinatorId: employee.id }),
  ]);
  return { employee, incoming, outgoing };
}

async function assertVehicleAccess(req, vehicle, { write = false } = {}) {
  if (!vehicle || vehicle.deletedAt) throw ApiError.notFound('Truck not found');
  if (!(await canAccessFleetCompany(req.user, vehicle.companyId))) throw ApiError.forbidden('No Fleet access to this company');
  if (req.user.role === 'DRIVER') {
    const emp = await employeeForUser(req.user.id);
    const driver = emp ? await prisma.driverProfile.findFirst({ where: { employeeId: emp.id, deletedAt: null, isActive: true }, select: { id: true, assignedVehicleId: true } }) : null;
    if (!driver || driver.assignedVehicleId !== vehicle.id) throw ApiError.forbidden('You can only access your assigned truck');
    return { driver, employee: emp };
  }
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const emp = await employeeForUser(req.user.id);
    if (!emp) throw ApiError.forbidden('Your employee profile is not linked to this Transport Coordinator login');
    const allowed = write
      ? await canCoordinatorOperateVehicle({ companyId: vehicle.companyId, vehicleId: vehicle.id, coordinatorId: emp.id })
      : await canCoordinatorViewVehicle({ companyId: vehicle.companyId, vehicleId: vehicle.id, coordinatorId: emp.id });
    if (!allowed) throw ApiError.forbidden(write ? 'This truck is not currently under your operational responsibility' : 'This truck is outside your Fleet responsibility');
    return { employee: emp };
  }
  return {};
}

async function loadVehicleDetail(vehicleId, req) {
  const vehicle = await prisma.vehicle.findUnique({ where: { id: vehicleId }, include: { qr: { select: { token: true, scanCount: true } } } });
  await assertVehicleAccess(req, vehicle, { write: false });
  const activeTrip = await prisma.trip.findFirst({ where: { vehicleId, deletedAt: null, status: { in: ACTIVE_TRIP_STATUSES } }, orderBy: { updatedAt: 'desc' } });
  const completedTrips = await prisma.trip.findMany({ where: { vehicleId, deletedAt: null, status: 'COMPLETED' }, orderBy: { actualArrival: 'desc' }, take: 100 });
  const allTripIds = [activeTrip?.id, ...completedTrips.map((t) => t.id)].filter(Boolean);
  const routeIds = [...new Set([activeTrip?.routeId, ...completedTrips.map((t) => t.routeId)].filter(Boolean))];
  const clientIds = [...new Set([activeTrip?.clientId, ...completedTrips.map((t) => t.clientId)].filter(Boolean))];
  const [trailerAssignment, driver, routes, clients, locations, updates, fuelTx, earnings, loading, offloading, odometers, tripFuelPoints, workshop] = await Promise.all([
    prisma.vehicleTrailerAssignment.findFirst({ where: { vehicleId, unassignedAt: null }, orderBy: { assignedAt: 'desc' } }),
    vehicle.assignedDriverId ? prisma.driverProfile.findUnique({ where: { id: vehicle.assignedDriverId } }) : null,
    routeIds.length ? prisma.route.findMany({ where: { id: { in: routeIds } } }) : [],
    clientIds.length ? prisma.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, name: true } }) : [],
    prisma.locationPing.findMany({ where: { vehicleId }, orderBy: { createdAt: 'desc' }, take: 50 }),
    allTripIds.length ? prisma.tripDailyUpdate.findMany({ where: { tripId: { in: allTripIds } }, orderBy: { updateDate: 'desc' }, take: 250 }) : [],
    prisma.fuelTransaction.findMany({ where: { vehicleId }, orderBy: { filledAt: 'desc' }, take: 500 }),
    allTripIds.length ? prisma.fleetEarning.findMany({ where: { tripId: { in: allTripIds } }, orderBy: { createdAt: 'desc' }, take: 500 }) : [],
    activeTrip ? prisma.loadingRecord.findFirst({ where: { tripId: activeTrip.id }, orderBy: { createdAt: 'desc' } }) : null,
    activeTrip ? prisma.offloadingRecord.findFirst({ where: { tripId: activeTrip.id }, orderBy: { createdAt: 'desc' } }) : null,
    prisma.vehicleOdometerEntry.findMany({ where: { vehicleId }, orderBy: { createdAt: 'desc' }, take: 100 }).catch(() => []),
    activeTrip ? prisma.tripFuelPoint.findMany({ where: { tripId: activeTrip.id }, orderBy: { sequence: 'asc' } }).catch(() => []) : [],
    buildMaintenanceHistory(vehicleId, req.user),
  ]);
  const trailer = trailerAssignment ? await prisma.trailer.findUnique({ where: { id: trailerAssignment.trailerId } }) : null;
  let driverEmployee = null;
  if (driver?.employeeId) driverEmployee = await prisma.employee.findUnique({ where: { id: driver.employeeId }, select: { id: true, employeeNo: true, firstName: true, middleName: true, lastName: true, personalPhone: true, profilePhotoUrl: true, passportNumber: true } });
  const routeMap = new Map(routes.map((x) => [x.id, x]));
  const clientMap = new Map(clients.map((x) => [x.id, x]));
  const latestUpdate = activeTrip ? updates.find((x) => x.tripId === activeTrip.id) || null : null;
  const currentFuel = activeTrip ? fuelTx.filter((x) => x.tripId === activeTrip.id) : [];
  const allocated = num(activeTrip?.fuelAllocationLitres);
  const issued = currentFuel.reduce((sum, x) => sum + num(x.litres), 0);
  const tripEarnings = activeTrip ? earnings.filter((x) => x.tripId === activeTrip.id) : [];
  const paidMileage = tripEarnings.filter((x) => x.status === 'PAID' && MILEAGE_EARNING_KINDS.has(x.kind)).reduce((sum, x) => sum + num(x.amount), 0);
  const currentRoute = activeTrip?.routeId ? routeMap.get(activeTrip.routeId) : null;
  const routeAnalytics = completedTrips.map((trip) => {
    const tx = fuelTx.filter((x) => x.tripId === trip.id);
    const litres = tx.reduce((sum, x) => sum + num(x.litres), 0);
    const route = trip.routeId ? routeMap.get(trip.routeId) : null;
    const distance = num(trip.standardDistanceKm || route?.distanceKm);
    return { tripId: trip.id, tripNumber: trip.number, routeId: trip.routeId, routeName: route?.name || [trip.origin, trip.destination].filter(Boolean).join(' → '), distanceKm: distance, litres, kmPerLitre: litres > 0 && distance > 0 ? Math.round((distance / litres) * 100) / 100 : null };
  });
  const routeGroups = new Map();
  for (const row of routeAnalytics) {
    const key = row.routeId || row.routeName || 'CUSTOM';
    if (!routeGroups.has(key)) routeGroups.set(key, { routeId: row.routeId, routeName: row.routeName || 'Custom route', trips: 0, distanceKm: 0, litres: 0 });
    const g = routeGroups.get(key); g.trips += 1; g.distanceKm += row.distanceKm; g.litres += row.litres;
  }
  const byRoute = [...routeGroups.values()].map((g) => ({ ...g, kmPerLitre: g.litres > 0 ? Math.round((g.distanceKm / g.litres) * 100) / 100 : null }));
  const readiness = await getOperationalReadiness({
    companyId: vehicle.companyId, vehicleId: vehicle.id, trailerId: trailer?.id || null, driverId: driver?.id || null,
    routeId: activeTrip?.routeId || null, operation: activeTrip?.complianceOperation || null, expectedArrival: activeTrip?.expectedArrival || null,
  }).catch(() => null);
  return {
    vehicle: { ...vehicle, imageUrl: vehicle.primaryPhotoUrl || photoFromJson(vehicle.photos) },
    trailer,
    driver: driver ? {
      ...driver,
      displayName: driverDisplay(driver, driverEmployee),
      phone: driverPhone(driver, driverEmployee),
      profilePhotoUrl: driver.profilePhotoUrl || driverEmployee?.profilePhotoUrl || null,
      employeeNo: driverEmployee?.employeeNo || null,
      hrPassportNumber: driverEmployee?.passportNumber || null,
    } : null,
    activeTrip: activeTrip ? {
      ...activeTrip,
      // Start / end point and planned distance, whichever way the trip was created.
      origin: activeTrip.origin || activeTrip.loadingPoint || null,
      destination: activeTrip.destination || activeTrip.offloadingPoint || null,
      routeDistanceKm: num(activeTrip.standardDistanceKm || currentRoute?.distanceKm) || null,
      route: currentRoute,
      client: activeTrip.clientId ? clientMap.get(activeTrip.clientId) || null : null,
      loading,
      offloading,
      latestUpdate,
      cargoMetrics: driverCargoMetrics(activeTrip, loading, offloading,
        (await prisma.tripDailyUpdate.findFirst({ where: { tripId: activeTrip.id, status: 'LOADING' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }))?.createdAt),
      milestones: {
        dispatchAt: activeTrip.actualDeparture,
        loadedAt: loading?.loadedAt || null,
        borderArrivalAt: activeTrip.borderArrivalAt,
        borderExitAt: activeTrip.borderExitAt,
        offloadingSiteArrivalAt: activeTrip.offloadingSiteArrivalAt || activeTrip.actualArrival,
        offloadingStartAt: offloading?.offloadStart || null,
        offloadingEndAt: offloading?.offloadEnd || null,
      },
      fuel: { allocatedLitres: allocated, issuedLitres: issued, remainingLitres: Math.max(0, allocated - issued), percentage: allocated > 0 ? Math.min(100, Math.round((issued / allocated) * 1000) / 10) : 0 },
      mileage: { allocated: num(activeTrip.mileageAllowance) + num(activeTrip.returnMileageAllowance), paid: paidMileage, currency: activeTrip.currency || 'TZS' },
      fuelPoints: tripFuelPoints,
      overstay: computeTripOverstay(activeTrip, currentRoute),
    } : null,
    currentLocation: (latestUpdate?.currentLocation || latestUpdate?.currentRegion) ? {
      label: [latestUpdate?.currentLocation, latestUpdate?.currentRegion].filter(Boolean).join(', '),
      gpsLat: latestUpdate?.gpsLat ?? locations[0]?.gpsLat ?? null,
      gpsLng: latestUpdate?.gpsLng ?? locations[0]?.gpsLng ?? null,
      at: latestUpdate?.updateDate || locations[0]?.createdAt || null,
      source: latestUpdate ? 'DRIVER_UPDATE' : 'TRACKING',
    } : locations[0] ? { label: null, gpsLat: locations[0].gpsLat, gpsLng: locations[0].gpsLng, at: locations[0].createdAt, source: locations[0].source } : null,
    tripHistory: completedTrips.map((trip) => ({ ...trip, route: trip.routeId ? routeMap.get(trip.routeId) || null : null, client: trip.clientId ? clientMap.get(trip.clientId) || null : null })),
    completedTripCount: await prisma.trip.count({ where: { vehicleId, deletedAt: null, status: 'COMPLETED' } }),
    maintenance: workshop,
    odometerHistory: odometers,
    fuelEfficiency: fuelEfficiency(fuelTx),
    routeFuelEfficiency: byRoute.sort((a, b) => b.trips - a.trips),
    readiness,
  };
}


function operationalAttention(row) {
  if (!row?.driver || !row?.trailer) return true;
  if (row.readiness && (!row.readiness.eligible || row.readiness.status === 'WARNING')) return true;
  if (row.trip?.expectedArrival && new Date(row.trip.expectedArrival) < new Date()) return true;
  if (row.trip && row.currentLocation?.at && (Date.now() - new Date(row.currentLocation.at).getTime()) > 8 * 3600000) return true;
  return false;
}

// GET /fleet/my-fleet — role-aware operational board. TCs see permanent trucks,
// outgoing handovers (read-only) and accepted incoming handovers grouped by source.
//
// Performance: everything is batched. The latest ping / journey update per
// truck is read with DISTINCT ON, and readiness for the whole board comes from
// a fixed number of queries per company (getControlTowerReadiness) instead of
// ~15 per truck. Managers' boards (every truck) are cached briefly per viewer;
// `?fresh=1` rebuilds. TC boards are small and always live.
// TC boards are cached per coordinator for 30s and served stale (while rebuilding
// behind) for up to 5 minutes, so opening the desk is instant. `fresh=1` — sent by
// Refresh and after every action on the desk — drops the entry and rebuilds it.
const TC_BOARD_CACHE = { staleWhileRevalidate: 5 * 60_000 };
export const myFleet = asyncHandler(async (req, res) => {
  const fresh = req.query?.fresh === '1' || req.query?.fresh === 'true';
  const isTc = req.user.role === 'TRANSPORT_COORDINATOR';
  const mine = req.query?.mine === '1' || req.query?.mine === 'true';
  const key = `myfleet:${req.user.id}:${req.actingCompanyId || 'ALL'}${mine ? ':mine' : ''}`;
  if (fresh) invalidate(key);
  const data = await cached(key, isTc ? 30_000 : TTL.DASHBOARD, () => buildMyFleet(req), isTc ? TC_BOARD_CACHE : DASHBOARD_CACHE);
  res.json({ success: true, data });
});

async function latestPingByVehicle(vehicleIds) {
  if (!vehicleIds.length) return [];
  return prisma.$queryRaw`
    SELECT DISTINCT ON ("vehicleId") "vehicleId", "gpsLat", "gpsLng", "createdAt"
    FROM "LocationPing" WHERE "vehicleId" = ANY(${vehicleIds}::text[])
    ORDER BY "vehicleId", "createdAt" DESC`;
}

async function latestUpdateByTrip(tripIds) {
  if (!tripIds.length) return [];
  return prisma.$queryRaw`
    SELECT DISTINCT ON ("tripId") "tripId", "currentLocation", "currentRegion", "gpsLat", "gpsLng", "updateDate"
    FROM "TripDailyUpdate" WHERE "tripId" = ANY(${tripIds}::text[])
    ORDER BY "tripId", "updateDate" DESC`;
}

/** The last seven days, oldest first: safaris started, and safaris completed, each day. */
export function tripActivityFor(trips = [], now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Array.from({ length: 7 }, (_, i) => {
    const day = new Date(today.getTime() - (6 - i) * 864e5);
    const next = new Date(day.getTime() + 864e5);
    const inDay = (d) => d && new Date(d) >= day && new Date(d) < next;
    return {
      date: day.toISOString(),
      started: trips.filter((t) => inDay(t.actualDeparture)).length,
      completed: trips.filter((t) => t.status === 'COMPLETED' && inDay(t.closedAt || t.actualArrival || t.updatedAt)).length,
    };
  });
}

const EMPTY_BOARD = { summary: {}, groups: { permanent: [], handoverIn: [], handedOut: [] }, rows: [] };

async function buildMyFleet(req) {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const tc = await coordinatorVisibility(req);
  let where = { ...scope, deletedAt: null, isActive: true };
  let incoming = []; let outgoing = [];
  if (tc) {
    incoming = tc.incoming; outgoing = tc.outgoing;
    const incomingIds = incoming.map((x) => x.vehicleId);
    where = {
      ...scope, deletedAt: null, isActive: true,
      OR: [{ assignedCoordinatorId: tc.employee.id }, ...(incomingIds.length ? [{ id: { in: incomingIds } }] : [])],
    };
  } else if (req.query?.mine === '1' || req.query?.mine === 'true') {
    // "My Trucks": only trucks this person is the coordinator of — none for
    // someone who coordinates no trucks, never the whole fleet.
    const employee = await employeeForUser(req.user.id);
    if (!employee) return { ...EMPTY_BOARD, generatedAt: new Date() };
    where = { ...scope, deletedAt: null, isActive: true, assignedCoordinatorId: employee.id };
  }
  const vehicles = await prisma.vehicle.findMany({ where, orderBy: { registrationNumber: 'asc' }, include: { qr: { select: { token: true } } } });
  const vehicleIds = vehicles.map((x) => x.id);
  if (!vehicleIds.length) return { ...EMPTY_BOARD, generatedAt: new Date() };

  const trips = await prisma.trip.findMany({ where: { vehicleId: { in: vehicleIds }, deletedAt: null, status: { in: ACTIVE_TRIP_STATUSES } }, orderBy: { updatedAt: 'desc' } });
  const tripByVehicle = new Map(); for (const trip of trips) if (!tripByVehicle.has(trip.vehicleId)) tripByVehicle.set(trip.vehicleId, trip);
  const tripIds = trips.map((x) => x.id);
  const driverIds = [...new Set(vehicles.map((x) => x.assignedDriverId).filter(Boolean).concat(trips.map((x) => x.driverId).filter(Boolean)))];
  const routeIds = [...new Set(trips.map((x) => x.routeId).filter(Boolean))];
  const clientIds = [...new Set(trips.map((x) => x.clientId).filter(Boolean))];

  const [assignments, drivers, routes, clients, updates, locations, fuelRows, earnings, completedCounts, loadingRows, offloadingRows, fuelPoints] = await Promise.all([
    prisma.vehicleTrailerAssignment.findMany({ where: { vehicleId: { in: vehicleIds }, unassignedAt: null }, orderBy: { assignedAt: 'desc' } }),
    driverIds.length ? prisma.driverProfile.findMany({ where: { id: { in: driverIds } } }) : [],
    routeIds.length ? prisma.route.findMany({ where: { id: { in: routeIds } } }) : [],
    clientIds.length ? prisma.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, name: true } }) : [],
    // Prisma's `distinct` de-duplicates in JS after loading every row, which
    // for pings is the whole GPS history. DISTINCT ON reads one row each.
    latestUpdateByTrip(tripIds),
    latestPingByVehicle(vehicleIds),
    tripIds.length ? prisma.fuelTransaction.groupBy({ by: ['tripId'], where: { tripId: { in: tripIds } }, _sum: { litres: true, totalAmount: true } }) : [],
    tripIds.length ? prisma.fleetEarning.findMany({ where: { tripId: { in: tripIds } }, select: { tripId: true, kind: true, amount: true, status: true, currency: true } }) : [],
    prisma.trip.groupBy({ by: ['vehicleId'], where: { vehicleId: { in: vehicleIds }, deletedAt: null, status: 'COMPLETED' }, _count: { _all: true } }),
    tripIds.length ? prisma.loadingRecord.findMany({ where: { tripId: { in: tripIds } }, orderBy: { createdAt: 'desc' }, select: { tripId: true, loadedAt: true } }) : [],
    tripIds.length ? prisma.offloadingRecord.findMany({ where: { tripId: { in: tripIds } }, orderBy: { createdAt: 'desc' }, select: { tripId: true, offloadStart: true, offloadEnd: true } }) : [],
    tripIds.length ? prisma.tripFuelPoint.findMany({ where: { tripId: { in: tripIds } }, orderBy: [{ tripId: 'asc' }, { sequence: 'asc' }] }).catch(() => []) : [],
  ]);
  const trailerIds = [...new Set(assignments.map((x) => x.trailerId))];
  const employeeIds = [...new Set(drivers.map((x) => x.employeeId).filter(Boolean))];
  const sourceIds = [...new Set(incoming.map((x) => x.originalCoordinatorId).concat(outgoing.map((x) => x.temporaryCoordinatorId)).filter(Boolean))];
  const [trailers, employees, sourceEmployees] = await Promise.all([
    trailerIds.length ? prisma.trailer.findMany({ where: { id: { in: trailerIds } } }) : [],
    employeeIds.length ? prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, employeeNo: true, firstName: true, middleName: true, lastName: true, personalPhone: true, profilePhotoUrl: true, userId: true } }) : [],
    sourceIds.length ? prisma.employee.findMany({ where: { id: { in: sourceIds } }, select: { id: true, firstName: true, lastName: true } }) : [],
  ]);

  const map = (rows) => new Map(rows.map((x) => [x.id, x]));
  const dMap = map(drivers); const eMap = map(employees); const rMap = map(routes); const cMap = map(clients); const trMap = map(trailers); const sourceMap = map(sourceEmployees);
  const assignmentMap = new Map(); for (const a of assignments) if (!assignmentMap.has(a.vehicleId)) assignmentMap.set(a.vehicleId, a);
  const updateMap = new Map(updates.map((x) => [x.tripId, x])); const locationMap = new Map(locations.map((x) => [x.vehicleId, x]));
  const fuelMap = new Map(fuelRows.filter((x) => x.tripId).map((x) => [x.tripId, x]));
  const countMap = new Map(completedCounts.filter((x) => x.vehicleId).map((x) => [x.vehicleId, x._count?._all || 0]));
  const loadingMap = new Map(); for (const x of loadingRows) if (!loadingMap.has(x.tripId)) loadingMap.set(x.tripId, x);
  const offloadingMap = new Map(); for (const x of offloadingRows) if (!offloadingMap.has(x.tripId)) offloadingMap.set(x.tripId, x);
  const pointsMap = new Map(); for (const x of fuelPoints) { if (!pointsMap.has(x.tripId)) pointsMap.set(x.tripId, []); pointsMap.get(x.tripId).push(x); }
  const earningsMap = new Map();
  for (const x of earnings) { if (!MILEAGE_EARNING_KINDS.has(x.kind)) continue; if (!earningsMap.has(x.tripId)) earningsMap.set(x.tripId, { paid: 0, all: 0, currency: x.currency || 'TZS' }); const g = earningsMap.get(x.tripId); g.all += num(x.amount); if (x.status === 'PAID') g.paid += num(x.amount); }
  const incomingMap = new Map(incoming.map((x) => [x.vehicleId, x])); const outgoingMap = new Map(outgoing.map((x) => [x.vehicleId, x]));

  const rows = vehicles.map((vehicle) => {
    const trip = tripByVehicle.get(vehicle.id) || null; const driver = dMap.get(trip?.driverId || vehicle.assignedDriverId) || null; const employee = driver?.employeeId ? eMap.get(driver.employeeId) : null;
    const a = assignmentMap.get(vehicle.id); const trailer = a ? trMap.get(a.trailerId) : null; const route = trip?.routeId ? rMap.get(trip.routeId) : null; const client = trip?.clientId ? cMap.get(trip.clientId) : null;
    const update = trip ? updateMap.get(trip.id) : null; const loc = locationMap.get(vehicle.id) || null; const fuel = trip ? fuelMap.get(trip.id) : null; const earning = trip ? earningsMap.get(trip.id) : null; const loading = trip ? loadingMap.get(trip.id) : null; const offloading = trip ? offloadingMap.get(trip.id) : null;
    const allocation = num(trip?.fuelAllocationLitres); const used = num(fuel?._sum?.litres); const incomingCover = incomingMap.get(vehicle.id); const outgoingCover = outgoingMap.get(vehicle.id);
    const source = incomingCover ? sourceMap.get(incomingCover.originalCoordinatorId) : null; const recipient = outgoingCover ? sourceMap.get(outgoingCover.temporaryCoordinatorId) : null;
    return {
      vehicle: { id: vehicle.id, registrationNumber: vehicle.registrationNumber, make: vehicle.make, model: vehicle.model, status: vehicle.status, currentOdometer: vehicle.currentOdometer, imageUrl: vehicle.primaryPhotoUrl || photoFromJson(vehicle.photos), qrToken: vehicle.qr?.token || null },
      trailer: trailer ? { id: trailer.id, registrationNumber: trailer.registrationNumber, trailerType: trailer.trailerType } : null,
      driver: driver ? { id: driver.id, hasLogin: !!employee?.userId, displayName: driverDisplay(driver, employee), phone: driverPhone(driver, employee), licenceNumber: driver.licenceNumber, licenceClass: driver.licenceClass, licenceExpiry: driver.licenceExpiry, passportNumber: driver.passportNumber, passportExpiry: driver.passportExpiry, profilePhotoUrl: driver.profilePhotoUrl || employee?.profilePhotoUrl || null } : null,
      trip: trip ? {
        id: trip.id, number: trip.number, status: trip.status, routeId: trip.routeId, routeName: route?.name || null, origin: trip.origin || trip.loadingPoint || null, destination: trip.destination || trip.offloadingPoint || null,
        routeDistanceKm: num(trip.standardDistanceKm || route?.distanceKm), clientId: trip.clientId || null, clientName: client?.name || null, cargoDescription: trip.cargoDescription, cargoCategory: trip.cargoCategory, loadedTonnes: trip.loadedTonnes == null ? null : num(trip.loadedTonnes), offloadedTonnes: trip.offloadedTonnes == null ? null : num(trip.offloadedTonnes), tonnageDifference: trip.loadedTonnes != null && trip.offloadedTonnes != null ? Math.round((num(trip.loadedTonnes) - num(trip.offloadedTonnes)) * 100) / 100 : null,
        dispatchAt: trip.actualDeparture, loadedAt: loading?.loadedAt || trip.loadedTonnesEnteredAt || null, borderArrivalAt: trip.borderArrivalAt, borderExitAt: trip.borderExitAt,
        offloadingSiteArrivalAt: trip.offloadingSiteArrivalAt || trip.actualArrival, offloadStartAt: offloading?.offloadStart || null, offloadEndAt: offloading?.offloadEnd || null,
        expectedDeparture: trip.expectedDeparture, expectedLoadingAt: trip.expectedLoadingAt, expectedBorderArrival: trip.expectedBorderArrival, expectedBorderExit: trip.expectedBorderExit, expectedOffloadingAt: trip.expectedOffloadingAt, expectedArrival: trip.expectedArrival,
        mileageAllowance: num(trip.mileageAllowance), returnMileageAllowance: num(trip.returnMileageAllowance), mileageAllocated: num(trip.mileageAllowance) + num(trip.returnMileageAllowance), mileageReceived: earning?.paid || 0, currency: trip.currency || earning?.currency || 'TZS',
        fuel: { allocatedLitres: allocation, usedLitres: used, remainingLitres: Math.max(0, allocation - used), percentage: allocation > 0 ? Math.min(100, Math.round((used / allocation) * 1000) / 10) : 0, points: pointsMap.get(trip.id) || [] },
      } : null,
      currentLocation: (update?.currentLocation || update?.currentRegion) ? { label: [update?.currentLocation, update?.currentRegion].filter(Boolean).join(', '), gpsLat: update?.gpsLat ?? loc?.gpsLat ?? null, gpsLng: update?.gpsLng ?? loc?.gpsLng ?? null, at: update?.updateDate || loc?.createdAt || null } : loc ? { label: null, gpsLat: loc.gpsLat, gpsLng: loc.gpsLng, at: loc.createdAt } : null,
      completedTrips: countMap.get(vehicle.id) || 0,
      responsibility: incomingCover?.team ? { type: 'TEAM', operational: true, sourceCoordinatorId: incomingCover.originalCoordinatorId, sourceCoordinatorName: source ? `${source.firstName} ${source.lastName}` : 'Transport Coordinator' }
        : incomingCover ? { type: 'HANDOVER_IN', operational: true, sourceCoordinatorId: incomingCover.originalCoordinatorId, sourceCoordinatorName: source ? `${source.firstName} ${source.lastName}` : 'Transport Coordinator', endDate: incomingCover.invite?.handover?.endDate || null }
        : outgoingCover ? { type: 'HANDED_OUT', operational: false, recipientCoordinatorId: outgoingCover.temporaryCoordinatorId, recipientCoordinatorName: recipient ? `${recipient.firstName} ${recipient.lastName}` : 'Transport Coordinator', endDate: outgoingCover.invite?.handover?.endDate || null }
          : { type: 'PERMANENT', operational: true },
    };
  });
  // V22: surface the same cross-module readiness engine directly in My Fleet.
  // A fixed number stay in flight at once so a TC with many trucks does not
  // overwhelm PostgreSQL, but — unlike sequential batches of 8 — a fast truck
  // never waits on the slowest one in its batch before the next one starts.
  // Same readiness engine, evaluated for the live trip's driver/trailer/route,
  // in one batch per company. Only the fields the boards use are kept.
  const overrides = new Map(rows.map((row) => [row.vehicle.id, {
    driverId: row.driver?.id || null, trailerId: row.trailer?.id || null, routeId: row.trip?.routeId || null,
    operation: tripByVehicle.get(row.vehicle.id)?.complianceOperation || null, expectedArrival: row.trip?.expectedArrival || null,
  }]));
  const byCompany = new Map();
  for (const v of vehicles) {
    if (!byCompany.has(v.companyId)) byCompany.set(v.companyId, []);
    byCompany.get(v.companyId).push(v.id);
  }
  const vehicleById = new Map(vehicles.map((v) => [v.id, v]));
  const assignmentsByCompany = new Map();
  for (const assignment of assignments) {
    const companyId = vehicleById.get(assignment.vehicleId)?.companyId;
    if (companyId == null) continue;
    if (!assignmentsByCompany.has(companyId)) assignmentsByCompany.set(companyId, []);
    assignmentsByCompany.get(companyId).push(assignment);
  }
  const readinessByVehicle = new Map();
  await mapLimit([...byCompany.entries()], 3, async ([companyId, ids]) => {
    const companyVehicles = ids.map((id) => vehicleById.get(id));
    const results = await getControlTowerReadiness(companyId, ids, {
      overrides, routes: rMap, vehicles: companyVehicles, assignments: assignmentsByCompany.get(companyId) || [],
    }).catch(() => []);
    for (const r of results) readinessByVehicle.set(r.vehicleId, r);
  });
  const slimIssue = ({ source, code, level, title, reason, blocksTrip }) => ({ source, code, level, title, reason, blocksTrip });
  for (const row of rows) {
    const r = readinessByVehicle.get(row.vehicle.id);
    row.readiness = r ? {
      status: r.status, score: r.score, eligible: r.eligible, operation: r.operation,
      blockers: r.blockers.slice(0, 8).map(slimIssue), warnings: r.warnings.slice(0, 8).map(slimIssue),
    } : null;
  }
  // A TC workspace contains only trucks they can operate right now. Permanent
  // trucks handed to another coordinator are intentionally excluded until the
  // management-controlled cover ends. Incoming management cover is treated as
  // current responsibility and appears in the same operational list.
  const visibleRows = tc ? rows.filter((x) => x.responsibility?.operational !== false) : rows;
  const handoverGroups = new Map();
  visibleRows.filter((x) => x.responsibility.type === 'HANDOVER_IN').forEach((row) => {
    const key = row.responsibility.sourceCoordinatorId; if (!handoverGroups.has(key)) handoverGroups.set(key, { sourceCoordinatorId: key, sourceCoordinatorName: row.responsibility.sourceCoordinatorName, trucks: [] }); handoverGroups.get(key).trucks.push(row);
  });
  const permanent = visibleRows.filter((x) => x.responsibility.type === 'PERMANENT');
  const teamShared = visibleRows.filter((x) => x.responsibility.type === 'TEAM');
  const uniqueDrivers = new Set(visibleRows.map((x) => x.driver?.id).filter(Boolean));
  const attentionTrucks = visibleRows.filter((x) => operationalAttention(x)).length;
  return {
    generatedAt: new Date(),
    summary: {
      trucks: visibleRows.length, drivers: uniqueDrivers.size, permanent: permanent.length, team: teamShared.length, handoverIn: visibleRows.length - permanent.length - teamShared.length, handedOut: 0,
      activeTrips: visibleRows.filter((x) => x.trip).length, completedTrips: visibleRows.reduce((s, x) => s + x.completedTrips, 0), attentionTrucks,
      dashboardMileageKm: visibleRows.reduce((s, x) => s + num(x.vehicle.currentOdometer), 0),
      activeRouteDistanceKm: visibleRows.reduce((s, x) => s + num(x.trip?.routeDistanceKm), 0),
      fuelAllocatedLitres: visibleRows.reduce((s, x) => s + num(x.trip?.fuel?.allocatedLitres), 0), fuelUsedLitres: visibleRows.reduce((s, x) => s + num(x.trip?.fuel?.usedLitres), 0),
      mileageAllocatedMoney: visibleRows.reduce((s, x) => s + num(x.trip?.mileageAllocated), 0), mileageReceivedMoney: visibleRows.reduce((s, x) => s + num(x.trip?.mileageReceived), 0),
      readyTrucks: visibleRows.filter((x) => x.readiness?.status === 'READY').length, warningTrucks: visibleRows.filter((x) => x.readiness?.status === 'WARNING').length,
      heldTrucks: visibleRows.filter((x) => x.readiness && !x.readiness.eligible).length,
    },
    team: tc ? await coordinatorTeamSummary(tc.employee.id) : null,
    groups: { permanent, team: teamShared, handoverIn: [...handoverGroups.values()].sort((a, b) => a.sourceCoordinatorName.localeCompare(b.sourceCoordinatorName)), handedOut: [] },
    rows: visibleRows,
  };
}

// GET /fleet/my-fleet/vehicles-lite — a lightweight truck (+ current trailer)
// picker for forms outside Fleet itself (e.g. Report an Issue), scoped the
// same way as My Transport Desk: a TC only sees trucks under their current
// operational responsibility; every other role sees their company's fleet.
export const myFleetVehiclesLite = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const tc = await coordinatorVisibility(req);
  let where = { ...scope, deletedAt: null, isActive: true };
  if (tc) {
    const incomingIds = tc.incoming.map((x) => x.vehicleId);
    where = {
      ...scope, deletedAt: null, isActive: true,
      OR: [{ assignedCoordinatorId: tc.employee.id }, ...(incomingIds.length ? [{ id: { in: incomingIds } }] : [])],
    };
  }
  let vehicles = await prisma.vehicle.findMany({
    where,
    select: { id: true, registrationNumber: true, make: true, model: true },
    orderBy: { registrationNumber: 'asc' },
    take: 2000,
  });
  if (tc) {
    const handedOut = new Set(tc.outgoing.map((x) => x.vehicleId));
    vehicles = vehicles.filter((v) => !handedOut.has(v.id));
  }
  const vehicleIds = vehicles.map((v) => v.id);
  const trailerAssignments = vehicleIds.length
    ? await prisma.vehicleTrailerAssignment.findMany({
      where: { vehicleId: { in: vehicleIds }, unassignedAt: null },
      orderBy: { assignedAt: 'desc' },
      select: { vehicleId: true, trailerId: true },
    })
    : [];
  const currentTrailerIdByVehicle = new Map();
  for (const a of trailerAssignments) if (!currentTrailerIdByVehicle.has(a.vehicleId)) currentTrailerIdByVehicle.set(a.vehicleId, a.trailerId);
  const trailerIds = [...new Set([...currentTrailerIdByVehicle.values()].filter(Boolean))];
  const trailers = trailerIds.length ? await prisma.trailer.findMany({ where: { id: { in: trailerIds } }, select: { id: true, registrationNumber: true } }) : [];
  const trailerRegByid = new Map(trailers.map((t) => [t.id, t.registrationNumber]));
  res.json({ success: true, data: vehicles.map((v) => ({ ...v, trailerRegistrationNumber: trailerRegByid.get(currentTrailerIdByVehicle.get(v.id)) || null })) });
});

// GET /fleet/my-fleet/safari-report — modern milestone + tonnage report scoped to
// the coordinator's current operational trucks. This deliberately does not open
// the general Fleet trip register to Transport Coordinators.
async function buildSafariReport(req) {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const tc = await coordinatorVisibility(req);
  let vehicleWhere = { ...scope, deletedAt: null, isActive: true };
  if (tc) {
    const incomingIds = tc.incoming.map((x) => x.vehicleId);
    vehicleWhere = {
      ...scope, deletedAt: null, isActive: true,
      OR: [{ assignedCoordinatorId: tc.employee.id }, ...(incomingIds.length ? [{ id: { in: incomingIds } }] : [])],
    };
  }
  const vehicles = await prisma.vehicle.findMany({
    where: vehicleWhere,
    select: { id: true, registrationNumber: true, assignedCoordinatorId: true },
    orderBy: { registrationNumber: 'asc' },
  });
  const handedOut = new Set(tc ? tc.outgoing.map((x) => x.vehicleId) : []);
  const visibleVehicles = tc ? vehicles.filter((v) => !handedOut.has(v.id)) : vehicles;
  const vehicleIds = visibleVehicles.map((v) => v.id);
  if (!vehicleIds.length) return { generatedAt: new Date(), rows: [], summary: { safaris: 0, completed: 0, withTonnageDifference: 0, byStage: stageCounts([]) } };

  const from = req.query.from ? new Date(req.query.from) : null;
  const to = req.query.to ? new Date(req.query.to) : null;
  const dateWhere = {};
  if (from && !Number.isNaN(from.getTime())) dateWhere.gte = from;
  if (to && !Number.isNaN(to.getTime())) { to.setHours(23, 59, 59, 999); dateWhere.lte = to; }
  const trips = await prisma.trip.findMany({
    where: {
      vehicleId: { in: vehicleIds }, deletedAt: null,
      ...(Object.keys(dateWhere).length ? { createdAt: dateWhere } : {}),
    },
    orderBy: { createdAt: 'desc' }, take: 500,
  });
  const tripIds = trips.map((t) => t.id);
  const trailerIds = [...new Set(trips.map((t) => t.trailerId).filter(Boolean))];
  const driverIds = [...new Set(trips.map((t) => t.driverId).filter(Boolean))];
  const clientIds = [...new Set(trips.map((t) => t.clientId).filter(Boolean))];
  const [trailers, drivers, loadingRows, offloadingRows, clients] = await Promise.all([
    trailerIds.length ? prisma.trailer.findMany({ where: { id: { in: trailerIds } }, select: { id: true, registrationNumber: true, trailerType: true } }) : [],
    driverIds.length ? prisma.driverProfile.findMany({ where: { id: { in: driverIds } }, select: { id: true, employeeId: true, operationalName: true, operationalPhone: true, externalName: true, externalPhone: true } }) : [],
    tripIds.length ? prisma.loadingRecord.findMany({ where: { tripId: { in: tripIds } }, orderBy: { createdAt: 'desc' } }) : [],
    tripIds.length ? prisma.offloadingRecord.findMany({ where: { tripId: { in: tripIds } }, orderBy: { createdAt: 'desc' } }) : [],
    clientIds.length ? prisma.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, name: true } }) : [],
  ]);
  const clientMap = new Map(clients.map((c) => [c.id, c.name]));
  const employeeIds = [...new Set(drivers.map((d) => d.employeeId).filter(Boolean))];
  const employees = employeeIds.length ? await prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, firstName: true, middleName: true, lastName: true, personalPhone: true } }) : [];
  const vehicleMap = new Map(visibleVehicles.map((v) => [v.id, v]));
  const trailerMap = new Map(trailers.map((t) => [t.id, t]));
  const driverMap = new Map(drivers.map((d) => [d.id, d]));
  const employeeMap = new Map(employees.map((e) => [e.id, e]));
  const loadingMap = new Map(); for (const x of loadingRows) if (!loadingMap.has(x.tripId)) loadingMap.set(x.tripId, x);
  const offloadingMap = new Map(); for (const x of offloadingRows) if (!offloadingMap.has(x.tripId)) offloadingMap.set(x.tripId, x);

  const rows = trips.map((trip) => {
    const vehicle = vehicleMap.get(trip.vehicleId);
    const trailer = trip.trailerId ? trailerMap.get(trip.trailerId) : null;
    const driver = trip.driverId ? driverMap.get(trip.driverId) : null;
    const employee = driver?.employeeId ? employeeMap.get(driver.employeeId) : null;
    const loading = loadingMap.get(trip.id) || null;
    const offloading = offloadingMap.get(trip.id) || null;
    const loadedTonnes = trip.loadedTonnes == null ? null : num(trip.loadedTonnes);
    const offloadedTonnes = trip.offloadedTonnes != null ? num(trip.offloadedTonnes) : offloading?.offloadedTonnes != null ? num(offloading.offloadedTonnes) : null;
    const difference = loadedTonnes != null && offloadedTonnes != null ? Math.round((loadedTonnes - offloadedTonnes) * 100) / 100 : null;
    return {
      tripId: trip.id, tripNumber: trip.number, status: trip.status, stage: tripStage(trip.status),
      kind: trip.tripKind || null,
      allocatedAt: trip.allocationDate || trip.createdAt || null,
      client: trip.clientId ? clientMap.get(trip.clientId) || null : null,
      truck: vehicle?.registrationNumber || '—',
      trailer: trailer?.registrationNumber || '—', trailerType: trailer?.trailerType || null,
      driver: driver ? driverDisplay(driver, employee) : '—', driverPhone: driver ? driverPhone(driver, employee) : null,
      origin: trip.origin || trip.loadingPoint || null, destination: trip.destination || trip.offloadingPoint || null,
      cargo: trip.cargoDescription || trip.cargoCategory || null,
      loadedAt: loading?.loadedAt || trip.loadedTonnesEnteredAt || null,
      journeyStartedAt: trip.actualDeparture || null,
      borderArrivalAt: trip.borderArrivalAt || null,
      borderExitAt: trip.borderExitAt || null,
      destinationArrivalAt: trip.offloadingSiteArrivalAt || trip.actualArrival || null,
      offloadingStartedAt: offloading?.offloadStart || null,
      offloadingCompletedAt: offloading?.offloadEnd || null,
      loadedTonnes, offloadedTonnes, tonnageDifference: difference,
      createdAt: trip.createdAt, completedAt: trip.status === 'COMPLETED' ? (offloading?.offloadEnd || trip.actualArrival || trip.updatedAt) : null,
    };
  });

  return {
    generatedAt: new Date(),
    summary: {
      safaris: rows.length,
      completed: rows.filter((r) => r.status === 'COMPLETED').length,
      active: rows.filter((r) => ACTIVE_TRIP_STATUSES.includes(r.status)).length,
      withTonnageDifference: rows.filter((r) => r.tonnageDifference != null).length,
      loadedTonnes: Math.round(rows.reduce((sum, r) => sum + num(r.loadedTonnes), 0) * 100) / 100,
      offloadedTonnes: Math.round(rows.reduce((sum, r) => sum + num(r.offloadedTonnes), 0) * 100) / 100,
      netDifferenceTonnes: Math.round(rows.reduce((sum, r) => sum + num(r.tonnageDifference), 0) * 100) / 100,
      byStage: stageCounts(rows),
    },
    rows,
  };
}

export const mySafariReport = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await buildSafariReport(req) });
});

// GET /fleet/my-fleet/report.pdf — branded A4 landscape PDF of the Transport Desk:
// KPIs, current fleet (truck, trailer, driver, phone, journey, attention) and safari tonnage.
// Shared by the PDF and Excel exports so both always show the same data.
async function myFleetReportData(req) {
  const [fleet, safari] = await Promise.all([buildMyFleet(req), buildSafariReport(req)]);
  const firstVehicleId = fleet.rows?.[0]?.vehicle?.id;
  const companyId = req.actingCompanyId
    || (firstVehicleId ? (await prisma.vehicle.findUnique({ where: { id: firstVehicleId }, select: { companyId: true } }))?.companyId : null)
    || req.user.companyId;
  return { fleet, safari, context: await pdfContext(companyId) };
}

// GET /fleet/my-fleet/report.xlsx — same report as the PDF, as a branded workbook.
export const myFleetReportXlsx = asyncHandler(async (req, res) => {
  const { fleet, safari, context } = await myFleetReportData(req);
  const wb = await buildMyFleetWorkbook({ context, fleet, safari });
  await sendWorkbook(res, wb, `transport-desk-report-${new Date().toISOString().slice(0, 10)}.xlsx`);
});

export const myFleetReportPdf = asyncHandler(async (req, res) => {
  const { fleet, safari, context } = await myFleetReportData(req);
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margins: { top: 40, bottom: 20, left: 32, right: 32 }, bufferPages: true });
  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="transport-desk-report-${stamp}.pdf"`);
  doc.pipe(res);
  renderMyFleetReport(doc, { context, fleet, safari, preparedBy: req.user.email || req.user.username || req.user.id });
  doc.end();
});



function insightPeriodDays(value) {
  const n = Number(value || 30);
  return [7, 30, 90, 180, 365].includes(n) ? n : 30;
}

function startOfLocalDay(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

async function tcOperationalVehicles(req) {
  if (req.user.role !== 'TRANSPORT_COORDINATOR') throw ApiError.forbidden('This workspace is for Transport Coordinators');
  const tc = await coordinatorVisibility(req);
  if (!tc?.employee) throw ApiError.forbidden('Your Transport Coordinator login is not linked to an employee profile');
  const incomingIds = tc.incoming.map((x) => x.vehicleId);
  const candidates = await prisma.vehicle.findMany({
    where: {
      companyId: tc.employee.companyId, deletedAt: null, isActive: true,
      OR: [{ assignedCoordinatorId: tc.employee.id }, ...(incomingIds.length ? [{ id: { in: incomingIds } }] : [])],
    },
    select: { id: true, registrationNumber: true, status: true, currentOdometer: true, assignedDriverId: true, assignedCoordinatorId: true },
    orderBy: { registrationNumber: 'asc' },
  });
  const handedOut = new Set(tc.outgoing.map((x) => x.vehicleId));
  return { tc, vehicles: candidates.filter((v) => !handedOut.has(v.id)) };
}

function safeDelta(current, previous) {
  const d = num(current) - num(previous);
  return d > 0 && d <= 5000 ? d : 0;
}

function dayLabel(value) {
  const d = new Date(value);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

function stageBucket(trip, vehicle) {
  if (!trip) {
    if (vehicle?.status === 'UNDER_MAINTENANCE' || vehicle?.status === 'BREAKDOWN') return 'Maintenance';
    return vehicle?.status === 'AVAILABLE' ? 'Available' : 'Idle / other';
  }
  if (['READY_FOR_LOADING', 'LOADING', 'LOADED'].includes(trip.status)) return 'Loading';
  if (['DEPARTED', 'IN_TRANSIT', 'DELAYED', 'RETURN_JOURNEY'].includes(trip.status)) return 'On road';
  if (trip.status === 'AT_BORDER') return 'At border';
  if (['ARRIVED', 'OFFLOADING', 'DELIVERED'].includes(trip.status)) return 'Destination / offloading';
  return pretty(trip.status);
}

function clampScore(value, min = 0, max = 100) {
  if (value == null || !Number.isFinite(Number(value))) return null;
  return Math.max(min, Math.min(max, Math.round(Number(value))));
}

function scoreBand(score) {
  if (score == null) return 'NO_DATA';
  if (score >= 85) return 'EXCELLENT';
  if (score >= 70) return 'GOOD';
  if (score >= 55) return 'WATCH';
  return 'ATTENTION';
}

function weightedScore(components) {
  const usable = components.filter((x) => x.score != null && x.weight > 0);
  const totalWeight = usable.reduce((sum, x) => sum + x.weight, 0);
  if (!totalWeight) return null;
  return clampScore(usable.reduce((sum, x) => sum + (x.score * x.weight), 0) / totalWeight);
}

function severityPenalty(severity) {
  return ({ MINOR: 2, MODERATE: 5, SERIOUS: 10, CRITICAL: 18 })[severity] || 3;
}

function patrolPenalty(outcome, escalated) {
  if (escalated || outcome === 'ESCALATED') return 14;
  if (outcome === 'HELD') return 10;
  if (outcome === 'OBSERVATION') return 4;
  return 0;
}

function fineSafetyPenalty(category) {
  const key = String(category || '').toUpperCase();
  if (['DANGEROUS_DRIVING', 'OVERSPEEDING', 'OVERLOADING'].includes(key)) return 6;
  if (['WEIGHBRIDGE', 'PERMIT', 'DOCUMENTATION'].includes(key)) return 3;
  return 2;
}

// GET /fleet/my-fleet/insights — the TC analytics/report dataset. Every query is
// resolved from the trucks the coordinator can operate RIGHT NOW, including
// accepted temporary handovers and excluding trucks handed out to another TC.
// Insights are heavy (fuel, fines, mileage, scorecards) and change slowly: cache per
// viewer + period for 60s and serve stale while rebuilding for up to 10 minutes.
export const myFleetInsights = asyncHandler(async (req, res) => {
  const key = `myfleet-insights:${req.user.id}:${req.actingCompanyId || 'ALL'}:${insightPeriodDays(req.query.days)}`;
  if (req.query?.fresh === '1' || req.query?.fresh === 'true') invalidate(key);
  const data = await cached(key, 60_000, () => new Promise((resolve, reject) => {
    buildInsightsResponse(req, { json: (body) => resolve(body?.data ?? null), status() { return this; } }, reject);
  }), { staleWhileRevalidate: 10 * 60_000 });
  res.json({ success: true, data });
});

const buildInsightsResponse = asyncHandler(async (req, res) => {
  const { tc, vehicles } = await tcOperationalVehicles(req);
  const vehicleIds = vehicles.map((v) => v.id);
  const days = insightPeriodDays(req.query.days);
  const now = new Date();
  const from = startOfLocalDay(new Date(now.getTime() - (days - 1) * 86400000));
  if (!vehicleIds.length) return res.json({ success: true, data: { generatedAt: now, period: { days, from, to: now }, summary: {}, charts: {}, fines: [], mileage: [], expenses: [], overstay: [], routes: [], activeRefuelPlans: [], driverScorecards: [], nextActions: [] } });

  const trips = await prisma.trip.findMany({
    where: {
      vehicleId: { in: vehicleIds }, deletedAt: null,
      OR: [{ createdAt: { gte: from } }, { actualDeparture: { gte: from } }, { status: { in: ACTIVE_TRIP_STATUSES } }],
    },
    orderBy: { updatedAt: 'desc' }, take: 1500,
  });
  const tripIds = trips.map((t) => t.id);
  const activeTrips = trips.filter((t) => ACTIVE_TRIP_STATUSES.includes(t.status));
  const activeTripIds = activeTrips.map((t) => t.id);
  const routeIds = [...new Set(trips.map((t) => t.routeId).filter(Boolean))];
  const driverIds = [...new Set(trips.map((t) => t.driverId).filter(Boolean).concat(vehicles.map((v) => v.assignedDriverId).filter(Boolean)))];
  const currentDriverIds = [...new Set(vehicles.map((v) => v.assignedDriverId).filter(Boolean))];

  const [routes, fines, expenses, fuelTransactions, odometerPeriod, odometerBefore, tripFuelPoints, currentAssignments, locations, tripStatusHistory, patrolInspections, driverReports, tripViolations, postTripInspections, tripComplianceRows, manualOverstayRecords] = await Promise.all([
    routeIds.length ? prisma.route.findMany({ where: { id: { in: routeIds } }, include: { refuelPoints: { where: { isActive: true }, orderBy: { sequence: 'asc' } } } }) : [],
    prisma.fine.findMany({
      where: { companyId: tc.employee.companyId, vehicleId: { in: vehicleIds }, OR: [{ fineDate: { gte: from } }, { fineDate: null, createdAt: { gte: from } }] },
      orderBy: [{ fineDate: 'desc' }, { createdAt: 'desc' }], take: 1000,
    }),
    prisma.tripExpense.findMany({
      where: { companyId: tc.employee.companyId, createdAt: { gte: from }, OR: [{ vehicleId: { in: vehicleIds } }, ...(tripIds.length ? [{ tripId: { in: tripIds } }] : [])] },
      orderBy: { createdAt: 'desc' }, take: 1500,
    }),
    prisma.fuelTransaction.findMany({ where: { companyId: tc.employee.companyId, vehicleId: { in: vehicleIds }, filledAt: { gte: from } }, orderBy: { filledAt: 'asc' }, take: 3000 }),
    prisma.vehicleOdometerEntry.findMany({ where: { companyId: tc.employee.companyId, vehicleId: { in: vehicleIds }, createdAt: { gte: from } }, orderBy: { createdAt: 'asc' }, take: 5000 }),
    prisma.vehicleOdometerEntry.findMany({ where: { companyId: tc.employee.companyId, vehicleId: { in: vehicleIds }, createdAt: { lt: from } }, orderBy: { createdAt: 'desc' }, take: Math.max(500, vehicleIds.length * 25) }),
    activeTripIds.length ? prisma.tripFuelPoint.findMany({ where: { companyId: tc.employee.companyId, tripId: { in: activeTripIds } }, orderBy: [{ tripId: 'asc' }, { sequence: 'asc' }] }).catch(() => []) : [],
    prisma.vehicleTrailerAssignment.findMany({ where: { vehicleId: { in: vehicleIds }, unassignedAt: null }, orderBy: { assignedAt: 'desc' } }),
    prisma.locationPing.findMany({ where: { vehicleId: { in: vehicleIds } }, orderBy: { createdAt: 'desc' }, distinct: ['vehicleId'] }),
    tripIds.length ? prisma.tripStatusHistory.findMany({ where: { tripId: { in: tripIds }, createdAt: { gte: from } }, orderBy: { createdAt: 'asc' } }) : [],
    currentDriverIds.length ? prisma.roadPatrolInspection.findMany({ where: { companyId: tc.employee.companyId, driverId: { in: currentDriverIds }, vehicleId: { in: vehicleIds }, createdAt: { gte: from } }, orderBy: { createdAt: 'desc' }, take: 1500 }) : [],
    currentDriverIds.length ? prisma.serviceReport.findMany({ where: { companyId: tc.employee.companyId, relatedDriverId: { in: currentDriverIds }, createdAt: { gte: from }, serviceArea: { in: ['SAFETY', 'HEALTH', 'ENVIRONMENT', 'QUALITY', 'FLEET'] } }, orderBy: { createdAt: 'desc' }, take: 1500 }) : [],
    currentDriverIds.length ? prisma.tripViolation.findMany({ where: { companyId: tc.employee.companyId, driverId: { in: currentDriverIds }, vehicleId: { in: vehicleIds }, createdAt: { gte: from } }, orderBy: { createdAt: 'desc' }, take: 2500 }) : [],
    currentDriverIds.length ? prisma.postTripInspection.findMany({ where: { companyId: tc.employee.companyId, driverId: { in: currentDriverIds }, vehicleId: { in: vehicleIds }, createdAt: { gte: from } }, include: { items: true }, orderBy: { createdAt: 'desc' }, take: 1500 }) : [],
    tripIds.length ? prisma.tripCompliance.findMany({ where: { companyId: tc.employee.companyId, tripId: { in: tripIds } }, take: 2000 }) : [],
    prisma.fleetOverstayRecord.findMany({ where: { companyId: tc.employee.companyId, vehicleId: { in: vehicleIds }, status: 'OPEN' }, orderBy: { startedAt: 'desc' }, take: 1000 }).catch(() => []),
  ]);

  const fineTrailerIds = fines.map((f) => f.trailerId).filter(Boolean);
  const tripTrailerIds = trips.map((t) => t.trailerId).filter(Boolean);
  const assignmentTrailerIds = currentAssignments.map((a) => a.trailerId).filter(Boolean);
  const trailerIds = [...new Set([...fineTrailerIds, ...tripTrailerIds, ...assignmentTrailerIds])];
  const allDriverIds = [...new Set([...driverIds, ...fines.map((f) => f.driverId).filter(Boolean), ...expenses.map((e) => e.driverId).filter(Boolean)])];
  const [drivers, driverEmployees, trailers] = await (async () => {
    const ds = allDriverIds.length ? await prisma.driverProfile.findMany({ where: { id: { in: allDriverIds } }, select: { id: true, employeeId: true, operationalName: true, operationalPhone: true, externalName: true, externalPhone: true, licenceNumber: true, licenceExpiry: true, passportNumber: true, passportExpiry: true, riskRating: true, safetyScore: true, fuelScore: true, performanceScore: true } }) : [];
    const empIds = [...new Set(ds.map((d) => d.employeeId).filter(Boolean))];
    const es = empIds.length ? await prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, firstName: true, middleName: true, lastName: true, personalPhone: true } }) : [];
    const ts = trailerIds.length ? await prisma.trailer.findMany({ where: { id: { in: trailerIds } }, select: { id: true, registrationNumber: true, trailerType: true } }) : [];
    return [ds, es, ts];
  })();

  const vehicleMap = new Map(vehicles.map((v) => [v.id, v]));
  const routeMap = new Map(routes.map((r) => [r.id, r]));
  const driverMap = new Map(drivers.map((d) => [d.id, d]));
  const employeeMap = new Map(driverEmployees.map((e) => [e.id, e]));
  const trailerMap = new Map(trailers.map((t) => [t.id, t]));
  const tripMap = new Map(trips.map((t) => [t.id, t]));
  const currentTrailerMap = new Map(); for (const a of currentAssignments) if (!currentTrailerMap.has(a.vehicleId)) currentTrailerMap.set(a.vehicleId, trailerMap.get(a.trailerId) || null);
  const locationMap = new Map(locations.map((l) => [l.vehicleId, l]));
  const activeByVehicle = new Map(); for (const t of activeTrips) if (!activeByVehicle.has(t.vehicleId)) activeByVehicle.set(t.vehicleId, t);
  const tripPointMap = new Map(); for (const p of tripFuelPoints) { if (!tripPointMap.has(p.tripId)) tripPointMap.set(p.tripId, []); tripPointMap.get(p.tripId).push(p); }

  // Odometer-derived mileage. Keep one pre-period baseline per truck, then sum
  // only credible positive changes to avoid a bad manual reading inflating KPI.
  const baseline = new Map(); for (const e of odometerBefore) if (!baseline.has(e.vehicleId)) baseline.set(e.vehicleId, e);
  const odoByVehicle = new Map();
  for (const vehicleId of vehicleIds) { const rows = []; if (baseline.get(vehicleId)) rows.push(baseline.get(vehicleId)); rows.push(...odometerPeriod.filter((e) => e.vehicleId === vehicleId)); odoByVehicle.set(vehicleId, rows.sort((a,b) => new Date(a.createdAt) - new Date(b.createdAt))); }
  const mileageTrendMap = new Map(); const mileageRows = [];
  for (const v of vehicles) {
    const entries = odoByVehicle.get(v.id) || []; let distanceKm = 0; let last = null;
    for (const entry of entries) {
      if (last) { const delta = safeDelta(entry.odometer, last.odometer); if (delta && new Date(entry.createdAt) >= from) { distanceKm += delta; const key = dayLabel(entry.createdAt); mileageTrendMap.set(key, (mileageTrendMap.get(key) || 0) + delta); } }
      last = entry;
    }
    mileageRows.push({ vehicleId: v.id, truck: v.registrationNumber, distanceKm: Math.round(distanceKm * 10) / 10, currentOdometer: num(v.currentOdometer), entries: entries.filter((e) => new Date(e.createdAt) >= from).length });
  }

  const expenseCategory = new Map();
  const addCost = (category, amount) => expenseCategory.set(category, (expenseCategory.get(category) || 0) + num(amount));
  for (const e of expenses) addCost(pretty(e.category), e.amount);
  for (const f of fuelTransactions) addCost('Fuel', f.totalAmount);
  for (const f of fines) addCost('Fines', f.amount);
  const fuelTotal = fuelTransactions.reduce((s, x) => s + num(x.totalAmount), 0);
  const expenseTotal = expenses.reduce((s, x) => s + num(x.amount), 0);
  const fineTotal = fines.reduce((s, x) => s + num(x.amount), 0);
  const fuelLitres = fuelTransactions.reduce((s, x) => s + num(x.litres), 0);
  const mileageTotal = mileageRows.reduce((s, x) => s + x.distanceKm, 0);

  const fuelByVehicle = new Map(); for (const f of fuelTransactions) { const g = fuelByVehicle.get(f.vehicleId) || { litres: 0, cost: 0 }; g.litres += num(f.litres); g.cost += num(f.totalAmount); fuelByVehicle.set(f.vehicleId, g); }
  mileageRows.forEach((row) => { const f = fuelByVehicle.get(row.vehicleId) || { litres: 0, cost: 0 }; row.fuelLitres = Math.round(f.litres * 100) / 100; row.fuelCost = Math.round(f.cost * 100) / 100; row.kmPerLitre = f.litres > 0 ? Math.round((row.distanceKm / f.litres) * 100) / 100 : null; row.costPerKm = row.distanceKm > 0 ? Math.round((f.cost / row.distanceKm) * 100) / 100 : null; });

  const overstayRows = activeTrips.map((trip) => {
    const route = trip.routeId ? routeMap.get(trip.routeId) : null; const overstay = computeTripOverstay(trip, route, now);
    if (!overstay.configured) return null;
    const deadline = overstay.overstayDeadline ? new Date(overstay.overstayDeadline) : null;
    const hoursOverstay = deadline && now > deadline ? Math.round(((now - deadline) / 3600000) * 10) / 10 : 0;
    return {
      tripId: trip.id, tripNumber: trip.number, vehicleId: trip.vehicleId, truck: vehicleMap.get(trip.vehicleId)?.registrationNumber || '—',
      trailer: trip.trailerId ? trailerMap.get(trip.trailerId)?.registrationNumber || '—' : currentTrailerMap.get(trip.vehicleId)?.registrationNumber || '—',
      route: route?.name || `${trip.origin || '—'} → ${trip.destination || '—'}`, status: overstay.status, startedAt: overstay.startAt, deadline: overstay.overstayDeadline, daysElapsed: overstay.daysElapsed, daysOverstay: overstay.daysOverstay, daysRemaining: overstay.daysRemaining, hoursOverstay, reason: overstay.reason, reviewStatus: overstay.reviewStatus,
    };
  }).filter(Boolean).filter((x) => ['OVERSTAY', 'WARNING'].includes(x.status)).sort((a,b) => (b.hoursOverstay || 0) - (a.hoursOverstay || 0));

  const fleetStatus = new Map(); const safariStage = new Map();
  for (const v of vehicles) { const trip = activeByVehicle.get(v.id) || null; const bucket = stageBucket(trip, v); fleetStatus.set(bucket, (fleetStatus.get(bucket) || 0) + 1); if (trip) { const stage = stageBucket(trip, v); safariStage.set(stage, (safariStage.get(stage) || 0) + 1); } }

  const tonnageRows = trips.filter((t) => t.loadedTonnes != null).slice(0, 20).map((t) => ({ trip: t.number, truck: vehicleMap.get(t.vehicleId)?.registrationNumber || '—', loaded: num(t.loadedTonnes), offloaded: t.offloadedTonnes == null ? null : num(t.offloadedTonnes), difference: t.loadedTonnes != null && t.offloadedTonnes != null ? Math.round((num(t.loadedTonnes) - num(t.offloadedTonnes)) * 100) / 100 : null }));

  const finesDetailed = fines.map((f) => {
    const trip = f.tripId ? tripMap.get(f.tripId) : null; const driver = f.driverId ? driverMap.get(f.driverId) : null; const employee = driver?.employeeId ? employeeMap.get(driver.employeeId) : null;
    return { id: f.id, truck: vehicleMap.get(f.vehicleId)?.registrationNumber || '—', trailer: f.trailerId ? trailerMap.get(f.trailerId)?.registrationNumber || '—' : (trip?.trailerId ? trailerMap.get(trip.trailerId)?.registrationNumber || '—' : currentTrailerMap.get(f.vehicleId)?.registrationNumber || '—'), driver: driver ? driverDisplay(driver, employee) : '—', tripNumber: trip?.number || null, category: f.category, authority: f.authority, controlNumber: f.controlNumber, reference: f.reference, location: f.location, fineDate: f.fineDate || f.createdAt, amount: num(f.amount), currency: f.currency || 'TZS', status: f.status, approvalStatus: f.approvalStatus, description: f.description };
  });
  const expensesDetailed = expenses.map((e) => { const trip = e.tripId ? tripMap.get(e.tripId) : null; return { id: e.id, truck: vehicleMap.get(e.vehicleId || trip?.vehicleId)?.registrationNumber || '—', tripNumber: trip?.number || null, category: e.category, description: e.description, amount: num(e.amount), currency: e.currency || 'TZS', status: e.status, createdAt: e.createdAt }; });


  // Driver scorecards are derived from the same Fleet/SHEQ/Road Patrol records
  // already used operationally. They are deliberately transparent and scoped
  // only to drivers currently attached to trucks this TC can operate right now.
  const historiesByTrip = new Map();
  for (const h of tripStatusHistory) { if (!historiesByTrip.has(h.tripId)) historiesByTrip.set(h.tripId, []); historiesByTrip.get(h.tripId).push(h); }
  const complianceByTrip = new Map(tripComplianceRows.map((x) => [x.tripId, x]));
  const currentVehicleByDriver = new Map();
  for (const v of vehicles) if (v.assignedDriverId && !currentVehicleByDriver.has(v.assignedDriverId)) currentVehicleByDriver.set(v.assignedDriverId, v);

  const driverMetrics = currentDriverIds.map((driverId) => {
    const driver = driverMap.get(driverId); const employee = driver?.employeeId ? employeeMap.get(driver.employeeId) : null;
    const driverTrips = trips.filter((t) => t.driverId === driverId);
    const completedTrips = driverTrips.filter((t) => t.status === 'COMPLETED');
    const activeDriverTrips = driverTrips.filter((t) => ACTIVE_TRIP_STATUSES.includes(t.status));
    const delayedEvents = driverTrips.reduce((sum, t) => sum + (historiesByTrip.get(t.id) || []).filter((h) => h.toStatus === 'DELAYED').length, 0);
    const lateTrips = completedTrips.filter((t) => t.expectedArrival && t.actualArrival && new Date(t.actualArrival) > new Date(t.expectedArrival));
    const lateHours = lateTrips.reduce((sum, t) => sum + Math.max(0, (new Date(t.actualArrival) - new Date(t.expectedArrival)) / 3600000), 0);
    const activeOverstay = overstayRows.filter((x) => driverTrips.some((t) => t.id === x.tripId) && x.status === 'OVERSTAY');

    const driverFines = finesDetailed.filter((f) => fines.find((raw) => raw.id === f.id)?.driverId === driverId);
    const patrol = patrolInspections.filter((x) => x.driverId === driverId);
    const reports = driverReports.filter((x) => x.relatedDriverId === driverId);
    const violations = tripViolations.filter((x) => x.driverId === driverId);
    const postTrips = postTripInspections.filter((x) => x.driverId === driverId);
    const submittedPostTrips = postTrips.filter((x) => x.status !== 'PENDING');
    const pendingPostTrips = postTrips.filter((x) => x.status === 'PENDING');
    const maintenanceFindings = postTrips.flatMap((x) => x.items || []).filter((x) => x.maintenanceRequired);
    const criticalVehicleFindings = maintenanceFindings.filter((x) => x.critical);

    const deliveryRows = completedTrips.filter((t) => num(t.loadedTonnes) > 0 && t.offloadedTonnes != null).map((t) => {
      const difference = num(t.loadedTonnes) - num(t.offloadedTonnes);
      return { tripId: t.id, tripNumber: t.number, loaded: num(t.loadedTonnes), offloaded: num(t.offloadedTonnes), difference, variancePct: Math.abs(difference) / num(t.loadedTonnes) * 100 };
    });
    const avgVariancePct = deliveryRows.length ? deliveryRows.reduce((sum, x) => sum + x.variancePct, 0) / deliveryRows.length : null;

    const driverTripIds = new Set(driverTrips.map((t) => t.id));
    const driverFuel = fuelTransactions.filter((x) => x.driverId === driverId || (x.tripId && driverTripIds.has(x.tripId)));
    const fuelLitresUsed = driverFuel.reduce((sum, x) => sum + num(x.litres), 0);
    const distanceKm = completedTrips.reduce((sum, t) => {
      const compliance = complianceByTrip.get(t.id);
      return sum + num(compliance?.distanceKm || t.standardDistanceKm);
    }, 0);
    const kmPerLitre = fuelLitresUsed > 0 && distanceKm > 0 ? distanceKm / fuelLitresUsed : null;

    const violationPenalty = violations.reduce((sum, x) => sum + Math.max(2, Math.min(10, num(x.weight) || 4)), 0);
    const safetyPenalty = Math.min(80,
      violationPenalty
      + patrol.reduce((sum, x) => sum + patrolPenalty(x.outcome, x.escalated), 0)
      + reports.reduce((sum, x) => sum + severityPenalty(x.severity), 0)
      + driverFines.reduce((sum, x) => sum + fineSafetyPenalty(x.category), 0));
    const safetyScore = clampScore(100 - safetyPenalty);

    const reliabilityPenalty = Math.min(70,
      delayedEvents * 4
      + Math.min(25, lateTrips.length * 4 + lateHours / 12)
      + activeOverstay.length * 12);
    const reliabilityScore = clampScore(100 - reliabilityPenalty);
    const inspectionScore = postTrips.length ? clampScore((submittedPostTrips.length / postTrips.length) * 100) : null;
    const deliveryScore = avgVariancePct == null ? null : clampScore(100 - Math.max(0, avgVariancePct - 0.5) * 10, 35, 100);

    return {
      driverId, driver, employee, driverName: driver ? driverDisplay(driver, employee) : 'Driver', phone: driver ? driverPhone(driver, employee) : null,
      currentVehicle: currentVehicleByDriver.get(driverId) || null,
      trips: driverTrips.length, completedTrips: completedTrips.length, activeTrips: activeDriverTrips.length,
      delayedEvents, lateTrips: lateTrips.length, lateHours: Math.round(lateHours * 10) / 10, activeOverstay: activeOverstay.length,
      fines: driverFines.length, fineAmount: Math.round(driverFines.reduce((sum, x) => sum + num(x.amount), 0) * 100) / 100,
      roadPatrolFindings: patrol.filter((x) => x.outcome !== 'CLEAR' || x.escalated).length, roadPatrolEscalations: patrol.filter((x) => x.escalated || x.outcome === 'ESCALATED' || x.outcome === 'HELD').length,
      sheqFleetReports: reports.length, seriousReports: reports.filter((x) => ['SERIOUS', 'CRITICAL'].includes(x.severity)).length,
      violations: violations.length, postTripChecks: postTrips.length, postTripSubmitted: submittedPostTrips.length, pendingPostTripChecks: pendingPostTrips.length,
      maintenanceFindings: maintenanceFindings.length, criticalVehicleFindings: criticalVehicleFindings.length,
      deliverySamples: deliveryRows.length, avgTonnageVariancePct: avgVariancePct == null ? null : Math.round(avgVariancePct * 100) / 100,
      fuelLitres: Math.round(fuelLitresUsed * 100) / 100, distanceKm: Math.round(distanceKm * 10) / 10, kmPerLitre: kmPerLitre == null ? null : Math.round(kmPerLitre * 100) / 100,
      safetyScore, reliabilityScore, inspectionScore, deliveryScore,
      licenceNumber: driver?.licenceNumber || null, licenceExpiry: driver?.licenceExpiry || null, passportExpiry: driver?.passportExpiry || null,
      storedScores: { safety: driver?.safetyScore ?? null, fuel: driver?.fuelScore ?? null, performance: driver?.performanceScore ?? null, risk: driver?.riskRating ?? null },
    };
  });

  const efficiencySamples = driverMetrics.map((x) => x.kmPerLitre).filter((x) => x != null && x > 0);
  const fleetDriverAvgKmL = efficiencySamples.length ? efficiencySamples.reduce((a, b) => a + b, 0) / efficiencySamples.length : null;
  const driverScorecards = driverMetrics.map((row) => {
    const fuelScore = row.kmPerLitre != null && fleetDriverAvgKmL ? clampScore(75 + ((row.kmPerLitre / fleetDriverAvgKmL) - 1) * 100, 40, 100) : (row.storedScores.fuel == null ? null : clampScore(row.storedScores.fuel));
    const activityCount = row.trips + row.fines + row.roadPatrolFindings + row.sheqFleetReports + row.violations + row.postTripChecks;
    const overallScore = activityCount ? weightedScore([
      { score: row.safetyScore, weight: 35 }, { score: row.reliabilityScore, weight: 25 }, { score: row.inspectionScore, weight: 15 }, { score: row.deliveryScore, weight: 15 }, { score: fuelScore, weight: 10 },
    ]) : null;
    const alerts = [];
    const licenceDays = row.licenceExpiry ? Math.ceil((new Date(row.licenceExpiry) - now) / 86400000) : null;
    if (!row.licenceNumber) alerts.push('Licence number missing');
    else if (licenceDays != null && licenceDays < 0) alerts.push('Licence expired');
    else if (licenceDays != null && licenceDays <= 30) alerts.push(`Licence expires in ${licenceDays} day(s)`);
    if (overallScore != null && overallScore < 55) alerts.push('Driver performance needs attention');
    if (row.roadPatrolEscalations) alerts.push(`${row.roadPatrolEscalations} serious Road Patrol finding(s)`);
    if (row.seriousReports) alerts.push(`${row.seriousReports} serious/critical SHEQ/Fleet report(s)`);
    if (row.pendingPostTripChecks) alerts.push(`${row.pendingPostTripChecks} post-trip check(s) pending`);
    if (row.avgTonnageVariancePct != null && row.avgTonnageVariancePct > 2) alerts.push(`Average tonnage variance ${row.avgTonnageVariancePct}%`);
    const vehicle = row.currentVehicle; const trailer = vehicle ? currentTrailerMap.get(vehicle.id) : null;
    return { ...row, fuelScore, overallScore, band: scoreBand(overallScore), alerts, truck: vehicle?.registrationNumber || '—', trailer: trailer?.registrationNumber || '—' };
  }).sort((a, b) => (b.overallScore ?? -1) - (a.overallScore ?? -1));

  const routesDetailed = routes.map((r) => ({
    id: r.id, name: r.name, origin: r.origin, destination: r.destination, distanceKm: r.distanceKm == null ? null : num(r.distanceKm), expectedHours: r.expectedHours == null ? null : num(r.expectedHours), overstayDays: r.overstayDays, crossBorder: r.isCrossBorder,
    safaris: trips.filter((t) => t.routeId === r.id).length, activeSafaris: activeTrips.filter((t) => t.routeId === r.id).length,
    refuelPoints: (r.refuelPoints || []).map((p) => ({ id: p.id, sequence: p.sequence, locationName: p.locationName, region: p.region, country: p.country, stationName: p.stationName, distanceFromOriginKm: p.distanceFromOriginKm == null ? null : num(p.distanceFromOriginKm), expectedLitres: p.expectedLitres == null ? null : num(p.expectedLitres), notes: p.notes })),
  }));
  const activeRefuelPlans = activeTrips.map((t) => ({ tripId: t.id, tripNumber: t.number, truck: vehicleMap.get(t.vehicleId)?.registrationNumber || '—', route: routeMap.get(t.routeId)?.name || `${t.origin || '—'} → ${t.destination || '—'}`, points: (tripPointMap.get(t.id) || []).map((p) => ({ id: p.id, sequence: p.sequence, locationName: p.locationName, region: p.region, country: p.country, stationName: p.stationName, expectedLitres: p.expectedLitres == null ? null : num(p.expectedLitres), notes: p.notes })) }));

  const nextActions = [];
  for (const v of vehicles) {
    const trip = activeByVehicle.get(v.id) || null; const currentTrailer = currentTrailerMap.get(v.id); const loc = locationMap.get(v.id);
    const over = trip ? overstayRows.find((o) => o.tripId === trip.id) : null;
    const push = (priority, type, title, detail, action) => nextActions.push({ vehicleId: v.id, truck: v.registrationNumber, trailer: trip?.trailerId ? trailerMap.get(trip.trailerId)?.registrationNumber || '—' : currentTrailer?.registrationNumber || '—', tripId: trip?.id || null, tripNumber: trip?.number || null, priority, type, title, detail, action });
    if (over?.status === 'OVERSTAY') push('CRITICAL', 'OVERSTAY', 'Safari is overstay', `${over.hoursOverstay} hours beyond route limit · ${over.route}`, 'FOLLOW_UP_OVERSTAY');
    else if (over?.status === 'WARNING') push('HIGH', 'OVERSTAY_WARNING', 'Safari approaching overstay', `${over.daysRemaining ?? 0} day(s) remaining · ${over.route}`, 'FOLLOW_UP_OVERSTAY');
    if (!trip) { if (v.status === 'AVAILABLE') push('LOW', 'AVAILABLE', 'Truck available', 'Ready for the next safari assignment', 'VIEW_TRUCK'); continue; }
    if (trip.status === 'LOADED' && !trip.actualDeparture) push('HIGH', 'START_JOURNEY', 'Driver should start journey', `${trip.number} is loaded and waiting to depart`, 'START_JOURNEY');
    if (['DEPARTED','IN_TRANSIT','DELAYED','AT_BORDER','ARRIVED','OFFLOADING','DELIVERED'].includes(trip.status) && trip.loadedTonnes == null) push('CRITICAL', 'MISSING_TONNAGE', 'Loaded tonnes missing', 'Departure tonnage must be recorded for this safari', 'OPEN_SAFARI');
    if (trip.status === 'AT_BORDER' && !trip.borderExitAt) push('HIGH', 'BORDER', 'Border exit update required', `${trip.number} is currently at the border`, 'OPEN_SAFARI');
    if (['ARRIVED','OFFLOADING','DELIVERED'].includes(trip.status) && trip.offloadedTonnes == null) push('HIGH', 'OFFLOADING_TONNAGE', 'Destination tonnes required', 'Record the actual offloaded tonnes before safari completion', 'OPEN_SAFARI');
    if (['DEPARTED','IN_TRANSIT','DELAYED','RETURN_JOURNEY'].includes(trip.status) && !(tripPointMap.get(trip.id) || []).length) push('MEDIUM', 'REFUEL_PLAN', 'Refuelling plan not set', 'Add refuelling points so the driver knows the next fuel stop', 'SET_REFUEL_PLAN');
    if (loc?.createdAt && (now - new Date(loc.createdAt)) > 8 * 3600000) push('MEDIUM', 'LOCATION', 'Truck location is stale', `No location ping for more than 8 hours`, 'CONTACT_DRIVER');
  }
  for (const m of manualOverstayRecords.slice(0, 30)) { const vehicle = vehicleMap.get(m.vehicleId); const trailer = m.trailerId ? trailerMap.get(m.trailerId) : currentTrailerMap.get(m.vehicleId); nextActions.push({ vehicleId: m.vehicleId, truck: vehicle?.registrationNumber || '—', trailer: trailer?.registrationNumber || '—', tripId: m.tripId || null, priority: 'HIGH', type: 'MANUAL_OVERSTAY', title: `${pretty(m.category)} overstay is still open`, detail: `${m.location || 'Location not set'} · ${m.reason}`, action: 'VIEW_OVERSTAY_REGISTER', overstayRecordId: m.id }); }
  for (const f of finesDetailed.filter((x) => !['PAID','CANCELLED'].includes(x.status)).slice(0, 20)) nextActions.push({ vehicleId: fines.find((raw) => raw.id === f.id)?.vehicleId || null, truck: f.truck, trailer: f.trailer, tripNumber: f.tripNumber, priority: 'MEDIUM', type: 'FINE', title: 'Fine requires follow-up', detail: `${pretty(f.category)} · ${money(f.amount, f.currency)} · ${pretty(f.approvalStatus)}`, action: 'VIEW_FINES', fineId: f.id });
  for (const d of driverScorecards.filter((x) => x.overallScore != null && x.overallScore < 55).slice(0, 10)) nextActions.push({ vehicleId: d.currentVehicle?.id || null, driverId: d.driverId, truck: d.truck, trailer: d.trailer, priority: d.overallScore < 40 ? 'CRITICAL' : 'HIGH', type: 'DRIVER_PERFORMANCE', title: `${d.driverName} needs performance review`, detail: `Operational score ${d.overallScore}/100 · Safety ${d.safetyScore ?? '—'} · Reliability ${d.reliabilityScore ?? '—'}`, action: 'VIEW_DRIVER_SCORECARD' });
  for (const d of driverScorecards) {
    const licenceDays = d.licenceExpiry ? Math.ceil((new Date(d.licenceExpiry) - now) / 86400000) : null;
    if (!d.licenceNumber || (licenceDays != null && licenceDays <= 30)) nextActions.push({ vehicleId: d.currentVehicle?.id || null, driverId: d.driverId, truck: d.truck, trailer: d.trailer, priority: licenceDays != null && licenceDays < 0 ? 'CRITICAL' : 'HIGH', type: 'DRIVER_DOCUMENT', title: !d.licenceNumber ? `${d.driverName} licence details missing` : licenceDays < 0 ? `${d.driverName} driving licence expired` : `${d.driverName} licence expiring soon`, detail: !d.licenceNumber ? 'Record the driver licence before the next safari.' : `Licence expiry ${new Date(d.licenceExpiry).toLocaleDateString('en-GB')} · ${licenceDays} day(s)`, action: 'VIEW_DRIVER_SCORECARD' });
    if (d.pendingPostTripChecks) nextActions.push({ vehicleId: d.currentVehicle?.id || null, driverId: d.driverId, truck: d.truck, trailer: d.trailer, priority: 'HIGH', type: 'POST_TRIP_CHECK', title: `${d.driverName} has a post-trip checklist pending`, detail: `${d.pendingPostTripChecks} completed safari checklist(s) still need submission before the truck is cleared.`, action: 'VIEW_DRIVER_SCORECARD' });
  }
  const rank = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 }; nextActions.sort((a,b) => (rank[b.priority] || 0) - (rank[a.priority] || 0));

  const currency = finesDetailed[0]?.currency || expensesDetailed[0]?.currency || fuelTransactions[0]?.currency || routes[0]?.currency || 'TZS';
  res.json({ success: true, data: {
    generatedAt: now, period: { days, from, to: now }, currency,
    summary: {
      trucks: vehicles.length, drivers: currentDriverIds.length, activeSafaris: activeTrips.length, mileageKm: Math.round(mileageTotal * 10) / 10, fuelLitres: Math.round(fuelLitres * 100) / 100, fuelCost: Math.round(fuelTotal * 100) / 100, tripExpenses: Math.round(expenseTotal * 100) / 100, fines: fines.length, fineAmount: Math.round(fineTotal * 100) / 100, unpaidFines: finesDetailed.filter((x) => !['PAID','CANCELLED'].includes(x.status)).length, totalOperatingCost: Math.round((fuelTotal + expenseTotal + fineTotal) * 100) / 100, overstay: new Set([...overstayRows.filter((x) => x.status === 'OVERSTAY').map((x) => x.vehicleId), ...manualOverstayRecords.map((x) => x.vehicleId)]).size, manualOverstayOpen: manualOverstayRecords.length, overstayWarning: overstayRows.filter((x) => x.status === 'WARNING').length, driversNeedAttention: driverScorecards.filter((x) => x.overallScore != null && x.overallScore < 55).length, avgDriverScore: driverScorecards.filter((x) => x.overallScore != null).length ? Math.round(driverScorecards.filter((x) => x.overallScore != null).reduce((sum, x) => sum + x.overallScore, 0) / driverScorecards.filter((x) => x.overallScore != null).length) : null, costPerKm: mileageTotal > 0 ? Math.round(((fuelTotal + expenseTotal + fineTotal) / mileageTotal) * 100) / 100 : null,
    },
    charts: { tripActivity: tripActivityFor(trips, now), fleetStatus: [...fleetStatus].map(([name,value]) => ({ name, value })), safariStage: [...safariStage].map(([name,value]) => ({ name, value })), mileageTrend: [...mileageTrendMap].map(([date,km]) => ({ date, km: Math.round(km * 10) / 10 })), expenseBreakdown: [...expenseCategory].map(([name,value]) => ({ name, value: Math.round(value * 100) / 100 })).sort((a,b) => b.value-a.value), tonnage: tonnageRows, driverScores: driverScorecards.filter((x) => x.overallScore != null).map((x) => ({ driver: x.driverName, score: x.overallScore, safety: x.safetyScore, reliability: x.reliabilityScore })) },
    fines: finesDetailed, mileage: mileageRows.sort((a,b) => b.distanceKm - a.distanceKm), expenses: expensesDetailed, overstay: overstayRows, routes: routesDetailed, activeRefuelPlans, driverScorecards, nextActions: nextActions.slice(0, 80),
  } });
});

export const vehicleDetail = asyncHandler(async (req, res) => res.json({ success: true, data: await loadVehicleDetail(req.params.id, req) }));

export const myTruck = asyncHandler(async (req, res) => {
  const employee = await employeeForUser(req.user.id);
  if (!employee) throw ApiError.notFound('Your employee profile is not linked to this login');
  const driver = await prisma.driverProfile.findFirst({ where: { employeeId: employee.id, deletedAt: null, isActive: true } });
  if (!driver) throw ApiError.notFound('Your driver profile has not been created by HR/Fleet');
  if (!driver.assignedVehicleId) return res.json({ success: true, data: { driver, employee, vehicle: null } });
  const detail = await loadVehicleDetail(driver.assignedVehicleId, req);
  res.json({ success: true, data: { ...detail, self: { employeeId: employee.id, driverId: driver.id } } });
});

function operationalProfileData(body) {
  const data = {};
  for (const key of ['operationalName', 'operationalPhone', 'licenceNumber', 'licenceClass', 'passportNumber', 'profilePhotoUrl', 'profilePhotoKey']) if (key in body) data[key] = body[key]?.trim?.() || body[key] || null;
  for (const key of ['licenceExpiry', 'passportExpiry']) if (key in body) data[key] = body[key] ? new Date(body[key]) : null;
  return data;
}

/**
 * Fire-and-forget: notify HR that a driver's profile was updated in Fleet.
 * HR uses this to keep its records in sync (licence, passport, phone, etc.).
 */
async function _notifyHrDriverProfileUpdate(driverProfileId) {
  const profile = await prisma.driverProfile.findUnique({
    where: { id: driverProfileId },
    include: { employee: { include: { user: { select: { firstName: true, lastName: true, email: true, phone: true } } } } },
  });
  if (!profile?.hrEmployeeCode) return; // not linked to HR — nothing to notify
  const user = profile.employee?.user;
  notifyHrDriverProfileUpdated(profile.hrEmployeeCode, {
    first_name: user?.firstName,
    last_name: user?.lastName,
    email: user?.email,
    phone: profile.operationalPhone || user?.phone,
    licence_number: profile.licenceNumber,
    licence_expiry: profile.licenceExpiry ? profile.licenceExpiry.toISOString().slice(0, 10) : null,
    passport_number: profile.passportNumber,
    passport_expiry: profile.passportExpiry ? profile.passportExpiry.toISOString().slice(0, 10) : null,
  }).catch((err) => logger.warn({ err: err.message }, 'HR driver profile update notify failed'));
}

export const updateMyDriverProfile = asyncHandler(async (req, res) => {
  const employee = await employeeForUser(req.user.id);
  const driver = employee ? await prisma.driverProfile.findFirst({ where: { employeeId: employee.id, deletedAt: null, isActive: true } }) : null;
  if (!driver) throw ApiError.notFound('Your driver profile was not found');
  const before = { operationalName: driver.operationalName, operationalPhone: driver.operationalPhone, licenceNumber: driver.licenceNumber, passportNumber: driver.passportNumber, profilePhotoUrl: driver.profilePhotoUrl };
  const updated = await prisma.driverProfile.update({ where: { id: driver.id }, data: { ...operationalProfileData(req.body), updatedById: req.user.id } });
  await logActivity({ userId: req.user.id, action: 'UPDATE_DRIVER_OPERATIONAL_PROFILE', entity: 'DriverProfile', entityId: driver.id, metadata: { self: true, before }, ipAddress: req.ip });
  // Notify HR so their records stay in sync (fire-and-forget)
  _notifyHrDriverProfileUpdate(driver.id).catch(() => {});
  res.json({ success: true, data: updated });
});

export const updateDriverOperationalProfile = asyncHandler(async (req, res) => {
  const driver = await prisma.driverProfile.findUnique({ where: { id: req.params.id } });
  if (!driver || driver.deletedAt) throw ApiError.notFound('Driver not found');
  if (!(await canAccessFleetCompany(req.user, driver.companyId))) throw ApiError.forbidden('No Fleet access');
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const employee = await employeeForUser(req.user.id);
    if (!employee || !driver.assignedVehicleId || !(await canCoordinatorOperateVehicle({ companyId: driver.companyId, vehicleId: driver.assignedVehicleId, coordinatorId: employee.id }))) throw ApiError.forbidden('You can only update drivers on trucks currently under your operational responsibility');
  }
  const before = { operationalName: driver.operationalName, operationalPhone: driver.operationalPhone, licenceNumber: driver.licenceNumber, passportNumber: driver.passportNumber, profilePhotoUrl: driver.profilePhotoUrl };
  const profileFields = operationalProfileData(req.body);
  // HR/admin roles may set the HR employee code that links to the payroll system
  if ('hrEmployeeCode' in req.body && ['HR_OFFICER', 'HR_MANAGER', 'ICT_ADMIN', 'SUPER_ADMIN'].includes(req.user.role)) {
    profileFields.hrEmployeeCode = req.body.hrEmployeeCode?.trim() || null;
  }
  const updated = await prisma.driverProfile.update({ where: { id: driver.id }, data: { ...profileFields, updatedById: req.user.id } });
  await logActivity({ userId: req.user.id, action: 'UPDATE_DRIVER_OPERATIONAL_PROFILE', entity: 'DriverProfile', entityId: driver.id, metadata: { before }, ipAddress: req.ip });
  // Notify HR so their records stay in sync (fire-and-forget)
  _notifyHrDriverProfileUpdate(driver.id).catch(() => {});
  res.json({ success: true, data: updated });
});

export const updateVehicleOperationalProfile = asyncHandler(async (req, res) => {
  const vehicle = await prisma.vehicle.findUnique({ where: { id: req.params.id } });
  await assertVehicleAccess(req, vehicle, { write: true });
  const data = {};
  for (const key of ['primaryPhotoUrl', 'primaryPhotoKey']) if (key in req.body) data[key] = req.body[key] || null;
  const updated = await prisma.vehicle.update({ where: { id: vehicle.id }, data: { ...data, updatedById: req.user.id } });
  await logActivity({ userId: req.user.id, action: 'UPDATE_VEHICLE_OPERATIONAL_PROFILE', entity: 'Vehicle', entityId: vehicle.id, metadata: { imageChanged: 'primaryPhotoUrl' in data }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

export const updateMyTruckProfile = asyncHandler(async (req, res) => {
  const employee = await employeeForUser(req.user.id);
  const driver = employee ? await prisma.driverProfile.findFirst({ where: { employeeId: employee.id, deletedAt: null, isActive: true }, select: { id: true, assignedVehicleId: true } }) : null;
  if (!driver) throw ApiError.notFound('Your driver profile was not found');
  if (!driver.assignedVehicleId) throw ApiError.badRequest('No truck is currently assigned to your driver profile');
  const vehicle = await prisma.vehicle.findUnique({ where: { id: driver.assignedVehicleId } });
  await assertVehicleAccess(req, vehicle, { write: true });
  const data = {};
  for (const key of ['primaryPhotoUrl', 'primaryPhotoKey']) if (key in req.body) data[key] = req.body[key] || null;
  const updated = await prisma.vehicle.update({ where: { id: vehicle.id }, data: { ...data, updatedById: req.user.id } });
  await logActivity({ userId: req.user.id, action: 'UPDATE_MY_TRUCK_PROFILE', entity: 'Vehicle', entityId: vehicle.id, metadata: { driverId: driver.id, imageChanged: 'primaryPhotoUrl' in data }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

export const recordOdometer = asyncHandler(async (req, res) => {
  const vehicle = await prisma.vehicle.findUnique({ where: { id: req.params.id } });
  await assertVehicleAccess(req, vehicle, { write: true });
  const next = Number(req.body.odometer);
  if (!Number.isFinite(next) || next < 0) throw ApiError.badRequest('A valid odometer value is required');
  const current = num(vehicle.currentOdometer);
  if (vehicle.currentOdometer != null && next < current) throw ApiError.badRequest(`Odometer cannot go backwards. Current dashboard mileage is ${current.toLocaleString()} km.`);
  let tripId = req.body.tripId || null;
  if (tripId) {
    const trip = await prisma.trip.findFirst({ where: { id: tripId, vehicleId: vehicle.id, companyId: vehicle.companyId, deletedAt: null }, select: { id: true } });
    if (!trip) throw ApiError.badRequest('Selected trip does not belong to this truck');
  } else {
    tripId = (await prisma.trip.findFirst({ where: { vehicleId: vehicle.id, deletedAt: null, status: { in: ACTIVE_TRIP_STATUSES } }, orderBy: { updatedAt: 'desc' }, select: { id: true } }))?.id || null;
  }
  const row = await prisma.$transaction(async (tx) => {
    // Conditional update: the odometer only moves forward, even when another
    // reading landed after the check above.
    const moved = await tx.vehicle.updateMany({ where: { id: vehicle.id, OR: [{ currentOdometer: null }, { currentOdometer: { lte: next } }] }, data: { currentOdometer: next, updatedById: req.user.id } });
    if (moved.count !== 1) throw ApiError.conflict('Odometer cannot go backwards. A higher reading was just recorded for this truck; refresh and try again.');
    return tx.vehicleOdometerEntry.create({ data: { companyId: vehicle.companyId, vehicleId: vehicle.id, tripId, odometer: next, source: req.body.source || (req.user.role === 'DRIVER' ? 'DRIVER_DASHBOARD' : 'FLEET_DASHBOARD'), note: req.body.note || null, photoKey: req.body.photoKey || null, enteredById: req.user.id } });
  });
  await logActivity({ userId: req.user.id, action: 'UPDATE_ODOMETER', entity: 'Vehicle', entityId: vehicle.id, metadata: { previous: vehicle.currentOdometer, odometer: next, tripId }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

async function tripForFuelPoints(req, tripId, { write = false } = {}) {
  const trip = await prisma.trip.findUnique({ where: { id: tripId } });
  if (!trip || trip.deletedAt) throw ApiError.notFound('Trip not found');
  if (!(await canAccessFleetCompany(req.user, trip.companyId))) throw ApiError.forbidden('No Fleet access');
  if (req.user.role === 'DRIVER') {
    const employee = await employeeForUser(req.user.id); const driver = employee ? await prisma.driverProfile.findFirst({ where: { employeeId: employee.id, deletedAt: null } }) : null;
    if (!driver || trip.driverId !== driver.id) throw ApiError.forbidden('You can only view fuel points for your own trip');
    if (write) throw ApiError.forbidden('Fuel-point allocation is an office control');
  }
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const employee = await employeeForUser(req.user.id);
    if (!employee || !trip.vehicleId) throw ApiError.forbidden('Trip has no truck under your responsibility');
    const allowed = write ? await canCoordinatorOperateVehicle({ companyId: trip.companyId, vehicleId: trip.vehicleId, coordinatorId: employee.id }) : await canCoordinatorViewVehicle({ companyId: trip.companyId, vehicleId: trip.vehicleId, coordinatorId: employee.id });
    if (!allowed) throw ApiError.forbidden('This trip is outside your Fleet responsibility');
  }
  return trip;
}

export const getTripFuelPoints = asyncHandler(async (req, res) => {
  await tripForFuelPoints(req, req.params.id, { write: false });
  const rows = await prisma.tripFuelPoint.findMany({ where: { tripId: req.params.id }, orderBy: { sequence: 'asc' } });
  res.json({ success: true, data: rows });
});

export const saveTripFuelPoints = asyncHandler(async (req, res) => {
  const trip = await tripForFuelPoints(req, req.params.id, { write: true });
  const points = Array.isArray(req.body.points) ? req.body.points : [];
  if (points.some((p) => !String(p.locationName || '').trim())) throw ApiError.badRequest('Every fuel point requires a location name');
  const rows = await prisma.$transaction(async (tx) => {
    await tx.tripFuelPoint.deleteMany({ where: { tripId: trip.id } });
    for (let i = 0; i < points.length; i += 1) {
      const p = points[i];
      // eslint-disable-next-line no-await-in-loop
      await tx.tripFuelPoint.create({ data: { companyId: trip.companyId, tripId: trip.id, sequence: i + 1, locationName: String(p.locationName).trim(), region: p.region || null, country: p.country || null, stationName: p.stationName || null, expectedLitres: p.expectedLitres ?? null, notes: p.notes || null, createdById: req.user.id } });
    }
    return tx.tripFuelPoint.findMany({ where: { tripId: trip.id }, orderBy: { sequence: 'asc' } });
  });
  await logActivity({ userId: req.user.id, action: 'UPDATE_TRIP_FUEL_POINTS', entity: 'Trip', entityId: trip.id, metadata: { count: rows.length }, ipAddress: req.ip });
  res.json({ success: true, data: rows });
});

async function pdfContext(companyId) {
  const loaded = await loadBrand(companyId); return { ...loaded, logo: await fetchLogo(loaded.company?.logoUrl) };
}

function textRow(doc, label, value, x, y, width = 245) {
  doc.fillColor('#64748B').font('Helvetica').fontSize(8).text(label, x, y, { width });
  doc.fillColor('#111827').font('Helvetica-Bold').fontSize(9.2).text(value ?? '—', x, y + 11, { width });
}

export const vehicleOperationalReport = asyncHandler(async (req, res) => {
  const detail = await loadVehicleDetail(req.params.id, req); const context = await pdfContext(detail.vehicle.companyId);
  const doc = new PDFDocument({ size: 'A4', margin: 42, bufferPages: true });
  res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `inline; filename="${detail.vehicle.registrationNumber}-operational-summary.pdf"`); doc.pipe(res);
  const head = drawPdfLetterhead(doc, context, { title: `Vehicle Operational Summary — ${detail.vehicle.registrationNumber}`, preparedBy: req.user.email || req.user.username || req.user.id });
  let y = head.bodyY + 4; const left = head.margin; const right = left + 260;
  textRow(doc, 'Truck', detail.vehicle.registrationNumber, left, y); textRow(doc, 'Current odometer', `${num(detail.vehicle.currentOdometer).toLocaleString()} km`, right, y); y += 42;
  textRow(doc, 'Driver', detail.driver?.displayName || 'Not assigned', left, y); textRow(doc, 'Driver phone', detail.driver?.phone || '—', right, y); y += 42;
  textRow(doc, 'Licence', detail.driver?.licenceNumber || '—', left, y); textRow(doc, 'Passport', detail.driver?.passportNumber || '—', right, y); y += 48;
  doc.fillColor(head.primary).font('Helvetica-Bold').fontSize(12).text('Current trip', left, y); y += 20;
  const trip = detail.activeTrip;
  if (!trip) { doc.fillColor('#475569').font('Helvetica').fontSize(9).text('No active trip.', left, y); y += 26; }
  else {
    const rows = [
      ['Trip / status', `${trip.number} · ${pretty(trip.status)}`], ['Route', `${trip.origin || '—'} → ${trip.destination || '—'}`],
      ['Client', trip.client?.name || '—'], ['Cargo', trip.cargoDescription || trip.cargoCategory || '—'],
      ['Route distance', `${num(trip.standardDistanceKm || trip.route?.distanceKm).toLocaleString()} km`], ['Current location', detail.currentLocation?.label || (detail.currentLocation?.gpsLat ? `${detail.currentLocation.gpsLat}, ${detail.currentLocation.gpsLng}` : '—')],
      ['Fuel', `${num(trip.fuel?.issuedLitres).toLocaleString()} / ${num(trip.fuel?.allocatedLitres).toLocaleString()} L`], ['Mileage received', money(trip.mileage?.paid, trip.mileage?.currency)],
      ['Dispatch', dt(trip.milestones?.dispatchAt)], ['Loaded', dt(trip.milestones?.loadedAt)], ['Border arrival', dt(trip.milestones?.borderArrivalAt)], ['Border exit', dt(trip.milestones?.borderExitAt)],
      ['Offloading site arrival', dt(trip.milestones?.offloadingSiteArrivalAt)], ['Offloading completed', dt(trip.milestones?.offloadingEndAt)],
    ];
    rows.forEach(([label, value], i) => { const x = i % 2 === 0 ? left : right; if (i % 2 === 0 && i > 0) y += 38; textRow(doc, label, value, x, y); }); y += 48;
  }
  doc.fillColor(head.primary).font('Helvetica-Bold').fontSize(12).text('Performance snapshot', left, y); y += 20;
  const perf = detail.fuelEfficiency;
  textRow(doc, 'Completed trips', String(detail.completedTripCount), left, y); textRow(doc, 'Maintenance jobs', String(detail.maintenance?.summary?.totalJobs || 0), right, y); y += 42;
  textRow(doc, 'Loaded average', perf.loaded.kmPerLitre ? `${perf.loaded.kmPerLitre} km/L` : 'Insufficient classified fuel data', left, y); textRow(doc, 'Empty average', perf.empty.kmPerLitre ? `${perf.empty.kmPerLitre} km/L` : 'Insufficient classified fuel data', right, y); y += 42;
  textRow(doc, 'Repair cost', money(detail.maintenance?.summary?.totalCost, detail.maintenance?.summary?.currency), left, y); textRow(doc, 'Downtime', `${num(detail.maintenance?.summary?.downtimeHours).toLocaleString()} hours`, right, y);
  stampPdfFooters(doc, context, { reportTitle: 'Vehicle Operational Summary' }); doc.end();
});

export const vehicleTripHistoryReport = asyncHandler(async (req, res) => {
  const detail = await loadVehicleDetail(req.params.id, req); const context = await pdfContext(detail.vehicle.companyId);
  const doc = new PDFDocument({ size: 'A4', margin: 42, bufferPages: true });
  res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `inline; filename="${detail.vehicle.registrationNumber}-trip-history.pdf"`); doc.pipe(res);
  const head = drawPdfLetterhead(doc, context, { title: `Trip History — ${detail.vehicle.registrationNumber}`, preparedBy: req.user.email || req.user.username || req.user.id });
  let y = head.bodyY + 6; const margin = head.margin;
  doc.fillColor('#475569').font('Helvetica').fontSize(8.5).text(`Completed trips: ${detail.completedTripCount} · Current odometer: ${num(detail.vehicle.currentOdometer).toLocaleString()} km`, margin, y); y += 24;
  for (const trip of detail.tripHistory) {
    if (y > 710) { doc.addPage(); y = 55; }
    doc.fillColor('#111827').font('Helvetica-Bold').fontSize(9.5).text(`${trip.number}  ·  ${trip.origin || '—'} → ${trip.destination || '—'}`, margin, y, { width: 360 });
    doc.fillColor('#64748B').font('Helvetica').fontSize(8).text(`${trip.client?.name || 'No client'} · ${trip.cargoDescription || 'No cargo'} · ${num(trip.standardDistanceKm || trip.route?.distanceKm).toLocaleString()} km`, margin, y + 14, { width: 430 });
    doc.fillColor('#475569').text(`${dt(trip.actualDeparture)}  →  ${dt(trip.actualArrival)}`, margin, y + 26, { width: 430 });
    doc.fillColor('#E2E8F0').rect(margin, y + 40, head.contentWidth, 0.7).fill(); y += 50;
  }
  stampPdfFooters(doc, context, { reportTitle: 'Vehicle Trip History' }); doc.end();
});

export default {
  myFleet, myFleetInsights, vehicleDetail, myTruck, updateMyDriverProfile, updateDriverOperationalProfile,
  updateVehicleOperationalProfile, updateMyTruckProfile, recordOdometer,
  getTripFuelPoints, saveTripFuelPoints, vehicleOperationalReport, vehicleTripHistoryReport,
};


export const driverMessageThread = asyncHandler(async (req, res) => {
  if (req.user.role !== 'TRANSPORT_COORDINATOR') throw ApiError.forbidden('This shortcut is for Transport Coordinators');
  const coordinator = await employeeForUser(req.user.id);
  if (!coordinator) throw ApiError.forbidden('Your Transport Coordinator login is not linked to an employee profile');
  const driver = await prisma.driverProfile.findUnique({ where: { id: req.params.driverId } });
  if (!driver || driver.deletedAt || !driver.isActive) throw ApiError.notFound('Driver not found');
  if (!driver.assignedVehicleId) throw ApiError.badRequest('This driver is not currently assigned to a truck');
  const allowed = await canCoordinatorOperateVehicle({ companyId: driver.companyId, vehicleId: driver.assignedVehicleId, coordinatorId: coordinator.id });
  if (!allowed) throw ApiError.forbidden('You can only chat from My Fleet with drivers currently under your operational responsibility');
  const driverEmployee = driver.employeeId ? await prisma.employee.findUnique({ where: { id: driver.employeeId }, select: { userId: true } }) : null;
  if (!driverEmployee?.userId) throw ApiError.badRequest('This driver does not yet have a login account for Fleet chat');
  const thread = await findOrCreateDriverThread({ driver, driverUserId: driverEmployee.userId, coordinatorUserId: req.user.id, createdById: req.user.id });
  res.json({ success: true, data: thread });
});

// POST /fleet/me/coordinator-thread — the driver's side of the same chat:
// opens the conversation with whoever runs their truck right now (the
// temporary TC during a handover, otherwise the permanent one).
export const coordinatorMessageThread = asyncHandler(async (req, res) => {
  const employee = await employeeForUser(req.user.id);
  const driver = employee ? await prisma.driverProfile.findFirst({ where: { employeeId: employee.id, deletedAt: null, isActive: true } }) : null;
  if (!driver) throw ApiError.notFound('Your driver profile was not found');
  const vehicle = driver.assignedVehicleId ? await prisma.vehicle.findUnique({ where: { id: driver.assignedVehicleId }, select: { assignedCoordinatorId: true } }) : null;
  const coordinatorId = vehicle
    ? await operationalCoordinatorIdForVehicle({ companyId: driver.companyId, vehicleId: driver.assignedVehicleId, permanentCoordinatorId: vehicle.assignedCoordinatorId || driver.assignedCoordinatorId })
    : driver.assignedCoordinatorId;
  const coordinator = coordinatorId ? await prisma.employee.findUnique({ where: { id: coordinatorId }, select: { userId: true } }) : null;
  if (!coordinator?.userId) throw ApiError.badRequest('You do not have a coordinator with a FleetOps login yet');
  const thread = await findOrCreateDriverThread({ driver, driverUserId: req.user.id, coordinatorUserId: coordinator.userId, createdById: req.user.id });
  res.json({ success: true, data: thread });
});
