/*
 * The period figures on the Road Patrol dashboard, from patrol inspections and
 * roadside assistance cases. Pure, so each sum is tested with plain rows.
 *
 *   patrols           inspections made in the period
 *   incidents         roadside assistance cases opened in the period
 *   complianceIssues  inspections that found a compliance concern
 *   responseMinutes   average time from a case being opened to patrol reaching
 *                     the truck (or, if not yet there, acknowledging it)
 *   coveragePercent   share of the trucks in coverage patrolled in the period
 */

const DAY = 864e5;
const inRange = (d, from, to) => d && new Date(d) >= from && new Date(d) < to;
const round1 = (n) => Math.round(n * 10) / 10;

/** A finding: anything other than a clear inspection. */
export const isFinding = (i) => i.outcome && i.outcome !== 'CLEAR';

export function periodFigures({ inspections, cases, coverageIds, from, to }) {
  const ins = inspections.filter((i) => inRange(i.createdAt, from, to));
  const cs = cases.filter((c) => inRange(c.createdAt, from, to));
  const waits = cs.map((c) => {
    const reached = c.arrivedAt || c.acknowledgedAt;
    return reached ? (new Date(reached) - new Date(c.createdAt)) / 60000 : null;
  }).filter((m) => m != null && m >= 0);
  const patrolled = new Set(ins.map((i) => i.vehicleId).filter((id) => coverageIds.has(id)));
  return {
    patrols: ins.length,
    incidents: cs.length,
    complianceIssues: ins.filter((i) => i.complianceConcern).length,
    findings: ins.filter(isFinding).length,
    responseMinutes: waits.length ? Math.round(waits.reduce((s, m) => s + m, 0) / waits.length) : null,
    coveragePercent: coverageIds.size ? round1((patrolled.size / coverageIds.size) * 100) : null,
  };
}

/** Coverage built up across the period: by each day, the share of coverage trucks patrolled so far. */
export function coverageSeries({ inspections, coverageIds, from, to }) {
  if (!coverageIds.size) return [];
  const days = Math.max(1, Math.ceil((to - from) / DAY));
  const step = Math.max(1, Math.ceil(days / 11));
  const ends = [];
  for (let d = step; d < days; d += step) ends.push(new Date(from.getTime() + d * DAY));
  ends.push(to);
  return ends.map((end) => {
    const seen = new Set(inspections.filter((i) => inRange(i.createdAt, from, end) && coverageIds.has(i.vehicleId)).map((i) => i.vehicleId));
    return { date: new Date(end.getTime() - 1).toISOString().slice(0, 10), percent: round1((seen.size / coverageIds.size) * 100) };
  });
}

/** Today, for each truck in coverage: not yet patrolled, clear, with findings, or escalated. */
export function todayBreakdown({ inspections, coverageIds, since }) {
  const latest = new Map();
  for (const i of inspections) {
    if (!coverageIds.has(i.vehicleId) || new Date(i.createdAt) < since) continue;
    const prev = latest.get(i.vehicleId);
    if (!prev || new Date(i.createdAt) > new Date(prev.createdAt)) latest.set(i.vehicleId, i);
  }
  const out = { total: coverageIds.size, notYet: 0, clear: 0, findings: 0, escalated: 0 };
  for (const id of coverageIds) {
    const i = latest.get(id);
    if (!i) out.notYet += 1;
    else if (i.escalated || i.outcome === 'ESCALATED') out.escalated += 1;
    else if (isFinding(i)) out.findings += 1;
    else out.clear += 1;
  }
  return out;
}

/** Follow-ups split: open findings, verification still to do, and overdue. */
export function followUpSplit(followUps, now = new Date()) {
  const overdue = followUps.filter((f) => f.followUpDueAt && new Date(f.followUpDueAt) < now).length;
  return { open: followUps.length, pendingVerification: followUps.length - overdue, overdue };
}

/** Each truck's last patrol and its findings in the period. */
export function truckPatrolFacts(inspections, from) {
  const facts = new Map();
  for (const i of inspections) {
    if (!i.vehicleId) continue;
    const f = facts.get(i.vehicleId) || { lastPatrolAt: null, findings: 0 };
    if (!f.lastPatrolAt || new Date(i.createdAt) > new Date(f.lastPatrolAt)) f.lastPatrolAt = i.createdAt;
    if (new Date(i.createdAt) >= from && isFinding(i)) f.findings += 1;
    facts.set(i.vehicleId, f);
  }
  return facts;
}

export const pctChange = (now, before) => (now == null || before == null || !before ? null : round1(((now - before) / Math.abs(before)) * 100));
export const ppChange = (now, before) => (now == null || before == null ? null : round1(now - before));
