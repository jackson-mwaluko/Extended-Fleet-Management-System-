import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Workshop & Stores phase 4: SHEQ and Compliance opening workshop requests
 * through the one job intake, follow-ups when a job is released (Compliance,
 * insurance), fuel (fuel-loss to workshop, abnormal use, workshop fuel) and
 * the report building blocks (cost per km, downtime, parts, tyre life, budget).
 */
const P = vi.hoisted(() => ({}));
const calls = vi.hoisted(() => ({ jobs: [], notes: [] }));
vi.mock('../src/config/prisma.js', () => ({ default: P }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async (n) => { calls.notes.push(n); return null; }) }));
vi.mock('../src/services/approvals/chain.service.js', () => ({
  companyUsers: vi.fn(async (_companyId, roles) => [
    { id: 'u-ws', role: 'WORKSHOP_MANAGER' }, { id: 'u-comp', role: 'COMPLIANCE_MANAGER' }, { id: 'u-fin', role: 'FINANCE_MANAGER' }, { id: 'u-ops', role: 'OPERATIONS_MANAGER' },
  ].filter((u) => roles.includes(u.role))),
}));
vi.mock('../src/services/workshop/intake.service.js', () => ({
  createWorkshopJob: vi.fn(async (input) => {
    const found = calls.jobs.find((j) => j.source === input.source && j.sourceRef && j.sourceRef === input.sourceRef);
    if (found) return { job: found, created: false };
    const job = { id: `job${calls.jobs.length + 1}`, jobNumber: `WJ-0000${calls.jobs.length + 1}`, status: 'REPORTED', ...input };
    calls.jobs.push(job);
    return { job, created: true };
  }),
}));

const svc = await import('../src/services/workshop/integrations.service.js');
const rep = await import('../src/services/workshop/reports.service.js');
const actor = { id: 'u-sheq', role: 'SHEQ_OFFICER' };

beforeEach(() => {
  calls.jobs = []; calls.notes = [];
  for (const k of Object.keys(P)) delete P[k];
});

