import { describe, expect, it, vi } from 'vitest';

const prisma = {
  vehicle: { findMany: vi.fn(async () => [
    { id: 'v1', registrationNumber: 'T100AAA', status: 'AVAILABLE', assignedCoordinatorId: 'c1', assignedDriverId: 'd1' },
    { id: 'v2', registrationNumber: 'T200BBB', status: 'UNDER_MAINTENANCE', assignedCoordinatorId: 'c2', assignedDriverId: null },
  ]) },
  trailer: { findMany: vi.fn(async () => [{ id: 't1', registrationNumber: 'T1TRL', assignedVehicleId: 'v2', status: 'AVAILABLE' }]) },
  driverProfile: { findMany: vi.fn(async () => [{ id: 'd1', operationalName: null, externalName: null, employeeId: 'e1' }]) },
  employee: { findMany: vi.fn(async ({ where }) => (where.id.in.includes('e1')
    ? [{ id: 'e1', firstName: 'Rashid', lastName: 'Abdala' }]
    : [{ id: 'c1', firstName: 'Scotty', lastName: 'Kybe' }, { id: 'c2', firstName: 'Other', lastName: 'Tc' }])) },
};
vi.mock('../src/config/prisma.js', () => ({ default: prisma, prisma }));
vi.mock('../src/utils/fleetAccess.js', async (orig) => ({ ...(await orig()), fleetScopeWhere: vi.fn(async () => ({ companyId: 'co1' })) }));
const { vehiclePicker } = await import('../src/controllers/fleet/registryController.js');

describe('the Add driver truck picker', () => {
  it('lists every truck in scope (not a TC\'s own only), with driver, trailer and TC', async () => {
    const res = { json: vi.fn() };
    await vehiclePicker({ user: { id: 'u1', role: 'TRANSPORT_COORDINATOR' }, actingCompanyId: 'co1' }, res, (e) => { throw e; });
    const where = prisma.vehicle.findMany.mock.calls[0][0].where;
    expect(JSON.stringify(where)).not.toContain('assignedCoordinatorId');
    const rows = res.json.mock.calls[0][0].data;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ assignedDriver: { name: 'Rashid Abdala' }, coordinator: { name: 'Scotty Kybe' }, hookedTrailer: null });
    expect(rows[1]).toMatchObject({ assignedDriver: null, coordinator: { name: 'Other Tc' }, hookedTrailer: { registrationNumber: 'T1TRL' } });
  });
});
