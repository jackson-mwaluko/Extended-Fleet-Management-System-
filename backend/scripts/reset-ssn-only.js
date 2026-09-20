/**
 * Reset demo data: keep SSN T LIMITED as the only active company with a clean slate.
 * Removes orphaned fleet/ICT records and all demo users except superadmin.
 */
import prisma from '../src/config/prisma.js';

const SSN_NAME = 'SSN T LIMITED';
const ADMIN_EMAIL = 'superadmin@fleetops.local';

async function purgeUserReferences(userIds, adminId) {
  if (!userIds.length) return;

  await prisma.notification.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
  await prisma.refreshToken.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
  await prisma.operationalUserState.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
  await prisma.fleetAccessGrant.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
  await prisma.treasuryAccessGrant.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
  await prisma.payrollAccessGrant.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
  await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
  await prisma.userPermissionOverride.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
  await prisma.userCompanyAccess.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
  await prisma.authorityAssignment.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
  await prisma.dashboardPreference.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
  await prisma.activityLog.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});

  await prisma.ticket.updateMany({ where: { requesterId: { in: userIds } }, data: { requesterId: adminId } }).catch(() => {});
  await prisma.ticket.updateMany({ where: { assigneeId: { in: userIds } }, data: { assigneeId: null } }).catch(() => {});
  await prisma.ticketHistory.updateMany({ where: { actorId: { in: userIds } }, data: { actorId: adminId } }).catch(() => {});
  await prisma.ticketComment.updateMany({ where: { authorId: { in: userIds } }, data: { authorId: adminId } }).catch(() => {});
  await prisma.knowledgeArticle.deleteMany({ where: { authorId: { in: userIds } } }).catch(() => {});
  await prisma.companyArchive.updateMany({ where: { deletedById: { in: userIds } }, data: { deletedById: adminId } }).catch(() => {});
  await prisma.companyArchive.updateMany({ where: { restoredById: { in: userIds } }, data: { restoredById: null } }).catch(() => {});
  await prisma.company.updateMany({ where: { deletedById: { in: userIds } }, data: { deletedById: adminId } }).catch(() => {});

  for (const id of userIds) {
    await prisma.user.update({ where: { id }, data: { companies: { set: [] } } }).catch(() => {});
  }
}

async function purgeDemoEmployees(companyId, keepUserId, activeCompanyIds) {
  const employees = await prisma.employee.findMany({
    where: {
      OR: [
        { companyId },
        { companyId: null },
        { companyId: { notIn: activeCompanyIds } },
        { userId: { not: null, notIn: [keepUserId] } },
      ],
    },
    select: { id: true, employeeNo: true, userId: true },
  });
  const employeeIds = employees.filter((e) => e.userId !== keepUserId).map((e) => e.id);
  if (!employeeIds.length) return 0;

  await prisma.driverProfile.deleteMany({ where: { employeeId: { in: employeeIds } } }).catch(() => {});
  await prisma.employee.updateMany({ where: { id: { in: employeeIds } }, data: { userId: null, managerId: null } }).catch(() => {});

  let removed = 0;
  for (const emp of employees.filter((e) => e.userId !== keepUserId)) {
    try {
      await prisma.employee.delete({ where: { id: emp.id } });
      removed += 1;
    } catch {
      await prisma.employee.update({
        where: { id: emp.id },
        data: { deletedAt: new Date(), isActive: false, userId: null },
      }).catch(() => {});
    }
  }
  return removed;
}

async function purgeDemoUsers(admin) {
  const removeUsers = await prisma.user.findMany({
    where: { id: { not: admin.id } },
    select: { id: true, email: true },
    orderBy: { email: 'asc' },
  });
  const removeIds = removeUsers.map((u) => u.id);
  if (!removeIds.length) return 0;

  await purgeUserReferences(removeIds, admin.id);

  let deleted = 0;
  for (const user of removeUsers) {
    try {
      await prisma.user.delete({ where: { id: user.id } });
      deleted += 1;
      console.log('Removed user:', user.email);
    } catch (e) {
      console.warn('Could not delete user', user.email, '-', e.message);
      await prisma.user.update({
        where: { id: user.id },
        data: { isActive: false, companyId: null, allCompanies: false },
      }).catch(() => {});
    }
  }
  return deleted;
}

