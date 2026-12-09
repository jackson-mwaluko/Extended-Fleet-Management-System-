import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  places: [],
  routes: [],
  $executeRaw: vi.fn(async () => 1),
  $transaction: vi.fn(async (fn) => fn(db)),
  location: {
    findMany: vi.fn(async () => db.places),
    create: vi.fn(async ({ data }) => { const row = { id: `loc-${data.name}`, ...data }; db.places.push(row); return row; }),
  },
  route: {
    findFirst: vi.fn(async ({ where }) => db.routes.find((r) => r.originLocationId === where.originLocationId && r.destinationLocationId === where.destinationLocationId) || null),
    findMany: vi.fn(async () => db.routes),
    update: vi.fn(async ({ where, data }) => Object.assign(db.routes.find((r) => r.id === where.id), data)),
  },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db }));
const { findPlace, placesByName, routeEnds, routeBetween, linkRoutesToPlaces, sameEnd } = await import('../src/services/fleet/routePlaces.service.js');

beforeEach(() => {
  db.places = [{ id: 'dar', name: 'DAR ES SALAAM', country: 'TANZANIA' }, { id: 'ndola', name: 'NDOLA', country: 'ZAMBIA' }];
  db.routes = [];
  vi.clearAllMocks();
});

describe('routes built from places', () => {
  it('knows a place however its name is typed, with or without the country', async () => {
    const known = await placesByName('c1');
    expect(findPlace(known, '  dar es   salaam ')?.id).toBe('dar');
    expect(findPlace(known, 'DAR ES SALAAM, TANZANIA')?.id).toBe('dar');
    expect(findPlace(known, 'KITWE')).toBeNull();
    expect(sameEnd('Ndola', 'NDOLA, ZAMBIA')).toBe(true);
    expect(sameEnd('Ndola', 'Kitwe')).toBe(false);
  });

  it('turns a route\'s two names into places, adding a new town once', async () => {
    const ends = await routeEnds('c1', { origin: 'Dar es Salaam', destination: 'Kitwe' }, { userId: 'u1' });
    expect(ends).toEqual({ origin: 'DAR ES SALAAM', destination: 'KITWE', originLocationId: 'dar', destinationLocationId: 'loc-KITWE' });
    expect(db.location.create).toHaveBeenCalledTimes(1);
    expect(db.location.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ name: 'KITWE', type: 'BOTH', createdById: 'u1' }) }));
    // Only what is being changed is touched.
    expect(await routeEnds('c1', { destination: 'Ndola' })).toEqual({ origin: undefined, destination: 'NDOLA', originLocationId: undefined, destinationLocationId: 'ndola' });
  });

  it('finds the route a shipment takes, by its places first and its names second', async () => {
    db.routes = [
      { id: 'r-linked', companyId: 'c1', origin: 'DAR ES SALAAM', destination: 'NDOLA', originLocationId: 'dar', destinationLocationId: 'ndola', isActive: true },
      { id: 'r-text', companyId: 'c1', origin: 'TANGA, TANZANIA', destination: 'KITWE, ZAMBIA', isActive: true },
    ];
    expect((await routeBetween('c1', { loadingLocationId: 'dar', destinationLocationId: 'ndola' }))?.id).toBe('r-linked');
    expect((await routeBetween('c1', { loadingPoint: 'Tanga', offloadingPoint: 'Kitwe' }))?.id).toBe('r-text');
    expect(await routeBetween('c1', { loadingPoint: 'Tanga', offloadingPoint: 'Lusaka' })).toBeNull();
  });

  it('links existing routes by name, and only reports what it cannot match unless asked to create it', async () => {
    db.routes = [
      { id: 'r1', companyId: 'c1', name: 'DAR → NDOLA', origin: 'DAR ES SALAAM, TANZANIA', destination: 'Ndola', originLocationId: null, destinationLocationId: null },
      { id: 'r2', companyId: 'c1', name: 'DAR → LUSAKA', origin: 'Dar es Salaam', destination: 'Lusaka', originLocationId: null, destinationLocationId: null },
    ];
    const dry = await linkRoutesToPlaces();
    expect(dry.linked.map((l) => l.routeId)).toEqual(['r1', 'r2']);
    expect(dry.missing).toEqual([{ routeId: 'r2', route: 'DAR → LUSAKA', end: 'destination', name: 'Lusaka' }]);
    expect(db.route.update).not.toHaveBeenCalled();

    const applied = await linkRoutesToPlaces({ apply: true, createMissing: true });
    expect(applied.created).toEqual([{ companyId: 'c1', name: 'LUSAKA' }]);
    expect(db.routes[0]).toMatchObject({ originLocationId: 'dar', destinationLocationId: 'ndola' });
    expect(db.routes[1]).toMatchObject({ originLocationId: 'dar', destinationLocationId: 'loc-LUSAKA' });
  });
});
