import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import { runPayrollCutoffReminder, runTreasuryPaymentReminder } from '../services/reminder.service.js';
import {
  companyScopeWhere, ticketScopeWhere, requestScopeWhere, viaAssetScopeWhere,
} from '../utils/companyScope.js';
import { cached, cacheStats, TTL, DASHBOARD_CACHE, scopeKey } from '../utils/ttlCache.js';
import { databaseStats } from '../services/cacheWatch.js';
import { ictDashboard as buildIctDashboard } from '../services/ict/dashboard.service.js';

// GET /api/dashboard/stats — aggregate metrics for the home dashboard.
// Every figure respects the viewer's company access and the top-bar company
// switcher, so "focus on one company" genuinely re-scopes the whole dashboard.
// Read-only aggregate: cached per viewer + acting company so only the first
// caller pays for the fan-out. `?fresh=1` (Refresh) recomputes.
export const dashboardStats = asyncHandler(async (req, res) => {
  const fresh = req.query?.fresh === '1' || req.query?.fresh === 'true';
  const scopes = await dashboardScopes(req.user, req.actingCompanyId);
  const build = () => buildDashboardStats(scopes);
  // Shared by every viewer whose four scopes are the same (see scopeKey).
  const data = fresh
    ? await build()
    : await cached(`dashstats:${scopeKey(scopes)}`, TTL.DASHBOARD, build, DASHBOARD_CACHE);
  res.json({ success: true, data });
});

/**
 * GET /api/dashboard/ict?days=7|30|90 — the ICT operations dashboard: legacy tickets and
 * unified ICT issues together (services/ict/dashboard.service.js).
 */
export const ictDashboard = asyncHandler(async (req, res) => {
  const fresh = req.query?.fresh === '1' || req.query?.fresh === 'true';
  const days = [7, 30, 90].includes(Number(req.query?.days)) ? Number(req.query.days) : 30;
  const [ticketScope, companyScope] = await Promise.all([ticketScopeWhere(req.user, req.actingCompanyId), companyScopeWhere(req.user, 'companyId', req.actingCompanyId)]);
  const scopes = { ticketScope, companyScope, assetScope: companyScope, userScope: companyScope };
  const build = () => buildIctDashboard(scopes, { days });
  const data = fresh ? await build() : await cached(`ictdash:${days}:${scopeKey({ ticketScope, companyScope })}`, TTL.DASHBOARD, build, DASHBOARD_CACHE);
  res.json({ success: true, data });
});

/* Everything the home figures depend on: what this viewer may see. */
async function dashboardScopes(user, acting) {
  const [assetScope, ticketScope, requestScope, maintScope] = await Promise.all([
    companyScopeWhere(user, 'companyId', acting),
    ticketScopeWhere(user, acting),
    requestScopeWhere(user, acting),
    viaAssetScopeWhere(user, acting),
  ]);
  return { assetScope, ticketScope, requestScope, maintScope };
}

async function buildDashboardStats({ assetScope, ticketScope, requestScope, maintScope }) {
  // Combine a scope filter with a query's own conditions.
  const S = (scope, extra) => (Object.keys(scope).length ? (extra ? { AND: [scope, extra] } : scope) : (extra || {}));

  const [
    openTickets, inProgressTickets, resolvedToday, slaBreached,
    totalAssets, assignedAssets, inRepair,
    expiringSubs, overdueMaintenance, lowStock,
    ticketsByPriority, ticketsByCategory, ticketsByStatus,
    assetsByType, pendingRequests, recentRequests, atRiskTickets,
  ] = await Promise.all([
    prisma.ticket.count({ where: S(ticketScope, { status: 'OPEN' }) }),
    prisma.ticket.count({ where: S(ticketScope, { status: 'IN_PROGRESS' }) }),
    prisma.ticket.count({ where: S(ticketScope, { status: 'RESOLVED', resolvedAt: { gte: startOfToday() } }) }),
    prisma.ticket.count({ where: S(ticketScope, { slaBreached: true, status: { notIn: ['RESOLVED', 'CLOSED'] } }) }),
    prisma.asset.count({ where: S(assetScope) }),
    prisma.asset.count({ where: S(assetScope, { status: 'ASSIGNED' }) }),
    prisma.asset.count({ where: S(assetScope, { status: 'IN_REPAIR' }) }),
    prisma.subscription.count({ where: { status: { in: ['EXPIRING_SOON', 'EXPIRED'] } } }),
    prisma.maintenance.count({ where: S(maintScope, { status: 'OVERDUE' }) }),
    prisma.inventoryItem.count({ where: { quantity: { lte: prisma.inventoryItem.fields.reorderLevel } } }).catch(() => 0),
    prisma.ticket.groupBy({ by: ['priority'], _count: true, where: S(ticketScope) }),
    prisma.ticket.groupBy({ by: ['category'], _count: true, where: S(ticketScope) }),
    prisma.ticket.groupBy({ by: ['status'], _count: true, where: S(ticketScope) }),
    prisma.asset.groupBy({ by: ['type'], _count: true, where: S(assetScope) }),
    prisma.assetRequest.count({ where: S(requestScope, { status: 'PENDING' }) }),
    prisma.assetRequest.findMany({
      where: S(requestScope, { status: 'PENDING' }),
      include: {
        asset: { select: { serialNumber: true, name: true } },
        requester: { select: { firstName: true, lastName: true } },
      },
      orderBy: { createdAt: 'desc' }, take: 5,
    }),
    // Open tickets due within the next 4 hours (or already breached) — a quick
    // "what needs attention right now" glance, distinct from the raw breach count.
    prisma.ticket.findMany({
      where: S(ticketScope, {
        status: { notIn: ['RESOLVED', 'CLOSED'] },
        resolutionDueAt: { not: null, lte: new Date(Date.now() + 4 * 60 * 60 * 1000) },
      }),
      select: {
        id: true, ticketNo: true, subject: true, priority: true, resolutionDueAt: true, slaBreached: true,
        assignee: { select: { firstName: true, lastName: true } },
      },
      orderBy: { resolutionDueAt: 'asc' }, take: 5,
    }),
  ]);

  return {
    cards: {
      openTickets, inProgressTickets, resolvedToday, slaBreached,
      totalAssets, assignedAssets, inRepair,
      expiringSubs, overdueMaintenance, lowStock, pendingRequests,
    },
    charts: {
      ticketsByPriority: mapGroup(ticketsByPriority, 'priority'),
      ticketsByCategory: mapGroup(ticketsByCategory, 'category'),
      ticketsByStatus: mapGroup(ticketsByStatus, 'status'),
      assetsByType: mapGroup(assetsByType, 'type'),
    },
    recentRequests,
    atRiskTickets,
  };
}

