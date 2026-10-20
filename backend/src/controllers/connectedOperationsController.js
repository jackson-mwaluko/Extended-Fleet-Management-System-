import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { canAccessFleetCompany, hasFleetPermission } from '../utils/fleetAccess.js';
import { canCoordinatorViewVehicle, canCoordinatorOperateVehicle } from '../services/fleet/responsibility.service.js';
import {
  getOperationalReadiness, getJourneyReadiness, getVehicle360, getDriver360,
  getMyDesk, getControlTower, getOperationsIntelligence, getDataQuality,
} from '../services/connectedOperations.service.js';
import { getFleetStatus } from '../services/fleet/fleetStatus.service.js';
import { logActivity } from '../utils/activity.js';
import { canAccessCompany } from '../utils/companyScope.js';

async function employeeForUser(userId) {
  return prisma.employee.findFirst({ where: { userId, deletedAt: null, isActive: true }, select: { id: true, companyId: true } });
}

async function canViewDriverDocuments(user, companyId) {
  if (['SUPER_ADMIN', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'TRANSPORT_COORDINATOR', 'DRIVER', 'COMPLIANCE_OFFICER', 'FLEET_ADMINISTRATOR'].includes(user.role)) return true;
  return hasFleetPermission(user, 'fleet.driver.documents.view', companyId);
}

function redactDriverDocuments(data) {
  if (!data?.driver) return data;
  data.driver = { ...data.driver, licenceNumber: null, licenceName: null, licenceIssue: null, passportNumber: null, passportExpiry: null, nationality: null };
  if (data.history?.documents) data.history = { ...data.history, documents: [] };
  return data;
}

async function vehicleAccess(req, vehicleId, { write = false } = {}) {
  const vehicle = await prisma.vehicle.findUnique({ where: { id: vehicleId }, select: { id: true, companyId: true, assignedDriverId: true } });
  if (!vehicle) throw ApiError.notFound('Truck not found');
  const companyAllowed = ['SUPER_ADMIN', 'ICT_ADMIN'].includes(req.user.role)
    ? await canAccessCompany(req.user, vehicle.companyId)
    : await canAccessFleetCompany(req.user, vehicle.companyId);
  if (!companyAllowed) throw ApiError.forbidden('No access to this company');
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const employee = await employeeForUser(req.user.id);
    const allowed = employee && (write
      ? await canCoordinatorOperateVehicle({ companyId: vehicle.companyId, vehicleId, coordinatorId: employee.id })
      : await canCoordinatorViewVehicle({ companyId: vehicle.companyId, vehicleId, coordinatorId: employee.id }));
    if (!allowed) throw ApiError.forbidden(write ? 'You can only operate trucks under your current responsibility' : 'You can only view trucks within your Fleet responsibility');
  }
  if (req.user.role === 'DRIVER') {
    const employee = await employeeForUser(req.user.id);
    const driver = employee ? await prisma.driverProfile.findFirst({ where: { employeeId: employee.id, companyId: vehicle.companyId, deletedAt: null }, select: { id: true, assignedVehicleId: true } }) : null;
    if (!driver || driver.assignedVehicleId !== vehicleId) throw ApiError.forbidden('Drivers can only view their assigned truck');
  }
  return vehicle;
}

// `?fresh=1` is what the UI's Refresh button sends: skip the cached payload and
// recompute, so a refresh always returns genuinely new numbers.
const wantsFresh = (req) => req.query?.fresh === '1' || req.query?.fresh === 'true';

export const myDesk = asyncHandler(async (req, res) => {
  const data = await getMyDesk({ user: req.user, actingCompanyId: req.actingCompanyId, fresh: wantsFresh(req) });
  res.json({ success: true, data });
});

export const controlTower = asyncHandler(async (req, res) => {
  const data = await getControlTower({ user: req.user, actingCompanyId: req.actingCompanyId, fresh: wantsFresh(req) });
  res.json({ success: true, data });
});

// On trip / ready for allocation / not ready (with reasons) for every truck in scope.
// A Transport Coordinator gets their own and handed-over trucks only.
export const fleetStatus = asyncHandler(async (req, res) => {
  const data = await getFleetStatus({ user: req.user, actingCompanyId: req.actingCompanyId, fresh: wantsFresh(req) });
  res.json({ success: true, data });
});

