/*
 * HR employment status → Fleet driver status.
 *
 * Every module reads a driver's availability from DriverProfile.opStatus:
 * Fleet dispatch and trips, Compliance, SHEQ dispatch holds, cargo, search and
 * the mobile app. So when HR suspends a driver, or the driver leaves the
 * company, writing it there is what makes every module see it.
 *
 *   Employee SUSPENDED                         → driver SUSPENDED
 *   Employee RESIGNED/TERMINATED/RETIRED/DECEASED → driver TERMINATED (truck released, profile inactive)
 *   Employee back to ACTIVE/PROBATION/…          → driver AVAILABLE again
 *
 * The status row is HR's (source HR, hrLocked): Fleet shows it and cannot lift
 * it. A suspension applies at once, even mid-trip (it is an HR decision); the
 * coordinator is told so they can arrange the hand-over. Trip events never put
 * a restricted driver back to AVAILABLE (see trip.service).
 *
 * syncEmployeeDriverStatus() is idempotent, so it runs after every HR status
 * change and again from the hourly sweep.
 */
import prisma from '../../config/prisma.js';
import logger from '../../config/logger.js';
import { notify } from '../notification.service.js';

export const EMPLOYEE_EVENT_PREFIX = 'employee:';
const EXIT_STATUSES = new Set(['RESIGNED', 'TERMINATED', 'RETIRED', 'DECEASED']);

/** The Fleet status an HR employment status imposes, or null when it imposes none. */
export function driverStatusForEmployee(employeeStatus) {
  if (employeeStatus === 'SUSPENDED') return 'SUSPENDED';
  if (EXIT_STATUSES.has(employeeStatus)) return 'TERMINATED';
  return null;
}

const LABEL = { SUSPENDED: 'suspended', TERMINATED: 'off-boarded' };
const nameOf = (driver, emp) => driver.operationalName || [emp?.firstName, emp?.lastName].filter(Boolean).join(' ') || driver.driverCode || 'Driver';

async function tell(userId, title, message, link) {
  if (!userId) return;
  await notify({ userId, type: 'FLEET', title, message, link }).catch(() => {});
}

async function coordinatorUserId(driver) {
  if (!driver.assignedCoordinatorId) return null;
  const tc = await prisma.employee.findUnique({ where: { id: driver.assignedCoordinatorId }, select: { userId: true } }).catch(() => null);
  return tc?.userId || null;
}

/**
 * Bring one employee's Fleet driver status in line with their HR status.
 * Returns what it did: 'restricted', 'reinstated' or null (nothing to do).
 */
export async function syncEmployeeDriverStatus(employeeId, { reason = null, userId = null, now = new Date() } = {}) {
  const emp = await prisma.employee.findUnique({ where: { id: employeeId }, select: { id: true, status: true, firstName: true, lastName: true, userId: true } });
  if (!emp) return null;
  const driver = await prisma.driverProfile.findFirst({
    where: { employeeId, deletedAt: null },
    select: { id: true, companyId: true, opStatus: true, assignedVehicleId: true, assignedCoordinatorId: true, operationalName: true, driverCode: true },
  });
  if (!driver) return null;

  const target = driverStatusForEmployee(emp.status);
  const openHr = await prisma.driverStatusHistory.findMany({
    where: { driverId: driver.id, resolvedAt: null, source: 'HR', hrEventId: { startsWith: EMPLOYEE_EVENT_PREFIX } },
    select: { id: true, newStatus: true },
  });
  const name = nameOf(driver, emp);

  if (target) {
    if (driver.opStatus === target && openHr.some((r) => r.newStatus === target)) return null;
    const releaseTruck = target === 'TERMINATED' ? driver.assignedVehicleId : null;
    const why = (reason || `HR set the employee to ${emp.status.toLowerCase().replace(/_/g, ' ')}`).slice(0, 500);
    await prisma.$transaction(async (tx) => {
      // HR's decision replaces whatever was open (a Fleet restriction, leave …).
      await tx.driverStatusHistory.updateMany({ where: { driverId: driver.id, resolvedAt: null }, data: { resolvedAt: now, effectiveTo: now } });
      await tx.driverStatusHistory.create({ data: {
        companyId: driver.companyId, driverId: driver.id, previousStatus: driver.opStatus, newStatus: target,
        actionType: 'STATUS_CHANGE', reason: why, effectiveFrom: now, createdById: userId || 'hr-system',
        source: 'HR', hrLocked: true, hrEventId: `${EMPLOYEE_EVENT_PREFIX}${emp.id}:${now.getTime()}`,
      } });
      await tx.driverProfile.update({
        where: { id: driver.id },
        data: { opStatus: target, ...(target === 'TERMINATED' ? { isActive: false, assignedVehicleId: null } : {}) },
      });
      if (releaseTruck) {
        await tx.vehicleDriverAssignment.updateMany({ where: { driverId: driver.id, unassignedAt: null }, data: { unassignedAt: now, endReason: 'Driver off-boarded by HR' } });
        await tx.vehicle.updateMany({ where: { id: releaseTruck, assignedDriverId: driver.id }, data: { assignedDriverId: null } });
      }
    });
    const onTrip = driver.opStatus === 'ON_TRIP';
    await tell(emp.userId, `HR has ${LABEL[target]} you as a driver`, why, '/fleet/driver');
    await tell(
      await coordinatorUserId(driver),
      `${name} has been ${LABEL[target]} by HR${onTrip ? ' while on a trip' : ''}`,
      `${why}. Fleet will not assign them${onTrip ? '; arrange the hand-over of the running trip' : ''}${releaseTruck ? '. Their truck is now free' : ''}.`,
      `/fleet/drivers/${driver.id}`,
    );
    logger.info({ driverId: driver.id, status: target }, 'HR employee status applied to Fleet driver');
    return 'restricted';
  }

  // No HR restriction any more: lift the one HR put on (anything else stands).
  if (!openHr.length) return null;
  const reinstated = await prisma.$transaction(async (tx) => {
    await tx.driverStatusHistory.updateMany({ where: { id: { in: openHr.map((r) => r.id) }, resolvedAt: null }, data: { resolvedAt: now, effectiveTo: now } });
    const freed = await tx.driverProfile.updateMany({
      where: { id: driver.id, opStatus: { in: openHr.map((r) => r.newStatus) } },
      data: { opStatus: 'AVAILABLE', isActive: true },
    });
    if (freed.count !== 1) return false;
    await tx.driverStatusHistory.create({ data: {
      companyId: driver.companyId, driverId: driver.id, previousStatus: driver.opStatus, newStatus: 'AVAILABLE',
      actionType: 'REINSTATEMENT', reason: (reason || `HR reinstated the employee (${emp.status.toLowerCase()})`).slice(0, 500),
      effectiveFrom: now, resolvedAt: now, createdById: userId || 'hr-system', source: 'HR',
    } });
    return true;
  });
  if (!reinstated) return null;
  await tell(emp.userId, 'HR has reinstated you as a driver', 'You can be assigned to trips again.', '/fleet/driver');
  await tell(await coordinatorUserId(driver), `${name} is available again`, 'HR reinstated them. They can be assigned again.', `/fleet/drivers/${driver.id}`);
  return 'reinstated';
}

