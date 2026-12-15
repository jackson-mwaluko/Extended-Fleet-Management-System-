import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { canAccessCompany } from '../../utils/companyScope.js';
import { canJobTransition, nextJobStatuses, requiresSecondApprover, computeTotals, AWAITING_SHEQ_STATUSES } from '../../services/workshop/job.service.js';
import { prepareSheqRelease, sendJobToSheq, sheqDecideJob, SHEQ_DECISION_ROLES } from '../../services/workshop/sheqTesting.service.js';
import { stockApproval } from '../../services/stores/requisitions.service.js';
import { notify } from '../../services/notification.service.js';
import { partsForItem } from '../../services/fleet/truckComponents.service.js';
import { resolveChecklist } from '../../services/fleet/checklistTemplate.service.js';
import { coordinatorVehicleIds } from '../../services/workshop/coordinatorScope.js';
import { defaultWarehouse, issueStock, returnStock, warehouseOf } from '../../services/stores/stock.service.js';
import {
  addLabour, breakdownJobInput, completionCheck, estimateVariance, jobCardSettings, labourTotals, notifyPaymentHold, onJobCompleted,
  paymentHoldData, recordFinalInspection, removeLabour, retotalWithLabour, saveEstimate, saveJobCardSettings,
} from '../../services/workshop/jobCard.service.js';
import { etaMessage } from '../../services/workshop/integrations.service.js';
import { createWorkshopJob } from '../../services/workshop/intake.service.js';
import { createPurchaseRequisition } from '../../services/procurement/procurement.service.js';

