import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prefetchPriorityRoutes, prefetchRoute } from './prefetchRoute.js';
import { prefetchApi } from '../api/useApiData.js';

vi.mock('../api/useApiData.js', () => ({ prefetchApi: vi.fn(() => Promise.resolve()) }));
vi.mock('../pages/Dashboard.jsx', () => ({ default: () => null }));
vi.mock('../pages/fleet/DriverWorkspace.jsx', () => ({ default: () => null }));
vi.mock('../pages/fleet/DriverTripHistory.jsx', () => ({ default: () => null }));
vi.mock('../pages/fleet/FleetDashboard.jsx', () => ({ default: () => null }));
vi.mock('../pages/fleet/OperationsControlTower.jsx', () => ({ default: () => null }));
vi.mock('../pages/ExecutiveDashboard.jsx', () => ({ default: () => null }));
vi.mock('../pages/sheq/SheqDashboard.jsx', () => ({ default: () => null }));

beforeEach(() => vi.clearAllMocks());
describe('role-appropriate route prefetching', () => {
  it('does not request management APIs when a driver signs in', () => {
    prefetchPriorityRoutes('DRIVER');
    expect(prefetchApi).not.toHaveBeenCalled();
  });
  it.each(['/', '/fleet/driver', '/fleet/driver/trip-history', '/sheq/observe'])('does not warm parent dashboard data for %s', (path) => {
    prefetchRoute(path);
    expect(prefetchApi).not.toHaveBeenCalled();
  });
  it('still warms the morning brief for a permitted manager', () => {
    prefetchPriorityRoutes('TRANSPORT_MANAGER');
    expect(prefetchApi).toHaveBeenCalledWith('/operations/morning-brief', { touch: 0 });
  });
  it('warms only personal dashboard data for an employee', () => {
    prefetchPriorityRoutes('EMPLOYEE');
    expect(prefetchApi.mock.calls).toEqual([['/dashboard/me']]);
  });
});
