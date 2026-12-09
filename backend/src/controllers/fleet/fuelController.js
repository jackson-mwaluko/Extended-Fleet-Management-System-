import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { fleetScopeWhere, canAccessFleetCompany } from '../../utils/fleetAccess.js';
import { expectedFuelLitres, fuelVariance } from '../../services/fleet/fuel.service.js';
import { tripFuelPlan } from '../../services/finance/fuelPlan.service.js';
import { paymentMethodOf, recordFuelIssue, tripFuelPosition } from '../../services/fuel/issue.service.js';
import { resolveDriverProfileId } from '../../services/fleet/dailyUpdate.service.js';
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
  const row = await recordFuelIssue({ companyId, input: req.body, user: req.user });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'FuelTransaction', entityId: row.id, metadata: { tripId: row.tripId, litres: Number(row.litres), total: Number(row.totalAmount), paymentMethod: row.paymentMethod, stationId: row.stationId }, ipAddress: req.ip });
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
