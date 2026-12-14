import { assertMileageReleased, assertDepartureSafety, assertSafetyCleared, onTripLoaded } from '../../services/fleet/tripStart.service.js';
import { CLOSED_TRIP_STATUSES } from '../../services/fleet/tripAvailability.service.js';
import { finishEndedBookings, startWaitingBookings } from '../../services/fleet/booking.service.js';
import { computeVariance } from '../../services/fleet/cargoMoney.js';
import { revenueForTrip } from '../../services/fleet/cargoRate.service.js';
import { revenueVariance } from '../../utils/revenue.js';
import { CARGO_KIND, CARGO_RECORD_SOURCE } from '../../services/fleet/cargoMovement.service.js';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { canAccessFleetCompany, hasFleetPermission } from '../../utils/fleetAccess.js';
import { resolveDriverProfileId, canEditDailyUpdate } from '../../services/fleet/dailyUpdate.service.js';
import { canCoordinatorOperateVehicle, canCoordinatorViewVehicle } from '../../services/fleet/responsibility.service.js';

const FIELDS = [
  'status', 'currentLocation', 'currentRegion', 'routePoint', 'odometer', 'distanceTravelled', 'remainingDistance',
  'cargoCondition', 'truckCondition', 'trailerCondition', 'tyreCondition', 'engineCondition', 'engineOilLevel',
  'coolantLevel', 'brakeCondition', 'lightsCondition', 'batteryCondition', 'mirrorsCondition', 'hornCondition',
  'fireExtinguisherPresent', 'warningTrianglePresent', 'firstAidKitPresent', 'checkPassed', 'checkNotes',
  'fuelLevel', 'loadedTonnes', 'offloadedTonnes', 'loadState', 'delayStatus', 'delayReason', 'breakdownStatus', 'roadCondition', 'securityConcern', 'remarks',
  'photoKey', 'documentKey', 'proofOfDeliveryKey', 'gpsLat', 'gpsLng',
];

// Offline mobile clients queue updates and send them on reconnect; they pass
// the time the driver actually recorded the step so milestones and TAT stay
// accurate. Only past times within the last 7 days are honoured; anything
// else falls back to the server time.
const MAX_RECORDED_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export function recordedAtFrom(body) {
  if (!body?.recordedAt) return undefined;
  const at = new Date(body.recordedAt);
  const now = Date.now();
  if (Number.isNaN(at.getTime()) || at.getTime() > now + 60 * 1000 || now - at.getTime() > MAX_RECORDED_AGE_MS) return undefined;
  return at;
}

function pickFields(body) {
  const data = {};
  for (const key of FIELDS) if (key in body && body[key] !== undefined) data[key] = body[key];
  return data;
}

// Linear driver-quick-action journey stages. Statuses outside this map
// (DELAYED, BREAKDOWN, WAITING_CLIENT, AT_CHECKPOINT, AT_REFUELLING,
// PREPARING_DEPARTURE, RETURNING, TRIP_COMPLETED) are exceptions/side events
// and are never blocked by stage ordering.
const STAGE_ORDER = {
  LOADING: 0, LOADED: 1, STARTED_JOURNEY: 2, BORDER_ARRIVAL: 3, BORDER_EXIT: 4,
  ARRIVED: 5, ARRIVED_OFFLOADING_SITE: 5, OFFLOADING: 6, DELIVERY_COMPLETED: 7,
};

// Reject a stage move that goes backward relative to the last recorded
// staged update on this trip. Forward jumps remain allowed (a domestic trip
// never logs BORDER_ARRIVAL/BORDER_EXIT, so lockstep progression can't be
// required), only regression is blocked.
async function requireForwardStage(trip, body, db = prisma) {
  if (CLOSED_TRIP_STATUSES.includes(trip.status)) throw ApiError.conflict('This trip is already closed. It cannot be reopened through a journey update.');
  const nextIndex = STAGE_ORDER[body.status];
  if (nextIndex === undefined) return;
  const previous = await db.tripDailyUpdate.findFirst({
    where: { tripId: trip.id, status: { in: Object.keys(STAGE_ORDER) } },
    orderBy: { createdAt: 'desc' },
    select: { status: true },
  });
  const prevIndex = previous ? STAGE_ORDER[previous.status] : undefined;
  if (prevIndex !== undefined && nextIndex < prevIndex) {
    throw ApiError.badRequest('This trip has already moved past that stage; the journey stage cannot go backward.');
  }
}

