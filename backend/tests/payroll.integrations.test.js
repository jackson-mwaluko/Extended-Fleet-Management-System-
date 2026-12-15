// Phase 4: payroll ↔ fleet (fuel loss, fines, driver days, trip allowances)
// and payroll → Finance (journal, statutory payables, net pay, truck cost).
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => {
  const fn = () => vi.fn();
  const db = {
    driverProfile: { findFirst: fn(), findMany: fn(), findUnique: fn() },
    fuelLossCase: { findMany: fn(), findFirst: fn(), findUnique: fn(), update: fn() },
    fuelLossRecovery: { create: fn(), findMany: fn(), deleteMany: fn() },
    fuelLossCaseEvent: { create: fn() },
    fleetEarning: { findMany: fn(), updateMany: fn() },
    trip: { findMany: fn() },
    vehicle: { findMany: fn() },
    driverTripPayrollInput: { findMany: fn(), create: fn(), update: fn() },
    payrollLiability: { findUnique: fn(), updateMany: fn(), update: fn(), count: fn() },
    payrollPaymentBatch: { findUnique: fn(), updateMany: fn(), update: fn(), aggregate: fn(), count: fn() },
    payrollPaymentInstruction: { updateMany: fn() },
    payrollRun: { findUnique: fn(), update: fn() },
    finPeriod: { findUnique: fn() },
    finAccount: { findUnique: fn() },
    finCashTransaction: { create: fn() },
    fine: { findUnique: fn() },
    employeeDeductionAssignment: { findFirst: fn(), create: fn() },
  };
  db.$transaction = vi.fn(async (cb) => cb(db));
  db.$queryRaw = vi.fn();
  return { default: db };
});
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));
vi.mock('../src/utils/payrollAccess.js', () => ({ canAccessPayrollCompany: vi.fn(async () => true), payrollScopeWhere: vi.fn(async () => ({ companyId: 'c1' })) }));

import prisma from '../src/config/prisma.js';
import { calculateEmployee } from '../src/services/payroll/calcEngine.js';
import { fuelLossDue } from '../src/services/payroll/run.service.js';
import { daysByVehicle, splitByDays, periodDayCount, rateTypeFor, importFleetEarnings, earningIdsOf } from '../src/services/payroll/fleetInputs.service.js';
import { payrollJournalLegs, dueDateFor, payLiability, payBatch } from '../src/services/payroll/finance.service.js';
import { buildJournal, unbalanced } from '../src/services/finance/journal.service.js';
import { recoverFine } from '../src/controllers/payroll/deductionController.js';
import { markPayablePaid } from '../src/services/fleet/payables.service.js';

const D = (v) => Number(v);
const call = async (handler, req) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  let err = null;
  await handler(req, res, (e) => { err = e; });
  return { res, err };
};

beforeEach(() => {
  vi.clearAllMocks();
  prisma.finPeriod.findUnique.mockResolvedValue(null);
});

describe('driver days per truck', () => {
  const start = new Date('2026-11-01T00:00:00Z');
  const end = new Date('2026-11-30T00:00:00Z');

  it('counts calendar days in the period', () => {
    expect(periodDayCount(start, end)).toBe(30);
  });

  it('splits the month across trucks, later assignment wins on overlap, rest is on no truck', () => {
    const parts = daysByVehicle([
      { vehicleId: 'T1', assignedAt: '2026-10-20T08:00:00Z', unassignedAt: '2026-11-10T17:00:00Z' },
      { vehicleId: 'T2', assignedAt: '2026-11-10T18:00:00Z', unassignedAt: '2026-11-25T09:00:00Z' },
    ], start, end);
    const by = Object.fromEntries(parts.map((p) => [p.vehicleId, p.days]));
    expect(by.T1).toBe(9); // 1–9; the 10th goes to T2 (assigned later that day)
    expect(by.T2).toBe(16); // 10–25
    expect(by.null).toBe(5); // 26–30
  });

  it('splits an amount by days and the parts add up exactly', () => {
    const parts = splitByDays(1000000, [{ vehicleId: 'T1', days: 9 }, { vehicleId: 'T2', days: 16 }, { vehicleId: null, days: 5 }]);
    expect(parts.map((p) => p.amount)).toEqual([300000, 533333.33, 166666.67]);
    expect(parts.reduce((s, p) => s + Math.round(p.amount * 100), 0)).toBe(100000000);
  });
});

