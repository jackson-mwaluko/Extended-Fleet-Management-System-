/*
 * E-Office escalation rules and the daily action summary (spec phase 3, §17).
 *
 * Every hour (scheduler.js, claimed once across servers): for each company
 * with E-Office on, each enabled rule (officeSettings.service.js) finds the
 * records overdue by at least its hours and tells the chosen people: the
 * responsible person's managers, the department head (service requests),
 * whoever raised it, or chosen roles. The responsible person is told it was
 * raised.
 *
 * OfficeEscalation keeps, per record, how many times it was escalated and
 * when: a rule escalates at most its number of times, at its interval. A row
 * is claimed with a conditional update before anyone is told, so two servers
 * never escalate the same record twice; when telling fails the claim is
 * undone and lastError kept, and the next run tries again.
 *
 * Reminders to the responsible person themselves stay with each feature's
 * own jobs; this is the step above them.
 */
import prisma from '../../config/prisma.js';
import logger from '../../config/logger.js';
import { notify } from '../notification.service.js';
import { getModuleVisibility } from '../moduleVisibility.service.js';
import { OFFICE_TZ, managersOf, peopleById, zonedDay, zonedInstant } from './office.shared.js';
import { settingsFor } from './officeSettings.service.js';
import { DEPARTMENT_HEADS } from './serviceDesk.service.js';

const HOUR = 3600000;
const AWAITING = ['AWAITING_SIGNATURE', 'PARTIALLY_SIGNED', 'AWAITING_STAMP'];
const SR_OPEN = ['SUBMITTED', 'ASSIGNED', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'REOPENED'];
const TASK_OPEN = ['TODO', 'IN_PROGRESS'];

const inCompany = (companyId) => ({ OR: [{ companyId }, { allCompanies: true }, { companies: { some: { id: companyId } } }] });

async function companiesWithOffice() {
  const rows = await prisma.company.findMany({ select: { id: true } });
  const out = [];
  for (const c of rows) if ((await getModuleVisibility(c.id)).documents !== false) out.push(c.id);
  return out;
}

/* ── What is overdue, per rule ─────────────────────────────────────────
 * Each item: { recordId, since, responsible: [userId], owner, title, what, link, ownerLink, department } */

