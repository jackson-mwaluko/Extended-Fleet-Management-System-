import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { fleetPermissionScopeWhere } from '../../utils/fleetAccess.js';
import { createWorkshopJob } from '../../services/workshop/intake.service.js';
import { activeTemporaryAssignmentsForCoordinator, canCoordinatorOperateVehicle } from '../../services/fleet/responsibility.service.js';

const CRITICAL_CODES = new Set(['SERVICE_BRAKES', 'PARKING_BRAKE', 'STEERING']);

async function currentDriver(userId) {
  const employee = await prisma.employee.findFirst({ where: { userId, deletedAt: null, isActive: true }, select: { id: true, companyId: true } });
  if (!employee) throw ApiError.notFound('Your employee profile is not linked to this login');
  const driver = await prisma.driverProfile.findFirst({ where: { employeeId: employee.id, deletedAt: null, isActive: true } });
  if (!driver) throw ApiError.notFound('Your driver profile has not been created by HR/Fleet');
  return { employee, driver };
}

// Trip, truck and driver details shown next to each checklist.
async function withContext(inspections) {
  if (!inspections.length) return [];
  const ids = (key) => [...new Set(inspections.map((x) => x[key]).filter(Boolean))];
  const [trips, vehicles, drivers] = await Promise.all([
    prisma.trip.findMany({ where: { id: { in: ids('tripId') } }, select: { id: true, number: true, origin: true, destination: true, actualArrival: true, closedAt: true, status: true, tripKind: true } }),
    prisma.vehicle.findMany({ where: { id: { in: ids('vehicleId') } }, select: { id: true, registrationNumber: true, make: true, model: true, status: true } }),
    prisma.driverProfile.findMany({ where: { id: { in: ids('driverId') } }, select: { id: true, employeeId: true, externalName: true } }),
  ]);
  const employeeIds = drivers.map((x) => x.employeeId).filter(Boolean);
  const employees = employeeIds.length
    ? await prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, firstName: true, lastName: true } })
    : [];
  const byId = (rows) => new Map(rows.map((r) => [r.id, r]));
  const t = byId(trips);
  const v = byId(vehicles);
  const d = byId(drivers);
  const e = byId(employees);
  return inspections.map((x) => {
    const driver = d.get(x.driverId);
    const emp = driver?.employeeId ? e.get(driver.employeeId) : null;
    return {
      ...x,
      trip: t.get(x.tripId) || null,
      vehicle: v.get(x.vehicleId) || null,
      driver: driver ? { id: driver.id, name: (emp ? [emp.firstName, emp.lastName].filter(Boolean).join(' ') : driver.externalName) || null } : null,
    };
  });
}

/**
 * Records a post-trip checklist. Findings open a workshop job; a clean
 * checklist frees the truck for its next trip (unless a workshop job or a
 * trip-blocking hold is still open).
 */
