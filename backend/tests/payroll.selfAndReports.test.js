// Phase 5: driver self-service from the in-app HR module, and period-level
// statutory returns / cost reports.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => {
  const fn = () => vi.fn();
  const db = {
    employee: { findFirst: fn() },
    payslip: { findMany: fn(), findFirst: fn() },
    payrollRun: { findMany: fn(), findUnique: fn() },
    payrollPeriod: { findMany: fn() },
    employeeSalaryStructure: { findFirst: fn() },
    payrollConfiguration: { findUnique: fn() },
    employeeLoan: { findMany: fn() },
    salaryAdvanceRequest: { findMany: fn(), update: fn() },
    leaveBalance: { findMany: fn() },
    leaveRequest: { findMany: fn() },
    leaveType: { findMany: fn() },
    employeeLoanType: { findMany: fn(), findUnique: fn() },
    payrollRunEmployee: { findMany: fn() },
  };
  db.$transaction = vi.fn(async (cb) => cb(db));
  return { default: db };
});
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));
vi.mock('../src/services/payroll/payslipPdf.service.js', () => ({ renderPayslipPdf: vi.fn(async () => Buffer.from('%PDF')) }));
vi.mock('../src/services/advance/advance.service.js', () => ({ createRequest: vi.fn(), submitRequest: vi.fn(), resolvePolicy: vi.fn(async () => null) }));
vi.mock('../src/services/advance/loan.service.js', () => ({ createLoan: vi.fn(), submitLoan: vi.fn() }));

import prisma from '../src/config/prisma.js';
import * as advances from '../src/services/advance/advance.service.js';
import * as loans from '../src/services/advance/loan.service.js';
import { myPayroll, downloadMyPayslip } from '../src/controllers/selfPayrollController.js';
import { createAdvanceRequest, createLoanRequest } from '../src/controllers/selfServiceController.js';
import { periodReport, byEmployee } from '../src/services/payroll/reports.service.js';

const call = async (handler, req) => {
  const res = {
    statusCode: 200, body: null, headers: {},
    status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; },
    setHeader(k, v) { this.headers[k] = v; }, send(b) { this.body = b; return this; },
  };
  let err = null;
  await handler(req, res, (e) => { err = e; });
  return { res, err };
};
const user = { id: 'u1', companyId: 'c1' };
const EMP = { id: 'e1', companyId: 'c1', employeeNo: 'E001', firstName: 'Test', lastName: 'Driver' };

beforeEach(() => {
  vi.clearAllMocks();
  for (const m of ['employeeLoanType', 'employeeLoan', 'salaryAdvanceRequest', 'leaveBalance', 'leaveRequest', 'leaveType', 'payslip', 'payrollRun', 'payrollPeriod']) prisma[m].findMany.mockResolvedValue([]);
  prisma.employeeSalaryStructure.findFirst.mockResolvedValue(null);
  prisma.payrollConfiguration.findUnique.mockResolvedValue({ baseCurrency: 'TZS' });
});

