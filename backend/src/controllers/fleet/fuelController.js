import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { fleetScopeWhere, canAccessFleetCompany } from '../../utils/fleetAccess.js';
import { expectedFuelLitres, fuelVariance } from '../../services/fleet/fuel.service.js';
import { tripFuelPlan } from '../../services/finance/fuelPlan.service.js';

const FUEL_PAYMENT_METHODS = ['FUEL_CARD', 'VOUCHER', 'CASH', 'DEPOT', 'ACCOUNT'];
const paymentMethodOf = (v) => { const m = String(v || '').toUpperCase(); return FUEL_PAYMENT_METHODS.includes(m) ? m : null; };

/** Litres already issued on a trip, and whether a new request goes beyond the allocation. */
async function tripFuelPosition(tripId) {
  if (!tripId) return null;
  const [trip, issued] = await Promise.all([
    prisma.trip.findUnique({ where: { id: tripId }, select: { fuelAllocationLitres: true } }),
    prisma.fuelTransaction.aggregate({ where: { tripId }, _sum: { litres: true } }),
  ]);
  const allocation = Number(trip?.fuelAllocationLitres || 0);
  return { allocation, issued: Number(issued?._sum?.litres || 0) };
}
import { resolveDriverProfileId } from '../../services/fleet/dailyUpdate.service.js';
import { assertCoordinatorTruck, isCoordinator } from '../../services/fleet/coordinatorTrucks.js';
import { activeTemporaryAssignmentsForCoordinator } from '../../services/fleet/responsibility.service.js';

async function guard(req, companyId) {
  if (!companyId) throw ApiError.badRequest('companyId is required');
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('No fleet access to this company');
}

export const listFuelRequests = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const where = { ...scope };
  if (req.user.role === 'DRIVER') {
    const driverId = await resolveDriverProfileId(req.user.id);
    where.driverId = driverId || '__none__';
  } else if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const coordinator = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null, isActive: true }, select: { id: true, companyId: true } });
    if (!coordinator) where.driverId = { in: [] };
    else {
      const [permanentDrivers, incoming] = await Promise.all([
        prisma.driverProfile.findMany({ where: { assignedCoordinatorId: coordinator.id, deletedAt: null }, select: { id: true } }),
        activeTemporaryAssignmentsForCoordinator({ companyId: coordinator.companyId, coordinatorId: coordinator.id }),
      ]);
      const incomingVehicleIds = incoming.map((x) => x.vehicleId);
      const incomingVehicles = incomingVehicleIds.length ? await prisma.vehicle.findMany({ where: { id: { in: incomingVehicleIds }, deletedAt: null }, select: { assignedDriverId: true } }) : [];
      const driverIds = [...new Set(permanentDrivers.map((d) => d.id).concat(incomingVehicles.map((v) => v.assignedDriverId).filter(Boolean)))];
      where.driverId = { in: driverIds };
    }
  }
  if (req.query.status) where.status = req.query.status;
  if (req.query.vehicleId && req.user.role !== 'DRIVER') where.vehicleId = req.query.vehicleId;
  const rows = await prisma.fuelRequest.findMany({ where, orderBy: { createdAt: 'desc' }, take: 300, include: { transactions: true } });
  res.json({ success: true, data: rows });
});

