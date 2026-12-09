import { describe, expect, it, vi } from 'vitest';

// A driver advance is a trip expense. Once the trip's mileage earning exists,
// that earning carries the cost and the advance is not counted again.
const db = vi.hoisted(() => ({
  earnings: [
    { id: 'm1', companyId: 'c1', tripId: 't1', driverId: 'd1', kind: 'ONGOING_MILEAGE', amount: 450000, currency: 'TZS', createdAt: new Date('2026-11-20'), status: 'APPROVED', source: 'TRIP_MILEAGE', advanceDeducted: 250000 },
  ],
  expenses: [
    { id: 'x1', companyId: 'c1', tripId: 't1', category: 'OTHER', categoryCode: 'DRIVER_ADVANCE', amount: 300000, currency: 'TZS', createdAt: new Date('2026-11-18'), status: 'FINANCE_APPROVED' },
    { id: 'x2', companyId: 'c1', tripId: 't2', category: 'OTHER', categoryCode: 'DRIVER_ADVANCE', amount: 100000, currency: 'TZS', createdAt: new Date('2026-11-18'), status: 'FINANCE_APPROVED' },
    { id: 'x3', companyId: 'c1', tripId: 't1', category: 'TOLL', categoryCode: 'TOLL_GATE', amount: 20000, currency: 'TZS', createdAt: new Date('2026-11-18'), status: 'PAID' },
  ],
}));
const empty = { findMany: vi.fn(async () => []) };
vi.mock('../src/config/prisma.js', () => ({
  default: {
    fuelTransaction: empty, fine: empty, workshopJob: empty, finExpense: empty, finSupplierBill: empty, fuelDepotMovement: empty, payrollCostAllocation: empty, setting: empty,
    expenseCategoryConfig: empty,
    trip: { findMany: vi.fn(async () => [{ id: 't1', vehicleId: 'v1', driverId: 'd1' }, { id: 't2', vehicleId: 'v2', driverId: 'd2' }]) },
    tripExpense: { findMany: vi.fn(async () => db.expenses) },
    fleetEarning: { findMany: vi.fn(async ({ where }) => (where.source ? db.earnings.filter((e) => where.tripId.in.includes(e.tripId) && e.source === where.source) : db.earnings)) },
  },
}));

const { loadCostLines } = await import('../src/services/finance/ledger.service.js');

describe('driver advances against mileage', () => {
  it('counts the mileage once, not the advance as well, and keeps advances on trips without mileage yet', async () => {
    const lines = await loadCostLines({ companyId: 'c1' }, { from: new Date('2026-11-01'), to: new Date('2026-11-30') });
    const ids = lines.map((l) => l.sourceId).sort();
    // TZS 250,000 of x1 was taken off the mileage, so only the other TZS 50,000 is still its own cost.
    expect(ids).toEqual(['m1', 'x1', 'x2', 'x3']);
    expect(lines.find((l) => l.sourceId === 'x1').amount).toBe(50000);
    expect(lines.find((l) => l.sourceId === 'm1')).toMatchObject({ group: 'DRIVER', amount: 450000 });
  });
});
