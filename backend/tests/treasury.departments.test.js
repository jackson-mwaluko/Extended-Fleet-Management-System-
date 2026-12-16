import { describe, it, expect, vi, beforeEach } from 'vitest';
import { memoryPrisma } from './helpers/memoryPrisma.js';

const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../src/config/prisma.js', () => ({ get default() { return holder.db; } }));
const notes = vi.hoisted(() => []);
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async (n) => { notes.push(n); return n; }) }));
vi.mock('../src/utils/companyScope.js', () => ({
  canAccessCompany: vi.fn(async () => true),
  companyScopeWhere: vi.fn(async () => ({})),
  accessibleCompanyIds: vi.fn(async () => 'ALL'),
  resolveWriteCompanyId: vi.fn(async () => 'co1'),
}));
vi.mock('../src/services/finance/ledger.service.js', () => ({ converterFor: vi.fn(async () => ({ convert: (x) => x, currency: 'TZS' })) }));
vi.mock('../src/services/finance/guards.js', async (orig) => ({ ...(await orig()), assertPeriodOpen: vi.fn(async () => {}), assertPostingPeriodOpen: vi.fn(async () => {}) }));
// Cash movements land in the in-memory table, as the real one does.
vi.mock('../src/controllers/finance/cashController.js', () => ({
  recordCashMovement: vi.fn(async (_tx, m) => holder.db.finCashTransaction.create({ data: { companyId: m.companyId, accountId: m.accountId, direction: m.direction, amount: m.amount, currency: m.currency, txnDate: m.txnDate, description: m.description, reference: m.reference || null, sourceType: m.sourceType, sourceId: m.sourceId || null, transferGroup: m.transferGroup || null } })),
}));
const created = vi.hoisted(() => []);
vi.mock('../src/services/payments/paymentRequest.service.js', () => ({
  recordPayment: vi.fn(),
  createPaymentRequest: vi.fn(async (p) => { created.push(p); return { id: `pr-${created.length}`, number: `PR-2026-0000${created.length}` }; }),
}));
vi.mock('../src/controllers/finance/payablesController.js', () => ({ paySupplierBill: vi.fn() }));

const svc = await import('../src/services/treasury/treasury.service.js');
const recurring = await import('../src/services/treasury/recurring.service.js');
const pettyCash = await import('../src/services/treasury/pettyCash.service.js');
const { loadTreasuryPostings } = await import('../src/services/finance/journal.service.js');

const U = {
  officer: { id: 'u-off', role: 'TREASURY', actualRole: 'TREASURY', companyId: 'co1' },
  manager: { id: 'u-tm', role: 'TREASURY', actualRole: 'TREASURY_MANAGER', companyId: 'co1' },
  cfo: { id: 'u-cfo', role: 'GCFO', companyId: 'co1' },
};
const reqOf = (u) => ({ user: { ...u }, ip: '1.1.1.1', actingCompanyId: null });

