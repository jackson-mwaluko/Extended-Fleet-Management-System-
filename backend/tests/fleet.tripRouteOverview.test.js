import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../src/config/prisma.js', () => ({ default: Object.fromEntries(
  ['trip', 'route', 'vehicle', 'client', 'driverProfile', 'trailer', 'tripFuelPoint', 'fuelTransaction', 'cargoImportBatchRow']
    .map((name) => [name, { findMany: vi.fn().mockResolvedValue([]) }]),
) }));
import prisma from '../src/config/prisma.js';
import { buildTripRouteOverview, groupRouteTrips, summarizeRouteTrips } from '../src/services/fleet/tripRouteOverview.service.js';
import { parseRouteRestStops } from '../src/services/fleet/routeRestStops.js';

const trip = { id: 't1', companyId: 'c1', vehicleId: 'v1', truck: 'T123', client: 'BENZECO',
  loadingPoint: 'DAR', offloadingPoint: 'KABWE', status: 'LOADED', createdAt: '2026-09-20',
  fuelAllocationLitres: 200, fuelFilledLitres: 100, standardDistanceKm: 1000 };
const route = { id: 'r1', companyId: 'c1', name: 'Dar to Kabwe', origin: 'DAR', destination: 'KABWE',
  distanceKm: 1200, createdAt: '2026-09-01', refuelPoints: [{ id: 'p1', locationName: 'Station A' }],
  restStops: [{ locationName: 'Rest A', type: 'OVERNIGHT', dayNumber: 1 }] };
