import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {}, prisma: {} }));
const { buildStints } = await import('../src/services/fleet/truckDriverHistory.service.js');

const drivers = new Map([['d1', { name: 'Sija' }], ['d2', { name: 'Baraka' }]]);
const users = new Map([['u1', 'Scotty Kyobe'], ['u2', 'Asha']]);

describe("a truck's driver history", () => {
  it('shows each period with who put them on and why, who took them off and why, and who took over', () => {
    const rows = [
      { id: 'r1', driverId: 'd1', assignedAt: '2026-11-01T08:00:00Z', unassignedAt: '2026-11-20T08:00:00Z', assignedById: 'u2', reason: 'New truck', endedById: 'u1', endReason: 'Going on leave' },
      { id: 'r2', driverId: 'd2', assignedAt: '2026-11-20T08:00:30Z', unassignedAt: null, assignedById: 'u1', reason: 'Covering Sija' },
    ];
    const [now, before] = buildStints(rows, { drivers, users, now: new Date('2026-11-25T08:00:00Z') });
    expect(now).toMatchObject({ driver: { name: 'Baraka' }, current: true, days: 5, putOnBy: 'Scotty Kyobe', putOnReason: 'Covering Sija', tookOverFrom: { name: 'Sija' }, takenOverBy: null });
    expect(before).toMatchObject({ driver: { name: 'Sija' }, current: false, days: 19, putOnBy: 'Asha', putOnReason: 'New truck', takenOffBy: 'Scotty Kyobe', takenOffReason: 'Going on leave', takenOverBy: { name: 'Baraka' } });
  });

  it('reads an old closed row (one reason only) as the reason it ended', () => {
    const [s] = buildStints([{ id: 'r1', driverId: 'd1', assignedAt: '2026-10-01', unassignedAt: '2026-10-10', assignedById: 'u2', reason: 'Driver/truck reassigned' }], { drivers, users });
    expect(s).toMatchObject({ putOnReason: null, takenOffReason: 'Driver/truck reassigned', takenOffBy: null, takenOverBy: null });
  });
});
