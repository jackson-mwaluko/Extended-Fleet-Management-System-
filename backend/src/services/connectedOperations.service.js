import prisma from '../config/prisma.js';
import { activeTemporaryAssignmentsForCoordinator } from './fleet/responsibility.service.js';
import { evaluateTripCompliance, buildComplianceAssetRows, loadComplianceReadinessContext } from './fleet/compliance.service.js';
import { activeTemporaryAssignmentForVehicle, coordinatorEmployeeForUser } from './fleet/responsibility.service.js';
import { accessibleFleetCompanyIds, fleetPermissionsForUser } from '../utils/fleetAccess.js';
import { accessibleCompanyIds, activeCompanyIds } from '../utils/companyScope.js';
import { maintenanceRisk } from './fleet/maintenance.service.js';
import { loadDriverTrainingContext, driverTrainingGaps } from './sheq/trainingEligibility.service.js';
import { mapLimit, DASHBOARD_CONCURRENCY } from '../utils/concurrency.js';
import { cached, scopeKey, TTL, DASHBOARD_CACHE } from '../utils/ttlCache.js';

const ACTIVE_TRIP_STATUSES = [
  'DRAFT', 'AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'ACCEPTED', 'PRE_TRIP_INSPECTION',
  'READY_FOR_LOADING', 'LOADING', 'LOADED', 'DEPARTED', 'IN_TRANSIT', 'DELAYED', 'AT_BORDER',
  'ARRIVED', 'OFFLOADING', 'SUSPENDED',
];
const CLOSED_REPORT_STATUSES = ['RESOLVED', 'CLOSED', 'REJECTED', 'CANCELLED'];
const CLOSED_JOB_STATUSES = ['RELEASED'];
const BLOCKING_VEHICLE_STATUSES = ['UNDER_MAINTENANCE', 'BREAKDOWN', 'ACCIDENT', 'SUSPENDED', 'OUT_OF_SERVICE', 'RETIRED'];
const BLOCKING_TRAILER_STATUSES = ['UNDER_MAINTENANCE', 'OUT_OF_SERVICE', 'RETIRED'];
const BLOCKING_DRIVER_STATUSES = ['SUSPENDED', 'TERMINATED', 'INACTIVE', 'ON_LEAVE', 'MEDICAL_RESTRICTION', 'LICENCE_EXPIRED'];
// Plain wording for why a driver cannot take a trip, shown on dashboards and the truck page.
const DRIVER_STATUS_TITLE = {
  SUSPENDED: 'Driver suspended', TERMINATED: 'Driver no longer employed', INACTIVE: 'Driver marked inactive',
  ON_LEAVE: 'Driver on leave', MEDICAL_RESTRICTION: 'Driver on medical restriction', LICENCE_EXPIRED: 'Driver licence expired',
};
const GPS_ROLES = ['GPS_TRACKER', 'TRACKING_UNIT', 'GPS', 'TELEMATICS'];

const num = (v) => Number(v || 0);
const iso = (v) => v ? new Date(v).toISOString() : null;
const unique = (rows) => [...new Map(rows.map((x) => [`${x.source}:${x.code}:${x.entityId || ''}`, x])).values()];

function issue({ source, code, level = 'WARNING', title, reason, blocksTrip = false, link = null, entityId = null, owner = null, metadata = null }) {
  return { source, code, level, title, reason, blocksTrip, link, entityId, owner, metadata };
}

function readinessStatus(blockers, warnings) {
  if (!blockers.length) return warnings.length ? 'WARNING' : 'READY';
  const kinds = new Set(blockers.map((b) => b.source));
  if (kinds.size > 1) return 'MULTIPLE_HOLDS';
  const only = [...kinds][0];
  return ({ COMPLIANCE: 'COMPLIANCE_HOLD', WORKSHOP: 'WORKSHOP_HOLD', SHEQ: 'SHEQ_HOLD', DRIVER: 'DRIVER_HOLD', ICT: 'ICT_HOLD' })[only] || 'TRIP_HOLD';
}

function readinessScore(blockers, warnings) {
  const blockerPenalty = blockers.reduce((s, b) => s + (b.level === 'CRITICAL' ? 25 : 18), 0);
  const warningPenalty = warnings.reduce((s, w) => s + (w.level === 'CRITICAL' ? 12 : 5), 0);
  return Math.max(0, Math.min(100, 100 - blockerPenalty - warningPenalty));
}

async function currentTrailer(vehicleId) {
  if (!vehicleId) return null;
  const assignment = await prisma.vehicleTrailerAssignment.findFirst({
    where: { vehicleId, unassignedAt: null }, orderBy: { assignedAt: 'desc' }, select: { trailerId: true },
  }).catch(() => null);
  return assignment?.trailerId ? prisma.trailer.findUnique({ where: { id: assignment.trailerId } }).catch(() => null) : null;
}

async function routeContext({ companyId, routeId, operation, routes = null }) {
  // Batched callers pass the routes they already loaded, saving a query per truck.
  const route = !routeId ? null
    : routes ? (routes.get(routeId)?.isActive === false ? null : routes.get(routeId) || null)
      : await prisma.route.findFirst({ where: { id: routeId, companyId, isActive: true } }).catch(() => null);
  return {
    route,
    operation: operation || route?.complianceOperation || (route?.isCrossBorder ? 'CROSS_BORDER' : 'LOCAL'),
  };
}

async function technologyReadiness({ companyId, vehicleId, operation, setting }) {
  const assets = await prisma.asset.findMany({
    where: { companyId, linkedVehicleId: vehicleId },
    select: { id: true, assetCode: true, name: true, status: true, fleetTechnologyRole: true, technologyStatus: true, lastTelemetryAt: true, warrantyEnd: true },
    orderBy: { updatedAt: 'desc' },
  }).catch(() => []);
  const tracker = assets.find((a) => GPS_ROLES.includes(String(a.fleetTechnologyRole || '').toUpperCase())) || null;
  const required = operation === 'TRANSIT' ? !!setting?.requireGpsForTransit : operation === 'CROSS_BORDER' ? !!setting?.requireGpsForCrossBorder : false;
  const offlineMinutes = Math.max(15, Number(setting?.trackerOfflineAfterMinutes || 180));
  const stale = tracker?.lastTelemetryAt ? (Date.now() - new Date(tracker.lastTelemetryAt).getTime()) > offlineMinutes * 60000 : true;
  const offline = !tracker || ['OFFLINE', 'FAILED', 'IN_REPAIR'].includes(String(tracker.technologyStatus || '').toUpperCase()) || stale;
  const issues = [];
  if (offline) {
    issues.push(issue({
      source: 'ICT', code: tracker ? 'TRACKER_OFFLINE' : 'TRACKER_MISSING', level: required ? 'CRITICAL' : 'WARNING',
      title: tracker ? 'Tracking device is offline/stale' : 'No linked tracking device',
      reason: tracker
        ? `Tracking data is older than ${offlineMinutes} minutes or the device is marked ${tracker.technologyStatus || 'unknown'}.`
        : 'No ICT asset marked as GPS/telematics is linked to this truck.',
      blocksTrip: required, entityId: tracker?.id || vehicleId, link: tracker ? `/assets?q=${encodeURIComponent(tracker.assetCode || tracker.name)}` : `/fleet/vehicles/${vehicleId}`,
      owner: 'ICT', metadata: { requiredForOperation: required, lastTelemetryAt: iso(tracker?.lastTelemetryAt) },
    }));
  }
  return { assets, tracker, required, stale, issues };
}

