/*
 * Executive Dashboard (E-Office spec phase 3, §13): counted from the records
 * themselves, never stored figures.
 *
 * Who sees it: the Super Admin, Group CEO, Group CFO, General Manager and HR
 * Manager see their companies; a department's manager (Department.managerId)
 * sees their own department. Filters: dates, company, department, person —
 * each checked against what the viewer may see. Every KPI drills down to its
 * records (analyticsRecords); confidential documents and letters show their
 * number only.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { accessibleCompanyIds, canAccessCompany } from '../../utils/companyScope.js';
import { ownRole, personName } from './stamps.service.js';
import { forDepartment } from './knowledge.service.js';

export const ANALYTICS_ROLES = ['SUPER_ADMIN', 'GCEO', 'GCFO', 'GENERAL_MANAGER', 'HR_MANAGER'];
const AWAITING = ['AWAITING_SIGNATURE', 'PARTIALLY_SIGNED', 'AWAITING_STAMP'];
const TASK_OPEN = ['TODO', 'IN_PROGRESS'];
const SR_OPEN = ['SUBMITTED', 'ASSIGNED', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'AWAITING_APPROVAL', 'REOPENED'];
const CORR_OPEN = ['OPEN', 'IN_PROGRESS'];
const DAY = 86400000;
const HOUR = 3600000;

export const KPIS = {
  awaitingApproval: 'Documents awaiting approval',
  awaitingSignature: 'Documents awaiting signature',
  processingHours: 'Average document processing time',
  openCorrespondence: 'Outstanding correspondence',
  overdueCorrespondence: 'Overdue correspondence responses',
  activeTasks: 'Active tasks',
  overdueTasks: 'Overdue tasks',
  completionRate: 'Task completion rate',
  actionPoints: 'Outstanding meeting action points',
  openRequests: 'Open service requests',
  slaCompliance: 'Service-level compliance',
  upcomingMeetings: 'Upcoming meetings',
  ackRate: 'Policy acknowledgement rate',
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Who may look, and over what: { companyWhere, companies, departments (null = all), people (null = no person filter) }. */
export async function scopeFor(user, { companyId, departmentId, userId } = {}) {
  const exec = ANALYTICS_ROLES.includes(ownRole(user));
  const managed = exec ? [] : await prisma.department.findMany({ where: { managerId: user.id }, select: { id: true, name: true } });
  if (!exec && !managed.length) throw ApiError.forbidden('The executive dashboard is for management.');
  let companyWhere;
  let companies;
  if (companyId) {
    if (!(await canAccessCompany(user, String(companyId)))) throw ApiError.forbidden('Not one of your companies.');
    companyWhere = { companyId: String(companyId) };
    companies = [String(companyId)];
  } else {
    const ids = await accessibleCompanyIds(user);
    companyWhere = ids === 'ALL' ? {} : { companyId: { in: ids } };
    companies = ids;
  }
  let departments = exec ? null : managed.map((d) => d.id);
  if (departmentId) {
    if (departments && !departments.includes(String(departmentId))) throw ApiError.forbidden('Not your department.');
    departments = [String(departmentId)];
  }
  let people = null;
  if (departments || userId) {
    const userWhere = { ...(companies === 'ALL' ? {} : { OR: [{ companyId: { in: companies } }, { companies: { some: { id: { in: companies } } } }] }) };
    if (departments) userWhere.departmentId = { in: departments };
    if (userId) userWhere.id = String(userId);
    people = (await prisma.user.findMany({ where: userWhere, select: { id: true }, take: 5000 })).map((u) => u.id);
    if (userId && !people.length) throw ApiError.forbidden('That person is outside what you can see.');
  }
  return { exec, companyWhere, companies, departments, people, managed };
}

function period({ from, to } = {}, now = new Date()) {
  const end = DATE.test(String(to || '')) ? new Date(`${to}T23:59:59.999Z`) : now;
  const start = DATE.test(String(from || '')) ? new Date(`${from}T00:00:00Z`) : new Date(end.getTime() - 30 * DAY);
  if (start > end) throw ApiError.badRequest('The start date is after the end date.');
  if (end - start > 366 * DAY) throw ApiError.badRequest('Choose at most a year.');
  return { start, end };
}

