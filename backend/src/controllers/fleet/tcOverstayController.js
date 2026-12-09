import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import {
  coordinatorEmployeeForUser,
  activeTemporaryAssignmentsForCoordinator,
  activeOutgoingAssignmentsForCoordinator,
  canCoordinatorOperateVehicle,
} from '../../services/fleet/responsibility.service.js';
import { computeTripOverstay, OVERSTAY_ACTIVE_STATUSES } from '../../services/fleet/overstay.service.js';
import { logActivity } from '../../utils/activity.js';

const CATEGORIES = new Set(['BORDER', 'LOADING', 'DESTINATION', 'OFFLOADING', 'WORKSHOP', 'IDLE_NO_MOVEMENT', 'DOCUMENTS', 'CUSTOMER_DELAY', 'OTHER']);
const ACTIVE_TRIP_STATUSES = [...OVERSTAY_ACTIVE_STATUSES, 'LOADED', 'ARRIVED', 'OFFLOADING', 'DELIVERED'];

function clean(value) {
  const s = String(value ?? '').trim();
  return s || null;
}

function dateOrNull(value, label) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw ApiError.badRequest(`${label} is invalid`);
  return d;
}

async function tcScope(req) {
  if (req.user.role !== 'TRANSPORT_COORDINATOR') throw ApiError.forbidden('This page is available to Transport Coordinators only');
  const employee = await coordinatorEmployeeForUser(req.user.id);
  if (!employee) throw ApiError.forbidden('Your Transport Coordinator employee profile is not linked to this login');
  const [incoming, outgoing] = await Promise.all([
    activeTemporaryAssignmentsForCoordinator({ companyId: employee.companyId, coordinatorId: employee.id }),
    activeOutgoingAssignmentsForCoordinator({ companyId: employee.companyId, coordinatorId: employee.id }),
  ]);
  const incomingIds = incoming.map((x) => x.vehicleId);
  const outgoingIds = new Set(outgoing.map((x) => x.vehicleId));
  const vehicles = await prisma.vehicle.findMany({
    where: {
      companyId: employee.companyId, deletedAt: null, isActive: true,
      OR: [{ assignedCoordinatorId: employee.id }, ...(incomingIds.length ? [{ id: { in: incomingIds } }] : [])],
    },
    select: { id: true, registrationNumber: true, assignedDriverId: true },
    orderBy: { registrationNumber: 'asc' },
  });
  const visible = vehicles.filter((v) => !outgoingIds.has(v.id));
  return { employee, vehicles: visible, vehicleIds: visible.map((v) => v.id) };
}

async function assertVehicle(req, vehicleId) {
  const scope = await tcScope(req);
  if (!scope.vehicleIds.includes(vehicleId)) throw ApiError.forbidden('You can only manage overstay records for trucks currently under your operational responsibility');
  const allowed = await canCoordinatorOperateVehicle({ companyId: scope.employee.companyId, vehicleId, coordinatorId: scope.employee.id });
  if (!allowed) throw ApiError.forbidden('This truck is not currently under your operational responsibility');
  return scope;
}

async function resolveTrailer(vehicleId, trip) {
  if (trip?.trailerId) return trip.trailerId;
  const assignment = await prisma.vehicleTrailerAssignment.findFirst({ where: { vehicleId, unassignedAt: null }, orderBy: { assignedAt: 'desc' }, select: { trailerId: true } });
  return assignment?.trailerId || null;
}

async function hydrate(records, vehicleIds) {
  const tripIds = [...new Set(records.map((r) => r.tripId).filter(Boolean))];
  const trailerIds = [...new Set(records.map((r) => r.trailerId).filter(Boolean))];
  const [vehicles, trips, trailers] = await Promise.all([
    vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } }) : [],
    tripIds.length ? prisma.trip.findMany({ where: { id: { in: tripIds } }, select: { id: true, number: true, origin: true, destination: true, status: true, routeId: true } }) : [],
    trailerIds.length ? prisma.trailer.findMany({ where: { id: { in: trailerIds } }, select: { id: true, registrationNumber: true } }) : [],
  ]);
  const vMap = new Map(vehicles.map((x) => [x.id, x]));
  const tMap = new Map(trips.map((x) => [x.id, x]));
  const trMap = new Map(trailers.map((x) => [x.id, x]));
  return records.map((r) => ({
    ...r,
    truck: vMap.get(r.vehicleId)?.registrationNumber || '—',
    trailer: r.trailerId ? trMap.get(r.trailerId)?.registrationNumber || '—' : '—',
    trip: r.tripId ? tMap.get(r.tripId) || null : null,
  }));
}

