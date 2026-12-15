import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ legs: [], trip: null, notes: [], activity: [], estimate: null, users: [], grants: [], trips: [] }));

vi.mock('../src/config/prisma.js', () => ({
  default: {
    trip: {
      findUnique: vi.fn(async () => db.trip),
      findMany: vi.fn(async () => db.trips),
    },
    tripCostEstimate: {
      findUnique: vi.fn(async () => db.estimate),
      findMany: vi.fn(async () => (db.estimate ? [{ tripId: 't1', ...db.estimate }] : [])),
    },
    tripPlannedCharge: { findMany: vi.fn(async () => [{ id: 'c1', description: 'Tunduma border', categoryCode: 'BORDER_FEE', plannedAmount: 150000, currency: 'TZS', basis: 'PER_CROSSING', quantity: 1, source: 'ROUTE_TEMPLATE' }]) },
    vehicle: {
      findUnique: vi.fn(async () => ({ registrationNumber: 'T 123 ABC' })),
      findMany: vi.fn(async () => [{ id: 'v1', registrationNumber: 'T 123 ABC' }]),
    },
    driverProfile: {
      findUnique: vi.fn(async ({ select }) => select?.employeeId ? { employeeId: 'emp-driver' } : {}),
      findMany: vi.fn(async () => [{ id: 'd1', operationalName: 'Juma' }]),
    },
    employee: { findUnique: vi.fn(async ({ where }) => ({ userId: where.id === 'emp-driver' ? 'drv-user' : 'tc-user' })) },
    user: { findMany: vi.fn(async () => db.users) },
    fleetAccessGrant: { findMany: vi.fn(async () => db.grants) },
  },
}));
vi.mock('../src/services/finance/tripMileage.service.js', () => ({
  tripMileageStatus: vi.fn(async () => ({ trip: { id: 't1', driverId: 'd1', companyId: 'c1' }, legs: db.legs })),
  syncTripMileage: vi.fn(async () => ({})),
}));
vi.mock('../src/services/finance/tripCalibration.service.js', () => ({ calibrateTrip: vi.fn(async () => ({})) }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async (n) => { db.notes.push(n); return n; }) }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async (a) => { db.activity.push(a); }) }));

const svc = await import('../src/services/fleet/tripStart.service.js');

const owed = (amount = 450000) => [{ kind: 'ONGOING_MILEAGE', amount, state: 'OWED' }, { kind: 'RETURN_MILEAGE', amount: 300000, state: 'NOT_DUE' }];

beforeEach(() => {
  db.notes.length = 0; db.activity.length = 0;
  db.legs = owed();
  db.trip = { id: 't1', number: 'TR-1', shipmentNumber: 'SH-9', companyId: 'c1', driverId: 'd1', vehicleId: 'v1', coordinatorId: 'emp-tc', origin: 'Dar', destination: 'Lusaka', loadedTonnes: 30, fuelAllocationLitres: 900, status: 'LOADED' };
  db.estimate = { currency: 'TZS', revenue: 9000000, totalCost: 6000000, fuelCost: 2700000, fuelLitres: 900, contribution: 3000000, marginPct: 33.3 };
  db.users = [{ id: 'fin1' }];
  db.grants = [{ userId: 'fuel1' }];
  db.trips = [];
});

describe('tonnes at loading', () => {
  it('needs a positive number of tonnes, not kilograms', () => {
    expect(() => svc.checkTonnes(null)).toThrow(/Enter the tonnes/);
    expect(svc.checkTonnes('', { required: false })).toBeNull();
    expect(() => svc.checkTonnes(0)).toThrow(/more than zero/);
    expect(() => svc.checkTonnes(30000)).toThrow(/not kilograms/);
    expect(svc.checkTonnes('29.5')).toBe(29.5);
  });
});

