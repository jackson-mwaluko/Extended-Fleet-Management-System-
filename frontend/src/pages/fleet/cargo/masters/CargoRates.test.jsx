import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../../api/client.js', () => ({ api: { get: vi.fn() } }));
const { routeChoices } = await import('./CargoRates.jsx');

describe('rates priced on a route', () => {
  it('offers each route with the two places it runs between, linked or found by name', () => {
    const places = [{ id: 'dar', name: 'DAR ES SALAAM' }, { id: 'ndola', name: 'NDOLA' }, { id: 'kitwe', name: 'KITWE' }];
    const routes = [
      { id: 'r1', name: 'DAR → NDOLA', origin: 'DAR ES SALAAM', destination: 'NDOLA', originLocationId: 'dar', destinationLocationId: 'ndola' },
      { id: 'r2', name: 'DAR → KITWE', origin: 'Dar es Salaam, Tanzania', destination: 'kitwe' }, // not linked yet: by name
      { id: 'r3', name: 'DAR → LUSAKA', origin: 'DAR ES SALAAM', destination: 'LUSAKA' }, // no such place: not offered
    ];
    expect(routeChoices(routes, places)).toEqual([
      { id: 'r1', label: 'DAR → NDOLA', from: 'dar', to: 'ndola' },
      { id: 'r2', label: 'DAR → KITWE', from: 'dar', to: 'kitwe' },
    ]);
  });
});
