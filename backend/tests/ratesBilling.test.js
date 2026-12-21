import { describe, expect, it } from 'vitest';
import { billableQuantity, computeRevenue } from '../src/services/fleet/cargoMoney.js';
import { basisWords, tripBillingTerms } from '../src/services/finance/ledger.service.js';
import { rateChanges, rateFields, rateSnapshot } from '../src/services/fleet/rateApproval.service.js';
import { accrualEntries, earnedAmounts } from '../src/services/finance/revenueAccrual.js';
import { provisionalReasons } from '../src/services/finance/tripFinance.service.js';
import { billingTripsTouched } from '../src/services/finance/billing.service.js';

const entry = (doc, date, memo, currency, legs) => legs.map((l) => ({ doc, date, memo, currency, key: l.key, debit: l.side === 'D' ? l.amount : 0, credit: l.side === 'C' ? l.amount : 0 }));

describe('charging a trip', () => {
  it('per trip, per km and per tonne, never below the minimum charge', () => {
    expect(Number(computeRevenue({ rate: 2500, rateBasis: 'PER_TRIP', quantity: 99 }))).toBe(2500);
    expect(Number(computeRevenue({ rate: 2, rateBasis: 'PER_KM', quantity: 1200 }))).toBe(2400);
    expect(Number(computeRevenue({ rate: 40, rateBasis: 'PER_TON', quantity: 20, minimum: 1000 }))).toBe(1000); // 800 < minimum
    expect(Number(computeRevenue({ rate: 40, rateBasis: 'PER_TON', quantity: 30, minimum: 1000 }))).toBe(1200);
    expect(() => computeRevenue({ rate: 2, rateBasis: 'PER_KM', quantity: null })).toThrow(/quantity/);
  });

  it('works out what the trip is billed on', () => {
    expect(billableQuantity({ rateBasis: 'PER_KM', distanceKm: 950 })).toBe(950);
    expect(billableQuantity({ rateBasis: 'PER_KM', distanceKm: null })).toBeNull();
    expect(billableQuantity({ rateBasis: 'PER_TRIP', tonnes: 30 })).toBe(1);
    expect(billableQuantity({ rateBasis: 'PER_CONTAINER', containerSize: 'LOOSE' })).toBe(1);
    expect(billableQuantity({ rateBasis: 'PER_CONTAINER', containerSize: 'FORTY_FT', billableQuantity: 2 })).toBe(2);
    expect(billableQuantity({ containerSize: 'LOOSE', tonnes: 31.5 })).toBe(31.5);
  });

  it('invoices say how the amount was reached', () => {
    const km = tripBillingTerms({ rate: 2, rateBasis: 'PER_KM', currency: 'usd', standardDistanceKm: 1200 });
    expect(km).toMatchObject({ amount: 2400, quantity: 1200, distanceKm: 1200, minimumApplied: false });
    expect(basisWords(km)).toBe('1200 km × USD 2/km');
    const min = tripBillingTerms({ rate: 40, rateBasis: 'PER_TON', currency: 'USD', offloadedTonnes: 20, rateMinimum: 1000 });
    expect(min).toMatchObject({ amount: 1000, minimum: 1000, minimumApplied: true });
    expect(basisWords(min)).toBe('20 t offloaded × USD 40/t, minimum charge USD 1000');
    expect(basisWords(tripBillingTerms({ rate: 3000, rateBasis: 'PER_TRIP', currency: 'USD' }))).toBe('per trip');
  });
});

describe('rate changes', () => {
  it('lists what changed between versions', () => {
    const before = rateSnapshot({ rate: '40', rateBasis: 'PER_TON', currency: 'USD', minimumCharge: null, effectiveFrom: '2026-01-01', priority: 0 });
    const after = rateSnapshot({ rate: '45', rateBasis: 'PER_TON', currency: 'USD', minimumCharge: '1000', effectiveFrom: '2026-01-01', priority: 0 });
    expect(rateChanges(before, after)).toEqual({ rate: [40, 45], minimumCharge: [null, 1000] });
  });

  it('refuses a rate that cannot price anything', () => {
    expect(() => rateFields({ rate: 0 })).toThrow(/above zero/);
    expect(() => rateFields({ rate: 10, rateBasis: 'PER_DAY' })).toThrow(/per tonne, per container, per trip or per km/);
    expect(() => rateFields({ rate: 10, minimumCharge: -5 })).toThrow(/minimum charge/);
    expect(() => rateFields({ effectiveFrom: '2026-05-01', effectiveTo: '2026-04-01' })).toThrow(/end before it starts/);
    expect(rateFields({ rate: '12.5', minimumCharge: '' })).toEqual({ rate: 12.5, minimumCharge: null });
  });
});

