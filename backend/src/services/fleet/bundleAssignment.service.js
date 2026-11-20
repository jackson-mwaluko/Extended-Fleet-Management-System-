/*
 * Roles (bundles) given to a person in Settings → Fleet Access.
 *
 * A role is stored twice: one FleetBundleAssignment row (who holds which role,
 * for which company, null = every company) and one FleetAccessGrant per
 * permission in it. This service keeps the two in step:
 *
 *   heldBundleConflict   the same role twice for a person is refused
 *   permissionsToRevoke  revoking a role takes away its permissions, except
 *                        those another of the person's roles still gives in
 *                        the same scope
 */
import prisma from '../../config/prisma.js';
import { effectiveRoleBundle } from './roleBundle.service.js';

/**
 * Permissions to switch off when one role is revoked: the role's own, minus
 * any that another role of theirs, in the same company scope, still gives.
 * Pure; exported for the tests.
 */
export function permissionsToRevoke(roleKeys, otherRolesKeys = []) {
  const keep = new Set(otherRolesKeys.flat());
  return [...new Set(roleKeys)].filter((k) => !keep.has(k));
}

/**
 * Why this role cannot be given again, or null when it can. The person holds
 * it already for that same scope, or for every company (which covers any one
 * company), or for one company while it is being given group-wide.
 * Pure; exported for the tests. `held` = the person's live assignments of this role.
 */
export function heldBundleConflict(held, companyId, companyName = (id) => id) {
  const scope = companyId || null;
  if (held.some((a) => (a.companyId || null) === scope)) {
    return `already has this role${scope ? ` for ${companyName(scope)}` : ' for every company'}`;
  }
  if (scope && held.some((a) => !a.companyId)) return 'already has this role for every company, which covers this one';
  const narrower = held.filter((a) => a.companyId);
  if (!scope && narrower.length) {
    return `already has this role for ${narrower.map((a) => companyName(a.companyId)).join(', ')}. Revoke that first to give it for every company`;
  }
  return null;
}

/** Assignments that still give something: at least one of their grants is active. Stale ones are removed. */
export async function liveAssignments(where) {
  const rows = await prisma.fleetBundleAssignment.findMany({ where, orderBy: { createdAt: 'asc' } });
  const keysFor = new Map();
  const live = [];
  for (const a of rows) {
    if (!keysFor.has(a.bundle)) keysFor.set(a.bundle, await effectiveRoleBundle(a.bundle)); // eslint-disable-line no-await-in-loop
    const keys = keysFor.get(a.bundle);
    const active = keys.length
      ? await prisma.fleetAccessGrant.count({ where: { userId: a.userId, companyId: a.companyId, permission: { in: keys }, isActive: true } }) // eslint-disable-line no-await-in-loop
      : 0;
    if (!active) {
      // Every permission of it was revoked one by one: the role is gone.
      await prisma.fleetBundleAssignment.delete({ where: { id: a.id } }).catch(() => {}); // eslint-disable-line no-await-in-loop
      continue; // eslint-disable-line no-continue
    }
    live.push({ ...a, permissionCount: keys.length, activeCount: active });
  }
  return live;
}

/** Take a role away: its permissions (except those another role still gives) and the assignment itself. */
export async function revokeAssignment(assignment) {
  const keys = await effectiveRoleBundle(assignment.bundle);
  const others = await prisma.fleetBundleAssignment.findMany({
    where: { userId: assignment.userId, companyId: assignment.companyId, NOT: { id: assignment.id } },
  });
  const otherKeys = await Promise.all(others.map((o) => effectiveRoleBundle(o.bundle)));
  const drop = permissionsToRevoke(keys, otherKeys);
  const { count } = drop.length
    ? await prisma.fleetAccessGrant.updateMany({
      where: { userId: assignment.userId, companyId: assignment.companyId, permission: { in: drop }, isActive: true },
      data: { isActive: false, effectiveTo: new Date() },
    })
    : { count: 0 };
  await prisma.fleetBundleAssignment.delete({ where: { id: assignment.id } });
  return { revoked: count, kept: keys.length - drop.length };
}
