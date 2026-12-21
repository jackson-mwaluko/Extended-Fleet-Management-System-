import { OPEN_TRIP_STATUSES, ALLOCATABLE_TRIP_STATUSES, CLOSED_TRIP_STATUSES, assertTruckAvailable } from '../../services/fleet/tripAvailability.service.js';
import { evaluateTrip } from '../../services/fleet/tripControl.service.js';
import { lateness } from '../../services/fleet/lateTrips.service.js';
import { finishEndedBookings, linkBookingToTrip, startWaitingBookings } from '../../services/fleet/booking.service.js';
import { teamCoordinatorIds } from '../../services/fleet/responsibility.service.js';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { notify } from '../../services/notification.service.js';
import { fleetScopeWhere, canAccessFleetCompany, hasFleetPermission } from '../../utils/fleetAccess.js';
import tripSvc from '../../services/fleet/trip.service.js';
import { detectTripRisks, riskReviewReason } from '../../services/fleet/tripRisk.service.js';
import safetySvc from '../../services/fleet/safety.service.js';
import { resolveDriverProfileId } from '../../services/fleet/dailyUpdate.service.js';
import { activeTemporaryAssignmentForVehicle, activeTemporaryAssignmentsForCoordinator, activeOutgoingAssignmentsForCoordinator, canCoordinatorOperateVehicle, canCoordinatorViewVehicle } from '../../services/fleet/responsibility.service.js';
import { evaluateTripCompliance } from '../../services/fleet/compliance.service.js';
import { buildTripRouteOverview } from '../../services/fleet/tripRouteOverview.service.js';
import { findLoadingSource, loadCargoImportSources } from '../../services/fleet/cargoImportSource.service.js';
import { revenueForTrip } from '../../services/fleet/cargoRate.service.js';
import { notifyTripCancelled, notifyTripAllocated } from '../../services/fleet/tripCancelNotice.service.js';
import { assertNoSheqHold } from '../../services/sheq/dispatchHold.service.js';
import { loadDriverTrainingContext, driverTrainingGaps } from '../../services/sheq/trainingEligibility.service.js';
import { revenueVariance } from '../../utils/revenue.js';


async function transportCoordinatorEmployee(req) {
  return prisma.employee.findFirst({
    where: { userId: req.user.id, deletedAt: null, isActive: true },
    select: { id: true, companyId: true, firstName: true, lastName: true },
  });
}

async function tripRoleScope(req) {
  if (req.user.role === 'DRIVER') {
    const driverId = await resolveDriverProfileId(req.user.id);
    return { driverId: driverId || '__none__' };
  }
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const employee = await transportCoordinatorEmployee(req);
    if (!employee) return { id: '__none__' };

    const [permanentVehicles, incoming] = await Promise.all([
      prisma.vehicle.findMany({
        where: { companyId: employee.companyId, assignedCoordinatorId: employee.id, deletedAt: null },
        select: { id: true },
      }),
      activeTemporaryAssignmentsForCoordinator({ companyId: employee.companyId, coordinatorId: employee.id }),
    ]);
    const visibleVehicleIds = [...new Set([
      ...permanentVehicles.map((v) => v.id),
      ...incoming.map((x) => x.vehicleId),
    ])];

    // The permanent TC keeps read visibility even while a truck is temporarily
    // handed over; the receiving TC gains read visibility only for active cover.
    return {
      OR: [
        { coordinatorId: { in: await teamCoordinatorIds(employee.id) } },
        ...(visibleVehicleIds.length ? [{ vehicleId: { in: visibleVehicleIds } }] : []),
      ],
    };
  }
  return {};
}

async function ensureTripRowAccess(req, trip, { write = false } = {}) {
  if (req.user.role === 'DRIVER') {
    const driverId = await resolveDriverProfileId(req.user.id);
    if (!driverId || trip.driverId !== driverId) throw ApiError.forbidden('You can only access your own trips');
  }
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const employee = await transportCoordinatorEmployee(req);
    if (!employee) throw ApiError.forbidden('Your employee profile is not linked to a transport coordinator account');

    if (!trip.vehicleId) {
      if (trip.coordinatorId !== employee.id) throw ApiError.forbidden('You can only access trips assigned to you');
      return;
    }

    const allowed = write
      ? await canCoordinatorOperateVehicle({ companyId: trip.companyId, vehicleId: trip.vehicleId, coordinatorId: employee.id })
      : await canCoordinatorViewVehicle({ companyId: trip.companyId, vehicleId: trip.vehicleId, coordinatorId: employee.id });
    if (!allowed) {
      throw ApiError.forbidden(write
        ? 'This truck is not currently under your operational responsibility'
        : 'You can only view your permanent trucks and active handover trucks');
    }
  }
}

async function guard(req, companyId) {
  if (!companyId) throw ApiError.badRequest('companyId is required');
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('No fleet access to this company');
}



const ACTIVE_ROUTE_STATUSES = OPEN_TRIP_STATUSES;

