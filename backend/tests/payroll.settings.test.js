// Payroll controllers: duplicate runs, versioned statutory settings (no
// in-place edits once in effect, supersede, band checks, edit log), assigned
// deduction validation, company isolation and payslip access.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => {
  const fn = () => vi.fn();
  const db = {
    payrollPeriod: { findFirst: fn() },
    payrollRun: { findFirst: fn(), create: fn() },
    department: { findFirst: fn() },
    employee: { count: fn(), findUnique: fn(), findFirst: fn() },
    payrollStatutoryRule: { findUnique: fn(), update: fn(), create: fn() },
    payrollTaxRule: { findUnique: fn(), update: fn(), create: fn() },
    payrollTaxBand: { createMany: fn(), deleteMany: fn() },
    payrollConfiguration: { findUnique: fn(), upsert: fn() },
    employeePayrollProfile: { upsert: fn() },
    employeeDeductionAssignment: { create: fn() },
    payslip: { findUnique: fn() },
    activityLog: { create: fn() },
  };
  db.$transaction = vi.fn(async (cb) => cb(db));
  return { default: db };
});
vi.mock('../src/utils/payrollAccess.js', () => ({
  canAccessPayrollCompany: vi.fn(async (_u, companyId) => companyId === 'c1'),
  hasPayrollPermission: vi.fn(async () => false),
  payrollScopeWhere: vi.fn(async () => ({ companyId: { in: ['c1'] } })),
  payrollPermissionsForUser: vi.fn(async () => []),
}));
vi.mock('../src/services/payroll/payslipPdf.service.js', () => ({ renderPayslipPdf: vi.fn(async () => Buffer.from('%PDF')) }));

import prisma from '../src/config/prisma.js';
import { createRun } from '../src/controllers/payroll/runController.js';
import { statutoryRules, supersedeTaxRule, supersedeStatutoryRule, validateBands, upsertConfiguration, diff } from '../src/controllers/payroll/accessConfigController.js';
import { assignmentData, createAssignment } from '../src/controllers/payroll/deductionController.js';
import { upsertProfile, payslipPdf } from '../src/controllers/payroll/employeeController.js';

const user = { id: 'u1', role: 'HR_MANAGER' };
async function call(handler, req) {
  const res = { statusCode: 200, body: null, headers: {}, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, setHeader(k, v) { this.headers[k] = v; }, send(b) { this.body = b; return this; } };
  let error = null;
  await handler({ user, params: {}, query: {}, body: {}, actingCompanyId: 'c1', ...req }, res, (e) => { error = e; });
  return { res, error };
}
const BANDS = [
  { lowerBound: 0, upperBound: 270000, rate: 0, baseTax: 0 },
  { lowerBound: 270000, upperBound: 520000, rate: 8, baseTax: 0 },
  { lowerBound: 520000, upperBound: null, rate: 20, baseTax: 20000 },
];

beforeEach(() => {
  vi.clearAllMocks();
  prisma.payrollPeriod.findFirst.mockResolvedValue({ id: 'p1', periodCode: '2026-11', isClosed: false });
  prisma.payrollRun.create.mockImplementation(async ({ data }) => ({ id: 'r1', ...data }));
});

describe('createRun', () => {
  it('refuses a second run for the same period and scope', async () => {
    prisma.payrollRun.findFirst.mockResolvedValue({ reference: 'PR-2026-11-0001' });
    const { error } = await call(createRun, { body: { periodId: 'p1' } });
    expect(error?.statusCode).toBe(409);
    expect(prisma.payrollRun.create).not.toHaveBeenCalled();
  });

  it('allows a run for named employees of the company, checked per employee later', async () => {
    prisma.employee.count.mockResolvedValue(2);
    const { res, error } = await call(createRun, { body: { periodId: 'p1', employeeIds: ['e1', 'e2', 'e1'] } });
    expect(error).toBeNull();
    expect(res.statusCode).toBe(201);
    expect(prisma.payrollRun.create.mock.calls[0][0].data.employeeIds).toEqual(['e1', 'e2']);
    expect(prisma.payrollRun.findFirst).not.toHaveBeenCalled();
  });

  it('rejects employees from another company', async () => {
    prisma.employee.count.mockResolvedValue(1);
    const { error } = await call(createRun, { body: { periodId: 'p1', employeeIds: ['e1', 'x9'] } });
    expect(error?.statusCode).toBe(400);
  });

  it('rejects a closed period', async () => {
    prisma.payrollPeriod.findFirst.mockResolvedValue({ id: 'p1', periodCode: '2026-10', isClosed: true });
    const { error } = await call(createRun, { body: { periodId: 'p1' } });
    expect(error?.statusCode).toBe(400);
  });
});