const by = (people, field) => (people ? { [field]: { in: people } } : {});
const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : null);

/** Weekly buckets between two dates (pure). */
export function weeks(start, end) {
  const out = [];
  for (let t = start.getTime(); t < end.getTime() && out.length < 60; t += 7 * DAY) out.push({ from: new Date(t), to: new Date(Math.min(t + 7 * DAY, end.getTime())) });
  return out;
}
export function bucket(dates, buckets) {
  const counts = buckets.map(() => 0);
  for (const d of dates) {
    const t = new Date(d).getTime();
    const i = buckets.findIndex((b) => t >= b.from.getTime() && t < b.to.getTime());
    if (i >= 0) counts[i] += 1;
  }
  return counts;
}

async function ackRate(s) {
  const docs = await prisma.knowledgeDocument.findMany({ where: { ...s.companyWhere, status: 'PUBLISHED', requiresAck: true, ackVersion: { not: null } }, select: { id: true, companyId: true, departmentIds: true, ackVersion: true }, take: 500 });
  if (!docs.length) return { done: 0, needed: 0 };
  const companyIds = [...new Set(docs.map((d) => d.companyId))];
  const users = await prisma.user.findMany({ where: { isActive: true, companyId: { in: companyIds }, ...(s.people ? { id: { in: s.people } } : {}) }, select: { id: true, companyId: true, departmentId: true }, take: 10000 });
  const acks = await prisma.knowledgeAcknowledgement.findMany({ where: { documentId: { in: docs.map((d) => d.id) } }, select: { documentId: true, version: true, userId: true } });
  const have = new Set(acks.map((a) => `${a.documentId}:${a.version}:${a.userId}`));
  let needed = 0;
  let done = 0;
  for (const d of docs) {
    for (const u of users) {
      if (u.companyId !== d.companyId || !forDepartment(d, u.departmentId)) continue;
      needed += 1;
      if (have.has(`${d.id}:${d.ackVersion}:${u.id}`)) done += 1;
    }
  }
  return { done, needed };
}

