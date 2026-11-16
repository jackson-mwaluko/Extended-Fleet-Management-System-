import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {} }));
const { combinationIssues, combinationItems, combinationStatus, summarizeCombinations } = await import('../src/services/fleet/complianceCombinations.service.js');

const item = (typeCode, label, status, daysLeft = 100, required = true) => ({ typeCode, label, status, daysLeft, required });
const asset = (items, extra = {}) => ({ id: Math.random().toString(36).slice(2), overallStatus: 'COMPLIANT', items, ...extra });

describe('a truck, its trailer and its driver as one combination', () => {
  it('counts only required documents, each tagged with whose it is', () => {
    const items = combinationItems({ truck: asset([item('INSURANCE', 'Insurance Expiry', 'VALID')]), trailer: null, driver: asset([item('MEDICAL', 'Medical', 'MISSING', null, false)]) });
    expect(items).toEqual([expect.objectContaining({ ownerType: 'VEHICLE', typeCode: 'INSURANCE' })]);
  });

  it('is fully compliant when everything is in date', () => {
    const r = combinationStatus({ truck: asset([item('INSURANCE', 'Insurance Expiry', 'VALID')]), trailer: asset([item('C28', 'C28 Expiry', 'VALID')]), driver: asset([]) });
    expect(r).toMatchObject({ status: 'COMPLIANT', readiness: 100, issues: [] });
  });

  it('is expiring soon when something runs out, and says what', () => {
    const r = combinationStatus({ truck: asset([item('INSURANCE', 'Insurance Expiry', 'VALID')]), trailer: asset([]), driver: asset([item('PDP', 'PDP', 'EXPIRING', 14)]) });
    expect(r.status).toBe('EXPIRING');
    expect(r.readiness).toBe(50);
    expect(r.issues.map((i) => i.text)).toEqual(['Driver PDP (14 days)']);
  });

  it('is not compliant when a document is out, the worst named first', () => {
    const r = combinationStatus({
      truck: asset([item('FITNESS', 'Truck Fitness', 'EXPIRING', 20)]),
      trailer: asset([item('INSURANCE', 'Insurance Expiry', 'EXPIRED', -3), item('C28', 'C28 Expiry', 'MISSING', null)]),
      driver: asset([]),
    });
    expect(r.status).toBe('NOT_COMPLIANT');
    expect(r.issues.map((i) => i.text)).toEqual(['Trailer Insurance (Expired)', 'Trailer C28 (Missing)', 'Truck Truck Fitness (20 days)']);
  });

  it('is incomplete without a trailer or a driver, whatever its papers', () => {
    expect(combinationStatus({ truck: asset([]), trailer: null, driver: asset([]) }).status).toBe('INCOMPLETE');
    expect(combinationStatus({ truck: asset([]), trailer: asset([]), driver: null }).status).toBe('INCOMPLETE');
  });

  it('sums up the fleet: statuses, local and transit readiness, and which asset holds them back', () => {
    const rows = [
      { status: 'COMPLIANT', local: { eligible: true }, transit: { eligible: true }, truck: { status: 'COMPLIANT' }, trailer: { status: 'COMPLIANT' }, driver: { status: 'COMPLIANT' } },
      { status: 'NOT_COMPLIANT', local: { eligible: true }, transit: { eligible: false }, truck: { status: 'COMPLIANT' }, trailer: { status: 'EXPIRED' }, driver: { status: 'COMPLIANT' } },
      { status: 'INCOMPLETE', local: { eligible: false }, transit: { eligible: false }, truck: { status: 'MISSING' }, trailer: null, driver: null },
      { status: 'EXPIRING', local: { eligible: true }, transit: { eligible: true }, truck: { status: 'EXPIRING' }, trailer: { status: 'COMPLIANT' }, driver: { status: 'COMPLIANT' } },
    ];
    const s = summarizeCombinations(rows);
    expect(s).toMatchObject({ total: 4, COMPLIANT: 1, EXPIRING: 1, NOT_COMPLIANT: 1, INCOMPLETE: 1, readinessPercent: 25 });
    expect(s.local).toEqual({ ready: 3, percent: 75 });
    expect(s.transit).toEqual({ ready: 2, percent: 50 });
    expect(s.nonCompliantBy).toEqual({ trucks: { count: 1, percent: 25 }, trailers: { count: 1, percent: 25 }, drivers: { count: 0, percent: 0 } });
  });

  it('names nothing when nothing is wrong', () => {
    expect(combinationIssues([item('X', 'X', 'VALID')])).toEqual([]);
  });
});
