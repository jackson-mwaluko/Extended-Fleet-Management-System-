/*
 * E-Office Action Centre: everything waiting for this person in one list —
 * documents to sign or stamp, tasks, appointment requests, correspondence
 * routed to them, notices to acknowledge, service requests to approve, answer
 * or work on, minutes to review or approve, meeting invitations. Each item
 * says where it comes from, how urgent it is, when it is due and links to the
 * page where it is done. "For information" items are the person's unread
 * notifications from the same places.
 *
 * Spec phase 2 adds policies and SOPs to acknowledge or approve, room and
 * resource bookings to approve, documents to review before signing, and
 * visitors waiting at reception. While someone is away, the person acting
 * for them (out-of-office delegation) also sees the items of the scopes they
 * were given, marked "for <name>".
 *
 * Nothing is copied: every item is read from its own record when asked.
 */
import { settingsFor } from './officeSettings.service.js';
import prisma from '../../config/prisma.js';
import { ACTIVE as SIGN_ACTIVE, delegatorsOf } from './signing.service.js';
import { categoriesOf } from './serviceDesk.service.js';
import { ownRole, personName } from './stamps.service.js';
import { pendingAcks } from './knowledge.service.js';
import { reviewQueue } from './builder.service.js';
import { isResourceAdmin } from './resources.service.js';
import { accessibleCompanyIds } from '../../utils/companyScope.js';

export const CATEGORIES = ['SIGNING', 'TASK', 'APPOINTMENT', 'CORRESPONDENCE', 'NOTICE', 'SERVICE', 'MEETING', 'KNOWLEDGE', 'RESOURCE', 'REVIEW', 'VISITOR', 'OPERATIONS'];
const RANK = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 };
const OPEN_SR = ['SUBMITTED', 'ASSIGNED', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'REOPENED'];
const CAP = 100;
const INFO_LINKS = ['/doc-centre', '/documents'];

const item = (o) => ({ priority: 'NORMAL', dueAt: null, ...o, overdue: !!(o.dueAt && new Date(o.dueAt) < new Date()) });

/** Every action waiting for the user (pure ordering: overdue, then priority, then due date). */
export function sortItems(items) {
  return [...items].sort((a, b) => Number(b.overdue) - Number(a.overdue)
    || (RANK[a.priority] ?? 2) - (RANK[b.priority] ?? 2)
    || (a.dueAt ? new Date(a.dueAt).getTime() : Infinity) - (b.dueAt ? new Date(b.dueAt).getTime() : Infinity)
    || new Date(b.at || 0) - new Date(a.at || 0));
}

async function signing(user, now) {
  const ids = [user.id, ...(await delegatorsOf(user.id, now))];
  const docs = await prisma.signDocument.findMany({
    where: { status: { in: SIGN_ACTIVE }, steps: { some: { signerId: { in: ids }, status: 'PENDING' } } },
    select: { id: true, number: true, title: true, priority: true, deadline: true, submittedAt: true, steps: { where: { signerId: { in: ids }, status: 'PENDING' }, select: { action: true } } },
    orderBy: { submittedAt: 'asc' }, take: CAP,
  });
  return docs.map((d) => item({
    key: `sign:${d.id}`, category: 'SIGNING', kind: 'ACTION', title: d.title, reference: d.number,
    what: d.steps.some((s) => s.action !== 'SIGN') ? (d.steps.some((s) => s.action === 'STAMP') ? 'Stamp' : 'Sign and stamp') : 'Sign',
    priority: d.priority, dueAt: d.deadline, at: d.submittedAt, link: `/doc-centre/documents/${d.id}`,
  }));
}

