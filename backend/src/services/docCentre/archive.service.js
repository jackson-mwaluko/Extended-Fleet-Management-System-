/*
 * The archive: completed signed documents and filed correspondence, in one
 * place, with how long each is kept.
 *
 * Retention: rules per kind (SIGNED / CORRESPONDENCE) and category, for one
 * company or every company (Super Admin). Without a rule: signed documents
 * 10 years, correspondence 7 years from completion / registration.
 *
 * Nothing is deleted automatically. Past its date an item is "due for
 * disposal"; only the Super Admin can dispose of it, with a reason and their
 * PIN or app password. The files are destroyed; the register entry and its
 * record stay, marked disposed. A legal hold stops disposal.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { companyScopeWhere } from '../../utils/companyScope.js';
import { confirmIdentity } from '../advance/salaryPrivacy.service.js';
import { dropSecret } from './vault.js';
import { addEvent, origin } from './events.js';
import { ownRole, personName } from './stamps.service.js';
import { CATEGORIES, OVERSEERS, involves } from './signing.service.js';
import { canSee as canSeeCorrespondence, involvedWhere, isRegistry } from './correspondence.service.js';

export const KINDS = ['SIGNED', 'CORRESPONDENCE'];
export const DEFAULT_YEARS = { SIGNED: 10, CORRESPONDENCE: 7 };
const bad = (m) => ApiError.badRequest(m);
const isSuper = (user) => ownRole(user) === 'SUPER_ADMIN';
function requireSuper(user) {
  if (!isSuper(user)) throw ApiError.forbidden('Only a Super Admin can do that.');
}

/* ── Rules ────────────────────────────────────────────────────────────── */

/** Years to keep, most specific rule first (pure). */
export function yearsFor(rules, { companyId, kind, category }) {
  const find = (c, cat) => rules.find((r) => (r.companyId || null) === c && r.kind === kind && r.category === cat);
  return (find(companyId, category) || find(companyId, '*') || find(null, category) || find(null, '*'))?.years ?? DEFAULT_YEARS[kind];
}

export function keepUntil(from, years) {
  if (!from) return null;
  const d = new Date(from);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return d;
}

export async function listRules(user) {
  const scope = await companyScopeWhere(user, 'companyId', null, { includeShared: false });
  const rules = await prisma.retentionRule.findMany({ where: { OR: [scope, { companyId: null }] }, orderBy: [{ kind: 'asc' }, { category: 'asc' }] });
  return { rules, defaults: DEFAULT_YEARS, canManage: isSuper(user) };
}

export async function saveRule(req, { companyId = null, kind, category = '*', years }) {
  requireSuper(req.user);
  const k = String(kind || '').toUpperCase();
  if (!KINDS.includes(k)) throw bad('Choose signed documents or correspondence.');
  const cat = category === '*' ? '*' : String(category || '').toUpperCase();
  if (cat !== '*' && !CATEGORIES.includes(cat)) throw bad('Choose a category.');
  const y = Number(years);
  if (!Number.isInteger(y) || y < 1 || y > 100) throw bad('Keep records between 1 and 100 years.');
  const existing = await prisma.retentionRule.findFirst({ where: { companyId: companyId || null, kind: k, category: cat } });
  if (existing) return prisma.retentionRule.update({ where: { id: existing.id }, data: { years: y, updatedById: req.user.id } });
  return prisma.retentionRule.create({ data: { companyId: companyId || null, kind: k, category: cat, years: y, updatedById: req.user.id } });
}

export async function removeRule(req, id) {
  requireSuper(req.user);
  await prisma.retentionRule.delete({ where: { id } }).catch(() => { throw ApiError.notFound('Rule not found'); });
}

/* ── The archive ──────────────────────────────────────────────────────── */

async function signedWhere(user) {
  if (OVERSEERS.includes(ownRole(user))) {
    const scope = await companyScopeWhere(user, 'companyId', null, { includeShared: false });
    return { OR: [involves(user.id), { AND: [scope, isSuper(user) ? {} : { confidential: false }] }] };
  }
  return involves(user.id);
}

