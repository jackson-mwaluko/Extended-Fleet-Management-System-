import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { notify } from '../notification.service.js';

const IMPACTS = new Set(['INFORMATIONAL', 'MONITOR', 'RESTRICTED', 'TRIP_BLOCKER', 'GROUNDED']);
const SEVERITIES = new Set(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);

export async function nextWorkshopJobNumber() {
  const year = new Date().getFullYear();
  const prefix = `WJ-${year}-`;
  const last = await prisma.workshopJob.findFirst({
    where: { jobNumber: { startsWith: prefix } },
    orderBy: { jobNumber: 'desc' },
    select: { jobNumber: true },
  });
  const n = last?.jobNumber ? (parseInt(last.jobNumber.split('-').pop(), 10) || 0) + 1 : 1;
  return `${prefix}${String(n).padStart(6, '0')}`;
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

  if (sourceReportId) {
    const existing = await prisma.workshopJob.findFirst({ where: { companyId, sourceReportId } });
    if (existing) return { job: existing, created: false };
  }
  if (sourceRef) {
    const existing = await prisma.workshopJob.findFirst({ where: { companyId, source: normalizedSource, sourceRef } });
    if (existing) return { job: existing, created: false };
  }

  const jobNumber = await nextWorkshopJobNumber();
  const mustSheqRelease = sheqReleaseRequired == null ? !!safetyCritical : !!sheqReleaseRequired;
  const job = await prisma.workshopJob.create({ data: {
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
  await prisma.workshopJobStatusHistory.create({ data: {
    jobId: job.id, fromStatus: null, toStatus: 'REPORTED', byUserId: createdById || null,
    reason: `Job opened from ${normalizedSource}${sourceRef ? ` (${sourceRef})` : ''}`,
  } }).catch(() => {});

  // Any actual job card places the truck under Workshop control. Trip-blocking
  // impacts also get a formal operational hold so assignment checks fail safely.
  await prisma.vehicle.update({ where: { id: vehicleId }, data: { status: 'UNDER_MAINTENANCE' } }).catch(() => {});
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