beforeEach(() => {
  vi.clearAllMocks();
  notes.length = 0; created.length = 0;
  holder.db = memoryPrisma({
    relations: {
      paymentBatch: { items: ['paymentBatchItem', 'batchId'] }, paymentBatchItem: { batch: ['paymentBatch', 'batchId', 'one'] },
      employee: { bankAccounts: ['employeeBankAccount', 'employeeId'] },
    },
    defaults: { paymentBatchItem: { status: 'PENDING', paidAt: null }, finExpense: { paidAt: null }, treasuryRecurringPayment: { isActive: true, lastRaisedFor: null } },
  });
  const t = holder.db.tables;
  t.company = [{ id: 'co1', name: 'Test Co', deletedAt: null }];
  t.setting = [{ key: 'company.co1.module.treasury.enabled', value: 'true' }];
  t.user = [
    { id: 'u-off', role: 'TREASURY', isActive: true, companyId: 'co1', firstName: 'Olivia', lastName: 'Officer' },
    { id: 'u-tm', role: 'TREASURY_MANAGER', isActive: true, companyId: 'co1', firstName: 'Tom', lastName: 'Manager' },
    { id: 'u-cfo', role: 'GCFO', isActive: true, companyId: 'co1', firstName: 'Cara', lastName: 'CFO' },
    { id: 'u-asha', role: 'EMPLOYEE', isActive: true, companyId: 'co1', firstName: 'Asha', lastName: 'Juma' },
  ];
  t.finAccount = [
    { id: 'bank', companyId: 'co1', name: 'CRDB Main', kind: 'BANK', currency: 'TZS', isActive: true, openingBalance: 50000000 },
    { id: 'petty', companyId: 'co1', name: 'HQ petty cash', kind: 'CASH', currency: 'TZS', isActive: true, openingBalance: 0 },
  ];
  t.finCashTransaction = [{ id: 'c0', accountId: 'petty', direction: 'IN', amount: 150000 }];
  t.employee = [{ id: 'e1', firstName: 'Asha', lastName: 'Juma', userId: 'u-asha' }];
  t.employeeBankAccount = [{ id: 'eb1', employeeId: 'e1', bankName: 'NMB', accountNumber: '2011', accountName: 'Asha Juma' }];
  t.driverProfile = [{ id: 'd1', employeeId: 'e1' }];
  t.trip = [{ id: 't1', number: 'TRP-0042' }];
  t.payrollRun = [{ id: 'run1', reference: 'PR-DEC-2026', status: 'LOCKED', totalNet: 9000000, lockedAt: new Date('2026-12-25') }];
  t.payrollPaymentBatch = [{ id: 'npb1', companyId: 'co1', payrollRunId: 'run1', reference: 'NET-DEC-1', currency: 'TZS', totalAmount: 9000000, count: 40, status: 'GENERATED', bankName: 'CRDB' }];
  t.payrollPaymentInstruction = [];
  t.payrollLiability = [{ id: 'pl1', companyId: 'co1', payrollRunId: 'run1', type: 'PAYE', periodCode: '2026-12', payee: 'TRA', amount: 1200000, currency: 'TZS', status: 'PENDING', dueDate: new Date('2027-01-07') }];
  t.salaryAdvanceRequest = [{ id: 'sa1', companyId: 'co1', employeeId: 'e1', reference: 'ADV-0001', status: 'APPROVED', netDisbursed: 490000, outstanding: 500000, createdById: 'u-asha', decidedAt: new Date() }];
  t.employeeLoan = [{ id: 'ln1', companyId: 'co1', employeeId: 'e1', reference: 'LN-0001', status: 'APPROVED', principal: 1200000, processingFee: 20000, type: 'FLAT', interestRate: 12, numberOfInstallments: 12, startPeriod: '2027-01', createdById: 'u-asha' }];
  t.tripExpense = [
    { id: 'tx1', companyId: 'co1', tripId: 't1', driverId: 'd1', category: 'TOLL', amount: 30000, currency: 'TZS', status: 'APPROVED', workshopJobId: null, routeChargeId: null, createdById: 'u-asha', createdAt: new Date() },
    { id: 'tx2', companyId: 'co1', tripId: 't1', driverId: 'd1', category: 'OTHER', amount: 99, currency: 'TZS', status: 'SUBMITTED', workshopJobId: null, routeChargeId: null },
  ];
  t.fleetEarning = [
    { id: 'fe1', companyId: 'co1', tripId: 't1', driverId: 'd1', kind: 'MILEAGE_ALLOWANCE', amount: 80000, currency: 'TZS', status: 'APPROVED', payVia: 'TREASURY', payrollExported: false, createdAt: new Date() },
    { id: 'fe2', companyId: 'co1', tripId: 't1', driverId: 'd1', kind: 'MILEAGE_ALLOWANCE', amount: 70000, currency: 'TZS', status: 'APPROVED', payVia: 'PAYROLL', payrollExported: false, createdAt: new Date() },
  ];
  t.finExpense = [
    { id: 'fx1', companyId: 'co1', number: 'EXP-0007', description: 'Office electricity', payee: 'TANESCO', amount: 210000, currency: 'TZS', status: 'APPROVED', accountId: null, expenseDate: new Date('2026-12-10'), createdById: 'u-asha' },
    { id: 'fx2', companyId: 'co1', number: 'EXP-0008', description: 'Paid from petty cash', amount: 5000, currency: 'TZS', status: 'APPROVED', accountId: 'petty', expenseDate: new Date() },
  ];
  t.pettyCashFund = [{ id: 'pc1', companyId: 'co1', name: 'HQ petty cash', currency: 'TZS', floatAmount: 500000, lowBalanceThreshold: 200000, bankAccountId: 'petty', custodianId: 'u-asha', isActive: true }];
});