export async function getOperationalReadiness({ companyId, vehicleId, trailerId = null, driverId = null, routeId = null, operation = null, expectedArrival = null, snapshot = null }) {
  const vehicle = snapshot ? snapshot.vehicle : await prisma.vehicle.findFirst({ where: { id: vehicleId, companyId, deletedAt: null } });
  if (!vehicle) return { status: 'TRIP_HOLD', score: 0, eligible: false, blockers: [issue({ source: 'FLEET', code: 'VEHICLE_NOT_FOUND', level: 'CRITICAL', title: 'Truck unavailable', reason: 'Truck could not be found in this company.', blocksTrip: true })], warnings: [] };
  const [driver, hookedTrailer, setting, jobs, sheqReports] = snapshot ? [snapshot.driver, snapshot.trailer, snapshot.setting, snapshot.jobs, snapshot.reports] : await Promise.all([
    driverId ? prisma.driverProfile.findFirst({ where: { id: driverId, companyId, deletedAt: null } }).catch(() => null) : (vehicle.assignedDriverId ? prisma.driverProfile.findUnique({ where: { id: vehicle.assignedDriverId } }).catch(() => null) : null),
    trailerId ? prisma.trailer.findFirst({ where: { id: trailerId, companyId, deletedAt: null } }).catch(() => null) : currentTrailer(vehicleId),
    prisma.fleetSetting.findUnique({ where: { companyId } }).catch(() => null),
    prisma.workshopJob.findMany({ where: { companyId, vehicleId, status: { notIn: CLOSED_JOB_STATUSES } }, orderBy: { createdAt: 'desc' }, take: 20 }).catch(() => []),
    prisma.serviceReport.findMany({ where: { companyId, relatedVehicleId: vehicleId, status: { notIn: CLOSED_REPORT_STATUSES }, serviceArea: { in: ['SAFETY', 'HEALTH', 'ENVIRONMENT', 'QUALITY'] } }, orderBy: { createdAt: 'desc' }, take: 20 }).catch(() => []),
  ]);
  const trainingContext = snapshot?.trainingContext || (driver ? await loadDriverTrainingContext(companyId, [driver.id]) : null);
  const mandatoryTrainingGaps = driver ? driverTrainingGaps(driver.id, trainingContext) : [];
  const { route, operation: resolvedOperation } = await routeContext({ companyId, routeId, operation, routes: snapshot?.routes || null });
  // Resolve holds after the effective driver + hooked trailer are known so the
  // same readiness engine cannot miss a trailer-level or driver-level hold when
  // callers pass only the truck id (Control Tower, My Fleet, Truck 360).
  const effectiveDriverId = driver?.id || driverId || vehicle.assignedDriverId || null;
  const effectiveTrailerId = hookedTrailer?.id || trailerId || null;
  const holdTargets = [{ vehicleId }];
  if (effectiveDriverId) holdTargets.push({ driverId: effectiveDriverId });
  if (effectiveTrailerId) holdTargets.push({ trailerId: effectiveTrailerId });
  const activeHolds = snapshot ? snapshot.holds.filter(h => h.vehicleId === vehicleId || (effectiveDriverId && h.driverId === effectiveDriverId) || (effectiveTrailerId && h.trailerId === effectiveTrailerId)) : await prisma.operationalHold.findMany({
    where: { companyId, status: 'ACTIVE', OR: holdTargets, AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }] }, orderBy: { openedAt: 'desc' },
  }).catch(() => []);
  const blockers = [];
  const warnings = [];

  if (!vehicle.isActive || BLOCKING_VEHICLE_STATUSES.includes(vehicle.status)) blockers.push(issue({ source: 'FLEET', code: 'VEHICLE_STATUS', level: 'CRITICAL', title: `Truck status: ${vehicle.status}`, reason: 'The current Fleet lifecycle status does not allow dispatch.', blocksTrip: true, entityId: vehicle.id, link: `/fleet/vehicles/${vehicle.id}/360`, owner: 'Fleet' }));
  if (!driver) blockers.push(issue({ source: 'DRIVER', code: 'NO_DRIVER', level: 'CRITICAL', title: 'No driver assigned', reason: 'Assign a driver to this truck before it can be put on a trip.', blocksTrip: true, entityId: vehicle.id, link: '/fleet/drivers', owner: 'Fleet' }));
  else {
    if (!driver.isActive || BLOCKING_DRIVER_STATUSES.includes(driver.opStatus)) blockers.push(issue({ source: 'DRIVER', code: 'DRIVER_STATUS', level: 'CRITICAL', title: !driver.isActive ? 'Driver deactivated' : (DRIVER_STATUS_TITLE[driver.opStatus] || `Driver ${String(driver.opStatus || '').replace(/_/g, ' ').toLowerCase()}`), reason: 'The assigned driver cannot drive right now. Set the driver back to Active on their profile, or assign another driver to this truck.', blocksTrip: true, entityId: driver.id, link: `/fleet/drivers/${driver.id}/360`, owner: 'HR/Fleet' }));
    if (!String(driver.licenceNumber || '').trim()) blockers.push(issue({ source: 'DRIVER', code: 'LICENCE_MISSING', level: 'CRITICAL', title: 'Driver licence number not recorded', reason: "Add the driving licence number on the driver's profile. Trips cannot start without it.", blocksTrip: true, entityId: driver.id, link: `/fleet/drivers/${driver.id}/360`, owner: 'HR/Fleet' }));
    if (driver.licenceExpiry) {
      const days = Math.ceil((new Date(driver.licenceExpiry).getTime() - Date.now()) / 864e5);
      if (days <= 0) warnings.push(issue({ source: 'DRIVER', code: 'LICENCE_EXPIRED', title: 'Driver licence expired', reason: `Licence expired ${Math.abs(days)} day(s) ago.`, blocksTrip: false, entityId: driver.id, link: `/fleet/drivers/${driver.id}/360`, owner: 'HR/Fleet' }));
      else if (days <= 30) warnings.push(issue({ source: 'DRIVER', code: 'LICENCE_EXPIRING', title: 'Driver licence expiring', reason: `${days} day(s) remaining.`, blocksTrip: false, entityId: driver.id, link: `/fleet/drivers/${driver.id}/360`, owner: 'HR/Fleet' }));
    } else warnings.push(issue({ source: 'DRIVER', code: 'LICENCE_EXPIRY_MISSING', title: 'Driver licence expiry missing', reason: 'Record the driver licence expiry date.', blocksTrip: false, entityId: driver.id, link: `/fleet/drivers/${driver.id}/360`, owner: 'HR/Fleet' }));
    for (const gap of mandatoryTrainingGaps) {
      const reason = gap.reason === 'NO_RECORD' ? 'no completion record' : gap.reason === 'NOT_PASSED' ? 'not passed' : 'expired';
      blockers.push(issue({ source: 'SHEQ', code: `DRIVER_TRAINING_${gap.reason}`, level: 'CRITICAL', title: `Mandatory training ${reason}: ${gap.courseName}`, reason: `This driver must complete and pass ${gap.courseName} before a trip can be assigned or started.`, blocksTrip: true, entityId: gap.courseId, link: '/sheq/assurance', owner: 'SHEQ' }));
    }
  }
  if (!hookedTrailer) blockers.push(issue({ source: 'FLEET', code: 'NO_TRAILER', level: 'CRITICAL', title: 'No trailer hooked', reason: 'Hook the trailer required for this trip before dispatch.', blocksTrip: true, entityId: vehicle.id, link: '/fleet/trailers', owner: 'Fleet' }));
  else if (BLOCKING_TRAILER_STATUSES.includes(hookedTrailer.status)) blockers.push(issue({ source: 'FLEET', code: 'TRAILER_STATUS', level: 'CRITICAL', title: `Trailer status: ${hookedTrailer.status}`, reason: 'The hooked trailer is not available for operation.', blocksTrip: true, entityId: hookedTrailer.id, link: '/fleet/trailers', owner: 'Fleet' }));

  if (driver && ['CROSS_BORDER', 'TRANSIT'].includes(resolvedOperation)) {
    if (!String(driver.passportNumber || '').trim()) blockers.push(issue({ source: 'DRIVER', code: 'PASSPORT_MISSING', level: 'CRITICAL', title: 'Driver passport number not recorded', reason: `${resolvedOperation === 'TRANSIT' ? 'Transit' : 'Cross-border'} trips need the driver's passport number. Add it on the driver's profile.`, blocksTrip: true, entityId: driver.id, link: `/fleet/drivers/${driver.id}/360`, owner: 'HR/Fleet' }));
    if (driver.passportExpiry) {
      const passportDays = Math.ceil((new Date(driver.passportExpiry).getTime() - Date.now()) / 864e5);
      if (passportDays <= 0) warnings.push(issue({ source: 'DRIVER', code: 'PASSPORT_EXPIRED', title: 'Driver passport expired', reason: 'Driver passport expiry needs attention for this cross-border/transit journey.', blocksTrip: false, entityId: driver.id, link: `/fleet/drivers/${driver.id}/360`, owner: 'HR/Fleet' }));
      else if (passportDays <= 30) warnings.push(issue({ source: 'DRIVER', code: 'PASSPORT_EXPIRING', title: 'Driver passport expiring', reason: `${passportDays} day(s) remaining. Confirm the document will remain valid for the planned journey.`, blocksTrip: false, entityId: driver.id, link: `/fleet/drivers/${driver.id}/360`, owner: 'HR/Fleet' }));
    } else warnings.push(issue({ source: 'DRIVER', code: 'PASSPORT_EXPIRY_MISSING', title: 'Driver passport expiry missing', reason: 'Record the driver passport expiry date.', blocksTrip: false, entityId: driver.id, link: `/fleet/drivers/${driver.id}/360`, owner: 'HR/Fleet' }));
  }

  const compliance = await evaluateTripCompliance({
    companyId, routeId: route?.id || routeId, operation: resolvedOperation, driverId: driver?.id || driverId,
    vehicleId, trailerId: hookedTrailer?.id || trailerId, expectedArrival, gate: 'READINESS', writeAudit: false, context: snapshot?.compliance,
  }).catch(() => ({ eligible: true, blockers: [], checked: [], operation: resolvedOperation }));
  for (const b of compliance.blockers || []) blockers.push(issue({ source: 'COMPLIANCE', code: `DOC_${b.typeCode || b.kind}`, level: 'CRITICAL', title: `${b.ownerType || 'Asset'} ${b.typeCode || b.kind} compliance hold`, reason: b.message || b.reason || 'Required compliance document is not dispatchable.', blocksTrip: true, entityId: b.documentId || b.assetId, link: '/compliance', owner: 'Compliance', metadata: b }));

  for (const h of activeHolds) {
    if (String(h.sourceModule || '').toUpperCase() === 'ICT') continue;
    const target = h.blocksTrip ? blockers : warnings;
    target.push(issue({ source: h.sourceModule, code: h.holdType, level: h.severity || 'WARNING', title: h.holdType.replace(/_/g, ' '), reason: h.reason, blocksTrip: !!h.blocksTrip, entityId: h.id, owner: h.sourceModule, metadata: { holdId: h.id, sourceId: h.sourceId, expiresAt: iso(h.expiresAt) } }));
  }

  const activeSourceHolds = new Set(activeHolds.filter((h) => h.sourceId).map((h) => `${String(h.sourceModule || '').toUpperCase()}:${h.sourceId}`));
  for (const job of jobs) {
    if (activeSourceHolds.has(`WORKSHOP:${job.id}`)) continue;
    const impact = String(job.operationalImpact || (job.safetyCritical ? 'TRIP_BLOCKER' : 'MONITOR')).toUpperCase();
    const blocks = ['TRIP_BLOCKER', 'GROUNDED'].includes(impact) || (job.safetyCritical && !job.testPassed);
    const row = issue({ source: 'WORKSHOP', code: `JOB_${impact}`, level: blocks ? 'CRITICAL' : 'WARNING', title: `Workshop job ${job.jobNumber}`, reason: job.diagnosis || job.description || `Open workshop job (${impact}).`, blocksTrip: blocks, entityId: job.id, link: '/workshop/issues', owner: 'Workshop', metadata: { jobNumber: job.jobNumber, status: job.status, operationalImpact: impact, safetyCritical: job.safetyCritical } });
    (blocks ? blockers : warnings).push(row);
  }

  for (const report of sheqReports) {
    const blocks = report.workStopped === true || (report.immediateRiskControlled === false && ['CRITICAL', 'SERIOUS'].includes(report.severity));
    const row = issue({ source: 'SHEQ', code: 'OPEN_SHEQ_CASE', level: report.severity === 'CRITICAL' ? 'CRITICAL' : 'WARNING', title: `${report.reportNumber} · ${report.categoryLabel || report.serviceArea}`, reason: report.description, blocksTrip: blocks, entityId: report.id, link: `/sheq/cases/${report.id}`, owner: 'SHEQ', metadata: { status: report.status, severity: report.severity, workStopped: report.workStopped } });
    (blocks ? blockers : warnings).push(row);
  }

  const technology = snapshot ? null : await technologyReadiness({ companyId, vehicleId, operation: resolvedOperation, setting });
  // ICT / tracking is still being rolled out. Keep device data for Truck 360,
  // but do not treat missing or stale trackers as dispatch holds or score penalties.
  const isIctIssue = (row) => String(row?.source || row?.owner || '').toUpperCase() === 'ICT';
  const finalBlockers = unique(blockers.filter((row) => !isIctIssue(row)));
  const finalWarnings = unique(warnings.filter((row) => !isIctIssue(row)));
  return {
    generatedAt: new Date().toISOString(), companyId, vehicleId,
    vehicle: { id: vehicle.id, registrationNumber: vehicle.registrationNumber, status: vehicle.status, currentOdometer: vehicle.currentOdometer, assignedCoordinatorId: vehicle.assignedCoordinatorId },
    trailer: hookedTrailer ? { id: hookedTrailer.id, registrationNumber: hookedTrailer.registrationNumber, status: hookedTrailer.status } : null,
    driver: driver ? { id: driver.id, operationalName: driver.operationalName, opStatus: driver.opStatus, licenceExpiry: driver.licenceExpiry, mandatoryTrainingGaps } : null,
    route: route ? { id: route.id, name: route.name, origin: route.origin, destination: route.destination, distanceKm: route.distanceKm } : null,
    operation: resolvedOperation,
    status: readinessStatus(finalBlockers, finalWarnings), score: readinessScore(finalBlockers, finalWarnings), eligible: finalBlockers.length === 0,
    blockers: finalBlockers, warnings: finalWarnings, compliance, technology,
  };
}

