import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { accessibleCompanyIds, canAccessCompany } from '../../utils/companyScope.js';
import { createWorkshopJob } from '../../services/workshop/intake.service.js';
import { coordinatorEmployeeForUser, canCoordinatorOperateVehicle } from '../../services/fleet/responsibility.service.js';
import { coordinatorVehicleIds } from '../../services/workshop/coordinatorScope.js';

// POST /workshop/from-report/:reportId — turn a workshop-pending ServiceReport
// into a WorkshopJob (job card). Idempotent: if a job is already linked via
// WorkshopLink, return it — one linked record, no duplication (spec §2, §19).
export const jobFromReport = asyncHandler(async (req, res) => {
  const report = await prisma.serviceReport.findUnique({ where: { id: req.params.reportId } });
  if (!report) throw ApiError.notFound('Report not found');
  if (!(await canAccessCompany(req.user, report.companyId))) throw ApiError.forbidden('No access to this company');
  if (!report.relatedVehicleId) throw ApiError.badRequest('Report has no related vehicle; cannot open a job card');
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const employee = await coordinatorEmployeeForUser(req.user.id);
    if (!employee) throw ApiError.forbidden('Your employee profile is not linked to this Transport Coordinator login');
    const allowed = await canCoordinatorOperateVehicle({ companyId: report.companyId, vehicleId: report.relatedVehicleId, coordinatorId: employee.id });
    if (!allowed) throw ApiError.forbidden('This truck is not currently under your operational responsibility');
  }

  const link = await prisma.workshopLink.findUnique({ where: { reportId: report.id } }).catch(() => null);
  if (link?.jobCardRef) {
    const existing = await prisma.workshopJob.findFirst({ where: { jobNumber: link.jobCardRef } });
    if (existing) return res.json({ success: true, data: existing, created: false });
  }

  const { job, created } = await createWorkshopJob({
    companyId: report.companyId, vehicleId: report.relatedVehicleId,
    description: `${report.reportNumber}: ${report.description}`.slice(0, 2000),
    category: report.categoryCode || report.categoryLabel || null, defect: report.categoryLabel || null,
    severity: report.severity === 'CRITICAL' ? 'CRITICAL' : report.severity === 'SERIOUS' ? 'HIGH' : report.severity === 'MODERATE' ? 'MEDIUM' : 'LOW',
    operationalImpact: report.severity === 'CRITICAL' ? 'GROUNDED' : report.severity === 'SERIOUS' ? 'TRIP_BLOCKER' : 'MONITOR',
    safetyCritical: report.severity === 'CRITICAL', source: 'SHEQ', sourceReportId: report.id, sourceRef: report.reportNumber,
    sourceTripId: report.relatedTripId || null, sourceDriverId: report.relatedDriverId || null, createdById: req.user.id, createdByRole: req.user.role,
  });

  // Link report ↔ job via WorkshopLink; the original report remains authoritative.
  await prisma.workshopLink.upsert({
    where: { reportId: report.id },
    update: { status: 'LINKED', jobCardRef: job.jobNumber, linkedById: req.user.id, linkedAt: new Date() },
    create: { companyId: report.companyId, reportId: report.id, vehicleId: report.relatedVehicleId, status: 'LINKED', jobCardRef: job.jobNumber, linkedById: req.user.id, linkedAt: new Date(), createdById: req.user.id },
  }).catch(() => {});
  await prisma.serviceReport.update({ where: { id: report.id }, data: { workshopPending: false } }).catch(() => {});

  await logActivity({ userId: req.user.id, action: 'JOB_FROM_REPORT', entity: 'WorkshopJob', entityId: job.id, metadata: { reportId: report.id, jobNumber: job.jobNumber }, ipAddress: req.ip });
  res.status(created ? 201 : 200).json({ success: true, data: job, created });
});

// GET /workshop/queue — workshop-pending reports + open job cards (company-scoped).
export const queue = asyncHandler(async (req, res) => {
  const ids = await accessibleCompanyIds(req.user);
  const scope = ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
  const [pendingLinks, openJobs] = await Promise.all([
    prisma.workshopLink.findMany({ where: { ...scope, status: 'PENDING' }, orderBy: { createdAt: 'desc' }, take: 200 }),
    prisma.workshopJob.findMany({ where: { ...scope, status: { not: 'RELEASED' } }, orderBy: { createdAt: 'desc' }, take: 200 }),
  ]);
  const reportIds = pendingLinks.map((l) => l.reportId);
  const reports = reportIds.length ? await prisma.serviceReport.findMany({ where: { id: { in: reportIds } }, select: { id: true, reportNumber: true, severity: true, categoryLabel: true, relatedVehicleId: true, description: true, createdAt: true } }) : [];
  const byId = Object.fromEntries(reports.map((r) => [r.id, r]));

  // Resolve truck identity for every job/report so the queue reads "which
  // truck" at a glance instead of forcing a click into each job card.
  // A Transport Coordinator sees only the trucks they are responsible for.
  const tcTrucks = await coordinatorVehicleIds(req.user);
  if (tcTrucks) {
    for (let i = openJobs.length - 1; i >= 0; i -= 1) if (!tcTrucks.has(openJobs[i].vehicleId)) openJobs.splice(i, 1);
    for (const r of [...reports]) if (!tcTrucks.has(r.relatedVehicleId)) delete byId[r.id];
  }
  const vehicleIds = [...new Set([...openJobs.map((j) => j.vehicleId), ...reports.map((r) => r.relatedVehicleId)].filter(Boolean))];
  const vehicles = vehicleIds.length ? await prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true, make: true, model: true, currentOdometer: true } }) : [];
  const vehicleById = Object.fromEntries(vehicles.map((v) => [v.id, v]));

  // The mechanic on each job, by name: assignedToId may be a user or an employee.
  const mechanicIds = [...new Set(openJobs.map((j) => j.assignedToId).filter(Boolean))];
  const [mechUsers, mechEmployees] = mechanicIds.length ? await Promise.all([
    prisma.user.findMany({ where: { id: { in: mechanicIds } }, select: { id: true, firstName: true, lastName: true } }).catch(() => []),
    prisma.employee.findMany({ where: { id: { in: mechanicIds } }, select: { id: true, firstName: true, lastName: true } }).catch(() => []),
  ]) : [[], []];
  const nameById = Object.fromEntries([...mechEmployees, ...mechUsers].map((p) => [p.id, [p.firstName, p.lastName].filter(Boolean).join(' ')]));

  res.json({ success: true, data: {
    pending: pendingLinks.map((l) => ({ reportId: l.reportId, report: byId[l.reportId] || null, vehicle: byId[l.reportId] ? vehicleById[byId[l.reportId].relatedVehicleId] || null : null })).filter((x) => x.report),
    jobs: openJobs.map((j) => ({ ...j, vehicle: vehicleById[j.vehicleId] || null, assignedToName: j.assignedToId ? nameById[j.assignedToId] || null : null })),
  } });
});