async function tasks(user, _now, acting = {}) {
  const ids = [user.id, ...(acting.TASKS || [])];
  const rows = await prisma.officeTask.findMany({ where: { assigneeId: { in: ids }, status: { in: ['TODO', 'IN_PROGRESS'] } }, select: { id: true, number: true, title: true, priority: true, dueDate: true, status: true, createdAt: true, sourceModule: true, assigneeId: true }, orderBy: [{ dueDate: 'asc' }], take: CAP });
  return rows.map((t) => item({ key: `task:${t.id}`, category: 'TASK', kind: 'ACTION', title: t.title, reference: t.number, what: t.sourceModule === 'MEETING' ? 'Action point' : t.status === 'IN_PROGRESS' ? 'Finish' : 'Do', priority: t.priority, dueAt: t.dueDate, at: t.createdAt, link: `/doc-centre/tasks?open=${t.id}`, forUserId: t.assigneeId === user.id ? null : t.assigneeId }));
}

async function appointments(user) {
  const rows = await prisma.officeAppointment.findMany({
    where: { OR: [{ hostId: user.id, status: 'PENDING' }, { requesterId: user.id, status: 'PROPOSED' }] },
    select: { id: true, subject: true, start: true, status: true, hostId: true, createdAt: true }, orderBy: { start: 'asc' }, take: CAP,
  });
  return rows.map((a) => item({ key: `appt:${a.id}`, category: 'APPOINTMENT', kind: 'ACTION', title: a.subject, what: a.status === 'PENDING' ? 'Accept or decline' : 'Answer the new time', priority: 'HIGH', dueAt: a.start, at: a.createdAt, link: `/doc-centre/appointments?open=${a.id}` }));
}

async function correspondence(user, _now, acting = {}) {
  const others = acting.CORRESPONDENCE || [];
  const [routes, owned] = await Promise.all([
    prisma.correspondenceRoute.findMany({
      where: {
        completedAt: null, purpose: { in: ['ACTION', 'ACKNOWLEDGE'] }, correspondence: { disposedAt: null, status: { not: 'CLOSED' } },
        OR: [{ userId: user.id }, ...(others.length ? [{ userId: { in: others }, correspondence: { confidential: false, classification: { notIn: ['CONFIDENTIAL', 'RESTRICTED'] } } }] : [])],
      },
      select: { id: true, userId: true, purpose: true, dueDate: true, sentAt: true, acknowledgedAt: true, correspondence: { select: { id: true, number: true, subject: true, priority: true } } },
      orderBy: { sentAt: 'desc' }, take: CAP,
    }),
    prisma.correspondence.findMany({
      where: { ownerId: user.id, status: { in: ['OPEN', 'IN_PROGRESS'] }, disposedAt: null, dueDate: { not: null } },
      select: { id: true, number: true, subject: true, priority: true, dueDate: true, registeredAt: true }, take: CAP,
    }),
  ]);
  const out = routes.filter((r) => !(r.purpose === 'ACKNOWLEDGE' && r.acknowledgedAt)).map((r) => item({
    key: `route:${r.id}`, category: 'CORRESPONDENCE', kind: 'ACTION', title: r.correspondence.subject, reference: r.correspondence.number,
    what: r.purpose === 'ACTION' ? 'Act on it' : 'Acknowledge', priority: r.correspondence.priority || 'NORMAL', dueAt: r.dueDate, at: r.sentAt,
    link: `/doc-centre/correspondence/${r.correspondence.id}`, forUserId: r.userId === user.id ? null : r.userId,
  }));
  const routed = new Set(routes.map((r) => r.correspondence.id));
  for (const c of owned) {
    if (routed.has(c.id)) continue;
    out.push(item({ key: `reply:${c.id}`, category: 'CORRESPONDENCE', kind: 'ACTION', title: c.subject, reference: c.number, what: 'Reply', priority: c.priority || 'NORMAL', dueAt: c.dueDate, at: c.registeredAt, link: `/doc-centre/correspondence/${c.id}` }));
  }
  return out;
}

