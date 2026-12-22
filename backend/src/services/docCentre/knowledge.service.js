/*
 * E-Office Knowledge Centre: policies, SOPs, employee handbooks, departmental
 * guidelines, training materials, forms, business templates, management
 * directives and FAQs.
 *
 * A document has an owner, a company and (optionally) the departments it is
 * for, effective / review / expiry dates, tags and related documents. Its
 * content lives in numbered versions: a version is written as a draft, sent
 * for publication approval and published; the previous one is kept
 * (SUPERSEDED). When a version is significant and the document needs
 * acknowledgement, everyone it is for must acknowledge it again. Everyone it
 * is for is told about each new version. Owners are reminded before the
 * review date, and an expired document is taken out of the library.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { accessibleCompanyIds, canAccessCompany, resolveWriteCompanyId } from '../../utils/companyScope.js';
import { notify } from '../notification.service.js';
import { getSecret } from './vault.js';
import { ownRole, personName } from './stamps.service.js';
import { DEPARTMENTS as LADDER, EXECUTIVE_ROLES } from '../../config/roleLadder.js';
import { bad, nextNumber, peopleById, storeFiles } from './office.shared.js';
import { canActFor, actingFor, notifyWithDelegates } from './delegation.service.js';

export const CATEGORIES = ['POLICY', 'SOP', 'HANDBOOK', 'GUIDELINE', 'TRAINING', 'FORM', 'TEMPLATE', 'DIRECTIVE', 'FAQ'];
export const APPROVERS = ['SUPER_ADMIN', 'GCEO', 'GENERAL_MANAGER', 'HR_MANAGER', 'COMPLIANCE_MANAGER'];
const AUTHOR_ROLES = new Set([...APPROVERS, ...EXECUTIVE_ROLES, 'DEPARTMENT_MANAGER', ...LADDER.flatMap((d) => d.manager), 'HR_OFFICER', 'COMPLIANCE_OFFICER', 'SHEQ_OFFICER']);
const MAX_AUDIENCE = 5000;
const LINK = (id) => `/doc-centre/knowledge?open=${id}`;
const MANAGE_LINK = (id) => `/doc-centre/knowledge/manage?open=${id}`;
const day = (d) => new Date(d).toLocaleDateString('en-GB', { timeZone: 'Africa/Dar_es_Salaam', day: 'numeric', month: 'short', year: 'numeric' });

export const isApprover = (user) => APPROVERS.includes(ownRole(user));
export const canAuthor = (user) => AUTHOR_ROLES.has(ownRole(user));

const text = (v, max, label, required = false) => {
  const s = String(v ?? '').trim();
  if (required && !s) throw bad(`${label} is required.`);
  if (s.length > max) throw bad(`${label} is too long (at most ${max} characters).`);
  return s;
};
const parse = (v, fallback) => {
  if (v === undefined) return fallback;
  if (typeof v === 'string' && /^\s*[[{]/.test(v)) { try { return JSON.parse(v); } catch { return fallback; } }
  return v;
};
const list = (v) => [...new Set((Array.isArray(v) ? v : typeof v === 'string' && v ? v.split(',') : []).map((x) => String(x).trim()).filter(Boolean))];
const dateOrNull = (v, label) => {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw bad(`${label} is not a date.`);
  return d;
};
const flag = (v) => v === true || v === 'true';

/* ── Access ───────────────────────────────────────────────────────────── */

async function departmentOf(user) {
  if (user.departmentId !== undefined) return user.departmentId || null;
  const u = await prisma.user.findUnique({ where: { id: user.id }, select: { departmentId: true } });
  return u?.departmentId || null;
}

/** May manage: the owner, the author, its approver, or a company approver. */
async function manages(user, d, versions = []) {
  if (d.ownerId === user.id || d.createdById === user.id) return true;
  if (versions.some((v) => v.approverId === user.id)) return true;
  return isApprover(user) && (d.status !== 'DRAFT' || versions.some((v) => v.status !== 'DRAFT')) && await canAccessCompany(user, d.companyId);
}

/** Is the document for this person (company, and department when it names some)? */
/** Pure: is it for this department (no departments = everyone)? */
export function forDepartment(d, deptId) {
  const depts = Array.isArray(d.departmentIds) ? d.departmentIds : [];
  return !depts.length || !!(deptId && depts.includes(deptId));
}