export async function getJourneyReadiness({ companyId, tripId = null, vehicleId, trailerId = null, driverId = null, routeId = null, operation = null, expectedArrival = null, fuelAllocationLitres = null, standardDistanceKm = null, gate = 'PREVIEW' }) {
  let trip = null;
  if (tripId) {
    trip = await prisma.trip.findFirst({ where: { id: tripId, companyId, deletedAt: null } }).catch(() => null);
    if (trip) {
      vehicleId = vehicleId || trip.vehicleId; trailerId = trailerId || trip.trailerId; driverId = driverId || trip.driverId;
      routeId = routeId || trip.routeId; operation = operation || trip.complianceOperation; expectedArrival = expectedArrival || trip.expectedArrival;
      fuelAllocationLitres = fuelAllocationLitres ?? trip.fuelAllocationLitres; standardDistanceKm = standardDistanceKm ?? trip.standardDistanceKm;
    }
  }
  const readiness = await getOperationalReadiness({ companyId, vehicleId, trailerId, driverId, routeId, operation, expectedArrival });
  const routeDistanceKm = num(standardDistanceKm ?? readiness.route?.distanceKm);
  const plannedFuelLitres = num(fuelAllocationLitres);
  const gateKey = String(gate).toUpperCase();
  const finalGate = ['OFFER', 'DEPARTURE'].includes(gateKey);
  const checks = [
    { code: 'TRUCK', label: 'Truck', ok: !!vehicleId && !readiness.blockers.some((x) => x.source === 'FLEET' && x.code === 'VEHICLE_STATUS'), owner: 'Fleet' },
    { code: 'TRAILER', label: 'Trailer', ok: !!readiness.trailer && !readiness.blockers.some((x) => ['NO_TRAILER', 'TRAILER_STATUS'].includes(x.code)), owner: 'Fleet' },
    { code: 'DRIVER', label: 'Driver', ok: !!readiness.driver && !readiness.blockers.some((x) => x.source === 'DRIVER'), owner: 'Fleet/HR' },
    { code: 'COMPLIANCE', label: 'Truck / Trailer Compliance', ok: !readiness.blockers.some((x) => x.source === 'COMPLIANCE'), owner: 'Compliance' },
    { code: 'WORKSHOP', label: 'Workshop Condition', ok: !readiness.blockers.some((x) => x.source === 'WORKSHOP'), owner: 'Workshop' },
    { code: 'SHEQ', label: 'SHEQ Safety Status', ok: !readiness.blockers.some((x) => x.source === 'SHEQ'), owner: 'SHEQ' },
    { code: 'ROUTE_DISTANCE', label: 'Route Distance', ok: routeDistanceKm > 0, warning: routeDistanceKm <= 0 && !finalGate, owner: 'Fleet' },
    { code: 'FUEL_PLAN', label: 'Fuel Plan', ok: plannedFuelLitres > 0, warning: plannedFuelLitres <= 0 && gateKey !== 'DEPARTURE', owner: 'Fleet/Fuel' },
  ];
  if (trip && gateKey === 'DEPARTURE') checks.push({ code: 'PRETRIP', label: 'Pre-trip Safety Inspection', ok: !!trip.safetyCleared, owner: 'Fleet/SHEQ' });
  const blockers = [...readiness.blockers];
  const planningWarnings = [...(readiness.warnings || [])];
  if (routeDistanceKm <= 0) {
    const row = issue({ source: 'FLEET', code: 'ROUTE_DISTANCE_MISSING', level: finalGate ? 'CRITICAL' : 'WARNING', title: 'Route distance is not configured', reason: 'Set the route/trip distance so fuel, mileage, maintenance and journey planning are reliable.', blocksTrip: finalGate, entityId: trip?.id || routeId || vehicleId, link: '/fleet/routes', owner: 'Fleet' });
    (finalGate ? blockers : planningWarnings).push(row);
  }
  if (plannedFuelLitres <= 0) {
    const departureGate = gateKey === 'DEPARTURE';
    const row = issue({ source: 'FLEET', code: 'FUEL_PLAN_MISSING', level: departureGate ? 'CRITICAL' : 'WARNING', title: 'Fuel allocation is not prepared', reason: 'Allocate the journey fuel before departure. The trip may be prepared, but departure cannot proceed without a fuel plan.', blocksTrip: departureGate, entityId: trip?.id || vehicleId, link: trip?.id ? `/fleet/trips/${trip.id}/updates` : '/fleet/fuel', owner: 'Fleet/Fuel' });
    (departureGate ? blockers : planningWarnings).push(row);
  }
  if (!expectedArrival) planningWarnings.push(issue({ source: 'FLEET', code: 'EXPECTED_ARRIVAL_MISSING', title: 'Expected arrival is not set', reason: 'Set an expected arrival date so compliance validity and trip-delay monitoring can evaluate the full journey.', blocksTrip: false, entityId: trip?.id || vehicleId, link: trip?.id ? `/fleet/trips/${trip.id}/updates` : '/fleet/trips', owner: 'Fleet' }));
  if (trip && gateKey === 'DEPARTURE' && !trip.safetyCleared) blockers.push(issue({ source: 'SHEQ', code: 'PRETRIP_NOT_CLEARED', level: 'CRITICAL', title: 'Pre-trip inspection not cleared', reason: 'Complete and clear the pre-trip inspection before departure.', blocksTrip: true, entityId: trip.id, link: `/fleet/trips/${trip.id}/updates`, owner: 'Fleet/SHEQ' }));
  const finalBlockers = unique(blockers);
  const finalWarnings = unique(planningWarnings);
  return { ...readiness, trip: trip ? { id: trip.id, number: trip.number, status: trip.status } : null, gate, checks, blockers: finalBlockers, warnings: finalWarnings, eligible: finalBlockers.length === 0, status: readinessStatus(finalBlockers, finalWarnings), score: readinessScore(finalBlockers, finalWarnings) };
}

export async function assertJourneyReady(args) {
  const result = await getJourneyReadiness(args);
  if (!result.eligible) {
    const message = result.blockers.slice(0, 5).map((x) => `${x.owner || x.source}: ${x.reason}`).join('; ');
    const err = new Error(`Journey readiness hold — ${message}`);
    err.statusCode = 400;
    err.code = 'JOURNEY_READINESS_HOLD';
    err.readiness = result;
    throw err;
  }
  return result;
}

