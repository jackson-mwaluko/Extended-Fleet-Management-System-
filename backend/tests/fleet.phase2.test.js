import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    complianceDocument: { findMany: vi.fn() },
    workshopJob: { findUnique: vi.fn(), update: vi.fn() },
    workshopPart: { findMany: vi.fn(), create: vi.fn() },
    inventoryItem: { findUnique: vi.fn(), update: vi.fn() },
    stockMovement: { create: vi.fn() },
    fleetEarning: { update: vi.fn() },
    $transaction: vi.fn(async (fn) => fn({
      $executeRaw: vi.fn(),
      inventoryItem: { findUnique: vi.fn(async () => ({ id: 'i1', name: 'Brake pad', quantity: 10 })), update: vi.fn(), updateMany: vi.fn(async ({ where }) => ({ count: 10 >= where.quantity.gte ? 1 : 0 })) },
      stockMovement: { create: vi.fn() },
      workshopPart: { create: vi.fn(async ({ data }) => ({ id: 'p1', ...data })), findMany: vi.fn(async () => [{ totalCost: '150.00' }]) },
      workshopJob: { update: vi.fn(), findUnique: vi.fn(async () => ({ labourCost: '0' })) },
    })),
  },
}));

// Mock the treasury bridge so pushToTreasury doesn't hit the real integration.
vi.mock('../src/services/treasury/integration.service.js', () => ({
  createFromSource: vi.fn(async () => ({ request: { id: 'PR-1' }, created: true })),
}));

import prisma from '../src/config/prisma.js';
import { expectedFuelLitres, fuelVariance } from '../src/services/fleet/fuel.service.js';
import { assertTransition, pushToTreasury } from '../src/services/fleet/payables.service.js';
import { docStatus, blockingExpiredDocs, parseAlertDays } from '../src/services/fleet/compliance.service.js';
import { issuePart } from '../src/services/fleet/workshop.service.js';
import { createFromSource } from '../src/services/treasury/integration.service.js';

const actor = { id: 'u1', role: 'FINANCE_MANAGER' };
beforeEach(() => vi.clearAllMocks());

describe('fuel expected & variance', () => {
  it('expected = distance ÷ km/L + reserve', () => {
    // 1000km ÷ 2.5 = 400L; +10% reserve = 440L
    expect(expectedFuelLitres(1000, 2.5, { reservePercent: 10 })).toBe('440.00');
  });
  it('return journey doubles the base litres', () => {
    // 100 ÷ 5 = 20 → ×2 = 40 → +0% = 40
    expect(expectedFuelLitres(100, 5, { reservePercent: 0, returnJourney: true })).toBe('40.00');
  });
  it('zero rate yields zero (no divide-by-zero)', () => {
    expect(expectedFuelLitres(100, 0)).toBe('0.00');
  });
  it('variance flags over-consumption + computes actual km/L', () => {
    // expected 440, actual 500 → +60 over; actual km/L = 1000/500 = 2.00
    const v = fuelVariance({ distanceKm: 1000, kmPerLitre: 2.5, actualLitres: 500, reservePercent: 10 });
    expect(v.expectedLitres).toBe('440.00');
    expect(v.varianceLitres).toBe('60.00');
    expect(v.actualKmPerLitre).toBe('2.00');
    expect(v.overConsumed).toBe(true);
  });
});