async function isFor(d, user, deptId) {
  return forDepartment(d, deptId) && await canAccessCompany(user, d.companyId);
}

async function load(user, id, { manage = false } = {}) {
  const d = await prisma.knowledgeDocument.findUnique({ where: { id: String(id) }, include: { versions: { orderBy: { version: 'desc' } } } });
  if (!d) throw ApiError.notFound('That document was not found.');
  const deptId = await departmentOf(user);
  const delegated = (await actingFor(user.id, 'KNOWLEDGE')).filter((x) => d.versions.some((v) => v.approverId === x && v.status === 'PENDING_APPROVAL'));
  const manager = delegated.length > 0 || await manages(user, d, d.versions);
  if (manage && !manager) throw ApiError.forbidden('You cannot change this document.');
  if (!manager && !(d.status === 'PUBLISHED' && await isFor(d, user, deptId))) throw ApiError.notFound('That document was not found.');
  return { d, manager, deptId };
}

/* ── Audience ─────────────────────────────────────────────────────────── */

export async function audienceIds(d) {
  const depts = Array.isArray(d.departmentIds) ? d.departmentIds : [];
  const inCompany = { OR: [{ companyId: d.companyId }, { companies: { some: { id: d.companyId } } }] };
  const users = await prisma.user.findMany({ where: { isActive: true, AND: [inCompany, ...(depts.length ? [{ departmentId: { in: depts } }] : [])] }, select: { id: true }, take: MAX_AUDIENCE + 1 });
  return users.slice(0, MAX_AUDIENCE).map((u) => u.id);
}

/* ── Writing ──────────────────────────────────────────────────────────── */

async function checkRelated(ids, companyId, selfId = null) {
  const want = list(ids).filter((x) => x !== selfId).slice(0, 20);
  if (!want.length) return [];
  const found = await prisma.knowledgeDocument.findMany({ where: { id: { in: want }, companyId }, select: { id: true } });
  return found.map((f) => f.id);
}

async function checkDepartments(ids, companyId) {
  const want = list(ids).slice(0, 50);
  if (!want.length) return [];
  const found = await prisma.department.findMany({ where: { id: { in: want } }, select: { id: true } });
  if (found.length !== want.length) throw bad('Choose departments from the list.');
  void companyId;
  return want;
}

function meta(body, current = {}) {
  const category = body.category !== undefined ? String(body.category) : current.category;
  if (!CATEGORIES.includes(category)) throw bad('Choose the kind of document.');
  const out = {
    category,
    title: body.title !== undefined ? text(body.title, 200, 'The title', true) : current.title,
    summary: body.summary !== undefined ? text(body.summary, 1000, 'The summary') || null : current.summary ?? null,
    tags: body.tags !== undefined ? list(parse(body.tags, [])).map((t) => t.slice(0, 40)).slice(0, 15) : current.tags || [],
    requiresAck: body.requiresAck !== undefined ? flag(body.requiresAck) : !!current.requiresAck,
  };
  for (const [k, label] of [['effectiveDate', 'The effective date'], ['reviewDate', 'The review date'], ['expiryDate', 'The expiry date']]) {
    const v = dateOrNull(body[k], label);
    out[k] = v === undefined ? current[k] ?? null : v;
  }
  if (out.effectiveDate && out.expiryDate && out.expiryDate <= out.effectiveDate) throw bad('It must expire after it takes effect.');
  return out;
}

export async function create(req, body = {}, files = []) {
  if (!canAuthor(req.user)) throw ApiError.forbidden('Managers, HR and Compliance write knowledge documents.');
  const companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: body.companyId, actingCompanyId: req.actingCompanyId, required: true });
  const data = meta(body);
  const stored = files.length ? await storeFiles(files, 10) : [];
  const departmentIds = await checkDepartments(parse(body.departmentIds, []), companyId);
  const relatedIds = await checkRelated(parse(body.relatedIds, []), companyId);
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        const d = await tx.knowledgeDocument.create({ data: {
          ...data, companyId, departmentIds, relatedIds, ownerId: req.user.id, createdById: req.user.id,
          number: await nextNumber(tx, 'knowledgeDocument', companyId, 'KB'),
        } });
        await tx.knowledgeVersion.create({ data: { documentId: d.id, version: 1, body: text(body.body, 100000, 'The text'), files: stored, changeNote: text(body.changeNote, 500, 'The change note') || 'First version', significant: true, createdById: req.user.id } });
        return d;
      });
    } catch (e) {
      if (e.code === 'P2002' && attempt < 3) continue;
      throw e;
    }
  }
}

