import { beforeEach, describe, expect, it, vi } from 'vitest';

const { tx } = vi.hoisted(() => ({ tx: {
  overtimeRequest: { findUnique: vi.fn(), updateMany: vi.fn() },
  overtimeApproval: { update: vi.fn() },
  payrollOvertimeInput: { create: vi.fn() },
  attendanceRecord: { findUnique: vi.fn() },
} }));
vi.mock('../src/config/prisma.js', () => ({ default: { $transaction: (work) => work(tx) } }));

import { decideOvertime } from '../src/services/attendance/overtime.service.js';

const request = {
  id: 'ot', companyId: 'co', employeeId: 'emp', employee: { userId: 'worker' }, createdById: 'worker',
  status: 'PENDING_HR', hours: '2', multiplier: '1.5', hourlyRate: null,
  type: 'NORMAL', workDate: new Date('2026-12-14'),
  approvals: [
    { id: 'first', stage: 'MANAGER', decision: 'APPROVED', decidedById: 'manager', sequence: 0 },
    { id: 'last', stage: 'HR', decision: 'PENDING', sequence: 1 },
  ],
};

describe('overtime approval and payroll handoff', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    tx.overtimeRequest.findUnique.mockResolvedValue(request);
    tx.overtimeRequest.updateMany.mockResolvedValue({ count: 1 });
    tx.attendanceRecord.findUnique.mockResolvedValue(null);
  });

  it('requires a payable rate before final approval writes anything', async () => {
    await expect(decideOvertime('ot', 'HR', 'reviewer', 'APPROVED')).rejects.toMatchObject({ statusCode: 400 });
    expect(tx.overtimeRequest.updateMany).not.toHaveBeenCalled();
    expect(tx.payrollOvertimeInput.create).not.toHaveBeenCalled();
  });

  it('rejects an early HR decision and a repeated reviewer', async () => {
    tx.overtimeRequest.findUnique.mockResolvedValueOnce({ ...request, status: 'PENDING_MANAGER' });
    await expect(decideOvertime('ot', 'HR', 'reviewer', 'APPROVED', '', 10000)).rejects.toMatchObject({ statusCode: 409 });
    await expect(decideOvertime('ot', 'HR', 'manager', 'APPROVED', '', 10000)).rejects.toMatchObject({ statusCode: 403 });
    expect(tx.overtimeRequest.updateMany).not.toHaveBeenCalled();
  });

  it('writes payroll only if this decision claims the approval stage', async () => {
    tx.overtimeRequest.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(decideOvertime('ot', 'HR', 'reviewer', 'APPROVED', '', 10000)).rejects.toMatchObject({ statusCode: 409 });
    expect(tx.overtimeApproval.update).not.toHaveBeenCalled();
    expect(tx.payrollOvertimeInput.create).not.toHaveBeenCalled();

    await expect(decideOvertime('ot', 'HR', 'reviewer', 'APPROVED', '', 10000)).resolves.toEqual({ status: 'APPROVED', includedInPayroll: true });
    expect(tx.payrollOvertimeInput.create).toHaveBeenCalledTimes(1);
    expect(tx.payrollOvertimeInput.create).toHaveBeenCalledWith({ data: {
      companyId: 'co', employeeId: 'emp', period: '2026-12', hours: '2', hourlyRate: '10000.00',
      multiplier: '1.5', kind: 'OVERTIME', amount: '30000.00', approved: true,
    } });
  });
});
