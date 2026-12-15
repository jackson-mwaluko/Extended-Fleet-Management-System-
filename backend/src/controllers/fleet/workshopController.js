import prisma from '../../config/prisma.js';
import { prepareSheqRelease, sendJobToSheq, sheqDecideJob } from '../../services/workshop/sheqTesting.service.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { fleetScopeWhere, canAccessFleetCompany } from '../../utils/fleetAccess.js';
import { nextJobNumber, issuePart } from '../../services/fleet/workshop.service.js';
import { STORE_CATEGORIES, adjustStock, defaultWarehouse, issueStock, nextStoresNumber, receiveStock, returnStock } from '../../services/stores/stock.service.js';
import { markPayablePaid } from '../../services/fleet/payables.service.js';
import { resolveDriverProfileId } from '../../services/fleet/dailyUpdate.service.js';
import { completionCheck, jobCardSettings, notifyPaymentHold, onJobCompleted, paymentHoldData } from '../../services/workshop/jobCard.service.js';
import { stockApproval } from '../../services/stores/requisitions.service.js';
import { decideOperationalApproval, notifyOperationalApprovers, operationalView } from '../../services/approvals/operational.service.js';

const driverStockView = ({ approvalProgress, ...record }, user) => ({ ...record, approval: operationalView(approvalProgress, user, record.requestedById) });
const tellDriverStockLevel = (row) => notifyOperationalApprovers(row.approvalProgress, row.companyId, row.requestedById, {
  title: `Driver request for ${row.item.name} awaiting approval`, link: '/workshop/assets',
}).catch(() => null);

async function guard(req, companyId) {
  if (!companyId) throw ApiError.badRequest('companyId is required');
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('No fleet access to this company');
}

// ── Vehicle issues (defect reports) ──────────────────────────────────────────
export const listIssues = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const where = { ...scope };
  if (req.user.role === 'DRIVER') where.reportedById = req.user.id;
  if (req.query.status) where.status = req.query.status;
  if (req.query.vehicleId && req.user.role !== 'DRIVER') where.vehicleId = req.query.vehicleId;
  const rows = await prisma.vehicleIssue.findMany({ where, orderBy: { createdAt: 'desc' }, take: 300 });
  res.json({ success: true, data: rows });
});

export const createIssue = asyncHandler(async (req, res) => {
  const b = { ...req.body };
  let companyId = b.companyId || req.actingCompanyId;
  if (req.user.role === 'DRIVER') {
    const driverId = await resolveDriverProfileId(req.user.id);
    const driver = driverId ? await prisma.driverProfile.findUnique({ where: { id: driverId } }) : null;
    if (!driver?.assignedVehicleId) throw ApiError.badRequest('HR or Fleet must assign a truck before you can report a vehicle issue');
    if (b.tripId) {
      const ownTrip = await prisma.trip.findFirst({ where: { id: b.tripId, driverId, deletedAt: null }, select: { id: true, vehicleId: true } });
      if (!ownTrip) throw ApiError.forbidden('You can only report an issue for your own trip');
      b.vehicleId = ownTrip.vehicleId || driver.assignedVehicleId;
    } else {
      b.vehicleId = driver.assignedVehicleId;
    }
    companyId = driver.companyId;
  }
  await guard(req, companyId);
  if (!b.vehicleId || !b.title) throw ApiError.badRequest('vehicleId and title are required');
  const row = await prisma.vehicleIssue.create({ data: { companyId, vehicleId: b.vehicleId, tripId: b.tripId || null, reportedById: req.user.id, title: b.title, description: b.description || null, severity: b.severity || 'MEDIUM', photos: b.photos || null } });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'VehicleIssue', entityId: row.id, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

// Convert an issue into a workshop job.
export const convertIssue = asyncHandler(async (req, res) => {
  const issue = await prisma.vehicleIssue.findUnique({ where: { id: req.params.id } });
  if (!issue) throw ApiError.notFound('Issue not found');
  await guard(req, issue.companyId);
  const jobNumber = await nextJobNumber();
  // Claim the issue first: only one request can move it to CONVERTED_TO_JOB,
  // so a double click cannot open two job cards for the same defect.
  const job = await prisma.$transaction(async (tx) => {
    const claimed = await tx.vehicleIssue.updateMany({ where: { id: issue.id, status: { in: ['REPORTED', 'REVIEWED'] } }, data: { status: 'CONVERTED_TO_JOB' } });
    if (claimed.count !== 1) throw ApiError.conflict('This issue has already been converted or closed');
    return tx.workshopJob.create({ data: { companyId: issue.companyId, vehicleId: issue.vehicleId, issueId: issue.id, jobNumber, description: issue.title, status: 'REVIEWED', createdById: req.user.id } });
  });
  await prisma.vehicle.update({ where: { id: issue.vehicleId }, data: { status: 'UNDER_MAINTENANCE' } }).catch(() => {});
  res.status(201).json({ success: true, data: job });
});

// ── Workshop jobs ────────────────────────────────────────────────────────────
export const listJobs = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const where = { ...scope }; if (req.query.status) where.status = req.query.status; if (req.query.vehicleId) where.vehicleId = req.query.vehicleId;
  const rows = await prisma.workshopJob.findMany({ where, orderBy: { createdAt: 'desc' }, take: 300, include: { parts: true } });
  res.json({ success: true, data: rows });
});