export async function update(req, id, body = {}) {
  const { d } = await load(req.user, id, { manage: true });
  const data = meta(body, d);
  if (body.departmentIds !== undefined) data.departmentIds = await checkDepartments(parse(body.departmentIds, []), d.companyId);
  if (body.relatedIds !== undefined) data.relatedIds = await checkRelated(parse(body.relatedIds, []), d.companyId, d.id);
  if (body.ownerId !== undefined && body.ownerId && body.ownerId !== d.ownerId) {
    const o = await prisma.user.findFirst({ where: { id: String(body.ownerId), isActive: true }, select: { id: true } });
    if (!o) throw bad('Choose an active person as the owner.');
    data.ownerId = o.id;
  }
  if (data.reviewDate?.getTime() !== d.reviewDate?.getTime()) data.reviewNoticeAt = null;
  if (data.expiryDate?.getTime() !== d.expiryDate?.getTime()) {
    data.expiryNoticeAt = null;
    if (d.status === 'EXPIRED' && (!data.expiryDate || data.expiryDate > new Date())) data.status = 'PUBLISHED';
  }
  return prisma.knowledgeDocument.update({ where: { id: d.id }, data });
}

/** The draft being written: the latest version if it is not out yet, else a new one. */
export async function saveDraft(req, id, body = {}, files = []) {
  const { d } = await load(req.user, id, { manage: true });
  const latest = d.versions[0];
  const stored = files.length ? await storeFiles(files, 10) : [];
  const keep = body.keepFiles !== undefined ? list(parse(body.keepFiles, [])).map(Number) : null;
  if (latest && ['DRAFT', 'REJECTED'].includes(latest.status)) {
    const kept = keep ? (latest.files || []).filter((_f, i) => keep.includes(i)) : latest.files || [];
    return prisma.knowledgeVersion.update({ where: { id: latest.id }, data: {
      body: body.body !== undefined ? text(body.body, 100000, 'The text') : latest.body,
      changeNote: body.changeNote !== undefined ? text(body.changeNote, 500, 'The change note') || null : latest.changeNote,
      significant: body.significant !== undefined ? flag(body.significant) : latest.significant,
      files: [...kept, ...stored].slice(0, 15), status: 'DRAFT',
    } });
  }
  if (latest?.status === 'PENDING_APPROVAL') throw bad('A version is waiting for approval. Wait for the decision first.');
  const base = d.versions.find((v) => v.status === 'PUBLISHED') || latest;
  const kept = keep && base ? (base.files || []).filter((_f, i) => keep.includes(i)) : base?.files || [];
  return prisma.knowledgeVersion.create({ data: {
    documentId: d.id, version: (latest?.version || 0) + 1,
    body: body.body !== undefined ? text(body.body, 100000, 'The text') : base?.body || '',
    changeNote: text(body.changeNote, 500, 'The change note') || null,
    significant: body.significant !== undefined ? flag(body.significant) : true,
    files: [...kept, ...stored].slice(0, 15), createdById: req.user.id,
  } });
}

/** People who may approve publication in this company. */
export async function approversFor(user, companyId) {
  const rows = await prisma.user.findMany({ where: { isActive: true, id: { not: user.id }, role: { in: APPROVERS }, OR: [{ companyId }, { allCompanies: true }, { companies: { some: { id: companyId } } }] }, select: { id: true, firstName: true, lastName: true, jobTitle: true, role: true }, take: 50 });
  return rows.map((u) => ({ id: u.id, name: personName(u), jobTitle: u.jobTitle || null, role: u.role }));
}

export async function submit(req, id, { approverId } = {}) {
  const { d } = await load(req.user, id, { manage: true });
  const v = d.versions[0];
  if (!v || !['DRAFT', 'REJECTED'].includes(v.status)) throw bad('There is no draft version to send.');
  if (!v.body.trim() && !(v.files || []).length) throw bad('Write the text or attach the document first.');
  if (isApprover(req.user)) return publish(d, v, req.user, null);
  const allowed = await approversFor(req.user, d.companyId);
  const approver = allowed.find((a) => a.id === approverId);
  if (!approver) throw bad('Choose who approves its publication (General Manager, Group CEO, HR Manager, Compliance Manager or Super Admin).');
  await prisma.knowledgeVersion.update({ where: { id: v.id }, data: { status: 'PENDING_APPROVAL', approverId: approver.id, decisionNote: null } });
  await notifyWithDelegates('KNOWLEDGE', { userId: approver.id, type: 'DOCUMENT', title: 'A document is waiting for publication approval', message: `${d.number}: ${d.title} (version ${v.version}) — from ${personName(req.user)}.`, link: MANAGE_LINK(d.id), email: true, severity: 'ACTION_REQUIRED' });
  return { status: 'PENDING_APPROVAL' };
}

