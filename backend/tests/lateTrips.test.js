import { describe, expect, it, vi } from 'vitest';

const DAY = 24 * 60 * 60 * 1000;
const t0 = new Date('2026-12-14T06:00:00Z');
const now = new Date(t0.getTime() + 7 * DAY);

const route = { id: 'r1', name: 'DAR → MBEYA', overstayDays: 2 };
const trips = [
  // Five days past a 2-day limit, never marked delayed: the case from the dashboard.
  { id: 'over', companyId: 'c1', status: 'OFFLOADING', routeId: 'r1', createdAt: t0, actualDeparture: t0 },
  // Marked delayed by a coordinator, no route.
  { id: 'marked', companyId: 'c2', status: 'DELAYED', routeId: null, createdAt: t0, actualDeparture: t0 },
  // Inside its limit.
  { id: 'fresh', companyId: 'c1', status: 'IN_TRANSIT', routeId: 'r1', createdAt: now, actualDeparture: new Date(now.getTime() - DAY / 2) },
  // Finished: no longer running late.
  { id: 'done', companyId: 'c1', status: 'COMPLETED', routeId: 'r1', createdAt: t0, actualDeparture: t0, actualArrival: now },
];

vi.mock('../src/config/prisma.js', () => ({
  default: {
    trip: { findMany: vi.fn(async ({ where }) => trips.filter((t) => where.status.in.includes(t.status))) },
    route: { findMany: vi.fn(async () => [route]) },
    routeStageTarget: { findMany: vi.fn(async () => []) },
    tripStageTarget: { findMany: vi.fn(async () => []) },
  },
}));
vi.mock('../src/services/fleet/tripPlan.service.js', () => ({
  tripTargetsByTrip: vi.fn(async () => new Map()),
  mergeTargets: (a) => a || [],
}));

const { findLateTrips, lateness, isLate } = await import('../src/services/fleet/lateTrips.service.js');

describe('late trips', () => {
  it('counts a trip past its route overstay limit, and one marked delayed', async () => {
    const late = await findLateTrips({}, now);
    expect(late.map((t) => t.id).sort()).toEqual(['marked', 'over']);
  });

  it('marks the rows of a trip list, leaving finished trips out', async () => {
    const marks = await lateness(trips, now);
    expect(marks.get('over')).toMatchObject({ late: true, overstay: { status: 'OVERSTAY', limitDays: 2, daysOver: 5 } });
    expect(marks.get('fresh')).toMatchObject({ late: false });
    expect(marks.get('marked')).toMatchObject({ late: true, overstay: null });
    expect(marks.has('done')).toBe(false);
  });

  it('applies the three parts of the rule', () => {
    expect(isLate({ status: 'DELAYED' }, { breachedStages: [] }, null)).toBe(true);
    expect(isLate({ status: 'IN_TRANSIT' }, { breachedStages: ['BORDER'] }, null)).toBe(true);
    expect(isLate({ status: 'IN_TRANSIT' }, { breachedStages: [] }, { status: 'OVERSTAY' })).toBe(true);
    expect(isLate({ status: 'IN_TRANSIT' }, { breachedStages: [] }, { status: 'WARNING' })).toBe(false);
  });
});
