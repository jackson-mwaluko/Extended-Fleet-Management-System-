import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ trip: null, earnings: [], advances: [], seq: 0 }));
vi.mock('../src/config/prisma.js', () => ({
  default: {
    trip: { findUnique: vi.fn(async () => db.trip) },
    fleetEarning: {
      findMany: vi.fn(async ({ where }) => db.earnings.filter((e) => (!where.tripId?.in ? e.tripId === where.tripId : where.tripId.in.includes(e.tripId)) && e.source === where.source)),
      create: vi.fn(async ({ data }) => { const row = { id: `e${(db.seq += 1)}`, ...data }; db.earnings.push(row); return row; }),
      update: vi.fn(async ({ where, data }) => { const row = db.earnings.find((e) => e.id === where.id); Object.assign(row, data); return row; }),
      delete: vi.fn(async ({ where }) => { db.earnings = db.earnings.filter((e) => e.id !== where.id); }),
      updateMany: vi.fn(async ({ where, data }) => { db.earnings.filter((e) => e.tripId === where.tripId && e.kind === where.kind).forEach((e) => Object.assign(e, data)); }),
    },
    tripExpense: { findMany: vi.fn(async () => db.advances) },
  },
}));

const { syncTripMileage, allocateAdvances, tripsForMileage, payTripMileage, tripMileageStatus } = await import('../src/services/finance/tripMileage.service.js');

const trip = (over = {}) => ({ id: 't1', number: 'TR-1', companyId: 'c1', driverId: 'd1', status: 'IN_TRANSIT', deletedAt: null, mileageAllowance: 450000, returnMileageAllowance: 300000, ...over });

beforeEach(() => { db.earnings = []; db.advances = []; db.seq = 0; });

