import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';

export async function assertCompanyUser(userId, companyId, label = 'User') {
  if (!userId) return null;
  const user = await prisma.user.findFirst({
    where: { id: userId, isActive: true, OR: [{ companyId }, { allCompanies: true }, { companies: { some: { id: companyId } } }] },
    select: { id: true },
  });
  if (!user) throw ApiError.badRequest(`${label} must be an active user in this company`);
  return user;
}

export async function assertSiteDepartment(companyId, { siteId, departmentId } = {}) {
  if (siteId) {
    const site = await prisma.site.findFirst({ where: { id: siteId, OR: [{ companyId }, { companyId: null }] }, select: { id: true } });
    if (!site) throw ApiError.badRequest('Site was not found in this company');
  }
  if (departmentId) {
    const department = await prisma.department.findFirst({ where: { id: departmentId, OR: [{ companyId }, { companyId: null }] }, select: { id: true } });
    if (!department) throw ApiError.badRequest('Department was not found in this company');
  }
}

export async function assertCompanyRecord(delegate, id, companyId, label, { allowGlobal = false } = {}) {
  if (!id) return null;
  const where = allowGlobal ? { id, OR: [{ companyId }, { companyId: null }] } : { id, companyId };
  const row = await delegate.findFirst({ where, select: { id: true } });
  if (!row) throw ApiError.badRequest(`${label} was not found in this company`);
  return row;
}

export async function validateFleetLinks(companyId, { tripId, vehicleId, driverId } = {}) {
  let trip = null;
  if (tripId) {
    trip = await prisma.trip.findFirst({ where: { id: tripId, companyId, deletedAt: null }, select: { id: true, vehicleId: true, driverId: true } });
    if (!trip) throw ApiError.badRequest('Linked trip was not found in this company');
    if (vehicleId && trip.vehicleId !== vehicleId) throw ApiError.badRequest('Linked vehicle does not match the selected trip');
    if (driverId && trip.driverId !== driverId) throw ApiError.badRequest('Linked driver does not match the selected trip');
  }
  const resolvedVehicleId = vehicleId || trip?.vehicleId || null;
  const resolvedDriverId = driverId || trip?.driverId || null;
  if (resolvedVehicleId && !await prisma.vehicle.findFirst({ where: { id: resolvedVehicleId, companyId, deletedAt: null }, select: { id: true } })) throw ApiError.badRequest('Linked vehicle was not found in this company');
  if (resolvedDriverId && !await prisma.driverProfile.findFirst({ where: { id: resolvedDriverId, companyId, deletedAt: null }, select: { id: true } })) throw ApiError.badRequest('Linked driver was not found in this company');
  return { tripId: trip?.id || null, vehicleId: resolvedVehicleId, driverId: resolvedDriverId };
}

export default { assertCompanyUser, assertSiteDepartment, assertCompanyRecord, validateFleetLinks };
