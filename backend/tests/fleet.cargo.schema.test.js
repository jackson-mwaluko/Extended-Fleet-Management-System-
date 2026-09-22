import { describe, it, expect, vi, beforeEach } from 'vitest';

const tx = {
  shipmentNumberSequence: {
    upsert: vi.fn(),
    update: vi.fn(),
  },
  trip: {
    findFirst: vi.fn(),
  },
};

vi.mock('../src/config/prisma.js', () => ({
  default: {
    $transaction: vi.fn((fn) => fn(tx)),
  },
}));

describe('nextShipmentNumber', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tx.shipmentNumberSequence.upsert.mockResolvedValue({ lastValue: 1 });
    tx.trip.findFirst.mockResolvedValue(null);
  });

  it('formats SHP-YYYYMM-0001 scoped to company sequence row', async () => {
    const { nextShipmentNumber } = await import('../src/services/fleet/reference.js');
    const fixed = new Date('2026-09-15T10:00:00Z');
    vi.setSystemTime(fixed);

    const num = await nextShipmentNumber('company-a');
    expect(num).toMatch(/^SHP-202609-\d{4}$/);
    expect(tx.shipmentNumberSequence.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId_yearMonth: { companyId: 'company-a', yearMonth: '202609' } },
      }),
    );

    vi.useRealTimers();
  });

  it('requires companyId', async () => {
    const { nextShipmentNumber } = await import('../src/services/fleet/reference.js');
    await expect(nextShipmentNumber()).rejects.toThrow(/companyId/i);
  });
});

describe('cargo reference seed helpers', () => {
  it('normalizes alias strings for import matching', async () => {
    const { normalizeAlias } = await import('../prisma/seeds/cargoReference.seed.js');
    expect(normalizeAlias('  insight   freight ')).toBe('INSIGHT FREIGHT');
    expect(normalizeAlias('INSIGHTFRIEGHT')).toBe('INSIGHTFRIEGHT');
  });
});
