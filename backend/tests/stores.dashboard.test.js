import { describe, expect, it, vi } from 'vitest';

// Stores & Procurement dashboard: spend trend and split by category.
vi.mock('../src/config/prisma.js', () => ({ default: {}, prisma: {} }));
const S = await import('../src/services/stores/dashboard.service.js');

describe('stores dashboard', () => {
  it('lists the last months, oldest first, across a year end', () => {
    expect(S.lastMonths(3, new Date('2027-01-10T00:00:00Z'))).toEqual(['2026-11', '2026-12', '2027-01']);
  });

  it('sums spend by month and category, keeps the top 5 and folds the rest into Others', () => {
    const at = (m) => `${m}-10T00:00:00Z`;
    const orders = [
      { issuedAt: at('2026-11'), value: 600, category: 'PARTS' },
      { issuedAt: at('2026-12'), value: 200, category: 'TYRES' },
      { issuedAt: at('2026-12'), value: 100, category: 'LUBRICANTS' },
      { issuedAt: at('2026-12'), value: 40, category: 'PPE' },
      { issuedAt: at('2026-12'), value: 30, category: 'TOOLS' },
      { issuedAt: at('2026-12'), value: 20, category: 'CONSUMABLES' },
      { issuedAt: at('2026-12'), value: 10, category: 'OTHER' },
      { issuedAt: at('2026-01'), value: 999, category: 'PARTS' }, // outside the window
    ];
    const s = S.spendBreakdown(orders, ['2026-10', '2026-11', '2026-12']);
    expect(s.trend).toEqual([{ month: '2026-10', value: 0 }, { month: '2026-11', value: 600 }, { month: '2026-12', value: 400 }]);
    expect(s.total).toBe(1000);
    expect(s.byCategory.map((c) => [c.key, c.value, c.sharePct])).toEqual([['PARTS', 600, 60], ['TYRES', 200, 20], ['LUBRICANTS', 100, 10], ['PPE', 40, 4], ['TOOLS', 30, 3], ['OTHERS', 30, 3]]);
  });
});
