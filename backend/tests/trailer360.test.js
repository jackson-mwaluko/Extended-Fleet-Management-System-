import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {}, prisma: {} }));
const { mayViewTrailer } = await import('../src/services/fleet/trailer360.service.js');

describe('who may open a trailer', () => {
  it('managers and Compliance always', () => {
    expect(mayViewTrailer({ role: 'TRANSPORT_MANAGER' })).toBe(true);
  });
  it('a TC: on their truck, a free trailer, or with the Fleet Register duty', () => {
    expect(mayViewTrailer({ role: 'TRANSPORT_COORDINATOR', onTheirTruck: true })).toBe(true);
    expect(mayViewTrailer({ role: 'TRANSPORT_COORDINATOR', free: true })).toBe(true);
    expect(mayViewTrailer({ role: 'TRANSPORT_COORDINATOR', wholeRegister: true })).toBe(true);
    expect(mayViewTrailer({ role: 'TRANSPORT_COORDINATOR' })).toBe(false);
  });
});
