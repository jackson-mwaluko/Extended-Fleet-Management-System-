import prisma from '../../config/prisma.js';

const ACTIVE_STATUSES = new Set([
  'DRAFT', 'AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'ACCEPTED', 'PRE_TRIP_INSPECTION',
  'READY_FOR_LOADING', 'LOADING', 'LOADED', 'ALLOCATED', 'DEPARTED', 'IN_TRANSIT',
  'DELAYED', 'AT_BORDER', 'ARRIVED', 'OFFLOADING', 'SUSPENDED',
]);

const at = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const startOf = (trip) => at(trip.actualDeparture) || at(trip.expectedDeparture) || at(trip.expectedLoadingAt) || at(trip.allocationDate) || at(trip.createdAt);
const endOf = (trip) => at(trip.actualArrival) || at(trip.expectedArrival) || at(trip.expectedOffloadingAt) || at(trip.closedAt);
const referenceOf = (trip) => trip.shipmentNumber || trip.number || trip.id;

function risk(code, severity, message, relatedTrip = null, blocking = false, metadata = {}) {
  return { code, severity, message, blocking, relatedTripId: relatedTrip?.id || null, relatedTrip: relatedTrip ? referenceOf(relatedTrip) : null, ...metadata };
}

export function impossibleDateRisks(trip) {
  const fields = [
    ['Allocation', trip.allocationDate], ['Expected departure', trip.expectedDeparture],
    ['Expected loading', trip.expectedLoadingAt], ['Border arrival', trip.expectedBorderArrival],
    ['Border exit', trip.expectedBorderExit], ['Expected offloading', trip.expectedOffloadingAt],
    ['Expected arrival', trip.expectedArrival],
  ].map(([label, value]) => ({ label, date: at(value) })).filter((item) => item.date);
  const risks = [];
  for (let index = 1; index < fields.length; index += 1) {
    if (fields[index].date < fields[index - 1].date) {
      risks.push(risk('IMPOSSIBLE_MOVEMENT_DATES', 'CRITICAL', `${fields[index].label} cannot be before ${fields[index - 1].label}`, null, true, { earlierField: fields[index - 1].label, laterField: fields[index].label }));
    }
  }
  const loaded = Number(trip.loadedTonnes);
  const offloaded = Number(trip.offloadedTonnes);
  if (Number.isFinite(loaded) && loaded > 0 && Number.isFinite(offloaded) && offloaded >= 0) {
    const tonnes = Math.abs(loaded - offloaded);
    const percent = tonnes / loaded * 100;
    if (tonnes > 0.5 || percent > 2) risks.push(risk('LARGE_TONNAGE_VARIANCE', 'HIGH', `Tonnage variance is ${tonnes.toFixed(2)}t (${percent.toFixed(2)}%)`, null, false, { varianceTonnage: tonnes, variancePercent: percent }));
  }
  return risks;
}

function overlaps(candidate, existing) {
  const candidateStart = startOf(candidate);
  const candidateEnd = endOf(candidate);
  const existingStart = startOf(existing);
  const existingEnd = endOf(existing);
  if (candidateStart && candidateEnd && existingStart && existingEnd) return candidateStart <= existingEnd && existingStart <= candidateEnd;
  return ACTIVE_STATUSES.has(existing.status);
}

