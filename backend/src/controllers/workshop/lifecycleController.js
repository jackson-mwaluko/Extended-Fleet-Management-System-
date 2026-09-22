import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { canAccessCompany } from '../../utils/companyScope.js';
import { canJobTransition, releaseCheck, requiresSecondApprover, computeTotals } from '../../services/workshop/job.service.js';
import { notify } from '../../services/notification.service.js';

async function loadJob(id, user) {
  const job = await prisma.workshopJob.findUnique({ where: { id }, include: { parts: true } });
  if (!job) throw ApiError.notFound('Job card not found');
  if (!(await canAccessCompany(user, job.companyId))) throw ApiError.forbidden('No access to this company');
  return job;
}


async function notifyWorkshopOperationalChange(job, { title, message, critical = false, includeSheq = false, includeWorkshop = false } = {}) {
  const vehicle = await prisma.vehicle.findUnique({ where: { id: job.vehicleId }, select: { id: true, registrationNumber: true, assignedCoordinatorId: true } }).catch(() => null);
  const recipients = new Set();
  if (vehicle?.assignedCoordinatorId) {
    const tc = await prisma.employee.findUnique({ where: { id: vehicle.assignedCoordinatorId }, select: { userId: true } }).catch(() => null);
    if (tc?.userId) recipients.add(tc.userId);
  }
  const roles = ['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'];
  if (includeSheq) roles.push('SHEQ_MANAGER', 'SHEQ_OFFICER');
  if (includeWorkshop) roles.push('DEPARTMENT_MANAGER');
  const managers = await prisma.user.findMany({
    where: { isActive: true, role: { in: roles }, OR: [{ companyId: job.companyId }, { allCompanies: true }, { companies: { some: { id: job.companyId } } }] },
    select: { id: true },
  }).catch(() => []);
  managers.forEach((u) => recipients.add(u.id));
  for (const userId of recipients) {
    await notify({
      userId, type: 'FLEET',
      title: title || `Workshop attention · ${vehicle?.registrationNumber || job.jobNumber}`,
      message: message || `${job.jobNumber} requires operational attention.`,
      link: `/fleet/vehicles/${job.vehicleId}/360`,
      severity: critical ? 'CRITICAL' : 'ACTION_REQUIRED',
      requiresAcknowledgement: critical,
    }).catch(() => {});
  }
}

async function recompute(job) {
  const totals = computeTotals(job.labourCost, job.parts || []);
  return prisma.workshopJob.update({ where: { id: job.id }, data: totals });
}

// GET /workshop/jobs/:id — job card with parts + governance flags + the
// truck's identity and its cumulative workshop expense (all jobs, all time),
// so the job card is self-contained without a second trip to Fleet or Analytics.
export const getJob = asyncHandler(async (req, res) => {
  const job = await loadJob(req.params.id, req.user);
  const [vehicle, vehicleAgg, vehicleOpenCount, history, sourceReport] = await Promise.all([
    prisma.vehicle.findUnique({ where: { id: job.vehicleId }, select: { id: true, registrationNumber: true, make: true, model: true, status: true } }).catch(() => null),
    prisma.workshopJob.aggregate({ where: { vehicleId: job.vehicleId }, _sum: { totalCost: true }, _count: true }).catch(() => null),
    prisma.workshopJob.count({ where: { vehicleId: job.vehicleId, status: { not: 'RELEASED' } } }).catch(() => 0),
    prisma.workshopJobStatusHistory.findMany({ where: { jobId: job.id }, orderBy: { createdAt: 'asc' } }).catch(() => []),
    job.sourceReportId ? prisma.serviceReport.findUnique({ where: { id: job.sourceReportId }, select: { id: true, reportNumber: true } }).catch(() => null) : null,
  ]);
  res.json({ success: true, data: {
    ...job,
    requiresSecondApprover: requiresSecondApprover(job),
    vehicle,
    vehicleExpense: { totalJobs: vehicleAgg?._count || 0, openJobs: vehicleOpenCount, totalCost: Number(vehicleAgg?._sum?.totalCost || 0), currency: job.currency },
    history,
    sourceReport,
  } });
});