// GET /api/dashboard/me — personal view for non-staff users
export const myDashboard = asyncHandler(async (req, res) => {
  const userId = req.user.id;
  const [assignments, openTickets, resolvedTickets, requests] = await Promise.all([
    prisma.assetAssignment.findMany({
      where: { employeeId: userId, status: 'ACTIVE' },
      include: {
        asset: { select: { id: true, serialNumber: true, name: true, type: true } },
        handover: { select: { id: true, documentNo: true, attachments: true } },
      },
      orderBy: { assignedAt: 'desc' },
    }),
    prisma.ticket.count({ where: { requesterId: userId, status: { notIn: ['RESOLVED', 'CLOSED'] } } }),
    prisma.ticket.count({ where: { requesterId: userId, status: { in: ['RESOLVED', 'CLOSED'] } } }),
    prisma.assetRequest.findMany({
      where: { requesterId: userId },
      include: { asset: { select: { serialNumber: true, name: true } } },
      orderBy: { createdAt: 'desc' }, take: 5,
    }),
  ]);

  const myTickets = await prisma.ticket.findMany({
    where: { requesterId: userId },
    select: { id: true, ticketNo: true, subject: true, status: true, priority: true, createdAt: true },
    orderBy: { createdAt: 'desc' }, take: 5,
  });

  res.json({
    success: true,
    data: {
      cards: {
        myAssets: assignments.length,
        openTickets,
        resolvedTickets,
        pendingRequests: requests.filter((r) => r.status === 'PENDING').length,
      },
      assignments,
      myTickets,
      requests,
    },
  });
});

// GET /api/dashboard/recent — recent activity feed
export const recentActivity = asyncHandler(async (_req, res) => {
  const logs = await prisma.activityLog.findMany({
    take: 15, orderBy: { createdAt: 'desc' },
    include: { user: { select: { firstName: true, lastName: true } } },
  });
  res.json({ success: true, data: logs });
});

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
function mapGroup(rows, key) {
  return rows.map((r) => ({ name: r[key], value: r._count?._all ?? r._count }));
}

// POST /api/dashboard/run-reminders — manually fire the payroll + treasury
// reminders (normally on a daily cron). Handy for demos and testing.
export const runReminders = asyncHandler(async (req, res) => {
  const [payroll, treasury] = await Promise.all([runPayrollCutoffReminder(new Date()), runTreasuryPaymentReminder()]);
  res.json({ success: true, data: { payroll, treasury } });
});

// GET /api/dashboard/cache-stats (Super Admin) — since this server started:
// how often cached data was served (hits, stale) versus rebuilt (waits,
// rebuilds, writeRefreshes), and how many reads and writes reached the
// database, per table. Counts are per server process and reset on restart.
export const cacheStatistics = asyncHandler(async (_req, res) => {
  const cache = cacheStats();
  const served = cache.totals.hits + cache.totals.stale;
  const built = cache.totals.waits + cache.totals.rebuilds + cache.totals.writeRefreshes;
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: {
    summary: {
      servedFromCache: served,
      rebuiltFromDatabase: built,
      cacheHitPercent: served + built ? Math.round((served / (served + built)) * 1000) / 10 : null,
    },
    cache,
    database: databaseStats(),
  } });
});