describe('Statutory settings are versioned', () => {
  const inEffect = { id: 's1', companyId: 'c1', type: 'NSSF', variant: null, ruleName: 'NSSF', calculationBasis: 'GROSS', employeeRate: 10, employerRate: 10, effectiveFrom: new Date('2024-01-01'), effectiveTo: null, isActive: true };

  it('a rate already in effect cannot be edited in place', async () => {
    prisma.payrollStatutoryRule.findUnique.mockResolvedValue(inEffect);
    const { error } = await call(statutoryRules.update, { params: { id: 's1' }, body: { employeeRate: 12 } });
    expect(error?.statusCode).toBe(400);
    expect(error.message).toMatch(/supersede/i);
    expect(prisma.payrollStatutoryRule.update).not.toHaveBeenCalled();
  });

  it('the source reference of a rule in effect can still be corrected, and the change is logged', async () => {
    prisma.payrollStatutoryRule.findUnique.mockResolvedValue(inEffect);
    prisma.payrollStatutoryRule.update.mockImplementation(async ({ data }) => ({ ...inEffect, ...data }));
    const { error } = await call(statutoryRules.update, { params: { id: 's1' }, body: { sourceReference: 'SSRA circular 2024', employeeRate: 10 } });
    expect(error).toBeNull();
    const log = prisma.activityLog.create.mock.calls[0][0].data;
    expect(log.metadata.changes).toEqual({ sourceReference: { from: null, to: 'SSRA circular 2024' } });
  });

  it('the shared template cannot be edited from a company', async () => {
    prisma.payrollStatutoryRule.findUnique.mockResolvedValue({ ...inEffect, companyId: null });
    const { error } = await call(statutoryRules.update, { params: { id: 's1' }, body: { sourceReference: 'x' } });
    expect(error?.statusCode).toBe(400);
  });

  it('superseding a company rule closes it the day before and opens the new rate', async () => {
    prisma.payrollStatutoryRule.findUnique.mockResolvedValueOnce(inEffect).mockResolvedValueOnce({ id: 's2' });
    prisma.payrollStatutoryRule.create.mockResolvedValue({ id: 's2' });
    const { res, error } = await call(supersedeStatutoryRule, { params: { id: 's1' }, body: { effectiveFrom: '2027-01-01', employeeRate: 12 } });
    expect(error).toBeNull();
    expect(res.statusCode).toBe(201);
    expect(prisma.payrollStatutoryRule.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { effectiveTo: new Date('2026-12-31') } });
    const created = prisma.payrollStatutoryRule.create.mock.calls[0][0].data;
    expect(created).toMatchObject({ companyId: 'c1', employeeRate: 12, employerRate: 10, effectiveFrom: new Date('2027-01-01'), effectiveTo: null });
  });

  it('superseding the shared PAYE template makes a company version and leaves the template open', async () => {
    const template = { id: 't1', companyId: null, jurisdiction: 'TZ-MAINLAND', name: 'PAYE', effectiveFrom: new Date('2022-07-01'), effectiveTo: null, isActive: true, bands: BANDS };
    prisma.payrollTaxRule.findUnique.mockResolvedValueOnce(template).mockResolvedValueOnce({ id: 't2', bands: BANDS });
    prisma.payrollTaxRule.create.mockResolvedValue({ id: 't2' });
    const { error } = await call(supersedeTaxRule, { params: { id: 't1' }, body: { effectiveFrom: '2027-07-01' } });
    expect(error).toBeNull();
    expect(prisma.payrollTaxRule.update).not.toHaveBeenCalled();
    expect(prisma.payrollTaxRule.create.mock.calls[0][0].data.companyId).toBe('c1');
    expect(prisma.payrollTaxBand.createMany.mock.calls[0][0].data).toHaveLength(3);
  });

  it('a new version must start after the current one', async () => {
    prisma.payrollStatutoryRule.findUnique.mockResolvedValue(inEffect);
    const { error } = await call(supersedeStatutoryRule, { params: { id: 's1' }, body: { effectiveFrom: '2023-01-01' } });
    expect(error?.statusCode).toBe(400);
  });

  it('tax bands must start at 0 and run without gaps', () => {
    expect(validateBands(BANDS)).toBeNull();
    expect(validateBands([{ lowerBound: 1, upperBound: null, rate: 0 }])).toMatch(/start at 0/);
    expect(validateBands([{ lowerBound: 0, upperBound: 100, rate: 0 }, { lowerBound: 200, upperBound: null, rate: 8 }])).toMatch(/must start where/);
    expect(validateBands([{ lowerBound: 0, upperBound: null, rate: 0 }, { lowerBound: 100, upperBound: null, rate: 8 }])).toMatch(/only the last/);
    expect(validateBands([{ lowerBound: 0, upperBound: null, rate: 120 }])).toMatch(/between 0 and 100/);
  });

  it('configuration changes are logged field by field and a bad cap is refused', async () => {
    prisma.payrollConfiguration.findUnique.mockResolvedValue({ id: 'cfg', roundingMode: 'ROUND_2', sdlExempt: false });
    prisma.payrollConfiguration.upsert.mockResolvedValue({ id: 'cfg', roundingMode: 'ROUND_0', sdlExempt: false });
    const ok = await call(upsertConfiguration, { body: { roundingMode: 'ROUND_0', approvalMode: undefined, hack: 'x' } });
    expect(ok.error).toBeNull();
    expect(prisma.payrollConfiguration.upsert.mock.calls[0][0].update).not.toHaveProperty('hack');
    expect(prisma.activityLog.create.mock.calls[0][0].data.metadata.changes).toEqual({ roundingMode: { from: 'ROUND_2', to: 'ROUND_0' } });
    const bad = await call(upsertConfiguration, { body: { maxDeductionPercent: 150 } });
    expect(bad.error?.statusCode).toBe(400);
  });

  it('diff ignores unchanged fields and compares decimals by value', () => {
    expect(diff({ a: 1, b: 'x' }, { a: 1, b: 'y' }, ['a', 'b'])).toEqual({ b: { from: 'x', to: 'y' } });
  });
});

