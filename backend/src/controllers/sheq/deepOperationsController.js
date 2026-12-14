import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { accessibleCompanyIds, canAccessCompany, resolveWriteCompanyId } from '../../utils/companyScope.js';
import { logActivity } from '../../utils/activity.js';
import { notify } from '../../services/notification.service.js';
import { eventWhen } from '../../services/sheq/sheqEventNotice.service.js';
import { nextSheqNumber } from '../../services/sheq/report.service.js';
import { assertCompanyUser, assertCompanyRecord, assertSiteDepartment, validateFleetLinks } from '../../services/sheq/referenceValidation.service.js';

const OPEN_ENV = ['REPORTED', 'CONTAINED', 'CLEANUP_IN_PROGRESS', 'REMEDIATION_REQUIRED', 'AWAITING_VERIFICATION'];
const OPEN_QUALITY = ['OPEN', 'CONTAINED', 'INVESTIGATING', 'ACTION_REQUIRED', 'AWAITING_VERIFICATION'];
const OPEN_CAPA = ['PROPOSED', 'APPROVED', 'ASSIGNED', 'IN_PROGRESS', 'AWAITING_EVIDENCE', 'PENDING_VERIFICATION', 'OVERDUE'];

async function readScope(user) {
  const ids = await accessibleCompanyIds(user);
  return ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
}
async function writeCompany(req) {
  return resolveWriteCompanyId(req.user, { bodyCompanyId: req.body.companyId, actingCompanyId: req.actingCompanyId, required: true });
}
async function guard(user, companyId) {
  if (!(await canAccessCompany(user, companyId))) throw ApiError.forbidden('No access to this company');
}
const dt = (v) => v ? new Date(v) : null;
const dec = (v) => v === '' || v == null ? null : Number(v);

// ── Environment: spills, leaks, environmental events ────────────────────────
export const listEnvironmentalEvents = asyncHandler(async (req, res) => {
  const where = await readScope(req.user);
  if (req.query.status) where.status = req.query.status;
  if (req.query.type) where.type = req.query.type;
  const rows = await prisma.sheqEnvironmentalEvent.findMany({ where, orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }], take: 500 });
  res.json({ success: true, data: rows });
});

