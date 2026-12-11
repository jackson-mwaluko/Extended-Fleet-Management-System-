import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    payrollRunEmployee: { findMany: vi.fn() },
    employeeSalaryStructure: { findFirst: vi.fn() },
    employeeLoan: { findMany: vi.fn() },
    salaryAdvanceRequest: { findMany: vi.fn() },
  },
}));

import prisma from '../src/config/prisma.js';
import { REPAYMENT_TERMS, termLabel, termsUpTo, snapTerm, nextTerm, termOptions } from '../src/services/advance/terms.js';
import { computeInstallmentPlan } from '../src/services/advance/eligibility.service.js';
import { estimateNet } from '../src/services/advance/advance.service.js';
import { startsInThePast, leaveDay, todayEat } from '../src/utils/leaveScope.js';

describe('repayment terms', () => {
  it('offers next payroll, 3/6/9 months and 1–5 years', () => {
    expect(REPAYMENT_TERMS).toEqual([1, 3, 6, 9, 12, 24, 36, 48, 60]);
    expect(termOptions().map((t) => t.label)).toEqual(['Next payroll', '3 months', '6 months', '9 months', '1 year', '2 years', '3 years', '4 years', '5 years']);
  });

  it('caps the choices at a loan type or advance policy limit', () => {
    expect(termsUpTo(6)).toEqual([1, 3, 6]);
    expect(termsUpTo(null)).toEqual(REPAYMENT_TERMS);
    expect(termsUpTo(0)).toEqual(REPAYMENT_TERMS);
  });

  it('snaps any number to the shortest term covering it, within the limit', () => {
    expect(snapTerm(2)).toBe(3);
    expect(snapTerm(10)).toBe(12);
    expect(snapTerm('abc')).toBe(1);
    expect(snapTerm(500)).toBe(60);
    expect(snapTerm(24, 6)).toBe(6);
  });

  it('labels terms the way people say them', () => {
    expect(termLabel(1)).toBe('Next payroll');
    expect(termLabel(9)).toBe('9 months');
    expect(termLabel(12)).toBe('1 year');
    expect(termLabel(36)).toBe('3 years');
    expect(nextTerm(9)).toBe(12);
    expect(nextTerm(60)).toBeNull();
  });
});

describe('advance plan growth', () => {
  const policy = { maxRecoveryPeriods: 12, minRemainingNet: 0 };
  it('lengthens an unaffordable chosen term to the next term on the list', () => {
    // 900k over 3 months is 300k, over a 200k net: 6 months (150k) fits.
    const p = computeInstallmentPlan(policy, { amount: 900000, recoveryType: 'MULTIPLE', preferredPeriods: 3, estimatedNet: 200000, firstPeriod: '2027-01' });
    expect(p.numberOfInstallments).toBe(6);
    expect(p.installment.toNumber()).toBe(150000);
    expect(p.lastRecoveryPeriod).toBe('2027-06');
  });
});

describe('driver advance limit from payslips', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prisma.employeeLoan.findMany.mockResolvedValue([]);
    prisma.salaryAdvanceRequest.findMany.mockResolvedValue([]);
  });

  it('uses the last three payslips when a trip-paid driver has no salary structure', async () => {
    prisma.employeeSalaryStructure.findFirst.mockResolvedValue(null);
    prisma.payrollRunEmployee.findMany.mockResolvedValue([
      { grossPay: 900000, netPay: 700000, loanDeduction: 50000, advanceDeduction: 0 },
      { grossPay: 600000, netPay: 500000, loanDeduction: 0, advanceDeduction: 0 },
      { grossPay: 750000, netPay: 600000, loanDeduction: 0, advanceDeduction: 0 },
    ]);
    prisma.employeeLoan.findMany.mockResolvedValue([{ installment: 50000, outstanding: 200000 }]);
    const r = await estimateNet('c1', 'e1');
    expect(r).toMatchObject({ basicSalary: 750000, basis: 'PAYSLIPS', months: 3 });
    expect(r.net).toBe(566666.67); // 616,666.67 average before recoveries, less the 50k instalment still running
    const where = prisma.payrollRunEmployee.findMany.mock.calls[0][0].where;
    expect(where.payrollRun.status.in).toContain('PAID');
    expect(where.payrollRun.status.in).not.toContain('DRAFT');
  });

  it('is 0 for someone with neither a structure nor payslips', async () => {
    prisma.employeeSalaryStructure.findFirst.mockResolvedValue(null);
    prisma.payrollRunEmployee.findMany.mockResolvedValue([]);
    expect(await estimateNet('c1', 'e1')).toMatchObject({ basicSalary: 0, net: 0, hasStructure: false });
  });
});

describe('no leave for days that have passed', () => {
  const now = new Date('2026-12-10T05:00:00Z'); // 08:00 in Dar es Salaam
  it('allows today and later, refuses yesterday (EAT calendar)', () => {
    expect(todayEat(now)).toBe('2026-12-10');
    expect(startsInThePast('2026-12-10', now)).toBe(false);
    expect(startsInThePast('2026-12-11', now)).toBe(false);
    expect(startsInThePast('2026-12-09', now)).toBe(true);
  });

  it('reads stored dates and offset timestamps on the EAT clock', () => {
    expect(leaveDay(new Date('2026-12-09T00:00:00Z'))).toBe('2026-12-09');
    expect(leaveDay('2026-12-10T00:00:00+03:00')).toBe('2026-12-10');
    // Just after midnight in Dar es Salaam it is already the next day.
    expect(todayEat(new Date('2026-12-09T21:30:00Z'))).toBe('2026-12-10');
    expect(startsInThePast(new Date('2026-12-09T00:00:00Z'), new Date('2026-12-09T21:30:00Z'))).toBe(true);
  });
});