// Dispatch lookup: returns only trucks that are not already on an unfinished
// trip. Each option carries the permanent driver, hooked trailer and TC so the
// New Trip form can populate them automatically and show precise blockers.
export const tripAssignmentOptions = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  let vehicleWhere = { ...scope, deletedAt: null, isActive: true };
  let incomingMap = new Map();
  let sourceNameMap = new Map();

  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const employee = await transportCoordinatorEmployee(req);
    if (!employee) return res.json({ success: true, data: { options: [], excludedActiveCount: 0, excludedActiveTrips: [] } });

    const [incoming, outgoing] = await Promise.all([
      activeTemporaryAssignmentsForCoordinator({ companyId: employee.companyId, coordinatorId: employee.id }),
      activeOutgoingAssignmentsForCoordinator({ companyId: employee.companyId, coordinatorId: employee.id }),
    ]);
    incomingMap = new Map(incoming.map((x) => [x.vehicleId, x]));
    const outgoingIds = new Set(outgoing.map((x) => x.vehicleId));
    const incomingIds = [...incomingMap.keys()];

    const sourceIds = [...new Set(incoming.map((x) => x.originalCoordinatorId).filter(Boolean))];
    if (sourceIds.length) {
      const sourceEmployees = await prisma.employee.findMany({
        where: { id: { in: sourceIds }, deletedAt: null },
        select: { id: true, firstName: true, lastName: true },
      });
      sourceNameMap = new Map(sourceEmployees.map((x) => [x.id, [x.firstName, x.lastName].filter(Boolean).join(' ')]));
    }

    // Dispatch is based on OPERATIONAL responsibility: permanent trucks that
    // have not been handed out + active trucks temporarily handed to this TC.
    vehicleWhere = {
      ...scope,
      deletedAt: null,
      isActive: true,
      OR: [
        { assignedCoordinatorId: employee.id, ...(outgoingIds.size ? { id: { notIn: [...outgoingIds] } } : {}) },
        ...(incomingIds.length ? [{ id: { in: incomingIds } }] : []),
      ],
    };
  }

  const vehicles = await prisma.vehicle.findMany({
    where: vehicleWhere,
    orderBy: { registrationNumber: 'asc' },
    select: {
      id: true, companyId: true, registrationNumber: true, make: true, model: true, status: true,
      assignedDriverId: true, assignedCoordinatorId: true,
    },
    take: 600,
  });
  const vehicleIds = vehicles.map((v) => v.id);
  if (!vehicleIds.length) return res.json({ success: true, data: { options: [], excludedActiveCount: 0, excludedActiveTrips: [] } });

  const activeTrips = await prisma.trip.findMany({
    where: { vehicleId: { in: vehicleIds }, status: { in: ACTIVE_ROUTE_STATUSES }, deletedAt: null },
    select: { id: true, number: true, status: true, vehicleId: true, destination: true },
  });
  const activeByVehicle = new Map(activeTrips.map((t) => [t.vehicleId, t]));
  const dispatchable = vehicles.filter((v) => !activeByVehicle.has(v.id));
  const dispatchableIds = dispatchable.map((v) => v.id);

  const assignments = dispatchableIds.length ? await prisma.vehicleTrailerAssignment.findMany({
    where: { vehicleId: { in: dispatchableIds }, unassignedAt: null },
    orderBy: { assignedAt: 'desc' },
  }) : [];
  const latestTrailerByVehicle = new Map();
  for (const a of assignments) if (!latestTrailerByVehicle.has(a.vehicleId)) latestTrailerByVehicle.set(a.vehicleId, a.trailerId);

  const trailerIds = [...new Set(latestTrailerByVehicle.values())];
  const driverIds = [...new Set(dispatchable.map((v) => v.assignedDriverId).filter(Boolean))];
  const trainingContexts = new Map(await Promise.all([...new Set(dispatchable.map((v) => v.companyId))].map(async (companyId) => {
    const companyDriverIds = dispatchable.filter((vehicle) => vehicle.companyId === companyId).map((vehicle) => vehicle.assignedDriverId).filter(Boolean);
    return [companyId, await loadDriverTrainingContext(companyId, companyDriverIds)];
  })));
  const operationalCoordinatorIds = [...new Set(dispatchable.map((v) => incomingMap.get(v.id)?.temporaryCoordinatorId || v.assignedCoordinatorId).filter(Boolean))];
  const [trailers, drivers, coordinators] = await Promise.all([
    trailerIds.length ? prisma.trailer.findMany({ where: { id: { in: trailerIds }, deletedAt: null }, select: { id: true, registrationNumber: true, trailerType: true, status: true } }) : [],
    driverIds.length ? prisma.driverProfile.findMany({ where: { id: { in: driverIds }, deletedAt: null }, select: { id: true, employeeId: true, externalName: true, externalPhone: true, operationalName: true, operationalPhone: true, opStatus: true, isActive: true, licenceExpiry: true } }) : [],
    operationalCoordinatorIds.length ? prisma.employee.findMany({ where: { id: { in: operationalCoordinatorIds }, deletedAt: null }, select: { id: true, firstName: true, lastName: true, userId: true } }) : [],
  ]);
  const employeeIds = drivers.map((d) => d.employeeId).filter(Boolean);
  const driverEmployees = employeeIds.length ? await prisma.employee.findMany({ where: { id: { in: employeeIds }, deletedAt: null }, select: { id: true, firstName: true, middleName: true, lastName: true, personalPhone: true } }) : [];

  const trailerMap = new Map(trailers.map((x) => [x.id, x]));
  const driverEmployeeMap = new Map(driverEmployees.map((x) => [x.id, x]));
  const driverMap = new Map(drivers.map((x) => {
    const e = x.employeeId ? driverEmployeeMap.get(x.employeeId) : null;
    return [x.id, { ...x, displayName: x.operationalName || (e ? [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' ') : x.externalName || 'Unnamed driver'), phone: x.operationalPhone || e?.personalPhone || x.externalPhone || null }];
  }));
  const coordinatorMap = new Map(coordinators.map((x) => [x.id, { ...x, displayName: [x.firstName, x.lastName].filter(Boolean).join(' ') }]));

  const options = dispatchable.map((vehicle) => {
    const trailerId = latestTrailerByVehicle.get(vehicle.id) || null;
    const trailer = trailerId ? trailerMap.get(trailerId) || null : null;
    const driver = vehicle.assignedDriverId ? driverMap.get(vehicle.assignedDriverId) || null : null;
    const trainingGaps = driver ? driverTrainingGaps(driver.id, trainingContexts.get(vehicle.companyId)) : [];
    const incoming = incomingMap.get(vehicle.id) || null;
    const coordinatorId = incoming?.temporaryCoordinatorId || vehicle.assignedCoordinatorId;
    const coordinator = coordinatorId ? coordinatorMap.get(coordinatorId) || null : null;
    const blockers = [
      !driver ? 'No driver assigned' : null,
      !trailer ? 'No trailer hooked' : null,
      !coordinator ? 'No Transport Coordinator assigned' : null,
      driver && (!driver.isActive || !['AVAILABLE', 'ASSIGNED'].includes(driver.opStatus)) ? `Driver is ${driver.opStatus}` : null,
      ...trainingGaps.map((gap) => `Mandatory training ${gap.reason === 'NO_RECORD' ? 'missing' : gap.reason === 'NOT_PASSED' ? 'not passed' : 'expired'}: ${gap.courseName}`),
      trailer && ['UNDER_MAINTENANCE', 'OUT_OF_SERVICE', 'RETIRED'].includes(trailer.status) ? `Trailer is ${trailer.status}` : null,
      ['UNDER_MAINTENANCE', 'BREAKDOWN', 'ACCIDENT', 'SUSPENDED', 'OUT_OF_SERVICE', 'RETIRED'].includes(vehicle.status) ? `Truck is ${vehicle.status}` : null,
    ].filter(Boolean);
    return {
      ...vehicle, driver, trailer, coordinator, trainingEligibility: { eligible: trainingGaps.length === 0, gaps: trainingGaps }, ready: blockers.length === 0, blockers,
      responsibility: incoming ? {
        type: 'TEMPORARY_HANDOVER',
        sourceCoordinatorId: incoming.originalCoordinatorId,
        sourceCoordinatorName: sourceNameMap.get(incoming.originalCoordinatorId) || 'Transport Coordinator',
        handoverId: incoming.invite?.handover?.id || null,
        startDate: incoming.invite?.handover?.startDate || null,
        endDate: incoming.invite?.handover?.endDate || null,
      } : { type: 'PERMANENT' },
    };
  });

  res.json({
    success: true,
    data: {
      options,
      excludedActiveCount: activeTrips.length,
      excludedActiveTrips: activeTrips.map((t) => ({ id: t.id, number: t.number, status: t.status, destination: t.destination, vehicleId: t.vehicleId })),
    },
  });
});

