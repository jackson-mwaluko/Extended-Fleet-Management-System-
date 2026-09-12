// Pure helpers for turning a Fleet record into a SHEQ ServiceReport payload.
// Kept pure so mapping + idempotency logic is unit-tested without a DB.

// Fleet severity strings → SHEQ ReportSeverity.
export function mapFleetSeverity(sev) {
  const s = String(sev || '').toUpperCase();
  if (['CRITICAL', 'FATAL', 'SEVERE'].includes(s)) return 'CRITICAL';
  if (['HIGH', 'SERIOUS', 'MAJOR'].includes(s)) return 'SERIOUS';
  if (['MEDIUM', 'MODERATE'].includes(s)) return 'MODERATE';
  return 'MINOR';
}

// Definitions for the two supported Fleet sources.
export const FLEET_SOURCES = {
  EMERGENCY_REPORT: { serviceArea: 'SAFETY', categoryCode: 'ROAD_ACCIDENT', workshop: false },
  VEHICLE_ISSUE: { serviceArea: 'FLEET', categoryCode: 'VEHICLE_BREAKDOWN', workshop: true },
};

// Build the ServiceReport data for a Fleet source record. `source` is the row.
export function buildFleetReportPayload({ sourceType, source, actorId }) {
  const def = FLEET_SOURCES[sourceType];
  if (!def) throw new Error(`Unknown fleet source type: ${sourceType}`);
  return {
    companyId: source.companyId,
    serviceArea: def.serviceArea,
    categoryCode: def.categoryCode,
    responsibleArea: def.serviceArea,
    description: source.description || source.title || `${sourceType} ${source.id}`,
    severity: mapFleetSeverity(source.severity),
    relatedVehicleId: source.vehicleId || null,
    relatedTripId: source.tripId || null,
    relatedIncidentId: source.id,
    relatedIncidentType: sourceType,
    workshopPending: def.workshop,
    createdById: actorId || null,
    reporterId: actorId || null,
  };
}

// The dedupe key that guarantees one linked record per Fleet source (§29).
export function dedupeWhere(sourceType, sourceId) {
  return { relatedIncidentType: sourceType, relatedIncidentId: sourceId };
}

export default { mapFleetSeverity, FLEET_SOURCES, buildFleetReportPayload, dedupeWhere };
