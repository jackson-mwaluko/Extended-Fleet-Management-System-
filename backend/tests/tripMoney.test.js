import { describe, expect, it } from 'vitest';

// Trip Control phase 3: the trip's money settles — advances, mileage, payments, tank.
const J = await import('../src/services/finance/journal.service.js');
const { settlementOf } = await import('../src/services/fleet/advanceSettlement.service.js');
const { leftInTank, requirementsFor } = await import('../src/services/fleet/tripControl.service.js');
const { netPayable, paymentProof } = await import('../src/services/fleet/payables.service.js');

const window = { from: '2026-12-01', to: '2026-12-31T23:59:59Z' };
// Balance of one account over journal lines (debit - credit).
const bal = (lines, key) => Math.round(lines.filter((l) => l.key === key).reduce((s, l) => s + l.debit - l.credit, 0) * 100) / 100;

describe('the books: an advance is part of the mileage, not an extra cost', () => {
  // A driver gets 100,000 cash advance; the trip's mileage is 450,000; Finance pays the other 350,000.
  const docs = {
    tripExpenses: [
      { id: 'adv', categoryCode: 'DRIVER_ADVANCE', category: 'OTHER', group: 'OTHER', amount: 100000, currency: 'TZS', expenseDate: '2026-12-02' },
      { id: 'toll', categoryCode: 'TOLL_GATE', category: 'TOLL', group: 'ROAD', amount: 20000, currency: 'TZS', expenseDate: '2026-12-02' },
    ],
    earnings: [{ id: 'm1', kind: 'ONGOING_MILEAGE', amount: 450000, advanceDeducted: 100000, currency: 'TZS', createdAt: '2026-12-03' }],
    fleetPayments: [
      { id: 'adv', kind: 'EXPENSE', amount: 100000, currency: 'TZS', paidAt: '2026-12-02', paidAccountId: 'acc1', paymentReference: 'C-1' },
      { id: 'toll', kind: 'EXPENSE', amount: 20000, currency: 'TZS', paidAt: '2026-12-02', paidAccountId: null, paymentReference: 'T-9' },
      { id: 'm1', kind: 'EARNING', amount: 350000, currency: 'TZS', paidAt: '2026-12-03', paidAccountId: 'acc1', paymentReference: 'MP-5' },
    ],
  };
  const lines = J.buildJournal(docs, window);

  it('costs the trip the mileage once (not mileage + advance) and the toll', () => {
    expect(bal(lines, 'COST:DRIVER')).toBe(450000);
    expect(lines.filter((l) => l.key.startsWith('COST:')).reduce((s, l) => s + l.debit - l.credit, 0)).toBe(470000);
  });

  it('the advance is settled by the mileage, and what was paid clears what was owed', () => {
    expect(bal(lines, 'DRIVER_ADVANCES')).toBe(0);
    expect(bal(lines, 'FLEET_PAYABLE')).toBe(0);
    // Cash out: 100,000 advance + 350,000 balance from the account; the toll waits in suspense for its bank line.
    expect(bal(lines, 'CASH:acc1')).toBe(-450000);
    expect(bal(lines, 'SUSPENSE')).toBe(-20000);
    expect(J.unbalanced(lines)).toEqual([]);
  });

  it('an excess advance recovered from pay becomes a staff receivable', () => {
    const r = J.buildJournal({ advanceRecoveries: [{ id: 'r1', method: 'PAYROLL', amount: 50000, currency: 'TZS', recoveredAt: '2026-12-10' }] }, window);
    expect(bal(r, 'STAFF_RECEIVABLE')).toBe(50000);
    expect(bal(r, 'DRIVER_ADVANCES')).toBe(-50000);
    const cash = J.buildJournal({ advanceRecoveries: [{ id: 'r2', method: 'CASH_RETURNED', accountId: 'acc1', amount: 50000, currency: 'TZS', recoveredAt: '2026-12-10' }] }, window);
    expect(bal(cash, 'CASH:acc1')).toBe(50000);
  });

  it('driver trip advances sit with other receivables in the statements', () => {
    expect(J.MANUAL_ACCOUNTS.find((a) => a.key === 'DRIVER_ADVANCES')).toMatchObject({ type: 'ASSET', group: 'Other receivables' });
  });
});