export const routeOverview = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const roleScope = await tripRoleScope(req);
  const where = { AND: [scope, roleScope, { deletedAt: null }] };
  if (req.query.status) where.status = req.query.status;
  res.json({ success: true, data: await buildTripRouteOverview(where, req.query) });
});

export const listTrips = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const roleScope = await tripRoleScope(req);
  // Keep company/access scope and role responsibility scope independent so an
  // OR in either scope can never overwrite the other.
  const where = { AND: [scope, roleScope, { deletedAt: null }] };
  if (req.query.status) where.status = req.query.status;
  if (req.query.driverId && req.user.role !== 'DRIVER') where.driverId = req.query.driverId;
  // ?kind=DISPATCH keeps cargo shipments (listed under Shipments) off the Trips page.
  if (['DISPATCH', 'CARGO_MOVEMENT'].includes(req.query.kind)) where.tripKind = req.query.kind;
  const rows = await prisma.trip.findMany({ where, orderBy: { createdAt: 'desc' }, take: 300 });
  const clientIds = [...new Set(rows.map((row) => row.clientId).filter(Boolean))];
  const vehicleIds = [...new Set(rows.map((row) => row.vehicleId).filter(Boolean))];
  // One batch each: the client's name and the truck's registration, for the list.
  const [clients, vehicles, marks] = await Promise.all([
    clientIds.length ? prisma.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, name: true } }) : [],
    vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true, make: true, model: true } }).catch(() => []) : [],
    // Which open trips are running late (the dashboard's Delayed rule), for the Delayed filter.
    lateness(rows).catch(() => new Map()),
  ]);
  const clientNames = new Map(clients.map((client) => [client.id, client.name]));
  const trucks = new Map(vehicles.map((v) => [v.id, v]));
  res.json({
    success: true,
    data: rows.map((row) => {
      const truck = trucks.get(row.vehicleId);
      const mark = marks.get(row.id);
      return { ...row, clientName: clientNames.get(row.clientId) || null, truckNumber: truck?.registrationNumber || null, truckModel: [truck?.make, truck?.model].filter(Boolean).join(' ') || null, late: Boolean(mark?.late), overstay: mark?.overstay || null };
    }),
  });
});

/**
 * GET /fleet/trips/:id/control — what this trip still owes: each requirement
 * (fuel, mileage, expenses, rate, weights, POD, invoice, closure) with its
 * status, department and fix link, plus the trip's separate statuses and health.
 */
