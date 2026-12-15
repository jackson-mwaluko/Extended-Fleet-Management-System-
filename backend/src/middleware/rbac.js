import ApiError from '../utils/ApiError.js';

// Role hierarchy — higher number = more privilege.
// Business/executive roles are slotted for nav visibility and dashboards; fine-
// grained authority for HR/payroll/advance/loan flows comes from the permission
// system (config/permissions.js) and payroll grants, not from rank alone.
export const ROLE_RANK = {
  EMPLOYEE: 1,
  DRIVER: 1,
  TRANSPORT_COORDINATOR: 1,
  TRANSPORT_MANAGER: 1,
  OPERATIONS_MANAGER: 1,
  SHEQ_OFFICER: 2,
  COMPLIANCE_OFFICER: 2,
  DEPARTMENT_MANAGER: 2,
  // Procurement team: kept below ICT staff (3) so rank gates give them nothing outside procurement.
  PROCUREMENT_MANAGER: 2,
  PROCUREMENT_OFFICER: 2,
  PROCUREMENT_TRAINEE: 1,
  // The role ladder (config/roleLadder.js): new levels rank with their department.
  TRACKING_OFFICER: 1,
  TRACKING_MANAGER: 2,
  TRACKING_ASSISTANT: 1,
  TRACKING_INTERN: 1,
  TRANSPORT_ASSISTANT: 1,
  TRANSPORT_INTERN: 1,
  FUEL_INTERN: 1,
  WORKSHOP_OFFICER: 2,
  WORKSHOP_ASSISTANT: 1,
  WORKSHOP_INTERN: 1,
  PROCUREMENT_ASSISTANT: 1,
  SHEQ_ASSISTANT: 1,
  SHEQ_INTERN: 1,
  COMPLIANCE_ASSISTANT: 1,
  COMPLIANCE_INTERN: 1,
  FINANCE_INTERN: 1,
  TREASURY_MANAGER: 3,
  TREASURY_ASSISTANT: 2,
  TREASURY_INTERN: 1,
  HR_OFFICER: 2,
  HR_ASSISTANT: 1,
  HR_INTERN: 1,
  ICT_ASSISTANT: 2,
  ICT_INTERN: 1,
  // Fuel team: likewise below ICT staff (3); their Fuel module access comes from their fleet bundles.
  FUEL_MANAGER: 2,
  FUEL_OFFICER: 2,
  FUEL_ASSISTANT: 1,
  SHEQ_MANAGER: 4,
  COMPLIANCE_MANAGER: 4,
  WORKSHOP_MANAGER: 4,
  ICT_TECHNICIAN: 3,
  TREASURY: 3,
  HR_MANAGER: 4,
  FINANCE_MANAGER: 4,
  FINANCE_OFFICER: 3,
  FINANCE_ASSISTANT: 3,
  GENERAL_MANAGER: 4,
  ICT_ADMIN: 4,
  GCFO: 5,
  GCEO: 5,
  SUPER_ADMIN: 6,
};

// The single source of truth for every assignable system role (matches the
// Prisma `Role` enum). Ordered low → high privilege. Import this everywhere a
// role list is needed so the Users screen, validators and imports never fall
// out of sync again.
export const ALL_ROLES = Object.keys(ROLE_RANK).sort((a, b) => ROLE_RANK[a] - ROLE_RANK[b]);

// authorize('ICT_ADMIN') => requires that role OR higher.
export const authorize = (...allowedRoles) => (req, _res, next) => {
  if (!req.user) return next(ApiError.unauthorized());
  // Executive titles never inherit operational writes from a legacy role gate.
  // Approval endpoints must use their explicit permission/authority middleware.
  if (['GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(req.user.role) && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next(ApiError.forbidden('An explicit operational permission is required'));
  if (allowedRoles.includes(req.user.role)) return next();
  return next(ApiError.forbidden('You do not have permission to perform this action'));
};

// minRole('ICT_TECHNICIAN') => requires at least that rank.
export const minRole = (role) => (req, _res, next) => {
  if (!req.user) return next(ApiError.unauthorized());
  if (['GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(req.user.role) && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next(ApiError.forbidden('An explicit operational permission is required'));
  if (ROLE_RANK[req.user.role] >= ROLE_RANK[role]) return next();
  return next(ApiError.forbidden('Insufficient privileges'));
};
