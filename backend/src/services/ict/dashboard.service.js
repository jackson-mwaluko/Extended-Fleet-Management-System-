/*
 * The ICT dashboard (GET /dashboard/ict): one picture of ICT operations from both
 * kinds of ICT issue, the legacy tickets and the unified issues (ServiceReport in
 * the ICT area, SR-…), the same two sources the ICT issue queue lists.
 *
 *   cards     open issues (and how many more were raised this period than the one
 *             before), resolved this month (and the change on last month), assets,
 *             active users, active licences
 *   trend     issues opened and resolved per day over 7, 30 or 90 days
 *   byCategory  Hardware, Software, Network, Access & accounts, Other
 *   assetStatus laptops, desktops, printers, mobiles, network devices
 *   recent    the latest issues: number, subject, the requester's department,
 *             priority and status
 */
import prisma from '../../config/prisma.js';

const DAY = 864e5;
const TICKET_OPEN = ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_USER'];
const REPORT_DONE = ['RESOLVED', 'CLOSED', 'REJECTED', 'CANCELLED', 'TRANSFERRED', 'DRAFT'];
export const RANGES = [7, 30, 90];

/** The dashboard's three statuses for an issue of either kind (pure). */
export function statusGroup(kind, status) {
  if (kind === 'TICKET') {
    if (status === 'OPEN') return 'OPEN';
    if (TICKET_OPEN.includes(status)) return 'IN_PROGRESS';
    return 'RESOLVED';
  }
  if (['RESOLVED', 'CLOSED'].includes(status)) return 'RESOLVED';
  if (REPORT_DONE.includes(status)) return 'CLOSED';
  if (['SUBMITTED', 'REOPENED'].includes(status)) return 'OPEN';
  return 'IN_PROGRESS';
}

export const CATEGORY_LABELS = { HARDWARE: 'Hardware', SOFTWARE: 'Software', NETWORK: 'Network', ACCESS: 'Access & accounts', OTHER: 'Other' };

/** The dashboard bucket of a category code from either kind of issue (pure). */
export function categoryBucket(code) {
  const c = String(code || '').toUpperCase();
  if (/ACCOUNT|ACCESS|PASSWORD|LOGIN|USER|PERMISSION/.test(c)) return 'ACCESS';
  if (/NETWORK|INTERNET|WIFI|WI_FI|VPN|LAN|ROUTER|SWITCH/.test(c)) return 'NETWORK';
  if (/SOFTWARE|ERP|EMAIL|APP|LICEN|OFFICE|SYSTEM/.test(c)) return 'SOFTWARE';
  if (/COMPUTER|PRINTER|HARDWARE|CCTV|LAPTOP|DESKTOP|DEVICE|PHONE|SCREEN|TONER/.test(c)) return 'HARDWARE';
  return 'OTHER';
}

/** A change in per cent, or null when there is nothing to compare with (pure). */
export const changePct = (now, before) => (before > 0 ? Math.round(((now - before) / before) * 1000) / 10 : null);

const dayKey = (d) => new Date(d).toISOString().slice(0, 10);

/**
 * Issues opened and resolved per day over the last `days` days (pure).
 * `issues`: [{ createdAt, resolvedAt }].
 */
export function dailyTrend(issues, days, now = new Date()) {
  const end = new Date(dayKey(now));
  const rows = Array.from({ length: days }, (_, i) => ({ day: dayKey(new Date(end.getTime() - (days - 1 - i) * DAY)), opened: 0, resolved: 0 }));
  const at = new Map(rows.map((r) => [r.day, r]));
  for (const x of issues) {
    const o = at.get(dayKey(x.createdAt));
    if (o) o.opened += 1;
    if (x.resolvedAt) {
      const r = at.get(dayKey(x.resolvedAt));
      if (r) r.resolved += 1;
    }
  }
  return rows;
}

