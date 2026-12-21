import { beforeEach, describe, expect, it, vi } from 'vitest';

// Trip Control Phase 2: the gates, exceptions and the financial lock.
const db = vi.hoisted(() => ({ trips: {}, exceptions: [], reviews: [], rows: [], evaluated: null }));
vi.mock('../src/config/prisma.js', () => ({
  default: {
    trip: {
      findUnique: vi.fn(async ({ where }) => db.trips[where.id] || null),
      findMany: vi.fn(async ({ where }) => Object.values(db.trips).filter((t) => where.id.in.includes(t.id))),
    },
    tripControlException: {
      findMany: vi.fn(async ({ where }) => db.exceptions.filter((e) => e.tripId === where.tripId && e.gate === where.gate && e.status === where.status)),
      findFirst: vi.fn(async ({ where }) => db.exceptions.find((e) => e.tripId === where.tripId && e.code === where.code && e.status === where.status) || null),
      findUnique: vi.fn(async ({ where }) => db.exceptions.find((e) => e.id === where.id) || null),
      create: vi.fn(async ({ data }) => { const row = { id: `x${db.exceptions.length + 1}`, status: 'PENDING', ...data }; db.exceptions.push(row); return row; }),
      update: vi.fn(async ({ where, data }) => Object.assign(db.exceptions.find((e) => e.id === where.id), data)),
    },
    tripFinancialReview: { findMany: vi.fn(async ({ where }) => db.reviews.filter((r) => where.tripId.in.includes(r.tripId) && r.status === where.status)) },
    fuelTransaction: { findMany: vi.fn(async () => db.rows) },
    tripExpense: { findMany: vi.fn(async () => db.rows) },
  },
}));
vi.mock('../src/services/operationalFlow.service.js', () => ({ createActionRequest: vi.fn() }));
// The engine's verdict is set per test: which requirements are open.
vi.mock('../src/services/fleet/tripControl.service.js', async (orig) => {
  const real = await orig();
  return { ...real, evaluateTrips: vi.fn(async ([trip]) => [{ trip, requirements: db.evaluated(trip), summary: {} }]) };
});
const safety = vi.hoisted(() => ({ fail: null }));
vi.mock('../src/services/fleet/tripStart.service.js', () => ({
  assertDepartureSafety: vi.fn(async () => { if (safety.fail) throw new Error(safety.fail); }),
}));

const gate = await import('../src/services/fleet/tripControlGate.service.js');
const { withGates, requirementsFor } = await vi.importActual('../src/services/fleet/tripControl.service.js');

const now = new Date('2026-12-21T10:00:00Z');
const open = (code, extra = {}) => ({ code, label: code, department: 'FLEET', status: 'MISSING_INFORMATION', severity: 'HIGH', detail: `${code} missing.`, open: true, ...extra });
const done = (code) => ({ code, label: code, department: 'FLEET', status: 'COMPLETED', severity: 'INFO', open: false });
const tc = { id: 'u-tc', role: 'TRANSPORT_COORDINATOR' };
const fm = { id: 'u-fm', role: 'FINANCE_MANAGER' };
const om = { id: 'u-om', role: 'OPERATIONS_MANAGER' };

beforeEach(() => {
  db.trips = { t1: { id: 't1', number: 'TRIP-1', companyId: 'c1', status: 'LOADED', driverId: 'd1' } };
  db.exceptions = []; db.reviews = []; db.rows = []; safety.fail = null;
  db.evaluated = () => [open('RATE'), open('FUEL_SOURCE'), done('EXPENSE_PLAN'), done('MILEAGE_OUT'), open('POD')];
});

describe('the departure gate', () => {
  it('blocks a loaded trip with every missing item listed at once, and who must act', async () => {
    const err = await gate.assertGate('t1', 'DEPARTURE', now).catch((e) => e);
    expect(err.code).toBe('TRIP_CONTROL_BLOCKED');
    expect(err.details.blockers.map((b) => b.code)).toEqual(['RATE', 'FUEL_SOURCE']);
    expect(err.message).toMatch(/Journey blocked for TRIP-1 — 2 things are missing/);
  });

  it('passes once nothing at the gate is open (later items such as POD do not count)', async () => {
    db.evaluated = () => [done('RATE'), done('FUEL_SOURCE'), done('EXPENSE_PLAN'), done('MILEAGE_OUT'), open('POD')];
    await expect(gate.assertGate('t1', 'DEPARTURE', now)).resolves.toBeTruthy();
  });

  it('judges a trip jumping from before loading as if it were loaded', async () => {
    db.trips.t1.status = 'ALLOCATED';
    const seen = [];
    db.evaluated = (trip) => { seen.push(trip.status); return [open('RATE')]; };
    await gate.assertGate('t1', 'DEPARTURE', now).catch(() => null);
    expect(seen).toEqual(['LOADED']);
  });

  it('an approved, unexpired exception lifts the gate for its requirement only', async () => {
    db.exceptions.push({ id: 'x1', tripId: 't1', gate: 'DEPARTURE', code: 'RATE', status: 'APPROVED', expiresAt: null });
    const err = await gate.assertGate('t1', 'DEPARTURE', now).catch((e) => e);
    expect(err.details.blockers.map((b) => b.code)).toEqual(['FUEL_SOURCE']);
  });
});

