import { describe, expect, it } from 'vitest';
import { fuelCostPer100, deliveredTrips, topClients, billingStatus, pctChange, ppChange } from '../src/services/cfoPeriod.service.js';

const d = (day) => new Date(2026, 10, day, 12);
const from = new Date(2026, 10, 1);
const to = new Date(2026, 10, 16);
const conv = (v, ccy) => (ccy === 'USD' ? v * 2500 : v);

describe('GCFO period figures', () => {
  it('works out fuel money per 100 km from odometer readings', () => {
    const fills = [
      { vehicleId: 'v1', odometer: 1000, totalAmount: 900000 },
      { vehicleId: 'v1', odometer: 2000, totalAmount: 300000 },
      { vehicleId: 'v2', odometer: 50, totalAmount: 1 },
    ];
    expect(fuelCostPer100(fills)).toBe(30000); // 300 000 over 1 000 km
    expect(fuelCostPer100([])).toBeNull();
  });

  const trips = [
    { id: 'a', status: 'COMPLETED', clientId: 'c1', currency: 'USD', actualRevenue: 1000, offloadedTonnes: 30, offloadedAt: d(3) },
    { id: 'b', status: 'DELIVERED', clientId: 'c2', currency: 'TZS', actualRevenue: null, offloadedTonnes: 28, actualArrival: d(5) },
    { id: 'c', status: 'CLOSED', clientId: 'c1', currency: 'TZS', actualRevenue: 500000, closedAt: d(6) },
    { id: 'd', status: 'IN_TRANSIT', clientId: 'c1', actualRevenue: 1, actualArrival: d(6) }, // not finished
    { id: 'e', status: 'COMPLETED', clientId: 'c3', actualRevenue: 9, offloadedAt: new Date(2026, 9, 1) }, // earlier
  ];
  const billings = [{ tripId: 'b', revenue: 4000000, currency: 'TZS', invoiceNumber: 'INV-9' }];

  it('takes a trip\'s revenue from its billing, else from the trip, in one currency', () => {
    const rows = deliveredTrips(trips, billings, from, to, conv);
    expect(rows.map((r) => [r.id, r.revenue, r.invoiced, r.priced])).toEqual([
      ['a', 2500000, false, true], ['b', 4000000, true, true], ['c', 500000, false, true],
    ]);
  });

  it('ranks clients by revenue and sums the rest', () => {
    const rows = deliveredTrips(trips, billings, from, to, conv);
    const top = topClients(rows, new Map([['c1', 'NMB Cement'], ['c2', 'Tanga Fertilizer']]), 1);
    expect(top.total).toBe(7000000);
    expect(top.rows).toEqual([
      { id: 'c2', name: 'Tanga Fertilizer', revenue: 4000000, trips: 1, share: 57.1 },
      { id: '__other__', name: 'Other clients', revenue: 3000000, trips: 2, share: 42.9 },
    ]);
  });

  it('splits delivered trips into invoiced, waiting for an invoice and unpriced', () => {
    const rows = [...deliveredTrips(trips, billings, from, to, conv), { id: 'x', revenue: null, priced: false, invoiced: false }];
    expect(billingStatus(rows)).toEqual({
      invoiced: { amount: 4000000, trips: 1 }, toInvoice: { amount: 3000000, trips: 2 }, unpriced: { trips: 1 },
    });
  });

  it('measures change in percent or points', () => {
    expect(pctChange(11.82, 11.06)).toBe(6.9);
    expect(pctChange(5, 0)).toBeNull();
    expect(ppChange(26.9, 24.3)).toBe(2.6);
  });
});
