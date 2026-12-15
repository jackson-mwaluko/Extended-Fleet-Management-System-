/*
 * HR approval steps for the Approval chains page (HR tab): which review steps
 * leave, salary advances, loans, overtime and attendance corrections pass
 * through. Each workflow keeps its own engine and stores its steps where it
 * always has (leave policies, the advance and attendance policies); loans,
 * whose steps were fixed, keep theirs in a company setting.
 *
 * A company still on the shared (all-companies) advance or attendance policy
 * gets its own copy when its steps are changed here, so other companies are
 * never affected. Leave policies shared by every company are edited in place
 * and are marked shared.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { resolvePolicy as resolveAdvancePolicy } from '../advance/advance.service.js';
import { resolvePolicy as resolveAttendancePolicy } from '../attendance/attendance.service.js';

export const LEAVE_STEPS = ['requiresManagerApproval', 'requiresHrApproval', 'requiresFinalApproval'];
export const ADVANCE_STEPS = ['requireManager', 'requireHr', 'requireFinance'];
export const LOAN_STEPS = ['requireManager', 'requireFinance'];
export const OVERTIME_STEPS = ['requireOvertimeManager', 'requireOvertimeHr'];
export const CORRECTION_STEPS = ['requireCorrectionSupervisor', 'requireCorrectionHr'];
const LOAN_DEFAULTS = { requireManager: true, requireFinance: true };

const loanKey = (companyId) => `company.${companyId}.approvalChain.loan`;
const pick = (row, fields) => Object.fromEntries(fields.map((f) => [f, !!row?.[f]]));

/** The loan review steps for a company (Manager and Finance on unless turned off). */
export async function loanSteps(companyId, db = prisma) {
  const row = companyId ? await db.setting.findUnique({ where: { key: loanKey(companyId) } }).catch(() => null) : null;
  return { ...LOAN_DEFAULTS, ...(row ? JSON.parse(row.value) : {}) };
}

/** PURE: the loan's stages in order. Final approval always stays. */
export const buildLoanStages = (steps = LOAN_DEFAULTS) => [
  ...(steps.requireManager !== false ? ['MANAGER'] : []),
  ...(steps.requireFinance !== false ? ['FINANCE'] : []),
  'FINAL',
];

const policySource = (policy, companyId) => (!policy ? 'none' : policy.companyId === companyId ? 'company' : 'shared');

export async function getHrChains(companyId) {
  const [leave, advance, attendance, loan] = await Promise.all([
    prisma.leavePolicy.findMany({
      where: { isActive: true, deletedAt: null, OR: [{ companyId }, { companyId: null }] },
      select: { id: true, name: true, companyId: true, leaveType: { select: { name: true } }, ...Object.fromEntries(LEAVE_STEPS.map((f) => [f, true])) },
      orderBy: { name: 'asc' },
    }),
    resolveAdvancePolicy(companyId),
    resolveAttendancePolicy(companyId),
    loanSteps(companyId),
  ]);
  return {
    leave: leave.map((p) => ({ id: p.id, name: p.name, leaveType: p.leaveType?.name || null, shared: p.companyId == null, ...pick(p, LEAVE_STEPS) })),
    advance: advance ? { source: policySource(advance, companyId), name: advance.name, gceoThreshold: advance.gceoThreshold == null ? null : Number(advance.gceoThreshold), ...pick(advance, ADVANCE_STEPS) } : null,
    loan,
    overtime: attendance ? { source: policySource(attendance, companyId), ...pick(attendance, OVERTIME_STEPS) } : null,
    correction: attendance ? { source: policySource(attendance, companyId), ...pick(attendance, CORRECTION_STEPS) } : null,
  };
}

const flags = (input, fields, what) => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw ApiError.badRequest(`Choose the ${what} approval steps`);
  const out = {};
  for (const f of fields) if (input[f] !== undefined) out[f] = input[f] === true;
  return out;
};

/** The company's own copy of a policy that may be shared, with `data` applied. */
async function updateCompanyPolicy(model, policy, companyId, data) {
  if (policy.companyId === companyId) return model.update({ where: { id: policy.id }, data });
  const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = policy;
  return model.create({ data: { ...rest, ...data, companyId, effectiveFrom: new Date() } });
}

/** Save the HR steps given; only the workflows present in `input` change. */
export async function saveHrChains(companyId, input, actor) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw ApiError.badRequest('Choose HR approval steps');
  const changed = [];

  if (input.leave !== undefined) {
    if (!input.leave || typeof input.leave !== 'object' || Array.isArray(input.leave)) throw ApiError.badRequest('Choose the leave approval steps');
    for (const [id, value] of Object.entries(input.leave)) {
      const data = flags(value, LEAVE_STEPS, 'leave');
      const policy = await prisma.leavePolicy.findFirst({ where: { id, deletedAt: null, OR: [{ companyId }, { companyId: null }] }, select: { id: true } });
      if (!policy) throw ApiError.badRequest('That leave policy is not used by this company');
      await prisma.leavePolicy.update({ where: { id }, data: { ...data, updatedById: actor.id } });
    }
    changed.push('leave');
  }

  if (input.advance !== undefined) {
    const data = flags(input.advance, ADVANCE_STEPS, 'salary advance');
    const policy = await resolveAdvancePolicy(companyId);
    if (!policy) throw ApiError.badRequest('Set up a salary advance policy first (HR & Payroll → Salary advances)');
    await updateCompanyPolicy(prisma.salaryAdvancePolicy, policy, companyId, data);
    changed.push('advance');
  }

  if (input.loan !== undefined) {
    const value = { ...(await loanSteps(companyId)), ...flags(input.loan, LOAN_STEPS, 'loan') };
    await prisma.setting.upsert({ where: { key: loanKey(companyId) }, create: { key: loanKey(companyId), value: JSON.stringify(value) }, update: { value: JSON.stringify(value) } });
    changed.push('loan');
  }

  if (input.overtime !== undefined || input.correction !== undefined) {
    const data = {
      ...(input.overtime !== undefined ? flags(input.overtime, OVERTIME_STEPS, 'overtime') : {}),
      ...(input.correction !== undefined ? flags(input.correction, CORRECTION_STEPS, 'attendance correction') : {}),
    };
    const policy = await resolveAttendancePolicy(companyId);
    if (!policy) throw ApiError.badRequest('Set up an attendance policy first (Attendance → Setup)');
    const next = { ...policy, ...data };
    if (!next.requireOvertimeManager && !next.requireOvertimeHr) throw ApiError.badRequest('Overtime needs at least one review step');
    if (!next.requireCorrectionSupervisor && !next.requireCorrectionHr) throw ApiError.badRequest('Attendance corrections need at least one review step');
    await updateCompanyPolicy(prisma.attendancePolicy, policy, companyId, data);
    if (input.overtime !== undefined) changed.push('overtime');
    if (input.correction !== undefined) changed.push('correction');
  }

  await logActivity({ userId: actor.id, action: 'UPDATE', entity: 'ApprovalChain', entityId: companyId, metadata: { kind: 'hr', workflows: changed } });
  return getHrChains(companyId);
}