describe('payroll journal (pure)', () => {
  const lines = [{
    grossPay: '1000000.00', netPay: '700000.00',
    deductions: [
      { code: 'NSSF', amount: '100000.00', statutory: true },
      { code: 'PAYE', amount: '128000.00', statutory: true },
      { code: 'HESLB', amount: '22000.00', statutory: true, sourceType: 'HESLB' },
      { code: 'NHIF', amount: '10000.00', statutory: true },
      { code: 'LN-1', amount: '20000.00', sourceType: 'LOAN', sourceId: 'l1' },
      { code: 'FUEL_LOSS', amount: '20000.00', sourceType: 'FUEL_LOSS', sourceId: 'f1' },
    ],
    employerContributions: [{ code: 'NSSF_ER', amount: '100000.00' }, { code: 'SDL', amount: '35000.00' }, { code: 'WCF', amount: '5000.00' }, { code: 'NHIF_ER', amount: '10000.00' }],
  }];

  it('balances, and books each deduction and contribution to its payable', () => {
    const { legs, liabilities } = payrollJournalLegs(lines, 0);
    const sum = (side) => legs.reduce((s, l) => s + D(l[side]), 0);
    expect(sum('debit')).toBeCloseTo(sum('credit'), 2);
    const by = Object.fromEntries(legs.map((l) => [l.key, D(l.debit) || D(l.credit)]));
    expect(by).toMatchObject({ PAYROLL_EXPENSE: 1000000, PAYROLL_EMPLOYER: 150000, PAYE_PAYABLE: 128000, NSSF_PAYABLE: 200000, SDL_PAYABLE: 35000, WCF_PAYABLE: 5000, HESLB_PAYABLE: 22000, HEALTH_PAYABLE: 20000, STAFF_RECEIVABLE: 20000, STAFF_RECOVERIES: 20000, NET_PAY_PAYABLE: 700000 });
    expect(liabilities.map((l) => l.type)).toEqual(['PAYE', 'NSSF', 'SDL', 'WCF', 'HESLB', 'NHIF']);
  });

  it('fleet earnings paid through payroll clear the fleet payable instead of a second salary cost', () => {
    const { legs } = payrollJournalLegs(lines, 150000);
    const by = Object.fromEntries(legs.map((l) => [l.key, D(l.debit) || D(l.credit)]));
    expect(by.PAYROLL_EXPENSE).toBe(850000);
    expect(by.FLEET_PAYABLE).toBe(150000);
  });

  it('puts the statutory due date in the following month (0 = last day)', () => {
    expect(dueDateFor('2026-11-30', 7).toISOString().slice(0, 10)).toBe('2026-12-07');
    expect(dueDateFor('2026-11-30', 0).toISOString().slice(0, 10)).toBe('2026-12-31');
    expect(dueDateFor('2026-12-31', 0).toISOString().slice(0, 10)).toBe('2027-01-31');
    expect(dueDateFor('2027-01-31', 31).toISOString().slice(0, 10)).toBe('2027-02-28');
  });
});

describe('Finance journal export of payroll', () => {
  const journal = {
    payrollRunId: 'r1', reference: 'JV-PR-1', runReference: 'PR-1', currency: 'TZS', postingDate: new Date('2026-11-30'), reversedAt: null,
    lines: [
      { account: 'PAYROLL_EXPENSE', debit: '1000', credit: '0' },
      { account: 'PAYE_PAYABLE', debit: '0', credit: '100' },
      { account: 'NET_PAY_PAYABLE', debit: '0', credit: '900' },
    ],
  };

  it('posts the run, Finance paying it, and a reversal on its own date, all balanced', () => {
    const lines = buildJournal({
      payrollJournals: [{ ...journal, reversedAt: new Date('2026-12-05') }],
      payrollLiabilities: [{ id: 'l1', type: 'PAYE', amount: '100', currency: 'TZS', paidAt: new Date('2026-12-04'), accountId: 'a1', payee: 'TRA', periodCode: '2026-11' }],
      payrollBatches: [{ id: 'b1', reference: 'PB-1', totalAmount: '900', currency: 'TZS', paidAt: new Date('2026-12-03'), accountId: 'a1' }],
    });
    expect(unbalanced(lines)).toEqual([]);
    expect(new Set(lines.map((l) => l.doc))).toEqual(new Set(['PAYROLL:r1', 'PAYROLL_REVERSAL:r1', 'PAYROLL_REMIT:l1', 'PAYROLL_NETPAY:b1']));
    expect(lines.find((l) => l.doc === 'PAYROLL_REMIT:l1' && l.debit)).toMatchObject({ key: 'PAYE_PAYABLE', debit: 100 });
    expect(lines.find((l) => l.doc === 'PAYROLL_NETPAY:b1' && l.credit)).toMatchObject({ key: 'CASH:a1', credit: 900 });
    expect(lines.find((l) => l.doc === 'PAYROLL_REVERSAL:r1' && l.key === 'PAYROLL_EXPENSE')).toMatchObject({ credit: 1000 });
  });

  it('a window after the period posts only the reversal', () => {
    const lines = buildJournal({ payrollJournals: [{ ...journal, reversedAt: new Date('2026-12-05') }] }, { from: new Date('2026-12-01'), to: new Date('2026-12-31') });
    expect([...new Set(lines.map((l) => l.doc))]).toEqual(['PAYROLL_REVERSAL:r1']);
  });
});

