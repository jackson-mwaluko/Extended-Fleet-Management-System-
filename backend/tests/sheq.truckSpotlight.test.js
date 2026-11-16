import { describe, expect, it } from 'vitest';
import { buildTruckSpotlight, spotlightSelection } from '../src/services/sheq/truckSpotlight.service.js';

const vehicles = [
  { id: 'v1', registrationNumber: 'T 111 AAA', assignedDriverId: 'd1' },
  { id: 'v2', registrationNumber: 'T 222 BBB', assignedDriverId: 'd2' },
  { id: 'v3', registrationNumber: 'T 333 CCC', assignedDriverId: 'd3' },
  { id: 'v4', registrationNumber: 'T 444 DDD', assignedDriverId: null },
  { id: 'v5', registrationNumber: 'T 555 EEE', assignedDriverId: 'd5' },
];
const driverNames = new Map([['d1', 'Asha M.'], ['d2', 'Peter K.'], ['d3', 'Musa A.'], ['d5', 'John P.']]);

const build = (over = {}) => buildTruckSpotlight({ vehicles, driverNames, ...over });
const byTruck = (items) => Object.fromEntries(items.map((i) => [i.truck, i]));

describe('one truck on the SHEQ card', () => {
  it('files a truck under the most serious thing about it', () => {
    const items = byTruck(build({
      // v1 has a defect AND an expired-training driver AND a hold: the defect leads.
      postTrips: [{ vehicleId: 'v1', status: 'SUBMITTED', defects: 2, critical: 1 }],
      holds: [{ vehicleId: 'v1', reportNumber: 'SHEQ-9' }, { vehicleId: 'v2', reportNumber: 'SHEQ-10', reason: 'Brake failure under investigation' }],
      awaitingTest: [{ vehicleId: 'v3', jobNumber: 'WS-77' }],
      expiredTrainingDriverIds: new Set(['d1', 'd5']),
    }));
    expect(items['T 111 AAA'].category).toBe('DEFECTS');
    expect(items['T 111 AAA'].reason).toMatch(/2 defects after the trip, 1 critical/);
    expect(items['T 222 BBB']).toMatchObject({ category: 'HOLD', driver: 'Peter K.' });
    expect(items['T 222 BBB'].reason).toMatch(/SHEQ-10 — Brake failure/);
    expect(items['T 333 CCC'].category).toBe('AWAITING_TEST');
    expect(items['T 555 EEE'].category).toBe('TRAINING');
    expect(items['T 444 DDD'].category).toBe('CLEAR');
  });

  it('gives each truck four checks that say what is wrong in a word or two', () => {
    const items = byTruck(build({
      postTrips: [{ vehicleId: 'v1', status: 'SUBMITTED', defects: 1, critical: 0 }, { vehicleId: 'v2', status: 'PENDING', defects: 0 }, { vehicleId: 'v3', status: 'SUBMITTED', defects: 0 }],
      holds: [{ vehicleId: 'v2' }],
      expiredTrainingDriverIds: new Set(['d3']),
      openCases: new Map([['v1', 2]]),
    }));
    expect(items['T 111 AAA'].checks).toEqual({
      postTrip: { ok: false, text: '1 defect' }, hold: { ok: true, text: 'No hold' },
      training: { ok: true, text: 'In date' }, cases: { ok: false, text: '2 open cases' },
    });
    expect(items['T 222 BBB'].checks.postTrip).toEqual({ ok: false, text: 'Checklist not done' });
    expect(items['T 222 BBB'].checks.hold).toEqual({ ok: false, text: 'On hold' });
    expect(items['T 333 CCC'].checks.postTrip).toEqual({ ok: true, text: 'Signed off clean' });
    expect(items['T 333 CCC'].checks.training).toEqual({ ok: false, text: 'Expired' });
    // A truck with no driver cannot be called trained.
    expect(items['T 444 DDD'].checks.training).toEqual({ ok: false, text: 'No driver' });
    expect(items['T 444 DDD'].driver).toBeNull();
  });

  it('lets the record with defects speak for a truck that has two open post-trip records', () => {
    const items = byTruck(build({ postTrips: [{ vehicleId: 'v1', status: 'PENDING', defects: 0 }, { vehicleId: 'v1', status: 'SUBMITTED', defects: 3, critical: 0 }] }));
    expect(items['T 111 AAA'].category).toBe('DEFECTS');
  });
});

