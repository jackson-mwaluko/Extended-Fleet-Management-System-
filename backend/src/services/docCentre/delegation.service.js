/*
 * Out of office: acting for someone else while they are away. A person names
 * who acts for them, for how long (at most 90 days) and on what (scopes):
 * signing, tasks, correspondence, notice and knowledge approvals, service
 * desk approvals, resource booking approvals, document reviews, visitors.
 * The Super Admin can set it up for anyone; it can start from the person's
 * approved HR leave (dates and acting person filled in).
 *
 * It never grants more than that: the delegate signs with their own
 * signature, marked "for <name>", uses only stamps they themselves may use,
 * and every action records who really did it and for whom. Confidential
 * items stay with the person unless they allow them. It ends by itself at the
 * end date (both are told), or earlier when ended.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessCompany } from '../../utils/companyScope.js';
import { notify } from '../notification.service.js';
import { ownRole, personName } from './stamps.service.js';

export const MAX_DAYS = 90;
export const SCOPES = ['SIGNING', 'TASKS', 'CORRESPONDENCE', 'NOTICES', 'KNOWLEDGE', 'SERVICE_DESK', 'RESOURCES', 'DOCUMENT_REVIEW', 'VISITORS'];
export const SCOPE_LABEL = {
  SIGNING: 'Sign and stamp documents', TASKS: 'Work on their tasks', CORRESPONDENCE: 'Act on correspondence routed to them',
  NOTICES: 'Approve memos and circulars', KNOWLEDGE: 'Approve policies and SOPs', SERVICE_DESK: 'Approve service requests',
  RESOURCES: 'Approve room and resource bookings', DOCUMENT_REVIEW: 'Review documents before signing', VISITORS: 'Receive their visitors',
};
const SELECT = { id: true, firstName: true, lastName: true, email: true, jobTitle: true, role: true, isActive: true, companyId: true };
const bad = (m) => ApiError.badRequest(m);
const day = (d) => new Date(d).toLocaleDateString('en-GB', { timeZone: 'Africa/Dar_es_Salaam', day: 'numeric', month: 'short', year: 'numeric' });

async function shape(rows) {
  const ids = [...new Set(rows.flatMap((r) => [r.userId, r.delegateId]))];
  const people = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: SELECT }) : [];
  const name = Object.fromEntries(people.map((p) => [p.id, personName(p)]));
  const now = new Date();
  return rows.map((r) => ({
    ...r, scopes: r.scopes?.length ? r.scopes : ['SIGNING'], user: name[r.userId] || '', delegate: name[r.delegateId] || '',
    state: r.revokedAt ? 'ENDED' : r.endsAt <= now ? 'FINISHED' : r.startsAt > now ? 'UPCOMING' : 'ACTIVE',
  }));
}

/** Who signs for me, and who I sign for (the Super Admin also sees everyone's, with all=true). */
export async function list(user, { all } = {}) {
  const everyone = all === 'true' && ownRole(user) === 'SUPER_ADMIN';
  const recent = new Date(Date.now() - 30 * 86400000);
  const rows = await prisma.signDelegation.findMany({
    where: everyone ? { endsAt: { gt: recent } } : { OR: [{ userId: user.id }, { delegateId: user.id }], endsAt: { gt: recent } },
    orderBy: { startsAt: 'desc' }, take: 200,
  });
  const out = await shape(rows);
  return { given: out.filter((r) => r.userId === user.id), received: out.filter((r) => r.delegateId === user.id), all: everyone ? out : undefined };
}

