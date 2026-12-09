import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { canAccessCompany } from '../../utils/companyScope.js';
import { canJobTransition, nextJobStatuses, requiresSecondApprover, computeTotals, AWAITING_SHEQ_STATUSES } from '../../services/workshop/job.service.js';
import { sendJobToSheq, sheqDecideJob, SHEQ_DECISION_ROLES } from '../../services/workshop/sheqTesting.service.js';
import { notify } from '../../services/notification.service.js';
import { partsForItem } from '../../services/fleet/truckComponents.service.js';
import { resolveChecklist } from '../../services/fleet/checklistTemplate.service.js';
import { coordinatorVehicleIds } from '../../services/workshop/coordinatorScope.js';

async function loadJob(id, user) {
  const job = await prisma.workshopJob.findUnique({ where: { id }, include: { parts: true } });
  if (!job) throw ApiError.notFound('Job card not found');
  if (!(await canAccessCompany(user, job.companyId))) throw ApiError.forbidden('No access to this company');
  // A Transport Coordinator opens job cards only for their own trucks.
  const tcTrucks = await coordinatorVehicleIds(user);
  if (tcTrucks && !tcTrucks.has(job.vehicleId)) throw ApiError.forbidden('This truck is not one of yours');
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
  if (includeWorkshop) roles.push('DEPARTMENT_MANAGER', 'WORKSHOP_MANAGER');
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

// Lock the job card row for the rest of the transaction. Everything that
// changes a job's parts, totals, status or hold goes through this lock, so
// concurrent edits queue instead of overwriting each other's totals.
async function lockJob(tx, jobId) {
  await tx.$executeRaw`SELECT id FROM "WorkshopJob" WHERE id = ${jobId} FOR UPDATE`;
}

// Re-total the job from its parts as they are now. Call inside a transaction
// that holds the job lock (lockJob), so the parts read can't be stale.
async function recompute(tx, jobId) {
  const job = await tx.workshopJob.findUnique({ where: { id: jobId }, include: { parts: true } });
  const totals = computeTotals(job.labourCost, job.parts || []);
  return tx.workshopJob.update({ where: { id: jobId }, data: totals });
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
  const components = await jobComponents(job);
  res.json({ success: true, data: {
    ...job,
    requiresSecondApprover: requiresSecondApprover(job),
    nextStatuses: nextJobStatuses(job.status),
    awaitingSheq: AWAITING_SHEQ_STATUSES.includes(job.status),
    canSheqDecide: SHEQ_DECISION_ROLES.includes(req.user.role),
    vehicle,
    vehicleExpense: { totalJobs: vehicleAgg?._count || 0, openJobs: vehicleOpenCount, totalCost: Number(vehicleAgg?._sum?.totalCost || 0), currency: job.currency },
    history,
    sourceReport,
    components,
  } });
});

/*
 * The part(s) of the truck a job card is for: the part its defect report was
 * filed against, or the parts the failed post-trip checklist answers that
 * raised it check. Best-effort — a job card never fails to open over this.
 */