// PATCH /workshop/jobs/:id/advance { toStatus, diagnosis, assignedToId, labourCost, testPassed, safetyCritical }
export const advanceJob = asyncHandler(async (req, res) => {
  const job = await loadJob(req.params.id, req.user);
  const b = req.body;
  const data = {};
  for (const k of ['diagnosis', 'assignedToId', 'vendorId', 'releaseNotes']) if (k in b) data[k] = b[k];
  if ('labourCost' in b) data.labourCost = Number(b.labourCost) || 0;
  if ('safetyCritical' in b) data.safetyCritical = !!b.safetyCritical;
  if ('operationalImpact' in b) {
    const impact = String(b.operationalImpact || 'MONITOR').toUpperCase();
    if (!['INFORMATIONAL', 'MONITOR', 'RESTRICTED', 'TRIP_BLOCKER', 'GROUNDED'].includes(impact)) throw ApiError.badRequest('Invalid operational impact');
    data.operationalImpact = impact;
  }
  if ('sheqReleaseRequired' in b) data.sheqReleaseRequired = !!b.sheqReleaseRequired;
  if ('testPassed' in b) data.testPassed = !!b.testPassed;

  if (b.toStatus) {
    if (!canJobTransition(job.status, b.toStatus)) throw ApiError.badRequest(`Cannot move ${job.status} → ${b.toStatus}`);
    if (b.toStatus === 'ASSIGNED' && !(b.assignedToId || job.assignedToId)) throw ApiError.badRequest('Assign a mechanic before moving to ASSIGNED');
    if (b.toStatus === 'RELEASED') throw ApiError.badRequest('Use the release endpoint for controlled release');
    if (b.toStatus === 'COMPLETED') data.completedById = req.user.id;
    data.status = b.toStatus;
  }

  await prisma.workshopJob.update({ where: { id: job.id }, data });
  if (b.toStatus) {
    await prisma.workshopJobStatusHistory.create({ data: {
      jobId: job.id, fromStatus: job.status, toStatus: b.toStatus, byUserId: req.user.id,
      reason: b.reason || b.diagnosis || null,
    } }).catch(() => {});
  }
  const refreshed = await recompute(await prisma.workshopJob.findUnique({ where: { id: job.id }, include: { parts: true } }));
  const impact = String(refreshed.operationalImpact || 'MONITOR').toUpperCase();
  const mustHold = ['TRIP_BLOCKER', 'GROUNDED'].includes(impact) || (refreshed.safetyCritical && !refreshed.testPassed);
  const existingHold = await prisma.operationalHold.findFirst({ where: { sourceModule: 'WORKSHOP', sourceId: refreshed.id, status: 'ACTIVE' } }).catch(() => null);
  if (mustHold && !existingHold) {
    await prisma.operationalHold.create({ data: {
      companyId: refreshed.companyId, vehicleId: refreshed.vehicleId, sourceModule: 'WORKSHOP', sourceId: refreshed.id,
      holdType: 'WORKSHOP_HOLD', severity: refreshed.safetyCritical || impact === 'GROUNDED' ? 'CRITICAL' : 'WARNING',
      reason: `Workshop ${refreshed.jobNumber}: ${refreshed.diagnosis || refreshed.description || impact}`,
      blocksTrip: true, openedById: req.user.id,
      metadata: { jobNumber: refreshed.jobNumber, operationalImpact: impact, safetyCritical: refreshed.safetyCritical },
    } }).catch(() => {});
    await notifyWorkshopOperationalChange(refreshed, {
      critical: refreshed.safetyCritical || impact === 'GROUNDED', includeSheq: refreshed.safetyCritical,
      title: `${impact === 'GROUNDED' ? 'Vehicle grounded' : 'Workshop dispatch hold'} · ${refreshed.jobNumber}`,
      message: `${refreshed.jobNumber} placed the truck on ${impact}. ${refreshed.diagnosis || refreshed.description || 'Open Truck 360 for details.'}`,
    });
  } else if (!mustHold && existingHold) {
    await prisma.operationalHold.update({ where: { id: existingHold.id }, data: { status: 'RELEASED', closedById: req.user.id, closedAt: new Date(), closureNote: 'Workshop impact reduced below trip-blocking level' } }).catch(() => {});
  }
  if (refreshed.safetyCritical && ['TRIP_BLOCKER', 'GROUNDED'].includes(impact) && !refreshed.sheqReleaseRequired) {
    await prisma.workshopJob.update({ where: { id: refreshed.id }, data: { sheqReleaseRequired: true } }).catch(() => {});
    refreshed.sheqReleaseRequired = true;
  }
  await logActivity({ userId: req.user.id, action: 'JOB_ADVANCE', entity: 'WorkshopJob', entityId: job.id, metadata: { status: refreshed.status, operationalImpact: impact }, ipAddress: req.ip });
  res.json({ success: true, data: refreshed });
});

