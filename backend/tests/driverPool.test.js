import { describe, expect, it, vi } from 'vitest';

const resp = vi.hoisted(() => ({
  teamCoordinatorIds: vi.fn(async (id) => (id === 'tcA' ? ['tcA', 'tcB'] : [id])),
  canCoordinatorOperateVehicle: vi.fn(async ({ vehicleId, coordinatorId }) => coordinatorId === 'tcA' && vehicleId === 'ownTruck'),
  activeTemporaryAssignmentsForCoordinator: vi.fn(async () => []),
  activeOutgoingAssignmentsForCoordinator: vi.fn(async () => []),
}));
vi.mock('../src/services/fleet/responsibility.service.js', () => resp);
vi.mock('../src/config/prisma.js', () => ({ default: {}, prisma: {} }));

const { inReservePool, coordinatorMayPickDriver, driverChangeNeedsReason, isCoordinatorsDriver } = await import('../src/controllers/fleet/registryController.js');
const { FLEET_ROLE_BUNDLES, FLEET_PERMISSION_KEYS } = await import('../src/config/fleetPermissions.js');

describe('the reserve pool', () => {
  it('holds reserve drivers with no truck', () => {
    expect(inReservePool({ category: 'RESERVE', assignedVehicleId: null })).toBe(true);
    expect(inReservePool({ category: 'RESERVE', assignedVehicleId: 'v1' })).toBe(false);
    expect(inReservePool({ category: 'GENERAL', assignedVehicleId: null })).toBe(false);
    expect(inReservePool({ category: 'RESERVE', assignedVehicleId: null, isActive: false })).toBe(false);
  });
});

describe('which drivers a TC may put on their truck', () => {
  const pick = (driver) => coordinatorMayPickDriver({ driver: { companyId: 'c1', ...driver }, coordinatorId: 'tcA' });
  it('a reserve pool driver, whoever coordinated them before', async () => {
    expect(await pick({ category: 'RESERVE', assignedVehicleId: null, assignedCoordinatorId: 'tcZ' })).toBe(true);
  });
  it('their own drivers and their team-mates\'', async () => {
    expect(await pick({ category: 'GENERAL', assignedCoordinatorId: 'tcA' })).toBe(true);
    expect(await pick({ category: 'GENERAL', assignedCoordinatorId: 'tcB' })).toBe(true);
  });
  it('a driver already on one of their trucks (swapping between their own trucks)', async () => {
    expect(await pick({ category: 'GENERAL', assignedCoordinatorId: null, assignedVehicleId: 'ownTruck' })).toBe(true);
  });
  it("not another TC's driver, nor a reserve driver who is on someone's truck", async () => {
    expect(await pick({ category: 'GENERAL', assignedCoordinatorId: 'tcZ', assignedVehicleId: 'otherTruck' })).toBe(false);
    expect(await pick({ category: 'RESERVE', assignedCoordinatorId: 'tcZ', assignedVehicleId: 'otherTruck' })).toBe(false);
  });
});

describe('the Driver Pool Officer duty', () => {
  it('adds drivers and keeps the pool, without full driver management', () => {
    const duty = FLEET_ROLE_BUNDLES.DRIVER_POOL_OFFICER;
    expect(duty).toContain('fleet.driver.pool.manage');
    expect(duty).not.toContain('fleet.driver.manage');
    expect(FLEET_PERMISSION_KEYS.has ? FLEET_PERMISSION_KEYS.has('fleet.driver.pool.manage') : FLEET_PERMISSION_KEYS.includes('fleet.driver.pool.manage')).toBe(true);
    expect(FLEET_ROLE_BUNDLES.TRANSPORT_COORDINATOR).not.toContain('fleet.driver.pool.manage');
  });
});

describe("changing a truck's driver", () => {
  it('needs a reason when the truck already has a driver who is replaced or taken off', () => {
    expect(driverChangeNeedsReason('A', 'B')).toBe(true);   // replaced
    expect(driverChangeNeedsReason('A', null)).toBe(true);  // taken off
    expect(driverChangeNeedsReason(null, 'B')).toBe(false); // first driver on an empty truck
    expect(driverChangeNeedsReason('A', 'A')).toBe(false);  // no change
  });
});

describe('a TC changing the status of their own drivers', () => {
  const own = (driver) => isCoordinatorsDriver({ driver: { companyId: 'c1', ...driver }, coordinatorId: 'tcA' });
  it('their own, their team-mates, and drivers on their trucks', async () => {
    expect(await own({ assignedCoordinatorId: 'tcA' })).toBe(true);
    expect(await own({ assignedCoordinatorId: 'tcB' })).toBe(true);
    expect(await own({ assignedCoordinatorId: null, assignedVehicleId: 'ownTruck' })).toBe(true);
  });
  it("not another TC's driver, and not a pool driver", async () => {
    expect(await own({ assignedCoordinatorId: 'tcZ', assignedVehicleId: 'otherTruck' })).toBe(false);
    expect(await own({ category: 'RESERVE', assignedCoordinatorId: null, assignedVehicleId: null })).toBe(false);
  });
});

describe('the Fleet Asset Officer duty', () => {
  it('adds trucks and trailers and bulk-uploads them, but not other imports', () => {
    const duty = FLEET_ROLE_BUNDLES.FLEET_ASSET_OFFICER;
    for (const k of ['fleet.vehicle.create', 'fleet.trailer.create', 'fleet.asset.import', 'fleet.register.view']) expect(duty).toContain(k);
    expect(duty).not.toContain('fleet.data.import');
  });
});
