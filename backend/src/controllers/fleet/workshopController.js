import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { fleetScopeWhere, canAccessFleetCompany } from '../../utils/fleetAccess.js';
import { nextJobNumber, issuePart } from '../../services/fleet/workshop.service.js';
import { pushToTreasury } from '../../services/fleet/payables.service.js';
import { resolveDriverProfileId } from '../../services/fleet/dailyUpdate.service.js';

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
  const job = await prisma.workshopJob.create({ data: { companyId: issue.companyId, vehicleId: issue.vehicleId, issueId: issue.id, jobNumber, description: issue.title, status: 'REVIEWED', createdById: req.user.id } });
  await prisma.vehicleIssue.update({ where: { id: issue.id }, data: { status: 'CONVERTED_TO_JOB' } });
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

const JOB_FLOW = ['REPORTED', 'REVIEWED', 'ASSIGNED', 'DIAGNOSIS', 'AWAITING_APPROVAL', 'WAITING_FOR_PARTS', 'UNDER_REPAIR', 'TESTING', 'COMPLETED', 'RELEASED'];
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
  if (b.status) { if (!JOB_FLOW.includes(b.status)) throw ApiError.badRequest('Invalid status'); data.status = b.status; }
  if (b.approvalStatus) data.approvalStatus = b.approvalStatus;
  const updated = await prisma.workshopJob.update({ where: { id: job.id }, data });
  const impact = String(updated.operationalImpact || 'MONITOR').toUpperCase();
  const mustHold = ['TRIP_BLOCKER', 'GROUNDED'].includes(impact) || (updated.safetyCritical && !updated.testPassed);
  const existingHold = await prisma.operationalHold.findFirst({ where: { sourceModule: 'WORKSHOP', sourceId: updated.id, status: 'ACTIVE' } }).catch(() => null);
  if (mustHold && !existingHold) await prisma.operationalHold.create({ data: { companyId: updated.companyId, vehicleId: updated.vehicleId, sourceModule: 'WORKSHOP', sourceId: updated.id, holdType: 'WORKSHOP_HOLD', severity: updated.safetyCritical || impact === 'GROUNDED' ? 'CRITICAL' : 'WARNING', reason: `Workshop ${updated.jobNumber}: ${updated.diagnosis || updated.description || impact}`, blocksTrip: true, openedById: req.user.id } }).catch(() => {});
  if (!mustHold && existingHold) await prisma.operationalHold.update({ where: { id: existingHold.id }, data: { status: 'RELEASED', closedById: req.user.id, closedAt: new Date(), closureNote: 'Workshop impact reduced below trip-blocking level' } }).catch(() => {});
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

// Release a completed job back to service; optionally push supplier payment to Treasury.
export const releaseJob = asyncHandler(async (req, res) => {
  const job = await prisma.workshopJob.findUnique({ where: { id: req.params.id } });
  if (!job) throw ApiError.notFound('Job not found');
  await guard(req, job.companyId);
  if (job.sheqReleaseRequired && !job.sheqReleasedAt) throw ApiError.forbidden('SHEQ verification is required before this safety-critical vehicle can be released');
  const updated = await prisma.workshopJob.update({ where: { id: job.id }, data: { status: 'RELEASED', releasedById: req.user.id, releasedAt: new Date(), releaseNotes: req.body.releaseNotes || job.releaseNotes || null } });
  await prisma.operationalHold.updateMany({ where: { sourceModule: 'WORKSHOP', sourceId: job.id, status: 'ACTIVE' }, data: { status: 'RELEASED', closedById: req.user.id, closedAt: new Date(), closureNote: req.body.releaseNotes || 'Workshop job released' } }).catch(() => {});
  await prisma.vehicle.update({ where: { id: job.vehicleId }, data: { status: 'AVAILABLE' } }).catch(() => {});
  let payment = null;
  if (req.body.payVendor && job.vendorId && Number(job.totalCost) > 0 && job.approvalStatus === 'APPROVED' && !job.paymentRequestId) {
    payment = await pushToTreasury({ model: 'workshopJob', record: job, sourceRecordType: 'WorkshopJob', description: `Workshop repair ${job.jobNumber}`, amount: job.totalCost, currency: job.currency }, req.user);
  }
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'WorkshopJob', entityId: job.id, metadata: { released: true, payment: payment?.paymentRequestId }, ipAddress: req.ip });
  res.json({ success: true, data: { job: updated, payment } });
});

