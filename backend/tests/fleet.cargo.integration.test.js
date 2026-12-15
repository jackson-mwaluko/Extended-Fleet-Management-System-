import { describe, it, expect, vi, beforeEach } from 'vitest';

/** In-memory store shared across mocked prisma transaction callbacks. */
function createStore() {
  return {
    trips: new Map(),
    loadingRecords: [],
    offloadingRecords: [],
    statusHistory: [],
    detentions: new Map(),
    audits: [],
    // SHEQ cases holding a truck, trailer or driver (sheq/dispatchHold.service).
    sheqHolds: [],
    vehicles: new Map([
      ['v1', { id: 'v1', companyId: 'co1', isActive: true, deletedAt: null }],
      ['v2', { id: 'v2', companyId: 'co1', isActive: true, deletedAt: null }],
    ]),
    trailers: new Map([
      ['t1', { id: 't1', companyId: 'co1', isActive: true, deletedAt: null, status: 'AVAILABLE' }],
      ['t2', { id: 't2', companyId: 'co1', isActive: true, deletedAt: null, status: 'AVAILABLE' }],
    ]),
    drivers: new Map([
      ['d1', { id: 'd1', companyId: 'co1', isActive: true, deletedAt: null, opStatus: 'ACTIVE', licenceExpiry: new Date('2027-01-01') }],
      ['d2', { id: 'd2', companyId: 'co1', isActive: true, deletedAt: null, opStatus: 'ACTIVE', licenceExpiry: new Date('2027-01-01') }],
    ]),
    locations: new Map([
      ['l1', { id: 'l1', name: 'Dar Port', country: 'TZ' }],
      ['d1loc', { id: 'd1loc', name: 'Lusaka', country: 'ZM' }],
    ]),
  };
}

function buildTx(store) {
  const tripFindFirst = (where) => {
    for (const trip of store.trips.values()) {
      if (typeof where.id === 'string' && trip.id !== where.id) continue;
      if (where.companyId && trip.companyId !== where.companyId) continue;
      if (where.tripKind && trip.tripKind !== where.tripKind) continue;
      if (where.deletedAt === null && trip.deletedAt) continue;
      if (where.status?.notIn?.includes(trip.status)) continue;
      if (where.status?.in && !where.status.in.includes(trip.status)) continue;
      if (where.vehicleId && trip.vehicleId !== where.vehicleId) continue;
      if (where.trailerId && trip.trailerId !== where.trailerId) continue;
      if (where.driverId && trip.driverId !== where.driverId) continue;
      if (where.id?.not && trip.id === where.id.not) continue;
      return trip;
    }
    return null;
  };

  return {
    $executeRaw: vi.fn(),
    tripFuelPoint: { createMany: vi.fn(async () => ({ count: 0 })) },
    trip: {
      findFirst: vi.fn(async (args) => tripFindFirst(args.where)),
      findUnique: vi.fn(async ({ where: { id } }) => store.trips.get(id) || null),
      create: vi.fn(async ({ data }) => {
        const trip = { id: `trip-${store.trips.size + 1}`, ...data };
        store.trips.set(trip.id, trip);
        return trip;
      }),
      update: vi.fn(async ({ where: { id }, data }) => {
        const prev = store.trips.get(id);
        const next = { ...prev, ...data };
        store.trips.set(id, next);
        return next;
      }),
      updateMany: vi.fn(async ({ where, data }) => {
        const prev = store.trips.get(where.id);
        if (!prev || (where.status && prev.status !== where.status)) return { count: 0 };
        store.trips.set(where.id, { ...prev, ...data });
        return { count: 1 };
      }),
    },
    loadingRecord: {
      findFirst: vi.fn(async ({ where }) => store.loadingRecords.find((r) =>
        r.tripId === where.tripId && r.recordSource === where.recordSource,
      ) || null),
      create: vi.fn(async ({ data }) => {
        const rec = { id: `lr-${store.loadingRecords.length + 1}`, ...data };
        store.loadingRecords.push(rec);
        return rec;
      }),
    },
    offloadingRecord: {
      findFirst: vi.fn(async ({ where }) => store.offloadingRecords.find((r) =>
        r.tripId === where.tripId && r.recordSource === where.recordSource,
      ) || null),
      create: vi.fn(async ({ data }) => {
        const rec = { id: `or-${store.offloadingRecords.length + 1}`, ...data };
        store.offloadingRecords.push(rec);
        return rec;
      }),
      update: vi.fn(async ({ where: { id }, data }) => {
        const idx = store.offloadingRecords.findIndex((r) => r.id === id);
        store.offloadingRecords[idx] = { ...store.offloadingRecords[idx], ...data };
        return store.offloadingRecords[idx];
      }),
    },
    tripStatusHistory: {
      create: vi.fn(async ({ data }) => {
        store.statusHistory.push(data);
        return data;
      }),
    },
    tripDetention: {
      upsert: vi.fn(async ({ where: { tripId }, create, update }) => {
        if (store.detentions.has(tripId)) {
          const next = { ...store.detentions.get(tripId), ...update };
          store.detentions.set(tripId, next);
          return next;
        }
        const row = { ...create };
        store.detentions.set(tripId, row);
        return row;
      }),
    },
    cargoTripFieldAudit: {
      create: vi.fn(async ({ data }) => {
        store.audits.push(data);
        return data;
      }),
    },
    vehicle: {
      findUnique: vi.fn(async ({ where: { id } }) => store.vehicles.get(id) || {
        id, companyId: 'co1', isActive: true, deletedAt: null,
      }),
    },
    trailer: {
      findUnique: vi.fn(async ({ where: { id } }) => store.trailers.get(id) || {
        id, companyId: 'co1', isActive: true, deletedAt: null, status: 'AVAILABLE',
      }),
    },
    location: {
      findUnique: vi.fn(async ({ where: { id } }) => store.locations.get(id) || null),
    },
    serviceReport: {
      findMany: vi.fn(async ({ where }) => store.sheqHolds.filter((h) => h.dispatchHold && (where.OR || []).some((o) =>
        (o.heldVehicleId && o.heldVehicleId === h.heldVehicleId) || (o.heldTrailerId && o.heldTrailerId === h.heldTrailerId) || (o.heldDriverId && o.heldDriverId === h.heldDriverId)))),
    },
  };
}