export async function create(req, { userId, delegateId, startsAt, endsAt, reason, scopes, limits, excludeConfidential, leaveRequestId } = {}) {
  const forWhom = userId && userId !== req.user.id ? userId : req.user.id;
  if (forWhom !== req.user.id && ownRole(req.user) !== 'SUPER_ADMIN') throw ApiError.forbidden('Only the Super Admin can set this up for someone else.');
  if (!delegateId || delegateId === forWhom) throw bad('Choose someone else to act for you.');
  const chosen = scopes === undefined ? ['SIGNING'] : [...new Set((Array.isArray(scopes) ? scopes : [scopes]).map(String))];
  if (!chosen.length) throw bad('Choose at least one thing they may do for you.');
  const unknown = chosen.filter((x) => !SCOPES.includes(x));
  if (unknown.length) throw bad(`Unknown: ${unknown.join(', ')}.`);
  const start = startsAt ? new Date(startsAt) : new Date();
  const end = new Date(endsAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw bad('Choose the dates.');
  if (end <= start) throw bad('The end must be after the start.');
  if (end < new Date()) throw bad('The end is already past.');
  if (end - start > MAX_DAYS * 86400000) throw bad(`At most ${MAX_DAYS} days at a time.`);
  const [principal, delegate] = await Promise.all([
    prisma.user.findUnique({ where: { id: forWhom }, select: SELECT }),
    prisma.user.findUnique({ where: { id: delegateId }, select: SELECT }),
  ]);
  if (!principal?.isActive) throw bad('That person is not active.');
  if (!delegate?.isActive) throw bad('Choose an active person to act for you.');
  if (principal.companyId && !(await canAccessCompany(delegate, principal.companyId))) throw bad(`${personName(delegate)} does not work for ${personName(principal)}'s company.`);
  if (leaveRequestId) {
    const leave = await prisma.leaveRequest.findFirst({ where: { id: String(leaveRequestId), employee: { userId: forWhom }, status: 'APPROVED', deletedAt: null }, select: { id: true } });
    if (!leave) throw bad('That leave is not an approved leave of this person.');
  }
  const overlap = await prisma.signDelegation.findFirst({ where: { userId: forWhom, revokedAt: null, startsAt: { lt: end }, endsAt: { gt: start } } });
  if (overlap) throw bad('Someone already acts for this person in those dates. End that first.');
  const row = await prisma.signDelegation.create({ data: {
    userId: forWhom, delegateId, startsAt: start, endsAt: end, reason: String(reason || '').trim().slice(0, 300) || null, createdById: req.user.id,
    scopes: SCOPES.filter((x) => chosen.includes(x)), limits: String(limits || '').trim().slice(0, 500) || null,
    excludeConfidential: excludeConfidential !== false, leaveRequestId: leaveRequestId ? String(leaveRequestId) : null,
  } });
  const what = row.scopes.map((x) => SCOPE_LABEL[x].toLowerCase()).join(', ');
  await notify({
    userId: delegateId, type: 'DOCUMENT', link: '/doc-centre/out-of-office', email: true,
    title: `You act for ${personName(principal)}`,
    message: `From ${day(start)} to ${day(end)}: ${what}. Your own name and signature are recorded, marked "for ${personName(principal)}".${row.limits ? ` Limits: ${row.limits}` : ''}`,
  }).catch(() => null);
  return (await shape([row]))[0];
}

/* ── Using it: who may act for whom, right now ───────────────────────── */

const activeWhere = (now) => ({ revokedAt: null, startsAt: { lte: now }, endsAt: { gt: now } });

/** The people this user acts for in that scope, right now. */
export async function actingFor(userId, scope, now = new Date(), { confidential = false } = {}) {
  if (!userId) return [];
  const rows = await prisma.signDelegation.findMany({ where: { delegateId: userId, scopes: { has: scope }, ...activeWhere(now), ...(confidential ? { excludeConfidential: false } : {}) }, select: { userId: true } });
  return [...new Set(rows.map((r) => r.userId))];
}

/** Whether the user may act as ownerId in that scope (themselves, or as their delegate). Returns the owner's id it acts for, or null. */
export async function canActFor(user, ownerId, scope, { confidential = false } = {}) {
  if (!ownerId) return null;
  if (user.id === ownerId) return ownerId;
  const ids = await actingFor(user.id, scope, new Date(), { confidential });
  return ids.includes(ownerId) ? ownerId : null;
}

/** ownerId → [delegate ids] for those owners, in that scope, right now. */
export async function delegatesFor(ownerIds, scope, now = new Date()) {
  const ids = [...new Set((ownerIds || []).filter(Boolean))];
  if (!ids.length) return {};
  const rows = await prisma.signDelegation.findMany({ where: { userId: { in: ids }, scopes: { has: scope }, ...activeWhere(now) }, select: { userId: true, delegateId: true } });
  const out = {};
  for (const r of rows) (out[r.userId] ||= []).push(r.delegateId);
  return out;
}

/** Tells the person and, while they are away, whoever acts for them in that scope. */
export async function notifyWithDelegates(scope, payload) {
  await notify(payload).catch(() => null);
  const map = await delegatesFor([payload.userId], scope).catch(() => ({}));
  const owner = (map[payload.userId] || []).length ? await prisma.user.findUnique({ where: { id: payload.userId }, select: SELECT }) : null;
  for (const d of map[payload.userId] || []) {
    await notify({ ...payload, userId: d, title: `For ${personName(owner)}: ${payload.title}`, groupKey: undefined, onceSince: undefined }).catch(() => null);
  }
}

/** The person's approved leave from today on, with the acting person HR recorded (to fill the form). */
export async function leaveSuggestions(user) {
  const emp = await prisma.employee.findUnique({ where: { userId: user.id }, select: { id: true } });
  if (!emp) return [];
  const today = new Date(new Date().toISOString().slice(0, 10));
  const rows = await prisma.leaveRequest.findMany({
    where: { employeeId: emp.id, status: 'APPROVED', deletedAt: null, endDate: { gte: today } },
    select: { id: true, number: true, startDate: true, endDate: true, totalDays: true, leaveType: { select: { name: true } }, actingEmployee: { select: { userId: true, firstName: true, lastName: true } } },
    orderBy: { startDate: 'asc' }, take: 10,
  });
  return rows.map((l) => ({
    id: l.id, number: l.number, type: l.leaveType?.name || 'Leave', startDate: l.startDate, endDate: l.endDate, days: Number(l.totalDays || 0),
    acting: l.actingEmployee?.userId ? { id: l.actingEmployee.userId, name: [l.actingEmployee.firstName, l.actingEmployee.lastName].filter(Boolean).join(' ') } : null,
  }));
}

/** Tells both people when a delegation has ended (by date or by hand); runs from the scheduler. */
export async function runDelegationJobs(now = new Date()) {
  const ended = await prisma.signDelegation.findMany({
    where: { closedNoticeAt: null, OR: [{ endsAt: { lte: now } }, { revokedAt: { not: null } }], endsAt: { gt: new Date(now.getTime() - 7 * 86400000) } },
    take: 200,
  });
  for (const r of ended) {
    const claimed = await prisma.signDelegation.updateMany({ where: { id: r.id, closedNoticeAt: null }, data: { closedNoticeAt: now } });
    if (!claimed.count) continue;
    const people = await prisma.user.findMany({ where: { id: { in: [r.userId, r.delegateId] } }, select: SELECT });
    const name = Object.fromEntries(people.map((p) => [p.id, personName(p)]));
    await notify({ userId: r.delegateId, type: 'DOCUMENT', link: '/doc-centre/out-of-office', title: `You no longer act for ${name[r.userId] || 'them'}`, message: 'The out-of-office delegation has ended. Their work goes back to them.' }).catch(() => null);
    await notify({ userId: r.userId, type: 'DOCUMENT', link: '/doc-centre/out-of-office', title: 'Your out-of-office delegation has ended', message: `${name[r.delegateId] || 'Your delegate'} no longer acts for you. See what they did in the activity log.` }).catch(() => null);
  }
  return { ended: ended.length };
}

export async function revoke(req, id) {
  const row = await prisma.signDelegation.findUnique({ where: { id } });
  if (!row) throw ApiError.notFound('Not found');
  if (row.userId !== req.user.id && row.delegateId !== req.user.id && ownRole(req.user) !== 'SUPER_ADMIN') throw ApiError.notFound('Not found');
  if (row.revokedAt) throw bad('It has already ended.');
  const updated = await prisma.signDelegation.update({ where: { id }, data: { revokedAt: new Date(), revokedById: req.user.id } });
  return (await shape([updated]))[0];
}
