// Who may hand out the Super Admin role and change Super Admin accounts: Super Admins only.
// An ICT Admin manages every other account and role (accessModel ICT_ADMIN), never these.
import ApiError from '../../utils/ApiError.js';

export const SUPER_ONLY_ROLES = ['SUPER_ADMIN'];

/** Refuse giving a Super Admin-only role unless the actor is a Super Admin. */
export function assertMayGrantRole(actor, role) {
  if (SUPER_ONLY_ROLES.includes(String(role || '').toUpperCase()) && actor?.role !== 'SUPER_ADMIN') {
    throw ApiError.forbidden('Only a Super Admin can give the Super Admin role');
  }
}

/** Refuse changing a Super Admin's account unless the actor is a Super Admin. */
export function assertMayManageUser(actor, target) {
  if (SUPER_ONLY_ROLES.includes(target?.role) && actor?.role !== 'SUPER_ADMIN') {
    throw ApiError.forbidden('Only a Super Admin can change a Super Admin account');
  }
}

export default { SUPER_ONLY_ROLES, assertMayGrantRole, assertMayManageUser };
