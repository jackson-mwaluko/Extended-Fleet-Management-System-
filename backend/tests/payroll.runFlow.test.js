// Payroll run, lock and reversal against a mocked database: duplicate pay is
// blocked per employee, missing statutory rules block the run, unpaid leave
// comes from the leave module, and locking books HESLB and assigned deductions
// (reversal undoes it).
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => {
  const fn = () => vi.fn();
  const db = {
    payrollRun: { findUnique: fn(), update: fn(), findFirst: fn(), create: fn() },
    payrollConfiguration: { findUnique: fn() },
    payrollPeriod: { findUnique: fn(), findFirst: fn() },
    employeePayrollProfile: { findMany: fn(), count: fn(), findUnique: fn(), update: fn() },
    payrollRunEmployee: { findMany: fn(), deleteMany: fn(), create: fn(), findFirst: fn() },
    payrollException: { deleteMany: fn(), createMany: fn(), count: fn() },
    employee: { findUnique: fn(), count: fn() },
    employeeSalaryStructure: { findFirst: fn() },
    payrollTaxRule: { findMany: fn() },
    payrollStatutoryRule: { findMany: fn() },
    driverTripPayrollInput: { findMany: fn(), updateMany: fn() },
    payrollOvertimeInput: { findMany: fn() },
    payrollAttendanceInput: { findFirst: fn() },
    employeeLoan: { findMany: fn(), findFirst: fn(), update: fn(), findUnique: fn() },
    salaryAdvanceRequest: { findMany: fn(), findFirst: fn(), update: fn(), findUnique: fn() },
    employeeDeductionAssignment: { findMany: fn(), findFirst: fn(), update: fn() },
    leaveRequestDay: { findMany: fn() },
    loanRepayment: { create: fn(), findMany: fn(), deleteMany: fn() },
    employeeLoanSchedule: { findFirst: fn(), update: fn(), findUnique: fn() },
    salaryAdvanceRecovery: { create: fn(), findMany: fn(), deleteMany: fn() },
    payrollLock: { create: fn() },
    finPeriod: { findUnique: fn() },
    department: { findFirst: fn() },
    driverProfile: { findFirst: fn(), findMany: fn() },
    fuelLossCase: { findMany: fn(), findFirst: fn(), findUnique: fn(), update: fn() },
    fuelLossRecovery: { create: fn(), findMany: fn(), deleteMany: fn() },
    fuelLossCaseEvent: { create: fn() },
    payrollJournal: { deleteMany: fn(), create: fn() },
    payrollStatutoryAuthority: { findMany: fn() },
    payrollLiability: { deleteMany: fn(), createMany: fn(), count: fn() },
    payrollPaymentBatch: { count: fn(), updateMany: fn() },
    payrollCostAllocation: { deleteMany: fn(), createMany: fn() },
    vehicleDriverAssignment: { findMany: fn() },
    fleetEarning: { updateMany: fn() },
  };
  db.$transaction = vi.fn(async (cb) => cb(db));
  db.$queryRaw = vi.fn();
  return { default: db };
});

import prisma from '../src/config/prisma.js';
import { calculateRun } from '../src/services/payroll/run.service.js';
import { lockRun, reverseRun, deductionKind } from '../src/services/payroll/workflow.service.js';

const BANDS = [
  { lowerBound: 0, upperBound: 270000, rate: 0, baseTax: 0 },
  { lowerBound: 270000, upperBound: 520000, rate: 8, baseTax: 0 },
  { lowerBound: 520000, upperBound: 760000, rate: 20, baseTax: 20000 },
  { lowerBound: 760000, upperBound: 1000000, rate: 25, baseTax: 68000 },
  { lowerBound: 1000000, upperBound: null, rate: 30, baseTax: 128000 },
];
const RULES = {
  NSSF: { id: 'nssf', companyId: null, employeeCategory: null, employeeRate: 10, employerRate: 10, maxAmount: null, calculationBasis: 'GROSS' },
  SDL: { id: 'sdl', companyId: null, employeeCategory: null, employeeRate: 0, employerRate: 3.5, threshold: 10 },
  WCF: { id: 'wcf', companyId: null, employeeCategory: null, employeeRate: 0, employerRate: 0.5 },
  HESLB: { id: 'heslb', companyId: null, employeeCategory: null, employeeRate: 15, calculationBasis: 'BASIC', fixedEmployee: 0 },
};
let rules;

