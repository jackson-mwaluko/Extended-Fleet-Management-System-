import { describe, expect, it, vi } from 'vitest';

// Every database call answers "nothing": these tests never reach a real database.
const db = vi.hoisted(() => new Proxy({}, {
  get: (_t, model) => (model === '$transaction' ? async (a) => (typeof a === 'function' ? a(db) : Promise.all(a)) : new Proxy({}, {
    get: (_m, fn) => async () => (fn === 'count' ? 0 : ['findUnique', 'findFirst'].includes(fn) ? null : []),
  })),
}));
vi.mock('../src/config/prisma.js', () => ({ default: db }));
const centre = vi.hoisted(() => ({ items: [] }));
const vis = vi.hoisted(() => ({ documents: true }));
const ops = vi.hoisted(() => ({ rows: [] }));
vi.mock('../src/services/moduleVisibility.service.js', async (orig) => ({ ...(await orig()), getModuleVisibility: vi.fn(async () => ({ ...vis })) }));
vi.mock('../src/services/docCentre/officeSettings.service.js', async (orig) => ({ ...(await orig()), settingsFor: vi.fn(async () => ({ features: {} })) }));

describe('My Work shows office items', () => {
  const user = { id: 'u1', companyId: 'c1', role: 'EMPLOYEE' };

  it('turns Action Centre items into desk items tagged Office, without operational requests twice', async () => {
    vi.resetModules();
    vi.doMock('../src/services/docCentre/actionCentre.service.js', () => ({ actionCentre: vi.fn(async () => ({ items: centre.items })) }));
    const { officeItems } = await import('../src/services/operationalFlow.service.js');
    centre.items = [
      { key: 'task:t1', category: 'TASK', title: 'Quarterly report', what: 'Task from Grace', priority: 'URGENT', dueAt: '2026-12-01T00:00:00Z', overdue: true, link: '/doc-centre/tasks?open=t1', reference: 'TSK-1' },
      { key: 'sign:d1', category: 'SIGNING', title: 'Contract', what: 'Sign', priority: 'NORMAL', link: '/doc-centre/documents/d1', forUser: 'Grace M' },
      { key: 'ops:r1', category: 'OPERATIONS', title: 'Fix truck', what: 'Fleet', link: '/my-desk' },
    ];
    const out = await officeItems(user);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ id: 'office:task:t1', module: 'OFFICE', severity: 'CRITICAL', priority: 'CRITICAL', overdue: true, link: '/doc-centre/tasks?open=t1' });
    expect(out[1]).toMatchObject({ priority: 'MEDIUM', detail: 'Sign · for Grace M' });
    vis.documents = false;
    expect(await officeItems(user)).toEqual([]);
    vis.documents = true;
    vi.doUnmock('../src/services/docCentre/actionCentre.service.js');
  });

  it('Action Centre lists operational requests waiting on me as Operations items', async () => {
    vi.resetModules();
    vi.doMock('../src/services/operationalFlow.service.js', () => ({ requestsForMe: vi.fn(async () => ops.rows) }));
    const { actionCentre } = await import('../src/services/docCentre/actionCentre.service.js');
    ops.rows = [{ id: 'r1', title: 'Replace tyre', reference: 'OPS-1', targetModule: 'WORKSHOP', status: 'RETURNED', priority: 'CRITICAL', dueAt: '2026-12-01T00:00:00Z', actionLink: '/workshop/jobs/j1' }];
    const { items, counts } = await actionCentre({ id: 'u1', companyId: null, role: 'EMPLOYEE' }, { category: 'OPERATIONS' });
    expect(counts.OPERATIONS).toBe(1);
    expect(items[0]).toMatchObject({ key: 'ops:r1', category: 'OPERATIONS', priority: 'URGENT', overdue: true, link: '/workshop/jobs/j1', what: 'Workshop · Returned: correct and resubmit' });
  });
});
