import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({}));
vi.mock('../src/config/prisma.js', () => ({ default: db }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async () => null) }));
vi.mock('../src/services/fleet/reference.js', () => ({ cleanShipmentNumber: (v) => (String(v ?? '').trim().toUpperCase() || null), assertShipmentNumberFree: vi.fn(async () => {}), nextTripNumber: vi.fn(async () => 'TRP-1'), nextShipmentNumber: vi.fn(async () => 'SHP-202611-0010') }));
vi.mock('../src/services/fleet/tripAvailability.service.js', () => ({ OPEN_TRIP_STATUSES: ['ALLOCATED'], CLOSED_TRIP_STATUSES: ['COMPLETED', 'CLOSED', 'CANCELLED'], assertTruckAvailable: vi.fn(async () => {}) }));
const { parseEta, parseWeight, matchBookingRow, bookingSummary, BOOKING_SPEC, normReg, bookingComplianceIssues, linkBookingToTrip, documentIssues, startBookedTrip, needsRouteDetails, bookingOutcome, finishEndedBookings } = await import('../src/services/fleet/booking.service.js');
const { bookingWorkbook } = await import('../src/controllers/fleet/bookingController.js');
const { FLEET_ROLE_BUNDLES } = await import('../src/config/fleetPermissions.js');

const lookups = () => ({
  vehiclesByReg: new Map([['T525EUC', { id: 'v1', registrationNumber: 'T525EUC', companyId: 'c1' }], ['T996EQD', { id: 'v2', registrationNumber: 'T996EQD', companyId: 'c1' }]]),
  trailersByReg: new Map([['T949EUA', { id: 't1', registrationNumber: 'T949EUA', trailerType: 'FLATBED' }]]),
  driversByLicence: new Map([['4004563055', { id: 'd1', operationalName: 'PAUL STEPHANO MRUMA', licenceNumber: '4004563055', passportNumber: 'AB0959999' }]]),
  driversByName: new Map(),
  bookedVehicleIds: new Set(['v2']),
  seenRegs: new Set(),
});

