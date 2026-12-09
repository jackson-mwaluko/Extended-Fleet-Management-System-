import prisma from '../../config/prisma.js';
import { coordinatorTruckIds } from '../../services/fleet/coordinatorTrucks.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { fleetScopeWhere, canAccessFleetCompany } from '../../utils/fleetAccess.js';

const num = (v) => Number(v || 0);

/**
 * The logbook as one list: entries typed in or written by the post-trip
 * checklist, beside the truck's fuel fills (Fuel records) and workshop jobs,
 * which are shown read-only from where they are kept. Exported for the tests.
 *
 * Totals never count the same thing twice: post-trip fuel litres are left out
 * for a trip that already has fuel fills recorded, and a typed repair is left
 * out when its job number is a workshop job already listed, and a typed fuel
 * fill linked to a fuel transaction (Fuel module) is counted as that fill.
 */
export function mergeLogbook(entries, fills, jobs) {
  const fillTrips = new Set(fills.map((f) => f.tripId).filter(Boolean));
  const fillIds = new Set(fills.map((f) => f.id));
  const jobNumbers = new Set(jobs.map((j) => j.jobNumber).filter(Boolean));
  const own = entries.map((r) => ({
    ...r,
    source: r.source || 'MANUAL',
    countedElsewhere: (r.type === 'FUEL' && r.source === 'POST_TRIP' && r.tripId && fillTrips.has(r.tripId))
      || (r.type === 'FUEL' && r.fuelTransactionId && fillIds.has(r.fuelTransactionId))
      || (r.type === 'REPAIR' && r.workshopJobNumber && jobNumbers.has(r.workshopJobNumber)),
  }));
  const fuelRows = fills.map((f) => ({
    id: `fuel-${f.id}`, readOnly: true, source: 'FUEL_RECORD', type: 'FUEL', companyId: f.companyId, vehicleId: f.vehicleId, tripId: f.tripId || null, driverId: f.driverId || null,
    entryDate: f.filledAt, fuelLitres: f.litres, fuelCost: f.totalAmount, fuelOdometer: f.odometer == null ? null : Math.round(Number(f.odometer)), fuelStation: f.stationName || null, status: 'RECORDED',
  }));
  const jobRows = jobs.map((j) => ({
    id: `job-${j.id}`, readOnly: true, source: 'WORKSHOP', type: 'REPAIR', companyId: j.companyId, vehicleId: j.vehicleId, tripId: null,
    entryDate: j.createdAt, repairDescription: j.description || j.category || 'Workshop job', workshopJobNumber: j.jobNumber, repairCost: j.totalCost, status: j.status,
  }));
  const rows = [...own, ...fuelRows, ...jobRows].sort((x, y) => new Date(y.entryDate) - new Date(x.entryDate));
  const counted = rows.filter((r) => !r.countedElsewhere && r.status !== 'REJECTED');
  const sum = (key) => counted.reduce((t, r) => t + num(r[key]), 0);
  return {
    rows,
    totals: { distance: sum('distanceKm'), fuel: sum('fuelLitres'), oil: sum('oilLitres'), repairCost: sum('repairCost'), fuelCost: sum('fuelCost') },
  };
}