async function payThrough(lines, { method = 'BANK_TRANSFER', reference = 'FT1' } = {}) {
  const b = await svc.prepare(reqOf(U.officer), { lines, accountId: 'bank', method });
  await svc.submitForRelease(reqOf(U.officer), b.id);
  await svc.approveRelease(reqOf(U.manager), b.id);
  await svc.approveRelease(reqOf(U.cfo), b.id);
  return svc.confirmPaid(reqOf(U.officer), b.id, { reference, paidAt: '2026-12-16' });
}

describe('every department\'s payments wait in one queue', () => {
  it('holds payroll, statutory, advances, loans, trip claims, allowances, expenses and petty cash top-ups', async () => {
    const { rows } = await svc.queue(U.officer);
    const by = Object.fromEntries(rows.map((r) => [r.sourceType, r]));
    expect(Object.keys(by).sort()).toEqual(['DRIVER_EARNING', 'FINANCE_EXPENSE', 'PAYROLL_NET_PAY', 'PAYROLL_STATUTORY', 'PETTY_CASH_TOPUP', 'SALARY_ADVANCE', 'STAFF_LOAN', 'TRIP_EXPENSE']);
    expect(rows.filter((r) => r.sourceType === 'TRIP_EXPENSE')).toHaveLength(1); // the submitted one is not payable
    expect(rows.filter((r) => r.sourceType === 'DRIVER_EARNING').map((r) => r.outstanding)).toEqual([80000]); // the payroll one is not Treasury's
    expect(by.SALARY_ADVANCE).toMatchObject({ beneficiary: 'Asha Juma', bankName: 'NMB', accountNumber: '2011', outstanding: 490000 });
    expect(by.STAFF_LOAN.outstanding).toBe(1180000);
    expect(by.PETTY_CASH_TOPUP).toMatchObject({ outstanding: 350000, priority: 'URGENT', beneficiary: 'Asha Juma' });
    expect(by.PAYROLL_NET_PAY).toMatchObject({ outstanding: 9000000, requiresAccount: false });
  });

  it('pays an advance, a loan or a payroll item only in full', async () => {
    await expect(svc.prepare(reqOf(U.officer), { lines: [{ sourceType: 'SALARY_ADVANCE', sourceId: 'sa1', amount: 100000 }], accountId: 'bank' })).rejects.toThrow(/paid in one payment of TZS 490,000/);
  });

  it('requires the relevant delivery details for a statutory payment', async () => {
    const source = { sourceType: 'PAYROLL_STATUTORY', sourceId: 'pl1' };
    const prepare = (method, details) => svc.prepare(reqOf(U.officer), { method, accountId: 'bank', lines: [{ ...source, ...details }] });
    await expect(prepare('BANK_TRANSFER', {})).rejects.toThrow(/bank account number or the payment control number/);
    await expect(prepare('MOBILE_MONEY', { paymentControlNumber: 'CTRL-99' })).rejects.toThrow(/mobile money number/);
    await expect(prepare('CASH', {})).rejects.toThrow(/person receiving the cash/);

    const cash = await prepare('CASH', { cashRecipientName: 'Asha Juma', paymentControlNumber: 'CTRL-99', accountNumber: 'unused' });
    expect((await svc.detail(reqOf(U.officer), cash.id)).lines).toEqual([
      expect.objectContaining({ cashRecipientName: 'Asha Juma', paymentControlNumber: 'CTRL-99', accountNumber: null }),
    ]);
  });
});

