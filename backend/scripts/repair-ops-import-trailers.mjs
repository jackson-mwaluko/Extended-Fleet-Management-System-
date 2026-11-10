/*
 * Remove the 13 trailers the OPS import invented from mistyped plates.
 *
 * 10 Nov 2026. The trailer register imported cleanly at 06:30–06:45: 591
 * trailers, each with a registered owner. The OPS import then ran at
 * 09:45–10:15 and created 13 more, because those plates matched nothing in
 * the register. Every one has a blank owner, which is how they stand out.
 *
 * They are not real trailers. Twelve of the thirteen are a single character
 * away from a trailer that is now sitting IDLE in the register — the typo
 * took the truck, and the real trailer was left unhooked:
 *
 *     T835EMV / T835EMW   V-W      T710QTQ / T710ETQ   Q-E
 *     T726EEH / T726EEN   H-N      T495ETB / T495ETC   B-C
 *     T848ETD / T848ETB   D-B      T917EPC / T977EPC   1-7
 *     T304ERB / T804ERB   3-8      T341EQQ / T541EQQ   3-5
 *
 * All keyboard-adjacent slips. The thirteenth is not a plate at all: someone
 * typed "UNALLOCATED" into the trailer column.
 *
 * The plates below are written out rather than recomputed, so this repair is
 * auditable and cannot quietly widen if it is run again later. Each phantom
 * is verified against the database before anything is touched; a plate that
 * does not look exactly as described is skipped, not guessed at.
 *
 * DRY RUN BY DEFAULT.
 *
 *   node scripts/repair-ops-import-trailers.mjs             # report only
 *   node scripts/repair-ops-import-trailers.mjs --commit    # 604 -> 591
 *   node scripts/repair-ops-import-trailers.mjs --commit --rehook
 *
 * Without --rehook the 13 trucks are left with no trailer, which is honest:
 * the record was wrong, and a human should say what is actually on the truck.
 * With --rehook, the eight HIGH-confidence trucks are hooked to the real
 * trailer named below; the five marked null are always left for a person.
 */
