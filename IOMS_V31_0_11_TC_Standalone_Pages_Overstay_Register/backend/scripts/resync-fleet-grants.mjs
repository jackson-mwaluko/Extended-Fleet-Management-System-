/*
 * Re-sync fleet access grants to the current role bundles.
 * ───────────────────────────────────────────────────────
 * WHY: the fleet role bundles were updated so that Transport Managers and
 * Operations Managers can now add/update trucks & trailers, hook trailers and
 * bulk-import — but can NO LONGER create driver profiles (that stays with HR).
 * Users who were seeded/granted under the *old* bundles keep their old grants
 * until this script re-aligns them. Running it fixes the common
 *   "Missing fleet permission: fleet.vehicle.create"
 * error for existing Transport/Operations Manager accounts, and revokes the
 * driver-create permission from them.
 *
 * It also reports any Treasury grants held by non-Treasury roles so you can see,
 * at a glance, who can reach the Treasury module.
 *
 * USAGE (from the backend/ folder, where node_modules + Prisma live):
 *   node scripts/resync-fleet-grants.mjs           # dry-run: shows what WOULD change
 *   node scripts/resync-fleet-grants.mjs --apply   # actually writes the changes
 *
 * Safe to run repeatedly. SUPER_ADMIN is never touched (it bypasses grants).
 */
import { PrismaClient } from '@prisma/client';
import { FLEET_ROLE_BUNDLES } from '../src/config/fleetPermissions.js';

const prisma = new PrismaClient();
const APPLY = process.argv.includes('--apply');

// Which user.role maps to which fleet bundle.
const ROLE_TO_BUNDLE = {
  TRANSPORT_MANAGER: 'TRANSPORT_MANAGER',
  OPERATIONS_MANAGER: 'OPERATIONS_MANAGER',
  TRANSPORT_COORDINATOR: 'TRANSPORT_COORDINATOR',
  DRIVER: 'DRIVER',
};

// Roles that legitimately hold Treasury grants (everyone else is flagged).
const TREASURY_ROLES = new Set(['TREASURY', 'FINANCE_MANAGER', 'GENERAL_MANAGER', 'GCFO', 'GCEO', 'SUPER_ADMIN']);

const now = () => new Date();

async function resyncUser(user, bundleName, actorId, summary) {
  const target = new Set(FLEET_ROLE_BUNDLES[bundleName] || []);
  if (!target.size) return;

  // Company scope: reuse the companies the user already has grants in; if none,
  // fall back to the user's own company (null = group-wide).
  const existing = await prisma.fleetAccessGrant.findMany({ where: { userId: user.id }, select: { permission: true, companyId: true, isActive: true } });
  const companies = new Set(existing.filter((g) => g.isActive).map((g) => g.companyId ?? '∅'));
  if (!companies.size) companies.add(user.companyId ?? '∅');

  for (const companyKey of companies) {
    const companyId = companyKey === '∅' ? null : companyKey;

    // 1) Grant every permission in the current bundle (activate/create).
    for (const permission of target) {
      const hit = existing.find((g) => g.permission === permission && (g.companyId ?? '∅') === companyKey);
      if (hit?.isActive) continue;
      summary.granted.push(`${user.email || user.id} + ${permission}${companyId ? ' @company' : ' (group)'}`);
      if (APPLY) {
        await prisma.fleetAccessGrant.upsert({
          where: { userId_permission_companyId: { userId: user.id, permission, companyId } },
          update: { isActive: true, effectiveTo: null, grantedById: actorId, reason: 'Resync to updated bundle' },
          create: { userId: user.id, permission, companyId, grantedById: actorId, reason: 'Resync to updated bundle' },
        });
      }
    }
  }

  // 2) Revoke any ACTIVE grant not in the current bundle (e.g. fleet.driver.manage
  //    for Transport/Operations managers).
  for (const g of existing) {
    if (!g.isActive || target.has(g.permission)) continue;
    summary.revoked.push(`${user.email || user.id} − ${g.permission}`);
    if (APPLY) {
      await prisma.fleetAccessGrant.updateMany({
        where: { userId: user.id, permission: g.permission, companyId: g.companyId, isActive: true },
        data: { isActive: false, effectiveTo: now() },
      });
    }
  }
}

async function main() {
  console.log(`\n=== Fleet grant re-sync (${APPLY ? 'APPLY' : 'DRY-RUN'}) ===\n`);
  const superAdmin = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN' }, select: { id: true } });
  const actorId = superAdmin?.id || null;

  const summary = { granted: [], revoked: [] };
  for (const [role, bundle] of Object.entries(ROLE_TO_BUNDLE)) {
    const users = await prisma.user.findMany({ where: { role, isActive: true }, select: { id: true, email: true, companyId: true } });
    for (const user of users) await resyncUser(user, bundle, actorId, summary); // eslint-disable-line no-await-in-loop
  }

  console.log(`Grants to add/activate : ${summary.granted.length}`);
  summary.granted.forEach((l) => console.log('  + ' + l));
  console.log(`\nGrants to revoke       : ${summary.revoked.length}`);
  summary.revoked.forEach((l) => console.log('  - ' + l));

  // Treasury exposure report (informational — does not change anything).
  const treasuryGrants = await prisma.treasuryAccessGrant.findMany({
    where: { isActive: true },
    select: { permission: true, user: { select: { email: true, role: true } } },
  });
  const flagged = new Map();
  for (const g of treasuryGrants) {
    const role = g.user?.role;
    if (role && !TREASURY_ROLES.has(role)) {
      const key = `${g.user.email} (${role})`;
      flagged.set(key, (flagged.get(key) || 0) + 1);
    }
  }
  console.log(`\nTreasury grants held by non-Treasury roles: ${flagged.size} user(s)`);
  for (const [who, count] of flagged) console.log(`  ! ${who} — ${count} treasury permission(s)`);
  if (flagged.size) console.log('  (Review these in Treasury → Treasury Access. The seed does not grant Treasury to operational roles.)');

  console.log(`\n${APPLY ? 'Applied.' : 'Dry-run only. Re-run with --apply to write these changes.'}\n`);
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
