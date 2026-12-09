/*
 * Driver status periods: on leave, suspended, on medical restriction or
 * terminated — from when, until when, and how long is left.
 *
 *   temporary   ON_LEAVE, SUSPENDED, MEDICAL_RESTRICTION: they end. When the
 *               end date passes, the driver is returned to Available on their
 *               own (unless HR set it) and their TC is told.
 *   permanent   TERMINATED, INACTIVE: no end date.
 *   other       LICENCE_EXPIRED ends when a new licence is recorded, not by date.
 */
import prisma from '../../config/prisma.js';
import logger from '../../config/logger.js';
import { notify } from '../notification.service.js';

export const TEMPORARY_STATUSES = ['ON_LEAVE', 'SUSPENDED', 'MEDICAL_RESTRICTION'];
export const PERMANENT_STATUSES = ['TERMINATED', 'INACTIVE'];
const DAY = 864e5;

/** How long a status lasts, for showing: { status, from, until, permanent, daysLeft, overdue }. Exported for the tests. */
export function statusPeriod(row, now = new Date()) {
  if (!row) return null;
  const permanent = PERMANENT_STATUSES.includes(row.newStatus);
  const until = row.effectiveTo ? new Date(row.effectiveTo) : null;
  const daysLeft = until ? Math.ceil((until.getTime() - now.getTime()) / DAY) : null;
  return {
    status: row.newStatus, reason: row.reason || null,
    from: row.effectiveFrom || row.createdAt || null, until: until ? until.toISOString() : null,
    permanent, daysLeft, overdue: daysLeft != null && daysLeft < 0, hrLocked: !!row.hrLocked,
  };
}

/** driverId → the open status period (the newest unresolved one). */
export async function openStatusPeriods(driverIds, now = new Date()) {
  const out = new Map();
  if (!driverIds.length || !prisma.driverStatusHistory?.findMany) return out;
  const rows = await prisma.driverStatusHistory.findMany({
    where: { driverId: { in: driverIds }, resolvedAt: null, newStatus: { in: [...TEMPORARY_STATUSES, ...PERMANENT_STATUSES, 'LICENCE_EXPIRED'] } },
    orderBy: { createdAt: 'desc' },
  }).catch(() => []);
  for (const r of rows) if (!out.has(r.driverId)) out.set(r.driverId, statusPeriod(r, now));
  return out;
}

/**
 * Ends temporary statuses whose end date has passed: the driver is Available
 * again and their TC is told. HR-set ones and drivers on a trip are left alone.
 * Returns how many were ended.
 */
export async function endExpiredStatusPeriods(now = new Date()) {
  const due = await prisma.driverStatusHistory.findMany({
    where: { resolvedAt: null, hrLocked: false, newStatus: { in: TEMPORARY_STATUSES }, effectiveTo: { lt: now } },
    take: 500,
  });
  let ended = 0;
  for (const row of due) {
    // eslint-disable-next-line no-await-in-loop
    const driver = await prisma.driverProfile.findUnique({ where: { id: row.driverId }, select: { id: true, companyId: true, opStatus: true, assignedCoordinatorId: true, operationalName: true, externalName: true, deletedAt: true } });
    if (!driver || driver.deletedAt || driver.opStatus !== row.newStatus) {
      // eslint-disable-next-line no-await-in-loop
      await prisma.driverStatusHistory.update({ where: { id: row.id }, data: { resolvedAt: now } });
      continue;
    }
    // Each write only from the state read above: a period ended by another
    // run (or a driver whose status changed meanwhile) is not reinstated twice.
    // eslint-disable-next-line no-await-in-loop
    const reinstated = await prisma.$transaction(async (tx) => {
      const closed = await tx.driverStatusHistory.updateMany({ where: { id: row.id, resolvedAt: null }, data: { resolvedAt: now } });
      if (closed.count !== 1) return false;
      const freed = await tx.driverProfile.updateMany({ where: { id: row.driverId, opStatus: row.newStatus }, data: { opStatus: 'AVAILABLE' } });
      if (freed.count !== 1) return false; // status changed meanwhile: only closed off, not reset
      await tx.driverStatusHistory.create({ data: {
        companyId: row.companyId, driverId: row.driverId, previousStatus: row.newStatus, newStatus: 'AVAILABLE', actionType: 'REINSTATEMENT',
        reason: `${String(row.newStatus).replace(/_/g, ' ').toLowerCase()} ended on ${new Date(row.effectiveTo).toLocaleDateString('en-GB')}`,
        effectiveFrom: now, resolvedAt: now, createdById: row.createdById,
      } });
      return true;
    });
    if (!reinstated) continue;
    ended += 1;
    const tc = driver.assignedCoordinatorId ? await prisma.employee.findUnique({ where: { id: driver.assignedCoordinatorId }, select: { userId: true } }).catch(() => null) : null;
    if (tc?.userId) {
      notify({ userId: tc.userId, type: 'FLEET', title: 'Driver available again', message: `${driver.operationalName || driver.externalName || 'A driver'} is back: their ${String(row.newStatus).replace(/_/g, ' ').toLowerCase()} ended.`, link: '/fleet/drivers' }).catch(() => {});
    }
  }
  if (ended) logger.info({ ended }, 'Driver status periods ended');
  return ended;
}
