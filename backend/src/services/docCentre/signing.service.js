/*
 * E-Office signing requests.
 *
 *   upload (DRAFT) → choose signers and place boxes → submit
 *   → each signer signs / stamps / signs and stamps (PIN or app password),
 *     in order (SEQUENTIAL) or in any order (PARALLEL)
 *   → COMPLETED: the PDF is sealed (verification line, certificate page,
 *     QR code), fingerprinted (SHA-256) and given a verification code.
 *
 * A signer may instead return the document (it goes back to the requester to
 * fix and resubmit) or reject it (it ends). The requester may cancel it.
 *
 * Files are always encrypted (vault.js). Every step lands in the document's
 * hash-chained record (events.js). Signing takes a row lock on the document,
 * so two people signing at the same moment cannot overwrite each other.
 */
import crypto from 'crypto';
import prisma from '../../config/prisma.js';
import { env } from '../../config/env.js';
import ApiError from '../../utils/ApiError.js';
import { accessibleCompanyIds, canAccessCompany, companyScopeWhere, resolveWriteCompanyId } from '../../utils/companyScope.js';
import { notify } from '../notification.service.js';
import { moduleEnabledResolver } from '../moduleVisibility.service.js';
import { sendEmail } from '../email.service.js';
import { confirmIdentity } from '../advance/salaryPrivacy.service.js';
import { putSecret, getSecret, dropSecret, sha256 } from './vault.js';
import { asPdf } from './convert.js';
import { clean as cleanMark, imageInput } from './marks.js';
import { prepare, applyMarks, sealPdf, when, latin } from './pdf.js';
import { addEvent, verifyChain, origin } from './events.js';
import { activeSignature, signaturePng, stampPng, usableStamps, mayUseStamp, userForStamps, personName, ownRole } from './stamps.service.js';

export const CATEGORIES = ['LETTER', 'CONTRACT', 'AGREEMENT', 'POLICY', 'MEMO', 'CERTIFICATE', 'FINANCE', 'HR', 'PROCUREMENT', 'OPERATIONS', 'LEGAL', 'OTHER'];
export const PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];
export const ACTIONS = ['SIGN', 'STAMP', 'SIGN_AND_STAMP'];
export const ACTIVE = ['AWAITING_SIGNATURE', 'PARTIALLY_SIGNED', 'AWAITING_STAMP'];
export const EDITABLE = ['DRAFT', 'RETURNED'];
export const MAX_STEPS = 20;
// People who can see every non-confidential document of the companies they can access.
export const OVERSEERS = ['SUPER_ADMIN', 'GCEO', 'GENERAL_MANAGER'];

const LINK = (id) => `/doc-centre/documents/${id}`;
const signs = (a) => a === 'SIGN' || a === 'SIGN_AND_STAMP';
const stamps = (a) => a === 'STAMP' || a === 'SIGN_AND_STAMP';
const ACTION_WORD = { SIGN: 'signed', STAMP: 'stamped', SIGN_AND_STAMP: 'signed and stamped' };
const NEEDS_WORD = { SIGN: 'signature', STAMP: 'stamp', SIGN_AND_STAMP: 'signature and stamp' };
const USER_SELECT = { id: true, firstName: true, lastName: true, email: true, jobTitle: true, role: true, departmentId: true, isActive: true };

export const verifyUrl = (code) => `${env.appUrl}/verify/${code}`;
export const signLink = (token) => `${env.appUrl}/sign/${token}`;
export const EXTERNAL_DAYS = 14;
export const OTP_MINUTES = 10;
export const OTP_TRIES = 5;
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
/** A step's signer as people read it: the person, or the outside signer's name (pure). */
export const stepName = (s, people) => (s.signerId ? personName(people[s.signerId]) : s.externalName || 'Outside signer');

/* ── Delegation: who someone may sign for, right now ─────────────────── */

export async function delegatorsOf(userId, now = new Date()) {
  const rows = await prisma.signDelegation.findMany({ where: { delegateId: userId, scopes: { has: 'SIGNING' }, revokedAt: null, startsAt: { lte: now }, endsAt: { gt: now } }, select: { userId: true } });
  return [...new Set(rows.map((r) => r.userId))];
}

async function delegatesOf(userIds, now = new Date()) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return {};
  const rows = await prisma.signDelegation.findMany({ where: { userId: { in: ids }, scopes: { has: 'SIGNING' }, revokedAt: null, startsAt: { lte: now }, endsAt: { gt: now } }, select: { userId: true, delegateId: true } });
  const out = {};
  for (const r of rows) (out[r.userId] ||= []).push(r.delegateId);
  return out;
}

/** The step waiting for this user: their own first, else one of someone they sign for (pure). */
export function myPendingStep(steps, userId, delegators = []) {
  return steps.find((s) => s.status === 'PENDING' && s.signerId === userId)
    || steps.find((s) => s.status === 'PENDING' && s.signerId && delegators.includes(s.signerId))
    || null;
}

/* ── Small helpers ────────────────────────────────────────────────────── */

function text(v, max, label, { required = false } = {}) {
  const s = String(v ?? '').trim();
  if (required && !s) throw ApiError.badRequest(`${label} is required.`);
  if (s.length > max) throw ApiError.badRequest(`${label} is too long (${max} characters at most).`);
  return s || null;
}

