import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ setting: { upsert: vi.fn(async () => ({})) } }));
vi.mock('../src/config/prisma.js', () => ({ default: db }));
const { weeklyTrend, serviceStatus, isoWeek, setBayCapacity, periodsFrom, periodFigures, trucksInWorkshopAt } = await import('../src/controllers/workshop/analyticsController.js');

describe('workshop dashboard figures', () => {
  it('counts work orders opened and released per week, oldest first', () => {
    const now = new Date(2026, 10, 18, 12); // Wednesday
    const jobs = [
      { createdAt: new Date(2026, 10, 16, 9), releasedAt: null },
      { createdAt: new Date(2026, 10, 10), releasedAt: new Date(2026, 10, 17) },
      { createdAt: new Date(2026, 8, 1), releasedAt: null },
    ];
    const weeks = weeklyTrend(jobs, now);
    expect(weeks).toHaveLength(8);
    expect(weeks.at(-1)).toMatchObject({ week: `W${isoWeek(new Date(2026, 10, 16))}`, created: 1, completed: 1 });
    expect(weeks.at(-2).created).toBe(1);
    expect(weeks.reduce((s, w) => s + w.created, 0)).toBe(2);
  });

  it('puts each truck in one service state', () => {
    const vehicles = [
      { id: 'a', status: 'AVAILABLE' }, { id: 'b', status: 'IN_TRANSIT' }, { id: 'c', status: 'AVAILABLE' },
      { id: 'd', status: 'ACCIDENT' }, { id: 'e', status: 'RETIRED' }, { id: 'f', status: 'AVAILABLE' },
    ];
    const open = [{ vehicleId: 'c', operationalImpact: 'MONITOR' }, { vehicleId: 'f', operationalImpact: 'GROUNDED' }];
    expect(serviceStatus(vehicles, open)).toEqual({ total: 5, operational: 2, inWorkshop: 1, outOfService: 2, outOfServiceInWorkshop: 1 });
  });

  it('stores the bay capacity and refuses nonsense', async () => {
    let out;
    await setBayCapacity({ body: { capacity: 10 } }, { json: (b) => { out = b; } }, (e) => { throw e; });
    expect(out.data.capacity).toBe(10);
    expect(db.setting.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { key: 'workshop.bayCapacity' } }));
    let error;
    await setBayCapacity({ body: { capacity: 0 } }, { json: () => {} }, (e) => { error = e; });
    expect(error?.message).toMatch(/whole number/);
  });

  it('takes this month by default and compares with the same length before', () => {
    const now = new Date(2026, 10, 17, 12);
    const p = periodsFrom({}, now);
    expect(p.from).toEqual(new Date(2026, 10, 1));
    expect(p.to).toEqual(now);
    expect(p.prevTo).toEqual(p.from);
    expect(p.from - p.prevFrom).toBe(p.to - p.from);
    const whole = periodsFrom({ from: '2026-11-01', to: '2026-11-10' }, now);
    expect(whole.to.getTime()).toBe(new Date('2026-11-10').getTime() + 864e5 - 1);
  });

  it('counts a period: opened, completed, turnaround, first-time fixes, trucks in at a moment', () => {
    const d = (day, h = 0) => new Date(2026, 10, day, h);
    const jobs = [
      { vehicleId: 'a', createdAt: d(2), releasedAt: d(4), reworkCount: 0 },
      { vehicleId: 'b', createdAt: d(3), releasedAt: d(9), reworkCount: 1 },
      { vehicleId: 'c', createdAt: d(5), releasedAt: null },
      { vehicleId: 'c', createdAt: d(20), releasedAt: null },
    ];
    expect(periodFigures(jobs, d(1), d(15))).toEqual({ workOrders: 3, cost: 0, completed: 2, turnaroundDays: 4, firstFixRate: 50 });
    expect(trucksInWorkshopAt(jobs, d(3, 12))).toBe(2);
    expect(trucksInWorkshopAt(jobs, d(10))).toBe(1);
  });
});
