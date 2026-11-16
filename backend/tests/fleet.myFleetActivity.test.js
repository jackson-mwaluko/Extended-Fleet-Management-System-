import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {} }));
const { tripActivityFor } = await import('../src/controllers/fleet/myFleetController.js');

describe('transport desk trip activity', () => {
  it('counts safaris started and completed on each of the last seven days', () => {
    const now = new Date(2026, 10, 15, 12);
    const at = (d, h = 9) => new Date(2026, 10, d, h);
    const days = tripActivityFor([
      { actualDeparture: at(15), status: 'IN_TRANSIT' },
      { actualDeparture: at(13), status: 'COMPLETED', closedAt: at(15, 8) },
      { actualDeparture: at(1), status: 'IN_TRANSIT' },
    ], now);
    expect(days).toHaveLength(7);
    expect(days.map((d) => d.started)).toEqual([0, 0, 0, 0, 1, 0, 1]);
    expect(days.at(-1).completed).toBe(1);
  });
});