async function vehicleTimeline(vehicleId, companyId) {
  const [trips, jobs, reports, compliance, odometers, tech, holds] = await Promise.all([
    prisma.trip.findMany({ where: { companyId, vehicleId, deletedAt: null }, select: { id: true, number: true, status: true, origin: true, destination: true, createdAt: true, actualDeparture: true, actualArrival: true }, orderBy: { createdAt: 'desc' }, take: 20 }).catch(() => []),
    prisma.workshopJob.findMany({ where: { companyId, vehicleId }, select: { id: true, jobNumber: true, status: true, description: true, createdAt: true, releasedAt: true, costResponsibility: true, insuranceClaimRef: true, safetyCritical: true, sheqReleaseRequired: true, sheqReleasedAt: true }, orderBy: { createdAt: 'desc' }, take: 20 }).catch(() => []),
    prisma.serviceReport.findMany({ where: { companyId, relatedVehicleId: vehicleId }, select: { id: true, reportNumber: true, status: true, severity: true, categoryLabel: true, createdAt: true, closedAt: true, workshopReviewStatus: true, complianceDecision: true, complianceDecidedAt: true }, orderBy: { createdAt: 'desc' }, take: 20 }).catch(() => []),
    prisma.complianceDocument.findMany({ where: { companyId, vehicleId }, select: { id: true, kind: true, typeCode: true, expiryDate: true, createdAt: true, verifiedAt: true }, orderBy: { createdAt: 'desc' }, take: 20 }).catch(() => []),
    prisma.vehicleOdometerEntry.findMany({ where: { companyId, vehicleId }, select: { id: true, odometer: true, source: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 20 }).catch(() => []),
    prisma.asset.findMany({ where: { companyId, linkedVehicleId: vehicleId }, select: { id: true, assetCode: true, name: true, fleetTechnologyRole: true, technologyStatus: true, lastTelemetryAt: true, updatedAt: true }, orderBy: { updatedAt: 'desc' }, take: 20 }).catch(() => []),
    prisma.operationalHold.findMany({ where: { companyId, vehicleId }, orderBy: { openedAt: 'desc' }, take: 20 }).catch(() => []),
  ]);
  const rows = [
    ...trips.map((x) => ({ at: x.actualArrival || x.actualDeparture || x.createdAt, module: 'FLEET', type: 'TRIP', title: `${x.number} · ${x.status}`, detail: `${x.origin || '—'} → ${x.destination || '—'}`, link: `/fleet/trips/${x.id}/updates` })),
    ...jobs.map((x) => ({ at: x.releasedAt || x.createdAt, module: 'WORKSHOP', type: 'JOB', title: `${x.jobNumber} · ${x.status}`, detail: `${x.description || 'Workshop job'}${x.costResponsibility ? ` · Cost: ${x.costResponsibility}${x.insuranceClaimRef ? ` (${x.insuranceClaimRef})` : ''}` : ''}${x.safetyCritical ? (x.sheqReleasedAt ? ' · SHEQ verified' : ' · Awaiting SHEQ verification') : ''}`, link: '/workshop/issues' })),
    ...reports.map((x) => ({ at: x.closedAt || x.createdAt, module: 'SHEQ', type: 'CASE', title: `${x.reportNumber} · ${x.status}`, detail: `${x.severity} · ${x.categoryLabel || 'SHEQ case'}${x.workshopReviewStatus === 'PENDING_COMPLIANCE' ? ' · Awaiting Compliance review' : x.complianceDecision ? ` · Cost: ${x.complianceDecision}` : ''}`, link: `/sheq/cases/${x.id}` })),
    ...compliance.map((x) => ({ at: x.verifiedAt || x.createdAt, module: 'COMPLIANCE', type: 'DOCUMENT', title: `${x.typeCode || x.kind} compliance`, detail: x.expiryDate ? `Expires ${new Date(x.expiryDate).toLocaleDateString('en-GB')}` : 'No expiry recorded', link: '/compliance' })),
    ...odometers.map((x) => ({ at: x.createdAt, module: 'FLEET', type: 'ODOMETER', title: `Odometer ${Number(x.odometer || 0).toLocaleString()} km`, detail: x.source || 'Mileage update', link: `/fleet/vehicles/${vehicleId}` })),
    ...tech.map((x) => ({ at: x.lastTelemetryAt || x.updatedAt, module: 'ICT', type: 'TECHNOLOGY', title: `${x.assetCode || x.name} · ${x.technologyStatus || 'UNKNOWN'}`, detail: x.fleetTechnologyRole || 'Vehicle technology', link: `/assets?q=${encodeURIComponent(x.assetCode || x.name)}` })),
    ...holds.map((x) => ({ at: x.closedAt || x.openedAt, module: x.sourceModule, type: 'HOLD', title: `${x.holdType} · ${x.status}`, detail: x.reason, link: `/fleet/vehicles/${vehicleId}/360` })),
  ];
  return rows.filter((x) => x.at).sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 80);
}