const employee = (id, profile = {}) => ({
  id, companyId: 'c1', status: 'ACTIVE', firstName: 'Asha', lastName: id, employmentStartDate: null, terminationDate: null,
  payrollProfile: { category: 'NORMAL_STAFF', nssfArrangement: '10_10', heslbApplicable: true, heslbBalance: 100000, ...profile },
  payrollIdentity: null, bankAccounts: [],
});

beforeEach(() => {
  vi.clearAllMocks();
  rules = { ...RULES };
  prisma.payrollRun.findUnique.mockResolvedValue({ id: 'r1', companyId: 'c1', periodId: 'p1', category: null, departmentId: null, employeeIds: [], status: 'DRAFT', reference: 'PR-1' });
  prisma.payrollConfiguration.findUnique.mockResolvedValue(null);
  prisma.payrollPeriod.findUnique.mockResolvedValue({ id: 'p1', periodCode: '2026-11', startDate: new Date('2026-11-01'), endDate: new Date('2026-11-30') });
  prisma.employeePayrollProfile.findMany.mockResolvedValue([{ employeeId: 'e1' }, { employeeId: 'e2' }]);
  prisma.employeePayrollProfile.count.mockResolvedValue(12);
  prisma.payrollRunEmployee.findMany.mockImplementation(async ({ where }) => (where.employeeId ? [{ employeeId: 'e2', payrollRun: { reference: 'PR-OTHER' } }] : []));
  prisma.payrollRunEmployee.findFirst.mockResolvedValue(null);
  prisma.employee.findUnique.mockImplementation(async ({ where }) => employee(where.id));
  prisma.employeeSalaryStructure.findFirst.mockResolvedValue({ basicSalary: 1000000, components: [] });
  prisma.payrollTaxRule.findMany.mockResolvedValue([{ id: 'tax1', companyId: null, bands: BANDS }]);
  prisma.payrollStatutoryRule.findMany.mockImplementation(async ({ where }) => {
    if (where.variant) return [];
    return rules[where.type] ? [rules[where.type]] : [];
  });
  for (const m of ['driverTripPayrollInput', 'payrollOvertimeInput', 'employeeLoan', 'salaryAdvanceRequest']) prisma[m].findMany.mockResolvedValue([]);
  prisma.payrollAttendanceInput.findFirst.mockResolvedValue(null);
  prisma.employeeDeductionAssignment.findMany.mockResolvedValue([{ id: 'd1', code: 'WELF', name: 'Welfare', method: 'FIXED', amount: 10000, percentage: 0, frequency: 'RECURRING' }]);
  prisma.leaveRequestDay.findMany.mockResolvedValue([{ dayValue: 2 }, { dayValue: 1 }]);
  prisma.driverProfile.findFirst.mockResolvedValue(null);
  prisma.driverProfile.findMany.mockResolvedValue([]);
  prisma.fuelLossCase.findMany.mockResolvedValue([]);
  prisma.fuelLossRecovery.findMany.mockResolvedValue([]);
  prisma.payrollStatutoryAuthority.findMany.mockResolvedValue([]);
  prisma.payrollLiability.count.mockResolvedValue(0);
  prisma.payrollPaymentBatch.count.mockResolvedValue(0);
  prisma.vehicleDriverAssignment.findMany.mockResolvedValue([]);
  prisma.payrollJournal.create.mockImplementation(async ({ data }) => ({ ...data, lines: data.lines.create }));
});

