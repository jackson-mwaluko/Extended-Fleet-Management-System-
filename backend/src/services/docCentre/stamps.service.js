/*
 * Personal signatures and company stamps.
 *
 * Signatures: each person keeps one active signature (drawn or uploaded).
 * Changing it adds a new version; old versions stay so past documents can
 * still say which one was used. Saving one needs the PIN or app password.
 *
 * Stamps: Super Admin and HR Manager (by their own role, not a ladder role
 * that shares HR Manager's permissions) create, replace and switch off a
 * company's stamps, and choose who may use each one: named people, a role,
 * or a department. Everyone else only ever sees a SPECIMEN preview.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessCompany, companyScopeWhere } from '../../utils/companyScope.js';
import { confirmIdentity } from '../advance/salaryPrivacy.service.js';
import { putSecret, getSecret, dropSecret } from './vault.js';
import { clean, specimen, imageInput } from './marks.js';

export const STAMP_TYPES = ['OFFICIAL', 'FINANCE', 'HR', 'PAID', 'RECEIVED', 'DEPARTMENT', 'OTHER'];
export const STAMP_MANAGERS = ['SUPER_ADMIN', 'HR_MANAGER'];
const SUBJECTS = ['USER', 'ROLE', 'DEPARTMENT'];

export const ownRole = (user) => user?.actualRole || user?.role;
export const canManageStamps = (user) => STAMP_MANAGERS.includes(ownRole(user));
export const personName = (u) => (u ? [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email || 'Someone' : 'Someone');

function requireManager(user) {
  if (!canManageStamps(user)) throw ApiError.forbidden('Only a Super Admin or HR Manager can manage company stamps.');
}

/* ── Signatures ───────────────────────────────────────────────────────── */

export const activeSignature = (userId) => prisma.userSignature.findFirst({ where: { userId, isActive: true }, orderBy: { version: 'desc' } });

export async function mySignature(userId) {
  const s = await activeSignature(userId);
  const versions = await prisma.userSignature.count({ where: { userId } });
  return s ? { id: s.id, version: s.version, method: s.method, createdAt: s.createdAt, versions } : null;
}

/** Saves a new signature version. body: { dataUrl } or a file; { pin | password }. */
export async function saveSignature(userId, { file, dataUrl, pin, password }) {
  await confirmIdentity(userId, { pin, password });
  const { png } = await clean(imageInput({ file, dataUrl }), { kind: 'signature' });
  const imageKey = await putSecret(png, 'signature.png');
  const method = file?.buffer ? 'UPLOAD' : 'DRAW';
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    const last = await tx.userSignature.findFirst({ where: { userId }, orderBy: { version: 'desc' }, select: { version: true } });
    await tx.userSignature.updateMany({ where: { userId, isActive: true }, data: { isActive: false, replacedAt: new Date() } });
    return tx.userSignature.create({ data: { userId, version: (last?.version || 0) + 1, method, imageKey } });
  });
}

export async function signaturePng(signatureId) {
  const s = await prisma.userSignature.findUnique({ where: { id: signatureId } });
  if (!s) throw ApiError.notFound('Signature not found');
  return getSecret(s.imageKey);
}

export async function mySignatureSpecimen(userId) {
  const s = await activeSignature(userId);
  if (!s) throw ApiError.notFound('You have not set up a signature yet.');
  return specimen(await getSecret(s.imageKey));
}

/* ── Who may use a stamp ──────────────────────────────────────────────── */

/** The permission rows that would let this user use stamps. */
function subjectsOf(user) {
  return [
    { subjectType: 'USER', subjectId: user.id },
    { subjectType: 'ROLE', subjectId: ownRole(user) },
    ...(user.departmentId ? [{ subjectType: 'DEPARTMENT', subjectId: user.departmentId }] : []),
  ];
}

/** Active stamps of this company that the user may use. */
export async function usableStamps(user, companyId) {
  if (!companyId) return [];
  return prisma.companyStamp.findMany({
    where: { companyId, isActive: true, permissions: { some: { revokedAt: null, OR: subjectsOf(user) } } },
    select: { id: true, name: true, type: true, version: true, companyId: true },
    orderBy: { name: 'asc' },
  });
}

export async function mayUseStamp(user, stampId, companyId) {
  const list = await usableStamps(user, companyId);
  return list.some((s) => s.id === stampId);
}

/** The signer's departmentId and role, for checks about someone other than the caller. */
export async function userForStamps(userId) {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, departmentId: true, isActive: true } });
  return u ? { ...u, actualRole: u.role } : null;
}

/* ── Stamp management ─────────────────────────────────────────────────── */

async function stampFor(user, id) {
  const s = await prisma.companyStamp.findUnique({ where: { id } });
  if (!s || !(await canAccessCompany(user, s.companyId))) throw ApiError.notFound('Stamp not found');
  return s;
}

async function subjectNames(perms) {
  const ids = (t) => perms.filter((p) => p.subjectType === t).map((p) => p.subjectId);
  const [users, depts] = await Promise.all([
    ids('USER').length ? prisma.user.findMany({ where: { id: { in: ids('USER') } }, select: { id: true, firstName: true, lastName: true, email: true } }) : [],
    ids('DEPARTMENT').length ? prisma.department.findMany({ where: { id: { in: ids('DEPARTMENT') } }, select: { id: true, name: true } }) : [],
  ]);
  const u = Object.fromEntries(users.map((x) => [x.id, personName(x)]));
  const d = Object.fromEntries(depts.map((x) => [x.id, x.name]));
  return (p) => (p.subjectType === 'USER' ? u[p.subjectId] : p.subjectType === 'DEPARTMENT' ? d[p.subjectId] : p.subjectId) || p.subjectId;
}