export function evaluateTripRiskRows(candidate, existingTrips, { frequentTripThreshold = 5 } = {}) {
  const risks = [...impossibleDateRisks(candidate)];
  const seen = new Set(risks.map((item) => `${item.code}:${item.relatedTripId || ''}`));
  const add = (item) => {
    const key = `${item.code}:${item.relatedTripId || ''}`;
    if (!seen.has(key)) { seen.add(key); risks.push(item); }
  };

  for (const existing of existingTrips) {
    if (candidate.shipmentNumber && existing.shipmentNumber && candidate.shipmentNumber === existing.shipmentNumber) {
      add(risk('DUPLICATE_SHIPMENT_NUMBER', 'CRITICAL', `Shipment number ${candidate.shipmentNumber} already belongs to ${referenceOf(existing)}`, existing, true));
    }
    if (!overlaps(candidate, existing)) continue;
    if (candidate.vehicleId && existing.vehicleId === candidate.vehicleId) {
      add(risk('TRUCK_TRIP_OVERLAP', 'CRITICAL', `Truck is already allocated to overlapping trip ${referenceOf(existing)} (${existing.status})`, existing, true));
      if (candidate.driverId && existing.driverId && candidate.driverId !== existing.driverId) {
        add(risk('TRUCK_DRIVER_CONFLICT', 'CRITICAL', `The same truck has different drivers on overlapping trip ${referenceOf(existing)}`, existing, true));
      }
      if ((existing.loadingRecords?.length || 0) > 0 && !(existing.offloadingRecords?.length || 0)) {
        add(risk('REPEATED_LOADING_WITHOUT_OFFLOAD', 'CRITICAL', `Truck has a previous load on ${referenceOf(existing)} that has not been offloaded`, existing, true));
      }
    }
    if (candidate.driverId && existing.driverId === candidate.driverId) {
      add(risk('DRIVER_TRIP_OVERLAP', 'CRITICAL', `Driver is already allocated to overlapping trip ${referenceOf(existing)} (${existing.status})`, existing, true));
    }
    if (candidate.trailerId && existing.trailerId === candidate.trailerId) {
      add(risk('TRAILER_TRIP_OVERLAP', 'CRITICAL', `Trailer is already allocated to overlapping trip ${referenceOf(existing)} (${existing.status})`, existing, true));
    }
  }

  if (candidate.vehicleId) {
    const windowStart = new Date((startOf(candidate) || new Date()).getTime() - 7 * 24 * 60 * 60 * 1000);
    const recent = existingTrips.filter((trip) => trip.vehicleId === candidate.vehicleId && (startOf(trip) || new Date(0)) >= windowStart);
    if (recent.length >= frequentTripThreshold) {
      add(risk('UNUSUALLY_FREQUENT_TRUCK', 'MEDIUM', `Truck has ${recent.length + 1} trips within a rolling 7-day period`, null, false, { tripCount: recent.length + 1, days: 7 }));
    }
  }
  return risks;
}

export async function detectTripRisks(candidate, { excludeTripId = null, db = prisma } = {}) {
  if (!candidate?.companyId) return { risks: impossibleDateRisks(candidate || {}), blocking: [], warnings: [] };
  const resourceFilters = [
    candidate.vehicleId ? { vehicleId: candidate.vehicleId } : null,
    candidate.driverId ? { driverId: candidate.driverId } : null,
    candidate.trailerId ? { trailerId: candidate.trailerId } : null,
    candidate.shipmentNumber ? { shipmentNumber: candidate.shipmentNumber } : null,
  ].filter(Boolean);
  const existingTrips = resourceFilters.length && typeof db.trip.findMany === 'function' ? await db.trip.findMany({
    where: { companyId: candidate.companyId, deletedAt: null, ...(excludeTripId ? { id: { not: excludeTripId } } : {}), OR: resourceFilters },
    select: {
      id: true, number: true, shipmentNumber: true, status: true, vehicleId: true, trailerId: true, driverId: true,
      allocationDate: true, expectedLoadingAt: true, expectedDeparture: true, expectedOffloadingAt: true,
      expectedArrival: true, actualDeparture: true, actualArrival: true, closedAt: true, createdAt: true,
      loadingRecords: { select: { id: true }, take: 1 }, offloadingRecords: { select: { id: true }, take: 1 },
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
  }) : [];
  const risks = evaluateTripRiskRows(candidate, existingTrips);
  return { risks, blocking: risks.filter((item) => item.blocking), warnings: risks.filter((item) => !item.blocking) };
}

export function riskReviewReason(warnings) {
  return warnings.map((item) => `[${item.code}] ${item.message}`).join('; ').slice(0, 4000) || null;
}

export default { detectTripRisks, evaluateTripRiskRows, impossibleDateRisks, riskReviewReason };
