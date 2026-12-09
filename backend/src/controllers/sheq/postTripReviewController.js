import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { accessibleCompanyIds } from '../../utils/companyScope.js';
import { logActivity } from '../../utils/activity.js';
import { notify } from '../../services/notification.service.js';
import { createWorkshopJob } from '../../services/workshop/intake.service.js';
import { recordInspection, withContext } from '../fleet/postTripInspectionController.js';

async function scopeWhere(req) {
  const ids = await accessibleCompanyIds(req.user);
  const where = ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
  if (req.actingCompanyId) where.companyId = req.actingCompanyId;
  return where;
}

export const listPostTripReviews = asyncHandler(async (req, res) => {
  const scope = await scopeWhere(req);
  await prisma.postTripInspection.updateMany({
    where: { ...scope, status: 'REVIEWING', updatedAt: { lt: new Date(Date.now() - 5 * 60_000) } },
    data: { status: 'SUBMITTED' },
  });
  const rows = await prisma.postTripInspection.findMany({
    where: { ...scope, status: { in: ['PENDING', 'SUBMITTED'] } }, include: { items: { orderBy: { createdAt: 'asc' } } },
    orderBy: [{ status: 'asc' }, { createdAt: 'asc' }], take: 500,
  });
  res.json({ success: true, data: await withContext(rows) });
});

export const submitPostTripChecklist = asyncHandler(async (req, res) => {
  const scope = await scopeWhere(req);
  const inspection = await prisma.postTripInspection.findFirst({ where: { id: req.params.id, ...scope }, include: { items: true } });
  if (!inspection) throw ApiError.notFound('Post-trip truck report not found');
  if (inspection.status !== 'PENDING') throw ApiError.conflict('This truck checklist has already been submitted');
  res.json({ success: true, data: await recordInspection(inspection, req.body, req, { onBehalf: true }) });
});