async function notices(user, now, acting = {}) {
  const rows = await prisma.officeNoticeRecipient.findMany({
    where: { userId: user.id, acknowledgedAt: null, notice: { status: 'PUBLISHED', requiresAck: true, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } },
    select: { notice: { select: { id: true, number: true, title: true, kind: true, publishedAt: true, expiresAt: true } } }, take: CAP,
  });
  const approvals = await prisma.officeNotice.findMany({ where: { approverId: { in: [user.id, ...(acting.NOTICES || [])] }, status: 'PENDING_APPROVAL' }, select: { id: true, number: true, title: true, kind: true, updatedAt: true, approverId: true }, take: CAP });
  return [
    ...rows.map(({ notice: n }) => item({ key: `notice:${n.id}`, category: 'NOTICE', kind: 'ACTION', title: n.title, reference: n.number, what: 'Read and acknowledge', priority: n.kind === 'URGENT' ? 'URGENT' : n.kind === 'DIRECTIVE' ? 'HIGH' : 'NORMAL', dueAt: n.expiresAt, at: n.publishedAt, link: `/doc-centre/notices?open=${n.id}` })),
    ...approvals.map((n) => item({ key: `notice-approve:${n.id}`, category: 'NOTICE', kind: 'ACTION', title: n.title, reference: n.number, what: 'Approve or send back', priority: n.kind === 'URGENT' ? 'URGENT' : 'HIGH', at: n.updatedAt, link: `/doc-centre/notices/manage?open=${n.id}`, forUserId: n.approverId === user.id ? null : n.approverId })),
  ];
}

async function service(user, _now, acting = {}) {
  const role = ownRole(user);
  const [approve, mine, assigned] = await Promise.all([
    prisma.officeServiceRequest.findMany({ where: { approverId: { in: [user.id, ...(acting.SERVICE_DESK || [])] }, status: 'AWAITING_APPROVAL' }, take: CAP }),
    prisma.officeServiceRequest.findMany({ where: { requesterId: user.id, status: { in: ['AWAITING_INFORMATION', 'RESOLVED'] } }, take: CAP }),
    prisma.officeServiceRequest.findMany({ where: { assigneeId: user.id, status: { in: OPEN_SR.filter((s) => s !== 'AWAITING_INFORMATION') } }, take: CAP }),
  ]);
  // Unassigned requests in departments this person handles.
  const cats = await categoriesOf(user.companyId || null);
  const depts = [...new Set(cats.filter((x) => x.handlerRoles.includes(role)).map((x) => x.department))];
  const queue = depts.length ? await prisma.officeServiceRequest.findMany({ where: { department: { in: depts }, assigneeId: null, status: { in: ['SUBMITTED', 'REOPENED'] }, ...(user.companyId ? { companyId: user.companyId } : {}) }, take: CAP }) : [];
  return [
    ...approve.map((r) => item({ key: `sr-approve:${r.id}`, category: 'SERVICE', kind: 'ACTION', title: r.subject, reference: r.number, what: 'Approve or reject', priority: r.priority, at: r.createdAt, link: `/doc-centre/service-requests?open=${r.id}`, forUserId: r.approverId === user.id ? null : r.approverId })),
    ...mine.map((r) => item({ key: `sr-mine:${r.id}`, category: 'SERVICE', kind: 'ACTION', title: r.subject, reference: r.number, what: r.status === 'RESOLVED' ? 'Confirm it is fixed' : 'Give the information asked for', priority: r.priority, at: r.updatedAt, link: `/doc-centre/service-requests?open=${r.id}` })),
    ...assigned.map((r) => item({ key: `sr-work:${r.id}`, category: 'SERVICE', kind: 'ACTION', title: r.subject, reference: r.number, what: 'Resolve', priority: r.priority, dueAt: r.resolutionDueAt, at: r.createdAt, link: `/doc-centre/service-desk?open=${r.id}` })),
    ...queue.map((r) => item({ key: `sr-queue:${r.id}`, category: 'SERVICE', kind: 'ACTION', title: r.subject, reference: r.number, what: 'Take or assign', priority: r.priority, dueAt: r.responseDueAt, at: r.createdAt, link: `/doc-centre/service-desk?open=${r.id}` })),
  ];
}

