import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { accessibleCompanyIds } from '../../utils/companyScope.js';
import { closureRate } from '../../services/sheq/metrics.service.js';
import { cached, TTL, DASHBOARD_CACHE } from '../../utils/ttlCache.js';

// Each metric is isolated so one model quirk can't blank the whole dashboard.
async function safe(fn, fallback = null) { try { return await fn(); } catch { return fallback; } }

const OPEN_STATUSES = ['SUBMITTED', 'ACKNOWLEDGED', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_REPORTER', 'WAITING_EXTERNAL', 'CONTAINED', 'UNDER_INVESTIGATION', 'CORRECTIVE_ACTION_REQUIRED', 'PENDING_VERIFICATION', 'REOPENED'];
const CA_OPEN = ['PROPOSED', 'APPROVED', 'ASSIGNED', 'IN_PROGRESS', 'AWAITING_EVIDENCE', 'PENDING_VERIFICATION', 'OVERDUE'];
const CA_CLOSED = ['VERIFIED', 'CLOSED'];
const SHEQ_AREAS = ['SAFETY', 'HEALTH', 'ENVIRONMENT', 'QUALITY', 'SECURITY'];

// GET /sheq/dashboard — role-aware, company-scoped aggregate (spec §8 + §36).
// Read-only, so it is cached per viewer + acting company; the route's role guard
// still runs on every request. `?fresh=1` (Refresh) recomputes.
export const dashboard = asyncHandler(async (req, res) => {
  const fresh = req.query?.fresh === '1' || req.query?.fresh === 'true';
  const build = () => buildSheqDashboard(req.user);
  const data = fresh
    ? await build()
    : await cached(`sheq:dash:${req.user.id}:${req.actingCompanyId || 'ALL'}`, TTL.DASHBOARD, build, DASHBOARD_CACHE);
  res.json({ success: true, data });
});

async function buildSheqDashboard(user) {
  const ids = await accessibleCompanyIds(user);
  const scope = ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
  const sheqScope = { ...scope, OR: [{ serviceArea: { in: SHEQ_AREAS } }, { sheqLinked: true }] };
  const now = new Date();
  const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);

  const [
    total, open, critical, nearMiss, injuries, environmental, quality,
    unassigned, slaOverdue, slaAckOverdue, highRiskTrips, criticalRoadPatrol,
    caOpen, caOverdue, caClosed, caTotal,
    investigationsOpen, inspectionsCompleted, inspectionsFailed, inspectionsDue, toolboxPlanned,
    environmentalOpen, qualityNcrOpen, ppeStockRows, trainingExpired, trainingOverdue, trainingExpiring, postTripReviewDue, emergencyEquipmentAttention,
    byArea, bySeverity, recent, reportsForTrend,
  ] = await Promise.all([
    safe(() => prisma.serviceReport.count({ where: sheqScope }), 0),
    safe(() => prisma.serviceReport.count({ where: { ...sheqScope, status: { in: OPEN_STATUSES } } }), 0),
    safe(() => prisma.serviceReport.count({ where: { ...sheqScope, severity: 'CRITICAL', status: { in: OPEN_STATUSES } } }), 0),
    safe(() => prisma.serviceReport.count({ where: { ...sheqScope, categoryCode: { contains: 'NEAR_MISS' } } }), 0),
    safe(() => prisma.serviceReport.count({ where: { ...sheqScope, anyoneInjured: true } }), 0),
    safe(() => prisma.serviceReport.count({ where: { ...scope, serviceArea: 'ENVIRONMENT' } }), 0),
    safe(() => prisma.serviceReport.count({ where: { ...scope, serviceArea: 'QUALITY' } }), 0),
    safe(() => prisma.serviceReport.count({ where: { ...sheqScope, status: { in: OPEN_STATUSES }, assignedToId: null } }), 0),
    safe(() => prisma.serviceReport.count({ where: { ...sheqScope, status: { in: OPEN_STATUSES }, slaResolveBy: { lt: now } } }), 0),
    safe(() => prisma.serviceReport.count({ where: { ...sheqScope, status: 'SUBMITTED', acknowledgedAt: null, slaAckBy: { lt: now } } }), 0),
    safe(() => prisma.serviceReport.count({ where: { ...sheqScope, categoryCode: 'TRIP_HIGH_RISK', status: { in: OPEN_STATUSES } } }), 0),
    safe(() => prisma.roadPatrolInspection.count({ where: { ...scope, escalated: true } }), 0),
    safe(() => prisma.correctiveAction.count({ where: { ...scope, status: { in: CA_OPEN } } }), 0),
    safe(() => prisma.correctiveAction.count({ where: { ...scope, status: { in: CA_OPEN }, dueDate: { lt: now } } }), 0),
    safe(() => prisma.correctiveAction.count({ where: { ...scope, status: { in: CA_CLOSED } } }), 0),
    safe(() => prisma.correctiveAction.count({ where: scope }), 0),
    safe(() => prisma.sheqInvestigation.count({ where: { ...scope, status: { in: ['DRAFT', 'IN_PROGRESS', 'PENDING_APPROVAL'] } } }), 0),
    safe(() => prisma.inspection.count({ where: { ...scope, status: 'COMPLETED' } }), 0),
    safe(() => prisma.inspection.count({ where: { ...scope, failCount: { gt: 0 } } }), 0),
    safe(() => prisma.inspection.count({ where: { ...scope, status: { in: ['SCHEDULED', 'IN_PROGRESS'] }, scheduledFor: { lte: now } } }), 0),
    safe(() => prisma.sheqToolboxTalk.count({ where: { ...scope, status: 'PLANNED' } }), 0),
    safe(() => prisma.sheqEnvironmentalEvent.count({ where: { ...scope, status: { in: ['REPORTED','CONTAINED','CLEANUP_IN_PROGRESS','REMEDIATION_REQUIRED','AWAITING_VERIFICATION'] } } }), 0),
    safe(() => prisma.sheqQualityNcr.count({ where: { ...scope, status: { in: ['OPEN','CONTAINED','INVESTIGATING','ACTION_REQUIRED','AWAITING_VERIFICATION'] } } }), 0),
    safe(() => prisma.sheqPpeStockItem.findMany({ where: { ...scope, isActive: true }, select: { quantityOnHand: true, reorderLevel: true } }), []),
    safe(() => prisma.sheqTrainingRequirement.count({ where: { ...scope, required: true, status: 'COMPLETED', expiryDate: { lt: now } } }), 0),
    safe(() => prisma.sheqTrainingRequirement.count({ where: { ...scope, required: true, status: 'PENDING', sessionAt: { lt: now } } }), 0),
    safe(() => prisma.sheqTrainingRequirement.count({ where: { ...scope, required: true, status: 'COMPLETED', expiryDate: { gte: now, lte: new Date(now.getTime() + 45 * 864e5) } } }), 0),
    safe(() => prisma.postTripInspection.count({ where: { ...scope, status: { in: ['PENDING', 'SUBMITTED'] } } }), 0),
    safe(() => prisma.sheqEmergencyEquipment.findMany({ where: scope, select: { status: true, nextInspectionAt: true, expiryDate: true } }), []),
    safe(() => prisma.serviceReport.groupBy({ by: ['serviceArea'], where: sheqScope, _count: true }), []),
    safe(() => prisma.serviceReport.groupBy({ by: ['severity'], where: sheqScope, _count: true }), []),
    safe(() => prisma.serviceReport.findMany({ where: sheqScope, orderBy: { createdAt: 'desc' }, take: 8, select: { id: true, reportNumber: true, serviceArea: true, severity: true, status: true, categoryLabel: true, createdAt: true } }), []),
    safe(() => prisma.serviceReport.findMany({ where: { ...sheqScope, createdAt: { gte: sixMonthsAgo } }, select: { createdAt: true, categoryCode: true } }), []),
  ]);

  // Repaired trucks Workshop has handed over for SHEQ testing.
  const workshopAwaitingSheq = await safe(() => prisma.workshopJob.count({ where: { ...scope, status: { in: ['COMPLETED', 'TESTING'] } } }), 0);
  // Trucks SHEQ is currently holding from new trips.
  const trucksOnHold = await safe(async () => (await prisma.serviceReport.findMany({ where: { ...scope, dispatchHold: true, heldVehicleId: { not: null } }, select: { heldVehicleId: true }, distinct: ['heldVehicleId'] })).length, 0);

  // Post-trip reports sitting with SHEQ after a driver finished a route.
  // `postTripWithDefects` are the trucks the driver reported as not in order —
  // these can never be bulk-cleared and need a SHEQ decision one by one.
  const [postTripAwaitingSheq, postTripWithDefects, postTripCriticalDefects, postTripAwaitingChecklist] = await Promise.all([
    safe(() => prisma.postTripInspection.count({ where: { ...scope, status: 'SUBMITTED' } }), 0),
    safe(() => prisma.postTripInspection.count({ where: { ...scope, status: 'SUBMITTED', items: { some: { maintenanceRequired: true } } } }), 0),
    safe(() => prisma.postTripInspection.count({ where: { ...scope, status: 'SUBMITTED', items: { some: { critical: true } } } }), 0),
    safe(() => prisma.postTripInspection.count({ where: { ...scope, status: 'PENDING' } }), 0),
  ]);
  // Reports the driver signed off clean — what "clear all" would release.
  const postTripClearable = Math.max(0, postTripAwaitingSheq - postTripWithDefects);

  // Incidents-by-month trend (last 6 months).
  const months = [];
  for (let i = 5; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); months.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: d.toLocaleString('en', { month: 'short' }), incidents: 0, nearMisses: 0 }); }
  const mIndex = Object.fromEntries(months.map((m, i) => [m.key, i]));
  for (const r of reportsForTrend) {
    const d = new Date(r.createdAt); const k = `${d.getFullYear()}-${d.getMonth()}`;
    if (k in mIndex) { const m = months[mIndex[k]]; m.incidents++; if ((r.categoryCode || '').includes('NEAR_MISS')) m.nearMisses++; }
  }

  return {
    generatedAt: now.toISOString(),
    kpis: {
      total, open, critical, nearMiss, injuries, environmental, quality,
      unassigned, slaOverdue, slaAckOverdue, highRiskTrips, criticalRoadPatrol, workshopAwaitingSheq, trucksOnHold,
      correctiveOpen: caOpen, correctiveOverdue: caOverdue,
      investigationsOpen, inspectionsCompleted, inspectionsFailed, inspectionsDue, toolboxPlanned,
      environmentalOpen, qualityNcrOpen,
      ppeLowStock: ppeStockRows.filter((r) => r.quantityOnHand <= r.reorderLevel).length,
      trainingExpired, trainingOverdue, trainingExpiring, postTripReviewDue,
      postTripAwaitingSheq, postTripWithDefects, postTripCriticalDefects, postTripAwaitingChecklist, postTripClearable,
      emergencyEquipmentAttention: emergencyEquipmentAttention.filter((r) => ['DEFECTIVE','OUT_OF_SERVICE','EXPIRED'].includes(r.status) || (r.nextInspectionAt && new Date(r.nextInspectionAt) < now) || (r.expiryDate && new Date(r.expiryDate) < now)).length,
      closureRate: closureRate(caClosed, caTotal), // null → "n/a" when no actions
    },
    byArea: byArea.map((x) => ({ area: x.serviceArea, count: x._count })),
    bySeverity: bySeverity.map((x) => ({ severity: x.severity, count: x._count })),
    trend: months.map((m) => ({ month: m.label, incidents: m.incidents, nearMisses: m.nearMisses })),
    recent,
    // Rate metrics (TRIR/LTIFR/severity) intentionally omitted until reliable
    // exposure-hours data is wired in — see metrics.service.js.
    rates: { available: false, note: 'Exposure-hours denominator not configured' },
  };
}