export const createJob = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  await guard(req, companyId);
  const b = req.body;
  if (!b.vehicleId) throw ApiError.badRequest('vehicleId is required');
  const jobNumber = await nextJobNumber();
  const impact = String(b.operationalImpact || (b.safetyCritical ? 'TRIP_BLOCKER' : 'MONITOR')).toUpperCase();
  const safetyCritical = !!b.safetyCritical;
  const job = await prisma.workshopJob.create({ data: { companyId, vehicleId: b.vehicleId, issueId: b.issueId || null, jobNumber, description: b.description || null, vendorId: b.vendorId || null, assignedToId: b.assignedToId || null, labourCost: b.labourCost ?? 0, operationalImpact: impact, safetyCritical, sheqReleaseRequired: safetyCritical && ['TRIP_BLOCKER', 'GROUNDED'].includes(impact), createdById: req.user.id } });
  if (['TRIP_BLOCKER', 'GROUNDED'].includes(impact) || safetyCritical) await prisma.operationalHold.create({ data: { companyId, vehicleId: b.vehicleId, sourceModule: 'WORKSHOP', sourceId: job.id, holdType: 'WORKSHOP_HOLD', severity: safetyCritical || impact === 'GROUNDED' ? 'CRITICAL' : 'WARNING', reason: `Workshop ${jobNumber}: ${b.description || impact}`, blocksTrip: true, openedById: req.user.id, metadata: { jobNumber, operationalImpact: impact, safetyCritical } } }).catch(() => {});
  res.status(201).json({ success: true, data: job });
});