async function correspondenceWhere(user) {
  if (!isRegistry(user)) return involvedWhere(user.id);
  const scope = await companyScopeWhere(user, 'companyId', null, { includeShared: false });
  return { OR: [involvedWhere(user.id), { AND: [scope, isSuper(user) ? {} : { confidential: false }] }] };
}

const yearRange = (field, year) => (/^\d{4}$/.test(String(year || ''))
  ? { [field]: { gte: new Date(`${year}-01-01T00:00:00Z`), lt: new Date(`${Number(year) + 1}-01-01T00:00:00Z`) } } : {});

export async function list(user, { kind = 'SIGNED', q, year, category, due, page = 1, pageSize = 50 } = {}) {
  const k = String(kind).toUpperCase();
  if (!KINDS.includes(k)) throw bad('Choose signed documents or correspondence.');
  const search = String(q || '').trim();
  const cat = category && CATEGORIES.includes(String(category).toUpperCase()) ? String(category).toUpperCase() : null;
  const rules = await prisma.retentionRule.findMany();
  const take = Math.min(200, Math.max(1, Number(pageSize) || 50));
  const skip = (Math.max(1, Number(page) || 1) - 1) * take;
  const now = new Date();
  let rows;
  let total;
  if (k === 'SIGNED') {
    const where = { AND: [await signedWhere(user), { status: 'COMPLETED' }, yearRange('completedAt', year), cat ? { category: cat } : {},
      search ? { OR: ['title', 'number'].map((f) => ({ [f]: { contains: search, mode: 'insensitive' } })) } : {}] };
    // "Due" needs every row's own rule: filter after reading (archives are modest; capped).
    const all = await prisma.signDocument.findMany({ where, orderBy: { completedAt: 'desc' }, take: due === 'true' ? 5000 : take, skip: due === 'true' ? 0 : skip,
      select: { id: true, number: true, title: true, category: true, companyId: true, completedAt: true, confidential: true, legalHold: true, disposedAt: true, disposalReason: true } });
    rows = all.map((d) => {
      const until = keepUntil(d.completedAt, yearsFor(rules, { companyId: d.companyId, kind: k, category: d.category }));
      return { ...d, kind: k, date: d.completedAt, keepUntil: until, dueForDisposal: !d.disposedAt && !d.legalHold && until && until < now };
    });
    total = due === 'true' ? rows.length : await prisma.signDocument.count({ where });
  } else {
    const where = { AND: [await correspondenceWhere(user), { status: 'CLOSED' }, yearRange('registeredAt', year), cat ? { category: cat } : {},
      search ? { OR: ['subject', 'number', 'partyName', 'partyReference'].map((f) => ({ [f]: { contains: search, mode: 'insensitive' } })) } : {}] };
    const all = await prisma.correspondence.findMany({ where, orderBy: { registeredAt: 'desc' }, take: due === 'true' ? 5000 : take, skip: due === 'true' ? 0 : skip,
      select: { id: true, number: true, subject: true, direction: true, partyName: true, category: true, companyId: true, registeredAt: true, confidential: true, legalHold: true, disposedAt: true, disposalReason: true } });
    rows = all.map((c) => {
      const until = keepUntil(c.registeredAt, yearsFor(rules, { companyId: c.companyId, kind: k, category: c.category }));
      return { ...c, title: c.subject, kind: k, date: c.registeredAt, keepUntil: until, dueForDisposal: !c.disposedAt && !c.legalHold && until && until < now };
    });
    total = due === 'true' ? rows.length : await prisma.correspondence.count({ where });
  }
  if (due === 'true') rows = rows.filter((r) => r.dueForDisposal).slice(skip, skip + take);
  return { rows, total, canManage: isSuper(user) };
}

/* ── Hold and disposal (Super Admin) ──────────────────────────────────── */