export const list = asyncHandler(async (req, res) => {
  const scope = await tcScope(req);
  if (!scope.vehicleIds.length) return res.json({ success: true, data: { records: [], detected: [], trucks: [], summary: { open: 0, resolved: 0, detected: 0, approaching: 0 } } });
  const status = String(req.query.status || '').toUpperCase();
  const where = { companyId: scope.employee.companyId, vehicleId: { in: scope.vehicleIds } };
  if (['OPEN', 'RESOLVED', 'CANCELLED'].includes(status)) where.status = status;
  const records = await prisma.fleetOverstayRecord.findMany({ where, orderBy: [{ status: 'asc' }, { startedAt: 'desc' }, { createdAt: 'desc' }], take: 1000 });
  const hydrated = await hydrate(records, scope.vehicleIds);

  const activeTrips = await prisma.trip.findMany({ where: { companyId: scope.employee.companyId, vehicleId: { in: scope.vehicleIds }, deletedAt: null, status: { in: ACTIVE_TRIP_STATUSES } }, orderBy: { updatedAt: 'desc' } });
  const routeIds = [...new Set(activeTrips.map((t) => t.routeId).filter(Boolean))];
  const routes = routeIds.length ? await prisma.route.findMany({ where: { id: { in: routeIds } } }) : [];
  const rMap = new Map(routes.map((r) => [r.id, r]));
  const vMap = new Map(scope.vehicles.map((v) => [v.id, v]));
  const tripDrivers = await prisma.driverProfile.findMany({ where: { id: { in: [...new Set(activeTrips.map((t) => t.driverId).filter(Boolean))] } }, select: { id: true, operationalName: true, externalName: true } }).catch(() => []);
  const tripDriverName = new Map(tripDrivers.map((d) => [d.id, d.operationalName || d.externalName || null]));
  const detected = activeTrips.map((trip) => {
    const route = trip.routeId ? rMap.get(trip.routeId) : null;
    const overstay = computeTripOverstay(trip, route);
    return {
      tripId: trip.id, tripNumber: trip.number, vehicleId: trip.vehicleId, truck: vMap.get(trip.vehicleId)?.registrationNumber || '—',
      route: route?.name || `${trip.origin || '—'} → ${trip.destination || '—'}`, status: trip.status,
      driverName: trip.driverId ? tripDriverName.get(trip.driverId) || null : null,
      overstay,
      // The TC's own open records for this trip: the same delay, as recorded on the register.
      records: hydrated.filter((r) => r.tripId === trip.id && r.status === 'OPEN').map((r) => ({ id: r.id, category: r.category, reason: r.reason, location: r.location, startedAt: r.startedAt })),
    };
  }).filter((x) => x.overstay?.configured && ['WARNING', 'OVERSTAY'].includes(x.overstay.status));

  // Trailer and driver per truck so the "Add record" picker can search them too.
  const [trailers, drivers] = await Promise.all([
    prisma.trailer.findMany({ where: { assignedVehicleId: { in: scope.vehicleIds }, deletedAt: null }, select: { registrationNumber: true, assignedVehicleId: true } }),
    prisma.driverProfile.findMany({ where: { id: { in: scope.vehicles.map((v) => v.assignedDriverId).filter(Boolean) } }, select: { id: true, operationalName: true, externalName: true, employeeId: true } }),
  ]);
  const employees = await prisma.employee.findMany({ where: { id: { in: drivers.map((d) => d.employeeId).filter(Boolean) } }, select: { id: true, firstName: true, lastName: true } });
  const empName = new Map(employees.map((e) => [e.id, `${e.firstName} ${e.lastName}`.trim()]));
  const trailerBy = new Map(trailers.map((t) => [t.assignedVehicleId, t.registrationNumber]));
  const driverBy = new Map(drivers.map((d) => [d.id, d.operationalName || empName.get(d.employeeId) || d.externalName || null]));
  const trucks = scope.vehicles.map((v) => ({ ...v, trailer: trailerBy.get(v.id) || null, driverName: driverBy.get(v.assignedDriverId) || null }));

  res.json({ success: true, data: {
    records: hydrated,
    detected,
    trucks,
    summary: {
      open: hydrated.filter((r) => r.status === 'OPEN').length,
      resolved: hydrated.filter((r) => r.status === 'RESOLVED').length,
      detected: detected.filter((r) => r.overstay.status === 'OVERSTAY').length,
      approaching: detected.filter((r) => r.overstay.status === 'WARNING').length,
      awaitingReview: detected.filter((r) => r.overstay.reviewStatus === 'PENDING_REVIEW').length,
    },
  } });
});