let store;
let tx;

vi.mock('../src/config/prisma.js', () => ({
  default: {
    trip: {
      findUnique: vi.fn(async ({ where: { id } }) => store.trips.get(id) || null),
    },
    loadingRecord: {
      findFirst: vi.fn(async ({ where }) => store.loadingRecords.find((r) =>
        r.tripId === where.tripId && r.recordSource === where.recordSource,
      ) || null),
    },
    offloadingRecord: {
      findFirst: vi.fn(async ({ where }) => store.offloadingRecords.find((r) =>
        r.tripId === where.tripId && r.recordSource === where.recordSource,
      ) || null),
    },
    tripDetention: {
      upsert: vi.fn(async (args) => tx.tripDetention.upsert(args)),
    },
    // Allocation reads places, routes and rates before its transaction.
    location: {
      findUnique: vi.fn(async (args) => tx.location.findUnique(args)),
    },
    route: {
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
    },
    routeRefuelPoint: { findMany: vi.fn(async () => []) },
    $transaction: vi.fn(async (fn) => fn(tx)),
  },
}));

vi.mock('../src/services/fleet/reference.js', () => ({
  cleanShipmentNumber: (v) => (String(v ?? '').trim().toUpperCase() || null), assertShipmentNumberFree: vi.fn(async () => {}),
  nextTripNumber: vi.fn(async () => 'TRIP-TEST-001'),
  nextShipmentNumber: vi.fn(async () => 'SHP-202609-0001'),
}));

vi.mock('../src/services/fleet/trip.service.js', async (importOriginal) => ({
  // The real fuel-plan helpers (pure), so allocation copies the route's plan as it does live.
  routeFuelLitres: (await importOriginal()).routeFuelLitres,
  tripFuelPointRows: (await importOriginal()).tripFuelPointRows,
  assertDriverEligible: vi.fn(async (driverId) => ({
    id: driverId,
    companyId: 'co1',
    isActive: true,
    deletedAt: null,
    opStatus: 'ACTIVE',
    licenceExpiry: new Date('2027-01-01'),
  })),
}));