async function record(user, kind, id) {
  if (kind === 'SIGNED') {
    const d = await prisma.signDocument.findUnique({ where: { id }, include: { steps: { select: { signerId: true } } } });
    if (!d) throw ApiError.notFound('Document not found');
    return d;
  }
  if (kind === 'CORRESPONDENCE') {
    const c = await prisma.correspondence.findUnique({ where: { id }, include: { routes: true } });
    if (!c || !(await canSeeCorrespondence(user, c))) throw ApiError.notFound('Correspondence not found');
    return c;
  }
  throw bad('Choose signed documents or correspondence.');
}

const TABLE = { SIGNED: ['signDocument', 'signEvent', 'SignDocument'], CORRESPONDENCE: ['correspondence', 'correspondenceEvent', 'Correspondence'] };

function lockRow(tx, kind, id) {
  return kind === 'SIGNED'
    ? tx.$executeRaw`SELECT id FROM "SignDocument" WHERE id = ${id} FOR UPDATE`
    : tx.$executeRaw`SELECT id FROM "Correspondence" WHERE id = ${id} FOR UPDATE`;
}

export async function setHold(req, kind, id, { hold, reason } = {}) {
  requireSuper(req.user);
  const k = String(kind).toUpperCase();
  const r = await record(req.user, k, id);
  const on = hold === true || hold === 'true';
  const why = String(reason || '').trim().slice(0, 500);
  if (on && !why) throw bad('Say why it is on hold (e.g. the case or audit).');
  const [model, events] = TABLE[k];
  return prisma.$transaction(async (tx) => {
    await lockRow(tx, k, r.id);
    const row = await tx[model].update({ where: { id: r.id }, data: { legalHold: on } });
    await addEvent(tx, r.id, { userId: req.user.id, action: on ? 'LEGAL_HOLD' : 'HOLD_RELEASED', detail: { reason: why || null } }, events);
    return { id: row.id, legalHold: row.legalHold };
  });
}

/** Destroys the files of an item past its retention date. The register entry stays. */
export async function dispose(req, kind, id, { reason, pin, password } = {}) {
  requireSuper(req.user);
  const k = String(kind).toUpperCase();
  const r = await record(req.user, k, id);
  const why = String(reason || '').trim().slice(0, 500);
  if (!why) throw bad('Give the reason for disposal.');
  if (r.disposedAt) throw bad('It has already been disposed of.');
  if (r.legalHold) throw bad('It is on legal hold. Release the hold first.');
  if (k === 'SIGNED' && r.status !== 'COMPLETED') throw bad('Only completed documents are disposed of.');
  if (k === 'CORRESPONDENCE' && r.status !== 'CLOSED') throw bad('Close it first.');
  const rules = await prisma.retentionRule.findMany();
  const from = k === 'SIGNED' ? r.completedAt : r.registeredAt;
  const until = keepUntil(from, yearsFor(rules, { companyId: r.companyId, kind: k, category: r.category }));
  if (!until || until > new Date()) throw bad(`It must be kept until ${until ? until.toLocaleDateString('en-GB') : 'its retention date'}.`);
  await confirmIdentity(req.user.id, { pin, password });

  const keys = k === 'SIGNED'
    ? [r.originalKey, r.workingKey, r.finalKey, ...((r.attachments || []).map((a) => a.key))]
    : (r.files || []).map((f) => f.key);
  const [model, events] = TABLE[k];
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await lockRow(tx, k, r.id);
    const data = { disposedAt: now, disposedById: req.user.id, disposalReason: why };
    if (k === 'CORRESPONDENCE') data.files = (r.files || []).map(({ name, type, size, hash }) => ({ name, type, size, hash, disposed: true }));
    await tx[model].update({ where: { id: r.id }, data });
    await addEvent(tx, r.id, { userId: req.user.id, action: 'DISPOSED', detail: { reason: why, keptUntil: until.toISOString(), files: keys.filter(Boolean).length, ...origin(req) } }, events);
  });
  [...new Set(keys.filter(Boolean))].forEach(dropSecret);
  const who = personName(await prisma.user.findUnique({ where: { id: req.user.id }, select: { firstName: true, lastName: true } }));
  return { disposed: true, by: who, at: now };
}