export default { dashboard };

// GET /sheq/workshop-releases — repaired trucks waiting for SHEQ testing, plus
// recent SHEQ decisions (released / sent back) for the last 30 days.
export const workshopReleases = asyncHandler(async (req, res) => {
  const ids = await accessibleCompanyIds(req.user);
  const scope = ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
  const since = new Date(Date.now() - 30 * 86400000);
  const select = {
    id: true, jobNumber: true, companyId: true, vehicleId: true, status: true, defect: true, description: true, diagnosis: true,
    category: true, severity: true, safetyCritical: true, operationalImpact: true, totalCost: true, currency: true,
    reworkCount: true, sentToSheqAt: true, sheqReturnReason: true, sheqReturnedAt: true, releasedAt: true, releaseNotes: true,
    sourceReportId: true, updatedAt: true,
  };
  const [waiting, recent] = await Promise.all([
    prisma.workshopJob.findMany({ where: { ...scope, status: { in: ['COMPLETED', 'TESTING'] } }, orderBy: [{ sentToSheqAt: 'asc' }, { updatedAt: 'asc' }], select }),
    prisma.workshopJob.findMany({
      where: { ...scope, OR: [{ status: 'RELEASED', releasedAt: { gte: since } }, { sheqReturnedAt: { gte: since }, status: { notIn: ['COMPLETED', 'TESTING', 'RELEASED'] } }] },
      orderBy: { updatedAt: 'desc' }, take: 50, select,
    }),
  ]);
  const rows = [...waiting, ...recent];
  const [vehicles, reports] = await Promise.all([
    prisma.vehicle.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.vehicleId))] } }, select: { id: true, registrationNumber: true, make: true, model: true, status: true } }),
    prisma.serviceReport.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.sourceReportId).filter(Boolean))] } }, select: { id: true, reportNumber: true, categoryLabel: true, dispatchHold: true } }),
  ]);
  const vById = new Map(vehicles.map((v) => [v.id, v]));
  const rById = new Map(reports.map((r) => [r.id, r]));
  const shape = (j) => ({ ...j, vehicle: vById.get(j.vehicleId) || null, sourceReport: j.sourceReportId ? rById.get(j.sourceReportId) || null : null });
  res.json({ success: true, data: { waiting: waiting.map(shape), recent: recent.map(shape) } });
});
