import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { accessibleCompanyIds, canAccessCompany, resolveWriteCompanyId } from '../../utils/companyScope.js';
import { logActivity } from '../../utils/activity.js';
import { notify } from '../../services/notification.service.js';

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

async function nextNumber(model, field, prefix) {
  const year = new Date().getFullYear();
  const p = `${prefix}-${year}-`;
  const row = await prisma[model].findFirst({ where: { [field]: { startsWith: p } }, orderBy: { [field]: 'desc' }, select: { [field]: true } });
  const n = row?.[field] ? (parseInt(String(row[field]).split('-').pop(), 10) || 0) + 1 : 1;
  return `${p}${String(n).padStart(6, '0')}`;
}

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
  const row = await prisma.sheqEnvironmentalEvent.create({ data: {
    eventNumber: await nextNumber('sheqEnvironmentalEvent', 'eventNumber', 'ENV'), companyId,
    type: req.body.type, status: req.body.status || 'REPORTED', severity: req.body.severity || 'MODERATE', reportId: req.body.reportId || null,
    relatedTripId: req.body.relatedTripId || null, relatedVehicleId: req.body.relatedVehicleId || null, relatedDriverId: req.body.relatedDriverId || null,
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
  const row = await prisma.sheqWasteMovement.create({ data: {
    movementNumber: await nextNumber('sheqWasteMovement', 'movementNumber', 'WST'), companyId, wasteType: req.body.wasteType,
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

export const createQualityNcr = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req);
  if (!String(req.body.nonconformity || '').trim()) throw ApiError.badRequest('nonconformity is required');
  const row = await prisma.sheqQualityNcr.create({ data: {
    ncrNumber: await nextNumber('sheqQualityNcr', 'ncrNumber', 'NCR'), companyId, type: req.body.type || 'NON_CONFORMITY', status: 'OPEN', severity: req.body.severity || 'MODERATE',
    reportId: req.body.reportId || null, relatedTripId: req.body.relatedTripId || null, relatedVehicleId: req.body.relatedVehicleId || null, relatedDriverId: req.body.relatedDriverId || null,
    clientName: req.body.clientName || null, source: req.body.source || null, nonconformity: req.body.nonconformity.trim(), requirementExpected: req.body.requirementExpected || null,
    immediateContainment: req.body.immediateContainment || null, disposition: req.body.disposition || null, estimatedCost: dec(req.body.estimatedCost), assignedToId: req.body.assignedToId || null,
    dueDate: dt(req.body.dueDate), correctiveActionId: req.body.correctiveActionId || null, createdById: req.user.id,
  } });
  if (row.assignedToId) await notify({ userId: row.assignedToId, type: 'SHEQ', title: `Quality NCR ${row.ncrNumber}`, message: 'A quality non-conformity has been assigned to you.', link: '/sheq/quality' }).catch(() => {});
  await logActivity({ userId: req.user.id, action: 'SHEQ_QUALITY_CREATE', entity: 'SheqQualityNcr', entityId: row.id, metadata: { type: row.type }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

export const updateQualityNcr = asyncHandler(async (req, res) => {
  const row = await prisma.sheqQualityNcr.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Quality NCR not found');
  await guard(req.user, row.companyId);
  const data = {};
  for (const k of ['status','severity','clientName','source','nonconformity','requirementExpected','immediateContainment','disposition','assignedToId','correctiveActionId']) if (k in req.body) data[k] = req.body[k] || null;
  if ('estimatedCost' in req.body) data.estimatedCost = dec(req.body.estimatedCost);
  if ('dueDate' in req.body) data.dueDate = dt(req.body.dueDate);
  if (req.body.status === 'CLOSED') { data.verifiedById = req.user.id; data.verifiedAt = new Date(); }
  const updated = await prisma.sheqQualityNcr.update({ where: { id: row.id }, data });
  await logActivity({ userId: req.user.id, action: 'SHEQ_QUALITY_UPDATE', entity: 'SheqQualityNcr', entityId: row.id, metadata: { status: updated.status }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// ── PPE store: stock + controlled issue ────────────────────────────────────
export const listPpeStock = asyncHandler(async (req, res) => {
  const where = await readScope(req.user);
  if (req.query.active !== '0') where.isActive = true;
  const rows = await prisma.sheqPpeStockItem.findMany({ where, orderBy: [{ ppeType: 'asc' }, { itemName: 'asc' }], take: 1000 });
  res.json({ success: true, data: rows.map((r) => ({ ...r, lowStock: r.quantityOnHand <= r.reorderLevel })) });
});

export const createPpeStock = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req);
  if (!req.body.ppeType || !req.body.itemName) throw ApiError.badRequest('ppeType and itemName are required');
  const itemCode = String(req.body.itemCode || `PPE-${Date.now().toString(36).toUpperCase()}`).trim().toUpperCase();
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
  if (!req.body.employeeId && !req.body.driverId) throw ApiError.badRequest('employeeId or driverId is required');
  const result = await prisma.$transaction(async (tx) => {
    const fresh = await tx.sheqPpeStockItem.findUnique({ where: { id: stock.id } });
    if (!fresh?.isActive || fresh.quantityOnHand < qty) throw ApiError.conflict(`Insufficient ${fresh?.itemName || 'PPE'} stock. Available: ${fresh?.quantityOnHand || 0}`);
    const updatedStock = await tx.sheqPpeStockItem.update({ where: { id: stock.id }, data: { quantityOnHand: { decrement: qty } } });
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
  const courseCode = String(req.body.courseCode || `TRN-${Date.now().toString(36).toUpperCase()}`).trim().toUpperCase();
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
  if (!req.body.employeeId && !req.body.driverId) throw ApiError.badRequest('employeeId or driverId is required');
  const completedAt = dt(req.body.completedAt);
  const expiry = req.body.expiryDate ? dt(req.body.expiryDate) : (completedAt && course.validityMonths ? new Date(new Date(completedAt).setMonth(new Date(completedAt).getMonth() + course.validityMonths)) : null);
  const score = dec(req.body.score);
  const pass = score == null || course.passMark == null || score >= Number(course.passMark);
  const row = await prisma.sheqTrainingRequirement.create({ data: {
    companyId, employeeId: req.body.employeeId || null, driverId: req.body.driverId || null, courseId: course.id, trainingName: course.name,
    competencyLevel: req.body.competencyLevel || null, score, required: req.body.required !== false, completedAt, expiryDate: expiry,
    status: completedAt && pass ? 'COMPLETED' : 'PENDING', evidenceKey: req.body.evidenceKey || null,
    verifiedById: completedAt ? req.user.id : null, verifiedAt: completedAt ? new Date() : null, createdById: req.user.id,
  } });
  res.status(201).json({ success: true, data: row });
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
    currentStatus: !r.completedAt ? 'PENDING' : r.expiryDate && new Date(r.expiryDate) < now ? 'EXPIRED' : r.expiryDate && new Date(r.expiryDate) <= soon ? 'EXPIRING' : 'VALID' }));
  res.json({ success: true, data, summary: { total: data.length, pending: data.filter((x) => x.currentStatus === 'PENDING').length, expired: data.filter((x) => x.currentStatus === 'EXPIRED').length, expiring: data.filter((x) => x.currentStatus === 'EXPIRING').length, valid: data.filter((x) => x.currentStatus === 'VALID').length } });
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
  const row = await prisma.sheqEmergencyEquipment.create({ data: {
    equipmentNumber: String(req.body.equipmentNumber || `EMG-${Date.now().toString(36).toUpperCase()}`).toUpperCase(), companyId, type: req.body.type,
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
  const [envOpen, envMonth, qualityOpen, qualityMonth, ppeLow, trainingExpired, trainingExpiring, emergencyDue, capaOpen, capaOverdue, incidentsMonth, lostTimeMonth] = await Promise.all([
    prisma.sheqEnvironmentalEvent.count({ where: { ...scope, status: { in: OPEN_ENV } } }).catch(() => 0),
    prisma.sheqEnvironmentalEvent.count({ where: { ...scope, createdAt: { gte: monthStart } } }).catch(() => 0),
    prisma.sheqQualityNcr.count({ where: { ...scope, status: { in: OPEN_QUALITY } } }).catch(() => 0),
    prisma.sheqQualityNcr.count({ where: { ...scope, createdAt: { gte: monthStart } } }).catch(() => 0),
    prisma.sheqPpeStockItem.findMany({ where: { ...scope, isActive: true }, select: { quantityOnHand: true, reorderLevel: true } }).then((x) => x.filter((r) => r.quantityOnHand <= r.reorderLevel).length).catch(() => 0),
    prisma.sheqTrainingRequirement.count({ where: { ...scope, expiryDate: { lt: now } } }).catch(() => 0),
    prisma.sheqTrainingRequirement.count({ where: { ...scope, expiryDate: { gte: now, lte: new Date(Date.now() + 45 * 864e5) } } }).catch(() => 0),
    prisma.sheqEmergencyEquipment.count({ where: { ...scope, OR: [{ nextInspectionAt: { lt: now } }, { expiryDate: { lt: now } }, { status: { in: ['DEFECTIVE','OUT_OF_SERVICE','EXPIRED'] } }] } }).catch(() => 0),
    prisma.correctiveAction.count({ where: { ...scope, status: { in: OPEN_CAPA } } }).catch(() => 0),
    prisma.correctiveAction.count({ where: { ...scope, status: { in: OPEN_CAPA }, dueDate: { lt: now } } }).catch(() => 0),
    prisma.serviceReport.count({ where: { ...scope, createdAt: { gte: monthStart }, OR: [{ serviceArea: { in: ['SAFETY','HEALTH','ENVIRONMENT','QUALITY','SECURITY'] } }, { sheqLinked: true }] } }).catch(() => 0),
    prisma.serviceReport.count({ where: { ...scope, createdAt: { gte: monthStart }, lostTimeCase: true } }).catch(() => 0),
  ]);
  res.json({ success: true, data: { generatedAt: now, month: monthStart, envOpen, envMonth, qualityOpen, qualityMonth, ppeLow, trainingExpired, trainingExpiring, emergencyDue, capaOpen, capaOverdue, incidentsMonth, lostTimeMonth } });
});

export const runSheqReminders = asyncHandler(async (req, res) => {
  const scope = await readScope(req.user); const now = new Date(); const soon = new Date(Date.now() + 7 * 864e5);
  const [actions, training, equipment, permits, coaching, meetingActions, contractors, poorDrills] = await Promise.all([
    prisma.correctiveAction.findMany({ where: { ...scope, status: { in: OPEN_CAPA }, dueDate: { lte: soon } }, take: 300 }),
    prisma.sheqTrainingRequirement.findMany({ where: { ...scope, expiryDate: { lte: soon } }, take: 300 }),
    prisma.sheqEmergencyEquipment.findMany({ where: { ...scope, nextInspectionAt: { lte: soon } }, take: 300 }),
    prisma.sheqPermitToWork.findMany({ where: { ...scope, status: { in: ['REQUESTED','SHEQ_REVIEW','APPROVED','ACTIVE','SUSPENDED'] }, validTo: { lte: soon } }, take: 300 }).catch(() => []),
    prisma.sheqDriverCoaching.findMany({ where: { ...scope, status: { in: ['ASSIGNED','ACKNOWLEDGED','IN_PROGRESS','AWAITING_VERIFICATION','ESCALATED'] }, dueDate: { lte: soon } }, take: 300 }).catch(() => []),
    prisma.sheqMeetingAction.findMany({ where: { meeting: { is: scope }, status: { in: ['OPEN','IN_PROGRESS','OVERDUE'] }, dueDate: { lte: soon } }, include: { meeting: { select: { companyId: true } } }, take: 300 }).catch(() => []),
    prisma.sheqContractorProfile.findMany({ where: { ...scope, status: { in: ['APPROVED','CONDITIONAL','PENDING_REVIEW'] }, OR: [{ approvedTo: { lte: soon } }, { insuranceExpiry: { lte: soon } }, { workersCompExpiry: { lte: soon } }, { licenceExpiry: { lte: soon } }, { nextReviewAt: { lte: soon } }] }, take: 300 }).catch(() => []),
    prisma.sheqDrillEvaluation.findMany({ where: { ...scope, rating: { in: ['POOR','CRITICAL'] }, approvedAt: null }, take: 100 }).catch(() => []),
  ]);
  let sent = 0;
  for (const a of actions) if (a.responsibleUserId) { await notify({ userId: a.responsibleUserId, type: 'SHEQ', title: `CAPA ${a.actionNumber} ${a.dueDate < now ? 'overdue' : 'due soon'}`, message: a.description.slice(0, 180), link: '/sheq/actions' }).catch(() => {}); sent++; }
  for (const c of coaching) if (c.coachId) { await notify({ userId: c.coachId, type: 'SHEQ', title: `Driver coaching ${c.coachingNumber} ${c.dueDate < now ? 'overdue' : 'due soon'}`, message: c.title, link: '/sheq/driver-coaching' }).catch(() => {}); sent++; }
  for (const a of meetingActions) if (a.responsibleUserId) { await notify({ userId: a.responsibleUserId, type: 'SHEQ', title: `Meeting action ${a.actionNumber} ${a.dueDate < now ? 'overdue' : 'due soon'}`, message: a.description.slice(0, 180), link: '/sheq/governance' }).catch(() => {}); sent++; }
  for (const p of permits) { const target=p.issuerId||p.sheqReviewerId||p.requestedById; if(target){await notify({ userId:target, type:'SHEQ', title:`Permit ${p.permitNumber} ${p.validTo < now ? 'expired/overdue' : 'expiring soon'}`, message:p.title, link:'/sheq/permits' }).catch(()=>{});sent++;} }
  const managers = await prisma.user.findMany({ where: { isActive: true, role: { in: ['SHEQ_MANAGER','SHEQ_OFFICER','GENERAL_MANAGER','GCEO','SUPER_ADMIN'] } }, select: { id: true, companyId: true, allCompanies: true } }).catch(() => []);
  const companyIds = new Set([...training.map((x) => x.companyId), ...equipment.map((x) => x.companyId), ...contractors.map((x)=>x.companyId), ...poorDrills.map((x)=>x.companyId)]);
  const assuranceMsg = `${training.length} training, ${equipment.length} emergency equipment, ${contractors.length} contractor assurance and ${poorDrills.length} poor/critical drill items require attention.`;
  for (const u of managers) if (u.allCompanies || u.role === 'SUPER_ADMIN' || companyIds.has(u.companyId)) { await notify({ userId: u.id, type: 'SHEQ', title: 'SHEQ control & assurance items due', message: assuranceMsg, link: '/sheq/governance' }).catch(() => {}); sent++; }
  res.json({ success: true, data: { remindersSent: sent, capaDue: actions.length, trainingDue: training.length, equipmentDue: equipment.length, permitsDue: permits.length, coachingDue: coaching.length, meetingActionsDue: meetingActions.length, contractorDue: contractors.length, poorDrills: poorDrills.length } });
});

export default {
  listEnvironmentalEvents, createEnvironmentalEvent, updateEnvironmentalEvent, listWasteMovements, createWasteMovement,
  listQualityNcrs, createQualityNcr, updateQualityNcr, listPpeStock, createPpeStock, issuePpeStock,
  listTrainingCourses, createTrainingCourse, assignTrainingCourse, trainingMatrix,
  listEmergencyEquipment, createEmergencyEquipment, inspectEmergencyEquipment, managementSummary, runSheqReminders,
};