export const createFuelRequest = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  await guard(req, companyId);
  let b = { ...req.body };
  if (req.user.role === 'DRIVER') {
    const driverId = await resolveDriverProfileId(req.user.id);
    if (!driverId) throw ApiError.forbidden('Your driver profile is not linked');
    const driver = await prisma.driverProfile.findUnique({ where: { id: driverId }, select: { companyId: true, assignedVehicleId: true } });
    if (!driver || driver.companyId !== companyId) throw ApiError.forbidden('No access to this driver profile');
    let trip = null;
    if (b.tripId) trip = await prisma.trip.findFirst({ where: { id: b.tripId, driverId, companyId, deletedAt: null } });
    if (b.tripId && !trip) throw ApiError.forbidden('You can only request fuel for your own trip');
    if (!trip) trip = await prisma.trip.findFirst({ where: { driverId, companyId, deletedAt: null, status: { in: ['OFFERED_TO_DRIVER','ACCEPTED','PRE_TRIP_INSPECTION','READY_FOR_LOADING','LOADING','LOADED','DEPARTED','IN_TRANSIT','DELAYED','AT_BORDER','ARRIVED','OFFLOADING','DELIVERED','RETURN_JOURNEY'] } }, orderBy: { createdAt: 'desc' } });
    b = { ...b, driverId, tripId: trip?.id || null, vehicleId: trip?.vehicleId || driver.assignedVehicleId || null, routeId: trip?.routeId || b.routeId || null };
  }
  // Expected litres: the trip's fuel plan (consumption profile, distance,
  // reserve, fuel already in the tank) when there is a trip; otherwise the
  // older vehicle-rate × route-distance estimate.
  let expected = null;
  if (b.tripId) {
    const plan = await tripFuelPlan(b.tripId, { availableLitres: b.availableLitres != null ? Number(b.availableLitres) : null, loadState: b.loadState }).catch(() => null);
    if (plan?.requirement?.toAllocate != null) expected = plan.requirement.toAllocate.toFixed(2);
  }
  if (expected == null && b.vehicleId) {
    const v = await prisma.vehicle.findUnique({ where: { id: b.vehicleId }, select: { kmPerLitre: true } });
    let distance = b.distanceKm;
    if (!distance && b.routeId) { const r = await prisma.route.findUnique({ where: { id: b.routeId }, select: { distanceKm: true } }); distance = r?.distanceKm; }
    const setting = await prisma.fleetSetting.findUnique({ where: { companyId } }).catch(() => null);
    if (v?.kmPerLitre && distance) expected = expectedFuelLitres(distance, v.kmPerLitre, { reservePercent: Number(setting?.fuelReservePercent ?? 10) });
  }
  if (b.fuelPointId) {
    if (!b.tripId) throw ApiError.badRequest('A trip is required when selecting a trip fuel point');
    const point = await prisma.tripFuelPoint.findFirst({ where: { id: b.fuelPointId, tripId: b.tripId, companyId } });
    if (!point) throw ApiError.badRequest('Selected fuel point does not belong to this trip');
    if (!b.stationName) b.stationName = point.stationName || point.locationName;
  }
  const row = await prisma.fuelRequest.create({ data: {
    companyId, tripId: b.tripId || null, vehicleId: b.vehicleId || null, driverId: b.driverId || null, routeId: b.routeId || null,
    fuelPointId: b.fuelPointId || null, loadState: ['LOADED', 'EMPTY'].includes(String(b.loadState || '').toUpperCase()) ? String(b.loadState).toUpperCase() : 'UNKNOWN',
    requestedLitres: b.requestedLitres ?? null, expectedLitres: expected, currentOdometer: b.currentOdometer ?? null,
    gaugePhotoKey: b.gaugePhotoKey || null, odometerPhotoKey: b.odometerPhotoKey || null, gpsLat: b.gpsLat ?? null, gpsLng: b.gpsLng ?? null,
    stationName: b.stationName || null, reason: b.reason || null, isEmergency: !!b.isEmergency, status: 'REQUESTED', createdById: req.user.id,
    availableLitres: b.availableLitres != null && b.availableLitres !== '' ? Number(b.availableLitres) : null,
    paymentMethod: paymentMethodOf(b.paymentMethod),
    isAdditional: await isAdditionalRequest(b),
  } });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'FuelRequest', entityId: row.id, metadata: { tripId: row.tripId, requestedLitres: row.requestedLitres, isAdditional: row.isAdditional }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

// A request is additional when asked for explicitly, or when the trip's
// allocation has already been issued in full.
async function isAdditionalRequest(b) {
  if (b.isAdditional === true) return true;
  const pos = await tripFuelPosition(b.tripId);
  return !!(pos && pos.allocation > 0 && pos.issued >= pos.allocation);
}

