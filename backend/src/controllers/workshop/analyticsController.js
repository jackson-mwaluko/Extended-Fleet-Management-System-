import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { accessibleCompanyIds, canAccessCompany } from '../../utils/companyScope.js';
import { mttrHours, rollupByVehicle, totalCost, jobDurationHours } from '../../services/workshop/analytics.service.js';
import { dueStatus } from '../../services/workshop/maintenance.service.js';

async function safe(fn, fallback = null) { try { return await fn(); } catch { return fallback; } }

export const BAY_SETTING = 'workshop.bayCapacity';
const WEEK = 7 * 864e5;
const OUT_OF_SERVICE = new Set(['OUT_OF_SERVICE', 'SUSPENDED', 'ACCIDENT', 'BREAKDOWN']);

/** ISO week number, for the "W45" labels. */
export function isoWeek(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d - yearStart) / 864e5 + 1) / 7);
}

/** Work orders opened and released per week, for the last `weeks` weeks (Monday starts). */
export function weeklyTrend(jobs, now = new Date(), weeks = 8) {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const out = [];
  for (let i = weeks - 1; i >= 0; i -= 1) {
    const start = new Date(monday.getTime() - i * WEEK);
    const end = new Date(start.getTime() + WEEK);
    const inWeek = (d) => d && new Date(d) >= start && new Date(d) < end;
    out.push({ week: `W${isoWeek(start)}`, start: start.toISOString(), created: jobs.filter((j) => inWeek(j.createdAt)).length, completed: jobs.filter((j) => inWeek(j.releasedAt)).length });
  }
  return out;
}

/** The period asked for (default: this month so far), and the one just before it, the same length. */
export function periodsFrom(query = {}, now = new Date()) {
  const parse = (v) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d : null; };
  let from = parse(query.from) || new Date(now.getFullYear(), now.getMonth(), 1);
  let to = parse(query.to) || now;
  if (query.to && /^\d{4}-\d{2}-\d{2}$/.test(String(query.to))) to = new Date(to.getTime() + 864e5 - 1); // a date means the whole day
  if (to > now) to = now;
  if (from > to) [from, to] = [to, from];
  const len = Math.max(864e5, to - from);
  return { from, to, prevFrom: new Date(from.getTime() - len), prevTo: from };
}

/** Workshop figures for one period: work orders opened, completed, turnaround, first-time fixes. */
export function periodFigures(jobs, from, to) {
  const within = (d) => d && new Date(d) >= from && new Date(d) < to;
  const released = jobs.filter((j) => within(j.releasedAt));
  const hours = mttrHours(released, to);
  const opened = jobs.filter((j) => within(j.createdAt));
  return {
    workOrders: opened.length,
    cost: totalCost(opened),
    completed: released.length,
    turnaroundDays: hours == null ? null : Math.round((hours / 24) * 10) / 10,
    firstFixRate: released.length ? Math.round((released.filter((j) => !j.reworkCount).length / released.length) * 100) : null,
  };
}

/** How many trucks were in the workshop at a moment: a job opened before it and not yet released. */
export function trucksInWorkshopAt(jobs, at) {
  return new Set(jobs.filter((j) => new Date(j.createdAt) <= at && (!j.releasedAt || new Date(j.releasedAt) > at)).map((j) => j.vehicleId)).size;
}

/** The fleet by service state. A truck is out of service when its status says so or an open job grounds it. */
export function serviceStatus(vehicles, openJobs) {
  const inShop = new Set(openJobs.map((j) => j.vehicleId));
  const grounded = new Set(openJobs.filter((j) => j.operationalImpact === 'GROUNDED').map((j) => j.vehicleId));
  const fleet = vehicles.filter((v) => v.status !== 'RETIRED');
  let operational = 0; let inWorkshop = 0; let outOfService = 0; let outOfServiceInWorkshop = 0;
  for (const v of fleet) {
    const out = OUT_OF_SERVICE.has(v.status) || grounded.has(v.id);
    if (out) { outOfService += 1; if (inShop.has(v.id)) outOfServiceInWorkshop += 1; }
    else if (inShop.has(v.id) || v.status === 'UNDER_MAINTENANCE') inWorkshop += 1;
    else operational += 1;
  }
  return { total: fleet.length, operational, inWorkshop, outOfService, outOfServiceInWorkshop };
}

