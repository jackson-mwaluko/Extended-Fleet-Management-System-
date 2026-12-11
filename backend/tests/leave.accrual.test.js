import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({ accruals: [], balances: [] }));
const prisma = vi.hoisted(() => {
  const p = {
    leaveType: { findMany: vi.fn(async () => [{ id: 'annual', companyId: 'c1', name: 'Annual' }, { id: 'mat', companyId: 'c1', name: 'Maternity' }]) },
    leavePolicy: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
    leaveAccrual: {
      findMany: vi.fn(async ({ where }) => db.accruals.filter((a) => a.employeeId === where.employeeId && a.year === where.year)),
      deleteMany: vi.fn(async ({ where }) => { db.accruals = db.accruals.filter((a) => !(a.employeeId === where.employeeId && a.leaveTypeId === where.leaveTypeId && a.year === where.year && a.source === where.source)); }),
      createMany: vi.fn(async ({ data }) => { db.accruals.push(...data); }),
    },
    leaveBalance: { findMany: vi.fn(async () => db.balances) },
    employee: { findMany: vi.fn(async () => []) },
    onboardingWorkflow: { findFirst: vi.fn(async () => null) },
  };
  p.$transaction = vi.fn(async (fn) => fn(p));
  return p;
});
vi.mock('../src/config/prisma.js', () => ({ default: prisma }));
const recompute = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('../src/services/leaveBalance.service.js', () => ({ recomputeBalance: recompute }));

import { addMonths, earnedCredits, ruleOf, pickPolicy, accrueEmployee, runAccruals, startDateOf } from '../src/services/leaveAccrual.service.js';

const monthly28 = ruleOf({ id: 'p1', entitledDays: 28, accrualFrequency: 'MONTHLY' });
const total = (list) => Math.round(list.reduce((s, c) => s + c.amount, 0) * 100) / 100;

beforeEach(() => { vi.clearAllMocks(); db.accruals = []; db.balances = []; });

describe('earned leave', () => {
  it('gives 2.33 a month and exactly 28 over a full year', () => {
    expect(monthly28.monthly).toBe(2.33);
    const year = earnedCredits(monthly28, { startDate: '2024-05-10', year: 2026, today: new Date('2026-12-31') });
    expect(year).toHaveLength(12);
    expect(total(year)).toBe(28);
    expect(year[0].periodLabel).toBe('2026-01');
  });

  it('counts months from the start date, on each monthly anniversary', () => {
    const c = earnedCredits(monthly28, { startDate: '2026-03-15', year: 2026, today: new Date('2026-12-11') });
    expect(c.map((x) => x.periodLabel)).toEqual(['2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']);
    expect(total(c)).toBe(18.67);
    expect(earnedCredits(monthly28, { startDate: '2026-12-01', year: 2026, today: new Date('2026-12-11') })).toEqual([]);
    expect(earnedCredits(monthly28, { startDate: '2027-01-05', year: 2026, today: new Date('2026-12-11') })).toEqual([]);
  });

  it('handles month ends', () => {
    expect(addMonths('2026-01-31', 1).toISOString().slice(0, 10)).toBe('2026-02-28');
    expect(addMonths('2026-01-31', 2).toISOString().slice(0, 10)).toBe('2026-03-31');
  });

  it('gives up-front leave for the year, in full even in the joining year', () => {
    const sick = ruleOf({ id: 'p2', entitledDays: 63, accrualFrequency: 'ANNUAL' });
    expect(earnedCredits(sick, { startDate: '2020-01-01', year: 2026, today: new Date('2026-02-01') })).toEqual([{ periodLabel: '2026', amount: 63, note: '2026 entitlement' }]);
    expect(earnedCredits(sick, { startDate: '2026-07-01', year: 2026, today: new Date('2026-12-11') })[0].amount).toBe(63);
  });

  it('gives the full amount from day one when set to "full amount" (NONE)', () => {
    const sick = ruleOf({ id: 'p3', entitledDays: 126, accrualFrequency: 'NONE' });
    expect(earnedCredits(sick, { startDate: '2026-10-15', year: 2026, today: new Date('2026-12-11') })).toEqual([{ periodLabel: '2026', amount: 126, note: '2026 entitlement' }]);
    expect(earnedCredits(sick, { startDate: '2027-01-05', year: 2026, today: new Date('2026-12-11') })).toEqual([]);
  });

  it('earns nothing without a start date or days', () => {
    expect(earnedCredits(monthly28, { startDate: null, year: 2026 })).toEqual([]);
    expect(earnedCredits(ruleOf({ id: 'x', entitledDays: 0, accrualFrequency: 'ANNUAL' }), { startDate: '2020-01-01', year: 2026 })).toEqual([]);
  });
});

describe('which policy applies', () => {
  const emp = { id: 'e1', companyId: 'c1', departmentId: 'd1' };
  it('prefers one assigned to the employee, then department, then the default', () => {
    const policies = [
      { id: 'default', leaveTypeId: 'annual', companyId: 'c1', assignments: [] },
      { id: 'dept', leaveTypeId: 'annual', companyId: 'c1', assignments: [{ departmentId: 'd1' }] },
      { id: 'other-dept', leaveTypeId: 'annual', companyId: 'c1', assignments: [{ departmentId: 'd9' }] },
      { id: 'other-company', leaveTypeId: 'annual', companyId: 'c2', assignments: [] },
    ];
    expect(pickPolicy(policies, emp, 'annual').id).toBe('dept');
    expect(pickPolicy([...policies, { id: 'me', leaveTypeId: 'annual', companyId: 'c1', assignments: [{ employeeId: 'e1' }] }], emp, 'annual').id).toBe('me');
    expect(pickPolicy(policies.filter((p) => p.id !== 'dept'), emp, 'annual').id).toBe('default');
  });
});