describe('paying through each department\'s own rules', () => {
  it('a salary advance: disbursed, cash out, and posted to staff advances with the fee as income', async () => {
    const out = await payThrough([{ sourceType: 'SALARY_ADVANCE', sourceId: 'sa1' }]);
    expect(out.results[0]).toMatchObject({ ok: true });
    const t = holder.db.tables;
    expect(t.salaryAdvanceRequest[0].status).toBe('DISBURSED');
    expect(t.salaryAdvanceDisbursement[0]).toMatchObject({ requestId: 'sa1', amount: 490000, reference: 'FT1', bankAccountId: 'bank' });
    const cash = t.finCashTransaction.filter((c) => c.sourceType === 'TREASURY_PAYMENT');
    expect(cash).toEqual([expect.objectContaining({ accountId: 'bank', direction: 'OUT', amount: 490000 })]);
    const line = t.paymentBatchItem.find((i) => i.sourceId === 'sa1');
    expect(line.posting).toEqual([
      { key: 'STAFF_RECEIVABLE', side: 'D', amount: 500000 },
      { key: 'CASH:bank', side: 'C', amount: 490000 },
      { key: 'OTHER_INCOME', side: 'C', amount: 10000 },
    ]);
    expect(notes.some((n) => n.userId === 'u-asha' && n.title === 'Salary advance paid: ADV-0001')).toBe(true);
    // The ledger reads Treasury's entry once.
    const postings = await loadTreasuryPostings({ companyId: 'co1' }, { gte: new Date('2026-12-01'), lte: new Date('2026-12-31T23:59:59Z') }, holder.db);
    expect(postings).toEqual([expect.objectContaining({ id: line.id, legs: line.posting })]);
  });

  it('a staff loan: schedule made, loan active, receivable is everything payroll will recover', async () => {
    await payThrough([{ sourceType: 'STAFF_LOAN', sourceId: 'ln1' }]);
    const t = holder.db.tables;
    expect(t.employeeLoan[0].status).toBe('ACTIVE');
    expect(t.employeeLoanSchedule.length).toBe(12);
    const line = t.paymentBatchItem.find((i) => i.sourceId === 'ln1');
    const [receivable, cashLeg, income] = line.posting;
    expect(receivable.key).toBe('STAFF_RECEIVABLE');
    expect(receivable.amount).toBeCloseTo(Number(t.employeeLoan[0].outstanding));
    expect(cashLeg).toEqual({ key: 'CASH:bank', side: 'C', amount: 1180000 });
    expect(income.key).toBe('OTHER_INCOME');
    expect(receivable.amount).toBeCloseTo(cashLeg.amount + income.amount);
  });

  it('trip expenses and allowances clear the driver claims payable; an expense clears accounts payable', async () => {
    await payThrough([{ sourceType: 'TRIP_EXPENSE', sourceId: 'tx1' }, { sourceType: 'DRIVER_EARNING', sourceId: 'fe1' }, { sourceType: 'FINANCE_EXPENSE', sourceId: 'fx1', beneficiaryName: 'TANESCO', accountNumber: '0150' }]);
    const t = holder.db.tables;
    expect(t.tripExpense[0].status).toBe('PAID');
    expect(t.tripExpenseHistory[0]).toMatchObject({ action: 'PAY', toStatus: 'PAID' });
    expect(t.fleetEarning[0].status).toBe('PAID');
    expect(t.finExpense[0]).toMatchObject({ paymentReference: 'FT1', paidById: 'u-off' });
    const keys = (id) => t.paymentBatchItem.find((i) => i.sourceId === id).posting.map((l) => `${l.side}:${l.key}`);
    expect(keys('tx1')).toEqual(['D:FLEET_PAYABLE', 'C:CASH:bank']);
    expect(keys('fe1')).toEqual(['D:FLEET_PAYABLE', 'C:CASH:bank']);
    expect(keys('fx1')).toEqual(['D:AP', 'C:CASH:bank']);
    // Paid: gone from the queue.
    const { rows } = await svc.queue(U.officer);
    expect(rows.some((r) => ['tx1', 'fe1', 'fx1'].includes(r.sourceId))).toBe(false);
  });

  it('payroll net pay and statutory payments go through payroll\'s own payment (it posts them)', async () => {
    await payThrough([{ sourceType: 'PAYROLL_NET_PAY', sourceId: 'npb1' }, { sourceType: 'PAYROLL_STATUTORY', sourceId: 'pl1', paymentControlNumber: 'CTRL-99' }], { reference: 'BANK-99' });
    const t = holder.db.tables;
    expect(t.payrollPaymentBatch[0]).toMatchObject({ status: 'PAID', accountId: 'bank', paymentReference: 'BANK-99' });
    expect(t.payrollLiability[0]).toMatchObject({ status: 'PAID', accountId: 'bank' });
    expect(t.payrollRun[0].status).toBe('PAID');
    expect(t.finCashTransaction.map((c) => c.sourceType || '').filter((x) => x.startsWith('PAYROLL'))).toEqual(['PAYROLL_NET_PAY', 'PAYROLL_REMITTANCE']);
    expect(t.paymentBatchItem.every((i) => !i.posting)).toBe(true);
    expect(t.paymentBatchItem.find((i) => i.sourceId === 'pl1')).toMatchObject({ paymentControlNumber: 'CTRL-99', reference: 'BANK-99' });
  });

  it('a petty cash top-up is a transfer from the bank to the fund, back to its float', async () => {
    await payThrough([{ sourceType: 'PETTY_CASH_TOPUP', sourceId: 'pc1' }], { method: 'CASH' });
    const t = holder.db.tables;
    const transfer = t.finCashTransaction.filter((c) => c.sourceType === 'TRANSFER');
    expect(transfer.map((c) => [c.accountId, c.direction, c.amount])).toEqual([['bank', 'OUT', 350000], ['petty', 'IN', 350000]]);
    expect(new Set(transfer.map((c) => c.transferGroup)).size).toBe(1);
    expect(t.pettyCashTransaction[0]).toMatchObject({ type: 'REPLENISHMENT', amount: 350000 });
    const { rows } = await pettyCash.list(U.officer);
    expect(rows[0]).toMatchObject({ balance: 500000, topUp: 0, low: false });
  });
});