async function publish(d, v, actor, forId) {
  const now = new Date();
  const ackNeeded = d.requiresAck && (v.significant || !d.ackVersion);
  await prisma.$transaction([
    prisma.knowledgeVersion.updateMany({ where: { documentId: d.id, status: 'PUBLISHED' }, data: { status: 'SUPERSEDED' } }),
    prisma.knowledgeVersion.update({ where: { id: v.id }, data: { status: 'PUBLISHED', publishedAt: now, decidedById: actor.id, decidedForId: forId, decidedAt: now } }),
    prisma.knowledgeDocument.update({ where: { id: d.id }, data: {
      status: 'PUBLISHED', publishedVersion: v.version, ...(ackNeeded ? { ackVersion: v.version } : {}),
      ...(d.status === 'EXPIRED' && d.expiryDate && d.expiryDate <= now ? { expiryDate: null } : {}),
    } }),
  ]);
  const people = (await audienceIds(d)).filter((x) => x !== actor.id);
  const first = !d.publishedVersion;
  for (const userId of people) {
    await notify({
      userId, type: 'DOCUMENT', link: LINK(d.id), email: ackNeeded, severity: ackNeeded ? 'ACTION_REQUIRED' : undefined,
      groupKey: `kb:${d.id}:${v.version}`,
      title: `${first ? 'New' : 'Updated'} ${d.category.toLowerCase()}: ${d.title}`,
      message: `${d.number}, version ${v.version}${v.changeNote ? ` — ${v.changeNote}` : ''}.${ackNeeded ? ' Please read and acknowledge it.' : ''}`,
    }).catch(() => null);
  }
  return { status: 'PUBLISHED', version: v.version, reached: people.length, ackNeeded };
}

export async function decide(req, id, { approve, note } = {}) {
  const d = await prisma.knowledgeDocument.findUnique({ where: { id: String(id) }, include: { versions: { orderBy: { version: 'desc' } } } });
  if (!d) throw ApiError.notFound('That document was not found.');
  const v = d.versions.find((x) => x.status === 'PENDING_APPROVAL');
  if (!v) throw bad('Nothing is waiting for approval.');
  const forId = await canActFor(req.user, v.approverId, 'KNOWLEDGE');
  if (!forId) throw ApiError.forbidden('Only the chosen approver (or who acts for them) can decide.');
  const why = text(note, 500, 'The note') || null;
  const by = forId !== req.user.id ? forId : null;
  if (!approve) {
    if (!why) throw bad('Say what needs to change.');
    await prisma.knowledgeVersion.update({ where: { id: v.id }, data: { status: 'REJECTED', decidedById: req.user.id, decidedForId: by, decidedAt: new Date(), decisionNote: why } });
    await notify({ userId: d.ownerId, type: 'DOCUMENT', title: 'Your document was sent back', message: `${d.number}: ${d.title} (version ${v.version}) — ${why}`, link: MANAGE_LINK(d.id), email: true }).catch(() => null);
    return { status: 'REJECTED', forUserId: by };
  }
  if (why) await prisma.knowledgeVersion.update({ where: { id: v.id }, data: { decisionNote: why } });
  const out = await publish(d, v, req.user, by);
  if (d.ownerId !== req.user.id) await notify({ userId: d.ownerId, type: 'DOCUMENT', title: 'Your document is published', message: `${d.number}: ${d.title} (version ${v.version}).`, link: LINK(d.id) }).catch(() => null);
  return { ...out, forUserId: by };
}

export async function retire(req, id) {
  const { d } = await load(req.user, id, { manage: true });
  if (d.status === 'RETIRED') throw bad('It is already withdrawn.');
  return prisma.knowledgeDocument.update({ where: { id: d.id }, data: { status: 'RETIRED' } });
}