function dateOrNull(v) {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw ApiError.badRequest('The deadline is not a valid date.');
  return d;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function newVerifyCode() {
  const bytes = crypto.randomBytes(10);
  return Array.from(bytes, (b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
}

async function nextNumber(db, companyId) {
  const c = await db.company.findUnique({ where: { id: companyId }, select: { code: true, shortName: true, name: true } });
  const code = String(c?.code || c?.shortName || (c?.name || 'CO').split(/\s+/).map((w) => w[0]).join('') || 'CO').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'CO';
  const prefix = `DOC-${code}-${new Date().getUTCFullYear()}-`;
  const last = await db.signDocument.findFirst({ where: { number: { startsWith: prefix } }, orderBy: { number: 'desc' }, select: { number: true } });
  const n = last ? Number(last.number.slice(prefix.length)) + 1 : 1;
  return `${prefix}${String(n).padStart(6, '0')}`;
}

/** Runs fn under a lock on the document row. PDF work happens inside, so allow time. */
function locked(id, fn) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "SignDocument" WHERE id = ${id} FOR UPDATE`;
    const doc = await tx.signDocument.findUnique({ where: { id }, include: { steps: { orderBy: { order: 'asc' } }, placements: true } });
    if (!doc) throw ApiError.notFound('Document not found');
    return fn(tx, doc);
  }, { maxWait: 15000, timeout: 120000 });
}

/** What the document's status is, from its steps. */
export function statusFor(steps) {
  if (steps.length && steps.every((s) => s.status === 'DONE')) return 'COMPLETED';
  const open = steps.filter((s) => s.status !== 'DONE');
  if (open.length && open.every((s) => s.action === 'STAMP')) return 'AWAITING_STAMP';
  return steps.some((s) => s.status === 'DONE') ? 'PARTIALLY_SIGNED' : 'AWAITING_SIGNATURE';
}

/** The steps that should be waiting on someone now. */
export function nextPending(doc, steps) {
  const open = steps.filter((s) => s.status !== 'DONE');
  if (!open.length) return [];
  if (doc.mode === 'PARALLEL') return open;
  return [open.reduce((a, b) => (a.order <= b.order ? a : b))];
}

/* ── Access ───────────────────────────────────────────────────────────── */

export const involves = (userId) => ({ OR: [{ requesterId: userId }, { watcherIds: { has: userId } }, { steps: { some: { OR: [{ signerId: userId }, { actedById: userId }] } } }] });

export async function canView(user, doc) {
  if (doc.requesterId === user.id) return true;
  // Kept informed by the sender: they may open it, confidential or not.
  if ((doc.watcherIds || []).includes(user.id)) return true;
  const steps = doc.steps || await prisma.signStep.findMany({ where: { documentId: doc.id }, select: { signerId: true, actedById: true, status: true } });
  if (steps.some((s) => s.signerId === user.id || s.actedById === user.id)) return true;
  // Someone signing for a signer sees what is waiting for that signer.
  const delegators = await delegatorsOf(user.id);
  if (delegators.length && steps.some((s) => s.status === 'PENDING' && delegators.includes(s.signerId))) return true;
  if (doc.confidential) return ownRole(user) === 'SUPER_ADMIN' && canAccessCompany(user, doc.companyId);
  return OVERSEERS.includes(ownRole(user)) && canAccessCompany(user, doc.companyId);
}

async function viewable(user, id) {
  const doc = await prisma.signDocument.findUnique({ where: { id }, include: { steps: { orderBy: { order: 'asc' } }, placements: true } });
  if (!doc || !(await canView(user, doc))) throw ApiError.notFound('Document not found');
  return doc;
}

function requireRequester(user, doc) {
  if (doc.requesterId !== user.id) throw ApiError.forbidden('Only the person who sent this document can do that.');
}

/* ── Creating and editing ─────────────────────────────────────────────── */

function meta(body) {
  const category = String(body.category || 'OTHER').toUpperCase();
  const priority = String(body.priority || 'NORMAL').toUpperCase();
  const mode = String(body.mode || 'SEQUENTIAL').toUpperCase();
  if (!CATEGORIES.includes(category)) throw ApiError.badRequest('Choose a category.');
  if (!PRIORITIES.includes(priority)) throw ApiError.badRequest('Choose a priority.');
  if (!['SEQUENTIAL', 'PARALLEL'].includes(mode)) throw ApiError.badRequest('Choose whether people sign in order or in any order.');
  return {
    title: text(body.title, 200, 'The title', { required: true }),
    category, priority, mode,
    description: text(body.description, 2000, 'The description'),
    instructions: text(body.instructions, 2000, 'The instructions'),
    deadline: dateOrNull(body.deadline),
    confidential: body.confidential === true || body.confidential === 'true',
  };
}

/** Upload: a PDF or Word file becomes a DRAFT. */
export async function createDraft(req, file, body = {}) {
  if (!file?.buffer?.length) throw ApiError.badRequest('Choose the document to upload.');
  const fields = meta({ ...body, title: String(body.title || '').trim() || String(file.originalname || 'Document').replace(/\.[^.]+$/, '') });
  const companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: body.companyId, actingCompanyId: req.actingCompanyId, required: true });
  // Who signs and who is kept informed can be chosen with the upload; the boxes are placed next.
  const askedSteps = listField(body.steps, 'The signers') || [];
  if (askedSteps.length > MAX_STEPS) throw ApiError.badRequest(`At most ${MAX_STEPS} signers.`);
  const steps = [];
  for (const [i, st] of askedSteps.entries()) steps.push(await checkSigner(companyId, st, i));
  const watcherIds = await checkWatchers(companyId, listField(body.watchers, 'The people to keep informed'), req.user.id);
  const originalHash = sha256(file.buffer);
  const { bytes, pageSizes } = await prepare(await asPdf(file));
  const originalKey = await putSecret(bytes, 'document.pdf');
  for (let tries = 0; ; tries += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        const doc = await tx.signDocument.create({ data: {
          ...fields, companyId, number: await nextNumber(tx, companyId), requesterId: req.user.id, watcherIds,
          originalKey, workingKey: originalKey, originalName: String(file.originalname || 'document.pdf').slice(0, 200), originalHash, pageSizes,
          sourceModule: text(body.sourceModule, 40, 'Source'), sourceId: text(body.sourceId, 64, 'Source record'),
        } });
        for (const [i, st] of steps.entries()) {
          await tx.signStep.create({ data: { documentId: doc.id, order: i + 1, signerId: st.signer?.id || null, externalName: st.external?.name || null, externalEmail: st.external?.email || null, action: st.action, stampId: st.stampId, designation: st.designation } });
        }
        await addEvent(tx, doc.id, { userId: req.user.id, action: 'CREATED', detail: { file: doc.originalName, pages: pageSizes.length, hash: originalHash, signers: steps.length || undefined, informed: watcherIds.length || undefined, ...origin(req) } });
        return doc;
      });
    } catch (e) {
      if (e.code === 'P2002' && tries < 3) continue; // two uploads took the same number
      dropSecret(originalKey);
      throw e;
    }
  }
}

/** A new file for a draft or returned document: the boxes are kept when the page count still fits. */
export async function replaceFile(req, id, file) {
  if (!file?.buffer?.length) throw ApiError.badRequest('Choose the document to upload.');
  const originalHash = sha256(file.buffer);
  const { bytes, pageSizes } = await prepare(await asPdf(file));
  const originalKey = await putSecret(bytes, 'document.pdf');
  let old = [];
  const doc = await locked(id, async (tx, d) => {
    requireRequester(req.user, d);
    if (!EDITABLE.includes(d.status)) throw ApiError.badRequest('Only a draft or returned document can get a new file.');
    old = [d.originalKey, d.workingKey];
    await tx.signPlacement.deleteMany({ where: { documentId: d.id, page: { gt: pageSizes.length } } });
    const updated = await tx.signDocument.update({ where: { id: d.id }, data: {
      originalKey, workingKey: originalKey, originalHash, pageSizes, originalName: String(file.originalname || 'document.pdf').slice(0, 200), version: { increment: 1 },
    } });
    await addEvent(tx, d.id, { userId: req.user.id, action: 'FILE_REPLACED', detail: { file: updated.originalName, pages: pageSizes.length, hash: originalHash, ...origin(req) } });
    return updated;
  }).catch((e) => { dropSecret(originalKey); throw e; });
  [...new Set(old)].forEach(dropSecret);
  return doc;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const MAX_WATCHERS = 20;

/** A list sent as JSON (an upload's form fields are text) or as an array. */
function listField(v, what) {
  if (v == null || v === '') return null;
  if (Array.isArray(v)) return v;
  try { const out = JSON.parse(String(v)); if (Array.isArray(out)) return out; } catch { /* not JSON */ }
  throw ApiError.badRequest(`${what} could not be read.`);
}

/** The people to keep informed: active, working for the company, not the sender. */
async function checkWatchers(companyId, ids, requesterId) {
  const wanted = [...new Set((ids || []).map((x) => String(x?.id || x || '')).filter(Boolean))].filter((id) => id !== requesterId);
  if (wanted.length > MAX_WATCHERS) throw ApiError.badRequest(`Keep at most ${MAX_WATCHERS} people informed.`);
  const users = wanted.length ? await prisma.user.findMany({ where: { id: { in: wanted } }, select: USER_SELECT }) : [];
  for (const id of wanted) {
    const u = users.find((x) => x.id === id);
    if (!u?.isActive) throw ApiError.badRequest('Someone to keep informed is no longer an active user.');
    if (!(await canAccessCompany(u, companyId))) throw ApiError.badRequest(`${personName(u)} does not work for this document's company.`);
  }
  return wanted;
}

/** Tells the people kept informed (never the one who did it). */
async function tellWatchers(doc, title, message, { except = null, severity = 'INFO' } = {}) {
  const ids = (doc.watcherIds || []).filter((id) => id && id !== except);
  await Promise.all(ids.map((userId) => notify({ userId, type: 'DOCUMENT', title, message, link: LINK(doc.id), email: true, severity }).catch(() => null)));
}

async function checkSigner(companyId, step, i) {
  if (step.external) {
    const name = text(step.external.name, 120, `Signer ${i + 1}'s name`, { required: true });
    const email = String(step.external.email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email) || email.length > 200) throw ApiError.badRequest(`Signer ${i + 1}: give a valid email address.`);
    if (String(step.action || 'SIGN').toUpperCase() !== 'SIGN') throw ApiError.badRequest(`${name} is outside the company and can only sign, not stamp.`);
    return { signer: null, external: { name, email }, action: 'SIGN', stampId: null, designation: text(step.designation, 120, 'The designation') };
  }
  const signer = await prisma.user.findUnique({ where: { id: step.signerId || '' }, select: USER_SELECT });
  if (!signer?.isActive) throw ApiError.badRequest(`Signer ${i + 1}: choose an active person.`);
  if (!(await canAccessCompany(signer, companyId))) throw ApiError.badRequest(`${personName(signer)} does not work for this document's company.`);
  const action = String(step.action || 'SIGN').toUpperCase();
  if (!ACTIONS.includes(action)) throw ApiError.badRequest(`Signer ${i + 1}: choose sign, stamp, or sign and stamp.`);
  let stampId = step.stampId || null;
  if (stamps(action)) {
    const forSigner = await userForStamps(signer.id);
    const usable = await usableStamps(forSigner, companyId);
    if (stampId && !usable.some((s) => s.id === stampId)) throw ApiError.badRequest(`${personName(signer)} is not allowed to use that stamp.`);
    if (!usable.length) throw ApiError.badRequest(`${personName(signer)} is not allowed to use any of this company's stamps.`);
  } else stampId = null;
  return { signer, action, stampId, designation: text(step.designation, 120, 'The designation') || signer.jobTitle || null };
}

