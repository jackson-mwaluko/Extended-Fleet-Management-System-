/**
 * Route standard expenses (RouteChargeTemplate) and the trips that rely on them.
 *
 *   - runRouteChargeAlerts: a route with open trips and no standard expenses
 *     (tolls, border, parking, loading charges…) raises one tracked action for
 *     Operations; it closes by itself once the route has charges.
 *   - refillRouteTrips: when a route's charges change, trips on it that have
 *     not left yet are re-planned from them (calibration keeps manual lines).
 *   - installRouteChargeRefill: does that after any write to the templates.
 *
 * Trips are filled from their route when they are created (trip calibration);
 * this covers routes whose charges are set, or changed, afterwards.
 */
import prisma from '../../config/prisma.js';
import logger from '../../config/logger.js';
import { createActionRequest } from '../operationalFlow.service.js';

const DAY = 864e5;
const OPEN_ACTION = ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS', 'WAITING_SOURCE', 'RETURNED', 'COMPLETED'];
// Trips still being planned: their expense plan may be refilled from the route.
export const PLANNING_STATUSES = ['DRAFT', 'AWAITING_APPROVAL', 'ALLOCATED', 'OFFERED_TO_DRIVER', 'ACCEPTED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'LOADING', 'LOADED'];
// Trips whose route matters for the alert: not finished, not cancelled.
const OPEN_TRIP_EXCLUDED = ['COMPLETED', 'CLOSED', 'CANCELLED', 'DECLINED'];
const ACTION_CODE = 'ROUTE_NO_STANDARD_EXPENSES';
const keyFor = (companyId, routeId) => `${companyId}:ROUTE_COSTS:${ACTION_CODE}:${routeId}`;

/** Pure: which of these routes have standard expenses (their own, or charges for every route). Exported for the tests. */
export function routesWithCharges(routeIds, templates) {
  const own = new Set(templates.filter((t) => t.routeId).map((t) => t.routeId));
  const everyRoute = templates.some((t) => !t.routeId && !t.clientId);
  return new Set(routeIds.filter((id) => everyRoute || own.has(id)));
}

/** Index once per batch. Match the customer, operation and load used in trip calibration. */
export function chargeCoverage(templates) {
  const keys = new Set();
  const key = (company, route, client, operation) => [company, route || '', client || '', operation || ''].join('|');
  for (const t of templates) {
    if (t.isActive === false || (t.loadState && t.loadState !== 'LOADED')) continue;
    keys.add(key(t.companyId, t.routeId, t.clientId, t.operation));
  }
  return (trip, route) => {
    const operation = route?.isCrossBorder || ['TRANSIT', 'CROSS_BORDER'].includes(trip.complianceOperation) ? 'TRANSIT' : 'LOCAL';
    return [trip.routeId, null].some((r) => [trip.clientId, null].some((c) =>
      keys.has(key(trip.companyId, r, c, operation)) || keys.has(key(trip.companyId, r, c, null))));
  };
}

/** The active standard expenses that apply to these routes (own + every route). */
export async function chargeTemplatesFor(companyIds, routeIds) {
  if (!companyIds.length) return [];
  return prisma.routeChargeTemplate.findMany({
    where: { companyId: { in: companyIds }, isActive: true, OR: [{ routeId: { in: routeIds.length ? routeIds : ['__none__'] } }, { routeId: null }] },
    select: { id: true, companyId: true, routeId: true, clientId: true, operation: true, loadState: true },
  }).catch(() => []);
}

/**
 * One tracked action per route that has open trips and no standard expenses;
 * close the ones whose route now has them. Runs on the 15-minute sweep.
 */
export async function runRouteChargeAlerts(now = new Date()) {
  const trips = await prisma.trip.findMany({
    where: { deletedAt: null, routeId: { not: null }, status: { notIn: OPEN_TRIP_EXCLUDED }, createdAt: { gte: new Date(now.getTime() - 120 * DAY) } },
    select: { id: true, companyId: true, routeId: true, clientId: true, complianceOperation: true, status: true },
    take: 5000,
  }).catch(() => []);
  const byRoute = new Map();
  for (const t of trips) {
    const k = `${t.companyId}|${t.routeId}`;
    if (!byRoute.has(k)) byRoute.set(k, { companyId: t.companyId, routeId: t.routeId, trips: [] });
    byRoute.get(k).trips.push(t);
  }
  const companyIds = [...new Set(trips.map((t) => t.companyId))];
  const routeIds = [...new Set(trips.map((t) => t.routeId))];
  const templates = await chargeTemplatesFor(companyIds, routeIds);
  const routes = routeIds.length ? await prisma.route.findMany({ where: { id: { in: routeIds } }, select: { id: true, name: true, isActive: true, isCrossBorder: true } }).catch(() => []) : [];
  const routeBy = new Map(routes.map((r) => [r.id, r]));
  const covered = chargeCoverage(templates);
  let raised = 0;
  const wanted = new Set();
  for (const g of byRoute.values()) {
    const route = routeBy.get(g.routeId);
    if (!route) continue;
    g.trips = g.trips.filter((t) => !covered(t, route));
    if (!g.trips.length) continue;
    const key = keyFor(g.companyId, g.routeId);
    wanted.add(key);
    const planning = g.trips.filter((t) => PLANNING_STATUSES.includes(t.status)).length;
    const row = await createActionRequest({
      companyId: g.companyId, sourceModule: 'ROUTE_COSTS', targetModule: 'FLEET', actionCode: ACTION_CODE,
      sourceType: 'Route', sourceId: g.routeId,
      title: `Route ${route.name} needs standard expenses`,
      description: `${g.trips.length} open trip${g.trips.length === 1 ? '' : 's'} on this route${planning ? ` (${planning} still being planned)` : ''} have no tolls, border, parking or loading charges to plan against. Set the route's standard expenses once: every trip on it is then planned with them, including trips not yet departed.`,
      priority: planning ? 'HIGH' : 'MEDIUM',
      dueAt: new Date(now.getTime() + 72 * 36e5),
      actionLink: `/finance/route-costs?route=${g.routeId}`,
      autoGenerated: true, dedupeKey: key,
      metadata: { routeId: g.routeId, openTrips: g.trips.length, planning },
    }).catch(() => null);
    // Counted when new (an open action is returned as it is, without notifying again).
    if (row && new Date(row.createdAt).getTime() >= now.getTime() - 60e3) raised += 1;
  }
  // Routes that now have standard expenses (or no open trips): close their action.
  const open = await prisma.operationalActionRequest.findMany({
    where: { sourceModule: 'ROUTE_COSTS', actionCode: ACTION_CODE, autoGenerated: true, status: { in: OPEN_ACTION } },
    select: { id: true, dedupeKey: true },
  }).catch(() => []);
  let closed = 0;
  for (const a of open) {
    if (wanted.has(a.dedupeKey)) continue;
    await prisma.operationalActionRequest.update({
      where: { id: a.id },
      data: { status: 'VERIFIED', completedAt: now, verifiedAt: now, verificationNote: 'The route has standard expenses now (or no open trips) — closed automatically.' },
    }).catch(() => null);
    closed += 1;
  }
  return { routes: byRoute.size, raised, closed };
}

/**
 * Re-plan trips that have not left yet from their route's standard expenses
 * (routeId null: every route of the company). Manual lines are kept.
 */
export async function refillRouteTrips({ companyId, routeId = null, limit = 200 }) {
  const trips = await prisma.trip.findMany({
    where: { companyId, deletedAt: null, status: { in: PLANNING_STATUSES }, ...(routeId ? { routeId } : { routeId: { not: null } }) },
    select: { id: true },
    orderBy: { createdAt: 'desc' },
    take: limit,
  }).catch(() => []);
  const { calibrateTrip } = await import('../finance/tripCalibration.service.js');
  let refilled = 0;
  for (const t of trips) {
    try { if (await calibrateTrip(t.id)) refilled += 1; } catch (err) { logger.warn({ err: err.message, tripId: t.id }, 'Re-planning trip expenses from the route failed'); }
  }
  return { trips: trips.length, refilled };
}

/* ── After any change to a route's standard expenses ──────────────────────── */

const pendingRefill = new Map(); // `${companyId}|${routeId|*}` → timer
const WRITES = new Set(['create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany']);

/** Which routes a template write touched: [{ companyId, routeId }] (routeId null: every route). Exported for the tests. */
export function templateRoutesTouched(params, result) {
  if (params?.model !== 'RouteChargeTemplate' || !WRITES.has(params.action)) return [];
  const rows = [];
  const add = (r) => { if (r?.companyId) rows.push({ companyId: r.companyId, routeId: r.routeId ?? null }); };
  const a = params.args || {};
  if (params.action === 'createMany') (Array.isArray(a.data) ? a.data : [a.data]).forEach(add);
  else if (result && typeof result === 'object' && !('count' in result)) add(result);
  else if (a.where?.companyId) add({ companyId: a.where.companyId, routeId: typeof a.where.routeId === 'string' ? a.where.routeId : null });
  return rows;
}

export function queueRouteRefill({ companyId, routeId }, delayMs = 3000) {
  if (!companyId || process.env.NODE_ENV === 'test') return;
  const key = `${companyId}|${routeId || '*'}`;
  clearTimeout(pendingRefill.get(key));
  const t = setTimeout(async () => {
    pendingRefill.delete(key);
    try {
      await refillRouteTrips({ companyId, routeId });
      await runRouteChargeAlerts();
    } catch (err) { logger.warn({ err: err.message, companyId, routeId }, 'Route expense refill failed'); }
  }, delayMs);
  t.unref?.();
  pendingRefill.set(key, t);
}

export function installRouteChargeRefill(client = prisma) {
  if (typeof client?.$use !== 'function' || client.__routeChargeRefill) return false;
  client.__routeChargeRefill = true;
  client.$use(async (params, next) => {
    const result = await next(params);
    try {
      const seen = new Set();
      for (const r of templateRoutesTouched(params, result)) {
        const k = `${r.companyId}|${r.routeId}`;
        if (seen.has(k)) continue;
        seen.add(k);
        queueRouteRefill(r);
      }
    } catch { /* never affects the write */ }
    return result;
  });
  return true;
}

export default { runRouteChargeAlerts, refillRouteTrips, routesWithCharges, templateRoutesTouched, installRouteChargeRefill };