describe('Assigned deductions', () => {
  const ok = { code: 'union dues', name: 'Union dues', method: 'PERCENT_BASIC', percentage: 2, startPeriod: '2026-12' };
  it('normalises a valid assignment', () => {
    expect(assignmentData(ok)).toMatchObject({ code: 'UNION_DUES', method: 'PERCENT_BASIC', percentage: '2.0000', frequency: 'RECURRING', totalAmount: null });
  });
  it.each([
    [{ ...ok, method: 'BOGUS' }, /method/],
    [{ ...ok, code: 'PAYE' }, /statutory/],
    [{ ...ok, percentage: 0 }, /percentage/],
    [{ ...ok, method: 'FIXED', amount: 0 }, /amount/],
    [{ ...ok, frequency: 'INSTALMENT' }, /total/],
    [{ ...ok, startPeriod: '2026-13' }, /YYYY-MM/],
    [{ ...ok, endPeriod: '2026-01' }, /endPeriod/],
  ])('rejects %o', (body, msg) => {
    expect(() => assignmentData(body)).toThrow(msg);
  });
  it('cannot be assigned to an employee of another company', async () => {
    prisma.employee.findFirst.mockResolvedValue(null);
    const { error } = await call(createAssignment, { body: { ...ok, employeeId: 'x9' } });
    expect(error?.statusCode).toBe(400);
    expect(prisma.employeeDeductionAssignment.create).not.toHaveBeenCalled();
  });
});

describe('Company isolation and payslips', () => {
  it('a payroll profile cannot be written for an employee of another company', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'x9', companyId: 'c2' });
    const { error } = await call(upsertProfile, { body: { employeeId: 'x9', payeExempt: true } });
    expect(error?.statusCode).toBe(404);
    expect(prisma.employeePayrollProfile.upsert).not.toHaveBeenCalled();
  });

  it('profile writes keep only known fields and check residency values', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'e1', companyId: 'c1' });
    prisma.employeePayrollProfile.upsert.mockResolvedValue({ id: 'pp1' });
    await call(upsertProfile, { body: { employeeId: 'e1', taxResidency: 'NON_RESIDENT', companyId: 'c2', heslbBalance: 5000 } });
    const { update } = prisma.employeePayrollProfile.upsert.mock.calls[0][0];
    expect(update).toMatchObject({ taxResidency: 'NON_RESIDENT', heslbBalance: '5000.00' });
    expect(update).not.toHaveProperty('companyId');
    const bad = await call(upsertProfile, { body: { employeeId: 'e1', taxResidency: 'MARS' } });
    expect(bad.error?.statusCode).toBe(400);
  });

  it('the owner can download their payslip PDF; someone else without the view-all grant cannot', async () => {
    prisma.payslip.findUnique.mockResolvedValue({ id: 'ps1', number: 'PS-2026-11-0001', employeeId: 'e1', companyId: 'c1', data: {} });
    prisma.employee.findFirst.mockResolvedValue({ id: 'e1' });
    const own = await call(payslipPdf, { params: { payslipId: 'ps1' } });
    expect(own.error).toBeNull();
    expect(own.res.headers['Content-Type']).toBe('application/pdf');
    expect(own.res.headers['Cache-Control']).toBe('private, no-store');

    prisma.employee.findFirst.mockResolvedValue({ id: 'e7' });
    const other = await call(payslipPdf, { params: { payslipId: 'ps1' } });
    expect(other.error?.statusCode).toBe(404);
  });
});
