import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    complianceDocument: { findMany: vi.fn() },
    workshopJob: { findUnique: vi.fn(), update: vi.fn() },
    workshopPart: { findMany: vi.fn(), create: vi.fn() },
    inventoryItem: { findUnique: vi.fn(), update: vi.fn() },
    stockMovement: { create: vi.fn() },
    fleetEarning: { update: vi.fn(), updateMany: vi.fn() },
    $transaction: vi.fn(async (fn) => fn({
      $executeRaw: vi.fn(),
      setting: { findUnique: vi.fn(async () => null) },
      inventoryItem: { findUnique: vi.fn(async () => ({ id: 'i1', name: 'Brake pad', quantity: 10 })), update: vi.fn(), updateMany: vi.fn(async ({ where }) => ({ count: 10 >= where.quantity.gte ? 1 : 0 })) },
      stockMovement: { create: vi.fn() },
      workshopPart: { create: vi.fn(async ({ data }) => ({ id: 'p1', ...data })), findMany: vi.fn(async () => [{ totalCost: '150.00' }]) },
      workshopJob: { update: vi.fn(), findUnique: vi.fn(async () => ({ labourCost: '0' })) },
    })),
  },
}));

// Stores does the stock work for a part issued from stock.
vi.mock('../src/services/stores/stock.service.js', () => ({
  issueStock: vi.fn(),
  defaultWarehouse: vi.fn(async () => ({ id: 'wh-main' })),
  warehouseOf: vi.fn(async (_tx, _c, id) => ({ id })),
}));

import prisma from '../src/config/prisma.js';
import { expectedFuelLitres, fuelVariance } from '../src/services/fleet/fuel.service.js';
import { assertTransition, markPayablePaid } from '../src/services/fleet/payables.service.js';
import { docStatus, blockingExpiredDocs, parseAlertDays } from '../src/services/fleet/compliance.service.js';
import { issuePart } from '../src/services/fleet/workshop.service.js';
import * as stores from '../src/services/stores/stock.service.js';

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
  // Treasury was removed: an approved payable is marked paid in place (payables.service.js).
  it('only an approved payable can be marked paid', async () => {
    await expect(markPayablePaid({ model: 'fleetEarning', record: { id: 'e1', status: 'MANAGER_APPROVED' } }, actor)).rejects.toThrow(/Only an approved payable/);
    expect(prisma.fleetEarning.updateMany).not.toHaveBeenCalled();
  });
  it('marks an approved earning paid once; a second payment is refused', async () => {
    prisma.fleetEarning.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    const record = { id: 'e1', status: 'APPROVED', payrollExported: false };
    const proof = { reference: 'RCPT-77', evidenceKey: 'uploads/r.jpg', paymentMethod: 'CASH', paidOn: '2026-12-01' };
    expect(await markPayablePaid({ model: 'fleetEarning', record }, actor, proof)).toMatchObject({ paid: true, id: 'e1', reference: 'RCPT-77' });
    expect(prisma.fleetEarning.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'e1', status: { in: ['APPROVED', 'SENT_TO_TREASURY'] }, payrollExported: false }), data: expect.objectContaining({ status: 'PAID' }) }));
    await expect(markPayablePaid({ model: 'fleetEarning', record }, actor, proof)).rejects.toThrow(/already been paid/);
  });
  it('an earning being paid through payroll cannot also be paid here', async () => {
    await expect(markPayablePaid({ model: 'fleetEarning', record: { id: 'e1', status: 'APPROVED', payrollExported: true } }, actor)).rejects.toThrow(/through payroll/);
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
  // Blocking is decided by the company's requirements: an expired document only blocks a
  // trip when its requirement does (compliance.service.js evaluateTripCompliance).
  it('blockingExpiredDocs returns only expired documents whose requirement blocks trips', async () => {
    const expired = new Date(Date.now() - 5 * 864e5);
    const context = {
      companyId: 'c1', setting: null, drivers: new Map(), driverDocs: new Map(),
      requirements: [
        { ownerType: 'VEHICLE', typeCode: 'INSURANCE', kind: 'INSURANCE', isActive: true, required: true, blocksTrip: true, operationScopes: 'ALL' },
        { ownerType: 'VEHICLE', typeCode: 'FIRE_EXTINGUISHER', kind: 'FIRE_EXTINGUISHER', isActive: true, required: true, blocksTrip: false, operationScopes: 'ALL' },
      ],
      assetDocs: new Map([['VEHICLE:v1', [
        { id: 'cd1', typeCode: 'INSURANCE', kind: 'INSURANCE', expiryDate: expired, isCurrent: true, verificationStatus: 'VERIFIED' },
        { id: 'cd2', typeCode: 'FIRE_EXTINGUISHER', kind: 'FIRE_EXTINGUISHER', expiryDate: expired, isCurrent: true, verificationStatus: 'VERIFIED' },
      ]]]),
    };
    const docs = await blockingExpiredDocs({ companyId: 'c1', vehicleId: 'v1', operation: 'LOCAL', context });
    expect(docs.map((d) => d.documentId)).toEqual(['cd1']);
    expect(docs[0]).toMatchObject({ ownerType: 'VEHICLE', blocksTrip: true, status: 'NOT_DISPATCHABLE' });
  });
  it('returns nothing when neither driver nor vehicle supplied', async () => {
    const docs = await blockingExpiredDocs({});
    expect(docs).toEqual([]);
  });
});

describe('workshop parts → Stores', () => {
  it('a part from stock goes out of Stores at the average cost, tied to the job, truck and trip', async () => {
    prisma.workshopJob.findUnique.mockResolvedValue({ id: 'j1', companyId: 'c1', jobNumber: 'WJ-1', labourCost: '0', vehicleId: 'v1', sourceTripId: 't1' });
    stores.issueStock.mockResolvedValueOnce({ unitCost: 80, item: { name: 'Brake pad' } });
    const part = await issuePart('j1', { name: 'Brake pad', quantity: 2, unitCost: 75, issuedFromStock: true, inventoryItemId: 'i1' }, actor);
    expect(stores.issueStock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ companyId: 'c1', warehouseId: 'wh-main', itemId: 'i1', quantity: 2, jobId: 'j1', vehicleId: 'v1', tripId: 't1' }));
    expect(part.totalCost).toBe('160.00');
  });
  it('rejects issuing more than the store holds', async () => {
    prisma.workshopJob.findUnique.mockResolvedValue({ id: 'j1', companyId: 'c1', jobNumber: 'WJ-1', labourCost: '0' });
    stores.issueStock.mockRejectedValueOnce(new Error('Not enough Brake pad in stock: 1 pcs free to issue'));
    await expect(issuePart('j1', { name: 'Brake pad', quantity: 5, unitCost: 75, issuedFromStock: true, inventoryItemId: 'i1' }, actor)).rejects.toThrow(/Not enough Brake pad/);
  });
});
