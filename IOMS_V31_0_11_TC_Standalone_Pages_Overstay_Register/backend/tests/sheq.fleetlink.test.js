import { describe, it, expect } from 'vitest';
import { mapFleetSeverity, buildFleetReportPayload, dedupeWhere, FLEET_SOURCES } from '../src/services/sheq/fleetLink.service.js';

describe('fleet severity → SHEQ severity', () => {
  it('maps the bands', () => {
    expect(mapFleetSeverity('CRITICAL')).toBe('CRITICAL');
    expect(mapFleetSeverity('HIGH')).toBe('SERIOUS');
    expect(mapFleetSeverity('MEDIUM')).toBe('MODERATE');
    expect(mapFleetSeverity('LOW')).toBe('MINOR');
    expect(mapFleetSeverity(undefined)).toBe('MINOR');
  });
});

describe('buildFleetReportPayload (§29 — one linked record)', () => {
  it('an emergency report routes to SAFETY and is not workshop-pending', () => {
    const p = buildFleetReportPayload({ sourceType: 'EMERGENCY_REPORT', source: { id: 'em1', companyId: 'c1', vehicleId: 'v1', description: 'Rollover on highway', severity: 'CRITICAL' }, actorId: 'u1' });
    expect(p.serviceArea).toBe('SAFETY');
    expect(p.severity).toBe('CRITICAL');
    expect(p.relatedVehicleId).toBe('v1');
    expect(p.relatedIncidentType).toBe('EMERGENCY_REPORT');
    expect(p.relatedIncidentId).toBe('em1');
    expect(p.workshopPending).toBe(false);
  });
  it('a vehicle issue routes to FLEET and IS workshop-pending', () => {
    const p = buildFleetReportPayload({ sourceType: 'VEHICLE_ISSUE', source: { id: 'vi1', companyId: 'c1', vehicleId: 'v2', title: 'Brake fault', severity: 'HIGH' }, actorId: 'u1' });
    expect(p.serviceArea).toBe('FLEET');
    expect(p.workshopPending).toBe(true);
    expect(p.description).toBe('Brake fault'); // falls back to title
    expect(p.severity).toBe('SERIOUS');
  });
  it('rejects an unknown source type', () => {
    expect(() => buildFleetReportPayload({ sourceType: 'NOPE', source: {} })).toThrow();
  });
});

describe('dedupe key guarantees one linked record', () => {
  it('keys on incident type + id', () => {
    expect(dedupeWhere('VEHICLE_ISSUE', 'vi1')).toEqual({ relatedIncidentType: 'VEHICLE_ISSUE', relatedIncidentId: 'vi1' });
  });
  it('both supported sources are defined', () => {
    expect(Object.keys(FLEET_SOURCES).sort()).toEqual(['EMERGENCY_REPORT', 'VEHICLE_ISSUE']);
  });
});
