import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  trip: { findMany: vi.fn() },
  vehicle: { findMany: vi.fn() },
  trailer: { findMany: vi.fn() },
  driverProfile: { findMany: vi.fn() },
  client: { findMany: vi.fn() },
  cargoType: { findMany: vi.fn() },
  route: { findMany: vi.fn() },
  loadingRecord: { findMany: vi.fn() },
  offloadingRecord: { findMany: vi.fn() },
  tripDailyUpdate: { findMany: vi.fn() },
  locationPing: { findMany: vi.fn() },
  employee: { findMany: vi.fn() },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));

const { tripMovementReport, stageOf, when, TRIP_MOVEMENT_COLUMNS } = await import('../src/services/fleet/tripMovementReport.service.js');

const NOW = new Date('2026-11-19T12:00:00Z');
beforeEach(() => {
  vi.clearAllMocks();
  db.trip.findMany.mockResolvedValue([
    {
      id: 't1', number: 'TRP-1', shipmentNumber: 'SHP-9', status: 'IN_TRANSIT', vehicleId: 'v1', trailerId: 'tr1', driverId: 'd1', clientId: 'c1', cargoTypeId: 'ct1', routeId: null,
      origin: 'Dar es Salaam', destination: 'Lusaka', cargoDescription: 'Copper', allocationDate: new Date('2026-11-10T08:00:00Z'), createdAt: new Date('2026-11-10T08:00:00Z'),
      actualDeparture: new Date('2026-11-12T06:00:00Z'), borderArrivalAt: new Date('2026-11-15T10:00:00Z'), borderExitAt: null, loadedTonnes: 30,
    },
    { id: 't2', number: 'TRP-2', status: 'COMPLETED', vehicleId: 'v1', createdAt: new Date('2026-11-01T08:00:00Z'), updatedAt: new Date('2026-11-08T08:00:00Z'), offloadedAt: new Date('2026-11-07T08:00:00Z') },
  ]);
  db.vehicle.findMany.mockResolvedValue([{ id: 'v1', registrationNumber: 'T 100 AAA', assignedCoordinatorId: 'tc1' }]);
  db.trailer.findMany.mockResolvedValue([{ id: 'tr1', registrationNumber: 'T 200 BBB' }]);
  db.driverProfile.findMany.mockResolvedValue([{ id: 'd1', operationalName: 'Ali Juma', operationalPhone: '0712 000 000' }]);
  db.client.findMany.mockResolvedValue([{ id: 'c1', name: 'Copper Co' }]);
  db.cargoType.findMany.mockResolvedValue([{ id: 'ct1', name: 'Copper cathodes' }]);
  db.route.findMany.mockResolvedValue([]);
  db.loadingRecord.findMany.mockResolvedValue([{ tripId: 't1', loadedAt: new Date('2026-11-11T15:00:00Z'), actualTonnage: 30 }]);
  db.offloadingRecord.findMany.mockResolvedValue([]);
  db.tripDailyUpdate.findMany.mockImplementation(async ({ where }) => (where.status === 'LOADING'
    ? [{ tripId: 't1', createdAt: new Date('2026-11-11T09:00:00Z') }]
    : [{ tripId: 't1', currentLocation: 'Tunduma', currentRegion: 'Songwe', updateDate: new Date('2026-11-15T11:00:00Z') }]));
  db.locationPing.findMany.mockResolvedValue([]);
  db.employee.findMany.mockResolvedValue([{ id: 'tc1', firstName: 'Neema', lastName: 'TC' }]);
});

describe('Trip Movement & Status Report', () => {
  it('one row per trip with the client, driver, cargo, current location and the date of each step', async () => {
    const r = await tripMovementReport({ companyId: 'co', vehicleIds: ['v1'], now: NOW });
    const row = r.rows[0];
    expect(row).toMatchObject({
      number: 'TRP-1 / SHP-9', truck: 'T 100 AAA', trailer: 'T 200 BBB', driver: 'Ali Juma', driverPhone: '0712 000 000', coordinator: 'Neema TC',
      client: 'Copper Co', cargo: 'Copper cathodes · Copper', route: 'Dar es Salaam → Lusaka', stage: 'At the border',
      borderOut: '—', tonnes: '30 / —',
    });
    expect(row.location).toMatch(/^Tunduma, Songwe · /);
    expect(row.loadingStart).not.toBe('—');
    expect(row.loaded).not.toBe('—');
    expect(row.dispatched).not.toBe('—');
    expect(row.borderIn).not.toBe('—');
    expect(r.summary['Open now']).toBe(1);
    expect(r.summary.Completed).toBe(1);
    expect(r.summary['At / past the border']).toBe(1);
    // A TC's report only asks for their trucks.
    expect(db.trip.findMany.mock.calls[0][0].where.vehicleId).toEqual({ in: ['v1'] });
  });

  it('a closed trip shows no current location', async () => {
    const r = await tripMovementReport({ companyId: 'co', now: NOW });
    expect(r.rows[1].location).toBe('—');
    expect(r.rows[1].stage).toBe('Completed');
  });

  it('a TC with no trucks gets an empty report', async () => {
    const r = await tripMovementReport({ companyId: 'co', vehicleIds: [], now: NOW });
    expect(r.rows).toEqual([]);
    expect(db.trip.findMany).not.toHaveBeenCalled();
  });

  it('says where a trip stands', () => {
    expect(stageOf({ status: 'LOADING' })).toBe('Loading');
    expect(stageOf({ status: 'IN_TRANSIT', borderArrivalAt: 1, borderExitAt: 2 })).toBe('Past the border');
    expect(stageOf({ status: 'DELAYED', actualDeparture: 1 })).toBe('In transit (delayed)');
    expect(stageOf({ status: 'OFFLOADING', offloadStart: 1 })).toBe('Offloading');
    expect(when(null)).toBe('—');
    expect(TRIP_MOVEMENT_COLUMNS.map((c) => c.key)).toEqual(expect.arrayContaining(['client', 'location', 'loadingStart', 'loaded', 'dispatched', 'borderIn', 'borderOut', 'atOffloading', 'offloaded', 'driver', 'cargo']));
  });
});