export const create = asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (!b.vehicleId) throw ApiError.badRequest('Select a truck');
  const scope = await assertVehicle(req, b.vehicleId);
  const category = String(b.category || 'OTHER').toUpperCase();
  if (!CATEGORIES.has(category)) throw ApiError.badRequest('Invalid overstay type');
  const reason = clean(b.reason);
  if (!reason) throw ApiError.badRequest('Reason is required');
  const startedAt = dateOrNull(b.startedAt, 'Started at') || new Date();
  const expectedClearAt = dateOrNull(b.expectedClearAt, 'Expected clear time');
  if (expectedClearAt && expectedClearAt < startedAt) throw ApiError.badRequest('Expected clear time cannot be before the overstay start');

  let trip = null;
  if (b.tripId) {
    trip = await prisma.trip.findFirst({ where: { id: b.tripId, companyId: scope.employee.companyId, vehicleId: b.vehicleId, deletedAt: null } });
    if (!trip) throw ApiError.badRequest('The selected safari does not belong to this truck');
  } else {
    trip = await prisma.trip.findFirst({ where: { companyId: scope.employee.companyId, vehicleId: b.vehicleId, deletedAt: null, status: { in: ACTIVE_TRIP_STATUSES } }, orderBy: { updatedAt: 'desc' } });
  }
  const trailerId = await resolveTrailer(b.vehicleId, trip);
  // Lock the truck so two saves at once cannot both pass the duplicate check.
  const row = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${b.vehicleId} FOR UPDATE`;
    const duplicate = await tx.fleetOverstayRecord.findFirst({ where: { companyId: scope.employee.companyId, vehicleId: b.vehicleId, tripId: trip?.id || null, category, status: 'OPEN' } });
    if (duplicate) throw ApiError.badRequest('An open overstay record of this type already exists for this truck/safari');
    return tx.fleetOverstayRecord.create({ data: {
      companyId: scope.employee.companyId, vehicleId: b.vehicleId, trailerId, tripId: trip?.id || null,
      coordinatorId: scope.employee.id, category, location: clean(b.location), startedAt, expectedClearAt,
      reason, notes: clean(b.notes), status: 'OPEN', createdById: req.user.id, updatedById: req.user.id,
    } });
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'FleetOverstayRecord', entityId: row.id, metadata: { vehicleId: row.vehicleId, tripId: row.tripId, category }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

export const update = asyncHandler(async (req, res) => {
  const row = await prisma.fleetOverstayRecord.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Overstay record not found');
  await assertVehicle(req, row.vehicleId);
  if (row.status !== 'OPEN') throw ApiError.badRequest('Only open overstay records can be edited');
  const b = req.body || {};
  const data = { updatedById: req.user.id };
  if ('category' in b) { const category = String(b.category || '').toUpperCase(); if (!CATEGORIES.has(category)) throw ApiError.badRequest('Invalid overstay type'); data.category = category; }
  if ('location' in b) data.location = clean(b.location);
  if ('reason' in b) { const reason = clean(b.reason); if (!reason) throw ApiError.badRequest('Reason is required'); data.reason = reason; }
  if ('notes' in b) data.notes = clean(b.notes);
  if ('startedAt' in b) data.startedAt = dateOrNull(b.startedAt, 'Started at');
  if ('expectedClearAt' in b) data.expectedClearAt = dateOrNull(b.expectedClearAt, 'Expected clear time');
  const updated = await prisma.fleetOverstayRecord.update({ where: { id: row.id }, data });
  res.json({ success: true, data: updated });
});

export const resolve = asyncHandler(async (req, res) => {
  const row = await prisma.fleetOverstayRecord.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Overstay record not found');
  await assertVehicle(req, row.vehicleId);
  if (row.status !== 'OPEN') throw ApiError.badRequest('This overstay record is already closed');
  // Conditional update: only an OPEN record is resolved, so two resolves cannot both win.
  const result = await prisma.fleetOverstayRecord.updateMany({ where: { id: row.id, status: 'OPEN' }, data: {
    status: 'RESOLVED', resolvedAt: new Date(), resolutionNotes: clean(req.body?.resolutionNotes), updatedById: req.user.id,
  } });
  if (result.count !== 1) throw ApiError.conflict('This overstay record is already closed');
  const updated = await prisma.fleetOverstayRecord.findUnique({ where: { id: row.id } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'FleetOverstayRecord', entityId: row.id, metadata: { status: 'RESOLVED' }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});