async function main() {
  const ssn = await prisma.company.findFirst({ where: { name: SSN_NAME, deletedAt: null, isActive: true } });
  if (!ssn) throw new Error(`Active company "${SSN_NAME}" not found`);

  const admin = await prisma.user.findFirst({ where: { email: ADMIN_EMAIL, role: 'SUPER_ADMIN' } });
  if (!admin) throw new Error(`Admin user "${ADMIN_EMAIL}" not found`);

  const activeIds = (await prisma.company.findMany({
    where: { deletedAt: null, isActive: true },
    select: { id: true },
  })).map((c) => c.id);

  const orphanCompanyIds = (await prisma.vehicle.groupBy({ by: ['companyId'], _count: { _all: true } }))
    .map((r) => r.companyId)
    .filter((id) => id && !activeIds.includes(id));

  console.log('SSN id:', ssn.id);
  console.log('Admin id:', admin.id);
  console.log('Orphan company ids on vehicles:', orphanCompanyIds);

  const vehicleDelete = await prisma.vehicle.deleteMany({
    where: { OR: [{ companyId: { in: orphanCompanyIds } }, { companyId: { notIn: activeIds } }] },
  });
  console.log('Deleted vehicles:', vehicleDelete.count);

  const staleAssets = await prisma.asset.findMany({
    where: { companyId: { not: null, notIn: activeIds } },
    select: { id: true },
  });
  const staleAssetIds = staleAssets.map((a) => a.id);
  if (staleAssetIds.length) {
    await prisma.printer.deleteMany({ where: { assetId: { in: staleAssetIds } } }).catch(() => {});
    await prisma.handover.deleteMany({ where: { assignment: { assetId: { in: staleAssetIds } } } }).catch(() => {});
    await prisma.assetAssignment.deleteMany({ where: { assetId: { in: staleAssetIds } } });
    await prisma.assetHistory.deleteMany({ where: { assetId: { in: staleAssetIds } } }).catch(() => {});
    await prisma.ticket.updateMany({ where: { assetId: { in: staleAssetIds } }, data: { assetId: null } }).catch(() => {});
    console.log('Deleted stale assets:', (await prisma.asset.deleteMany({ where: { id: { in: staleAssetIds } } })).count);
  } else {
    console.log('Deleted stale assets: 0');
  }

  const demoAssets = await prisma.asset.findMany({ where: { companyId: null }, select: { id: true } });
  const demoIds = demoAssets.map((a) => a.id);
  if (demoIds.length) {
    await prisma.printer.deleteMany({ where: { assetId: { in: demoIds } } }).catch(() => {});
    await prisma.assetAssignment.deleteMany({ where: { assetId: { in: demoIds } } }).catch(() => {});
    await prisma.assetHistory.deleteMany({ where: { assetId: { in: demoIds } } }).catch(() => {});
    await prisma.ticket.updateMany({ where: { assetId: { in: demoIds } }, data: { assetId: null } }).catch(() => {});
    console.log('Deleted untagged demo assets:', (await prisma.asset.deleteMany({ where: { id: { in: demoIds } } })).count);
  }

  const softDeleted = await prisma.company.findMany({ where: { deletedAt: { not: null } }, select: { id: true, name: true } });
  for (const co of softDeleted) {
    try {
      await prisma.company.delete({ where: { id: co.id } });
      console.log('Removed archived company row:', co.name);
    } catch (e) {
      console.warn('Could not hard-delete', co.name, '-', e.message);
    }
  }

  console.log('Removed demo employees:', await purgeDemoEmployees(ssn.id, admin.id, activeIds));
  console.log('Removed demo users:', await purgeDemoUsers(admin));

  await prisma.user.update({
    where: { id: admin.id },
    data: {
      companyId: ssn.id,
      allCompanies: false,
      isActive: true,
      companies: { set: [{ id: ssn.id }] },
    },
  });
  console.log('Pinned admin to SSN only');

  console.log('Remaining users:', await prisma.user.count());
  console.log('Remaining employees:', await prisma.employee.count({ where: { deletedAt: null, isActive: true } }));
  console.log('Remaining vehicles:', await prisma.vehicle.count());
  console.log('Remaining assets:', await prisma.asset.count());
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(async () => { await prisma.$disconnect(); });