function checkBox(p, pageCount) {
  const n = (v) => Number(v);
  const box = { page: Math.trunc(n(p.page)), x: n(p.x), y: n(p.y), width: n(p.width), height: n(p.height) };
  if (!(box.page >= 1 && box.page <= pageCount)) throw ApiError.badRequest('A box is on a page the document does not have.');
  if (![box.x, box.y, box.width, box.height].every(Number.isFinite) || box.width < 0.02 || box.height < 0.01
    || box.x < 0 || box.y < 0 || box.x + box.width > 1.0001 || box.y + box.height > 1.0001) throw ApiError.badRequest('A box is outside the page.');
  return box;
}

/**
 * Boxes laid out for each signer without dragging (the mobile app): a row of
 * cells across the bottom of the first or last page, rising a row at a time.
 * Each cell holds a signature box, a stamp box, or both side by side.
 */
export function autoBoxes(steps, pageCount, where = 'LAST') {
  const page = String(where).toUpperCase() === 'FIRST' ? 1 : Math.max(1, pageCount);
  const out = [];
  const COLS = 3;
  steps.forEach((s, i) => {
    const x = 0.04 + (i % COLS) * 0.31;
    const y = 0.86 - Math.floor(i / COLS) * 0.115;
    if (y < 0.02) throw ApiError.badRequest('Too many signers to place automatically. Place the boxes on the web.');
    if (signs(s.action)) out.push({ i, kind: 'SIGNATURE', page, x, y: y + 0.02, width: stamps(s.action) ? 0.18 : 0.27, height: 0.065 });
    if (stamps(s.action)) out.push({ i, kind: 'STAMP', page, x: signs(s.action) ? x + 0.19 : x, y, width: 0.1, height: 0.1 });
  });
  return out;
}

/**
 * Saves the details, signers and boxes of a draft (or returned) document.
 * autoPlace: 'LAST' | 'FIRST' lays the boxes out by itself (autoBoxes) instead of placements.
 * body: { title…, steps: [{ signerId, action, stampId?, designation? }], placements: [{ step (index), kind, page, x, y, width, height }] }
 */
export async function updateDraft(req, id, body = {}) {
  const current = await viewable(req.user, id);
  requireRequester(req.user, current);
  if (!EDITABLE.includes(current.status)) throw ApiError.badRequest('This document can no longer be changed.');
  const fields = meta({ ...current, ...body });
  if (body.watchers !== undefined) fields.watcherIds = await checkWatchers(current.companyId, listField(body.watchers, 'The people to keep informed') || [], current.requesterId);
  let steps = null;
  let boxes = null;
  if (Array.isArray(body.steps)) {
    if (body.steps.length > MAX_STEPS) throw ApiError.badRequest(`At most ${MAX_STEPS} signers.`);
    steps = [];
    for (const [i, s] of body.steps.entries()) steps.push(await checkSigner(current.companyId, s, i));
    const pages = (current.pageSizes || []).length;
    const asked = body.autoPlace ? autoBoxes(steps, pages, body.autoPlace) : body.placements;
    boxes = (Array.isArray(asked) ? asked : []).map((p) => {
      const i = Number(p.step ?? p.i);
      const step = steps[i];
      const kind = String(p.kind || '').toUpperCase();
      if (!step) throw ApiError.badRequest('A box belongs to a signer who is not on the list.');
      if (!['SIGNATURE', 'STAMP'].includes(kind)) throw ApiError.badRequest('A box must be for a signature or a stamp.');
      const who = step.external ? step.external.name : personName(step.signer);
      if (kind === 'SIGNATURE' && !signs(step.action)) throw ApiError.badRequest(`${who} only stamps: remove their signature box.`);
      if (kind === 'STAMP' && !stamps(step.action)) throw ApiError.badRequest(`${who} only signs: remove their stamp box.`);
      return { i, kind, ...checkBox(p, pages) };
    });
    if (boxes.length > MAX_STEPS * 4) throw ApiError.badRequest('Too many boxes.');
  }
  return locked(id, async (tx, d) => {
    if (!EDITABLE.includes(d.status)) throw ApiError.badRequest('This document can no longer be changed.');
    const updated = await tx.signDocument.update({ where: { id: d.id }, data: fields });
    if (steps) {
      await tx.signPlacement.deleteMany({ where: { documentId: d.id } });
      await tx.signStep.deleteMany({ where: { documentId: d.id } });
      const ids = [];
      for (const [i, s] of steps.entries()) {
        const row = await tx.signStep.create({ data: { documentId: d.id, order: i + 1, signerId: s.signer?.id || null, externalName: s.external?.name || null, externalEmail: s.external?.email || null, action: s.action, stampId: s.stampId, designation: s.designation } });
        ids.push(row.id);
      }
      if (boxes.length) await tx.signPlacement.createMany({ data: boxes.map(({ i, ...b }) => ({ documentId: d.id, stepId: ids[i], ...b })) });
    }
    await addEvent(tx, d.id, { userId: req.user.id, action: 'UPDATED', detail: { signers: steps ? steps.length : undefined, boxes: boxes ? boxes.length : undefined } });
    return updated;
  });
}

/** Sends it for signing (again, after a return: from a clean copy and with every signer reset). */
export async function submit(req, id) {
  const activated = await locked(id, async (tx, d) => {
    requireRequester(req.user, d);
    if (!EDITABLE.includes(d.status)) throw ApiError.badRequest('This document has already been sent.');
    if (!d.steps.length) throw ApiError.badRequest('Add at least one person to sign or stamp.');
    for (const s of d.steps) {
      const boxes = d.placements.filter((p) => p.stepId === s.id);
      const who = s.signerId ? personName(await tx.user.findUnique({ where: { id: s.signerId }, select: USER_SELECT })) : s.externalName;
      if (signs(s.action) && !boxes.some((p) => p.kind === 'SIGNATURE')) throw ApiError.badRequest(`Place a signature box for ${who}.`);
      if (stamps(s.action) && !boxes.some((p) => p.kind === 'STAMP')) throw ApiError.badRequest(`Place a stamp box for ${who}.`);
    }
    if (d.deadline && d.deadline < new Date()) throw ApiError.badRequest('The deadline has already passed. Choose a later one.');
    const resubmit = d.status === 'RETURNED';
    if (resubmit && d.workingKey !== d.originalKey) dropSecret(d.workingKey);
    await tx.signStep.updateMany({ where: { documentId: d.id }, data: { status: 'WAITING', signatureId: null, usedStampId: null, comment: null, actedAt: null, actedById: null, externalTokenHash: null, externalOtpHash: null, externalOtpTries: 0 } });
    const fresh = d.steps.map((s) => ({ ...s, status: 'WAITING' }));
    const pending = nextPending(d, fresh);
    await tx.signStep.updateMany({ where: { id: { in: pending.map((s) => s.id) } }, data: { status: 'PENDING' } });
    await tx.signDocument.update({ where: { id: d.id }, data: { status: statusFor(fresh), workingKey: d.originalKey, submittedAt: new Date() } });
    await addEvent(tx, d.id, { userId: req.user.id, action: resubmit ? 'RESUBMITTED' : 'SUBMITTED', detail: { signers: d.steps.length, mode: d.mode, ...origin(req) } });
    return { doc: d, pending, links: await issueLinks(tx, pending) };
  });
  const sender = await prisma.user.findUnique({ where: { id: req.user.id }, select: USER_SELECT });
  await tellSigners(activated.doc, activated.pending, sender, activated.links);
  await tellWatchers(activated.doc, 'Sent for signing', `${personName(sender)} sent ${activated.doc.title} (${activated.doc.number}) to ${activated.doc.steps.length} ${activated.doc.steps.length === 1 ? 'person' : 'people'} to sign. You are kept informed.`);
  return prisma.signDocument.findUnique({ where: { id } });
}