async function loadTrip(tripId, db = prisma) {
  const trip = await db.trip.findUnique({
    where: { id: tripId },
    select: { id: true, tripKind: true, trailerId: true, companyId: true, driverId: true, vehicleId: true, coordinatorId: true, status: true,
      // The departure gate (safety inspection and journey readiness) reads these.
      safetyCleared: true, routeId: true, complianceOperation: true, expectedArrival: true, fuelAllocationLitres: true, standardDistanceKm: true, number: true, actualDeparture: true, actualArrival: true, borderArrivalAt: true, borderExitAt: true, offloadingSiteArrivalAt: true, loadedAt: true, offloadedAt: true, loadedTonnes: true, offloadedTonnes: true,
      // Rate snapshot and rate-card keys: without these revenueForTrip cannot
      // price the load (expected revenue) or the delivery (actual revenue).
      rate: true, rateBasis: true, currency: true, containerSize: true, billableQuantity: true, cargoRateId: true,
      clientId: true, cargoTypeId: true, loadingLocationId: true, destinationLocationId: true, allocationDate: true, expectedRevenue: true },
  });
  if (!trip) throw ApiError.notFound('Trip not found');
  return trip;
}

async function ownEmployeeId(userId) {
  const employee = await prisma.employee.findFirst({ where: { userId, deletedAt: null }, select: { id: true } });
  return employee?.id || null;
}

async function ensureTimelineAccess(req, trip, { write = false } = {}) {
  if (req.user.role === 'DRIVER') {
    const driverId = await resolveDriverProfileId(req.user.id);
    if (!driverId || driverId !== trip.driverId) throw ApiError.forbidden('You can only view updates for your own trip');
  }
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const employeeId = await ownEmployeeId(req.user.id);
    if (!employeeId || !trip.vehicleId) throw ApiError.forbidden('This trip is not linked to a truck under your Fleet responsibility');
    const allowed = write
      ? await canCoordinatorOperateVehicle({ companyId: trip.companyId, vehicleId: trip.vehicleId, coordinatorId: employeeId })
      : await canCoordinatorViewVehicle({ companyId: trip.companyId, vehicleId: trip.vehicleId, coordinatorId: employeeId });
    if (!allowed) throw ApiError.forbidden(write ? 'This trip is not currently under your operational responsibility' : 'This trip is outside your Fleet responsibility');
  }
}


function requireJourneyTonnage(body) {
  if (body.status !== 'LOADED') return;
  const tonnes = Number(body.loadedTonnes);
  if (!Number.isFinite(tonnes) || tonnes <= 0) {
    throw ApiError.badRequest('Loaded tonnes is required when marking the truck loaded and must be greater than zero');
  }
  if (tonnes > 200) throw ApiError.badRequest('Loaded tonnes looks too high. Enter the load in tonnes, not kilograms.');
}

function requirePod(body) {
  if (['DELIVERY_COMPLETED', 'TRIP_COMPLETED'].includes(body.status) && !(body.proofOfDeliveryKey || body.documentKey)) {
    throw ApiError.badRequest('Proof of delivery must be uploaded before delivery or trip completion');
  }
}

function requireOffloadingTonnage(body, trip) {
  if (!['OFFLOADING', 'DELIVERY_COMPLETED'].includes(body.status)) return;
  const raw = body.offloadedTonnes != null && body.offloadedTonnes !== '' ? body.offloadedTonnes : trip?.offloadedTonnes;
  const tonnes = Number(raw);
  if (!Number.isFinite(tonnes) || tonnes <= 0) {
    throw ApiError.badRequest('Offloaded tonnes is required when offloading and must be greater than zero');
  }
  if (tonnes > 200) throw ApiError.badRequest('Offloaded tonnes looks too high. Enter the load in tonnes, not kilograms.');
}