export const operationsIntelligence = asyncHandler(async (req, res) => {
  const data = await getOperationsIntelligence({ user: req.user, actingCompanyId: req.actingCompanyId, lookbackDays: req.query.days || 180 });
  res.json({ success: true, data });
});

export const dataQuality = asyncHandler(async (req, res) => {
  const data = await getDataQuality({ user: req.user, actingCompanyId: req.actingCompanyId });
  res.json({ success: true, data });
});

export const vehicleReadiness = asyncHandler(async (req, res) => {
  const vehicle = await vehicleAccess(req, req.params.id);
  const data = await getOperationalReadiness({
    companyId: vehicle.companyId, vehicleId: vehicle.id,
    routeId: req.query.routeId || null, operation: req.query.operation || null,
    expectedArrival: req.query.expectedArrival || null,
  });
  res.json({ success: true, data });
});

export const journeyReadinessPreview = asyncHandler(async (req, res) => {
  const vehicleId = req.body.vehicleId || req.query.vehicleId;
  if (!vehicleId) throw ApiError.badRequest('vehicleId is required');
  const vehicle = await vehicleAccess(req, vehicleId, { write: req.user.role === 'TRANSPORT_COORDINATOR' });
  const data = await getJourneyReadiness({
    companyId: vehicle.companyId, vehicleId,
    tripId: req.body.tripId || req.query.tripId || null,
    trailerId: req.body.trailerId || req.query.trailerId || null,
    driverId: req.body.driverId || req.query.driverId || null,
    routeId: req.body.routeId || req.query.routeId || null,
    operation: req.body.operation || req.query.operation || null,
    expectedArrival: req.body.expectedArrival || req.query.expectedArrival || null,
    fuelAllocationLitres: req.body.fuelAllocationLitres ?? req.query.fuelAllocationLitres ?? null,
    standardDistanceKm: req.body.standardDistanceKm ?? req.query.standardDistanceKm ?? null,
    gate: req.body.gate || req.query.gate || 'PREVIEW',
  });
  res.json({ success: true, data });
});

export const vehicle360 = asyncHandler(async (req, res) => {
  const vehicle = await vehicleAccess(req, req.params.id);
  const data = await getVehicle360({ companyId: vehicle.companyId, vehicleId: vehicle.id, routeId: req.query.routeId || null });
  if (!data) throw ApiError.notFound('Truck not found');
  if (!(await canViewDriverDocuments(req.user, vehicle.companyId))) redactDriverDocuments(data);
  res.json({ success: true, data });
});

export const driver360 = asyncHandler(async (req, res) => {
  const driver = await prisma.driverProfile.findUnique({ where: { id: req.params.id } });
  if (!driver || driver.deletedAt) throw ApiError.notFound('Driver not found');
  if (!(await canAccessFleetCompany(req.user, driver.companyId))) throw ApiError.forbidden('No access to this company');
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const employee = await employeeForUser(req.user.id);
    if (!employee || driver.assignedCoordinatorId !== employee.id) {
      if (!driver.assignedVehicleId || !(await canCoordinatorViewVehicle({ companyId: driver.companyId, vehicleId: driver.assignedVehicleId, coordinatorId: employee?.id }))) throw ApiError.forbidden('You can only view drivers attached to your Fleet responsibility');
    }
  }
  if (req.user.role === 'DRIVER') {
    const employee = await employeeForUser(req.user.id);
    if (!employee || driver.employeeId !== employee.id) throw ApiError.forbidden('Drivers can only view their own Driver 360 profile');
  }
  const data = await getDriver360({ companyId: driver.companyId, driverId: driver.id });
  if (!(await canViewDriverDocuments(req.user, driver.companyId))) redactDriverDocuments(data);
  res.json({ success: true, data });
});

export const listTechnology = asyncHandler(async (req, res) => {
  const vehicle = await vehicleAccess(req, req.params.id);
  const canView = ['SUPER_ADMIN', 'ICT_ADMIN'].includes(req.user.role) || await hasFleetPermission(req.user, 'fleet.technology.view', vehicle.companyId) || await hasFleetPermission(req.user, 'fleet.technology.manage', vehicle.companyId);
  if (!canView) throw ApiError.forbidden('Vehicle technology view permission required');
  const rows = await prisma.asset.findMany({
    where: { companyId: vehicle.companyId, linkedVehicleId: vehicle.id },
    select: { id: true, assetCode: true, serialNumber: true, name: true, model: true, status: true, fleetTechnologyRole: true, technologyStatus: true, lastTelemetryAt: true, warrantyEnd: true, imageUrl: true },
    orderBy: { updatedAt: 'desc' },
  });
  res.json({ success: true, data: rows });
});