describe('fuel loss recovery through payroll', () => {
  it('takes this month\'s instalment, less cash already recorded, never past the balance', async () => {
    prisma.driverProfile.findFirst.mockResolvedValue({ id: 'drv1' });
    prisma.fuelLossCase.findMany.mockResolvedValue([
      { id: 'f1', number: 'FLR-1', monthlyAmount: '50000', balance: '30000', recoveries: [] },
      { id: 'f2', number: 'FLR-2', monthlyAmount: '40000', balance: '200000', recoveries: [{ amount: '15000' }] },
      { id: 'f3', number: 'FLR-3', monthlyAmount: '40000', balance: '0.00', recoveries: [{ amount: '40000' }] },
    ]);
    const due = await fuelLossDue('c1', 'e1', '2026-11');
    expect(due).toEqual([
      { id: 'f1', code: 'FUEL_LOSS', name: 'Fuel loss FLR-1', sourceType: 'FUEL_LOSS', due: 30000 },
      { id: 'f2', code: 'FUEL_LOSS', name: 'Fuel loss FLR-2', sourceType: 'FUEL_LOSS', due: 25000 },
    ]);
    const where = prisma.fuelLossCase.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ companyId: 'c1', status: 'RECOVERING', startPeriod: { lte: '2026-11' } });
    expect(where.OR).toEqual([{ employeeId: 'e1' }, { driverId: 'drv1' }]);
  });

  it('the engine deducts it as a voluntary deduction tagged FUEL_LOSS, within net pay', () => {
    const r = calculateEmployee({ basicSalary: 100000, caseRecoveries: [{ id: 'f1', code: 'FUEL_LOSS', name: 'Fuel loss FLR-1', due: 150000 }] });
    const d = r.deductions.find((x) => x.code === 'FUEL_LOSS');
    expect(d).toMatchObject({ sourceType: 'FUEL_LOSS', sourceId: 'f1' });
    expect(D(d.amount)).toBe(100000);
    expect(D(r.totals.netPay)).toBe(0);
    expect(r.shortfalls[0]).toMatchObject({ code: 'FUEL_LOSS', sourceId: 'f1' });
  });
});

