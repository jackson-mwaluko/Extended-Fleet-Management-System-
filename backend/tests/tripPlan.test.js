import { describe, expect, it, vi } from 'vitest';

const tx = vi.hoisted(() => ({
  $executeRaw: vi.fn(async () => 1),
  trip: { update: vi.fn() },
  tripStageTarget: { deleteMany: vi.fn(), createMany: vi.fn() },
  tripStop: { deleteMany: vi.fn(), createMany: vi.fn() },
  tripFuelPoint: { deleteMany: vi.fn(), createMany: vi.fn() },
  tripPlannedCharge: { deleteMany: vi.fn(), createMany: vi.fn() },
}));
vi.mock('../src/config/prisma.js', () => { const db = { $transaction: async (fn) => fn(tx) }; return { default: db, prisma: db }; });

const { mergeTargets, saveTripPlan, tripReportData } = await import('../src/services/fleet/tripPlan.service.js');
const { computeTripOverstay } = await import('../src/services/fleet/overstay.service.js');

describe('the trip plan', () => {
  it("lays the trip's own stage days over the route's", () => {
    const merged = mergeTargets([{ stage: 'BORDER', targetDays: 2 }, { stage: 'LOADING', targetDays: 1 }], [{ stage: 'BORDER', targetDays: 3 }]);
    expect(merged.find((t) => t.stage === 'BORDER').targetDays).toBe(3);
    expect(merged.find((t) => t.stage === 'LOADING').targetDays).toBe(1);
  });

  it("uses the trip's own overstay days before the route's", () => {
    const start = new Date('2026-11-01T00:00:00Z');
    const trip = { status: 'IN_TRANSIT', actualDeparture: start, planOverstayDays: 10 };
    const r = computeTripOverstay(trip, { overstayDays: 5 }, new Date('2026-11-08T00:00:00Z'));
    expect(r.overstayDays).toBe(10);
    expect(r.status).not.toBe('OVERSTAY');
  });

  it('saves each list it is given, and leaves the others alone', async () => {
    vi.clearAllMocks();
    await saveTripPlan({ id: 't1', companyId: 'c1' }, {
      overstayDays: 9,
      stages: [{ stage: 'BORDER', targetDays: 3 }, { stage: 'LOADING', targetDays: '' }],
      stops: [{ kind: 'OVERNIGHT', locationName: 'Mikumi', nights: 1 }],
      charges: [{ category: 'WEIGHBRIDGE', plannedAmount: 50000, location: 'Vigwaza' }, { category: 'FACILITATION', plannedAmount: 20000 }],
    }, 'u1');
    expect(tx.trip.update.mock.calls[0][0].data).toMatchObject({ planOverstayDays: 9, planUpdatedById: 'u1' });
    expect(tx.tripStageTarget.createMany.mock.calls[0][0].data).toEqual([expect.objectContaining({ stage: 'BORDER', targetDays: 3, tripId: 't1' })]);
    expect(tx.tripStop.createMany.mock.calls[0][0].data[0]).toMatchObject({ sequence: 1, kind: 'OVERNIGHT', locationName: 'Mikumi', nights: 1 });
    expect(tx.tripPlannedCharge.deleteMany).toHaveBeenCalledWith({ where: { tripId: 't1', source: 'MANUAL' } });
    expect(tx.tripPlannedCharge.createMany.mock.calls[0][0].data.map((c) => c.category)).toEqual(['WEIGHBRIDGE', 'FACILITATION']);
    expect(tx.tripFuelPoint.deleteMany).not.toHaveBeenCalled();
  });

  it('refuses a plan that does not make sense', async () => {
    await expect(saveTripPlan({ id: 't1', companyId: 'c1' }, { stops: [{ kind: 'REST', locationName: '' }] }, 'u1')).rejects.toThrow();
    await expect(saveTripPlan({ id: 't1', companyId: 'c1' }, { charges: [{ category: 'BRIBE', plannedAmount: 1 }] }, 'u1')).rejects.toThrow();
  });

  it('builds the full trip report: plan against actual', () => {
    const r = tripReportData({
      trip: { number: 'TR-1', status: 'IN_TRANSIT', origin: 'Dar', destination: 'Lusaka', truck: 'T100AAA', driver: 'Juma', currency: 'TZS' },
      route: { name: 'Dar–Lusaka' },
      plan: { distanceKm: 1900, overstayDays: 10, stages: [{ label: 'At border', description: 'Border in to out', targetDays: 3, actualDays: 4.25, status: 'LATE' }], fuelPoints: [{ locationName: 'Mbeya', expectedLitres: 300 }], stops: [{ kind: 'OVERNIGHT', locationName: 'Mikumi', nights: 1 }], charges: [{ category: 'WEIGHBRIDGE', plannedAmount: 50000, currency: 'TZS' }] },
      actual: { overstay: { status: 'ON_TRACK' }, fuelIssuedLitres: 280, expenses: [], fines: [] },
      totals: { plannedFuelLitres: 300, plannedCharges: 50000, spent: 62000, fines: 0, plannedNights: 1, chargeCompare: [{ category: 'WEIGHBRIDGE', planned: 50000, spent: 62000 }] },
    });
    expect(r.title).toBe('Trip Report — TR-1');
    expect(r.summary['Fuel planned / issued (L)']).toBe('300 / 280');
    expect(r.sections[0].rows[0]).toMatchObject({ planned: 3, actual: 4.3, status: 'Late' });
    expect(r.sections.find((s) => s.title.startsWith('Charges: planned')).rows[0].diff).toBe('TZS -12,000');
  });
});
