import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../api/client.js', () => ({ api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() } }));
const { nextCargoAction } = await import('./CargoShipmentDetail.jsx');
const all = () => true;

describe('the shipment drawer main button', () => {
  it('offers the next step in order, never offloading straight from loaded', () => {
    expect(nextCargoAction('ALLOCATED', all)[1]).toBe('Record loading');
    expect(nextCargoAction('LOADED', all)[1]).toBe('Start journey');
    expect(nextCargoAction('IN_TRANSIT', all)[1]).toBe('Mark arrived');
    expect(nextCargoAction('IN_TRANSIT', all, { crossBorder: true })[1]).toBe('Border in');
    expect(nextCargoAction('IN_TRANSIT', all, { crossBorder: true, borderArrivalAt: '2026-11-14' })[1]).toBe('Border out');
    expect(nextCargoAction('IN_TRANSIT', all, { crossBorder: true, borderArrivalAt: '2026-11-14', borderExitAt: '2026-11-15' })[1]).toBe('Mark arrived');
    expect(nextCargoAction('ARRIVED', all)[1]).toBe('Record offloading');
    expect(nextCargoAction('OFFLOADED', all)[1]).toBe('Close shipment');
  });

  it('falls back to offloading for an offloading officer who cannot start the journey', () => {
    expect(nextCargoAction('LOADED', (p) => p === 'fleet.cargo.offloading.all')[1]).toBe('Record offloading');
    expect(nextCargoAction('LOADED', () => false)).toBeNull();
  });
});
