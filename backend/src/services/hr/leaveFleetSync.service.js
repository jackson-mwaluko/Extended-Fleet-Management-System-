/*
 * Approved leave → Fleet driver status.
 *
 * While a driver's approved leave runs, Fleet sees them ON_LEAVE, so trip
 * assignment, offers and dispatch refuse them (trip.service, connectedOperations).
 * The status row is raised by HR (source HR, hrLocked): Fleet shows it and
 * cannot lift it; HR ends it by cancelling or recalling the leave, and it ends
 * by itself after the last day of leave.
 *
 * syncDriverLeave() is idempotent — the status row carries hrEventId
 * "leave:<requestId>" (unique per company) — so it is safe to call after every
 * leave decision and again from the hourly scheduler.
 *
 * It never takes a driver off a running trip: leave that starts mid-trip is
 * applied by the first run after the trip ends, and the coordinator is told.
 */
import prisma from '../../config/prisma.js';
import logger from '../../config/logger.js';
import { notify } from '../notification.service.js';
import { moduleEnabledResolver } from '../moduleVisibility.service.js';

const DAY = 86_400_000;
export const leaveEventId = (leaveRequestId) => `leave:${leaveRequestId}`;
const LEAVE_EVENT_PREFIX = 'leave:';

// A stronger restriction already stands (or the driver is gone): leave does not replace it.
const KEEP_STATUSES = new Set(['SUSPENDED', 'MEDICAL_RESTRICTION', 'LICENCE_EXPIRED', 'INACTIVE', 'TERMINATED']);

const fmt = (d) => new Date(d).toLocaleDateString('en-GB');
/** Leave dates are whole days: it ends at the close of endDate. */
export const leaveEndsAt = (endDate) => new Date(new Date(endDate).getTime() + DAY);

async function coordinatorUserId(driver) {
  if (!driver.assignedCoordinatorId) return null;
  const tc = await prisma.employee.findUnique({ where: { id: driver.assignedCoordinatorId }, select: { userId: true } }).catch(() => null);
  return tc?.userId || null;
}

async function tellCoordinator(driver, { title, message, once = false }) {
  const userId = await coordinatorUserId(driver);
  if (!userId) return;
  await notify({
    userId, type: 'FLEET', title, message, link: `/fleet/drivers/${driver.id}`,
    ...(once ? { onceSince: new Date(Date.now() - DAY) } : {}),
  }).catch(() => {});
}

const driverName = (driver, employee) => driver.operationalName
  || [employee?.firstName, employee?.lastName].filter(Boolean).join(' ')
  || driver.driverCode || 'Driver';

/** Put drivers whose approved leave has started ON_LEAVE. */
async function startLeave(now, leaveRequestId) {
  const hr = await moduleEnabledResolver('hr');
  if (!hr.any) return { started: 0, deferred: 0 };

  const leaves = await prisma.leaveRequest.findMany({
    where: {
      status: 'APPROVED', deletedAt: null,
      startDate: { lte: now }, endDate: { gte: new Date(now.getTime() - DAY) },
      ...(leaveRequestId ? { id: leaveRequestId } : {}),
    },
    select: {
      id: true, number: true, companyId: true, employeeId: true, startDate: true, endDate: true,
      leaveType: { select: { name: true } },
      employee: { select: { firstName: true, lastName: true, companyId: true } },
    },
  });
  // Still running (endDate is the last whole day) and in a company that uses HR here.
  const running = leaves.filter((l) => leaveEndsAt(l.endDate) > now && hr.isEnabled(l.companyId || l.employee?.companyId));
  if (!running.length) return { started: 0, deferred: 0 };

  const [drivers, applied] = await Promise.all([
    prisma.driverProfile.findMany({
      where: { employeeId: { in: running.map((l) => l.employeeId) }, deletedAt: null },
      select: { id: true, companyId: true, employeeId: true, opStatus: true, assignedCoordinatorId: true, operationalName: true, driverCode: true },
    }),
    prisma.driverStatusHistory.findMany({
      where: { hrEventId: { in: running.map((l) => leaveEventId(l.id)) } },
      select: { hrEventId: true },
    }),
  ]);
  const driverByEmployee = new Map(drivers.map((d) => [d.employeeId, d]));
  const done = new Set(applied.map((r) => r.hrEventId));

  let started = 0; let deferred = 0;
  for (const leave of running) {
    const driver = driverByEmployee.get(leave.employeeId);
    if (!driver || done.has(leaveEventId(leave.id))) continue;
    if (KEEP_STATUSES.has(driver.opStatus) || driver.opStatus === 'ON_LEAVE') continue;
    const name = driverName(driver, leave.employee);
    const until = fmt(leave.endDate);

    if (driver.opStatus === 'ON_TRIP') {
      deferred += 1;
      // eslint-disable-next-line no-await-in-loop
      await tellCoordinator(driver, {
        once: true,
        title: `${name}'s leave has started — still on a trip`,
        message: `Approved leave ${leave.number} runs until ${until}. They will be set on leave as soon as the trip ends; plan the truck's next driver.`,
      });
      continue;
    }

    try {
      // eslint-disable-next-line no-await-in-loop
      const ok = await prisma.$transaction(async (tx) => {
        // Only from the status read above: a driver dispatched meanwhile is left alone.
        const moved = await tx.driverProfile.updateMany({ where: { id: driver.id, opStatus: driver.opStatus }, data: { opStatus: 'ON_LEAVE' } });
        if (moved.count !== 1) return false;
        await tx.driverStatusHistory.create({ data: {
          companyId: driver.companyId, driverId: driver.id,
          previousStatus: driver.opStatus, newStatus: 'ON_LEAVE', actionType: 'STATUS_CHANGE',
          reason: `Approved leave ${leave.number}${leave.leaveType?.name ? ` (${leave.leaveType.name})` : ''} until ${until}`.slice(0, 500),
          effectiveFrom: new Date(leave.startDate), effectiveTo: leaveEndsAt(leave.endDate),
          createdById: 'hr-system', source: 'HR', hrLocked: true, hrEventId: leaveEventId(leave.id),
        } });
        return true;
      });
      if (!ok) continue;
    } catch (e) {
      if (e?.code === 'P2002') continue; // another run applied it first
      throw e;
    }
    started += 1;
    // eslint-disable-next-line no-await-in-loop
    await tellCoordinator(driver, {
      title: `${name} is on leave until ${until}`,
      message: `Approved leave ${leave.number}. Fleet will not assign them until it ends.`,
    });
  }
  return { started, deferred };
}