const complianceGate = vi.hoisted(() => ({ result: { eligible: true, blockers: [] } }));
vi.mock('../src/services/fleet/compliance.service.js', () => ({
  evaluateTripCompliance: vi.fn(async () => complianceGate.result),
  describeComplianceIssue: (b) => `${b.ownerType} ${b.kind} ${b.reason}`,
}));

// Starting transit waits for Finance to release the driver's mileage (tripStart.service, tested on its own).
const departure = vi.hoisted(() => ({
  assertMileageReleased: vi.fn(async () => null),
  assertDepartureSafety: vi.fn(async () => null),
}));
vi.mock('../src/services/fleet/tripStart.service.js', async (importOriginal) => ({ ...await importOriginal(), ...departure }));

vi.mock('../src/services/fleet/cargoRate.service.js', () => ({
  resolveRateForTrip: vi.fn(async () => ({
    rate: 95,
    rateBasis: 'PER_TON',
    currency: 'USD',
    cargoRateId: 'rate-1',
    rateOverrideReason: null,
    overridden: false,
  })),
}));

vi.mock('../src/services/fleet/cargoSettings.service.js', () => ({
  getFleetCargoSettings: vi.fn(async () => ({
    defaultCurrency: 'USD',
    varianceTonnageThreshold: 0.5,
    variancePercentThreshold: 2,
  })),
  ensureFleetCargoSettings: vi.fn(async (companyId) => ({ companyId, defaultCurrency: 'USD' })),
}));

import prisma from '../src/config/prisma.js';
import {
  allocateCargoTrip,
  recordCargoLoading,
  startCargoTransit,
  recordCargoOffload,
  upsertCargoDetention,
  closeCargoTrip,
  cancelCargoTrip,
  uploadCargoPod,
} from '../src/services/fleet/cargoMovement.service.js';

const actor = { id: 'user-1' };

const basePayload = {
  companyId: 'co1',
  clientId: 'cl1',
  cargoTypeId: 'cg1',
  loadingLocationId: 'l1',
  destinationLocationId: 'd1loc',
  vehicleId: 'v1',
  trailerId: 't1',
  driverId: 'd1',
  containerSize: 'LOOSE',
  direction: 'NB',
  allocationDate: '2026-09-01',
};

beforeEach(() => {
  store = createStore();
  tx = buildTx(store);
  vi.clearAllMocks();
});

describe('cargo allocation readiness', () => {
  it('refuses a truck whose blocking compliance documents are not valid', async () => {
    complianceGate.result = { eligible: false, blockers: [{ ownerType: 'VEHICLE', kind: 'INSURANCE', reason: 'EXPIRED' }] };
    try {
      await expect(allocateCargoTrip(basePayload, actor)).rejects.toThrow(/Truck not ready — compliance hold: VEHICLE INSURANCE EXPIRED/);
    } finally {
      complianceGate.result = { eligible: true, blockers: [] };
    }
  });

  it('refuses a truck with no driver', async () => {
    await expect(allocateCargoTrip({ ...basePayload, driverId: null }, actor)).rejects.toThrow(/driver must be assigned/);
  });
});

// Smart routing assessment 2026-12-13: new shipments had the right route but no
// fuel allocation and no refuel stops.
describe('cargo allocation fuel plan', () => {
  const route = { id: 'r1', companyId: 'co1', isActive: true, distanceKm: 1900, plannedFuelLitres: null, complianceOperation: 'LOCAL' };
  const stops = [
    { id: 'p1', sequence: 1, locationName: 'Chalinze', stationName: 'Lake Oil', stationId: 's1', expectedLitres: 50, region: null, country: 'TZ', notes: null },
    { id: 'p2', sequence: 2, locationName: 'Mbeya', stationName: null, stationId: null, expectedLitres: 35, region: 'Mbeya', country: 'TZ', notes: null },
  ];

  it("copies the route's refuel stops and their litres onto the new shipment", async () => {
    const { default: prisma } = await import('../src/config/prisma.js');
    prisma.route.findFirst.mockResolvedValueOnce(route);
    prisma.routeRefuelPoint.findMany.mockResolvedValueOnce(stops);
    const trip = await allocateCargoTrip({ ...basePayload, routeId: 'r1' }, actor);
    expect(trip.fuelAllocationLitres).toBe(85);
    const rows = tx.tripFuelPoint.createMany.mock.calls.at(-1)[0].data;
    expect(rows.map((r) => [r.sequence, r.locationName, r.expectedLitres, r.routeRefuelPointId, r.tripId])).toEqual([[1, 'Chalinze', 50, 'p1', trip.id], [2, 'Mbeya', 35, 'p2', trip.id]]);
  });

  it("keeps litres typed on the form over the route's", async () => {
    const { default: prisma } = await import('../src/config/prisma.js');
    prisma.route.findFirst.mockResolvedValueOnce({ ...route, plannedFuelLitres: 88 });
    prisma.routeRefuelPoint.findMany.mockResolvedValueOnce(stops);
    const trip = await allocateCargoTrip({ ...basePayload, routeId: 'r1', fuelAllocationLitres: 90 }, actor);
    expect(trip.fuelAllocationLitres).toBe(90);
  });
});

