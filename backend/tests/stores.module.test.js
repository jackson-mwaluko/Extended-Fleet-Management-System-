import { beforeEach, describe, expect, it, vi } from 'vitest';

// Stores & Procurement became its own module (2026-12-14): it follows Workshop
// until it is set, and its API is gated on 'stores', not 'workshop'.
const settings = vi.hoisted(() => ({ rows: [] }));
const db = vi.hoisted(() => ({ setting: { findMany: vi.fn(async () => settings.rows) } }));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));

const V = await import('../src/services/moduleVisibility.service.js');
const row = (key, value) => ({ key, value: String(value) });

beforeEach(() => { V.invalidateModuleVisibilityCache(); settings.rows = []; });

describe('stores module switch', () => {
  it('is a module of its own', () => {
    expect(V.MODULE_KEYS).toContain('stores');
  });

  it('follows Workshop until it is set', async () => {
    expect((await V.getModuleVisibility('c1')).stores).toBe(true);
    settings.rows = [row('company.c1.module.workshop.enabled', false)];
    V.invalidateModuleVisibilityCache();
    expect(await V.getModuleVisibility('c1')).toMatchObject({ workshop: false, stores: false });
  });

  it('can be switched on without Workshop, or off with Workshop on', async () => {
    settings.rows = [row('company.c1.module.workshop.enabled', false), row('company.c1.module.stores.enabled', true)];
    expect(await V.getModuleVisibility('c1')).toMatchObject({ workshop: false, stores: true });
    V.invalidateModuleVisibilityCache();
    settings.rows = [row('module.stores.enabled', false)];
    expect(await V.getModuleVisibility('c1')).toMatchObject({ workshop: true, stores: false });
    V.invalidateModuleVisibilityCache();
    settings.rows = [row('module.stores.enabled', false), row('company.c1.module.stores.enabled', true)];
    expect((await V.getModuleVisibility('c1')).stores).toBe(true);
  });
});