const JOB_FLOW = ['REPORTED', 'REVIEWED', 'ASSIGNED', 'DIAGNOSIS', 'AWAITING_APPROVAL', 'WAITING_FOR_PARTS', 'UNDER_REPAIR', 'AWAITING_PAYMENT', 'TESTING', 'COMPLETED', 'RELEASED'];
export const updateJob = asyncHandler(async (req, res) => {
  const job = await prisma.workshopJob.findUnique({ where: { id: req.params.id } });
  if (!job) throw ApiError.notFound('Job not found');
  await guard(req, job.companyId);
  const b = req.body; const data = {};
  for (const k of ['diagnosis', 'vendorId', 'assignedToId', 'labourCost', 'downtimeHours', 'description', 'releaseNotes']) if (k in b) data[k] = b[k];
  if ('safetyCritical' in b) data.safetyCritical = !!b.safetyCritical;
  if ('testPassed' in b) data.testPassed = !!b.testPassed;
  if ('sheqReleaseRequired' in b) data.sheqReleaseRequired = !!b.sheqReleaseRequired;
  if ('operationalImpact' in b) { const impact = String(b.operationalImpact || 'MONITOR').toUpperCase(); if (!['INFORMATIONAL', 'MONITOR', 'RESTRICTED', 'TRIP_BLOCKER', 'GROUNDED'].includes(impact)) throw ApiError.badRequest('Invalid operational impact'); data.operationalImpact = impact; }
  if (b.status) {
    if (!JOB_FLOW.includes(b.status)) throw ApiError.badRequest('Invalid status');
    if (b.status === 'RELEASED') throw ApiError.badRequest('SHEQ releases the truck after testing');
    // The same rules as the job card: a passed final inspection before completing,
    // and only an outside garage's job waits for payment.
    if (b.status === 'COMPLETED' && job.status !== 'COMPLETED') {
      const done = completionCheck(job, await jobCardSettings(job.companyId));
      if (!done.ok) throw ApiError.badRequest(done.reason);
    }
    if (b.status === 'AWAITING_PAYMENT' && job.status !== 'AWAITING_PAYMENT') Object.assign(data, paymentHoldData({ ...job, ...data }, req.user));
    data.status = b.status;
  }
  // Testing is SHEQ's decision, not Workshop's.
  delete data.testPassed;
  if (b.approvalStatus) data.approvalStatus = b.approvalStatus;
  // Lock the job and read its status inside the transaction so two saves that
  // both mark it COMPLETED send it to SHEQ only once.
  const { updated, previousStatus } = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "WorkshopJob" WHERE id = ${job.id} FOR UPDATE`;
    const current = await tx.workshopJob.findUnique({ where: { id: job.id }, select: { status: true } });
    if (!current) throw ApiError.notFound('Job not found');
    if (data.status === 'COMPLETED' && current.status !== 'COMPLETED') Object.assign(data, await prepareSheqRelease(tx, job.companyId, req.user));
    const row = await tx.workshopJob.update({ where: { id: job.id }, data });
    return { updated: row, previousStatus: current.status };
  });
  if (data.status === 'COMPLETED' && previousStatus !== 'COMPLETED') await sendJobToSheq(updated, req.user);
  if (data.status === 'COMPLETED' && previousStatus !== 'COMPLETED') await onJobCompleted(updated).catch(() => null);
  if (data.status === 'AWAITING_PAYMENT' && previousStatus !== 'AWAITING_PAYMENT') await notifyPaymentHold(updated).catch(() => null);
  const impact = String(updated.operationalImpact || 'MONITOR').toUpperCase();
  // Hold upkeep stays best-effort, but runs under the job lock against the
  // latest job row so two saves cannot each open a hold.
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "WorkshopJob" WHERE id = ${updated.id} FOR UPDATE`;
    const latest = await tx.workshopJob.findUnique({ where: { id: updated.id } });
    if (!latest) return;
    const latestImpact = String(latest.operationalImpact || 'MONITOR').toUpperCase();
    const mustHold = ['TRIP_BLOCKER', 'GROUNDED'].includes(latestImpact) || (latest.safetyCritical && !latest.testPassed);
    const existingHold = await tx.operationalHold.findFirst({ where: { sourceModule: 'WORKSHOP', sourceId: latest.id, status: 'ACTIVE' } });
    if (mustHold && !existingHold) await tx.operationalHold.create({ data: { companyId: latest.companyId, vehicleId: latest.vehicleId, sourceModule: 'WORKSHOP', sourceId: latest.id, holdType: 'WORKSHOP_HOLD', severity: latest.safetyCritical || latestImpact === 'GROUNDED' ? 'CRITICAL' : 'WARNING', reason: `Workshop ${latest.jobNumber}: ${latest.diagnosis || latest.description || latestImpact}`, blocksTrip: true, openedById: req.user.id } });
    if (!mustHold && existingHold) await tx.operationalHold.update({ where: { id: existingHold.id }, data: { status: 'RELEASED', closedById: req.user.id, closedAt: new Date(), closureNote: 'Workshop impact reduced below trip-blocking level' } });
  }).catch(() => {});
  if (updated.safetyCritical && ['TRIP_BLOCKER', 'GROUNDED'].includes(impact) && !updated.sheqReleaseRequired) await prisma.workshopJob.update({ where: { id: updated.id }, data: { sheqReleaseRequired: true } }).catch(() => {});
  res.json({ success: true, data: { ...updated, sheqReleaseRequired: updated.sheqReleaseRequired || (updated.safetyCritical && ['TRIP_BLOCKER', 'GROUNDED'].includes(impact)) } });
});

export const addPart = asyncHandler(async (req, res) => {
  const job = await prisma.workshopJob.findUnique({ where: { id: req.params.id } });
  if (!job) throw ApiError.notFound('Job not found');
  await guard(req, job.companyId);
  const part = await issuePart(job.id, req.body, req.user);
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'WorkshopPart', entityId: part.id, metadata: { fromStock: part.issuedFromStock }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: part });
});

