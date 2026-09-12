import { hasFleetPermission } from '../utils/fleetAccess.js';
import ApiError from '../utils/ApiError.js';

// Require ALL listed fleet permissions (company-scoped via acting company header).
export const requireFleetPermission = (...permissions) => async (req, _res, next) => {
  try {
    for (const p of permissions) {
      // eslint-disable-next-line no-await-in-loop
      const ok = await hasFleetPermission(req.user, p, req.actingCompanyId || null);
      if (!ok) throw ApiError.forbidden(`Missing fleet permission: ${p}`);
    }
    next();
  } catch (e) { next(e); }
};

// Require ANY of the listed fleet permissions.
export const requireAnyFleetPermission = (...permissions) => async (req, _res, next) => {
  try {
    for (const p of permissions) {
      // eslint-disable-next-line no-await-in-loop
      if (await hasFleetPermission(req.user, p, req.actingCompanyId || null)) return next();
    }
    throw ApiError.forbidden(`Requires one of: ${permissions.join(', ')}`);
  } catch (e) { next(e); }
};

export default requireFleetPermission;
