import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * The upgraded job card on an in-memory database: labour per technician
 * (labour cost = the lines' total), estimate vs actual with a one-off overrun
 * notice, the final inspection gating completion (and recording the meters),
 * waiting for an outside garage's payment, engine-hours maintenance, the
 * life of a serialized tyre or battery, and a breakdown tied to its trip.
 */
const P = vi.hoisted(() => ({}));
const db = vi.hoisted(() => ({ seq: 0 }));
vi.mock('../src/config/prisma.js', () => ({ default: P }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async () => null) }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => null) }));
vi.mock('../src/services/approvals/chain.service.js', () => ({
  companyUsers: vi.fn(async (companyId, roles) => db.users.filter((u) => roles.includes(u.role))),
}));

const TABLES = {
  workshopJob: 'jobs', workshopPart: 'parts', workshopLabour: 'labour', setting: 'settings', vehicle: 'vehicles', employee: 'employees',
  maintenancePlan: 'plans', tyre: 'tyres', battery: 'batteries', componentEvent: 'events', trip: 'trips', vendor: 'vendors', user: 'users',
};
const num = (v) => (v && typeof v === 'object' && 'toNumber' in v ? v.toNumber() : v);
function match(row, w = {}) {
  return Object.entries(w).every(([k, v]) => {
    if (v === undefined) return true;
    const val = row[k];
    if (v === null) return val == null;
    if (typeof v === 'object' && !(v instanceof Date)) {
      if ('in' in v && !v.in.includes(val)) return false;
      if ('not' in v && (v.not === null ? val == null : val === v.not)) return false;
      return true;
    }
    return val === v;
  });
}
function install() {
  for (const [delegate, name] of Object.entries(TABLES)) {
    const key = (r) => (name === 'settings' ? r.key : r.id);
    P[delegate] = {
      findUnique: async ({ where }) => { const r = db[name].find((x) => key(x) === (where.id ?? where.key)); return r ? { ...r } : null; },
      findFirst: async ({ where = {} } = {}) => { const r = db[name].filter((x) => match(x, where)).at(-1); return r ? { ...r } : null; },
      findMany: async ({ where = {} } = {}) => db[name].filter((x) => match(x, where)).map((x) => ({ ...x })),
      create: async ({ data }) => { const row = { id: `${name}${(db.seq += 1)}`, createdAt: new Date(Date.now() + db.seq), ...data }; db[name].push(row); return { ...row }; },
      update: async ({ where, data }) => { const r = db[name].find((x) => key(x) === (where.id ?? where.key)); Object.entries(data).forEach(([k, v]) => { r[k] = num(v); }); return { ...r }; },
      updateMany: async ({ where, data }) => { const rows = db[name].filter((x) => match(x, where)); rows.forEach((r) => Object.assign(r, data)); return { count: rows.length }; },
      deleteMany: async ({ where }) => { const before = db[name].length; db[name] = db[name].filter((x) => !match(x, where)); return { count: before - db[name].length }; },
      upsert: async ({ where, create, update }) => { const r = db[name].find((x) => key(x) === where.key); if (r) { Object.assign(r, update); return r; } db[name].push({ ...create }); return create; },
    };
  }
  P.$transaction = async (fn) => fn(P);
}

const svc = await import('../src/services/workshop/jobCard.service.js');
const comp = await import('../src/services/workshop/components.service.js');
const { dueStatus, rollForward } = await import('../src/services/workshop/maintenance.service.js');
const { canJobTransition } = await import('../src/services/workshop/job.service.js');
const { notify } = await import('../src/services/notification.service.js');

const mgr = { id: 'u-wsm', role: 'WORKSHOP_MANAGER' };
const job = () => db.jobs.find((j) => j.id === 'job1');
const allItems = (ok = true) => svc.DEFAULT_INSPECTION_ITEMS.map((i) => ({ code: i.code, ok }));

