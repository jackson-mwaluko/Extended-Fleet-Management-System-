import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { canAccessFleetCompany, hasFleetPermission, seesWholeRegister } from '../utils/fleetAccess.js';
import { canCoordinatorViewVehicle, canCoordinatorOperateVehicle } from '../services/fleet/responsibility.service.js';
import { coordinatorMayPickDriver } from './fleet/registryController.js';
import {
  getOperationalReadiness, getJourneyReadiness, getVehicle360, getDriver360,
  getMyDesk, getControlTower, getOperationsIntelligence, getDataQuality,
} from '../services/connectedOperations.service.js';
import { getFleetStatus } from '../services/fleet/fleetStatus.service.js';
import { logActivity } from '../utils/activity.js';
import { canAccessCompany } from '../utils/companyScope.js';
import {
  CHECK_STATUSES, checksFromPostTrip, componentStates, hookedTrailerId, normaliseComponent, partsForItem,
} from '../services/fleet/truckComponents.service.js';
import { resolveChecklist } from '../services/fleet/checklistTemplate.service.js';

async function employeeForUser(userId) {
  return prisma.employee.findFirst({ where: { userId, deletedAt: null, isActive: true }, select: { id: true, companyId: true } });
}

async function canViewDriverDocuments(user, companyId) {
  if (['SUPER_ADMIN', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'TRANSPORT_COORDINATOR', 'DRIVER', 'COMPLIANCE_OFFICER', 'COMPLIANCE_MANAGER', 'FLEET_ADMINISTRATOR'].includes(user.role)) return true;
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
  // A TC who looks after the Fleet Register may look at any truck (not change it).
  if (req.user.role === 'TRANSPORT_COORDINATOR' && !(!write && await seesWholeRegister(req.user, vehicle.companyId))) {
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

/*
 * The parts of one truck — what you click on the 3D truck.
 *
 * Tractor parts belong to the truck; trailer parts belong to the trailer
 * hooked now, so a trailer's defects follow it from truck to truck.
 */
const tractorOrTrailer = (vehicleId, trailerId) => ({
  OR: [
    { vehicleId, OR: [{ section: null }, { section: { not: 'Trailer' } }] },
    trailerId ? { trailerId, section: 'Trailer' } : { vehicleId, section: 'Trailer' },
  ],
});

// GET /fleet/vehicles/:id/components
export const vehicleComponents = asyncHandler(async (req, res) => {
  const vehicle = await vehicleAccess(req, req.params.id);
  const trailerId = await hookedTrailerId(vehicle.id);
  const scope = { companyId: vehicle.companyId, ...tractorOrTrailer(vehicle.id, trailerId) };
  // Until the component tables exist (migration not applied), say so instead of failing.
  const [links, manualChecks, postTrips, checklist, twin] = await Promise.all([
    prisma.vehicleComponentReport.findMany({ where: scope, orderBy: { createdAt: 'desc' }, take: 500 }).catch(() => null),
    prisma.vehicleComponentCheck.findMany({ where: scope, orderBy: { inspectedAt: 'desc' }, take: 300 }).catch(() => null),
    // The driver's post-trip checklists: their answers are inspections of parts too.
    prisma.postTripInspection.findMany({
      where: { companyId: vehicle.companyId, vehicleId: vehicle.id, status: 'SUBMITTED' },
      orderBy: { submittedAt: 'desc' }, take: 15, include: { items: true },
    }).catch(() => []),
    resolveChecklist(vehicle.companyId, 'POST_TRIP').catch(() => null),
    prisma.vehicleTwinModel.findUnique({ where: { vehicleId: vehicle.id } }).catch(() => null),
  ]);
  const modelKey = twin?.modelKey || null;
  if (!links || !manualChecks) {
    return res.json({ success: true, data: { available: false, modelKey, trailerId, states: {}, reports: [], checks: [] } });
  }
  const mapping = new Map((checklist?.items || []).map((item) => [item.code, partsForItem(item)]));
  const checks = [
    ...manualChecks.map((c) => ({ ...c, source: 'MANUAL' })),
    ...checksFromPostTrip(postTrips, mapping),
  ];
  const checklistJobIds = [...new Set(checks.map((c) => c.workshopJobId).filter(Boolean))];

  const reportIds = links.map((l) => l.reportId);
  const checklistJobs = checklistJobIds.length
    ? await prisma.workshopJob.findMany({ where: { id: { in: checklistJobIds } }, select: { id: true, status: true } }).catch(() => [])
    : [];
  const jobStatusById = new Map(checklistJobs.map((j) => [j.id, j.status]));
  const [reports, jobs] = reportIds.length ? await Promise.all([
    prisma.serviceReport.findMany({
      where: { id: { in: reportIds } },
      select: {
        id: true, reportNumber: true, status: true, severity: true, description: true, categoryLabel: true,
        createdAt: true, resolvedAt: true, closedAt: true, _count: { select: { attachments: true } },
      },
    }),
    prisma.workshopJob.findMany({
      where: { sourceReportId: { in: reportIds } }, orderBy: { createdAt: 'desc' },
      select: { id: true, jobNumber: true, status: true, sourceReportId: true, createdAt: true, releasedAt: true, totalCost: true, diagnosis: true },
    }).catch(() => []),
  ]) : [[], []];
  const reportById = new Map(reports.map((r) => [r.id, r]));
  const states = componentStates({ links, reports: reportById, jobs, checks, jobStatusById });

  res.json({
    success: true,
    data: {
      available: true,
      modelKey,
      trailerId,
      states,
      reports: links.filter((l) => reportById.has(l.reportId)).map((l) => {
        const r = reportById.get(l.reportId);
        return {
          id: r.id, reportNumber: r.reportNumber, status: r.status, severity: r.severity, description: r.description,
          category: r.categoryLabel, createdAt: r.createdAt, resolvedAt: r.resolvedAt || r.closedAt || null,
          photos: r._count?.attachments || 0, componentCode: l.componentCode,
          jobs: jobs.filter((j) => j.sourceReportId === r.id).map((j) => ({
            id: j.id, jobNumber: j.jobNumber, status: j.status, createdAt: j.createdAt,
            completedAt: j.releasedAt || null, totalCost: j.totalCost, diagnosis: j.diagnosis,
          })),
        };
      }),
      checks: checks
        .sort((a, b) => new Date(b.inspectedAt) - new Date(a.inspectedAt))
        .map((c) => ({
          id: c.id, componentCode: c.componentCode, status: c.status, notes: c.notes, by: c.inspectedByName, at: c.inspectedAt,
          source: c.source, tripId: c.tripId || null, workshopJobId: c.workshopJobId || null,
          workshopJobStatus: c.workshopJobId ? jobStatusById.get(c.workshopJobId) || null : null,
        })),
    },
  });
});

// POST /fleet/vehicles/:id/components/:code/checks  { status, notes, name, section }
export const recordComponentCheck = asyncHandler(async (req, res) => {
  const vehicle = await vehicleAccess(req, req.params.id, { write: true });
  const part = normaliseComponent({ code: req.params.code, name: req.body?.name, section: req.body?.section });
  if (!part) throw ApiError.badRequest('Unknown truck component');
  const status = String(req.body?.status || '').toUpperCase();
  if (!CHECK_STATUSES.includes(status)) throw ApiError.badRequest('Status must be GOOD, WARNING or CRITICAL');
  const notes = req.body?.notes ? String(req.body.notes).trim().slice(0, 1000) : null;
  if (status !== 'GOOD' && !notes) throw ApiError.badRequest('Say what is wrong with it');
  const trailerId = part.section === 'Trailer' ? await hookedTrailerId(vehicle.id) : null;
  const inspectedByName = [req.user.firstName, req.user.lastName].filter(Boolean).join(' ') || null;
  const check = await prisma.vehicleComponentCheck.create({
    data: {
      companyId: vehicle.companyId, vehicleId: vehicle.id, trailerId, componentCode: part.code, componentName: part.name,
      section: part.section, status, notes, inspectedById: req.user.id, inspectedByName,
    },
  }).catch((err) => {
    if (/does not exist|P2021/.test(String(err?.code || err?.message))) throw ApiError.badRequest('Component inspections are not set up on this server yet');
    throw err;
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'VehicleComponentCheck', entityId: check.id, metadata: { vehicleId: vehicle.id, component: part.code, status }, ipAddress: req.ip }).catch(() => {});
  res.status(201).json({ success: true, data: check });
});

// PUT /fleet/vehicles/:id/twin-model  { modelKey }  — null goes back to the default model.
export const setTwinModel = asyncHandler(async (req, res) => {
  const vehicle = await vehicleAccess(req, req.params.id, { write: true });
  const raw = req.body?.modelKey;
  if (raw == null || raw === '') {
    await prisma.vehicleTwinModel.deleteMany({ where: { vehicleId: vehicle.id } });
    return res.json({ success: true, data: { modelKey: null } });
  }
  const modelKey = String(raw).trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,48}$/.test(modelKey)) throw ApiError.badRequest('Unknown 3D model');
  const row = await prisma.vehicleTwinModel.upsert({
    where: { vehicleId: vehicle.id },
    update: { modelKey, updatedById: req.user.id },
    create: { vehicleId: vehicle.id, companyId: vehicle.companyId, modelKey, updatedById: req.user.id },
  });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'VehicleTwinModel', entityId: vehicle.id, metadata: { modelKey }, ipAddress: req.ip }).catch(() => {});
  res.json({ success: true, data: { modelKey: row.modelKey } });
});

