import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessFleetCompany } from '../../utils/fleetAccess.js';

const n = (v) => Number(v || 0);

export async function buildMaintenanceHistory(vehicleId, user) {
  const vehicle = await prisma.vehicle.findUnique({ where: { id: vehicleId }, include: { qr: { select: { token: true, scanCount: true } } } });
  if (!vehicle || vehicle.deletedAt) throw ApiError.notFound('Vehicle not found');
  if (!(await canAccessFleetCompany(user, vehicle.companyId))) throw ApiError.forbidden('No fleet access to this company');
  const vehicleTrips = await prisma.trip.findMany({ where: { vehicleId, companyId: vehicle.companyId, deletedAt: null }, select: { id: true } });
  const tripIds = vehicleTrips.map((t) => t.id);
  const [jobs, issues, plans, inspections, updates, fuel] = await Promise.all([
    prisma.workshopJob.findMany({ where: { vehicleId }, include: { parts: true, issue: true }, orderBy: { createdAt: 'desc' } }),
    prisma.vehicleIssue.findMany({ where: { vehicleId }, orderBy: { createdAt: 'desc' } }),
    prisma.maintenancePlan.findMany({ where: { vehicleId, companyId: vehicle.companyId }, orderBy: [{ isActive: 'desc' }, { taskName: 'asc' }] }),
    prisma.safetyInspection.findMany({ where: { vehicleId }, include: { results: true }, orderBy: { createdAt: 'desc' }, take: 100 }),
    tripIds.length ? prisma.tripDailyUpdate.findMany({ where: { tripId: { in: tripIds }, OR: [{ breakdownStatus: true }, { status: 'BREAKDOWN' }, { checkPassed: false }] }, orderBy: { updateDate: 'desc' }, take: 100 }) : [],
    prisma.fuelTransaction.findMany({ where: { vehicleId }, orderBy: { filledAt: 'desc' }, take: 100 }),
  ]);
  const completedJobs = jobs.filter((j) => ['COMPLETED', 'RELEASED'].includes(j.status));
  const openJobs = jobs.filter((j) => !['COMPLETED', 'RELEASED', 'CANCELLED'].includes(j.status));
  const totalCost = jobs.reduce((sum, j) => sum + n(j.totalCost), 0);
  const downtimeHours = jobs.reduce((sum, j) => sum + n(j.downtimeHours), 0);
  const now = new Date();
  const duePlans = plans.filter((p) => {
    const dueDate = p.intervalDays && p.lastServiceDate ? new Date(new Date(p.lastServiceDate).getTime() + p.intervalDays * 864e5) : null;
    const dueKm = p.intervalKm && p.lastServiceKm != null ? n(p.lastServiceKm) + p.intervalKm : null;
    return (dueDate && dueDate <= now) || (dueKm != null && n(vehicle.currentOdometer) >= dueKm);
  });
  const timeline = [
    ...jobs.map((j) => ({ id: `job-${j.id}`, type: 'WORKSHOP_JOB', at: j.updatedAt, title: `${j.jobNumber} · ${j.description || 'Workshop job'}`, status: j.status, cost: n(j.totalCost), detail: j.diagnosis || j.issue?.title || null })),
    ...issues.map((i) => ({ id: `issue-${i.id}`, type: 'VEHICLE_ISSUE', at: i.createdAt, title: i.title, status: i.status, detail: i.description, severity: i.severity })),
    ...inspections.filter((i) => i.status !== 'PASSED').map((i) => ({ id: `inspection-${i.id}`, type: 'SAFETY_INSPECTION', at: i.createdAt, title: `Safety inspection ${i.status}`, status: i.status, detail: `${i.criticalFailures || 0} critical failure(s)` })),
    ...updates.map((u) => ({ id: `update-${u.id}`, type: 'DRIVER_REPORT', at: u.updateDate, title: u.breakdownStatus || u.status === 'BREAKDOWN' ? 'Driver reported breakdown' : 'Driver reported failed truck check', status: u.status, detail: u.checkNotes || u.remarks || u.delayReason || u.truckCondition })),
  ].sort((a, b) => new Date(b.at) - new Date(a.at));
  return {
    vehicle,
    summary: {
      totalJobs: jobs.length,
      completedJobs: completedJobs.length,
      openJobs: openJobs.length,
      totalCost,
      currency: jobs.find((j) => j.currency)?.currency || 'TZS',
      downtimeHours,
      dueMaintenancePlans: duePlans.length,
      issuesReported: issues.length,
      failedOrBlockedInspections: inspections.filter((i) => i.status === 'BLOCKED').length,
      fuelTransactions: fuel.length,
    },
    jobs, issues, plans, duePlans, inspections, driverReports: updates, fuel, timeline,
  };
}

export const getMaintenanceHistory = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await buildMaintenanceHistory(req.params.id, req.user) });
});