describe('the hook covers every path that moves a trip past departure', () => {
  const write = (data, action = 'updateMany', where = { id: 't1', status: 'LOADED' }) => ({ model: 'Trip', action, args: { where, data } });

  it('a guarded status move (updateMany) to in transit, arrived or offloaded is checked', async () => {
    for (const to of ['IN_TRANSIT', 'ARRIVED', 'OFFLOADED', 'DEPARTED']) {
      await expect(gate.departureCheck(write({ status: to }))).rejects.toMatchObject({ code: 'TRIP_CONTROL_BLOCKED' });
    }
    await expect(gate.departureCheck(write({ status: 'OFFLOADING' }, 'update', { id: 't1' }))).rejects.toMatchObject({ code: 'TRIP_CONTROL_BLOCKED' });
  });

  it('ignores moves that are not past departure, and trips already on the road', async () => {
    await expect(gate.departureCheck(write({ status: 'CANCELLED' }))).resolves.toEqual([]);
    await expect(gate.departureCheck(write({ loadedTonnes: 20 }))).resolves.toEqual([]);
    db.trips.t1.status = 'IN_TRANSIT';
    await expect(gate.departureCheck(write({ status: 'ARRIVED' }))).resolves.toEqual([]);
  });

  it('safety and legal checks come first and no exception waives them', async () => {
    safety.fail = 'Departure blocked: pre-trip safety inspection not cleared';
    db.evaluated = () => [];
    await expect(gate.departureCheck(write({ status: 'IN_TRANSIT' }))).rejects.toThrow(/safety inspection/);
    await expect(gate.requestException('t1', { gate: 'DEPARTURE', code: 'SAFETY', reason: 'Inspector absent today', correctiveAction: 'Inspect later', correctiveDueAt: new Date(Date.now() + 864e5) }, tc))
      .rejects.toThrow(/never waived/);
  });
});

describe('exceptions', () => {
  const ask = (over = {}) => gate.requestException('t1', { gate: 'DEPARTURE', code: 'RATE', reason: 'Client confirms rate by email tomorrow', correctiveAction: 'Commercial loads the rate card', correctiveDueAt: new Date(Date.now() + 2 * 864e5), ...over }, tc);

  it('needs a reason, a corrective action and a future due date, and an open requirement', async () => {
    await expect(ask({ reason: 'short' })).rejects.toThrow(/reason/);
    await expect(ask({ correctiveAction: '' })).rejects.toThrow(/put it right/);
    await expect(ask({ correctiveDueAt: new Date(Date.now() - 864e5) })).rejects.toThrow(/future date/);
    await expect(ask({ code: 'EXPENSE_PLAN' })).rejects.toThrow(/not blocking/);
    const ex = await ask();
    expect(ex).toMatchObject({ status: 'PENDING', code: 'RATE', requestedById: 'u-tc' });
    await expect(ask()).rejects.toThrow(/already waiting/);
  });

  it('is decided by the right role, never by the requester, and a rejection needs a reason', async () => {
    const ex = await ask();
    await expect(gate.decideException(ex.id, { approve: true }, tc)).rejects.toThrow(/role/);
    await expect(gate.decideException(ex.id, { approve: false }, om)).rejects.toThrow(/reason for rejecting/);
    const ok = await gate.decideException(ex.id, { approve: true }, om, now);
    expect(ok).toMatchObject({ status: 'APPROVED', decidedById: 'u-om' });
    expect(ok.expiresAt.getTime() - now.getTime()).toBe(48 * 36e5);
    await expect(gate.decideException(ex.id, { approve: true }, om)).rejects.toThrow(/already approved/);
  });

  it('money exceptions are Finance management only', () => {
    expect(gate.canApprove('OPERATIONS_MANAGER', 'MILEAGE_OUT')).toBe(false);
    expect(gate.canApprove('FINANCE_MANAGER', 'MILEAGE_OUT')).toBe(true);
    expect(gate.canApprove('FUEL_MANAGER', 'FUEL_SOURCE')).toBe(true);
    expect(gate.canApprove('TRANSPORT_COORDINATOR', 'RATE')).toBe(false);
  });

  it('a Super Admin mileage override is kept as an approved exception', async () => {
    await gate.recordMileageOverride({ id: 't1', companyId: 'c1' }, { id: 'sa', role: 'SUPER_ADMIN' }, 'Client deadline', now);
    expect(db.exceptions[0]).toMatchObject({ code: 'MILEAGE_OUT', status: 'APPROVED', gate: 'DEPARTURE', reason: 'Client deadline' });
  });
});

