import { describe, expect, it, vi } from 'vitest';

vi.mock('../../api/client.js', () => ({ api: {} }));
const { planProgress } = await import('./VehicleDetail.jsx');

const now = new Date(2026, 10, 16);
describe('service plan progress', () => {
  it('measures by days and by km, and takes whichever is further along', () => {
    const plan = { intervalDays: 90, lastServiceDate: new Date(2026, 9, 17), intervalKm: 10000, lastServiceKm: 120000 };
    expect(planProgress(plan, 128000, now)).toEqual({ used: 80, next: 'Next in 60 days · in 2,000 km' });
  });

  it('says how far over a plan is', () => {
    expect(planProgress({ intervalKm: 5000, lastServiceKm: 100000 }, 106000, now)).toEqual({ used: 120, next: 'Next 1,000 km over' });
    expect(planProgress({ intervalDays: 30, lastServiceDate: new Date(2026, 9, 1) }, null, now).next).toBe('Next 16 days over');
  });

  it('shows no bar when the plan has never been serviced', () => {
    expect(planProgress({ intervalDays: 30 }, 1000, now)).toEqual({ used: null, next: 'No service on record yet' });
  });
});

describe('spend by month', async () => {
  const { costByMonth } = await import('./VehicleDetail.jsx');
  it('puts each job and fill-up in its month, oldest month first', () => {
    const rows = costByMonth(
      [{ totalCost: 500000, completedAt: new Date(2026, 10, 3) }, { totalCost: 200000, createdAt: new Date(2026, 8, 20) }, { totalCost: 9, createdAt: new Date(2026, 1, 1) }],
      [{ totalAmount: 300000, filledAt: new Date(2026, 10, 10) }],
      now,
    );
    expect(rows.map((r) => r.label)).toEqual(['Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov'].map((m) => expect.stringMatching(new RegExp(`^${m.slice(0, 3)}`))));
    expect(rows.at(-1)).toMatchObject({ maintenance: 500000, fuel: 300000 });
    expect(rows[3].maintenance).toBe(200000);
  });
});
