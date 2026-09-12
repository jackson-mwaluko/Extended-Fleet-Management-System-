import { describe, it, expect } from 'vitest';
import { canAssignVehicle, driverRouting, vehicleStatusForJob, NON_ASSIGNABLE_VEHICLE_STATUSES } from '../src/services/workshop/bridge.service.js';

describe('vehicle assignment safety gate (§33/§39)', () => {
  it('allows available/assigned vehicles', () => {
    expect(canAssignVehicle('AVAILABLE')).toBe(true);
    expect(canAssignVehicle('ASSIGNED')).toBe(true);
  });
  it('blocks workshop / unsafe / out-of-service vehicles', () => {
    for (const s of NON_ASSIGNABLE_VEHICLE_STATUSES) expect(canAssignVehicle(s), s).toBe(false);
    expect(canAssignVehicle('UNDER_MAINTENANCE')).toBe(false);
    expect(canAssignVehicle('OUT_OF_SERVICE')).toBe(false);
  });
});

describe('driver defect routing (§4)', () => {
  it('a minor defect stays with Workshop', () => {
    const r = driverRouting({});
    expect(r.severity).toBe('MINOR');
    expect(r.primary).toBe('WORKSHOP');
    expect(r.modules).toEqual(['WORKSHOP']);
  });
  it('a safety risk escalates to serious and adds SHEQ + Fleet', () => {
    const r = driverRouting({ safetyRisk: true });
    expect(r.severity).toBe('SERIOUS');
    expect(r.modules).toContain('SHEQ');
    expect(r.modules).toContain('FLEET');
  });
  it('injury / fire / brake-failure is critical and SHEQ-led', () => {
    const r = driverRouting({ brakeOrSteeringFailure: true });
    expect(r.severity).toBe('CRITICAL');
    expect(r.primary).toBe('SHEQ');
    expect(r.modules[0]).toBe('SHEQ');
    expect(r.modules).toContain('WORKSHOP');
  });
  it('cannot-move (no safety risk) adds Fleet but stays Workshop-led', () => {
    const r = driverRouting({ cannotMove: true });
    expect(r.primary).toBe('WORKSHOP');
    expect(r.modules).toContain('FLEET');
    expect(r.severity).toBe('SERIOUS');
  });
});

describe('vehicle status for job stage', () => {
  it('released → available, everything else → under maintenance', () => {
    expect(vehicleStatusForJob('RELEASED')).toBe('AVAILABLE');
    expect(vehicleStatusForJob('REPORTED')).toBe('UNDER_MAINTENANCE');
    expect(vehicleStatusForJob('UNDER_REPAIR')).toBe('UNDER_MAINTENANCE');
  });
});