describe('requirements show what they block', () => {
  const ex = (over) => ({ id: 'x1', code: 'RATE', gate: 'DEPARTURE', status: 'APPROVED', reason: 'r', correctiveAction: 'Load the rate', correctiveDueAt: new Date(now.getTime() + 864e5), expiresAt: null, ...over });

  it('before departure: open gate items block departure unless an exception is approved', () => {
    const reqs = withGates({ status: 'LOADED' }, [open('RATE'), open('POD'), open('FUEL_SOURCE')], [ex()], now);
    expect(reqs.map((r) => r.blocks)).toEqual([null, null, 'DEPARTURE']);
    expect(reqs[0].exception.status).toBe('APPROVED');
  });

  it('3. no fuel plan blocks departure, even with fuel in the tank', () => {
    const reqs = withGates({ status: 'LOADED' }, [open('FUEL_PLAN'), { code: 'FUEL_SOURCE', status: 'COMPLETED', open: false }], [], now);
    expect(reqs.map((r) => r.blocks)).toEqual(['DEPARTURE', null]);
  });

  it('once delivered, open money items block financial closure', () => {
    const reqs = withGates({ status: 'OFFLOADED' }, [open('INVOICE'), open('EXPENSE_PLAN')], [], now);
    expect(reqs.map((r) => r.blocks)).toEqual(['FINANCIAL_CLOSE', null]);
  });

  it('an exception whose corrective action is overdue turns the requirement critical', () => {
    const [r] = withGates({ status: 'IN_TRANSIT' }, [open('RATE')], [ex({ correctiveDueAt: new Date(now.getTime() - 864e5) })], now);
    expect(r.severity).toBe('CRITICAL');
    expect(r.detail).toMatch(/corrective action \("Load the rate"\) was due/);
  });

  it('a driven trip with no mileage on the trip or its route is a gap, not "not applicable"', () => {
    const base = { id: 't', status: 'LOADED', driverId: 'd1', mileageAllowance: null, returnMileageAllowance: null, fuelAllocationLitres: 0 };
    const f = { fills: [], truckFills: [], fuelRequests: [], prep: null, openingTank: 0, earnings: [], expenses: [], planned: [], invoiceLines: [], review: null, route: { mileageRate: null } };
    expect(requirementsFor(base, f, now).find((r) => r.code === 'MILEAGE_OUT')).toMatchObject({ status: 'MISSING_INFORMATION', open: true });
    expect(requirementsFor({ ...base, driverId: null }, f, now).find((r) => r.code === 'MILEAGE_OUT').status).toBe('NOT_APPLICABLE');
  });
});

describe('the financial lock', () => {
  it('locks amounts, quantities and the trip a cost belongs to; payment progress may still be recorded', async () => {
    db.rows = [{ tripId: 't1' }];
    expect(await gate.lockTargets({ model: 'FuelTransaction', action: 'update', args: { where: { id: 'f1' }, data: { litres: 80 } } })).toEqual(['t1']);
    expect(await gate.lockTargets({ model: 'FuelTransaction', action: 'update', args: { where: { id: 'f1' }, data: { reconciled: true } } })).toEqual([]);
    expect(await gate.lockTargets({ model: 'TripExpense', action: 'update', args: { where: { id: 'e1' }, data: { status: 'PAID' } } })).toEqual([]);
    expect(await gate.lockTargets({ model: 'TripPlannedCharge', action: 'create', args: { data: { tripId: 't1', plannedAmount: 5 } } })).toEqual(['t1']);
    expect(await gate.lockTargets({ model: 'Trip', action: 'update', args: { where: { id: 't1' }, data: { rate: 50 } } })).toEqual(['t1']);
    expect(await gate.lockTargets({ model: 'Trip', action: 'update', args: { where: { id: 't1' }, data: { status: 'CLOSED' } } })).toEqual([]);
    expect(await gate.lockTargets({ model: 'Vehicle', action: 'update', args: { where: { id: 'v' }, data: { status: 'AVAILABLE' } } })).toEqual([]);
  });

  it('refuses the write while the trip is reconciled, and allows it once Finance reopens', async () => {
    db.reviews = [{ tripId: 't1', status: 'RECONCILED' }];
    await expect(gate.assertNotFinanciallyClosed(['t1'])).rejects.toMatchObject({ code: 'TRIP_FINANCIALLY_CLOSED' });
    db.reviews = [{ tripId: 't1', status: 'REQUIRES_REVIEW' }];
    await expect(gate.assertNotFinanciallyClosed(['t1'])).resolves.toBeUndefined();
  });
});
