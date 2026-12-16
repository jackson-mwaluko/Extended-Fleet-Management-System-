/*
 * Salary privacy on the advance and loan pages.
 *
 * Salary figures (current salary, estimated net, the most someone can borrow)
 * stay hidden until the employee proves it is them: a 4–6 digit PIN they set,
 * or their app (login) password. A correct answer earns a short-lived "reveal"
 * token the page sends back in the X-Salary-Reveal header.
 *
 * Also: HR's per-employee advance limit, a percentage of salary that replaces
 * the policy's percentages for that one person.
 *
 * Both live in the Setting table (no migration).
 */
import jwt from 'jsonwebtoken';
import prisma from '../../config/prisma.js';
import { env } from '../../config/env.js';
import { hashPassword, comparePassword } from '../../utils/password.js';

export const REVEAL_MINUTES = 10;
export const MAX_FAILS = 5;
export const LOCK_MINUTES = 15;
const PIN_RE = /^\d{4,6}$/;
const pinKey = (userId) => `salaryPin:${userId}`;
export const LIMITS_KEY = 'advance.employeeLimits';

const err = (status, message) => Object.assign(new Error(message), { status, statusCode: status });

/* ── PIN ──────────────────────────────────────────────────────────────── */

export async function hasPin(userId) {
  const row = await prisma.setting.findUnique({ where: { key: pinKey(userId) } }).catch(() => null);
  return !!row?.value;
}

export const validPin = (pin) => PIN_RE.test(String(pin || ''));

/** Sets (or changes) the PIN. The app password is required so a borrowed, unlocked screen cannot set one. */
export async function setPin(userId, { password, pin }) {
  if (!validPin(pin)) throw err(400, 'The PIN must be 4 to 6 digits.');
  if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) throw err(400, 'Choose a PIN that is harder to guess than repeated or running digits.');
  await requirePassword(userId, password);
  const value = await hashPassword(String(pin));
  await prisma.setting.upsert({ where: { key: pinKey(userId) }, update: { value }, create: { key: pinKey(userId), value } });
}

export async function removePin(userId, { password }) {
  await requirePassword(userId, password);
  await prisma.setting.deleteMany({ where: { key: pinKey(userId) } });
}

async function requirePassword(userId, password) {
  guardAttempts(userId);
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
  const ok = !!password && !!user?.passwordHash && await comparePassword(String(password), user.passwordHash).catch(() => false);
  recordAttempt(userId, ok);
  if (!ok) throw err(400, 'That app password is not right.');
}

/* ── Wrong-answer lock ────────────────────────────────────────────────── */

const attempts = new Map(); // userId → { fails, lockedUntil }

function guardAttempts(userId, now = Date.now()) {
  const a = attempts.get(userId);
  if (a?.lockedUntil && a.lockedUntil > now) {
    const mins = Math.ceil((a.lockedUntil - now) / 60000);
    throw err(429, `Too many wrong tries. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`);
  }
}

function recordAttempt(userId, ok, now = Date.now()) {
  if (ok) { attempts.delete(userId); return; }
  const a = attempts.get(userId) || { fails: 0, lockedUntil: 0 };
  if (a.lockedUntil && a.lockedUntil <= now) { a.fails = 0; a.lockedUntil = 0; }
  a.fails += 1;
  if (a.fails >= MAX_FAILS) a.lockedUntil = now + LOCK_MINUTES * 60000;
  attempts.set(userId, a);
}

export const resetAttempts = () => attempts.clear();

/* ── Reveal ───────────────────────────────────────────────────────────── */

/**
 * Checks a PIN or the app password (with the wrong-answer lock) and throws when
 * it is not right. Also used to confirm a signature in the Document Centre.
 */