describe('what the card rotates through', () => {
  it('keeps every flagged truck, worst first, and only a sample of the clear ones', () => {
    const items = build({
      holds: [{ vehicleId: 'v2' }],
      postTrips: [{ vehicleId: 'v3', status: 'SUBMITTED', defects: 1 }],
    });
    const selection = spotlightSelection(items, { clearSample: 1 });
    expect(selection.items.map((i) => i.category)).toEqual(['DEFECTS', 'HOLD', 'CLEAR']);
    expect(selection.counts).toMatchObject({ DEFECTS: 1, HOLD: 1, CLEAR: 3 });
    expect(selection.totalTrucks).toBe(5);
  });

  it('is empty for an empty fleet', () => {
    expect(spotlightSelection([])).toMatchObject({ items: [], totalTrucks: 0 });
  });
});

describe('trucks with reported parts', () => {
  const vehicles = [{ id: 'v1', registrationNumber: 'T 141 EQH' }, { id: 'v2', registrationNumber: 'T 222 BBB' }];
  const parts = new Map([['v1', { TRAILER_CONTAINER: { status: 'CRITICAL', openDefects: 1 }, CABIN_BODY: { status: 'WARNING', openDefects: 1 } }]]);

  it('files a truck whose only problem is a reported part under "Part reported", carrying the parts', () => {
    const [one, two] = buildTruckSpotlight({ vehicles, partStates: parts });
    expect(one).toMatchObject({ category: 'PARTS', reason: '2 parts of this truck reported with a problem.', parts: parts.get('v1') });
    expect(two).toMatchObject({ category: 'CLEAR', parts: null });
  });

  it('keeps the parts on a truck filed under something more serious, such as a hold', () => {
    const [one] = buildTruckSpotlight({ vehicles, partStates: parts, holds: [{ vehicleId: 'v1', reportNumber: 'SR-2026-000002' }] });
    expect(one.category).toBe('HOLD');
    expect(Object.keys(one.parts)).toEqual(['TRAILER_CONTAINER', 'CABIN_BODY']);
  });

  it('ranks a reported part after a hold and before a truck awaiting its test', () => {
    const items = buildTruckSpotlight({
      vehicles: [...vehicles, { id: 'v3', registrationNumber: 'T 333' }],
      partStates: parts, awaitingTest: [{ vehicleId: 'v3', jobNumber: 'WJ-1' }], holds: [{ vehicleId: 'v2' }],
    });
    expect(spotlightSelection(items).items.map((i) => i.category)).toEqual(['HOLD', 'PARTS', 'AWAITING_TEST']);
  });
});

describe('the case behind a truck on the card', () => {
  const vehicles = [{ id: 'v1', registrationNumber: 'T 141 EQH' }, { id: 'v2', registrationNumber: 'T 2' }, { id: 'v3', registrationNumber: 'T 3' }];
  it("is its hold's case, else its worst reported part's, else its high-risk journey's, and none when clear", () => {
    const items = buildTruckSpotlight({
      vehicles,
      holds: [{ vehicleId: 'v1', reportId: 'hold-case' }],
      partStates: new Map([
        ['v1', { CABIN_BODY: { status: 'WARNING', reportId: 'r1' } }],
        ['v2', { CABIN_BODY: { status: 'WARNING', reportId: 'r1' }, TRAILER_CONTAINER: { status: 'CRITICAL', reportId: 'r2' } }],
      ]),
    });
    expect(items.map((i) => i.caseId)).toEqual(['hold-case', 'r2', null]);
    expect(buildTruckSpotlight({ vehicles: [vehicles[2]], highRisk: [{ vehicleId: 'v3', reportId: 'risk' }] })[0].caseId).toBe('risk');
  });
});