describe('cargo movement lifecycle integration', () => {
  it('runs allocate → load → transit → offload → detention → close', async () => {
    const trip = await allocateCargoTrip(basePayload, actor);
    expect(trip.status).toBe('ALLOCATED');
    expect(trip.tripKind).toBe('CARGO_MOVEMENT');
    expect(trip.shipmentNumber).toBe('SHP-202609-0001');

    const loading = await recordCargoLoading(trip.id, {
      loadingDate: '2026-09-10',
      actualTonnage: 32,
      sealNumber: 'SEAL-1',
    }, actor);
    expect(loading.expectedRevenue.toNumber()).toBe(3040);
    expect(store.trips.get(trip.id).status).toBe('LOADED');

    const inTransit = await startCargoTransit(trip.id, actor);
    expect(inTransit.status).toBe('IN_TRANSIT');

    const offload = await recordCargoOffload(trip.id, {
      offloadedDate: '2026-09-15',
      deliveredTonnage: 31.5,
    }, actor);
    expect(offload.actualRevenue.toNumber()).toBeCloseTo(2992.5, 1);
    expect(store.trips.get(trip.id).status).toBe('OFFLOADED');

    const detention = await upsertCargoDetention(trip.id, {
      detentionDays: 2,
      ratePerDay: 100,
      discountPercent: 10,
    }, actor);
    expect(Number(detention.amountAfterDiscount)).toBe(180);

    const closed = await closeCargoTrip(trip.id, actor);
    expect(closed.status).toBe('CLOSED');
    expect(store.statusHistory.map((h) => h.toStatus)).toEqual(
      expect.arrayContaining(['ALLOCATED', 'LOADED', 'IN_TRANSIT', 'OFFLOADED', 'CLOSED']),
    );
  });

  it('allows offload directly from LOADED without transit', async () => {
    const trip = await allocateCargoTrip(basePayload, actor);
    await recordCargoLoading(trip.id, { loadingDate: '2026-09-10', actualTonnage: 20 }, actor);
    await recordCargoOffload(trip.id, { offloadedDate: '2026-09-12', deliveredTonnage: 19.5 }, actor);
    expect(store.trips.get(trip.id).status).toBe('OFFLOADED');
  });

  it('flags review when variance exceeds threshold', async () => {
    const trip = await allocateCargoTrip(basePayload, actor);
    await recordCargoLoading(trip.id, { loadingDate: '2026-09-10', actualTonnage: 32 }, actor);
    await recordCargoOffload(trip.id, { offloadedDate: '2026-09-12', deliveredTonnage: 30 }, actor);
    expect(store.trips.get(trip.id).reviewRequired).toBe(true);
  });
});

