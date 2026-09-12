import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { createWorkshopJob } from '../../services/workshop/intake.service.js';

const CRITICAL_CODES = new Set(['SERVICE_BRAKES', 'PARKING_BRAKE', 'STEERING']);

async function currentDriver(userId) {
  const employee = await prisma.employee.findFirst({ where: { userId, deletedAt: null, isActive: true }, select: { id: true, companyId: true } });
  if (!employee) throw ApiError.notFound('Your employee profile is not linked to this login');
  const driver = await prisma.driverProfile.findFirst({ where: { employeeId: employee.id, deletedAt: null, isActive: true } });
  if (!driver) throw ApiError.notFound('Your driver profile has not been created by HR/Fleet');
  return { employee, driver };
}

export const pending = asyncHandler(async (req, res) => {
  const { driver } = await currentDriver(req.user.id);
  const inspection = await prisma.postTripInspection.findFirst({
    where: { driverId: driver.id, status: 'PENDING' },
    orderBy: { createdAt: 'desc' },
    include: { items: true },
  });
  if (!inspection) return res.json({ success: true, data: null });
  const [trip, vehicle] = await Promise.all([
    prisma.trip.findUnique({ where: { id: inspection.tripId }, select: { id: true, number: true, origin: true, destination: true, actualArrival: true, status: true } }),
    prisma.vehicle.findUnique({ where: { id: inspection.vehicleId }, select: { id: true, registrationNumber: true, make: true, model: true, status: true } }),
  ]);
  res.json({ success: true, data: { ...inspection, trip, vehicle } });
});

export const submit = asyncHandler(async (req, res) => {
  const { driver } = await currentDriver(req.user.id);
  const inspectionId = req.body?.inspectionId;
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  if (!inspectionId) throw ApiError.badRequest('inspectionId is required');
  if (items.length < 10) throw ApiError.badRequest('Complete the full truck condition checklist before submitting');

  const inspection = await prisma.postTripInspection.findFirst({ where: { id: inspectionId, driverId: driver.id } });
  if (!inspection) throw ApiError.notFound('Post-trip inspection not found');
  if (inspection.status !== 'PENDING') throw ApiError.badRequest('This post-trip inspection has already been submitted');
  const trip = await prisma.trip.findUnique({ where: { id: inspection.tripId } });
  const vehicle = await prisma.vehicle.findUnique({ where: { id: inspection.vehicleId } });
  if (!trip || !vehicle) throw ApiError.badRequest('Trip or truck linked to this inspection is no longer available');

  const normalized = items.map((raw, index) => {
    const rating = Number(raw.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw ApiError.badRequest(`Checklist row ${index + 1}: rating must be between 1 and 5`);
    const itemCode = String(raw.itemCode || `ITEM_${index + 1}`).trim().toUpperCase();
    if (typeof raw.works !== 'boolean') throw ApiError.badRequest(`Checklist row ${index + 1}: confirm whether the item works`);
    const works = raw.works;
    const maintenanceRequired = rating <= 2 || works === false;
    const critical = rating === 1 || (CRITICAL_CODES.has(itemCode) && maintenanceRequired);
    return {
      section: String(raw.section || 'GENERAL').slice(0, 80),
      itemCode: itemCode.slice(0, 80),
      label: String(raw.label || raw.itemCode || `Item ${index + 1}`).slice(0, 160),
      rating,
      works,
      notes: raw.notes ? String(raw.notes).slice(0, 1000) : null,
      maintenanceRequired,
      critical,
    };
  });

  const failures = normalized.filter((x) => x.maintenanceRequired);
  const critical = failures.some((x) => x.critical);
  let workshopJob = null;
  if (failures.length) {
    const details = failures.map((x) => `${x.label} (${x.rating}/5${x.notes ? ` — ${x.notes}` : ''})`).join('; ');
    const result = await createWorkshopJob({
      companyId: inspection.companyId,
      vehicleId: inspection.vehicleId,
      description: `Post-trip inspection for ${trip.number}: ${details}`,
      category: 'POST_TRIP_INSPECTION',
      defect: failures.map((x) => x.label).join(', ').slice(0, 500),
      severity: critical ? 'CRITICAL' : 'HIGH',
      operationalImpact: critical ? 'GROUNDED' : 'TRIP_BLOCKER',
      safetyCritical: critical,
      source: 'POST_TRIP_CHECKLIST',
      sourceRef: inspection.id,
      sourceTripId: inspection.tripId,
      sourceDriverId: inspection.driverId,
      createdById: req.user.id,
      createdByRole: req.user.role,
    });
    workshopJob = result.job;
  }

  const overallRating = Math.round(normalized.reduce((sum, x) => sum + x.rating, 0) / normalized.length);
  await prisma.$transaction(async (tx) => {
    await tx.postTripInspectionItem.deleteMany({ where: { inspectionId: inspection.id } });
    await tx.postTripInspectionItem.createMany({ data: normalized.map((x) => ({ ...x, inspectionId: inspection.id, workshopJobId: x.maintenanceRequired ? workshopJob?.id || null : null })) });
    await tx.postTripInspection.update({
      where: { id: inspection.id },
      data: { status: 'SUBMITTED', overallRating, notes: req.body?.notes ? String(req.body.notes).slice(0, 2000) : null, submittedById: req.user.id, submittedAt: new Date() },
    });
    if (!failures.length) {
      const [activeJobs, holds] = await Promise.all([
        tx.workshopJob.count({ where: { vehicleId: inspection.vehicleId, status: { not: 'RELEASED' } } }),
        tx.operationalHold.count({ where: { vehicleId: inspection.vehicleId, status: 'ACTIVE', blocksTrip: true } }),
      ]);
      await tx.vehicle.update({ where: { id: inspection.vehicleId }, data: { status: activeJobs || holds ? 'UNDER_MAINTENANCE' : 'AVAILABLE' } }).catch(() => {});
    }
  });

  await logActivity({ userId: req.user.id, action: 'SUBMIT_POST_TRIP_INSPECTION', entity: 'PostTripInspection', entityId: inspection.id, metadata: { tripId: trip.id, vehicleId: vehicle.id, overallRating, maintenanceFindings: failures.length, critical, workshopJobId: workshopJob?.id || null }, ipAddress: req.ip });
  res.json({ success: true, data: { inspectionId: inspection.id, overallRating, maintenanceRequired: failures.length > 0, critical, workshopJob, findings: failures } });
});

export default { pending, submit };
