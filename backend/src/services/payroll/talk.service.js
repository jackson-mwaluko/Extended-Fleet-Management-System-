/*
 * HR ↔ Finance on a payroll run: a private discussion thread on the run, and
 * notifications as the run moves (submitted → each review stage → approved →
 * locked and posted to Finance → paid). Only people holding a payroll grant
 * for the run's company take part; notes are never shown outside payroll.
 */
import prisma from '../../config/prisma.js';
import { notify } from '../notification.service.js';
import { STAGE_PERMISSIONS, STAGE_ROLES, nextApprovals } from './approvalPlan.js';

export const ENTITY = 'PAYROLL_RUN';
/** Any of these grants lets someone read and write the run's discussion. */
export const TALK_PERMISSIONS = [
  'payroll.run.review', 'payroll.run.create', 'payroll.hr.approve', 'payroll.finance.approve', 'payroll.gm.approve',
  'payroll.final.approve', 'payroll.lock', 'payroll.payment.mark', 'payroll.remittance.manage', 'payroll.journal.generate',
];
const STATUS_STAGE = { PENDING_HR_REVIEW: 'HR_REVIEW', PENDING_FINANCE_REVIEW: 'FINANCE_REVIEW', PENDING_GENERAL_MANAGER_REVIEW: 'GENERAL_MANAGER_REVIEW', PENDING_FINAL_APPROVAL: 'FINAL_APPROVAL' };
const STAGE_TEAM = { HR_REVIEW: 'HR', FINANCE_REVIEW: 'Finance', GENERAL_MANAGER_REVIEW: 'the General Manager', FINAL_APPROVAL: 'final approval', GCFO_FINAL_APPROVAL: 'GCFO approval', GCEO_FINAL_APPROVAL: 'GCEO approval' };
const BODY_MAX = 2000;

const runLabel = (run) => run.reference || 'Payroll run';
const linkOf = (run) => `/payroll/runs/${run.id}`;
const fullName = (u) => [u?.firstName, u?.lastName].filter(Boolean).join(' ') || u?.username || u?.email || 'Someone';

/** User ids holding any of `permissions` for `companyId` today (group grants count). */
export async function holders(permissions, companyId) {
  const now = new Date();
  const grants = await prisma.payrollAccessGrant.findMany({
    where: { permission: { in: permissions }, isActive: true, effectiveFrom: { lte: now }, AND: [{ OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }] }, { OR: [{ companyId: null }, { companyId }] }] },
    select: { userId: true },
  });
  return [...new Set(grants.map((g) => g.userId))];
}

async function waitingStages(run) {
  const stage = STATUS_STAGE[run.status];
  if (stage !== 'FINAL_APPROVAL' || !run.finalApprovalMode || run.finalApprovalMode === 'ANY_ONE') return stage ? [stage] : [];
  const approvals = await prisma.payrollApproval.findMany({ where: { payrollRunId: run.id }, orderBy: { sequence: 'asc' } });
  return nextApprovals(approvals, run.finalApprovalMode).map((step) => step.stage);
}

async function stageReviewers(stages, companyId) {
  if (!stages.length) return holders(['payroll.hr.approve', 'payroll.finance.approve'], companyId);
  const reviewers = await holders([...new Set(stages.map((stage) => STAGE_PERMISSIONS[stage]))], companyId);
  const roles = stages.map((stage) => STAGE_ROLES[stage]);
  if (!roles.every(Boolean)) return reviewers;
  const users = await prisma.user.findMany({ where: { id: { in: reviewers }, role: { in: roles }, isActive: true }, select: { id: true } });
  return users.map(({ id }) => id);
}

async function tell(userIds, run, { title, message, severity = 'INFO' }, exceptId = null) {
  const ids = [...new Set(userIds)].filter((id) => id && id !== exceptId);
  await Promise.all(ids.map((userId) => notify({ userId, type: 'SYSTEM', title, message, link: linkOf(run), severity, groupKey: `payroll-run:${run.id}:${title}` }).catch(() => null)));
  return ids.length;
}

