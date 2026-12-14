import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../src/config/prisma.js', () => ({ default: {} }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));
vi.mock('../src/utils/fleetAccess.js', () => ({ canAccessFleetCompany: vi.fn(), hasFleetPermission: vi.fn() }));
vi.mock('../src/services/fleet/dailyUpdate.service.js', () => ({ resolveDriverProfileId: vi.fn(), canEditDailyUpdate: vi.fn() }));
vi.mock('../src/services/fleet/responsibility.service.js', () => ({ canCoordinatorOperateVehicle: vi.fn(), canCoordinatorViewVehicle: vi.fn() }));
// The departure gate: mileage is not under test here; journey readiness is switched per test.
const gate = vi.hoisted(() => ({ ready: vi.fn(async () => ({ eligible: true })) }));
vi.mock('../src/services/fleet/tripStart.service.js', async (orig) => ({ ...(await orig()), assertMileageReleased: vi.fn(async () => null) }));
vi.mock('../src/services/connectedOperations.service.js', () => ({ assertJourneyReady: gate.ready }));

import { applyOperationalEffects, createUpdate } from '../src/controllers/fleet/dailyUpdateController.js';
import { driverCargoMetrics } from '../src/services/fleet/driverCargoMetrics.js';
import prisma from '../src/config/prisma.js';
import { canAccessFleetCompany } from '../src/utils/fleetAccess.js';
import { resolveDriverProfileId } from '../src/services/fleet/dailyUpdate.service.js';

let state, db;
const loadingAt = new Date('2026-09-24T06:00:00Z');
const loadedAt = new Date('2026-09-24T08:00:00Z');
const offloadedAt = new Date('2026-09-25T10:30:00Z');
beforeEach(() => {
  vi.clearAllMocks();
  state = { trip: { id: 't1', companyId: 'c1', driverId: 'd1', status: 'LOADING' }, loading: null, offloading: null, updates: [] };
  const model = (key) => ({
    findFirst: vi.fn(async () => state[key]),
    create: vi.fn(async ({ data }) => { state[key] = { id: key, ...data }; return state[key]; }),
    update: vi.fn(async ({ data }) => { state[key] = { ...state[key], ...data }; return state[key]; }),
  });
  db = { loadingRecord: model('loading'), offloadingRecord: model('offloading'), trip: model('trip'), $executeRaw: vi.fn() };
  db.trip.findUnique = vi.fn(async () => state.trip);
  db.tripDailyUpdate = {
    findFirst: vi.fn(async () => null),
    create: vi.fn(async ({ data }) => { const row = { id: 'update1', createdAt: loadedAt, ...data }; state.updates.push(row); return row; }),
  };
  Object.assign(prisma, db, { $transaction: vi.fn(async (fn) => {
    const before = structuredClone(state);
    try { return await fn(db); } catch (error) { state = before; throw error; }
  }) });
  canAccessFleetCompany.mockResolvedValue(true);
  resolveDriverProfileId.mockResolvedValue('d1');
});
const apply = (row, options) => applyOperationalEffects(state.trip, row, 'u1', db, options);

describe('driver journey start uses the same safety gate as a staff departure', () => {
  const start = async () => {
    const next = vi.fn(); const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    await createUpdate({ params: { tripId: 't1' }, user: { id: 'u1', role: 'DRIVER' }, body: { status: 'STARTED_JOURNEY' } }, res, next);
    return next.mock.calls[0]?.[0] || null;
  };
  beforeEach(() => { db.fleetSetting = { findUnique: vi.fn(async () => null) }; prisma.fleetSetting = { findUnique: (...x) => db.fleetSetting.findUnique(...x) }; gate.ready.mockReset(); gate.ready.mockResolvedValue({ eligible: true }); });

  it('refuses to start the journey while the pre-trip safety inspection is not cleared', async () => {
    Object.assign(state.trip, { status: 'LOADED', safetyCleared: false, loadedTonnes: 30 });
    const err = await start();
    expect(err?.message).toMatch(/pre-trip safety inspection not cleared/);
    expect(state.trip.status).toBe('LOADED');
    expect(state.trip.actualDeparture).toBeUndefined();
    expect(state.updates).toHaveLength(0);
  });

  it('refuses when something holds the truck, even with safety cleared', async () => {
    Object.assign(state.trip, { status: 'LOADED', safetyCleared: true, loadedTonnes: 30 });
    gate.ready.mockRejectedValue(Object.assign(new Error('Journey readiness hold — WORKSHOP: grounded'), { statusCode: 400 }));
    expect((await start())?.message).toMatch(/readiness hold/);
    expect(state.trip.status).toBe('LOADED');
  });

  it('respects a company that switched the safety rule off', async () => {
    Object.assign(state.trip, { status: 'LOADED', safetyCleared: false, loadedTonnes: 30 });
    db.fleetSetting.findUnique = vi.fn(async () => ({ requireSafetyBeforeDeparture: false }));
    expect(await start()).toBeNull();
    expect(state.trip.status).toBe('IN_TRANSIT');
  });
});