/* ── Signing ──────────────────────────────────────────────────────────── */

/** New links for outside signers whose turn it is: [{ step, token }] (the token is only ever emailed). */
async function issueLinks(tx, steps) {
  const out = [];
  for (const s of steps.filter((x) => !x.signerId && x.externalEmail)) {
    const token = crypto.randomBytes(32).toString('base64url');
    await tx.signStep.update({ where: { id: s.id }, data: {
      externalTokenHash: hashToken(token), externalExpiresAt: new Date(Date.now() + EXTERNAL_DAYS * 86400000), externalOtpHash: null, externalOtpTries: 0,
    } });
    out.push({ step: s, token });
  }
  return out;
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function emailOutsideSigner(doc, step, token, from) {
  const company = await prisma.company.findUnique({ where: { id: doc.companyId }, select: { name: true } });
  const link = signLink(token);
  const sender = from ? personName(from) : company?.name;
  await sendEmail({
    to: step.externalEmail,
    subject: `${company?.name || 'Document'}: please sign "${doc.title}"`,
    text: `Dear ${step.externalName},\n\n${sender} of ${company?.name} asks you to sign "${doc.title}" (${doc.number}).\n\nOpen this link to read and sign it: ${link}\n\nThe link works for ${EXTERNAL_DAYS} days. You will get a one-time code by email to confirm your signature.`,
    html: `<p>Dear ${esc(step.externalName)},</p><p>${esc(sender)} of <b>${esc(company?.name)}</b> asks you to sign <b>${esc(doc.title)}</b> (${esc(doc.number)}).</p>`
      + `<p><a href="${esc(link)}" style="display:inline-block;padding:10px 18px;background:#2563eb;color:#fff;border-radius:8px;text-decoration:none">Read and sign</a></p>`
      + `<p style="color:#667085;font-size:13px">The link works for ${EXTERNAL_DAYS} days. You will get a one-time code by email to confirm your signature. If you were not expecting this, ignore this email.</p>`,
  }).catch(() => null);
}

/** Tells whoever's turn it is: the signer and anyone signing for them; outside signers by email with their link. */
async function tellSigners(doc, steps, from, links = []) {
  const sender = from?.firstName ? personName(from) : null;
  const delegates = await delegatesOf(steps.map((s) => s.signerId));
  const title = (s) => `${doc.priority === 'URGENT' ? 'Urgent: ' : ''}Your ${NEEDS_WORD[s.action]} is needed`;
  const message = `${doc.title} (${doc.number})${sender ? ` from ${sender}` : ''}${doc.deadline ? `. Due ${when(doc.deadline)}` : ''}.`;
  const severity = doc.priority === 'URGENT' || doc.priority === 'HIGH' ? 'WARNING' : 'INFO';
  const jobs = [];
  for (const s of steps.filter((x) => x.signerId)) {
    jobs.push(notify({ userId: s.signerId, type: 'DOCUMENT', title: title(s), message, link: LINK(doc.id), email: true, severity }).catch(() => null));
    for (const d of delegates[s.signerId] || []) {
      jobs.push(notify({ userId: d, type: 'DOCUMENT', title: `A ${NEEDS_WORD[s.action]} is needed from someone you sign for`, message, link: LINK(doc.id), email: true, severity }).catch(() => null));
    }
  }
  for (const { step, token } of links) jobs.push(emailOutsideSigner(doc, step, token, from));
  await Promise.all(jobs);
}

/**
 * Applies a step: draws its marks on the current copy, marks it done, moves
 * the document on (or seals it). Inside the document lock.
 * marks: [{ page, x, y, width, height, png, lines }]
 */
async function finishStep(tx, d, step, { actorId, marks, now, comment, designation, signatureId = null, usedStampId = null, action, detail }) {
  const before = await getSecret(d.workingKey);
  const after = await applyMarks(before, marks);
  const workingKey = await putSecret(after, 'document.pdf');
  await tx.signStep.update({ where: { id: step.id }, data: { status: 'DONE', signatureId, usedStampId, designation, comment, actedAt: now, actedById: actorId } });
  const steps = d.steps.map((s) => (s.id === step.id ? { ...s, status: 'DONE', actedAt: now, actedById: actorId, designation, usedStampId } : s));
  const status = statusFor(steps);
  await addEvent(tx, d.id, { userId: actorId, action, at: now, detail: { step: step.order, designation, comment, fileHash: sha256(after), ...detail } });
  let pending = [];
  let links = [];
  const data = { status, workingKey };
  if (status === 'COMPLETED') Object.assign(data, await completion(tx, d, after, steps, now));
  else {
    pending = nextPending(d, steps).filter((s) => s.status === 'WAITING');
    if (pending.length) await tx.signStep.updateMany({ where: { id: { in: pending.map((s) => s.id) } }, data: { status: 'PENDING' } });
    links = await issueLinks(tx, pending);
  }
  await tx.signDocument.update({ where: { id: d.id }, data });
  return { status, pending, links, oldKey: d.workingKey };
}

/** Return or reject: the document goes back to the sender, or ends. Inside the document lock. */
async function stopAt(tx, d, step, { actorId, decision, comment, now, detail }) {
  const status = decision === 'RETURN' ? 'RETURNED' : 'REJECTED';
  await tx.signStep.update({ where: { id: step.id }, data: { status, comment, actedAt: now, actedById: actorId } });
  await tx.signStep.updateMany({ where: { documentId: d.id, status: 'PENDING', id: { not: step.id } }, data: { status: 'WAITING' } });
  await tx.signDocument.update({ where: { id: d.id }, data: { status } });
  await addEvent(tx, d.id, { userId: actorId, action: status, detail: { comment, step: step.order, ...detail }, at: now });
  return { status, comment };
}

/**
 * The signer's decision on their step, or on the step of someone they sign
 * for (delegation: their own signature and stamps, marked "for").
 * body: { decision: COMPLETE | RETURN | REJECT, stampId?, designation?, comment?, pin | password }
 * confirmed: the PIN was already checked (bulk signing).
 */
export async function act(req, id, body = {}, { confirmed = false } = {}) {
  const user = req.user;
  const decision = String(body.decision || '').toUpperCase();
  if (!['COMPLETE', 'RETURN', 'REJECT'].includes(decision)) throw ApiError.badRequest('Choose to sign, return or reject.');
  const comment = text(body.comment, 1000, 'The comment');
  if (decision !== 'COMPLETE' && !comment) throw ApiError.badRequest(decision === 'RETURN' ? 'Say what needs to change.' : 'Give the reason for rejecting.');

  // Check things that need no lock first, so a wrong PIN costs nothing.
  const pre = await viewable(user, id);
  const delegators = await delegatorsOf(user.id);
  const mine = myPendingStep(pre.steps, user.id, delegators);
  if (!mine) throw ApiError.badRequest(ACTIVE.includes(pre.status) ? 'It is not your turn on this document.' : 'This document is not waiting for you.');
  const onBehalf = mine.signerId !== user.id;
  if (decision !== 'RETURN' && !confirmed) await confirmIdentity(user.id, { pin: body.pin, password: body.password });

  let signature = null;
  let stampId = null;
  if (decision === 'COMPLETE') {
    if (signs(mine.action)) {
      signature = await activeSignature(user.id);
      if (!signature) throw ApiError.badRequest('Set up your signature first (E-Office → My signature).');
    }
    if (stamps(mine.action)) {
      stampId = mine.stampId || body.stampId;
      if (!stampId) throw ApiError.badRequest('Choose the stamp to use.');
      if (!(await mayUseStamp(user, stampId, pre.companyId))) throw ApiError.forbidden('You are not allowed to use that stamp.');
    }
  }

  const [me, principal] = await Promise.all([
    prisma.user.findUnique({ where: { id: user.id }, select: USER_SELECT }),
    onBehalf ? prisma.user.findUnique({ where: { id: mine.signerId }, select: USER_SELECT }) : null,
  ]);
  const designation = text(body.designation, 120, 'The designation') || mine.designation || (onBehalf ? principal?.jobTitle : me?.jobTitle) || null;
  const extra = { onBehalfOf: onBehalf ? { id: principal?.id, name: personName(principal) } : undefined, ...origin(req) };
  const result = await locked(id, async (tx, d) => {
    const step = d.steps.find((s) => s.id === mine.id);
    if (!ACTIVE.includes(d.status) || step?.status !== 'PENDING' || step.signerId !== mine.signerId) throw ApiError.conflict('This document changed while you were signing. Open it again.');
    const now = new Date();
    if (decision !== 'COMPLETE') return { doc: d, step, ...(await stopAt(tx, d, step, { actorId: user.id, decision, comment, now, detail: extra })) };

    const boxes = d.placements.filter((p) => p.stepId === step.id);
    const marks = [];
    let stampRow = null;
    if (signature) {
      const png = await signaturePng(signature.id);
      const lines = onBehalf ? [personName(me), `for ${personName(principal)}${designation ? `, ${designation}` : ''}`, when(now)] : [personName(me), designation, when(now)];
      for (const b of boxes.filter((x) => x.kind === 'SIGNATURE')) marks.push({ ...b, png, lines });
    }
    if (stampId) {
      const { stamp, png } = await stampPng(stampId);
      stampRow = stamp;
      for (const b of boxes.filter((x) => x.kind === 'STAMP')) marks.push({ ...b, png, lines: [when(now)] });
    }
    const out = await finishStep(tx, d, step, {
      actorId: user.id, marks, now, comment, designation, signatureId: signature?.id || null, usedStampId: stampId,
      action: step.action === 'SIGN' ? 'SIGNED' : step.action === 'STAMP' ? 'STAMPED' : 'SIGNED_AND_STAMPED',
      detail: { signatureVersion: signature?.version ?? null, stamp: stampRow ? { id: stampRow.id, name: stampRow.name, version: stampRow.version } : null, ...extra },
    });
    return { doc: d, step, ...out };
  });
  if (result.oldKey && result.oldKey !== result.doc.originalKey) dropSecret(result.oldKey);
  await afterDecision(result, onBehalf ? `${personName(me)} (for ${personName(principal)})` : personName(me), me);
  return prisma.signDocument.findUnique({ where: { id } });
}

/** Signs many documents with one PIN check: each one the user (or someone they sign for) signs or stamps now. */
export async function bulkSign(req, { ids = [], stampId, pin, password } = {}) {
  const list = [...new Set((Array.isArray(ids) ? ids : []).map(String))];
  if (!list.length) throw ApiError.badRequest('Choose the documents to sign.');
  if (list.length > 50) throw ApiError.badRequest('Sign at most 50 documents at a time.');
  await confirmIdentity(req.user.id, { pin, password });
  const results = [];
  for (const id of list) {
    try {
      const d = await act(req, id, { decision: 'COMPLETE', stampId }, { confirmed: true });
      results.push({ id, ok: true, number: d.number, status: d.status });
    } catch (e) {
      results.push({ id, ok: false, error: e.message });
    }
  }
  return { signed: results.filter((r) => r.ok).length, results };
}

/** Seals the finished PDF; returns the fields to save. */
async function completion(tx, d, bytes, steps, now) {
  const [company, people, used] = await Promise.all([
    tx.company.findUnique({ where: { id: d.companyId }, select: { name: true } }),
    tx.user.findMany({ where: { id: { in: steps.flatMap((s) => [s.signerId, s.actedById]).filter(Boolean) } }, select: USER_SELECT }),
    tx.companyStamp.findMany({ where: { id: { in: steps.map((s) => s.usedStampId).filter(Boolean) } }, select: { id: true, name: true } }),
  ]);
  const fresh = await tx.signStep.findMany({ where: { documentId: d.id }, orderBy: { order: 'asc' } });
  const who = Object.fromEntries(people.map((p) => [p.id, p]));
  const stampName = Object.fromEntries(used.map((s) => [s.id, s.name]));
  let verifyCode = newVerifyCode();
  while (await tx.signDocument.findUnique({ where: { verifyCode }, select: { id: true } })) verifyCode = newVerifyCode();
  const sealed = await sealPdf(bytes, {
    number: d.number, title: d.title, company: company?.name, verifyUrl: verifyUrl(verifyCode), verifyCode, completedAt: now, originalHash: d.originalHash,
    signers: fresh.map((s) => ({
      name: !s.signerId ? `${s.externalName} (outside signer)` : s.actedById && s.actedById !== s.signerId ? `${personName(who[s.actedById])} for ${personName(who[s.signerId])}` : personName(who[s.signerId]),
      designation: s.designation, action: s.action, at: s.actedAt || now, stamp: stampName[s.usedStampId] || null,
    })),
  });
  const finalHash = sha256(sealed);
  const finalKey = await putSecret(sealed, 'signed.pdf');
  await addEvent(tx, d.id, { action: 'COMPLETED', at: new Date(now.getTime() + 1), detail: { finalHash, verifyCode, pages: (d.pageSizes || []).length + 1 } });
  return { finalKey, finalHash, verifyCode, completedAt: now };
}

/** An email to the outside signers on a document (they have no account to be notified in). */
async function emailOutside(doc, steps, subject, line) {
  const company = await prisma.company.findUnique({ where: { id: doc.companyId }, select: { name: true } }).catch(() => null);
  await Promise.all(steps.filter((s) => !s.signerId && s.externalEmail).map((s) => sendEmail({
    to: s.externalEmail,
    subject: `${company?.name || 'Document'}: ${subject}`,
    text: `Dear ${s.externalName},\n\n${line}`,
    html: `<p>Dear ${esc(s.externalName)},</p><p>${esc(line)}</p>`,
  }).catch(() => null)));
}

/**
 * After a signer acts, everyone on the document hears about it:
 *   signed / stamped  the sender and the people kept informed (with how many are done),
 *                     a confirmation to whoever acted, and the next signers
 *   returned          the sender (to fix it), the people kept informed and the other signers, with the reason
 *   rejected          the same, and outside signers by email: it no longer needs them
 *   completed         everyone on it; outside signers by email, with the link to check the signed copy
 */
async function afterDecision({ doc, status, step, pending = [], links = [], comment = null }, who, me) {
  const tell = (userId, title, message, severity = 'INFO') => notify({ userId, type: 'DOCUMENT', title, message, link: LINK(doc.id), email: true, severity }).catch(() => null);
  const name = `${doc.title} (${doc.number})`;
  const why = comment ? `: “${comment}”` : '.';
  const actor = me?.id || null;
  // Signers other than the sender and whoever acted (the sender and the actor hear separately).
  const otherSigners = [...new Set(doc.steps.map((s) => s.signerId).filter((id) => id && id !== actor && id !== doc.requesterId))];
  const otherOutside = doc.steps.filter((s) => !s.signerId && s.externalEmail && s.id !== step?.id);
  const done = doc.steps.filter((s) => s.status === 'DONE' || s.id === step?.id).length;
  const total = doc.steps.length;

  if (status === 'RETURNED') {
    await tell(doc.requesterId, 'Document returned to you', `${who} returned ${name}${why} Make the changes and send it again.`, 'WARNING');
    await tellWatchers(doc, 'Document returned', `${who} returned ${name} to the sender for changes${why}`, { except: actor });
    await Promise.all(otherSigners.map((u) => tell(u, 'Signing paused: document returned', `${who} returned ${name} to the sender for changes${why} You will be asked again when it is sent back.`)));
    if (actor && actor !== doc.requesterId) await tell(actor, 'You returned a document', `${name} went back to the sender with your comment.`);
  } else if (status === 'REJECTED') {
    await tell(doc.requesterId, 'Document rejected', `${who} rejected ${name}${why}`, 'WARNING');
    await tellWatchers(doc, 'Document rejected', `${who} rejected ${name}${why}`, { except: actor, severity: 'WARNING' });
    await Promise.all(otherSigners.map((u) => tell(u, 'Document rejected', `${who} rejected ${name}${why} It no longer needs you.`, 'WARNING')));
    await emailOutside(doc, otherOutside, `"${doc.title}" was rejected`, `${who} rejected "${doc.title}" (${doc.number}). It no longer needs your signature.`);
    if (actor && actor !== doc.requesterId) await tell(actor, 'You rejected a document', `${name} was rejected and the sender has been told.`);
  } else if (status === 'COMPLETED') {
    const everyone = [...new Set([doc.requesterId, ...doc.steps.map((s) => s.signerId), ...(doc.watcherIds || [])].filter(Boolean))];
    await Promise.all(everyone.map((u) => tell(u, 'Document fully signed', `${name} is complete${who ? ` (last: ${who})` : ''}. The signed copy is ready to download.`)));
    const sealed = await prisma.signDocument.findUnique({ where: { id: doc.id }, select: { verifyCode: true } }).catch(() => null);
    const check = sealed?.verifyCode ? ` You can check the signed copy at ${verifyUrl(sealed.verifyCode)}` : '';
    await emailOutside(doc, doc.steps, `"${doc.title}" is fully signed`, `"${doc.title}" (${doc.number}) has been signed by everyone.${check}`);
  } else {
    const progress = `${who} ${ACTION_WORD[step.action]} ${name} (${done} of ${total} done).`;
    if (doc.requesterId !== actor) await tell(doc.requesterId, `Document ${ACTION_WORD[step.action]}`, progress);
    await tellWatchers(doc, `Document ${ACTION_WORD[step.action]}`, progress, { except: actor });
    if (actor && actor !== doc.requesterId) await tell(actor, `You ${ACTION_WORD[step.action]} a document`, `${name} is recorded as ${ACTION_WORD[step.action]} by you (${done} of ${total} done).`);
    await tellSigners(doc, pending, me, links);
  }
}

/* ── Requester's other actions ────────────────────────────────────────── */

export async function cancel(req, id, { reason } = {}) {
  const why = text(reason, 500, 'The reason');
  const out = await locked(id, async (tx, d) => {
    requireRequester(req.user, d);
    if (['COMPLETED', 'CANCELLED', 'REJECTED'].includes(d.status)) throw ApiError.badRequest('This document can no longer be cancelled.');
    await tx.signStep.updateMany({ where: { documentId: d.id, status: 'PENDING' }, data: { status: 'WAITING', externalTokenHash: null } });
    await tx.signDocument.update({ where: { id: d.id }, data: { status: 'CANCELLED' } });
    await addEvent(tx, d.id, { userId: req.user.id, action: 'CANCELLED', detail: { reason: why, ...origin(req) } });
    return d;
  });
  const pending = out.steps.filter((s) => s.status === 'PENDING');
  await Promise.all(pending.filter((s) => s.signerId).map((s) => notify({ userId: s.signerId, type: 'DOCUMENT', title: 'Signing request cancelled', message: `${out.title} (${out.number}) no longer needs you.`, link: LINK(out.id) }).catch(() => null)));
  if (out.status !== 'DRAFT') await tellWatchers(out, 'Signing request cancelled', `${out.title} (${out.number}) was cancelled${why ? `: ${why}` : ''}.`, { except: req.user.id });
  return prisma.signDocument.findUnique({ where: { id } });
}

export const REMIND_GAP_MS = 60 * 60 * 1000;

export async function remind(req, id) {
  const doc = await viewable(req.user, id);
  requireRequester(req.user, doc);
  if (!ACTIVE.includes(doc.status)) throw ApiError.badRequest('Only a document waiting for signatures can be chased.');
  if (doc.lastReminderAt && Date.now() - doc.lastReminderAt.getTime() < REMIND_GAP_MS) throw ApiError.badRequest('A reminder was sent less than an hour ago.');
  const pending = doc.steps.filter((s) => s.status === 'PENDING');
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "SignDocument" WHERE id = ${id} FOR UPDATE`;
    await tx.signDocument.update({ where: { id }, data: { lastReminderAt: new Date() } });
    await addEvent(tx, id, { userId: req.user.id, action: 'REMINDED', detail: { signers: pending.length } });
  });
  const links = await prisma.$transaction((tx) => issueLinks(tx, pending));
  await tellSigners(doc, pending, await prisma.user.findUnique({ where: { id: req.user.id }, select: USER_SELECT }), links);
  return { reminded: pending.length };
}

/** Daily: remind people of documents still waiting for them; warn on overdue ones. */
export async function runSigningReminders(now = new Date()) {
  const { isEnabled, any } = await moduleEnabledResolver('documents');
  if (!any) return { documents: 0, sent: 0 };
  const docs = (await prisma.signDocument.findMany({
    where: { status: { in: ACTIVE } },
    include: { steps: { where: { status: 'PENDING' } } },
    take: 2000,
  })).filter((d) => isEnabled(d.companyId));
  const since = new Date(now.getTime() - 20 * 60 * 60 * 1000);
  let sent = 0;
  for (const d of docs) {
    const overdue = d.deadline && d.deadline < now;
    for (const s of d.steps.filter((x) => x.signerId)) {
      const r = await notify({
        userId: s.signerId, type: 'DOCUMENT', link: LINK(d.id), onceSince: since, email: !!overdue,
        title: overdue ? 'Overdue: your signature is needed' : 'Reminder: your signature is needed',
        message: `${d.title} (${d.number}) is waiting for your ${NEEDS_WORD[s.action]}${d.deadline ? `. Due ${when(d.deadline)}` : ''}.`,
        severity: overdue ? 'WARNING' : 'INFO',
      }).catch(() => null);
      if (r) sent += 1;
    }
    if (overdue) await notify({ userId: d.requesterId, type: 'DOCUMENT', link: LINK(d.id), onceSince: since, severity: 'WARNING', title: 'Signing request overdue', message: `${d.title} (${d.number}) passed its deadline with ${d.steps.length} signature${d.steps.length === 1 ? '' : 's'} still to come.` }).catch(() => null);
  }
  return { documents: docs.length, sent };
}

/* ── Reading ──────────────────────────────────────────────────────────── */

const BOXES = {
  awaiting: (me, _now, ids) => ({ status: { in: ACTIVE }, steps: { some: { signerId: { in: ids }, status: 'PENDING' } } }),
  stamping: (me, _now, ids) => ({ status: { in: ACTIVE }, steps: { some: { signerId: { in: ids }, status: 'PENDING', action: { in: ['STAMP', 'SIGN_AND_STAMP'] } } } }),
  submitted: (me) => ({ requesterId: me }),
  drafts: (me) => ({ requesterId: me, status: 'DRAFT' }),
  partial: (me) => ({ AND: [involves(me), { status: 'PARTIALLY_SIGNED' }] }),
  completed: (me) => ({ AND: [involves(me), { status: 'COMPLETED' }] }),
  returned: (me) => ({ AND: [involves(me), { status: { in: ['RETURNED', 'REJECTED'] } }] }),
  overdue: (me, now) => ({ AND: [involves(me), { status: { in: ACTIVE }, deadline: { lt: now } }] }),
  all: (me) => involves(me),
};
export const BOX_NAMES = Object.keys(BOXES);

async function boxWhere(user, box, now = new Date()) {
  if (box === 'company') {
    if (!OVERSEERS.includes(ownRole(user))) throw ApiError.forbidden('Only a Super Admin, GCEO or General Manager can see every company document.');
    const scope = await companyScopeWhere(user, 'companyId', null, { includeShared: false });
    return { AND: [scope, { status: { not: 'DRAFT' } }, ownRole(user) === 'SUPER_ADMIN' ? {} : { confidential: false }] };
  }
  const make = BOXES[box] || BOXES.all;
  const ids = box === 'awaiting' || box === 'stamping' ? [user.id, ...(await delegatorsOf(user.id, now))] : [user.id];
  return make(user.id, now, ids);
}

async function namesFor(ids) {
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return {};
  const users = await prisma.user.findMany({ where: { id: { in: list } }, select: USER_SELECT });
  return Object.fromEntries(users.map((u) => [u.id, u]));
}

function rowShape(d, people, me, now = new Date(), delegators = []) {
  const myStep = myPendingStep(d.steps, me, delegators);
  return {
    id: d.id, number: d.number, title: d.title, category: d.category, priority: d.priority, status: d.status, mode: d.mode,
    confidential: d.confidential, deadline: d.deadline, overdue: !!(d.deadline && d.deadline < now && ACTIVE.includes(d.status)),
    requester: personName(people[d.requesterId]), requesterId: d.requesterId,
    signed: d.steps.filter((s) => s.status === 'DONE').length, signers: d.steps.length,
    waitingOn: d.steps.filter((s) => s.status === 'PENDING').map((s) => stepName(s, people)),
    myTurnFor: myStep && myStep.signerId !== me ? personName(people[myStep.signerId]) : null,
    myTurn: !!myStep, myAction: myStep?.action || null,
    createdAt: d.createdAt, submittedAt: d.submittedAt, completedAt: d.completedAt, updatedAt: d.updatedAt,
  };
}

export async function listDocuments(user, { box = 'all', q = '', page = 1, pageSize = 25 } = {}) {
  const where = await boxWhere(user, box);
  const search = String(q || '').trim();
  const full = search ? { AND: [where, { OR: [{ title: { contains: search, mode: 'insensitive' } }, { number: { contains: search, mode: 'insensitive' } }] }] } : where;
  const take = Math.min(100, Math.max(1, Number(pageSize) || 25));
  const skip = (Math.max(1, Number(page) || 1) - 1) * take;
  const [rows, total] = await Promise.all([
    prisma.signDocument.findMany({ where: full, include: { steps: { orderBy: { order: 'asc' } } }, orderBy: { updatedAt: 'desc' }, take, skip }),
    prisma.signDocument.count({ where: full }),
  ]);
  const people = await namesFor(rows.flatMap((r) => [r.requesterId, ...r.steps.map((s) => s.signerId)]));
  const now = new Date();
  const delegators = await delegatorsOf(user.id, now);
  return { rows: rows.map((r) => rowShape(r, people, user.id, now, delegators)), total, page: skip / take + 1, pageSize: take };
}

export async function dashboard(user) {
  const now = new Date();
  const keys = ['awaiting', 'submitted', 'stamping', 'partial', 'completed', 'returned', 'overdue', 'drafts'];
  const counts = await Promise.all(keys.map(async (k) => prisma.signDocument.count({ where: await boxWhere(user, k, now) })));
  const events = await prisma.signEvent.findMany({
    where: { document: involves(user.id) },
    orderBy: { at: 'desc' }, take: 15,
    include: { document: { select: { id: true, title: true, number: true } } },
  });
  const people = await namesFor(events.map((e) => e.userId));
  return {
    counts: Object.fromEntries(keys.map((k, i) => [k, counts[i]])),
    canSeeCompany: OVERSEERS.includes(ownRole(user)),
    recent: events.map((e) => ({ id: e.id, at: e.at, action: e.action, by: e.userId ? personName(people[e.userId]) : 'FleetOps', document: e.document })),
  };
}

export async function detail(user, id) {
  const doc = await viewable(user, id);
  const events = await prisma.signEvent.findMany({ where: { documentId: id }, orderBy: [{ at: 'asc' }, { id: 'asc' }] });
  const people = await namesFor([doc.requesterId, ...(doc.watcherIds || []), ...doc.steps.flatMap((s) => [s.signerId, s.actedById]), ...events.map((e) => e.userId)]);
  const stampIds = [...new Set(doc.steps.flatMap((s) => [s.stampId, s.usedStampId]).filter(Boolean))];
  const stampRows = stampIds.length ? await prisma.companyStamp.findMany({ where: { id: { in: stampIds } }, select: { id: true, name: true } }) : [];
  const stampName = Object.fromEntries(stampRows.map((s) => [s.id, s.name]));
  const company = await prisma.company.findUnique({ where: { id: doc.companyId }, select: { id: true, name: true } });
  const delegators = await delegatorsOf(user.id);
  const myStep = myPendingStep(doc.steps, user.id, delegators);
  const isRequester = doc.requesterId === user.id;
  const now = new Date();
  return {
    ...rowShape(doc, people, user.id, now, delegators),
    description: doc.description, instructions: doc.instructions, company,
    originalName: doc.originalName, originalHash: doc.originalHash, finalHash: doc.finalHash,
    verifyCode: doc.verifyCode, verifyUrl: doc.verifyCode ? verifyUrl(doc.verifyCode) : null,
    pageSizes: doc.pageSizes, version: doc.version, lastReminderAt: doc.lastReminderAt,
    legalHold: doc.legalHold, disposedAt: doc.disposedAt, disposalReason: doc.disposalReason,
    steps: doc.steps.map((s) => ({
      id: s.id, order: s.order, signerId: s.signerId, signer: stepName(s, people), action: s.action, status: s.status,
      external: s.signerId ? null : { name: s.externalName, email: s.externalEmail, linkExpiresAt: s.status === 'PENDING' ? s.externalExpiresAt : null },
      actedBy: s.actedById && s.actedById !== s.signerId ? personName(people[s.actedById]) : null,
      stampId: s.stampId, stampName: stampName[s.stampId] || null, usedStamp: stampName[s.usedStampId] || null,
      designation: s.designation, comment: s.comment, actedAt: s.actedAt,
    })),
    watchers: (doc.watcherIds || []).map((wid) => ({ id: wid, name: personName(people[wid]) })),
    placements: doc.placements.map(({ id: pid, stepId, kind, page, x, y, width, height }) => ({ id: pid, stepId, kind, page, x, y, width, height })),
    events: events.map((e) => ({ id: e.id, at: e.at, action: e.action, by: e.userId ? personName(people[e.userId]) : 'FleetOps', detail: e.detail })),
    recordIntact: verifyChain(events),
    me: {
      isRequester,
      isWatcher: (doc.watcherIds || []).includes(user.id),
      canEdit: isRequester && EDITABLE.includes(doc.status),
      canCancel: isRequester && !['COMPLETED', 'CANCELLED', 'REJECTED'].includes(doc.status),
      canRemind: isRequester && ACTIVE.includes(doc.status),
      step: myStep ? { id: myStep.id, action: myStep.action, stampId: myStep.stampId, designation: myStep.designation, onBehalfOf: myStep.signerId !== user.id ? personName(people[myStep.signerId]) : null } : null,
      hasSignature: myStep && signs(myStep.action) ? !!(await activeSignature(user.id)) : undefined,
      stamps: myStep && stamps(myStep.action) ? await usableStamps(user, doc.companyId) : [],
    },
  };
}

/** The PDF: the current copy, the original upload (as PDF), or the signed copy. */
export async function file(req, id, which = 'working') {
  const doc = await viewable(req.user, id);
  if (doc.disposedAt) throw new ApiError(410, 'This document was disposed of under the retention rules. Its record remains.');
  let key = doc.workingKey;
  if (which === 'original') key = doc.originalKey;
  if (which === 'final') {
    if (doc.status !== 'COMPLETED' || !doc.finalKey) throw ApiError.badRequest('The signed copy is ready once everyone has signed.');
    key = doc.finalKey;
  }
  const bytes = await getSecret(key);
  // Note who opened it: the first view per person, and each signed-copy download.
  const action = which === 'final' ? 'DOWNLOADED' : 'VIEWED';
  const seen = action === 'VIEWED' && await prisma.signEvent.findFirst({ where: { documentId: id, userId: req.user.id, action: 'VIEWED' }, select: { id: true } });
  if (!seen) {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM "SignDocument" WHERE id = ${id} FOR UPDATE`;
      await addEvent(tx, id, { userId: req.user.id, action, detail: origin(req) });
    }).catch(() => null);
  }
  const base = `${doc.number}${which === 'final' ? '-signed' : ''}`;
  return { bytes, name: `${base}.pdf` };
}