describe("driver mileage as a trip cost", () => {
  it('records nothing before loading; outbound mileage is due (for Finance to release) once loaded', async () => {
    db.trip = trip({ status: 'LOADING' });
    expect(await syncTripMileage('t1')).toEqual({ created: 0, updated: 0, removed: 0 });
    db.trip = trip({ status: 'LOADED' });
    expect((await syncTripMileage('t1')).created).toBe(1);
    expect(db.earnings.map((e) => e.kind)).toEqual(['ONGOING_MILEAGE']);
  });

  it('records outbound mileage, approved, when the journey starts, and return mileage when the trip completes', async () => {
    db.trip = trip({ status: 'IN_TRANSIT' });
    await syncTripMileage('t1', { actorId: 'u1' });
    expect(db.earnings).toEqual([expect.objectContaining({ kind: 'ONGOING_MILEAGE', amount: 450000, currency: 'TZS', status: 'APPROVED', source: 'TRIP_MILEAGE', driverId: 'd1', tripId: 't1', advanceDeducted: null })]);
    db.trip = trip({ status: 'COMPLETED' });
    await syncTripMileage('t1');
    expect(db.earnings.map((e) => [e.kind, e.amount])).toEqual([['ONGOING_MILEAGE', 450000], ['RETURN_MILEAGE', 300000]]);
    // Running again changes nothing: one earning per leg.
    expect(await syncTripMileage('t1')).toEqual({ created: 0, updated: 0, removed: 0 });
  });

  it('takes cash advanced on the trip off what the driver is still owed, outbound first', async () => {
    db.trip = trip({ status: 'COMPLETED' });
    db.advances = [{ amount: 300000, currency: 'TZS' }, { amount: 200000, currency: 'TZS' }, { amount: 50, currency: 'USD' }];
    await syncTripMileage('t1');
    expect(db.earnings.find((e) => e.kind === 'ONGOING_MILEAGE')).toMatchObject({ amount: 450000, advanceDeducted: 450000 });
    expect(db.earnings.find((e) => e.kind === 'RETURN_MILEAGE')).toMatchObject({ amount: 300000, advanceDeducted: 50000 });
    expect(db.earnings.find((e) => e.kind === 'RETURN_MILEAGE').notes).toMatch(/pay TZS 250,000/);
    expect(allocateAdvances(900, [{ amount: 400 }, { amount: 300 }])).toEqual([400, 300]);
  });

  it('follows a corrected allowance until paid, then leaves it alone', async () => {
    db.trip = trip({ status: 'OFFLOADED' });
    await syncTripMileage('t1');
    db.trip = trip({ status: 'OFFLOADED', mileageAllowance: 480000 });
    expect((await syncTripMileage('t1')).updated).toBe(1);
    expect(db.earnings[0].amount).toBe(480000);
    db.earnings[0].status = 'PAID';
    db.trip = trip({ status: 'OFFLOADED', mileageAllowance: 500000 });
    await syncTripMileage('t1');
    expect(db.earnings[0].amount).toBe(480000);
  });

  it('drops unpaid mileage when the trip is cancelled', async () => {
    db.trip = trip({ status: 'OFFLOADED' });
    await syncTripMileage('t1');
    db.trip = trip({ status: 'CANCELLED' });
    expect((await syncTripMileage('t1')).removed).toBe(1);
    expect(db.earnings).toEqual([]);
  });

  it('reacts to trip status, allowance and advance writes', () => {
    expect(tripsForMileage({ model: 'Trip', action: 'update', args: { where: { id: 't1' }, data: { status: 'OFFLOADED' } } }, { id: 't1' })).toEqual(['t1']);
    expect(tripsForMileage({ model: 'Trip', action: 'update', args: { where: { id: 't1' }, data: { notes: 'x' } } }, { id: 't1' })).toEqual([]);
    expect(tripsForMileage({ model: 'TripExpense', action: 'create', args: { data: { tripId: 't1', categoryCode: 'DRIVER_ADVANCE' } } }, { tripId: 't1', categoryCode: 'DRIVER_ADVANCE' })).toEqual(['t1']);
    expect(tripsForMileage({ model: 'TripExpense', action: 'create', args: { data: { tripId: 't1', categoryCode: 'TOLL_GATE' } } }, { tripId: 't1', categoryCode: 'TOLL_GATE' })).toEqual([]);
  });

  it('posts mileage as paid when the TC confirms at the start, and leaves it alone afterwards', async () => {
    db.trip = trip({ status: 'DEPARTED' });
    const r = await payTripMileage('t1', { kinds: ['ONGOING_MILEAGE'], paymentMethod: 'MOBILE_MONEY', paidOn: '2026-11-29', actor: { id: 'tc1', role: 'TRANSPORT_COORDINATOR' } });
    expect(r.paid).toEqual([{ kind: 'ONGOING_MILEAGE', amount: 450000 }]);
    expect(db.earnings[0]).toMatchObject({ kind: 'ONGOING_MILEAGE', status: 'PAID', source: 'TRIP_MILEAGE', amount: 450000 });
    expect(db.earnings[0].notes).toMatch(/paid to the driver by mobile money on 2026-11-29, confirmed by the TC/);
    // The automatic sync sees it paid and does not add a second one; advances given later stay a real cost.
    db.advances = [{ amount: 100000, currency: 'TZS' }];
    expect(await syncTripMileage('t1')).toEqual({ created: 0, updated: 0, removed: 0 });
    expect(db.earnings[0].advanceDeducted).toBeNull(); // nothing taken off paid mileage
    expect((await payTripMileage('t1', { kinds: ['ONGOING_MILEAGE'] })).skipped[0].reason).toMatch(/already paid/);
    const st = await tripMileageStatus('t1');
    expect(st.legs.map((l) => l.state)).toEqual(['PAID', 'NOT_RECORDED']);
  });

  it('marks mileage already recorded as owed as paid', async () => {
    db.trip = trip({ status: 'IN_TRANSIT' });
    await syncTripMileage('t1');
    expect(db.earnings[0].status).toBe('APPROVED');
    await payTripMileage('t1', { kinds: ['ONGOING_MILEAGE', 'RETURN_MILEAGE'] });
    expect(db.earnings.map((e) => [e.kind, e.status])).toEqual([['ONGOING_MILEAGE', 'PAID'], ['RETURN_MILEAGE', 'PAID']]);
  });
});
