/*
 * E-Office helpers shared by tasks and appointments: reference numbers,
 * people lookups, office time zone arithmetic and attachment storage.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { putSecret, sha256 } from './vault.js';
import { personName } from './stamps.service.js';

export const OFFICE_TZ = process.env.OFFICE_TIMEZONE || 'Africa/Dar_es_Salaam';
export const USER_SELECT = { id: true, firstName: true, lastName: true, email: true, jobTitle: true, role: true, companyId: true, isActive: true, department: { select: { name: true } } };
export const bad = (m) => ApiError.badRequest(m);
export const person = (u) => (u ? { id: u.id, name: personName(u), jobTitle: u.jobTitle || null, department: u.department?.name || null, email: u.email || null } : null);

/** id → person for a list of user ids. */
export async function peopleById(ids) {
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return new Map();
  const rows = await prisma.user.findMany({ where: { id: { in: list } }, select: USER_SELECT });
  return new Map(rows.map((u) => [u.id, person(u)]));
}

/** <CODE>/<KIND>/<year>/0001, next free in the given table. */
export async function nextNumber(db, table, companyId, kind) {
  const c = await db.company.findUnique({ where: { id: companyId }, select: { code: true, shortName: true, name: true } });
  const code = String(c?.code || c?.shortName || (c?.name || 'CO').split(/\s+/).map((w) => w[0]).join('')).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'CO';
  const prefix = `${code}/${kind}/${new Date().getUTCFullYear()}/`;
  const last = await db[table].findFirst({ where: { number: { startsWith: prefix } }, orderBy: { number: 'desc' }, select: { number: true } });
  return `${prefix}${String((last ? Number(last.number.slice(prefix.length)) || 0 : 0) + 1).padStart(4, '0')}`;
}

/* ── Time zone ────────────────────────────────────────────────────────── */

/** Minutes the zone is ahead of UTC at that instant. */
export function tzOffset(tz, at = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(at).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000);
}

/** The instant of a wall-clock date (YYYY-MM-DD) and time (HH:MM) in the zone. */
export function zonedInstant(date, time, tz = OFFICE_TZ) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const off = tzOffset(tz, new Date(guess));
  return new Date(guess - off * 60000);
}

/** YYYY-MM-DD and weekday (0 = Sunday) of an instant in the zone. */
export function zonedDay(at, tz = OFFICE_TZ) {
  const local = new Date(at.getTime() + tzOffset(tz, at) * 60000);
  return { date: local.toISOString().slice(0, 10), weekday: local.getUTCDay(), time: local.toISOString().slice(11, 16) };
}

export const addDays = (date, n) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** A due date from a form: a bare date means the end of that office day. */
export function dueFrom(value) {
  if (value === null || value === '') return null;
  if (value === undefined) return undefined;
  const s = String(value);
  const at = /^\d{4}-\d{2}-\d{2}$/.test(s) ? zonedInstant(s, '23:59') : new Date(s);
  if (Number.isNaN(at.getTime())) throw bad('The due date is not a valid date.');
  return at;
}

/* ── Attachments ──────────────────────────────────────────────────────── */

const FILE_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/msword', 'application/vnd.ms-excel', 'text/plain'];
export async function storeFiles(files = [], max = 5) {
  if (files.length > max) throw bad(`At most ${max} files.`);
  const out = [];
  for (const f of files) {
    if (!FILE_TYPES.includes(f.mimetype)) throw bad(`${f.originalname}: use PDF, Word, Excel, text or an image.`);
    out.push({ name: String(f.originalname || 'file').slice(0, 200), type: f.mimetype, size: f.size || f.buffer.length, hash: sha256(f.buffer), key: await putSecret(f.buffer, 'file.bin'), at: new Date().toISOString() });
  }
  return out;
}

/** Someone's managers: their line manager, and the manager of their department (active users, not themselves). */
export async function managersOf(userId) {
  if (!userId) return [];
  const [emp, user] = await Promise.all([
    prisma.employee.findUnique({ where: { userId }, select: { manager: { select: { userId: true } }, department: { select: { managerId: true } } } }),
    prisma.user.findUnique({ where: { id: userId }, select: { department: { select: { managerId: true } } } }),
  ]);
  const ids = [...new Set([emp?.manager?.userId, emp?.department?.managerId, user?.department?.managerId].filter((id) => id && id !== userId))];
  if (!ids.length) return [];
  const active = await prisma.user.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true } });
  return active.map((u) => u.id);
}

export const PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];
export const CLASSIFICATIONS = ['GENERAL', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED'];
