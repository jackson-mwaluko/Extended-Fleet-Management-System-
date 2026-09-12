import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { resolveUserPermissions, permHas } from '../services/access/permissions.service.js';
import { assertApprovalAuthority } from '../services/access/authority.service.js';

// Gate a route on one or more dynamic permission codes (ALL required).
export function requireDynamicPermission(...codes) {
  return asyncHandler(async (req, _res, next) => {
    const perms = await resolveUserPermissions(req.user.id, req.actingCompanyId);
    if (!codes.every((c) => permHas(perms, c))) throw ApiError.forbidden(`Missing permission: ${codes.join(', ')}`);
    next();
  });
}

// Gate on ANY of the listed permission codes.
export function requireAnyDynamicPermission(...codes) {
  return asyncHandler(async (req, _res, next) => {
    const perms = await resolveUserPermissions(req.user.id, req.actingCompanyId);
    if (!codes.some((c) => permHas(perms, c))) throw ApiError.forbidden(`Missing permission: one of ${codes.join(', ')}`);
    next();
  });
}

// Gate a sensitive-approval route on active business authority for the RECORD's
// company (resolved from the DB, never a browser-supplied id). This is the hook
// that keeps Super Admin from approving payroll/treasury by privilege alone.
export function requireApprovalAuthority(authorityTypes, getCompanyId) {
  return asyncHandler(async (req, _res, next) => {
    const companyId = typeof getCompanyId === 'function' ? await getCompanyId(req) : req.actingCompanyId;
    await assertApprovalAuthority(req.user, companyId, authorityTypes);
    next();
  });
}

export default { requireDynamicPermission, requireAnyDynamicPermission, requireApprovalAuthority };
