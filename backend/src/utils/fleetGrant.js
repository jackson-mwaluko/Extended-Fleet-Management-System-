import prisma from '../config/prisma.js';

// Low-level FleetAccessGrant upsert/deactivate, shared by the bundle-grant
// helper (driverIdentity.service.js) and the role-matrix sync
// (roleBundle.service.js) so neither has to import the other.
// The user row is locked across the find and the create: with companyId null
// (a group-wide grant) the unique key doesn't apply, so two callers could
// otherwise both insert the same grant.
export async function upsertFleetGrant(userId, companyId, permission, actorId, reason) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    const existing = await tx.fleetAccessGrant.findFirst({ where: { userId, companyId, permission } });
    if (existing) {
      return tx.fleetAccessGrant.update({
        where: { id: existing.id },
        data: { isActive: true, effectiveTo: null, grantedById: actorId || userId, reason: reason || existing.reason },
      });
    }
    return tx.fleetAccessGrant.create({
      data: { userId, companyId, permission, grantedById: actorId || userId, reason: reason || null },
    });
  });
}

export async function deactivateFleetGrant(userId, companyId, permission) {
  return prisma.fleetAccessGrant.updateMany({
    where: { userId, companyId, permission, isActive: true },
    data: { isActive: false, effectiveTo: new Date() },
  });
}

export default { upsertFleetGrant, deactivateFleetGrant };