describe('calculateRun', () => {
  it('leaves out an employee already in another live run for the period', async () => {
    const r = await calculateRun('r1', 'u1');
    expect(r).toMatchObject({ employeeCount: 1, skipped: 1 });
    expect(prisma.payrollRunEmployee.create).toHaveBeenCalledTimes(1);
    const ex = prisma.payrollException.createMany.mock.calls[0][0].data;
    expect(ex).toEqual(expect.arrayContaining([expect.objectContaining({ employeeId: 'e2', code: 'ALREADY_IN_RUN', severity: 'INFORMATION' })]));
  });

  it('prorates approved unpaid leave before statutory deductions and tags deduction sources', async () => {
    await calculateRun('r1', 'u1');
    const line = prisma.payrollRunEmployee.create.mock.calls[0][0].data;
    // 3 unpaid days of 30 → basic 900,000; NSSF 90,000; HESLB capped at the 100,000 balance.
    expect(line.basicSalary).toBe('900000.00');
    expect(line.nssfEmployee).toBe('90000.00');
    expect(line.heslb).toBe('100000.00');
    expect(line.inputSnapshot.unpaidDays).toBe(3);
    const deds = line.deductions.create;
    expect(deds.find((d) => d.code === 'HESLB')).toMatchObject({ sourceType: 'HESLB' });
    expect(deds.find((d) => d.code === 'WELF')).toMatchObject({ sourceType: 'ASSIGNMENT', sourceId: 'd1' });
    expect(line.ruleVersions).toMatchObject({ taxRuleId: 'tax1', nssfRuleId: 'nssf', heslbRuleId: 'heslb' });
  });

  it('looks statutory rules up once per category, not once per employee', async () => {
    prisma.payrollRunEmployee.findMany.mockResolvedValue([]);
    await calculateRun('r1', 'u1');
    expect(prisma.payrollTaxRule.findMany).toHaveBeenCalledTimes(1);
  });

  it('a missing NSSF rule blocks the run instead of assuming 10%', async () => {
    delete rules.NSSF;
    await calculateRun('r1', 'u1');
    const line = prisma.payrollRunEmployee.create.mock.calls[0][0].data;
    expect(line.nssfEmployee).toBe('0.00');
    const ex = prisma.payrollException.createMany.mock.calls[0][0].data;
    expect(ex).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'MISSING_NSSF_RULE', severity: 'BLOCKING' })]));
    expect(prisma.payrollRun.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'REVIEW_REQUIRED' }) }));
  });

  it('a missing SDL rule is one company-level blocking exception', async () => {
    delete rules.SDL;
    await calculateRun('r1', 'u1');
    const ex = prisma.payrollException.createMany.mock.calls[0][0].data.filter((e) => e.code === 'MISSING_SDL_RULE');
    expect(ex).toHaveLength(1);
    expect(ex[0]).toMatchObject({ employeeId: null, severity: 'BLOCKING' });
  });

  it('a non-resident without a flat PAYE rule is blocked', async () => {
    prisma.employee.findUnique.mockImplementation(async ({ where }) => employee(where.id, { taxResidency: 'NON_RESIDENT' }));
    await calculateRun('r1', 'u1');
    const ex = prisma.payrollException.createMany.mock.calls[0][0].data;
    expect(ex).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'MISSING_PAYE_RULE', severity: 'BLOCKING' })]));
  });

  it('never pays an employee of another company', async () => {
    prisma.employee.findUnique.mockImplementation(async ({ where }) => ({ ...employee(where.id), companyId: 'c2' }));
    const r = await calculateRun('r1', 'u1');
    expect(r.employeeCount).toBe(0);
  });
});

