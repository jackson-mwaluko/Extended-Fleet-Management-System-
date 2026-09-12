import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { fleetScopeWhere } from '../../utils/fleetAccess.js';
import { activeTemporaryAssignmentsForCoordinator, activeOutgoingAssignmentsForCoordinator } from '../../services/fleet/responsibility.service.js';

const ACTIVE_TRIP_STATUSES = [
  'DRAFT', 'AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'ACCEPTED',
  'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'LOADING', 'LOADED', 'DEPARTED',
  'IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'ARRIVED', 'OFFLOADING', 'DELIVERED',
  'RETURN_JOURNEY', 'SUSPENDED',
];

const num = (v) => v == null ? 0 : Number(v);

// One operational payload for the Fleet Control Centre. It joins the current
// truck, trailer, driver, coordinator, trip, fuel, compliance, location and
// workshop state so dispatchers do not have to open many separate tables.
export const controlCentre = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  let coordinatorContext = null;
  let incoming = [];
  let outgoing = [];
  let vehicleWhere = { ...scope, deletedAt: null, isActive: true };

  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    coordinatorContext = await prisma.employee.findFirst({
      where: { userId: req.user.id, deletedAt: null, isActive: true },
      select: { id: true, companyId: true, firstName: true, lastName: true },
    });
    if (coordinatorContext) {
      [incoming, outgoing] = await Promise.all([
        activeTemporaryAssignmentsForCoordinator({ companyId: coordinatorContext.companyId, coordinatorId: coordinatorContext.id }),
        activeOutgoingAssignmentsForCoordinator({ companyId: coordinatorContext.companyId, coordinatorId: coordinatorContext.id }),
      ]);
      const incomingIds = incoming.map((x) => x.vehicleId);
      vehicleWhere = {
        ...scope, deletedAt: null, isActive: true,
        OR: [
          { assignedCoordinatorId: coordinatorContext.id },
          ...(incomingIds.length ? [{ id: { in: incomingIds } }] : []),
        ],
      };
    } else vehicleWhere = { ...scope, id: '__none__' };
  }

  const vehicles = await prisma.vehicle.findMany({
    where: vehicleWhere,
    orderBy: { registrationNumber: 'asc' },
    include: { qr: { select: { token: true, scanCount: true } } },
  });
  const vehicleIds = vehicles.map((v) => v.id);

  const tripWhere = { ...scope, deletedAt: null, status: { in: ACTIVE_TRIP_STATUSES } };
  if (coordinatorContext) tripWhere.OR = [
    ...(vehicleIds.length ? [{ vehicleId: { in: vehicleIds } }] : []),
    { coordinatorId: coordinatorContext.id, vehicleId: null },
  ];
  const trips = await prisma.trip.findMany({ where: tripWhere, orderBy: { updatedAt: 'desc' } });
  const currentTripByVehicle = new Map();
  for (const trip of trips) if (trip.vehicleId && !currentTripByVehicle.has(trip.vehicleId)) currentTripByVehicle.set(trip.vehicleId, trip);

  const driverIds = [...new Set(vehicles.map((v) => v.assignedDriverId).filter(Boolean).concat(trips.map((t) => t.driverId).filter(Boolean)))];
  const coordinatorIds = [...new Set(
    vehicles.map((v) => v.assignedCoordinatorId).filter(Boolean)
      .concat(trips.map((t) => t.coordinatorId).filter(Boolean))
      .concat(incoming.flatMap((x) => [x.originalCoordinatorId, x.temporaryCoordinatorId]).filter(Boolean))
      .concat(outgoing.flatMap((x) => [x.originalCoordinatorId, x.temporaryCoordinatorId]).filter(Boolean)),
  )];
  const routeIds = [...new Set(trips.map((t) => t.routeId).filter(Boolean))];
  const clientIds = [...new Set(trips.map((t) => t.clientId).filter(Boolean))];
  const tripIds = trips.map((t) => t.id);

  const [drivers, coordinators, routes, clients, trailerAssignments, latestLocations,
    latestUpdates, fuelIssued, compliance, issues, jobs] = await Promise.all([
    driverIds.length ? prisma.driverProfile.findMany({ where: { id: { in: driverIds } } }) : [],
    coordinatorIds.length ? prisma.employee.findMany({ where: { id: { in: coordinatorIds } }, select: { id: true, firstName: true, lastName: true, personalPhone: true } }) : [],
    routeIds.length ? prisma.route.findMany({ where: { id: { in: routeIds } } }) : [],
    clientIds.length ? prisma.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, name: true } }) : [],
    vehicleIds.length ? prisma.vehicleTrailerAssignment.findMany({ where: { vehicleId: { in: vehicleIds }, unassignedAt: null }, orderBy: { assignedAt: 'desc' } }) : [],
    vehicleIds.length ? prisma.locationPing.findMany({ where: { vehicleId: { in: vehicleIds } }, orderBy: { createdAt: 'desc' }, distinct: ['vehicleId'] }) : [],
    tripIds.length ? prisma.tripDailyUpdate.findMany({ where: { tripId: { in: tripIds } }, orderBy: { updateDate: 'desc' }, distinct: ['tripId'] }) : [],
    tripIds.length ? prisma.fuelTransaction.groupBy({ by: ['tripId'], where: { tripId: { in: tripIds } }, _sum: { litres: true, totalAmount: true } }) : [],
    vehicleIds.length ? prisma.complianceDocument.findMany({ where: { vehicleId: { in: vehicleIds }, blocksTrip: true }, select: { vehicleId: true, expiryDate: true, kind: true, typeCode: true } }) : [],
    vehicleIds.length ? prisma.vehicleIssue.findMany({ where: { vehicleId: { in: vehicleIds }, status: { notIn: ['CLOSED', 'DISMISSED'] } }, select: { vehicleId: true, severity: true, status: true } }) : [],
    vehicleIds.length ? prisma.workshopJob.findMany({ where: { vehicleId: { in: vehicleIds }, status: { not: 'RELEASED' } }, select: { vehicleId: true, status: true, safetyCritical: true } }) : [],
  ]);

  const employeeIds = [...new Set(drivers.map((d) => d.employeeId).filter(Boolean))];
  const driverEmployees = employeeIds.length
    ? await prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, employeeNo: true, firstName: true, middleName: true, lastName: true, personalPhone: true, userId: true } })
    : [];
  const trailerIds = [...new Set(trailerAssignments.map((a) => a.trailerId))];
  const trailers = trailerIds.length ? await prisma.trailer.findMany({ where: { id: { in: trailerIds } } }) : [];

  const byId = (rows) => new Map(rows.map((r) => [r.id, r]));
  const driverMap = byId(drivers); const employeeMap = byId(driverEmployees);
  const coordinatorMap = byId(coordinators); const routeMap = byId(routes); const clientMap = byId(clients); const trailerMap = byId(trailers);
  const locationMap = new Map(latestLocations.map((r) => [r.vehicleId, r]));
  const updateMap = new Map(latestUpdates.map((r) => [r.tripId, r]));
  const fuelMap = new Map(fuelIssued.filter((r) => r.tripId).map((r) => [r.tripId, r]));
  const assignmentMap = new Map();
  for (const a of trailerAssignments) if (!assignmentMap.has(a.vehicleId)) assignmentMap.set(a.vehicleId, a);
  const incomingMap = new Map(incoming.map((x) => [x.vehicleId, x]));
  const outgoingMap = new Map(outgoing.map((x) => [x.vehicleId, x]));

  const now = new Date();
  const cards = vehicles.map((vehicle) => {
    const trip = currentTripByVehicle.get(vehicle.id) || null;
    const incomingCover = incomingMap.get(vehicle.id) || null;
    const outgoingCover = outgoingMap.get(vehicle.id) || null;
    const driverProfile = driverMap.get(trip?.driverId || vehicle.assignedDriverId) || null;
    const driverEmployee = driverProfile?.employeeId ? employeeMap.get(driverProfile.employeeId) : null;
    const operationalCoordinatorId = incomingCover?.temporaryCoordinatorId || trip?.coordinatorId || vehicle.assignedCoordinatorId;
    const coordinator = coordinatorMap.get(operationalCoordinatorId) || null;
    const ta = assignmentMap.get(vehicle.id);
    const trailer = ta ? trailerMap.get(ta.trailerId) : null;
    const vehicleDocs = compliance.filter((d) => d.vehicleId === vehicle.id);
    const expiredDocs = vehicleDocs.filter((d) => d.expiryDate && d.expiryDate < now);
    const expiringDocs = vehicleDocs.filter((d) => d.expiryDate && d.expiryDate >= now && d.expiryDate <= new Date(Date.now() + 30 * 864e5));
    const vehicleIssues = issues.filter((i) => i.vehicleId === vehicle.id);
    const vehicleJobs = jobs.filter((j) => j.vehicleId === vehicle.id);
    const fuel = trip ? fuelMap.get(trip.id) : null;
    const update = trip ? updateMap.get(trip.id) : null;
    const route = trip?.routeId ? routeMap.get(trip.routeId) : null;
    const client = trip?.clientId ? clientMap.get(trip.clientId) : null;
    return {
      vehicle: {
        id: vehicle.id, registrationNumber: vehicle.registrationNumber,
        make: vehicle.make, model: vehicle.model, status: vehicle.status,
        currentOdometer: vehicle.currentOdometer, kmPerLitre: vehicle.kmPerLitre,
        qrToken: vehicle.qr?.token || null, qrScans: vehicle.qr?.scanCount || 0,
      },
      trailer: trailer ? { id: trailer.id, registrationNumber: trailer.registrationNumber, status: trailer.status } : null,
      driver: driverProfile ? {
        id: driverProfile.id,
        name: driverProfile.operationalName || (driverEmployee ? [driverEmployee.firstName, driverEmployee.middleName, driverEmployee.lastName].filter(Boolean).join(' ') : driverProfile.externalName),
        employeeNo: driverEmployee?.employeeNo || null, phone: driverEmployee?.personalPhone || driverProfile.externalPhone,
        opStatus: driverProfile.opStatus, licenceExpiry: driverProfile.licenceExpiry,
      } : null,
      coordinator: coordinator ? { id: coordinator.id, name: `${coordinator.firstName} ${coordinator.lastName}`, phone: coordinator.personalPhone } : null,
      trip: trip ? {
        id: trip.id, number: trip.number, status: trip.status, priority: trip.priority,
        origin: trip.origin, destination: trip.destination, cargoDescription: trip.cargoDescription,
        expectedDeparture: trip.expectedDeparture, expectedArrival: trip.expectedArrival,
        fuelAllocationLitres: trip.fuelAllocationLitres, routeName: route?.name || null,
        clientName: client?.name || null, safetyCleared: trip.safetyCleared,
      } : null,
      lastUpdate: update ? { status: update.status, location: update.currentLocation, region: update.currentRegion, delay: update.delayStatus, breakdown: update.breakdownStatus, checkPassed: update.checkPassed, at: update.updateDate } : null,
      lastLocation: locationMap.get(vehicle.id) || null,
      fuel: {
        allocatedLitres: num(trip?.fuelAllocationLitres), issuedLitres: num(fuel?._sum?.litres),
        remainingLitres: Math.max(0, num(trip?.fuelAllocationLitres) - num(fuel?._sum?.litres)),
        totalCost: num(fuel?._sum?.totalAmount),
      },
      responsibility: incomingCover ? {
        type: 'TEMPORARY_HANDOVER',
        sourceCoordinatorId: incomingCover.originalCoordinatorId,
        sourceCoordinatorName: coordinatorMap.get(incomingCover.originalCoordinatorId)
          ? `${coordinatorMap.get(incomingCover.originalCoordinatorId).firstName} ${coordinatorMap.get(incomingCover.originalCoordinatorId).lastName}`
          : 'Transport Coordinator',
        endDate: incomingCover.invite?.handover?.endDate || null,
      } : { type: 'PERMANENT' },
      outgoingHandover: outgoingCover ? {
        temporaryCoordinatorId: outgoingCover.temporaryCoordinatorId,
        temporaryCoordinatorName: coordinatorMap.get(outgoingCover.temporaryCoordinatorId)
          ? `${coordinatorMap.get(outgoingCover.temporaryCoordinatorId).firstName} ${coordinatorMap.get(outgoingCover.temporaryCoordinatorId).lastName}`
          : 'Transport Coordinator',
        endDate: outgoingCover.invite?.handover?.endDate || null,
      } : null,
      alerts: {
        expiredDocuments: expiredDocs.map((d) => d.typeCode || d.kind), expiringDocuments: expiringDocs.map((d) => d.typeCode || d.kind),
        openIssues: vehicleIssues.length, criticalIssues: vehicleIssues.filter((i) => i.severity === 'CRITICAL').length,
        workshopJobs: vehicleJobs.length, safetyCriticalWorkshop: vehicleJobs.some((j) => j.safetyCritical),
      },
    };
  });

  const assignedTripIds = new Set(cards.map((c) => c.trip?.id).filter(Boolean));
  const unassignedTrips = trips.filter((t) => !t.vehicleId || !assignedTripIds.has(t.id)).map((trip) => ({
    id: trip.id, number: trip.number, status: trip.status, priority: trip.priority,
    origin: trip.origin, destination: trip.destination, driverId: trip.driverId,
    vehicleId: trip.vehicleId, coordinatorId: trip.coordinatorId, updatedAt: trip.updatedAt,
  }));

  res.json({
    success: true,
    data: {
      generatedAt: new Date(), cards, unassignedTrips,
      responsibilityMeta: coordinatorContext ? {
        isTransportCoordinator: true,
        coordinatorId: coordinatorContext.id,
        permanentCount: cards.filter((c) => c.responsibility?.type === 'PERMANENT').length,
        temporaryCount: cards.filter((c) => c.responsibility?.type === 'TEMPORARY_HANDOVER').length,
      } : { isTransportCoordinator: false },
      summary: {
        vehicles: cards.length,
        available: cards.filter((c) => c.vehicle.status === 'AVAILABLE' && !c.trip).length,
        activeTrips: cards.filter((c) => !!c.trip).length,
        delayed: cards.filter((c) => c.trip?.status === 'DELAYED' || c.lastUpdate?.delay).length,
        breakdowns: cards.filter((c) => c.vehicle.status === 'BREAKDOWN' || c.lastUpdate?.breakdown).length,
        maintenance: cards.filter((c) => c.vehicle.status === 'UNDER_MAINTENANCE').length,
        complianceBlocked: cards.filter((c) => c.alerts.expiredDocuments.length > 0).length,
      },
    },
  });
});

export default { controlCentre };
