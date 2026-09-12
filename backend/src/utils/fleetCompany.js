import prisma from '../config/prisma.js';
import ApiError from './ApiError.js';
import { accessibleFleetCompanyIds, canAccessFleetCompany } from './fleetAccess.js';

/**
 * Resolve the Fleet company without forcing the user to re-select a company on
 * every direct link. Explicit query/body/header selection wins; vehicle/driver
 * context comes next; then the user's primary/employee company; finally a
 * single accessible company. The resolved company is still access-checked.
 */
export async function resolveFleetCompanyId(req, { vehicleId = null, driverId = null, required = true } = {}) {
  let companyId = req.query?.companyId || req.body?.companyId || req.actingCompanyId || null;

  if (!companyId && vehicleId) {
    const vehicle = await prisma.vehicle.findUnique({ where: { id: vehicleId }, select: { companyId: true } });
    companyId = vehicle?.companyId || null;
  }
  if (!companyId && driverId) {
    const driver = await prisma.driverProfile.findUnique({ where: { id: driverId }, select: { companyId: true } });
    companyId = driver?.companyId || null;
  }
  if (!companyId && req.user?.companyId) companyId = req.user.companyId;
  if (!companyId && req.user?.id) {
    const employee = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null }, select: { companyId: true } });
    companyId = employee?.companyId || null;
  }
  if (!companyId) {
    const allowed = await accessibleFleetCompanyIds(req.user);
    if (Array.isArray(allowed) && allowed.length === 1) companyId = allowed[0];
    if (allowed === 'ALL') {
      const first = await prisma.company.findFirst({ where: { isActive: true, deletedAt: null }, orderBy: { createdAt: 'asc' }, select: { id: true } });
      companyId = first?.id || null;
    }
  }

  if (!companyId) {
    if (required) throw ApiError.badRequest('No Fleet company could be resolved. Select a company and try again.');
    return null;
  }
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('No fleet access to this company');
  return companyId;
}

export default resolveFleetCompanyId;