describe('settling a trip\'s advances', () => {
  const trip = { status: 'COMPLETED', mileageAllowance: 300000, returnMileageAllowance: 200000 };
  const adv = (amount, status = 'PAID') => ({ amount, currency: 'TZS', status });

  it('advances covered by the mileage leave nothing owed', () => {
    const s = settlementOf({ trip, advances: [adv(400000)], earnings: [{ amount: 300000, advanceDeducted: 300000 }, { amount: 200000, advanceDeducted: 100000 }] });
    expect(s).toMatchObject({ advanced: 400000, settled: 400000, owedByDriver: 0 });
  });

  it('more advanced than the whole mileage: the driver owes the difference, less what was recovered', () => {
    const earnings = [{ amount: 300000, advanceDeducted: 300000 }, { amount: 200000, advanceDeducted: 200000 }];
    expect(settlementOf({ trip, advances: [adv(650000)], earnings }).owedByDriver).toBe(150000);
    expect(settlementOf({ trip, advances: [adv(650000)], earnings, recoveries: [{ amount: 50000, currency: 'TZS' }] }).owedByDriver).toBe(100000);
  });

  it('only approved advances count; an unfinished trip owes only what exceeds its whole mileage', () => {
    expect(settlementOf({ trip, advances: [adv(900000, 'SUBMITTED')] }).advanced).toBe(0);
    const running = { ...trip, status: 'IN_TRANSIT' };
    expect(settlementOf({ trip: running, advances: [adv(400000)] }).owedByDriver).toBe(0);
    expect(settlementOf({ trip: running, advances: [adv(600000)] }).owedByDriver).toBe(100000);
  });

  it('Trip Control asks Finance to recover it, and it blocks financial closure', () => {
    const t = { id: 't', status: 'COMPLETED', driverId: 'd', rate: 10, mileageAllowance: 300000, returnMileageAllowance: 200000, fuelAllocationLitres: 0, podStatus: 'UPLOADED', closedAt: new Date() };
    const f = {
      fills: [], truckFills: [], fuelRequests: [], prep: null, openingTank: 0, planned: [], invoiceLines: [], review: null, route: null,
      expenses: [{ categoryCode: 'DRIVER_ADVANCE', category: 'OTHER', status: 'PAID', amount: 650000, currency: 'TZS' }],
      earnings: [{ kind: 'ONGOING_MILEAGE', status: 'PAID', amount: 300000, advanceDeducted: 300000 }, { kind: 'RETURN_MILEAGE', status: 'PAID', amount: 200000, advanceDeducted: 200000 }],
      recoveries: [],
    };
    const reqs = requirementsFor(t, f);
    const r = reqs.find((x) => x.code === 'ADVANCE_RECOVERY');
    expect(r).toMatchObject({ department: 'FINANCE', status: 'OVERDUE', amount: 150000, open: true });
    // The advance is not counted as a trip expense as well.
    expect(reqs.find((x) => x.code === 'EXPENSE_PAYMENT')).toBeUndefined();
  });
});

describe('paying outside Treasury', () => {
  it('needs a reference and proof, and a real date', () => {
    expect(() => paymentProof({})).toThrow(/payment reference/);
    expect(() => paymentProof({ reference: 'R-1' })).toThrow(/proof of payment/);
    expect(() => paymentProof({ reference: 'R-1', evidenceKey: 'k', paidOn: '2999-01-01' })).toThrow(/not in the future/);
    expect(paymentProof({ reference: ' R-1 ', evidenceKey: 'k', paymentMethod: 'bank' })).toMatchObject({ reference: 'R-1', paymentMethod: 'BANK', accountId: null });
  });

  it('a driver earning pays its amount less the advance already given', () => {
    expect(netPayable({ amount: 450000, advanceDeducted: 100000 })).toBe(350000);
    expect(netPayable({ amount: 450000, advanceDeducted: 600000 })).toBe(0);
    expect(netPayable({ amount: 450000 })).toBe(450000);
  });
});

describe('tank carried over from the last trip', () => {
  it('is what the last trip should have left: start + issued - planned burn', () => {
    expect(leftInTank({ opening: 120, issued: 600, planned: 650 })).toBe(70);
    expect(leftInTank({ opening: 0, issued: 500, planned: 650 })).toBe(0);
    expect(leftInTank({ opening: 300, issued: 0, planned: 0 })).toBe(0); // no plan, no estimate
  });

  it('counts as the next trip\'s fuel source when it covers the plan', () => {
    const t = { id: 't', status: 'LOADED', driverId: null, rate: 10, fuelAllocationLitres: 60 };
    const f = { fills: [], truckFills: [], fuelRequests: [], prep: null, openingTank: 0, earnings: [], expenses: [], planned: [], invoiceLines: [], review: null, route: null, carriedTank: { litres: 80, fromTrip: 'TRIP-9' } };
    expect(requirementsFor(t, f).find((r) => r.code === 'FUEL_SOURCE')).toMatchObject({ status: 'COMPLETED', detail: expect.stringContaining('carried over from TRIP-9, estimated') });
  });
});