// Release a tested job back to service (SHEQ only); optionally mark supplier payment paid in Fleet Finance.
export const releaseJob = asyncHandler(async (req, res) => {
  const job = await prisma.workshopJob.findUnique({ where: { id: req.params.id } });
  if (!job) throw ApiError.notFound('Job not found');
  await guard(req, job.companyId);
  const updated = await sheqDecideJob(job.id, { decision: 'RELEASE', comment: req.body.releaseNotes }, req.user);
  let payment = null;
  if (req.body.payVendor && job.vendorId && Number(job.totalCost) > 0 && job.approvalStatus === 'APPROVED' && !job.paymentRequestId) {
    payment = await markPayablePaid({ model: 'workshopJob', record: { ...job, approvalStatus: 'APPROVED' } }, req.user);
  }
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'WorkshopJob', entityId: job.id, metadata: { released: true, payment: payment?.paymentRequestId }, ipAddress: req.ip });
  res.json({ success: true, data: { job: updated, payment } });
});

// ── Workshop stock catalogue & driver requests (Fleet V7) ───────────────────
// The Workshop catalogue is the Stores item list (services/stores/stock.service.js).
const WORKSHOP_ITEM_CATEGORIES = STORE_CATEGORIES;

async function ownDriverForRequest(req) {
  const employee = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null }, select: { id: true, companyId: true } });
  if (!employee) throw ApiError.notFound('Your employee profile is not linked to this login');
  const driver = await prisma.driverProfile.findFirst({ where: { employeeId: employee.id, deletedAt: null, isActive: true } });
  if (!driver) throw ApiError.notFound('Your driver profile has not been created by HR');
  return { employee, driver };
}

async function notifyWorkshopManagers(companyId, payload) {
  const recipients = await prisma.user.findMany({
    where: {
      isActive: true,
      role: { in: ['DEPARTMENT_MANAGER', 'WORKSHOP_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'] },
      OR: [
        { companyId },
        { allCompanies: true },
        { companies: { some: { id: companyId } } },
      ],
    },
    select: { id: true },
  });
  const { notify } = await import('../../services/notification.service.js');
  await Promise.all(recipients.map((u) => notify({ userId: u.id, type: 'FLEET', ...payload })));
}

export const listWorkshopCatalog = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const where = {
    ...scope,
    category: { in: WORKSHOP_ITEM_CATEGORIES },
  };
  if (req.query.available === '1' || req.user.role === 'DRIVER') where.quantity = { gt: 0 };
  if (req.query.search) where.OR = [
    { name: { contains: req.query.search, mode: 'insensitive' } },
    { sku: { contains: req.query.search, mode: 'insensitive' } },
  ];
  const rows = await prisma.inventoryItem.findMany({ where, orderBy: [{ category: 'asc' }, { name: 'asc' }], take: 1000 });
  res.json({ success: true, data: rows, meta: { categories: WORKSHOP_ITEM_CATEGORIES } });
});