describe('GET /self/payroll', () => {
  it('returns null when the user has no employee record', async () => {
    prisma.employee.findFirst.mockResolvedValue(null);
    const { res } = await call(myPayroll, { user });
    expect(res.body).toEqual({ success: true, data: null });
  });

  it('hides payslips of reversed or cancelled runs', async () => {
    prisma.employee.findFirst.mockResolvedValue(EMP);
    prisma.payslip.findMany.mockResolvedValue([
      { id: 's1', number: 'PS-1', payrollRunId: 'r1', netPay: 900, data: { gross: 1000, deductions: [{ amount: 100 }] } },
      { id: 's2', number: 'PS-2', payrollRunId: 'r2', netPay: 800, data: { gross: 1000 } },
    ]);
    prisma.payrollRun.findMany.mockResolvedValue([{ id: 'r1', status: 'PAID', periodId: 'p1' }, { id: 'r2', status: 'REVERSED', periodId: 'p1' }]);
    prisma.payrollPeriod.findMany.mockResolvedValue([{ id: 'p1', name: 'Nov 2026', periodCode: '2026-11' }]);
    prisma.employeeLoan.findMany.mockResolvedValue([{ id: 'l1', reference: 'LN-1', principal: 500, installment: 100, outstanding: 300, status: 'ACTIVE', loanType: { name: 'Staff' } }]);
    const { res, err } = await call(myPayroll, { user });
    expect(err).toBeNull();
    const d = res.body.data;
    expect(d.employee).toMatchObject({ id: 'e1', name: 'Test Driver' });
    expect(d.payrollHistory.map((p) => p.id)).toEqual(['s1']);
    expect(d.payrollHistory[0]).toMatchObject({ netPay: 900, grossPay: 1000, totalDeductions: 100, period: { periodCode: '2026-11' } });
    expect(d.loans[0]).toMatchObject({ reference: 'LN-1', outstanding: 300, loanType: { name: 'Staff' } });
    expect(d.salary).toBeNull();
    expect(d.loanTypes).toEqual([]);
  });
});

describe('GET /self/payslips/:id/download', () => {
  it('only serves the caller\'s own payslip', async () => {
    prisma.employee.findFirst.mockResolvedValue(EMP);
    prisma.payslip.findFirst.mockResolvedValue(null);
    const { err } = await call(downloadMyPayslip, { user, params: { id: 'other' } });
    expect(err?.statusCode || err?.status).toBe(404);
    expect(prisma.payslip.findFirst).toHaveBeenCalledWith({ where: { id: 'other', employeeId: 'e1' } });
  });

  it('refuses a payslip from a reversed run', async () => {
    prisma.employee.findFirst.mockResolvedValue(EMP);
    prisma.payslip.findFirst.mockResolvedValue({ id: 's2', number: 'PS-2', payrollRunId: 'r2' });
    prisma.payrollRun.findUnique.mockResolvedValue({ status: 'REVERSED' });
    const { err } = await call(downloadMyPayslip, { user, params: { id: 's2' } });
    expect(err?.statusCode || err?.status).toBe(404);
  });

  it('sends the PDF of a live payslip', async () => {
    prisma.employee.findFirst.mockResolvedValue(EMP);
    prisma.payslip.findFirst.mockResolvedValue({ id: 's1', number: 'PS-1', payrollRunId: 'r1' });
    prisma.payrollRun.findUnique.mockResolvedValue({ status: 'PAID' });
    const { res, err } = await call(downloadMyPayslip, { user, params: { id: 's1' } });
    expect(err).toBeNull();
    expect(res.headers['Content-Type']).toBe('application/pdf');
    expect(String(res.body)).toBe('%PDF');
  });
});