describe('cargo departure and SHEQ holds', () => {
  it('a SHEQ hold on the truck blocks a new allocation', async () => {
    store.sheqHolds.push({ id: 'sr1', reportNumber: 'SR-1', dispatchHold: true, heldVehicleId: 'v1', categoryLabel: 'Accident', dispatchHoldReason: 'Investigation' });
    await expect(allocateCargoTrip(basePayload, actor)).rejects.toThrow(/Truck is on SHEQ hold/);
    expect(store.trips.size).toBe(0);
  });

  it('transit waits for Finance to release the driver\'s mileage', async () => {
    const trip = await allocateCargoTrip(basePayload, actor);
    await recordCargoLoading(trip.id, { loadingDate: '2026-09-10', actualTonnage: 32, sealNumber: 'SEAL-1' }, actor);
    departure.assertMileageReleased.mockRejectedValueOnce(Object.assign(new Error('Departure blocked: the driver\'s mileage is not released yet'), { statusCode: 400 }));
    await expect(startCargoTransit(trip.id, actor)).rejects.toThrow(/mileage is not released/);
    expect(store.trips.get(trip.id).status).toBe('LOADED');
    expect(departure.assertMileageReleased).toHaveBeenCalledWith(expect.objectContaining({ id: trip.id }), actor, expect.anything());
  });

  it('keeps cargo loaded while the shared departure safety check blocks the journey', async () => {
    const trip = await allocateCargoTrip(basePayload, actor);
    await recordCargoLoading(trip.id, { loadingDate: '2026-09-10', actualTonnage: 32 }, actor);
    departure.assertDepartureSafety.mockRejectedValueOnce(new Error('Pre-trip inspection is not cleared'));
    await expect(startCargoTransit(trip.id, actor)).rejects.toThrow(/pre-trip inspection/i);
    expect(store.trips.get(trip.id).status).toBe('LOADED');
    expect(departure.assertDepartureSafety).toHaveBeenCalledWith(expect.objectContaining({ id: trip.id }));
  });

  it('rejects kilogram-scale weights before recording loading or delivery', async () => {
    const trip = await allocateCargoTrip(basePayload, actor);
    await expect(recordCargoLoading(trip.id, { actualTonnage: 25000 }, actor)).rejects.toThrow(/enter tonnes, not kilograms/i);
    expect(store.trips.get(trip.id).status).toBe('ALLOCATED');
    await recordCargoLoading(trip.id, { actualTonnage: 25 }, actor);
    await expect(recordCargoOffload(trip.id, { deliveredTonnage: 24750 }, actor)).rejects.toThrow(/enter tonnes, not kilograms/i);
    expect(store.trips.get(trip.id).status).toBe('LOADED');
  });
});

describe('cargo double-allocation prevention', () => {
  it('blocks cargo allocation while the truck has a delivered dispatch trip', async () => {
    store.trips.set('dispatch1', { id: 'dispatch1', number: 'ABC', companyId: 'co1', vehicleId: 'v1', tripKind: 'DISPATCH', status: 'DELIVERED' });
    await expect(allocateCargoTrip(basePayload, actor)).rejects.toThrow('still in trip ABC');
    expect(store.trips.size).toBe(1);
  });
  it('blocks truck already on an active cargo shipment', async () => {
    await allocateCargoTrip(basePayload, actor);
    await expect(allocateCargoTrip({
      ...basePayload,
      trailerId: 't2',
      driverId: 'd2',
    }, actor)).rejects.toThrow(/truck is still in trip TRIP-TEST-001/i);
  });

  it('blocks trailer already on an active cargo shipment', async () => {
    await allocateCargoTrip(basePayload, actor);
    await expect(allocateCargoTrip({
      ...basePayload,
      vehicleId: 'v2',
      driverId: 'd2',
    }, actor)).rejects.toThrow(/trailer is allocated/i);
  });

  it('blocks driver already on an active cargo shipment', async () => {
    await allocateCargoTrip(basePayload, actor);
    await expect(allocateCargoTrip({
      ...basePayload,
      vehicleId: 'v2',
      trailerId: 't2',
    }, actor)).rejects.toThrow(/driver is allocated/i);
  });

  it('blocks after offload and releases the truck only after explicit closure', async () => {
    const trip = await allocateCargoTrip(basePayload, actor);
    await recordCargoLoading(trip.id, { loadingDate: '2026-09-10', actualTonnage: 25 }, actor);
    await recordCargoOffload(trip.id, { offloadedDate: '2026-09-12', deliveredTonnage: 25 }, actor);

    await expect(allocateCargoTrip(basePayload, actor)).rejects.toThrow(/still in trip/);
    await closeCargoTrip(trip.id, actor);
    const next = await allocateCargoTrip({
      ...basePayload,
      vehicleId: 'v1',
      trailerId: 't1',
      driverId: 'd1',
    }, actor);
    expect(next.status).toBe('ALLOCATED');
  });

  it('releases resources after cancellation from ALLOCATED', async () => {
    const trip = await allocateCargoTrip(basePayload, actor);
    await cancelCargoTrip(trip.id, actor, { reason: 'Client cancelled order' });
    expect(store.trips.get(trip.id).status).toBe('CANCELLED');

    const next = await allocateCargoTrip(basePayload, actor);
    expect(next.status).toBe('ALLOCATED');
  });
});