export const getTripControl = asyncHandler(async (req, res) => {
  const trip = await prisma.trip.findUnique({ where: { id: req.params.id }, select: { id: true, companyId: true, deletedAt: true, vehicleId: true, driverId: true, coordinatorId: true } });
  if (!trip || trip.deletedAt) throw ApiError.notFound('Trip not found');
  await guard(req, trip.companyId);
  await ensureTripRowAccess(req, trip);
  const result = await evaluateTrip(trip.id);
  res.json({ success: true, data: { requirements: result.requirements, summary: result.summary } });
});

export const getTrip = asyncHandler(async (req, res) => {
  const trip = await prisma.trip.findUnique({ where: { id: req.params.id }, include: { offers: { orderBy: { offeredAt: 'desc' } }, statusHistory: { orderBy: { createdAt: 'desc' }, take: 50 }, loadingRecords: true, offloadingRecords: true, inspections: { include: { results: true } } } });
  if (!trip || trip.deletedAt) throw ApiError.notFound('Trip not found');
  await guard(req, trip.companyId);
  await ensureTripRowAccess(req, trip);
  const activeCover = trip.vehicleId ? await activeTemporaryAssignmentForVehicle({ companyId: trip.companyId, vehicleId: trip.vehicleId }) : null;
  const operationalCoordinatorId = activeCover?.temporaryCoordinatorId || trip.coordinatorId || null;
  const [assignedRoute, vehicle, driverProfile, trailer, coordinator, recordedCoordinator] = await Promise.all([
    trip.routeId ? prisma.route.findUnique({ where: { id: trip.routeId }, include: { refuelPoints: { where: { isActive: true }, orderBy: { sequence: 'asc' } } } }) : null,
    trip.vehicleId ? prisma.vehicle.findUnique({ where: { id: trip.vehicleId }, select: { id: true, registrationNumber: true, make: true, model: true, assignedCoordinatorId: true } }) : null,
    trip.driverId ? prisma.driverProfile.findUnique({ where: { id: trip.driverId } }) : null,
    trip.trailerId ? prisma.trailer.findUnique({ where: { id: trip.trailerId }, select: { id: true, registrationNumber: true, trailerType: true } }) : null,
    operationalCoordinatorId ? prisma.employee.findUnique({ where: { id: operationalCoordinatorId }, select: { id: true, firstName: true, lastName: true, personalPhone: true } }) : null,
    trip.coordinatorId && trip.coordinatorId !== operationalCoordinatorId ? prisma.employee.findUnique({ where: { id: trip.coordinatorId }, select: { id: true, firstName: true, lastName: true, personalPhone: true } }) : null,
  ]);
  let route = assignedRoute;
  const origin = trip.loadingPoint || trip.origin;
  const destination = trip.offloadingPoint || trip.destination;
  if (!route && !trip.routeId && origin && destination) {
    const matches = await prisma.route.findMany({ where: { companyId: trip.companyId,
      origin: { equals: origin.trim(), mode: 'insensitive' }, destination: { equals: destination.trim(), mode: 'insensitive' } },
      include: { refuelPoints: { where: { isActive: true }, orderBy: { sequence: 'asc' } } }, take: 2 });
    if (matches.length === 1) route = matches[0];
  }
  const source = findLoadingSource(trip, vehicle?.registrationNumber, await loadCargoImportSources([trip]));
  const client = trip.clientId ? await prisma.client.findFirst({ where: { id: trip.clientId, companyId: trip.companyId }, select: { name: true } }) : null;
  let driver = driverProfile;
  if (driverProfile?.employeeId) {
    const employee = await prisma.employee.findUnique({ where: { id: driverProfile.employeeId }, select: { firstName: true, middleName: true, lastName: true, personalPhone: true } });
    driver = { ...driverProfile, employee, displayName: driverProfile.operationalName || (employee ? [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(' ') : driverProfile.externalName), phone: driverProfile.operationalPhone || employee?.personalPhone || driverProfile.externalPhone || null };
  } else if (driverProfile) driver = { ...driverProfile, displayName: driverProfile.operationalName || driverProfile.externalName || null, phone: driverProfile.operationalPhone || driverProfile.externalPhone || null };
  res.json({
    success: true,
    data: {
      ...trip, origin: origin || route?.origin, destination: destination || route?.destination,
      clientName: client?.name || source.client || '', route, vehicle, trailer, driver, coordinator,
      recordedCoordinator,
      responsibility: activeCover ? {
        type: 'TEMPORARY_HANDOVER',
        sourceCoordinatorId: activeCover.originalCoordinatorId,
        temporaryCoordinatorId: activeCover.temporaryCoordinatorId,
        handoverId: activeCover.invite?.handover?.id || null,
        startDate: activeCover.invite?.handover?.startDate || null,
        endDate: activeCover.invite?.handover?.endDate || null,
      } : { type: 'PERMANENT' },
    },
  });
});

export const listClients = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const rows = await prisma.client.findMany({ where: { ...scope, deletedAt: null, isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, code: true, phone: true } });
  res.json({ success: true, data: rows });
});

export const createTrip = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  await guard(req, companyId);
  let payload = { ...req.body, companyId };
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const employee = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null, isActive: true }, select: { id: true, companyId: true } });
    if (!employee) throw ApiError.forbidden('Your employee profile is not linked to a transport coordinator account');
    if (payload.vehicleId) {
      const allowed = await canCoordinatorOperateVehicle({ companyId, vehicleId: payload.vehicleId, coordinatorId: employee.id });
      if (!allowed) throw ApiError.forbidden('You can only create trips for trucks currently under your operational responsibility');
    }
    payload = { ...payload, coordinatorId: employee.id };
  }
  const trip = await tripSvc.createTrip(payload, req.user);
  // A booked truck put on a trip: its booking becomes Allocated and points at this trip.
  await linkBookingToTrip(trip).catch(() => null);
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'Trip', entityId: trip.id, metadata: { number: trip.number }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: trip });
});