describe('revenue earned at delivery', () => {
  it('counts transport and detention, by currency', () => {
    const trip = { rate: 40, rateBasis: 'PER_TON', currency: 'USD', offloadedTonnes: 30 };
    expect(earnedAmounts(trip, { amountAfterDiscount: 300, currency: 'USD' })).toEqual([{ currency: 'USD', amount: 1500 }]);
    expect(earnedAmounts(trip, { amountAfterDiscount: 500000, currency: 'TZS' })).toEqual([{ currency: 'USD', amount: 1200 }, { currency: 'TZS', amount: 500000 }]);
    expect(earnedAmounts({ rate: null, currency: 'USD' })).toEqual([]);
  });

  it('accrues at delivery and moves to the invoice when it is issued, balanced both ways', () => {
    const lines = accrualEntries([
      { tripId: 't1', number: 'TR-1', date: '2026-12-01', kind: 'ACCRUE', currency: 'USD', amount: 1200 },
      { tripId: 't1', number: 'TR-1', date: '2026-12-10', kind: 'REVERSE', invoiceId: 'i1', invoiceNumber: 'INV-1', currency: 'USD', amount: 1200 },
      { tripId: 't1', number: 'TR-1', date: '2026-12-12', kind: 'REACCRUE', invoiceId: 'i1', invoiceNumber: 'INV-1', currency: 'USD', amount: 1200 },
    ], entry);
    const bal = (key) => lines.filter((l) => l.key === key).reduce((s, l) => s + l.debit - l.credit, 0);
    expect(bal('UNBILLED_REVENUE')).toBe(1200); // accrued, moved, back after the cancellation
    expect(bal('REVENUE')).toBe(-1200);
    expect(lines.reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);
    expect(new Set(lines.map((l) => l.doc)).size).toBe(3);
    expect(lines.find((l) => l.doc.startsWith('REVENUE_ACCRUAL_REVERSE')).memo).toMatch(/moved to invoice INV-1/);
  });
});

describe('profit is provisional until the trip is closed', () => {
  it('says why', () => {
    expect(provisionalReasons({ delivered: true, revenue: 1000, revenueSource: 'INVOICE', pendingCount: 0, unreconciledFuel: 0, reconciliation: { status: 'RECONCILED' } })).toEqual([]);
    expect(provisionalReasons({ delivered: true, revenue: 1000, revenueSource: 'RATE', pendingCount: 2, unreconciledFuel: 1, reconciliation: { status: 'PENDING' } })).toEqual([
      'Revenue is estimated: the trip is not invoiced yet', '2 costs still waiting for approval', '1 fuel fill not reconciled', 'Finance has not closed the trip',
    ]);
    expect(provisionalReasons({ delivered: false, revenue: 0, revenueSource: 'NONE', reconciliation: {} })[1]).toBe('No revenue: the trip has no rate');
    expect(provisionalReasons({ delivered: true, revenue: null, revenueSource: 'INVOICE', reconciliation: { status: 'RECONCILED' } })).toEqual(['Revenue cannot be shown in this currency: Finance has no exchange rate for it']);
  });
});

describe('automatic draft invoice follows the trip', () => {
  it('re-checks the draft on writes that change what the trip bills', () => {
    expect(billingTripsTouched({ model: 'Trip', action: 'update', args: { where: { id: 't1' }, data: { offloadedTonnes: 30 } } }, { id: 't1' })).toEqual(['t1']);
    expect(billingTripsTouched({ model: 'Trip', action: 'updateMany', args: { where: { id: 't2', status: 'IN_TRANSIT' }, data: { status: 'OFFLOADED' } } })).toEqual(['t2']);
    expect(billingTripsTouched({ model: 'Trip', action: 'update', args: { where: { id: 't1' }, data: { podStatus: 'UPLOADED' } } }, { id: 't1' })).toEqual(['t1']); // the draft waits for the POD
    expect(billingTripsTouched({ model: 'TripDetention', action: 'upsert', args: { where: { tripId: 't3' } } }, { tripId: 't3' })).toEqual(['t3']);
    expect(billingTripsTouched({ model: 'FuelTransaction', action: 'create', args: {} })).toEqual([]);
  });
});