// ── Workshop stock catalogue & driver requests (Fleet V7) ───────────────────
const WORKSHOP_ITEM_CATEGORIES = ['SPARE_PART', 'WORKSHOP_ASSET', 'WORKSHOP_CONSUMABLE', 'SAFETY_ITEM', 'TOOL', 'TYRE', 'OTHER_WORKSHOP'];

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
      role: { in: ['DEPARTMENT_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'] },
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
  const row = await prisma.inventoryItem.create({ data: {
    companyId, allCompanies: false, sku: String(req.body.sku).trim(), name: String(req.body.name).trim(), category,
    unit: req.body.unit || 'pcs', quantity: Math.max(0, Number(req.body.quantity || 0)),
    reorderLevel: Math.max(0, Number(req.body.reorderLevel || 5)), unitCost: req.body.unitCost != null ? Number(req.body.unitCost) : null,
    location: req.body.location || null,
  } }).catch((e) => { if (e.code === 'P2002') throw ApiError.conflict('A stock item with this SKU already exists'); throw e; });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'InventoryItem', entityId: row.id, metadata: { module: 'WORKSHOP', category }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

export const adjustWorkshopCatalogItem = asyncHandler(async (req, res) => {
  const item = await prisma.inventoryItem.findUnique({ where: { id: req.params.id } });
  if (!item || !WORKSHOP_ITEM_CATEGORIES.includes(item.category)) throw ApiError.notFound('Workshop stock item not found');
  await guard(req, item.companyId);
  const quantity = Number(req.body.quantity);
  if (!Number.isInteger(quantity) || quantity < 0) throw ApiError.badRequest('quantity must be a non-negative whole number');
  const difference = quantity - item.quantity;
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.inventoryItem.update({ where: { id: item.id }, data: {
      quantity,
      ...(req.body.name ? { name: String(req.body.name).trim() } : {}),
      ...(req.body.location !== undefined ? { location: req.body.location || null } : {}),
      ...(req.body.reorderLevel !== undefined ? { reorderLevel: Math.max(0, Number(req.body.reorderLevel || 0)) } : {}),
      ...(req.body.unitCost !== undefined ? { unitCost: req.body.unitCost === '' ? null : Number(req.body.unitCost) } : {}),
    } });
    if (difference !== 0) await tx.stockMovement.create({ data: { itemId: item.id, type: 'ADJUSTMENT', quantity: Math.abs(difference), reason: req.body.reason || 'Workshop stock adjustment', reference: 'WORKSHOP-STOCK', performedBy: req.user.id } });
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
  res.json({ success: true, data: rows.map((r) => ({ ...r, driver: dm.get(r.driverId) || null })) });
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
  const row = await prisma.workshopStockRequest.create({ data: {
    companyId: driver.companyId, itemId: item.id, driverId: driver.id, employeeId: employee.id,
    vehicleId: trip?.vehicleId || driver.assignedVehicleId || null, tripId: trip?.id || null,
    quantityRequested, reason: String(req.body.reason).trim(), requestedById: req.user.id,
    returnRequired: ['WORKSHOP_ASSET', 'TOOL'].includes(item.category),
  }, include: { item: true } });
  await notifyWorkshopManagers(driver.companyId, { title: 'New driver Workshop request', message: `${employee.firstName || 'A driver'} requested ${quantityRequested} ${item.unit} of ${item.name}.`, link: '/workshop/assets' });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'WorkshopStockRequest', entityId: row.id, metadata: { itemId: item.id, quantityRequested }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

export const decideWorkshopStockRequest = asyncHandler(async (req, res) => {
  const existing = await prisma.workshopStockRequest.findUnique({ where: { id: req.params.id }, include: { item: true } });
  if (!existing) throw ApiError.notFound('Workshop request not found');
  await guard(req, existing.companyId);
  const action = String(req.body.action || '').toUpperCase();
  if (!['APPROVE', 'REJECT', 'FULFIL', 'RETURN'].includes(action)) throw ApiError.badRequest('action must be APPROVE, REJECT, FULFIL or RETURN');
  let row;
  if (action === 'REJECT') {
    if (!req.body.note) throw ApiError.badRequest('A rejection reason is required');
    row = await prisma.workshopStockRequest.update({ where: { id: existing.id }, data: { status: 'REJECTED', workshopNote: req.body.note, reviewedById: req.user.id, reviewedAt: new Date() }, include: { item: true } });
  } else if (action === 'APPROVE') {
    const quantityApproved = Math.min(existing.quantityRequested, Math.max(1, Number(req.body.quantityApproved || existing.quantityRequested)));
    row = await prisma.workshopStockRequest.update({ where: { id: existing.id }, data: { status: 'APPROVED', quantityApproved, workshopNote: req.body.note || null, reviewedById: req.user.id, reviewedAt: new Date() }, include: { item: true } });
  } else if (action === 'RETURN') {
    if (!existing.returnRequired || !['FULFILLED', 'PARTIALLY_FULFILLED'].includes(existing.status)) throw ApiError.badRequest('This issued item is not awaiting return');
    row = await prisma.$transaction(async (tx) => {
      await tx.inventoryItem.update({ where: { id: existing.itemId }, data: { quantity: { increment: existing.quantityIssued } } });
      await tx.stockMovement.create({ data: { itemId: existing.itemId, type: 'IN', quantity: existing.quantityIssued, reason: 'Workshop asset returned by driver', reference: existing.id, performedBy: req.user.id } });
      return tx.workshopStockRequest.update({ where: { id: existing.id }, data: { status: 'RETURNED', returnedAt: new Date(), workshopNote: req.body.note || existing.workshopNote }, include: { item: true } });
    });
  } else {
    if (!['PENDING', 'APPROVED', 'PARTIALLY_FULFILLED'].includes(existing.status)) throw ApiError.badRequest('This request cannot be fulfilled in its current status');
    const remainingApproved = Number(existing.quantityApproved || existing.quantityRequested) - existing.quantityIssued;
    const issueQty = Math.min(remainingApproved, Math.max(1, Number(req.body.quantityIssued || remainingApproved)));
    if (issueQty < 1) throw ApiError.badRequest('No quantity remains to be issued');
    if (existing.item.quantity < issueQty) throw ApiError.conflict(`Insufficient stock. ${existing.item.quantity} ${existing.item.unit} available.`);
    row = await prisma.$transaction(async (tx) => {
      await tx.inventoryItem.update({ where: { id: existing.itemId }, data: { quantity: { decrement: issueQty } } });
      await tx.stockMovement.create({ data: { itemId: existing.itemId, type: 'OUT', quantity: issueQty, reason: `Issued to driver: ${existing.reason}`, reference: existing.id, performedBy: req.user.id } });
      const totalIssued = existing.quantityIssued + issueQty;
      const approved = Number(existing.quantityApproved || existing.quantityRequested);
      return tx.workshopStockRequest.update({ where: { id: existing.id }, data: {
        quantityApproved: approved, quantityIssued: totalIssued,
        status: totalIssued >= approved ? 'FULFILLED' : 'PARTIALLY_FULFILLED',
        workshopNote: req.body.note || existing.workshopNote, reviewedById: existing.reviewedById || req.user.id,
        reviewedAt: existing.reviewedAt || new Date(), fulfilledById: req.user.id, fulfilledAt: new Date(),
      }, include: { item: true } });
    });
  }
  const driver = await prisma.driverProfile.findUnique({ where: { id: existing.driverId }, select: { employeeId: true } });
  const employee = driver?.employeeId ? await prisma.employee.findUnique({ where: { id: driver.employeeId }, select: { userId: true } }) : null;
  if (employee?.userId) {
    const { notify } = await import('../../services/notification.service.js');
    await notify({ userId: employee.userId, type: 'FLEET', title: `Workshop request ${row.status.toLowerCase().replace(/_/g, ' ')}`, message: `${row.item.name}: ${row.quantityIssued}/${row.quantityApproved || row.quantityRequested} issued.`, link: '/fleet/driver' });
  }
  await logActivity({ userId: req.user.id, action, entity: 'WorkshopStockRequest', entityId: row.id, metadata: { status: row.status }, ipAddress: req.ip });
  res.json({ success: true, data: row });
});
