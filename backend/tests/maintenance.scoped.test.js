import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

process.env.FORCE_QUERY_CACHE = 'true';
afterAll(() => { delete process.env.FORCE_QUERY_CACHE; });

const store = { value: '[]' };
vi.mock('../src/config/prisma.js', () => ({
  default: {
    setting: {
      findMany: vi.fn(async () => [{ key: 'maintenance.scoped', value: store.value }]),
      upsert: vi.fn(async ({ update }) => { store.value = update.value; return {}; }),
    },
  },
}));
vi.mock('../src/services/moduleVisibility.service.js', () => ({ getModuleVisibility: vi.fn(async () => ({})) }));

const svc = await import('../src/services/maintenance.service.js');
const { default: prisma } = await import('../src/config/prisma.js');
const { requireSubscribedModule, fleetApiModule } = await import('../src/middleware/moduleSubscription.js');

const now = new Date();
const later = new Date(now.getTime() + 3_600_000).toISOString();

const save = (entries) => svc.saveScopedMaintenance(entries);
const call = async (mw, req) => new Promise((resolve) => { mw(req, {}, (err) => resolve(err || null)); });
const req = (over = {}) => ({ user: { role: 'COMPLIANCE_OFFICER', companyId: 'cA' }, path: '/compliance/trucks', query: {}, body: {}, get: () => undefined, ...over });

beforeEach(async () => { await save([]); });

describe('scoped maintenance', () => {
  it('closes one module for one company only', async () => {
    await save([{ id: 'm1', module: 'compliance', companyId: 'cA', enabled: true }]);
    const mw = requireSubscribedModule(fleetApiModule);
    const blocked = await call(mw, req());
    expect(blocked).toMatchObject({ statusCode: 503, details: { code: 'MODULE_MAINTENANCE', maintenance: { module: 'compliance', scope: 'module' } } });
    expect(blocked.message).toMatch(/Compliance is undergoing maintenance\. The rest of FleetOps is working/);
    // Fleet in the same company keeps working, and Compliance in another company too.
    expect(await call(mw, req({ path: '/trips' }))).toBeNull();
    expect(await call(mw, req({ user: { role: 'COMPLIANCE_OFFICER', companyId: 'cB' } }))).toBeNull();
    // Super Admin is never held up.
    expect(await call(mw, req({ user: { role: 'SUPER_ADMIN', companyId: 'cA' } }))).toBeNull();
  });

  it('a module window with no company closes that module everywhere', async () => {
    await save([{ id: 'm1', module: 'compliance', enabled: true, message: 'Moving the documents store' }]);
    const blocked = await call(requireSubscribedModule('compliance'), req({ user: { role: 'COMPLIANCE_OFFICER', companyId: 'cB' } }));
    expect(blocked).toMatchObject({ statusCode: 503, message: 'Moving the documents store' });
  });

  it('a shared endpoint stays open while any of its modules is open', async () => {
    await save([{ id: 'm1', module: 'compliance', enabled: true }]);
    expect(await call(requireSubscribedModule(['fleet', 'compliance']), req())).toBeNull();
  });

  it('a company window takes that company down with the full-screen code', async () => {
    await save([{ id: 'c1', companyId: 'cA', enabled: true }]);
    const down = await svc.activeCompanyMaintenance(['cA']);
    expect(svc.scopedMaintenanceError(down)).toMatchObject({ code: 'MAINTENANCE', maintenance: { active: true, scope: 'company' } });
    expect(await svc.activeCompanyMaintenance(['cB'])).toBeNull();
  });

  it('a scheduled window is announced first, then runs', async () => {
    await save([{ id: 's1', module: 'sheq', companyId: 'cA', startsAt: later }]);
    const [entry] = await svc.scopedMaintenanceFor(['cA']);
    expect(entry).toMatchObject({ upcoming: true, active: false, moduleLabel: 'SHEQ' });
    expect(await svc.activeModuleMaintenance(['cA'], ['sheq'])).toBeNull();
    expect(svc.describeScoped({ module: 'sheq', startsAt: now.toISOString(), endsAt: later }, new Date(now.getTime() + 1000))).toMatchObject({ active: true });
  });

  it('shares one settings read between both guards and evaluates the schedule against the current time', async () => {
    const first = await save([{ id: 's2', module: 'sheq', companyId: 'cA', startsAt: later }]);
    expect(first[0].upcoming).toBe(true);
    prisma.setting.findMany.mockClear();
    const [global, scoped] = await Promise.all([svc.getMaintenanceStatus(now), svc.activeModuleMaintenance(['cA'], ['sheq'], new Date(later))]);
    expect(global.active).toBe(false);
    expect(scoped).toMatchObject({ active: true });
    expect(prisma.setting.findMany).not.toHaveBeenCalled();
    await save([]);
    expect(prisma.setting.findMany).toHaveBeenCalledTimes(1);
    expect(await svc.activeModuleMaintenance(['cA'], ['sheq'], new Date(later))).toBeNull();
  });
});