describe('self advance and loan requests', () => {
  it('creates and submits an advance', async () => {
    prisma.employee.findFirst.mockResolvedValue(EMP);
    advances.createRequest.mockResolvedValue({ id: 'a1' });
    advances.submitRequest.mockResolvedValue({ id: 'a1', status: 'SUBMITTED' });
    const { res, err } = await call(createAdvanceRequest, { user, body: { amount: 50000, reason: 'School fees', numberOfInstallments: 2 } });
    expect(err).toBeNull();
    expect(res.statusCode).toBe(201);
    // 2 is not a choice: it becomes the next term on the list (3 months).
    expect(advances.createRequest).toHaveBeenCalledWith('c1', 'e1', expect.objectContaining({ amount: 50000, recoveryType: 'MULTIPLE', preferredPeriods: 3 }), 'u1');
  });

  it('recovers an advance at the next payroll, and never past the policy limit', async () => {
    prisma.employee.findFirst.mockResolvedValue(EMP);
    advances.createRequest.mockResolvedValue({ id: 'a1' });
    advances.submitRequest.mockResolvedValue({ id: 'a1' });
    await call(createAdvanceRequest, { user, body: { amount: 50000, reason: 'Fees', numberOfInstallments: 1 } });
    expect(advances.createRequest.mock.calls[0][2]).toMatchObject({ recoveryType: 'ONE_TIME', preferredPeriods: 1 });
    advances.resolvePolicy.mockResolvedValueOnce({ maxRecoveryPeriods: 6 });
    await call(createAdvanceRequest, { user, body: { amount: 50000, reason: 'Fees', numberOfInstallments: 24 } });
    expect(advances.createRequest.mock.calls[1][2]).toMatchObject({ preferredPeriods: 6 });
  });

  it('cancels the draft when the advance is not eligible', async () => {
    prisma.employee.findFirst.mockResolvedValue(EMP);
    advances.createRequest.mockResolvedValue({ id: 'a1' });
    advances.submitRequest.mockRejectedValue(Object.assign(new Error('Over the advance limit'), { status: 400 }));
    prisma.salaryAdvanceRequest.update.mockResolvedValue({});
    const { err } = await call(createAdvanceRequest, { user, body: { amount: 9e9, reason: 'x' } });
    expect(err?.message).toBe('Over the advance limit');
    expect(prisma.salaryAdvanceRequest.update).toHaveBeenCalledWith({ where: { id: 'a1' }, data: { status: 'CANCELLED' } });
  });

  it('rejects a request without an employee record', async () => {
    prisma.employee.findFirst.mockResolvedValue(null);
    const { err } = await call(createAdvanceRequest, { user, body: { amount: 1, reason: 'x' } });
    expect(err?.statusCode || err?.status).toBe(404);
    expect(advances.createRequest).not.toHaveBeenCalled();
  });

  it('creates and submits a loan with an external guarantor', async () => {
    prisma.employee.findFirst.mockResolvedValue(EMP);
    loans.createLoan.mockResolvedValue({ id: 'l1' });
    loans.submitLoan.mockResolvedValue({ id: 'l1', status: 'SUBMITTED' });
    const { res, err } = await call(createLoanRequest, { user, body: { amount: 200000, reason: 'Rent', numberOfInstallments: 4, guarantorName: 'Guarantor One' } });
    expect(err).toBeNull();
    expect(res.statusCode).toBe(201);
    expect(loans.createLoan.mock.calls[0][2]).toMatchObject({ principal: 200000, numberOfInstallments: 6, guarantors: [{ type: 'EXTERNAL', name: 'Guarantor One' }] });
    expect(loans.submitLoan).toHaveBeenCalledWith('l1');
  });

  it('lets a driver repay a loan over up to 5 years, within the loan type', async () => {
    prisma.employee.findFirst.mockResolvedValue(EMP);
    loans.createLoan.mockResolvedValue({ id: 'l1' });
    loans.submitLoan.mockResolvedValue({ id: 'l1' });
    await call(createLoanRequest, { user, body: { amount: 900000, reason: 'Plot', numberOfInstallments: 60 } });
    expect(loans.createLoan.mock.calls[0][2].numberOfInstallments).toBe(60);
    prisma.employeeLoanType.findUnique.mockResolvedValueOnce({ maxInstallments: 24, maxPrincipal: null });
    await call(createLoanRequest, { user, body: { amount: 900000, reason: 'Plot', numberOfInstallments: 36, loanTypeId: 't1' } });
    expect(loans.createLoan.mock.calls[1][2].numberOfInstallments).toBe(24);
  });

  it('refuses more than the loan type lends', async () => {
    prisma.employee.findFirst.mockResolvedValue(EMP);
    prisma.employeeLoanType.findUnique.mockResolvedValueOnce({ maxInstallments: null, maxPrincipal: 100000 });
    const { err } = await call(createLoanRequest, { user, body: { amount: 200000, reason: 'Rent', numberOfInstallments: 3, loanTypeId: 't1' } });
    expect(err?.statusCode || err?.status).toBe(400);
    expect(loans.createLoan).not.toHaveBeenCalled();
  });
});

