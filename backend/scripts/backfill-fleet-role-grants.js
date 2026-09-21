/**
 * One-off backfill: users created through the normal "create user" / "edit
 * user" flows never had their Fleet access bundle granted for any role other
 * than DRIVER (that flow only started auto-granting Fleet access in this
 * change). This finds every active user whose role owns a Fleet bundle and
 * grants it, scoped to whatever company/companies the user is already tied
 * to. Safe to re-run — grantFleetRoleBundle upserts.
 *
 * Usage: node backend/scripts/backfill-fleet-role-grants.js
 */
import prisma from '../src/config/prisma.js';
import { hasFleetRoleBundle } from '../src/config/fleetPermissions.js';
import { grantFleetRoleBundle } from '../src/services/fleet/driverIdentity.service.js';
import { resolveFleetCompanyTargetsForUser } from '../src/utils/fleetCompanyScope.js';

async function main() {
  const actor = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN', isActive: true }, select: { id: true } });
  if (!actor) throw new Error('No active SUPER_ADMIN found to attribute these grants to');

  const users = await prisma.user.findMany({
    where: { isActive: true, role: { not: 'DRIVER' } },
    select: {
      id: true, email: true, role: true, companyId: true, allCompanies: true,
      companies: { select: { id: true } },
    },
    orderBy: { email: 'asc' },
  });

  const candidates = users.filter((u) => hasFleetRoleBundle(u.role));
  console.log(`${candidates.length} active user(s) hold a role with a Fleet bundle (out of ${users.length} active users).`);

  let fixed = 0;
  const skipped = [];

  for (const user of candidates) {
    // eslint-disable-next-line no-await-in-loop
    const target = await resolveFleetCompanyTargetsForUser(user);
    if (target.mode === 'none') {
      skipped.push(`${user.email} (${user.role}) — no company on the user or their Employee record`);
      continue; // eslint-disable-line no-continue
    }
    if (target.mode === 'all') {
      // eslint-disable-next-line no-await-in-loop
      await grantFleetRoleBundle(user.id, user.role, null, actor.id);
    } else {
      for (const companyId of target.ids) {
        // eslint-disable-next-line no-await-in-loop
        await grantFleetRoleBundle(user.id, user.role, companyId, actor.id);
      }
    }
    fixed += 1;
    console.log(`Granted ${user.role} bundle to ${user.email} (${target.mode === 'all' ? 'all companies' : `${target.ids.length} compan${target.ids.length === 1 ? 'y' : 'ies'}`})`);
  }

  console.log('\n--- Summary ---');
  console.log(`Fixed: ${fixed}`);
  console.log(`Skipped: ${skipped.length}`);
  if (skipped.length) {
    console.log('\nThe following users need a company assigned (via Users → Edit) before they can be granted Fleet access — re-run this script afterward:');
    for (const line of skipped) console.log(` - ${line}`);
  }
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(async () => { await prisma.$disconnect(); });