export const updateTrip = asyncHandler(async (req, res) => {
  const trip = await prisma.trip.findUnique({ where: { id: req.params.id } });
  if (!trip || trip.deletedAt) throw ApiError.notFound('Trip not found');
  await guard(req, trip.companyId);
  if (req.user.role === 'DRIVER') throw ApiError.forbidden('Use Daily Journey Update to update your trip');
  await ensureTripRowAccess(req, trip, { write: true });
  const b = { ...req.body };
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    delete b.coordinatorId;
    if (b.vehicleId && b.vehicleId !== trip.vehicleId) {
      const employee = await transportCoordinatorEmployee(req);
      const allowed = employee && await canCoordinatorOperateVehicle({ companyId: trip.companyId, vehicleId: b.vehicleId, coordinatorId: employee.id });
      if (!allowed) throw ApiError.forbidden('You can only move a trip to a truck currently under your operational responsibility');
    }
  }
  const data = { updatedById: req.user.id };
  for (const k of ['clientId', 'routeId', 'complianceOperation', 'origin', 'destination', 'loadingPoint', 'offloadingPoint', 'vehicleId', 'trailerId', 'driverId', 'coordinatorId', 'cargoDescription', 'cargoCategory', 'cargoQuantity', 'cargoWeight', 'containerNumber', 'sealNumber', 'referenceNumber', 'standardDistanceKm', 'fuelAllocationLitres', 'mileageAllowance', 'returnMileageAllowance', 'specialInstructions', 'priority']) if (k in b) data[k] = b[k];
  const clientChanged = Object.hasOwn(b, 'clientId');
  const nextClientId = clientChanged ? b.clientId : trip.clientId;
  if (clientChanged && !nextClientId) throw ApiError.badRequest('A trip client cannot be removed');
  if (nextClientId) {
    const client = await prisma.client.findFirst({ where: { id: nextClientId, companyId: trip.companyId, ...(clientChanged ? { deletedAt: null, isActive: true } : {}) }, select: { id: true } });
    if (!client) throw ApiError.badRequest('Selected client does not belong to this company or is inactive');
    data.clientId = nextClientId;
  }
  let routeTemplate = null;
  if (data.routeId) {
    routeTemplate = await prisma.route.findFirst({ where: { id: data.routeId, companyId: trip.companyId, isActive: true }, include: { refuelPoints: { where: { isActive: true }, orderBy: { sequence: 'asc' } } } });
    if (!routeTemplate) throw ApiError.badRequest('Selected route does not belong to this company or is inactive');
    if (!('standardDistanceKm' in b) && routeTemplate.distanceKm != null) data.standardDistanceKm = routeTemplate.distanceKm;
    // Same rule as trip creation: the route's total fuel, else the sum of its refuel points.
    if (!('fuelAllocationLitres' in b)) {
      const plannedFuel = Number(routeTemplate.plannedFuelLitres) > 0
        ? Number(routeTemplate.plannedFuelLitres)
        : (routeTemplate.refuelPoints || []).reduce((sum, point) => sum + Number(point.expectedLitres || 0), 0);
      if (plannedFuel > 0) data.fuelAllocationLitres = plannedFuel;
    }
    if (!('complianceOperation' in b)) data.complianceOperation = routeTemplate.complianceOperation || (routeTemplate.isCrossBorder ? 'CROSS_BORDER' : 'LOCAL');
  }
  for (const k of ['expectedDeparture', 'expectedLoadingAt', 'expectedBorderArrival', 'expectedBorderExit', 'expectedOffloadingAt', 'expectedArrival']) {
    if (k in b) data[k] = b[k] ? new Date(b[k]) : null;
  }
  const riskCheck = await detectTripRisks({ ...trip, ...data }, { excludeTripId: trip.id });
  if (riskCheck.blocking.length) {
    throw ApiError.conflict(`Trip risk detected: ${riskCheck.blocking.map((item) => item.message).join('; ')}`, { risks: riskCheck.risks });
  }
  if (riskCheck.warnings.length) {
    data.reviewRequired = true;
    data.reviewReason = riskReviewReason(riskCheck.warnings);
  }
  await tripSvc.assertAssignmentAvailability({
    companyId: trip.companyId,
    driverId: 'driverId' in data ? data.driverId : trip.driverId,
    vehicleId: 'vehicleId' in data ? data.vehicleId : trip.vehicleId,
    trailerId: 'trailerId' in data ? data.trailerId : trip.trailerId,
    excludeTripId: trip.id,
  });
  const gate = await evaluateTripCompliance({
    companyId: trip.companyId, tripId: trip.id,
    routeId: 'routeId' in data ? data.routeId : trip.routeId,
    operation: 'complianceOperation' in data ? data.complianceOperation : trip.complianceOperation,
    driverId: 'driverId' in data ? data.driverId : trip.driverId,
    vehicleId: 'vehicleId' in data ? data.vehicleId : trip.vehicleId,
    trailerId: 'trailerId' in data ? data.trailerId : trip.trailerId,
    expectedArrival: 'expectedArrival' in data ? data.expectedArrival : trip.expectedArrival,
    gate: 'ASSIGNMENT', actorId: req.user.id, note: 'Trip resource / route update', writeAudit: true,
  });
  if (!gate.eligible) throw ApiError.badRequest(`Trip update blocked: compliance hold — ${gate.blockers.map((x) => x.message).join('; ')}`);
  const routeChanged = 'routeId' in b && (b.routeId || null) !== (trip.routeId || null);
  const updated = await prisma.$transaction(async (tx) => {
    await assertTruckAvailable(tx, { vehicleId: data.vehicleId || trip.vehicleId, excludeTripId: trip.id });
    // assertTruckAvailable locked the Vehicle; lock the Trailer, then the
    // DriverProfile, and re-run the availability check under the locks so the
    // same driver or trailer cannot be put on two trips at once.
    const nextTrailerId = 'trailerId' in data ? data.trailerId : trip.trailerId;
    const nextDriverId = 'driverId' in data ? data.driverId : trip.driverId;
    if (nextTrailerId) await tx.$executeRaw`SELECT id FROM "Trailer" WHERE id = ${nextTrailerId} FOR UPDATE`;
    if (nextDriverId) await tx.$executeRaw`SELECT id FROM "DriverProfile" WHERE id = ${nextDriverId} FOR UPDATE`;
    await tripSvc.assertAssignmentAvailability({
      companyId: trip.companyId,
      driverId: nextDriverId,
      vehicleId: 'vehicleId' in data ? data.vehicleId : trip.vehicleId,
      trailerId: nextTrailerId,
      excludeTripId: trip.id,
    }, tx);
    // Only resources being newly put on the trip must be free of a SHEQ hold.
    await assertNoSheqHold(tx, {
      vehicleId: data.vehicleId && data.vehicleId !== trip.vehicleId ? data.vehicleId : null,
      trailerId: data.trailerId && data.trailerId !== trip.trailerId ? data.trailerId : null,
      driverId: data.driverId && data.driverId !== trip.driverId ? data.driverId : null,
    });
    const row = await tx.trip.update({ where: { id: trip.id }, data });
    if (routeChanged) {
      await tx.tripFuelPoint.deleteMany({ where: { tripId: trip.id } });
      if (routeTemplate?.refuelPoints?.length) {
        await tx.tripFuelPoint.createMany({ data: routeTemplate.refuelPoints.map((point, index) => ({
          companyId: trip.companyId, tripId: trip.id, sequence: index + 1, locationName: point.locationName,
          region: point.region || null, country: point.country || null, stationName: point.stationName || null,
          stationId: point.stationId || null, routeRefuelPointId: point.id || null,
          expectedLitres: point.expectedLitres ?? null, notes: point.notes || null, createdById: req.user.id,
        })) });
      }
    }
    return row;
  });
  // A truck newly put on this trip: tell the driver, TC and Fleet managers.
  if (data.vehicleId && data.vehicleId !== trip.vehicleId) await notifyTripAllocated(updated, req.user);
  res.json({ success: true, data: updated });
});

