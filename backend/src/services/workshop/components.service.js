/*
 * Serialized components: tyres (Tyre register) and batteries (Battery).
 * Every change is a ComponentEvent (registered, fitted, removed, inspected,
 * retreaded, scrapped) with the truck, position, odometer and job card, so a
 * serial number's whole life, and a truck's component history, can be read.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { canFitTyre } from './registers.service.js';

export const BATTERY_STATUSES = ['NEW', 'IN_USE', 'SPARE', 'CHARGING', 'SCRAP'];
const FITTABLE_BATTERY = ['NEW', 'SPARE', 'CHARGING'];
const KINDS = {
  TYRE: { delegate: 'tyre', label: 'Tyre', canFit: canFitTyre, offStatuses: ['SPARE', 'RETREAD', 'SCRAP'] },
  BATTERY: { delegate: 'battery', label: 'Battery', canFit: (s) => FITTABLE_BATTERY.includes(String(s || '').toUpperCase()), offStatuses: ['SPARE', 'CHARGING', 'SCRAP'] },
};
const num = (v) => (v == null || v === '' ? null : Number(v));

export function kindOf(type) {
  const k = KINDS[String(type || '').toUpperCase()];
  if (!k) throw ApiError.badRequest('Unknown component type');
  return k;
}

export async function logComponentEvent(client, { companyId, componentType, componentId, serialNumber, action, vehicleId = null, position = null, odometer = null, jobId = null, treadDepthMm = null, toStatus = null, notes = null, userId = null }) {
  return client.componentEvent.create({ data: {
    companyId, componentType, componentId, serialNumber, action, vehicleId, position,
    odometer: num(odometer), jobId, treadDepthMm: num(treadDepthMm), toStatus, notes: notes ? String(notes).slice(0, 500) : null, userId,
  } });
}

/** A job card the fitting is done on must be for the same truck and still open. */
async function checkJob(client, jobId, vehicleId) {
  if (!jobId) return null;
  const job = await client.workshopJob.findUnique({ where: { id: jobId }, select: { id: true, vehicleId: true, status: true, jobNumber: true } });
  if (!job) throw ApiError.badRequest('Job card not found');
  if (vehicleId && job.vehicleId !== vehicleId) throw ApiError.badRequest(`Job card ${job.jobNumber} is for another truck`);
  if (job.status === 'RELEASED') throw ApiError.badRequest(`Job card ${job.jobNumber} is closed`);
  return job;
}

/** Fit a tyre or battery to a truck. The row is claimed only in the status checked, so two fitters cannot both take it. */
export async function fitComponent(type, id, input, actor) {
  const k = kindOf(type);
  const row = await prisma[k.delegate].findUnique({ where: { id } });
  if (!row) throw ApiError.notFound(`${k.label} not found`);
  if (!k.canFit(row.status)) throw ApiError.badRequest(`A ${k.label.toLowerCase()} that is ${String(row.status).toLowerCase().replace(/_/g, ' ')} cannot be fitted`);
  if (!input.vehicleId) throw ApiError.badRequest('Choose the truck');
  const vehicle = await prisma.vehicle.findUnique({ where: { id: input.vehicleId }, select: { id: true, companyId: true, currentOdometer: true } });
  if (!vehicle || vehicle.companyId !== row.companyId) throw ApiError.badRequest('Truck not found in this company');
  await checkJob(prisma, input.jobId, vehicle.id);
  const odometer = num(input.odometer ?? input.fittedOdometer) ?? (vehicle.currentOdometer != null ? Number(vehicle.currentOdometer) : null);
  const position = input.position ? String(input.position).slice(0, 60) : null;
  if (position) {
    const taken = await prisma[k.delegate].findFirst({ where: { currentVehicleId: vehicle.id, position, status: 'IN_USE', id: { not: row.id } } });
    if (taken) throw ApiError.conflict(`${taken.serialNumber} is already fitted at ${position}: remove it first`);
  }
  return prisma.$transaction(async (tx) => {
    const claimed = await tx[k.delegate].updateMany({ where: { id: row.id, status: row.status }, data: { status: 'IN_USE', currentVehicleId: vehicle.id, position, fittedOdometer: odometer, fittedAt: new Date(), removedAt: null } });
    if (claimed.count !== 1) throw ApiError.conflict(`This ${k.label.toLowerCase()} was just fitted or changed by someone else. Refresh and try again.`);
    await logComponentEvent(tx, { companyId: row.companyId, componentType: String(type).toUpperCase(), componentId: row.id, serialNumber: row.serialNumber, action: 'FITTED', vehicleId: vehicle.id, position, odometer, jobId: input.jobId || null, toStatus: 'IN_USE', notes: input.notes, userId: actor.id });
    return tx[k.delegate].findUnique({ where: { id: row.id } });
  });
}

