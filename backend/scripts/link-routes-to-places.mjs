import 'dotenv/config';
import prisma from '../src/config/prisma.js';
import { linkRoutesToPlaces } from '../src/services/fleet/routePlaces.service.js';

// One-off: link each existing route's origin and destination to its place (Location).
// Read-only by default: prints what would be linked and which names have no place yet.
//   --apply            save the links that match by name
//   --create-missing   with --apply, also create places for names nobody has entered yet
//   --company=<id>     limit to one company
const arg = (name) => process.argv.includes(name);
const companyId = process.argv.find((a) => a.startsWith('--company='))?.slice('--company='.length) || null;
const apply = arg('--apply');
const createMissing = arg('--create-missing');
try {
  const report = await linkRoutesToPlaces({ companyId, apply, createMissing });
  console.log(`${apply ? 'APPLIED' : 'DRY RUN'}: ${report.routes} route(s) without place links.`);
  console.log(`  ${report.linked.length} route(s) ${apply ? 'linked' : 'would be linked'} by name.`);
  for (const l of report.linked) console.log(`    ✓ ${l.route}`);
  if (report.created.length) {
    console.log(`  ${report.created.length} place(s) created:`);
    for (const c of report.created) console.log(`    + ${c.name}`);
  }
  if (report.missing.length) {
    console.log(`  ${report.missing.length} end(s) with no matching place${createMissing ? '' : ' (re-run with --apply --create-missing to create them, or add them first)'}:`);
    for (const m of report.missing) console.log(`    ? ${m.route} — ${m.end}: "${m.name}"`);
  }
} finally {
  await prisma.$disconnect();
}
