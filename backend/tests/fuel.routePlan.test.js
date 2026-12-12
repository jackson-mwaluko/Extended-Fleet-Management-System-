// Route fuel plans: total fuel per route and its refuel points, kept by the fuel team.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => {
  const fn = () => vi.fn();
  const db = {
    route: { findFirst: fn(), findMany: fn(), update: fn() },
    routeRefuelPoint: { findMany: fn(), update: fn(), create: fn(), updateMany: fn() },
    fuelStation: { findMany: fn() },
    fuelPrice: { findMany: fn() },
    trip: { findMany: fn(), groupBy: fn(), update: fn() },
    tripFuelPoint: { deleteMany: fn(), createMany: fn() },
    fuelTransaction: { groupBy: fn() },
  };
  db.$transaction = vi.fn(async (cb) => cb(db));
  return { default: db };
});

import prisma from '../src/config/prisma.js';
import { saveRoutePlan, listRoutePlans } from '../src/services/fuel/routePlan.service.js';

const ROUTE = { id: 'r1', companyId: 'c1', name: 'DAR-LUN', currency: 'TZS', plannedFuelLitres: 900, distanceKm: 2000, fuelStandardKmPerL: 2.5, isActive: true, refuelPoints: [
  { id: 'p1', sequence: 1, expectedLitres: 500, isActive: true }, { id: 'p2', sequence: 2, expectedLitres: 400, isActive: true },
] };

beforeEach(() => {
  vi.clearAllMocks();
  prisma.route.findFirst.mockResolvedValue(ROUTE);
  prisma.route.findMany.mockResolvedValue([{ ...ROUTE, refuelPoints: [] }]);
  prisma.fuelStation.findMany.mockResolvedValue([{ id: 's1', name: 'Station One', region: 'Mbeya', country: 'Tanzania' }]);
  prisma.fuelPrice.findMany.mockResolvedValue([]);
  prisma.routeRefuelPoint.findMany.mockResolvedValue([{ id: 'p1' }, { id: 'p2' }]);
  prisma.routeRefuelPoint.update.mockImplementation(async ({ where, data }) => ({ id: where.id, ...data }));
  prisma.routeRefuelPoint.create.mockImplementation(async ({ data }) => ({ id: 'pNew', ...data }));
  prisma.trip.groupBy.mockResolvedValue([]);
  prisma.trip.findMany.mockResolvedValue([]);
  prisma.fuelTransaction.groupBy.mockResolvedValue([]);
});