/* ── Public verification ──────────────────────────────────────────────── */

export async function verifyInfo(code) {
  const c = String(code || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{6,16}$/.test(c)) throw ApiError.notFound('No signed document has that code.');
  const doc = await prisma.signDocument.findUnique({ where: { verifyCode: c }, include: { steps: { orderBy: { order: 'asc' } } } });
  if (!doc) throw ApiError.notFound('No signed document has that code.');
  const company = await prisma.company.findUnique({ where: { id: doc.companyId }, select: { name: true } });
  const people = await namesFor(doc.steps.flatMap((s) => [s.signerId, s.actedById]));
  return {
    valid: doc.status === 'COMPLETED',
    status: doc.status,
    number: doc.number,
    company: company?.name || null,
    confidential: doc.confidential,
    title: doc.confidential ? null : doc.title,
    completedAt: doc.completedAt,
    disposedAt: doc.disposedAt,
    finalHash: doc.finalHash,
    signatures: doc.confidential
      ? doc.steps.length
      : doc.steps.map((s) => ({ name: s.actedById && s.signerId && s.actedById !== s.signerId ? `${personName(people[s.actedById])} for ${stepName(s, people)}` : stepName(s, people), external: !s.signerId, designation: s.designation, action: s.action, at: s.actedAt })),
  };
}