export const createWorkshopCatalogItem = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId || req.user.companyId;
  await guard(req, companyId);
  const category = String(req.body.category || 'SPARE_PART').toUpperCase();
  if (!WORKSHOP_ITEM_CATEGORIES.includes(category)) throw ApiError.badRequest('Invalid Workshop item category');
  if (!req.body.name || !req.body.sku) throw ApiError.badRequest('name and sku are required');
  const opening = Math.max(0, Number(req.body.quantity || 0));
  const unitCost = req.body.unitCost != null && req.body.unitCost !== '' ? Number(req.body.unitCost) : null;
  // Opening stock goes into the company's main store as a Stores opening receipt.
  const row = await prisma.$transaction(async (tx) => {
    const item = await tx.inventoryItem.create({ data: {
      companyId, allCompanies: false, sku: String(req.body.sku).trim(), name: String(req.body.name).trim(), category,
      unit: req.body.unit || 'pcs', quantity: 0,
      reorderLevel: Math.max(0, Number(req.body.reorderLevel || 5)), unitCost,
      location: req.body.location || null,
    } }).catch((e) => { if (e.code === 'P2002') throw ApiError.conflict('A stock item with this SKU already exists'); throw e; });
    const wh = await defaultWarehouse(tx, companyId);
    if (opening > 0) {
      const receiptNo = await nextStoresNumber(tx, 'stockMovement', companyId, 'SR', 'receiptNo');
      await receiveStock(tx, { companyId, warehouseId: wh.id, lines: [{ itemId: item.id, quantity: opening, unitCost: unitCost || 0 }], actor: req.user, mode: 'OPENING', receiptNo });
    } else {
      await tx.stockBalance.create({ data: { companyId, warehouseId: wh.id, itemId: item.id, bin: req.body.location || null } });
    }
    return tx.inventoryItem.findUnique({ where: { id: item.id } });
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'InventoryItem', entityId: row.id, metadata: { module: 'WORKSHOP', category }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

export const adjustWorkshopCatalogItem = asyncHandler(async (req, res) => {
  const item = await prisma.inventoryItem.findUnique({ where: { id: req.params.id } });
  if (!item || !WORKSHOP_ITEM_CATEGORIES.includes(item.category)) throw ApiError.notFound('Workshop stock item not found');
  await guard(req, item.companyId);
  const quantity = Number(req.body.quantity);
  if (!Number.isInteger(quantity) || quantity < 0) throw ApiError.badRequest('quantity must be a non-negative whole number');
  const updated = await prisma.$transaction(async (tx) => {
    // Lock the item and measure the adjustment against the quantity on hand
    // now, not the one read before an issue or another adjustment landed.
    await tx.$executeRaw`SELECT id FROM "InventoryItem" WHERE id = ${item.id} FOR UPDATE`;
    const current = await tx.inventoryItem.findUnique({ where: { id: item.id }, select: { quantity: true } });
    if (!current) throw ApiError.notFound('Workshop stock item not found');
    const difference = quantity - current.quantity;
    // A quantity change is a Stores adjustment in the main store (valued, in the books).
    if (difference !== 0) {
      const wh = await defaultWarehouse(tx, item.companyId);
      await adjustStock(tx, { companyId: item.companyId, warehouseId: wh.id, itemId: item.id, delta: difference, unitCost: req.body.unitCost != null && req.body.unitCost !== '' ? Number(req.body.unitCost) : null, actor: req.user, reason: req.body.reason || 'Workshop stock adjustment', reference: 'WORKSHOP-STOCK' });
    }
    const row = await tx.inventoryItem.update({ where: { id: item.id }, data: {
      ...(req.body.name ? { name: String(req.body.name).trim() } : {}),
      ...(req.body.location !== undefined ? { location: req.body.location || null } : {}),
      ...(req.body.reorderLevel !== undefined ? { reorderLevel: Math.max(0, Number(req.body.reorderLevel || 0)) } : {}),
    } });
    return row;
  });
  res.json({ success: true, data: updated });
});

export const listWorkshopStockRequests = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const where = { ...scope };
  if (req.user.role === 'DRIVER') {
    const { driver } = await ownDriverForRequest(req);
    where.driverId = driver.id;
  } else if (req.query.driverId) where.driverId = req.query.driverId;
  if (req.query.status) where.status = req.query.status;
  const rows = await prisma.workshopStockRequest.findMany({
    where,
    include: { item: true },
    orderBy: { requestedAt: 'desc' },
    take: 500,
  });
  const driverIds = [...new Set(rows.map((r) => r.driverId))];
  const drivers = driverIds.length ? await prisma.driverProfile.findMany({ where: { id: { in: driverIds } }, select: { id: true, employeeId: true, externalName: true } }) : [];
  const employeeIds = drivers.map((d) => d.employeeId).filter(Boolean);
  const employees = employeeIds.length ? await prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, firstName: true, lastName: true, employeeNo: true } }) : [];
  const em = new Map(employees.map((e) => [e.id, e]));
  const dm = new Map(drivers.map((d) => [d.id, { ...d, employee: d.employeeId ? em.get(d.employeeId) : null }]));
  res.json({ success: true, data: rows.map((r) => ({ ...driverStockView(r, req.user), driver: dm.get(r.driverId) || null })) });
});