// POST /workshop/jobs/:id/release — controlled release (§24/§38).
export const releaseJob = asyncHandler(async (req, res) => {
  const job = await loadJob(req.params.id, req.user);
  const check = releaseCheck(job, req.user.id);
  if (!check.ok) {
    const msg = {
      'not-ready': 'The job must be tested/completed before release',
      'test-not-passed': 'A safety-critical job cannot be released until testing has passed',
      'second-approver-required': 'This job needs an independent second approver — the mechanic who did the work cannot release it',
    }[check.reason] || 'Release not allowed';
    throw ApiError.forbidden(msg);
  }
  if (job.sheqReleaseRequired && !job.sheqReleasedAt) throw ApiError.forbidden('SHEQ verification is required before this safety-critical vehicle can be released');
  const updated = await prisma.workshopJob.update({ where: { id: job.id }, data: { status: 'RELEASED', releasedById: req.user.id, releasedAt: new Date(), releaseNotes: req.body.releaseNotes || job.releaseNotes || null } });
  await prisma.workshopJobStatusHistory.create({ data: {
    jobId: job.id, fromStatus: job.status, toStatus: 'RELEASED', byUserId: req.user.id, reason: req.body.releaseNotes || null,
  } }).catch(() => {});
  await prisma.operationalHold.updateMany({ where: { sourceModule: 'WORKSHOP', sourceId: job.id, status: 'ACTIVE' }, data: { status: 'RELEASED', closedById: req.user.id, closedAt: new Date(), closureNote: req.body.releaseNotes || 'Workshop job released' } }).catch(() => {});
  // Return the vehicle only when no mandatory post-trip inspection or other
  // Workshop job still owns it. A completed route checklist always wins over
  // an unrelated Workshop release so dispatch cannot bypass inspection.
  const [pendingInspection, otherOpenJobs] = await Promise.all([
    prisma.postTripInspection.count({ where: { vehicleId: job.vehicleId, status: 'PENDING' } }).catch(() => 0),
    prisma.workshopJob.count({ where: { vehicleId: job.vehicleId, id: { not: job.id }, status: { not: 'RELEASED' } } }).catch(() => 0),
  ]);
  const nextVehicleStatus = pendingInspection ? 'INSPECTION_PENDING' : otherOpenJobs ? 'UNDER_MAINTENANCE' : 'AVAILABLE';
  await prisma.vehicle.update({ where: { id: job.vehicleId }, data: { status: nextVehicleStatus } }).catch(() => {});
  await notifyWorkshopOperationalChange(updated, { title: `Workshop release · ${updated.jobNumber}`, message: `${updated.jobNumber} has been released back to Fleet service. Operational readiness has been recalculated.`, includeWorkshop: true });
  await prisma.workshopLink.updateMany({ where: { jobCardRef: job.jobNumber }, data: { status: 'CLOSED' } }).catch(() => {});
  await logActivity({ userId: req.user.id, action: 'JOB_RELEASE', entity: 'WorkshopJob', entityId: job.id, metadata: { jobNumber: job.jobNumber, secondApprover: requiresSecondApprover(job) }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});


// POST /workshop/jobs/:id/sheq-release — independent safety verification before
// Workshop can release a safety-critical vehicle back to Fleet.
export const sheqReleaseJob = asyncHandler(async (req, res) => {
  const job = await loadJob(req.params.id, req.user);
  if (!job.safetyCritical && !job.sheqReleaseRequired) throw ApiError.badRequest('This job does not require SHEQ release');
  if (!job.testPassed) throw ApiError.badRequest('Workshop testing must pass before SHEQ verification');
  const updated = await prisma.workshopJob.update({ where: { id: job.id }, data: {
    sheqReleaseRequired: true, sheqReleasedById: req.user.id, sheqReleasedAt: new Date(),
    releaseNotes: req.body.comment || job.releaseNotes || null,
  } });
  await prisma.workshopJobStatusHistory.create({ data: {
    jobId: job.id, fromStatus: job.status, toStatus: job.status, byUserId: req.user.id,
    reason: `SHEQ safety verification passed${req.body.comment ? `: ${req.body.comment}` : ''}`,
  } }).catch(() => {});
  await logActivity({ userId: req.user.id, action: 'SHEQ_WORKSHOP_RELEASE_VERIFY', entity: 'WorkshopJob', entityId: job.id, metadata: { jobNumber: job.jobNumber }, ipAddress: req.ip });
  await notifyWorkshopOperationalChange(updated, { title: `SHEQ safety verification complete · ${updated.jobNumber}`, message: `${updated.jobNumber} passed SHEQ safety verification and can now proceed to Workshop release.`, includeWorkshop: true });
  res.json({ success: true, data: updated });
});

// GET /workshop/parts-catalog?search= — spare-part inventory to pick from
// when recording what was used on a job. Freeform entry still works if
// nothing matches or Inventory isn't set up for this company.
export const partsCatalog = asyncHandler(async (req, res) => {
  const where = { category: 'SPARE_PART' };
  if (req.query.search) where.name = { contains: req.query.search, mode: 'insensitive' };
  const items = await prisma.inventoryItem.findMany({
    where, orderBy: { name: 'asc' }, take: 100,
    select: { id: true, sku: true, name: true, unit: true, quantity: true, unitCost: true },
  });
  res.json({ success: true, data: items });
});

// POST /workshop/jobs/:id/parts { inventoryItemId?, name?, quantity, unitCost?, issuedFromStock? }
// Records a part used on the repair — picked from Inventory (auto-fills
// name/cost, optionally decrementing stock) or entered freeform.
export const addPart = asyncHandler(async (req, res) => {
  const job = await loadJob(req.params.id, req.user);
  const quantity = Number(req.body.quantity);
  if (!quantity || quantity <= 0) throw ApiError.badRequest('Enter a quantity greater than zero');

  let name = String(req.body.name || '').trim();
  let unitCost = req.body.unitCost != null && req.body.unitCost !== '' ? Number(req.body.unitCost) : null;
  let inventoryItem = null;
  if (req.body.inventoryItemId) {
    inventoryItem = await prisma.inventoryItem.findUnique({ where: { id: req.body.inventoryItemId } });
    if (!inventoryItem) throw ApiError.badRequest('Selected part not found');
    name = name || inventoryItem.name;
    if (unitCost == null) unitCost = inventoryItem.unitCost != null ? Number(inventoryItem.unitCost) : 0;
  }
  if (!name) throw ApiError.badRequest('Enter or select a part name');
  unitCost = unitCost || 0;

  const issuedFromStock = !!req.body.issuedFromStock && !!inventoryItem;
  if (issuedFromStock && inventoryItem.quantity < quantity) {
    throw ApiError.badRequest(`Only ${inventoryItem.quantity} ${inventoryItem.unit || 'unit(s)'} of ${inventoryItem.name} in stock`);
  }

  const part = await prisma.$transaction(async (tx) => {
    const created = await tx.workshopPart.create({ data: {
      companyId: job.companyId, jobId: job.id,
      inventoryItemId: inventoryItem?.id || null,
      name, quantity, unitCost, totalCost: unitCost * quantity,
      issuedFromStock,
    } });
    if (issuedFromStock) {
      await tx.inventoryItem.update({ where: { id: inventoryItem.id }, data: { quantity: { decrement: quantity } } });
      await tx.stockMovement.create({ data: {
        itemId: inventoryItem.id, type: 'OUT', quantity, reason: `Workshop job ${job.jobNumber}`,
        reference: job.jobNumber, performedBy: req.user.id,
      } }).catch(() => {});
    }
    return created;
  });

  const refreshed = await recompute(await prisma.workshopJob.findUnique({ where: { id: job.id }, include: { parts: true } }));
  await logActivity({ userId: req.user.id, action: 'WORKSHOP_PART_ADD', entity: 'WorkshopJob', entityId: job.id, metadata: { partId: part.id, name, quantity }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: { part, job: refreshed } });
});

// DELETE /workshop/jobs/:id/parts/:partId — undo a mistaken entry; reverses
// any stock it was issued from.
export const removePart = asyncHandler(async (req, res) => {
  const job = await loadJob(req.params.id, req.user);
  const part = await prisma.workshopPart.findFirst({ where: { id: req.params.partId, jobId: job.id } });
  if (!part) throw ApiError.notFound('Part not found on this job');

  await prisma.$transaction(async (tx) => {
    await tx.workshopPart.delete({ where: { id: part.id } });
    if (part.issuedFromStock && part.inventoryItemId) {
      await tx.inventoryItem.update({ where: { id: part.inventoryItemId }, data: { quantity: { increment: part.quantity } } });
      await tx.stockMovement.create({ data: {
        itemId: part.inventoryItemId, type: 'IN', quantity: part.quantity, reason: `Removed from workshop job ${job.jobNumber}`,
        reference: job.jobNumber, performedBy: req.user.id,
      } }).catch(() => {});
    }
  });

  const refreshed = await recompute(await prisma.workshopJob.findUnique({ where: { id: job.id }, include: { parts: true } }));
  await logActivity({ userId: req.user.id, action: 'WORKSHOP_PART_REMOVE', entity: 'WorkshopJob', entityId: job.id, metadata: { partId: part.id }, ipAddress: req.ip });
  res.json({ success: true, data: refreshed });
});
