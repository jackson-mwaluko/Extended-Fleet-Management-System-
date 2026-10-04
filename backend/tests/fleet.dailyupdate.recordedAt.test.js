import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {} }));

import { recordedAtFrom } from '../src/controllers/fleet/dailyUpdateController.js';

// Offline mobile clients send the time a step was actually recorded.
describe('journey update recordedAt (offline sync)', () => {
  it('uses a recent past client time', () => {
    const at = new Date(Date.now() - 3 * 60 * 60 * 1000);
    expect(recordedAtFrom({ recordedAt: at.toISOString() })?.getTime()).toBe(at.getTime());
  });
  it('ignores missing, invalid, future and very old times', () => {
    expect(recordedAtFrom({})).toBeUndefined();
    expect(recordedAtFrom({ recordedAt: 'not-a-date' })).toBeUndefined();
    expect(recordedAtFrom({ recordedAt: new Date(Date.now() + 10 * 60 * 1000).toISOString() })).toBeUndefined();
    expect(recordedAtFrom({ recordedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString() })).toBeUndefined();
  });
});
