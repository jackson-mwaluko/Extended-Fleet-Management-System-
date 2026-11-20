/*
 * Trailer details: the trailer, the truck it is hooked to (with its driver and
 * TC), its compliance, and every truck it has been hooked to, from when to when
 * and by whom.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessFleetCompany, seesWholeRegister } from '../../utils/fleetAccess.js';
import { canCoordinatorViewVehicle } from './responsibility.service.js';
import { buildComplianceAssetRows } from './compliance.service.js';

const fullName = (p) => (p ? [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' ') : null);

/** Pure: may this person open the trailer? Exported for the tests. */
export function mayViewTrailer({ role, wholeRegister, onTheirTruck, free }) {
  if (role !== 'TRANSPORT_COORDINATOR') return true;
  return Boolean(wholeRegister || onTheirTruck || free);
}

export async function trailerAccess(user, trailerId) {
  const trailer = await prisma.trailer.findUnique({ where: { id: trailerId } });
  if (!trailer || trailer.deletedAt) throw ApiError.notFound('Trailer not found');
  if (!(await canAccessFleetCompany(user, trailer.companyId))) throw ApiError.forbidden('No access to this company');
  if (user.role === 'DRIVER') throw ApiError.forbidden('Drivers see their trailer from their truck');
  let onTheirTruck = false;
  if (user.role === 'TRANSPORT_COORDINATOR' && trailer.assignedVehicleId) {
    const me = await prisma.employee.findFirst({ where: { userId: user.id, deletedAt: null, isActive: true }, select: { id: true } });
    onTheirTruck = Boolean(me && await canCoordinatorViewVehicle({ companyId: trailer.companyId, vehicleId: trailer.assignedVehicleId, coordinatorId: me.id }));
  }
  const ok = mayViewTrailer({ role: user.role, onTheirTruck, free: !trailer.assignedVehicleId, wholeRegister: user.role === 'TRANSPORT_COORDINATOR' ? await seesWholeRegister(user, trailer.companyId) : true });
  if (!ok) throw ApiError.forbidden('You can only open trailers on your own trucks');
  return trailer;
}

export async function getTrailer360(trailer) {
  const [truck, hooks, complianceRows] = await Promise.all([
    trailer.assignedVehicleId ? prisma.vehicle.findUnique({ where: { id: trailer.assignedVehicleId }, select: { id: true, registrationNumber: true, status: true, make: true, model: true, primaryPhotoUrl: true, assignedDriverId: true, assignedCoordinatorId: true } }) : null,
    prisma.vehicleTrailerAssignment.findMany({ where: { trailerId: trailer.id }, orderBy: { assignedAt: 'desc' }, take: 50, include: { vehicle: { select: { id: true, registrationNumber: true } } } }),
    buildComplianceAssetRows({ companyId: trailer.companyId, ownerType: 'TRAILER', ids: [trailer.id] }).catch(() => []),
  ]);
  const [driver, tc, users] = await Promise.all([
    truck?.assignedDriverId ? prisma.driverProfile.findUnique({ where: { id: truck.assignedDriverId }, select: { id: true, operationalName: true, externalName: true, employeeId: true, profilePhotoUrl: true } }) : null,
    truck?.assignedCoordinatorId ? prisma.employee.findUnique({ where: { id: truck.assignedCoordinatorId }, select: { id: true, firstName: true, middleName: true, lastName: true } }) : null,
    prisma.user.findMany({ where: { id: { in: [...new Set([trailer.createdById, ...hooks.map((h) => h.assignedById)].filter(Boolean))] } }, select: { id: true, firstName: true, lastName: true, email: true } }),
  ]);
  const driverEmployee = driver?.employeeId ? await prisma.employee.findUnique({ where: { id: driver.employeeId }, select: { firstName: true, middleName: true, lastName: true } }) : null;
  const who = new Map(users.map((u) => [u.id, fullName(u) || u.email]));
  const photos = Array.isArray(trailer.photos) ? trailer.photos : [];
  return {
    trailer: { ...trailer, photoUrl: photos.find((p) => typeof p === 'string') || photos[0]?.url || null, addedBy: who.get(trailer.createdById) || null },
    truck,
    driver: driver ? { id: driver.id, name: driver.operationalName || fullName(driverEmployee) || driver.externalName || 'Driver', photoUrl: driver.profilePhotoUrl || null } : null,
    coordinator: tc ? { id: tc.id, name: fullName(tc) } : null,
    compliance: complianceRows.find((x) => x.id === trailer.id) || null,
    hooks: hooks.map((h) => ({
      id: h.id, truck: h.vehicle ? { id: h.vehicle.id, registrationNumber: h.vehicle.registrationNumber } : null,
      from: h.assignedAt, until: h.unassignedAt, current: !h.unassignedAt, by: who.get(h.assignedById) || null,
      days: Math.max(0, Math.round(((h.unassignedAt ? new Date(h.unassignedAt) : new Date()) - new Date(h.assignedAt)) / 86400000)),
    })),
  };
}