beforeEach(() => {
  db.seq = 0;
  for (const name of Object.values(TABLES)) db[name] = [];
  db.users.push(mgr, { id: 'u-fin', role: 'FINANCE_MANAGER' });
  db.vehicles.push({ id: 'v1', companyId: 'c1', registrationNumber: 'T 100 AAA', currentOdometer: 120000, engineHours: 4000 });
  db.employees.push({ id: 'e1', companyId: 'c1', firstName: 'Juma', lastName: 'Fundi' });
  db.jobs.push({ id: 'job1', companyId: 'c1', vehicleId: 'v1', jobNumber: 'WJ-2026-000001', status: 'UNDER_REPAIR', labourCost: 0, partsCost: 0, totalCost: 0, currency: 'TZS', vendorId: null });
  db.parts.push({ id: 'p1', jobId: 'job1', totalCost: 30000 });
  db.settings.push({ key: 'workshop.jobCard.c1', value: JSON.stringify({ labourRate: 10000 }) });
  install();
  notify.mockClear();
});

describe('rules', () => {
  it('requires the final inspection to be recorded after the latest SHEQ send-back', () => {
    const sheqReturnedAt = new Date('2026-12-15T10:00:00Z');
    const inspection = (at) => ({ sheqReturnedAt, finalInspection: { at, passed: true } });
    expect(svc.completionCheck(inspection('2026-12-15T09:59:59Z'))).toMatchObject({ ok: false, needsFreshInspection: true });
    expect(svc.completionCheck(inspection('2026-12-15T10:00:01Z'))).toEqual({ ok: true });
    expect(svc.completionCheck(inspection('2026-12-15T09:59:59Z'), { requireFinalInspection: false })).toEqual({ ok: true });
  });

  it('totals labour, compares the estimate, and judges the inspection', () => {
    expect(svc.labourTotals([{ cost: 20000, hours: 2 }, { cost: 15000, hours: 1.5, internal: false }])).toEqual({ cost: 35000, hours: 3.5, internal: 20000 });
    const v = svc.estimateVariance({ total: 100000, labourCost: 40000, partsCost: 60000 }, { labourCost: 50000, partsCost: 61000, totalCost: 111000 }, 10);
    expect(v).toMatchObject({ diff: 11000, pct: 11, over: true });
    expect(svc.estimateVariance({ total: 100000 }, { totalCost: 110000 }, 10).over).toBe(false);
    expect(svc.estimateVariance(null, {})).toBeNull();
    expect(svc.inspectionResult([{ code: 'A', label: 'Brakes', ok: true }], true).passed).toBe(true);
    expect(svc.inspectionResult([{ code: 'A', label: 'Brakes', ok: true }], false).passed).toBe(false);
    expect(svc.inspectionResult([{ code: 'A', label: 'Brakes', ok: false }]).failed).toEqual(['Brakes']);
    expect(svc.completionCheck({}).ok).toBe(false);
    expect(svc.completionCheck({ finalInspection: { passed: false, failed: ['Brakes'] } }).reason).toMatch(/did not pass: Brakes/);
    expect(svc.completionCheck({}, { requireFinalInspection: false }).ok).toBe(true);
    expect(svc.paymentHoldCheck({ status: 'UNDER_REPAIR' }).ok).toBe(false);
    expect(svc.paymentHoldCheck({ status: 'UNDER_REPAIR', vendorId: 'g1' }).ok).toBe(true);
    expect(canJobTransition('UNDER_REPAIR', 'AWAITING_PAYMENT')).toBe(true);
    expect(canJobTransition('AWAITING_PAYMENT', 'COMPLETED')).toBe(true);
    expect(canJobTransition('REPORTED', 'AWAITING_PAYMENT')).toBe(false);
  });

  it('plans maintenance on engine hours as well as km and days', () => {
    const plan = { intervalHours: 500, lastServiceHours: 3600, leadHours: 50 };
    expect(dueStatus(plan, { engineHours: 4000 }).status).toBe('OK');
    expect(dueStatus(plan, { engineHours: 4060 })).toMatchObject({ status: 'DUE_SOON', dueInHours: 40, nextDueHours: 4100 });
    expect(dueStatus(plan, { engineHours: 4150 }).reasons).toEqual(['Overdue by 50 engine hours']);
    expect(dueStatus({ intervalHours: 500 }, { engineHours: 10 }).status).toBe('DUE');
    expect(rollForward(plan, { engineHours: 4150, date: new Date('2026-12-01') })).toMatchObject({ lastServiceHours: 4150 });
    expect(rollForward({ lastServiceKm: 1 }, { odometer: 2 })).not.toHaveProperty('lastServiceHours');
  });
});

