import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { fleetScopeWhere, canAccessFleetCompany } from '../../utils/fleetAccess.js';

const num = (v) => Number(v || 0);

// GET /fleet/logbook — list entries (optionally by vehicle/trip) + summary.
export const listLogbook = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const where = { ...scope };
  if (req.query.vehicleId) where.vehicleId = req.query.vehicleId;
  if (req.query.tripId) where.tripId = req.query.tripId;
  if (req.query.type) where.type = req.query.type;
  const rows = await prisma.vehicleLogbookEntry.findMany({ where, orderBy: { entryDate: 'desc' }, take: 500 });

  // Summary calculations.
  const distance = rows.reduce((a, r) => a + num(r.distanceKm), 0);
  const fuel = rows.reduce((a, r) => a + num(r.fuelLitres), 0);
  const oil = rows.reduce((a, r) => a + num(r.oilLitres), 0);
  const repairCost = rows.reduce((a, r) => a + num(r.repairCost), 0);
  const fuelCost = rows.reduce((a, r) => a + num(r.fuelCost), 0);
  const kmPerLitre = fuel > 0 ? distance / fuel : null;

  let expectedFuel = null; let variance = null; let openJobs = null; let vehicle = null;
  if (req.query.vehicleId) {
    vehicle = await prisma.vehicle.findUnique({ where: { id: req.query.vehicleId }, select: { registrationNumber: true, kmPerLitre: true, currentOdometer: true } }).catch(() => null);
    const std = num(vehicle?.kmPerLitre);
    if (std > 0 && distance > 0) { expectedFuel = distance / std; variance = fuel - expectedFuel; }
    openJobs = await prisma.workshopJob.count({ where: { vehicleId: req.query.vehicleId, status: { not: 'RELEASED' } } }).catch(() => null);
  }

  res.json({ success: true, data: {
    rows,
    summary: {
      totalKm: Math.round(distance), totalFuel: Math.round(fuel * 10) / 10, avgKmPerLitre: kmPerLitre ? Math.round(kmPerLitre * 100) / 100 : null,
      expectedFuel: expectedFuel ? Math.round(expectedFuel) : null, fuelVariance: variance != null ? Math.round(variance * 10) / 10 : null,
      oilConsumed: Math.round(oil * 10) / 10, repairCost, fuelCost, openJobs,
      costPerKm: distance > 0 ? Math.round(((fuelCost + repairCost) / distance) * 100) / 100 : null,
    },
    vehicle,
  } });
});

// POST /fleet/logbook — create an entry. Odometer must not go backwards.
export const createLogbook = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('No fleet access to this company');
  const b = req.body;
  if (!b.vehicleId) throw ApiError.badRequest('vehicleId is required');

  // Guard: odometer cannot be below the last recorded value for this vehicle.
  const last = await prisma.vehicleLogbookEntry.findFirst({ where: { vehicleId: b.vehicleId, endOdometer: { not: null } }, orderBy: { entryDate: 'desc' }, select: { endOdometer: true } });
  const newOdo = b.endOdometer ?? b.fuelOdometer ?? b.startOdometer;
  if (last?.endOdometer != null && newOdo != null && Number(newOdo) < Number(last.endOdometer)) {
    throw ApiError.badRequest(`Odometer (${newOdo}) cannot be below the last recorded reading (${last.endOdometer}).`);
  }

  // Guard: block duplicate fuel transactions (same vehicle + litres + odometer).
  if (b.type === 'FUEL' && b.fuelLitres && b.fuelOdometer) {
    const dup = await prisma.vehicleLogbookEntry.findFirst({ where: { vehicleId: b.vehicleId, type: 'FUEL', fuelLitres: b.fuelLitres, fuelOdometer: b.fuelOdometer } });
    if (dup) throw ApiError.badRequest('A matching fuel transaction already exists for this vehicle and odometer.');
  }

  const distanceKm = (b.startOdometer != null && b.endOdometer != null) ? Math.max(0, Number(b.endOdometer) - Number(b.startOdometer)) : b.distanceKm ?? null;
  const row = await prisma.vehicleLogbookEntry.create({ data: {
    companyId, vehicleId: b.vehicleId, tripId: b.tripId || null, driverId: b.driverId || null,
    entryDate: b.entryDate ? new Date(b.entryDate) : new Date(), type: b.type || 'FUEL',
    startOdometer: b.startOdometer ?? null, endOdometer: b.endOdometer ?? null, distanceKm,
    fuelLitres: b.fuelLitres ?? null, fuelOdometer: b.fuelOdometer ?? null, fuelStation: b.fuelStation || null, fuelCost: b.fuelCost ?? null, fuelReceiptKey: b.fuelReceiptKey || null, odometerPhotoKey: b.odometerPhotoKey || null,
    oilLitres: b.oilLitres ?? null, oilOdometer: b.oilOdometer ?? null, oilType: b.oilType || null, oilReceiptKey: b.oilReceiptKey || null,
    repairDescription: b.repairDescription || null, workshopJobNumber: b.workshopJobNumber || null, partsUsed: b.partsUsed || null, repairCost: b.repairCost ?? null,
    attachments: b.attachments || null, notes: b.notes || null, status: 'SUBMITTED', createdById: req.user.id,
  } });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'VehicleLogbookEntry', entityId: row.id, metadata: { type: row.type }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

// PATCH /fleet/logbook/:id — verify (Fuel Officer/TC) or authorize (Workshop/TM/OM).
export const updateLogbook = asyncHandler(async (req, res) => {
  const row = await prisma.vehicleLogbookEntry.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Logbook entry not found');
  if (!(await canAccessFleetCompany(req.user, row.companyId))) throw ApiError.forbidden('No fleet access to this company');
  const b = req.body; const data = {};
  if (b.action === 'VERIFY') data.status = 'VERIFIED';
  else if (b.action === 'AUTHORIZE') { data.status = 'AUTHORIZED'; data.authorizedById = req.user.id; data.authorizedAt = new Date(); }
  else if (b.action === 'REJECT') data.status = 'REJECTED';
  for (const k of ['repairDescription', 'partsUsed', 'repairCost', 'workshopJobNumber', 'oilLitres', 'oilType', 'notes']) if (k in b) data[k] = b[k];
  const updated = await prisma.vehicleLogbookEntry.update({ where: { id: row.id }, data });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'VehicleLogbookEntry', entityId: row.id, metadata: { action: b.action || 'edit' }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

export default { listLogbook, createLogbook, updateLogbook };