/* ── Reading ──────────────────────────────────────────────────────────── */

/** The library: published documents for this person. pending=true: only what they still have to acknowledge. */
export async function library(user, { category, q, pending, tag } = {}) {
  const ids = await accessibleCompanyIds(user);
  const deptId = await departmentOf(user);
  const search = String(q || '').trim();
  const rows = await prisma.knowledgeDocument.findMany({
    where: {
      status: 'PUBLISHED', ...(ids === 'ALL' ? {} : { companyId: { in: ids } }),
      ...(CATEGORIES.includes(category) ? { category } : {}),
      ...(search ? { OR: [{ title: { contains: search, mode: 'insensitive' } }, { summary: { contains: search, mode: 'insensitive' } }, { number: { contains: search, mode: 'insensitive' } }, { versions: { some: { status: 'PUBLISHED', body: { contains: search, mode: 'insensitive' } } } }] } : {}),
    },
    orderBy: [{ category: 'asc' }, { title: 'asc' }], take: 500,
  });
  // The query is already limited to the user's companies: only the department remains.
  const mineList = rows.filter((d) => forDepartment(d, deptId) && (!tag || (d.tags || []).includes(tag)));
  const acks = mineList.length ? await prisma.knowledgeAcknowledgement.findMany({ where: { userId: user.id, documentId: { in: mineList.map((d) => d.id) } }, select: { documentId: true, version: true, acknowledgedAt: true } }) : [];
  const acked = new Map(acks.map((a) => [`${a.documentId}:${a.version}`, a.acknowledgedAt]));
  let out = mineList.map((d) => {
    const need = d.requiresAck && d.ackVersion;
    return { ...d, ack: need ? { version: d.ackVersion, at: acked.get(`${d.id}:${d.ackVersion}`) || null, pending: !acked.has(`${d.id}:${d.ackVersion}`) } : null };
  });
  if (pending === 'true' || pending === true) out = out.filter((d) => d.ack?.pending);
  const counts = Object.fromEntries(CATEGORIES.map((c) => [c, mineList.filter((d) => d.category === c).length]));
  return { rows: out, counts, pendingAck: out.filter((d) => d.ack?.pending).length, tags: [...new Set(mineList.flatMap((d) => d.tags || []))].sort() };
}

/** What this person still has to acknowledge (for the Action Centre and badges). */
export async function pendingAcks(user) {
  const { rows } = await library(user, { pending: true });
  return rows;
}

export async function detail(user, id) {
  const { d, manager } = await load(user, id);
  const visibleVersions = manager ? d.versions : d.versions.filter((v) => ['PUBLISHED', 'SUPERSEDED'].includes(v.status));
  const current = d.versions.find((v) => v.status === 'PUBLISHED') || (manager ? d.versions[0] : null);
  const related = (d.relatedIds || []).length ? await prisma.knowledgeDocument.findMany({ where: { id: { in: d.relatedIds }, ...(manager ? {} : { status: 'PUBLISHED' }) }, select: { id: true, number: true, title: true, category: true, status: true } }) : [];
  const people = await peopleById([d.ownerId, ...d.versions.flatMap((v) => [v.createdById, v.approverId, v.decidedById, v.decidedForId])]);
  const ack = d.requiresAck && d.ackVersion ? await prisma.knowledgeAcknowledgement.findUnique({ where: { documentId_version_userId: { documentId: d.id, version: d.ackVersion, userId: user.id } } }) : null;
  const pendingVersion = d.versions.find((v) => v.status === 'PENDING_APPROVAL');
  const decideAs = pendingVersion ? await canActFor(user, pendingVersion.approverId, 'KNOWLEDGE') : null;
  const latest = d.versions[0];
  return {
    ...d, versions: undefined, owner: people.get(d.ownerId) || null,
    current: current ? { ...current, files: (current.files || []).map((f, i) => ({ name: f.name, type: f.type, size: f.size, index: i })) } : null,
    draft: manager && latest && ['DRAFT', 'REJECTED'].includes(latest.status) ? { ...latest, files: (latest.files || []).map((f, i) => ({ name: f.name, type: f.type, size: f.size, index: i })) } : null,
    history: visibleVersions.map((v) => ({ id: v.id, version: v.version, status: v.status, changeNote: v.changeNote, significant: v.significant, publishedAt: v.publishedAt, createdAt: v.createdAt, author: people.get(v.createdById) || null, approver: people.get(v.approverId) || null, decidedBy: people.get(v.decidedById) || null, decidedFor: people.get(v.decidedForId) || null, decisionNote: manager ? v.decisionNote : undefined })),
    related,
    ack: d.requiresAck && d.ackVersion ? { version: d.ackVersion, at: ack?.acknowledgedAt || null } : null,
    can: {
      manage: manager,
      edit: manager && (!latest || latest.status !== 'PENDING_APPROVAL') && d.status !== 'RETIRED',
      submit: manager && latest && ['DRAFT', 'REJECTED'].includes(latest.status),
      decide: !!decideAs,
      acknowledge: !!(d.status === 'PUBLISHED' && d.requiresAck && d.ackVersion && !ack),
      retire: manager && d.status !== 'RETIRED',
      register: manager && d.requiresAck,
    },
  };
}

