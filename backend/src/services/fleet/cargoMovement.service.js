import { assertDepartureSafety, assertMileageReleased, checkTonnes } from './tripStart.service.js';
import { OPEN_TRIP_STATUSES, assertTruckAvailable, truckTripConflict } from './tripAvailability.service.js';
import { assertNoSheqHold } from '../sheq/dispatchHold.service.js';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { assertDriverEligible, routeFuelLitres, tripFuelPointRows } from './trip.service.js';
import { nextTripNumber, nextShipmentNumber, cleanShipmentNumber, assertShipmentNumberFree } from './reference.js';
import { resolveRateForTrip } from './cargoRate.service.js';
import { normalizeCurrency, revenueOrNull, revenueVariance } from '../../utils/revenue.js';
import { getFleetCargoSettings } from './cargoSettings.service.js';
import {
  computeVariance, exceedsVarianceThreshold, computeDetention,
  assertDateNotFuture, assertDateOnOrAfter,
} from './cargoMoney.js';
import { normalizeMasterText } from './cargoNormalize.js';
import { billableQuantity } from './cargoMoney.js';
import { detectTripRisks, riskReviewReason } from './tripRisk.service.js';
import { routeBetween } from './routePlaces.service.js';
import { evaluateTripCompliance, describeComplianceIssue } from './compliance.service.js';

export const CARGO_KIND = 'CARGO_MOVEMENT';
export const CARGO_RECORD_SOURCE = 'CARGO_MOVEMENT';

export const CARGO_ACTIVE_STATUSES = OPEN_TRIP_STATUSES;

export const CARGO_TRANSITIONS = {
  ALLOCATED: ['LOADED', 'CANCELLED'],
  LOADED: ['IN_TRANSIT', 'ARRIVED', 'CANCELLED'],
  IN_TRANSIT: ['ARRIVED', 'OFFLOADED'],
  // Still on the road: at a border or delayed (set by border dates and delay reports).
  AT_BORDER: ['IN_TRANSIT', 'ARRIVED', 'OFFLOADED'],
  DELAYED: ['IN_TRANSIT', 'ARRIVED', 'OFFLOADED'],
  // ARRIVED = at destination, awaiting offload.
  ARRIVED: ['OFFLOADED'],
  OFFLOADED: ['CLOSED'],
  CLOSED: [],
  CANCELLED: [],
};

/**
 * A rate (and its currency) entered while recording loading or offloading.
 * A trip with no rate yet may be priced by whoever records it; changing an
 * existing rate needs fleet.cargo.rate.override and a reason. Returns the
 * rate to price with and the trip fields to update.
 */
function rateBasisOf(trip) {
  return trip.rateBasis || (trip.containerSize === 'LOOSE' ? 'PER_TON' : 'PER_CONTAINER');
}

// PER_TON: rate × tonnes. PER_CONTAINER on loose cargo: one flat amount for
// the truck, whatever it carried.
function rateForRecording(trip, payload, { canOverrideRate = false } = {}) {
  const currency = normalizeCurrency(payload.currency, null);
  const newRate = payload.rate != null && payload.rate !== '' ? Number(payload.rate) : null;
  if (newRate != null && !(newRate > 0)) throw ApiError.badRequest('Rate must be greater than zero');
  const basisNow = rateBasisOf(trip);
  const rateBasis = payload.rateBasis || basisNow;
  const hadRate = trip.rate != null;
  const reason = String(payload.rateOverrideReason || '').trim();
  const patch = {};
  let rate = trip.rate;
  // Switching per-tonne/flat on an agreed rate changes the money just like a new rate.
  const rateChanged = hadRate && ((newRate != null && Number(trip.rate) !== newRate) || rateBasis !== basisNow);
  if (rateChanged) {
    if (!canOverrideRate) throw ApiError.forbidden('Only authorized managers may change the agreed cargo rate');
    if (!reason) throw ApiError.badRequest('Changing the rate requires a reason');
  }
  if (newRate != null && (!hadRate || rateChanged)) {
    rate = newRate;
    patch.rate = newRate;
  }
  if (rateChanged || (!hadRate && newRate != null)) {
    patch.cargoRateId = null;
    patch.rateOverrideReason = reason || (hadRate ? null : 'Rate entered while recording');
  }
  if (rateBasis !== trip.rateBasis) patch.rateBasis = rateBasis;
  if (currency && currency !== trip.currency) patch.currency = currency;
  // A rate typed while recording has no minimum charge; the rate card's stays.
  const minimum = patch.cargoRateId === null ? null : trip.rateMinimum;
  if (patch.cargoRateId === null && trip.rateMinimum != null) patch.rateMinimum = null;
  return { rate, rateBasis, currency: currency || trip.currency, patch, rateChanged, minimum };
}