/** Counts by bucket with their share, biggest first, Other last (pure). */
export function categoryShares(issues) {
  const counts = new Map();
  for (const x of issues) counts.set(categoryBucket(x.category), (counts.get(categoryBucket(x.category)) || 0) + 1);
  const total = issues.length;
  return Object.keys(CATEGORY_LABELS)
    .map((key) => ({ key, label: CATEGORY_LABELS[key], value: counts.get(key) || 0, sharePct: total ? Math.round(((counts.get(key) || 0) / total) * 100) : 0 }))
    .filter((r) => r.value > 0)
    .sort((a, b) => (a.key === 'OTHER') - (b.key === 'OTHER') || b.value - a.value);
}

export const ASSET_ROWS = [
  { key: 'LAPTOP', label: 'Laptops', types: ['LAPTOP'] },
  { key: 'DESKTOP', label: 'Desktops', types: ['DESKTOP'] },
  { key: 'PRINTER', label: 'Printers', types: ['PRINTER'] },
  { key: 'MOBILE', label: 'Mobiles & tablets', types: ['MOBILE_PHONE'] },
  { key: 'NETWORK', label: 'Network devices', types: ['ROUTER', 'SWITCH'] },
  { key: 'OTHER', label: 'Other (UPS, CCTV…)', types: ['UPS', 'CCTV_DEVICE', 'OTHER'] },
];

/** Asset counts in the dashboard's rows (pure). `groups`: [{ type, _count }]. */
export function assetRows(groups) {
  const byType = new Map(groups.map((g) => [g.type, Number(g._count?._all ?? g._count ?? 0)]));
  return ASSET_ROWS.map((r) => ({ key: r.key, label: r.label, types: r.types, value: r.types.reduce((t, k) => t + (byType.get(k) || 0), 0) })).filter((r) => r.value > 0 || r.key !== 'OTHER');
}

/**
 * A company scope for a table whose company is required (unified issues): the
 * 'records with no company' branch of a Super Admin's scope would be refused (pure).
 */
export function requiredCompanyScope(scope = {}) {
  if (!Array.isArray(scope.OR)) return scope;
  const kept = scope.OR.filter((c) => !(c && 'companyId' in c && c.companyId === null));
  if (kept.length === scope.OR.length) return scope;
  return kept.length === 1 ? kept[0] : { ...scope, OR: kept };
}

const PRIORITY_OF_URGENCY = { LOW: 'LOW', MEDIUM: 'MEDIUM', HIGH: 'HIGH', CRITICAL: 'CRITICAL', IMMEDIATE: 'CRITICAL', URGENT: 'HIGH' };