export const offerTrip = asyncHandler(async (req, res) => {
  const trip = await prisma.trip.findUnique({ where: { id: req.params.id } });
  if (!trip) throw ApiError.notFound('Trip not found');
  await guard(req, trip.companyId);
  await ensureTripRowAccess(req, trip, { write: true });
  const offer = await tripSvc.offerTrip(trip.id, req.user, req.body.driverId);
  // Notify the driver's linked user if available.
  const driver = await prisma.driverProfile.findUnique({ where: { id: offer.driverId }, select: { employeeId: true } });
  if (driver?.employeeId) {
    const emp = await prisma.employee.findUnique({ where: { id: driver.employeeId }, select: { userId: true } });
    if (emp?.userId) await notify({ userId: emp.userId, type: 'FLEET', title: 'New trip offer', message: `You have a new trip offer: ${trip.number}`, link: '/fleet/trips', email: false }).catch(() => {});
  }
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Trip', entityId: trip.id, metadata: { offered: offer.driverId }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: offer });
});

export const respondOffer = asyncHandler(async (req, res) => {
  const offer = await prisma.tripOffer.findUnique({ where: { id: req.params.offerId } });
  if (!offer) throw ApiError.notFound('Offer not found');
  await guard(req, offer.companyId);
  if (req.user.role === 'DRIVER') {
    const driverId = await resolveDriverProfileId(req.user.id);
    if (!driverId || offer.driverId !== driverId) throw ApiError.forbidden('You can only respond to your own trip offer');
  }
  const result = await tripSvc.respondOffer(offer.id, !!req.body.accept, req.user, { reason: req.body.reason, comment: req.body.comment });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'TripOffer', entityId: offer.id, metadata: { accept: !!req.body.accept }, ipAddress: req.ip });
  res.json({ success: true, data: result });
});

export const transitionTrip = asyncHandler(async (req, res) => {
  const trip = await prisma.trip.findUnique({ where: { id: req.params.id } });
  if (!trip) throw ApiError.notFound('Trip not found');
  await guard(req, trip.companyId);
  await ensureTripRowAccess(req, trip, { write: true });

  const target = req.body.toStatus;
  if (target === 'CANCELLED') {
    if (!(await hasFleetPermission(req.user, 'fleet.trip.cancel', trip.companyId))) throw ApiError.forbidden('You do not have permission to cancel trips');
    if (!String(req.body.reason || '').trim()) throw ApiError.badRequest('A cancellation reason is required');
  }
  if (target === 'COMPLETED' && !(await hasFleetPermission(req.user, 'fleet.trip.complete', trip.companyId))) {
    throw ApiError.forbidden('You do not have permission to end/complete trips');
  }

  const updated = await tripSvc.transition(trip.id, target, req.user, {
    reason: req.body.reason, gpsLat: req.body.gpsLat, gpsLng: req.body.gpsLng, loadedTonnes: req.body.loadedTonnes, mileageOverride: req.body.mileageOverride,
  });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Trip', entityId: trip.id, metadata: { toStatus: req.body.toStatus }, ipAddress: req.ip });
  // Driver, TC and Fleet managers hear about a cancellation (web + phone push).
  if (target === 'CANCELLED') await notifyTripCancelled(trip.id, req.user, req.body.reason);
  // The truck is free again: a booking waiting for it opens its shipment now.
  if (['COMPLETED', 'CLOSED', 'CANCELLED'].includes(String(updated?.status || ''))) {
    await finishEndedBookings({ tripId: trip.id }).catch(() => 0);
    if (trip.vehicleId) await startWaitingBookings({ vehicleId: trip.vehicleId }).catch(() => 0);
  }
  res.json({ success: true, data: updated });
});

