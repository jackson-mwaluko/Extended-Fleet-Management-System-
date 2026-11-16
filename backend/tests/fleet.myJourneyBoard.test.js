import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  trip: { findMany: vi.fn() },
  vehicle: { count: vi.fn(), findMany: vi.fn() },
  route: { findMany: vi.fn() },
  routeStageTarget: { findMany: vi.fn() },
  driverProfile: { findMany: vi.fn() },
  trailer: { findMany: vi.fn() },
  vehicleTrailerAssignment: { findMany: vi.fn() },
}));
const resp = vi.hoisted(() => ({ incoming: [], outgoing: [], employee: { id: 'tc1', companyId: 'c1' } }));

vi.mock('../src/config/prisma.js', () => ({ default: db }));
vi.mock('../src/utils/fleetAccess.js', () => ({ fleetScopeWhere: async () => ({ companyId: { in: ['c1'] } }) }));
vi.mock('../src/utils/ttlCache.js', () => ({ cached: (_k, _t, build) => build(), TTL: {}, DASHBOARD_CACHE: {} }));
vi.mock('../src/services/fleet/responsibility.service.js', () => ({
  coordinatorEmployeeForUser: async () => resp.employee,
  activeTemporaryAssignmentsForCoordinator: async () => resp.incoming,
  activeOutgoingAssignmentsForCoordinator: async () => resp.outgoing,
}));
vi.mock('../src/services/fleet/capacity.service.js', () => ({
  getCoordinatorCapacity: async () => ({ effectiveMax: 50, effectiveHandoverMax: 40 }),
}));

const { myJourneyBoard } = await import('../src/controllers/fleet/journeyBoardController.js');

const call = async () => {
  let body; let error;
  await myJourneyBoard({ user: { id: 'u1', role: 'TRANSPORT_COORDINATOR' }, query: {} }, { json: (b) => { body = b; } }, (e) => { error = e; });
  if (error) throw error;
  return body.data;
};

describe("the coordinator's journey board", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resp.employee = { id: 'tc1', companyId: 'c1' };
    resp.incoming = [{ vehicleId: 'cover1' }];
    resp.outgoing = [{ vehicleId: 'own2' }];
    db.vehicle.findMany.mockImplementation(async ({ where }) => (where.assignedCoordinatorId
      ? [{ id: 'own1' }, { id: 'own2' }]
      : [
        { id: 'own1', registrationNumber: 'T 1 AAA', status: 'AVAILABLE', assignedDriverId: 'd1' },
        { id: 'cover1', registrationNumber: 'T 2 BBB', status: 'IN_USE', assignedDriverId: null },
      ]));
    db.vehicle.count.mockResolvedValue(2);
    db.trip.findMany.mockResolvedValue([]);
    db.route.findMany.mockResolvedValue([]);
    db.routeStageTarget.findMany.mockResolvedValue([]);
    db.trailer.findMany.mockResolvedValue([{ id: 'tr1', registrationNumber: 'T 9 TRL' }]);
    db.driverProfile.findMany.mockResolvedValue([{ id: 'd1', operationalName: 'M. Juma' }]);
    db.vehicleTrailerAssignment.findMany.mockResolvedValue([{ vehicleId: 'own1', trailerId: 'tr1' }]);
  });

  it('covers my own trucks and the ones I am covering, not the ones I handed out', async () => {
    const data = await call();
    for (const [args] of db.trip.findMany.mock.calls) {
      expect(args.where.vehicleId).toEqual({ in: ['own1', 'cover1'] });
    }
    expect(db.vehicle.count.mock.calls[0][0].where.id).toEqual({ in: ['own1', 'cover1'] });
    expect(data.allocation).toEqual({ trucks: 2, permanent: 1, cover: 1, handedOut: 1, max: 50, handoverMax: 40 });
    expect(data.fleet).toEqual([
      { id: 'own1', registrationNumber: 'T 1 AAA', status: 'AVAILABLE', trailer: 'T 9 TRL', driver: 'M. Juma', cover: false },
      { id: 'cover1', registrationNumber: 'T 2 BBB', status: 'IN_USE', trailer: null, driver: null, cover: true },
    ]);
  });

  it('shows an empty board, not the whole fleet, to a coordinator with no trucks', async () => {
    resp.incoming = []; resp.outgoing = [];
    db.vehicle.findMany.mockResolvedValue([]);
    db.vehicle.count.mockResolvedValue(0);
    const data = await call();
    expect(db.trip.findMany.mock.calls[0][0].where.vehicleId).toEqual({ in: [] });
    expect(data.fleet).toEqual([]);
    expect(data.allocation.trucks).toBe(0);
  });

  it('refuses a login that is not linked to an employee', async () => {
    resp.employee = null;
    await expect(call()).rejects.toThrow(/not linked/);
  });
});
