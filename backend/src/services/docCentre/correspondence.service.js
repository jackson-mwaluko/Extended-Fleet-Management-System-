/*
 * The correspondence register: letters received (INCOMING), letters sent
 * (OUTGOING) and internal memos (INTERNAL), each with its register number,
 * its scans (encrypted), the other party and their reference, an owner (the
 * action officer) and, when a reply is needed, a reply-by date.
 *
 * Circulation: an item is routed to people, a department or a role, to act
 * on (ACTION), to read (INFORMATION) or to acknowledge (ACKNOWLEDGE). Each
 * person marks it read / acknowledged / done; when every ACTION is done the
 * item is ACTIONED. Owners and the registry close it (CLOSED, i.e. filed).
 *
 * Who sees what: the people on it (registered it, own it, routed to it); for
 * items that are not confidential also the registry (Super Admin, GCEO,
 * General Manager, HR Manager) of the companies they can access. Confidential
 * items: only the people on it and the Super Admin.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessCompany, companyScopeWhere, resolveWriteCompanyId } from '../../utils/companyScope.js';
import { notify } from '../notification.service.js';
import { moduleEnabledResolver } from '../moduleVisibility.service.js';
import { putSecret, getSecret, sha256 } from './vault.js';
import { addEvent, verifyChain, origin } from './events.js';
import { ownRole, personName } from './stamps.service.js';
import { CATEGORIES, canView as canViewSigned } from './signing.service.js';
import { createComposed, updateComposed } from './builder.service.js';
import { CLASSIFICATIONS, PRIORITIES } from './office.shared.js';
import { actingFor } from './delegation.service.js';

export const DIRECTIONS = ['INCOMING', 'OUTGOING', 'INTERNAL'];
export const CHANNELS = ['HAND', 'POST', 'EMAIL', 'COURIER', 'PORTAL', 'OTHER'];
export const STATUSES = ['OPEN', 'IN_PROGRESS', 'ACTIONED', 'CLOSED'];
/** Where an item stands, as the registry follows it (kept in the stage column by refreshStage). */
export const STAGES = ['REGISTERED', 'ASSIGNED', 'UNDER_REVIEW', 'AWAITING_RESPONSE', 'RESPONSE_PREPARED', 'ACTIONED', 'DISPATCHED', 'CLOSED', 'ARCHIVED'];
export { PRIORITIES, CLASSIFICATIONS };
export const PURPOSES = ['ACTION', 'INFORMATION', 'ACKNOWLEDGE'];
export const REGISTRY = ['SUPER_ADMIN', 'GCEO', 'GENERAL_MANAGER', 'HR_MANAGER'];
export const MAX_FILES = 10;
export const MAX_ROUTE = 200;
const FILE_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
const PREFIX = { INCOMING: 'IN', OUTGOING: 'OUT', INTERNAL: 'MEMO' };
const LINK = (id) => `/doc-centre/correspondence/${id}`;
const T = 'correspondenceEvent';
const USER_SELECT = { id: true, firstName: true, lastName: true, email: true, jobTitle: true, role: true, departmentId: true, isActive: true, companyId: true };

const bad = (m) => ApiError.badRequest(m);
const text = (v, max, label, required = false) => {
  const s = String(v ?? '').trim();
  if (required && !s) throw bad(`${label} is required.`);
  if (s.length > max) throw bad(`${label} is too long (${max} characters at most).`);
  return s || null;
};
const date = (v, label) => {
  if (v == null || v === '') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw bad(`${label} is not a valid date.`);
  return d;
};
const flag = (v) => v === true || v === 'true';
export const isRegistry = (user) => REGISTRY.includes(ownRole(user));

/* ── Access ───────────────────────────────────────────────────────────── */

export const involvedWhere = (userId) => ({ OR: [{ createdById: userId }, { ownerId: userId }, { routes: { some: { userId } } }] });
const involved = (user, c) => c.createdById === user.id || c.ownerId === user.id || (c.routes || []).some((r) => r.userId === user.id);

/** The people this user acts for (CORRESPONDENCE) whose routes are on this item. */
async function actingOn(user, c) {
  const secret = c.confidential || ['CONFIDENTIAL', 'RESTRICTED'].includes(c.classification);
  const ids = await actingFor(user.id, 'CORRESPONDENCE', new Date(), { confidential: secret });
  return ids.filter((x) => (c.routes || []).some((r) => r.userId === x && !r.completedAt));
}

export async function canSee(user, c) {
  if (involved(user, c)) return true;
  if ((await actingOn(user, c)).length) return true;
  if (c.classification === 'RESTRICTED') return false; // only the people on it
  if (c.confidential) return ownRole(user) === 'SUPER_ADMIN' && canAccessCompany(user, c.companyId);
  return isRegistry(user) && canAccessCompany(user, c.companyId);
}