describe('fleet earnings into payroll trip inputs', () => {
  const period = { id: 'p1', periodCode: '2026-11', endDate: new Date('2026-11-30') };

  beforeEach(() => {
    prisma.fleetEarning.findMany.mockResolvedValue([
      { id: 'e1', driverId: 'd1', tripId: 't1', kind: 'ONGOING_MILEAGE', amount: '100000', distanceKm: '400', currency: 'TZS' },
      { id: 'e2', driverId: 'd1', tripId: 't1', kind: 'RETURN_MILEAGE', amount: '80000', distanceKm: '400', currency: 'TZS' },
      { id: 'e3', driverId: 'd1', tripId: 't1', kind: 'NIGHT_OUT', amount: '20000', currency: 'TZS' },
      { id: 'e4', driverId: 'd2', tripId: 't2', kind: 'ROUTE_ALLOWANCE', amount: '50000', currency: 'TZS' },
      { id: 'e5', driverId: 'd1', tripId: 't1', kind: 'SAFARI', amount: '10', currency: 'USD' },
    ]);
    prisma.driverProfile.findMany.mockResolvedValue([{ id: 'd1', employeeId: 'emp1' }, { id: 'd2', employeeId: null }]);
    prisma.trip.findMany.mockResolvedValue([{ id: 't1', number: 'TR-100', vehicleId: 'v1' }]);
    prisma.vehicle.findMany.mockResolvedValue([{ id: 'v1', registrationNumber: 'T 123 ABC' }]);
    prisma.fleetEarning.updateMany.mockImplementation(async ({ where }) => ({ count: where.id.in.length }));
    prisma.driverTripPayrollInput.findMany.mockResolvedValue([]);
  });

  it('groups by trip and rate type, flags the earnings exported and skips what payroll cannot pay', async () => {
    const r = await importFleetEarnings('c1', period, 'u1');
    expect(r).toMatchObject({ imported: 3, rows: 2 });
    expect(r.skipped.map((s) => s.earningId).sort()).toEqual(['e4', 'e5']);
    const created = prisma.driverTripPayrollInput.create.mock.calls.map((c) => c[0].data);
    const mileage = created.find((c) => c.rateType === 'MILEAGE');
    expect(mileage).toMatchObject({ employeeId: 'emp1', tripNumber: 'TR-100', grossAmount: '180000.00', approved: true, vehicle: 'T 123 ABC', period: '2026-11' });
    expect(earningIdsOf(mileage)).toEqual(['e1', 'e2']);
    const where = prisma.fleetEarning.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ payVia: 'PAYROLL', payrollExported: false, status: { in: ['FINANCE_APPROVED', 'APPROVED'] } });
  });

  it('a trip already paid in an earlier payroll gets a numbered row, not a clash', async () => {
    prisma.driverTripPayrollInput.findMany.mockResolvedValue([{ id: 'x', tripNumber: 'TR-100', rateType: 'MILEAGE', consumed: true, employeeId: 'emp1', sourceRecord: 'FLEET_EARNING:old' }]);
    await importFleetEarnings('c1', period, 'u1');
    const mileage = prisma.driverTripPayrollInput.create.mock.calls.map((c) => c[0].data).find((c) => c.rateType === 'MILEAGE');
    expect(mileage.tripNumber).toBe('TR-100#2');
  });

  it('refuses when another import claimed the earnings first', async () => {
    prisma.fleetEarning.updateMany.mockResolvedValue({ count: 0 });
    await expect(importFleetEarnings('c1', period, 'u1')).rejects.toThrow(/imported by someone else/);
  });

  it('maps earning kinds to rate types', () => {
    expect(rateTypeFor('RETURN_MILEAGE')).toBe('MILEAGE');
    expect(rateTypeFor('NIGHT_OUT')).toBe('NIGHT_OUT');
    expect(rateTypeFor('SAFE_DRIVING_BONUS')).toBe('ALLOWANCE');
  });

  it('Finance cannot also pay an earning that payroll is paying', async () => {
    await expect(markPayablePaid({ model: 'fleetEarning', record: { id: 'e1', status: 'APPROVED', payrollExported: true } }, { id: 'u1' })).rejects.toThrow(/through payroll/);
  });
});