const collectors = {
  async TASK(companyId, cutoff) {
    const rows = await prisma.officeTask.findMany({ where: { companyId, status: { in: TASK_OPEN }, dueDate: { lt: cutoff } }, take: 1000 });
    return rows.map((t) => ({
      recordId: t.id, since: t.dueDate, responsible: [t.assigneeId], owner: t.assignedById !== t.assigneeId ? t.assignedById : null,
      title: t.title, ref: t.number, what: 'task is overdue', link: `/doc-centre/team-tasks?open=${t.id}`, selfLink: `/doc-centre/tasks?open=${t.id}`,
    }));
  },

  async CORRESPONDENCE(companyId, cutoff) {
    const [replies, routes] = await Promise.all([
      prisma.correspondence.findMany({ where: { companyId, replyNeeded: true, dueDate: { lt: cutoff }, status: { in: ['OPEN', 'IN_PROGRESS'] }, ownerId: { not: null }, disposedAt: null }, take: 1000 }),
      prisma.correspondenceRoute.findMany({
        where: { purpose: 'ACTION', completedAt: null, dueDate: { lt: cutoff }, correspondence: { companyId, status: { in: ['OPEN', 'IN_PROGRESS'] }, disposedAt: null } },
        include: { correspondence: { select: { id: true, number: true, subject: true, confidential: true, createdById: true } } }, take: 1000,
      }),
    ]);
    return [
      ...replies.map((c) => ({
        recordId: c.id, since: c.dueDate, responsible: [c.ownerId], owner: c.createdById !== c.ownerId ? c.createdById : null,
        title: c.confidential ? 'A confidential letter' : c.subject, ref: c.number, what: 'needs a reply that is overdue', link: `/doc-centre/correspondence/${c.id}`, legacy: 'correspondence',
      })),
      ...routes.map((r) => ({
        recordId: `route:${r.id}`, since: r.dueDate, responsible: [r.userId], owner: r.sentById !== r.userId ? r.sentById : null,
        title: r.correspondence.confidential ? 'A confidential letter' : r.correspondence.subject, ref: r.correspondence.number, what: 'action is overdue', link: `/doc-centre/correspondence/${r.correspondence.id}`,
      })),
    ];
  },

  async SERVICE(companyId, cutoff) {
    const rows = await prisma.officeServiceRequest.findMany({ where: { companyId, status: { in: SR_OPEN }, resolutionDueAt: { lt: cutoff } }, take: 1000 });
    return rows.map((r) => ({
      recordId: r.id, since: r.resolutionDueAt, responsible: r.assigneeId ? [r.assigneeId] : [], owner: r.requesterId, ownerQuiet: true,
      title: r.subject, ref: r.number, what: 'is past its resolution time', link: `/doc-centre/service-desk?open=${r.id}`, department: r.department, legacy: 'service',
    }));
  },

  async SIGNING(companyId, cutoff) {
    const steps = await prisma.signStep.findMany({
      where: { status: 'PENDING', signerId: { not: null }, document: { companyId, status: { in: AWAITING }, OR: [{ deadline: { lt: cutoff } }, { deadline: null, submittedAt: { lt: cutoff } }] } },
      include: { document: { select: { id: true, number: true, title: true, confidential: true, requesterId: true, deadline: true, submittedAt: true } } }, take: 1000,
    });
    return steps.map((s) => ({
      recordId: s.id, since: s.document.deadline || s.document.submittedAt, responsible: [s.signerId], owner: s.document.requesterId !== s.signerId ? s.document.requesterId : null,
      title: s.document.confidential ? 'A confidential document' : s.document.title, ref: s.document.number, what: 'is waiting for a signature', link: `/doc-centre/documents/${s.document.id}`,
    }));
  },

  async REVIEW(companyId, cutoff) {
    const rows = await prisma.composedReview.findMany({
      where: { status: 'PENDING', document: { companyId, status: 'IN_REVIEW', submittedAt: { lt: cutoff } } },
      include: { document: { select: { id: true, reference: true, title: true, confidential: true, createdById: true, reviewRound: true, submittedAt: true } } }, take: 1000,
    });
    return rows.filter((r) => r.round === r.document.reviewRound).map((r) => ({
      recordId: r.id, since: r.document.submittedAt, responsible: [r.reviewerId], owner: r.document.createdById,
      title: r.document.confidential ? 'A confidential document' : r.document.title, ref: r.document.reference, what: 'is waiting for review', link: `/doc-centre/compose/${r.document.id}`,
    }));
  },

  async APPROVAL(companyId, cutoff) {
    const [notices, versions, bookings, requests] = await Promise.all([
      prisma.officeNotice.findMany({ where: { companyId, status: 'PENDING_APPROVAL', approverId: { not: null }, updatedAt: { lt: cutoff } }, take: 500 }),
      prisma.knowledgeVersion.findMany({ where: { status: 'PENDING_APPROVAL', approverId: { not: null }, updatedAt: { lt: cutoff }, document: { companyId } }, include: { document: { select: { id: true, number: true, title: true, ownerId: true } } }, take: 500 }),
      prisma.officeReservation.findMany({ where: { companyId, status: 'PENDING', createdAt: { lt: cutoff } }, include: { resource: { select: { name: true, adminId: true } } }, take: 500 }),
      prisma.officeServiceRequest.findMany({ where: { companyId, status: 'AWAITING_APPROVAL', approverId: { not: null }, createdAt: { lt: cutoff } }, take: 500 }),
    ]);
    return [
      ...notices.map((n) => ({ recordId: `notice:${n.id}`, since: n.updatedAt, responsible: [n.approverId], owner: n.authorId, title: n.title, ref: n.number, what: 'is waiting for approval', link: `/doc-centre/notices/manage?open=${n.id}` })),
      ...versions.map((v) => ({ recordId: `kb:${v.id}`, since: v.updatedAt, responsible: [v.approverId], owner: v.document.ownerId, title: v.document.title, ref: `${v.document.number} v${v.version}`, what: 'is waiting for approval to publish', link: `/doc-centre/knowledge/manage?open=${v.document.id}` })),
      ...bookings.map((b) => ({ recordId: `res:${b.id}`, since: b.createdAt, responsible: b.resource.adminId ? [b.resource.adminId] : [], owner: b.userId, title: `${b.resource.name}: ${b.title}`, ref: b.number, what: 'booking is waiting for approval', link: `/doc-centre/reservations?box=approve&open=${b.id}` })),
      ...requests.map((r) => ({ recordId: `sr:${r.id}`, since: r.createdAt, responsible: [r.approverId], owner: r.requesterId, title: r.subject, ref: r.number, what: 'is waiting for approval', link: `/doc-centre/service-requests?open=${r.id}` })),
    ];
  },
};

