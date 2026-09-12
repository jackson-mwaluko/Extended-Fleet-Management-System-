import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { accessibleCompanyIds, canAccessCompany } from '../../utils/companyScope.js';
import { mttrHours, rollupByVehicle, totalCost, jobDurationHours } from '../../services/workshop/analytics.service.js';
import { dueStatus } from '../../services/workshop/maintenance.service.js';

async function safe(fn, fallback = null) { try { return await fn(); } catch { return fallback; } }

// GET /workshop/analytics — fleet-wide workshop KPIs (§27–28), company-scoped.
export const analytics = asyncHandler(async (req, res) => {
  const ids = await accessibleCompanyIds(req.user);
  const scope = ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const [jobs, byStatusRaw, openCount, monthJobs] = await Promise.all([
    safe(() => prisma.workshopJob.findMany({ where: scope, select: { id: true, vehicleId: true, status: true, totalCost: true, createdAt: true, releasedAt: true, operationalImpact: true, safetyCritical: true }, take: 5000 }), []),
    safe(() => prisma.workshopJob.groupBy({ by: ['status'], where: scope, _count: true }), []),
    safe(() => prisma.workshopJob.count({ where: { ...scope, status: { not: 'RELEASED' } } }), 0),
    safe(() => prisma.workshopJob.findMany({ where: { ...scope, createdAt: { gte: monthStart } }, select: { totalCost: true } }), []),
  ]);

  const perVehicle = rollupByVehicle(jobs, now).sort((a, b) => b.cost - a.cost);
  // Resolve registration numbers for the top vehicles.
  const topIds = perVehicle.slice(0, 8).map((v) => v.vehicleId).filter((x) => x !== 'unknown');
  const vehicles = topIds.length ? await safe(() => prisma.vehicle.findMany({ where: { id: { in: topIds } }, select: { id: true, registrationNumber: true } }), []) : [];
  const regById = Object.fromEntries(vehicles.map((v) => [v.id, v.registrationNumber]));

  // Every truck in scope should show its workshop expense — not just the top
  // spenders — so trucks with zero jobs still appear (at TZS 0), giving a
  // complete cost register rather than a "top N" leaderboard.
  const costByVehicleId = Object.fromEntries(perVehicle.map((v) => [v.vehicleId, v]));
  const fleetVehicles = await safe(() => prisma.vehicle.findMany({ where: scope, select: { id: true, registrationNumber: true, make: true, model: true, status: true }, take: 2000 }), []);
  const vehicleCosts = fleetVehicles
    .map((v) => {
      const roll = costByVehicleId[v.id];
      return {
        vehicleId: v.id, registrationNumber: v.registrationNumber, make: v.make, model: v.model, status: v.status,
        jobs: roll?.jobs || 0, cost: roll?.cost || 0, downtimeDays: roll?.downtimeDays || 0,
      };
    })
    .sort((a, b) => b.cost - a.cost);

  const monthTrend = [];
  for (let i = 5; i >= 0; i -= 1) {
    const start = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const end = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
    const rows = jobs.filter((j) => new Date(j.createdAt) >= start && new Date(j.createdAt) < end);
    monthTrend.push({
      month: start.toLocaleString('en-US', { month: 'short' }),
      jobs: rows.length,
      cost: totalCost(rows),
      safetyCritical: rows.filter((j) => j.safetyCritical).length,
    });
  }
  const impactMap = {};
  for (const j of jobs.filter((x) => x.status !== 'RELEASED')) impactMap[j.operationalImpact || 'MONITOR'] = (impactMap[j.operationalImpact || 'MONITOR'] || 0) + 1;
  const operationalImpact = Object.entries(impactMap).map(([impact, count]) => ({ impact, count }));

  const plans = await safe(() => prisma.maintenancePlan.findMany({ where: { ...scope, isActive: true }, take: 2000 }), []);
  const planVehicleIds = [...new Set(plans.map((x) => x.vehicleId).filter(Boolean))];
  const planVehicles = planVehicleIds.length ? await safe(() => prisma.vehicle.findMany({ where: { id: { in: planVehicleIds } }, select: { id: true, currentOdometer: true } }), []) : [];
  const odo = Object.fromEntries(planVehicles.map((v) => [v.id, v.currentOdometer == null ? null : Number(v.currentOdometer)]));
  const dueRows = plans.map((plan) => dueStatus(plan, { odometer: odo[plan.vehicleId], now }));
  const maintenance = {
    totalPlans: plans.length,
    overdue: dueRows.filter((x) => x.status === 'OVERDUE').length,
    due: dueRows.filter((x) => x.status === 'DUE').length,
    dueSoon: dueRows.filter((x) => x.status === 'DUE_SOON').length,
  };
  res.json({ success: true, data: {
    generatedAt: now.toISOString(),
    kpis: {
      totalJobs: jobs.length,
      openJobs: openCount,
      releasedJobs: jobs.filter((j) => j.releasedAt).length,
      mttrHours: mttrHours(jobs, now),
      totalCost: totalCost(jobs),
      costThisMonth: totalCost(monthJobs),
    },
    byStatus: byStatusRaw.map((s) => ({ status: s.status, count: s._count })),
    operationalImpact,
    monthTrend,
    maintenance,
    alerts: {
      safetyCriticalOpen: jobs.filter((j) => j.safetyCritical && j.status !== 'RELEASED').length,
      waitingParts: jobs.filter((j) => j.status === 'WAITING_FOR_PARTS').length,
      awaitingRelease: jobs.filter((j) => ['COMPLETED','TESTING'].includes(j.status)).length,
      grounded: jobs.filter((j) => j.status !== 'RELEASED' && j.operationalImpact === 'GROUNDED').length,
    },
    topVehiclesByCost: perVehicle.slice(0, 8).map((v) => ({ ...v, registrationNumber: regById[v.vehicleId] || v.vehicleId })),
    vehicleCosts,
  } });
});