/** Is this file exactly the signed copy? */
export async function checkCopy(code, buffer) {
  const info = await verifyInfo(code);
  if (!buffer?.length) throw ApiError.badRequest('Choose the PDF to check.');
  return { matches: !!info.finalHash && sha256(buffer) === info.finalHash, number: info.number };
}

/** People of the document's company who can be asked to sign, for the picker. */
/**
 * People who can sign or be kept informed. The company: the one asked for, else
 * the company being worked in (the top bar), else the person's own; with none
 * (a group-wide account), everyone in the companies they can reach.
 */
export async function people(user, { q = '', companyId } = {}, { actingCompanyId = null } = {}) {
  const company = companyId || actingCompanyId || user.companyId || null;
  let where;
  if (company) {
    if (!(await canAccessCompany(user, company))) return [];
    where = { OR: [{ companyId: company }, { allCompanies: true }, { companies: { some: { id: company } } }] };
  } else {
    const ids = await accessibleCompanyIds(user);
    if (ids !== 'ALL' && !ids.length) return [];
    where = ids === 'ALL' ? {} : { OR: [{ companyId: { in: ids } }, { allCompanies: true }, { companies: { some: { id: { in: ids } } } }] };
  }
  const search = String(q || '').trim();
  const rows = await prisma.user.findMany({
    where: {
      isActive: true,
      ...where,
      ...(search ? { AND: [{ OR: [{ firstName: { contains: search, mode: 'insensitive' } }, { lastName: { contains: search, mode: 'insensitive' } }, { email: { contains: search, mode: 'insensitive' } }, { jobTitle: { contains: search, mode: 'insensitive' } }] }] } : {}),
    },
    select: { ...USER_SELECT, department: { select: { name: true } } },
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    take: 30,
  });
  return rows.map((u) => ({ id: u.id, name: personName(u), jobTitle: u.jobTitle, role: u.role, department: u.department?.name || null }));
}

