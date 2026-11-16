import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  workshopLink: { findMany: vi.fn(async () => [{ reportId: 'r1' }, { reportId: 'r2' }]) },
  workshopJob: { findMany: vi.fn(async () => [{ id: 'j1', vehicleId: 'mine' }, { id: 'j2', vehicleId: 'theirs' }]) },
  serviceReport: { findMany: vi.fn(async () => [{ id: 'r1', relatedVehicleId: 'mine' }, { id: 'r2', relatedVehicleId: 'theirs' }]) },
  vehicle: { findMany: vi.fn(async () => [{ id: 'mine', registrationNumber: 'T1' }]) },
  user: { findMany: vi.fn(async () => []) },
  employee: { findMany: vi.fn(async () => []) },
}));
const scope = vi.hoisted(() => ({ ids: null }));
vi.mock('../src/config/prisma.js', () => ({ default: db }));
vi.mock('../src/utils/companyScope.js', () => ({ accessibleCompanyIds: vi.fn(async () => 'ALL'), canAccessCompany: vi.fn(async () => true) }));
vi.mock('../src/services/workshop/coordinatorScope.js', () => ({ coordinatorVehicleIds: vi.fn(async () => scope.ids) }));
const { queue } = await import('../src/controllers/workshop/bridgeController.js');

const run = async (user) => {
  let out;
  await queue({ user }, { json: (b) => { out = b; } }, (e) => { throw e; });
  return out.data;
};

describe('workshop queue for a Transport Coordinator', () => {
  it('shows a TC only the jobs and reports for their own trucks', async () => {
    scope.ids = new Set(['mine']);
    const data = await run({ id: 'tc', role: 'TRANSPORT_COORDINATOR' });
    expect(data.jobs.map((j) => j.id)).toEqual(['j1']);
    expect(data.pending.map((p) => p.reportId)).toEqual(['r1']);
  });

  it('shows everyone else the whole queue', async () => {
    scope.ids = null;
    const data = await run({ id: 'wm', role: 'WORKSHOP_MANAGER' });
    expect(data.jobs).toHaveLength(2);
    expect(data.pending).toHaveLength(2);
  });
});