describe('labour and estimate', () => {
  it('books technicians\' hours at the rate, keeps labour cost equal to the lines, and warns once on an overrun', async () => {
    await svc.saveEstimate(job(), { labourHours: 2, partsCost: 30000 }, mgr);
    expect(job().estimate).toMatchObject({ labourCost: 20000, total: 50000, revision: 1 });
    await expect(svc.addLabour(job(), { technicianName: '', hours: 2 }, mgr)).rejects.toThrow(/Choose the technician/);
    const { job: after } = await svc.addLabour(job(), { technicianId: 'e1', hours: 2 }, mgr);
    expect(db.labour[0]).toMatchObject({ technicianName: 'Juma Fundi', internal: true, rate: 10000, cost: 20000 });
    expect(after).toMatchObject({ labourCost: 20000, partsCost: 30000, totalCost: 50000 });
    expect(notify).not.toHaveBeenCalled();
    await svc.addLabour(job(), { internal: false, technicianName: 'Garage', hours: 1, rate: 15000 }, mgr);
    expect(job().totalCost).toBe(65000);
    expect(notify.mock.calls.filter((c) => /Over estimate/.test(c[0].title))).toHaveLength(1);
    await svc.addLabour(job(), { technicianId: 'e1', hours: 1 }, mgr);
    expect(notify.mock.calls.filter((c) => /Over estimate/.test(c[0].title))).toHaveLength(1);
    // Removing every line leaves no stale labour figure.
    for (const l of [...db.labour]) await svc.removeLabour(job(), l.id, mgr);
    expect(job()).toMatchObject({ labourCost: 0, totalCost: 30000 });
  });
});

