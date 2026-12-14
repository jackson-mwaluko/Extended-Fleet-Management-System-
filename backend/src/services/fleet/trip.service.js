import { assertMileageReleased, assertSafetyCleared, checkTonnes, onTripLoaded } from './tripStart.service.js';
import { OPEN_TRIP_STATUSES, assertTruckAvailable, truckTripConflict } from './tripAvailability.service.js';
import { assertNoSheqHold } from '../sheq/dispatchHold.service.js';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { canAssignVehicle } from '../workshop/bridge.service.js';
import { nextTripNumber } from './reference.js';
import { evaluateTripCompliance, describeComplianceIssue } from './compliance.service.js';
import { operationalCoordinatorIdForVehicle } from './responsibility.service.js';
import { assertJourneyReady } from '../connectedOperations.service.js';
import { detectTripRisks, riskReviewReason } from './tripRisk.service.js';
import { assertMandatoryDriverTraining } from '../sheq/trainingEligibility.service.js';

// Allowed status transitions for the trip lifecycle. Keeps the workflow honest
// and prevents illegal jumps.
const TRANSITIONS = {
  DRAFT: ['AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'CANCELLED'],
  AWAITING_APPROVAL: ['OFFERED_TO_DRIVER', 'DRAFT', 'CANCELLED'],
  OFFERED_TO_DRIVER: ['ACCEPTED', 'DECLINED', 'CANCELLED'],
  ACCEPTED: ['PRE_TRIP_INSPECTION', 'CANCELLED'],
  DECLINED: ['OFFERED_TO_DRIVER', 'CANCELLED'],
  PRE_TRIP_INSPECTION: ['READY_FOR_LOADING', 'SUSPENDED', 'CANCELLED'],
  READY_FOR_LOADING: ['LOADING', 'CANCELLED'],
  LOADING: ['LOADED', 'CANCELLED'],
  LOADED: ['DEPARTED', 'CANCELLED'],
  DEPARTED: ['IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'ARRIVED'],
  IN_TRANSIT: ['DELAYED', 'AT_BORDER', 'ARRIVED', 'SUSPENDED'],
  DELAYED: ['IN_TRANSIT', 'AT_BORDER', 'ARRIVED'],
  AT_BORDER: ['IN_TRANSIT', 'ARRIVED'],
  ARRIVED: ['OFFLOADING'],
  // Lifecycle trimmed: OFFLOADING is the final delivery step (POD captured at
  // offloading) and goes straight to COMPLETED. DELIVERED/RETURN_JOURNEY retired.
  OFFLOADING: ['COMPLETED'],
  DELIVERED: ['COMPLETED'],
  RETURN_JOURNEY: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
  SUSPENDED: ['IN_TRANSIT', 'CANCELLED'],
};

const ACTIVE_ASSIGNMENT_STATUSES = OPEN_TRIP_STATUSES;

function complianceBlockMessage(prefix, gate) {
  return `${prefix}: compliance hold — ${gate.blockers.map((b) => b.message || describeComplianceIssue(b)).join('; ')}`;
}

async function assertTripComplianceGate({
  companyId, tripId = null, routeId = null, operation = null, driverId = null,
  vehicleId = null, trailerId = null, expectedArrival = null, gate = 'ASSIGNMENT',
  actorId = null, note = null,
}) {
  const result = await evaluateTripCompliance({
    companyId, tripId, routeId, operation, driverId, vehicleId, trailerId,
    expectedArrival, gate, actorId, note, writeAudit: true,
  });
  if (!result.eligible) throw ApiError.badRequest(complianceBlockMessage(
    gate === 'DEPARTURE' ? 'Departure blocked' : gate === 'OFFER' ? 'Assignment blocked' : 'Trip assignment blocked',
    result,
  ));
  return result;
}


// A driver must be operationally eligible before assignment/offer.
export async function assertDriverEligible(driverId, companyId = null, db = prisma) {
  const d = await db.driverProfile.findUnique({ where: { id: driverId } });
  if (!d || d.deletedAt) throw ApiError.badRequest('Driver not found');
  if (companyId && d.companyId !== companyId) throw ApiError.badRequest('Driver belongs to another company');
  if (!d.isActive || ['SUSPENDED', 'TERMINATED', 'INACTIVE', 'ON_LEAVE', 'MEDICAL_RESTRICTION', 'LICENCE_EXPIRED'].includes(d.opStatus)) {
    const restriction = await db.driverStatusHistory.findFirst({ where: { driverId: d.id, resolvedAt: null }, orderBy: { createdAt: 'desc' } }).catch(() => null);
    throw ApiError.badRequest(`Driver is not available (${d.opStatus})${restriction?.reason ? `: ${restriction.reason}` : ''}`);
  }
  await assertMandatoryDriverTraining(d.id, d.companyId);
  return d;
}

// Pass a transaction client (as the second argument, or as `db` in the first)
// to run the checks inside it — after locking the rows, the result holds for
// the rest of that transaction.
export async function assertAssignmentAvailability({ companyId, driverId, vehicleId, trailerId, excludeTripId = null, db: dbOption = null }, db = dbOption || prisma) {
  const conflictWhere = { status: { in: ACTIVE_ASSIGNMENT_STATUSES }, deletedAt: null };
  if (excludeTripId) conflictWhere.id = { not: excludeTripId };

  const [driver, vehicle, trailer, driverConflict, vehicleConflict, trailerConflict] = await Promise.all([
    driverId ? assertDriverEligible(driverId, companyId, db) : null,
    vehicleId ? db.vehicle.findUnique({ where: { id: vehicleId } }) : null,
    trailerId ? db.trailer.findUnique({ where: { id: trailerId } }) : null,
    driverId ? db.trip.findFirst({ where: { ...conflictWhere, driverId }, select: { number: true, status: true } }) : null,
    vehicleId ? db.trip.findFirst({ where: { ...conflictWhere, vehicleId }, select: { number: true, status: true } }) : null,
    trailerId ? db.trip.findFirst({ where: { ...conflictWhere, trailerId }, select: { number: true, status: true } }) : null,
  ]);

  if (vehicleId) {
    if (!vehicle || vehicle.deletedAt || !vehicle.isActive) throw ApiError.badRequest('Vehicle not found or inactive');
    if (vehicle.companyId !== companyId) throw ApiError.badRequest('Vehicle belongs to another company');
    if (!canAssignVehicle(vehicle.status)) throw ApiError.badRequest(`Vehicle cannot be assigned while its status is ${vehicle.status}`);
  }
  if (trailerId) {
    if (!trailer || trailer.deletedAt || !trailer.isActive) throw ApiError.badRequest('Trailer not found or inactive');
    if (trailer.companyId !== companyId) throw ApiError.badRequest('Trailer belongs to another company');
    if (['UNDER_MAINTENANCE', 'OUT_OF_SERVICE', 'RETIRED'].includes(trailer.status)) throw ApiError.badRequest(`Trailer cannot be assigned while its status is ${trailer.status}`);
  }

  if (driverConflict) throw ApiError.conflict(`Driver is already allocated to active trip ${driverConflict.number} (${driverConflict.status})`);
  if (vehicleConflict) throw ApiError.conflict(`Vehicle is already allocated to active trip ${vehicleConflict.number} (${vehicleConflict.status})`);
  if (trailerConflict) throw ApiError.conflict(`Trailer is already allocated to active trip ${trailerConflict.number} (${trailerConflict.status})`);
  return { driver, vehicle, trailer };
}



// Resolve the truck bundle used when dispatching a new trip. Driver/trailer come
// from permanent truck setup, while TC comes from current OPERATIONAL responsibility:
// an accepted active handover TC takes precedence without changing permanent ownership.
export async function resolveVehicleTripBundle({ companyId, vehicleId, excludeTripId = null }) {
  const vehicle = await prisma.vehicle.findUnique({ where: { id: vehicleId } });
  if (!vehicle || vehicle.deletedAt || !vehicle.isActive) throw ApiError.badRequest('Truck not found or inactive');
  if (vehicle.companyId !== companyId) throw ApiError.badRequest('Truck belongs to another company');

  const activeWhere = { vehicleId, status: { in: ACTIVE_ASSIGNMENT_STATUSES }, deletedAt: null };
  if (excludeTripId) activeWhere.id = { not: excludeTripId };
  const operationalCoordinatorId = await operationalCoordinatorIdForVehicle({
    companyId,
    vehicleId,
    permanentCoordinatorId: vehicle.assignedCoordinatorId,
  });
  const [activeTrip, trailerAssignment, driver, coordinator] = await Promise.all([
    prisma.trip.findFirst({ where: activeWhere, orderBy: { updatedAt: 'desc' }, select: { id: true, number: true, status: true, destination: true } }),
    prisma.vehicleTrailerAssignment.findFirst({ where: { vehicleId, unassignedAt: null }, orderBy: { assignedAt: 'desc' } }),
    vehicle.assignedDriverId ? prisma.driverProfile.findUnique({ where: { id: vehicle.assignedDriverId } }) : null,
    operationalCoordinatorId ? prisma.employee.findUnique({ where: { id: operationalCoordinatorId }, select: { id: true, firstName: true, lastName: true, userId: true } }) : null,
  ]);
  const trailer = trailerAssignment ? await prisma.trailer.findUnique({ where: { id: trailerAssignment.trailerId } }) : null;

  let driverEmployee = null;
  if (driver?.employeeId) {
    driverEmployee = await prisma.employee.findUnique({
      where: { id: driver.employeeId },
      select: { id: true, firstName: true, middleName: true, lastName: true, personalPhone: true, userId: true },
    });
  }
  const driverName = driver?.operationalName || (driverEmployee
    ? [driverEmployee.firstName, driverEmployee.middleName, driverEmployee.lastName].filter(Boolean).join(' ')
    : driver?.externalName || null);

  return {
    vehicle,
    activeTrip,
    trailer,
    driver,
    driverEmployee,
    driverName,
    coordinator,
    ready: !activeTrip && !!driver && !!trailer && !!coordinator,
    blockers: [
      activeTrip ? `Truck is already on active trip ${activeTrip.number} (${activeTrip.status})` : null,
      !driver ? 'No driver is assigned to this truck' : null,
      !trailer ? 'No trailer is currently hooked to this truck' : null,
      !coordinator ? 'No Transport Coordinator is assigned to this truck' : null,
    ].filter(Boolean),
  };
}

/**
 * A route's fuel plan for a new trip (pure): its planned litres, else the
 * litres of its refuel stops. Null when the route has no plan.
 */
export function routeFuelLitres(route) {
  if (!route) return null;
  if (Number(route.plannedFuelLitres) > 0) return Number(route.plannedFuelLitres);
  const planned = (route.refuelPoints || []).reduce((sum, p) => sum + Number(p.expectedLitres || 0), 0);
  return planned > 0 ? planned : null;
}

/** The route's refuel stops as the trip's own fuel points (pure). */
export function tripFuelPointRows(route, trip, actorId) {
  return (route?.refuelPoints || []).map((p, i) => ({
    companyId: trip.companyId, tripId: trip.id, sequence: i + 1, locationName: p.locationName,
    region: p.region || null, country: p.country || null, stationName: p.stationName || null,
    stationId: p.stationId || null, routeRefuelPointId: p.id || null,
    expectedLitres: p.expectedLitres ?? null, notes: p.notes || null, createdById: actorId,
  }));
}

export async function createTrip(data, actor) {
  let resolved = { ...data };
  if (!resolved.clientId) throw ApiError.badRequest('Select a client before creating a trip');
  if (resolved.vehicleId) {
    const bundle = await resolveVehicleTripBundle({ companyId: resolved.companyId, vehicleId: resolved.vehicleId });
    if (bundle.activeTrip) throw truckTripConflict(bundle.activeTrip);
    if (!bundle.driver) throw ApiError.badRequest(`Truck ${bundle.vehicle.registrationNumber} has no assigned driver. Assign a driver first.`);
    if (!bundle.trailer) throw ApiError.badRequest(`Truck ${bundle.vehicle.registrationNumber} has no trailer hooked. Hook a trailer before creating the trip.`);
    if (!bundle.coordinator) throw ApiError.badRequest(`Truck ${bundle.vehicle.registrationNumber} has no Transport Coordinator. Assign a TC first.`);
    resolved = { ...resolved, driverId: bundle.driver.id, trailerId: bundle.trailer.id, coordinatorId: bundle.coordinator.id };
  }
  const riskCheck = await detectTripRisks({ ...resolved, status: 'DRAFT' });
  if (riskCheck.blocking.length) {
    throw ApiError.conflict(`Trip risk detected: ${riskCheck.blocking.map((item) => item.message).join('; ')}`, { risks: riskCheck.risks });
  }
  await assertAssignmentAvailability({
    companyId: resolved.companyId,
    driverId: resolved.driverId || null,
    vehicleId: resolved.vehicleId || null,
    trailerId: resolved.trailerId || null,
  });
  let routeTemplate = null;
  if (resolved.routeId) {
    routeTemplate = await prisma.route.findFirst({ where: { id: resolved.routeId, companyId: resolved.companyId, isActive: true }, include: { refuelPoints: { where: { isActive: true }, orderBy: { sequence: 'asc' } } } });
    if (!routeTemplate) throw ApiError.badRequest('Selected route does not belong to this company or is inactive');
    if (resolved.standardDistanceKm == null && routeTemplate.distanceKm != null) resolved.standardDistanceKm = routeTemplate.distanceKm;
    if (resolved.fuelAllocationLitres == null) resolved.fuelAllocationLitres = routeFuelLitres(routeTemplate);
    if (!resolved.origin) resolved.origin = routeTemplate.origin || null;
    if (!resolved.destination) resolved.destination = routeTemplate.destination || null;
  }
  const client = await prisma.client.findFirst({ where: { id: resolved.clientId, companyId: resolved.companyId, deletedAt: null, isActive: true }, select: { id: true } });
  if (!client) throw ApiError.badRequest('Selected client does not belong to this company or is inactive');
  resolved.complianceOperation = resolved.complianceOperation || routeTemplate?.complianceOperation || (routeTemplate?.isCrossBorder ? 'CROSS_BORDER' : 'LOCAL');
  if (resolved.driverId && !resolved.vehicleId && !resolved.trailerId) {
    // A driver put on a trip before its truck is chosen: their own documents still gate it.
    await assertTripComplianceGate({
      companyId: resolved.companyId, routeId: resolved.routeId || null, operation: resolved.complianceOperation,
      driverId: resolved.driverId, expectedArrival: resolved.expectedArrival || null, note: 'Trip creation / driver assignment',
    });
  }
  if (resolved.vehicleId || resolved.trailerId) {
    await assertTripComplianceGate({
      companyId: resolved.companyId, routeId: resolved.routeId || null, operation: resolved.complianceOperation,
      driverId: resolved.driverId || null, vehicleId: resolved.vehicleId || null, trailerId: resolved.trailerId || null,
      expectedArrival: resolved.expectedArrival || null, fuelAllocationLitres: resolved.fuelAllocationLitres ?? null, standardDistanceKm: resolved.standardDistanceKm ?? routeTemplate?.distanceKm ?? null, gate: 'ASSIGNMENT', actorId: actor.id,
      note: 'Trip creation / resource assignment',
    });
    await assertJourneyReady({
      companyId: resolved.companyId, routeId: resolved.routeId || null, operation: resolved.complianceOperation,
      driverId: resolved.driverId || null, vehicleId: resolved.vehicleId || null, trailerId: resolved.trailerId || null,
      expectedArrival: resolved.expectedArrival || null, fuelAllocationLitres: resolved.fuelAllocationLitres ?? null, standardDistanceKm: resolved.standardDistanceKm ?? routeTemplate?.distanceKm ?? null, gate: 'ASSIGNMENT',
    });
  }
  const number = await nextTripNumber();
  return prisma.$transaction(async (tx) => {
    // Lock order: Vehicle (assertTruckAvailable), Trailer, DriverProfile — then
    // re-check the trailer and driver inside the transaction.
    await assertTruckAvailable(tx, { vehicleId: resolved.vehicleId });
    if (resolved.trailerId) await tx.$executeRaw`SELECT id FROM "Trailer" WHERE id = ${resolved.trailerId} FOR UPDATE`;
    if (resolved.driverId) await tx.$executeRaw`SELECT id FROM "DriverProfile" WHERE id = ${resolved.driverId} FOR UPDATE`;
    await assertAssignmentAvailability({
      companyId: resolved.companyId,
      driverId: resolved.driverId || null,
      vehicleId: resolved.vehicleId || null,
      trailerId: resolved.trailerId || null,
    }, tx);
    await assertNoSheqHold(tx, { vehicleId: resolved.vehicleId, trailerId: resolved.trailerId, driverId: resolved.driverId });
    const trip = await tx.trip.create({
      data: {
        number, companyId: resolved.companyId, branchId: resolved.branchId || null, costCentreId: resolved.costCentreId || null,
        clientId: resolved.clientId, routeId: resolved.routeId || null, complianceOperation: resolved.complianceOperation || 'LOCAL', origin: resolved.origin || null, destination: resolved.destination || null,
        loadingPoint: resolved.loadingPoint || null, offloadingPoint: resolved.offloadingPoint || null,
        vehicleId: resolved.vehicleId || null, trailerId: resolved.trailerId || null, driverId: resolved.driverId || null,
        coordinatorId: resolved.coordinatorId || null, cargoDescription: resolved.cargoDescription || null, cargoCategory: resolved.cargoCategory || null,
        cargoQuantity: resolved.cargoQuantity ?? null, cargoWeight: resolved.cargoWeight ?? null, containerNumber: resolved.containerNumber || null,
        sealNumber: resolved.sealNumber || null, referenceNumber: resolved.referenceNumber || null,
        allocationDate: resolved.allocationDate ? new Date(resolved.allocationDate) : null,
        expectedDeparture: resolved.expectedDeparture ? new Date(resolved.expectedDeparture) : null,
        expectedLoadingAt: resolved.expectedLoadingAt ? new Date(resolved.expectedLoadingAt) : null,
        expectedBorderArrival: resolved.expectedBorderArrival ? new Date(resolved.expectedBorderArrival) : null,
        expectedBorderExit: resolved.expectedBorderExit ? new Date(resolved.expectedBorderExit) : null,
        expectedOffloadingAt: resolved.expectedOffloadingAt ? new Date(resolved.expectedOffloadingAt) : null,
        expectedArrival: resolved.expectedArrival ? new Date(resolved.expectedArrival) : null,
        standardDistanceKm: resolved.standardDistanceKm ?? null, fuelAllocationLitres: resolved.fuelAllocationLitres ?? null,
        mileageAllowance: resolved.mileageAllowance ?? null, returnMileageAllowance: resolved.returnMileageAllowance ?? null,
        currency: resolved.currency || 'TZS', specialInstructions: resolved.specialInstructions || null,
        priority: resolved.priority || 'NORMAL', status: 'DRAFT',
        reviewRequired: riskCheck.warnings.length > 0,
        reviewReason: riskReviewReason(riskCheck.warnings),
        createdById: actor.id, updatedById: actor.id,
      },
    });
    await tx.tripStatusHistory.create({ data: { tripId: trip.id, toStatus: 'DRAFT', changedById: actor.id } });
    const points = tripFuelPointRows(routeTemplate, trip, actor.id);
    if (points.length) await tx.tripFuelPoint.createMany({ data: points });
    return trip;
  });
}

export async function transition(tripId, toStatus, actor, { reason, gpsLat, gpsLng, loadedTonnes, mileageOverride } = {}) {
  const trip = await prisma.trip.findUnique({ where: { id: tripId } });
  if (!trip) throw ApiError.notFound('Trip not found');
  const allowed = TRANSITIONS[trip.status] || [];
  if (!allowed.includes(toStatus)) throw ApiError.badRequest(`Cannot move a ${trip.status} trip to ${toStatus}`);
  // Cancelling is only for trips that have not started the journey (up to LOADED);
  // a trip suspended on the road must be completed or closed instead.
  if (toStatus === 'CANCELLED' && trip.actualDeparture) {
    throw ApiError.badRequest('This trip has already started its journey and can no longer be cancelled');
  }

  if (toStatus === 'DEPARTED') {
    const departureTonnes = loadedTonnes != null && loadedTonnes !== '' ? Number(loadedTonnes) : Number(trip.loadedTonnes || 0);
    if (!Number.isFinite(departureTonnes) || departureTonnes <= 0) {
      throw ApiError.badRequest('Loaded tonnes is required when starting the journey');
    }
    if (departureTonnes > 200) throw ApiError.badRequest('Loaded tonnes looks too high. Enter tonnes, not kilograms.');
    // Finance releases the driver's mileage before the truck may leave.
    await assertMileageReleased(trip, actor, { override: mileageOverride });
    await assertAssignmentAvailability({ companyId: trip.companyId, driverId: trip.driverId, vehicleId: trip.vehicleId, trailerId: trip.trailerId, excludeTripId: trip.id });
    await assertSafetyCleared(trip);
    await assertTripComplianceGate({
      companyId: trip.companyId, tripId: trip.id, routeId: trip.routeId, operation: trip.complianceOperation,
      driverId: trip.driverId, vehicleId: trip.vehicleId, trailerId: trip.trailerId,
      expectedArrival: trip.expectedArrival, fuelAllocationLitres: trip.fuelAllocationLitres, standardDistanceKm: trip.standardDistanceKm, gate: 'DEPARTURE', actorId: actor.id,
      note: 'Final compliance re-check before departure',
    });
    await assertJourneyReady({
      companyId: trip.companyId, tripId: trip.id, routeId: trip.routeId, operation: trip.complianceOperation,
      driverId: trip.driverId, vehicleId: trip.vehicleId, trailerId: trip.trailerId,
      expectedArrival: trip.expectedArrival, fuelAllocationLitres: trip.fuelAllocationLitres, standardDistanceKm: trip.standardDistanceKm, gate: 'DEPARTURE',
    });
  }

  // Offloading and completion are evidence-gated. A trip cannot move into
  // offloading (its final delivery step) or be completed without a POD.
  // Loaded: the tonnes on the truck are what the trip's costs and revenue are planned on.
  const tonnesAtLoading = toStatus === 'LOADED' ? checkTonnes(loadedTonnes ?? (Number(trip.loadedTonnes) > 0 ? trip.loadedTonnes : null)) : null;

  if (['OFFLOADING', 'COMPLETED'].includes(toStatus)) {
    const pod = await prisma.offloadingRecord.findFirst({ where: { tripId: trip.id, podKey: { not: null } }, select: { id: true } });
    if (!pod) throw ApiError.badRequest('Proof of Delivery is required before offloading or completing the trip');
  }
  if (toStatus === 'COMPLETED') {
    const delivered = Number(trip.offloadedTonnes || 0);
    if (!Number.isFinite(delivered) || delivered <= 0) {
      throw ApiError.badRequest('Offloaded tonnes must be recorded by the driver or TC before the safari can be completed');
    }
  }

  const patch = { status: toStatus, updatedById: actor.id };
  const now = new Date();
  if (toStatus === 'DEPARTED') {
    patch.actualDeparture = trip.actualDeparture || now;
    const departureTonnes = loadedTonnes != null && loadedTonnes !== '' ? Number(loadedTonnes) : Number(trip.loadedTonnes || 0);
    patch.loadedTonnes = departureTonnes;
    patch.loadedTonnesEnteredAt = now;
    patch.loadedTonnesEnteredById = actor.id;
    patch.loadedTonnesEnteredByRole = actor.role || 'FLEET';
  }
  if (toStatus === 'LOADED') {
    patch.loadedAt = trip.loadedAt || now;
    patch.loadedTonnes = tonnesAtLoading;
    patch.loadedTonnesEnteredAt = now;
    patch.loadedTonnesEnteredById = actor.id;
    patch.loadedTonnesEnteredByRole = actor.role || 'FLEET';
  }
  if (['DELIVERED', 'COMPLETED'].includes(toStatus)) patch.offloadedAt = trip.offloadedAt || now;
  if (toStatus === 'AT_BORDER') patch.borderArrivalAt = trip.borderArrivalAt || now;
  if (trip.status === 'AT_BORDER' && toStatus === 'IN_TRANSIT') patch.borderExitAt = trip.borderExitAt || now;
  if (toStatus === 'ARRIVED') {
    patch.actualArrival = trip.actualArrival || now;
    patch.offloadingSiteArrivalAt = trip.offloadingSiteArrivalAt || now;
  }

  const vehicleStatusByTrip = {
    LOADING: 'LOADING', LOADED: 'LOADED', DEPARTED: 'IN_TRANSIT', IN_TRANSIT: 'IN_TRANSIT',
    DELAYED: 'IN_TRANSIT', AT_BORDER: 'IN_TRANSIT', ARRIVED: 'OFFLOADING', OFFLOADING: 'OFFLOADING',
  };

  const updated = await prisma.$transaction(async (tx) => {
    // Only from the status checked above: a concurrent transition loses with a 409.
    const moved = await tx.trip.updateMany({ where: { id: tripId, status: trip.status }, data: patch });
    if (moved.count !== 1) throw ApiError.conflict('This trip was changed by someone else — reload and try again');
    const t = await tx.trip.findUnique({ where: { id: tripId } });
    await tx.tripStatusHistory.create({ data: { tripId, fromStatus: trip.status, toStatus, changedById: actor.id, reason: reason || null, gpsLat: gpsLat ?? null, gpsLng: gpsLng ?? null } });

    if (['ACCEPTED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'LOADING', 'LOADED'].includes(toStatus) && t.driverId) {
      // Trip events move only a free driver: an HR/Fleet restriction (suspended, on leave …) stands.
      await tx.driverProfile.updateMany({ where: { id: t.driverId, opStatus: { in: ['AVAILABLE', 'ASSIGNED', 'ON_TRIP'] } }, data: { opStatus: 'ASSIGNED' } }).catch(() => {});
    }
    if (['DEPARTED', 'IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'ARRIVED', 'OFFLOADING'].includes(toStatus) && t.driverId) {
      await tx.driverProfile.updateMany({ where: { id: t.driverId, opStatus: { in: ['AVAILABLE', 'ASSIGNED', 'ON_TRIP'] } }, data: { opStatus: 'ON_TRIP' } }).catch(() => {});
    }
    if (vehicleStatusByTrip[toStatus] && t.vehicleId) {
      await tx.vehicle.update({ where: { id: t.vehicleId }, data: { status: vehicleStatusByTrip[toStatus] } }).catch(() => {});
    }
    if (['DEPARTED', 'IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'ARRIVED', 'OFFLOADING'].includes(toStatus) && t.trailerId) {
      await tx.trailer.update({ where: { id: t.trailerId }, data: { status: 'IN_USE' } }).catch(() => {});
    }
    if (['COMPLETED', 'CANCELLED'].includes(toStatus)) {
      if (t.driverId) await tx.driverProfile.updateMany({ where: { id: t.driverId, opStatus: { in: ['AVAILABLE', 'ASSIGNED', 'ON_TRIP'] } }, data: { opStatus: 'AVAILABLE' } }).catch(() => {});
      if (t.vehicleId) {
        if (toStatus === 'COMPLETED' && t.driverId) {
          await tx.postTripInspection.upsert({
            where: { tripId: t.id },
            update: { companyId: t.companyId, vehicleId: t.vehicleId, driverId: t.driverId, status: 'PENDING', submittedAt: null, submittedById: null },
            create: { companyId: t.companyId, tripId: t.id, vehicleId: t.vehicleId, driverId: t.driverId, status: 'PENDING' },
          });
          await tx.vehicle.update({ where: { id: t.vehicleId }, data: { status: 'INSPECTION_PENDING' } }).catch(() => {});
        } else {
          await tx.vehicle.update({ where: { id: t.vehicleId }, data: { status: 'AVAILABLE' } }).catch(() => {});
        }
      }
      if (t.trailerId) await tx.trailer.update({ where: { id: t.trailerId }, data: { status: 'AVAILABLE' } }).catch(() => {});
    }
    return t;
  });

  // Once a trip reaches the closeout window, open (or refresh) its compliance
  // record so it appears on the Trip Closeout board. Best-effort — never blocks
  // the transition.
  if (['ARRIVED', 'OFFLOADING', 'COMPLETED'].includes(toStatus)) {
    try {
      const { ensureCompliance } = await import('./tripCompliance.service.js');
      await ensureCompliance(tripId).catch(() => {});
    } catch { /* ignore */ }
  }
  // Loaded: plan the trip's money on the tonnes, open the mileage for Finance, tell Finance, fuel and the driver.
  if (toStatus === 'LOADED') await onTripLoaded(tripId, actor);
  // Fuel module: check the trip's fuel against what it should have used.
  if (['DELIVERED', 'COMPLETED', 'CLOSED'].includes(toStatus)) import('../fuel/loss.service.js').then((m) => m.checkTripFuelLater(tripId)).catch(() => {});
  return updated;
}

// Offer a trip to its assigned driver (or an explicit driverId).
export async function offerTrip(tripId, actor, driverId) {
  const trip = await prisma.trip.findUnique({ where: { id: tripId } });
  if (!trip) throw ApiError.notFound('Trip not found');
  const targetDriver = driverId || trip.driverId;
  if (!targetDriver) throw ApiError.badRequest('Assign a driver before offering the trip');
  if (!trip.vehicleId) throw ApiError.badRequest('Assign a vehicle before offering the trip');
  await assertAssignmentAvailability({ companyId: trip.companyId, driverId: targetDriver, vehicleId: trip.vehicleId, trailerId: trip.trailerId, excludeTripId: trip.id });
  await assertTripComplianceGate({
    companyId: trip.companyId, tripId: trip.id, routeId: trip.routeId, operation: trip.complianceOperation,
    driverId: targetDriver, vehicleId: trip.vehicleId, trailerId: trip.trailerId,
    expectedArrival: trip.expectedArrival, fuelAllocationLitres: trip.fuelAllocationLitres, standardDistanceKm: trip.standardDistanceKm, gate: 'OFFER', actorId: actor.id,
    note: 'Driver offer / assignment compliance check',
  });
  await assertJourneyReady({
    companyId: trip.companyId, tripId: trip.id, routeId: trip.routeId, operation: trip.complianceOperation,
    driverId: targetDriver, vehicleId: trip.vehicleId, trailerId: trip.trailerId,
    expectedArrival: trip.expectedArrival, fuelAllocationLitres: trip.fuelAllocationLitres, standardDistanceKm: trip.standardDistanceKm, gate: 'OFFER',
  });
  if (!['DRAFT', 'AWAITING_APPROVAL', 'DECLINED'].includes(trip.status)) throw ApiError.badRequest('Trip cannot be offered from its current status');

  return prisma.$transaction(async (tx) => {
    // Lock the trip and re-read it: two offers at once run one after the other.
    await tx.$executeRaw`SELECT id FROM "Trip" WHERE id = ${tripId} FOR UPDATE`;
    const fresh = await tx.trip.findUnique({ where: { id: tripId } });
    if (!fresh) throw ApiError.notFound('Trip not found');
    if (fresh.status !== trip.status || fresh.driverId !== trip.driverId || fresh.vehicleId !== trip.vehicleId || fresh.trailerId !== trip.trailerId) {
      throw ApiError.conflict('This trip was changed by someone else — reload and try again');
    }
    // Lock the trailer and driver (Trip → Trailer → DriverProfile) and check
    // again: the check above ran unlocked, so another trip could have taken
    // the same driver or trailer meanwhile.
    if (fresh.trailerId) await tx.$executeRaw`SELECT id FROM "Trailer" WHERE id = ${fresh.trailerId} FOR UPDATE`;
    await tx.$executeRaw`SELECT id FROM "DriverProfile" WHERE id = ${targetDriver} FOR UPDATE`;
    await assertAssignmentAvailability({ companyId: trip.companyId, driverId: targetDriver, vehicleId: fresh.vehicleId, trailerId: fresh.trailerId, excludeTripId: trip.id }, tx);
    await tx.tripOffer.updateMany({ where: { tripId, status: 'PENDING' }, data: { status: 'WITHDRAWN' } });
    const offer = await tx.tripOffer.create({ data: { companyId: trip.companyId, tripId, driverId: targetDriver, offeredById: actor.id } });
    await tx.trip.update({ where: { id: tripId }, data: { driverId: targetDriver, status: 'OFFERED_TO_DRIVER', updatedById: actor.id } });
    await tx.tripStatusHistory.create({ data: { tripId, fromStatus: trip.status, toStatus: 'OFFERED_TO_DRIVER', changedById: actor.id } });
    return offer;
  });
}

// Driver responds. Declining requires a reason.
export async function respondOffer(offerId, accept, actor, { reason, comment } = {}) {
  const offer = await prisma.tripOffer.findUnique({ where: { id: offerId } });
  if (!offer) throw ApiError.notFound('Offer not found');
  if (offer.status !== 'PENDING') throw ApiError.badRequest('This offer has already been answered');
  if (!accept && !reason) throw ApiError.badRequest('A reason is required to decline');

  const trip = await prisma.trip.findUnique({ where: { id: offer.tripId } });
  if (accept) {
    await assertAssignmentAvailability({ companyId: trip.companyId, driverId: offer.driverId, vehicleId: trip.vehicleId, trailerId: trip.trailerId, excludeTripId: trip.id });
  }
  const offerStatus = accept ? 'ACCEPTED' : 'DECLINED';
  const toStatus = accept ? 'ACCEPTED' : 'DECLINED';
  await prisma.$transaction(async (tx) => {
    if (accept) {
      // Same lock order as offerTrip (Trip → Trailer → DriverProfile), then
      // re-check that the driver and trailer are still free.
      await tx.$executeRaw`SELECT id FROM "Trip" WHERE id = ${offer.tripId} FOR UPDATE`;
      if (trip.trailerId) await tx.$executeRaw`SELECT id FROM "Trailer" WHERE id = ${trip.trailerId} FOR UPDATE`;
      await tx.$executeRaw`SELECT id FROM "DriverProfile" WHERE id = ${offer.driverId} FOR UPDATE`;
      await assertAssignmentAvailability({ companyId: trip.companyId, driverId: offer.driverId, vehicleId: trip.vehicleId, trailerId: trip.trailerId, excludeTripId: trip.id }, tx);
    }
    // Answer the offer only while it is still pending, and move the trip only
    // while it is still offered: a second answer (or a withdrawn offer) loses.
    const answered = await tx.tripOffer.updateMany({
      where: { id: offerId, status: 'PENDING' },
      data: { status: offerStatus, respondedAt: new Date(), declineReason: accept ? null : reason, comment: comment || null },
    });
    if (answered.count !== 1) throw ApiError.conflict('This offer has already been answered');
    const moved = await tx.trip.updateMany({
      where: { id: offer.tripId, status: 'OFFERED_TO_DRIVER' },
      data: { driverId: offer.driverId, status: toStatus, updatedById: actor.id },
    });
    if (moved.count !== 1) throw ApiError.conflict('This trip is no longer offered to the driver — reload and try again');
    await tx.tripStatusHistory.create({ data: { tripId: offer.tripId, fromStatus: 'OFFERED_TO_DRIVER', toStatus, changedById: actor.id, reason: reason || null } });
    if (accept) await tx.driverProfile.updateMany({ where: { id: offer.driverId, opStatus: { in: ['AVAILABLE', 'ASSIGNED', 'ON_TRIP'] } }, data: { opStatus: 'ASSIGNED' } });
  });
  return { tripId: offer.tripId, status: toStatus };
}

export default { createTrip, transition, offerTrip, respondOffer, assertDriverEligible, assertAssignmentAvailability, resolveVehicleTripBundle, TRANSITIONS };