describe('recurring payments', () => {
  it('moves due dates on by the month, keeping month ends', () => {
    expect(recurring.advance(new Date('2026-01-31T00:00:00Z'), 'MONTHLY').toISOString().slice(0, 10)).toBe('2026-02-28');
    expect(recurring.advance(new Date('2026-11-30T00:00:00Z'), 'QUARTERLY').toISOString().slice(0, 10)).toBe('2027-02-28');
    expect(recurring.advance(new Date('2026-12-16T00:00:00Z'), 'WEEKLY').toISOString().slice(0, 10)).toBe('2026-12-23');
  });

  it('raises one ordinary payment request per due date, a few days before', async () => {
    holder.db.tables.finSupplierBill = [{
      id: 'rent-previous', companyId: 'co1', number: 'BILL-RENT-1', status: 'PAID', amount: 3500000, currency: 'TZS',
      supplierName: 'Mlimani Properties', dueDate: new Date('2026-11-20'),
    }];
    const config = { name: 'Office rent', category: 'GENERAL', frequency: 'MONTHLY', nextDueDate: '2026-12-20', leadDays: 7, amountSourceType: 'SUPPLIER_BILL', amountSourceId: 'rent-previous' };
    await expect(recurring.create(reqOf(U.officer), { ...config, amount: 1 })).rejects.toThrow(/come from the saved payment record/);
    const t = await recurring.create(reqOf(U.officer), config);
    expect(t).toMatchObject({ amount: 3500000, amountSourceNumber: 'BILL-RENT-1', currency: 'TZS' });
    await expect(recurring.update(reqOf(U.officer), t.id, { amount: 1 })).rejects.toThrow(/come from the saved payment record/);
    expect((await recurring.runRecurring(new Date('2026-12-10T08:00:00Z'))).raised).toBe(0); // too early
    const r1 = await recurring.runRecurring(new Date('2026-12-14T08:00:00Z'));
    expect(r1.raised).toBe(1);
    expect((await recurring.runRecurring(new Date('2026-12-15T08:00:00Z'))).raised).toBe(0); // not twice
    expect(created[0]).toMatchObject({ companyId: 'co1', category: 'GENERAL', amount: 3500000, payee: 'Mlimani Properties', source: expect.objectContaining({ type: 'RECURRING_PAYMENT', id: t.id }) });
    const row = holder.db.tables.treasuryRecurringPayment[0];
    expect(row.nextDueDate.toISOString().slice(0, 10)).toBe('2027-01-20');
    expect(row.lastRequestId).toBe('pr-1');
    await expect(recurring.create(reqOf({ id: 'x', role: 'FINANCE_OFFICER' }), { name: 'x', amount: 1, nextDueDate: '2026-12-20' })).rejects.toThrow(/Only Treasury or Finance management/);
  });
});

describe('petty cash alerts', () => {
  it('tells the custodian and Treasury when a fund is below its low level', async () => {
    expect((await pettyCash.runPettyCashAlerts()).low).toBe(1);
    expect(notes.filter((n) => n.title === 'Petty cash low: HQ petty cash').map((n) => n.userId).sort()).toEqual(['u-asha', 'u-off', 'u-tm']);
  });
});