export async function versionDetail(user, id, version) {
  const { d, manager } = await load(user, id);
  const v = d.versions.find((x) => x.version === Number(version));
  if (!v || (!manager && !['PUBLISHED', 'SUPERSEDED'].includes(v.status))) throw ApiError.notFound('That version was not found.');
  return { ...v, files: (v.files || []).map((f, i) => ({ name: f.name, type: f.type, size: f.size, index: i })) };
}

export async function file(user, id, version, index) {
  const { d, manager } = await load(user, id);
  const v = d.versions.find((x) => x.version === Number(version));
  if (!v || (!manager && !['PUBLISHED', 'SUPERSEDED'].includes(v.status))) throw ApiError.notFound('Not found');
  const f = (v.files || [])[Number(index)];
  if (!f) throw ApiError.notFound('Not found');
  return { bytes: await getSecret(f.key), name: f.name, type: f.type };
}

export async function acknowledge(user, id) {
  const { d, deptId } = await load(user, id);
  if (d.status !== 'PUBLISHED' || !d.requiresAck || !d.ackVersion) throw bad('This document does not need acknowledgement.');
  if (!(await isFor(d, user, deptId))) throw bad('This document is not addressed to you.');
  const row = await prisma.knowledgeAcknowledgement.upsert({
    where: { documentId_version_userId: { documentId: d.id, version: d.ackVersion, userId: user.id } },
    create: { documentId: d.id, version: d.ackVersion, userId: user.id }, update: {},
  });
  return { acknowledgedAt: row.acknowledgedAt, version: d.ackVersion };
}

/** Who has acknowledged the current version, who has not (managers). */
export async function register(user, id, { filter = 'all' } = {}) {
  const { d, manager } = await load(user, id);
  if (!manager) throw ApiError.forbidden('Only the document\'s owner and approvers see the register.');
  if (!d.requiresAck || !d.ackVersion) return { version: null, totals: { people: 0, done: 0, pending: 0 }, people: [] };
  const ids = await audienceIds(d);
  const acks = await prisma.knowledgeAcknowledgement.findMany({ where: { documentId: d.id, version: d.ackVersion }, select: { userId: true, acknowledgedAt: true } });
  const at = new Map(acks.map((a) => [a.userId, a.acknowledgedAt]));
  const people = await peopleById(ids);
  let rows = ids.map((uid) => ({ ...(people.get(uid) || { id: uid, name: '' }), acknowledgedAt: at.get(uid) || null }));
  const totals = { people: rows.length, done: rows.filter((r) => r.acknowledgedAt).length };
  totals.pending = totals.people - totals.done;
  if (filter === 'pending') rows = rows.filter((r) => !r.acknowledgedAt);
  if (filter === 'done') rows = rows.filter((r) => r.acknowledgedAt);
  rows.sort((a, b) => Number(!!a.acknowledgedAt) - Number(!!b.acknowledgedAt) || a.name.localeCompare(b.name));
  return { version: d.ackVersion, totals, people: rows.slice(0, 1000) };
}

/** Reminds everyone who has not acknowledged yet (managers; at most once a day). */
export async function remind(user, id) {
  const { d, manager } = await load(user, id);
  if (!manager) throw ApiError.forbidden('Only the document\'s owner and approvers can send reminders.');
  const reg = await register(user, id, { filter: 'pending' });
  for (const p of reg.people) {
    await notify({ userId: p.id, type: 'DOCUMENT', title: `Please acknowledge: ${d.title}`, message: `${d.number}, version ${reg.version}.`, link: LINK(d.id), severity: 'ACTION_REQUIRED', groupKey: `kb-remind:${d.id}:${p.id}`, onceSince: new Date(Date.now() - 86400000) }).catch(() => null);
  }
  return { reminded: reg.people.length };
}

