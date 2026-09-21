import prisma from '../config/prisma.js';

// Low-level FleetAccessGrant upsert/deactivate, shared by the bundle-grant
// helper (driverIdentity.service.js) and the role-matrix sync
// (roleBundle.service.js) so neither has to import the other.
export async function upsertFleetGrant(userId, companyId, permission, actorId, reason) {
  const existing = await prisma.fleetAccessGrant.findFirst({ where: { userId, companyId, permission } });
  if (existing) {
    return prisma.fleetAccessGrant.update({
      where: { id: existing.id },
      data: { isActive: true, effectiveTo: null, grantedById: actorId || userId, reason: reason || existing.reason },
    });
  }
  return prisma.fleetAccessGrant.create({
    data: { userId, companyId, permission, grantedById: actorId || userId, reason: reason || null },
  });
}

export async function deactivateFleetGrant(userId, companyId, permission) {
  return prisma.fleetAccessGrant.updateMany({
    where: { userId, companyId, permission, isActive: true },
    data: { isActive: false, effectiveTo: new Date() },
  });
}

export default { upsertFleetGrant, deactivateFleetGrant };
