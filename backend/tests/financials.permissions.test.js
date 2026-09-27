import { describe, expect, it } from 'vitest';
import { FLEET_PERMISSION_KEYS, FLEET_ROLE_BUNDLES, ROLE_MATRIX_PERMISSIONS, mandatoryFleetPermissionsForRole } from '../src/config/fleetPermissions.js';

describe('Financials permissions', () => {
  it('are matrix-configurable fleet keys under their own category', () => {
    for (const key of ['fleet.financials.view', 'fleet.financials.export']) {
      expect(FLEET_PERMISSION_KEYS.has(key)).toBe(true);
      const def = ROLE_MATRIX_PERMISSIONS.find((p) => p.key === key);
      expect(def.category).toBe('Financials');
      expect(def.roles).toBeUndefined(); // grantable to any role with a bundle
    }
  });

  it('default to Group CFO and Finance Manager without needing grant rows', () => {
    for (const role of ['GCFO', 'FINANCE_MANAGER']) {
      expect(FLEET_ROLE_BUNDLES[role]).toEqual(expect.arrayContaining(['fleet.financials.view', 'fleet.financials.export']));
      expect(mandatoryFleetPermissionsForRole(role)).toContain('fleet.financials.view');
    }
    expect(FLEET_ROLE_BUNDLES.GCEO).not.toContain('fleet.financials.view');
    expect(FLEET_ROLE_BUNDLES.CUSTOM_ASSIGNABLE).toEqual([]);
  });
});