// Loading / offloading evidence capture.
export const recordLoading = asyncHandler(async (req, res) => {
  const trip = await prisma.trip.findUnique({ where: { id: req.params.id } });
  if (!trip) throw ApiError.notFound('Trip not found');
  await guard(req, trip.companyId);
  await ensureTripRowAccess(req, trip, { write: true });
  const b = req.body;
  const rec = await prisma.loadingRecord.create({ data: {
    companyId: trip.companyId, tripId: trip.id, loadedAt: b.loadedAt ? new Date(b.loadedAt) : new Date(), location: b.location || null,
    gpsLat: b.gpsLat ?? null, gpsLng: b.gpsLng ?? null, odometer: b.odometer ?? null, odometerPhotoKey: b.odometerPhotoKey || null,
    cargoQuantity: b.cargoQuantity ?? null, cargoWeight: b.cargoWeight ?? null, cargoCondition: b.cargoCondition || null,
    containerNumber: b.containerNumber || null, sealNumber: b.sealNumber || null, photos: b.photos || null, deliveryNoteKey: b.deliveryNoteKey || null,
    driverComment: b.driverComment || null, verifiedById: b.verified ? req.user.id : null,
  } });
  if (!trip.loadedAt) await prisma.trip.update({ where: { id: trip.id }, data: { loadedAt: rec.loadedAt || new Date() } }).catch(() => {});
  if (b.gpsLat != null) await prisma.locationPing.create({ data: { companyId: trip.companyId, tripId: trip.id, vehicleId: trip.vehicleId, driverId: trip.driverId, source: 'LOADING', gpsLat: b.gpsLat, gpsLng: b.gpsLng } }).catch(() => {});
  res.status(201).json({ success: true, data: rec });
});