export const createEnvironmentalEvent = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req);
  if (!req.body.type) throw ApiError.badRequest('type is required');
  const links = await validateFleetLinks(companyId, { tripId: req.body.relatedTripId, vehicleId: req.body.relatedVehicleId, driverId: req.body.relatedDriverId });
  await assertCompanyRecord(prisma.serviceReport, req.body.reportId, companyId, 'Linked report');
  await assertCompanyUser(req.body.responsibleUserId, companyId, 'Responsible person');
  const row = await prisma.sheqEnvironmentalEvent.create({ data: {
    eventNumber: await nextSheqNumber('ENV'), companyId,
    type: req.body.type, status: req.body.status || 'REPORTED', severity: req.body.severity || 'MODERATE', reportId: req.body.reportId || null,
    relatedTripId: links.tripId, relatedVehicleId: links.vehicleId, relatedDriverId: links.driverId,
    location: req.body.location || null, gpsLat: dec(req.body.gpsLat), gpsLng: dec(req.body.gpsLng), occurredAt: dt(req.body.occurredAt),
    substance: req.body.substance || null, estimatedQuantity: dec(req.body.estimatedQuantity), quantityUnit: req.body.quantityUnit || null,
    immediateContainment: req.body.immediateContainment || null, cleanupAction: req.body.cleanupAction || null, disposalMethod: req.body.disposalMethod || null,
    environmentalImpact: req.body.environmentalImpact || null, externalAgency: req.body.externalAgency || null, externalReference: req.body.externalReference || null,
    responsibleUserId: req.body.responsibleUserId || null, evidenceKey: req.body.evidenceKey || null, createdById: req.user.id,
  } });
  await logActivity({ userId: req.user.id, action: 'SHEQ_ENV_CREATE', entity: 'SheqEnvironmentalEvent', entityId: row.id, metadata: { type: row.type, severity: row.severity }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

export const updateEnvironmentalEvent = asyncHandler(async (req, res) => {
  const row = await prisma.sheqEnvironmentalEvent.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Environmental event not found');
  await guard(req.user, row.companyId);
  const data = {};
  for (const k of ['status','severity','location','substance','quantityUnit','immediateContainment','cleanupAction','disposalMethod','environmentalImpact','externalAgency','externalReference','responsibleUserId','correctiveActionId','evidenceKey']) if (k in req.body) data[k] = req.body[k] || null;
  if ('responsibleUserId' in req.body) await assertCompanyUser(req.body.responsibleUserId, row.companyId, 'Responsible person');
  if ('correctiveActionId' in req.body) await assertCompanyRecord(prisma.correctiveAction, req.body.correctiveActionId, row.companyId, 'Corrective action');
  if ('estimatedQuantity' in req.body) data.estimatedQuantity = dec(req.body.estimatedQuantity);
  if ('occurredAt' in req.body) data.occurredAt = dt(req.body.occurredAt);
  if (req.body.status === 'CLOSED') { data.verifiedById = req.user.id; data.verifiedAt = new Date(); }
  const updated = await prisma.sheqEnvironmentalEvent.update({ where: { id: row.id }, data });
  await logActivity({ userId: req.user.id, action: 'SHEQ_ENV_UPDATE', entity: 'SheqEnvironmentalEvent', entityId: row.id, metadata: { status: updated.status }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// ── Waste register and disposal chain ──────────────────────────────────────
export const listWasteMovements = asyncHandler(async (req, res) => {
  const where = await readScope(req.user);
  if (req.query.wasteType) where.wasteType = req.query.wasteType;
  const rows = await prisma.sheqWasteMovement.findMany({ where, orderBy: { createdAt: 'desc' }, take: 1000 });
  res.json({ success: true, data: rows });
});

export const createWasteMovement = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req);
  if (!req.body.wasteType || !(Number(req.body.quantity) > 0)) throw ApiError.badRequest('wasteType and quantity are required');
  await assertCompanyUser(req.body.authorizedById || req.user.id, companyId, 'Authorizing user');
  const row = await prisma.sheqWasteMovement.create({ data: {
    movementNumber: await nextSheqNumber('WST'), companyId, wasteType: req.body.wasteType,
    description: req.body.description || null, quantity: Number(req.body.quantity), unit: req.body.unit || 'kg', sourceLocation: req.body.sourceLocation || null,
    storageLocation: req.body.storageLocation || null, disposalMethod: req.body.disposalMethod || null, transporter: req.body.transporter || null,
    receiver: req.body.receiver || null, manifestRef: req.body.manifestRef || null, disposalDate: dt(req.body.disposalDate), certificateKey: req.body.certificateKey || null,
    authorizedById: req.body.authorizedById || req.user.id, createdById: req.user.id,
  } });
  await logActivity({ userId: req.user.id, action: 'SHEQ_WASTE_CREATE', entity: 'SheqWasteMovement', entityId: row.id, metadata: { type: row.wasteType, qty: String(row.quantity) }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

// ── Quality NCR / complaint / service-failure control ───────────────────────
export const listQualityNcrs = asyncHandler(async (req, res) => {
  const where = await readScope(req.user);
  if (req.query.status) where.status = req.query.status;
  if (req.query.type) where.type = req.query.type;
  const rows = await prisma.sheqQualityNcr.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500 });
  res.json({ success: true, data: rows });
});

// A SHEQ record that needs a repair on a truck opens a workshop request (phase 4).
// The record is saved either way; a failure here comes back as workshopError.
async function toWorkshop(kind, id, body, user) {
  if (!body?.sendToWorkshop) return {};
  try {
    const { sheqWorkshopRequest } = await import('../../services/workshop/integrations.service.js');
    const out = await sheqWorkshopRequest(kind, id, { vehicleId: body.vehicleId || null, operationalImpact: body.operationalImpact || undefined }, user);
    return { workshopJob: { id: out.job.id, jobNumber: out.job.jobNumber, status: out.job.status, created: out.created } };
  } catch (err) { return { workshopError: err.message }; }
}

export const createQualityNcr = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req);
  if (!String(req.body.nonconformity || '').trim()) throw ApiError.badRequest('nonconformity is required');
  const links = await validateFleetLinks(companyId, { tripId: req.body.relatedTripId, vehicleId: req.body.relatedVehicleId, driverId: req.body.relatedDriverId });
  await assertCompanyRecord(prisma.serviceReport, req.body.reportId, companyId, 'Linked report');
  await assertCompanyRecord(prisma.correctiveAction, req.body.correctiveActionId, companyId, 'Corrective action');
  await assertCompanyUser(req.body.assignedToId, companyId, 'Assignee');
  const row = await prisma.sheqQualityNcr.create({ data: {
    ncrNumber: await nextSheqNumber('NCR'), companyId, type: req.body.type || 'NON_CONFORMITY', status: 'OPEN', severity: req.body.severity || 'MODERATE',
    reportId: req.body.reportId || null, relatedTripId: links.tripId, relatedVehicleId: links.vehicleId, relatedDriverId: links.driverId,
    clientName: req.body.clientName || null, source: req.body.source || null, nonconformity: req.body.nonconformity.trim(), requirementExpected: req.body.requirementExpected || null,
    immediateContainment: req.body.immediateContainment || null, disposition: req.body.disposition || null, estimatedCost: dec(req.body.estimatedCost), assignedToId: req.body.assignedToId || null,
    dueDate: dt(req.body.dueDate), correctiveActionId: req.body.correctiveActionId || null, createdById: req.user.id,
  } });
  if (row.assignedToId) await notify({ userId: row.assignedToId, type: 'SHEQ', title: `Quality NCR ${row.ncrNumber}`, message: 'A quality non-conformity has been assigned to you.', link: '/sheq/quality' }).catch(() => {});
  await logActivity({ userId: req.user.id, action: 'SHEQ_QUALITY_CREATE', entity: 'SheqQualityNcr', entityId: row.id, metadata: { type: row.type }, ipAddress: req.ip });
  const workshop = await toWorkshop('NCR', row.id, req.body, req.user);
  res.status(201).json({ success: true, data: { ...row, ...workshop } });
});

export const updateQualityNcr = asyncHandler(async (req, res) => {
  const row = await prisma.sheqQualityNcr.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Quality NCR not found');
  await guard(req.user, row.companyId);
  const data = {};
  for (const k of ['status','severity','clientName','source','nonconformity','requirementExpected','immediateContainment','disposition','assignedToId','correctiveActionId']) if (k in req.body) data[k] = req.body[k] || null;
  if ('assignedToId' in req.body) await assertCompanyUser(req.body.assignedToId, row.companyId, 'Assignee');
  if ('correctiveActionId' in req.body) await assertCompanyRecord(prisma.correctiveAction, req.body.correctiveActionId, row.companyId, 'Corrective action');
  if ('estimatedCost' in req.body) data.estimatedCost = dec(req.body.estimatedCost);
  if ('dueDate' in req.body) data.dueDate = dt(req.body.dueDate);
  if (req.body.status === 'CLOSED') { data.verifiedById = req.user.id; data.verifiedAt = new Date(); }
  const updated = await prisma.sheqQualityNcr.update({ where: { id: row.id }, data });
  await logActivity({ userId: req.user.id, action: 'SHEQ_QUALITY_UPDATE', entity: 'SheqQualityNcr', entityId: row.id, metadata: { status: updated.status }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// ── PPE store: stock + controlled issue ────────────────────────────────────
/**
 * PPE stock as SHEQ sees it: one balance, the one Stores keeps (items of category PPE,
 * on hand and free in each store), so SHEQ and Stores never disagree. Issuing goes
 * through a Stores PPE requisition, which records the issue in the SHEQ register.
 * Stock still held in the old SHEQ-only list is shown apart, labelled, until used up.
 */
export async function ppeStockRows(where, { includeInactive = false } = {}) {
  const companyIds = where.companyId?.in || null;
  const items = await prisma.inventoryItem.findMany({
    where: { category: 'PPE', ...(companyIds ? { OR: [{ companyId: { in: companyIds } }, { allCompanies: true }, { companyId: null }] } : {}) },
    select: { id: true, sku: true, name: true, unit: true, reorderLevel: true, companyId: true },
    orderBy: { name: 'asc' }, take: 1000,
  });
  const balances = items.length ? await prisma.stockBalance.findMany({
    where: { itemId: { in: items.map((i) => i.id) }, ...(companyIds ? { companyId: { in: companyIds } } : {}) },
    select: { itemId: true, companyId: true, quantity: true, reserved: true, minLevel: true, warehouse: { select: { id: true, name: true } } },
  }) : [];
  const stores = items.map((i) => {
    const mine = balances.filter((b) => b.itemId === i.id);
    const onHand = mine.reduce((t, b) => t + Number(b.quantity), 0);
    const reserved = mine.reduce((t, b) => t + Number(b.reserved || 0), 0);
    const free = Math.max(0, Math.round((onHand - reserved) * 1000) / 1000);
    const reorderLevel = mine.length ? mine.reduce((t, b) => t + Number(b.minLevel ?? i.reorderLevel ?? 0), 0) : Number(i.reorderLevel || 0);
    return {
      id: `stores:${i.id}`, source: 'STORES', itemId: i.id, itemCode: i.sku, itemName: i.name, unitOfIssue: i.unit, companyId: mine[0]?.companyId || i.companyId,
      quantityOnHand: free, onHand, reserved, reorderLevel, lowStock: free <= reorderLevel, isActive: true,
      warehouses: mine.filter((b) => Number(b.quantity) > 0).map((b) => ({ id: b.warehouse.id, name: b.warehouse.name, onHand: Number(b.quantity), free: Math.max(0, Number(b.quantity) - Number(b.reserved || 0)) })),
    };
  });
  const legacyWhere = { ...where, ...(includeInactive ? {} : { isActive: true }), quantityOnHand: { gt: 0 } };
  const legacy = await prisma.sheqPpeStockItem.findMany({ where: legacyWhere, orderBy: [{ ppeType: 'asc' }, { itemName: 'asc' }], take: 1000 }).catch(() => []);
  return [...stores, ...legacy.map((r) => ({ ...r, source: 'SHEQ', heldOutsideStores: true, lowStock: r.quantityOnHand <= r.reorderLevel }))];
}

export const listPpeStock = asyncHandler(async (req, res) => {
  const where = await readScope(req.user);
  res.json({ success: true, data: await ppeStockRows(where, { includeInactive: req.query.active === '0' }) });
});

export const listPpeIssues = asyncHandler(async (req, res) => {
  const where = await readScope(req.user);
  const rows = await prisma.ppeIssue.findMany({ where, orderBy: { issuedAt: 'desc' }, take: 500 });
  const employeeIds = [...new Set(rows.map((r) => r.employeeId).filter(Boolean))];
  const drivers = rows.some((r) => r.driverId) ? await prisma.driverProfile.findMany({ where: { id: { in: rows.map((r) => r.driverId).filter(Boolean) } }, select: { id: true, employeeId: true, externalName: true } }) : [];
  const linkedEmployeeIds = [...new Set([...employeeIds, ...drivers.map((d) => d.employeeId).filter(Boolean)])];
  const employees = linkedEmployeeIds.length ? await prisma.employee.findMany({ where: { id: { in: linkedEmployeeIds } }, select: { id: true, firstName: true, middleName: true, lastName: true, employeeNo: true } }) : [];
  const byEmployee = new Map(employees.map((e) => [e.id, { name: [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' '), employeeNo: e.employeeNo }]));
  const byDriver = new Map(drivers.map((d) => [d.id, d]));
  res.json({ success: true, data: rows.map((r) => {
    const driver = byDriver.get(r.driverId);
    const employee = byEmployee.get(r.employeeId || driver?.employeeId);
    return { ...r, personName: r.employeeId ? employee?.name : driver?.externalName || employee?.name || 'Driver', employeeNo: employee?.employeeNo || null };
  }) });
});

export const createPpeStock = asyncHandler(async (req, res) => {
  // One PPE balance: new PPE stock is received into Stores (Stores → Goods Received, or a stock receipt).
  throw ApiError.conflict('PPE stock is kept in Stores so there is one balance: receive it in Stores & Procurement (a purchase, or a stock receipt of a PPE item), then issue it from here or from Stores.');
  const companyId = await writeCompany(req);
  if (!req.body.ppeType || !req.body.itemName) throw ApiError.badRequest('ppeType and itemName are required');
  const itemCode = String(req.body.itemCode || await nextSheqNumber('PPE')).trim().toUpperCase();
  const row = await prisma.sheqPpeStockItem.create({ data: {
    itemCode, companyId, ppeType: req.body.ppeType, itemName: req.body.itemName, sizeCode: req.body.sizeCode || null, unitOfIssue: req.body.unitOfIssue || 'piece',
    quantityOnHand: Math.max(0, Number(req.body.quantityOnHand) || 0), reorderLevel: Math.max(0, Number(req.body.reorderLevel) || 0), expiryDate: dt(req.body.expiryDate),
    batchRef: req.body.batchRef || null, storageLocation: req.body.storageLocation || null, costPerUnit: dec(req.body.costPerUnit), createdById: req.user.id,
  } });
  res.status(201).json({ success: true, data: row });
});

export const issuePpeStock = asyncHandler(async (req, res) => {
  const qty = Math.max(1, Number(req.body.quantity) || 1);
  const stock = await prisma.sheqPpeStockItem.findUnique({ where: { id: req.params.id } });
  if (!stock) throw ApiError.notFound('PPE stock item not found');
  await guard(req.user, stock.companyId);
  if (!!req.body.employeeId === !!req.body.driverId) throw ApiError.badRequest('Provide exactly one employeeId or driverId');
  await assertCompanyRecord(prisma.employee, req.body.employeeId, stock.companyId, 'Employee');
  await assertCompanyRecord(prisma.driverProfile, req.body.driverId, stock.companyId, 'Driver');
  const result = await prisma.$transaction(async (tx) => {
    // Take the stock only if it is still there, in one statement: two issues
    // racing for the last items can't both pass a stale check.
    const taken = await tx.sheqPpeStockItem.updateMany({ where: { id: stock.id, isActive: true, quantityOnHand: { gte: qty } }, data: { quantityOnHand: { decrement: qty } } });
    if (taken.count !== 1) {
      const fresh = await tx.sheqPpeStockItem.findUnique({ where: { id: stock.id } });
      throw ApiError.conflict(`Insufficient ${fresh?.itemName || 'PPE'} stock. Available: ${fresh?.quantityOnHand || 0}`);
    }
    const updatedStock = await tx.sheqPpeStockItem.findUnique({ where: { id: stock.id } });
    const issue = await tx.ppeIssue.create({ data: {
      companyId: stock.companyId, employeeId: req.body.employeeId || null, driverId: req.body.driverId || null, ppeType: stock.ppeType, quantity: qty,
      size: req.body.size || stock.sizeCode || null, condition: 'NEW', replacementDue: dt(req.body.replacementDue), expiryDate: stock.expiryDate,
      issuedById: req.user.id, stockItemId: stock.id, issuedFor: req.body.issuedFor || null,
    } });
    return { stock: updatedStock, issue };
  });
  await logActivity({ userId: req.user.id, action: 'SHEQ_PPE_ISSUE', entity: 'PpeIssue', entityId: result.issue.id, metadata: { stockItemId: stock.id, qty }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: result });
});

// ── Training catalogue + competency matrix ─────────────────────────────────
export const listTrainingCourses = asyncHandler(async (req, res) => {
  const ids = await accessibleCompanyIds(req.user);
  const where = ids === 'ALL' ? { isActive: true } : { isActive: true, OR: [{ companyId: null }, { companyId: { in: ids.length ? ids : ['__none__'] } }] };
  const rows = await prisma.sheqTrainingCourse.findMany({ where, orderBy: { name: 'asc' }, take: 500 });
  res.json({ success: true, data: rows });
});

export const createTrainingCourse = asyncHandler(async (req, res) => {
  const companyId = req.body.global ? null : await writeCompany(req);
  if (!req.body.name) throw ApiError.badRequest('name is required');
  const courseCode = String(req.body.courseCode || await nextSheqNumber('TRN')).trim().toUpperCase();
  const row = await prisma.sheqTrainingCourse.create({ data: {
    courseCode, companyId, name: req.body.name, category: req.body.category || null, description: req.body.description || null,
    validityMonths: req.body.validityMonths ? Math.max(1, Number(req.body.validityMonths)) : null, mandatoryForDrivers: !!req.body.mandatoryForDrivers,
    mandatoryRoles: Array.isArray(req.body.mandatoryRoles) ? req.body.mandatoryRoles : null, provider: req.body.provider || null, passMark: dec(req.body.passMark), createdById: req.user.id,
  } });
  res.status(201).json({ success: true, data: row });
});

export const assignTrainingCourse = asyncHandler(async (req, res) => {
  const course = await prisma.sheqTrainingCourse.findUnique({ where: { id: req.params.id } });
  if (!course) throw ApiError.notFound('Training course not found');
  const companyId = await writeCompany(req);
  if (course.companyId && course.companyId !== companyId) throw ApiError.forbidden('Course belongs to another company');
  const employeeIds = [...new Set(req.body.employeeIds || (req.body.employeeId ? [req.body.employeeId] : []))];
  const driverIds = [...new Set(req.body.driverIds || (req.body.driverId ? [req.body.driverId] : []))];
  const trainerUserIds = [...new Set(req.body.trainerUserIds || [])];
  if (!employeeIds.length && !driverIds.length) throw ApiError.badRequest('Choose at least one employee or driver');
  for (const id of employeeIds) await assertCompanyRecord(prisma.employee, id, companyId, 'Employee');
  for (const id of driverIds) await assertCompanyRecord(prisma.driverProfile, id, companyId, 'Driver');
  for (const id of trainerUserIds) await assertCompanyUser(id, companyId, 'Trainer');
  const completedAt = dt(req.body.completedAt);
  const expiry = req.body.expiryDate ? dt(req.body.expiryDate) : (completedAt && course.validityMonths ? new Date(new Date(completedAt).setMonth(new Date(completedAt).getMonth() + course.validityMonths)) : null);
  const score = dec(req.body.score);
  const pass = score == null || course.passMark == null || score >= Number(course.passMark);
  const assignments = [...employeeIds.map((employeeId) => ({ employeeId, driverId: null })), ...driverIds.map((driverId) => ({ employeeId: null, driverId }))];
  const rows = await prisma.$transaction(assignments.map(({ employeeId, driverId }) => prisma.sheqTrainingRequirement.create({ data: {
    companyId, employeeId, driverId, courseId: course.id, trainingName: course.name,
    competencyLevel: req.body.competencyLevel || null, trainerName: req.body.trainerName || course.provider || null, trainerUserIds, score, required: req.body.required !== false, completedAt, expiryDate: expiry, dueAt: dt(req.body.dueAt) || dt(req.body.sessionAt),
    sessionAt: dt(req.body.sessionAt), sessionLocation: req.body.sessionLocation || null,
    status: completedAt && pass ? 'COMPLETED' : 'PENDING', evidenceKey: req.body.evidenceKey || null,
    verifiedById: completedAt && pass ? req.user.id : null, verifiedAt: completedAt && pass ? new Date() : null, createdById: req.user.id,
  } })));
  const session = { sessionAt: dt(req.body.sessionAt), dueAt: dt(req.body.dueAt) || dt(req.body.sessionAt), sessionLocation: req.body.sessionLocation || null };
  await notifyTrainingAssignees({ companyId, employeeIds, driverIds, trainingName: course.name, actorName: req.user.firstName || 'SHEQ team', ...session });
  await notifyTrainingTrainers({ trainerUserIds, trainingName: course.name, ...session });
  res.status(201).json({ success: true, data: rows });
});

export const createTrainingAssignments = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req);
  if (!String(req.body.trainingName || '').trim()) throw ApiError.badRequest('trainingName is required');
  const employeeIds = [...new Set(req.body.employeeIds || [])];
  const driverIds = [...new Set(req.body.driverIds || [])];
  const trainerUserIds = [...new Set(req.body.trainerUserIds || [])];
  if (!employeeIds.length && !driverIds.length) throw ApiError.badRequest('Choose at least one employee or driver');
  for (const id of employeeIds) await assertCompanyRecord(prisma.employee, id, companyId, 'Employee');
  for (const id of driverIds) await assertCompanyRecord(prisma.driverProfile, id, companyId, 'Driver');
  for (const id of trainerUserIds) await assertCompanyUser(id, companyId, 'Trainer');
  const trainingName = String(req.body.trainingName).trim();
  const rows = await prisma.$transaction([
    ...employeeIds.map((employeeId) => prisma.sheqTrainingRequirement.create({ data: { companyId, employeeId, driverId: null, trainingName, trainerName: req.body.trainerName || null, trainerUserIds, evidenceKey: req.body.evidenceKey || null, required: req.body.required !== false, completedAt: dt(req.body.completedAt), expiryDate: dt(req.body.expiryDate), sessionAt: dt(req.body.sessionAt), dueAt: dt(req.body.dueAt) || dt(req.body.sessionAt), sessionLocation: req.body.sessionLocation || null, status: req.body.status || 'PENDING', createdById: req.user.id } })),
    ...driverIds.map((driverId) => prisma.sheqTrainingRequirement.create({ data: { companyId, employeeId: null, driverId, trainingName, trainerName: req.body.trainerName || null, trainerUserIds, evidenceKey: req.body.evidenceKey || null, required: req.body.required !== false, completedAt: dt(req.body.completedAt), expiryDate: dt(req.body.expiryDate), sessionAt: dt(req.body.sessionAt), dueAt: dt(req.body.dueAt) || dt(req.body.sessionAt), sessionLocation: req.body.sessionLocation || null, status: req.body.status || 'PENDING', createdById: req.user.id } })),
  ]);
  await logActivity({ userId: req.user.id, action: 'SHEQ_TRAINING_BULK_ASSIGN', entity: 'SheqTrainingRequirement', entityId: rows[0]?.id, metadata: { trainingName, count: rows.length }, ipAddress: req.ip });
  const session = { sessionAt: dt(req.body.sessionAt), dueAt: dt(req.body.dueAt) || dt(req.body.sessionAt), sessionLocation: req.body.sessionLocation || null };
  await notifyTrainingAssignees({ companyId, employeeIds, driverIds, trainingName, actorName: req.user.firstName || 'SHEQ team', ...session });
  await notifyTrainingTrainers({ trainerUserIds, trainingName, ...session });
  res.status(201).json({ success: true, data: rows });
});

// " on Tue 22 Oct, 09:00 at Main yard" when a session is scheduled.
const sessionText = (sessionAt, sessionLocation) => (sessionAt ? ` on ${eventWhen(sessionAt)}${sessionLocation ? ` at ${sessionLocation}` : ''}` : '');

async function notifyTrainingAssignees({ companyId, employeeIds, driverIds, trainingName, actorName, sessionAt = null, dueAt = null, sessionLocation = null }) {
  const driverRows = driverIds.length ? await prisma.driverProfile.findMany({ where: { id: { in: driverIds }, companyId }, select: { employeeId: true } }) : [];
  const targetEmployeeIds = [...new Set([...employeeIds, ...driverRows.map((d) => d.employeeId).filter(Boolean)])];
  const employees = targetEmployeeIds.length ? await prisma.employee.findMany({ where: { id: { in: targetEmployeeIds }, companyId }, select: { userId: true } }) : [];
  const title = 'New SHEQ training assigned';
  const deadline = dueAt ? ` Completion is due by ${eventWhen(dueAt)}.` : '';
  const message = `${trainingName} has been assigned to you by ${actorName}${sessionText(sessionAt, sessionLocation)}.${deadline}${sessionAt ? ' You will get a reminder the day before.' : ''}`;
  await Promise.all([...new Set(employees.map((e) => e.userId).filter(Boolean))].map((userId) =>
    notify({ userId, type: 'SHEQ', title, message, link: '/sheq/assurance' }).catch(() => null)));
}

async function notifyTrainingTrainers({ trainerUserIds, trainingName, sessionAt = null, dueAt = null, sessionLocation = null }) {
  const deadline = dueAt ? ` Completion is due by ${eventWhen(dueAt)}.` : '';
  await Promise.all(trainerUserIds.map((userId) => notify({
    userId, type: 'SHEQ', title: 'You have been selected as a training speaker',
    message: `You have been selected to deliver ${trainingName}${sessionText(sessionAt, sessionLocation)}.${deadline}`, link: '/sheq/assurance',
  }).catch(() => null)));
}

export const updateTrainingRecord = asyncHandler(async (req, res) => {
  const row = await prisma.sheqTrainingRequirement.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Training record not found');
  await guard(req.user, row.companyId);
  if ('employeeId' in req.body) await assertCompanyRecord(prisma.employee, req.body.employeeId, row.companyId, 'Employee');
  if ('driverId' in req.body) await assertCompanyRecord(prisma.driverProfile, req.body.driverId, row.companyId, 'Driver');
  const data = {};
  for (const key of ['competencyLevel', 'evidenceKey', 'trainerName', 'sessionLocation']) if (key in req.body) data[key] = req.body[key] || null;
  if ('sessionAt' in req.body) data.sessionAt = dt(req.body.sessionAt);
  if ('dueAt' in req.body) data.dueAt = dt(req.body.dueAt);
  if ('completedAt' in req.body) data.completedAt = dt(req.body.completedAt);
  if ('expiryDate' in req.body) data.expiryDate = dt(req.body.expiryDate);
  if ('score' in req.body) data.score = dec(req.body.score);
  if ('required' in req.body) data.required = req.body.required !== false;
  if ('employeeId' in req.body) data.employeeId = req.body.employeeId || null;
  if ('driverId' in req.body) data.driverId = req.body.driverId || null;
  const employeeId = 'employeeId' in data ? data.employeeId : row.employeeId;
  const driverId = 'driverId' in data ? data.driverId : row.driverId;
  if (!!employeeId === !!driverId) throw ApiError.badRequest('A training record must be linked to exactly one employee or driver');
  const completedAt = 'completedAt' in data ? data.completedAt : row.completedAt;
  if (completedAt) {
    const course = row.courseId ? await prisma.sheqTrainingCourse.findUnique({ where: { id: row.courseId } }) : null;
    const score = 'score' in data ? data.score : row.score;
    if (!data.expiryDate && course?.validityMonths) data.expiryDate = new Date(new Date(completedAt).setMonth(new Date(completedAt).getMonth() + course.validityMonths));
    const passed = course?.passMark == null || data.score == null && row.score == null || Number(data.score ?? row.score) >= Number(course.passMark);
    data.status = passed ? 'COMPLETED' : 'PENDING';
    data.verifiedById = passed ? req.user.id : null;
    data.verifiedAt = passed ? new Date() : null;
  } else {
    data.status = 'PENDING';
    data.verifiedById = null;
    data.verifiedAt = null;
  }
  // Everything above was derived from the row as read; write only if it is
  // still that version, so a concurrent edit isn't silently merged over.
  const saved = await prisma.sheqTrainingRequirement.updateMany({ where: { id: row.id, updatedAt: row.updatedAt }, data });
  if (saved.count !== 1) throw ApiError.conflict('This training record was just changed by someone else. Refresh and try again.');
  const updated = await prisma.sheqTrainingRequirement.findUnique({ where: { id: row.id } });
  await logActivity({ userId: req.user.id, action: 'SHEQ_TRAINING_RECORD_UPDATE', entity: 'SheqTrainingRequirement', entityId: row.id, metadata: { status: updated.status }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

export const recognizeTrainingAttendee = asyncHandler(async (req, res) => {
  const row = await prisma.sheqTrainingRequirement.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Training record not found');
  await guard(req.user, row.companyId);
  if (row.status !== 'COMPLETED' || !row.completedAt) throw ApiError.badRequest('Complete the training record before recognizing the attendee');
  if (row.recognitionSentAt) throw ApiError.conflict('Recognition has already been sent for this training record');
  const employee = row.employeeId
    ? await prisma.employee.findUnique({ where: { id: row.employeeId }, select: { userId: true } })
    : null;
  const driver = row.driverId
    ? await prisma.driverProfile.findUnique({ where: { id: row.driverId }, select: { employeeId: true } })
    : null;
  const linkedEmployee = !employee && driver?.employeeId
    ? await prisma.employee.findUnique({ where: { id: driver.employeeId }, select: { userId: true } })
    : employee;
  if (!linkedEmployee?.userId) throw ApiError.badRequest('This attendee has no linked system account for notifications');
  // Claim the recognition before sending it, so two clicks send one thank-you.
  const sentAt = new Date();
  const claimed = await prisma.sheqTrainingRequirement.updateMany({ where: { id: row.id, recognitionSentAt: null, status: 'COMPLETED' }, data: { recognitionSentAt: sentAt } });
  if (claimed.count !== 1) throw ApiError.conflict('Recognition has already been sent for this training record');
  const release = () => prisma.sheqTrainingRequirement.updateMany({ where: { id: row.id, recognitionSentAt: sentAt }, data: { recognitionSentAt: null } }).catch(() => {});
  let notification;
  try {
    notification = await notify({ userId: linkedEmployee.userId, type: 'SHEQ', title: 'Thank you for completing your training', message: `Thank you for attending ${row.trainingName}. Your participation and commitment to safe work are recognized.`, link: '/sheq/assurance' });
  } catch (err) {
    await release();
    throw err;
  }
  if (!notification) {
    await release();
    throw ApiError.badRequest('The attendee could not receive an in-app or mobile notification');
  }
  const updated = await prisma.sheqTrainingRequirement.findUnique({ where: { id: row.id } });
  res.json({ success: true, data: updated });
});

export const trainingMatrix = asyncHandler(async (req, res) => {
  const where = await readScope(req.user);
  const now = new Date();
  const soon = new Date(Date.now() + 45 * 864e5);
  const rows = await prisma.sheqTrainingRequirement.findMany({ where, orderBy: [{ expiryDate: 'asc' }, { trainingName: 'asc' }], take: 2000 });
  const employeeIds = [...new Set(rows.map((r) => r.employeeId).filter(Boolean))];
  const driverIds = [...new Set(rows.map((r) => r.driverId).filter(Boolean))];
  const [employees, drivers] = await Promise.all([
    employeeIds.length ? prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, firstName: true, middleName: true, lastName: true, employeeNo: true } }) : [],
    driverIds.length ? prisma.driverProfile.findMany({ where: { id: { in: driverIds } }, select: { id: true, externalName: true, employeeId: true } }) : [],
  ]);
  const em = new Map(employees.map((e) => [e.id, { name: [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' '), employeeNo: e.employeeNo }]));
  const dm = new Map(drivers.map((d) => [d.id, { name: d.externalName || em.get(d.employeeId)?.name || 'Driver' }]));
  const data = rows.map((r) => ({ ...r, personName: r.driverId ? dm.get(r.driverId)?.name : em.get(r.employeeId)?.name, employeeNo: r.employeeId ? em.get(r.employeeId)?.employeeNo : null,
    currentStatus: r.required && r.status === 'PENDING' && (r.dueAt || r.sessionAt) && new Date(r.dueAt || r.sessionAt) < now ? 'OVERDUE' : r.status === 'PENDING' || !r.completedAt ? 'PENDING' : r.expiryDate && new Date(r.expiryDate) < now ? 'EXPIRED' : r.expiryDate && new Date(r.expiryDate) <= soon ? 'EXPIRING' : 'VALID' }));
  res.json({ success: true, data, summary: { total: data.length, pending: data.filter((x) => x.currentStatus === 'PENDING').length, overdue: data.filter((x) => x.currentStatus === 'OVERDUE').length, expired: data.filter((x) => x.currentStatus === 'EXPIRED').length, expiring: data.filter((x) => x.currentStatus === 'EXPIRING').length, valid: data.filter((x) => x.currentStatus === 'VALID').length } });
});

export const trainingPeople = asyncHandler(async (req, res) => {
  const scope = await readScope(req.user);
  const [employees, drivers] = await Promise.all([
    prisma.employee.findMany({ where: { ...scope, deletedAt: null, isActive: true, userId: { not: null } }, select: { id: true, userId: true, firstName: true, middleName: true, lastName: true, employeeNo: true }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }], take: 2000 }),
    prisma.driverProfile.findMany({ where: { ...scope, deletedAt: null, isActive: true }, select: { id: true, employeeId: true, externalName: true }, orderBy: { createdAt: 'desc' }, take: 2000 }),
  ]);
  const [linkedEmployees, vehicles] = await Promise.all([
    prisma.employee.findMany({ where: { id: { in: drivers.map((d) => d.employeeId).filter(Boolean) }, userId: { not: null } }, select: { id: true, firstName: true, middleName: true, lastName: true } }),
    prisma.vehicle.findMany({ where: { ...scope, deletedAt: null, assignedDriverId: { in: drivers.map((d) => d.id) } }, select: { assignedDriverId: true, registrationNumber: true } }),
  ]);
  const names = new Map(linkedEmployees.map((e) => [e.id, [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' ')]));
  const trucks = new Map(vehicles.map((v) => [v.assignedDriverId, v.registrationNumber]));
  res.json({ success: true, data: {
    employees: employees.map((e) => ({ id: e.id, userId: e.userId, name: [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' '), employeeNo: e.employeeNo })),
    drivers: drivers.filter((d) => d.employeeId && names.has(d.employeeId)).map((d) => ({ id: d.id, name: d.externalName || names.get(d.employeeId) || 'Driver', truck: trucks.get(d.id) || '' })),
  } });
});

// ── Emergency equipment readiness ──────────────────────────────────────────
export const listEmergencyEquipment = asyncHandler(async (req, res) => {
  const where = await readScope(req.user);
  const rows = await prisma.sheqEmergencyEquipment.findMany({ where, orderBy: [{ nextInspectionAt: 'asc' }, { type: 'asc' }], take: 1000 });
  const now = new Date();
  res.json({ success: true, data: rows.map((r) => ({ ...r, overdue: !!r.nextInspectionAt && new Date(r.nextInspectionAt) < now })) });
});

export const createEmergencyEquipment = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req);
  if (!req.body.type) throw ApiError.badRequest('type is required');
  await assertSiteDepartment(companyId, { siteId: req.body.siteId });
  await assertCompanyUser(req.body.responsibleUserId, companyId, 'Responsible user');
  const row = await prisma.sheqEmergencyEquipment.create({ data: {
    equipmentNumber: String(req.body.equipmentNumber || await nextSheqNumber('EMG')).toUpperCase(), companyId, type: req.body.type,
    description: req.body.description || null, siteId: req.body.siteId || null, location: req.body.location || null, serialNumber: req.body.serialNumber || null,
    status: req.body.status || 'SERVICEABLE', lastInspectedAt: dt(req.body.lastInspectedAt), nextInspectionAt: dt(req.body.nextInspectionAt), expiryDate: dt(req.body.expiryDate),
    responsibleUserId: req.body.responsibleUserId || null, createdById: req.user.id,
  } });
  res.status(201).json({ success: true, data: row });
});