describe('the mileage gate before departure', () => {
  it('blocks the journey while the outbound mileage is not released', async () => {
    await expect(svc.assertMileageReleased(db.trip, { id: 'tc', role: 'TRANSPORT_COORDINATOR' })).rejects.toMatchObject({ statusCode: 400, code: 'MILEAGE_NOT_RELEASED' });
    await expect(svc.assertMileageReleased(db.trip, { id: 'tc', role: 'TRANSPORT_COORDINATOR' })).rejects.toThrow(/TZS 450,000/);
  });

  it('lets it go once Finance has paid, or when there is no mileage on the trip', async () => {
    db.legs = [{ kind: 'ONGOING_MILEAGE', amount: 450000, state: 'PAID' }];
    expect(await svc.assertMileageReleased(db.trip, { id: 'tc' })).toEqual({ released: true });
    db.legs = [{ kind: 'ONGOING_MILEAGE', amount: 0, state: 'NOT_DUE' }];
    expect(await svc.assertMileageReleased(db.trip, { id: 'tc' })).toEqual({ released: true });
  });

  it('only a Super Admin may override, with a reason that is logged', async () => {
    await expect(svc.assertMileageReleased(db.trip, { id: 'om', role: 'OPERATIONS_MANAGER' }, { override: 'urgent' })).rejects.toMatchObject({ code: 'MILEAGE_NOT_RELEASED' });
    await expect(svc.assertMileageReleased(db.trip, { id: 'sa', role: 'SUPER_ADMIN' }, { override: '  ' })).rejects.toMatchObject({ code: 'MILEAGE_NOT_RELEASED' });
    expect(await svc.assertMileageReleased(db.trip, { id: 'sa', role: 'SUPER_ADMIN' }, { override: 'Client deadline, cash given at the gate' })).toEqual({ released: false, overridden: true });
    expect(db.activity.at(-1)).toMatchObject({ action: 'MILEAGE_GATE_OVERRIDE', entityId: 't1', metadata: { amount: 450000, reason: 'Client deadline, cash given at the gate' } });
  });
});

describe('when a trip is loaded', () => {
  it('tells Finance (release mileage), the fuel officers (plan fuel) and the driver, with the expected figures', async () => {
    const sent = await svc.onTripLoaded('t1', { id: 'tc' });
    expect(sent).toEqual({ finance: 1, fuel: 1, driver: 1 });
    const fin = db.notes.find((n) => n.userId === 'fin1');
    expect(fin).toMatchObject({ severity: 'ACTION_REQUIRED', link: '/finance/trips?tab=mileage' });
    expect(fin.title).toMatch(/Release mileage: T 123 ABC · SH-9/);
    expect(fin.message).toMatch(/30 t · expected cost TZS 6,000,000 · revenue TZS 9,000,000 · profit TZS 3,000,000 \(33.3%\)/);
    expect(db.notes.find((n) => n.userId === 'fuel1').message).toMatch(/fuel planned 900 L \(TZS 2,700,000\)/);
    const drv = db.notes.find((n) => n.userId === 'drv-user');
    expect(drv.message).toMatch(/mileage TZS 450,000 is with Finance/);
    expect(drv.message).not.toMatch(/revenue|profit/);
  });

  it('the trip budget lists the planned charges on the road', async () => {
    const b = await svc.tripBudget('t1');
    expect(b).toMatchObject({ revenue: 9000000, totalCost: 6000000, profit: 3000000, fuelLitres: 900, trip: { registrationNumber: 'T 123 ABC' } });
    expect(b.charges).toEqual([expect.objectContaining({ label: 'Tunduma border', amount: 150000, basis: 'PER_CROSSING' })]);
  });

  it('after Finance releases, the driver and the coordinator hear the journey can start', async () => {
    await svc.onMileageReleased('t1', { id: 'fin1' });
    expect(db.notes.map((n) => n.userId).sort()).toEqual(['drv-user', 'tc-user']);
    expect(db.notes.find((n) => n.userId === 'tc-user').link).toBe('/fleet/trips/t1/updates');
    expect(db.activity.at(-1)).toMatchObject({ action: 'MILEAGE_RELEASED', entityId: 't1' });
  });

  it('sends the coordinator to trip updates when the trip has no linked driver account', async () => {
    db.trip.driverId = null;
    await svc.onMileageReleased('t1', { id: 'fin1' });
    expect(db.notes).toEqual([expect.objectContaining({ userId: 'tc-user', link: '/fleet/trips/t1/updates' })]);
  });

  it('lists the loaded trips whose mileage waits for Finance', async () => {
    db.trips = [{ id: 't1', number: 'TR-1', shipmentNumber: 'SH-9', companyId: 'c1', driverId: 'd1', vehicleId: 'v1', loadedTonnes: 30 }];
    const rows = await svc.mileageToRelease({ companyId: 'c1' });
    expect(rows).toEqual([expect.objectContaining({ id: 't1', amount: 450000, registrationNumber: 'T 123 ABC', driverName: 'Juma', expected: expect.objectContaining({ profit: 3000000 }) })]);
    db.legs = [{ kind: 'ONGOING_MILEAGE', amount: 450000, state: 'PAID' }];
    expect(await svc.mileageToRelease({ companyId: 'c1' })).toEqual([]);
  });
});
