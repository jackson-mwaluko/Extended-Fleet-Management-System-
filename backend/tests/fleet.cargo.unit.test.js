import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  computeRevenue, computeVariance, computeDetention, exceedsVarianceThreshold,
  assertDateNotFuture, assertDateOnOrAfter,
} from '../src/services/fleet/cargoMoney.js';
import { resolveCargoRate, resolveRateForTrip } from '../src/services/fleet/cargoRate.service.js';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    cargoRate: { findMany: vi.fn() },
    fleetCargoSettings: { findUnique: vi.fn(), upsert: vi.fn() },
  },
}));

describe('cargoMoney', () => {
  it('computes loose cargo expected revenue', () => {
    expect(computeRevenue({ rate: 95, quantity: 32, rateBasis: 'PER_TON', containerSize: 'LOOSE' }).toNumber()).toBe(3040);
  });

  it('computes container revenue', () => {
    expect(computeRevenue({ rate: 2780, quantity: 1, rateBasis: 'PER_CONTAINER', containerSize: 'C40' }).toNumber()).toBe(2780);
  });

  it('computes variance tonnage and percent', () => {
    const v = computeVariance({ loadedTonnage: 32, deliveredTonnage: 31.5 });
    expect(v.varianceTonnage).toBe(0.5);
    expect(v.variancePercent).toBeCloseTo(1.5625, 3);
  });

  it('flags review when threshold exceeded', () => {
    expect(exceedsVarianceThreshold({
      loadedTonnage: 32,
      deliveredTonnage: 31,
      tonnageThreshold: 0.5,
      percentThreshold: 2,
    })).toBe(true);
  });

  it('computes detention with discount', () => {
    const d = computeDetention({ detentionDays: 3, ratePerDay: 100, discountPercent: 10 });
    expect(d.totalDetention).toBe(300);
    expect(d.amountAfterDiscount).toBe(270);
  });

  it('rejects future loading date', () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 2);
    expect(() => assertDateNotFuture(tomorrow, 'Loading date')).toThrow(/future/i);
  });

  it('requires offloaded date on or after loading date', () => {
    expect(() => assertDateOnOrAfter('2026-09-01', '2026-09-05', 'Offloaded date')).toThrow(/on or after/i);
  });
});

describe('resolveCargoRate', () => {
  beforeEach(async () => {
    const prisma = (await import('../src/config/prisma.js')).default;
    vi.clearAllMocks();
    prisma.cargoRate.findMany.mockResolvedValue([]);
  });

  it('rejects when no rate matches', async () => {
    await expect(resolveCargoRate({
      companyId: 'c1',
      clientId: 'cl1',
      cargoTypeId: 'cg1',
      loadingLocationId: 'l1',
      destinationLocationId: 'd1',
      containerSize: 'LOOSE',
    })).rejects.toThrow(/no approved cargo rate/i);
  });

  it('returns highest priority effective rate', async () => {
    const prisma = (await import('../src/config/prisma.js')).default;
    prisma.cargoRate.findMany.mockResolvedValue([
      { id: 'r2', priority: 2, effectiveFrom: new Date('2026-01-01'), effectiveTo: null, isActive: true, rate: 100, rateBasis: 'PER_TON', currency: 'USD' },
      { id: 'r1', priority: 1, effectiveFrom: new Date('2026-01-01'), effectiveTo: null, isActive: true, rate: 90, rateBasis: 'PER_TON', currency: 'USD' },
    ]);
    const rate = await resolveCargoRate({
      companyId: 'c1',
      clientId: 'cl1',
      cargoTypeId: 'cg1',
      loadingLocationId: 'l1',
      destinationLocationId: 'd1',
      containerSize: 'LOOSE',
      allocationDate: new Date('2026-09-01'),
    });
    expect(rate.id).toBe('r2');
  });
});

describe('resolveRateForTrip override authorization', () => {
  it('forbids rate override without manager permission', async () => {
    await expect(resolveRateForTrip(
      { companyId: 'c1', rateBasis: 'PER_TON', currency: 'USD' },
      { overrideRate: 120, overrideReason: 'Special deal', canOverride: false },
    )).rejects.toThrow(/Only authorized managers may override/);
  });

  it('requires reason when overriding rate', async () => {
    await expect(resolveRateForTrip(
      { companyId: 'c1', rateBasis: 'PER_TON', currency: 'USD' },
      { overrideRate: 120, overrideReason: '', canOverride: true },
    )).rejects.toThrow(/Rate override requires a reason/);
  });

  it('accepts authorized override with reason', async () => {
    const snap = await resolveRateForTrip(
      { companyId: 'c1', rateBasis: 'PER_TON', currency: 'USD' },
      { overrideRate: 120, overrideReason: 'Client contract', canOverride: true },
    );
    expect(snap.rate).toBe(120);
    expect(snap.rateOverrideReason).toBe('Client contract');
    expect(snap.overridden).toBe(true);
  });
});