/** Fire-and-forget form for controllers: a Fleet hiccup never fails an HR change. */
export function syncEmployeeDriverStatusSoon(employeeId, opts) {
  return syncEmployeeDriverStatus(employeeId, opts).catch((err) => {
    logger.error({ err: err.message, employeeId }, 'HR → Fleet driver status sync failed (the hourly sweep will retry)');
    return null;
  });
}

/**
 * Hourly sweep: drivers whose HR status imposes a restriction Fleet does not
 * show yet, and drivers still held by an HR restriction HR has lifted.
 */
export async function syncAllEmployeeDriverStatuses({ now = new Date() } = {}) {
  // DriverProfile carries employeeId without a relation, so match by id lists.
  const RESTRICTING = ['SUSPENDED', ...EXIT_STATUSES];
  const [restrictedEmps, held] = await Promise.all([
    prisma.employee.findMany({ where: { status: { in: RESTRICTING } }, select: { id: true, status: true } }),
    prisma.driverStatusHistory.findMany({
      where: { resolvedAt: null, source: 'HR', hrEventId: { startsWith: EMPLOYEE_EVENT_PREFIX } },
      select: { driverId: true },
    }),
  ]);
  const ids = new Set();
  if (restrictedEmps.length) {
    const statusOf = new Map(restrictedEmps.map((e) => [e.id, e.status]));
    const drivers = await prisma.driverProfile.findMany({ where: { deletedAt: null, employeeId: { in: [...statusOf.keys()] } }, select: { employeeId: true, opStatus: true } });
    for (const d of drivers) if (d.opStatus !== driverStatusForEmployee(statusOf.get(d.employeeId))) ids.add(d.employeeId);
  }
  if (held.length) {
    const drivers = await prisma.driverProfile.findMany({ where: { id: { in: held.map((h) => h.driverId) } }, select: { employeeId: true } });
    const empIds = drivers.map((d) => d.employeeId).filter(Boolean);
    const lifted = empIds.length ? await prisma.employee.findMany({ where: { id: { in: empIds }, status: { notIn: RESTRICTING } }, select: { id: true } }) : [];
    for (const e of lifted) ids.add(e.id);
  }
  let restrictedCount = 0; let reinstatedCount = 0;
  for (const id of ids) {
    // eslint-disable-next-line no-await-in-loop
    const r = await syncEmployeeDriverStatusSoon(id, { now });
    if (r === 'restricted') restrictedCount += 1;
    if (r === 'reinstated') reinstatedCount += 1;
  }
  return { restricted: restrictedCount, reinstated: reinstatedCount };
}

export default { syncEmployeeDriverStatus, syncEmployeeDriverStatusSoon, syncAllEmployeeDriverStatuses, driverStatusForEmployee };
