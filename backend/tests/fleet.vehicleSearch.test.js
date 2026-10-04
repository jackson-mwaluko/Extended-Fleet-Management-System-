import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    employee: { findMany: vi.fn() },
    driverProfile: { findMany: vi.fn() },
    vehicle: { findMany: vi.fn() },
  },
}));
vi.mock('../src/utils/fleetAccess.js', () => ({
  fleetScopeWhere: vi.fn(),
  canAccessFleetCompany: vi.fn(),
}));
vi.mock('../src/services/fleet/qr.service.js', () => ({ ensureQr: vi.fn() }));
vi.mock('../src/services/fleet/driverIdentity.service.js', () => ({ releaseDriverUsername: vi.fn(), syncDriverUsernameFromVehicle: vi.fn() }));
vi.mock('../src/services/fleet/capacity.service.js', () => ({ assertCoordinatorCapacity: vi.fn() }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn() }));
vi.mock('../src/services/fleet/assetIdentity.service.js', () => ({ normalizeFleetIdentifier: vi.fn(), syncFleetAssetIdentity: vi.fn() }));
vi.mock('../src/services/fleet/responsibility.service.js', () => ({
  activeTemporaryAssignmentsForCoordinator: vi.fn(),
  activeOutgoingAssignmentsForCoordinator: vi.fn(),
  canCoordinatorOperateVehicle: vi.fn(),
}));

import prisma from '../src/config/prisma.js';
import { fleetScopeWhere } from '../src/utils/fleetAccess.js';
import { listVehicles } from '../src/controllers/fleet/registryController.js';

beforeEach(() => {
  vi.clearAllMocks();
  fleetScopeWhere.mockResolvedValue({ companyId: 'company-1' });
  prisma.employee.findMany.mockResolvedValue([]);
  prisma.driverProfile.findMany.mockResolvedValue([]);
  prisma.vehicle.findMany.mockResolvedValue([]);
});

describe('truck registry search', () => {
  it('searches employee coordinators and drivers with valid Prisma selections', async () => {
    const res = { json: vi.fn() };

    await listVehicles({
      user: { id: 'user-1', role: 'ICT_ADMIN' },
      query: { search: 'T' },
      actingCompanyId: null,
    }, res);

    expect(prisma.employee.findMany).toHaveBeenCalledWith(expect.objectContaining({
      select: { id: true, user: { select: { role: true } } },
    }));
    expect(prisma.driverProfile.findMany).toHaveBeenCalledWith(expect.objectContaining({
      select: { id: true },
    }));
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  });
});