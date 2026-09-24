import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useNavigationExperience } from './navigationExperience.js';
import { pathBlockedByModulePolicy } from './moduleAccess.js';

const user = { role: 'DRIVER', permissions: [], fleetPermissions: [] };
vi.mock('../context/AuthContext.jsx', () => ({ useAuth: () => ({ user, moduleVisibility: {} }) }));
vi.mock('./fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => false, loading: false }) }));

describe('driver workspace role matrix', () => {
  it('includes all nine self-service pages even without extra permission grants', () => {
    const { result } = renderHook(() => useNavigationExperience());
    const workspace = result.current.filteredNav.find((entry) => entry.group === 'My Workspace');
    const paths = workspace.children.flatMap((section) => section.items.map((item) => item.path));
    expect(paths).toEqual(['/', '/fleet/driver/trip-history', '/report', '/sheq/observe', '/issues/my', '/assets', '/requests', '/notes', '/notifications']);
    for (const path of paths) {
      expect(pathBlockedByModulePolicy({ path, user, moduleVisibility: {} })).toBe(false);
    }
  });
});