describe('final inspection and completion', () => {
  it('passes only with every item and the road test, and records the meters', async () => {
    await svc.recordFinalInspection(job(), { items: allItems().slice(1), roadTest: true }, mgr);
    expect(job().finalInspection.passed).toBe(false);
    expect(svc.completionCheck(job()).ok).toBe(false);
    await expect(svc.recordFinalInspection(job(), { items: allItems(), roadTest: true, odometer: 1000 }, mgr)).rejects.toThrow(/below the truck's last reading/);
    await svc.recordFinalInspection(job(), { items: allItems(), roadTest: true, odometer: 120450, engineHours: 4012 }, mgr);
    expect(job().finalInspection).toMatchObject({ passed: true, odometer: 120450, engineHours: 4012 });
    expect(db.vehicles[0]).toMatchObject({ currentOdometer: 120450, engineHours: 4012 });
    expect(svc.completionCheck(job()).ok).toBe(true);
  });

  it('rolls the maintenance plan forward on the inspection\'s readings', async () => {
    db.plans.push({ id: 'pl1', vehicleId: 'v1', intervalKm: 10000, intervalHours: 500, lastServiceKm: 110000, lastServiceHours: 3500 });
    db.jobs[0].maintenancePlanId = 'pl1';
    db.jobs[0].finalInspection = { passed: true, odometer: 120450, engineHours: 4012 };
    await svc.onJobCompleted(job());
    expect(db.plans[0]).toMatchObject({ lastServiceKm: 120450, lastServiceHours: 4012 });
  });
});

describe('waiting for an outside garage\'s payment', () => {
  it('only for a garage job; Finance hears, then the workshop when the bill is paid', async () => {
    expect(() => svc.paymentHoldData(job(), mgr)).toThrow(/outside garage/);
    db.jobs[0].vendorId = 'g1';
    db.vendors.push({ id: 'g1', name: 'Roadside Motors' });
    const data = svc.paymentHoldData(job(), mgr, 'Garage wants cash first');
    expect(data.awaitingPayment).toMatchObject({ resumeStatus: 'UNDER_REPAIR', note: 'Garage wants cash first' });
    Object.assign(db.jobs[0], data, { status: 'AWAITING_PAYMENT' });
    await svc.notifyPaymentHold(job());
    expect(notify.mock.calls.some((c) => c[0].userId === 'u-fin' && /Roadside Motors/.test(c[0].message))).toBe(true);
    await svc.onWorkshopBillPaid({ workshopJobId: 'job1', status: 'PARTIALLY_PAID' });
    expect(job().awaitingPayment.paidAt).toBeNull();
    await svc.onWorkshopBillPaid({ workshopJobId: 'job1', status: 'PAID', number: 'BILL-9', supplierName: 'Roadside Motors' });
    expect(job().awaitingPayment).toMatchObject({ billNumber: 'BILL-9' });
    expect(notify.mock.calls.some((c) => c[0].userId === 'u-wsm' && /Garage paid/.test(c[0].title))).toBe(true);
  });
});

describe('serialized tyres and batteries', () => {
  it('fits, refuses a taken position, removes with the km run, and keeps the whole life', async () => {
    db.tyres.push({ id: 't1', companyId: 'c1', serialNumber: 'TY-1', status: 'NEW' }, { id: 't2', companyId: 'c1', serialNumber: 'TY-2', status: 'SPARE' });
    await comp.fitComponent('TYRE', 't1', { vehicleId: 'v1', position: 'FRONT_LEFT', jobId: 'job1' }, mgr);
    expect(db.tyres[0]).toMatchObject({ status: 'IN_USE', currentVehicleId: 'v1', fittedOdometer: 120000 });
    await expect(comp.fitComponent('TYRE', 't2', { vehicleId: 'v1', position: 'FRONT_LEFT' }, mgr)).rejects.toThrow(/already fitted at FRONT_LEFT/);
    await expect(comp.fitComponent('TYRE', 't1', { vehicleId: 'v1' }, mgr)).rejects.toThrow(/in use cannot be fitted/);
    await expect(comp.removeComponent('TYRE', 't1', { toStatus: 'SCRAP' }, mgr)).rejects.toThrow(/why/);
    const off = await comp.removeComponent('TYRE', 't1', { toStatus: 'RETREAD', odometer: 168000 }, mgr);
    expect(off).toMatchObject({ status: 'RETREAD', currentVehicleId: null, kmOnLastTruck: 48000 });
    expect(db.events.map((e) => e.action)).toEqual(['FITTED', 'REMOVED']);
    expect(db.events[0]).toMatchObject({ jobId: 'job1', position: 'FRONT_LEFT', componentType: 'TYRE' });
    expect(comp.lifeSummary(db.events)).toMatchObject({ totalKm: 48000, fittings: 1 });
  });

  it('a battery goes on a truck of its own company only, and a closed job card cannot be used', async () => {
    db.batteries.push({ id: 'b1', companyId: 'c1', serialNumber: 'BT-1', status: 'NEW' });
    db.vehicles.push({ id: 'v9', companyId: 'c2' });
    await expect(comp.fitComponent('BATTERY', 'b1', { vehicleId: 'v9' }, mgr)).rejects.toThrow(/this company/);
    db.jobs[0].status = 'RELEASED';
    await expect(comp.fitComponent('BATTERY', 'b1', { vehicleId: 'v1', jobId: 'job1' }, mgr)).rejects.toThrow(/closed/);
    db.jobs[0].status = 'UNDER_REPAIR';
    await comp.fitComponent('BATTERY', 'b1', { vehicleId: 'v1', position: 'LEFT', jobId: 'job1' }, mgr);
    expect(db.batteries[0].status).toBe('IN_USE');
    await comp.removeComponent('BATTERY', 'b1', { toStatus: 'CHARGING' }, mgr);
    expect(db.batteries[0].status).toBe('CHARGING');
  });
});

describe('breakdowns', () => {
  it('ties the grounded job card to the truck\'s trip and driver', async () => {
    db.trips.push({ id: 'tr1', companyId: 'c1', vehicleId: 'v1', driverId: 'd1', number: 'TRIP-2026-000010', status: 'IN_TRANSIT' });
    await expect(svc.breakdownJobInput({ vehicleId: 'v1', description: 'Gearbox' }, mgr)).rejects.toThrow(/where the truck is/);
    const out = await svc.breakdownJobInput({ vehicleId: 'v1', location: 'Morogoro road km 140', description: 'Gearbox seized', roadside: true, garage: 'Roadside Motors', estimatedCost: 800000 }, mgr);
    expect(out.job).toMatchObject({ companyId: 'c1', vehicleId: 'v1', source: 'BREAKDOWN', operationalImpact: 'GROUNDED', sourceTripId: 'tr1', sourceDriverId: 'd1' });
    expect(out.breakdown).toMatchObject({ tripNumber: 'TRIP-2026-000010', roadside: true, estimatedCost: 800000, garage: 'Roadside Motors' });
  });
});