export const technologyCatalog = asyncHandler(async (req, res) => {
  const vehicle = await vehicleAccess(req, req.params.id);
  const canManage = ['SUPER_ADMIN', 'ICT_ADMIN'].includes(req.user.role) || await hasFleetPermission(req.user, 'fleet.technology.manage', vehicle.companyId);
  if (!canManage) throw ApiError.forbidden('Vehicle technology management permission required');
  const rows = await prisma.asset.findMany({
    where: {
      OR: [{ companyId: vehicle.companyId }, { allCompanies: true }],
      status: { notIn: ['RETIRED', 'DISPOSED', 'LOST'] },
      AND: [{ OR: [{ linkedVehicleId: null }, { linkedVehicleId: vehicle.id }] }],
    },
    select: { id: true, assetCode: true, serialNumber: true, name: true, model: true, status: true, linkedVehicleId: true, fleetTechnologyRole: true, technologyStatus: true, lastTelemetryAt: true },
    orderBy: [{ linkedVehicleId: 'desc' }, { name: 'asc' }],
    take: 250,
  });
  res.json({ success: true, data: rows });
});

export const linkTechnology = asyncHandler(async (req, res) => {
  const vehicle = await vehicleAccess(req, req.params.id, { write: true });
  if (!(await hasFleetPermission(req.user, 'fleet.technology.manage', vehicle.companyId)) && !['SUPER_ADMIN', 'ICT_ADMIN'].includes(req.user.role)) throw ApiError.forbidden('Vehicle technology management permission required');
  const asset = await prisma.asset.findFirst({ where: { id: req.params.assetId, OR: [{ companyId: vehicle.companyId }, { allCompanies: true }] } });
  if (!asset) throw ApiError.notFound('ICT asset not found');
  const role = String(req.body.fleetTechnologyRole || 'OTHER').trim().toUpperCase();
  const updated = await prisma.asset.update({ where: { id: asset.id }, data: { linkedVehicleId: vehicle.id, fleetTechnologyRole: role, technologyStatus: String(req.body.technologyStatus || asset.technologyStatus || 'UNKNOWN').toUpperCase(), lastTelemetryAt: req.body.lastTelemetryAt ? new Date(req.body.lastTelemetryAt) : asset.lastTelemetryAt } });
  await logActivity({ userId: req.user.id, action: 'LINK_VEHICLE_TECHNOLOGY', entity: 'Asset', entityId: asset.id, metadata: { vehicleId: vehicle.id, role }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

export const updateTechnology = asyncHandler(async (req, res) => {
  const vehicle = await vehicleAccess(req, req.params.id, { write: true });
  if (!(await hasFleetPermission(req.user, 'fleet.technology.manage', vehicle.companyId)) && !['SUPER_ADMIN', 'ICT_ADMIN'].includes(req.user.role)) throw ApiError.forbidden('Vehicle technology management permission required');
  const asset = await prisma.asset.findFirst({ where: { id: req.params.assetId, linkedVehicleId: vehicle.id } });
  if (!asset) throw ApiError.notFound('Linked ICT asset not found');
  const data = {};
  if ('fleetTechnologyRole' in req.body) data.fleetTechnologyRole = String(req.body.fleetTechnologyRole || 'OTHER').toUpperCase();
  if ('technologyStatus' in req.body) data.technologyStatus = String(req.body.technologyStatus || 'UNKNOWN').toUpperCase();
  if ('lastTelemetryAt' in req.body) data.lastTelemetryAt = req.body.lastTelemetryAt ? new Date(req.body.lastTelemetryAt) : null;
  const updated = await prisma.asset.update({ where: { id: asset.id }, data });
  res.json({ success: true, data: updated });
});

export const unlinkTechnology = asyncHandler(async (req, res) => {
  const vehicle = await vehicleAccess(req, req.params.id, { write: true });
  if (!(await hasFleetPermission(req.user, 'fleet.technology.manage', vehicle.companyId)) && !['SUPER_ADMIN', 'ICT_ADMIN'].includes(req.user.role)) throw ApiError.forbidden('Vehicle technology management permission required');
  const asset = await prisma.asset.findFirst({ where: { id: req.params.assetId, linkedVehicleId: vehicle.id } });
  if (!asset) throw ApiError.notFound('Linked ICT asset not found');
  await prisma.asset.update({ where: { id: asset.id }, data: { linkedVehicleId: null, fleetTechnologyRole: null, technologyStatus: null, lastTelemetryAt: null } });
  await logActivity({ userId: req.user.id, action: 'UNLINK_VEHICLE_TECHNOLOGY', entity: 'Asset', entityId: asset.id, metadata: { vehicleId: vehicle.id }, ipAddress: req.ip });
  res.json({ success: true });
});

export const createHold = asyncHandler(async (req, res) => {
  const vehicle = await vehicleAccess(req, req.params.id, { write: true });
  if (!(await hasFleetPermission(req.user, 'fleet.readiness.manage', vehicle.companyId))) throw ApiError.forbidden('Operational hold permission required');
  if (!req.body.reason) throw ApiError.badRequest('A hold reason is required');
  if (req.body.driverId && req.body.driverId !== vehicle.assignedDriverId) throw ApiError.badRequest('A driver hold created from this truck must target the driver currently assigned to this truck');
  if (req.body.trailerId) {
    const hooked = await prisma.vehicleTrailerAssignment.findFirst({ where: { vehicleId: vehicle.id, trailerId: req.body.trailerId, unassignedAt: null }, select: { id: true } });
    if (!hooked) throw ApiError.badRequest('A trailer hold created from this truck must target the trailer currently hooked to this truck');
  }
  const sourceModule = ['SUPER_ADMIN', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'].includes(req.user.role) ? 'MANAGEMENT' : 'FLEET';
  const hold = await prisma.operationalHold.create({ data: {
    companyId: vehicle.companyId, vehicleId: vehicle.id, trailerId: req.body.trailerId || null, driverId: req.body.driverId || null,
    sourceModule, sourceId: req.body.sourceId || null,
    holdType: String(req.body.holdType || 'TRIP_HOLD').toUpperCase(), severity: String(req.body.severity || 'WARNING').toUpperCase(),
    reason: String(req.body.reason), blocksTrip: req.body.blocksTrip !== false, openedById: req.user.id,
    expiresAt: req.body.expiresAt ? new Date(req.body.expiresAt) : null, metadata: req.body.metadata || null,
  } });
  await logActivity({ userId: req.user.id, action: 'CREATE_OPERATIONAL_HOLD', entity: 'OperationalHold', entityId: hold.id, metadata: { vehicleId: vehicle.id, holdType: hold.holdType }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: hold });
});

export const releaseHold = asyncHandler(async (req, res) => {
  const hold = await prisma.operationalHold.findUnique({ where: { id: req.params.holdId } });
  if (!hold) throw ApiError.notFound('Operational hold not found');
  if (!(await canAccessFleetCompany(req.user, hold.companyId))) throw ApiError.forbidden('No access to this company');
  if (!(await hasFleetPermission(req.user, 'fleet.readiness.manage', hold.companyId))) throw ApiError.forbidden('Operational hold permission required');
  if (hold.vehicleId) await vehicleAccess(req, hold.vehicleId, { write: true });
  if (hold.status !== 'ACTIVE') throw ApiError.badRequest('This hold is already closed');
  const holdSource = String(hold.sourceModule || '').toUpperCase();
  if (holdSource === 'MANAGEMENT' && !['SUPER_ADMIN', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'].includes(req.user.role)) throw ApiError.forbidden('Only Transport/Operations management can release a Management hold');
  if (['WORKSHOP', 'SHEQ', 'COMPLIANCE', 'HR'].includes(holdSource)) {
    throw ApiError.badRequest(`This ${holdSource} hold must be released from its source workflow so the underlying control is cleared and audited.`);
  }
  const closureNote = String(req.body.closureNote || '').trim();
  if (!closureNote) throw ApiError.badRequest('A release note is required');
  const updated = await prisma.operationalHold.update({ where: { id: hold.id }, data: { status: 'RELEASED', closedById: req.user.id, closedAt: new Date(), closureNote } });
  await logActivity({ userId: req.user.id, action: 'RELEASE_OPERATIONAL_HOLD', entity: 'OperationalHold', entityId: hold.id, metadata: { vehicleId: hold.vehicleId }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});