beforeEach(() => {
  for (const model of Object.values(prisma)) model.findMany.mockReset().mockResolvedValue([]);
});
describe('route overview', () => {
  it('counts all 525 distinct trucks across 694 trips without a 300-truck cap', async () => {
    prisma.trip.findMany.mockResolvedValue(Array.from({ length: 694 }, (_, i) => ({ ...trip, id: `t${i}`, vehicleId: `v${i % 525}` })));
    prisma.vehicle.findMany.mockResolvedValue(Array.from({ length: 525 }, (_, i) => ({ id: `v${i}`, registrationNumber: `TRUCK-${i}` })));
    const result = await buildTripRouteOverview({ companyId: 'c1', deletedAt: null });
    expect(result.summary).toMatchObject({ tripCount: 694, truckCount: 525, activeTruckCount: 525 });
  });

  it('counts 300 trucks when 694 records reference those same 300 trucks', () => {
    const trips = Array.from({ length: 694 }, (_, i) => ({ ...trip, id: `t${i}`, vehicleId: `v${i % 300}` }));
    expect(summarizeRouteTrips(trips)).toMatchObject({ tripCount: 694, truckCount: 300, activeTruckCount: 300 });
  });
  it('counts distinct trucks and clients, but sums allocations for every trip', () => {
    expect(summarizeRouteTrips([trip, { ...trip, id: 't2', fuelAllocationLitres: 0 },
      { ...trip, id: 't3', vehicleId: 'v2', client: 'JAFU', fuelAllocationLitres: null, status: 'CLOSED' }])).toMatchObject({
      tripCount: 3, truckCount: 2, activeTruckCount: 1, clientCount: 2, fuelAllocatedLitres: 200, missingFuelAllocations: 1,
    });
  });
  it('connects imported route locations to one exact configured route and its stops', () => {
    const [group] = groupRouteTrips([trip, { ...trip, id: 't2', routeId: 'r1' }], [route]);
    expect(group).toMatchObject({ name: 'Dar to Kabwe', configured: true, distanceKm: 1200, truckCount: 1, tripCount: 2,
      fuelAllocatedLitres: 400, createdAt: '2026-09-01', restStops: route.restStops, refuelPoints: route.refuelPoints });
    expect(group.trips.map((t) => t.routeMatch)).toEqual(['EXACT_ENDPOINTS', 'CONFIGURED']);
  });
  it('never matches another company, reverse direction, or ambiguous route templates', () => {
    expect(groupRouteTrips([trip], [{ ...route, companyId: 'other' }])[0].configured).toBe(false);
    expect(groupRouteTrips([trip], [{ ...route, origin: 'KABWE', destination: 'DAR' }])[0].configured).toBe(false);
    expect(groupRouteTrips([trip], [route, { ...route, id: 'r2' }])[0].configured).toBe(false);
    expect(groupRouteTrips([trip, { ...trip, companyId: 'other' }], []).length).toBe(2);
  });
  it('uses first trip date for recorded routes and leaves unknown distance unset', () => {
    const [group] = groupRouteTrips([{ ...trip, standardDistanceKm: null }, { ...trip, id: 't2', createdAt: '2026-09-10', standardDistanceKm: null }], []);
    expect(group).toMatchObject({ name: 'DAR → KABWE', createdAt: '2026-09-10', distanceKm: null, createdAtLabel: 'First trip created' });
  });
  it('has no 300-trip cap and retains access scope in the database query', async () => {
    const where = { AND: [{ companyId: 'c1' }, { driverId: 'driver1' }, { deletedAt: null }] };
    prisma.trip.findMany.mockResolvedValue(Array.from({ length: 325 }, (_, i) => ({ ...trip, id: `t${i}` })));
    prisma.vehicle.findMany.mockResolvedValue([{ id: 'v1', registrationNumber: 'T123' }]);
    prisma.route.findMany.mockResolvedValue([route]);
    const result = await buildTripRouteOverview(where);
    expect(result.summary).toMatchObject({ tripCount: 325, truckCount: 1, routeCount: 1, fuelAllocatedLitres: 65000, totalRouteDistanceKm: 1200 });
    expect(prisma.trip.findMany.mock.calls[0][0].where).toEqual({ AND: [where, { status: { notIn: ['COMPLETED', 'CLOSED', 'CANCELLED'] } }] });
    expect(prisma.trip.findMany.mock.calls[0][0].take).toBeUndefined();
  });
  it('recovers clients and connects planned fuel and actual refuelling for authorised trips', async () => {
    prisma.trip.findMany.mockResolvedValue([trip]);
    prisma.vehicle.findMany.mockResolvedValue([{ id: 'v1', registrationNumber: 'T123' }]);
    prisma.cargoImportBatchRow.findMany.mockResolvedValue([{ tripId: 't1', batch: { companyId: 'c1' }, sourceData: { client: 'RELOAD' } }]);
    prisma.tripFuelPoint.findMany.mockResolvedValue([{ id: 'p1', tripId: 't1', locationName: 'Fuel A' }]);
    prisma.fuelTransaction.findMany.mockResolvedValue([{ id: 'f1', tripId: 't1', litres: '75', stationName: 'Fuel A' }]);
    const result = await buildTripRouteOverview({ companyId: 'c1' }, { search: 'reload' });
    expect(result.routes[0].trips[0]).toMatchObject({ client: 'RELOAD', fuelFilledLitres: 75, fuelPoints: [{ id: 'p1' }], fuelTransactions: [{ id: 'f1' }] });
    expect(prisma.fuelTransaction.findMany.mock.calls[0][0].where).toEqual({ tripId: { in: ['t1'] }, companyId: { in: ['c1'] } });
    expect((await buildTripRouteOverview({ companyId: 'c1' }, { search: 'unknown' })).summary.truckCount).toBe(0);
  });
});
describe('route rest stop validation', () => {
  it('preserves location and instructions with nullable numeric fields', () => {
    expect(parseRouteRestStops([{ locationName: '  Safe yard ', type: 'OVERNIGHT', dayNumber: '2', distanceFromOriginKm: '', notes: 'Check in at gate' }])[0])
      .toMatchObject({ locationName: 'Safe yard', dayNumber: 2, distanceFromOriginKm: null, notes: 'Check in at gate' });
    expect(parseRouteRestStops([])).toEqual([]);
  });
  it.each([{ locationName: '' }, { locationName: 'Yard', dayNumber: -1 }, { locationName: 'Yard', type: 'UNSAFE' }])('rejects invalid stops', (stop) => {
    expect(() => parseRouteRestStops([stop])).toThrow();
  });
});
