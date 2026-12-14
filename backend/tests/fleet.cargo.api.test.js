import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import * as cargoSchemas from '../src/validators/cargoSchemas.js';

describe('cargo API schemas', () => {
  it('accepts valid allocate payload', () => {
    const result = cargoSchemas.allocateCargoSchema.body.safeParse({
      companyId: 'co1',
      clientId: 'cl1',
      cargoTypeId: 'ct1',
      loadingLocationId: 'l1',
      destinationLocationId: 'd1',
      vehicleId: 'v1',
      trailerId: 't1',
      driverId: 'dr1',
      containerSize: 'LOOSE',
    });
    expect(result.success).toBe(true);
  });

  it('rejects allocate without required assignment fields', () => {
    const result = cargoSchemas.allocateCargoSchema.body.safeParse({
      companyId: 'co1',
      clientId: 'cl1',
      containerSize: 'C40',
    });
    expect(result.success).toBe(false);
  });

  it('coerces list query pagination', () => {
    const result = cargoSchemas.cargoListQuerySchema.query.safeParse({ page: '2', limit: '25' });
    expect(result.success).toBe(true);
    expect(result.data.page).toBe(2);
    expect(result.data.limit).toBe(25);
  });

  it('requires cancel reason', () => {
    const result = cargoSchemas.cancelCargoSchema.body.safeParse({});
    expect(result.success).toBe(false);
  });

  it('validates detention numeric bounds', () => {
    const ok = cargoSchemas.detentionCargoSchema.body.safeParse({
      detentionDays: 2,
      ratePerDay: 150,
      discountPercent: 5,
    });
    expect(ok.success).toBe(true);
    const bad = cargoSchemas.detentionCargoSchema.body.safeParse({
      detentionDays: 1,
      ratePerDay: 100,
      discountPercent: 120,
    });
    expect(bad.success).toBe(false);
  });
});

describe('cargo route module wiring', () => {
  it('loads fleet router with cargo handlers', async () => {
    const fleet = await import('../src/routes/fleet.js');
    expect(fleet.default).toBeTruthy();
    const stack = fleet.default.stack || [];
    const paths = stack
      .map((layer) => layer.route?.path)
      .filter(Boolean);
    expect(paths.some((p) => p.includes('/cargo/shipments'))).toBe(true);
    expect(paths.some((p) => p.includes('/cargo/rates'))).toBe(true);
    expect(paths.some((p) => p.includes('/cargo/clients/import/template'))).toBe(true);
    expect(paths.some((p) => p.includes('/cargo/clients/:id/usage'))).toBe(true);
    expect(paths.some((p) => p.includes('/cargo/cargo-types/:id'))).toBe(true);
    expect(paths.some((p) => p.includes('/cargo/reports/:kind/export'))).toBe(true);
  }, 30000); // importing the whole fleet router takes several seconds when the suite runs in parallel
});