export async function applyOperationalEffects(trip, row, userId, db = prisma, { preserveStatus = false } = {}) {
  const now = row.updateDate || row.createdAt || new Date();
  const tripData = { updatedById: userId };
  // Cargo shipments offloaded by the driver/TC belong in the cargo register and analytics too.
  const cargoSource = trip.tripKind === CARGO_KIND ? { recordSource: CARGO_RECORD_SOURCE } : {};
  if (row.status === 'LOADING') {
    tripData.status = 'LOADING';
  } else if (row.status === 'LOADED') {
    tripData.status = 'LOADED';
    if (!trip.loadedAt) tripData.loadedAt = now;
    tripData.loadedTonnes = row.loadedTonnes;
    tripData.loadedTonnesEnteredAt = now;
    tripData.loadedTonnesEnteredById = userId;
    tripData.loadedTonnesEnteredByRole = row.enteredByRole || (row.onBehalfOfDriver ? 'TRANSPORT_COORDINATOR' : 'DRIVER');
    const existingLoading = await db.loadingRecord.findFirst({ where: { tripId: trip.id }, orderBy: { createdAt: 'desc' } });
    if (!existingLoading) await db.loadingRecord.create({ data: {
      companyId: trip.companyId, tripId: trip.id, loadedAt: now, loadedById: userId, actualTonnage: row.loadedTonnes, odometer: row.odometer || null,
      odometerPhotoKey: row.photoKey || null, cargoCondition: row.cargoCondition || null, driverComment: row.remarks || null,
    } });
    else await db.loadingRecord.update({ where: { id: existingLoading.id }, data: { loadedAt: existingLoading.loadedAt || now, loadedById: userId, actualTonnage: row.loadedTonnes, odometer: row.odometer ?? existingLoading.odometer } });
  } else if (row.status === 'STARTED_JOURNEY') {
    tripData.status = 'IN_TRANSIT';
    if (!trip.actualDeparture) tripData.actualDeparture = now;
  } else if (row.status === 'BORDER_ARRIVAL') {
    tripData.status = 'AT_BORDER';
    if (!trip.borderArrivalAt) tripData.borderArrivalAt = now;
  } else if (row.status === 'BORDER_EXIT') {
    tripData.status = 'IN_TRANSIT';
    if (!trip.borderExitAt) tripData.borderExitAt = now;
  } else if (row.status === 'DELAYED') tripData.status = 'DELAYED';
  else if (['ARRIVED', 'ARRIVED_OFFLOADING_SITE'].includes(row.status)) {
    tripData.status = 'ARRIVED';
    if (!trip.actualArrival) tripData.actualArrival = now;
    if (!trip.offloadingSiteArrivalAt) tripData.offloadingSiteArrivalAt = now;
  } else if (row.status === 'OFFLOADING') {
    tripData.status = 'OFFLOADING';
    if (!trip.offloadedAt && row.offloadedTonnes != null) tripData.offloadedAt = now;
    tripData.offloadedTonnes = row.offloadedTonnes ?? trip.offloadedTonnes;
    tripData.offloadedTonnesEnteredAt = now;
    tripData.offloadedTonnesEnteredById = userId;
    tripData.offloadedTonnesEnteredByRole = row.enteredByRole || (row.onBehalfOfDriver ? 'TRANSPORT_COORDINATOR' : 'DRIVER');
    const existingOffload = await db.offloadingRecord.findFirst({ where: { tripId: trip.id }, orderBy: { createdAt: 'desc' } });
    if (!existingOffload) await db.offloadingRecord.create({ data: { ...cargoSource,
      companyId: trip.companyId, tripId: trip.id, arrivedAt: trip.actualArrival || now, offloadStart: now, offloadEnd: now, offloadedDate: now, offloadedById: userId, offloadedTonnes: tripData.offloadedTonnes,
      finalOdometer: row.odometer || null, photos: row.photoKey ? [row.photoKey] : null, driverComment: row.remarks || null,
    } });
    else await db.offloadingRecord.update({ where: { id: existingOffload.id }, data: {
      offloadStart: existingOffload.offloadStart || now, offloadEnd: existingOffload.offloadEnd || now, offloadedDate: existingOffload.offloadedDate || existingOffload.offloadEnd || now, offloadedById: userId, offloadedTonnes: tripData.offloadedTonnes,
      finalOdometer: row.odometer || existingOffload.finalOdometer, driverComment: row.remarks || existingOffload.driverComment,
    } });
  } else if (row.status === 'DELIVERY_COMPLETED') {
    tripData.status = 'DELIVERED';
    if (!trip.offloadedAt) tripData.offloadedAt = now;
    if (!trip.actualArrival) tripData.actualArrival = now;
    if (!trip.offloadingSiteArrivalAt) tripData.offloadingSiteArrivalAt = now;
    const deliveredTonnes = row.offloadedTonnes ?? trip.offloadedTonnes;
    if (deliveredTonnes != null) {
      tripData.offloadedTonnes = deliveredTonnes;
      tripData.offloadedTonnesEnteredAt = now;
      tripData.offloadedTonnesEnteredById = userId;
      tripData.offloadedTonnesEnteredByRole = row.enteredByRole || (row.onBehalfOfDriver ? 'TRANSPORT_COORDINATOR' : 'DRIVER');
    }
    const existing = await db.offloadingRecord.findFirst({ where: { tripId: trip.id }, orderBy: { createdAt: 'desc' } });
    if (!existing) await db.offloadingRecord.create({ data: { ...cargoSource,
      companyId: trip.companyId, tripId: trip.id, arrivedAt: trip.actualArrival || now, offloadStart: trip.offloadingSiteArrivalAt || now, offloadEnd: now, offloadedDate: now, offloadedById: userId,
      finalOdometer: row.odometer || null, podKey: row.proofOfDeliveryKey || row.documentKey, offloadedTonnes: deliveredTonnes,
      photos: row.photoKey ? [row.photoKey] : null, driverComment: row.remarks || null,
    } });
    else await db.offloadingRecord.update({ where: { id: existing.id }, data: {
      offloadEnd: existing.offloadEnd || now, offloadedDate: existing.offloadedDate || existing.offloadEnd || now, offloadedById: existing.offloadedById || userId, podKey: row.proofOfDeliveryKey || row.documentKey || existing.podKey, offloadedTonnes: deliveredTonnes ?? existing.offloadedTonnes,
      finalOdometer: row.odometer || existing.finalOdometer, driverComment: row.remarks || existing.driverComment,
    } });
  } else if (row.status === 'RETURNING') tripData.status = 'RETURN_JOURNEY';
  else if (row.status === 'TRIP_COMPLETED' && !preserveStatus) {
    if (!['OFFLOADING', 'OFFLOADED', 'DELIVERED', 'RETURN_JOURNEY'].includes(trip.status)) {
      throw ApiError.badRequest('Deliver the cargo before closing this trip.');
    }
    const delivery = await db.offloadingRecord.findFirst({ where: { tripId: trip.id, podKey: { not: null } } });
    if (!delivery || !(Number(trip.offloadedTonnes || delivery.offloadedTonnes) > 0)) {
      throw ApiError.badRequest('Record delivered tonnes and Proof of Delivery before closing this trip.');
    }
    tripData.status = trip.tripKind === 'CARGO_MOVEMENT' ? 'CLOSED' : 'COMPLETED';
    tripData.closedAt = now;
    tripData.closedById = userId;
    await db.tripStatusHistory.create({ data: { tripId: trip.id, fromStatus: trip.status, toStatus: tripData.status, changedById: userId, reason: row.remarks || 'Closed after delivery by driver/TC' } });
    // Fuel module: check the trip's fuel once it is closed (runs after this request).
    import('../../services/fuel/loss.service.js').then((m) => m.checkTripFuelLater(trip.id)).catch(() => {});
    // A driver HR suspended (or Fleet restricted) during the trip stays restricted.
    if (trip.driverId) await db.driverProfile.updateMany({ where: { id: trip.driverId, opStatus: { in: ['AVAILABLE', 'ASSIGNED', 'ON_TRIP'] } }, data: { opStatus: 'AVAILABLE' } });
    if (trip.trailerId) await db.trailer.update({ where: { id: trip.trailerId }, data: { status: 'AVAILABLE' } });
    if (trip.vehicleId && trip.driverId) {
      await db.postTripInspection.upsert({ where: { tripId: trip.id },
        create: { companyId: trip.companyId, tripId: trip.id, vehicleId: trip.vehicleId, driverId: trip.driverId, status: 'PENDING' },
        update: { status: 'PENDING', submittedAt: null, submittedById: null } });
      await db.vehicle.update({ where: { id: trip.vehicleId }, data: { status: 'INSPECTION_PENDING' } });
    }
  }

  if (['LOADED', 'OFFLOADING', 'DELIVERY_COMPLETED'].includes(row.status)) {
    const offload = await db.offloadingRecord.findFirst({ where: { tripId: trip.id }, orderBy: { createdAt: 'desc' } });
    const loaded = tripData.loadedTonnes ?? trip.loadedTonnes;
    const delivered = tripData.offloadedTonnes ?? offload?.offloadedTonnes ?? trip.offloadedTonnes;
    if (offload && loaded != null && delivered != null) {
      await db.offloadingRecord.update({ where: { id: offload.id }, data: computeVariance({ loadedTonnage: loaded, deliveredTonnage: delivered }) });
    }
    // Revenue: expected at loading, actual at offload — same rate rules as the cargo desk.
    const isLoad = row.status === 'LOADED';
    const priced = await revenueForTrip(trip, isLoad ? loaded : delivered);
    if (priced) {
      Object.assign(tripData, priced.tripPatch, isLoad ? { expectedRevenue: priced.revenue } : { actualRevenue: priced.revenue });
      const currency = priced.tripPatch.currency || trip.currency;
      if (isLoad) {
        const loading = await db.loadingRecord.findFirst({ where: { tripId: trip.id }, orderBy: { createdAt: 'desc' } });
        if (loading) await db.loadingRecord.update({ where: { id: loading.id }, data: { expectedRevenue: priced.revenue, currency } });
      } else if (offload) {
        // Expected revenue was set when the truck was loaded; record the gap.
        const check = revenueVariance({ expectedRevenue: trip.expectedRevenue, actualRevenue: priced.revenue, loadedTonnage: loaded, deliveredTonnage: delivered });
        await db.offloadingRecord.update({ where: { id: offload.id }, data: { ...cargoSource, actualRevenue: priced.revenue, currency, ...check } });
      }
    } else if (!isLoad && offload) {
      // No rate on the trip: flag it so the office can price the delivery.
      await db.offloadingRecord.update({ where: { id: offload.id }, data: { revenueVarianceReason: 'NO_RATE', expectedRevenue: trip.expectedRevenue ?? null } });
    }
  }

  if (preserveStatus) delete tripData.status;
  if (Object.keys(tripData).length > 1) await db.trip.update({ where: { id: trip.id }, data: tripData });
  if (row.odometer && trip.vehicleId) {
    // Conditional update: the odometer only moves forward, checked against the
    // value in the database at write time.
    const moved = await db.vehicle.updateMany({
      where: { id: trip.vehicleId, OR: [{ currentOdometer: null }, { currentOdometer: { lte: row.odometer } }] },
      data: { currentOdometer: row.odometer, updatedById: userId },
    });
    if (moved.count === 1) {
      await db.vehicleOdometerEntry.create({ data: { companyId: trip.companyId, vehicleId: trip.vehicleId, tripId: trip.id, odometer: row.odometer, source: row.onBehalfOfDriver ? 'TC_DAILY_UPDATE' : 'DRIVER_DAILY_UPDATE', note: row.remarks || row.checkNotes || null, photoKey: row.photoKey || null, enteredById: userId } });
    }
  }

  if ((row.breakdownStatus || row.status === 'BREAKDOWN' || row.checkPassed === false) && trip.vehicleId) {
    const open = await db.vehicleIssue.findFirst({ where: { vehicleId: trip.vehicleId, tripId: trip.id, status: { in: ['REPORTED', 'REVIEWED'] } } });
    if (!open) await db.vehicleIssue.create({ data: {
      companyId: trip.companyId, vehicleId: trip.vehicleId, tripId: trip.id, reportedById: userId,
      title: row.status === 'BREAKDOWN' || row.breakdownStatus ? `Breakdown reported on ${trip.number}` : `Failed daily truck check on ${trip.number}`,
      description: row.checkNotes || row.remarks || row.delayReason || 'Driver daily update requires Workshop/SHEQ attention',
      severity: row.status === 'BREAKDOWN' || row.engineCondition === 'CRITICAL' || row.brakeCondition === 'CRITICAL' ? 'CRITICAL' : 'HIGH',
      photos: row.photoKey ? [row.photoKey] : null,
    } });
  }
}

