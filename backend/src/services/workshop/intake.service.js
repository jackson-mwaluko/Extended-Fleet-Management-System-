import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { reserveSequenceValue, maxNumericSuffix } from '../../utils/numberSequence.js';
import { notify } from '../notification.service.js';

const IMPACTS = new Set(['INFORMATIONAL', 'MONITOR', 'RESTRICTED', 'TRIP_BLOCKER', 'GROUNDED']);
const SEVERITIES = new Set(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);

/**
 * The one generator for WJ-YYYY-NNNNNN job numbers (intake, fleet workshop,
 * maintenance scans and reminders all share it). Reserved from an atomic
 * counter so simultaneous requests can't take the same number.
 */
export async function nextWorkshopJobNumber({ pad = 6 } = {}) {
  const year = new Date().getFullYear();
  const prefix = `WJ-${year}-`;
  const n = await reserveSequenceValue({ key: 'WORKSHOP_JOB', year, seed: () => maxNumericSuffix('workshopJob', 'jobNumber', prefix) });
  return `${prefix}${String(n).padStart(pad, '0')}`;
}

/**
 * Raise a scheduled-maintenance job for a plan unless one is already open.
 * The plan row is locked across the check and the insert, so the manual scan
 * and the reminder sweep running together can't both raise a job.
 * Returns the new job, or null when an open one already exists.
 */