describe('driver loading and offloading records', () => {
  it('lets the assigned driver explicitly close a delivered trip', async () => {
    state.trip.status = 'DELIVERED';
    state.trip.offloadedTonnes = 30;
    state.offloading = { id: 'offloading', podKey: 'pod.pdf', offloadedTonnes: 30 };
    db.tripStatusHistory = { create: vi.fn() };
    db.driverProfile = { update: vi.fn(), updateMany: vi.fn(async () => ({ count: 1 })) };
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() }, next = vi.fn();
    await createUpdate({ params: { tripId: 't1' }, user: { id: 'u1', role: 'DRIVER' }, body: { status: 'TRIP_COMPLETED', proofOfDeliveryKey: 'pod.pdf' } }, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(state.trip).toMatchObject({ status: 'COMPLETED', closedById: 'u1' });
    expect(db.tripStatusHistory.create).toHaveBeenCalled();
    // Only a driver still on the trip is freed: an HR suspension made meanwhile stands.
    expect(db.driverProfile.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ opStatus: { in: ['AVAILABLE', 'ASSIGNED', 'ON_TRIP'] } }), data: { opStatus: 'AVAILABLE' } }));
  });

  it('blocks closure before delivery and refuses to reopen completed trips', async () => {
    const req = { params: { tripId: 't1' }, user: { id: 'u1', role: 'DRIVER' }, body: { status: 'TRIP_COMPLETED', proofOfDeliveryKey: 'pod.pdf' } };
    const next = vi.fn();
    await createUpdate(req, {}, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'Deliver the cargo before closing this trip.' }));
    state.trip.status = 'COMPLETED';
    next.mockClear();
    await createUpdate({ ...req, body: { status: 'LOADING' } }, {}, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('already closed') }));
    expect(state.trip.status).toBe('COMPLETED');
  });

  it('blocks closure without saved proof of delivery', async () => {
    state.trip.status = 'DELIVERED';
    state.trip.offloadedTonnes = 30;
    await expect(apply({ status: 'TRIP_COMPLETED' })).rejects.toThrow(/Proof of Delivery/);
  });
  it('stores tonnage and actor, updates the same record on a retry, and preserves the original time', async () => {
    await apply({ status: 'LOADED', loadedTonnes: 30, createdAt: loadedAt });
    await apply({ status: 'LOADED', loadedTonnes: 31, createdAt: offloadedAt });
    expect(state.loading).toMatchObject({ actualTonnage: 31, loadedById: 'u1', loadedAt });
    expect(db.loadingRecord.create).toHaveBeenCalledTimes(1);
    expect(state.trip.loadedTonnes).toBe(31);
  });
  it('saves offloading, calculates shortfall and TAT, and does not extend TAT on POD submission', async () => {
    await apply({ status: 'LOADED', loadedTonnes: 30, createdAt: loadedAt });
    await apply({ status: 'OFFLOADING', offloadedTonnes: 29.4, createdAt: offloadedAt });
    expect(state.offloading).toMatchObject({ offloadedTonnes: 29.4, varianceTonnage: 0.6, variancePercent: 2, offloadedDate: offloadedAt, offloadedById: 'u1' });
    await apply({ status: 'DELIVERY_COMPLETED', proofOfDeliveryKey: 'pod.pdf', createdAt: new Date('2026-09-26') });
    expect(db.offloadingRecord.create).toHaveBeenCalledTimes(1);
    expect(driverCargoMetrics(state.trip, state.loading, state.offloading, loadingAt)).toMatchObject({ tatHours: 28.5, tatRunning: false, tatEndAt: offloadedAt });
  });
  it('recalculates variance on a loading correction without moving the trip backwards', async () => {
    await apply({ status: 'LOADED', loadedTonnes: 30, createdAt: loadedAt });
    await apply({ status: 'OFFLOADING', offloadedTonnes: 29.4, createdAt: offloadedAt });
    await apply({ status: 'LOADED', loadedTonnes: 29.4, createdAt: loadedAt }, { preserveStatus: true });
    expect(state.offloading.varianceTonnage).toBe(0);
    expect(state.trip.status).toBe('OFFLOADING');
  });
  it('rolls back the daily update when saving a loading record fails', async () => {
    db.loadingRecord.create.mockRejectedValue(new Error('Write failed'));
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() }, next = vi.fn();
    await createUpdate({ params: { tripId: 't1' }, user: { id: 'u1', role: 'DRIVER' }, body: { status: 'LOADED', loadedTonnes: 30 } }, res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'Write failed' }));
    expect(state.updates).toEqual([]);
    expect(state.trip.status).toBe('LOADING');
    expect(res.json).not.toHaveBeenCalled();
  });
  it('rejects updates from a different driver', async () => {
    resolveDriverProfileId.mockResolvedValue('different-driver');
    const next = vi.fn();
    await createUpdate({ params: { tripId: 't1' }, user: { id: 'u2', role: 'DRIVER' }, body: { status: 'LOADED', loadedTonnes: 30 } }, {}, next);
    expect(next).toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
describe('driver cargo metrics', () => {
  it('shows a running TAT without inventing an offload or variance', () => {
    expect(driverCargoMetrics({}, { actualTonnage: 30 }, null, loadingAt, loadedAt)).toMatchObject({ tatHours: 2, tatRunning: true, varianceTonnage: null });
  });
  it('marks the loaded-time fallback and handles missing timestamps', () => {
    expect(driverCargoMetrics({}, { loadedAt }, null, null, offloadedAt)).toMatchObject({ tatHours: 26.5, tatStartSource: 'LOADED' });
    expect(driverCargoMetrics({}, null, null)).toMatchObject({ tatHours: null, tatStartSource: null });
  });
  it('preserves a surplus as a negative difference and avoids floating-point errors', () => {
    expect(driverCargoMetrics({ loadedTonnes: 0.3, offloadedTonnes: 0.4 })).toMatchObject({ varianceTonnage: -0.1, variancePercent: 33.3333 });
  });
});
