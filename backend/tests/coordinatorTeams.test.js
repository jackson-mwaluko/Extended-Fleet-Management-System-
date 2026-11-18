import { beforeEach, describe, expect, it, vi } from 'vitest';

// A team of A and B. A owns v1; B owns v2 and v3 but has handed v3 out to C.
const db = vi.hoisted(() => ({
  coordinatorTeamMember: { findUnique: vi.fn(), findMany: vi.fn() },
  fleetHandoverVehicle: { findMany: vi.fn(), findFirst: vi.fn(async ({ where }) => (where?.vehicleId === 'v3' ? { vehicleId: 'v3', temporaryCoordinatorId: 'C', originalCoordinatorId: 'B' } : null)) },
  vehicle: { findMany: vi.fn(), findFirst: vi.fn() },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
const R = await import('../src/services/fleet/responsibility.service.js');

const team = { A: 't1', B: 't1' };
beforeEach(() => {
  vi.clearAllMocks();
  db.coordinatorTeamMember.findUnique.mockImplementation(async ({ where }) => (team[where.employeeId] ? { teamId: 't1', team: { isActive: true } } : null));
  db.coordinatorTeamMember.findMany.mockImplementation(async ({ where }) => Object.keys(team).filter((k) => k !== where.employeeId.not).map((employeeId) => ({ employeeId })));
  const owners = { v1: 'A', v2: 'B', v3: 'B' };
  db.vehicle.findMany.mockImplementation(async ({ where }) => Object.entries(owners).filter(([, o]) => o === where.assignedCoordinatorId).map(([id]) => ({ id })));
  db.vehicle.findFirst.mockImplementation(async ({ where }) => ({ assignedCoordinatorId: owners[where.id] }));
  db.fleetHandoverVehicle.findMany.mockImplementation(async ({ where }) => {
    if (where.originalCoordinatorId === 'B') return [{ vehicleId: 'v3', originalCoordinatorId: 'B', temporaryCoordinatorId: 'C' }];
    if (where.temporaryCoordinatorId === 'C') return [{ vehicleId: 'v3', originalCoordinatorId: 'B', temporaryCoordinatorId: 'C' }];
    if (where.vehicleId === 'v3') return [{ vehicleId: 'v3', temporaryCoordinatorId: 'C', originalCoordinatorId: 'B' }];
    return [];
  });
});

describe('coordinator teams share their trucks', () => {
  it("adds a team-mate's trucks, but not the ones they handed out", async () => {
    const shared = await R.activeTemporaryAssignmentsForCoordinator({ companyId: 'c1', coordinatorId: 'A' });
    expect(shared.map((x) => x.vehicleId)).toEqual(['v2']);
    expect(shared[0]).toMatchObject({ team: true, originalCoordinatorId: 'B', temporaryCoordinatorId: 'A' });
  });

  it('a coordinator outside the team gets nothing extra', async () => {
    expect(await R.activeTemporaryAssignmentsForCoordinator({ companyId: 'c1', coordinatorId: 'Z' })).toEqual([]);
  });

  it('every member may operate the team\'s trucks', async () => {
    expect(await R.teamCoordinatorIds('A')).toEqual(['A', 'B']);
    expect(await R.canCoordinatorOperateVehicle({ companyId: 'c1', vehicleId: 'v2', coordinatorId: 'A' })).toBe(true);
    expect(await R.canCoordinatorOperateVehicle({ companyId: 'c1', vehicleId: 'v2', coordinatorId: 'Z' })).toBe(false);
  });
});