/* ── Outside signers (public, by their emailed link) ──────────────────── */

const otpHash = (stepId, code) => crypto.createHash('sha256').update(`${stepId}:${code}`).digest('hex');
const maskEmail = (e) => String(e || '').replace(/^(.)(.*)(@.*)$/, (_m, a, b, c) => `${a}${'•'.repeat(Math.min(6, b.length))}${c}`);

async function byToken(token) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(String(token || ''))) throw ApiError.notFound('This signing link is not valid.');
  const step = await prisma.signStep.findUnique({ where: { externalTokenHash: hashToken(token) }, include: { document: { include: { steps: { orderBy: { order: 'asc' } }, placements: true } } } });
  if (!step || step.status !== 'PENDING' || !ACTIVE.includes(step.document.status)) throw ApiError.notFound('This signing link is no longer valid. Ask the sender for a new one.');
  if (!step.externalExpiresAt || step.externalExpiresAt < new Date()) throw new ApiError(410, 'This signing link has expired. Ask the sender for a new one.');
  return step;
}

export async function externalInfo(token) {
  const step = await byToken(token);
  const d = step.document;
  const [company, requester] = await Promise.all([
    prisma.company.findUnique({ where: { id: d.companyId }, select: { name: true, logoUrl: true } }),
    prisma.user.findUnique({ where: { id: d.requesterId }, select: USER_SELECT }),
  ]);
  return {
    title: d.title, number: d.number, company: company?.name || null, from: personName(requester), instructions: d.instructions, deadline: d.deadline,
    signer: step.externalName, designation: step.designation, email: maskEmail(step.externalEmail), pageSizes: d.pageSizes,
    boxes: d.placements.filter((p) => p.stepId === step.id).map(({ page, x, y, width, height, kind }) => ({ page, x, y, width, height, kind })),
    codeSent: !!(step.externalOtpHash && step.externalOtpExpiresAt > new Date()),
  };
}

