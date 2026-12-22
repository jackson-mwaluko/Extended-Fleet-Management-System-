import { describe, it, expect, vi } from 'vitest';

const findMany = vi.fn(async () => []);
const count = vi.fn(async () => 0);
vi.mock('../src/config/prisma.js', () => ({ default: { activityLog: { findMany, count } } }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));

const { crudController } = await import('../src/controllers/crudFactory.js');
const { ENTITIES } = await import('../src/services/docCentre/audit.service.js');

const run = async (ctrl, query) => {
  const res = { json: vi.fn() };
  await new Promise((resolve, reject) => { ctrl.list({ query, user: { id: 'u1' } }, { ...res, json: (b) => { res.json(b); resolve(); } }, reject); });
  return findMany.mock.calls.at(-1)[0].where;
};

describe('crud list query filters', () => {
  const ctrl = crudController('activityLog', {
    searchFields: ['action'],
    queryFilters: { area: (v) => (v === 'office' ? { entity: { in: Object.keys(ENTITIES) } } : null) },
  });

  it('turns ?area=office into the E-Office records', async () => {
    const where = await run(ctrl, { area: 'office', action: 'CREATE' });
    expect(where.action).toBe('CREATE');
    expect(where.area).toBeUndefined();
    expect(where.AND).toEqual([{ entity: { in: expect.arrayContaining(['ComposedDocument', 'DocTemplate', 'SignDocument']) } }]);
  });

  it('ignores an unknown area', async () => {
    const where = await run(ctrl, { area: 'nope' });
    expect(where).toEqual({});
  });
});