async function meetings(user, now) {
  const [invites, review, approve, write] = await Promise.all([
    prisma.officeMeetingParticipant.findMany({ where: { userId: user.id, response: 'PENDING', meeting: { status: 'SCHEDULED', end: { gte: now }, organizerId: { not: user.id } } }, select: { meeting: { select: { id: true, number: true, title: true, start: true, createdAt: true } } }, take: CAP }),
    prisma.officeMeetingParticipant.findMany({ where: { userId: user.id, reviewedAt: null, meeting: { minutesStatus: 'IN_REVIEW', NOT: [{ chairId: user.id }, { AND: [{ chairId: null }, { organizerId: user.id }] }] } }, select: { meeting: { select: { id: true, number: true, title: true, minutesSubmittedAt: true } } }, take: CAP }),
    prisma.officeMeeting.findMany({ where: { minutesStatus: 'IN_REVIEW', OR: [{ chairId: user.id }, { chairId: null, organizerId: user.id }] }, select: { id: true, number: true, title: true, minutesSubmittedAt: true }, take: CAP }),
    prisma.officeMeeting.findMany({ where: { status: { in: ['SCHEDULED', 'HELD'] }, minutesStatus: { in: ['NONE', 'DRAFT'] }, end: { lt: now, gt: new Date(now.getTime() - 30 * 86400000) }, OR: [{ secretaryId: user.id }, { secretaryId: null, organizerId: user.id }] }, select: { id: true, number: true, title: true, end: true }, take: CAP }),
  ]);
  return [
    ...invites.map(({ meeting: m }) => item({ key: `mtg-invite:${m.id}`, category: 'MEETING', kind: 'ACTION', title: m.title, reference: m.number, what: 'Reply to the invitation', dueAt: m.start, at: m.createdAt, link: `/doc-centre/meetings?open=${m.id}` })),
    ...review.map(({ meeting: m }) => item({ key: `mtg-review:${m.id}`, category: 'MEETING', kind: 'ACTION', title: m.title, reference: m.number, what: 'Review the minutes', at: m.minutesSubmittedAt, link: `/doc-centre/meetings?open=${m.id}` })),
    ...approve.map((m) => item({ key: `mtg-approve:${m.id}`, category: 'MEETING', kind: 'ACTION', title: m.title, reference: m.number, what: 'Approve the minutes', priority: 'HIGH', at: m.minutesSubmittedAt, link: `/doc-centre/meetings?open=${m.id}` })),
    ...write.map((m) => item({ key: `mtg-write:${m.id}`, category: 'MEETING', kind: 'ACTION', title: m.title, reference: m.number, what: 'Write the minutes', at: m.end, link: `/doc-centre/meetings?open=${m.id}` })),
  ];
}

async function knowledge(user, _now, acting = {}) {
  const [acks, approvals] = await Promise.all([
    pendingAcks(user),
    prisma.knowledgeVersion.findMany({ where: { status: 'PENDING_APPROVAL', approverId: { in: [user.id, ...(acting.KNOWLEDGE || [])] } }, select: { version: true, approverId: true, updatedAt: true, document: { select: { id: true, number: true, title: true, category: true } } }, take: CAP }),
  ]);
  return [
    ...acks.map((d) => item({ key: `kb-ack:${d.id}`, category: 'KNOWLEDGE', kind: 'ACTION', title: d.title, reference: d.number, what: 'Read and acknowledge', priority: d.category === 'POLICY' || d.category === 'DIRECTIVE' ? 'HIGH' : 'NORMAL', dueAt: d.effectiveDate && new Date(d.effectiveDate) > new Date() ? d.effectiveDate : null, at: d.updatedAt, link: `/doc-centre/knowledge?open=${d.id}` })),
    ...approvals.map((v) => item({ key: `kb-approve:${v.document.id}`, category: 'KNOWLEDGE', kind: 'ACTION', title: v.document.title, reference: `${v.document.number} v${v.version}`, what: 'Approve publication', priority: 'HIGH', at: v.updatedAt, link: `/doc-centre/knowledge/manage?open=${v.document.id}`, forUserId: v.approverId === user.id ? null : v.approverId })),
  ];
}

