import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: { employee: { findFirst: vi.fn() }, driverProfile: { findFirst: vi.fn() } } }));

import { canEditDailyUpdate } from '../src/services/fleet/dailyUpdate.service.js';
import { DAILY_UPDATE_STATUS_LABELS, translate } from '../src/config/i18n.js';

describe('daily update edit-window rule (§3)', () => {
  const base = { createdAt: new Date('2026-01-01T10:00:00Z') };
  it('editable in place within the window', () => {
    const d = canEditDailyUpdate(base, { now: new Date('2026-01-01T11:00:00Z'), windowMinutes: 120 });
    expect(d.editable).toBe(true);
    expect(d.requiresCorrection).toBe(false);
  });
  it('after the window without correction access → blocked', () => {
    const d = canEditDailyUpdate(base, { now: new Date('2026-01-01T13:00:00Z'), windowMinutes: 120, hasCorrectionPermission: false });
    expect(d.editable).toBe(false);
  });
  it('after the window WITH correction access → allowed but must create a correction', () => {
    const d = canEditDailyUpdate(base, { now: new Date('2026-01-01T13:00:00Z'), windowMinutes: 120, hasCorrectionPermission: true });
    expect(d.editable).toBe(true);
    expect(d.requiresCorrection).toBe(true);
  });
});

describe('daily update status i18n (§3)', () => {
  const CODES = ['PREPARING_DEPARTURE', 'LOADING', 'STARTED_JOURNEY', 'AT_CHECKPOINT', 'AT_REFUELLING', 'DELAYED', 'BREAKDOWN', 'WAITING_CLIENT', 'ARRIVED', 'OFFLOADING', 'DELIVERY_COMPLETED', 'RETURNING', 'TRIP_COMPLETED'];
  it('covers all 13 spec statuses in en and sw', () => {
    for (const c of CODES) {
      expect(DAILY_UPDATE_STATUS_LABELS[c]?.en, `${c}.en`).toBeTruthy();
      expect(DAILY_UPDATE_STATUS_LABELS[c]?.sw, `${c}.sw`).toBeTruthy();
    }
    expect(Object.keys(DAILY_UPDATE_STATUS_LABELS).sort()).toEqual([...CODES].sort());
  });
  it('translates to Kiswahili', () => {
    expect(translate(DAILY_UPDATE_STATUS_LABELS, 'IN_TRANSIT', 'sw')).toBe('IN_TRANSIT'); // not a daily code → passthrough
    expect(translate(DAILY_UPDATE_STATUS_LABELS, 'BREAKDOWN', 'sw')).toBe('Hitilafu ya gari');
    expect(translate(DAILY_UPDATE_STATUS_LABELS, 'STARTED_JOURNEY', 'sw')).toBe('Safari imeanza');
  });
});
