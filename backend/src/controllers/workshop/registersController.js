import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { accessibleCompanyIds, canAccessCompany } from '../../utils/companyScope.js';
import { tyreNeedsReplacement, canCheckOutTool, tyreCostPerKm } from '../../services/workshop/registers.service.js';
import { BATTERY_STATUSES, fitComponent, inspectTyre as inspectTyreService, lifeSummary, logComponentEvent, removeComponent } from '../../services/workshop/components.service.js';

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
  await logComponentEvent(prisma, { companyId, componentType: 'TYRE', componentId: t.id, serialNumber: t.serialNumber, action: 'REGISTERED', treadDepthMm: t.treadDepthMm, toStatus: t.status, userId: req.user.id }).catch(() => null);
  res.status(201).json({ success: true, data: t });
});
// POST /workshop/tyres/:id/fit { vehicleId, position, odometer|fittedOdometer, jobId? }
export const fitTyre = asyncHandler(async (req, res) => {
  const tyre = await prisma.tyre.findUnique({ where: { id: req.params.id } });
  if (!tyre) throw ApiError.notFound('Tyre not found');
  await guardCompany(req, tyre.companyId);
  const updated = await fitComponent('TYRE', tyre.id, req.body || {}, req.user);
  await logActivity({ userId: req.user.id, action: 'TYRE_FIT', entity: 'Tyre', entityId: tyre.id, metadata: { vehicleId: req.body.vehicleId, jobId: req.body.jobId || null }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});
// POST /workshop/tyres/:id/remove { toStatus, odometer?, treadDepthMm?, jobId?, notes? }
export const removeTyre = asyncHandler(async (req, res) => {
  const tyre = await prisma.tyre.findUnique({ where: { id: req.params.id } });
  if (!tyre) throw ApiError.notFound('Tyre not found');
  await guardCompany(req, tyre.companyId);
  const updated = await removeComponent('TYRE', tyre.id, req.body || {}, req.user);
  if (req.body?.treadDepthMm != null && req.body.treadDepthMm !== '') await prisma.tyre.update({ where: { id: tyre.id }, data: { treadDepthMm: Number(req.body.treadDepthMm) } }).catch(() => null);
  await logActivity({ userId: req.user.id, action: 'TYRE_REMOVE', entity: 'Tyre', entityId: tyre.id, metadata: { toStatus: updated.status }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});
// POST /workshop/tyres/:id/inspect { treadDepthMm, odometer?, jobId?, notes? }
export const inspectTyre = asyncHandler(async (req, res) => {
  const tyre = await prisma.tyre.findUnique({ where: { id: req.params.id } });
  if (!tyre) throw ApiError.notFound('Tyre not found');
  await guardCompany(req, tyre.companyId);
  const updated = await inspectTyreService(tyre.id, req.body || {}, req.user);
  res.json({ success: true, data: { ...updated, needsReplacement: tyreNeedsReplacement(updated.treadDepthMm) } });
});

// ── Batteries ────────────────────────────────────────────────────────────────
export const listBatteries = asyncHandler(async (req, res) => {
  const where = await scope(req);
  if (req.query.status) where.status = req.query.status;
  if (req.query.vehicleId) where.currentVehicleId = req.query.vehicleId;
  const rows = await prisma.battery.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500 });
  const now = new Date();
  res.json({ success: true, data: rows.map((b) => ({ ...b, underWarranty: b.warrantyUntil ? new Date(b.warrantyUntil) >= now : null })) });
});
export const createBattery = asyncHandler(async (req, res) => {
  const companyId = company(req); await guardCompany(req, companyId);
  const serialNumber = String(req.body.serialNumber || '').trim();
  if (!serialNumber) throw ApiError.badRequest('Enter the serial number');
  const status = BATTERY_STATUSES.includes(String(req.body.status || '').toUpperCase()) ? String(req.body.status).toUpperCase() : 'NEW';
  if (status === 'IN_USE') throw ApiError.badRequest('Register the battery first, then fit it to a truck');
  const b = await prisma.battery.create({ data: {
    companyId, serialNumber, brand: req.body.brand || null, model: req.body.model || null,
    voltage: req.body.voltage ? Number(req.body.voltage) : null, capacityAh: req.body.capacityAh ? Number(req.body.capacityAh) : null, status,
    purchaseDate: date(req.body.purchaseDate), warrantyUntil: date(req.body.warrantyUntil), cost: req.body.cost != null && req.body.cost !== '' ? Number(req.body.cost) : null,
    notes: req.body.notes || null, createdById: req.user.id,
  } }).catch((e) => { if (String(e.message).includes('Unique')) throw ApiError.conflict('A battery with that serial already exists'); throw e; });
  await logComponentEvent(prisma, { companyId, componentType: 'BATTERY', componentId: b.id, serialNumber, action: 'REGISTERED', toStatus: status, userId: req.user.id }).catch(() => null);
  res.status(201).json({ success: true, data: b });
});
export const fitBattery = asyncHandler(async (req, res) => {
  const b = await prisma.battery.findUnique({ where: { id: req.params.id } });
  if (!b) throw ApiError.notFound('Battery not found');
  await guardCompany(req, b.companyId);
  const updated = await fitComponent('BATTERY', b.id, req.body || {}, req.user);
  await logActivity({ userId: req.user.id, action: 'BATTERY_FIT', entity: 'Battery', entityId: b.id, metadata: { vehicleId: req.body.vehicleId, jobId: req.body.jobId || null }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});
export const removeBattery = asyncHandler(async (req, res) => {
  const b = await prisma.battery.findUnique({ where: { id: req.params.id } });
  if (!b) throw ApiError.notFound('Battery not found');
  await guardCompany(req, b.companyId);
  const updated = await removeComponent('BATTERY', b.id, req.body || {}, req.user);
  await logActivity({ userId: req.user.id, action: 'BATTERY_REMOVE', entity: 'Battery', entityId: b.id, metadata: { toStatus: updated.status }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// ── Component history ────────────────────────────────────────────────────────
// GET /workshop/components/:type/:id/history — one serial number's whole life.
export const componentHistory = asyncHandler(async (req, res) => {
  const type = String(req.params.type || '').toUpperCase();
  if (!['TYRE', 'BATTERY'].includes(type)) throw ApiError.badRequest('Unknown component type');
  const row = await prisma[type === 'TYRE' ? 'tyre' : 'battery'].findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Not found');
  await guardCompany(req, row.companyId);
  const events = await prisma.componentEvent.findMany({ where: { componentType: type, componentId: row.id }, orderBy: { createdAt: 'desc' }, take: 500 });
  res.json({ success: true, data: { component: row, events: await withNames(events), ...lifeSummary(events) } });
});
// GET /workshop/vehicles/:vehicleId/components — what is fitted now, and every change.
export const vehicleComponents = asyncHandler(async (req, res) => {
  const v = await prisma.vehicle.findUnique({ where: { id: req.params.vehicleId }, select: { id: true, companyId: true, registrationNumber: true, currentOdometer: true, engineHours: true } });
  if (!v) throw ApiError.notFound('Truck not found');
  await guardCompany(req, v.companyId);
  const [tyres, batteries, events] = await Promise.all([
    prisma.tyre.findMany({ where: { currentVehicleId: v.id, status: 'IN_USE' }, orderBy: { position: 'asc' } }),
    prisma.battery.findMany({ where: { currentVehicleId: v.id, status: 'IN_USE' }, orderBy: { position: 'asc' } }),
    prisma.componentEvent.findMany({ where: { vehicleId: v.id }, orderBy: { createdAt: 'desc' }, take: 300 }),
  ]);
  res.json({ success: true, data: {
    vehicle: v,
    tyres: tyres.map((t) => ({ ...t, needsReplacement: tyreNeedsReplacement(t.treadDepthMm), kmUsed: v.currentOdometer != null && t.fittedOdometer != null ? Number(v.currentOdometer) - Number(t.fittedOdometer) : null })),
    batteries, events: await withNames(events),
  } });
});
async function withNames(events) {
  const users = [...new Set(events.map((e) => e.userId).filter(Boolean))];
  const jobs = [...new Set(events.map((e) => e.jobId).filter(Boolean))];
  const vehs = [...new Set(events.map((e) => e.vehicleId).filter(Boolean))];
  const [us, js, vs] = await Promise.all([
    users.length ? prisma.user.findMany({ where: { id: { in: users } }, select: { id: true, firstName: true, lastName: true } }) : [],
    jobs.length ? prisma.workshopJob.findMany({ where: { id: { in: jobs } }, select: { id: true, jobNumber: true } }) : [],
    vehs.length ? prisma.vehicle.findMany({ where: { id: { in: vehs } }, select: { id: true, registrationNumber: true } }) : [],
  ]);
  const u = new Map(us.map((x) => [x.id, `${x.firstName || ''} ${x.lastName || ''}`.trim()]));
  const j = new Map(js.map((x) => [x.id, x.jobNumber]));
  const vv = new Map(vs.map((x) => [x.id, x.registrationNumber]));
  return events.map((e) => ({ ...e, userName: u.get(e.userId) || null, jobNumber: j.get(e.jobId) || null, registrationNumber: vv.get(e.vehicleId) || null }));
}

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
