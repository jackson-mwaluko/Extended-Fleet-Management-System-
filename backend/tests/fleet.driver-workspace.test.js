import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    user: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    refreshToken: { updateMany: vi.fn() },
    employee: { findUnique: vi.fn(), findFirst: vi.fn() },
    driverProfile: { findUnique: vi.fn() },
    vehicle: { findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn() },
    fleetAccessGrant: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    fleetRolePermissionOverride: { findMany: vi.fn().mockResolvedValue([]) },
  },
}));

import { normalizeDriverUsername, generateFleetTemporaryPassword } from '../src/services/fleet/driverIdentity.service.js';
import { FLEET_ROLE_BUNDLES, TM_REMOVED_APPROVAL_KEYS } from '../src/config/fleetPermissions.js';
import { mandatoryEffectivePermissionsForRole } from '../src/services/fleet/roleBundle.service.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const schema = fs.readFileSync(path.resolve(here, '../prisma/schema.prisma'), 'utf8');
// The earlier migrations, including driver_fleet_workspace, were squashed into this baseline.
const migration = fs.readFileSync(path.resolve(here, '../prisma/migrations/20261031000000_initial_baseline/migration.sql'), 'utf8');

describe('driver authentication and operational role bundles', () => {
  it('normalizes a Tanzania truck registration into a login username', () => {
    expect(normalizeDriverUsername(' t 123 abc ')).toBe('T123ABC');
    expect(normalizeDriverUsername('T-456 XYZ')).toBe('T-456XYZ');
  });

  it('exports a truck-number fallback for driver login', async () => {
    const { findDriverAccountByTruckNumber } = await import('../src/services/fleet/driverIdentity.service.js');
    expect(typeof findDriverAccountByTruckNumber).toBe('function');
    await expect(findDriverAccountByTruckNumber('ab')).resolves.toBeNull();
  });

  it('creates a temporary password that meets the forced-change minimum', () => {
    const password = generateFleetTemporaryPassword();
    expect(password.length).toBeGreaterThanOrEqual(8);
    expect(password).toMatch(/[A-Z]/);
    expect(password).toMatch(/[0-9]/);
    expect(password).toMatch(/!/);
  });

  it('grants the correct minimum workflow to each transport role', () => {
    expect(FLEET_ROLE_BUNDLES.DRIVER).toEqual(expect.arrayContaining([
      'fleet.driver.trip.update', 'fleet.fuel.request', 'fleet.workshop.issue.create', 'fleet.trip.accept',
    ]));
    expect(FLEET_ROLE_BUNDLES.TRANSPORT_COORDINATOR).toEqual(expect.arrayContaining([
      'fleet.driver.assign', 'fleet.driver.password.reset', 'fleet.tc.trip.update_on_behalf',
    ]));
    // Coordinators run cargo on their own trucks (limited to their trucks on the server,
    // services/fleet/coordinatorTrucks.js); closing, rates, master data and imports stay with managers.
    expect(FLEET_ROLE_BUNDLES.TRANSPORT_COORDINATOR).toEqual(expect.arrayContaining(['fleet.cargo.view', 'fleet.cargo.allocate', 'fleet.cargo.loading.all', 'fleet.cargo.transit', 'fleet.cargo.offloading.all']));
    for (const permission of ['fleet.cargo.close', 'fleet.cargo.rate.override', 'fleet.cargo.master', 'fleet.cargo.import']) {
      expect(FLEET_ROLE_BUNDLES.TRANSPORT_COORDINATOR).not.toContain(permission);
    }
    expect(FLEET_ROLE_BUNDLES.TRANSPORT_MANAGER).toEqual(expect.arrayContaining([
      'fleet.cargo.loading.all', 'fleet.cargo.offloading.all',
      'fleet.cargo.close', 'fleet.cargo.rate.override', 'fleet.cargo.master', 'fleet.cargo.import',
    ]));
    expect(FLEET_ROLE_BUNDLES.LOADING_OFFICER).toEqual(['fleet.cargo.loading.all']);
    expect(FLEET_ROLE_BUNDLES.OFFLOADING_OFFICER).toEqual(['fleet.cargo.offloading.all']);
    // Transport & Operations Managers manage the fleet register (add trucks &
    // trailers, hook, bulk-import) and assign drivers/coordinators/routes…
    expect(FLEET_ROLE_BUNDLES.TRANSPORT_MANAGER).toEqual(expect.arrayContaining([
      'fleet.route.manage',
      'fleet.vehicle.create', 'fleet.trailer.create', 'fleet.trailer.assign', 'fleet.driver.assign', 'fleet.coordinator.assign', 'fleet.data.import',
    ]));
    // …but every Fleet approval rests with the Operations Manager.
    for (const permission of TM_REMOVED_APPROVAL_KEYS) {
      expect(FLEET_ROLE_BUNDLES.TRANSPORT_MANAGER).not.toContain(permission);
    }
    expect(FLEET_ROLE_BUNDLES.OPERATIONS_MANAGER).toEqual(expect.arrayContaining([
      'fleet.trip.offer', 'fleet.fuel.approve', 'fleet.expense.review', 'fleet.mileage.review', 'fleet.fine.review',
      'fleet.logbook.authorize', 'fleet.route.overstay.manage', 'fleet.compliance.close',
    ]));
    expect(FLEET_ROLE_BUNDLES.OPERATIONS_MANAGER).toEqual(expect.arrayContaining([
      'fleet.trip.complete', 'fleet.analytics.view',
      'fleet.vehicle.create', 'fleet.trailer.create', 'fleet.trailer.assign', 'fleet.driver.assign', 'fleet.coordinator.assign', 'fleet.data.import',
    ]));
    // …but NEITHER may create driver profiles — that stays with HR.
    expect(FLEET_ROLE_BUNDLES.TRANSPORT_MANAGER).not.toContain('fleet.driver.manage');
    expect(FLEET_ROLE_BUNDLES.OPERATIONS_MANAGER).not.toContain('fleet.driver.manage');
  });

  it('keeps executive truck-allocation oversight in the mandatory permission floor', async () => {
    for (const role of ['GENERAL_MANAGER', 'GCEO', 'GCFO']) {
      await expect(mandatoryEffectivePermissionsForRole(role)).resolves.toContain('fleet.vehicle.view');
    }
  });
});

describe('driver fleet database extension', () => {
  it('contains the new roles and route refuelling model', () => {
    for (const role of ['DRIVER', 'TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER']) {
      expect(schema).toContain(`  ${role}`);
      expect(migration).toContain(`'${role}'`);
    }
    expect(schema).toContain('model RouteRefuelPoint');
    expect(schema).toContain('refuelPoints RouteRefuelPoint[]');
  });

  it('requires proof-of-delivery support and daily truck checks', () => {
    for (const field of ['tyreCondition', 'engineOilLevel', 'brakeCondition', 'checkPassed', 'proofOfDeliveryKey']) {
      expect(schema).toContain(field);
      expect(migration).toContain(`"${field}"`);
    }
  });
});