export async function analytics(user, query = {}, now = new Date()) {
  const s = await scopeFor(user, query);
  const { start, end } = period(query, now);
  const cw = s.companyWhere;
  const P = s.people;
  const [
    inReview, noticesPending, kbPending, awaitingSign, completedDocs, openCorr, overdueCorr, activeTasks, overdueTasks,
    dueTasks, actionPoints, openSr, resolvedSr, meetings, ack,
  ] = await Promise.all([
    prisma.composedDocument.count({ where: { ...cw, status: 'IN_REVIEW', ...by(P, 'createdById') } }),
    prisma.officeNotice.count({ where: { ...cw, status: 'PENDING_APPROVAL', ...by(P, 'authorId') } }),
    prisma.knowledgeVersion.count({ where: { status: 'PENDING_APPROVAL', document: { ...cw }, ...by(P, 'createdById') } }),
    prisma.signDocument.count({ where: { ...cw, status: { in: AWAITING }, ...(P ? { steps: { some: { status: 'PENDING', signerId: { in: P } } } } : {}) } }),
    prisma.signDocument.findMany({ where: { ...cw, status: 'COMPLETED', completedAt: { gte: start, lte: end }, submittedAt: { not: null }, ...by(P, 'requesterId') }, select: { submittedAt: true, completedAt: true }, take: 20000 }),
    prisma.correspondence.count({ where: { ...cw, status: { in: CORR_OPEN }, disposedAt: null, archivedAt: null, ...by(P, 'ownerId') } }),
    prisma.correspondence.count({ where: { ...cw, status: { in: CORR_OPEN }, disposedAt: null, replyNeeded: true, dueDate: { lt: now }, ...by(P, 'ownerId') } }),
    prisma.officeTask.count({ where: { ...cw, status: { in: TASK_OPEN }, ...by(P, 'assigneeId') } }),
    prisma.officeTask.count({ where: { ...cw, status: { in: TASK_OPEN }, dueDate: { lt: now }, ...by(P, 'assigneeId') } }),
    prisma.officeTask.findMany({ where: { ...cw, status: { not: 'CANCELLED' }, dueDate: { gte: start, lte: end }, ...by(P, 'assigneeId') }, select: { status: true, completedAt: true, dueDate: true }, take: 20000 }),
    prisma.officeTask.count({ where: { ...cw, sourceModule: 'MEETING', status: { in: TASK_OPEN }, ...by(P, 'assigneeId') } }),
    prisma.officeServiceRequest.count({ where: { ...cw, status: { in: SR_OPEN }, ...(P ? { OR: [{ requesterId: { in: P } }, { assigneeId: { in: P } }] } : {}) } }),
    prisma.officeServiceRequest.findMany({ where: { ...cw, resolvedAt: { gte: start, lte: end }, ...(P ? { OR: [{ requesterId: { in: P } }, { assigneeId: { in: P } }] } : {}) }, select: { resolvedAt: true, resolutionDueAt: true }, take: 20000 }),
    prisma.officeMeeting.count({ where: { ...cw, status: 'SCHEDULED', start: { gte: now, lte: new Date(now.getTime() + 7 * DAY) }, ...(P ? { OR: [{ organizerId: { in: P } }, { participants: { some: { userId: { in: P } } } }] } : {}) } }),
    ackRate(s),
  ]);
  const hours = completedDocs.map((d) => (d.completedAt - d.submittedAt) / HOUR).filter((h) => h >= 0);
  const doneOnTime = dueTasks.filter((t) => t.status === 'DONE').length;
  const onTime = resolvedSr.filter((r) => r.resolvedAt <= r.resolutionDueAt).length;
  const kpis = {
    awaitingApproval: inReview + noticesPending + kbPending,
    awaitingSignature: awaitingSign,
    processingHours: hours.length ? Math.round((hours.reduce((a, b) => a + b, 0) / hours.length) * 10) / 10 : null,
    openCorrespondence: openCorr,
    overdueCorrespondence: overdueCorr,
    activeTasks,
    overdueTasks,
    completionRate: pct(doneOnTime, dueTasks.length),
    actionPoints,
    openRequests: openSr,
    slaCompliance: pct(onTime, resolvedSr.length),
    upcomingMeetings: meetings,
    ackRate: pct(ack.done, ack.needed),
  };
  const detail = {
    processed: hours.length, tasksDue: dueTasks.length, tasksDone: doneOnTime, resolved: resolvedSr.length, resolvedOnTime: onTime, acknowledged: ack.done, ackNeeded: ack.needed,
  };
  const [work, trend, bottlenecks] = await Promise.all([openWorkByPerson(s, now), trendOf(s, start, end), bottlenecksOf(s, now)]);
  const users = await usersOf([...work.keys()]);
  const departments = byDepartment(work, users);
  const workload = workloadOf(work, users);
  return {
    period: { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) },
    scope: { exec: s.exec, departments: s.managed.length ? s.managed : null },
    kpis, detail, labels: KPIS, departments, workload, trend, bottlenecks,
  };
}

/* ── Analytics ────────────────────────────────────────────────────────── */