describe('SHEQ → workshop', () => {
  it('an NCR on a truck opens one SHEQ-released job card, however often it is sent', async () => {
    P.sheqQualityNcr = { findUnique: async () => ({ id: 'n1', companyId: 'c1', ncrNumber: 'NCR-2026-000004', relatedVehicleId: 'v1', relatedTripId: 't1', severity: 'SERIOUS', nonconformity: 'Brake lights not working' }) };
    const first = await svc.sheqWorkshopRequest('NCR', 'n1', {}, actor);
    expect(first.created).toBe(true);
    expect(first.job).toMatchObject({ companyId: 'c1', vehicleId: 'v1', source: 'SHEQ_NCR', sourceRef: 'NCR-2026-000004', sourceTripId: 't1', severity: 'HIGH', operationalImpact: 'RESTRICTED', safetyCritical: true, sheqReleaseRequired: true });
    expect(calls.notes.map((n) => n.userId)).toEqual(['u-ws']);
    const again = await svc.sheqWorkshopRequest('ncr', 'n1', {}, actor);
    expect(again.created).toBe(false);
    expect(calls.jobs).toHaveLength(1);
  });

  it('a corrective action needs the truck when its case names none; a passed inspection item does not go', async () => {
    P.correctiveAction = { findUnique: async () => ({ id: 'a1', companyId: 'c1', actionNumber: 'CA-000009', reportId: 'r1', priority: 'CRITICAL', description: 'Replace cracked mirror' }) };
    P.serviceReport = { findUnique: async () => ({ relatedVehicleId: null, severity: 'CRITICAL' }) };
    await expect(svc.sheqWorkshopRequest('CORRECTIVE_ACTION', 'a1', {}, actor)).rejects.toThrow(/Choose the truck/);
    const out = await svc.sheqWorkshopRequest('CORRECTIVE_ACTION', 'a1', { vehicleId: 'v9' }, actor);
    expect(out.job).toMatchObject({ vehicleId: 'v9', source: 'SHEQ_CORRECTIVE_ACTION', severity: 'CRITICAL', operationalImpact: 'GROUNDED' });

    P.inspectionFinding = { findUnique: async () => ({ id: 'f1', result: 'PASS', inspection: { companyId: 'c1', inspectionNumber: 'INS-1' } }) };
    await expect(svc.sheqWorkshopRequest('INSPECTION_FINDING', 'f1', { vehicleId: 'v1' }, actor)).rejects.toThrow(/Only a failed/);
    await expect(svc.sheqWorkshopRequest('SOMETHING', 'x', {}, actor)).rejects.toThrow(/NCR, a corrective action/);
  });

  it('maps SHEQ severities to workshop severities', () => {
    expect(['MINOR', 'MODERATE', 'SERIOUS', 'CRITICAL', undefined].map(svc.workshopSeverity)).toEqual(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL', 'MEDIUM']);
  });
});

describe('Compliance and insurance', () => {
  it('a failed inspection on a compliance document opens a trip-blocking job', async () => {
    P.vehicle = { findUnique: async () => ({ id: 'v1', companyId: 'c1' }) };
    P.complianceDocument = { findUnique: async () => ({ id: 'd1', vehicleId: 'v1', typeCode: 'ROAD_WORTHINESS', kind: 'INSPECTION' }) };
    await expect(svc.complianceWorkshopRequest({ vehicleId: 'v1' }, actor)).rejects.toThrow(/what failed/);
    const { job } = await svc.complianceWorkshopRequest({ vehicleId: 'v1', documentId: 'd1', defect: 'Steering play' }, actor);
    expect(job).toMatchObject({ source: 'COMPLIANCE', sourceRef: 'DOC:d1', operationalImpact: 'TRIP_BLOCKER', severity: 'HIGH', description: 'road worthiness: Steering play' });
  });

  it('on release, Compliance hears about a compliance repair and the claim handlers about an insured one', async () => {
    P.vehicle = { findUnique: async () => ({ registrationNumber: 'T 100 AAA' }) };
    P.complianceDocument = { findMany: async () => [] };
    P.insuranceClaim = { findFirst: async () => ({ id: 'cl1', number: 'CLM-2026-0001', createdById: 'u-maker' }) };
    P.workshopJob = { findUnique: async () => ({ totalCost: 450000, currency: 'TZS' }) };
    const out = await svc.onJobReleased({ id: 'j1', companyId: 'c1', vehicleId: 'v1', jobNumber: 'WJ-00001', source: 'COMPLIANCE' });
    expect(out).toEqual({ compliance: 1, insurance: 3 });
    const comp = calls.notes.find((n) => n.userId === 'u-comp' && /repair done/.test(n.title));
    expect(comp.message).toMatch(/Continue the inspection or certification/);
    const claim = calls.notes.filter((n) => /Insured repair finished/.test(n.title));
    expect(claim.map((n) => n.userId).sort()).toEqual(['u-comp', 'u-fin', 'u-maker']);
    expect(claim[0]).toMatchObject({ link: '/compliance/insurance?claim=cl1' });
    expect(claim[0].message).toMatch(/TZS 450,000/);
  });

  it('an ordinary repair with no inspection gaps and no claim tells nobody extra', async () => {
    P.vehicle = { findUnique: async () => ({ registrationNumber: 'T 1' }) };
    P.complianceDocument = { findMany: async () => [] };
    P.insuranceClaim = { findFirst: async () => null };
    expect(await svc.onJobReleased({ id: 'j1', companyId: 'c1', vehicleId: 'v1', jobNumber: 'WJ-1', source: 'WORKSHOP' })).toEqual({ compliance: 0, insurance: 0 });
    expect(calls.notes).toHaveLength(0);
  });
});

describe('fuel', () => {
  it('a fuel-loss case sent to the workshop opens a fuel-system job once', async () => {
    const c = { companyId: 'c1', vehicleId: 'v1', number: 'FLR-2026-0003', tripNumber: 'TRP-7', tripId: 't7', excessLitres: 85 };
    const job = await svc.fuelLossToWorkshop(c, actor);
    expect(job).toMatchObject({ source: 'FUEL_LOSS', sourceRef: 'FLR-2026-0003', sourceTripId: 't7', category: 'FUEL_SYSTEM' });
    expect(job.description).toMatch(/85 L above expected/);
    await svc.fuelLossToWorkshop(c, actor);
    expect(calls.jobs).toHaveLength(1);
    expect(await svc.fuelLossToWorkshop({ ...c, vehicleId: null }, actor)).toBeNull();
  });

  it('flags trucks well below the fleet km/L', () => {
    const rows = [{ key: 'a', kmPerL: 3.0 }, { key: 'b', kmPerL: 2.0 }, { key: 'c', kmPerL: null }, { key: 'd', kmPerL: 2.4 }];
    expect(svc.abnormalTrucks(rows, 3.0).map((r) => r.key)).toEqual(['b']);
    expect(svc.abnormalTrucks(rows, null)).toEqual([]);
  });

  it('records workshop fuel against the job, apart from trip fuel', async () => {
    const created = [];
    P.fuelTransaction = { create: async ({ data }) => { created.push(data); return { id: 'f1', ...data }; } };
    const job = { id: 'j1', companyId: 'c1', vehicleId: 'v1', currency: 'TZS', status: 'UNDER_REPAIR' };
    await expect(svc.recordWorkshopFuel(job, { litres: 0, pricePerLitre: 3000 }, actor)).rejects.toThrow(/litres/);
    await expect(svc.recordWorkshopFuel(job, { litres: 20 }, actor)).rejects.toThrow(/price/);
    await expect(svc.recordWorkshopFuel({ ...job, status: 'RELEASED' }, { litres: 20, pricePerLitre: 3000 }, actor)).rejects.toThrow(/closed/);
    await svc.recordWorkshopFuel(job, { litres: 20, pricePerLitre: 3150.5 }, actor);
    expect(created[0]).toMatchObject({ purpose: 'WORKSHOP', workshopJobId: 'j1', vehicleId: 'v1', litres: 20, totalAmount: 63010 });
    expect(created[0].tripId).toBeUndefined();
  });
});

describe('workshop reports', () => {
  const from = new Date('2026-10-01T00:00:00Z'); const to = new Date('2026-12-31T23:59:59Z'); const now = new Date('2026-12-13T00:00:00Z');

  it('km from odometer readings and cost per km per truck, in one currency', () => {
    const km = rep.kmByVehicle([{ vehicleId: 'v1', odometer: 100000 }, { vehicleId: 'v1', odometer: 112000 }, { vehicleId: 'v2', odometer: 5000 }, { vehicleId: 'v2', odometer: null }]);
    expect(km.get('v1')).toBe(12000);
    expect(km.get('v2')).toBe(0);
    const jobs = [
      { vehicleId: 'v1', labourCost: 100000, partsCost: 500000, totalCost: 600000, currency: 'TZS', createdAt: '2026-11-01', releasedAt: '2026-11-04', status: 'RELEASED' },
      { vehicleId: 'v1', labourCost: 0, partsCost: 0, totalCost: 900, currency: 'USD', createdAt: '2026-11-10', status: 'RELEASED', releasedAt: '2026-11-11' },
      { vehicleId: 'v2', labourCost: 50000, partsCost: 0, totalCost: 50000, currency: 'TZS', createdAt: '2026-12-11', releasedAt: null, status: 'UNDER_REPAIR' },
    ];
    const rows = rep.costPerVehicle(jobs, km, { from, to, now, currency: 'TZS' });
    expect(rows[0]).toMatchObject({ vehicleId: 'v1', jobs: 1, total: 600000, km: 12000, costPerKm: 50, downtimeDays: 3 });
    expect(rows[1]).toMatchObject({ vehicleId: 'v2', total: 50000, km: null, costPerKm: null, downtimeDays: 2 });
  });

  it('downtime is clipped to the period', () => {
    expect(rep.downtimeDays({ createdAt: '2026-09-25', releasedAt: '2026-10-03', status: 'RELEASED' }, from, to, now)).toBe(2);
    expect(rep.downtimeDays({ createdAt: '2026-12-10', status: 'DIAGNOSIS' }, from, to, now)).toBe(3);
  });

  it('parts used are issues less returns, by item and by truck', () => {
    const out = rep.partsUsed([
      { itemId: 'pad', kind: 'ISSUE', qty: -4, totalCost: -400, vehicleId: 'v1' },
      { itemId: 'pad', kind: 'RETURN', qty: 1, totalCost: 100, vehicleId: 'v1' },
      { itemId: 'oil', kind: 'ISSUE', qty: -10, totalCost: -80000, vehicleId: 'v2' },
    ], (id) => ({ pad: 'Brake pad', oil: 'Oil' }[id])); // signed exactly as Stores writes them: issues negative, returns positive
    expect(out.byItem).toEqual([{ itemId: 'oil', name: 'Oil', qty: 10, cost: 80000 }, { itemId: 'pad', name: 'Brake pad', qty: 3, cost: 300 }]);
    expect(out.byVehicle.map((v) => [v.vehicleId, v.cost])).toEqual([['v2', 80000], ['v1', 300]]);
  });

  it('tyre life by brand from the fit/remove history', () => {
    const ev = (action, odometer, day) => ({ action, odometer, createdAt: new Date(`2026-0${day}-01`) });
    const out = rep.tyreLife(
      [{ id: 't1', brand: 'Michelin', status: 'SCRAP', cost: 900000 }, { id: 't2', brand: 'Michelin', status: 'IN_USE', cost: null }],
      new Map([['t1', [ev('FITTED', 100000, 1), ev('REMOVED', 160000, 5)]], ['t2', [ev('FITTED', 50000, 2)]]]),
    );
    expect(out).toEqual([{ brand: 'Michelin', tyres: 2, scrapped: 1, totalKm: 60000, avgKm: 30000, costPerKm: 15 }]);
  });

  it('budget vs actual by month, a month override beating the monthly figure', () => {
    const months = rep.monthsBetween(from, to);
    expect(months).toEqual(['2026-10', '2026-11', '2026-12']);
    const out = rep.budgetVsActual({ monthly: 1000000, months: { '2026-12': 2000000 } }, months, new Map([['2026-10', 800000], ['2026-11', 1200000]]));
    expect(out.rows.map((r) => [r.month, r.budget, r.actual, r.variance])).toEqual([['2026-10', 1000000, 800000, -200000], ['2026-11', 1000000, 1200000, 200000], ['2026-12', 2000000, 0, -2000000]]);
    expect(out.total).toEqual({ budget: 4000000, actual: 2000000, variance: -2000000, usedPct: 50 });
    expect(rep.budgetVsActual(null, months, new Map()).total.budget).toBeNull();
  });

  it('saves a budget only with sensible figures', async () => {
    const saved = [];
    P.setting = { upsert: async (a) => { saved.push(a); return a; } };
    await expect(rep.saveBudget('c1', { monthly: -5 })).rejects.toThrow(/zero or more/);
    await expect(rep.saveBudget('c1', { months: { '2026-1': 5 } })).rejects.toThrow(/YYYY-MM/);
    const v = await rep.saveBudget('c1', { currency: 'TZS', monthly: '1500000', months: { '2026-12': 2000000, '2027-01': '' } }, { id: 'u1' });
    expect(v).toMatchObject({ currency: 'TZS', monthly: 1500000, months: { '2026-12': 2000000 } });
    expect(saved[0].where).toEqual({ key: 'workshop.budget.c1' });
  });
});

describe('road patrol, roadside assistance and ETAs', () => {
  const vehicle = { id: 'v1', companyId: 'c1', registrationNumber: 'T 100 AAA' };

  it('an unroadworthy road patrol finding opens one trip-blocking job; a clean one opens none', async () => {
    expect(svc.patrolImpact({ roadworthy: false })).toBe('TRIP_BLOCKER');
    expect(svc.patrolImpact({ roadworthy: false, escalated: true })).toBe('GROUNDED');
    expect(svc.patrolImpact({ mechanicalConcern: true })).toBe('MONITOR');
    expect(await svc.roadPatrolToWorkshop({ id: 'i0', roadworthy: true, mechanicalConcern: false }, vehicle, null, actor)).toBeNull();
    const job = await svc.roadPatrolToWorkshop({ id: 'i1', roadworthy: false, issueText: 'Brakes: unsafe', driverId: 'd1' }, vehicle, { id: 't1' }, actor);
    expect(job).toMatchObject({ source: 'ROAD_PATROL', sourceRef: 'i1', operationalImpact: 'TRIP_BLOCKER', severity: 'HIGH', safetyCritical: true, sourceTripId: 't1', sourceDriverId: 'd1' });
    expect(calls.notes.map((n) => n.userId).sort()).toEqual(['u-ops', 'u-ws']);
    await svc.roadPatrolToWorkshop({ id: 'i1', roadworthy: false }, vehicle, null, actor);
    expect(calls.jobs).toHaveLength(1);
  });

  it('a driver breakdown call opens a grounded breakdown job tied to the trip, once', async () => {
    const updates = [];
    P.workshopJob = { findFirst: async () => null, update: async (a) => { updates.push(['job', a.data]); return a; } };
    P.vehicle = { update: async (a) => { updates.push(['vehicle', a.data]); return a; } };
    const row = { id: 'a1', reference: 'RA-1', assistanceType: 'BREAKDOWN', locationText: 'Mikumi', description: 'Engine stopped', driverId: 'd1' };
    const out = await svc.assistanceToWorkshop(row, vehicle, { id: 't1', number: 'TRP-9' }, { id: 'u-drv', role: 'DRIVER' });
    expect(out.created).toBe(true);
    expect(out.job).toMatchObject({ source: 'ROADSIDE_ASSISTANCE', sourceRef: 'a1', operationalImpact: 'GROUNDED', sourceTripId: 't1', sourceDriverId: 'd1', description: 'Breakdown at Mikumi: Engine stopped' });
    expect(updates[0][1].breakdown).toMatchObject({ location: 'Mikumi', tripNumber: 'TRP-9', assistanceRef: 'RA-1', roadside: false });
    expect(updates[1]).toEqual(['vehicle', { status: 'BREAKDOWN' }]);
    expect(await svc.assistanceToWorkshop({ ...row, assistanceType: 'ACCIDENT' }, vehicle, null, actor)).toBeNull();
    // A breakdown already open on the truck is used, not a second one.
    P.workshopJob.findFirst = async () => ({ id: 'jx', jobNumber: 'WJ-00099' });
    expect(await svc.assistanceToWorkshop({ ...row, id: 'a2', assistanceType: 'TYRE' }, vehicle, null, actor)).toEqual({ job: { id: 'jx', jobNumber: 'WJ-00099' }, created: false });
    expect(calls.jobs).toHaveLength(1);
  });

  it('describes an ETA set, moved and cleared', () => {
    const job = { jobNumber: 'WJ-00001' };
    expect(svc.etaMessage(job, null, '2026-12-20T17:00:00Z', 'T 1').title).toBe('Expected back 20 Dec 2026 · T 1');
    expect(svc.etaMessage(job, '2026-12-20T17:00:00Z', '2026-12-23T17:00:00Z', 'T 1')).toEqual({ title: 'ETA moved out · T 1', message: 'WJ-00001: now expected ready on 23 Dec 2026 (was 20 Dec 2026).' });
    expect(svc.etaMessage(job, '2026-12-20T17:00:00Z', '2026-12-18T17:00:00Z').title).toBe('ETA brought forward · WJ-00001');
    expect(svc.etaMessage(job, '2026-12-20T17:00:00Z', null).title).toMatch(/ETA cleared/);
    expect(svc.daysIn({ createdAt: '2026-12-10T00:00:00Z', releasedAt: '2026-12-13T12:00:00Z' })).toBe(3.5);
  });

  it('tells the workshop and Operations about job cards past their ETA', async () => {
    P.workshopJob = { findMany: async () => [{ id: 'j1', companyId: 'c1', vehicleId: 'v1', jobNumber: 'WJ-00001', expectedReadyAt: new Date('2026-12-10T17:00:00Z'), status: 'WAITING_FOR_PARTS' }] };
    P.vehicle = { findMany: async () => [{ id: 'v1', registrationNumber: 'T 100 AAA' }] };
    const out = await svc.runWorkshopEtaSweep({ now: new Date('2026-12-13T08:00:00Z') });
    expect(out).toEqual({ late: 1 });
    expect(calls.notes.map((n) => n.userId).sort()).toEqual(['u-ops', 'u-ws']);
    expect(calls.notes[0]).toMatchObject({ title: 'Past its ETA: T 100 AAA', link: '/workshop/issues?job=j1' });
    expect(calls.notes[0].message).toMatch(/2 days late\) and is still waiting for parts/);
    expect(calls.notes[0].onceSince).toBeInstanceOf(Date);
  });

  it('on release of a road patrol repair, Compliance and the patrol officer hear', async () => {
    P.vehicle = { findUnique: async () => ({ registrationNumber: 'T 100 AAA' }) };
    P.complianceDocument = { findMany: async () => [] };
    P.roadPatrolInspection = { findUnique: async () => ({ officerId: 'u-patrol' }) };
    P.insuranceClaim = { findFirst: async () => null };
    const out = await svc.onJobReleased({ id: 'j1', companyId: 'c1', vehicleId: 'v1', jobNumber: 'WJ-00001', source: 'ROAD_PATROL', sourceRef: 'i1' });
    expect(out).toMatchObject({ compliance: 1, patrol: 1, insurance: 0 });
    expect(calls.notes.find((n) => n.userId === 'u-patrol').title).toBe('T 100 AAA: your road patrol finding was repaired');
  });
});