export async function raisePlanJobOnce(plan, description) {
  const openWhere = { maintenancePlanId: plan.id, status: { not: 'RELEASED' } };
  // Cheap unlocked pre-check so routine scans don't burn job numbers.
  if (await prisma.workshopJob.findFirst({ where: openWhere, select: { id: true } })) return null;
  const jobNumber = await nextWorkshopJobNumber();
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "MaintenancePlan" WHERE id = ${plan.id} FOR UPDATE`;
    const open = await tx.workshopJob.findFirst({ where: openWhere, select: { id: true } });
    if (open) return null;
    return tx.workshopJob.create({ data: { companyId: plan.companyId, vehicleId: plan.vehicleId, jobNumber, maintenancePlanId: plan.id, description, status: 'REPORTED' } });
  });
}

async function notifyWorkshopIntake(job, vehicle) {
  const recipients = await prisma.user.findMany({
    where: {
      isActive: true,
      role: { in: ['DEPARTMENT_MANAGER', 'WORKSHOP_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'SUPER_ADMIN'] },
      OR: [{ allCompanies: true }, { role: 'SUPER_ADMIN' }, { companyId: job.companyId }, { companies: { some: { id: job.companyId } } }],
    },
    select: { id: true },
  }).catch(() => []);
  const critical = job.safetyCritical || job.operationalImpact === 'GROUNDED';
  await Promise.all(recipients.map((u) => notify({
    userId: u.id,
    type: 'FLEET',
    title: `${critical ? 'Critical ' : ''}Workshop job ${job.jobNumber}`,
    message: `${vehicle?.registrationNumber || 'Truck'} · ${job.defect || job.category || job.description || 'Maintenance attention required'}`,
    link: '/workshop/issues',
    severity: critical ? 'CRITICAL' : 'ACTION_REQUIRED',
    requiresAcknowledgement: critical,
  }).catch(() => {})));
}

export async function createWorkshopJob({
  companyId,
  vehicleId,
  description,
  category = null,
  defect = null,
  severity = 'MEDIUM',
  operationalImpact = 'MONITOR',
  safetyCritical = false,
  sheqReleaseRequired = null,
  source = 'WORKSHOP',
  sourceRef = null,
  sourceReportId = null,
  sourceTripId = null,
  sourceDriverId = null,
  bulkImportRef = null,
  createdById = null,
  createdByRole = null,
  issueId = null,
  costResponsibility = null,
  insuranceClaimRef = null,
} = {}) {
  if (!companyId || !vehicleId) throw ApiError.badRequest('companyId and vehicleId are required');
  const vehicle = await prisma.vehicle.findFirst({ where: { id: vehicleId, companyId, deletedAt: null, isActive: true } });
  if (!vehicle) throw ApiError.badRequest('Truck not found in the selected company');

  const impact = String(operationalImpact || 'MONITOR').toUpperCase();
  if (!IMPACTS.has(impact)) throw ApiError.badRequest('Invalid operational impact');
  const sev = String(severity || 'MEDIUM').toUpperCase();
  if (!SEVERITIES.has(sev)) throw ApiError.badRequest('Invalid severity');
  const normalizedSource = String(source || 'WORKSHOP').toUpperCase();

  const findExisting = async (db) => {
    if (sourceReportId) {
      const existing = await db.workshopJob.findFirst({ where: { companyId, sourceReportId } });
      if (existing) return existing;
    }
    if (sourceRef) {
      const existing = await db.workshopJob.findFirst({ where: { companyId, source: normalizedSource, sourceRef } });
      if (existing) return existing;
    }
    return null;
  };
  // Cheap unlocked pre-check so a repeat request doesn't burn a job number.
  const already = await findExisting(prisma);
  if (already) return { job: already, created: false };

  const jobNumber = await nextWorkshopJobNumber();
  const mustSheqRelease = sheqReleaseRequired == null ? !!safetyCritical : !!sheqReleaseRequired;
  // Lock the truck and the source case (when there is one), re-check for a
  // job raised from the same source, then create. Two requests for the same
  // report can't both open a job card, and the truck's status is written
  // under the same lock that sheqDecideJob / post-trip clearing take.
  const outcome = await prisma.$transaction(async (tx) => {
    // Vehicle first, then the case: the same order the dispatch-hold service
    // uses (it locks Vehicle and then writes the ServiceReport).
    await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${vehicleId} FOR UPDATE`;
    if (sourceReportId) await tx.$executeRaw`SELECT id FROM "ServiceReport" WHERE id = ${sourceReportId} FOR UPDATE`;
    const existing = await findExisting(tx);
    if (existing) return { job: existing, created: false };
    const job = await tx.workshopJob.create({ data: {
      companyId,
      vehicleId,
      issueId: issueId || null,
      jobNumber,
      description: String(description || defect || category || 'Workshop maintenance request').slice(0, 2000),
      status: 'REPORTED',
      source: normalizedSource,
      sourceRef: sourceRef || null,
      sourceReportId: sourceReportId || null,
      sourceTripId: sourceTripId || null,
      sourceDriverId: sourceDriverId || null,
      category: category || null,
      defect: defect || null,
      severity: sev,
      bulkImportRef: bulkImportRef || null,
      createdById: createdById || null,
      createdByRole: createdByRole || null,
      safetyCritical: !!safetyCritical,
      operationalImpact: impact,
      sheqReleaseRequired: mustSheqRelease,
      costResponsibility: costResponsibility || null,
      insuranceClaimRef: insuranceClaimRef || null,
    } });
    // Any actual job card places the truck under Workshop control.
    await tx.vehicle.update({ where: { id: vehicleId }, data: { status: 'UNDER_MAINTENANCE' } });
    return { job, created: true };
  });
  if (!outcome.created) return outcome;
  const { job } = outcome;
  await prisma.workshopJobStatusHistory.create({ data: {
    jobId: job.id, fromStatus: null, toStatus: 'REPORTED', byUserId: createdById || null,
    reason: `Job opened from ${normalizedSource}${sourceRef ? ` (${sourceRef})` : ''}`,
  } }).catch(() => {});

  // Trip-blocking impacts also get a formal operational hold so assignment
  // checks fail safely.
  if (['TRIP_BLOCKER', 'GROUNDED'].includes(impact)) {
    await prisma.operationalHold.create({ data: {
      companyId,
      vehicleId,
      sourceModule: 'WORKSHOP',
      sourceId: job.id,
      holdType: impact === 'GROUNDED' ? 'WORKSHOP_GROUNDED' : 'WORKSHOP_HOLD',
      severity: safetyCritical || impact === 'GROUNDED' ? 'CRITICAL' : 'WARNING',
      reason: `Workshop ${job.jobNumber}: ${job.defect || job.description}`,
      blocksTrip: true,
      openedById: createdById || null,
      metadata: { jobNumber: job.jobNumber, source: normalizedSource, operationalImpact: impact, safetyCritical: !!safetyCritical },
    } }).catch(() => {});
  }
  await notifyWorkshopIntake(job, vehicle);
  return { job, created: true };
}

export function normalizeBulkCell(value) {
  if (value == null) return '';
  if (typeof value === 'object' && value.text) return String(value.text).trim();
  if (typeof value === 'object' && Array.isArray(value.richText)) return value.richText.map((x) => x.text || '').join('').trim();
  return String(value).trim();
}