async function openWorkByPerson(s, now) {
  const cw = s.companyWhere;
  const P = s.people;
  const [tasks, late, steps, corr, corrLate, sr, srLate] = await Promise.all([
    prisma.officeTask.groupBy({ by: ['assigneeId'], where: { ...cw, status: { in: TASK_OPEN }, ...by(P, 'assigneeId') }, _count: true }),
    prisma.officeTask.groupBy({ by: ['assigneeId'], where: { ...cw, status: { in: TASK_OPEN }, dueDate: { lt: now }, ...by(P, 'assigneeId') }, _count: true }),
    prisma.signStep.groupBy({ by: ['signerId'], where: { status: 'PENDING', signerId: P ? { in: P } : { not: null }, document: { ...cw, status: { in: AWAITING } } }, _count: true }),
    prisma.correspondence.groupBy({ by: ['ownerId'], where: { ...cw, status: { in: CORR_OPEN }, disposedAt: null, ownerId: P ? { in: P } : { not: null } }, _count: true }),
    prisma.correspondence.groupBy({ by: ['ownerId'], where: { ...cw, status: { in: CORR_OPEN }, disposedAt: null, replyNeeded: true, dueDate: { lt: now }, ownerId: P ? { in: P } : { not: null } }, _count: true }),
    prisma.officeServiceRequest.groupBy({ by: ['assigneeId'], where: { ...cw, status: { in: SR_OPEN }, assigneeId: P ? { in: P } : { not: null } }, _count: true }),
    prisma.officeServiceRequest.groupBy({ by: ['assigneeId'], where: { ...cw, status: { in: SR_OPEN }, resolutionDueAt: { lt: now }, assigneeId: P ? { in: P } : { not: null } }, _count: true }),
  ]);
  const map = new Map();
  const n = (r) => (typeof r._count === 'number' ? r._count : r._count?._all || 0);
  const add = (rows, key, field) => {
    for (const r of rows) {
      if (!r[key]) continue;
      const p = map.get(r[key]) || { tasks: 0, overdueTasks: 0, signatures: 0, correspondence: 0, overdueCorrespondence: 0, requests: 0, overdueRequests: 0 };
      p[field] += n(r);
      map.set(r[key], p);
    }
  };
  add(tasks, 'assigneeId', 'tasks'); add(late, 'assigneeId', 'overdueTasks'); add(steps, 'signerId', 'signatures');
  add(corr, 'ownerId', 'correspondence'); add(corrLate, 'ownerId', 'overdueCorrespondence'); add(sr, 'assigneeId', 'requests'); add(srLate, 'assigneeId', 'overdueRequests');
  return map;
}

async function usersOf(ids) {
  const rows = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, jobTitle: true, departmentId: true, department: { select: { name: true } } } }) : [];
  return new Map(rows.map((u) => [u.id, u]));
}

const overdueOf = (p) => p.overdueTasks + p.overdueCorrespondence + p.overdueRequests;
const openOf = (p) => p.tasks + p.signatures + p.correspondence + p.requests;

function byDepartment(map, users) {
  const out = new Map();
  for (const [id, p] of map) {
    const u = users.get(id);
    const key = u?.departmentId || 'none';
    const d = out.get(key) || { departmentId: u?.departmentId || null, name: u?.department?.name || 'No department', open: 0, overdue: 0, tasks: 0, overdueTasks: 0, signatures: 0, correspondence: 0, requests: 0, people: 0 };
    d.open += openOf(p); d.overdue += overdueOf(p); d.tasks += p.tasks; d.overdueTasks += p.overdueTasks; d.signatures += p.signatures; d.correspondence += p.correspondence; d.requests += p.requests; d.people += 1;
    out.set(key, d);
  }
  return [...out.values()].sort((a, b) => b.overdue - a.overdue || b.open - a.open);
}

function workloadOf(map, users) {
  const rows = [...map.entries()].map(([id, p]) => {
    const u = users.get(id);
    return { userId: id, name: u ? personName(u) : '—', jobTitle: u?.jobTitle || null, department: u?.department?.name || null, open: openOf(p), overdue: overdueOf(p), ...p };
  });
  return {
    busiest: [...rows].sort((a, b) => b.open - a.open).slice(0, 10),
    overdue: rows.filter((r) => r.overdue > 0).sort((a, b) => b.overdue - a.overdue).slice(0, 10),
  };
}

async function trendOf(s, start, end) {
  const cw = s.companyWhere;
  const P = s.people;
  const buckets = weeks(start, end);
  const [docs, tasks, requests, letters] = await Promise.all([
    prisma.signDocument.findMany({ where: { ...cw, completedAt: { gte: start, lte: end }, ...by(P, 'requesterId') }, select: { completedAt: true }, take: 20000 }),
    prisma.officeTask.findMany({ where: { ...cw, status: 'DONE', completedAt: { gte: start, lte: end }, ...by(P, 'assigneeId') }, select: { completedAt: true }, take: 20000 }),
    prisma.officeServiceRequest.findMany({ where: { ...cw, resolvedAt: { gte: start, lte: end }, ...(P ? { assigneeId: { in: P } } : {}) }, select: { resolvedAt: true }, take: 20000 }),
    prisma.correspondence.findMany({ where: { ...cw, registeredAt: { gte: start, lte: end }, ...(P ? { ownerId: { in: P } } : {}) }, select: { registeredAt: true }, take: 20000 }),
  ]);
  return {
    weeks: buckets.map((b) => b.from.toISOString().slice(0, 10)),
    documentsSigned: bucket(docs.map((d) => d.completedAt), buckets),
    tasksDone: bucket(tasks.map((t) => t.completedAt), buckets),
    requestsResolved: bucket(requests.map((r) => r.resolvedAt), buckets),
    correspondenceRegistered: bucket(letters.map((l) => l.registeredAt), buckets),
  };
}

