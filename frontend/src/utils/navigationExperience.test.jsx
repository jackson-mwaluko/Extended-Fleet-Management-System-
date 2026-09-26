import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useNavigationExperience } from './navigationExperience.js';
import { pathBlockedByModulePolicy } from './moduleAccess.js';

const user = { role: 'DRIVER', permissions: [], fleetPermissions: [] };
vi.mock('../context/AuthContext.jsx', () => ({ useAuth: () => ({ user, moduleVisibility: {} }) }));
vi.mock('./fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: (key) => user.fleetPermissions.includes(key), loading: false }) }));

beforeEach(() => { user.role = 'DRIVER'; user.fleetPermissions = []; });

describe('manager truck history navigation', () => {
  it.each(['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'])('shows Truck History for %s and permits its route', (role) => {
    user.role = role;
    user.fleetPermissions = ['fleet.myfleet.view', 'fleet.report.view', 'fleet.vehicle.view'];
    const { result } = renderHook(() => useNavigationExperience());
    const fleet = result.current.filteredNav.find((entry) => entry.group === 'Fleet and Transport');
    expect(fleet.children.flatMap((section) => section.items).some((item) => item.path === '/fleet/truck-history')).toBe(true);
    expect(pathBlockedByModulePolicy({ path: '/fleet/truck-history', user, moduleVisibility: {} })).toBe(false);
  });
});

describe('driver workspace role matrix', () => {
  it('includes all nine self-service pages even without extra permission grants', () => {
    const { result } = renderHook(() => useNavigationExperience());
    const workspace = result.current.filteredNav.find((entry) => entry.group === 'My Workspace');
    const paths = workspace.children.flatMap((section) => section.items.map((item) => item.path));
    expect(paths).toEqual(['/', '/my-desk', '/fleet/driver/trip-history', '/report', '/sheq/observe', '/issues/my', '/assets', '/requests', '/notes', '/notifications']);
    for (const path of paths) {
      expect(pathBlockedByModulePolicy({ path, user, moduleVisibility: {} })).toBe(false);
    }
  });
});