function assertCargoTrip(trip) {
  if (!trip || trip.deletedAt) throw ApiError.notFound('Trip not found');
  if (trip.tripKind !== CARGO_KIND) throw ApiError.badRequest('This operation applies to Cargo Movement shipments only');
  return trip;
}

function assertCargoTransition(from, to) {
  const allowed = CARGO_TRANSITIONS[from] || [];
  if (!allowed.includes(to)) throw ApiError.badRequest(`Cannot move cargo shipment from ${from} to ${to}`);
}

async function writeStatusHistory(tx, tripId, fromStatus, toStatus, actorId, reason) {
  await tx.tripStatusHistory.create({
    data: { tripId, fromStatus, toStatus, changedById: actorId, reason: reason || null },
  });
}

// Locks the trip row for the rest of the transaction and re-reads it, so two
// requests on the same shipment run one after the other.
async function lockCargoTrip(tx, tripId) {
  await tx.$executeRaw`SELECT id FROM "Trip" WHERE id = ${tripId} FOR UPDATE`;
  return assertCargoTrip(await tx.trip.findUnique({ where: { id: tripId } }));
}

// Moves the trip on only if it is still in the status it was read in; a
// concurrent change in between is a lost race (409).
async function updateTripFromStatus(tx, trip, data) {
  const r = await tx.trip.updateMany({ where: { id: trip.id, status: trip.status }, data });
  if (r.count !== 1) throw ApiError.conflict('This shipment was changed by someone else — reload and try again');
  return tx.trip.findUnique({ where: { id: trip.id } });
}