async function bottlenecksOf(s, now) {
  const cw = s.companyWhere;
  const P = s.people;
  const [steps, reviews] = await Promise.all([
    prisma.signStep.findMany({ where: { status: 'PENDING', signerId: P ? { in: P } : { not: null }, document: { ...cw, status: { in: AWAITING } } }, select: { signerId: true, document: { select: { submittedAt: true, createdAt: true } } }, take: 5000 }),
    prisma.composedReview.findMany({ where: { status: 'PENDING', ...(P ? { reviewerId: { in: P } } : {}), document: { ...cw, status: 'IN_REVIEW' } }, select: { reviewerId: true, round: true, document: { select: { submittedAt: true, reviewRound: true } } }, take: 5000 }),
  ]);
  const agg = (rows, key, at, kind) => {
    const m = new Map();
    for (const r of rows) {
      const since = at(r);
      if (!since) continue;
      const hours = (now - new Date(since)) / HOUR;
      const x = m.get(r[key]) || { userId: r[key], kind, waiting: 0, oldestHours: 0, totalHours: 0 };
      x.waiting += 1; x.totalHours += hours; x.oldestHours = Math.max(x.oldestHours, hours);
      m.set(r[key], x);
    }
    return [...m.values()];
  };
  const rows = [
    ...agg(steps, 'signerId', (r) => r.document.submittedAt || r.document.createdAt, 'SIGNATURE'),
    ...agg(reviews.filter((r) => r.round === r.document.reviewRound), 'reviewerId', (r) => r.document.submittedAt, 'REVIEW'),
  ].sort((a, b) => b.oldestHours - a.oldestHours).slice(0, 10);
  const users = await usersOf(rows.map((r) => r.userId));
  return rows.map((r) => ({ ...r, name: users.get(r.userId) ? personName(users.get(r.userId)) : '—', department: users.get(r.userId)?.department?.name || null, oldestHours: Math.round(r.oldestHours), averageHours: Math.round(r.totalHours / r.waiting) }));
}

/* ── Drill-down ───────────────────────────────────────────────────────── */

const row = (o) => ({ id: o.id, ref: o.ref, title: o.title, person: o.person || null, status: o.status || null, due: o.due || null, since: o.since || null, link: o.link || null, kind: o.kind });

