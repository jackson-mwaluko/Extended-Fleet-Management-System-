import ApiError from '../../utils/ApiError.js';
import { canAccessCompany } from '../../utils/companyScope.js';
import { logActivity } from '../../utils/activity.js';
import { notify } from '../notification.service.js';
import { levelLabel, levelPeople } from './chain.service.js';

const STORE_ROLES = ['WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER', 'SUPER_ADMIN'];
export const OPERATIONAL_ROLES = {
  stockIssue: [...STORE_ROLES, 'SHEQ_MANAGER'],
  workshopParts: STORE_ROLES,
  workshopRelease: ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'SUPER_ADMIN'],
  ictAsset: ['ICT_TECHNICIAN', 'ICT_ADMIN', 'SUPER_ADMIN'],
  sheqDocument: ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'SUPER_ADMIN'],
  sheqPpe: [...STORE_ROLES, 'SHEQ_MANAGER'],
};

const keyFor = (companyId, kind) => `company.${companyId}.approvalChain.${kind}`;

export async function operationalLevels(db, companyId, kind) {
  if (!companyId) return null;
  const row = await db.setting.findUnique({ where: { key: keyFor(companyId, kind) } });
  return row ? JSON.parse(row.value) : null;
}

export async function saveOperationalLevels(db, companyId, kind, input, actor) {
  const allowed = Object.hasOwn(OPERATIONAL_ROLES, kind) ? OPERATIONAL_ROLES[kind] : null;
  if (!allowed) throw ApiError.badRequest('Unknown workflow approval chain');
  const key = keyFor(companyId, kind);
  if (input === null) {
    await db.setting.deleteMany({ where: { key } });
    await logActivity({ userId: actor.id, action: 'DELETE', entity: 'ApprovalChain', entityId: companyId, metadata: { kind } });
    return null;
  }
  if (!Array.isArray(input) || !input.length || input.length > 12) throw ApiError.badRequest('Use between 1 and 12 approval levels');
  const levels = input.map((level, index) => {
    if (!level || !Array.isArray(level.roles) || !Array.isArray(level.userIds)) throw ApiError.badRequest(`Level ${index + 1}: choose valid roles or named approvers`);
    const roles = [...new Set(level?.roles || [])];
    const userIds = [...new Set(level?.userIds || [])];
    if (roles.some((role) => !allowed.includes(role)) || (!roles.length && !userIds.length)
      || userIds.some((id) => typeof id !== 'string' || !id)) {
      throw ApiError.badRequest(`Level ${index + 1}: choose valid roles or named approvers`);
    }
    return { roles, userIds, label: String(level.label || '').trim().slice(0, 60) };
  });
  for (const level of levels.filter((step) => step.userIds.length)) {
    const users = await db.user.findMany({ where: { id: { in: level.userIds }, isActive: true, role: { in: level.roles.length ? level.roles : allowed } } });
    const accessible = await Promise.all(users.map((user) => canAccessCompany(user, companyId)));
    if (users.length !== level.userIds.length || accessible.some((value) => !value)) {
      throw ApiError.badRequest('Named approvers must be active, have an eligible role, and have access to this company');
    }
  }
  const value = JSON.stringify(levels);
  await db.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
  await logActivity({ userId: actor.id, action: 'UPDATE', entity: 'ApprovalChain', entityId: companyId, metadata: { kind, levels: levels.length } });
  return levels;
}

export const startOperationalApproval = (levels, kind) => levels ? { levels, kind, decisions: [] } : null;

function canAct(progress, actor, requesterId) {
  const level = progress.levels[progress.decisions.length];
  const allowed = OPERATIONAL_ROLES[progress.kind];
  return !!level && !!allowed?.includes(actor?.role) && actor.id !== requesterId
    && !progress.decisions.some((decision) => decision.userId === actor.id)
    && (!level.userIds.length || level.userIds.includes(actor.id))
    && (!level.roles.length || level.roles.includes(actor.role));
}

export function operationalView(progress, actor, requesterId) {
  if (!progress) return null;
  const done = progress.decisions.length;
  const level = progress.levels[done];
  return { done, total: progress.levels.length, next: level ? levelLabel(level) : null, canAct: canAct(progress, actor, requesterId) };
}

// Called only after the record is locked and its normal company and status checks pass.
export function decideOperationalApproval(progress, actor, requesterId, { reject = false, note } = {}) {
  if (!progress) return { final: true };
  if (!canAct(progress, actor, requesterId)) throw ApiError.forbidden('Only the current level can decide, and each level requires a different approver');
  if (reject) return { final: true };
  const updated = { ...progress, decisions: [...progress.decisions, { userId: actor.id, at: new Date().toISOString(), note: String(note || '').trim().slice(0, 1000) }] };
  return { progress: updated, final: updated.decisions.length === updated.levels.length };
}

export async function notifyOperationalApprovers(progress, companyId, requesterId, { title, link, type = 'FLEET' }) {
  const level = progress?.levels[progress.decisions.length];
  if (!level) return;
  const users = await levelPeople(level, companyId);
  await Promise.all(users.filter((user) => canAct(progress, user, requesterId)).map(async (user) => {
    if (await canAccessCompany(user, companyId)) {
      await notify({ userId: user.id, type, title, link, message: `Approval level ${progress.decisions.length + 1} of ${progress.levels.length}`, severity: 'ACTION_REQUIRED', email: false });
    }
  }));
}