async function jobComponents(job) {
  const [links, items] = await Promise.all([
    job.sourceReportId
      ? prisma.vehicleComponentReport.findMany({ where: { reportId: job.sourceReportId }, select: { componentCode: true, componentName: true, section: true } }).catch(() => [])
      : [],
    prisma.postTripInspectionItem.findMany({ where: { workshopJobId: job.id }, select: { itemCode: true, label: true } }).catch(() => []),
  ]);
  const parts = [];
  for (const link of links) parts.push({ code: link.componentCode, name: link.componentName, section: link.section, source: 'REPORT' });
  if (items.length) {
    const checklist = await resolveChecklist(job.companyId, 'POST_TRIP').catch(() => null);
    const mapping = new Map((checklist?.items || []).map((item) => [item.code, partsForItem(item)]));
    for (const item of items) {
      for (const code of mapping.get(item.itemCode) || partsForItem({ code: item.itemCode })) {
        if (!parts.some((p) => p.code === code)) parts.push({ code, name: null, section: null, source: 'POST_TRIP', question: item.label });
      }
    }
  }
  return parts;
}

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
  if ('expectedReadyAt' in b) {
    if (b.expectedReadyAt == null || b.expectedReadyAt === '') data.expectedReadyAt = null;
    else {
      const eta = new Date(b.expectedReadyAt);
      if (Number.isNaN(eta.getTime())) throw ApiError.badRequest('ETA is not a valid date');
      if (eta < new Date(job.createdAt)) throw ApiError.badRequest('ETA cannot be before the job was opened');
      data.expectedReadyAt = eta;
    }
  }
  // Testing is SHEQ's call now: Workshop cannot mark its own repair as passed.

  if (b.toStatus) {
    if (!canJobTransition(job.status, b.toStatus)) throw ApiError.badRequest(`Cannot move ${job.status} → ${b.toStatus}`);
    if (b.toStatus === 'ASSIGNED' && !(b.assignedToId || job.assignedToId)) throw ApiError.badRequest('Assign a mechanic before moving to ASSIGNED');
    if (b.toStatus === 'RELEASED') throw ApiError.badRequest('SHEQ releases the truck after testing');
    if (b.toStatus === 'COMPLETED') data.completedById = req.user.id;
    data.status = b.toStatus;
  }

  // Lock the job card, confirm nobody moved it since we validated the
  // transition, then write the change and its history together.
  await prisma.$transaction(async (tx) => {
    await lockJob(tx, job.id);
    const current = await tx.workshopJob.findUnique({ where: { id: job.id }, select: { status: true } });
    if (!current) throw ApiError.notFound('Job card not found');
    if (b.toStatus && current.status !== job.status) throw ApiError.conflict(`This job card was just moved to ${current.status} by someone else. Refresh and try again.`);
    await tx.workshopJob.update({ where: { id: job.id }, data });
    if (b.toStatus) {
      await tx.workshopJobStatusHistory.create({ data: {
        jobId: job.id, fromStatus: job.status, toStatus: b.toStatus, byUserId: req.user.id,
        reason: b.reason || b.diagnosis || null,
      } });
    }
  });
  if (b.toStatus === 'COMPLETED') await sendJobToSheq(job, req.user);
  // Re-total and settle the dispatch hold under the job lock, so two
  // simultaneous saves can't both open a hold.
  const { refreshed, impact, holdOpened } = await prisma.$transaction(async (tx) => {
    await lockJob(tx, job.id);
    const refreshed = await recompute(tx, job.id);
    const impact = String(refreshed.operationalImpact || 'MONITOR').toUpperCase();
    const mustHold = ['TRIP_BLOCKER', 'GROUNDED'].includes(impact) || (refreshed.safetyCritical && !refreshed.testPassed);
    const existingHold = await tx.operationalHold.findFirst({ where: { sourceModule: 'WORKSHOP', sourceId: refreshed.id, status: 'ACTIVE' } });
    let holdOpened = false;
    if (mustHold && !existingHold) {
      await tx.operationalHold.create({ data: {
        companyId: refreshed.companyId, vehicleId: refreshed.vehicleId, sourceModule: 'WORKSHOP', sourceId: refreshed.id,
        holdType: 'WORKSHOP_HOLD', severity: refreshed.safetyCritical || impact === 'GROUNDED' ? 'CRITICAL' : 'WARNING',
        reason: `Workshop ${refreshed.jobNumber}: ${refreshed.diagnosis || refreshed.description || impact}`,
        blocksTrip: true, openedById: req.user.id,
        metadata: { jobNumber: refreshed.jobNumber, operationalImpact: impact, safetyCritical: refreshed.safetyCritical },
      } });
      holdOpened = true;
    } else if (!mustHold && existingHold) {
      await tx.operationalHold.update({ where: { id: existingHold.id }, data: { status: 'RELEASED', closedById: req.user.id, closedAt: new Date(), closureNote: 'Workshop impact reduced below trip-blocking level' } });
    }
    return { refreshed, impact, holdOpened };
  });
  if (holdOpened) {
    await notifyWorkshopOperationalChange(refreshed, {
      critical: refreshed.safetyCritical || impact === 'GROUNDED', includeSheq: refreshed.safetyCritical,
      title: `${impact === 'GROUNDED' ? 'Vehicle grounded' : 'Workshop dispatch hold'} · ${refreshed.jobNumber}`,
      message: `${refreshed.jobNumber} placed the truck on ${impact}. ${refreshed.diagnosis || refreshed.description || 'Open Truck 360 for details.'}`,
    });
  }
  if (refreshed.safetyCritical && ['TRIP_BLOCKER', 'GROUNDED'].includes(impact) && !refreshed.sheqReleaseRequired) {
    await prisma.workshopJob.update({ where: { id: refreshed.id }, data: { sheqReleaseRequired: true } }).catch(() => {});
    refreshed.sheqReleaseRequired = true;
  }
  await logActivity({ userId: req.user.id, action: 'JOB_ADVANCE', entity: 'WorkshopJob', entityId: job.id, metadata: { status: refreshed.status, operationalImpact: impact }, ipAddress: req.ip });
  res.json({ success: true, data: refreshed });
});

