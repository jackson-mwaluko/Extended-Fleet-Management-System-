import { describe, expect, it, vi } from 'vitest';

vi.mock('../context/AuthContext.jsx', () => ({ useAuth: () => ({}) }));

const { canOpenNavItem } = await import('./navAccess.js');
const { roleFocusModules, moduleForPath, MODULE_KEYS, MODULE_META } = await import('./moduleAccess.js');

const ctx = (user) => ({ user, can: () => true, canAny: () => true, canFleet: () => false, payrollPerms: [] });
const stock = { label: 'Stock', path: '/stores/stock', roles: ['WORKSHOP_MANAGER'], storeKeepers: true };

describe('Stores & Procurement access', () => {
  it('is a module of its own, at /stores', () => {
    expect(MODULE_KEYS).toContain('stores');
    expect(MODULE_META.stores.label).toBe('Stores & Procurement');
    expect([moduleForPath('/stores'), moduleForPath('/stores/purchasing'), moduleForPath('/workshop/issues')]).toEqual(['stores', 'stores', 'workshop']);
  });

  it('shows Stores pages to their roles and to whoever keeps a store', () => {
    expect(canOpenNavItem(stock, ctx({ role: 'WORKSHOP_MANAGER' }))).toBe(true);
    expect(canOpenNavItem(stock, ctx({ role: 'FUEL_OFFICER' }))).toBe(false);
    expect(canOpenNavItem(stock, ctx({ role: 'FUEL_OFFICER', storeKeeper: true }))).toBe(true);
    expect(canOpenNavItem({ ...stock, storeKeepers: false }, ctx({ role: 'FUEL_OFFICER', storeKeeper: true }))).toBe(false);
  });

  it('puts Stores in the focus of workshop, SHEQ, transport managers and store keepers', () => {
    expect([...roleFocusModules({ role: 'WORKSHOP_MANAGER' })]).toEqual(['workshop', 'stores']);
    expect(roleFocusModules({ role: 'SHEQ_OFFICER' }).has('stores')).toBe(true);
    expect(roleFocusModules({ role: 'TRANSPORT_MANAGER' }).has('stores')).toBe(true);
    expect(roleFocusModules({ role: 'FUEL_OFFICER' }).has('stores')).toBe(false);
    expect(roleFocusModules({ role: 'FUEL_OFFICER', storeKeeper: true }).has('stores')).toBe(true);
    expect(roleFocusModules({ role: 'STAFF', jobTitle: 'Procurement Officer' }).has('stores')).toBe(true);
    expect(roleFocusModules({ role: 'SUPER_ADMIN' })).toBeNull();
  });
});