export const inspectEmergencyEquipment = asyncHandler(async (req, res) => {
  const row = await prisma.sheqEmergencyEquipment.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Emergency equipment not found');
  await guard(req.user, row.companyId);
  const nextInspectionAt = req.body.nextInspectionAt ? new Date(req.body.nextInspectionAt) : new Date(Date.now() + 30 * 864e5);
  const updated = await prisma.sheqEmergencyEquipment.update({ where: { id: row.id }, data: {
    status: req.body.status || 'SERVICEABLE', lastInspectedAt: new Date(), nextInspectionAt, inspectedById: req.user.id, inspectionNotes: req.body.inspectionNotes || null,
  } });
  await logActivity({ userId: req.user.id, action: 'SHEQ_EMERGENCY_EQUIPMENT_INSPECT', entity: 'SheqEmergencyEquipment', entityId: row.id, metadata: { status: updated.status }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// ── Management overview and reminder engine ────────────────────────────────
export const managementSummary = asyncHandler(async (req, res) => {
  const scope = await readScope(req.user);
  const now = new Date(); const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const [envOpen, envMonth, qualityOpen, qualityMonth, ppeLow, trainingExpired, trainingOverdue, trainingExpiring, emergencyDue, capaOpen, capaOverdue, incidentsMonth, lostTimeMonth] = await Promise.all([
    prisma.sheqEnvironmentalEvent.count({ where: { ...scope, status: { in: OPEN_ENV } } }).catch(() => 0),
    prisma.sheqEnvironmentalEvent.count({ where: { ...scope, createdAt: { gte: monthStart } } }).catch(() => 0),
    prisma.sheqQualityNcr.count({ where: { ...scope, status: { in: OPEN_QUALITY } } }).catch(() => 0),
    prisma.sheqQualityNcr.count({ where: { ...scope, createdAt: { gte: monthStart } } }).catch(() => 0),
    prisma.sheqPpeStockItem.findMany({ where: { ...scope, isActive: true }, select: { quantityOnHand: true, reorderLevel: true } }).then((x) => x.filter((r) => r.quantityOnHand <= r.reorderLevel).length).catch(() => 0),
    prisma.sheqTrainingRequirement.count({ where: { ...scope, required: true, status: 'COMPLETED', expiryDate: { lt: now } } }).catch(() => 0),
    prisma.sheqTrainingRequirement.count({ where: { ...scope, required: true, status: 'PENDING', OR: [{ dueAt: { lt: now } }, { dueAt: null, sessionAt: { lt: now } }] } }).catch(() => 0),
    prisma.sheqTrainingRequirement.count({ where: { ...scope, required: true, status: 'COMPLETED', expiryDate: { gte: now, lte: new Date(Date.now() + 45 * 864e5) } } }).catch(() => 0),
    prisma.sheqEmergencyEquipment.count({ where: { ...scope, OR: [{ nextInspectionAt: { lt: now } }, { expiryDate: { lt: now } }, { status: { in: ['DEFECTIVE','OUT_OF_SERVICE','EXPIRED'] } }] } }).catch(() => 0),
    prisma.correctiveAction.count({ where: { ...scope, status: { in: OPEN_CAPA } } }).catch(() => 0),
    prisma.correctiveAction.count({ where: { ...scope, status: { in: OPEN_CAPA }, dueDate: { lt: now } } }).catch(() => 0),
    prisma.serviceReport.count({ where: { ...scope, createdAt: { gte: monthStart }, OR: [{ serviceArea: { in: ['SAFETY','HEALTH','ENVIRONMENT','QUALITY','SECURITY'] } }, { sheqLinked: true }] } }).catch(() => 0),
    prisma.serviceReport.count({ where: { ...scope, createdAt: { gte: monthStart }, lostTimeCase: true } }).catch(() => 0),
  ]);
  res.json({ success: true, data: { generatedAt: now, month: monthStart, envOpen, envMonth, qualityOpen, qualityMonth, ppeLow, trainingExpired, trainingOverdue, trainingExpiring, emergencyDue, capaOpen, capaOverdue, incidentsMonth, lostTimeMonth } });
});

export async function runSheqRemindersForUser(user) {
  const scope = await readScope(user); const now = new Date(); const soon = new Date(Date.now() + 7 * 864e5);
  const [actions, training, equipment, permits, coaching, meetingActions, contractors, poorDrills] = await Promise.all([
    prisma.correctiveAction.findMany({ where: { ...scope, status: { in: OPEN_CAPA }, dueDate: { lte: soon } }, take: 300 }),
    prisma.sheqTrainingRequirement.findMany({
      where: { ...scope, required: true, OR: [
        { status: 'PENDING', OR: [{ dueAt: { lt: now } }, { dueAt: null, sessionAt: { lt: now } }] },
        { status: 'PENDING', OR: [{ dueAt: { gte: now, lte: soon } }, { dueAt: null, sessionAt: { gte: now, lte: soon } }] },
        { status: 'COMPLETED', expiryDate: { lte: soon } },
      ] }, take: 1000,
    }),
    prisma.sheqEmergencyEquipment.findMany({ where: { ...scope, nextInspectionAt: { lte: soon } }, take: 300 }),
    prisma.sheqPermitToWork.findMany({ where: { ...scope, status: { in: ['REQUESTED','SHEQ_REVIEW','APPROVED','ACTIVE','SUSPENDED'] }, validTo: { lte: soon } }, take: 300 }).catch(() => []),
    prisma.sheqDriverCoaching.findMany({ where: { ...scope, status: { in: ['ASSIGNED','ACKNOWLEDGED','IN_PROGRESS','AWAITING_VERIFICATION','ESCALATED'] }, dueDate: { lte: soon } }, take: 300 }).catch(() => []),
    prisma.sheqMeetingAction.findMany({ where: { meeting: { is: scope }, status: { in: ['OPEN','IN_PROGRESS','OVERDUE'] }, dueDate: { lte: soon } }, include: { meeting: { select: { companyId: true } } }, take: 300 }).catch(() => []),
    prisma.sheqContractorProfile.findMany({ where: { ...scope, status: { in: ['APPROVED','CONDITIONAL','PENDING_REVIEW'] }, OR: [{ approvedTo: { lte: soon } }, { insuranceExpiry: { lte: soon } }, { workersCompExpiry: { lte: soon } }, { licenceExpiry: { lte: soon } }, { nextReviewAt: { lte: soon } }] }, take: 300 }).catch(() => []),
    prisma.sheqDrillEvaluation.findMany({ where: { ...scope, rating: { in: ['POOR','CRITICAL'] }, approvedAt: null }, take: 100 }).catch(() => []),
  ]);
  let sent = 0;
  const trainingEmployeeIds = [...new Set(training.map((row) => row.employeeId).filter(Boolean))];
  const trainingDrivers = training.some((row) => row.driverId)
    ? await prisma.driverProfile.findMany({ where: { id: { in: training.map((row) => row.driverId).filter(Boolean) } }, select: { id: true, employeeId: true } }).catch(() => [])
    : [];
  const linkedEmployeeIds = [...new Set([...trainingEmployeeIds, ...trainingDrivers.map((row) => row.employeeId).filter(Boolean)])];
  const trainingEmployees = linkedEmployeeIds.length
    ? await prisma.employee.findMany({ where: { id: { in: linkedEmployeeIds } }, select: { id: true, userId: true } }).catch(() => [])
    : [];
  const employeeUsers = new Map(trainingEmployees.map((row) => [row.id, row.userId]));
  const driverEmployees = new Map(trainingDrivers.map((row) => [row.id, row.employeeId]));
  const trainingCompanies = [...new Set(training.map((row) => row.companyId))];
  const trainingManagers = trainingCompanies.length ? await prisma.user.findMany({
    where: { isActive: true, role: { in: ['SHEQ_MANAGER', 'SHEQ_OFFICER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] }, OR: [{ companyId: { in: trainingCompanies } }, { allCompanies: true }] },
    select: { id: true, companyId: true, allCompanies: true, role: true },
  }).catch(() => []) : [];
  for (const row of training) {
    const dueAt = row.dueAt || row.sessionAt;
    const overdue = row.status === 'PENDING' && dueAt && new Date(dueAt) < now;
    const expired = row.status === 'COMPLETED' && row.expiryDate && new Date(row.expiryDate) < now;
    const dueSoon = row.status === 'PENDING' && dueAt && new Date(dueAt) >= now;
    const state = overdue ? 'overdue' : expired ? 'expired' : dueSoon ? 'due-soon' : 'expiring';
    const deadline = overdue || dueSoon ? dueAt : row.expiryDate;
    const personUserId = employeeUsers.get(row.employeeId || driverEmployees.get(row.driverId)) || null;
    const leads = trainingManagers.filter((manager) => manager.allCompanies || manager.role === 'SUPER_ADMIN' || manager.companyId === row.companyId).map((manager) => manager.id);
    const recipients = [...new Set([personUserId, ...(row.trainerUserIds || []), ...leads].filter(Boolean))];
    const title = overdue ? `Required training overdue: ${row.trainingName}` : dueSoon ? `Required training due soon: ${row.trainingName}` : expired ? `Required certificate expired: ${row.trainingName}` : `Required certificate expiring: ${row.trainingName}`;
    const message = overdue
      ? `The required completion date was ${eventWhen(deadline)}. Record completion or arrange a new session.`
      : dueSoon
        ? `Required training is due ${eventWhen(deadline)}. Complete it or arrange a session before the deadline.`
        : `${expired ? 'Expired' : 'Expires'} ${eventWhen(deadline)}. Arrange renewal and record the updated evidence.`;
    await Promise.all(recipients.map((userId) => notify({ userId, type: 'SHEQ', title, message, link: '/sheq/assurance', severity: expired || overdue ? 'ACTION_REQUIRED' : 'INFO', groupKey: `sheq:training:${row.id}:${state}:${new Date(deadline).toISOString().slice(0, 10)}` }).catch(() => null)));
    sent += recipients.length;
  }
  for (const a of actions) if (a.responsibleUserId) { await notify({ userId: a.responsibleUserId, type: 'SHEQ', title: `CAPA ${a.actionNumber} ${a.dueDate < now ? 'overdue' : 'due soon'}`, message: a.description.slice(0, 180), link: '/sheq/actions', groupKey: `sheq:capa:${a.id}` }).catch(() => {}); sent++; }
  for (const c of coaching) if (c.coachId) { await notify({ userId: c.coachId, type: 'SHEQ', title: `Driver coaching ${c.coachingNumber} ${c.dueDate < now ? 'overdue' : 'due soon'}`, message: c.title, link: '/sheq/driver-coaching', groupKey: `sheq:coaching:${c.id}` }).catch(() => {}); sent++; }
  for (const a of meetingActions) if (a.responsibleUserId) { await notify({ userId: a.responsibleUserId, type: 'SHEQ', title: `Meeting action ${a.actionNumber} ${a.dueDate < now ? 'overdue' : 'due soon'}`, message: a.description.slice(0, 180), link: '/sheq/governance', groupKey: `sheq:meeting-action:${a.id}` }).catch(() => {}); sent++; }
  for (const p of permits) { const target=p.issuerId||p.sheqReviewerId||p.requestedById; if(target){await notify({ userId:target, type:'SHEQ', title:`Permit ${p.permitNumber} ${p.validTo < now ? 'expired/overdue' : 'expiring soon'}`, message:p.title, link:'/sheq/permits', groupKey:`sheq:permit:${p.id}` }).catch(()=>{});sent++;} }
  const managers = await prisma.user.findMany({ where: { isActive: true, role: { in: ['SHEQ_MANAGER','SHEQ_OFFICER','GENERAL_MANAGER','GCEO','SUPER_ADMIN'] } }, select: { id: true, companyId: true, allCompanies: true } }).catch(() => []);
  const companyIds = new Set([...equipment.map((x) => x.companyId), ...contractors.map((x)=>x.companyId), ...poorDrills.map((x)=>x.companyId)]);
  const assuranceMsg = `${equipment.length} emergency equipment, ${contractors.length} contractor assurance and ${poorDrills.length} poor/critical drill items require attention.`;
  for (const u of managers) if (u.allCompanies || u.role === 'SUPER_ADMIN' || companyIds.has(u.companyId)) { await notify({ userId: u.id, type: 'SHEQ', title: 'SHEQ control & assurance items due', message: assuranceMsg, link: '/sheq/governance', groupKey: `sheq:assurance:${u.allCompanies || u.role === 'SUPER_ADMIN' ? 'group' : u.companyId}` }).catch(() => {}); sent++; }
  return { remindersSent: sent, capaDue: actions.length, trainingDue: training.length, equipmentDue: equipment.length, permitsDue: permits.length, coachingDue: coaching.length, meetingActionsDue: meetingActions.length, contractorDue: contractors.length, poorDrills: poorDrills.length };
}

export const runSheqReminders = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await runSheqRemindersForUser(req.user) });
});

export default {
  listEnvironmentalEvents, createEnvironmentalEvent, updateEnvironmentalEvent, listWasteMovements, createWasteMovement,
  listQualityNcrs, createQualityNcr, updateQualityNcr, listPpeStock, listPpeIssues, createPpeStock, issuePpeStock,
  listTrainingCourses, createTrainingCourse, assignTrainingCourse, updateTrainingRecord, trainingMatrix,
  listEmergencyEquipment, createEmergencyEquipment, inspectEmergencyEquipment, managementSummary, runSheqReminders,
};
