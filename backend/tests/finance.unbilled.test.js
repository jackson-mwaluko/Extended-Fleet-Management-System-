import { describe, expect, it, vi } from 'vitest';

const now = Date.now();
const ago = (d) => new Date(now - d * 864e5);
const db = vi.hoisted(() => ({ notices: [] }));
vi.mock('../src/config/prisma.js', () => ({
  default: {
    finInvoiceLine: { findMany: vi.fn(async () => [{ tripId: 'billed' }]) },
    trip: {
      findMany: vi.fn(async ({ where }) => [
        { id: 't1', clientId: 'c1', currency: 'USD', rate: 310, rateBasis: 'PER_TON', offloadedTonnes: 29.2, offloadedAt: ago(2) },
        { id: 't2', clientId: 'c1', currency: 'USD', rate: 300, rateBasis: 'PER_TON', offloadedTonnes: 30, offloadedAt: ago(10) },
        { id: 't3', clientId: 'c2', currency: 'TZS', rate: null, offloadedTonnes: 28, offloadedAt: ago(1) },
      ].filter((t) => !where.id?.notIn?.includes(t.id))),
      findUnique: vi.fn(async () => ({ id: 't1', companyId: 'cA', number: 'TR-1', shipmentNumber: '22343', vehicleId: 'v1', clientId: 'c1', rate: 310, rateBasis: 'PER_TON', currency: 'USD', offloadedTonnes: 29.2 })),
    },
    vehicle: { findUnique: vi.fn(async () => ({ registrationNumber: 'T146EQH' })), findMany: vi.fn(async () => []) },
    client: { findUnique: vi.fn(async () => ({ name: 'TEST' })), findMany: vi.fn(async () => [{ id: 'c1', name: 'TEST' }, { id: 'c2', name: 'Other Co' }]) },
    user: { findMany: vi.fn(async () => [{ id: 'fin1' }, { id: 'fin2' }]) },
  },
}));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async (n) => { db.notices.push(n); }) }));

const { unbilledSummary, notifyReadyToBill } = await import('../src/services/finance/billing.service.js');

describe('offloaded trucks not billed yet', () => {
  it('counts them, values the ones with a rate, and flags the oldest and those missing a rate', async () => {
    expect(await unbilledSummary({ companyId: 'cA' })).toMatchObject({ trucks: 3, customers: 2, missingRate: 1, oldestDays: 10, overAWeek: 1, value: { USD: 18052 } });
    const { rows } = await unbilledSummary({ companyId: 'cA' });
    expect(rows.map((r) => [r.tripId, r.daysWaiting, r.customer, r.amount])).toEqual([['t2', 10, 'TEST', 9000], ['t1', 2, 'TEST', 9052], ['t3', 1, 'Other Co', null]]);
  });

  it('tells Finance a truck is ready to bill, with the tonnes and the amount', async () => {
    expect(await notifyReadyToBill('t1')).toBe(2);
    expect(db.notices[0]).toMatchObject({
      userId: 'fin1', title: 'Ready to bill: T146EQH · 22343', message: 'TEST · 29.2 t offloaded · USD 9,052 to bill', link: '/finance/receivables?tab=ready',
    });
  });
});