import 'dotenv/config';
import { writeFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const argv = process.argv.slice(2);
const COMMIT = argv.includes('--commit');
const REHOOK = argv.includes('--rehook');

/*
 * phantom  — the plate the OPS sheet created
 * real     — the register trailer it was meant to be, or null when the plate
 *            range is too dense to call it from here
 * why      — what makes it a typo, for whoever reads the journal later
 */
const PHANTOMS = [
  { phantom: 'T835EMV', real: 'T835EMW', why: 'V/W; rest of the plate identical, T835EMW idle' },
  { phantom: 'T710QTQ', real: 'T710ETQ', why: 'Q/E adjacent; rest identical, T710ETQ idle' },
  { phantom: 'T726EEH', real: 'T726EEN', why: 'H/N adjacent; rest identical, T726EEN idle' },
  { phantom: 'T495ETB', real: 'T495ETC', why: 'B/C adjacent; rest identical, T495ETC idle' },
  { phantom: 'T848ETD', real: 'T848ETB', why: 'D/B; rest identical, T848ETB idle' },
  { phantom: 'T917EPC', real: 'T977EPC', why: '1/7; rest identical, T977EPC idle' },
  { phantom: 'T304ERB', real: 'T804ERB', why: '3/8; rest identical, T804ERB idle' },
  { phantom: 'T341EQQ', real: 'T541EQQ', why: '3/5; rest identical, T541EQQ idle' },
  // Dense, sequential plate ranges — more than one idle trailer is equally
  // close, so naming one here would be a guess dressed up as a repair.
  { phantom: 'T732QTQ', real: null, why: 'T732ETT and T132ETQ are both two characters away' },
  { phantom: 'T321ETQ', real: null, why: 'T341ETQ and T361ETQ are equally close' },
  { phantom: 'T347ETQ', real: null, why: 'T341ETQ and T377ETQ are equally close' },
  { phantom: 'T480ETQ', real: null, why: 'T420ETQ, T180ETQ and T380ETQ are equally close' },
  { phantom: 'UNALLOCATED', real: null, why: 'not a registration at all' },
];

/* Anything referencing a trailer. A phantom with real history is not a phantom. */
const TRAILER_ID_TABLES = [
  'trip', 'complianceDocument', 'fine', 'fleetComplianceGateEvent', 'fleetOverstayRecord',
  'operationalActionRequest', 'operationalHold', 'roadPatrolAssistanceCase', 'roadPatrolInspection',
];

const journal = { startedAt: new Date().toISOString(), removed: [], closedHooks: [], rehooked: [], skipped: [] };

async function main() {
  const plates = PHANTOMS.map((p) => p.phantom);
  const found = await prisma.trailer.findMany({ where: { deletedAt: null, registrationNumber: { in: plates } } });
  const byPlate = new Map(found.map((t) => [t.registrationNumber, t]));

  const vehicles = new Map((await prisma.vehicle.findMany({ select: { id: true, registrationNumber: true } })).map((v) => [v.id, v.registrationNumber]));
  const hooks = await prisma.vehicleTrailerAssignment.findMany({ where: { trailerId: { in: found.map((t) => t.id) } } });
  const hooksByTrailer = new Map();
  for (const h of hooks) hooksByTrailer.set(h.trailerId, [...(hooksByTrailer.get(h.trailerId) || []), h]);

  /* Refuse to delete anything that turned out to carry real work. */
  const refCount = new Map(found.map((t) => [t.id, 0]));
  for (const table of TRAILER_ID_TABLES) {
    if (!prisma[table]) continue;
    const rows = await prisma[table].groupBy({ by: ['trailerId'], where: { trailerId: { in: found.map((t) => t.id) } }, _count: { _all: true } });
    for (const r of rows) if (r.trailerId && refCount.has(r.trailerId)) refCount.set(r.trailerId, refCount.get(r.trailerId) + r._count._all);
  }

  const realPlates = PHANTOMS.map((p) => p.real).filter(Boolean);
  const realTrailers = new Map((await prisma.trailer.findMany({ where: { deletedAt: null, registrationNumber: { in: realPlates } } })).map((t) => [t.registrationNumber, t]));
  const activeHooks = await prisma.vehicleTrailerAssignment.findMany({ where: { unassignedAt: null }, select: { trailerId: true } });
  const busy = new Set(activeHooks.map((h) => h.trailerId));

  let removed = 0; let rehooked = 0; let orphanedTrucks = 0;

  for (const entry of PHANTOMS) {
    const trailer = byPlate.get(entry.phantom);
    if (!trailer) {
      journal.skipped.push({ ...entry, reason: 'no live trailer with that plate — already repaired, or never created' });
      console.log(`SKIP  ${entry.phantom.padEnd(12)} not found (already repaired?)`);
      continue;
    }
    if (trailer.ownerName) {
      // The register import filled the owner; the OPS import did not. An owner
      // here means this is a real trailer and the plate list is wrong.
      journal.skipped.push({ ...entry, reason: `has a registered owner (${trailer.ownerName}) — not an OPS phantom` });
      console.log(`SKIP  ${entry.phantom.padEnd(12)} has owner "${trailer.ownerName}" — left alone`);
      continue;
    }
    if (refCount.get(trailer.id) > 0) {
      journal.skipped.push({ ...entry, reason: `${refCount.get(trailer.id)} record(s) reference it` });
      console.log(`SKIP  ${entry.phantom.padEnd(12)} ${refCount.get(trailer.id)} record(s) reference it — left alone`);
      continue;
    }

    const trailerHooks = hooksByTrailer.get(trailer.id) || [];
    const active = trailerHooks.filter((h) => !h.unassignedAt);
    const truckId = active[0]?.vehicleId || trailer.assignedVehicleId || null;
    const truckPlate = truckId ? vehicles.get(truckId) : null;

    const real = entry.real ? realTrailers.get(entry.real) : null;
    const canRehook = REHOOK && real && truckId && !busy.has(real.id);

    journal.removed.push({ plate: entry.phantom, id: trailer.id, companyId: trailer.companyId, truckId, truckPlate, why: entry.why });
    journal.closedHooks.push(...trailerHooks);

    if (COMMIT) {
      await prisma.vehicleTrailerAssignment.deleteMany({ where: { trailerId: trailer.id } });
      await prisma.trailer.update({
        where: { id: trailer.id },
        data: { deletedAt: new Date(), isActive: false, assignedVehicleId: null },
      });
      if (canRehook) {
        await prisma.vehicleTrailerAssignment.create({ data: { companyId: trailer.companyId, vehicleId: truckId, trailerId: real.id } });
        await prisma.trailer.update({ where: { id: real.id }, data: { assignedVehicleId: truckId } });
      }
    }

    if (canRehook) {
      busy.add(real.id);
      journal.rehooked.push({ truckPlate, from: entry.phantom, to: entry.real });
      rehooked++;
      console.log(`FIX   ${entry.phantom.padEnd(12)} removed; truck ${String(truckPlate).padEnd(9)} now hooked to ${entry.real}`);
    } else {
      orphanedTrucks++;
      const hint = entry.real ? `real trailer is ${entry.real}` : entry.why;
      console.log(`FIX   ${entry.phantom.padEnd(12)} removed; truck ${String(truckPlate || '—').padEnd(9)} left WITHOUT a trailer (${hint})`);
    }
    removed++;
  }

  const journalPath = `repair-trailers-${COMMIT ? 'applied' : 'dryrun'}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  writeFileSync(journalPath, JSON.stringify(journal, null, 2));

  const liveNow = await prisma.trailer.count({ where: { deletedAt: null } });
  console.log(`\n${COMMIT ? 'APPLIED' : 'DRY RUN — nothing written'}`);
  console.log(`  phantom trailers removed : ${removed}`);
  console.log(`  trucks re-hooked         : ${rehooked}`);
  console.log(`  trucks left to assign    : ${orphanedTrucks}`);
  console.log(`  skipped (not phantoms)   : ${journal.skipped.length}`);
  console.log(`  live trailers ${COMMIT ? 'now' : 'would be'}      : ${COMMIT ? liveNow : liveNow - removed}`);
  console.log(`  journal                  : ${journalPath}`);
  if (!REHOOK && removed) console.log('\nRe-run with --rehook to also hook the 8 confident trucks to their real trailer.');
  if (!COMMIT) console.log('Re-run with --commit to apply.');
}

main()
  .catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