export const createWorkshopStockRequest = asyncHandler(async (req, res) => {
  const { employee, driver } = await ownDriverForRequest(req);
  if (!['AVAILABLE', 'ASSIGNED'].includes(driver.opStatus)) {
    const restriction = await prisma.driverStatusHistory.findFirst({ where: { driverId: driver.id, resolvedAt: null }, orderBy: { createdAt: 'desc' } }).catch(() => null);
    throw ApiError.badRequest(`Workshop requests are unavailable while your driver status is ${driver.opStatus}${restriction?.reason ? `: ${restriction.reason}` : ''}`);
  }
  const item = await prisma.inventoryItem.findFirst({ where: { id: req.body.itemId, companyId: driver.companyId, category: { in: WORKSHOP_ITEM_CATEGORIES } } });
  if (!item) throw ApiError.badRequest('Select an item published by Workshop');
  const quantityRequested = Number(req.body.quantityRequested || 1);
  if (!Number.isInteger(quantityRequested) || quantityRequested < 1) throw ApiError.badRequest('quantityRequested must be at least 1');
  if (!req.body.reason || String(req.body.reason).trim().length < 5) throw ApiError.badRequest('Please explain why the item is needed');
  const trip = req.body.tripId ? await prisma.trip.findFirst({ where: { id: req.body.tripId, driverId: driver.id, deletedAt: null }, select: { id: true, vehicleId: true } }) : null;
  const approvalProgress = await stockApproval(prisma, driver.companyId, 'JOB');
  const row = await prisma.workshopStockRequest.create({ data: {
    companyId: driver.companyId, itemId: item.id, driverId: driver.id, employeeId: employee.id,
    vehicleId: trip?.vehicleId || driver.assignedVehicleId || null, tripId: trip?.id || null,
    quantityRequested, reason: String(req.body.reason).trim(), requestedById: req.user.id,
    returnRequired: ['WORKSHOP_ASSET', 'TOOL'].includes(item.category),
    ...(approvalProgress && { approvalProgress }),
  }, include: { item: true } });
  if (approvalProgress) await tellDriverStockLevel(row);
  else await notifyWorkshopManagers(driver.companyId, { title: 'New driver Workshop request', message: `${employee.firstName || 'A driver'} requested ${quantityRequested} ${item.unit} of ${item.name}.`, link: '/workshop/assets' });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'WorkshopStockRequest', entityId: row.id, metadata: { itemId: item.id, quantityRequested }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: driverStockView(row, req.user) });
});

