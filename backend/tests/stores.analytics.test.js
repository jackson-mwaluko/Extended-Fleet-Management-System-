import { describe, expect, it, vi } from 'vitest';

// Stores & Procurement phase C: usage, ABC, stock-outs and reorder suggestions.
vi.mock('../src/config/prisma.js', () => ({ default: {}, prisma: {} }));
const A = await import('../src/services/stores/analytics.service.js');

const items = [
  { id: 'oil', name: 'Engine oil', sku: 'OIL', unit: 'L', category: 'LUBRICANT' },
  { id: 'pad', name: 'Brake pad', sku: 'BP', unit: 'pcs', category: 'SPARE_PART' },
  { id: 'glove', name: 'Gloves', sku: 'GL', unit: 'pair', category: 'PPE' },
];
const mv = (kind, itemId, qty, cost, at, extra = {}) => ({ kind, itemId, qty, totalCost: cost, createdAt: at, ...extra });
const ctx = {
  items, vehicles: [{ id: 'v1', registrationNumber: 'T 100 AAA' }, { id: 'v2', registrationNumber: 'T 200 BBB' }], jobs: [{ id: 'j1', jobNumber: 'WJ-1' }],
  requisitions: [{ id: 'r1', purpose: 'JOB', department: null }, { id: 'r2', purpose: 'PPE', department: 'SHEQ' }, { id: 'r3', purpose: 'VEHICLE', department: null }],
  from: '2026-10-01T00:00:00Z', to: '2026-12-31T23:59:59Z',
};

describe('usage', () => {
  const movements = [
    mv('ISSUE', 'oil', -20, 180000, '2026-10-05', { vehicleId: 'v1', jobId: 'j1', requisitionId: 'r1' }),
    mv('RETURN', 'oil', 5, 45000, '2026-10-06', { vehicleId: 'v1', jobId: 'j1', requisitionId: 'r1' }),
    mv('ISSUE', 'pad', -4, 400000, '2026-11-02', { vehicleId: 'v2', requisitionId: 'r3' }),
    mv('ISSUE', 'glove', -10, 50000, '2026-12-01', { requisitionId: 'r2' }),
    mv('RECEIPT', 'oil', 100, 900000, '2026-10-01'),
    mv('ISSUE', 'oil', -1, 9000, '2026-09-30'), // before the period
  ];

  it('nets returns off issues and groups by item, truck, job, department and month', () => {
    const u = A.usage(movements, ctx);
    expect(u.total).toBe(180000 - 45000 + 400000 + 50000);
    expect(u.byItem.map((i) => [i.label, i.qty, i.value, i.issues])).toEqual([['Brake pad', 4, 400000, 1], ['Engine oil', 15, 135000, 1], ['Gloves', 10, 50000, 1]]);
    expect(u.byTruck.map((t) => [t.label, t.value])).toEqual([['T 200 BBB', 400000], ['T 100 AAA', 135000]]);
    expect(u.byJob).toEqual([expect.objectContaining({ label: 'WJ-1', value: 135000 })]);
    expect(u.byDepartment.map((d) => d.label)).toEqual(['Trucks (no job card)', 'Workshop jobs', 'SHEQ']);
    expect(u.byMonth).toEqual([{ month: '2026-10', value: 135000 }, { month: '2026-11', value: 400000 }, { month: '2026-12', value: 50000 }]);
  });

  it('classes items A, B, C by the value they consumed', () => {
    const { classOf, summary } = A.abc(A.usage(movements, ctx).byItem);
    expect([classOf.get('pad'), classOf.get('oil'), classOf.get('glove')]).toEqual(['A', 'B', 'C']);
    expect(summary.map((s) => [s.class, s.items])).toEqual([['A', 1], ['B', 1], ['C', 1]]);
    expect(summary[0].sharePct).toBe(68.4);
  });
});

describe('stock-outs', () => {
  it('finds when an item ran out and for how long, rolling back from today', () => {
    const movements = [
      mv('ISSUE', 'pad', -4, 0, '2026-11-01T00:00:00Z'), // 4 → 0: out
      mv('RECEIPT', 'pad', 10, 0, '2026-11-11T00:00:00Z'), // back in after 10 days
      mv('TRANSFER', 'pad', -10, 0, '2026-11-12T00:00:00Z'), // between stores: no change in total
      mv('ISSUE', 'pad', -10, 0, '2026-12-01T00:00:00Z'), // out again, still out
    ];
    const out = A.stockOuts(movements, new Map([['pad', 0]]), { from: '2026-10-01T00:00:00Z', to: '2026-12-31T00:00:00Z', now: new Date('2026-12-11T00:00:00Z') });
    expect(out).toEqual([{ itemId: 'pad', times: 2, daysOut: 20, outNow: true, lastOutAt: '2026-12-01T00:00:00.000Z' }]);
  });

  it('does not count the time before an item was first stocked, unless it was stocked before the period', () => {
    const movements = [mv('RECEIPT', 'new', 5, 0, '2026-12-01T00:00:00Z')];
    const opts = { from: '2026-01-01T00:00:00Z', to: '2026-12-14T00:00:00Z', now: new Date('2026-12-14T00:00:00Z') };
    expect(A.stockOuts(movements, new Map([['new', 5]]), opts)).toEqual([]);
    const before = A.stockOuts(movements, new Map([['new', 5]]), { ...opts, stockedBefore: new Set(['new']) });
    expect(before).toEqual([expect.objectContaining({ itemId: 'new', times: 1, daysOut: 334, outNow: false })]);
  });

  it('ignores items that were never out, or never stocked in the period', () => {
    const out = A.stockOuts([mv('ISSUE', 'oil', -5, 0, '2026-11-01')], new Map([['oil', 20], ['idle', 0]]), { from: '2026-10-01', to: '2026-12-31', now: new Date('2026-12-11') });
    expect(out).toEqual([]);
  });
});

describe('reorder suggestions', () => {
  it('suggests the level that covers lead time plus safety days, and flags levels too low, too high or unused', () => {
    const picture = [
      { itemId: 'oil', name: 'Engine oil', free: 30, reorderLevel: 10 },
      { itemId: 'pad', name: 'Brake pad', free: 50, reorderLevel: 60 },
      { itemId: 'glove', name: 'Gloves', free: 5, reorderLevel: 4 },
      { itemId: 'old', name: 'Old part', free: 3, reorderLevel: 2 },
      { itemId: 'ok', name: 'Fine', free: 100, reorderLevel: 14 },
    ];
    const byItem = [{ key: 'oil', qty: 90 }, { key: 'pad', qty: 9 }, { key: 'glove', qty: 9 }, { key: 'ok', qty: 90 }];
    const out = A.reorderSuggestions(picture, byItem, { days: 90 });
    const by = Object.fromEntries(out.map((r) => [r.itemId, r]));
    expect(by.oil).toMatchObject({ dailyUse: 1, suggestedLevel: 14, suggestedOrderQty: 30, daysOfCover: 30, verdict: 'RAISE' });
    expect(by.pad).toMatchObject({ dailyUse: 0.1, suggestedLevel: 2, verdict: 'LOWER' });
    expect(by.glove).toBeUndefined(); // 4 against a suggested 2 is fine, with 50 days of cover
    expect(by.old).toMatchObject({ dailyUse: 0, verdict: 'NOT_USED' });
    expect(by.ok).toBeUndefined(); // level right and plenty of cover
  });
});

describe('months', () => {
  it('lists the months of a period', () => {
    expect(A.monthsBetween('2026-11-15', '2027-01-02')).toEqual(['2026-11', '2026-12', '2027-01']);
  });
});