export const driver360 = asyncHandler(async (req, res) => {
  const driver = await prisma.driverProfile.findUnique({ where: { id: req.params.id } });
  if (!driver || driver.deletedAt) throw ApiError.notFound('Driver not found');
  if (!(await canAccessFleetCompany(req.user, driver.companyId))) throw ApiError.forbidden('No access to this company');
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const employee = await employeeForUser(req.user.id);
    // Same as the driver profile: their own and their team's drivers, drivers on trucks
    // they cover, and reserve-pool drivers (any TC may pick them, so may look first).
    if (!employee || driver.assignedCoordinatorId !== employee.id) {
      const onTheirTruck = driver.assignedVehicleId && await canCoordinatorViewVehicle({ companyId: driver.companyId, vehicleId: driver.assignedVehicleId, coordinatorId: employee?.id });
      if (!onTheirTruck && !(employee && await coordinatorMayPickDriver({ driver, coordinatorId: employee.id }))) throw ApiError.forbidden('You can only view drivers attached to your Fleet responsibility');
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
  const released = await prisma.operationalHold.updateMany({ where: { id: hold.id, status: 'ACTIVE' }, data: { status: 'RELEASED', closedById: req.user.id, closedAt: new Date(), closureNote } });
  if (released.count !== 1) throw ApiError.badRequest('This hold is already closed');
  const updated = await prisma.operationalHold.findUnique({ where: { id: hold.id } });
  await logActivity({ userId: req.user.id, action: 'RELEASE_OPERATIONAL_HOLD', entity: 'OperationalHold', entityId: hold.id, metadata: { vehicleId: hold.vehicleId }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});