// POST /workshop/jobs/:id/sheq-decision { decision: RELEASE | SEND_BACK, comment, releaseCaseHold }
// SHEQ tests the repaired truck: release it to Fleet or send the same job card back.
export const sheqDecision = asyncHandler(async (req, res) => {
  const job = await loadJob(req.params.id, req.user);
  const updated = await sheqDecideJob(job.id, { decision: req.body.decision, comment: req.body.comment, releaseCaseHold: req.body.releaseCaseHold !== false }, req.user);
  await logActivity({ userId: req.user.id, action: req.body.decision === 'SEND_BACK' ? 'WORKSHOP_SHEQ_SEND_BACK' : 'WORKSHOP_SHEQ_RELEASE', entity: 'WorkshopJob', entityId: job.id, metadata: { jobNumber: job.jobNumber, comment: req.body.comment || null }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// Older clients: "release" and "SHEQ release" both mean SHEQ passed the truck.
export const releaseJob = asyncHandler(async (req, res) => {
  const job = await loadJob(req.params.id, req.user);
  const updated = await sheqDecideJob(job.id, { decision: 'RELEASE', comment: req.body.releaseNotes || req.body.comment }, req.user);
  res.json({ success: true, data: updated });
});
export const sheqReleaseJob = releaseJob;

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
  const outOfStock = (have) => `Only ${have} ${inventoryItem.unit || 'unit(s)'} of ${inventoryItem.name} in stock`;
  if (issuedFromStock && inventoryItem.quantity < quantity) {
    throw ApiError.badRequest(outOfStock(inventoryItem.quantity));
  }

  const { part, refreshed } = await prisma.$transaction(async (tx) => {
    await lockJob(tx, job.id);
    if (issuedFromStock) {
      // Take the stock only if it is still there: two issues racing for the
      // last units can't both succeed and push the shelf below zero.
      const taken = await tx.inventoryItem.updateMany({ where: { id: inventoryItem.id, quantity: { gte: quantity } }, data: { quantity: { decrement: quantity } } });
      if (taken.count !== 1) {
        const now = await tx.inventoryItem.findUnique({ where: { id: inventoryItem.id }, select: { quantity: true } });
        throw ApiError.conflict(outOfStock(now?.quantity ?? 0));
      }
    }
    const created = await tx.workshopPart.create({ data: {
      companyId: job.companyId, jobId: job.id,
      inventoryItemId: inventoryItem?.id || null,
      name, quantity, unitCost, totalCost: unitCost * quantity,
      issuedFromStock,
    } });
    if (issuedFromStock) {
      await tx.stockMovement.create({ data: {
        itemId: inventoryItem.id, type: 'OUT', quantity, reason: `Workshop job ${job.jobNumber}`,
        reference: job.jobNumber, performedBy: req.user.id,
      } });
    }
    return { part: created, refreshed: await recompute(tx, job.id) };
  });

  await logActivity({ userId: req.user.id, action: 'WORKSHOP_PART_ADD', entity: 'WorkshopJob', entityId: job.id, metadata: { partId: part.id, name, quantity }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: { part, job: refreshed } });
});

// DELETE /workshop/jobs/:id/parts/:partId — undo a mistaken entry; reverses
// any stock it was issued from.
export const removePart = asyncHandler(async (req, res) => {
  const job = await loadJob(req.params.id, req.user);
  const part = await prisma.workshopPart.findFirst({ where: { id: req.params.partId, jobId: job.id } });
  if (!part) throw ApiError.notFound('Part not found on this job');

  const refreshed = await prisma.$transaction(async (tx) => {
    await lockJob(tx, job.id);
    // deleteMany + count: a double-click can't return the same stock twice.
    const gone = await tx.workshopPart.deleteMany({ where: { id: part.id, jobId: job.id } });
    if (gone.count !== 1) throw ApiError.notFound('Part not found on this job');
    if (part.issuedFromStock && part.inventoryItemId) {
      await tx.inventoryItem.update({ where: { id: part.inventoryItemId }, data: { quantity: { increment: part.quantity } } });
      await tx.stockMovement.create({ data: {
        itemId: part.inventoryItemId, type: 'IN', quantity: part.quantity, reason: `Removed from workshop job ${job.jobNumber}`,
        reference: job.jobNumber, performedBy: req.user.id,
      } });
    }
    return recompute(tx, job.id);
  });

  await logActivity({ userId: req.user.id, action: 'WORKSHOP_PART_REMOVE', entity: 'WorkshopJob', entityId: job.id, metadata: { partId: part.id }, ipAddress: req.ip });
  res.json({ success: true, data: refreshed });
});
