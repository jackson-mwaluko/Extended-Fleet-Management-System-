import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  trip: { findUnique: vi.fn(), update: vi.fn() },
  route: { findUnique: vi.fn() },
  routeStageTarget: { findMany: vi.fn() },
  vehicle: { findUnique: vi.fn() },
  activityLog: { findMany: vi.fn(async () => []) },
  $transaction: vi.fn(async (work) => work(db)),
  $executeRaw: vi.fn(async () => 0),
}));
const sent = vi.hoisted(() => []);
vi.mock('../src/config/prisma.js', () => ({ default: db }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async (n) => { sent.push(n); }) }));
vi.mock('../src/services/reminder.service.js', () => ({
  tripPeople: vi.fn(async () => ({ driverUserId: 'driver-user', coordinatorUserId: 'tc-user' })),
  fleetManagerRecipients: vi.fn(async () => [{ id: 'tm-user' }]),
}));
const moves = vi.hoisted(() => []);
vi.mock('../src/services/fleet/cargoMovement.service.js', () => ({
  startCargoTransit: vi.fn(async (id, actor, opts) => { moves.push(['IN_TRANSIT', opts.at]); return { id, status: 'IN_TRANSIT' }; }),
  markCargoArrived: vi.fn(async (id, actor, opts) => { moves.push(['ARRIVED', opts.at]); return { id, status: 'ARRIVED' }; }),
  recordCargoOffload: vi.fn(async (id, payload) => { moves.push(['OFFLOADED', payload.offloadedDate, payload.deliveredTonnage]); return { id: 'off1' }; }),
}));
vi.mock('../src/services/finance/billing.service.js', () => ({ notifyReadyToBill: vi.fn(async () => 0) }));
vi.mock('../src/utils/fleetAccess.js', () => ({
  canAccessFleetCompany: vi.fn(async () => true),
  fleetScopeWhere: vi.fn(() => ({})),
  hasFleetPermission: vi.fn(async (user, perm) => user.id === 'loader' && perm === 'fleet.cargo.loading.all'),
}));
const { recordTripMilestone, milestoneOrderProblem, milestoneRights, cargoDateBlock, cargoDateMismatches, needsOffloadTonnes } = await import('../src/controllers/fleet/tripTimelineController.js');
const { MILESTONE_BY_KEY } = await import('../src/services/fleet/tripStages.service.js');

const DAY = 864e5;
const t0 = new Date('2026-11-01T06:00:00Z');
const day = (n) => new Date(t0.getTime() + n * DAY);
const baseTrip = { id: 't1', number: 'TRP-1', companyId: 'c1', routeId: 'r1', vehicleId: 'v1', status: 'IN_TRANSIT', allocationDate: day(0), loadedAt: day(1), actualDeparture: day(2) };

const call = async (user, body, trip = baseTrip) => {
  db.trip.findUnique.mockResolvedValue(trip);
  db.trip.update.mockImplementation(async ({ data }) => ({ ...trip, ...data }));
  let out; let error;
  await recordTripMilestone({ params: { id: trip.id }, body, user }, { json: (b) => { out = b; } }, (e) => { error = e; });
  if (error) throw error;
  return out.data;
};

beforeEach(() => {
  sent.length = 0;
  moves.length = 0;
  db.route.findUnique.mockResolvedValue({ id: 'r1', isCrossBorder: true });
  db.routeStageTarget.findMany.mockResolvedValue([{ stage: 'TO_BORDER', targetDays: 3 }]);
  db.vehicle.findUnique.mockResolvedValue({ registrationNumber: 'T145EQH' });
});