/** Owners, the person who registered it, and the registry may change it and route it. */
async function canManage(user, c) {
  if (c.createdById === user.id || c.ownerId === user.id) return true;
  if (c.classification === 'RESTRICTED') return false;
  if (c.confidential) return ownRole(user) === 'SUPER_ADMIN' && canAccessCompany(user, c.companyId);
  return isRegistry(user) && canAccessCompany(user, c.companyId);
}

async function load(user, id) {
  const c = await prisma.correspondence.findUnique({ where: { id }, include: { routes: true } });
  if (!c || !(await canSee(user, c))) throw ApiError.notFound('Correspondence not found');
  return c;
}

/** The item for someone who may see it, without marking it read (AI summaries). */
export async function readOnly(user, id) {
  return load(user, String(id));
}

async function manageable(user, id) {
  const c = await load(user, id);
  if (!(await canManage(user, c))) throw ApiError.forbidden('Only its owner, the person who registered it, or the registry can do that.');
  if (c.disposedAt) throw bad('This item was disposed of under the retention rules.');
  return c;
}

function locked(id, fn) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "Correspondence" WHERE id = ${id} FOR UPDATE`;
    return fn(tx);
  }, { maxWait: 15000, timeout: 60000 });
}

/* ── Registering ──────────────────────────────────────────────────────── */

async function nextNumber(db, companyId, direction) {
  const c = await db.company.findUnique({ where: { id: companyId }, select: { code: true, shortName: true, name: true } });
  const code = String(c?.code || c?.shortName || (c?.name || 'CO').split(/\s+/).map((w) => w[0]).join('')).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'CO';
  const prefix = `${code}/${PREFIX[direction]}/${new Date().getUTCFullYear()}/`;
  const last = await db.correspondence.findFirst({ where: { number: { startsWith: prefix } }, orderBy: { number: 'desc' }, select: { number: true } });
  return `${prefix}${String((last ? Number(last.number.slice(prefix.length)) || 0 : 0) + 1).padStart(4, '0')}`;
}

async function storeFiles(files = []) {
  if (files.length > MAX_FILES) throw bad(`At most ${MAX_FILES} files.`);
  const out = [];
  for (const f of files) {
    if (!FILE_TYPES.includes(f.mimetype)) throw bad(`${f.originalname}: use PDF, PNG, JPG or WEBP.`);
    out.push({ name: String(f.originalname || 'file').slice(0, 200), type: f.mimetype, size: f.size || f.buffer.length, hash: sha256(f.buffer), key: await putSecret(f.buffer, 'file.bin'), at: new Date().toISOString() });
  }
  return out;
}

async function checkOwner(ownerId, companyId) {
  if (!ownerId) return null;
  const u = await prisma.user.findUnique({ where: { id: ownerId }, select: USER_SELECT });
  if (!u?.isActive || !(await canAccessCompany(u, companyId))) throw bad('The owner must work for this company.');
  return u;
}

function fields(body, current = {}) {
  const direction = String(body.direction ?? current.direction ?? '').toUpperCase();
  if (!DIRECTIONS.includes(direction)) throw bad('Choose incoming, outgoing or internal memo.');
  const category = String(body.category ?? current.category ?? 'LETTER').toUpperCase();
  if (!CATEGORIES.includes(category)) throw bad('Choose a category.');
  const channel = body.channel !== undefined ? (body.channel ? String(body.channel).toUpperCase() : null) : current.channel ?? null;
  if (channel && !CHANNELS.includes(channel)) throw bad('Choose how it came or went.');
  const pick = (k, fn) => (body[k] !== undefined ? fn(body[k]) : current[k] ?? null);
  const out = {
    direction, category, channel,
    subject: text(body.subject ?? current.subject, 300, 'The subject', true),
    partyName: pick('partyName', (v) => text(v, 200, 'The name')),
    partyAddress: pick('partyAddress', (v) => text(v, 500, 'The address')),
    partyReference: pick('partyReference', (v) => text(v, 120, 'Their reference')),
    letterDate: pick('letterDate', (v) => date(v, 'The letter date')),
    summary: pick('summary', (v) => text(v, 4000, 'The summary')),
    departmentId: pick('departmentId', (v) => v || null),
    replyNeeded: body.replyNeeded !== undefined ? flag(body.replyNeeded) : current.replyNeeded ?? false,
    dueDate: pick('dueDate', (v) => date(v, 'The reply-by date')),
    confidential: body.confidential !== undefined ? flag(body.confidential) : current.confidential ?? false,
    priority: pick('priority', (v) => { const p = String(v || 'NORMAL').toUpperCase(); if (!PRIORITIES.includes(p)) throw bad('Choose a priority.'); return p; }) || 'NORMAL',
    instructions: pick('instructions', (v) => text(v, 2000, 'The instructions')),
  };
  // Classification: CONFIDENTIAL and RESTRICTED keep the confidential flag on (older screens send only the flag).
  if (body.classification !== undefined) {
    const k = String(body.classification || '').toUpperCase();
    if (!CLASSIFICATIONS.includes(k)) throw bad('Choose a classification.');
    out.classification = k;
    out.confidential = ['CONFIDENTIAL', 'RESTRICTED'].includes(k);
  } else if (body.confidential !== undefined) {
    out.classification = out.confidential ? (['CONFIDENTIAL', 'RESTRICTED'].includes(current.classification) ? current.classification : 'CONFIDENTIAL') : (['CONFIDENTIAL', 'RESTRICTED'].includes(current.classification) ? 'INTERNAL' : current.classification || 'INTERNAL');
  }
  if (body.registeredAt !== undefined) out.registeredAt = date(body.registeredAt, 'The date') || new Date();
  if (direction !== 'INTERNAL' && !out.partyName) throw bad(direction === 'INCOMING' ? 'Who is it from?' : 'Who is it to?');
  return out;
}

export async function register(req, body = {}, files = []) {
  const companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: body.companyId, actingCompanyId: req.actingCompanyId, required: true });
  const data = fields(body);
  const owner = await checkOwner(body.ownerId, companyId);
  let signDocumentId = null;
  if (body.signDocumentId) {
    const sd = await prisma.signDocument.findUnique({ where: { id: body.signDocumentId }, include: { steps: { select: { signerId: true } } } });
    if (!sd || sd.companyId !== companyId || !(await canViewSigned(req.user, sd))) throw bad('That signed document could not be found.');
    if (sd.status !== 'COMPLETED') throw bad('Only a completed signed document can be registered as sent.');
    signDocumentId = sd.id;
  }
  let reply = null;
  if (body.inReplyToId) {
    reply = await load(req.user, body.inReplyToId);
    if (reply.companyId !== companyId) throw bad('The letter being answered belongs to another company.');
  }
  const stored = await storeFiles(files);
  for (let tries = 0; ; tries += 1) {
    try {
      const c = await prisma.$transaction(async (tx) => {
        // An outgoing letter is registered as sent unless it is still to go (sent: false).
        const sentNow = data.direction === 'OUTGOING' && body.sent !== false && body.sent !== 'false';
        const row = await tx.correspondence.create({ data: {
          ...data, companyId, number: await nextNumber(tx, companyId, data.direction), ownerId: owner?.id || null,
          files: stored, signDocumentId, inReplyToId: reply?.id || null, createdById: req.user.id,
          ...(sentNow ? { dispatchedAt: data.registeredAt || new Date(), dispatchedById: req.user.id, dispatchMethod: data.channel || null } : {}),
        } });
        await addEvent(tx, row.id, { userId: req.user.id, action: 'REGISTERED', detail: { number: row.number, files: stored.length, ...origin(req) } }, T);
        if (reply && !['ACTIONED', 'CLOSED'].includes(reply.status)) {
          await tx.correspondence.update({ where: { id: reply.id }, data: { status: 'ACTIONED' } });
          await addEvent(tx, reply.id, { userId: req.user.id, action: 'REPLIED', detail: { reply: row.number } }, T);
        }
        return row;
      });
      await refreshStage(c.id);
      if (reply) await refreshStage(reply.id);
      if (owner && owner.id !== req.user.id) await tellOwner(c, owner.id, 'You are the owner of a new item');
      return c;
    } catch (e) {
      if (e.code === 'P2002' && tries < 3) continue;
      throw e;
    }
  }
}

const tellOwner = (c, userId, title) => notify({ userId, type: 'DOCUMENT', title, message: `${c.number}: ${c.subject}${c.dueDate ? `. Reply by ${new Date(c.dueDate).toLocaleDateString('en-GB')}` : ''}.`, link: LINK(c.id), email: true }).catch(() => null);

export async function update(req, id, body = {}) {
  const c = await manageable(req.user, id);
  const data = fields({ ...body, direction: c.direction }, c);
  let newOwner = null;
  if (body.ownerId !== undefined && (body.ownerId || null) !== c.ownerId) {
    newOwner = await checkOwner(body.ownerId, c.companyId);
    data.ownerId = newOwner?.id || null;
  }
  const out = await locked(id, async (tx) => {
    const row = await tx.correspondence.update({ where: { id }, data });
    await addEvent(tx, id, { userId: req.user.id, action: 'UPDATED', detail: { owner: newOwner ? personName(newOwner) : undefined } }, T);
    return row;
  });
  await refreshStage(id);
  if (newOwner && newOwner.id !== req.user.id) await tellOwner(out, newOwner.id, 'You are now the owner of an item');
  return out;
}

export async function addFiles(req, id, files = []) {
  const c = await manageable(req.user, id);
  if (!files.length) throw bad('Choose the files to add.');
  if ((c.files || []).length + files.length > MAX_FILES) throw bad(`At most ${MAX_FILES} files.`);
  const stored = await storeFiles(files);
  return locked(id, async (tx) => {
    const cur = await tx.correspondence.findUnique({ where: { id } });
    const row = await tx.correspondence.update({ where: { id }, data: { files: [...(cur.files || []), ...stored] } });
    await addEvent(tx, id, { userId: req.user.id, action: 'FILES_ADDED', detail: { files: stored.map((f) => ({ name: f.name, hash: f.hash })) } }, T);
    return row;
  });
}

export async function file(req, id, index) {
  const c = await load(req.user, id);
  if (c.disposedAt) throw new ApiError(410, 'This item was disposed of under the retention rules.');
  const f = (c.files || [])[Number(index)];
  if (!f?.key) throw ApiError.notFound('File not found');
  return { bytes: await getSecret(f.key), name: f.name, type: f.type };
}

/* ── Circulation ──────────────────────────────────────────────────────── */

/** The people to route to: named users, everyone in a department, everyone with a role (of this company). */
async function recipients(companyId, { userIds = [], departmentId, role }) {
  const or = [];
  if (userIds.length) or.push({ id: { in: userIds.slice(0, MAX_ROUTE) } });
  if (departmentId) or.push({ departmentId });
  if (role) or.push({ role: String(role) });
  if (!or.length) throw bad('Choose people, a department or a role.');
  const users = await prisma.user.findMany({
    where: { isActive: true, OR: or, AND: [{ OR: [{ companyId }, { allCompanies: true }, { companies: { some: { id: companyId } } }] }] },
    select: USER_SELECT, take: MAX_ROUTE + 1,
  });
  if (users.length > MAX_ROUTE) throw bad(`That is more than ${MAX_ROUTE} people. Choose a smaller group.`);
  if (!users.length) throw bad('Nobody of this company matches.');
  return users;
}

const PURPOSE_WORD = { ACTION: 'for your action', INFORMATION: 'for your information', ACKNOWLEDGE: 'to acknowledge' };

export async function route(req, id, body = {}) {
  const c = await manageable(req.user, id);
  if (c.status === 'CLOSED') throw bad('Reopen it first.');
  const purpose = String(body.purpose || '').toUpperCase();
  if (!PURPOSES.includes(purpose)) throw bad('Choose action, information or acknowledge.');
  const instructions = text(body.instructions, 1000, 'The instructions');
  const dueDate = date(body.dueDate, 'The due date');
  const people = await recipients(c.companyId, { userIds: Array.isArray(body.userIds) ? body.userIds : [], departmentId: body.departmentId, role: body.role });
  const fresh = people.filter((u) => !c.routes.some((r) => r.userId === u.id && r.purpose === purpose && !r.completedAt));
  if (!fresh.length) throw bad('They already have it.');
  await locked(id, async (tx) => {
    // A finished route for the same purpose is opened again.
    for (const u of fresh) {
      await tx.correspondenceRoute.upsert({
        where: { correspondenceId_userId_purpose: { correspondenceId: id, userId: u.id, purpose } },
        update: { instructions, dueDate, sentById: req.user.id, sentAt: new Date(), readAt: null, acknowledgedAt: null, completedAt: null, note: null },
        create: { correspondenceId: id, userId: u.id, purpose, instructions, dueDate, sentById: req.user.id },
      });
    }
    if (purpose === 'ACTION' && ['OPEN', 'ACTIONED'].includes(c.status)) await tx.correspondence.update({ where: { id }, data: { status: 'IN_PROGRESS' } });
    await addEvent(tx, id, { userId: req.user.id, action: 'ROUTED', detail: { purpose, people: fresh.map((u) => personName(u)).slice(0, 50), count: fresh.length, instructions } }, T);
  });
  const from = personName(await prisma.user.findUnique({ where: { id: req.user.id }, select: USER_SELECT }));
  await Promise.all(fresh.filter((u) => u.id !== req.user.id).map((u) => notify({
    userId: u.id, type: 'DOCUMENT', link: LINK(id), email: purpose !== 'INFORMATION',
    title: `${c.direction === 'INTERNAL' ? 'Memo' : 'Letter'} sent to you ${PURPOSE_WORD[purpose]}`,
    message: `${c.number}: ${c.subject}, from ${from}${dueDate ? `. Due ${dueDate.toLocaleDateString('en-GB')}` : ''}.`,
    severity: purpose === 'ACTION' ? 'WARNING' : 'INFO',
  }).catch(() => null)));
  await refreshStage(id);
  return { routed: fresh.length };
}

/** Opening it marks the user's routes read. */
async function markRead(req, c) {
  const unread = c.routes.filter((r) => r.userId === req.user.id && !r.readAt);
  if (!unread.length) return;
  await locked(c.id, async (tx) => {
    await tx.correspondenceRoute.updateMany({ where: { id: { in: unread.map((r) => r.id) } }, data: { readAt: new Date() } });
    await addEvent(tx, c.id, { userId: req.user.id, action: 'READ', detail: origin(req) }, T);
  }).catch(() => null);
}

/** "I have read it": the user's INFORMATION and ACKNOWLEDGE routes. */
export async function acknowledge(req, id) {
  const c = await load(req.user, id);
  let mine = c.routes.filter((r) => r.userId === req.user.id && r.purpose !== 'ACTION' && !r.completedAt);
  let forId = null;
  if (!mine.length) {
    const acting = await actingOn(req.user, c);
    mine = c.routes.filter((r) => acting.includes(r.userId) && r.purpose !== 'ACTION' && !r.completedAt);
    forId = mine[0]?.userId || null;
  }
  if (!mine.length) throw bad('There is nothing for you to acknowledge.');
  const now = new Date();
  await locked(id, async (tx) => {
    await tx.correspondenceRoute.updateMany({ where: { id: { in: mine.map((r) => r.id) } }, data: { readAt: now, acknowledgedAt: now, completedAt: now } });
    await addEvent(tx, id, { userId: req.user.id, action: 'ACKNOWLEDGED', detail: { ...origin(req), ...(forId ? { forUserId: forId } : {}) }, at: now }, T);
  });
  return { acknowledged: mine.length };
}

/** "Done": the user's ACTION route, with what was done. */
export async function complete(req, id, { note } = {}) {
  const c = await load(req.user, id);
  let mine = c.routes.find((r) => r.userId === req.user.id && r.purpose === 'ACTION' && !r.completedAt);
  if (!mine) {
    const acting = await actingOn(req.user, c);
    mine = c.routes.find((r) => acting.includes(r.userId) && r.purpose === 'ACTION' && !r.completedAt);
  }
  if (!mine) throw bad('There is no action waiting for you.');
  const forId = mine.userId !== req.user.id ? mine.userId : null;
  const what = text(note, 1000, 'The note', true);
  const now = new Date();
  const done = await locked(id, async (tx) => {
    await tx.correspondenceRoute.update({ where: { id: mine.id }, data: { readAt: mine.readAt || now, completedAt: now, note: what } });
    const open = await tx.correspondenceRoute.count({ where: { correspondenceId: id, purpose: 'ACTION', completedAt: null } });
    if (!open && c.status === 'IN_PROGRESS') await tx.correspondence.update({ where: { id }, data: { status: 'ACTIONED' } });
    await addEvent(tx, id, { userId: req.user.id, action: 'ACTION_DONE', detail: { note: what, ...origin(req), ...(forId ? { forUserId: forId } : {}) }, at: now }, T);
    return !open;
  });
  const who = personName(await prisma.user.findUnique({ where: { id: req.user.id }, select: USER_SELECT }));
  const tell = [...new Set([c.ownerId, c.createdById, mine.sentById].filter((u) => u && u !== req.user.id))];
  await Promise.all(tell.map((u) => notify({ userId: u, type: 'DOCUMENT', link: LINK(id), title: done ? 'All actions done' : 'Action done', message: `${who} on ${c.number}: ${what}` }).catch(() => null)));
  await refreshStage(id);
  return { allDone: done };
}

export async function close(req, id, { note } = {}) {
  const c = await manageable(req.user, id);
  if (c.status === 'CLOSED') throw bad('It is already closed.');
  const why = text(note, 500, 'The note');
  const out = await locked(id, async (tx) => {
    const row = await tx.correspondence.update({ where: { id }, data: { status: 'CLOSED', closedAt: new Date() } });
    await addEvent(tx, id, { userId: req.user.id, action: 'CLOSED', detail: { note: why } }, T);
    return row;
  });
  await refreshStage(id);
  return out;
}

export async function reopen(req, id) {
  const c = await manageable(req.user, id);
  if (c.status !== 'CLOSED') throw bad('It is not closed.');
  const open = c.routes.some((r) => r.purpose === 'ACTION' && !r.completedAt);
  const out = await locked(id, async (tx) => {
    const row = await tx.correspondence.update({ where: { id }, data: { status: open ? 'IN_PROGRESS' : 'OPEN', closedAt: null, archivedAt: null, archivedById: null } });
    await addEvent(tx, id, { userId: req.user.id, action: 'REOPENED' }, T);
    return row;
  });
  await refreshStage(id);
  return out;
}

/** Outgoing: record that it actually went — how, and its tracking or courier reference. */
export async function dispatch(req, id, body = {}) {
  const c = await manageable(req.user, id);
  if (c.direction !== 'OUTGOING') throw bad('Only an outgoing letter is dispatched.');
  if (c.dispatchedAt) throw bad('It is already recorded as sent.');
  const method = String(body.method || c.channel || '').toUpperCase();
  if (!CHANNELS.includes(method)) throw bad('Choose how it was sent.');
  const reference = text(body.reference, 200, 'The reference');
  const at = date(body.at, 'The date') || new Date();
  const out = await locked(id, async (tx) => {
    const row = await tx.correspondence.update({ where: { id }, data: { dispatchedAt: at, dispatchedById: req.user.id, dispatchMethod: method, dispatchReference: reference, channel: c.channel || method } });
    await addEvent(tx, id, { userId: req.user.id, action: 'DISPATCHED', detail: { method, reference } }, T);
    return row;
  });
  await refreshStage(id);
  if (c.inReplyToId) await refreshStage(c.inReplyToId);
  return out;
}

/** The registry archives a closed item: it leaves the working lists and shows as Archived. */
export async function archive(req, id) {
  const c = await manageable(req.user, id);
  if (c.status !== 'CLOSED') throw bad('Close it before archiving.');
  if (c.archivedAt) throw bad('It is already archived.');
  if (!isRegistry(req.user)) throw ApiError.forbidden('Only the registry archives correspondence.');
  const out = await locked(id, async (tx) => {
    const row = await tx.correspondence.update({ where: { id }, data: { archivedAt: new Date(), archivedById: req.user.id } });
    await addEvent(tx, id, { userId: req.user.id, action: 'ARCHIVED' }, T);
    return row;
  });
  await refreshStage(id);
  return out;
}

/** Where an item stands (pure): from its status, owner, routes, reply and dispatch. */
export function stageOf(c, { routes = [], replies = [] } = {}) {
  if (c.archivedAt) return 'ARCHIVED';
  if (c.status === 'CLOSED') return 'CLOSED';
  if (c.direction === 'OUTGOING') return c.dispatchedAt ? 'DISPATCHED' : (c.signDocumentId || (c.files || []).length ? 'RESPONSE_PREPARED' : 'UNDER_REVIEW');
  if (replies.some((r) => r.dispatchedAt)) return 'DISPATCHED';
  if (replies.length || c.responseStartedAt) return 'RESPONSE_PREPARED';
  if (['ACTIONED', 'IN_PROGRESS'].includes(c.status) && c.replyNeeded) return 'AWAITING_RESPONSE';
  if (c.status === 'ACTIONED') return 'ACTIONED';
  if (c.status === 'IN_PROGRESS') return 'UNDER_REVIEW';
  if (c.ownerId || routes.some((r) => r.purpose === 'ACTION')) return 'ASSIGNED';
  return 'REGISTERED';
}

/** Recomputes and saves an item's stage after anything that moves it. */
export async function refreshStage(id) {
  const c = await prisma.correspondence.findUnique({ where: { id }, include: { routes: { select: { purpose: true } } } });
  if (!c) return null;
  const replies = await prisma.correspondence.findMany({ where: { inReplyToId: id }, select: { dispatchedAt: true } });
  const stage = stageOf(c, { routes: c.routes, replies });
  if (stage !== c.stage) await prisma.correspondence.update({ where: { id }, data: { stage } });
  return stage;
}

/** Starts a reply in the document builder, on the letterhead, addressed to the sender. */
export async function startReply(req, id) {
  const c = await load(req.user, id);
  if (c.direction !== 'INCOMING') throw bad('Only a letter received can be answered.');
  const draft = await createComposed({ ...req, actingCompanyId: c.companyId }, { templateId: 'starter-letter', companyId: c.companyId, title: `Reply: ${c.subject}`.slice(0, 200), confidential: c.confidential });
  await updateComposed(req, draft.id, { values: {
    recipient: [c.partyName, c.partyAddress].filter(Boolean).join('\n'),
    subject: `${c.subject}${c.partyReference ? ` (your ref. ${c.partyReference})` : ''}`,
  } });
  await locked(id, async (tx) => {
    await tx.correspondence.update({ where: { id }, data: { responseStartedAt: c.responseStartedAt || new Date() } });
    await addEvent(tx, id, { userId: req.user.id, action: 'REPLY_STARTED', detail: { reference: draft.reference } }, T);
  });
  await refreshStage(id);
  return { composedId: draft.id };
}

/* ── Reading ──────────────────────────────────────────────────────────── */

async function visibleWhere(user, { box }) {
  if (box === 'routed') return { routes: { some: { userId: user.id, completedAt: null } } };
  if (box === 'mine') return involvedWhere(user.id);
  if (!isRegistry(user)) return involvedWhere(user.id);
  const scope = await companyScopeWhere(user, 'companyId', null, { includeShared: false });
  return { AND: [scope, ownRole(user) === 'SUPER_ADMIN' ? {} : { OR: [{ confidential: false }, involvedWhere(user.id)] }] };
}

export async function list(user, { box = 'all', direction, status, stage, priority, overdue, q, year, page = 1, pageSize = 50 } = {}) {
  const and = [await visibleWhere(user, { box }), { disposedAt: null }];
  if (direction && DIRECTIONS.includes(direction)) and.push({ direction });
  if (status && STATUSES.includes(status)) and.push({ status });
  if (stage && STAGES.includes(stage)) and.push({ stage });
  else and.push({ archivedAt: null }); // archived items show only when asked for (and in the Archive)
  if (priority && PRIORITIES.includes(priority)) and.push({ priority });
  if (overdue === 'true' || overdue === true) and.push({ dueDate: { lt: new Date() }, status: { in: ['OPEN', 'IN_PROGRESS'] } });
  if (year && /^\d{4}$/.test(String(year))) and.push({ registeredAt: { gte: new Date(`${year}-01-01T00:00:00Z`), lt: new Date(`${Number(year) + 1}-01-01T00:00:00Z`) } });
  const search = String(q || '').trim();
  if (search) and.push({ OR: ['subject', 'number', 'partyName', 'partyReference'].map((k) => ({ [k]: { contains: search, mode: 'insensitive' } })) });
  const where = { AND: and };
  const take = Math.min(100, Math.max(1, Number(pageSize) || 50));
  const skip = (Math.max(1, Number(page) || 1) - 1) * take;
  const [rows, total] = await Promise.all([
    prisma.correspondence.findMany({ where, include: { routes: true }, orderBy: { registeredAt: 'desc' }, take, skip }),
    prisma.correspondence.count({ where }),
  ]);
  const people = await namesFor(rows.map((r) => r.ownerId));
  const now = new Date();
  return {
    total,
    rows: rows.map((r) => {
      const mine = r.routes.filter((x) => x.userId === user.id && !x.completedAt);
      return {
        id: r.id, number: r.number, direction: r.direction, subject: r.subject, category: r.category, partyName: r.partyName, status: r.status,
        registeredAt: r.registeredAt, dueDate: r.dueDate, replyNeeded: r.replyNeeded, confidential: r.confidential, owner: people[r.ownerId] || null,
        stage: r.stage, priority: r.priority, classification: r.classification, dispatchedAt: r.dispatchedAt,
        overdue: !!(r.dueDate && r.dueDate < now && !['ACTIONED', 'CLOSED'].includes(r.status)),
        files: (r.files || []).length, waitingFor: mine.map((x) => x.purpose),
      };
    }),
  };
}

async function namesFor(ids) {
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return {};
  const users = await prisma.user.findMany({ where: { id: { in: list } }, select: USER_SELECT });
  return Object.fromEntries(users.map((u) => [u.id, personName(u)]));
}

export async function detail(req, id) {
  const c = await load(req.user, id);
  await markRead(req, c);
  const [events, replies, linked, reply, company, dept] = await Promise.all([
    prisma.correspondenceEvent.findMany({ where: { documentId: id }, orderBy: [{ at: 'asc' }, { id: 'asc' }] }),
    prisma.correspondence.findMany({ where: { inReplyToId: id }, select: { id: true, number: true, subject: true, registeredAt: true } }),
    c.signDocumentId ? prisma.signDocument.findUnique({ where: { id: c.signDocumentId }, select: { id: true, number: true, title: true, status: true } }) : null,
    c.inReplyToId ? prisma.correspondence.findUnique({ where: { id: c.inReplyToId }, select: { id: true, number: true, subject: true } }) : null,
    prisma.company.findUnique({ where: { id: c.companyId }, select: { id: true, name: true } }),
    c.departmentId ? prisma.department.findUnique({ where: { id: c.departmentId }, select: { id: true, name: true } }) : null,
  ]);
  const routes = await prisma.correspondenceRoute.findMany({ where: { correspondenceId: id }, orderBy: { sentAt: 'asc' } });
  const people = await namesFor([c.ownerId, c.createdById, c.dispatchedById, ...routes.flatMap((r) => [r.userId, r.sentById]), ...events.map((e) => e.userId)]);
  const mine = routes.filter((r) => r.userId === req.user.id && !r.completedAt);
  const { files, ...rest } = c;
  return {
    ...rest, routes: undefined, company, department: dept,
    owner: c.ownerId ? { id: c.ownerId, name: people[c.ownerId] } : null, registeredBy: people[c.createdById] || null,
    dispatchedBy: c.dispatchedById ? people[c.dispatchedById] || null : null,
    files: (files || []).map((f, i) => ({ index: i, name: f.name, type: f.type, size: f.size, hash: f.hash, at: f.at, disposed: !!f.disposed })),
    circulation: routes.map((r) => ({ id: r.id, user: people[r.userId] || '', userId: r.userId, purpose: r.purpose, instructions: r.instructions, dueDate: r.dueDate, sentBy: people[r.sentById] || '', sentAt: r.sentAt, readAt: r.readAt, acknowledgedAt: r.acknowledgedAt, completedAt: r.completedAt, note: r.note })),
    events: events.map((e) => ({ id: e.id, at: e.at, action: e.action, by: e.userId ? people[e.userId] || '' : 'FleetOps', detail: e.detail })),
    recordIntact: verifyChain(events),
    signDocument: linked, inReplyTo: reply, replies,
    me: {
      canManage: !c.disposedAt && await canManage(req.user, c),
      canDispatch: !c.disposedAt && c.direction === 'OUTGOING' && !c.dispatchedAt && await canManage(req.user, c),
      canArchive: !c.disposedAt && c.status === 'CLOSED' && !c.archivedAt && isRegistry(req.user) && await canManage(req.user, c),
      canAcknowledge: mine.some((r) => r.purpose !== 'ACTION'),
      canComplete: mine.some((r) => r.purpose === 'ACTION'),
      waitingFor: mine.map((r) => ({ purpose: r.purpose, instructions: r.instructions, dueDate: r.dueDate })),
    },
  };
}

export async function counts(user) {
  const [routed, owned, overdue] = await Promise.all([
    prisma.correspondenceRoute.count({ where: { userId: user.id, completedAt: null, correspondence: { disposedAt: null } } }),
    prisma.correspondence.count({ where: { ownerId: user.id, status: { in: ['OPEN', 'IN_PROGRESS'] }, disposedAt: null } }),
    prisma.correspondence.count({ where: { ownerId: user.id, status: { in: ['OPEN', 'IN_PROGRESS'] }, dueDate: { lt: new Date() }, disposedAt: null } }),
  ]);
  return { routed, owned, overdue };
}

/** The registry's tracking view: how many items stand at each stage, and how many are overdue. */
export async function tracking(user, { direction } = {}) {
  const base = { AND: [await visibleWhere(user, { box: 'all' }), { disposedAt: null }, ...(DIRECTIONS.includes(direction) ? [{ direction }] : [])] };
  const [byStage, overdue] = await Promise.all([
    prisma.correspondence.groupBy({ by: ['stage'], where: base, _count: true }),
    prisma.correspondence.count({ where: { AND: [base, { dueDate: { lt: new Date() }, status: { in: ['OPEN', 'IN_PROGRESS'] } }] } }),
  ]);
  return { stages: Object.fromEntries(STAGES.map((st) => [st, byStage.find((r) => r.stage === st)?._count || 0])), overdue };
}

/* ── Reminders ────────────────────────────────────────────────────────── */

/** Daily: overdue actions, acknowledgements waiting more than 3 days, replies past their date. */
export async function runCorrespondenceReminders(now = new Date()) {
  const since = new Date(now.getTime() - 20 * 3600 * 1000);
  const ackBefore = new Date(now.getTime() - 3 * 24 * 3600 * 1000);
  const { isEnabled, any } = await moduleEnabledResolver('documents');
  if (!any) return { routes: 0, replies: 0, sent: 0 };
  const routes = (await prisma.correspondenceRoute.findMany({
    where: { completedAt: null, correspondence: { status: { not: 'CLOSED' }, disposedAt: null }, OR: [{ dueDate: { lt: now } }, { purpose: 'ACKNOWLEDGE', sentAt: { lt: ackBefore } }] },
    include: { correspondence: { select: { id: true, number: true, subject: true, companyId: true } } },
    take: 3000,
  })).filter((r) => isEnabled(r.correspondence.companyId));
  let sent = 0;
  for (const r of routes) {
    const overdue = r.dueDate && r.dueDate < now;
    const n = await notify({
      userId: r.userId, type: 'DOCUMENT', link: LINK(r.correspondence.id), onceSince: since, severity: overdue ? 'WARNING' : 'INFO', email: !!overdue,
      title: overdue ? 'Overdue: correspondence waiting for you' : 'Please acknowledge',
      message: `${r.correspondence.number}: ${r.correspondence.subject}.`,
    }).catch(() => null);
    if (n) sent += 1;
  }
  const replies = (await prisma.correspondence.findMany({ where: { replyNeeded: true, dueDate: { lt: now }, status: { in: ['OPEN', 'IN_PROGRESS'] }, ownerId: { not: null }, disposedAt: null }, take: 2000 })).filter((c) => isEnabled(c.companyId));
  for (const c of replies) {
    const n = await notify({ userId: c.ownerId, type: 'DOCUMENT', link: LINK(c.id), onceSince: since, severity: 'WARNING', email: true, title: 'Reply overdue', message: `${c.number}: ${c.subject} needed a reply by ${c.dueDate.toLocaleDateString('en-GB')}.` }).catch(() => null);
    if (n) sent += 1;
    // Raising it with the owner's managers is an escalation rule (escalation.service.js, E-Office Settings).
  }
  return { routes: routes.length, replies: replies.length, sent };
}