export async function getVehicle360({ companyId, vehicleId, routeId = null }) {
  const vehicle = await prisma.vehicle.findFirst({ where: { id: vehicleId, companyId, deletedAt: null } });
  if (!vehicle) return null;
  const trailer = await currentTrailer(vehicleId);
  const activeTrip = await prisma.trip.findFirst({ where: { companyId, vehicleId, status: { in: ACTIVE_TRIP_STATUSES }, deletedAt: null }, orderBy: { updatedAt: 'desc' } }).catch(() => null);
  const driver = vehicle.assignedDriverId ? await prisma.driverProfile.findUnique({ where: { id: vehicle.assignedDriverId } }).catch(() => null) : null;
  const [driverEmployee, permanentTc, cover, readiness, trips, maintenance, fuel, complianceRows, trailerComplianceRows, timeline, technology] = await Promise.all([
    driver?.employeeId ? prisma.employee.findUnique({ where: { id: driver.employeeId }, select: { id: true, employeeNo: true, firstName: true, middleName: true, lastName: true, personalPhone: true, profilePhotoUrl: true } }).catch(() => null) : null,
    vehicle.assignedCoordinatorId ? prisma.employee.findUnique({ where: { id: vehicle.assignedCoordinatorId }, select: { id: true, firstName: true, lastName: true, personalPhone: true } }).catch(() => null) : null,
    activeTemporaryAssignmentForVehicle({ companyId, vehicleId }).catch(() => null),
    getOperationalReadiness({ companyId, vehicleId, trailerId: trailer?.id, driverId: driver?.id, routeId: routeId || activeTrip?.routeId, operation: activeTrip?.complianceOperation, expectedArrival: activeTrip?.expectedArrival }),
    prisma.trip.findMany({ where: { companyId, vehicleId, deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 25 }).catch(() => []),
    prisma.workshopJob.findMany({ where: { companyId, vehicleId }, orderBy: { createdAt: 'desc' }, take: 25 }).catch(() => []),
    prisma.fuelTransaction.findMany({ where: { companyId, vehicleId }, orderBy: { filledAt: 'desc' }, take: 40 }).catch(() => []),
    buildComplianceAssetRows({ companyId, ownerType: 'VEHICLE', ids: [vehicleId] }).catch(() => []),
    trailer ? buildComplianceAssetRows({ companyId, ownerType: 'TRAILER', ids: [trailer.id] }).catch(() => []) : Promise.resolve([]),
    vehicleTimeline(vehicleId, companyId),
    prisma.asset.findMany({ where: { companyId, linkedVehicleId: vehicleId }, orderBy: { updatedAt: 'desc' } }).catch(() => []),
  ]);
  const temporaryTc = cover?.temporaryCoordinatorId ? await prisma.employee.findUnique({ where: { id: cover.temporaryCoordinatorId }, select: { id: true, firstName: true, lastName: true, personalPhone: true } }).catch(() => null) : null;
  const litres = fuel.reduce((s, x) => s + num(x.litres), 0);
  const cost = fuel.reduce((s, x) => s + num(x.totalAmount), 0);
  return {
    vehicle, trailer, activeTrip,
    driver: driver ? { ...driver, employee: driverEmployee, displayName: driver.operationalName || [driverEmployee?.firstName, driverEmployee?.middleName, driverEmployee?.lastName].filter(Boolean).join(' ') || driver.externalName } : null,
    coordinator: { permanent: permanentTc, operational: temporaryTc || permanentTc, handover: cover || null },
    readiness, compliance: { vehicle: complianceRows.find((x) => x.id === vehicleId) || null, trailer: trailer ? (trailerComplianceRows.find((x) => x.id === trailer.id) || null) : null },
    history: { trips, maintenance, fuel: { rows: fuel, litres, cost }, timeline }, technology,
  };
}

export async function getDriver360({ companyId, driverId }) {
  const driver = await prisma.driverProfile.findFirst({ where: { id: driverId, companyId, deletedAt: null } });
  if (!driver) return null;
  const [employee, vehicle, activeTrip, trips, sheq, training, docs, restrictions] = await Promise.all([
    driver.employeeId ? prisma.employee.findUnique({ where: { id: driver.employeeId } }).catch(() => null) : null,
    driver.assignedVehicleId ? prisma.vehicle.findFirst({ where: { id: driver.assignedVehicleId, companyId, deletedAt: null } }).catch(() => null) : null,
    prisma.trip.findFirst({ where: { companyId, driverId, status: { in: ACTIVE_TRIP_STATUSES }, deletedAt: null }, orderBy: { updatedAt: 'desc' } }).catch(() => null),
    prisma.trip.findMany({ where: { companyId, driverId, deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 30 }).catch(() => []),
    prisma.serviceReport.findMany({ where: { companyId, relatedDriverId: driverId }, orderBy: { createdAt: 'desc' }, take: 30 }).catch(() => []),
    prisma.sheqTrainingRequirement.findMany({ where: { companyId, driverId }, orderBy: { expiryDate: 'asc' }, take: 50 }).catch(() => []),
    prisma.driverDocument.findMany({ where: { companyId, driverId }, orderBy: { createdAt: 'desc' } }).catch(() => []),
    prisma.driverStatusHistory.findMany({ where: { companyId, driverId }, orderBy: { createdAt: 'desc' }, take: 30 }).catch(() => []),
  ]);
  const trailer = vehicle ? await currentTrailer(vehicle.id) : null;
  const readiness = vehicle ? await getOperationalReadiness({ companyId, vehicleId: vehicle.id, trailerId: trailer?.id, driverId, routeId: activeTrip?.routeId, operation: activeTrip?.complianceOperation, expectedArrival: activeTrip?.expectedArrival }) : null;
  const displayName = driver.operationalName || [employee?.firstName, employee?.middleName, employee?.lastName].filter(Boolean).join(' ') || driver.externalName || null;
  return { driver: { ...driver, employee, displayName }, employee, vehicle, trailer, activeTrip, readiness, history: { trips, sheq, training, documents: docs, restrictions } };
}

async function scopeCompanyIds(user, actingCompanyId = null) {
  let ids = await accessibleFleetCompanyIds(user);
  if (ids === 'ALL') {
    if (actingCompanyId) return [actingCompanyId];
    return activeCompanyIds();
  }
  if (actingCompanyId && ids.includes(actingCompanyId)) return [actingCompanyId];
  return ids;
}


async function generalCompanyIds(user, actingCompanyId = null) {
  let ids = await accessibleCompanyIds(user).catch(() => []);
  if (ids === 'ALL') {
    if (actingCompanyId) return [actingCompanyId];
    return activeCompanyIds();
  }
  if (actingCompanyId && ids.includes(actingCompanyId)) return [actingCompanyId];
  return ids;
}

/*
 * My Desk and the Control Tower are pure read-only summaries, and both are
 * requested by more than one caller (the endpoints themselves, the exception
 * desk, the morning brief). Caching inside the service means every caller
 * benefits from one computation. The key carries the viewer and the acting
 * company because the payload is scoped to both; `fresh` is how the UI's
 * Refresh button asks for genuinely new numbers.
 */
export async function getMyDesk({ user, actingCompanyId = null, fresh = false }) {
  if (fresh) return buildMyDesk({ user, actingCompanyId });
  return cached(`mydesk:${user.id}:${actingCompanyId || 'ALL'}`, TTL.DASHBOARD,
    () => buildMyDesk({ user, actingCompanyId }), DASHBOARD_CACHE);
}

async function buildMyDesk({ user, actingCompanyId = null }) {
  const companyIds = await generalCompanyIds(user, actingCompanyId);
  const scope = { companyId: { in: companyIds.length ? companyIds : ['__none__'] } };
  const items = [];
  const counts = {};
  const employee = await coordinatorEmployeeForUser(user.id).catch(() => null);

  if (user.role === 'TRANSPORT_COORDINATOR' && employee) {
    const permanent = await prisma.vehicle.findMany({ where: { companyId: employee.companyId, assignedCoordinatorId: employee.id, deletedAt: null, isActive: true }, select: { id: true } }).catch(() => []);
    // Handovers to them and their team's trucks.
    const incoming = await activeTemporaryAssignmentsForCoordinator({ companyId: employee.companyId, coordinatorId: employee.id }).catch(() => []);
    const vehicleIds = [...new Set([...permanent.map((x) => x.id), ...incoming.map((x) => x.vehicleId)])];
    const [trips, holds, handovers, fuelReqs] = await Promise.all([
      prisma.trip.findMany({ where: { companyId: employee.companyId, vehicleId: { in: vehicleIds }, status: { in: ACTIVE_TRIP_STATUSES }, deletedAt: null }, orderBy: { updatedAt: 'desc' }, take: 20 }).catch(() => []),
      prisma.operationalHold.findMany({ where: { companyId: employee.companyId, vehicleId: { in: vehicleIds }, status: 'ACTIVE' }, orderBy: { openedAt: 'desc' }, take: 20 }).catch(() => []),
      prisma.fleetHandoverInvite.findMany({ where: { recipientCoordinatorId: employee.id, status: 'PENDING' }, include: { handover: true }, take: 20 }).catch(() => []),
      prisma.fuelRequest.findMany({ where: { companyId: employee.companyId, vehicleId: { in: vehicleIds }, status: { in: ['REQUESTED', 'APPROVED'] } }, take: 20 }).catch(() => []),
    ]);
    counts.activeTrips = trips.length; counts.holds = holds.length; counts.handoverInvites = handovers.length; counts.fuelActions = fuelReqs.length;
    items.push(...holds.map((x) => ({ id: `hold:${x.id}`, module: x.sourceModule, severity: x.severity === 'CRITICAL' ? 'CRITICAL' : 'ACTION_REQUIRED', title: x.holdType.replace(/_/g, ' '), detail: x.reason, link: `/fleet/vehicles/${x.vehicleId}/360`, at: x.openedAt })));
    items.push(...handovers.map((x) => ({ id: `handover:${x.id}`, module: 'FLEET', severity: 'ACTION_REQUIRED', title: 'Handover invitation', detail: x.handover?.reason || 'Temporary Fleet responsibility requires your response.', link: '/fleet/handovers', at: x.createdAt })));
    items.push(...trips.filter((x) => ['DELAYED', 'ARRIVED', 'OFFLOADING'].includes(x.status)).map((x) => ({ id: `trip:${x.id}`, module: 'FLEET', severity: x.status === 'DELAYED' ? 'ACTION_REQUIRED' : 'INFO', title: `${x.number} · ${x.status.replace(/_/g, ' ')}`, detail: `${x.origin || '—'} → ${x.destination || '—'}`, link: `/fleet/trips/${x.id}/updates`, at: x.updatedAt })));
    items.push(...fuelReqs.map((x) => ({ id: `fuel:${x.id}`, module: 'FLEET', severity: 'ACTION_REQUIRED', title: `Fuel request · ${x.status}`, detail: `${Number(x.requestedLitres || 0).toLocaleString()} L requires Fleet attention.`, link: '/fleet/fuel', at: x.updatedAt || x.createdAt })));
  } else if (user.role === 'DRIVER') {
    const emp = await prisma.employee.findFirst({ where: { userId: user.id, deletedAt: null }, select: { id: true, companyId: true } }).catch(() => null);
    const driver = emp ? await prisma.driverProfile.findFirst({ where: { employeeId: emp.id, companyId: emp.companyId, deletedAt: null } }).catch(() => null) : null;
    if (driver) {
      const trip = await prisma.trip.findFirst({ where: { companyId: driver.companyId, driverId: driver.id, status: { in: ACTIVE_TRIP_STATUSES }, deletedAt: null }, orderBy: { updatedAt: 'desc' } }).catch(() => null);
      counts.activeTrips = trip ? 1 : 0;
      if (trip) items.push({ id: `trip:${trip.id}`, module: 'FLEET', severity: 'INFO', title: `Current trip ${trip.number}`, detail: `${trip.origin || '—'} → ${trip.destination || '—'} · ${trip.status}`, link: '/fleet/driver', at: trip.updatedAt });
      if (driver.assignedVehicleId) {
        const readiness = await getOperationalReadiness({ companyId: driver.companyId, vehicleId: driver.assignedVehicleId, driverId: driver.id, routeId: trip?.routeId, operation: trip?.complianceOperation, expectedArrival: trip?.expectedArrival }).catch(() => null);
        counts.readinessAlerts = (readiness?.blockers?.length || 0) + (readiness?.warnings?.length || 0);
        for (const x of [...(readiness?.blockers || []), ...(readiness?.warnings || [])].slice(0, 8)) items.push({ id: `readiness:${x.source}:${x.code}`, module: x.source, severity: x.blocksTrip ? 'CRITICAL' : 'ACTION_REQUIRED', title: x.title, detail: x.reason, link: '/fleet/driver', at: new Date() });
      }
    }
  } else {
    const fleetPerms = await fleetPermissionsForUser(user).catch(() => []);
    const canSeeReadiness = fleetPerms.some((p) => ['fleet.readiness.view', 'fleet.readiness.manage', 'fleet.controltower.view'].includes(p));
    const canSeeWorkshop = fleetPerms.some((p) => p.startsWith('fleet.workshop.')) || ['SUPER_ADMIN', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'GCEO'].includes(user.role);
    const canSeeCompliance = fleetPerms.some((p) => ['fleet.compliance.view', 'fleet.compliance.manage', 'fleet.compliance.review', 'fleet.controltower.view'].includes(p));
    const canSeeSheq = ['SUPER_ADMIN', 'SHEQ_OFFICER', 'SHEQ_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'GCEO'].includes(user.role);
    const canSeeIct = ['SUPER_ADMIN', 'ICT_ADMIN', 'ICT_TECHNICIAN', 'GENERAL_MANAGER', 'GCEO'].includes(user.role);
    const [holds, sheq, workshop, complianceEvents, ictTickets] = await Promise.all([
      canSeeReadiness ? prisma.operationalHold.findMany({ where: { ...scope, status: 'ACTIVE' }, orderBy: { openedAt: 'desc' }, take: 30 }).catch(() => []) : [],
      canSeeSheq ? prisma.serviceReport.findMany({ where: { ...scope, status: { notIn: CLOSED_REPORT_STATUSES }, severity: { in: ['CRITICAL', 'SERIOUS'] } }, orderBy: { createdAt: 'desc' }, take: 20 }).catch(() => []) : [],
      canSeeWorkshop ? prisma.workshopJob.findMany({ where: { ...scope, status: { notIn: CLOSED_JOB_STATUSES }, OR: [{ safetyCritical: true }, { operationalImpact: { in: ['TRIP_BLOCKER', 'GROUNDED'] } }] }, orderBy: { createdAt: 'desc' }, take: 20 }).catch(() => []) : [],
      canSeeCompliance ? prisma.fleetComplianceGateEvent.findMany({ where: { ...scope, decision: 'BLOCKED' }, orderBy: { createdAt: 'desc' }, take: 20 }).catch(() => []) : [],
      canSeeIct ? prisma.ticket.findMany({ where: { status: { notIn: ['RESOLVED', 'CLOSED'] }, priority: 'CRITICAL', OR: [{ requester: { companyId: { in: companyIds.length ? companyIds : ['__none__'] } } }, { asset: { companyId: { in: companyIds.length ? companyIds : ['__none__'] } } }] }, orderBy: { createdAt: 'desc' }, take: 20 }).catch(() => []) : [],
    ]);
    counts.holds = holds.length; counts.criticalSheq = sheq.length; counts.workshopBlockers = workshop.length; counts.complianceBlocks = complianceEvents.length; counts.criticalIct = ictTickets.length;
    items.push(...holds.map((x) => ({ id: `hold:${x.id}`, module: x.sourceModule, severity: x.severity === 'CRITICAL' ? 'CRITICAL' : 'ACTION_REQUIRED', title: x.holdType.replace(/_/g, ' '), detail: x.reason, link: x.vehicleId ? `/fleet/vehicles/${x.vehicleId}/360` : '/fleet/control-centre', at: x.openedAt })));
    items.push(...sheq.map((x) => ({ id: `sheq:${x.id}`, module: 'SHEQ', severity: x.severity === 'CRITICAL' ? 'CRITICAL' : 'ACTION_REQUIRED', title: `${x.reportNumber} · ${x.categoryLabel || x.serviceArea}`, detail: x.description, link: `/sheq/cases/${x.id}`, at: x.createdAt })));
    items.push(...workshop.map((x) => ({ id: `workshop:${x.id}`, module: 'WORKSHOP', severity: 'ACTION_REQUIRED', title: `${x.jobNumber} · ${x.operationalImpact || 'SAFETY'}`, detail: x.diagnosis || x.description || 'Workshop attention required', link: '/workshop/issues', at: x.createdAt })));
    items.push(...complianceEvents.map((x) => ({ id: `compliance:${x.id}`, module: 'COMPLIANCE', severity: 'ACTION_REQUIRED', title: 'Blocked Fleet compliance gate', detail: `A ${x.gate || 'trip'} compliance check was blocked for ${x.operation || 'the selected operation'}.`, link: '/compliance', at: x.createdAt })));
    items.push(...ictTickets.map((x) => ({ id: `ict:${x.id}`, module: 'ICT', severity: 'CRITICAL', title: `${x.ticketNo} · ${x.subject}`, detail: 'Critical ICT issue requires attention.', link: `/ict/issues/${x.id}`, at: x.createdAt })));
  }
  return { generatedAt: new Date().toISOString(), counts, items: items.sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0)).slice(0, 50) };
}

/**
 * Readiness for many trucks of one company in a fixed number of queries.
 *
 * `overrides` (vehicleId -> { driverId, trailerId, routeId, operation, expectedArrival })
 * lets callers evaluate the driver/trailer/route of the live trip instead of
 * the truck's permanent assignment (My Fleet). `routes` is an optional
 * Map(routeId -> route) the caller already loaded.
 */
export async function getControlTowerReadiness(companyId, vehicleIds, {
  overrides = null, routes = null, vehicles: suppliedVehicles = null, assignments: suppliedAssignments = null,
  operation: defaultOperation = null, // LOCAL / TRANSIT ... when no per-truck override names one
} = {}) {
  if (!vehicleIds.length) return [];
  const ov = (id) => overrides?.get(id) || {};
  const [vehicles, assignments, setting, jobs, reports, holds] = await Promise.all([
    suppliedVehicles ?? prisma.vehicle.findMany({ where: { companyId, id: { in: vehicleIds }, deletedAt: null } }),
    suppliedAssignments ?? prisma.vehicleTrailerAssignment.findMany({ where: { vehicleId: { in: vehicleIds }, unassignedAt: null }, orderBy: { assignedAt: 'desc' } }),
    prisma.fleetSetting.findUnique({ where: { companyId } }),
    prisma.workshopJob.findMany({ where: { companyId, vehicleId: { in: vehicleIds }, status: { notIn: CLOSED_JOB_STATUSES } }, orderBy: { createdAt: 'desc' } }),
    prisma.serviceReport.findMany({ where: { companyId, relatedVehicleId: { in: vehicleIds }, status: { notIn: CLOSED_REPORT_STATUSES }, serviceArea: { in: ['SAFETY', 'HEALTH', 'ENVIRONMENT', 'QUALITY'] } }, orderBy: { createdAt: 'desc' } }),
    prisma.operationalHold.findMany({ where: { companyId, status: 'ACTIVE', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, orderBy: { openedAt: 'desc' } }),
  ]);
  const assigned = new Map();
  for (const a of assignments) if (!assigned.has(a.vehicleId)) assigned.set(a.vehicleId, a.trailerId);
  const driverIdFor = (v) => ov(v.id).driverId || v.assignedDriverId || null;
  const trailerIdFor = (v) => ov(v.id).trailerId || assigned.get(v.id) || null;
  const trailerIds = [...new Set(vehicles.map(trailerIdFor).filter(Boolean))];
  const driverIds = [...new Set(vehicles.map(driverIdFor).filter(Boolean))];
  const routeIds = [...new Set(vehicles.map((v) => ov(v.id).routeId).filter(Boolean))].filter((id) => !routes?.has(id));
  const [trailers, drivers, extraRoutes] = await Promise.all([
    trailerIds.length ? prisma.trailer.findMany({ where: { id: { in: trailerIds } } }) : [],
    driverIds.length ? prisma.driverProfile.findMany({ where: { companyId, id: { in: driverIds }, deletedAt: null } }) : [],
    routeIds.length ? prisma.route.findMany({ where: { id: { in: routeIds }, companyId } }) : [],
  ]);
  const trainingContext = await loadDriverTrainingContext(companyId, driverIds);
  const routeMap = new Map([...(routes || new Map()), ...extraRoutes.map((r) => [r.id, r])]);
  const compliance = await loadComplianceReadinessContext({ companyId, vehicleIds, trailerIds, drivers, setting });
  const byId = rows => new Map(rows.map(row => [row.id, row]));
  const driversById = byId(drivers), trailersById = byId(trailers);
  const group = (rows, key) => {
    const result = new Map();
    for (const row of rows) {
      if (!result.has(row[key])) result.set(row[key], []);
      result.get(row[key]).push(row);
    }
    return result;
  };
  const jobsByVehicle = group(jobs, 'vehicleId'), reportsByVehicle = group(reports, 'relatedVehicleId');
  return Promise.all(vehicles.map((vehicle) => {
    const o = ov(vehicle.id);
    const driverId = driverIdFor(vehicle);
    return getOperationalReadiness({
      companyId, vehicleId: vehicle.id, driverId,
      routeId: o.routeId || null, operation: o.operation || defaultOperation || null, expectedArrival: o.expectedArrival || null,
      snapshot: { vehicle, driver: driversById.get(driverId) || null,
        trailer: trailersById.get(trailerIdFor(vehicle)) || null, setting,
        jobs: (jobsByVehicle.get(vehicle.id) || []).slice(0, 20),
        reports: (reportsByVehicle.get(vehicle.id) || []).slice(0, 20), holds, compliance, routes: routeMap, trainingContext },
    });
  }));
}

export async function getControlTower({ user, actingCompanyId = null, fresh = false }) {
  if (fresh) return buildControlTower({ user, actingCompanyId });
  // Built from the companies in scope only, so shared by everyone with the same ones.
  return cached(`controltower:${scopeKey(await scopeCompanyIds(user, actingCompanyId))}`, TTL.DASHBOARD,
    () => buildControlTower({ user, actingCompanyId }), DASHBOARD_CACHE);
}

async function buildControlTower({ user, actingCompanyId = null }) {
  const companyIds = await scopeCompanyIds(user, actingCompanyId);
  const scope = { companyId: { in: companyIds.length ? companyIds : ['__none__'] } };
  const vehicles = await prisma.vehicle.findMany({ where: { ...scope, deletedAt: null, isActive: true }, select: { id: true, companyId: true, registrationNumber: true, status: true, assignedDriverId: true } }).catch(() => []);
  // Batch reads per company, retaining the existing dispatch rules.
  const readinessRows = (await mapLimit(companyIds, DASHBOARD_CONCURRENCY, companyId =>
    getControlTowerReadiness(companyId, vehicles.slice(0, 300).filter(v => v.companyId === companyId).map(v => v.id)))).flat();
  const valid = readinessRows.filter(Boolean);
  const countStatus = (status) => valid.filter((x) => x.status === status).length;
  const ready = valid.filter((x) => x.eligible).length;
  const warning = valid.filter((x) => x.status === 'WARNING').length;
  // These five counts are independent of each other — one wave, not five.
  const [onTrip, delayedTrips, openWorkshop, criticalSheq, criticalIct, complianceByCompany] = await Promise.all([
    prisma.vehicle.count({ where: { ...scope, status: { in: ['IN_TRANSIT', 'LOADING', 'LOADED', 'OFFLOADING'] }, deletedAt: null } }).catch(() => 0),
    prisma.trip.count({ where: { ...scope, status: 'DELAYED', deletedAt: null } }).catch(() => 0),
    prisma.workshopJob.count({ where: { ...scope, status: { notIn: CLOSED_JOB_STATUSES } } }).catch(() => 0),
    prisma.serviceReport.count({ where: { ...scope, status: { notIn: CLOSED_REPORT_STATUSES }, severity: 'CRITICAL' } }).catch(() => 0),
    prisma.ticket.count({ where: { status: { notIn: ['RESOLVED', 'CLOSED'] }, priority: 'CRITICAL', OR: [{ requester: { companyId: { in: companyIds.length ? companyIds : ['__none__'] } } }, { asset: { companyId: { in: companyIds.length ? companyIds : ['__none__'] } } }] } }).catch(() => 0),
    mapLimit(companyIds, DASHBOARD_CONCURRENCY, async (companyId) => {
      const [veh, trl] = await Promise.all([
        buildComplianceAssetRows({ companyId, ownerType: 'VEHICLE' }).catch(() => []),
        buildComplianceAssetRows({ companyId, ownerType: 'TRAILER' }).catch(() => []),
      ]);
      return [...veh, ...trl];
    }),
  ]);
  const allCompliance = complianceByCompany.flat();
  const compliant = allCompliance.filter((x) => x.overallStatus === 'COMPLIANT').length;
  const compliancePercent = allCompliance.length ? Math.round(compliant / allCompliance.length * 100) : 100;
  return {
    generatedAt: new Date().toISOString(),
    totals: { fleet: vehicles.length, ready, warning, onTrip, unavailable: Math.max(0, vehicles.length - ready), delayedTrips, openWorkshop, criticalSheq, criticalIct, compliancePercent },
    holds: {
      compliance: countStatus('COMPLIANCE_HOLD'), workshop: countStatus('WORKSHOP_HOLD'), sheq: countStatus('SHEQ_HOLD'), driver: countStatus('DRIVER_HOLD'), ict: countStatus('ICT_HOLD'), multiple: countStatus('MULTIPLE_HOLDS'),
    },
    readiness: valid.map((x) => ({ vehicle: x.vehicle, status: x.status, score: x.score, blockers: x.blockers.slice(0, 3), warnings: x.warnings.slice(0, 2) })).sort((a, b) => a.score - b.score),
  };
}


export async function getOperationsIntelligence({ user, actingCompanyId = null, lookbackDays = 180 }) {
  const companyIds = await scopeCompanyIds(user, actingCompanyId);
  const allowed = companyIds.length ? companyIds : ['__none__'];
  const since = new Date(Date.now() - Math.max(30, Math.min(730, Number(lookbackDays || 180))) * 864e5);
  const tripWhere = { companyId: { in: allowed }, deletedAt: null, createdAt: { gte: since } };
  const terminalStatuses = ['COMPLETED', 'DELIVERED', 'CANCELLED'];
  const completedStatuses = ['COMPLETED', 'DELIVERED'];
  const [trips, routes, vehicles, drivers, schedules, openIssues] = await Promise.all([
    prisma.trip.findMany({ where: tripWhere, select: { id: true, number: true, companyId: true, routeId: true, vehicleId: true, driverId: true, status: true, origin: true, destination: true, standardDistanceKm: true, fuelAllocationLitres: true, expectedArrival: true, actualDeparture: true, actualArrival: true }, orderBy: { createdAt: 'desc' }, take: 800 }).catch(() => []),
    prisma.route.findMany({ where: { companyId: { in: allowed }, isActive: true }, select: { id: true, name: true, origin: true, destination: true, distanceKm: true, expectedHours: true, fuelStandardKmPerL: true, complianceOperation: true } }).catch(() => []),
    prisma.vehicle.findMany({ where: { companyId: { in: allowed }, deletedAt: null, isActive: true }, select: { id: true, companyId: true, registrationNumber: true, currentOdometer: true } }).catch(() => []),
    prisma.driverProfile.findMany({ where: { companyId: { in: allowed }, deletedAt: null, isActive: true }, select: { id: true, companyId: true, employeeId: true, operationalName: true, externalName: true, operationalPhone: true, licenceNumber: true, licenceExpiry: true, passportNumber: true, passportExpiry: true, profilePhotoUrl: true, opStatus: true } }).catch(() => []),
    prisma.serviceSchedule.findMany({ where: { companyId: { in: allowed } } }).catch(() => []),
    prisma.vehicleIssue.findMany({ where: { companyId: { in: allowed }, status: { in: ['REPORTED', 'REVIEWED', 'CONVERTED_TO_JOB'] } }, select: { vehicleId: true, severity: true } }).catch(() => []),
  ]);
  const tripIds = trips.map((x) => x.id);
  const employeeIds = drivers.map((x) => x.employeeId).filter(Boolean);
  const [fuels, closeouts, employees] = await Promise.all([
    tripIds.length ? prisma.fuelTransaction.findMany({ where: { companyId: { in: allowed }, tripId: { in: tripIds } }, select: { tripId: true, vehicleId: true, driverId: true, litres: true, totalAmount: true, loadState: true, filledAt: true } }).catch(() => []) : [],
    tripIds.length ? prisma.tripCompliance.findMany({ where: { companyId: { in: allowed }, tripId: { in: tripIds } }, select: { tripId: true, safetyScore: true, totalViolations: true, distanceKm: true } }).catch(() => []) : [],
    employeeIds.length ? prisma.employee.findMany({ where: { id: { in: employeeIds }, deletedAt: null }, select: { id: true, firstName: true, lastName: true } }).catch(() => []) : [],
  ]);

  const routeById = new Map(routes.map((x) => [x.id, x]));
  const closeoutByTrip = new Map(closeouts.map((x) => [x.tripId, x]));
  const fuelByTrip = new Map();
  for (const f of fuels) {
    const row = fuelByTrip.get(f.tripId) || { litres: 0, cost: 0, loadedLitres: 0, emptyLitres: 0 };
    row.litres += num(f.litres); row.cost += num(f.totalAmount);
    if (f.loadState === 'LOADED') row.loadedLitres += num(f.litres);
    if (f.loadState === 'EMPTY') row.emptyLitres += num(f.litres);
    fuelByTrip.set(f.tripId, row);
  }
  const tripDistance = (t) => num(closeoutByTrip.get(t.id)?.distanceKm || t.standardDistanceKm || routeById.get(t.routeId)?.distanceKm);

  const routeAgg = new Map();
  for (const t of trips.filter((x) => completedStatuses.includes(x.status) && x.routeId)) {
    const route = routeById.get(t.routeId); if (!route) continue;
    const a = routeAgg.get(t.routeId) || { routeId: t.routeId, routeName: route.name, origin: route.origin, destination: route.destination, operation: route.complianceOperation, trips: 0, distanceKm: 0, fuelLitres: 0, fuelCost: 0, allocatedFuelLitres: 0, durationHoursTotal: 0, durationSamples: 0, delayedTrips: 0 };
    const distance = tripDistance(t); const fuel = fuelByTrip.get(t.id) || {};
    a.trips++; a.distanceKm += distance; a.fuelLitres += num(fuel.litres); a.fuelCost += num(fuel.cost); a.allocatedFuelLitres += num(t.fuelAllocationLitres);
    if (t.actualDeparture && t.actualArrival) { a.durationHoursTotal += Math.max(0, (new Date(t.actualArrival) - new Date(t.actualDeparture)) / 36e5); a.durationSamples++; }
    if (t.expectedArrival && t.actualArrival && new Date(t.actualArrival) > new Date(t.expectedArrival)) a.delayedTrips++;
    routeAgg.set(t.routeId, a);
  }
  const routePerformance = [...routeAgg.values()].map((a) => ({
    ...a,
    avgKmPerLitre: a.fuelLitres > 0 ? Number((a.distanceKm / a.fuelLitres).toFixed(2)) : null,
    fuelVariancePercent: a.allocatedFuelLitres > 0 ? Number(((a.fuelLitres - a.allocatedFuelLitres) / a.allocatedFuelLitres * 100).toFixed(1)) : null,
    avgDurationHours: a.durationSamples ? Number((a.durationHoursTotal / a.durationSamples).toFixed(1)) : null,
    delayRatePercent: a.trips ? Math.round(a.delayedTrips / a.trips * 100) : 0,
  })).sort((a, b) => b.trips - a.trips);
  const routePerfById = new Map(routePerformance.map((x) => [x.routeId, x]));

  // Fuel exception baseline deliberately excludes the trip currently being tested.
  // Otherwise a high-consumption trip pulls the route average towards itself and can
  // hide its own anomaly. Route history is used only when at least 3 *other* completed
  // trips provide a meaningful baseline; trip allocation remains an independent check.
  const fuelAnomalies = [];
  for (const t of trips.filter((x) => completedStatuses.includes(x.status))) {
    const actual = num(fuelByTrip.get(t.id)?.litres); const distance = tripDistance(t); if (!actual || !distance) continue;
    const routePerf = routePerfById.get(t.routeId); const allocated = num(t.fuelAllocationLitres);
    const actualLitresPerKm = actual / distance;
    const otherTrips = Math.max(0, num(routePerf?.trips) - 1);
    const otherDistance = Math.max(0, num(routePerf?.distanceKm) - distance);
    const otherFuel = Math.max(0, num(routePerf?.fuelLitres) - actual);
    const routeLitresPerKm = otherTrips >= 3 && otherDistance > 0 && otherFuel > 0 ? otherFuel / otherDistance : null;
    const vsRoute = routeLitresPerKm ? (actualLitresPerKm / routeLitresPerKm - 1) * 100 : null;
    const vsAllocation = allocated > 0 ? (actual / allocated - 1) * 100 : null;
    const deviation = Math.max(vsRoute ?? -999, vsAllocation ?? -999);
    if (deviation >= 15) fuelAnomalies.push({ tripId: t.id, tripNumber: t.number, vehicleId: t.vehicleId, driverId: t.driverId, routeId: t.routeId, routeName: routeById.get(t.routeId)?.name || `${t.origin || '—'} → ${t.destination || '—'}`, distanceKm: distance, actualLitres: Number(actual.toFixed(1)), allocatedLitres: allocated || null, actualKmPerLitre: Number((distance / actual).toFixed(2)), routeBaselineKmPerLitre: routeLitresPerKm ? Number((1 / routeLitresPerKm).toFixed(2)) : null, routeBaselineTrips: otherTrips, deviationPercent: Number(deviation.toFixed(1)), basis: vsRoute != null && vsRoute >= (vsAllocation ?? -999) ? 'ROUTE_HISTORY' : 'TRIP_ALLOCATION' });
  }
  fuelAnomalies.sort((a, b) => b.deviationPercent - a.deviationPercent);

  const scheduleByVehicle = new Map(schedules.map((x) => [x.vehicleId, x]));
  const issuesByVehicle = new Map();
  for (const row of openIssues) { const a = issuesByVehicle.get(row.vehicleId) || []; a.push(row); issuesByVehicle.set(row.vehicleId, a); }
  const maintenanceForecast = vehicles.map((v) => ({ vehicleId: v.id, registrationNumber: v.registrationNumber, currentOdometer: num(v.currentOdometer), ...maintenanceRisk({ vehicle: v, schedule: scheduleByVehicle.get(v.id), openIssues: issuesByVehicle.get(v.id) || [] }) })).sort((a, b) => b.score - a.score);

  const employeeById = new Map(employees.map((x) => [x.id, x]));
  const tripsByDriver = new Map();
  for (const t of trips.filter((x) => x.driverId)) { const a = tripsByDriver.get(t.driverId) || []; a.push(t); tripsByDriver.set(t.driverId, a); }
  const closeoutsByDriver = new Map();
  for (const t of trips) { if (!t.driverId) continue; const c = closeoutByTrip.get(t.id); if (!c) continue; const a = closeoutsByDriver.get(t.driverId) || []; a.push(c); closeoutsByDriver.set(t.driverId, a); }
  const driverScores = drivers.map((d) => {
    const dt = tripsByDriver.get(d.id) || []; const terminals = dt.filter((x) => terminalStatuses.includes(x.status)); const completed = terminals.filter((x) => completedStatuses.includes(x.status)).length;
    const cs = closeoutsByDriver.get(d.id) || []; const safetySamples = cs.filter((x) => x.safetyScore != null); const avgSafety = safetySamples.length ? safetySamples.reduce((sum, x) => sum + num(x.safetyScore), 0) / safetySamples.length : null;
    const safety = avgSafety == null ? 20 : Math.round(Math.max(0, Math.min(40, avgSafety * .4)));
    const completedFuelTrips = dt.filter((t) => completedStatuses.includes(t.status) && num(fuelByTrip.get(t.id)?.litres) > 0 && tripDistance(t) > 0);
    let fuelComponent = 10; let fuelEvidence = false;
    if (completedFuelTrips.length) {
      const variances = completedFuelTrips.map((t) => { const actual = num(fuelByTrip.get(t.id)?.litres); const allocated = num(t.fuelAllocationLitres); if (allocated > 0) return (actual - allocated) / allocated * 100; const rp = routePerfById.get(t.routeId); if (rp?.avgKmPerLitre && rp.trips >= 3) return ((actual / tripDistance(t)) / (1 / rp.avgKmPerLitre) - 1) * 100; return null; }).filter((x) => x != null);
      if (variances.length) { fuelEvidence = true; const avgVar = variances.reduce((a, b) => a + b, 0) / variances.length; fuelComponent = Math.round(Math.max(0, Math.min(20, 20 - Math.max(0, avgVar) * .5))); }
    }
    const completion = terminals.length ? Math.round(completed / terminals.length * 20) : 10;
    const licenceDays = d.licenceExpiry ? Math.ceil((new Date(d.licenceExpiry) - Date.now()) / 864e5) : null;
    const compliance = !d.licenceNumber || licenceDays == null || licenceDays <= 0 || BLOCKING_DRIVER_STATUSES.includes(d.opStatus) ? 0 : licenceDays <= 30 ? 5 : 10;
    const crossBorderHistory = dt.some((t) => ['CROSS_BORDER', 'TRANSIT'].includes(String(routeById.get(t.routeId)?.complianceOperation || '')));
    const docs = [!!d.operationalPhone, !!d.licenceNumber, !!d.licenceExpiry, !!d.profilePhotoUrl, !crossBorderHistory || (!!d.passportNumber && !!d.passportExpiry)];
    const documentation = Math.round(docs.filter(Boolean).length / docs.length * 10);
    const score = safety + fuelComponent + completion + compliance + documentation;
    const evidence = [safetySamples.length > 0, fuelEvidence, terminals.length > 0, d.licenceExpiry != null, docs.filter(Boolean).length >= 4];
    const emp = d.employeeId ? employeeById.get(d.employeeId) : null;
    return { driverId: d.id, name: d.operationalName || d.externalName || (emp ? `${emp.firstName || ''} ${emp.lastName || ''}`.trim() : d.id), score, dataCoveragePercent: Math.round(evidence.filter(Boolean).length / evidence.length * 100), components: { safety, fuel: fuelComponent, tripCompletion: completion, compliance, documentation }, evidence: { safetySamples: safetySamples.length, fuelTrips: completedFuelTrips.length, terminalTrips: terminals.length, completedTrips: completed, totalViolations: cs.reduce((sum, x) => sum + num(x.totalViolations), 0), averageSafetyScore: avgSafety == null ? null : Math.round(avgSafety) } };
  }).sort((a, b) => b.score - a.score);

  const now = new Date(); const start = new Date(now); start.setHours(0,0,0,0); const end = new Date(start); end.setDate(end.getDate()+1);
  const deliveriesToday = trips.filter((t) => t.expectedArrival && new Date(t.expectedArrival) >= start && new Date(t.expectedArrival) < end && !['COMPLETED','CANCELLED'].includes(t.status)).length;
  const overdueTrips = trips.filter((t) => t.expectedArrival && new Date(t.expectedArrival) < now && !['COMPLETED','DELIVERED','CANCELLED'].includes(t.status)).length;
  return {
    generatedAt: new Date().toISOString(), lookbackDays: Math.max(30, Math.min(730, Number(lookbackDays || 180))),
    summary: { routesAnalysed: routePerformance.length, fuelAnomalies: fuelAnomalies.length, maintenanceDue: maintenanceForecast.filter((x) => x.dueNow).length, driversScored: driverScores.length, deliveriesToday, overdueTrips },
    routePerformance, fuelAnomalies: fuelAnomalies.slice(0, 80), maintenanceForecast: maintenanceForecast.slice(0, 80), driverScores: driverScores.slice(0, 100),
    scoreMethod: { driver: 'Safety 40 + Fuel 20 + Trip completion 20 + Compliance 10 + Documentation 10. Missing operational evidence receives a neutral half-weight for that component and lowers data-coverage confidence; it is never treated as proof of perfect performance.', fuelAnomaly: 'Flagged when actual fuel is at least 15% above the trip allocation or, with at least 3 completed trips on the same route, at least 15% above the route historical litres-per-kilometre baseline.' },
  };
}

export async function getDataQuality({ user, actingCompanyId = null }) {
  const companyIds = await scopeCompanyIds(user, actingCompanyId);
  const scope = { companyId: { in: companyIds.length ? companyIds : ['__none__'] } };
  const findings = [];
  const [vehicles, trailers, drivers, routes] = await Promise.all([
    prisma.vehicle.findMany({ where: { ...scope, deletedAt: null, isActive: true }, select: { id: true, registrationNumber: true, chassisNumber: true, assignedCoordinatorId: true, assignedDriverId: true, currentOdometer: true, primaryPhotoUrl: true, photos: true } }).catch(() => []),
    prisma.trailer.findMany({ where: { ...scope, deletedAt: null, isActive: true }, select: { id: true, registrationNumber: true, chassisNumber: true, assignedVehicleId: true } }).catch(() => []),
    prisma.driverProfile.findMany({ where: { ...scope, deletedAt: null, isActive: true }, select: { id: true, employeeId: true, operationalName: true, operationalPhone: true, licenceNumber: true, licenceExpiry: true, passportNumber: true, assignedCoordinatorId: true, assignedVehicleId: true, opStatus: true } }).catch(() => []),
    prisma.route.findMany({ where: { ...scope, isActive: true }, select: { id: true, name: true, origin: true, destination: true, distanceKm: true, complianceOperation: true } }).catch(() => []),
  ]);
  for (const v of vehicles) {
    if (!v.chassisNumber) findings.push({ severity: 'HIGH', entity: 'TRUCK', id: v.id, label: v.registrationNumber, issue: 'Missing chassis number', link: `/fleet/vehicles/${v.id}/360` });
    if (!v.assignedCoordinatorId) findings.push({ severity: 'HIGH', entity: 'TRUCK', id: v.id, label: v.registrationNumber, issue: 'No permanent TC assigned', link: `/fleet/vehicles/${v.id}/360` });
    if (!v.assignedDriverId) findings.push({ severity: 'HIGH', entity: 'TRUCK', id: v.id, label: v.registrationNumber, issue: 'No driver assigned', link: `/fleet/vehicles/${v.id}/360` });
    if (!v.currentOdometer) findings.push({ severity: 'MEDIUM', entity: 'TRUCK', id: v.id, label: v.registrationNumber, issue: 'Dashboard mileage missing', link: `/fleet/vehicles/${v.id}/360` });
    if (!v.primaryPhotoUrl && !v.photos) findings.push({ severity: 'LOW', entity: 'TRUCK', id: v.id, label: v.registrationNumber, issue: 'Truck image missing', link: `/fleet/vehicles/${v.id}/360` });
  }
  for (const t of trailers) if (!t.chassisNumber) findings.push({ severity: 'HIGH', entity: 'TRAILER', id: t.id, label: t.registrationNumber, issue: 'Missing chassis number', link: '/fleet/trailers' });
  for (const d of drivers) {
    const name = d.operationalName || `Driver #${d.id.slice(-6).toUpperCase()}`;
    if (!d.operationalPhone) findings.push({ severity: 'MEDIUM', entity: 'DRIVER', id: d.id, label: name, issue: 'Fleet phone number missing', link: `/fleet/drivers/${d.id}/360` });
    if (!d.licenceNumber) findings.push({ severity: 'HIGH', entity: 'DRIVER', id: d.id, label: name, issue: 'Driver licence number missing', link: `/fleet/drivers/${d.id}/360` });
    if (!d.assignedCoordinatorId) findings.push({ severity: 'HIGH', entity: 'DRIVER', id: d.id, label: name, issue: 'No TC assigned', link: `/fleet/drivers/${d.id}/360` });
  }
  for (const r of routes) {
    if (!r.distanceKm) findings.push({ severity: 'HIGH', entity: 'ROUTE', id: r.id, label: r.name, issue: 'Route distance missing', link: '/fleet/routes' });
    if (!r.origin || !r.destination) findings.push({ severity: 'MEDIUM', entity: 'ROUTE', id: r.id, label: r.name, issue: 'Origin or destination missing', link: '/fleet/routes' });
  }
  const bySeverity = { HIGH: 0, MEDIUM: 0, LOW: 0 };
  for (const f of findings) bySeverity[f.severity] = (bySeverity[f.severity] || 0) + 1;
  const rank = { HIGH: 0, MEDIUM: 1, LOW: 2 };
  return { generatedAt: new Date().toISOString(), summary: { total: findings.length, ...bySeverity }, findings: findings.sort((a, b) => rank[a.severity] - rank[b.severity]) };
}

export default { getOperationalReadiness, getJourneyReadiness, assertJourneyReady, getVehicle360, getDriver360, getMyDesk, getControlTower, getOperationsIntelligence, getDataQuality };
