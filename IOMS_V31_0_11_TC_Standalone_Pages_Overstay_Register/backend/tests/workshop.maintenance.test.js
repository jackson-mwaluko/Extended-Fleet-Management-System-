import { describe, it, expect } from 'vitest';
import { dueStatus, isDue, rollForward } from '../src/services/workshop/maintenance.service.js';

describe('mileage-based due detection (§13)', () => {
  const plan = { intervalKm: 10000, lastServiceKm: 50000, leadKm: 500 };
  it('OK when well within the interval', () => {
    expect(dueStatus(plan, { odometer: 55000 }).status).toBe('OK');
  });
  it('DUE_SOON within the lead window', () => {
    expect(dueStatus(plan, { odometer: 59600 }).status).toBe('DUE_SOON'); // 400 km left
  });
  it('OVERDUE past the next-due odometer', () => {
    const r = dueStatus(plan, { odometer: 61000 });
    expect(r.status).toBe('OVERDUE');
    expect(r.dueInKm).toBe(-1000);
  });
});

describe('time-based due detection', () => {
  const now = new Date('2026-06-01T00:00:00Z');
  const plan = { intervalDays: 90, lastServiceDate: '2026-01-01T00:00:00Z', leadDays: 7 };
  it('OVERDUE when the date has passed', () => {
    expect(dueStatus(plan, { now }).status).toBe('OVERDUE');
  });
  it('DUE_SOON within the lead days', () => {
    expect(dueStatus({ intervalDays: 90, lastServiceDate: '2026-03-08T00:00:00Z', leadDays: 7 }, { now }).status).toBe('DUE_SOON');
  });
});

describe('combined + never-serviced', () => {
  it('the worst of km and time wins', () => {
    const plan = { intervalKm: 10000, lastServiceKm: 50000, intervalDays: 90, lastServiceDate: '2026-01-01T00:00:00Z' };
    expect(dueStatus(plan, { odometer: 52000, now: new Date('2026-06-01') }).status).toBe('OVERDUE'); // time overdue even though km OK
  });
  it('never-serviced km plan reads as DUE', () => {
    expect(dueStatus({ intervalKm: 10000, lastServiceKm: null }, { odometer: 1000 }).status).toBe('DUE');
  });
  it('isDue only for DUE/OVERDUE', () => {
    expect(isDue('OVERDUE')).toBe(true); expect(isDue('DUE')).toBe(true);
    expect(isDue('DUE_SOON')).toBe(false); expect(isDue('OK')).toBe(false);
  });
});

describe('roll forward on completion', () => {
  it('updates last service km + date', () => {
    const r = rollForward({ lastServiceKm: 50000 }, { odometer: 60000, date: new Date('2026-06-01') });
    expect(r.lastServiceKm).toBe(60000);
    expect(r.lastServiceDate).toEqual(new Date('2026-06-01'));
  });
});