describe('recording a trip date', () => {
  it('keeps the dates in the order they happen', () => {
    const borderIn = MILESTONE_BY_KEY.BORDER_IN;
    expect(milestoneOrderProblem(baseTrip, borderIn, day(1.5))).toMatch(/cannot be before Journey started/);
    expect(milestoneOrderProblem({ ...baseTrip, borderExitAt: day(4) }, borderIn, day(5))).toMatch(/cannot be after Border out/);
    expect(milestoneOrderProblem(baseTrip, borderIn, day(3))).toBeNull();
  });

  it('lets the driver of the trip, a loading officer, TC, TM and OM record — and nobody else', async () => {
    expect((await milestoneRights({ id: 'driver-user', role: 'DRIVER' }, baseTrip)).can).toBe(true);
    expect((await milestoneRights({ id: 'other-driver', role: 'DRIVER' }, baseTrip)).can).toBe(false);
    expect((await milestoneRights({ id: 'loader', role: 'EMPLOYEE' }, baseTrip)).as).toBe('LOADING_OFFICER');
    for (const role of ['TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER']) {
      expect((await milestoneRights({ id: 'x', role }, baseTrip)).can).toBe(true);
    }
    expect((await milestoneRights({ id: 'x', role: 'EMPLOYEE' }, baseTrip)).can).toBe(false);
  });

  it('accepts a past date, refuses one in the future, and stops a driver overwriting a recorded date', async () => {
    const tc = { id: 'tc-user', role: 'TRANSPORT_COORDINATOR' };
    await expect(call(tc, { milestone: 'BORDER_IN', at: new Date(Date.now() + 2 * 3600e3).toISOString() })).rejects.toThrow(/future/);
    const driver = { id: 'driver-user', role: 'DRIVER' };
    await expect(call(driver, { milestone: 'LOADED', at: day(1.2).toISOString() })).rejects.toThrow(/already recorded/);
    await expect(call(driver, { milestone: 'LOADED', at: null })).rejects.toThrow(/Only TM or OM/);
  });

  it('tells the driver, TC and TM straight away when the date closes a leg that ran over', async () => {
    // Departed on day 2, border reached on day 6: four days against three.
    const out = await call({ id: 'driver-user', role: 'DRIVER' }, { milestone: 'BORDER_IN', at: day(6).toISOString() });
    expect(out.alerted).toBe(3);
    expect(sent.map((n) => n.userId).sort()).toEqual(['driver-user', 'tc-user', 'tm-user']);
    expect(sent[0].message).toMatch(/T145EQH on trip TRP-1 took 4 day\(s\) for "To the border" against the 3-day allowance — 1 day\(s\) over/);
  });

  it('stays quiet when the leg finished inside its allowance', async () => {
    const out = await call({ id: 'tc-user', role: 'TRANSPORT_COORDINATOR' }, { milestone: 'BORDER_IN', at: day(4).toISOString() });
    expect(out.alerted).toBe(0);
    expect(out.milestones.find((m) => m.key === 'BORDER_IN').at).toEqual(day(4));
  });

  it('moves a cargo shipment on with the date: journey started puts a loaded shipment in transit', async () => {
    const loaded = { ...baseTrip, tripKind: 'CARGO_MOVEMENT', status: 'LOADED', actualDeparture: null };
    const out = await call({ id: 'tc-user', role: 'TRANSPORT_COORDINATOR' }, { milestone: 'DEPARTED', at: day(2).toISOString() }, loaded);
    expect(out.movedTo).toBe('IN_TRANSIT');
    expect(moves).toEqual([['IN_TRANSIT', day(2)]]);
    // A dispatch trip keeps its own status flow.
    const dispatch = { ...loaded, tripKind: 'DISPATCH' };
    expect((await call({ id: 'tc-user', role: 'TRANSPORT_COORDINATOR' }, { milestone: 'DEPARTED', at: day(2).toISOString() }, dispatch)).movedTo).toBeNull();
  });

  it('will not record a cargo date ahead of the shipment status', async () => {
    const allocated = { ...baseTrip, tripKind: 'CARGO_MOVEMENT', status: 'ALLOCATED', loadedAt: null, actualDeparture: null };
    db.trip.update.mockClear();
    await expect(call({ id: 'tc-user', role: 'TRANSPORT_COORDINATOR' }, { milestone: 'DEPARTED', at: day(2).toISOString() }, allocated)).rejects.toThrow(/Journey started cannot be recorded yet\. The shipment is not loaded yet/);
    expect(db.trip.update).not.toHaveBeenCalled(); // nothing saved
    expect(cargoDateBlock(allocated, 'LOADED')).toMatch(/Record loading on the shipment first/);
    expect(cargoDateBlock(allocated, 'BORDER_IN_2')).toMatch(/Start the journey first/);
    expect(cargoDateBlock({ ...allocated, status: 'LOADED' }, 'DEPARTED')).toBeNull(); // recording it starts the journey
    expect(cargoDateBlock({ ...allocated, status: 'ARRIVED' }, 'OFFLOADED')).toBeNull(); // recording it offloads, with the tonnes
    expect(cargoDateBlock(allocated, 'OFFLOADED')).toMatch(/Record loading first/);
    expect(cargoDateBlock({ ...allocated, tripKind: 'DISPATCH' }, 'DEPARTED')).toBeNull(); // dispatch trips keep their own flow
  });

  it('flags dates already recorded ahead of the status, with the fix', () => {
    const milestones = [{ key: 'LOADED', label: 'Loaded', at: day(1) }, { key: 'DEPARTED', label: 'Journey started', at: day(2) }, { key: 'AT_OFFLOADING', label: 'Arrived', at: null }];
    expect(cargoDateMismatches({ tripKind: 'CARGO_MOVEMENT', status: 'LOADED' }, milestones)).toEqual([{ key: 'DEPARTED', label: 'Journey started', at: day(2), status: 'LOADED', fix: 'MOVE' }]);
    expect(cargoDateMismatches({ tripKind: 'CARGO_MOVEMENT', status: 'ALLOCATED' }, milestones).map((m) => [m.key, m.fix])).toEqual([['LOADED', 'CLEAR'], ['DEPARTED', 'CLEAR']]);
    expect(cargoDateMismatches({ tripKind: 'CARGO_MOVEMENT', status: 'IN_TRANSIT' }, milestones)).toEqual([]);
  });

  it('offloads a cargo shipment when Offloaded is recorded with the tonnes, and reports the difference', async () => {
    const arrived = { ...baseTrip, tripKind: 'CARGO_MOVEMENT', status: 'ARRIVED', loadedTonnes: 30, arrivedAtOffloadingAt: day(4) };
    expect(needsOffloadTonnes(arrived, 'OFFLOADED')).toBe(true);
    expect(needsOffloadTonnes({ ...arrived, status: 'OFFLOADED' }, 'OFFLOADED')).toBe(false);
    await expect(call({ id: 'tc-user', role: 'TRANSPORT_COORDINATOR' }, { milestone: 'OFFLOADED', at: day(5).toISOString() }, arrived)).rejects.toThrow(/Enter the tonnes offloaded/);
    db.trip.findUnique.mockResolvedValueOnce(arrived).mockResolvedValueOnce({ ...arrived, status: 'OFFLOADED', offloadedTonnes: 29.5, actualRevenue: 1180, currency: 'USD' });
    db.trip.update.mockClear();
    let out;
    await recordTripMilestone({ params: { id: 't1' }, body: { milestone: 'OFFLOADED', at: day(5).toISOString(), offloadedTonnes: '29.5' }, user: { id: 'tc-user', role: 'TRANSPORT_COORDINATOR' } }, { json: (b) => { out = b; } }, (e) => { throw e; });
    expect(moves).toEqual([['OFFLOADED', day(5).toISOString(), 29.5]]);
    expect(out.data.movedTo).toBe('OFFLOADED');
    expect(out.data.offload).toMatchObject({ loadedTonnes: 30, offloadedTonnes: 29.5, differenceTonnes: -0.5, differencePct: -1.67, revenue: 1180, currency: 'USD' });
  });
});