async function recordInspection(inspection, body, req, { onBehalf = false } = {}) {
  const items = Array.isArray(body?.items) ? body.items : [];
  if (items.length < 10) throw ApiError.badRequest('Complete the full truck condition checklist before submitting');
  if (inspection.status !== 'PENDING') throw ApiError.badRequest('This post-trip inspection has already been submitted');
  const trip = await prisma.trip.findUnique({ where: { id: inspection.tripId } });
  const vehicle = await prisma.vehicle.findUnique({ where: { id: inspection.vehicleId } });
  if (!trip || !vehicle) throw ApiError.badRequest('Trip or truck linked to this inspection is no longer available');

  const normalized = items.map((raw, index) => {
    const rating = Number(raw.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw ApiError.badRequest(`Checklist row ${index + 1}: rating must be between 1 and 5`);
    const itemCode = String(raw.itemCode || `ITEM_${index + 1}`).trim().toUpperCase();
    if (typeof raw.works !== 'boolean') throw ApiError.badRequest(`Checklist row ${index + 1}: confirm whether the item works`);
    const works = raw.works;
    const maintenanceRequired = rating <= 2 || works === false;
    const critical = rating === 1 || (CRITICAL_CODES.has(itemCode) && maintenanceRequired);
    return {
      section: String(raw.section || 'GENERAL').slice(0, 80),
      itemCode: itemCode.slice(0, 80),
      label: String(raw.label || raw.itemCode || `Item ${index + 1}`).slice(0, 160),
      rating,
      works,
      notes: raw.notes ? String(raw.notes).slice(0, 1000) : null,
      maintenanceRequired,
      critical,
    };
  });

  const failures = normalized.filter((x) => x.maintenanceRequired);
  const critical = failures.some((x) => x.critical);
  let workshopJob = null;
  if (failures.length) {
    const details = failures.map((x) => `${x.label} (${x.rating}/5${x.notes ? ` — ${x.notes}` : ''})`).join('; ');
    const result = await createWorkshopJob({
      companyId: inspection.companyId,
      vehicleId: inspection.vehicleId,
      description: `Post-trip inspection for ${trip.number}: ${details}`,
      category: 'POST_TRIP_INSPECTION',
      defect: failures.map((x) => x.label).join(', ').slice(0, 500),
      severity: critical ? 'CRITICAL' : 'HIGH',
      operationalImpact: critical ? 'GROUNDED' : 'TRIP_BLOCKER',
      safetyCritical: critical,
      source: 'POST_TRIP_CHECKLIST',
      sourceRef: inspection.id,
      sourceTripId: inspection.tripId,
      sourceDriverId: inspection.driverId,
      createdById: req.user.id,
      createdByRole: req.user.role,
    });
    workshopJob = result.job;
  }

  const overallRating = Math.round(normalized.reduce((sum, x) => sum + x.rating, 0) / normalized.length);
  let vehicleStatus = null;
  await prisma.$transaction(async (tx) => {
    await tx.postTripInspectionItem.deleteMany({ where: { inspectionId: inspection.id } });
    await tx.postTripInspectionItem.createMany({ data: normalized.map((x) => ({ ...x, inspectionId: inspection.id, workshopJobId: x.maintenanceRequired ? workshopJob?.id || null : null })) });
    await tx.postTripInspection.update({
      where: { id: inspection.id },
      data: { status: 'SUBMITTED', overallRating, notes: body?.notes ? String(body.notes).slice(0, 2000) : null, submittedById: req.user.id, submittedAt: new Date() },
    });
    if (!failures.length) {
      const [activeJobs, holds] = await Promise.all([
        tx.workshopJob.count({ where: { vehicleId: inspection.vehicleId, status: { not: 'RELEASED' } } }),
        tx.operationalHold.count({ where: { vehicleId: inspection.vehicleId, status: 'ACTIVE', blocksTrip: true } }),
      ]);
      vehicleStatus = activeJobs || holds ? 'UNDER_MAINTENANCE' : 'AVAILABLE';
      await tx.vehicle.update({ where: { id: inspection.vehicleId }, data: { status: vehicleStatus } }).catch(() => { vehicleStatus = null; });
    }
  });

  await logActivity({
    userId: req.user.id,
    action: onBehalf ? 'SUBMIT_POST_TRIP_INSPECTION_ON_BEHALF' : 'SUBMIT_POST_TRIP_INSPECTION',
    entity: 'PostTripInspection',
    entityId: inspection.id,
    metadata: { tripId: trip.id, vehicleId: vehicle.id, overallRating, maintenanceFindings: failures.length, critical, workshopJobId: workshopJob?.id || null, onBehalf },
    ipAddress: req.ip,
  });
  return { inspectionId: inspection.id, overallRating, maintenanceRequired: failures.length > 0, critical, workshopJob, findings: failures, vehicleStatus };
}

export const pending = asyncHandler(async (req, res) => {
  const { driver } = await currentDriver(req.user.id);
  const inspection = await prisma.postTripInspection.findFirst({
    where: { driverId: driver.id, status: 'PENDING' },
    orderBy: { createdAt: 'desc' },
    include: { items: true },
  });
  if (!inspection) return res.json({ success: true, data: null });
  const [row] = await withContext([inspection]);
  res.json({ success: true, data: row });
});

export const submit = asyncHandler(async (req, res) => {
  const { driver } = await currentDriver(req.user.id);
  const inspectionId = req.body?.inspectionId;
  if (!inspectionId) throw ApiError.badRequest('inspectionId is required');
  const inspection = await prisma.postTripInspection.findFirst({ where: { id: inspectionId, driverId: driver.id } });
  if (!inspection) throw ApiError.notFound('Post-trip inspection not found');
  res.json({ success: true, data: await recordInspection(inspection, req.body, req) });
});

// --- TC and above: see and complete checklists for the trucks they run ---

const STAFF_PERMISSION = 'fleet.trip.complete';

/** A TC sees the trucks they run (permanent or handed over); managers see the company. */
async function coordinatorVehicleIds(req) {
  if (String(req.user.role || '').toUpperCase() !== 'TRANSPORT_COORDINATOR') return null;
  const employee = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null, isActive: true }, select: { id: true, companyId: true } });
  if (!employee) throw ApiError.forbidden('Transport Coordinator employee record is not linked to this login');
  const [permanent, incoming] = await Promise.all([
    prisma.vehicle.findMany({ where: { companyId: employee.companyId, assignedCoordinatorId: employee.id, deletedAt: null }, select: { id: true } }),
    activeTemporaryAssignmentsForCoordinator({ companyId: employee.companyId, coordinatorId: employee.id }),
  ]);
  return { employee, ids: [...new Set([...permanent.map((x) => x.id), ...incoming.map((x) => x.vehicleId)])] };
}