// GET /fleet/trips/:tripId/updates — timeline visible to the assigned driver,
// their coordinator, or authorised fleet/workshop/SHEQ managers.
/** After a trip is closed from a journey update: finish its booking, start the next one for the truck. */
async function afterTripClosed(trip) {
  await finishEndedBookings({ tripId: trip.id }).catch(() => 0);
  if (trip.vehicleId) await startWaitingBookings({ vehicleId: trip.vehicleId }).catch(() => 0);
}

export const listUpdates = asyncHandler(async (req, res) => {
  const trip = await loadTrip(req.params.tripId);
  if (!(await canAccessFleetCompany(req.user, trip.companyId))) throw ApiError.forbidden('No fleet access');
  await ensureTimelineAccess(req, trip);
  const rows = await prisma.tripDailyUpdate.findMany({ where: { tripId: trip.id }, orderBy: { updateDate: 'desc' }, take: 300 });
  res.json({ success: true, data: rows });
});

export const createUpdate = asyncHandler(async (req, res) => {
  const trip = await loadTrip(req.params.tripId);
  if (!(await canAccessFleetCompany(req.user, trip.companyId))) throw ApiError.forbidden('No fleet access');
  if (!req.body.status) throw ApiError.badRequest('status is required');
  requirePod(req.body);
  requireJourneyTonnage(req.body);
  requireOffloadingTonnage(req.body, trip);
  await requireForwardStage(trip, req.body);

  const myDriverId = await resolveDriverProfileId(req.user.id);
  if (!myDriverId || myDriverId !== trip.driverId) throw ApiError.forbidden('You can only post updates for your own assigned trip');
  // The journey cannot start until Finance has released the driver's mileage, the pre-trip
  // safety inspection is cleared and nothing holds the truck (the same gate as a staff departure).
  if (req.body.status === 'STARTED_JOURNEY') {
    await assertMileageReleased(trip, req.user);
    await assertDepartureSafety(trip);
  }

  const row = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "Trip" WHERE id = ${trip.id} FOR UPDATE`;
    const current = await loadTrip(trip.id, tx);
    if (req.user.role === 'DRIVER' && current.driverId !== trip.driverId) throw ApiError.forbidden('The trip assignment has changed. Refresh your dashboard.');
    requireOffloadingTonnage(req.body, current);
    await requireForwardStage(current, req.body, tx);
    if (req.body.status === 'STARTED_JOURNEY') await assertSafetyCleared(current, tx);
    const row = await tx.tripDailyUpdate.create({ data: {
      ...pickFields(req.body), companyId: trip.companyId, tripId: trip.id, driverId: trip.driverId,
      enteredById: req.user.id, enteredByRole: 'DRIVER', onBehalfOfDriver: false, source: req.body.source || 'APP',
      updateDate: recordedAtFrom(req.body),
    } });
    await applyOperationalEffects(current, row, req.user.id, tx);
    return row;
  });
  // "Trip completed" closes the trip: its booking is done, and a booking waiting for the truck starts.
  if (row.status === 'TRIP_COMPLETED') await afterTripClosed(trip);
  // Loaded: plan the trip's money on the tonnes, open the mileage for Finance, tell Finance, fuel and the driver.
  if (row.status === 'LOADED') await onTripLoaded(trip.id, req.user);
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'TripDailyUpdate', entityId: row.id, metadata: { tripId: trip.id, status: row.status }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

export const createOnBehalf = asyncHandler(async (req, res) => {
  const trip = await loadTrip(req.params.tripId);
  if (!(await canAccessFleetCompany(req.user, trip.companyId))) throw ApiError.forbidden('No fleet access');
  if (!req.body.status) throw ApiError.badRequest('status is required');
  if (!req.body.onBehalfReason) throw ApiError.badRequest('A reason for submitting on behalf of the driver is required');
  requirePod(req.body);
  requireJourneyTonnage(req.body);
  requireOffloadingTonnage(req.body, trip);
  await ensureTimelineAccess(req, trip, { write: true });
  if (req.body.status === 'STARTED_JOURNEY') {
    await assertMileageReleased(trip, req.user, { override: req.body.mileageOverride });
    await assertDepartureSafety(trip);
  }

  const row = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "Trip" WHERE id = ${trip.id} FOR UPDATE`;
    const current = await loadTrip(trip.id, tx);
    requireOffloadingTonnage(req.body, current);
    await requireForwardStage(current, req.body, tx);
    if (req.body.status === 'STARTED_JOURNEY') await assertSafetyCleared(current, tx);
    const row = await tx.tripDailyUpdate.create({ data: {
      ...pickFields(req.body), companyId: current.companyId, tripId: current.id, driverId: current.driverId,
      enteredById: req.user.id, enteredByRole: req.user.role || 'TRANSPORT_COORDINATOR', onBehalfOfDriver: true,
      source: req.body.source || 'PHONE_CALL', onBehalfReason: req.body.onBehalfReason, communicationRef: req.body.communicationRef || null,
      updateDate: recordedAtFrom(req.body),
    } });
    await applyOperationalEffects(current, row, req.user.id, tx);
    return row;
  });
  // "Trip completed" closes the trip: its booking is done, and a booking waiting for the truck starts.
  if (row.status === 'TRIP_COMPLETED') await afterTripClosed(trip);
  // Loaded: plan the trip's money on the tonnes, open the mileage for Finance, tell Finance, fuel and the driver.
  if (row.status === 'LOADED') await onTripLoaded(trip.id, req.user);
  await logActivity({ userId: req.user.id, action: 'CREATE_ON_BEHALF', entity: 'TripDailyUpdate', entityId: row.id, metadata: { tripId: trip.id, status: row.status, reason: req.body.onBehalfReason }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

export const editUpdate = asyncHandler(async (req, res) => {
  const original = await prisma.tripDailyUpdate.findUnique({ where: { id: req.params.id } });
  if (!original) throw ApiError.notFound('Update not found');
  if (!(await canAccessFleetCompany(req.user, original.companyId))) throw ApiError.forbidden('No fleet access');
  const trip = await loadTrip(original.tripId);
  await ensureTimelineAccess(req, trip, { write: true });
  requirePod({ ...original, ...req.body });
  requireJourneyTonnage({ ...original, ...req.body });
  requireOffloadingTonnage({ ...original, ...req.body }, trip);

  const hasCorrection = await hasFleetPermission(req.user, 'fleet.trip.update', original.companyId).catch(() => false);
  const setting = await prisma.fleetSetting.findUnique({ where: { companyId: original.companyId } }).catch(() => null);
  const decision = canEditDailyUpdate(original, { windowMinutes: Number(setting?.dailyUpdateEditMinutes ?? 120), hasCorrectionPermission: hasCorrection });
  if (!decision.editable) throw ApiError.forbidden('The edit window has closed; correction access is required');

  if (decision.requiresCorrection) {
    const correction = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM "Trip" WHERE id = ${trip.id} FOR UPDATE`;
      const current = await loadTrip(trip.id, tx);
      const correction = await tx.tripDailyUpdate.create({ data: {
        ...pickFields({ ...original, ...req.body }), companyId: original.companyId, tripId: original.tripId, driverId: original.driverId,
        enteredById: req.user.id, enteredByRole: 'CORRECTION', correctsId: original.id, isCorrection: true, source: 'CORRECTION',
      } });
      await applyOperationalEffects(current, { ...correction, updateDate: original.updateDate || original.createdAt }, req.user.id, tx, { preserveStatus: true });
      return correction;
    });
    await logActivity({ userId: req.user.id, action: 'CORRECT', entity: 'TripDailyUpdate', entityId: original.id, metadata: { correctionId: correction.id, old: pickFields(original) }, ipAddress: req.ip });
    return res.json({ success: true, data: correction, corrected: true });
  }

  const updated = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "Trip" WHERE id = ${trip.id} FOR UPDATE`;
    const current = await loadTrip(trip.id, tx);
    const updated = await tx.tripDailyUpdate.update({ where: { id: original.id }, data: pickFields(req.body) });
    await applyOperationalEffects(current, updated, req.user.id, tx, { preserveStatus: true });
    return updated;
  });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'TripDailyUpdate', entityId: original.id, metadata: { old: pickFields(original) }, ipAddress: req.ip });
  res.json({ success: true, data: updated, corrected: false });
});
