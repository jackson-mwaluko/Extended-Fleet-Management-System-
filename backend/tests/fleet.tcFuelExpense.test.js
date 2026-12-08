import { beforeEach, describe, expect, it, vi } from 'vitest';

// Transport Coordinators issue fuel and record trip expenses (weighbridge,
// tolls, border fees…) — on their own trucks only.
const db = vi.hoisted(() => ({
  trip: { findFirst: vi.fn(), findUnique: vi.fn(async () => ({ fuelAllocationLitres: null })) },
  tripExpense: { findFirst: vi.fn(async () => null), create: vi.fn(async ({ data }) => ({ id: 'e1', ...data })) },
  tripExpenseHistory: { create: vi.fn(async () => ({})) },
  fuelRequest: { findFirst: vi.fn() },
  fuelTransaction: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []), aggregate: vi.fn(async () => ({ _sum: { litres: 0 } })), create: vi.fn(async ({ data }) => ({ id: 'f1', ...data })) },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock('../src/utils/fleetAccess.js', async (orig) => ({ ...(await orig()), canAccessFleetCompany: vi.fn(async () => true) }));
vi.mock('../src/services/finance/expenseCategories.js', () => ({
  loadExpenseCategories: vi.fn(async () => [{ code: 'WEIGHBRIDGE', category: 'WEIGHBRIDGE', isActive: true }]),
  resolveCategory: vi.fn(() => ({ category: 'WEIGHBRIDGE', categoryCode: 'WEIGHBRIDGE' })),
}));
const myTrucks = vi.hoisted(() => ({ ids: ['v-mine'] }));
vi.mock('../src/services/fleet/coordinatorTrucks.js', async (orig) => {
  const real = await orig();
  return {
    ...real,
    assertCoordinatorTruck: vi.fn(async (user, vehicleId, message) => {
      if (!real.isCoordinator(user)) return;
      if (!myTrucks.ids.includes(vehicleId)) { const { default: ApiError } = await import('../src/utils/ApiError.js'); throw ApiError.forbidden(message); }
    }),
  };
});

const { FLEET_ROLE_BUNDLES } = await import('../src/config/fleetPermissions.js');
const { createExpense } = await import('../src/controllers/fleet/financeController.js');
const { createFuelTransaction } = await import('../src/controllers/fleet/fuelController.js');

const run = async (handler, body, role = 'TRANSPORT_COORDINATOR') => {
  let json; let error;
  const res = { status: () => res, json: (b) => { json = b; return res; } };
  await new Promise((resolve) => {
    handler({ body: { companyId: 'c1', ...body }, user: { id: 'u1', role }, ip: '::1' }, res, (e) => { error = e; resolve(); });
    setTimeout(resolve, 30);
  });
  return { json, error };
};

beforeEach(() => { vi.clearAllMocks(); });

describe('Transport Coordinators record fuel and trip expenses on their trucks', () => {
  it('has both permissions by default', () => {
    expect(FLEET_ROLE_BUNDLES.TRANSPORT_COORDINATOR).toEqual(expect.arrayContaining(['fleet.fuel.issue', 'fleet.expense.submit']));
  });

  it('records a weighbridge charge on a trip of their own truck', async () => {
    db.trip.findFirst.mockResolvedValue({ id: 't1', vehicleId: 'v-mine', driverId: 'd1', routeId: 'r1' });
    const { json, error } = await run(createExpense, { tripId: 't1', categoryCode: 'WEIGHBRIDGE', amount: 15000, submit: true });
    expect(error).toBeUndefined();
    expect(json.data).toMatchObject({ tripId: 't1', vehicleId: 'v-mine', status: 'SUBMITTED' });
  });

  it('refuses an expense on someone else\'s truck', async () => {
    db.trip.findFirst.mockResolvedValue({ id: 't2', vehicleId: 'v-other', driverId: 'd2', routeId: 'r1' });
    const { error } = await run(createExpense, { tripId: 't2', categoryCode: 'WEIGHBRIDGE', amount: 15000 });
    expect(error?.message).toBe('You can record expenses only on your own trucks');
    expect(db.tripExpense.create).not.toHaveBeenCalled();
  });

  it('issues fuel to their truck from the trip, and refuses another truck', async () => {
    db.trip.findFirst.mockResolvedValue({ vehicleId: 'v-mine' });
    const ok = await run(createFuelTransaction, { tripId: 't1', litres: 200, pricePerLitre: 3150, paymentMethod: 'CASH' });
    expect(ok.error).toBeUndefined();
    expect(db.fuelTransaction.create).toHaveBeenCalledWith({ data: expect.objectContaining({ vehicleId: 'v-mine', tripId: 't1' }) });
    db.trip.findFirst.mockResolvedValue({ vehicleId: 'v-other' });
    const refused = await run(createFuelTransaction, { tripId: 't9', litres: 200, pricePerLitre: 3150 });
    expect(refused.error?.message).toBe('You can issue fuel only to your own trucks');
  });

  it('leaves managers free to record on any truck', async () => {
    db.trip.findFirst.mockResolvedValue({ id: 't2', vehicleId: 'v-other', driverId: 'd2', routeId: 'r1' });
    const { error } = await run(createExpense, { tripId: 't2', categoryCode: 'WEIGHBRIDGE', amount: 15000 }, 'OPERATIONS_MANAGER');
    expect(error).toBeUndefined();
  });
});
