import { describe, expect, it, vi } from 'vitest';

const findFirst = vi.hoisted(() => vi.fn());
vi.mock('../src/config/prisma.js', () => ({ default: { trip: { findFirst } } }));

const { cleanShipmentNumber, assertShipmentNumberFree } = await import('../src/services/fleet/reference.js');

describe('the shipment number typed by the TC', () => {
  it('trims and upper-cases it, and refuses odd characters', () => {
    expect(cleanShipmentNumber('  tz-7781/a ')).toBe('TZ-7781/A');
    expect(cleanShipmentNumber('')).toBeNull();
    expect(() => cleanShipmentNumber('PO 12')).toThrow(/letters, digits/);
    expect(() => cleanShipmentNumber('X'.repeat(41))).toThrow(/too long/);
  });

  it('refuses a number another shipment of the company already has', async () => {
    findFirst.mockResolvedValueOnce({ id: 'other' });
    await expect(assertShipmentNumberFree('c1', 'TZ-1', 't1')).rejects.toThrow(/already used/);
    expect(findFirst).toHaveBeenLastCalledWith(expect.objectContaining({ where: expect.objectContaining({ companyId: 'c1', shipmentNumber: 'TZ-1', id: { not: 't1' } }) }));
    findFirst.mockResolvedValueOnce(null);
    await expect(assertShipmentNumberFree('c1', 'TZ-2')).resolves.toBeUndefined();
  });
});