describe('applying accruals', () => {
  const setup = {
    types: [{ id: 'annual', companyId: 'c1' }, { id: 'mat', companyId: 'c1' }],
    policies: [
      { id: 'pa', leaveTypeId: 'annual', companyId: 'c1', entitledDays: 28, accrualFrequency: 'MONTHLY', assignments: [] },
      { id: 'pm', leaveTypeId: 'mat', companyId: 'c1', entitledDays: 84, accrualFrequency: 'ANNUAL', genderEligibility: 'FEMALE', assignments: [] },
    ],
  };
  const emp = { id: 'e1', companyId: 'c1', gender: 'MALE', status: 'ACTIVE', employmentStartDate: '2026-03-15' };

  it('writes the months earned, skips leave the employee cannot take, and is safe to re-run', async () => {
    const r = await accrueEmployee(emp, { year: 2026, today: new Date('2026-12-11'), setup });
    expect(r.changed).toBe(1);
    expect(db.accruals.filter((a) => a.leaveTypeId === 'annual')).toHaveLength(8);
    expect(db.accruals.some((a) => a.leaveTypeId === 'mat')).toBe(false);
    expect(recompute).toHaveBeenCalledWith(prisma, { companyId: 'c1', employeeId: 'e1', leaveTypeId: 'annual', year: 2026 });

    db.balances = [{ leaveTypeId: 'annual' }];
    vi.clearAllMocks();
    const again = await accrueEmployee(emp, { year: 2026, today: new Date('2026-12-11'), setup });
    expect(again.changed).toBe(0);
    expect(prisma.leaveAccrual.createMany).not.toHaveBeenCalled();
  });

  it('rewrites when the days per year change', async () => {
    await accrueEmployee(emp, { year: 2026, today: new Date('2026-12-11'), setup });
    db.balances = [{ leaveTypeId: 'annual' }];
    const changed = { ...setup, policies: [{ ...setup.policies[0], entitledDays: 21 }, setup.policies[1]] };
    const r = await accrueEmployee(emp, { year: 2026, today: new Date('2026-12-11'), setup: changed });
    expect(r.changed).toBe(1);
    expect(total(db.accruals.filter((a) => a.leaveTypeId === 'annual'))).toBe(14);
  });

  it('locks each rewrite and repairs a credit that was written twice', async () => {
    prisma.$executeRaw = vi.fn(async () => 0);
    const full = { types: [{ id: 'sick', companyId: 'c1' }], policies: [{ id: 'ps', leaveTypeId: 'sick', companyId: 'c1', entitledDays: 126, accrualFrequency: 'ANNUAL', assignments: [] }] };
    const twice = { employeeId: 'e1', leaveTypeId: 'sick', year: 2026, source: 'SCHEDULED', periodLabel: '2026', amount: 126 };
    db.accruals = [{ ...twice }, { ...twice }];
    db.balances = [{ leaveTypeId: 'sick' }];
    const r = await accrueEmployee(emp, { year: 2026, today: new Date('2026-12-11'), setup: full });
    expect(r.changed).toBe(1);
    expect(prisma.$executeRaw).toHaveBeenCalledOnce();
    expect(total(db.accruals.filter((x) => x.leaveTypeId === 'sick'))).toBe(126);
    delete prisma.$executeRaw;
  });

  it('leaves a year HR set by hand alone', async () => {
    db.accruals = [{ employeeId: 'e1', leaveTypeId: 'annual', year: 2026, source: 'OPENING', amount: 30 }];
    const r = await accrueEmployee(emp, { year: 2026, today: new Date('2026-12-11'), setup });
    expect(r.manual).toBe(1);
    expect(prisma.leaveAccrual.createMany).not.toHaveBeenCalled();
  });

  it('runs for everyone and counts people with no start date', async () => {
    prisma.employee.findMany.mockResolvedValue([{ ...emp }, { id: 'e2', companyId: 'c1', status: 'ACTIVE', employmentStartDate: null }]);
    prisma.leavePolicy.findMany.mockResolvedValue(setup.policies);
    const r = await runAccruals({ year: 2026, today: new Date('2026-12-11') });
    expect(r).toMatchObject({ employees: 2, updated: 1, noStartDate: 1, failed: 0 });
  });

  it('falls back to the contract start, then the onboarding start', async () => {
    expect(await startDateOf({ id: 'e1', contractStartDate: '2026-02-01' })).toBe('2026-02-01');
    prisma.onboardingWorkflow.findFirst.mockResolvedValueOnce({ startDate: '2026-05-04' });
    expect(await startDateOf({ id: 'e1' })).toBe('2026-05-04');
    expect(await startDateOf({ id: 'e1' })).toBeNull();
  });

  it('opens a zero balance for someone who has not finished a month yet', async () => {
    const r = await accrueEmployee({ ...emp, employmentStartDate: '2026-12-01' }, { year: 2026, today: new Date('2026-12-11'), setup });
    expect(r.changed).toBe(1);
    expect(prisma.leaveAccrual.createMany).not.toHaveBeenCalled();
    expect(recompute).toHaveBeenCalledWith(prisma, expect.objectContaining({ leaveTypeId: 'annual' }));
  });
});