describe('stage escalation, depot fuel and the Finance budget card', () => {
  it('escalates by how far over the stage limit a job is', () => {
    const now = new Date('2026-12-13T12:00:00Z');
    expect(svc.stageEscalation('2026-12-13T00:00:00Z', 24, now)).toBeNull();
    expect(svc.stageEscalation('2026-12-12T06:00:00Z', 24, now)).toEqual({ level: 1, hours: 30 });
    expect(svc.stageEscalation('2026-12-10T12:00:00Z', 24, now)).toEqual({ level: 2, hours: 72 });
    expect(svc.stageEscalation('2026-12-01T00:00:00Z', 0, now)).toBeNull();
  });

  it('the hourly sweep tells the owners, and the GM and Operations when twice over', async () => {
    P.workshopJob = { findMany: async () => [
      { id: 'j1', companyId: 'c1', vehicleId: 'v1', jobNumber: 'WJ-1', status: 'WAITING_FOR_PARTS', createdAt: new Date('2026-12-01'), updatedAt: new Date('2026-12-12') },
      { id: 'j2', companyId: 'c1', vehicleId: 'v1', jobNumber: 'WJ-2', status: 'AWAITING_PAYMENT', createdAt: new Date('2026-12-01'), updatedAt: new Date('2026-12-01') },
    ] };
    P.workshopJobStatusHistory = { findMany: async () => [{ jobId: 'j1', toStatus: 'WAITING_FOR_PARTS', createdAt: new Date('2026-12-09T08:00:00Z') }] };
    P.vehicle = { findMany: async () => [{ id: 'v1', registrationNumber: 'T 100 AAA' }] };
    P.setting = { findUnique: async () => null };
    const out = await svc.runStageEscalationSweep({ now: new Date('2026-12-13T08:00:00Z') });
    expect(out).toEqual({ escalated: 2 });
    // j1: 96 h waiting for parts, limit 72 → level 1, workshop leads only.
    const j1 = calls.notes.filter((n) => n.link.endsWith('j1'));
    expect(j1.map((n) => n.userId)).toEqual(['u-ws']);
    expect(j1[0].title).toBe('Stuck: T 100 AAA · waiting for parts');
    // j2: 12 days waiting for a garage's payment, limit 48 → level 2: Finance, then the GM and Operations.
    const j2 = calls.notes.filter((n) => n.link.endsWith('j2'));
    expect(j2.map((n) => n.userId).sort()).toEqual(['u-fin', 'u-ops', 'u-ws']);
    expect(j2[0]).toMatchObject({ severity: 'CRITICAL', title: 'Escalated: T 100 AAA · awaiting payment' });
  });

  it('this month\'s maintenance budget for the Finance dashboard', async () => {
    P.setting = { findUnique: async () => ({ value: JSON.stringify({ currency: 'TZS', monthly: 1000000, months: {} }) }) };
    P.workshopJob = { groupBy: async () => [{ currency: 'TZS', _sum: { totalCost: 600000 }, _count: { _all: 3 } }, { currency: 'USD', _sum: { totalCost: 100 }, _count: { _all: 1 } }], count: async ({ where }) => (where.status === 'AWAITING_PAYMENT' ? 1 : 4) };
    P.fuelTransaction = { groupBy: async () => [{ currency: 'TZS', _sum: { totalAmount: 62000 } }] };
    const m = await rep.maintenanceBudgetSummary('c1', new Date('2026-12-13T08:00:00Z'));
    expect(m).toEqual({ month: '2026-12', currency: 'TZS', budget: 1000000, actual: 662000, variance: -338000, usedPct: 66, budgetSet: true, openJobs: 4, awaitingGaragePayment: 1 });
    expect(await rep.maintenanceBudgetSummary(null)).toBeNull();
  });
});
