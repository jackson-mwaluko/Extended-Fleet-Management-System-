/*
 * Signing for someone else while they are away. A person names who signs for
 * them and for how long (at most 90 days); the Super Admin can set it up for
 * anyone. The delegate signs with their own signature, marked "for <name>",
 * and uses only stamps they themselves may use. It can be ended early.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessCompany } from '../../utils/companyScope.js';
import { notify } from '../notification.service.js';
import { ownRole, personName } from './stamps.service.js';

export const MAX_DAYS = 90;
const SELECT = { id: true, firstName: true, lastName: true, email: true, jobTitle: true, role: true, isActive: true, companyId: true };
const bad = (m) => ApiError.badRequest(m);
const day = (d) => new Date(d).toLocaleDateString('en-GB', { timeZone: 'Africa/Dar_es_Salaam', day: 'numeric', month: 'short', year: 'numeric' });

async function shape(rows) {
  const ids = [...new Set(rows.flatMap((r) => [r.userId, r.delegateId]))];
  const people = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: SELECT }) : [];
  const name = Object.fromEntries(people.map((p) => [p.id, personName(p)]));
  const now = new Date();
  return rows.map((r) => ({
    ...r, user: name[r.userId] || '', delegate: name[r.delegateId] || '',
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

export async function create(req, { userId, delegateId, startsAt, endsAt, reason } = {}) {
  const forWhom = userId && userId !== req.user.id ? userId : req.user.id;
  if (forWhom !== req.user.id && ownRole(req.user) !== 'SUPER_ADMIN') throw ApiError.forbidden('Only the Super Admin can set this up for someone else.');
  if (!delegateId || delegateId === forWhom) throw bad('Choose someone else to sign for you.');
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
  if (!delegate?.isActive) throw bad('Choose an active person to sign for you.');
  if (principal.companyId && !(await canAccessCompany(delegate, principal.companyId))) throw bad(`${personName(delegate)} does not work for ${personName(principal)}'s company.`);
  const overlap = await prisma.signDelegation.findFirst({ where: { userId: forWhom, revokedAt: null, startsAt: { lt: end }, endsAt: { gt: start } } });
  if (overlap) throw bad('Someone already signs for this person in those dates. End that first.');
  const row = await prisma.signDelegation.create({ data: { userId: forWhom, delegateId, startsAt: start, endsAt: end, reason: String(reason || '').trim().slice(0, 300) || null, createdById: req.user.id } });
  await notify({
    userId: delegateId, type: 'DOCUMENT', link: '/doc-centre', email: true,
    title: `You sign for ${personName(principal)}`,
    message: `From ${day(start)} to ${day(end)} you can sign documents waiting for ${personName(principal)}, with your own signature marked "for ${personName(principal)}".`,
  }).catch(() => null);
  return (await shape([row]))[0];
}

export async function revoke(req, id) {
  const row = await prisma.signDelegation.findUnique({ where: { id } });
  if (!row) throw ApiError.notFound('Not found');
  if (row.userId !== req.user.id && row.delegateId !== req.user.id && ownRole(req.user) !== 'SUPER_ADMIN') throw ApiError.notFound('Not found');
  if (row.revokedAt) throw bad('It has already ended.');
  const updated = await prisma.signDelegation.update({ where: { id }, data: { revokedAt: new Date(), revokedById: req.user.id } });
  return (await shape([updated]))[0];
}