describe('lockRun and reverseRun', () => {
  const lines = [{
    employeeId: 'e1', grossPay: '1000000.00', netPay: '803000.00', employerCost: '1140000.00',
    employerContributions: [{ code: 'NSSF_ER', amount: '100000.00' }, { code: 'SDL', amount: '35000.00' }, { code: 'WCF', amount: '5000.00' }],
    deductions: [
      { code: 'HESLB', amount: '100000.00', sourceType: 'HESLB' },
      { code: 'UNIFORM', amount: '12000.00', sourceType: 'ASSIGNMENT', sourceId: 'd9' },
      { code: 'LN-1', amount: '35000.00', sourceType: 'LOAN', sourceId: 'l1' },
      { code: 'PAYE', amount: '50000.00', statutory: true },
    ],
  }];

  beforeEach(() => {
    prisma.payrollRun.findUnique.mockResolvedValue({ id: 'r1', companyId: 'c1', periodId: 'p1', status: 'APPROVED' });
    prisma.payrollException.count.mockResolvedValue(0);
    prisma.payrollRunEmployee.findMany.mockResolvedValue(lines);
    prisma.employeePayrollProfile.findUnique.mockResolvedValue({ id: 'pp1', heslbBalance: '100000.00' });
    prisma.employeeDeductionAssignment.findFirst.mockResolvedValue({ id: 'd9', frequency: 'INSTALMENT', totalAmount: '60000.00', recovered: '48000.00' });
    prisma.employeeLoan.findFirst.mockResolvedValue({ id: 'l1', outstanding: '35000.00' });
    prisma.employeeLoanSchedule.findFirst.mockResolvedValue({ id: 's1', paidAmount: '0', totalDue: '35000.00' });
  });

  it('locking books HESLB, finishes an instalment plan, settles the loan and consumes only this run\'s trips', async () => {
    await expect(lockRun('r1', 'u1')).resolves.toMatchObject({ status: 'LOCKED', finance: { liabilities: 5 } });
    expect(prisma.employeePayrollProfile.update).toHaveBeenCalledWith({ where: { id: 'pp1' }, data: { heslbBalance: '0.00' } });
    expect(prisma.employeeDeductionAssignment.update).toHaveBeenCalledWith({ where: { id: 'd9' }, data: { recovered: '60000.00', isActive: false } });
    expect(prisma.employeeLoan.findFirst).toHaveBeenCalledWith({ where: expect.objectContaining({ id: 'l1' }) });
    expect(prisma.employeeLoan.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ outstanding: '0.00', status: 'SETTLED' }) }));
    expect(prisma.loanRepayment.create).toHaveBeenCalledWith({ data: expect.objectContaining({ scheduleId: 's1', amount: '35000.00' }) });
    expect(prisma.employeeLoanSchedule.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'PAID' }) }));
    expect(prisma.driverTripPayrollInput.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ employeeId: { in: ['e1'] } }) }));
  });

  it('will not lock with an open blocking exception', async () => {
    prisma.payrollException.count.mockResolvedValue(1);
    await expect(lockRun('r1', 'u1')).rejects.toThrow(/blocking/i);
  });

  it('reversing restores the HESLB balance and reopens the instalment plan', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({ id: 'r1', companyId: 'c1', status: 'LOCKED' });
    prisma.loanRepayment.findMany.mockResolvedValue([]);
    prisma.salaryAdvanceRecovery.findMany.mockResolvedValue([]);
    prisma.employeePayrollProfile.findUnique.mockResolvedValue({ id: 'pp1', heslbBalance: '0.00' });
    prisma.employeeDeductionAssignment.findFirst.mockResolvedValue({ id: 'd9', frequency: 'INSTALMENT', totalAmount: '60000.00', recovered: '60000.00', isActive: false });
    await expect(reverseRun('r1', 'u1', 'wrong rates')).resolves.toEqual({ status: 'REVERSED' });
    expect(prisma.employeePayrollProfile.update).toHaveBeenCalledWith({ where: { id: 'pp1' }, data: { heslbBalance: '100000.00' } });
    expect(prisma.employeeDeductionAssignment.update).toHaveBeenCalledWith({ where: { id: 'd9' }, data: { recovered: '48000.00', isActive: true } });
  });

  it('locking books a fuel loss instalment on its case, writes the journal and payables, and shares driver cost by truck', async () => {
    prisma.payrollRunEmployee.findMany.mockResolvedValue([{ ...lines[0], deductions: [...lines[0].deductions, { code: 'FUEL_LOSS', amount: '30000.00', sourceType: 'FUEL_LOSS', sourceId: 'f1' }], netPay: '773000.00' }]);
    prisma.fuelLossCase.findFirst.mockResolvedValue({ id: 'f1', balance: '30000.00', recoveredAmount: '20000.00', status: 'RECOVERING' });
    prisma.driverProfile.findMany.mockResolvedValue([{ id: 'drv1', employeeId: 'e1' }]);
    prisma.vehicleDriverAssignment.findMany.mockResolvedValue([{ driverId: 'drv1', vehicleId: 'v1', assignedAt: new Date('2026-10-01'), unassignedAt: new Date('2026-11-15') }]);
    prisma.payrollRun.findUnique.mockResolvedValue({ id: 'r1', companyId: 'c1', periodId: 'p1', status: 'APPROVED', reference: 'PR-1', currency: 'TZS' });
    const r = await lockRun('r1', 'u1');
    expect(prisma.fuelLossRecovery.create).toHaveBeenCalledWith({ data: expect.objectContaining({ caseId: 'f1', amount: '30000.00', balanceAfter: '0.00', source: 'PAYROLL', reference: 'PAYROLL:r1' }) });
    expect(prisma.fuelLossCase.update).toHaveBeenCalledWith({ where: { id: 'f1' }, data: { balance: '0.00', recoveredAmount: '50000.00', status: 'RECOVERED' } });
    const journal = prisma.payrollJournal.create.mock.calls[0][0].data;
    expect(journal.totalDebit).toBe(journal.totalCredit);
    const alloc = prisma.payrollCostAllocation.createMany.mock.calls[0][0].data;
    expect(alloc.map((a) => [a.vehicleId, a.days])).toEqual([['v1', 15], [null, 15]]);
    expect(alloc.reduce((s, a) => s + Number(a.amount), 0)).toBeCloseTo(1140000, 2);
    expect(r.finance).toMatchObject({ allocations: 2 });
  });

  it('reversing puts back fuel loss recovered and reopens the case', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({ id: 'r1', companyId: 'c1', status: 'LOCKED', reference: 'PR-1' });
    prisma.loanRepayment.findMany.mockResolvedValue([]);
    prisma.salaryAdvanceRecovery.findMany.mockResolvedValue([]);
    prisma.payrollRunEmployee.findMany.mockResolvedValue([]);
    prisma.fuelLossRecovery.findMany.mockResolvedValue([{ id: 'rec1', caseId: 'f1', amount: '30000.00' }]);
    prisma.fuelLossCase.findUnique.mockResolvedValue({ id: 'f1', balance: '0.00', recoveredAmount: '50000.00', status: 'RECOVERED' });
    await reverseRun('r1', 'u1', 'wrong');
    expect(prisma.fuelLossCase.update).toHaveBeenCalledWith({ where: { id: 'f1' }, data: { balance: '30000.00', recoveredAmount: '20000.00', status: 'RECOVERING' } });
    expect(prisma.fuelLossRecovery.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['rec1'] } } });
    expect(prisma.payrollCostAllocation.deleteMany).toHaveBeenCalledWith({ where: { payrollRunId: 'r1' } });
    expect(prisma.payrollRun.update).toHaveBeenCalledWith({ where: { id: 'r1' }, data: expect.objectContaining({ status: 'REVERSED', reversedById: 'u1' }) });
  });

  it('will not reverse once Finance has paid net pay or a statutory amount', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({ id: 'r1', companyId: 'c1', status: 'LOCKED' });
    prisma.payrollPaymentBatch.count.mockResolvedValue(1);
    await expect(reverseRun('r1', 'u1', 'x')).rejects.toThrow(/already paid/);
  });

  it('reads the kind of older deduction lines from their code', () => {
    expect(deductionKind({ code: 'LN-12345678' })).toBe('LOAN');
    expect(deductionKind({ code: 'ADV-1', name: 'Advance ADV-1' })).toBe('ADVANCE');
    expect(deductionKind({ code: 'HESLB' })).toBe('HESLB');
    expect(deductionKind({ code: 'PAYE' })).toBe(null);
  });
});
