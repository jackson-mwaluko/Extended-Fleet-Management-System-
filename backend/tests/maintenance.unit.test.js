import { describe, it, expect } from 'vitest';
import { describeMaintenance, maintenanceBlocks, DEFAULT_MAINTENANCE_MESSAGE } from '../src/services/maintenance.service.js';

const now = new Date('2026-10-26T10:00:00Z');

describe('maintenance status', () => {
  it('is off with nothing stored', () => {
    const m = describeMaintenance({}, now);
    expect(m).toMatchObject({ active: false, upcoming: false, startsAt: null, endsAt: null, message: DEFAULT_MAINTENANCE_MESSAGE });
  });

  it('switched on now is active until switched off', () => {
    expect(describeMaintenance({ enabled: 'true', message: 'Upgrading' }, now)).toMatchObject({ active: true, manual: true, message: 'Upgrading' });
  });

  it('announces a future window, then runs it, then forgets it', () => {
    const raw = { startsAt: '2026-10-27T20:00:00Z', endsAt: '2026-10-27T22:00:00Z' };
    expect(describeMaintenance(raw, now)).toMatchObject({ active: false, upcoming: true, startsAt: raw.startsAt.replace('Z', '.000Z') });
    expect(describeMaintenance(raw, new Date('2026-10-27T21:00:00Z'))).toMatchObject({ active: true, upcoming: false });
    expect(describeMaintenance(raw, new Date('2026-10-27T23:00:00Z'))).toMatchObject({ active: false, upcoming: false, startsAt: null });
  });

  it('only lets Super Admin and sign-in/status calls through', () => {
    expect(maintenanceBlocks({ user: { role: 'SUPER_ADMIN' }, originalUrl: '/api/fleet/trips' })).toBe(false);
    expect(maintenanceBlocks({ user: { role: 'GCEO' }, originalUrl: '/api/auth/me' })).toBe(false);
    expect(maintenanceBlocks({ user: { role: 'GCEO' }, originalUrl: '/api/public/system-status' })).toBe(false);
    expect(maintenanceBlocks({ user: { role: 'GCEO' }, originalUrl: '/api/fleet/trips' })).toBe(true);
  });
});