async function roleHolders(companyId, roles) {
  if (!roles?.length) return [];
  const rows = await prisma.user.findMany({ where: { isActive: true, role: { in: roles }, ...inCompany(companyId) }, select: { id: true }, take: 50 });
  return rows.map((u) => u.id);
}

/** Who a rule tells about one item (never the responsible person: they are told separately). */
export async function recipientsFor(rule, item, companyId) {
  const out = new Set();
  for (const t of rule.to) {
    if (t === 'MANAGER') for (const r of item.responsible) for (const m of await managersOf(r)) out.add(m);
    if (t === 'OWNER' && item.owner) out.add(item.owner);
    if (t === 'DEPARTMENT_HEAD' && item.department) for (const h of await roleHolders(companyId, DEPARTMENT_HEADS[item.department] || [])) out.add(h);
    if (t === 'ROLES') for (const h of await roleHolders(companyId, rule.roles)) out.add(h);
  }
  for (const r of item.responsible) out.delete(r);
  return [...out];
}

/** Whether an item is due for its next escalation under a rule (pure). */
export function dueForEscalation(rule, row, now = new Date()) {
  const times = row?.times || 0;
  if (times >= rule.maxTimes) return false;
  if (!times) return true;
  if (!rule.repeatHours) return false;
  return !row.lastAt || now.getTime() - new Date(row.lastAt).getTime() >= rule.repeatHours * HOUR;
}

async function claim(kind, item, companyId, rule, now) {
  let row = await prisma.officeEscalation.findUnique({ where: { kind_recordId: { kind, recordId: item.recordId } } });
  if (!row) {
    try { row = await prisma.officeEscalation.create({ data: { kind, recordId: item.recordId, companyId } }); }
    catch { row = await prisma.officeEscalation.findUnique({ where: { kind_recordId: { kind, recordId: item.recordId } } }); }
  }
  if (!row || !dueForEscalation(rule, row, now)) return null;
  const won = await prisma.officeEscalation.updateMany({ where: { id: row.id, times: row.times }, data: { times: row.times + 1, lastAt: now, lastError: null } });
  return won.count ? row : null;
}

const fmt = (d) => new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: OFFICE_TZ });

