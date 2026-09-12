import prisma from '../config/prisma.js';

const SNAPSHOT_FIELDS = [
  'name', 'shortName', 'code', 'logoUrl', 'logoKey',
  'brandPrimary', 'brandSecondary', 'brandAccent',
  'addressLine1', 'addressLine2', 'street', 'city', 'country',
  'poBox', 'telephone', 'email', 'website',
  'facebookUrl', 'instagramUrl', 'linkedinUrl',
];

export function companySnapshot(company) {
  const snap = {};
  for (const f of SNAPSHOT_FIELDS) snap[f] = company[f] ?? null;
  return snap;
}

export function archiveAsCompanyRow(archive) {
  return {
    id: archive.companyId,
    ...companySnapshot(archive),
    deletedAt: archive.deletedAt,
    deletedBy: archive.deletedBy,
    deletedById: archive.deletedById,
    _count: { users: archive.userCount, assets: archive.assetCount },
    archiveId: archive.id,
  };
}

/** Detach direct links so the Company row can be removed when possible. */
export async function detachCompanyReferences(tx, companyId) {
  await tx.company.update({
    where: { id: companyId },
    data: { scopedUsers: { set: [] } },
  }).catch(() => {});

  await tx.userCompanyAccess.deleteMany({ where: { companyId } }).catch(() => {});
  await tx.user.updateMany({ where: { companyId }, data: { companyId: null } });
  await tx.asset.updateMany({ where: { companyId }, data: { companyId: null } });
  await tx.employee.updateMany({ where: { companyId }, data: { companyId: null } }).catch(() => {});
  await tx.branch.updateMany({ where: { companyId }, data: { companyId: null } }).catch(() => {});
  await tx.department.updateMany({ where: { companyId }, data: { companyId: null } }).catch(() => {});
  await tx.vendor.updateMany({ where: { companyId }, data: { companyId: null } }).catch(() => {});
  await tx.project.updateMany({ where: { companyId }, data: { companyId: null } }).catch(() => {});

  await tx.payrollConfiguration.deleteMany({ where: { companyId } }).catch(() => {});
  await tx.treasuryConfiguration.deleteMany({ where: { companyId } }).catch(() => {});
  await tx.fleetSetting.deleteMany({ where: { companyId } }).catch(() => {});
}

export async function relinkPreservedRecords(companyId, preservedUserIds, preservedAssetIds, db = prisma) {
  const userIds = Array.isArray(preservedUserIds) ? preservedUserIds : [];
  const assetIds = Array.isArray(preservedAssetIds) ? preservedAssetIds : [];
  if (userIds.length) {
    await db.user.updateMany({ where: { id: { in: userIds } }, data: { companyId } });
  }
  if (assetIds.length) {
    await db.asset.updateMany({ where: { id: { in: assetIds } }, data: { companyId } });
  }
}

export default {
  companySnapshot,
  archiveAsCompanyRow,
  detachCompanyReferences,
  relinkPreservedRecords,
};