describe('route fuel plans', () => {
  it('saves the total and points in order, with station names, and retires dropped points', async () => {
    await saveRoutePlan('c1', 'r1', { plannedFuelLitres: 1000, refuelPoints: [
      { locationName: 'Mbeya', stationId: 's1', expectedLitres: 600, distanceFromOriginKm: 850 },
      { id: 'p1', locationName: 'Tunduma', expectedLitres: 300 },
    ] }, 'u1');
    expect(prisma.route.update).toHaveBeenCalledWith({ where: { id: 'r1' }, data: { plannedFuelLitres: 1000 } });
    expect(prisma.routeRefuelPoint.create.mock.calls[0][0].data).toMatchObject({ sequence: 1, locationName: 'Mbeya', stationId: 's1', stationName: 'Station One', region: 'Mbeya', expectedLitres: 600, routeId: 'r1' });
    expect(prisma.routeRefuelPoint.update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: expect.objectContaining({ sequence: 2, locationName: 'Tunduma', isActive: true }) });
    expect(prisma.routeRefuelPoint.updateMany).toHaveBeenCalledWith({ where: { routeId: 'r1', id: { notIn: ['pNew', 'p1'] }, isActive: true }, data: { isActive: false } });
  });

  it('shares one station list with Fleet: a typed known name links, a new name is kept with its price', async () => {
    await saveRoutePlan('c1', 'r1', { plannedFuelLitres: null, refuelPoints: [
      { stationName: '  station   ONE ', expectedLitres: 300, pricePerLitre: 3100, currency: 'tzs' },
      { stationName: 'Roadside Fuel', expectedLitres: 200, pricePerLitre: '3150' },
    ] }, 'u1');
    const [first, second] = prisma.routeRefuelPoint.create.mock.calls.map((c) => c[0].data);
    expect(first).toMatchObject({ stationId: 's1', stationName: 'Station One', locationName: 'Mbeya', region: 'Mbeya', pricePerLitre: 3100, currency: 'TZS' });
    expect(second).toMatchObject({ stationId: null, stationName: 'Roadside Fuel', locationName: 'Roadside Fuel', pricePerLitre: 3150, currency: 'TZS' });
  });

  it('leaves a point price alone when the plan does not send one', async () => {
    await saveRoutePlan('c1', 'r1', { refuelPoints: [{ id: 'p1', locationName: 'Mbeya', expectedLitres: 100 }] }, 'u1');
    expect(prisma.routeRefuelPoint.update.mock.calls.at(-1)[0].data).not.toHaveProperty('pricePerLitre');
  });

  it('refuses points that add up to more than the total', async () => {
    await expect(saveRoutePlan('c1', 'r1', { plannedFuelLitres: 500, refuelPoints: [{ locationName: 'A', expectedLitres: 300 }, { locationName: 'B', expectedLitres: 300 }] }, 'u1'))
      .rejects.toThrow('more than the route total');
  });

  it('refuses a station from another company and a point from another route', async () => {
    await expect(saveRoutePlan('c1', 'r1', { refuelPoints: [{ locationName: 'A', stationId: 'other' }] }, 'u1')).rejects.toThrow('station');
    await expect(saveRoutePlan('c1', 'r1', { refuelPoints: [{ id: 'pX', locationName: 'A' }] }, 'u1')).rejects.toThrow('does not belong');
  });

  it('brings upcoming trips into line, but keeps hand-set allocations and trips already fuelled', async () => {
    prisma.trip.findMany.mockResolvedValue([
      { id: 't1', fuelAllocationLitres: 900 }, // followed the old route total
      { id: 't2', fuelAllocationLitres: 750 }, // set by hand
      { id: 't3', fuelAllocationLitres: 900 }, // fuel already issued
    ]);
    prisma.fuelTransaction.groupBy.mockResolvedValue([{ tripId: 't3', _sum: { litres: 200 } }]);
    const out = await saveRoutePlan('c1', 'r1', { plannedFuelLitres: 1000, refuelPoints: [{ id: 'p1', locationName: 'Mbeya', stationId: 's1', expectedLitres: 1000 }] }, 'u1');
    expect(out.updatedTrips).toBe(2);
    expect(prisma.trip.update).toHaveBeenCalledTimes(1);
    expect(prisma.trip.update).toHaveBeenCalledWith({ where: { id: 't1' }, data: { fuelAllocationLitres: 1000 } });
    expect(prisma.tripFuelPoint.deleteMany).not.toHaveBeenCalledWith({ where: { tripId: 't3' } });
    expect(prisma.tripFuelPoint.createMany.mock.calls[0][0].data[0]).toMatchObject({ tripId: 't1', stationId: 's1', routeRefuelPointId: 'p1', expectedLitres: 1000 });
  });

  it('reports what each route allocates', async () => {
    prisma.route.findMany.mockResolvedValue([
      { ...ROUTE, plannedFuelLitres: null, refuelPoints: [{ id: 'p1', sequence: 1, locationName: 'Mbeya', stationId: 's1', expectedLitres: 500 }, { id: 'p2', sequence: 2, locationName: 'Tunduma', expectedLitres: 300 }] },
    ]);
    prisma.trip.groupBy.mockResolvedValue([{ routeId: 'r1', _count: { _all: 3 } }]);
    const [r] = await listRoutePlans('c1');
    expect(r).toMatchObject({ allocationLitres: 800, pointsLitres: 800, plannedFuelLitres: null, expectedFromDistanceLitres: 800, upcomingTrips: 3 });
    expect(r.refuelPoints[0].stationName).toBe('Station One');
  });
});