describe('period reports', () => {
  const line = (empId, runId, v) => ({
    payrollRunId: runId, grossPay: v.gross, taxableIncome: v.gross, paye: v.paye || 0, nssfEmployee: v.nssf || 0, nssfEmployer: v.nssf || 0,
    sdl: v.sdl || 0, wcf: v.wcf || 0, heslb: v.heslb || 0, totalDeductions: 0, netPay: v.gross, employerCost: v.gross + 2 * (v.nssf || 0),
    employee: { id: empId, employeeNo: empId.toUpperCase(), firstName: 'Emp', lastName: empId, department: v.dept ? { name: v.dept } : null, payrollIdentity: { tin: 'TIN-' + empId }, payrollProfile: null },
  });

  it('sums an employee paid in two runs of the month into one row', () => {
    const rows = byEmployee([line('e1', 'r1', { gross: 100, paye: 10 }), line('e1', 'r2', { gross: 50, paye: 5 }), line('e2', 'r1', { gross: 70 })]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ employeeNo: 'E1', grossPay: 150, paye: 15, tin: 'TIN-e1', department: 'Unassigned' });
  });

  it('counts only final runs of the period', async () => {
    prisma.payrollPeriod.findMany.mockResolvedValue([{ id: 'p1' }]);
    prisma.payrollRun.findMany.mockResolvedValue([{ id: 'r1', reference: 'PR-1' }]);
    prisma.payrollRunEmployee.findMany.mockResolvedValue([line('e1', 'r1', { gross: 1000, paye: 80 }), line('e2', 'r1', { gross: 300 })]);
    const out = await periodReport('paye', 'c1', '2026-11');
    const where = prisma.payrollRun.findMany.mock.calls[0][0].where;
    expect(where.status.in).toContain('LOCKED');
    expect(where.status.in).not.toContain('REVERSED');
    expect(where.status.in).not.toContain('DRAFT');
    expect(out.runs).toEqual(['PR-1']);
    expect(out.rows.at(-1)).toMatchObject({ name: 'TOTAL', grossPay: 1300, paye: 80 });
  });

  it('NSSF return lists contributors with employee + employer totals', async () => {
    prisma.payrollPeriod.findMany.mockResolvedValue([{ id: 'p1' }]);
    prisma.payrollRun.findMany.mockResolvedValue([{ id: 'r1', reference: 'PR-1' }]);
    prisma.payrollRunEmployee.findMany.mockResolvedValue([line('e1', 'r1', { gross: 1000, nssf: 100 }), line('e2', 'r1', { gross: 300 })]);
    const out = await periodReport('nssf', 'c1', '2026-11');
    expect(out.rows).toHaveLength(2);
    expect(out.rows[0]).toMatchObject({ nssfEmployee: 100, nssfEmployer: 100, nssfTotal: 200 });
  });

  it('groups cost by department', async () => {
    prisma.payrollPeriod.findMany.mockResolvedValue([{ id: 'p1' }]);
    prisma.payrollRun.findMany.mockResolvedValue([{ id: 'r1', reference: 'PR-1' }]);
    prisma.payrollRunEmployee.findMany.mockResolvedValue([line('e1', 'r1', { gross: 1000, dept: 'Ops', sdl: 35 }), line('e2', 'r1', { gross: 500, dept: 'Ops' }), line('e3', 'r1', { gross: 200, dept: 'Admin' })]);
    const out = await periodReport('departmentCost', 'c1', '2026-11');
    expect(out.rows[0]).toMatchObject({ department: 'Ops', headcount: 2, grossPay: 1500, employerContributions: 35 });
    expect(out.rows.at(-1)).toMatchObject({ department: 'TOTAL', headcount: 3, grossPay: 1700 });
  });

  it('returns empty rows when the month has no final run', async () => {
    prisma.payrollPeriod.findMany.mockResolvedValue([]);
    const out = await periodReport('sdl', 'c1', '2026-10');
    expect(out.rows).toEqual([]);
    expect(prisma.payrollRunEmployee.findMany).not.toHaveBeenCalled();
  });

  it('rejects an unknown kind', async () => {
    expect(await periodReport('bogus', 'c1', '2026-11')).toBeNull();
  });
});