async function resource(user, now, acting = {}) {
  const ids = await accessibleCompanyIds(user);
  const admins = [user.id, ...(acting.RESOURCES || [])];
  const rows = await prisma.officeReservation.findMany({
    where: { status: 'PENDING', endsAt: { gt: now }, resource: { OR: [{ adminId: { in: admins } }, ...(isResourceAdmin(user) ? [{ adminId: null, ...(ids === 'ALL' ? {} : { companyId: { in: ids } }) }] : [])] } },
    select: { id: true, number: true, title: true, startsAt: true, createdAt: true, resource: { select: { name: true, adminId: true } } }, orderBy: { startsAt: 'asc' }, take: CAP,
  });
  return rows.map((b) => item({ key: `res:${b.id}`, category: 'RESOURCE', kind: 'ACTION', title: `${b.resource.name}: ${b.title}`, reference: b.number, what: 'Approve the booking', priority: 'HIGH', dueAt: b.startsAt, at: b.createdAt, link: `/doc-centre/reservations?box=approve&open=${b.id}`, forUserId: b.resource.adminId && b.resource.adminId !== user.id ? b.resource.adminId : null }));
}

async function review(user) {
  const rows = await reviewQueue(user);
  return rows.map((d) => item({ key: `review:${d.id}`, category: 'REVIEW', kind: 'ACTION', title: d.title, reference: d.reference, what: 'Review before signing', priority: 'HIGH', at: d.submittedAt, link: `/doc-centre/compose/${d.id}`, forUserId: d.forUserId }));
}

async function visitor(user, _now, acting = {}) {
  const rows = await prisma.officeVisitor.findMany({ where: { hostId: { in: [user.id, ...(acting.VISITORS || [])] }, status: { in: ['ARRIVED', 'WAITING'] } }, select: { id: true, number: true, name: true, organization: true, arrivedAt: true, hostId: true }, take: CAP });
  return rows.map((v) => item({ key: `visitor:${v.id}`, category: 'VISITOR', kind: 'ACTION', title: `${v.name}${v.organization ? ` (${v.organization})` : ''}`, reference: v.number, what: 'Your visitor is at reception', priority: 'URGENT', at: v.arrivedAt, link: `/doc-centre/visitors?open=${v.id}`, forUserId: v.hostId === user.id ? null : v.hostId }));
}

const OPS_PRIORITY = { CRITICAL: 'URGENT', HIGH: 'HIGH', MEDIUM: 'NORMAL', LOW: 'LOW' };
const OPS_WHAT = { OPEN: 'Request to act on', ACKNOWLEDGED: 'Acknowledged: act on it', IN_PROGRESS: 'In progress', WAITING_SOURCE: 'Waiting for the source', RETURNED: 'Returned: correct and resubmit', COMPLETED: 'Done: verify it' };

/** Operational requests waiting on this person (the operations desk), so one list shows all work. */
async function operations(user) {
  const { requestsForMe } = await import('../operationalFlow.service.js');
  const rows = await requestsForMe(user);
  return rows.map((r) => item({
    key: `ops:${r.id}`, category: 'OPERATIONS', kind: 'ACTION', title: r.title, reference: r.reference,
    what: `${String(r.targetModule || '').charAt(0)}${String(r.targetModule || '').slice(1).toLowerCase()} · ${OPS_WHAT[r.status] || 'Act on it'}`,
    priority: OPS_PRIORITY[r.priority] || 'NORMAL', dueAt: r.dueAt, at: r.updatedAt || r.createdAt, link: r.actionLink || '/my-desk',
  }));
}

const SOURCES = { OPERATIONS: operations, SIGNING: signing, TASK: tasks, APPOINTMENT: appointments, CORRESPONDENCE: correspondence, NOTICE: notices, SERVICE: service, MEETING: meetings, KNOWLEDGE: knowledge, RESOURCE: resource, REVIEW: review, VISITOR: visitor };

/** scope → ids of the people this user acts for right now. */
async function actingMap(userId, now) {
  const rows = await prisma.signDelegation.findMany({ where: { delegateId: userId, revokedAt: null, startsAt: { lte: now }, endsAt: { gt: now } }, select: { userId: true, scopes: true } });
  const out = {};
  for (const r of rows) for (const sc of r.scopes || []) (out[sc] ||= []).push(r.userId);
  return out;
}

