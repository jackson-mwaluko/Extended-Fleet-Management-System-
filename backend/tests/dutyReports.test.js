import { beforeEach, describe, expect, it, vi } from 'vitest';

const perm = vi.hoisted(() => ({ has: new Set() }));
vi.mock('../src/config/prisma.js', () => ({ default: {}, prisma: {} }));
vi.mock('../src/utils/fleetAccess.js', async (orig) => ({ ...(await orig()), hasFleetPermission: vi.fn(async (_u, k) => perm.has.has(k)) }));
vi.mock('../src/utils/fleetCompany.js', () => ({ resolveFleetCompanyId: vi.fn(async () => 'c1') }));
vi.mock('../src/utils/companyBrand.js', () => ({ loadBrand: vi.fn(async () => ({ company: { name: 'Co' }, brand: { primary: '4F46E5' } })), fetchLogo: vi.fn(async () => null) }));
vi.mock('../src/services/fleet/fleetRegister.service.js', () => ({ fleetRegisterSummary: vi.fn(async () => ({
  totals: { trucks: 10, trailers: 8 }, gaps: { trucksNoTc: 1 },
  recent: [{ id: 'v1', kind: 'TRUCK', registrationNumber: 'T 100 AAA', createdAt: '2026-11-18', isActive: true, complianceDocuments: 0, status: 'AVAILABLE', driver: { name: 'Ali' } }],
})) }));
vi.mock('../src/services/fleet/driverPoolDashboard.service.js', () => ({ driverPoolSummary: vi.fn(async () => ({
  totals: { drivers: 3, inPool: 1, noTruck: 0, noLogin: 1, licenceExpiring: 0, former: 0 },
  pool: [{ name: 'Rama', inPool: true, createdAt: new Date().toISOString() }],
  all: [{ name: 'Rama', inPool: true, hasLogin: false, createdAt: new Date().toISOString() }],
})) }));
vi.mock('../src/services/fleet/driverExchange.service.js', async (orig) => ({ ...(await orig()), listExchanges: vi.fn(async () => [{ id: 'x', type: 'EXCHANGE', at: new Date().toISOString(), truck: 'T 1', outgoing: { name: 'B', wentTo: { kind: 'POOL', label: 'Reserve pool' } }, incoming: { name: 'A' } }]) }));

const { exportReport, DUTY_REPORTS } = await import('../src/controllers/fleet/reportController.js');

const call = async (report) => {
  let status = 200; let error = null; const headers = {};
  const res = { setHeader: (k, v) => { headers[k] = v; }, status: (s) => { status = s; return res; }, end: () => {}, write: () => true, on: () => res, once: () => res, emit: () => true, removeListener: () => res };
  await exportReport({ query: { report, format: 'xlsx' }, user: { id: 'u1', role: 'EMPLOYEE' } }, res, (e) => { error = e; });
  return { status: error?.statusCode || status, error, headers };
};

describe('special duty reports', () => {
  beforeEach(() => { perm.has = new Set(); });

  it('lists the three duty reports and the duty each needs', () => {
    expect(DUTY_REPORTS).toEqual({ 'fleet-additions': 'fleet.register.view', 'driver-pool': 'fleet.driver.pool.manage', 'driver-exchanges': 'fleet.driver.pool.manage' });
  });

  it('refuses a duty report to someone without the duty, even with Fleet report access', async () => {
    perm.has = new Set(['fleet.report.export']);
    const r = await call('fleet-additions');
    expect(r.status).toBe(403);
  });

  it('gives the duty holder their reports, but not the standard Fleet reports', async () => {
    perm.has = new Set(['fleet.driver.pool.manage']);
    expect((await call('driver-pool')).error).toBeNull();
    expect((await call('driver-exchanges')).error).toBeNull();
    expect((await call('trips')).status).toBe(403);
    perm.has = new Set(['fleet.register.view']);
    expect((await call('fleet-additions')).error).toBeNull();
  });
});