async function loadJob(id, user) {
  const job = await prisma.workshopJob.findUnique({ where: { id }, include: { parts: true, labour: { orderBy: { workDate: 'asc' } } } });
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
  // Parts plus labour: the technicians' labour lines when there are any, else the labour cost entered.
  return retotalWithLabour(tx, jobId);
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
  const settings = await jobCardSettings(job.companyId);
  const [fitted, breakdownPr] = await Promise.all([
    prisma.componentEvent.findMany({ where: { jobId: job.id }, orderBy: { createdAt: 'asc' } }).catch(() => []),
    job.breakdown?.purchaseRequisitionId ? prisma.purchaseRequisition.findUnique({ where: { id: job.breakdown.purchaseRequisitionId }, select: { id: true, number: true, status: true, estimatedTotal: true, currency: true } }).catch(() => null) : null,
  ]);
  const [purchases, workshopFuel, insuranceClaim, fuelDepots] = await Promise.all([
    prisma.purchaseRequisition.findMany({ where: { jobId: job.id }, select: { id: true, number: true, status: true, estimatedTotal: true, currency: true, urgency: true }, orderBy: { createdAt: 'desc' } }).catch(() => []),
    prisma.fuelTransaction.findMany({ where: { workshopJobId: job.id, purpose: 'WORKSHOP' }, select: { id: true, litres: true, pricePerLitre: true, totalAmount: true, currency: true, odometer: true, stationName: true, filledAt: true, reconciled: true }, orderBy: { filledAt: 'asc' } }).catch(() => []),
    prisma.insuranceClaim.findFirst({ where: { workshopJobId: job.id, deletedAt: null }, orderBy: { createdAt: 'desc' }, select: { id: true, number: true, status: true, insurerClaimRef: true, excess: true, approvedAmount: true, assessedAmount: true, currency: true } }).catch(() => null),
    prisma.fuelDepot.findMany({ where: { companyId: job.companyId, isActive: true }, select: { id: true, name: true, balanceL: true, avgCost: true, currency: true }, orderBy: { name: 'asc' } }).catch(() => []),
  ]);
  res.json({ success: true, data: {
    ...job,
    stockApprovalRequired: Boolean(await stockApproval(prisma, job.companyId, 'JOB')),
    requiresSecondApprover: requiresSecondApprover(job),
    // Waiting for payment is only for an outside garage's job.
    nextStatuses: nextJobStatuses(job.status).filter((st) => st !== 'AWAITING_PAYMENT' || job.vendorId),
    labourSummary: labourTotals(job.labour || []),
    variance: estimateVariance(job.estimate, job, settings.estimateTolerancePct),
    completion: completionCheck(job, settings),
    jobCardSettings: { labourRate: settings.labourRate, estimateTolerancePct: settings.estimateTolerancePct, requireFinalInspection: settings.requireFinalInspection, inspectionItems: settings.inspectionItems },
    componentEvents: fitted,
    breakdownPurchase: breakdownPr,
    purchases,
    workshopFuel,
    insuranceClaim,
    fuelDepots,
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
  if ('labourCost' in b) {
    // With technicians' labour lines, the labour cost is their total.
    if ((job.labour || []).length) throw ApiError.badRequest('Labour is recorded per technician on this job: change the labour lines instead');
    data.labourCost = Number(b.labourCost) || 0;
  }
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
    if (b.toStatus === 'COMPLETED') {
      data.completedById = req.user.id;
    }
    if (b.toStatus === 'AWAITING_PAYMENT') Object.assign(data, paymentHoldData({ ...job, ...data }, req.user, b.reason || null));
    data.status = b.toStatus;
  }

  // Lock the job card, confirm nobody moved it since we validated the
  // transition, then write the change and its history together.
  const completionSettings = b.toStatus === 'COMPLETED' ? await jobCardSettings(job.companyId) : null;
  const changedJob = await prisma.$transaction(async (tx) => {
    await lockJob(tx, job.id);
    const current = await tx.workshopJob.findUnique({ where: { id: job.id }, select: { status: true, finalInspection: true, sheqReturnedAt: true } });
    if (!current) throw ApiError.notFound('Job card not found');
    if (b.toStatus && current.status !== job.status) throw ApiError.conflict(`This job card was just moved to ${current.status} by someone else. Refresh and try again.`);
    if (completionSettings) {
      const completion = completionCheck(current, completionSettings);
      if (!completion.ok) throw ApiError.badRequest(completion.reason);
      Object.assign(data, await prepareSheqRelease(tx, job.companyId, req.user));
    }
    const updated = await tx.workshopJob.update({ where: { id: job.id }, data });
    if (b.toStatus) {
      await tx.workshopJobStatusHistory.create({ data: {
        jobId: job.id, fromStatus: job.status, toStatus: b.toStatus, byUserId: req.user.id,
        reason: b.reason || b.diagnosis || null,
      } });
    }
    return updated;
  });
  if (b.toStatus === 'COMPLETED') await sendJobToSheq(changedJob, req.user);
  if (b.toStatus === 'COMPLETED') await onJobCompleted(job).catch(() => null);
  if (b.toStatus === 'AWAITING_PAYMENT') await notifyPaymentHold({ ...job, ...data }).catch(() => null);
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
  // Tell Operations when the expected-ready date is set, moved or cleared.
  if ('expectedReadyAt' in b && String(job.expectedReadyAt ? new Date(job.expectedReadyAt).toISOString() : '') !== String(refreshed.expectedReadyAt ? new Date(refreshed.expectedReadyAt).toISOString() : '')) {
    const reg = (await prisma.vehicle.findUnique({ where: { id: refreshed.vehicleId }, select: { registrationNumber: true } }).catch(() => null))?.registrationNumber;
    await notifyWorkshopOperationalChange(refreshed, etaMessage(refreshed, job.expectedReadyAt, refreshed.expectedReadyAt, reg)).catch(() => null);
  }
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
  const action = updated.status === 'RELEASED' ? 'WORKSHOP_SHEQ_RELEASE' : updated.status === 'UNDER_REPAIR' ? 'WORKSHOP_SHEQ_SEND_BACK' : 'WORKSHOP_SHEQ_APPROVE_STEP';
  await logActivity({ userId: req.user.id, action, entity: 'WorkshopJob', entityId: job.id, metadata: { jobNumber: job.jobNumber, comment: req.body.comment || null }, ipAddress: req.ip });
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
  // Anything Stores holds that goes onto a truck (PPE, tools and equipment are requisitioned instead).
  const where = { category: { in: ['SPARE_PART', 'TYRE', 'LUBRICANT', 'BATTERY', 'WORKSHOP_CONSUMABLE', 'OTHER_WORKSHOP'] } };
  if (req.query.search) where.name = { contains: req.query.search, mode: 'insensitive' };
  if (req.query.companyId) where.OR = [{ companyId: String(req.query.companyId) }, { companyId: null }];
  const items = await prisma.inventoryItem.findMany({
    where, orderBy: { name: 'asc' }, take: 100,
    select: { id: true, sku: true, name: true, unit: true, quantity: true, unitCost: true, category: true },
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

  const { part, refreshed } = await prisma.$transaction(async (tx) => {
    await lockJob(tx, job.id);
    if (issuedFromStock) {
      if (await stockApproval(tx, job.companyId, 'JOB')) throw ApiError.conflict('Request these items through Stores so the job parts can be approved before issue');
      // Out of Stores at the average cost: a costed ISSUE movement tied to
      // this job card, truck and trip (services/stores/stock.service.js).
      // The balance row is locked, so two issues can't both take the last units.
      const wh = req.body.warehouseId ? await warehouseOf(tx, job.companyId, req.body.warehouseId) : await defaultWarehouse(tx, job.companyId);
      const out = await issueStock(tx, {
        companyId: job.companyId, warehouseId: wh.id, itemId: inventoryItem.id, quantity, actor: req.user,
        reason: `Workshop job ${job.jobNumber}`, reference: job.jobNumber, jobId: job.id, vehicleId: job.vehicleId, tripId: job.sourceTripId || null,
      });
      unitCost = out.unitCost;
    }
    const created = await tx.workshopPart.create({ data: {
      companyId: job.companyId, jobId: job.id,
      inventoryItemId: inventoryItem?.id || null,
      name, quantity, unitCost, totalCost: unitCost * quantity,
      issuedFromStock,
    } });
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
  if (part.issuedFromStock && part.inventoryItemId) {
    // Parts issued on a Stores requisition go back through that requisition, so its lines stay right.
    if (Number(part.quantity) < 0) throw ApiError.badRequest('A return to Stores cannot be removed');
    const viaReq = await prisma.stockMovement.findFirst({ where: { jobId: job.id, itemId: part.inventoryItemId, kind: 'ISSUE', requisitionId: { not: null } } });
    if (viaReq) {
      const r = await prisma.materialRequisition.findUnique({ where: { id: viaReq.requisitionId }, select: { number: true } });
      throw ApiError.badRequest(`This part was issued on requisition ${r?.number || ''}: return it to Stores from the requisition`.replace('  ', ' '));
    }
  }

  const refreshed = await prisma.$transaction(async (tx) => {
    await lockJob(tx, job.id);
    // deleteMany + count: a double-click can't return the same stock twice.
    const gone = await tx.workshopPart.deleteMany({ where: { id: part.id, jobId: job.id } });
    if (gone.count !== 1) throw ApiError.notFound('Part not found on this job');
    if (part.issuedFromStock && part.inventoryItemId && Number(part.quantity) > 0) {
      // Back to the store it came from, at the cost it went out at.
      const out = await tx.stockMovement.findFirst({ where: { jobId: job.id, itemId: part.inventoryItemId, kind: 'ISSUE' }, orderBy: { createdAt: 'desc' } });
      const warehouseId = out?.warehouseId || (await defaultWarehouse(tx, job.companyId)).id;
      await returnStock(tx, {
        companyId: job.companyId, warehouseId, itemId: part.inventoryItemId, quantity: Number(part.quantity), unitCost: Number(part.unitCost), postingKey: out?.postingKey || null,
        actor: req.user, reason: `Removed from workshop job ${job.jobNumber}`, reference: job.jobNumber, jobId: job.id, vehicleId: job.vehicleId, tripId: job.sourceTripId || null,
      });
    }
    return recompute(tx, job.id);
  });

  await logActivity({ userId: req.user.id, action: 'WORKSHOP_PART_REMOVE', entity: 'WorkshopJob', entityId: job.id, metadata: { partId: part.id }, ipAddress: req.ip });
  res.json({ success: true, data: refreshed });
});

/* ── Job card upgrade: labour, estimate, final inspection, breakdowns ──── */

const REQUESTERS = ['SUPER_ADMIN', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER'];

// POST /workshop/jobs/:id/labour { technicianId? | technicianName, internal?, hours, rate?, workDate?, notes? }
export const addLabourHandler = asyncHandler(async (req, res) => {
  const job = await loadJob(req.params.id, req.user);
  res.status(201).json({ success: true, data: await addLabour(job, req.body || {}, req.user) });
});
// DELETE /workshop/jobs/:id/labour/:lineId
export const removeLabourHandler = asyncHandler(async (req, res) => {
  const job = await loadJob(req.params.id, req.user);
  res.json({ success: true, data: await removeLabour(job, req.params.lineId, req.user) });
});
// PUT /workshop/jobs/:id/estimate { labourHours, labourCost?, partsCost, outsideCost, notes }
export const estimateHandler = asyncHandler(async (req, res) => {
  const job = await loadJob(req.params.id, req.user);
  res.json({ success: true, data: await saveEstimate(job, req.body || {}, req.user) });
});
// POST /workshop/jobs/:id/final-inspection { items: [{ code, ok, note }], roadTest, odometer, engineHours, notes }
export const finalInspectionHandler = asyncHandler(async (req, res) => {
  const job = await loadJob(req.params.id, req.user);
  const updated = await recordFinalInspection(job, req.body || {}, req.user);
  res.json({ success: true, data: { ...updated, completion: completionCheck(updated, await jobCardSettings(job.companyId)) } });
});

// GET /workshop/technicians?companyId= — the company's active people to book labour to,
// workshop staff (department or job title) first.
export const technicians = asyncHandler(async (req, res) => {
  const companyId = String(req.query.companyId || req.actingCompanyId || req.user.companyId || '');
  if (!companyId) throw ApiError.badRequest('Choose the company');
  if (!(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('No access to this company');
  const rows = await prisma.employee.findMany({
    where: { companyId, isActive: true, status: { notIn: ['TERMINATED', 'RESIGNED', 'RETIRED', 'DECEASED', 'DRAFT'] } },
    select: { id: true, firstName: true, lastName: true, department: { select: { name: true } }, position: { select: { title: true } } },
    orderBy: [{ firstName: 'asc' }], take: 2000,
  }).catch(() => []);
  const workshop = (e) => /workshop|mechanic|technician|fitter|electrician|garage|maintenance|auto/i.test(`${e.department?.name || ''} ${e.position?.title || ''}`);
  const list = rows.map((e) => ({ id: e.id, name: `${e.firstName} ${e.lastName}`.trim(), department: e.department?.name || null, position: e.position?.title || null, workshop: workshop(e) }));
  list.sort((a, b) => Number(b.workshop) - Number(a.workshop) || a.name.localeCompare(b.name));
  res.json({ success: true, data: list });
});

// GET/PUT /workshop/settings/job-card — labour rate, estimate tolerance, the final inspection checklist.
export const getJobCardSettings = asyncHandler(async (req, res) => {
  const companyId = String(req.query.companyId || req.actingCompanyId || req.user.companyId || '');
  if (!companyId) throw ApiError.badRequest('Choose the company');
  res.json({ success: true, data: await jobCardSettings(companyId) });
});
export const putJobCardSettings = asyncHandler(async (req, res) => {
  if (!['SUPER_ADMIN', 'WORKSHOP_MANAGER'].includes(req.user.role)) throw ApiError.forbidden('Only the Super Admin or the Workshop Manager sets job card rules');
  const companyId = req.body?.companyId || req.actingCompanyId || req.user.companyId;
  if (!companyId || !(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('No access to this company');
  res.json({ success: true, data: await saveJobCardSettings(companyId, req.body || {}, req.user) });
});

// POST /workshop/breakdowns { tripId? | vehicleId, companyId?, location, description, severity?, safetyCritical?,
//   roadside?, garage?, estimatedCost?, currency? }
// A grounded job card tied to the trip; a roadside repair with a cost becomes an
// EMERGENCY purchase requisition for the job, approved on the purchase chain.
export const reportBreakdown = asyncHandler(async (req, res) => {
  const { trip, job: input, breakdown } = await breakdownJobInput(req.body || {}, req.user);
  const companyId = input.companyId || req.actingCompanyId || req.user.companyId;
  if (!companyId || !(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('No access to this company');
  const { job, created } = await createWorkshopJob({ ...input, companyId });
  if (!created) throw ApiError.conflict(`A breakdown job card is already open for this truck: ${job.jobNumber}`);
  await prisma.vehicle.update({ where: { id: job.vehicleId }, data: { status: 'BREAKDOWN' } }).catch(() => null);
  let purchase = null;
  if (breakdown.roadside && breakdown.estimatedCost > 0) {
    if (!REQUESTERS.includes(req.user.role) && !['OPERATIONS_MANAGER', 'TRANSPORT_MANAGER', 'SHEQ_MANAGER', 'SHEQ_OFFICER'].includes(req.user.role)) {
      breakdown.note = 'Roadside repair cost recorded; a Workshop Manager raises the purchase requisition';
    } else {
      purchase = await createPurchaseRequisition({
        companyId, category: 'SERVICES', urgency: 'EMERGENCY', jobId: job.id, vehicleId: job.vehicleId, tripId: trip?.id || null,
        justification: `Roadside repair after a breakdown at ${breakdown.location}${trip ? ` on trip ${trip.number}` : ''}: ${input.defect}`,
        currency: breakdown.currency, preferredSupplier: breakdown.garage,
        lines: [{ description: `Roadside repair · ${job.jobNumber}${breakdown.garage ? ` · ${breakdown.garage}` : ''}`, quantity: 1, estUnitCost: breakdown.estimatedCost }],
      }, req.user).catch((e) => { breakdown.note = `Purchase requisition not raised: ${e.message}`; return null; });
      if (purchase) breakdown.purchaseRequisitionId = purchase.id;
    }
  }
  const updated = await prisma.workshopJob.update({ where: { id: job.id }, data: { breakdown } });
  await logActivity({ userId: req.user.id, action: 'WORKSHOP_BREAKDOWN', entity: 'WorkshopJob', entityId: job.id, metadata: { tripId: trip?.id || null, location: breakdown.location, purchase: purchase?.number || null }, ipAddress: req.ip });
  await notifyWorkshopOperationalChange(updated, {
    critical: true, includeWorkshop: true,
    title: `Breakdown · ${job.jobNumber}`,
    message: `${breakdown.location}${trip ? ` · trip ${trip.number}` : ''}: ${input.defect}${purchase ? ` · emergency purchase ${purchase.number} waiting for approval` : ''}`,
  }).catch(() => null);
  res.status(201).json({ success: true, data: { job: updated, purchase } });
});
