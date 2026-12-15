import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    setting: { findUnique: vi.fn(), upsert: vi.fn() },
    leavePolicy: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    salaryAdvancePolicy: { findMany: vi.fn(), update: vi.fn(), create: vi.fn() },
    attendancePolicy: { findMany: vi.fn(), update: vi.fn(), create: vi.fn() },
    employeeLoan: { findUnique: vi.fn(), update: vi.fn() },
    loanApproval: { deleteMany: vi.fn(), createMany: vi.fn(), update: vi.fn() },
    salaryAdvanceRequest: { findUnique: vi.fn(), update: vi.fn() },
    salaryAdvanceApproval: { update: vi.fn() },
    employee: { findUnique: vi.fn() },
  },
}));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));

import prisma from '../src/config/prisma.js';
import { buildLoanStages, saveHrChains } from '../src/services/approvals/hrChains.service.js';
import { decideLoan, submitLoan } from '../src/services/advance/loan.service.js';
import { decideAdvance } from '../src/services/advance/advance.service.js';

const actor = { id: 'sa', role: 'SUPER_ADMIN' };
const shared = { id: 'pShared', companyId: null, name: 'Default', isActive: true, effectiveFrom: new Date('2026-01-01'), effectiveTo: null, createdAt: new Date(), updatedAt: new Date() };

beforeEach(() => vi.clearAllMocks());

describe('HR approval steps', () => {
  it('builds loan stages from the company steps; final approval always stays', () => {
    expect(buildLoanStages()).toEqual(['MANAGER', 'FINANCE', 'FINAL']);
    expect(buildLoanStages({ requireManager: false, requireFinance: true })).toEqual(['FINANCE', 'FINAL']);
    expect(buildLoanStages({ requireManager: false, requireFinance: false })).toEqual(['FINAL']);
  });

  it('a loan is sent through the steps saved for its company', async () => {
    prisma.employeeLoan.findUnique.mockResolvedValue({ id: 'l1', companyId: 'cA' });
    prisma.setting.findUnique.mockResolvedValue({ value: JSON.stringify({ requireManager: false }) });
    await submitLoan('l1');
    expect(prisma.loanApproval.createMany.mock.calls[0][0].data.map((a) => a.stage)).toEqual(['FINANCE', 'FINAL']);
  });

  it('gives a company on the shared advance policy its own copy, leaving the shared one alone', async () => {
    prisma.salaryAdvancePolicy.findMany.mockResolvedValue([{ ...shared, requireManager: true, requireHr: true, requireFinance: true }]);
    prisma.leavePolicy.findMany.mockResolvedValue([]);
    prisma.attendancePolicy.findMany.mockResolvedValue([]);
    prisma.setting.findUnique.mockResolvedValue(null);
    await saveHrChains('cA', { advance: { requireHr: false } }, actor);
    expect(prisma.salaryAdvancePolicy.update).not.toHaveBeenCalled();
    const created = prisma.salaryAdvancePolicy.create.mock.calls[0][0].data;
    expect(created).toMatchObject({ companyId: 'cA', requireHr: false, requireManager: true, name: 'Default' });
    expect(created.id).toBeUndefined();
  });

  it('refuses overtime or corrections with no review step at all', async () => {
    prisma.attendancePolicy.findMany.mockResolvedValue([{ ...shared, companyId: 'cA', requireOvertimeManager: true, requireOvertimeHr: false, requireCorrectionSupervisor: true, requireCorrectionHr: false }]);
    await expect(saveHrChains('cA', { overtime: { requireOvertimeManager: false } }, actor)).rejects.toThrow(/at least one review step/);
    await expect(saveHrChains('cA', { correction: { requireCorrectionSupervisor: false } }, actor)).rejects.toThrow(/at least one review step/);
  });

  it('only changes leave policies this company uses', async () => {
    prisma.leavePolicy.findFirst.mockResolvedValue(null);
    await expect(saveHrChains('cA', { leave: { other: { requiresHrApproval: true } } }, actor)).rejects.toThrow(/not used by this company/);
    expect(prisma.leavePolicy.update).not.toHaveBeenCalled();
  });
});

describe('approval steps are decided in order', () => {
  const approvals = [{ id: 'a1', stage: 'MANAGER', sequence: 0, decision: 'PENDING' }, { id: 'a2', stage: 'FINAL', sequence: 1, decision: 'PENDING' }];

  it('a loan final approval cannot come before the manager step', async () => {
    prisma.employeeLoan.findUnique.mockResolvedValue({ id: 'l1', employeeId: 'e1', approvals });
    await expect(decideLoan('l1', 'FINAL', 'u9', 'APPROVED')).rejects.toThrow(/waiting for the manager step/);
    expect(prisma.loanApproval.update).not.toHaveBeenCalled();
  });

  it('a salary advance final approval cannot come before the manager step', async () => {
    prisma.salaryAdvanceRequest.findUnique.mockResolvedValue({ id: 'r1', employeeId: 'e1', approvals });
    await expect(decideAdvance('r1', 'FINAL', 'u9', 'APPROVED')).rejects.toThrow(/waiting for the manager step/);
    expect(prisma.salaryAdvanceApproval.update).not.toHaveBeenCalled();
  });
});