export const decideWorkshopStockRequest = asyncHandler(async (req, res) => {
  const existing = await prisma.workshopStockRequest.findUnique({ where: { id: req.params.id }, include: { item: true } });
  if (!existing) throw ApiError.notFound('Workshop request not found');
  await guard(req, existing.companyId);
  const action = String(req.body.action || '').toUpperCase();
  if (!['APPROVE', 'REJECT', 'FULFIL', 'RETURN'].includes(action)) throw ApiError.badRequest('action must be APPROVE, REJECT, FULFIL or RETURN');
  if (action === 'REJECT' && !req.body.note) throw ApiError.badRequest('A rejection reason is required');
  // Lock the request row and re-read it so two managers acting at once cannot
  // both decide, issue past the approved quantity or credit a return twice.
  const row = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "WorkshopStockRequest" WHERE id = ${existing.id} FOR UPDATE`;
    const current = await tx.workshopStockRequest.findUnique({ where: { id: existing.id }, include: { item: true } });
    if (!current) throw ApiError.notFound('Workshop request not found');
    if (action === 'REJECT') {
      if (current.status !== 'PENDING') throw ApiError.conflict('This request has already been decided');
      decideOperationalApproval(current.approvalProgress, req.user, current.requestedById, { reject: true });
      return tx.workshopStockRequest.update({ where: { id: current.id }, data: { status: 'REJECTED', workshopNote: req.body.note, reviewedById: req.user.id, reviewedAt: new Date() }, include: { item: true } });
    }
    if (action === 'APPROVE') {
      if (current.status !== 'PENDING') throw ApiError.conflict('This request has already been decided');
      const approval = decideOperationalApproval(current.approvalProgress, req.user, current.requestedById, { note: req.body.note });
      if (!approval.final) return tx.workshopStockRequest.update({ where: { id: current.id }, data: { approvalProgress: approval.progress }, include: { item: true } });
      const quantityApproved = Math.min(current.quantityRequested, Math.max(1, Number(req.body.quantityApproved || current.quantityRequested)));
      return tx.workshopStockRequest.update({ where: { id: current.id }, data: { status: 'APPROVED', quantityApproved, workshopNote: req.body.note || null, reviewedById: req.user.id, reviewedAt: new Date(), ...(approval.progress && { approvalProgress: approval.progress }) }, include: { item: true } });
    }
    if (action === 'RETURN') {
      if (!current.returnRequired || !['FULFILLED', 'PARTIALLY_FULFILLED'].includes(current.status)) throw ApiError.badRequest('This issued item is not awaiting return');
      const out = await tx.stockMovement.findFirst({ where: { reference: current.id, itemId: current.itemId, kind: 'ISSUE' }, orderBy: { createdAt: 'desc' } });
      await returnStock(tx, {
        companyId: current.companyId, warehouseId: out?.warehouseId || (await defaultWarehouse(tx, current.companyId)).id, itemId: current.itemId, quantity: current.quantityIssued,
        unitCost: out ? Number(out.unitCost) : null, postingKey: out?.postingKey || null, actor: req.user, reason: 'Workshop asset returned by driver', reference: current.id,
        vehicleId: current.vehicleId, tripId: current.tripId,
      });
      return tx.workshopStockRequest.update({ where: { id: current.id }, data: { status: 'RETURNED', returnedAt: new Date(), workshopNote: req.body.note || current.workshopNote }, include: { item: true } });
    }
    if (!['PENDING', 'APPROVED', 'PARTIALLY_FULFILLED'].includes(current.status)) throw ApiError.badRequest('This request cannot be fulfilled in its current status');
    if (current.approvalProgress && current.status === 'PENDING') throw ApiError.conflict('Complete the approval chain before issuing this request');
    const remainingApproved = Number(current.quantityApproved || current.quantityRequested) - current.quantityIssued;
    const issueQty = Math.min(remainingApproved, Math.max(1, Number(req.body.quantityIssued || remainingApproved)));
    if (issueQty < 1) throw ApiError.badRequest('No quantity remains to be issued');
    // Out of the main store at the average cost, charged to the driver's truck and trip.
    const wh = await defaultWarehouse(tx, current.companyId);
    await issueStock(tx, {
      companyId: current.companyId, warehouseId: wh.id, itemId: current.itemId, quantity: issueQty, actor: req.user,
      reason: `Issued to driver: ${current.reason}`, reference: current.id, vehicleId: current.vehicleId, tripId: current.tripId,
    });
    const totalIssued = current.quantityIssued + issueQty;
    const approved = Number(current.quantityApproved || current.quantityRequested);
    return tx.workshopStockRequest.update({ where: { id: current.id }, data: {
      quantityApproved: approved, quantityIssued: totalIssued,
      status: totalIssued >= approved ? 'FULFILLED' : 'PARTIALLY_FULFILLED',
      workshopNote: req.body.note || current.workshopNote, reviewedById: current.reviewedById || req.user.id,
      reviewedAt: current.reviewedAt || new Date(), fulfilledById: req.user.id, fulfilledAt: new Date(),
    }, include: { item: true } });
  });
  if (row.status === 'PENDING') {
    await tellDriverStockLevel(row);
    await logActivity({ userId: req.user.id, action: 'APPROVE_STEP', entity: 'WorkshopStockRequest', entityId: row.id });
    return res.json({ success: true, data: driverStockView(row, req.user) });
  }
  const driver = await prisma.driverProfile.findUnique({ where: { id: existing.driverId }, select: { employeeId: true } });
  const employee = driver?.employeeId ? await prisma.employee.findUnique({ where: { id: driver.employeeId }, select: { userId: true } }) : null;
  if (employee?.userId) {
    const { notify } = await import('../../services/notification.service.js');
    await notify({ userId: employee.userId, type: 'FLEET', title: `Workshop request ${row.status.toLowerCase().replace(/_/g, ' ')}`, message: `${row.item.name}: ${row.quantityIssued}/${row.quantityApproved || row.quantityRequested} issued.`, link: '/fleet/driver' });
  }
  await logActivity({ userId: req.user.id, action, entity: 'WorkshopStockRequest', entityId: row.id, metadata: { status: row.status }, ipAddress: req.ip });
  res.json({ success: true, data: driverStockView(row, req.user) });
});