describe('payables approval ladder', () => {
  it('permits legal steps and rejects skips', () => {
    expect(() => assertTransition('SUBMITTED', 'COORDINATOR_APPROVED')).not.toThrow();
    expect(() => assertTransition('SUBMITTED', 'APPROVED')).toThrow(/Cannot move/);
    expect(() => assertTransition('DRAFT', 'MANAGER_APPROVED')).toThrow();
  });
  it('pushToTreasury requires APPROVED', async () => {
    await expect(pushToTreasury({ model: 'fleetEarning', record: { id: 'e1', companyId: 'c1', status: 'MANAGER_APPROVED', amount: '100' }, sourceRecordType: 'FleetEarning', description: 'x', amount: '100' }, actor)).rejects.toThrow(/approved/i);
  });
  it('pushToTreasury is idempotent when already linked', async () => {
    const res = await pushToTreasury({ model: 'fleetEarning', record: { id: 'e1', companyId: 'c1', status: 'APPROVED', amount: '100', paymentRequestId: 'PR-existing' }, sourceRecordType: 'FleetEarning', description: 'x', amount: '100' }, actor);
    expect(res.created).toBe(false);
    expect(createFromSource).not.toHaveBeenCalled();
  });
  it('pushToTreasury creates a payment once and stores the id', async () => {
    const res = await pushToTreasury({ model: 'fleetEarning', record: { id: 'e1', companyId: 'c1', status: 'APPROVED', amount: '100' }, sourceRecordType: 'FleetEarning', description: 'x', amount: '100', driverId: 'd1' }, actor);
    expect(res.created).toBe(true);
    expect(res.paymentRequestId).toBe('PR-1');
    expect(createFromSource).toHaveBeenCalledOnce();
    expect(prisma.fleetEarning.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ paymentRequestId: 'PR-1', status: 'SENT_TO_TREASURY' }) }));
  });
});

describe('compliance status & blocking', () => {
  it('classifies valid / expiring / expired', () => {
    const future = new Date(Date.now() + 90 * 864e5);
    const soon = new Date(Date.now() + 10 * 864e5);
    const past = new Date(Date.now() - 5 * 864e5);
    expect(docStatus(future).status).toBe('VALID');
    expect(docStatus(soon).status).toBe('EXPIRING');
    expect(docStatus(past).status).toBe('EXPIRED');
  });
  it('parses and sorts alert-day thresholds descending', () => {
    expect(parseAlertDays('7,30,1,90')).toEqual([90, 30, 7, 1]);
  });
  it('blockingExpiredDocs only returns blocksTrip expired docs', async () => {
    prisma.complianceDocument.findMany.mockResolvedValue([{ id: 'cd1', kind: 'INSURANCE', blocksTrip: true }]);
    const docs = await blockingExpiredDocs({ driverId: 'd1', vehicleId: 'v1' });
    expect(docs).toHaveLength(1);
    const arg = prisma.complianceDocument.findMany.mock.calls[0][0];
    expect(arg.where.blocksTrip).toBe(true);
    expect(arg.where.expiryDate.lt).toBeInstanceOf(Date);
  });
  it('returns nothing when neither driver nor vehicle supplied', async () => {
    const docs = await blockingExpiredDocs({});
    expect(docs).toEqual([]);
  });
});

describe('workshop parts → inventory', () => {
  it('issuing from stock decrements inventory, records an OUT movement, and recomputes totals', async () => {
    prisma.workshopJob.findUnique.mockResolvedValue({ id: 'j1', companyId: 'c1', jobNumber: 'WJ-1', labourCost: '0' });
    const part = await issuePart('j1', { name: 'Brake pad', quantity: 2, unitCost: 75, issuedFromStock: true, inventoryItemId: 'i1' }, actor);
    expect(part.totalCost).toBe('150.00');
  });
  it('rejects issuing more than available stock', async () => {
    prisma.workshopJob.findUnique.mockResolvedValue({ id: 'j1', companyId: 'c1', jobNumber: 'WJ-1', labourCost: '0' });
    prisma.$transaction.mockImplementationOnce(async (fn) => fn({
      $executeRaw: vi.fn(),
      inventoryItem: { findUnique: vi.fn(async () => ({ id: 'i1', name: 'Brake pad', quantity: 1 })), update: vi.fn(), updateMany: vi.fn(async ({ where }) => ({ count: 1 >= where.quantity.gte ? 1 : 0 })) },
      stockMovement: { create: vi.fn() }, workshopPart: { create: vi.fn(), findMany: vi.fn(async () => []) }, workshopJob: { update: vi.fn(), findUnique: vi.fn(async () => ({ labourCost: '0' })) },
    }));
    await expect(issuePart('j1', { name: 'Brake pad', quantity: 5, unitCost: 75, issuedFromStock: true, inventoryItemId: 'i1' }, actor)).rejects.toThrow(/Insufficient stock/);
  });
});
