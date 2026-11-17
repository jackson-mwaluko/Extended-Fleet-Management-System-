import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ vehicle: { findMany: vi.fn() } }));
const resp = vi.hoisted(() => ({
  coordinatorEmployeeForUser: vi.fn(async () => ({ id: 'e1', companyId: 'c1' })),
  activeTemporaryAssignmentsForCoordinator: vi.fn(async () => [{ vehicleId: 'in1' }]),
  activeOutgoingAssignmentsForCoordinator: vi.fn(async () => [{ vehicleId: 'v2' }]),
}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
vi.mock('../src/services/fleet/responsibility.service.js', () => resp);

const { coordinatorTruckIds, assertCoordinatorTruck, notForCoordinators } = await import('../src/services/fleet/coordinatorTrucks.js');
const tc = { id: 'u1', role: 'TRANSPORT_COORDINATOR' };

beforeEach(() => { db.vehicle.findMany.mockResolvedValue([{ id: 'v1' }, { id: 'v2' }]); });

describe("a Transport Coordinator's trucks", () => {
  it('are their own, plus handovers to them, minus the ones handed out', async () => {
    expect((await coordinatorTruckIds(tc)).sort()).toEqual(['in1', 'v1']);
    expect(await coordinatorTruckIds({ role: 'TRANSPORT_MANAGER' })).toBeNull();
  });

  it('only their trucks pass; other roles are not limited here', async () => {
    await expect(assertCoordinatorTruck(tc, 'v1')).resolves.toBeUndefined();
    await expect(assertCoordinatorTruck(tc, 'v2')).rejects.toThrow(/not one of your trucks/);
    await expect(assertCoordinatorTruck(tc, null)).rejects.toThrow();
    await expect(assertCoordinatorTruck({ role: 'OPERATIONS_MANAGER' }, 'anything')).resolves.toBeUndefined();
  });

  it('keeps manager-only actions away from coordinators', () => {
    const next = vi.fn();
    notForCoordinators('no')({ user: tc }, null, next);
    expect(next.mock.calls[0][0].message).toBe('no');
    notForCoordinators()({ user: { role: 'TRANSPORT_MANAGER' } }, null, next);
    expect(next.mock.calls[1]).toEqual([]);
  });
});

describe('routes and coordinators', () => {
  it('a coordinator changes only the routes they created; managers change any', async () => {
    const { assertCoordinatorRoute } = await import('../src/services/fleet/coordinatorTrucks.js');
    expect(() => assertCoordinatorRoute(tc, { createdById: 'u1' })).not.toThrow();
    expect(() => assertCoordinatorRoute(tc, { createdById: 'someone-else' })).toThrow(/shared by the company/);
    expect(() => assertCoordinatorRoute({ id: 'm1', role: 'TRANSPORT_MANAGER' }, { createdById: 'someone-else' })).not.toThrow();
  });
});