describe('cargo status transition guards', () => {
  it('rejects loading when not ALLOCATED', async () => {
    const trip = await allocateCargoTrip(basePayload, actor);
    await recordCargoLoading(trip.id, { loadingDate: '2026-09-10', actualTonnage: 20 }, actor);
    await expect(recordCargoLoading(trip.id, { loadingDate: '2026-09-11', actualTonnage: 20 }, actor))
      .rejects.toThrow(/Cannot move cargo shipment from LOADED to LOADED/);
  });

  it('rejects transit when not LOADED', async () => {
    const trip = await allocateCargoTrip(basePayload, actor);
    await expect(startCargoTransit(trip.id, actor)).rejects.toThrow(/Cannot move cargo shipment from ALLOCATED to IN_TRANSIT/);
  });

  it('rejects close before OFFLOADED', async () => {
    const trip = await allocateCargoTrip(basePayload, actor);
    await expect(closeCargoTrip(trip.id, actor)).rejects.toThrow(/Cannot move cargo shipment from ALLOCATED to CLOSED/);
  });

  it('rejects cancellation from IN_TRANSIT', async () => {
    const trip = await allocateCargoTrip(basePayload, actor);
    await recordCargoLoading(trip.id, { loadingDate: '2026-09-10', actualTonnage: 20 }, actor);
    await startCargoTransit(trip.id, actor);
    await expect(cancelCargoTrip(trip.id, actor, { reason: 'Too late' }))
      .rejects.toThrow(/Cancellation is only allowed from ALLOCATED or LOADED/);
  });

  it('requires cancellation reason', async () => {
    const trip = await allocateCargoTrip(basePayload, actor);
    await expect(cancelCargoTrip(trip.id, actor, { reason: '  ' }))
      .rejects.toThrow(/Cancellation reason is required/);
  });
});

describe('dispatch trip regression', () => {
  it('rejects cargo loading on a DISPATCH trip', async () => {
    store.trips.set('dispatch-1', {
      id: 'dispatch-1',
      tripKind: 'DISPATCH',
      status: 'LOADED',
      companyId: 'co1',
      allocationDate: new Date('2026-09-01'),
      containerSize: 'LOOSE',
      rate: 100,
      rateBasis: 'PER_TON',
    });
    await expect(recordCargoLoading('dispatch-1', { loadingDate: '2026-09-10', actualTonnage: 10 }, actor))
      .rejects.toThrow(/Cargo Movement shipments only/);
  });

  it('rejects cargo transit on a DISPATCH trip', async () => {
    store.trips.set('dispatch-2', {
      id: 'dispatch-2',
      tripKind: 'DISPATCH',
      status: 'LOADED',
      companyId: 'co1',
    });
    await expect(startCargoTransit('dispatch-2', actor))
      .rejects.toThrow(/Cargo Movement shipments only/);
  });
});

describe('cargo POD audit', () => {
  it('records POD upload after offloading', async () => {
    const trip = await allocateCargoTrip(basePayload, actor);
    await recordCargoLoading(trip.id, { loadingDate: '2026-09-10', actualTonnage: 20 }, actor);
    await recordCargoOffload(trip.id, { offloadedDate: '2026-09-12', deliveredTonnage: 20 }, actor);

    prisma.offloadingRecord.findFirst.mockResolvedValue(store.offloadingRecords[0]);
    const result = await uploadCargoPod(trip.id, { podKey: 'pods/co1/shp-1.pdf' }, actor);
    expect(result.podStatus).toBe('UPLOADED');
    expect(store.audits.some((a) => a.fieldName === 'podKey')).toBe(true);
  });

  it('rejects POD upload before offloading', async () => {
    const trip = await allocateCargoTrip(basePayload, actor);
    prisma.offloadingRecord.findFirst.mockResolvedValue(null);
    await expect(uploadCargoPod(trip.id, { podKey: 'pods/x.pdf' }, actor))
      .rejects.toThrow(/Record offloading before uploading POD/);
  });
});