/** Load and shape the dashboard. Scopes are Prisma where-clauses for what the viewer may see. */
export async function ictDashboard({ ticketScope = {}, companyScope = {}, assetScope = {}, userScope = {} }, { days = 30, now = new Date() } = {}) {
  const range = RANGES.includes(Number(days)) ? Number(days) : 30;
  const S = (scope, extra) => (Object.keys(scope).length ? (extra ? { AND: [scope, extra] } : scope) : (extra || {}));
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const windowStart = new Date(now.getTime() - Math.max(range, 60) * DAY);
  const ictArea = { OR: [{ serviceArea: 'ICT' }, { responsibleArea: 'ICT' }] };
  const reportScope = requiredCompanyScope(companyScope);
  const since = { OR: [{ createdAt: { gte: windowStart } }, { resolvedAt: { gte: lastMonthStart } }] };

  const [tickets, reports, openTickets, openReports, assetGroups, totalAssets, assignedAssets, activeUsers, licences, slaBreached] = await Promise.all([
    prisma.ticket.findMany({ where: S(ticketScope, since), select: { id: true, ticketNo: true, subject: true, category: true, priority: true, status: true, createdAt: true, resolvedAt: true, requesterId: true }, orderBy: { createdAt: 'desc' }, take: 5000 }),
    prisma.serviceReport.findMany({ where: S(reportScope, { AND: [ictArea, since] }), select: { id: true, reportNumber: true, categoryCode: true, categoryLabel: true, description: true, urgency: true, status: true, createdAt: true, resolvedAt: true, closedAt: true, reporterId: true }, orderBy: { createdAt: 'desc' }, take: 5000 }),
    prisma.ticket.findMany({ where: S(ticketScope, { status: { in: TICKET_OPEN } }), select: { status: true } }),
    prisma.serviceReport.findMany({ where: S(reportScope, { AND: [ictArea, { status: { notIn: REPORT_DONE } }] }), select: { status: true } }),
    prisma.asset.groupBy({ by: ['type'], _count: { _all: true }, where: S(assetScope) }),
    prisma.asset.count({ where: S(assetScope) }),
    prisma.asset.count({ where: S(assetScope, { status: 'ASSIGNED' }) }),
    prisma.user.count({ where: S(userScope, { isActive: true }) }),
    prisma.subscription.findMany({ where: S(companyScope, { status: { in: ['ACTIVE', 'EXPIRING_SOON'] } }), select: { status: true, seats: true } }),
    prisma.ticket.count({ where: S(ticketScope, { slaBreached: true, status: { notIn: ['RESOLVED', 'CLOSED'] } }) }),
  ]);

  // One list of issues of both kinds.
  const issues = [
    ...tickets.map((t) => ({ id: t.id, kind: 'TICKET', number: t.ticketNo, subject: t.subject, category: t.category, priority: t.priority, status: t.status, createdAt: t.createdAt, resolvedAt: t.resolvedAt, by: t.requesterId })),
    ...reports.map((r) => ({
      id: r.id, kind: 'REPORT', number: r.reportNumber, subject: r.categoryLabel || String(r.description || '').slice(0, 80), category: r.categoryCode,
      priority: PRIORITY_OF_URGENCY[r.urgency] || 'MEDIUM', status: r.status, createdAt: r.createdAt, resolvedAt: r.resolvedAt || (r.status === 'CLOSED' ? r.closedAt : null), by: r.reporterId,
    })),
  ];
  const inWindow = (d, from, to = now) => d && new Date(d) >= from && new Date(d) <= to;
  const rangeStart = new Date(now.getTime() - range * DAY);
  const prevStart = new Date(now.getTime() - 2 * range * DAY);
  const raised = issues.filter((x) => inWindow(x.createdAt, rangeStart)).length;
  const raisedBefore = issues.filter((x) => inWindow(x.createdAt, prevStart, rangeStart)).length;
  const resolvedMonth = issues.filter((x) => inWindow(x.resolvedAt, monthStart)).length;
  const resolvedLast = issues.filter((x) => inWindow(x.resolvedAt, lastMonthStart, monthStart)).length;
  const open = [...openTickets.map((t) => statusGroup('TICKET', t.status)), ...openReports.map((r) => statusGroup('REPORT', r.status))];

  // Who raised the latest issues, by department.
  const latest = [...issues].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 8);
  const people = latest.length ? await prisma.user.findMany({ where: { id: { in: [...new Set(latest.map((x) => x.by).filter(Boolean))] } }, select: { id: true, firstName: true, lastName: true, department: { select: { name: true } } } }).catch(() => []) : [];
  const personOf = new Map(people.map((p) => [p.id, p]));

  return {
    range,
    cards: {
      openIssues: open.length,
      inProgress: open.filter((s) => s === 'IN_PROGRESS').length,
      raised, raisedChangePct: changePct(raised, raisedBefore),
      resolvedThisMonth: resolvedMonth, resolvedChangePct: changePct(resolvedMonth, resolvedLast),
      totalAssets, assignedAssets,
      activeUsers,
      activeLicences: licences.length, licenceSeats: licences.reduce((t, l) => t + (l.seats || 0), 0), expiringLicences: licences.filter((l) => l.status === 'EXPIRING_SOON').length,
      slaBreached,
    },
    trend: dailyTrend(issues, range, now),
    byCategory: categoryShares(issues.filter((x) => inWindow(x.createdAt, rangeStart))),
    assetStatus: assetRows(assetGroups),
    recent: latest.map((x) => {
      const p = personOf.get(x.by);
      return {
        id: x.id, number: x.number, subject: x.subject, priority: x.priority, status: statusGroup(x.kind, x.status), createdAt: x.createdAt,
        requestedBy: p?.department?.name || (p ? `${p.firstName || ''} ${p.lastName || ''}`.trim() : null), link: `/ict/issues/${x.id}`,
      };
    }),
  };
}