async function loadForStaff(req) {
  const scope = await fleetPermissionScopeWhere(req.user, STAFF_PERMISSION, req.actingCompanyId);
  const inspection = await prisma.postTripInspection.findFirst({ where: { id: req.params.id, ...scope }, include: { items: true } });
  if (!inspection) throw ApiError.notFound('Post-trip inspection not found');
  const tc = await coordinatorVehicleIds(req);
  if (tc) {
    const allowed = await canCoordinatorOperateVehicle({ companyId: inspection.companyId, vehicleId: inspection.vehicleId, coordinatorId: tc.employee.id });
    if (!allowed) throw ApiError.forbidden('This truck is not under you');
  }
  return inspection;
}

// GET /fleet/post-trip-inspections?status=PENDING|SUBMITTED
export const listForStaff = asyncHandler(async (req, res) => {
  const status = ['PENDING', 'SUBMITTED'].includes(String(req.query.status || '').toUpperCase()) ? String(req.query.status).toUpperCase() : 'PENDING';
  const scope = await fleetPermissionScopeWhere(req.user, STAFF_PERMISSION, req.actingCompanyId);
  const tc = await coordinatorVehicleIds(req);
  if (tc && !tc.ids.length) return res.json({ success: true, data: [] });
  const rows = await prisma.postTripInspection.findMany({
    where: { ...scope, status, ...(tc ? { vehicleId: { in: tc.ids } } : {}) },
    orderBy: status === 'PENDING' ? { createdAt: 'asc' } : { submittedAt: 'desc' },
    take: 200,
  });
  res.json({ success: true, data: await withContext(rows) });
});

// GET /fleet/post-trip-inspections/:id
export const getForStaff = asyncHandler(async (req, res) => {
  const [row] = await withContext([await loadForStaff(req)]);
  res.json({ success: true, data: row });
});

// POST /fleet/post-trip-inspections/:id/submit — TC and above fill it in for the driver.
export const submitForStaff = asyncHandler(async (req, res) => {
  const inspection = await loadForStaff(req);
  res.json({ success: true, data: await recordInspection(inspection, req.body, req, { onBehalf: true }) });
});

export default { pending, submit, listForStaff, getForStaff, submitForStaff };