/** End leave statuses whose leave finished, was cancelled or was recalled. */
async function endLeave(now, leaveRequestId) {
  const open = await prisma.driverStatusHistory.findMany({
    where: {
      resolvedAt: null, source: 'HR', newStatus: 'ON_LEAVE',
      hrEventId: leaveRequestId ? leaveEventId(leaveRequestId) : { startsWith: LEAVE_EVENT_PREFIX },
    },
    select: { id: true, companyId: true, driverId: true, hrEventId: true },
  });
  if (!open.length) return { ended: 0 };

  const leaveIds = open.map((r) => r.hrEventId.slice(LEAVE_EVENT_PREFIX.length));
  const leaves = await prisma.leaveRequest.findMany({ where: { id: { in: leaveIds } }, select: { id: true, number: true, status: true, endDate: true } });
  const leaveById = new Map(leaves.map((l) => [l.id, l]));

  let ended = 0;
  for (const row of open) {
    const leave = leaveById.get(row.hrEventId.slice(LEAVE_EVENT_PREFIX.length));
    const over = !leave || leave.status !== 'APPROVED' || leaveEndsAt(leave.endDate) <= now;
    if (!over) continue;
    const why = !leave ? 'leave record removed'
      : leave.status === 'RECALLED' ? `recalled from leave ${leave.number}`
        : leave.status === 'CANCELLED' ? `leave ${leave.number} cancelled`
          : `leave ${leave.number} ended on ${fmt(leave.endDate)}`;

    // eslint-disable-next-line no-await-in-loop
    const reinstated = await prisma.$transaction(async (tx) => {
      const closed = await tx.driverStatusHistory.updateMany({ where: { id: row.id, resolvedAt: null }, data: { resolvedAt: now, effectiveTo: now } });
      if (closed.count !== 1) return null;
      // Back to work only if still on leave — any other change made meanwhile stands.
      const freed = await tx.driverProfile.updateMany({ where: { id: row.driverId, opStatus: 'ON_LEAVE' }, data: { opStatus: 'AVAILABLE' } });
      if (freed.count !== 1) return null;
      await tx.driverStatusHistory.create({ data: {
        companyId: row.companyId, driverId: row.driverId, previousStatus: 'ON_LEAVE', newStatus: 'AVAILABLE',
        actionType: 'REINSTATEMENT', reason: `Back from leave: ${why}`.slice(0, 500),
        effectiveFrom: now, resolvedAt: now, createdById: 'hr-system', source: 'HR',
      } });
      return tx.driverProfile.findUnique({ where: { id: row.driverId }, select: { id: true, assignedCoordinatorId: true, operationalName: true, driverCode: true } });
    });
    if (!reinstated) continue;
    ended += 1;
    // eslint-disable-next-line no-await-in-loop
    await tellCoordinator(reinstated, {
      title: `${driverName(reinstated)} is available again`,
      message: `Back from leave (${why}). They can be assigned again.`,
    });
  }
  return { ended };
}

/**
 * Bring Fleet in line with approved leave. Pass leaveRequestId to sync one
 * request straight after a decision; omit it for the scheduled sweep.
 */
export async function syncDriverLeave({ now = new Date(), leaveRequestId = null } = {}) {
  const ended = await endLeave(now, leaveRequestId);
  const started = await startLeave(now, leaveRequestId);
  return { ...started, ...ended };
}

/** Fire-and-forget form for controllers: a Fleet hiccup never fails a leave decision. */
export function syncDriverLeaveSoon(leaveRequestId) {
  return syncDriverLeave({ leaveRequestId }).catch((err) => {
    logger.error({ err: err.message, leaveRequestId }, 'leave → Fleet driver status sync failed (the hourly sweep will retry)');
    return null;
  });
}

export default { syncDriverLeave, syncDriverLeaveSoon, leaveEventId, leaveEndsAt };