async function tellFleet(companyId, vehicle, title, message, groupKey) {
  const users = await prisma.user.findMany({
    where: { isActive: true, role: { in: ['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'SUPER_ADMIN'] }, OR: [{ companyId }, { companies: { some: { id: companyId } } }, { allCompanies: true }] },
    select: { id: true },
  }).catch(() => []);
  await Promise.all(users.map((user) => notify({ userId: user.id, type: 'FLEET', title, message, link: '/fleet/trips', groupKey: `${groupKey}:${user.id}` }).catch(() => null)));
}

/* Releasing a truck back to Fleet. The vehicle only becomes AVAILABLE when
   nothing else is still holding it — an open workshop job, an active
   trip-blocking hold, or another post-trip report of its own. Shared by the
   single decision and the bulk clear so both can never drift apart. */
async function clearToFleet({ inspection, vehicle, trip, req, reviewNotes }) {
  const updated = await prisma.$transaction(async (tx) => {
    // Lock the truck before counting what still holds it: a job card opened
    // (or released) at the same moment then waits, so the status written
    // here can't be computed from stale counts.
    await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${vehicle.id} FOR UPDATE`;
    const row = await tx.postTripInspection.update({
      where: { id: inspection.id }, data: { status: 'CLEARED', reviewedById: req.user.id, reviewedAt: new Date(), reviewNotes: reviewNotes || null },
    });
    const [activeJobs, activeHolds, otherInspections] = await Promise.all([
      tx.workshopJob.count({ where: { vehicleId: vehicle.id, status: { not: 'RELEASED' } } }),
      tx.operationalHold.count({ where: { companyId: vehicle.companyId, vehicleId: vehicle.id, status: 'ACTIVE', blocksTrip: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } }),
      tx.postTripInspection.count({ where: { id: { not: inspection.id }, vehicleId: vehicle.id, status: { in: ['PENDING', 'SUBMITTED', 'REVIEWING', 'REPAIR_REQUIRED'] } } }),
    ]);
    const status = activeJobs || activeHolds ? 'UNDER_MAINTENANCE' : otherInspections ? 'INSPECTION_PENDING' : 'AVAILABLE';
    await tx.vehicle.update({ where: { id: vehicle.id }, data: { status } });
    return { row, status };
  });
  await tellFleet(inspection.companyId, vehicle, `SHEQ cleared ${vehicle.registrationNumber}`, `${trip.number} passed post-trip SHEQ review and the truck is ${updated.status === 'AVAILABLE' ? 'available for allocation' : `still ${updated.status.toLowerCase().replace(/_/g, ' ')}`}.`, `sheq:post-trip:cleared:${inspection.id}`);
  await logActivity({ userId: req.user.id, action: 'SHEQ_POST_TRIP_CLEAR', entity: 'PostTripInspection', entityId: inspection.id, metadata: { vehicleId: vehicle.id, tripId: trip.id, reviewNotes }, ipAddress: req.ip });
  return updated;
}

/* Clear every report where the driver found nothing wrong.
   A report with even one item the driver marked as not working, or rated 1-2,
   is never cleared here — it is skipped and returned in `skipped` so SHEQ opens
   it individually and decides whether to raise a Workshop job card. */
export const bulkClearPostTripReviews = asyncHandler(async (req, res) => {
  const scope = await scopeWhere(req);
  const requested = Array.isArray(req.body?.ids) ? req.body.ids.filter((x) => typeof x === 'string').slice(0, 200) : null;
  if (requested && !requested.length) throw ApiError.badRequest('Select at least one post-trip report to clear');
  const reviewNotes = String(req.body?.reviewNotes || '').trim();

  const candidates = await prisma.postTripInspection.findMany({
    where: { ...scope, status: 'SUBMITTED', ...(requested ? { id: { in: requested } } : {}) },
    include: { items: { select: { id: true, maintenanceRequired: true, critical: true, label: true } } },
    orderBy: { createdAt: 'asc' }, take: 200,
  });
  if (!candidates.length) throw ApiError.badRequest('No post-trip reports are waiting for SHEQ review');

  const vehicleIds = [...new Set(candidates.map((x) => x.vehicleId).filter(Boolean))];
  const tripIds = [...new Set(candidates.map((x) => x.tripId).filter(Boolean))];
  const [vehicles, trips] = await Promise.all([
    prisma.vehicle.findMany({ where: { id: { in: vehicleIds }, deletedAt: null }, select: { id: true, companyId: true, registrationNumber: true } }),
    prisma.trip.findMany({ where: { id: { in: tripIds } }, select: { id: true, number: true } }),
  ]);
  const vById = new Map(vehicles.map((x) => [x.id, x]));
  const tById = new Map(trips.map((x) => [x.id, x]));

  const cleared = [];
  const skipped = [];
  for (const inspection of candidates) {
    const vehicle = vById.get(inspection.vehicleId);
    const trip = tById.get(inspection.tripId);
    const reg = vehicle?.registrationNumber || 'Unknown truck';
    const findings = inspection.items.filter((item) => item.maintenanceRequired);
    if (findings.length) {
      skipped.push({
        id: inspection.id, registrationNumber: reg, findings: findings.length,
        critical: findings.some((item) => item.critical),
        reason: `Driver reported ${findings.length} item${findings.length === 1 ? '' : 's'} not in order — needs individual SHEQ review`,
      });
      continue;
    }
    if (!vehicle || !trip) {
      skipped.push({ id: inspection.id, registrationNumber: reg, findings: 0, critical: false, reason: 'The truck or trip linked to this report is no longer available' });
      continue;
    }
    // Claim it so two reviewers clearing at once cannot both take the same row.
    const claimed = await prisma.postTripInspection.updateMany({ where: { id: inspection.id, status: 'SUBMITTED' }, data: { status: 'REVIEWING' } });
    if (claimed.count !== 1) {
      skipped.push({ id: inspection.id, registrationNumber: reg, findings: 0, critical: false, reason: 'Another SHEQ reviewer has already taken this report' });
      continue;
    }
    try {
      const updated = await clearToFleet({ inspection, vehicle, trip, req, reviewNotes });
      cleared.push({ id: inspection.id, registrationNumber: reg, tripNumber: trip.number, vehicleStatus: updated.status });
    } catch (error) {
      await prisma.postTripInspection.updateMany({ where: { id: inspection.id, status: 'REVIEWING' }, data: { status: 'SUBMITTED' } }).catch(() => {});
      skipped.push({ id: inspection.id, registrationNumber: reg, findings: 0, critical: false, reason: error?.message || 'Could not clear this report' });
    }
  }

  await logActivity({
    userId: req.user.id, action: 'SHEQ_POST_TRIP_BULK_CLEAR', entity: 'PostTripInspection', entityId: cleared[0]?.id || null,
    metadata: { requested: requested ? requested.length : 'ALL_CLEAN', cleared: cleared.length, skipped: skipped.length, clearedIds: cleared.map((x) => x.id) },
    ipAddress: req.ip,
  });
  res.json({ success: true, data: { cleared, skipped, counts: { cleared: cleared.length, skipped: skipped.length } } });
});

export const decidePostTripReview = asyncHandler(async (req, res) => {
  const decision = String(req.body?.decision || '').toUpperCase();
  if (!['CLEAR_TO_FLEET', 'SEND_TO_WORKSHOP'].includes(decision)) throw ApiError.badRequest('Choose Clear to Fleet or Send to Workshop');
  const scope = await scopeWhere(req);
  const inspection = await prisma.postTripInspection.findFirst({ where: { id: req.params.id, ...scope }, include: { items: true } });
  if (!inspection) throw ApiError.notFound('Post-trip truck report not found');
  if (inspection.status !== 'SUBMITTED') throw ApiError.conflict('This report is no longer waiting for SHEQ review');
  const vehicle = await prisma.vehicle.findFirst({ where: { id: inspection.vehicleId, companyId: inspection.companyId, deletedAt: null } });
  const trip = await prisma.trip.findFirst({ where: { id: inspection.tripId, companyId: inspection.companyId }, select: { id: true, number: true } });
  if (!vehicle || !trip) throw ApiError.conflict('The truck or trip linked to this report is no longer available');
  const reviewNotes = String(req.body?.reviewNotes || '').trim();
  const findings = inspection.items.filter((item) => item.maintenanceRequired);
  if (decision === 'CLEAR_TO_FLEET' && findings.length && !reviewNotes) {
    throw ApiError.badRequest('Record SHEQ findings before clearing a report that contains driver-reported defects');
  }
  if (decision === 'SEND_TO_WORKSHOP' && !findings.length && !String(req.body?.defect || '').trim()) {
    throw ApiError.badRequest('Describe the defect SHEQ found before sending the truck to Workshop');
  }

  const claimed = await prisma.postTripInspection.updateMany({
    where: { id: inspection.id, status: 'SUBMITTED' }, data: { status: 'REVIEWING' },
  });
  if (claimed.count !== 1) throw ApiError.conflict('Another SHEQ reviewer has already taken this report');

  try {
    if (decision === 'CLEAR_TO_FLEET') {
      const updated = await clearToFleet({ inspection, vehicle, trip, req, reviewNotes });
      return res.json({ success: true, data: { ...updated.row, vehicleStatus: updated.status } });
    }

    const critical = findings.some((item) => item.critical) || req.body?.safetyCritical === true;
    const details = findings.map((item) => `${item.label} (${item.rating}/5${item.notes ? ` — ${item.notes}` : ''})`);
    if (req.body?.defect) details.push(String(req.body.defect).trim());
    const result = await createWorkshopJob({
      companyId: inspection.companyId, vehicleId: inspection.vehicleId,
      description: `SHEQ post-trip review for ${trip.number}: ${details.join('; ')}`,
      category: 'POST_TRIP_INSPECTION', defect: details.join(', ').slice(0, 500),
      severity: critical ? 'CRITICAL' : 'HIGH', operationalImpact: critical ? 'GROUNDED' : 'TRIP_BLOCKER',
      safetyCritical: critical, sheqReleaseRequired: true,
      source: 'POST_TRIP_CHECKLIST', sourceRef: inspection.id, sourceTripId: inspection.tripId, sourceDriverId: inspection.driverId,
      createdById: req.user.id, createdByRole: req.user.role,
    });
    const updated = await prisma.$transaction(async (tx) => {
      if (findings.length) await tx.postTripInspectionItem.updateMany({ where: { id: { in: findings.map((item) => item.id) } }, data: { workshopJobId: result.job.id } });
      // The trip's defect entries in the vehicle logbook now point at the job.
      await tx.vehicleLogbookEntry.updateMany({ where: { postTripInspectionId: inspection.id, type: 'DEFECT' }, data: { workshopJobNumber: result.job.jobNumber || null } });
      return tx.postTripInspection.update({ where: { id: inspection.id }, data: { status: 'REPAIR_REQUIRED', reviewedById: req.user.id, reviewedAt: new Date(), reviewNotes: reviewNotes || null } });
    });
    await logActivity({ userId: req.user.id, action: 'SHEQ_POST_TRIP_SEND_TO_WORKSHOP', entity: 'PostTripInspection', entityId: inspection.id, metadata: { vehicleId: vehicle.id, tripId: trip.id, workshopJobId: result.job.id, critical, reviewNotes }, ipAddress: req.ip });
    return res.json({ success: true, data: { ...updated, workshopJob: result.job, vehicleStatus: 'UNDER_MAINTENANCE' } });
  } catch (error) {
    await prisma.postTripInspection.updateMany({ where: { id: inspection.id, status: 'REVIEWING' }, data: { status: 'SUBMITTED' } }).catch(() => {});
    throw error;
  }
});

export default { listPostTripReviews, submitPostTripChecklist, decidePostTripReview, bulkClearPostTripReviews };