/* ── Discussion ─────────────────────────────────────────────────────────── */

export async function listNotes(run) {
  const rows = await prisma.operationalComment.findMany({ where: { companyId: run.companyId, entityType: ENTITY, entityId: run.id }, orderBy: { createdAt: 'asc' }, take: 500 });
  const userIds = [...new Set(rows.map((r) => r.userId).filter(Boolean))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true, role: true, avatarUrl: true } }) : [];
  const byId = new Map(users.map((u) => [u.id, u]));
  return rows.map((r) => ({ id: r.id, body: r.body, createdAt: r.createdAt, stage: r.mentions?.stage || null, user: byId.get(r.userId) || null }));
}

export async function addNote(run, user, text) {
  const body = String(text || '').trim();
  if (!body) throw Object.assign(new Error('Write a message first.'), { status: 400 });
  if (body.length > BODY_MAX) throw Object.assign(new Error(`Keep the message under ${BODY_MAX} characters.`), { status: 400 });
  const stages = await waitingStages(run);
  const stage = stages.length === 1 ? stages[0] : STATUS_STAGE[run.status] || null;
  const row = await prisma.operationalComment.create({
    data: { companyId: run.companyId, entityType: ENTITY, entityId: run.id, userId: user.id, body, isInternal: true, mentions: { stage, status: run.status } },
  });
  // Who hears about it: everyone already in the thread, the preparer, and the
  // reviewers of the stage the run is waiting on (or HR and Finance reviewers).
  const earlier = await prisma.operationalComment.findMany({ where: { companyId: run.companyId, entityType: ENTITY, entityId: run.id }, select: { userId: true }, distinct: ['userId'] });
  const reviewers = await stageReviewers(stages, run.companyId);
  const author = await prisma.user.findUnique({ where: { id: user.id }, select: { firstName: true, lastName: true, username: true, email: true } });
  await tell([...earlier.map((e) => e.userId), run.preparedById, ...reviewers], run, { title: `New note on ${runLabel(run)}`, message: `${fullName(author)}: ${body.slice(0, 140)}${body.length > 140 ? '…' : ''}` }, user.id);
  return { id: row.id, body: row.body, createdAt: row.createdAt, stage, user: { id: user.id, ...author } };
}

/* ── Notifications as the run moves ─────────────────────────────────────── */

/** After a submit or a decision: tell whoever acts next. */
export async function announceStatus(runId, actorId, { decision = null, comment = null } = {}) {
  const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
  if (!run) return 0;
  const label = runLabel(run);
  const stages = await waitingStages(run);
  if (stages.length) {
    return tell(await stageReviewers(stages, run.companyId), run, { title: `${label} is waiting for ${stages.map((stage) => STAGE_TEAM[stage]).join(' and ')}`, message: `Review and approve ${label}, or return it with a note.` }, actorId);
  }
  if (run.status === 'APPROVED') {
    return tell([run.preparedById, ...(await holders(['payroll.lock'], run.companyId))], run, { title: `${label} is approved`, message: 'Lock it to post the journal, statutory payables and net pay to Finance.' }, actorId);
  }
  if (['CALCULATED', 'CANCELLED'].includes(run.status) && decision) {
    const verb = decision === 'RETURNED' ? 'returned for changes' : 'rejected';
    return tell([run.preparedById, ...(await holders(['payroll.run.create'], run.companyId))], run, { title: `${label} was ${verb}`, message: comment ? `Note: ${String(comment).slice(0, 160)}` : 'Open the run to see the reviewer’s note.', severity: 'WARNING' }, actorId);
  }
  return 0;
}

/** After the run is locked: Finance can pay net salaries and remittances. */
export async function announcePosted(runId, actorId) {
  const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
  if (!run) return 0;
  const payers = await holders(['payroll.payment.mark', 'payroll.remittance.manage'], run.companyId);
  return tell(payers, run, { title: `${runLabel(run)} is posted to Finance`, message: 'The journal, statutory payables and net-pay batch are ready in Finance → Payroll payables.' }, actorId);
}