/** Information items: unread E-Office notifications. */
async function information(user) {
  const rows = await prisma.notification.findMany({
    where: { userId: user.id, isRead: false, OR: INFO_LINKS.map((p) => ({ link: { startsWith: p } })) },
    select: { id: true, title: true, message: true, link: true, createdAt: true, severity: true }, orderBy: { createdAt: 'desc' }, take: 50,
  });
  return rows.map((n) => ({ key: `info:${n.id}`, notificationId: n.id, category: categoryOfLink(n.link), kind: 'INFO', title: n.title, what: n.message, priority: n.severity === 'CRITICAL' ? 'URGENT' : 'NORMAL', dueAt: null, overdue: false, at: n.createdAt, link: n.link }));
}

export function categoryOfLink(link = '') {
  const l = String(link || '');
  if (l.includes('/tasks') || l.includes('/team-tasks')) return 'TASK';
  if (l.includes('/appointments')) return 'APPOINTMENT';
  if (l.includes('/correspondence')) return 'CORRESPONDENCE';
  if (l.includes('/notices')) return 'NOTICE';
  if (l.includes('/service-')) return 'SERVICE';
  if (l.includes('/meetings')) return 'MEETING';
  if (l.includes('/knowledge')) return 'KNOWLEDGE';
  if (l.includes('/reservations') || l.includes('/resources')) return 'RESOURCE';
  if (l.includes('/compose')) return 'REVIEW';
  if (l.includes('/visitors')) return 'VISITOR';
  return 'SIGNING';
}

/** The Action Centre. category: one of CATEGORIES; kind: ACTION | INFO | all; overdue=true. */
const FEATURE_OF = { TASK: 'tasks', APPOINTMENT: 'appointments', CORRESPONDENCE: 'correspondence', NOTICE: 'notices', SERVICE: 'serviceDesk', MEETING: 'meetings', KNOWLEDGE: 'knowledge', RESOURCE: 'resources', VISITOR: 'visitors' };

export async function actionCentre(user, { category, kind = 'ACTION', overdue, q } = {}) {
  const now = new Date();
  const want = CATEGORIES.includes(category) ? [category] : CATEGORIES;
  const acting = await actingMap(user.id, now).catch(() => ({}));
  // Parts switched off for the person's company in E-Office Settings are left out.
  const { features } = await settingsFor(user.companyId).catch(() => ({ features: {} }));
  const on = (c) => !FEATURE_OF[c] || features[FEATURE_OF[c]] !== false;
  const results = await Promise.all(CATEGORIES.map((c) => (on(c) ? SOURCES[c](user, now, acting).catch(() => []) : [])));
  const forIds = [...new Set(results.flat().map((x) => x.forUserId).filter(Boolean))];
  const names = forIds.length ? Object.fromEntries((await prisma.user.findMany({ where: { id: { in: forIds } }, select: { id: true, firstName: true, lastName: true } })).map((u) => [u.id, personName(u)])) : {};
  const actions = results.flat().map((x) => (x.forUserId ? { ...x, forUser: names[x.forUserId] || '' } : x));
  const info = kind === 'ACTION' ? [] : await information(user);
  const counts = Object.fromEntries(CATEGORIES.map((c, i) => [c, results[i].length]));
  let items = [...(kind === 'INFO' ? [] : actions), ...info].filter((x) => want.includes(x.category));
  if (overdue === 'true' || overdue === true) items = items.filter((x) => x.overdue);
  const search = String(q || '').trim().toLowerCase();
  if (search) items = items.filter((x) => `${x.title} ${x.reference || ''} ${x.what || ''}`.toLowerCase().includes(search));
  return {
    items: sortItems(items),
    counts: { ...counts, total: actions.length, overdue: actions.filter((x) => x.overdue).length, urgent: actions.filter((x) => x.priority === 'URGENT').length, info: kind === 'ACTION' ? undefined : info.length },
  };
}

/** Just the numbers, for badges. */
export async function actionCounts(user) {
  const { counts } = await actionCentre(user, { kind: 'ACTION' });
  return counts;
}