async function escalateOne(kind, rule, item, companyId, now, names) {
  const row = await claim(kind, item, companyId, rule, now);
  if (!row) return 0;
  const level = row.times + 1;
  try {
    const to = await recipientsFor(rule, item, companyId);
    const who = item.responsible.map((id) => names.get(id)?.name).filter(Boolean).join(', ') || 'Nobody is assigned';
    for (const uid of to) {
      await notify({
        userId: uid, type: kind === 'SERVICE' ? 'SERVICE_REQUEST' : kind === 'TASK' ? 'TASK' : 'DOCUMENT', severity: 'ACTION_REQUIRED', email: true,
        title: level > 1 ? `Still overdue (raised ${level} times)` : 'Overdue in E-Office',
        message: `${item.ref}: ${item.title} ${item.what} — ${who}. Overdue since ${fmt(item.since)}.`,
        link: item.link, groupKey: `esc:${kind}:${item.recordId}`,
      });
    }
    if (!item.ownerQuiet) {
      for (const uid of item.responsible) {
        await notify({ userId: uid, type: kind === 'SERVICE' ? 'SERVICE_REQUEST' : kind === 'TASK' ? 'TASK' : 'DOCUMENT', severity: 'WARNING', title: 'Raised with others: overdue', message: `${item.ref}: ${item.title} ${item.what}; it was raised with ${to.length} ${to.length === 1 ? 'person' : 'people'}.`, link: item.selfLink || item.link, groupKey: `esc-self:${kind}:${item.recordId}` }).catch(() => null);
      }
    }
    if (item.legacy === 'correspondence') await prisma.correspondence.updateMany({ where: { id: item.recordId, escalatedAt: null }, data: { escalatedAt: now } });
    if (item.legacy === 'service') {
      await prisma.officeServiceRequest.updateMany({ where: { id: item.recordId, escalatedAt: null }, data: { escalatedAt: now } });
      for (const uid of item.responsible) await notify({ userId: uid, type: 'SERVICE_REQUEST', title: 'Overdue: please resolve', message: `${item.ref}: ${item.title}`, link: item.link, severity: 'ACTION_REQUIRED' }).catch(() => null);
    }
    return to.length ? 1 : 0;
  } catch (e) {
    // Undo the claim so the next run tries again; keep why it failed.
    await prisma.officeEscalation.update({ where: { id: row.id }, data: { times: row.times, lastAt: row.lastAt, lastError: String(e?.message || e).slice(0, 500) } }).catch(() => null);
    logger.warn({ kind, recordId: item.recordId, err: e?.message }, 'E-Office escalation failed; will retry');
    return 0;
  }
}

/** Run every enabled rule for every company with E-Office on. */
export async function runEscalations(now = new Date(), { companyIds } = {}) {
  const result = { companies: 0, checked: 0, escalated: 0 };
  for (const companyId of companyIds || await companiesWithOffice()) {
    const settings = await settingsFor(companyId);
    result.companies += 1;
    for (const [kind, rule] of Object.entries(settings.escalation)) {
      if (!rule.enabled || !collectors[kind]) continue;
      const items = await collectors[kind](companyId, new Date(now.getTime() - rule.afterHours * HOUR));
      if (!items.length) continue;
      result.checked += items.length;
      const names = await peopleById(items.flatMap((i) => i.responsible));
      for (const item of items) result.escalated += await escalateOne(kind, rule, item, companyId, now, names);
    }
  }
  // Records that are no longer overdue do not need their counters.
  await prisma.officeEscalation.deleteMany({ where: { updatedAt: { lt: new Date(now.getTime() - 90 * 86400000) } } }).catch(() => null);
  return result;
}

/* ── Daily action summary ─────────────────────────────────────────────── */

const hourIn = (at, tz = OFFICE_TZ) => Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: tz }).format(at)) % 24;

