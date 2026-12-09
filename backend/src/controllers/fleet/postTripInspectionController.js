import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { notify } from '../../services/notification.service.js';
import { fleetPermissionScopeWhere } from '../../utils/fleetAccess.js';
import { activeTemporaryAssignmentsForCoordinator, canCoordinatorOperateVehicle } from '../../services/fleet/responsibility.service.js';
import { resolveChecklist, isReading } from '../../services/fleet/checklistTemplate.service.js';
import { readValue, startOdometer, postTripLogbook } from '../../services/fleet/postTripLogbook.service.js';

/*
 * What counts as a complete checklist is no longer written here. SHEQ owns the
 * list (checklistTemplate.service.js); a company that has not made one of
 * their own gets the same built-in 21 items this file used to hardcode, so
 * nothing changed for drivers when the list became editable.
 */

async function currentDriver(userId) {
  const employee = await prisma.employee.findFirst({ where: { userId, deletedAt: null, isActive: true }, select: { id: true, companyId: true } });
  if (!employee) throw ApiError.notFound('Your employee profile is not linked to this login');
  const driver = await prisma.driverProfile.findFirst({ where: { employeeId: employee.id, deletedAt: null, isActive: true } });
  if (!driver) throw ApiError.notFound('Your driver profile has not been created by HR/Fleet');
  return { employee, driver };
}

