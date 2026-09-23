import { describe, expect, it, vi } from 'vitest';
vi.mock('../src/utils/fleetAccess.js', () => ({ fleetScopeWhere: vi.fn().mockResolvedValue({ companyId: 'allowed-company' }),
  canAccessFleetCompany: vi.fn(), hasFleetPermission: vi.fn() }));
vi.mock('../src/services/fleet/dailyUpdate.service.js', () => ({ resolveDriverProfileId: vi.fn().mockResolvedValue('driver1') }));
vi.mock('../src/services/fleet/tripRouteOverview.service.js', () => ({ buildTripRouteOverview: vi.fn().mockResolvedValue({ routes: [], summary: {} }) }));
import { buildTripRouteOverview } from '../src/services/fleet/tripRouteOverview.service.js';
import { routeOverview } from '../src/controllers/fleet/tripController.js';
describe('route overview access scope', () => {
  it('preserves company and driver scopes and combines status filtering', async () => {
    const res = { json: vi.fn() }, next = vi.fn();
    await routeOverview({ user: { id: 'u1', role: 'DRIVER' }, query: { status: 'LOADED', search: 'truck' } }, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(buildTripRouteOverview).toHaveBeenCalledWith({ AND: [{ companyId: 'allowed-company' }, { driverId: 'driver1' }, { deletedAt: null }], status: 'LOADED' }, { status: 'LOADED', search: 'truck' });
    expect(res.json).toHaveBeenCalledWith({ success: true, data: { routes: [], summary: {} } });
  });
});
