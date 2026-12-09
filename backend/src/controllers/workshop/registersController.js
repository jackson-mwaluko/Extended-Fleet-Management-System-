import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { accessibleCompanyIds, canAccessCompany } from '../../utils/companyScope.js';
import { tyreNeedsReplacement, canFitTyre, canCheckOutTool, tyreCostPerKm } from '../../services/workshop/registers.service.js';

async function scope(req) {
  const ids = await accessibleCompanyIds(req.user);
  return ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
}
function company(req) {
  const c = req.body.companyId || req.actingCompanyId;
  if (!c) throw ApiError.badRequest('companyId is required');
  return c;
}
async function guardCompany(req, companyId) {
  if (!(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('No access to this company');
}
const date = (v) => (v ? new Date(v) : null);

// ── Tyres (§30) ──────────────────────────────────────────────────────────────
export const listTyres = asyncHandler(async (req, res) => {
  const where = await scope(req);
  if (req.query.status) where.status = req.query.status;
  if (req.query.vehicleId) where.currentVehicleId = req.query.vehicleId;
  const rows = await prisma.tyre.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500 });
  // Cost-per-km for fitted tyres: cost ÷ (current odometer − fitted odometer).
  const vehIds = [...new Set(rows.filter((t) => t.currentVehicleId).map((t) => t.currentVehicleId))];
  const vehs = vehIds.length ? await prisma.vehicle.findMany({ where: { id: { in: vehIds } }, select: { id: true, currentOdometer: true } }).catch(() => []) : [];
  const odoById = Object.fromEntries(vehs.map((v) => [v.id, v.currentOdometer != null ? Number(v.currentOdometer) : null]));
  res.json({ success: true, data: rows.map((t) => {
    const odo = t.currentVehicleId ? odoById[t.currentVehicleId] : null;
    const kmUsed = odo != null && t.fittedOdometer != null ? odo - Number(t.fittedOdometer) : null;
    return { ...t, needsReplacement: tyreNeedsReplacement(t.treadDepthMm), kmUsed, costPerKm: tyreCostPerKm(t.cost, kmUsed) };
  }) });
});
export const createTyre = asyncHandler(async (req, res) => {
  const companyId = company(req); await guardCompany(req, companyId);
  if (!req.body.serialNumber) throw ApiError.badRequest('serialNumber is required');
  const t = await prisma.tyre.create({ data: {
    companyId, serialNumber: req.body.serialNumber, brand: req.body.brand || null, pattern: req.body.pattern || null, size: req.body.size || null,
    status: req.body.status || 'NEW', treadDepthMm: req.body.treadDepthMm != null ? Number(req.body.treadDepthMm) : null,
    purchaseDate: date(req.body.purchaseDate), cost: req.body.cost != null ? Number(req.body.cost) : null, createdById: req.user.id,
  } }).catch((e) => { if (String(e.message).includes('Unique')) throw ApiError.conflict('A tyre with that serial already exists'); throw e; });
  res.status(201).json({ success: true, data: t });
});
// POST /workshop/tyres/:id/fit { vehicleId, position, fittedOdometer }
export const fitTyre = asyncHandler(async (req, res) => {
  const tyre = await prisma.tyre.findUnique({ where: { id: req.params.id } });
  if (!tyre) throw ApiError.notFound('Tyre not found');
  await guardCompany(req, tyre.companyId);
  if (!canFitTyre(tyre.status)) throw ApiError.badRequest(`A tyre with status ${tyre.status} cannot be fitted`);
  if (!req.body.vehicleId) throw ApiError.badRequest('vehicleId is required');
  // Claim the tyre only if it is still in the status we checked, so two
  // fitters can't put the same tyre on two trucks.
  const claimed = await prisma.tyre.updateMany({ where: { id: tyre.id, status: tyre.status }, data: { status: 'IN_USE', currentVehicleId: req.body.vehicleId, position: req.body.position || null, fittedOdometer: req.body.fittedOdometer != null ? Number(req.body.fittedOdometer) : null, fittedAt: new Date(), removedAt: null } });
  if (claimed.count !== 1) throw ApiError.conflict('This tyre was just fitted or changed by someone else. Refresh and try again.');
  const updated = await prisma.tyre.findUnique({ where: { id: tyre.id } });
  await logActivity({ userId: req.user.id, action: 'TYRE_FIT', entity: 'Tyre', entityId: tyre.id, metadata: { vehicleId: req.body.vehicleId }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});
// POST /workshop/tyres/:id/remove { toStatus }
export const removeTyre = asyncHandler(async (req, res) => {
  const tyre = await prisma.tyre.findUnique({ where: { id: req.params.id } });
  if (!tyre) throw ApiError.notFound('Tyre not found');
  await guardCompany(req, tyre.companyId);
  const toStatus = ['SPARE', 'RETREAD', 'SCRAP'].includes(req.body.toStatus) ? req.body.toStatus : 'SPARE';
  const updated = await prisma.tyre.update({ where: { id: tyre.id }, data: { status: toStatus, currentVehicleId: null, position: null, removedAt: new Date() } });
  await logActivity({ userId: req.user.id, action: 'TYRE_REMOVE', entity: 'Tyre', entityId: tyre.id, metadata: { toStatus }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// ── Tools (§23) ──────────────────────────────────────────────────────────────
export const listTools = asyncHandler(async (req, res) => {
  const where = await scope(req);
  if (req.query.status) where.status = req.query.status;
  const rows = await prisma.workshopTool.findMany({ where, orderBy: { name: 'asc' }, take: 500 });
  res.json({ success: true, data: rows });
});
export const createTool = asyncHandler(async (req, res) => {
  const companyId = company(req); await guardCompany(req, companyId);
  if (!req.body.name) throw ApiError.badRequest('name is required');
  const t = await prisma.workshopTool.create({ data: { companyId, name: req.body.name, code: req.body.code || null, category: req.body.category || null, calibrationDue: date(req.body.calibrationDue), location: req.body.location || null, createdById: req.user.id } });
  res.status(201).json({ success: true, data: t });
});
// POST /workshop/tools/:id/checkout { assignedToId } | /checkin
export const checkoutTool = asyncHandler(async (req, res) => {
  const tool = await prisma.workshopTool.findUnique({ where: { id: req.params.id } });
  if (!tool) throw ApiError.notFound('Tool not found');
  await guardCompany(req, tool.companyId);
  if (!canCheckOutTool(tool.status)) throw ApiError.badRequest(`Tool is ${tool.status}; only AVAILABLE tools can be checked out`);
  const claimed = await prisma.workshopTool.updateMany({ where: { id: tool.id, status: tool.status }, data: { status: 'CHECKED_OUT', assignedToId: req.body.assignedToId || req.user.id, checkedOutAt: new Date() } });
  if (claimed.count !== 1) throw ApiError.conflict('This tool was just checked out by someone else. Refresh and try again.');
  const updated = await prisma.workshopTool.findUnique({ where: { id: tool.id } });
  res.json({ success: true, data: updated });
});
export const checkinTool = asyncHandler(async (req, res) => {
  const tool = await prisma.workshopTool.findUnique({ where: { id: req.params.id } });
  if (!tool) throw ApiError.notFound('Tool not found');
  await guardCompany(req, tool.companyId);
  const updated = await prisma.workshopTool.update({ where: { id: tool.id }, data: { status: 'AVAILABLE', assignedToId: null, checkedOutAt: null } });
  res.json({ success: true, data: updated });
});

// ── Removed parts (§15) ──────────────────────────────────────────────────────
export const listRemovedParts = asyncHandler(async (req, res) => {
  const where = await scope(req);
  if (req.query.disposition) where.disposition = req.query.disposition;
  const rows = await prisma.removedPart.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500 });
  res.json({ success: true, data: rows });
});
export const createRemovedPart = asyncHandler(async (req, res) => {
  const companyId = company(req); await guardCompany(req, companyId);
  if (!req.body.partName) throw ApiError.badRequest('partName is required');
  const p = await prisma.removedPart.create({ data: { companyId, jobId: req.body.jobId || null, vehicleId: req.body.vehicleId || null, partName: req.body.partName, partNumber: req.body.partNumber || null, quantity: Number(req.body.quantity) || 1, reason: req.body.reason || null, disposition: req.body.disposition || 'AWAITING_DECISION', createdById: req.user.id } });
  res.status(201).json({ success: true, data: p });
});
// PATCH /workshop/removed-parts/:id { disposition, warrantyClaimRef }
export const dispositionPart = asyncHandler(async (req, res) => {
  const part = await prisma.removedPart.findUnique({ where: { id: req.params.id } });
  if (!part) throw ApiError.notFound('Removed part not found');
  await guardCompany(req, part.companyId);
  if (!req.body.disposition) throw ApiError.badRequest('disposition is required');
  const updated = await prisma.removedPart.update({ where: { id: part.id }, data: { disposition: req.body.disposition, warrantyClaimRef: req.body.warrantyClaimRef || part.warrantyClaimRef, dispositionedById: req.user.id, dispositionedAt: new Date() } });
  await logActivity({ userId: req.user.id, action: 'PART_DISPOSITION', entity: 'RemovedPart', entityId: part.id, metadata: { disposition: req.body.disposition }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// ── External garages (§17) ───────────────────────────────────────────────────
export const listGarages = asyncHandler(async (req, res) => {
  const where = await scope(req);
  const rows = await prisma.externalGarage.findMany({ where, orderBy: { name: 'asc' }, take: 500 });
  res.json({ success: true, data: rows });
});
export const createGarage = asyncHandler(async (req, res) => {
  const companyId = company(req); await guardCompany(req, companyId);
  if (!req.body.name) throw ApiError.badRequest('name is required');
  const g = await prisma.externalGarage.create({ data: { companyId, name: req.body.name, contactName: req.body.contactName || null, phone: req.body.phone || null, email: req.body.email || null, specialties: req.body.specialties || null, rating: req.body.rating != null ? Number(req.body.rating) : null, status: req.body.status || 'ACTIVE', createdById: req.user.id } });
  res.status(201).json({ success: true, data: g });
});
