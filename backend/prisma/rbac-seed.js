import prisma from '../src/config/prisma.js';
import { PERMISSIONS, ROLES, TEMPLATES, LEGACY_ROLE_MAP, LEGACY_AUTHORITY_MAP } from '../src/config/accessModel.js';
import { generateUsername } from '../src/utils/username.js';

// Idempotent. Safe to re-run. Seeds the access model and backfills existing
// users into the dynamic tables WITHOUT touching their legacy `role` value.
async function seed() {
  // 1) Permissions
  for (const p of PERMISSIONS) {
    await prisma.permission.upsert({ where: { code: p.code }, update: { module: p.module, action: p.action, sensitivity: p.sensitivity }, create: p });
  }
  const permByCode = Object.fromEntries((await prisma.permission.findMany()).map((p) => [p.code, p.id]));

  // 2) Roles + role→permission
  for (const r of ROLES) {
    const role = await prisma.accessRole.upsert({
      where: { code: r.code },
      update: { name: r.name, roleCategory: r.category, isSystemRole: r.system, isAssignableByHR: r.hr, isApprovalAuthority: r.authority },
      create: { name: r.name, code: r.code, roleCategory: r.category, isSystemRole: r.system, isAssignableByHR: r.hr, isApprovalAuthority: r.authority },
    });
    const codes = r.perms === '*' ? [] : r.perms; // '*' handled by resolver, no rows needed
    for (const code of codes) {
      if (!permByCode[code]) continue;
      await prisma.rolePermission.upsert({ where: { roleId_permissionId: { roleId: role.id, permissionId: permByCode[code] } }, update: {}, create: { roleId: role.id, permissionId: permByCode[code] } });
    }
  }
  const roleByCode = Object.fromEntries((await prisma.accessRole.findMany()).map((r) => [r.code, r.id]));

  // 3) Access templates + template→role
  for (const t of TEMPLATES) {
    const tpl = await prisma.accessTemplate.upsert({ where: { code: t.code }, update: { name: t.name, dashboardType: t.dashboard }, create: { name: t.name, code: t.code, dashboardType: t.dashboard } });
    for (const rc of t.roles) {
      if (!roleByCode[rc]) continue;
      await prisma.accessTemplateRole.upsert({ where: { accessTemplateId_roleId: { accessTemplateId: tpl.id, roleId: roleByCode[rc] } }, update: {}, create: { accessTemplateId: tpl.id, roleId: roleByCode[rc] } });
    }
  }

  // 4) Backfill existing users → username, UserRole, UserCompanyAccess, AuthorityAssignment
  const users = await prisma.user.findMany({ include: { companies: { select: { id: true } } } });
  for (const u of users) {
    // username
    if (!u.username) {
      const uname = await generateUsername(u.firstName, u.lastName, async (c) => !!(await prisma.user.findFirst({ where: { username: c } })));
      await prisma.user.update({ where: { id: u.id }, data: { username: uname } });
    }
    // roles from legacy enum
    for (const code of (LEGACY_ROLE_MAP[u.role] || [])) {
      const roleId = roleByCode[code];
      if (!roleId) continue;

      // companyId is nullable in the schema. PostgreSQL unique constraints treat
      // NULL values as distinct, so a compound upsert is not reliable for the
      // global-role case. Find first, then update/create to keep this seed truly
      // idempotent across repeated `npm run seed` executions.
      const companyId = u.companyId || null;
      const existingUserRole = await prisma.userRole.findFirst({
        where: { userId: u.id, roleId, companyId },
      });
      if (existingUserRole) {
        await prisma.userRole.update({
          where: { id: existingUserRole.id },
          data: { isActive: true },
        });
      } else {
        await prisma.userRole.create({
          data: { userId: u.id, roleId, companyId, assignmentReason: 'Migrated from legacy role' },
        });
      }
    }
    // company access
    const companyIds = [...new Set([u.companyId, ...(u.companies || []).map((c) => c.id)].filter(Boolean))];
    for (const cid of companyIds) {
      await prisma.userCompanyAccess.upsert({
        where: { userId_companyId: { userId: u.id, companyId: cid } },
        update: {},
        create: { userId: u.id, companyId: cid, isPrimary: cid === u.companyId, accessLevel: u.allCompanies ? 'GROUP' : 'COMPANY' },
      });
    }
    // authority assignments for legacy exec roles (per accessible company)
    for (const authType of (LEGACY_AUTHORITY_MAP[u.role] || [])) {
      for (const cid of (companyIds.length ? companyIds : [])) {
        const existing = await prisma.authorityAssignment.findFirst({ where: { userId: u.id, companyId: cid, authorityType: authType } });
        if (!existing) await prisma.authorityAssignment.create({ data: { userId: u.id, companyId: cid, authorityType: authType, assignmentStatus: 'ACTIVE', assignmentReason: 'Seeded from legacy executive role' } });
      }
    }
  }

  console.log(`RBAC seed complete: ${PERMISSIONS.length} permissions, ${ROLES.length} roles, ${TEMPLATES.length} templates, ${users.length} users backfilled.`);
}

seed().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
