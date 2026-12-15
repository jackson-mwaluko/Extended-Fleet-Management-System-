import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ run: null, config: null, approvals: [] }));
const db = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  payrollRun: {
    findUnique: vi.fn(async () => ({ ...state.run })),
    update: vi.fn(async ({ data }) => Object.assign(state.run, data)),
  },
  payrollConfiguration: { findUnique: vi.fn(async () => state.config) },
  payrollException: { count: vi.fn(async () => 0) },
  payrollApproval: {
    deleteMany: vi.fn(async () => { state.approvals = []; }),
    createMany: vi.fn(async ({ data }) => { state.approvals = data.map((row) => ({ ...row, id: String(row.sequence), decision: 'PENDING' })); }),
    findMany: vi.fn(async ({ where }) => state.approvals.filter((row) => !where.stage || (where.stage.in.includes(row.stage) && row.decision === where.decision)).map((row) => ({ ...row }))),
    update: vi.fn(async ({ where, data }) => Object.assign(state.approvals.find((row) => row.id === where.id), data)),
  },
}));
vi.mock('../src/config/prisma.js', () => ({ default: { ...db, $transaction: (work) => work(db) } }));

import { decideStage, lockRun, submitForReview } from '../src/services/payroll/workflow.service.js';
import { approvalView } from '../src/services/payroll/approvalPlan.js';

const gcfo = { id: 'finance-chief', role: 'GCFO' };
const gceo = { id: 'executive-chief', role: 'GCEO' };
const finance = { id: 'finance-reviewer', role: 'FINANCE_MANAGER' };
const gcfoStage = 'GCFO_FINAL_APPROVAL';
const gceoStage = 'GCEO_FINAL_APPROVAL';
const decide = (stage, actor, decision = 'APPROVED') => decideStage('run', stage, actor, decision);

beforeEach(() => {
  vi.clearAllMocks();
  state.run = { id: 'run', companyId: 'co', preparedById: 'preparer', status: 'CALCULATED', finalApprovalMode: null };
  state.config = { approvalMode: 'GCFO_THEN_GCEO', requireHrReview: false, requireFinanceReview: false, requireGeneralManagerReview: false };
  state.approvals = [];
});

describe('payroll final approval', () => {
  it('requires a GCFO decision first and keeps the submitted mode when company settings change', async () => {
    expect(await submitForReview('run')).toEqual([gcfoStage, gceoStage]);
    await expect(decide(gceoStage, gceo)).rejects.toMatchObject({ statusCode: 409 });
    await expect(decide(gcfoStage, finance)).rejects.toMatchObject({ statusCode: 403 });
    expect(await decide(gcfoStage, gcfo)).toEqual({ status: 'PENDING_FINAL_APPROVAL' });
    state.config.approvalMode = 'ANY_ONE';
    await expect(lockRun('run', 'locker')).rejects.toMatchObject({ statusCode: 400 });
    await expect(decide(gcfoStage, gcfo)).rejects.toMatchObject({ statusCode: 409 });
    expect(await decide(gceoStage, gceo)).toEqual({ status: 'APPROVED' });
    expect(state.run.finalApprovalMode).toBe('GCFO_THEN_GCEO');
  });

  it('allows GCEO first in either-order mode and requires two distinct reviewers even with separation turned off', async () => {
    Object.assign(state.config, { approvalMode: 'BOTH_REQUIRED', enforceSeparationOfDuties: false });
    await submitForReview('run');
    expect(approvalView(state.run, state.config, state.approvals, gceo).steps).toEqual([
      { stage: gcfoStage, decision: 'PENDING', pending: true, eligible: false },
      { stage: gceoStage, decision: 'PENDING', pending: true, eligible: true },
    ]);
    expect((await decide(gceoStage, gceo)).status).toBe('PENDING_FINAL_APPROVAL');
    await expect(decide(gcfoStage, { id: gceo.id, role: 'GCFO' })).rejects.toMatchObject({ statusCode: 403 });
    expect((await decide(gcfoStage, gcfo)).status).toBe('APPROVED');
  });

  it.each([
    ['GCFO_ONLY', gcfoStage, gcfo, gceo],
    ['GCEO_ONLY', gceoStage, gceo, gcfo],
    ['ANY_ONE', 'FINAL_APPROVAL', finance, null],
  ])('applies the %s single-approver rule', async (mode, stage, actor, ineligible) => {
    state.config.approvalMode = mode;
    expect(await submitForReview('run')).toEqual([stage]);
    if (ineligible) await expect(decide(stage, ineligible)).rejects.toMatchObject({ statusCode: 403 });
    expect((await decide(stage, actor)).status).toBe('APPROVED');
  });

  it('starts a fresh approval chain after a return', async () => {
    await submitForReview('run');
    await decide(gcfoStage, gcfo);
    expect((await decide(gceoStage, gceo, 'RETURNED')).status).toBe('CALCULATED');
    await submitForReview('run');
    expect(state.approvals.map((step) => step.decision)).toEqual(['PENDING', 'PENDING']);
    await expect(decide(gceoStage, gceo)).rejects.toMatchObject({ statusCode: 409 });
  });

  it('keeps separation of duties in force when the company changes its settings mid-review', async () => {
    state.config.approvalMode = 'ANY_ONE';
    state.config.requireFinanceReview = true;
    await submitForReview('run');
    await decide('FINANCE_REVIEW', finance);
    state.config.enforceSeparationOfDuties = false;
    await expect(decide('FINAL_APPROVAL', finance)).rejects.toMatchObject({ statusCode: 403 });
    expect((await decide('FINAL_APPROVAL', gcfo)).status).toBe('APPROVED');
  });

  it('blocks locking an approved run whose recorded signatures are incomplete', async () => {
    await submitForReview('run');
    await decide(gcfoStage, gcfo);
    state.run.status = 'APPROVED';
    await expect(lockRun('run', 'locker')).rejects.toMatchObject({ statusCode: 409 });
  });

  it('lets reviewers restart an older unlocked run that lacks the required approvals', async () => {
    state.run.status = 'APPROVED';
    state.approvals = [{ id: 'old', stage: 'FINAL_APPROVAL', decision: 'APPROVED', decidedById: gcfo.id }];
    expect(approvalView(state.run, state.config, state.approvals, gceo).restartRequired).toBe(true);
    await expect(lockRun('run', 'locker')).rejects.toMatchObject({ statusCode: 409 });
    expect(await submitForReview('run')).toEqual([gcfoStage, gceoStage]);
    await expect(submitForReview('run')).rejects.toMatchObject({ statusCode: 409 });
    expect(state.run.status).toBe('PENDING_FINAL_APPROVAL');
  });
});