describe('Finance pays payroll payables', () => {
  const user = { id: 'u1' };
  const ok = async () => true;

  beforeEach(() => {
    prisma.payrollRun.findUnique.mockResolvedValue({ id: 'r1', reference: 'PR-1', status: 'LOCKED', totalNet: '900' });
    prisma.finAccount.findUnique.mockResolvedValue({ id: 'a1', companyId: 'c1', isActive: true, currency: 'TZS', name: 'Main' });
    prisma.finCashTransaction.create.mockResolvedValue({ id: 'cash1' });
  });

  it('pays a statutory liability once, with a cash movement out of the account', async () => {
    prisma.payrollLiability.findUnique.mockResolvedValue({ id: 'l1', companyId: 'c1', payrollRunId: 'r1', type: 'PAYE', amount: '100', currency: 'TZS', status: 'PENDING', payee: 'TRA', periodCode: '2026-11' });
    prisma.payrollLiability.updateMany.mockResolvedValue({ count: 1 });
    prisma.payrollLiability.update.mockResolvedValue({ id: 'l1', cashTransactionId: 'cash1' });
    await payLiability('l1', { accountId: 'a1', paidAt: '2026-12-05' }, user, ok);
    expect(prisma.finCashTransaction.create).toHaveBeenCalledWith({ data: expect.objectContaining({ direction: 'OUT', amount: '100.00', sourceType: 'PAYROLL_REMITTANCE', sourceId: 'l1' }) });
    prisma.payrollLiability.findUnique.mockResolvedValue({ id: 'l1', companyId: 'c1', status: 'PAID' });
    await expect(payLiability('l1', { accountId: 'a1' }, user, ok)).rejects.toThrow(/Already paid/);
  });

  it('will not pay against a reversed payroll or without an account', async () => {
    prisma.payrollLiability.findUnique.mockResolvedValue({ id: 'l1', companyId: 'c1', payrollRunId: 'r1', status: 'PENDING', amount: '100' });
    await expect(payLiability('l1', {}, user, ok)).rejects.toThrow(/account/);
    prisma.payrollRun.findUnique.mockResolvedValue({ id: 'r1', status: 'REVERSED' });
    await expect(payLiability('l1', { accountId: 'a1' }, user, ok)).rejects.toThrow(/reversed/);
  });

  it('paying the last net pay batch marks the payroll paid', async () => {
    prisma.payrollPaymentBatch.findUnique.mockResolvedValue({ id: 'b1', companyId: 'c1', payrollRunId: 'r1', status: 'GENERATED', totalAmount: '900', currency: 'TZS', reference: 'PB-1' });
    prisma.payrollPaymentBatch.updateMany.mockResolvedValue({ count: 1 });
    prisma.payrollPaymentBatch.aggregate.mockResolvedValue({ _sum: { totalAmount: '900' } });
    prisma.payrollPaymentBatch.update.mockResolvedValue({ id: 'b1' });
    const r = await payBatch('b1', { accountId: 'a1' }, user, ok);
    expect(r.runPaid).toBe(true);
    expect(prisma.payrollRun.update).toHaveBeenCalledWith({ where: { id: 'r1' }, data: { status: 'PAID' } });
    expect(prisma.payrollPaymentInstruction.updateMany).toHaveBeenCalledWith({ where: { batchId: 'b1' }, data: { status: 'PAID' } });
  });

  it('refuses a payment dated in a closed financial period', async () => {
    prisma.payrollLiability.findUnique.mockResolvedValue({ id: 'l1', companyId: 'c1', payrollRunId: 'r1', status: 'PENDING', amount: '100' });
    prisma.finPeriod.findUnique.mockResolvedValue({ status: 'CLOSED' });
    await expect(payLiability('l1', { accountId: 'a1', paidAt: '2026-10-05' }, user, ok)).rejects.toThrow(/closed/);
  });
});

describe('recovering a driver fine (opt-in, per fine)', () => {
  const fine = { id: 'fn1', companyId: 'c1', driverId: 'd1', responsibleParty: 'DRIVER', status: 'CONFIRMED', approvalStatus: 'GM_APPROVED', amount: '90000', currency: 'TZS', category: 'SPEEDING', reference: 'TP-1' };
  const req = (body = {}) => ({ params: { fineId: 'fn1' }, body: { startPeriod: '2026-12', ...body }, user: { id: 'u1' } });

  beforeEach(() => {
    prisma.fine.findUnique.mockResolvedValue(fine);
    prisma.driverProfile.findUnique.mockResolvedValue({ employeeId: 'emp1' });
    prisma.employeeDeductionAssignment.findFirst.mockResolvedValue(null);
    prisma.employeeDeductionAssignment.create.mockImplementation(async ({ data }) => ({ id: 'a1', ...data }));
  });

  it('raises an instalment plan linked to the fine', async () => {
    const { res, err } = await call(recoverFine, req({ instalments: 3 }));
    expect(err).toBe(null);
    expect(res.statusCode).toBe(201);
    expect(prisma.employeeDeductionAssignment.create.mock.calls[0][0].data).toMatchObject({ employeeId: 'emp1', sourceType: 'FINE', sourceId: 'fn1', frequency: 'INSTALMENT', amount: '30000.00', totalAmount: '90000.00', startPeriod: '2026-12' });
  });

  it('refuses a company-responsible fine, a second plan, or an unlinked driver', async () => {
    prisma.fine.findUnique.mockResolvedValue({ ...fine, responsibleParty: 'COMPANY' });
    expect((await call(recoverFine, req())).err?.message).toMatch(/driver is responsible/);
    prisma.fine.findUnique.mockResolvedValue(fine);
    prisma.employeeDeductionAssignment.findFirst.mockResolvedValue({ id: 'old' });
    expect((await call(recoverFine, req())).err?.message).toMatch(/already exists/);
    prisma.employeeDeductionAssignment.findFirst.mockResolvedValue(null);
    prisma.driverProfile.findUnique.mockResolvedValue({ employeeId: null });
    expect((await call(recoverFine, req())).err?.message).toMatch(/not linked/);
  });
});
