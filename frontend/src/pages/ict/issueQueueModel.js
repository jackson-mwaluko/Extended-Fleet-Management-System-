/*
 * The ICT issue queue's figures and filters, computed from the merged list of
 * legacy tickets and unified ICT issues (pure, so it is tested directly).
 */
import { CLOSED_ISSUE_STATUSES } from '../../utils/issueCompatibility.js';

export const IN_PROGRESS_STATUSES = new Set(['ACKNOWLEDGED', 'ASSIGNED', 'IN_PROGRESS', 'UNDER_INVESTIGATION', 'WAITING_REPORTER', 'WAITING_USER']);

const time = (d) => (d ? new Date(d).getTime() : NaN);
export const isOpen = (i) => !CLOSED_ISSUE_STATUSES.has(i.status);
export const isResolved = (i) => i.status === 'RESOLVED' || i.status === 'CLOSED';
export const resolvedAtOf = (i) => i.resolvedAt || i.closedAt || i.raw?.resolvedAt || i.raw?.closedAt || null;

/** Open and past its resolution time (or already flagged as breached). */
export function isOverdue(i, now = Date.now()) {
  if (!isOpen(i)) return false;
  return !!i.slaBreached || (!!i.resolutionDueAt && time(i.resolutionDueAt) < now);
}

/** Resolved by its due time; null when there was no due time or it is not resolved. */
export function metSla(i) {
  if (!isResolved(i) || !i.resolutionDueAt) return null;
  const done = resolvedAtOf(i);
  if (done) return time(done) <= time(i.resolutionDueAt);
  return !i.slaBreached;
}

const monthStart = (now, back = 0) => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth() - back, 1).getTime(); };
const inRange = (t, from, to) => Number.isFinite(t) && t >= from && t < to;
export const changePct = (cur, prev) => (prev ? Math.round(((cur - prev) / prev) * 100) : null);

/** The five headline figures, each with its change against last month where it has one. */
export function queueSummary(issues, now = Date.now()) {
  const thisMonth = monthStart(now);
  const lastMonth = monthStart(now, 1);
  const end = now + 1;
  const raised = (from, to) => issues.filter((i) => inRange(time(i.createdAt), from, to)).length;
  const resolvedIn = (from, to) => issues.filter((i) => isResolved(i) && inRange(time(resolvedAtOf(i) || i.updatedAt), from, to));
  const slaPct = (list) => {
    const judged = list.map(metSla).filter((v) => v !== null);
    return judged.length ? Math.round((judged.filter(Boolean).length / judged.length) * 100) : null;
  };
  const resolvedNow = resolvedIn(thisMonth, end);
  const resolvedBefore = resolvedIn(lastMonth, thisMonth);
  const sla = slaPct(resolvedNow);
  const slaBefore = slaPct(resolvedBefore);
  return {
    open: issues.filter(isOpen).length,
    raisedChangePct: changePct(raised(thisMonth, end), raised(lastMonth, thisMonth)),
    resolvedThisMonth: resolvedNow.length,
    resolvedChangePct: changePct(resolvedNow.length, resolvedBefore.length),
    inProgress: issues.filter((i) => IN_PROGRESS_STATUSES.has(i.status)).length,
    overdue: issues.filter((i) => isOverdue(i, now)).length,
    slaPct: sla,
    slaChangePts: sla != null && slaBefore != null ? sla - slaBefore : null,
  };
}

/** The pill tabs: which issues each one shows. */
export const TABS = [
  { key: 'all', label: 'All issues', test: () => true },
  { key: 'open', label: 'Open', test: isOpen },
  { key: 'progress', label: 'In progress', test: (i) => IN_PROGRESS_STATUSES.has(i.status) },
  { key: 'resolved', label: 'Resolved', test: isResolved },
  { key: 'overdue', label: 'Overdue', test: (i, now) => isOverdue(i, now) },
];

export const PERIODS = [
  { key: '', label: 'Any time' },
  { key: 'today', label: 'Today' },
  { key: '7', label: 'Last 7 days' },
  { key: '30', label: 'Last 30 days' },
  { key: 'month', label: 'This month' },
];

/** Raised within the chosen period. */
export function inPeriod(i, period, now = Date.now()) {
  if (!period) return true;
  const t = time(i.createdAt);
  const d = new Date(now);
  if (period === 'today') return t >= new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  if (period === 'month') return t >= monthStart(now);
  return t >= now - Number(period) * 86400000;
}

export const assigneeKey = (i) => i.assignee?.id || (i.assignee ? `${i.assignee.firstName} ${i.assignee.lastName}` : 'UNASSIGNED');
export const assigneeName = (i) => (i.assignee ? `${i.assignee.firstName || ''} ${i.assignee.lastName || ''}`.trim() : 'Unassigned');

/** The people issues are assigned to, for the Assignee filter, with Unassigned first. */
export function assigneeOptions(issues) {
  const seen = new Map();
  issues.forEach((i) => { if (i.assignee) seen.set(assigneeKey(i), assigneeName(i)); });
  return [['UNASSIGNED', 'Unassigned'], ...[...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]))];
}
