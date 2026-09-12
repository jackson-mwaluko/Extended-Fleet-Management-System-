import ApiError from '../utils/ApiError.js';
import { roleHasPermission } from '../config/permissions.js';

/*
 * requirePermission('hr.employee.edit', ...) — the user's role must hold EVERY
 * listed permission. Mirrors the shape of authorize()/minRole() in rbac.js so
 * routes read consistently across the codebase.
 */
export const requirePermission = (...permissions) => (req, _res, next) => {
  if (!req.user) return next(ApiError.unauthorized());
  const ok = permissions.every((p) => roleHasPermission(req.user.role, p));
  if (ok) return next();
  return next(ApiError.forbidden('You do not have permission to perform this action'));
};

/** Variant requiring ANY one of the listed permissions. */
export const requireAnyPermission = (...permissions) => (req, _res, next) => {
  if (!req.user) return next(ApiError.unauthorized());
  const ok = permissions.some((p) => roleHasPermission(req.user.role, p));
  if (ok) return next();
  return next(ApiError.forbidden('You do not have permission to perform this action'));
};

export default requirePermission;