export const recordOffloading = asyncHandler(async (req, res) => {
  const trip = await prisma.trip.findUnique({ where: { id: req.params.id } });
  if (!trip) throw ApiError.notFound('Trip not found');
  await guard(req, trip.companyId);
  await ensureTripRowAccess(req, trip, { write: true });
  const b = req.body;
  if (!b.podKey) throw ApiError.badRequest('Proof of delivery is required before offloading can be submitted');
  const offloadedTonnes = Number(b.offloadedTonnes);
  if (!Number.isFinite(offloadedTonnes) || offloadedTonnes <= 0) throw ApiError.badRequest('Offloaded tonnes is required before offloading can be submitted');
  if (offloadedTonnes > 200) throw ApiError.badRequest('Offloaded tonnes looks too high. Enter tonnes, not kilograms.');
  const priced = await revenueForTrip(trip, offloadedTonnes);
  const offloadEnd = b.offloadEnd ? new Date(b.offloadEnd) : new Date();
  const recordData = {
    actualRevenue: priced?.revenue ?? null,
    currency: priced ? (priced.tripPatch.currency || trip.currency) : null,
    ...revenueVariance({ expectedRevenue: trip.expectedRevenue, actualRevenue: priced?.revenue ?? null, loadedTonnage: trip.loadedTonnes, deliveredTonnage: offloadedTonnes }),
    // Financials counts revenue in the month it was offloaded.
    offloadedDate: offloadEnd,
    companyId: trip.companyId, tripId: trip.id, arrivedAt: b.arrivedAt ? new Date(b.arrivedAt) : null, offloadStart: b.offloadStart ? new Date(b.offloadStart) : null,
    offloadEnd, gpsLat: b.gpsLat ?? null, gpsLng: b.gpsLng ?? null, finalOdometer: b.finalOdometer ?? null,
    odometerPhotoKey: b.odometerPhotoKey || null, quantityDelivered: b.quantityDelivered ?? null, offloadedTonnes, cargoCondition: b.cargoCondition || null, shortage: b.shortage ?? null,
    damageNotes: b.damageNotes || null, customerName: b.customerName || null, customerSignatureKey: b.customerSignatureKey || null, podKey: b.podKey || null,
    photos: b.photos || null, driverComment: b.driverComment || null, verifiedById: b.verified ? req.user.id : null,
  };
  // Lock the trip and re-read it so a closed trip is never reopened and two
  // submissions at once keep one offloading record (the second updates it).
  const { rec, fromStatus } = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "Trip" WHERE id = ${trip.id} FOR UPDATE`;
    const current = await tx.trip.findUnique({ where: { id: trip.id }, select: { status: true, deletedAt: true } });
    if (!current || current.deletedAt) throw ApiError.notFound('Trip not found');
    if (CLOSED_TRIP_STATUSES.includes(current.status)) throw ApiError.conflict('This trip is already closed. Offloading cannot be recorded on it.');
    const existing = await tx.offloadingRecord.findFirst({ where: { tripId: trip.id }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    const saved = existing
      ? await tx.offloadingRecord.update({ where: { id: existing.id }, data: recordData })
      : await tx.offloadingRecord.create({ data: recordData });
    // POD captured → move the trip to its final delivery step (OFFLOADING).
    await tx.trip.update({ where: { id: trip.id }, data: {
      status: 'OFFLOADING', actualArrival: b.arrivedAt ? new Date(b.arrivedAt) : new Date(),
      offloadedTonnes, offloadedTonnesEnteredAt: new Date(), offloadedTonnesEnteredById: req.user.id, offloadedTonnesEnteredByRole: req.user.role || 'FLEET',
      ...(priced ? { ...priced.tripPatch, actualRevenue: priced.revenue } : {}),
      updatedById: req.user.id,
    } });
    return { rec: saved, fromStatus: current.status };
  });
  await prisma.tripStatusHistory.create({ data: { tripId: trip.id, fromStatus, toStatus: 'OFFLOADING', changedById: req.user.id, reason: 'Offloading recorded with Proof of Delivery' } }).catch(() => {});
  res.status(201).json({ success: true, data: rec });
});

// ── Safety inspections ───────────────────────────────────────────────────────
export const startInspection = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  await guard(req, companyId);
  const data = { ...req.body, companyId };
  if (data.tripId) {
    const trip = await prisma.trip.findFirst({ where: { id: data.tripId, companyId, deletedAt: null } });
    if (!trip) throw ApiError.notFound('Trip not found');
    await ensureTripRowAccess(req, trip, { write: true });
    data.vehicleId = trip.vehicleId;
    data.driverId = trip.driverId;
  }
  const inspection = await safetySvc.startInspection(data, req.user);
  res.status(201).json({ success: true, data: inspection });
});

export const submitInspection = asyncHandler(async (req, res) => {
  const inspection = await prisma.safetyInspection.findUnique({ where: { id: req.params.id } });
  if (!inspection) throw ApiError.notFound('Inspection not found');
  await guard(req, inspection.companyId);
  const result = await safetySvc.submitResults(inspection.id, req.body.results || [], req.user);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'SafetyInspection', entityId: inspection.id, metadata: result, ipAddress: req.ip });
  res.json({ success: true, data: result });
});

export const overrideInspection = asyncHandler(async (req, res) => {
  const inspection = await prisma.safetyInspection.findUnique({ where: { id: req.params.id } });
  if (!inspection) throw ApiError.notFound('Inspection not found');
  await guard(req, inspection.companyId);
  const result = await safetySvc.overrideBlock(inspection.id, req.user, { reason: req.body.reason, attachmentKey: req.body.attachmentKey });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'SafetyInspection', entityId: inspection.id, metadata: { override: true, reason: req.body.reason }, ipAddress: req.ip });
  res.json({ success: true, data: result });
});


// GET /fleet/vehicles/:id/allocatable-trips — open trips without a truck that
// this truck could take. TCs see trips that are theirs or not yet owned.
const ALLOCATABLE_STATUSES = ALLOCATABLE_TRIP_STATUSES;
export const allocatableTrips = asyncHandler(async (req, res) => {
  const vehicle = await prisma.vehicle.findUnique({ where: { id: req.params.id }, select: { id: true, companyId: true, deletedAt: true } });
  if (!vehicle || vehicle.deletedAt) throw ApiError.notFound('Truck not found');
  await guard(req, vehicle.companyId);
  const where = { companyId: vehicle.companyId, deletedAt: null, vehicleId: null, status: { in: ALLOCATABLE_STATUSES } };
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const employee = await transportCoordinatorEmployee(req);
    if (!employee || !(await canCoordinatorOperateVehicle({ companyId: vehicle.companyId, vehicleId: vehicle.id, coordinatorId: employee.id }))) {
      throw ApiError.forbidden('This truck is not under your operational responsibility');
    }
    where.OR = [{ coordinatorId: { in: await teamCoordinatorIds(employee.id) } }, { coordinatorId: null }];
  }
  const trips = await prisma.trip.findMany({ where, orderBy: [{ expectedDeparture: 'asc' }, { createdAt: 'desc' }], take: 200 });
  const [clients, routes] = await Promise.all([
    prisma.client.findMany({ where: { id: { in: [...new Set(trips.map((t) => t.clientId).filter(Boolean))] } }, select: { id: true, name: true } }),
    prisma.route.findMany({ where: { id: { in: [...new Set(trips.map((t) => t.routeId).filter(Boolean))] } }, select: { id: true, name: true, distanceKm: true } }),
  ]);
  const clientName = new Map(clients.map((c) => [c.id, c.name]));
  const routeBy = new Map(routes.map((r) => [r.id, r]));
  res.json({ success: true, data: trips.map((t) => ({
    id: t.id, number: t.number, status: t.status, tripKind: t.tripKind, complianceOperation: t.complianceOperation || 'LOCAL',
    origin: t.origin || t.loadingPoint || null, destination: t.destination || t.offloadingPoint || null,
    clientName: clientName.get(t.clientId) || null, routeName: routeBy.get(t.routeId)?.name || null,
    distanceKm: Number(t.standardDistanceKm || routeBy.get(t.routeId)?.distanceKm || 0) || null,
    cargo: t.cargoDescription || t.cargoCategory || null, expectedDeparture: t.expectedDeparture, expectedArrival: t.expectedArrival,
  })) });
});