// GET /workshop/vehicles/:vehicleId/360 — one vehicle's full workshop picture (§32).
export const vehicle360 = asyncHandler(async (req, res) => {
  const vehicle = await prisma.vehicle.findUnique({ where: { id: req.params.vehicleId }, select: { id: true, registrationNumber: true, status: true, currentOdometer: true, companyId: true } });
  if (!vehicle) throw ApiError.notFound('Vehicle not found');
  if (!(await canAccessCompany(req.user, vehicle.companyId))) throw ApiError.forbidden('No access to this company');
  const now = new Date();

  const [jobs, plans, issues] = await Promise.all([
    safe(() => prisma.workshopJob.findMany({ where: { vehicleId: vehicle.id }, orderBy: { createdAt: 'desc' }, take: 100 }), []),
    safe(() => prisma.maintenancePlan.findMany({ where: { vehicleId: vehicle.id, isActive: true } }), []),
    safe(() => prisma.vehicleIssue.findMany({ where: { vehicleId: vehicle.id }, orderBy: { createdAt: 'desc' }, take: 50 }), []),
  ]);
  const openJobs = jobs.filter((j) => j.status !== 'RELEASED');

  res.json({ success: true, data: {
    vehicle,
    summary: {
      totalJobs: jobs.length,
      openJobs: openJobs.length,
      totalSpend: totalCost(jobs),
      avgDowntimeDays: jobs.length ? Math.round((jobs.reduce((a, j) => a + jobDurationHours(j, now), 0) / jobs.length / 24) * 10) / 10 : null,
    },
    openJobCards: openJobs,
    recentJobs: jobs.slice(0, 20),
    maintenance: plans.map((p) => ({ ...p, due: dueStatus(p, { odometer: vehicle.currentOdometer != null ? Number(vehicle.currentOdometer) : null, now }) })),
    issues,
  } });
});