// GET /fleet/logbook — list entries (optionally by vehicle/trip) + summary.
export const listLogbook = asyncHandler(async (req, res) => {
  const scope = { ...(await fleetScopeWhere(req.user, req.actingCompanyId)) };
  // A Transport Coordinator's logbook covers only the trucks they answer for.
  const ownTrucks = await coordinatorTruckIds(req.user);
  if (ownTrucks) scope.vehicleId = { in: ownTrucks };
  const where = { ...scope };
  if (req.query.vehicleId) where.vehicleId = req.query.vehicleId;
  if (req.query.tripId) where.tripId = req.query.tripId;
  if (req.query.type) where.type = req.query.type;
  const linked = { ...scope, ...(req.query.vehicleId ? { vehicleId: req.query.vehicleId } : {}) };
  const wants = (type) => !req.query.type || req.query.type === type;
  const [entries, fills, jobs] = await Promise.all([
    prisma.vehicleLogbookEntry.findMany({ where, orderBy: { entryDate: 'desc' }, take: 500 }),
    wants('FUEL') ? prisma.fuelTransaction.findMany({
      where: { ...linked, ...(req.query.tripId ? { tripId: req.query.tripId } : {}) }, orderBy: { filledAt: 'desc' }, take: 500,
      select: { id: true, companyId: true, vehicleId: true, tripId: true, driverId: true, litres: true, totalAmount: true, odometer: true, stationName: true, filledAt: true },
    }).catch(() => []) : [],
    wants('REPAIR') && !req.query.tripId ? prisma.workshopJob.findMany({
      where: linked, orderBy: { createdAt: 'desc' }, take: 500,
      select: { id: true, companyId: true, vehicleId: true, jobNumber: true, description: true, category: true, totalCost: true, status: true, createdAt: true },
    }).catch(() => []) : [],
  ]);
  const { rows, totals } = mergeLogbook(entries, fills, jobs);

  // Registration numbers for the list.
  const vehicleIds = [...new Set(rows.map((r) => r.vehicleId).filter(Boolean))];
  const plates = vehicleIds.length ? await prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } }).catch(() => []) : [];
  const plate = new Map(plates.map((v) => [v.id, v.registrationNumber]));
  for (const r of rows) r.registrationNumber = plate.get(r.vehicleId) || null;

  const { distance, fuel, oil, repairCost, fuelCost } = totals;
  const kmPerLitre = fuel > 0 && distance > 0 ? distance / fuel : null;

  let expectedFuel = null; let variance = null; let openJobs = null; let vehicle = null;
  if (req.query.vehicleId) {
    vehicle = await prisma.vehicle.findUnique({ where: { id: req.query.vehicleId }, select: { registrationNumber: true, kmPerLitre: true, currentOdometer: true } }).catch(() => null);
    const std = num(vehicle?.kmPerLitre);
    if (std > 0 && distance > 0) { expectedFuel = distance / std; variance = fuel - expectedFuel; }
    openJobs = await prisma.workshopJob.count({ where: { vehicleId: req.query.vehicleId, status: { not: 'RELEASED' } } }).catch(() => null);
  } else {
    openJobs = await prisma.workshopJob.count({ where: { ...scope, status: { not: 'RELEASED' } } }).catch(() => null);
  }

  res.json({ success: true, data: {
    rows: rows.slice(0, 500),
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
  // A typed fill that is already a fuel transaction (same truck and litres,
  // within a day, not yet linked) is linked to it, so it is counted once.
  const entryDate = b.entryDate ? new Date(b.entryDate) : new Date();
  let fuelTransactionId = null;
  if ((b.type || 'FUEL') === 'FUEL' && b.fuelLitres) {
    const fill = await prisma.fuelTransaction.findFirst({
      where: { vehicleId: b.vehicleId, litres: Number(b.fuelLitres), filledAt: { gte: new Date(entryDate.getTime() - 864e5), lte: new Date(entryDate.getTime() + 864e5) } },
      orderBy: { filledAt: 'asc' }, select: { id: true },
    }).catch(() => null);
    if (fill && !(await prisma.vehicleLogbookEntry.findFirst({ where: { fuelTransactionId: fill.id }, select: { id: true } }).catch(() => null))) fuelTransactionId = fill.id;
  }
  const row = await prisma.vehicleLogbookEntry.create({ data: {
    companyId, vehicleId: b.vehicleId, tripId: b.tripId || null, driverId: b.driverId || null,
    entryDate, type: b.type || 'FUEL', fuelTransactionId,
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
  // Conditional update: a verify/authorize/reject only lands if the entry is
  // still at the status read above, so two reviewers cannot both act on it.
  const result = await prisma.vehicleLogbookEntry.updateMany({ where: { id: row.id, ...(b.action ? { status: row.status } : {}) }, data });
  if (result.count !== 1) throw ApiError.conflict('This logbook entry was just changed by someone else. Refresh and try again.');
  const updated = await prisma.vehicleLogbookEntry.findUnique({ where: { id: row.id } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'VehicleLogbookEntry', entityId: row.id, metadata: { action: b.action || 'edit' }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

export default { listLogbook, createLogbook, updateLogbook, mergeLogbook };