// Trip, truck and driver details shown next to each checklist.
export async function withContext(inspections) {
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
 * Drivers and TCs submit condition reports. SHEQ reviews every report before
 * the truck can return to Fleet availability.
 */
export async function recordInspection(inspection, body, req, { onBehalf = false } = {}) {
  const items = Array.isArray(body?.items) ? body.items : [];
  if (inspection.status !== 'PENDING') throw ApiError.badRequest('This post-trip inspection has already been submitted');

  // The checklist as SHEQ currently defines it for this company.
  const checklist = await resolveChecklist(inspection.companyId, 'POST_TRIP');
  const expected = new Map(checklist.items.map((item) => [item.code, item]));
  const criticalCodes = new Set(checklist.items.filter((item) => item.critical).map((item) => item.code));
  const trip = await prisma.trip.findUnique({ where: { id: inspection.tripId } });
  const vehicle = await prisma.vehicle.findUnique({ where: { id: inspection.vehicleId } });
  if (!trip || !vehicle) throw ApiError.badRequest('Trip or truck linked to this inspection is no longer available');

  const normalized = items.map((raw, index) => {
    const readingCode = String(raw.itemCode || `ITEM_${index + 1}`).trim().toUpperCase();
    const asked = expected.get(readingCode);
    // A reading (odometer, fuel, oil…) is a number, not a 1-5 rating.
    if (asked && isReading(asked)) {
      let value;
      try { value = readValue(raw.value, asked.answerType, asked.label); } catch (e) { throw ApiError.badRequest(e.message); }
      return {
        section: String(raw.section || asked.section || 'Readings').slice(0, 80),
        itemCode: readingCode.slice(0, 80),
        label: String(asked.label).slice(0, 160),
        answerType: asked.answerType,
        value,
        rating: null,
        works: null,
        notes: raw.notes ? String(raw.notes).slice(0, 1000) : null,
        maintenanceRequired: false,
        critical: false,
      };
    }
    const rating = Number(raw.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw ApiError.badRequest(`Checklist row ${index + 1}: rating must be between 1 and 5`);
    const itemCode = String(raw.itemCode || `ITEM_${index + 1}`).trim().toUpperCase();
    if (typeof raw.works !== 'boolean') throw ApiError.badRequest(`Checklist row ${index + 1}: confirm whether the item works`);
    const works = raw.works;
    const maintenanceRequired = rating <= 2 || works === false;
    const defined = expected.get(itemCode);
    // A note can be made mandatory per item, so "it is broken" cannot be filed
    // without saying how.
    if (defined?.requiresNote && maintenanceRequired && !String(raw.notes || '').trim()) {
      throw ApiError.badRequest(`${defined.label}: add a note explaining the problem before submitting`);
    }
    const critical = rating === 1 || (criticalCodes.has(itemCode) && maintenanceRequired);
    return {
      section: String(raw.section || 'GENERAL').slice(0, 80),
      itemCode: itemCode.slice(0, 80),
      label: String(raw.label || raw.itemCode || `Item ${index + 1}`).slice(0, 160),
      answerType: 'RATING',
      value: null,
      rating,
      works,
      notes: raw.notes ? String(raw.notes).slice(0, 1000) : null,
      maintenanceRequired,
      critical,
    };
  });

  /*
   * Every question on the active checklist must be answered. Naming the
   * missing ones matters more now that the list can change under a driver who
   * loaded the form before an edit: "add Spare Tyre" is actionable, "the
   * checklist is incomplete" is not.
   */
  const submittedCodes = new Set(normalized.map((item) => item.itemCode));
  // Readings are left out: a phone on an older app does not know about them,
  // and a checklist must not be refused for that. The forms ask for them.
  const missing = checklist.items.filter((item) => !isReading(item) && !submittedCodes.has(item.code));
  if (missing.length) {
    throw ApiError.badRequest(missing.length === checklist.items.length
      ? 'Complete every truck condition checklist item before submitting'
      : `The checklist is missing: ${missing.slice(0, 5).map((item) => item.label).join(', ')}${missing.length > 5 ? ` and ${missing.length - 5} more` : ''}. Reload the checklist if SHEQ has just changed it.`);
  }

  const failures = normalized.filter((x) => x.maintenanceRequired);
  const critical = failures.some((x) => x.critical);
  const rated = normalized.filter((x) => x.answerType === 'RATING');
  const overallRating = rated.length ? Math.round(rated.reduce((sum, x) => sum + x.rating, 0) / rated.length) : null;

  // The trip's logbook entries, from the readings and findings above.
  const [closeout, lastLog, firstUpdate] = await Promise.all([
    prisma.tripCompliance.findUnique({ where: { tripId: trip.id }, select: { id: true, startOdometer: true } }).catch(() => null),
    prisma.vehicleLogbookEntry.findFirst({
      where: { vehicleId: vehicle.id, endOdometer: { not: null }, NOT: { tripId: trip.id } },
      orderBy: { entryDate: 'desc' }, select: { endOdometer: true },
    }).catch(() => null),
    prisma.tripDailyUpdate.findFirst({ where: { tripId: trip.id, odometer: { not: null } }, orderBy: { updateDate: 'asc' }, select: { odometer: true } }).catch(() => null),
  ]);
  const start = startOdometer({ closeoutStart: closeout?.startOdometer, lastLogbook: lastLog?.endOdometer, firstDailyUpdate: firstUpdate?.odometer });
  const endReading = normalized.find((x) => x.answerType === 'ODOMETER' && x.value != null)?.value;
  if (endReading != null && start != null && endReading < start) {
    throw ApiError.badRequest(`Odometer ${endReading.toLocaleString()} km is below where this truck's last reading left it (${start.toLocaleString()} km). Check the number on the clock.`);
  }
  const logbook = postTripLogbook({ items: normalized, inspection, start, submittedBy: req.user.id });
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.postTripInspection.updateMany({ where: { id: inspection.id, status: 'PENDING' }, data: { status: 'SUBMITTED', overallRating, notes: body?.notes ? String(body.notes).slice(0, 2000) : null, submittedById: req.user.id, submittedAt: new Date() } });
    if (claimed.count !== 1) throw ApiError.conflict('This post-trip checklist has already been submitted');
    await tx.postTripInspectionItem.deleteMany({ where: { inspectionId: inspection.id } });
    await tx.postTripInspectionItem.createMany({ data: normalized.map((x) => ({ ...x, inspectionId: inspection.id })) });
    const odo = logbook.odometer.end;
    // Lock the truck and compare against its odometer as it is now, so the
    // reading only moves forward even if another one landed meanwhile.
    await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${inspection.vehicleId} FOR UPDATE`;
    const truckNow = await tx.vehicle.findUnique({ where: { id: inspection.vehicleId }, select: { currentOdometer: true } });
    await tx.vehicle.update({
      where: { id: inspection.vehicleId },
      data: { status: 'INSPECTION_PENDING', ...(odo != null && (truckNow?.currentOdometer == null || odo > Number(truckNow.currentOdometer)) ? { currentOdometer: odo } : {}) },
    });
    // Written once per checklist: a resubmission after a reopen replaces them.
    await tx.vehicleLogbookEntry.deleteMany({ where: { postTripInspectionId: inspection.id } });
    if (logbook.entries.length) await tx.vehicleLogbookEntry.createMany({ data: logbook.entries });
    // The close-out's odometer and distance, which nothing filled before.
    if (closeout && odo != null) {
      await tx.tripCompliance.update({
        where: { id: closeout.id },
        data: { endOdometer: odo, ...(closeout.startOdometer == null && logbook.odometer.start != null ? { startOdometer: logbook.odometer.start } : {}), ...(logbook.odometer.distance != null ? { distanceKm: logbook.odometer.distance } : {}) },
      });
    }
  });

  const sheqUsers = await prisma.user.findMany({
    where: { isActive: true, role: { in: ['SHEQ_MANAGER', 'SHEQ_OFFICER', 'SUPER_ADMIN'] }, OR: [{ companyId: inspection.companyId }, { companies: { some: { id: inspection.companyId } } }, { allCompanies: true }] },
    select: { id: true },
  }).catch(() => []);
  await Promise.all(sheqUsers.map((user) => notify({
    userId: user.id, type: 'SHEQ', severity: critical ? 'CRITICAL' : 'ACTION_REQUIRED', requiresAcknowledgement: critical,
    title: `${critical ? 'Critical ' : ''}post-trip truck review required · ${vehicle.registrationNumber}`,
    message: `${trip.number} has a submitted condition checklist${failures.length ? ` with ${failures.length} reported finding(s)` : ' with no driver-reported findings'}. Review and clear it to Fleet or send it to Workshop.`,
    link: '/sheq/post-trip-reviews', groupKey: `sheq:post-trip:${inspection.id}`,
  }).catch(() => null)));

  await logActivity({
    userId: req.user.id,
    action: onBehalf ? 'SUBMIT_POST_TRIP_INSPECTION_ON_BEHALF' : 'SUBMIT_POST_TRIP_INSPECTION',
    entity: 'PostTripInspection',
    entityId: inspection.id,
    metadata: { tripId: trip.id, vehicleId: vehicle.id, overallRating, maintenanceFindings: failures.length, critical, routedToSheq: true, onBehalf, logbookEntries: logbook.entries.length, odometer: logbook.odometer },
    ipAddress: req.ip,
  });
  // Fuel module: the post-trip fuel reading is the trip's end tank level; recheck the trip.
  import('../../services/fuel/loss.service.js').then((m) => m.checkTripFuelLater(inspection.tripId)).catch(() => {});
  return { inspectionId: inspection.id, overallRating, maintenanceRequired: failures.length > 0, critical, findings: failures, vehicleStatus: 'INSPECTION_PENDING', awaitingSheqReview: true, logbook: { entries: logbook.entries.length, ...logbook.odometer } };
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