export const decideFuelRequest = asyncHandler(async (req, res) => {
  const row = await prisma.fuelRequest.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Fuel request not found');
  await guard(req, row.companyId);
  const { action, approvedLitres } = req.body; // action: APPROVE | REJECT | ISSUE
  const map = { APPROVE: 'APPROVED', REJECT: 'REJECTED', ISSUE: 'ISSUED' };
  const status = map[action];
  if (!status) throw ApiError.badRequest('Invalid action');
  // Conditional update: each decision only applies from the statuses it is
  // valid from, so two people deciding at once cannot both win.
  const allowedFrom = { APPROVE: ['REQUESTED'], REJECT: ['REQUESTED', 'APPROVED'], ISSUE: ['APPROVED'] }[action];
  const result = await prisma.fuelRequest.updateMany({ where: { id: row.id, status: { in: allowedFrom } }, data: { status, approvedLitres: approvedLitres ?? row.approvedLitres, approvedById: req.user.id } });
  if (result.count !== 1) {
    const now = await prisma.fuelRequest.findUnique({ where: { id: row.id }, select: { status: true } });
    throw ApiError.conflict(`This fuel request is already ${String(now?.status || row.status).toLowerCase()}`);
  }
  const updated = await prisma.fuelRequest.findUnique({ where: { id: row.id } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'FuelRequest', entityId: row.id, metadata: { status }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

export const createFuelTransaction = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  await guard(req, companyId);
  const b = { ...req.body };
  if (b.litres == null || b.pricePerLitre == null) throw ApiError.badRequest('litres and pricePerLitre are required');
  let request = null;
  if (b.fuelRequestId) {
    request = await prisma.fuelRequest.findFirst({ where: { id: b.fuelRequestId, companyId } });
    if (!request) throw ApiError.badRequest('Fuel request was not found in this company');
    b.tripId = b.tripId || request.tripId;
    b.vehicleId = b.vehicleId || request.vehicleId;
    b.driverId = b.driverId || request.driverId;
    b.fuelPointId = b.fuelPointId || request.fuelPointId;
    b.loadState = b.loadState || request.loadState;
  }
  // The truck comes from the trip when only the trip is given.
  if (!b.vehicleId && b.tripId) b.vehicleId = (await prisma.trip.findFirst({ where: { id: b.tripId, companyId }, select: { vehicleId: true } }))?.vehicleId || null;
  // A Transport Coordinator issues fuel to their own trucks only.
  if (isCoordinator(req.user)) await assertCoordinatorTruck(req.user, b.vehicleId, 'You can issue fuel only to your own trucks');
  if (b.fuelPointId) {
    if (!b.tripId) throw ApiError.badRequest('A trip is required when selecting a trip fuel point');
    const point = await prisma.tripFuelPoint.findFirst({ where: { id: b.fuelPointId, tripId: b.tripId, companyId } });
    if (!point) throw ApiError.badRequest('Selected fuel point does not belong to this trip');
    if (!b.stationName) b.stationName = point.stationName || point.locationName;
  }
  if (!(Number(b.litres) > 0) || !(Number(b.pricePerLitre) > 0)) throw ApiError.badRequest('Litres and price per litre must be greater than zero');
  // Duplicate prevention: the same voucher or receipt, or the same truck,
  // litres and time (within 10 minutes), is not recorded twice.
  const filledAt = b.filledAt ? new Date(b.filledAt) : new Date();
  const dupOr = [];
  if (b.voucherNumber) dupOr.push({ voucherNumber: String(b.voucherNumber) });
  if (b.receiptKey) dupOr.push({ receiptKey: String(b.receiptKey) });
  if (b.vehicleId) dupOr.push({ vehicleId: b.vehicleId, litres: Number(b.litres), filledAt: { gte: new Date(filledAt.getTime() - 6e5), lte: new Date(filledAt.getTime() + 6e5) } });
  if (dupOr.length) {
    const dup = await prisma.fuelTransaction.findFirst({ where: { companyId, OR: dupOr }, select: { id: true } });
    if (dup) throw ApiError.conflict('This fuel transaction is already recorded (same voucher/receipt, or same truck, litres and time)');
  }
  // Fuel cards and vouchers (Finance → Fuel): a card must be active; a voucher
  // must be issued and unused, and is redeemed by this fill.
  let card = null;
  if (b.fuelCardId || b.fuelCardNumber) {
    const last4 = String(b.fuelCardNumber || '').replace(/\D/g, '').slice(-4);
    card = await prisma.fuelCard.findFirst({ where: { companyId, ...(b.fuelCardId ? { id: b.fuelCardId } : { cardLast4: last4 }) } }).catch(() => null);
    if (b.fuelCardId && !card) throw ApiError.badRequest('Fuel card not found');
    if (card && card.status !== 'ACTIVE') throw ApiError.badRequest(`Fuel card ****${card.cardLast4} is ${card.status.toLowerCase()}`);
  }
  let voucher = null;
  if (b.voucherNumber) {
    voucher = await prisma.fuelVoucher.findUnique({ where: { companyId_number: { companyId, number: String(b.voucherNumber).trim() } } }).catch(() => null);
    if (voucher && voucher.status !== 'ISSUED') throw ApiError.conflict(`Voucher ${voucher.number} is ${voucher.status.toLowerCase()}`);
    if (voucher?.expiresAt && voucher.expiresAt < new Date()) throw ApiError.conflict(`Voucher ${voucher.number} has expired`);
  }
  const pos = await tripFuelPosition(b.tripId);
  const isAdditional = b.isAdditional === true || !!request?.isAdditional || !!(pos && pos.allocation > 0 && pos.issued >= pos.allocation);
  const total = Number(b.litres) * Number(b.pricePerLitre);
  // Claim the voucher first, atomically, so two fills can never use it.
  if (voucher) {
    const claimed = await prisma.fuelVoucher.updateMany({ where: { id: voucher.id, status: 'ISSUED' }, data: { status: 'REDEEMED', redeemedAt: new Date() } });
    if (!claimed.count) throw ApiError.conflict(`Voucher ${voucher.number} has just been used`);
  }
  // Claim the fuel request (move it to RECONCILED) the same way, so one request
  // can only ever be reconciled once, even when two people submit together.
  let requestClaimed = false;
  if (b.fuelRequestId) {
    const claimed = await prisma.fuelRequest.updateMany({ where: { id: b.fuelRequestId, companyId, status: { in: ['REQUESTED', 'APPROVED', 'ISSUED'] } }, data: { status: 'RECONCILED' } });
    if (claimed.count !== 1) {
      if (voucher) await prisma.fuelVoucher.update({ where: { id: voucher.id }, data: { status: 'ISSUED', redeemedAt: null } }).catch(() => null);
      throw ApiError.conflict('This fuel request has already been reconciled or was rejected');
    }
    requestClaimed = true;
  }
  const row = await prisma.fuelTransaction.create({ data: {
    companyId, fuelRequestId: b.fuelRequestId || null, tripId: b.tripId || null, vehicleId: b.vehicleId || null, driverId: b.driverId || null,
    fuelPointId: b.fuelPointId || null, loadState: ['LOADED', 'EMPTY'].includes(String(b.loadState || '').toUpperCase()) ? String(b.loadState).toUpperCase() : 'UNKNOWN',
    litres: b.litres, pricePerLitre: b.pricePerLitre, totalAmount: total.toFixed(2), currency: b.currency || 'TZS',
    stationName: b.stationName || null, odometer: b.odometer ?? null, receiptKey: b.receiptKey || null, voucherNumber: b.voucherNumber || null,
    gpsLat: b.gpsLat ?? null, gpsLng: b.gpsLng ?? null, createdById: req.user.id,
    filledAt, paymentMethod: paymentMethodOf(b.paymentMethod) || (card ? 'FUEL_CARD' : voucher ? 'VOUCHER' : null) || request?.paymentMethod || null,
    fuelCardNumber: card ? `****${card.cardLast4}` : (b.fuelCardNumber ? `****${String(b.fuelCardNumber).replace(/\D/g, '').slice(-4)}` : null),
    fuelCardId: card?.id || null, voucherId: voucher?.id || null,
    supplierName: b.supplierName || card?.provider || voucher?.provider || null, isAdditional,
  } }).catch(async (err) => {
    if (voucher) await prisma.fuelVoucher.update({ where: { id: voucher.id }, data: { status: 'ISSUED', redeemedAt: null } }).catch(() => null);
    if (requestClaimed && request) await prisma.fuelRequest.updateMany({ where: { id: request.id, status: 'RECONCILED' }, data: { status: request.status } }).catch(() => null);
    throw err;
  });
  if (voucher) await prisma.fuelVoucher.update({ where: { id: voucher.id }, data: { fuelTransactionId: row.id } }).catch(() => null);
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'FuelTransaction', entityId: row.id, metadata: { tripId: row.tripId, litres: Number(row.litres), total: Number(row.totalAmount), paymentMethod: row.paymentMethod }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

// Variance for a vehicle over a distance vs its actual fuelled litres.
export const varianceReport = asyncHandler(async (req, res) => {
  const { vehicleId, distanceKm } = req.query;
  if (!vehicleId || !distanceKm) throw ApiError.badRequest('vehicleId and distanceKm are required');
  const v = await prisma.vehicle.findUnique({ where: { id: vehicleId } });
  if (!v) throw ApiError.notFound('Vehicle not found');
  await guard(req, v.companyId);
  const txns = await prisma.fuelTransaction.findMany({ where: { vehicleId }, select: { litres: true } });
  const actualLitres = txns.reduce((s, t) => s + Number(t.litres), 0);
  const setting = await prisma.fleetSetting.findUnique({ where: { companyId: v.companyId } }).catch(() => null);
  const result = fuelVariance({ distanceKm, kmPerLitre: v.kmPerLitre, actualLitres, reservePercent: Number(setting?.fuelReservePercent ?? 10) });
  res.json({ success: true, data: { vehicle: { registrationNumber: v.registrationNumber, kmPerLitre: v.kmPerLitre }, ...result } });
});