// GET /workshop/analytics — fleet-wide workshop KPIs (§27–28), company-scoped.
export const analytics = asyncHandler(async (req, res) => {
  const ids = await accessibleCompanyIds(req.user);
  const scope = ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const [jobs, byStatusRaw, openCount, monthJobs] = await Promise.all([
    safe(() => prisma.workshopJob.findMany({ where: scope, select: { id: true, vehicleId: true, status: true, totalCost: true, createdAt: true, releasedAt: true, operationalImpact: true, safetyCritical: true, reworkCount: true }, take: 5000 }), []),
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
  // Eight weeks of work orders opened and released, oldest first, ending with the period asked for.
  const { from, to, prevFrom, prevTo } = periodsFrom(req.query, now);
  const weekTrend = weeklyTrend(jobs, to);
  const period = { from: from.toISOString(), to: to.toISOString(), ...periodFigures(jobs, from, to), inWorkshopAtStart: trucksInWorkshopAt(jobs, from), inWorkshopAtEnd: trucksInWorkshopAt(jobs, to) };
  const previous = { from: prevFrom.toISOString(), to: prevTo.toISOString(), ...periodFigures(jobs, prevFrom, prevTo) };
  // Each truck's jobs and spend inside the period too, beside its all-time figures.
  const periodRoll = Object.fromEntries(rollupByVehicle(jobs.filter((j) => new Date(j.createdAt) >= from && new Date(j.createdAt) < to), to).map((v) => [v.vehicleId, v]));
  for (const v of vehicleCosts) {
    const r = periodRoll[v.vehicleId];
    v.periodJobs = r?.jobs || 0;
    v.periodCost = r?.cost || 0;
    v.periodDowntimeDays = r?.downtimeDays || 0;
  }

  // The fleet by service state: on the road, in the workshop, or out of service.
  const openJobs = jobs.filter((j) => j.status !== 'RELEASED');
  const fleetStatus = serviceStatus(fleetVehicles, openJobs);

  const released = jobs.filter((j) => j.releasedAt);
  const firstFixRate = released.length ? Math.round((released.filter((j) => !j.reworkCount).length / released.length) * 100) : null;

  // Spare parts on the shelf for these companies (and any published to all).
  const stockWhere = ids === 'ALL' ? {} : { OR: [{ companyId: { in: ids.length ? ids : ['__none__'] } }, { allCompanies: true }] };
  const stock = await safe(() => prisma.inventoryItem.findMany({ where: stockWhere, select: { quantity: true, reorderLevel: true }, take: 10000 }), []);
  const inventory = {
    totalItems: stock.length,
    lowStock: stock.filter((x) => x.quantity > 0 && x.quantity <= x.reorderLevel).length,
    outOfStock: stock.filter((x) => x.quantity <= 0).length,
  };

  // Workshop bays: how many there are (set by the workshop manager) and how many trucks fill them.
  const bayRow = await safe(() => prisma.setting.findUnique({ where: { key: BAY_SETTING } }));
  const bayCapacity = bayRow ? Number(bayRow.value) || null : null;
  const inUse = fleetStatus.inWorkshop + fleetStatus.outOfServiceInWorkshop;
  const bays = { capacity: bayCapacity, inUse, available: bayCapacity == null ? null : Math.max(0, bayCapacity - inUse), utilization: bayCapacity ? Math.min(100, Math.round((inUse / bayCapacity) * 100)) : null };

  res.json({ success: true, data: {
    generatedAt: now.toISOString(),
    period,
    previous,
    weekTrend,
    fleetStatus,
    firstFixRate,
    inventory,
    bays,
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

// PUT /workshop/settings/bays — how many trucks the workshop can hold at once.
export const setBayCapacity = asyncHandler(async (req, res) => {
  const n = Number(req.body?.capacity);
  if (!Number.isInteger(n) || n < 1 || n > 500) throw ApiError.badRequest('Bay capacity must be a whole number from 1 to 500.');
  await prisma.setting.upsert({ where: { key: BAY_SETTING }, create: { key: BAY_SETTING, value: String(n) }, update: { value: String(n) } });
  res.json({ success: true, data: { capacity: n } });
});