export async function externalFile(token) {
  const step = await byToken(token);
  return { bytes: await getSecret(step.document.workingKey), name: `${step.document.number}.pdf` };
}

/** Emails a one-time code (6 digits, 10 minutes) to the outside signer. */
export async function externalSendCode(token) {
  const step = await byToken(token);
  if (step.externalCodeSentAt && Date.now() - step.externalCodeSentAt.getTime() < 60000) throw ApiError.badRequest('A code was just sent. Wait a minute before asking for another.');
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  await prisma.signStep.update({ where: { id: step.id }, data: { externalOtpHash: otpHash(step.id, code), externalOtpExpiresAt: new Date(Date.now() + OTP_MINUTES * 60000), externalOtpTries: 0, externalCodeSentAt: new Date() } });
  await sendEmail({
    to: step.externalEmail,
    subject: `Your signing code: ${code}`,
    text: `Your code to sign "${step.document.title}" is ${code}. It works for ${OTP_MINUTES} minutes. If you did not ask for it, ignore this email.`,
    html: `<p>Your code to sign <b>${esc(step.document.title)}</b> is</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p style="color:#667085;font-size:13px">It works for ${OTP_MINUTES} minutes. If you did not ask for it, ignore this email.</p>`,
  });
  return { sent: true, email: maskEmail(step.externalEmail) };
}

async function checkCode(step, code) {
  if (!step.externalOtpHash || !step.externalOtpExpiresAt || step.externalOtpExpiresAt < new Date()) throw ApiError.badRequest('Ask for a code first (or ask for a new one: codes last 10 minutes).');
  if (step.externalOtpTries >= OTP_TRIES) throw ApiError.badRequest('Too many wrong codes. Ask for a new one.');
  const given = otpHash(step.id, String(code || '').trim());
  const ok = given.length === step.externalOtpHash.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(step.externalOtpHash));
  if (!ok) {
    await prisma.signStep.update({ where: { id: step.id }, data: { externalOtpTries: { increment: 1 } } });
    const left = OTP_TRIES - step.externalOtpTries - 1;
    throw ApiError.badRequest(left > 0 ? `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong codes. Ask for a new one.');
  }
}

/**
 * The outside signer signs (a drawn signature, confirmed with the emailed
 * code) or declines (the document goes back to the sender with their reason).
 */
export async function externalAct(req, token, { code, dataUrl, decline, comment } = {}) {
  const step = await byToken(token);
  await checkCode(step, code);
  const why = text(comment, 1000, 'The comment');
  if (decline && !why) throw ApiError.badRequest('Say why you are not signing.');
  let png = null;
  if (!decline) png = (await cleanMark(imageInput({ dataUrl }), { kind: 'signature' })).png;
  const signatureKey = png ? await putSecret(png, 'external-signature.png') : null;
  const who = { name: step.externalName, email: step.externalEmail };
  const result = await locked(step.documentId, async (tx, d) => {
    const s = d.steps.find((x) => x.id === step.id);
    if (!ACTIVE.includes(d.status) || s?.status !== 'PENDING') throw ApiError.conflict('This document changed. Ask the sender for a new link.');
    const now = new Date();
    await tx.signStep.update({ where: { id: s.id }, data: { externalTokenHash: null, externalOtpHash: null, externalSignatureKey: signatureKey } });
    if (decline) return { doc: d, step: s, ...(await stopAt(tx, d, s, { actorId: null, decision: 'RETURN', comment: why, now, detail: { external: who, ...origin(req) } })) };
    const marks = d.placements.filter((p) => p.stepId === s.id && p.kind === 'SIGNATURE')
      .map((b) => ({ ...b, png, lines: [latin(s.externalName), s.designation, when(now)] }));
    const out = await finishStep(tx, d, s, { actorId: null, marks, now, comment: why, designation: s.designation, action: 'SIGNED', detail: { external: who, codeConfirmed: true, ...origin(req) } });
    return { doc: d, step: s, ...out };
  });
  if (result.oldKey && result.oldKey !== result.doc.originalKey) dropSecret(result.oldKey);
  await afterDecision(result, `${step.externalName} (outside signer)`, null);
  return { status: decline ? 'DECLINED' : 'SIGNED', documentStatus: result.status };
}