/** Take a tyre or battery off its truck, to spare, retread / charging, or scrap. */
export async function removeComponent(type, id, input, actor) {
  const k = kindOf(type);
  const row = await prisma[k.delegate].findUnique({ where: { id } });
  if (!row) throw ApiError.notFound(`${k.label} not found`);
  if (row.status !== 'IN_USE' || !row.currentVehicleId) throw ApiError.badRequest(`This ${k.label.toLowerCase()} is not fitted to a truck`);
  const toStatus = k.offStatuses.includes(String(input.toStatus || '').toUpperCase()) ? String(input.toStatus).toUpperCase() : 'SPARE';
  await checkJob(prisma, input.jobId, row.currentVehicleId);
  const vehicle = await prisma.vehicle.findUnique({ where: { id: row.currentVehicleId }, select: { currentOdometer: true } });
  const odometer = num(input.odometer) ?? (vehicle?.currentOdometer != null ? Number(vehicle.currentOdometer) : null);
  if (toStatus === 'SCRAP' && !String(input.notes || input.reason || '').trim()) throw ApiError.badRequest(`Say why the ${k.label.toLowerCase()} is scrapped`);
  return prisma.$transaction(async (tx) => {
    const claimed = await tx[k.delegate].updateMany({ where: { id: row.id, status: 'IN_USE' }, data: { status: toStatus, currentVehicleId: null, position: null, removedAt: new Date() } });
    if (claimed.count !== 1) throw ApiError.conflict(`This ${k.label.toLowerCase()} was just changed by someone else. Refresh and try again.`);
    await logComponentEvent(tx, {
      companyId: row.companyId, componentType: String(type).toUpperCase(), componentId: row.id, serialNumber: row.serialNumber, action: toStatus === 'SCRAP' ? 'SCRAPPED' : 'REMOVED',
      vehicleId: row.currentVehicleId, position: row.position, odometer, jobId: input.jobId || null, treadDepthMm: input.treadDepthMm, toStatus, notes: input.notes || input.reason, userId: actor.id,
    });
    const km = odometer != null && row.fittedOdometer != null ? Math.max(0, odometer - Number(row.fittedOdometer)) : null;
    const updated = await tx[k.delegate].findUnique({ where: { id: row.id } });
    return { ...updated, kmOnLastTruck: km };
  });
}

/** Record a tyre's tread depth (a tyre inspection). */
export async function inspectTyre(id, input, actor) {
  const tyre = await prisma.tyre.findUnique({ where: { id } });
  if (!tyre) throw ApiError.notFound('Tyre not found');
  const tread = num(input.treadDepthMm);
  if (tread == null || !Number.isFinite(tread) || tread < 0 || tread > 40) throw ApiError.badRequest('Enter the tread depth in mm');
  return prisma.$transaction(async (tx) => {
    const updated = await tx.tyre.update({ where: { id }, data: { treadDepthMm: tread } });
    await logComponentEvent(tx, { companyId: tyre.companyId, componentType: 'TYRE', componentId: tyre.id, serialNumber: tyre.serialNumber, action: 'INSPECTED', vehicleId: tyre.currentVehicleId, position: tyre.position, odometer: input.odometer, jobId: input.jobId || null, treadDepthMm: tread, notes: input.notes, userId: actor.id });
    return updated;
  });
}

/** A component's life, newest first, with km run on each truck it was fitted to. */
export function lifeSummary(events = []) {
  const asc = [...events].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  const stints = [];
  let open = null;
  for (const e of asc) {
    if (e.action === 'FITTED') open = { vehicleId: e.vehicleId, position: e.position, fittedAt: e.createdAt, fittedOdometer: e.odometer != null ? Number(e.odometer) : null };
    if ((e.action === 'REMOVED' || e.action === 'SCRAPPED') && open) {
      const removedOdometer = e.odometer != null ? Number(e.odometer) : null;
      stints.push({ ...open, removedAt: e.createdAt, removedOdometer, km: removedOdometer != null && open.fittedOdometer != null ? Math.max(0, removedOdometer - open.fittedOdometer) : null });
      open = null;
    }
  }
  if (open) stints.push({ ...open, removedAt: null, removedOdometer: null, km: null });
  const totalKm = stints.reduce((s, x) => s + (x.km || 0), 0);
  return { stints, totalKm, fittings: stints.length };
}

export default { fitComponent, removeComponent, inspectTyre, logComponentEvent, lifeSummary, BATTERY_STATUSES };
