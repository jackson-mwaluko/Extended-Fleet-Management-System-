import prisma from '../config/prisma.js';
import ApiError from './ApiError.js';
import { cached, TTL } from './ttlCache.js';
import { accessibleFleetCompanyIds, canAccessFleetCompany } from './fleetAccess.js';

/**
 * Resolve the Fleet company without forcing the user to re-select a company on
 * every direct link. Explicit query/body/header selection wins; vehicle/driver
 * context comes next; then the user's primary/employee company; finally a
 * single accessible company. The resolved company is still access-checked.
 *
 * Resolution takes up to four queries — an employee lookup, the accessible
 * company set, a company lookup and the access check — and runs before every
 * Fleet endpoint, which against a remote database was costing more than the
 * handler behind it. The answer only changes when someone's company access
 * changes, so it sits behind the same short TTL as permission resolution: a
 * revoked access takes effect within that window, exactly as it does for
 * permissions. A refusal throws and is therefore never cached.
 */
export async function resolveFleetCompanyId(req, options = {}) {
  const { vehicleId = null, driverId = null, required = true } = options;
  // Entity-scoped resolution depends on the specific row being asked about.
  if (vehicleId || driverId) return computeFleetCompanyId(req, options);
  const explicit = req.query?.companyId || req.body?.companyId || '';
  const key = `fleetco:${req.user?.id || 'anon'}:${req.actingCompanyId || 'ALL'}:${explicit}:${required ? 1 : 0}`;
  return cached(key, TTL.PERMISSIONS, () => computeFleetCompanyId(req, options));
}

async function computeFleetCompanyId(req, { vehicleId = null, driverId = null, required = true } = {}) {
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
    if (!required) return null;
    const registered = await prisma.company.findFirst({
      where: { isActive: true, deletedAt: null },
      select: { id: true },
    });
    // With zero companies there is nothing to select. Callers that need a
    // company for a write still get a 400; GET dashboards should pass
    // required:false and render an empty register instead of this toast.
    if (!registered) {
      throw ApiError.badRequest(
        'No company is registered yet. Add a company in Settings before using Fleet.',
        { code: 'NO_COMPANY_REGISTERED' },
      );
    }
    throw ApiError.badRequest('No Fleet company could be resolved. Select a company and try again.', { code: 'FLEET_COMPANY_UNRESOLVED' });
  }
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('No fleet access to this company');
  return companyId;
}

export default resolveFleetCompanyId;