describe('truck bookings', () => {
  it('reads the dates and weights the booking sheet uses', () => {
    expect(parseEta('23-Nov-26').toISOString().slice(0, 10)).toBe('2026-11-23');
    expect(parseEta('23/11/2026').toISOString().slice(0, 10)).toBe('2026-11-23');
    expect(parseEta('46349').getUTCFullYear()).toBe(2026);
    expect(parseEta('soon')).toBeNull();
    expect(parseWeight('32,000kg')).toBe(32000);
    expect(parseWeight('')).toBeNull();
  });

  it('matches an uploaded row to the fleet and keeps one truck per booking', () => {
    const l = lookups();
    const ok = matchBookingRow({ __row: 2, horseReg: 't525 euc', trailerReg: 'T949EUA', licenceNumber: '4004563055', eta: '23-Nov-26', weightKg: '32,000kg', currentLocation: 'Dar es Salaam' }, l);
    expect(ok).toMatchObject({ status: 'OK', vehicleId: 'v1', trailerId: 't1', driverId: 'd1', values: { trailerType: 'FLATBED', passportNumber: 'AB0959999', weightKg: 32000, driverName: 'PAUL STEPHANO MRUMA' } });
    expect(matchBookingRow({ __row: 3, horseReg: 'T525EUC' }, l).messages.join()).toMatch(/twice in the file/);
    expect(matchBookingRow({ __row: 4, horseReg: 'T996EQD' }, l).messages.join()).toMatch(/already on an active booking/);
    expect(matchBookingRow({ __row: 5, horseReg: 'T000AAA' }, l).status).toBe('ERROR');
    expect(matchBookingRow({ __row: 6, horseReg: 'T996EQD', driverName: 'Someone New' }, { ...lookups(), bookedVehicleIds: new Set() }).status).toBe('WARN');
  });

  it('counts the dashboard figures', () => {
    const now = new Date('2026-11-21T10:00:00Z');
    const s = bookingSummary([
      { status: 'BOOKED', eta: '2026-11-21T08:00:00Z', clientId: 'a' },
      { status: 'CONFIRMED', eta: '2026-11-24T08:00:00Z', clientId: 'b', compliance: { ready: false } },
      { status: 'CANCELLED', eta: null, clientId: 'a' },
    ], now);
    expect(s).toMatchObject({ total: 3, active: 2, confirmed: 1, freeNow: 1, freeThisWeek: 1, notReady: 1, cancelled: 1, clients: 2 });
  });

  it('writes the sheet in the client format: red header, the same columns', async () => {
    const wb = await bookingWorkbook([{ number: 'BKG-0001', status: 'BOOKED', transporter: 'SSN T GROUP', horseReg: 'T525EUC', trailerReg: 'T949EUA', driverName: 'PAUL', weightKg: 32000, eta: '2026-11-23T08:00:00Z', currentLocation: 'Dar es Salaam', clientName: 'ACME' }]);
    const ws = wb.getWorksheet('Bookings');
    expect(ws.getRow(1).values.slice(1, 12)).toEqual(BOOKING_SPEC.slice(0, 11).map((c) => c.header));
    expect(ws.getRow(1).getCell(1).fill.fgColor.argb).toBe('FFFF0000');
    expect(ws.getRow(2).getCell(9).value).toBe('32,000kg');
    expect(ws.getRow(2).getCell(10).value).toBe('23-Nov-26');
  });

  it('gives the Booking Officer duty the booking permissions', () => {
    expect(FLEET_ROLE_BUNDLES.BOOKING_OFFICER).toEqual(['fleet.booking.view', 'fleet.booking.manage']);
    expect(normReg(' t525 euc ')).toBe('T525EUC');
  });

  it('finds the documents a booked truck must sort out before loading', () => {
    const now = new Date('2026-11-22T08:00:00Z');
    const eta = '2026-11-27T08:00:00Z';
    const issues = bookingComplianceIssues({
      items: [
        { ownerType: 'VEHICLE', kind: 'INSURANCE', status: 'OK', expiryDate: '2026-12-21T00:00:00Z' }, // within 30 days of the ETA
        { ownerType: 'VEHICLE', kind: 'LATRA', status: 'OK', expiryDate: '2027-07-01T00:00:00Z' }, // fine
        { ownerType: 'TRAILER', kind: 'COMESA', status: 'NOT_DISPATCHABLE', expiryDate: '2026-11-01T00:00:00Z', reason: 'EXPIRED' },
        { ownerType: 'DRIVER', kind: 'PASSPORT', status: 'NOT_DISPATCHABLE', expiryDate: null, reason: 'MISSING' },
      ],
    }, eta, now);
    expect(issues.map((i) => i.text)).toEqual([
      'Driver Passport: missing',
      'Trailer Comesa: expired 01 Nov 2026',
      'Truck Insurance: expires 21 Dec 2026',
    ]);
    expect(bookingComplianceIssues({ items: [{ ownerType: 'VEHICLE', kind: 'LATRA', status: 'OK', expiryDate: '2027-07-01T00:00:00Z' }] }, eta, now)).toEqual([]);
  });

  it('links a booked truck to the trip it goes on', async () => {
    db.truckBooking = {
      findFirst: vi.fn(async () => ({ id: 'b1', vehicleId: 'v1', number: 'BKG-0001', clientId: 'c1', clientName: 'ACME', horseReg: 'T525EUC', createdById: 'u1' })),
      updateMany: vi.fn(async ({ data }) => { db.truckBooking.row = { id: 'b1', ...data }; return { count: 1 }; }),
      findUnique: vi.fn(async () => db.truckBooking.row),
    };
    const linked = await linkBookingToTrip({ id: 't9', vehicleId: 'v1', shipmentNumber: 'SHP-202611-0009', clientId: 'c1' });
    expect(db.truckBooking.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'b1', status: { in: ['BOOKED', 'CONFIRMED'] } }, data: expect.objectContaining({ status: 'ALLOCATED', tripId: 't9', tripNumber: 'SHP-202611-0009' }) }));
    expect(linked.status).toBe('ALLOCATED');
    expect(await linkBookingToTrip({ id: 't0' })).toBeNull();
  });

  it('flags missing cards, licence and passport scans so they get uploaded', () => {
    const now = new Date('2026-11-22T08:00:00Z');
    const texts = (o) => documentIssues({ eta: '2026-11-27T08:00:00Z', now, operation: 'TRANSIT', ...o }).map((i) => i.text);
    expect(texts({
      trailer: { id: 't1' }, driver: { id: 'd1' },
      truckCard: null, trailerCard: { number: 'C1', fileUrl: null },
      driverDocs: [{ type: 'DRIVING_LICENCE', number: '4000114808', fileUrl: null }, { type: 'PASSPORT', number: null, fileUrl: null }],
    })).toEqual([
      'Truck registration card: missing — upload it if you have it',
      'Trailer registration card: no scan uploaded — upload it if you have it',
      'Driver licence 4000114808: no scan uploaded — upload it if you have it',
      'Driver passport: missing — upload it if you have it',
    ]);
    // All on file and valid: nothing. Local bookings do not need a passport.
    expect(texts({
      trailer: { id: 't1' }, driver: { id: 'd1' }, operation: 'LOCAL',
      truckCard: { fileUrl: '/f/a.pdf' }, trailerCard: { fileUrl: '/f/b.pdf' },
      driverDocs: [{ type: 'DRIVING_LICENCE', number: 'L1', fileUrl: '/f/l.pdf', expiryDate: '2028-01-01' }],
    })).toEqual([]);
    // A licence that runs out before loading, and no trailer or driver at all.
    expect(texts({ trailer: { id: 't1' }, driver: { id: 'd1' }, truckCard: { fileUrl: '/x' }, trailerCard: { fileUrl: '/y' }, driverDocs: [{ type: 'DRIVING_LICENCE', number: 'L1', fileUrl: '/l', expiryDate: '2026-12-01T00:00:00Z' }, { type: 'PASSPORT', number: 'P1', fileUrl: '/p' }] }))
      .toEqual(['Driver licence: expires 01 Dec 2026']);
    expect(texts({ trailer: null, driver: null, truckCard: { fileUrl: '/x' } })).toEqual(['No trailer hooked to the truck', 'No driver assigned to the truck']);
  });

  it('a booking becomes the allocated shipment — or waits for the truck to finish its trip', async () => {
    const booking = { id: 'b1', number: 'BKG-0001', status: 'BOOKED', companyId: 'c1', vehicleId: 'v1', trailerId: 't1', driverId: 'd1', clientId: 'cl1', clientName: 'ACME', horseReg: 'T101EPN', eta: '2026-11-27T08:00:00Z', operation: 'TRANSIT', createdById: 'u1' };
    const created = [];
    db.vehicle = { findUnique: vi.fn(async () => ({ assignedCoordinatorId: 'e1', registrationNumber: 'T101EPN' })) };
    db.driverProfile = { findUnique: vi.fn(async () => null) };
    db.employee = { findUnique: vi.fn(async () => null) };
    db.truckBooking = { update: vi.fn(async ({ data }) => ({ ...booking, ...data })) };
    const tx = { trip: { create: vi.fn(async ({ data }) => { created.push(data); return { id: 'trip1', ...data }; }) }, tripStatusHistory: { create: vi.fn(async () => ({})) } };
    db.$transaction = vi.fn(async (fn) => fn(tx));

    // Still on its current trip: nothing is created yet.
    db.trip = { findFirst: vi.fn(async () => ({ id: 'old', shipmentNumber: 'SHP-202611-0001', status: 'IN_TRANSIT' })) };
    const waiting = await startBookedTrip(booking, 'u1');
    expect(waiting.trip).toBeNull();
    expect(waiting.waitingFor.shipmentNumber).toBe('SHP-202611-0001');
    expect(created).toHaveLength(0);

    // Free: the allocated shipment opens for the client, with the truck, trailer, driver and TC.
    db.trip = { findFirst: vi.fn(async () => null) };
    const started = await startBookedTrip(booking, 'u1');
    expect(started.trip.id).toBe('trip1');
    expect(created[0]).toMatchObject({ tripKind: 'CARGO_MOVEMENT', status: 'ALLOCATED', clientId: 'cl1', vehicleId: 'v1', trailerId: 't1', driverId: 'd1', coordinatorId: 'e1', complianceOperation: 'TRANSIT', shipmentNumber: 'SHP-202611-0010' });
    expect(db.truckBooking.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'ALLOCATED', tripId: 'trip1', tripNumber: 'SHP-202611-0010' }) }));
    expect(needsRouteDetails(created[0])).toBe(true);
    expect(needsRouteDetails({ loadingLocationId: 'a', destinationLocationId: 'b', cargoTypeId: 'c' })).toBe(false);

    // Already a shipment: nothing more.
    expect((await startBookedTrip({ ...booking, tripId: 'trip1' })).trip).toBeNull();
  });

  it('closes a booking with its shipment', async () => {
    expect(bookingOutcome('CLOSED')).toBe('COMPLETED');
    expect(bookingOutcome('COMPLETED')).toBe('COMPLETED');
    expect(bookingOutcome('CANCELLED')).toBe('CANCELLED');
    expect(bookingOutcome('IN_TRANSIT')).toBeNull();
    db.truckBooking = {
      findMany: vi.fn(async () => [{ id: 'b1', tripId: 't1', tripNumber: 'SHP-1' }, { id: 'b2', tripId: 't2', tripNumber: 'SHP-2' }, { id: 'b3', tripId: 't3', tripNumber: 'SHP-3' }]),
      update: vi.fn(async () => ({})),
    };
    db.trip = { findMany: vi.fn(async () => [{ id: 't1', status: 'CLOSED' }, { id: 't2', status: 'IN_TRANSIT' }, { id: 't3', status: 'CANCELLED' }]) };
    expect(await finishEndedBookings()).toBe(2);
    expect(db.truckBooking.update).toHaveBeenCalledWith({ where: { id: 'b1' }, data: { status: 'COMPLETED' } });
    expect(db.truckBooking.update).toHaveBeenCalledWith({ where: { id: 'b3' }, data: expect.objectContaining({ status: 'CANCELLED', cancelReason: 'Shipment SHP-3 cancelled' }) });
  });
});

