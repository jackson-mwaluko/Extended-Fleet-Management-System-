import { describe, it, expect } from 'vitest';
import { classifyTruck, reasonKey } from '../src/services/fleet/fleetStatus.service.js';

describe('fleet status classification', () => {
  it('counts any open trip as on trip, whatever the blockers', () => {
    const c = classifyTruck({ openTrip: { status: 'AT_BORDER' }, readiness: { blockers: [{ code: 'NO_DRIVER', source: 'DRIVER' }] } });
    expect(c).toMatchObject({ state: 'ON_TRIP', stage: 'atBorder' });
    expect(classifyTruck({ openTrip: { status: 'OFFERED_TO_DRIVER' } }).stage).toBe('planned');
    expect(classifyTruck({ openTrip: { status: 'DELAYED' } }).stage).toBe('onRoute');
  });

  it('is ready only with no open trip and no blockers', () => {
    expect(classifyTruck({ openTrip: null, readiness: { blockers: [], warnings: [{}] } }).state).toBe('READY');
    expect(classifyTruck({ openTrip: null, readiness: null }).state).toBe('NOT_READY');
  });

  it('buckets blockers and picks the first reason as primary', () => {
    const c = classifyTruck({ openTrip: null, readiness: { blockers: [
      { source: 'COMPLIANCE', code: 'DOC_INSURANCE', metadata: { ownerType: 'TRAILER' } },
      { source: 'FLEET', code: 'NO_TRAILER' },
      { source: 'DRIVER', code: 'NO_DRIVER' },
    ] } });
    expect(c.state).toBe('NOT_READY');
    expect(c.reasons).toEqual(['noDriver', 'noTrailer', 'trailerCompliance']);
    expect(c.primary).toBe('noDriver');
  });

  it('maps sources to reasons', () => {
    expect(reasonKey({ source: 'FLEET', code: 'VEHICLE_STATUS' })).toBe('truckDown');
    expect(reasonKey({ source: 'COMPLIANCE', code: 'DOC_X', metadata: { ownerType: 'VEHICLE' } })).toBe('truckCompliance');
    expect(reasonKey({ source: 'COMPLIANCE', code: 'DOC_X', metadata: { ownerType: 'DRIVER' } })).toBe('driverDocuments');
    expect(reasonKey({ source: 'WORKSHOP', code: 'JOB_GROUNDED' })).toBe('workshop');
    expect(reasonKey({ source: 'SHEQ', code: 'ACCIDENT_HOLD' })).toBe('sheq');
    expect(reasonKey({ source: 'DRIVER', code: 'LICENCE_MISSING' })).toBe('driverRestricted');
    expect(reasonKey({ source: 'FLEET', code: 'MANUAL_HOLD' })).toBe('otherHold');
  });
});
