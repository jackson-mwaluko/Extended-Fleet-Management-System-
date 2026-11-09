/**
 * Calculate payable days for a driver from VehicleDriverAssignment records
 * and push the segments to the Django HR system for payroll inclusion.
 *
 * Usage:
 *   await pushDriverPayableDays(driverProfileId, '2025-11');
 *
 * This is called automatically:
 *   1. When an assignment period ends (driver unassigned from a truck)
 *   2. On-demand via the HR payroll push endpoint
 */
import prisma from '../config/prisma.js';
import { pushWorkDays } from './hrClient.js';
import logger from '../config/logger.js';

/** Push payable days for all drivers who had activity in the given period. */
export async function pushAllDriversForPeriod(period, companyId) {
  const [year, month] = period.split('-').map(Number);
  const periodStart = new Date(year, month - 1, 1);
  const periodEnd = new Date(year, month, 0, 23, 59, 59, 999);

  // Find driver IDs with assignment activity in the period
  const activeAssignments = await prisma.vehicleDriverAssignment.findMany({
    where: {
      companyId,
      assignedAt: { lte: periodEnd },
      OR: [{ unassignedAt: null }, { unassignedAt: { gte: periodStart } }],
    },
    select: { driverId: true },
    distinct: ['driverId'],
  });
  const driverIds = activeAssignments.map((a) => a.driverId);

  const drivers = await prisma.driverProfile.findMany({
    where: { id: { in: driverIds }, deletedAt: null, hrEmployeeCode: { not: null } },
    select: { id: true },
  });

  const results = await Promise.allSettled(
    drivers.map((d) => pushDriverPayableDays(d.id, period)),
  );

  const ok = results.filter((r) => r.status === 'fulfilled' && r.value?.days > 0).length;
  logger.info({ period, companyId, total: drivers.length, pushed: ok }, 'pushAllDriversForPeriod complete');
  return { total: drivers.length, pushed: ok };
}

/** Calculate payable days for one driver in a period and push to Django. */
export async function pushDriverPayableDays(driverProfileId, period) {
  const [year, month] = period.split('-').map(Number);
  const periodStart = new Date(year, month - 1, 1);
  const periodEnd = new Date(year, month, 0, 23, 59, 59, 999);

  const profile = await prisma.driverProfile.findUnique({
    where: { id: driverProfileId },
  });

  if (!profile?.hrEmployeeCode) {
    logger.debug({ driverProfileId }, 'pushDriverPayableDays: no hrEmployeeCode — skipped');
    return null;
  }

  const assignments = await prisma.vehicleDriverAssignment.findMany({
    where: {
      driverId: driverProfileId,
      assignedAt: { lte: periodEnd },
      OR: [{ unassignedAt: null }, { unassignedAt: { gte: periodStart } }],
    },
    include: { vehicle: { select: { registrationNumber: true } } },
    orderBy: { assignedAt: 'asc' },
  });

  if (!assignments.length) {
    return { days: 0, segments: [] };
  }

  const segments = assignments.map((a) => {
    const start = a.assignedAt < periodStart ? periodStart : a.assignedAt;
    const end = !a.unassignedAt || a.unassignedAt > periodEnd ? periodEnd : a.unassignedAt;
    // Count inclusive days (day 1 = start date, day N = end date)
    const msPerDay = 86400000;
    const days = Math.max(1, Math.round((end - start) / msPerDay) + 1);
    return {
      vehicle_reg: a.vehicle?.registrationNumber ?? 'Unknown',
      from_date: start.toISOString().slice(0, 10),
      to_date: end.toISOString().slice(0, 10),
      days,
      assignment_id: a.id,
    };
  });

  const totalDays = segments.reduce((s, seg) => s + seg.days, 0);

  try {
    const result = await pushWorkDays(profile.hrEmployeeCode, { period, total_days: totalDays, segments });
    logger.info({ driverProfileId, period, totalDays, tripsCreated: result?.trips_created }, 'Pushed payable days to HR');
    return { days: totalDays, segments, hrResult: result };
  } catch (err) {
    logger.error({ driverProfileId, period, err: err.message }, 'pushDriverPayableDays: HR push failed');
    throw err;
  }
}