/** What waits for each person in a company: grouped counts, not one query per person. */
export async function waitingByPerson(companyId, now = new Date()) {
  const [tasks, late, steps, routes, notices, kb, approvals, appts, reviews] = await Promise.all([
    prisma.officeTask.groupBy({ by: ['assigneeId'], where: { companyId, status: { in: TASK_OPEN } }, _count: true }),
    prisma.officeTask.groupBy({ by: ['assigneeId'], where: { companyId, status: { in: TASK_OPEN }, dueDate: { lt: now } }, _count: true }),
    prisma.signStep.groupBy({ by: ['signerId'], where: { status: 'PENDING', signerId: { not: null }, document: { companyId, status: { in: AWAITING } } }, _count: true }),
    prisma.correspondenceRoute.groupBy({ by: ['userId'], where: { completedAt: null, purpose: { in: ['ACTION', 'ACKNOWLEDGE'] }, acknowledgedAt: null, correspondence: { companyId, status: { in: ['OPEN', 'IN_PROGRESS'] } } }, _count: true }),
    prisma.officeNoticeRecipient.groupBy({ by: ['userId'], where: { acknowledgedAt: null, notice: { companyId, status: 'PUBLISHED', requiresAck: true } }, _count: true }),
    prisma.knowledgeVersion.groupBy({ by: ['approverId'], where: { status: 'PENDING_APPROVAL', approverId: { not: null }, document: { companyId } }, _count: true }),
    prisma.officeServiceRequest.groupBy({ by: ['approverId'], where: { companyId, status: 'AWAITING_APPROVAL', approverId: { not: null } }, _count: true }),
    prisma.officeAppointment.groupBy({ by: ['hostId'], where: { companyId, status: 'PENDING' }, _count: true }),
    prisma.composedReview.groupBy({ by: ['reviewerId'], where: { status: 'PENDING', document: { companyId, status: 'IN_REVIEW' } }, _count: true }),
  ]);
  const people = new Map();
  const add = (rows, key, field) => {
    for (const r of rows) {
      const id = r[key];
      if (!id) continue;
      const p = people.get(id) || { sign: 0, tasks: 0, overdue: 0, letters: 0, acknowledge: 0, approve: 0, appointments: 0, review: 0 };
      p[field] += typeof r._count === 'number' ? r._count : r._count?._all || 0;
      people.set(id, p);
    }
  };
  add(tasks, 'assigneeId', 'tasks'); add(late, 'assigneeId', 'overdue'); add(steps, 'signerId', 'sign'); add(routes, 'userId', 'letters');
  add(notices, 'userId', 'acknowledge'); add(kb, 'approverId', 'approve'); add(approvals, 'approverId', 'approve'); add(appts, 'hostId', 'appointments'); add(reviews, 'reviewerId', 'review');
  return people;
}

/** One line for a person's day (pure). */
export function summaryLine(p) {
  const parts = [];
  if (p.sign) parts.push(`${p.sign} to sign`);
  if (p.review) parts.push(`${p.review} to review`);
  if (p.approve) parts.push(`${p.approve} to approve`);
  if (p.tasks) parts.push(`${p.tasks} open task${p.tasks === 1 ? '' : 's'}${p.overdue ? ` (${p.overdue} overdue)` : ''}`);
  if (p.letters) parts.push(`${p.letters} letter${p.letters === 1 ? '' : 's'} for you`);
  if (p.acknowledge) parts.push(`${p.acknowledge} notice${p.acknowledge === 1 ? '' : 's'} to acknowledge`);
  if (p.appointments) parts.push(`${p.appointments} appointment request${p.appointments === 1 ? '' : 's'}`);
  return parts.join(', ');
}

export async function runDailySummaries(now = new Date(), { companyIds } = {}) {
  let sent = 0;
  const hour = hourIn(now);
  const dayStart = zonedInstant(zonedDay(now).date, '00:00');
  for (const companyId of companyIds || await companiesWithOffice()) {
    const { dailySummary } = await settingsFor(companyId);
    if (!dailySummary.enabled || dailySummary.hour !== hour) continue;
    const people = await waitingByPerson(companyId, now);
    if (!people.size) continue;
    const active = new Set((await prisma.user.findMany({ where: { id: { in: [...people.keys()] }, isActive: true }, select: { id: true } })).map((u) => u.id));
    for (const [userId, p] of people) {
      const line = summaryLine(p);
      if (!active.has(userId) || !line) continue;
      const n = await notify({
        userId, type: 'DOCUMENT', title: 'Your E-Office day', message: `Waiting for you: ${line}.`, link: '/doc-centre/workspace',
        email: dailySummary.email, severity: p.overdue ? 'WARNING' : 'INFO', onceSince: dayStart,
      }).catch(() => null);
      if (n) sent += 1;
    }
  }
  return { sent };
}