export async function confirmIdentity(userId, { pin, password }) {
  guardAttempts(userId);
  let ok = false;
  if (pin != null && pin !== '') {
    const row = await prisma.setting.findUnique({ where: { key: pinKey(userId) } });
    if (!row?.value) throw err(400, 'You have not set a PIN yet. Use your app password, or set a PIN.');
    ok = validPin(pin) && await comparePassword(String(pin), row.value).catch(() => false);
  } else if (password) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
    ok = !!user?.passwordHash && await comparePassword(String(password), user.passwordHash).catch(() => false);
  } else {
    throw err(400, 'Enter your PIN or app password.');
  }
  recordAttempt(userId, ok);
  if (!ok) {
    const left = MAX_FAILS - (attempts.get(userId)?.fails || 0);
    throw err(400, left > 0 ? `That is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : `Too many wrong tries. Try again in ${LOCK_MINUTES} minutes.`);
  }
}

/** Checks a PIN or the app password and returns a reveal token. */
export async function reveal(userId, { pin, password }) {
  await confirmIdentity(userId, { pin, password });
  const token = jwt.sign({ sub: userId, kind: 'salary-reveal' }, env.jwt.accessSecret, { expiresIn: `${REVEAL_MINUTES}m` });
  return { token, expiresAt: new Date(Date.now() + REVEAL_MINUTES * 60000).toISOString() };
}

/** True when the request carries a valid reveal token for this same user. */
export function isRevealed(req) {
  const token = req.get?.('x-salary-reveal') || req.headers?.['x-salary-reveal'];
  if (!token || !req.user?.id) return false;
  try {
    const p = jwt.verify(String(token), env.jwt.accessSecret);
    return p.kind === 'salary-reveal' && p.sub === req.user.id;
  } catch {
    return false;
  }
}

/* ── Masking ──────────────────────────────────────────────────────────── */

const CONTEXT_HIDDEN = ['basicSalary', 'estimatedNet'];
const ASSESSMENT_HIDDEN = ['maxEligible', 'remainingNet', 'cappedAmount'];
const REQUEST_HIDDEN = ['currentSalarySnapshot', 'estimatedNetSnapshot', 'maxEligibleSnapshot', 'remainingNetSnapshot'];

/** The preview with salary-derived figures blanked, plus `masked`. Never returns the employee record. */
export function maskPreview({ context, assessment }, revealed) {
  const { employee, ...rest } = context || {};
  const ctx = { ...rest, employeeId: employee?.id || null };
  const a = { ...(assessment || {}) };
  if (!revealed) {
    CONTEXT_HIDDEN.forEach((k) => { ctx[k] = null; });
    ASSESSMENT_HIDDEN.forEach((k) => { a[k] = null; });
  }
  return { context: ctx, assessment: a, masked: !revealed };
}

export function maskRequest(r, revealed) {
  if (revealed || !r) return r;
  const out = { ...r };
  REQUEST_HIDDEN.forEach((k) => { if (k in out) out[k] = null; });
  return out;
}

/* ── HR's per-employee limits ─────────────────────────────────────────── */

async function readLimits() {
  try {
    const row = await prisma.setting.findUnique({ where: { key: LIMITS_KEY } });
    const map = row?.value ? JSON.parse(row.value) : {};
    return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
  } catch {
    return {};
  }
}

export async function employeeLimit(employeeId) {
  if (!employeeId) return null;
  const map = await readLimits();
  return map[employeeId] || null;
}

export async function allEmployeeLimits() {
  return readLimits();
}

/** Sets one employee's percentage (1–100) or, with percent null, removes it. */
export async function saveEmployeeLimit(employeeId, { percent, note }, userId) {
  const map = await readLimits();
  if (percent == null || percent === '') delete map[employeeId];
  else {
    const n = Number(percent);
    if (!Number.isFinite(n) || n <= 0 || n > 100) throw err(400, 'The percentage must be more than 0 and at most 100.');
    map[employeeId] = { percent: Math.round(n * 100) / 100, note: String(note || '').slice(0, 200) || null, setById: userId || null, setAt: new Date().toISOString() };
  }
  const value = JSON.stringify(map);
  await prisma.setting.upsert({ where: { key: LIMITS_KEY }, update: { value }, create: { key: LIMITS_KEY, value } });
  return map[employeeId] || null;
}