/** For managers: box mine | approve | company. */
export async function manageList(user, { box = 'mine', q, status } = {}) {
  const search = String(q || '').trim();
  const ids = await accessibleCompanyIds(user);
  let where;
  if (box === 'approve') {
    const acting = await actingFor(user.id, 'KNOWLEDGE');
    where = { versions: { some: { status: 'PENDING_APPROVAL', approverId: { in: [user.id, ...acting] } } } };
  } else if (box === 'company') {
    if (!isApprover(user)) throw ApiError.forbidden('Only approvers see every document.');
    where = ids === 'ALL' ? {} : { companyId: { in: ids } };
  } else {
    where = { OR: [{ ownerId: user.id }, { createdById: user.id }] };
  }
  if (status) where = { AND: [where, { status: String(status) }] };
  if (search) where = { AND: [where, { OR: [{ title: { contains: search, mode: 'insensitive' } }, { number: { contains: search, mode: 'insensitive' } }] }] };
  const rows = await prisma.knowledgeDocument.findMany({ where, include: { versions: { orderBy: { version: 'desc' }, take: 1 } }, orderBy: { updatedAt: 'desc' }, take: 200 });
  const people = await peopleById(rows.map((r) => r.ownerId));
  const now = new Date();
  return {
    rows: rows.map((r) => ({ ...r, versions: undefined, owner: people.get(r.ownerId) || null, latest: r.versions[0] ? { version: r.versions[0].version, status: r.versions[0].status } : null, reviewDue: !!(r.reviewDate && r.reviewDate <= new Date(now.getTime() + 14 * 86400000)) })),
    canAuthor: canAuthor(user), isApprover: isApprover(user),
  };
}

export async function options(req) {
  const companyId = req.actingCompanyId || req.user.companyId || null;
  const [departments, approvers, docs] = await Promise.all([
    prisma.department.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 300 }),
    companyId ? approversFor(req.user, companyId) : [],
    companyId ? prisma.knowledgeDocument.findMany({ where: { companyId, status: { in: ['PUBLISHED', 'DRAFT'] } }, select: { id: true, number: true, title: true, category: true }, orderBy: { title: 'asc' }, take: 500 }) : [],
  ]);
  return { categories: CATEGORIES, departments, approvers, documents: docs, canAuthor: canAuthor(req.user), isApprover: isApprover(req.user) };
}

/** Review reminders to owners (14 days ahead) and expiry (taken out of the library). */
export async function runKnowledgeJobs(now = new Date()) {
  const due = await prisma.knowledgeDocument.findMany({ where: { status: 'PUBLISHED', reviewNoticeAt: null, reviewDate: { not: null, lte: new Date(now.getTime() + 14 * 86400000) } }, take: 200 });
  for (const d of due) {
    const claimed = await prisma.knowledgeDocument.updateMany({ where: { id: d.id, reviewNoticeAt: null }, data: { reviewNoticeAt: now } });
    if (!claimed.count) continue;
    await notifyWithDelegates('KNOWLEDGE', { userId: d.ownerId, type: 'DOCUMENT', title: d.reviewDate <= now ? `Review overdue: ${d.title}` : `Review due ${day(d.reviewDate)}: ${d.title}`, message: `${d.number} is due for review. Publish a new version, or set the next review date.`, link: MANAGE_LINK(d.id), email: true, severity: 'ACTION_REQUIRED' });
  }
  const expired = await prisma.knowledgeDocument.findMany({ where: { status: 'PUBLISHED', expiryDate: { not: null, lte: now } }, take: 200 });
  for (const d of expired) {
    const done = await prisma.knowledgeDocument.updateMany({ where: { id: d.id, status: 'PUBLISHED' }, data: { status: 'EXPIRED', expiryNoticeAt: now } });
    if (done.count) await notify({ userId: d.ownerId, type: 'DOCUMENT', title: `Expired: ${d.title}`, message: `${d.number} has expired and is no longer in the library. Publish a new version or change the expiry date.`, link: MANAGE_LINK(d.id), email: true }).catch(() => null);
  }
  return { reviewReminders: due.length, expired: expired.length };
}