async function lockResources(tx, { vehicleId, trailerId, driverId }) {
  if (vehicleId) await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${vehicleId} FOR UPDATE`;
  if (trailerId) await tx.$executeRaw`SELECT id FROM "Trailer" WHERE id = ${trailerId} FOR UPDATE`;
  if (driverId) await tx.$executeRaw`SELECT id FROM "DriverProfile" WHERE id = ${driverId} FOR UPDATE`;
}

async function findCargoConflict(tx, { companyId, vehicleId, trailerId, driverId, excludeTripId }) {
  const base = {
    companyId,
    status: { in: CARGO_ACTIVE_STATUSES },
    deletedAt: null,
    ...(excludeTripId ? { id: { not: excludeTripId } } : {}),
  };
  const select = { id: true, shipmentNumber: true, number: true, status: true, vehicleId: true, trailerId: true, driverId: true };

  if (vehicleId) {
    const row = await tx.trip.findFirst({ where: { ...base, vehicleId }, select });
    if (row) return { resource: 'truck', trip: row };
  }
  if (trailerId) {
    const row = await tx.trip.findFirst({ where: { ...base, trailerId }, select });
    if (row) return { resource: 'trailer', trip: row };
  }
  if (driverId) {
    const row = await tx.trip.findFirst({ where: { ...base, driverId }, select });
    if (row) return { resource: 'driver', trip: row };
  }
  return null;
}

function conflictError(conflict) {
  if (conflict.resource === 'truck') throw truckTripConflict(conflict.trip);
  const ref = conflict.trip.shipmentNumber || conflict.trip.number;
  throw ApiError.conflict(
    `${conflict.resource} is allocated to active shipment ${ref} (${conflict.trip.status})`,
    { shipmentNumber: ref, resource: conflict.resource, status: conflict.trip.status },
  );
}

async function assertCargoResourcesAvailable(tx, { companyId, vehicleId, trailerId, driverId, excludeTripId }) {
  if (vehicleId && !trailerId) {
    throw ApiError.badRequest('A trailer must be assigned to the truck before creating a cargo shipment.');
  }
  if (vehicleId && !driverId) {
    throw ApiError.badRequest('A driver must be assigned to the truck before creating a cargo shipment.');
  }
  if (driverId) await assertDriverEligible(driverId, companyId);

  if (vehicleId) {
    const v = await tx.vehicle.findUnique({ where: { id: vehicleId } });
    if (!v || v.deletedAt || !v.isActive) throw ApiError.badRequest('Truck not found or inactive');
    if (v.companyId !== companyId) throw ApiError.badRequest('Truck belongs to another company');
  }
  if (trailerId) {
    const t = await tx.trailer.findUnique({ where: { id: trailerId } });
    if (!t || t.deletedAt || !t.isActive) throw ApiError.badRequest('Trailer not found or inactive');
    if (t.companyId !== companyId) throw ApiError.badRequest('Trailer belongs to another company');
    if (['UNDER_MAINTENANCE', 'OUT_OF_SERVICE', 'RETIRED'].includes(t.status)) {
      throw ApiError.badRequest(`Trailer cannot be allocated while status is ${t.status}`);
    }
  }

  await assertTruckAvailable(tx, { vehicleId, excludeTripId });
  await assertNoSheqHold(tx, { vehicleId, trailerId, driverId });
  await lockResources(tx, { vehicleId, trailerId, driverId });
  const conflict = await findCargoConflict(tx, { companyId, vehicleId, trailerId, driverId, excludeTripId });
  if (conflict) conflictError(conflict);
}

function billableQtyForTrip(trip, tonnage, rateBasis = rateBasisOf(trip)) {
  return billableQuantity({ rateBasis, containerSize: trip.containerSize, tonnes: tonnage, billableQuantity: trip.billableQuantity, distanceKm: trip.standardDistanceKm });
}

export async function allocateCargoTrip(payload, actor, { canOverrideRate = false } = {}) {
  const companyId = payload.companyId;
  const allocationDate = payload.allocationDate ? new Date(payload.allocationDate) : new Date();
  assertDateNotFuture(allocationDate, 'Allocation date');

  if (payload.containerSize !== 'LOOSE' && !payload.containerNumber) {
    throw ApiError.badRequest('Container number is required for container shipments');
  }
  if (payload.containerSize === 'LOOSE' && payload.containerNumber) {
    throw ApiError.badRequest('Container number must be empty for loose cargo');
  }

  const riskCheck = await detectTripRisks({ ...payload, companyId, allocationDate, status: 'ALLOCATED' });
  if (riskCheck.blocking.length) {
    throw ApiError.conflict(`Shipment risk detected: ${riskCheck.blocking.map((item) => item.message).join('; ')}`, { risks: riskCheck.risks });
  }

  const settings = await getFleetCargoSettings(companyId);
  // The TC types the shipment number from the other system; blank = numbered here.
  const typedNumber = cleanShipmentNumber(payload.shipmentNumber);
  if (typedNumber) await assertShipmentNumberFree(companyId, typedNumber);
  const [number, shipmentNumber] = await Promise.all([
    nextTripNumber(),
    typedNumber || nextShipmentNumber(companyId),
  ]);

  // Reads first, outside the transaction: on a remote database a long transaction expires.
  const loadingLoc = payload.loadingLocationId
    ? await prisma.location.findUnique({ where: { id: payload.loadingLocationId } })
    : null;
  const destLoc = payload.destinationLocationId
    ? await prisma.location.findUnique({ where: { id: payload.destinationLocationId } })
    : null;

  const draft = {
    companyId,
    tripKind: CARGO_KIND,
    clientId: payload.clientId,
    cargoTypeId: payload.cargoTypeId,
    loadingLocationId: payload.loadingLocationId,
    destinationLocationId: payload.destinationLocationId,
    containerSize: payload.containerSize,
    allocationDate,
    rateBasis: payload.containerSize === 'LOOSE' ? 'PER_TON' : 'PER_CONTAINER',
    billableQuantity: payload.containerSize === 'LOOSE' ? null : 1,
    currency: settings.defaultCurrency || 'USD',
  };
  // An override rate is quoted in the currency the user picks.
  if (payload.rate != null) draft.currency = normalizeCurrency(payload.currency, draft.currency);

  const rateSnap = await resolveRateForTrip(draft, {
    overrideRate: payload.rate,
    overrideReason: payload.rateOverrideReason,
    actor,
    canOverride: canOverrideRate,
  });

  const loadingPoint = loadingLoc ? [loadingLoc.name, loadingLoc.country].filter(Boolean).join(', ') : payload.loadingPointSnapshot || null;
  const offloadingPoint = destLoc ? [destLoc.name, destLoc.country].filter(Boolean).join(', ') : payload.offloadingPointSnapshot || null;
  // The route gives the shipment its distance, stops, overstay and leg targets: the one picked
  // on the form, else the route between the two places.
  const picked = payload.routeId
    ? await prisma.route.findFirst({ where: { id: payload.routeId, companyId, isActive: true } })
    : null;
  if (payload.routeId && !picked) throw ApiError.badRequest('That route is not available for this company');
  const route = picked || await routeBetween(companyId, {
    loadingLocationId: payload.loadingLocationId, destinationLocationId: payload.destinationLocationId,
    loadingPoint: loadingLoc?.name || loadingPoint, offloadingPoint: destLoc?.name || offloadingPoint,
  });
  // The route's fuel plan travels with the shipment (as on a regular trip), so
  // Fuel sees the allocation and refuel stops from the start. A litre figure
  // typed on the form wins over the route's.
  const refuelPoints = route?.id
    ? await prisma.routeRefuelPoint.findMany({ where: { routeId: route.id, isActive: true }, orderBy: { sequence: 'asc' } })
    : [];
  const typedLitres = Number(payload.fuelAllocationLitres) > 0 ? Number(payload.fuelAllocationLitres) : null;
  const fuelLitres = typedLitres ?? routeFuelLitres({ ...route, refuelPoints });

  // Same compliance gate as trip assignment: a document set to block trips
  // (missing, expired or too close to expiry) stops the allocation.
  if (payload.vehicleId) {
    const gate = await evaluateTripCompliance({
      companyId, routeId: route?.id || null, operation: route?.complianceOperation || null,
      vehicleId: payload.vehicleId, trailerId: payload.trailerId || null, driverId: payload.driverId || null,
      gate: 'ASSIGNMENT', actorId: actor.id, writeAudit: true, note: 'Cargo allocation',
    });
    if (!gate.eligible) {
      throw ApiError.badRequest(`Truck not ready — compliance hold: ${gate.blockers.map((b) => b.message || describeComplianceIssue(b)).join('; ')}`);
    }
  }

  return prisma.$transaction(async (tx) => {
    await assertCargoResourcesAvailable(tx, {
      companyId,
      vehicleId: payload.vehicleId,
      trailerId: payload.trailerId,
      driverId: payload.driverId,
    });

    const trip = await tx.trip.create({
      data: {
        number,
        shipmentNumber,
        companyId,
        tripKind: CARGO_KIND,
        status: 'ALLOCATED',
        routeId: route?.id || null,
        // This trip's distance starts as its route's (the Trip Plan can change it).
        standardDistanceKm: route?.distanceKm ?? null,
        fuelAllocationLitres: fuelLitres,
        clientId: payload.clientId,
        cargoTypeId: payload.cargoTypeId,
        loadingLocationId: payload.loadingLocationId,
        destinationLocationId: payload.destinationLocationId,
        loadingPoint,
        offloadingPoint,
        vehicleId: payload.vehicleId,
        trailerId: payload.trailerId,
        driverId: payload.driverId,
        direction: payload.direction || null,
        projectNumber: payload.projectNumber || null,
        containerSize: payload.containerSize,
        containerNumber: payload.containerSize === 'LOOSE' ? null : payload.containerNumber,
        cargoRateId: rateSnap.cargoRateId,
        rate: rateSnap.rate,
        rateBasis: rateSnap.rateBasis,
        rateMinimum: rateSnap.minimum ?? null,
        rateOverrideReason: rateSnap.rateOverrideReason,
        billableQuantity: payload.containerSize === 'LOOSE' ? null : 1,
        currency: rateSnap.currency,
        subContractor: normalizeMasterText(payload.subContractor),
        comment: payload.comment || null,
        allocationDate,
        reviewRequired: riskCheck.warnings.length > 0,
        reviewReason: riskReviewReason(riskCheck.warnings),
        createdById: actor.id,
        updatedById: actor.id,
      },
    });

    const points = tripFuelPointRows({ refuelPoints }, trip, actor.id);
    if (points.length) await tx.tripFuelPoint.createMany({ data: points });
    const fuelNote = fuelLitres ? `; fuel plan ${fuelLitres} L${typedLitres ? ' (entered)' : ' from the route'}${points.length ? `, ${points.length} refuel stop${points.length === 1 ? '' : 's'}` : ''}` : '';
    await writeStatusHistory(tx, trip.id, null, 'ALLOCATED', actor.id, `Cargo shipment allocated${fuelNote}`);
    return trip;
  }, { maxWait: 10000, timeout: 20000 });
}

export async function recordCargoLoading(tripId, payload, actor, { canOverrideRate = false } = {}) {
  const trip = assertCargoTrip(await prisma.trip.findUnique({ where: { id: tripId } }));
  assertCargoTransition(trip.status, 'LOADED');
  // A booked truck's shipment is allocated before its route is known: the TC adds it first.
  if (!trip.loadingLocationId || !trip.destinationLocationId || !trip.cargoTypeId) {
    throw ApiError.badRequest('Add the route details (route, loading point, destination and cargo type) before recording loading');
  }

  const loadingDate = assertDateNotFuture(payload.loadingDate || new Date(), 'Loading date');
  assertDateOnOrAfter(loadingDate, trip.allocationDate, 'Loading date');

  // Tonnage is recorded for every shipment (container or loose), for history and variance.
  const actualTonnage = checkTonnes(payload.actualTonnage);

  const priced = rateForRecording(trip, payload, { canOverrideRate });
  const qty = billableQtyForTrip(trip, actualTonnage, priced.rateBasis);
  // No rate → no expected revenue (null), never 0.
  const expectedRevenue = revenueOrNull({
    rate: priced.rate,
    quantity: qty,
    rateBasis: priced.rateBasis,
    containerSize: trip.containerSize,
    minimum: priced.minimum,
  });

  return prisma.$transaction(async (tx) => {
    const fresh = await lockCargoTrip(tx, tripId);
    const existing = await tx.loadingRecord.findFirst({
      where: { tripId, recordSource: CARGO_RECORD_SOURCE },
    });
    if (existing) throw ApiError.conflict('This shipment already has a cargo loading record');
    if (fresh.status !== trip.status) throw ApiError.conflict('This shipment was changed by someone else — reload and try again');

    const rec = await tx.loadingRecord.create({
      data: {
        companyId: trip.companyId,
        tripId: trip.id,
        recordSource: CARGO_RECORD_SOURCE,
        loadedAt: loadingDate,
        loadedById: actor.id,
        actualTonnage: actualTonnage ?? null,
        expectedRevenue,
        currency: expectedRevenue == null ? null : priced.currency,
        sealNumber: payload.sealNumber || null,
        // The loading document (delivery note, weighbridge ticket, photo…).
        deliveryNoteKey: payload.loadingDocKey || null,
        remarks: payload.remarks || null,
        location: trip.loadingPoint,
      },
    });

    await updateTripFromStatus(tx, trip, {
        status: 'LOADED',
        loadedAt: trip.loadedAt || loadingDate,
        loadedTonnes: actualTonnage ?? trip.loadedTonnes,
        expectedRevenue,
        ...priced.patch,
        billableQuantity: qty,
        updatedById: actor.id,
    });
    await writeStatusHistory(tx, trip.id, trip.status, 'LOADED', actor.id, payload.remarks || 'Cargo loaded');
    return rec;
  });
}

export async function startCargoTransit(tripId, actor, { reason, at, mileageOverride } = {}) {
  const trip = assertCargoTrip(await prisma.trip.findUnique({ where: { id: tripId } }));
  assertCargoTransition(trip.status, 'IN_TRANSIT');
  if (trip.status === 'LOADED') {
    await assertMileageReleased(trip, actor, { override: mileageOverride });
    await assertDepartureSafety(trip);
  }
  const when = at ? new Date(at) : new Date();

  return prisma.$transaction(async (tx) => {
    // Starting the journey is the "Journey started" date the legs are measured from.
    const updated = await updateTripFromStatus(tx, trip, { status: 'IN_TRANSIT', inTransitAt: when, actualDeparture: trip.actualDeparture || when, updatedById: actor.id });
    await writeStatusHistory(tx, trip.id, trip.status, 'IN_TRANSIT', actor.id, reason || 'Shipment departed');
    return updated;
  });
}

export async function markCargoArrived(tripId, actor, { reason, at } = {}) {
  const trip = assertCargoTrip(await prisma.trip.findUnique({ where: { id: tripId } }));
  assertCargoTransition(trip.status, 'ARRIVED');
  const when = at ? new Date(at) : new Date();

  return prisma.$transaction(async (tx) => {
    // Arriving is the "Arrived at offloading site" date: the end of the run, the start of offloading.
    const updated = await updateTripFromStatus(tx, trip, { status: 'ARRIVED', offloadingSiteArrivalAt: trip.offloadingSiteArrivalAt || when, updatedById: actor.id });
    await writeStatusHistory(tx, trip.id, trip.status, 'ARRIVED', actor.id, reason || 'Arrived at destination, awaiting offload');
    return updated;
  });
}

export async function recordCargoOffload(tripId, payload, actor, { canOverrideRate = false } = {}) {
  const trip = assertCargoTrip(await prisma.trip.findUnique({ where: { id: tripId } }));
  if (!['LOADED', 'IN_TRANSIT', 'AT_BORDER', 'DELAYED', 'ARRIVED'].includes(trip.status)) {
    throw ApiError.badRequest('Offloading is only allowed when status is LOADED, IN_TRANSIT or awaiting offload');
  }

  const offloadedDate = assertDateNotFuture(payload.offloadedDate || new Date(), 'Offloaded date');
  const loadingRec = await prisma.loadingRecord.findFirst({ where: { tripId, recordSource: CARGO_RECORD_SOURCE } });
  const loadDate = loadingRec?.loadedAt || trip.allocationDate;
  if (loadDate) assertDateOnOrAfter(offloadedDate, loadDate, 'Offloaded date');

  const deliveredTonnage = checkTonnes(payload.deliveredTonnage, { kind: 'Delivered' });

  const loadedTonnage = Number(loadingRec?.actualTonnage ?? trip.loadedTonnes ?? 0);
  const priced = rateForRecording(trip, payload, { canOverrideRate });
  const qty = billableQtyForTrip(trip, deliveredTonnage, priced.rateBasis);
  const actualRevenue = revenueOrNull({
    rate: priced.rate,
    quantity: qty,
    rateBasis: priced.rateBasis,
    containerSize: trip.containerSize,
    minimum: priced.minimum,
  });
  // Expected revenue was fixed at loading; compare it with what was delivered.
  const revenueCheck = revenueVariance({
    expectedRevenue: loadingRec?.expectedRevenue ?? trip.expectedRevenue,
    actualRevenue,
    loadedTonnage: loadingRec?.actualTonnage ?? trip.loadedTonnes,
    deliveredTonnage,
    rateChanged: priced.rateChanged,
  });

  const settings = await getFleetCargoSettings(trip.companyId);
  const variance = computeVariance({ loadedTonnage, deliveredTonnage: deliveredTonnage ?? loadedTonnage });
  const reviewRequired = trip.containerSize === 'LOOSE' && exceedsVarianceThreshold({
    loadedTonnage,
    deliveredTonnage,
    tonnageThreshold: settings.varianceTonnageThreshold,
    percentThreshold: settings.variancePercentThreshold,
  });

  const podStatus = payload.podKey ? 'UPLOADED' : 'PENDING';

  return prisma.$transaction(async (tx) => {
    // Locked: a second offload of the same shipment waits, then sees this one.
    if (typeof tx.$queryRaw === 'function') await tx.$queryRaw`SELECT id FROM "Trip" WHERE id = ${tripId} FOR UPDATE`;
    const fresh = await tx.trip.findUnique({ where: { id: tripId }, select: { status: true } });
    if (fresh && fresh.status !== trip.status) throw ApiError.conflict(`This shipment just moved to ${fresh.status}: refresh and try again`);
    const existing = await tx.offloadingRecord.findFirst({
      where: { tripId, recordSource: CARGO_RECORD_SOURCE },
    });
    if (existing) throw ApiError.conflict('This shipment already has a cargo offloading record');

    const rec = await tx.offloadingRecord.create({
      data: {
        companyId: trip.companyId,
        tripId: trip.id,
        recordSource: CARGO_RECORD_SOURCE,
        offloadedDate,
        offloadedById: actor.id,
        offloadingLocationId: payload.offloadingLocationId || trip.destinationLocationId,
        offloadedTonnes: deliveredTonnage,
        actualRevenue,
        currency: actualRevenue == null ? null : priced.currency,
        ...revenueCheck,
        varianceTonnage: variance.varianceTonnage,
        variancePercent: variance.variancePercent,
        podKey: payload.podKey || null,
        podStatus,
        remarks: payload.remarks || null,
      },
    });

    await updateTripFromStatus(tx, trip, {
        status: 'OFFLOADED',
        offloadedAt: trip.offloadedAt || offloadedDate,
        offloadedTonnes: deliveredTonnage,
        actualRevenue,
        ...priced.patch,
        // An unpriced delivery needs a rate before it can count as revenue.
        reviewRequired: reviewRequired || actualRevenue == null,
        reviewReason: reviewRequired
          ? `Tonnage variance exceeded threshold (${variance.varianceTonnage}t / ${variance.variancePercent}%)`
          : actualRevenue == null ? 'No rate on this shipment — revenue not recorded' : null,
        podStatus,
        updatedById: actor.id,
    });
    await writeStatusHistory(tx, trip.id, trip.status, 'OFFLOADED', actor.id, payload.remarks || 'Cargo offloaded');
    return rec;
  });
}

export async function upsertCargoDetention(tripId, payload, actor) {
  const trip = assertCargoTrip(await prisma.trip.findUnique({ where: { id: tripId } }));
  const days = Number(payload.detentionDays);
  const ratePerDay = Number(payload.ratePerDay);
  const discountPercent = payload.discountPercent != null ? Number(payload.discountPercent) : 0;
  if (!Number.isFinite(days) || days < 0) throw ApiError.badRequest('Detention days must be >= 0');
  if (!Number.isFinite(ratePerDay) || ratePerDay < 0) throw ApiError.badRequest('Rate per day must be >= 0');
  if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100) {
    throw ApiError.badRequest('Discount percent must be between 0 and 100');
  }

  const totals = computeDetention({ detentionDays: days, ratePerDay, discountPercent });

  return prisma.tripDetention.upsert({
    where: { tripId },
    create: {
      companyId: trip.companyId,
      tripId: trip.id,
      detentionDays: days,
      ratePerDay,
      totalDetention: totals.totalDetention,
      discountPercent,
      amountAfterDiscount: totals.amountAfterDiscount,
      currency: trip.currency || 'USD',
      remarks: payload.remarks || null,
      createdById: actor.id,
    },
    update: {
      detentionDays: days,
      ratePerDay,
      totalDetention: totals.totalDetention,
      discountPercent,
      amountAfterDiscount: totals.amountAfterDiscount,
      remarks: payload.remarks || null,
      updatedById: actor.id,
    },
  });
}

export async function closeCargoTrip(tripId, actor, { reason } = {}) {
  const trip = assertCargoTrip(await prisma.trip.findUnique({ where: { id: tripId } }));
  assertCargoTransition(trip.status, 'CLOSED');

  const closed = await prisma.$transaction(async (tx) => {
    const updated = await updateTripFromStatus(tx, trip, { status: 'CLOSED', closedAt: new Date(), closedById: actor.id, updatedById: actor.id });
    await writeStatusHistory(tx, trip.id, trip.status, 'CLOSED', actor.id, reason || 'Shipment closed');
    return updated;
  });
  // Fuel module: check the shipment's fuel against what it should have used.
  import('../fuel/loss.service.js').then((m) => m.checkTripFuelLater(trip.id)).catch(() => {});
  return closed;
}

export async function cancelCargoTrip(tripId, actor, { reason } = {}) {
  const trip = assertCargoTrip(await prisma.trip.findUnique({ where: { id: tripId } }));
  if (!['ALLOCATED', 'LOADED'].includes(trip.status)) {
    throw ApiError.badRequest('Cancellation is only allowed from ALLOCATED or LOADED');
  }
  if (!String(reason || '').trim()) throw ApiError.badRequest('Cancellation reason is required');

  return prisma.$transaction(async (tx) => {
    const updated = await updateTripFromStatus(tx, trip, {
      status: 'CANCELLED',
      cancellationReason: reason.trim(),
      cancelledAt: new Date(),
      cancelledById: actor.id,
      updatedById: actor.id,
    });
    await writeStatusHistory(tx, trip.id, trip.status, 'CANCELLED', actor.id, reason.trim());
    return updated;
  });
}

export async function reassignCargoDriver(tripId, newDriverId, actor, { reason } = {}) {
  const trip = assertCargoTrip(await prisma.trip.findUnique({ where: { id: tripId } }));
  if (!['ALLOCATED', 'LOADED', 'IN_TRANSIT', 'ARRIVED'].includes(trip.status)) {
    throw ApiError.badRequest('Driver can only be changed while shipment is ALLOCATED, LOADED, IN_TRANSIT or awaiting offload');
  }
  if (!String(reason || '').trim()) throw ApiError.badRequest('A reason is required when changing the driver');

  return prisma.$transaction(async (tx) => {
    // Trip first, then the driver (the same order as allocation).
    const fresh = await lockCargoTrip(tx, trip.id);
    if (fresh.status !== trip.status || fresh.driverId !== trip.driverId) {
      throw ApiError.conflict('This shipment was changed by someone else — reload and try again');
    }
    await assertCargoResourcesAvailable(tx, {
      companyId: trip.companyId,
      vehicleId: null,
      trailerId: null,
      driverId: newDriverId,
      excludeTripId: trip.id,
    });
    const updated = await updateTripFromStatus(tx, trip, { driverId: newDriverId, updatedById: actor.id });
    await auditCargoFieldChange({
      tripId: trip.id,
      companyId: trip.companyId,
      fieldName: 'driverId',
      oldValue: trip.driverId,
      newValue: newDriverId,
      reason: reason.trim(),
      actorId: actor.id,
    });
    return updated;
  });
}

export async function auditCargoFieldChange({ tripId, companyId, fieldName, oldValue, newValue, reason, actorId }) {
  if (!String(reason || '').trim()) throw ApiError.badRequest('A reason is required when editing a closed shipment');
  return prisma.cargoTripFieldAudit.create({
    data: {
      tripId,
      companyId,
      fieldName,
      oldValue: oldValue != null ? String(oldValue) : null,
      newValue: newValue != null ? String(newValue) : null,
      reason: reason.trim(),
      changedById: actorId,
    },
  });
}

export async function uploadCargoPod(tripId, { podKey }, actor) {
  const trip = assertCargoTrip(await prisma.trip.findUnique({ where: { id: tripId } }));
  const rec = await prisma.offloadingRecord.findFirst({ where: { tripId, recordSource: CARGO_RECORD_SOURCE } });
  if (!rec) throw ApiError.badRequest('Record offloading before uploading POD');

  const prev = rec.podKey;
  await prisma.$transaction(async (tx) => {
    await tx.offloadingRecord.update({
      where: { id: rec.id },
      data: { podKey, podStatus: podKey ? 'UPLOADED' : 'PENDING' },
    });
    await tx.trip.update({ where: { id: trip.id }, data: { podStatus: podKey ? 'UPLOADED' : 'PENDING', updatedById: actor.id } });
    if (prev !== podKey) {
      await tx.cargoTripFieldAudit.create({
        data: {
          companyId: trip.companyId,
          tripId: trip.id,
          fieldName: 'podKey',
          oldValue: prev,
          newValue: podKey,
          reason: podKey ? 'POD uploaded' : 'POD removed',
          changedById: actor.id,
        },
      });
    }
  });
  return { podStatus: podKey ? 'UPLOADED' : 'PENDING' };
}

/**
 * Fill in the route details of an allocated shipment that has none yet — a
 * booked truck's shipment opens with the client, truck, trailer and driver,
 * and the TC adds the route, places, cargo and size here. The rate is looked
 * up once the lane is known (no rate is fine).
 */
export async function completeCargoRouteDetails(tripId, payload, actor) {
  const trip = assertCargoTrip(await prisma.trip.findUnique({ where: { id: tripId } }));
  if (!['ALLOCATED'].includes(trip.status)) throw ApiError.badRequest('Route details can be completed before loading only');
  const loadingLocationId = payload.loadingLocationId || trip.loadingLocationId;
  const destinationLocationId = payload.destinationLocationId || trip.destinationLocationId;
  const cargoTypeId = payload.cargoTypeId || trip.cargoTypeId;
  if (!loadingLocationId || !destinationLocationId) throw ApiError.badRequest('Pick the loading point and the destination');
  if (!cargoTypeId) throw ApiError.badRequest('Pick the cargo type');
  const containerSize = payload.containerSize || trip.containerSize || 'LOOSE';
  if (containerSize !== 'LOOSE' && !(payload.containerNumber || trip.containerNumber)) throw ApiError.badRequest('Container number is required for container shipments');

  const [loadingLoc, destLoc] = await Promise.all([
    prisma.location.findUnique({ where: { id: loadingLocationId } }),
    prisma.location.findUnique({ where: { id: destinationLocationId } }),
  ]);
  if (!loadingLoc || !destLoc) throw ApiError.badRequest('That place was not found');
  const picked = payload.routeId ? await prisma.route.findFirst({ where: { id: payload.routeId, companyId: trip.companyId, isActive: true } }) : null;
  if (payload.routeId && !picked) throw ApiError.badRequest('That route is not available for this company');
  const route = picked || await routeBetween(trip.companyId, { loadingLocationId, destinationLocationId, loadingPoint: loadingLoc.name, offloadingPoint: destLoc.name });

  const data = {
    loadingLocationId, destinationLocationId, cargoTypeId, containerSize,
    containerNumber: containerSize === 'LOOSE' ? null : (payload.containerNumber || trip.containerNumber),
    loadingPoint: [loadingLoc.name, loadingLoc.country].filter(Boolean).join(', '),
    offloadingPoint: [destLoc.name, destLoc.country].filter(Boolean).join(', '),
    routeId: route?.id || null, standardDistanceKm: route?.distanceKm ?? trip.standardDistanceKm ?? null,
    rateBasis: containerSize === 'LOOSE' ? 'PER_TON' : 'PER_CONTAINER',
    billableQuantity: containerSize === 'LOOSE' ? null : 1,
    updatedById: actor.id,
  };
  // The shipment number from the other system, when the TC types it here.
  const typedNumber = cleanShipmentNumber(payload.shipmentNumber);
  if (typedNumber && typedNumber !== trip.shipmentNumber) {
    await assertShipmentNumberFree(trip.companyId, typedNumber, trip.id);
    data.shipmentNumber = typedNumber;
  }
  if (payload.direction) data.direction = payload.direction;
  if (route?.complianceOperation) data.complianceOperation = route.complianceOperation;
  // The lane is known now: take its rate if there is one (no rate is fine).
  if (trip.rate == null && trip.clientId) {
    const snap = await resolveRateForTrip({ ...trip, ...data }, { actor }).catch(() => null);
    if (snap?.rate != null) Object.assign(data, { rate: snap.rate, rateBasis: snap.rateBasis || data.rateBasis, currency: snap.currency || trip.currency, cargoRateId: snap.cargoRateId });
  }
  const r = await prisma.trip.updateMany({ where: { id: trip.id, status: trip.status, deletedAt: null }, data });
  if (r.count !== 1) throw ApiError.conflict('This shipment was changed by someone else — reload and try again');
  const updated = await prisma.trip.findUnique({ where: { id: trip.id } });
  if (data.shipmentNumber) await prisma.truckBooking.updateMany({ where: { tripId: trip.id }, data: { tripNumber: data.shipmentNumber } }).catch(() => null);
  await prisma.tripStatusHistory.create({ data: { tripId: trip.id, fromStatus: trip.status, toStatus: trip.status, changedById: actor.id, reason: `Route details added: ${data.loadingPoint} → ${data.offloadingPoint}` } }).catch(() => null);
  return updated;
}