export async function listStamps(user, { companyId } = {}) {
  requireManager(user);
  const scope = await companyScopeWhere(user, 'companyId', companyId || null, { includeShared: false });
  const rows = await prisma.companyStamp.findMany({
    where: scope,
    include: { permissions: { where: { revokedAt: null }, orderBy: { createdAt: 'asc' } } },
    orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
  });
  const nameOf = await subjectNames(rows.flatMap((r) => r.permissions));
  const companies = await prisma.company.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.companyId))] } }, select: { id: true, name: true } });
  const cname = Object.fromEntries(companies.map((c) => [c.id, c.name]));
  return rows.map(({ imageKey, permissions, ...s }) => ({
    ...s, companyName: cname[s.companyId] || null,
    permissions: permissions.map((p) => ({ id: p.id, subjectType: p.subjectType, subjectId: p.subjectId, name: nameOf(p), createdAt: p.createdAt })),
  }));
}

function stampFields(body) {
  const name = String(body.name || '').trim();
  const type = String(body.type || 'OFFICIAL').toUpperCase();
  if (!name) throw ApiError.badRequest('Give the stamp a name.');
  if (name.length > 120) throw ApiError.badRequest('The stamp name is too long.');
  if (!STAMP_TYPES.includes(type)) throw ApiError.badRequest('Choose a stamp type.');
  return { name, type, departmentId: body.departmentId || null, description: String(body.description || '').trim().slice(0, 500) || null };
}

export async function createStamp(user, companyId, body, file) {
  requireManager(user);
  if (!companyId || !(await canAccessCompany(user, companyId))) throw ApiError.forbidden('Choose a company you can manage.');
  const fields = stampFields(body);
  const { png } = await clean(imageInput({ file, dataUrl: body.dataUrl }), { kind: 'stamp' });
  const imageKey = await putSecret(png, 'stamp.png');
  return prisma.companyStamp.create({ data: { ...fields, companyId, imageKey, createdById: user.id, updatedById: user.id } });
}

export async function updateStamp(user, id, body) {
  requireManager(user);
  const s = await stampFor(user, id);
  const data = { updatedById: user.id };
  if ('name' in body || 'type' in body) Object.assign(data, stampFields({ ...s, ...body }));
  if ('description' in body) data.description = String(body.description || '').trim().slice(0, 500) || null;
  if ('departmentId' in body) data.departmentId = body.departmentId || null;
  if ('isActive' in body) data.isActive = !!body.isActive;
  return prisma.companyStamp.update({ where: { id: s.id }, data });
}

export async function replaceStampImage(user, id, { file, dataUrl }) {
  requireManager(user);
  const s = await stampFor(user, id);
  const { png } = await clean(imageInput({ file, dataUrl }), { kind: 'stamp' });
  const imageKey = await putSecret(png, 'stamp.png');
  const updated = await prisma.companyStamp.update({ where: { id: s.id }, data: { imageKey, version: { increment: 1 }, updatedById: user.id } });
  // Completed documents already carry the old image inside their PDF.
  dropSecret(s.imageKey);
  return updated;
}

/** A SPECIMEN preview, for managers and for the people allowed to use the stamp. */
export async function stampSpecimen(user, id) {
  const s = await stampFor(user, id);
  if (!canManageStamps(user) && !(await mayUseStamp(user, s.id, s.companyId))) throw ApiError.notFound('Stamp not found');
  return specimen(await getSecret(s.imageKey));
}

export async function stampPng(stampId) {
  const s = await prisma.companyStamp.findUnique({ where: { id: stampId } });
  if (!s) throw ApiError.notFound('Stamp not found');
  return { stamp: s, png: await getSecret(s.imageKey) };
}

export async function grantStamp(user, id, { subjectType, subjectId }) {
  requireManager(user);
  const s = await stampFor(user, id);
  const type = String(subjectType || '').toUpperCase();
  if (!SUBJECTS.includes(type) || !subjectId) throw ApiError.badRequest('Choose a person, role or department.');
  if (type === 'USER') {
    const u = await prisma.user.findUnique({ where: { id: subjectId }, select: { id: true, role: true, isActive: true, companyId: true } });
    if (!u?.isActive || !(await canAccessCompany(u, s.companyId))) throw ApiError.badRequest('That person does not work for this stamp\'s company.');
  }
  if (type === 'DEPARTMENT' && !(await prisma.department.findUnique({ where: { id: subjectId }, select: { id: true } }))) throw ApiError.badRequest('Department not found.');
  const existing = await prisma.stampPermission.findFirst({ where: { stampId: s.id, subjectType: type, subjectId, revokedAt: null } });
  if (existing) return existing;
  return prisma.stampPermission.create({ data: { stampId: s.id, companyId: s.companyId, subjectType: type, subjectId, grantedById: user.id } });
}

export async function revokeStamp(user, id, permissionId) {
  requireManager(user);
  const s = await stampFor(user, id);
  const p = await prisma.stampPermission.findFirst({ where: { id: permissionId, stampId: s.id, revokedAt: null } });
  if (!p) throw ApiError.notFound('Permission not found');
  return prisma.stampPermission.update({ where: { id: p.id }, data: { revokedAt: new Date(), revokedById: user.id } });
}
