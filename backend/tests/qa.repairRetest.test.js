import { beforeEach, describe, expect, it, vi } from 'vitest';

// Repair retest findings (2026-12-14):
// 1. A fill with its own voucher on a later trip is not a "duplicate" of the last trip's fill.
// 2. An unknown SHEQ root-cause category is a 400, not a Prisma 500.
const db = vi.hoisted(() => ({
  fuelTransaction: { findFirst: vi.fn() },
  trip: { findFirst: vi.fn(async () => null) },
  fuelStation: { findFirst: vi.fn(async () => null), findUnique: vi.fn(async () => null) },
  setting: { findUnique: vi.fn(async () => null), findMany: vi.fn(async () => []) },
  serviceReport: { findUnique: vi.fn() },
  sheqInvestigation: { findFirst: vi.fn(async () => null) },
  rootCause: { create: vi.fn(async ({ data }) => ({ id: 'rc1', ...data })) },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async () => ({})) }));
vi.mock('../src/services/fleet/coordinatorTrucks.js', () => ({ isCoordinator: () => false, assertCoordinatorTruck: vi.fn() }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock('../src/utils/companyScope.js', () => ({ canAccessCompany: vi.fn(async () => true) }));

const { recordFuelIssue } = await import('../src/services/fuel/issue.service.js');
const { addRootCause, ROOT_CAUSE_CATEGORIES } = await import('../src/controllers/sheq/investigationController.js');

beforeEach(() => vi.clearAllMocks());

// Stop the issue right after the duplicate query and hand back its filter.
async function dupFilter(input) {
  db.fuelTransaction.findFirst.mockResolvedValueOnce({ id: 'existing' });
  await expect(recordFuelIssue({ companyId: 'c1', input, user: { id: 'u1', role: 'FINANCE_MANAGER' } })).rejects.toMatchObject({ statusCode: 409 });
  return db.fuelTransaction.findFirst.mock.calls[0][0].where;
}

describe('fuel duplicate control', () => {
  const base = { vehicleId: 'v1', tripId: 'trip-19', litres: 60, pricePerLitre: 2800 };

  it('judges a fill that carries a voucher by its voucher alone', async () => {
    const where = await dupFilter({ ...base, voucherNumber: 'FV-0102' });
    expect(where.OR).toEqual([{ voucherNumber: 'FV-0102' }]);
  });

  it('judges a fill with a receipt by its receipt alone', async () => {
    const where = await dupFilter({ ...base, receiptKey: 'RCPT-9' });
    expect(where.OR).toEqual([{ receiptKey: 'RCPT-9' }]);
  });

  it('matches an unidentified fill on truck, litres and time within the same trip', async () => {
    const where = await dupFilter(base);
    expect(where.OR).toHaveLength(1);
    expect(where.OR[0]).toMatchObject({ vehicleId: 'v1', tripId: 'trip-19', litres: 60 });
    expect(where.OR[0].filledAt.gte).toBeInstanceOf(Date);
  });
});

describe('SHEQ root-cause category', () => {
  const run = async (body) => {
    db.serviceReport.findUnique.mockResolvedValue({ id: 'r1', companyId: 'c1' });
    const res = { status: vi.fn(() => res), json: vi.fn() };
    const next = vi.fn();
    await addRootCause({ params: { id: 'r1' }, body, user: { id: 'u1' }, ip: '::1' }, res, next);
    return { res, err: next.mock.calls[0]?.[0] };
  };

  it('refuses an unknown category with a 400 and writes nothing', async () => {
    const { err } = await run({ category: 'ALIENS', description: 'x' });
    expect(err.statusCode).toBe(400);
    expect(err.message).toMatch(/Unknown root-cause category/);
    expect(db.rootCause.create).not.toHaveBeenCalled();
  });

  it('saves a supported category', async () => {
    const { res, err } = await run({ category: 'EQUIPMENT_FAILURE', description: 'Hose split', isPrimary: true });
    expect(err).toBeUndefined();
    expect(res.status).toHaveBeenCalledWith(201);
    expect(db.rootCause.create).toHaveBeenCalled();
  });

  it('lists every value of the schema enum', async () => {
    const fs = await import('fs');
    const schema = fs.readFileSync(new URL('../prisma/schema.prisma', import.meta.url), 'utf8');
    const block = schema.match(/enum RootCauseCategory \{([^}]*)\}/)[1];
    const values = block.split(/\s+/).filter(Boolean);
    expect([...ROOT_CAUSE_CATEGORIES].sort()).toEqual(values.sort());
  });
});