export async function analyticsRecords(user, query = {}, now = new Date()) {
  const kpi = String(query.kpi || '');
  if (!(kpi in KPIS)) throw ApiError.badRequest('Choose a figure.');
  const s = await scopeFor(user, query);
  const { start, end } = period(query, now);
  const cw = s.companyWhere;
  const P = s.people;
  const take = 200;
  let rows = [];
  let peopleIds = [];
  if (kpi === 'awaitingApproval') {
    const [docs, notices, kb] = await Promise.all([
      prisma.composedDocument.findMany({ where: { ...cw, status: 'IN_REVIEW', ...by(P, 'createdById') }, select: { id: true, reference: true, title: true, confidential: true, createdById: true, submittedAt: true }, take }),
      prisma.officeNotice.findMany({ where: { ...cw, status: 'PENDING_APPROVAL', ...by(P, 'authorId') }, select: { id: true, number: true, title: true, authorId: true, approverId: true, updatedAt: true }, take }),
      prisma.knowledgeVersion.findMany({ where: { status: 'PENDING_APPROVAL', document: { ...cw }, ...by(P, 'createdById') }, select: { id: true, version: true, approverId: true, updatedAt: true, document: { select: { id: true, number: true, title: true } } }, take }),
    ]);
    peopleIds = [...docs.map((d) => d.createdById), ...notices.map((n) => n.approverId), ...kb.map((v) => v.approverId)];
    rows = [
      ...docs.map((d) => ({ kind: 'Review', id: d.id, ref: d.reference, title: d.confidential ? 'Confidential' : d.title, person: d.createdById, since: d.submittedAt, link: `/doc-centre/compose/${d.id}` })),
      ...notices.map((n) => ({ kind: 'Notice', id: n.id, ref: n.number, title: n.title, person: n.approverId, since: n.updatedAt, link: `/doc-centre/notices/manage?open=${n.id}` })),
      ...kb.map((v) => ({ kind: 'Policy', id: v.document.id, ref: `${v.document.number} v${v.version}`, title: v.document.title, person: v.approverId, since: v.updatedAt, link: `/doc-centre/knowledge/manage?open=${v.document.id}` })),
    ];
  } else if (kpi === 'awaitingSignature' || kpi === 'processingHours') {
    const where = kpi === 'awaitingSignature'
      ? { ...cw, status: { in: AWAITING }, ...(P ? { steps: { some: { status: 'PENDING', signerId: { in: P } } } } : {}) }
      : { ...cw, status: 'COMPLETED', completedAt: { gte: start, lte: end }, ...by(P, 'requesterId') };
    const docs = await prisma.signDocument.findMany({ where, select: { id: true, number: true, title: true, confidential: true, status: true, deadline: true, submittedAt: true, completedAt: true, requesterId: true, steps: { where: { status: 'PENDING' }, select: { signerId: true } } }, orderBy: { submittedAt: 'asc' }, take });
    peopleIds = docs.flatMap((d) => [d.requesterId, ...d.steps.map((x) => x.signerId)]);
    rows = docs.map((d) => ({ kind: 'Document', id: d.id, ref: d.number, title: d.confidential ? 'Confidential' : d.title, person: kpi === 'awaitingSignature' ? d.steps[0]?.signerId : d.requesterId, status: kpi === 'processingHours' ? `${Math.round(((d.completedAt - d.submittedAt) / HOUR) * 10) / 10} h` : d.status, due: d.deadline, since: d.submittedAt, link: `/doc-centre/documents/${d.id}` }));
  } else if (kpi === 'openCorrespondence' || kpi === 'overdueCorrespondence') {
    const where = { ...cw, status: { in: CORR_OPEN }, disposedAt: null, ...by(P, 'ownerId'), ...(kpi === 'overdueCorrespondence' ? { replyNeeded: true, dueDate: { lt: now } } : { archivedAt: null }) };
    const list = await prisma.correspondence.findMany({ where, select: { id: true, number: true, subject: true, confidential: true, ownerId: true, dueDate: true, stage: true, registeredAt: true }, orderBy: { dueDate: { sort: 'asc', nulls: 'last' } }, take });
    peopleIds = list.map((c) => c.ownerId);
    rows = list.map((c) => ({ kind: 'Correspondence', id: c.id, ref: c.number, title: c.confidential ? 'Confidential' : c.subject, person: c.ownerId, status: c.stage, due: c.dueDate, since: c.registeredAt, link: `/doc-centre/correspondence/${c.id}` }));
  } else if (['activeTasks', 'overdueTasks', 'completionRate', 'actionPoints'].includes(kpi)) {
    const where = { ...cw, ...by(P, 'assigneeId') };
    if (kpi === 'activeTasks') where.status = { in: TASK_OPEN };
    if (kpi === 'overdueTasks') Object.assign(where, { status: { in: TASK_OPEN }, dueDate: { lt: now } });
    if (kpi === 'completionRate') Object.assign(where, { status: { not: 'CANCELLED' }, dueDate: { gte: start, lte: end } });
    if (kpi === 'actionPoints') Object.assign(where, { status: { in: TASK_OPEN }, sourceModule: 'MEETING' });
    const list = await prisma.officeTask.findMany({ where, select: { id: true, number: true, title: true, assigneeId: true, status: true, dueDate: true, createdAt: true }, orderBy: { dueDate: { sort: 'asc', nulls: 'last' } }, take });
    peopleIds = list.map((t) => t.assigneeId);
    rows = list.map((t) => ({ kind: 'Task', id: t.id, ref: t.number, title: t.title, person: t.assigneeId, status: t.status, due: t.dueDate, since: t.createdAt, link: `/doc-centre/team-tasks?open=${t.id}` }));
  } else if (kpi === 'openRequests' || kpi === 'slaCompliance') {
    const who = P ? { OR: [{ requesterId: { in: P } }, { assigneeId: { in: P } }] } : {};
    const where = kpi === 'openRequests' ? { ...cw, status: { in: SR_OPEN }, ...who } : { ...cw, resolvedAt: { gte: start, lte: end }, ...who };
    const list = await prisma.officeServiceRequest.findMany({ where, select: { id: true, number: true, subject: true, assigneeId: true, requesterId: true, status: true, resolutionDueAt: true, resolvedAt: true, createdAt: true }, orderBy: { resolutionDueAt: 'asc' }, take });
    peopleIds = list.map((r) => r.assigneeId || r.requesterId);
    rows = list.map((r) => ({ kind: 'Service request', id: r.id, ref: r.number, title: r.subject, person: r.assigneeId || r.requesterId, status: kpi === 'slaCompliance' ? (r.resolvedAt <= r.resolutionDueAt ? 'On time' : 'Late') : r.status, due: r.resolutionDueAt, since: r.createdAt, link: `/doc-centre/service-desk?open=${r.id}` }));
  } else if (kpi === 'upcomingMeetings') {
    const list = await prisma.officeMeeting.findMany({ where: { ...cw, status: 'SCHEDULED', start: { gte: now, lte: new Date(now.getTime() + 7 * DAY) }, ...(P ? { OR: [{ organizerId: { in: P } }, { participants: { some: { userId: { in: P } } } }] } : {}) }, select: { id: true, number: true, title: true, organizerId: true, start: true, status: true }, orderBy: { start: 'asc' }, take });
    peopleIds = list.map((m) => m.organizerId);
    rows = list.map((m) => ({ kind: 'Meeting', id: m.id, ref: m.number, title: m.title, person: m.organizerId, status: m.status, due: m.start, link: `/doc-centre/meetings?open=${m.id}` }));
  } else if (kpi === 'ackRate') {
    const docs = await prisma.knowledgeDocument.findMany({ where: { ...cw, status: 'PUBLISHED', requiresAck: true, ackVersion: { not: null } }, select: { id: true, number: true, title: true, ownerId: true, ackVersion: true, effectiveDate: true, _count: { select: { acknowledgements: true } } }, take });
    peopleIds = docs.map((d) => d.ownerId);
    rows = docs.map((d) => ({ kind: 'Policy', id: d.id, ref: `${d.number} v${d.ackVersion}`, title: d.title, person: d.ownerId, since: d.effectiveDate, link: `/doc-centre/knowledge/manage?open=${d.id}` }));
  }
  const users = await usersOf([...new Set(peopleIds.filter(Boolean))]);
  return { kpi, label: KPIS[kpi], rows: rows.map((r) => row({ ...r, person: r.person && users.get(r.person) ? personName(users.get(r.person)) : null })) };
}

/** Filter choices: companies, departments and (for one department) people the viewer may pick. */
export async function analyticsOptions(user, { companyId, departmentId } = {}) {
  const s = await scopeFor(user, { companyId });
  const companies = s.companies === 'ALL'
    ? await prisma.company.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } })
    : await prisma.company.findMany({ where: { id: { in: s.companies } }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  const departments = s.departments
    ? s.managed
    : await prisma.department.findMany({ where: s.companies === 'ALL' ? {} : { OR: [{ companyId: null }, { companyId: { in: s.companies } }] }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  let people = [];
  const dept = departmentId || (s.departments?.length === 1 ? s.departments[0] : null);
  if (dept && departments.some((d) => d.id === dept)) {
    const rows = await prisma.user.findMany({ where: { departmentId: dept, isActive: true, ...(s.companies === 'ALL' ? {} : { companyId: { in: s.companies } }) }, select: { id: true, firstName: true, lastName: true }, orderBy: { firstName: 'asc' }, take: 300 });
    people = rows.map((u) => ({ id: u.id, name: personName(u) }));
  }
  return { companies, departments, people, kpis: KPIS };
}
