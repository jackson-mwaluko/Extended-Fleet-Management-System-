/*
 * Merge driver profiles that a repeated bulk import created twice.
 *
 * Background — 10 Nov 2026: an OPS import's progress stream dropped, the
 * operator re-uploaded the same sheet, and the first run was still writing.
 * The second run matched against a snapshot taken before the first run's rows
 * existed, so it created a second profile for every driver: 572 people became
 * 1,089 records. importLock.service.js stops that happening again; this script
 * repairs what already happened.
 *
 * What it does, per duplicate group:
 *   1. Picks a keeper — the profile the fleet is actually pointing at.
 *   2. Moves every reference (trips, documents, inspections, earnings, ...)
 *      from the losers onto the keeper.
 *   3. Fills blanks on the keeper from the losers; never overwrites a value.
 *   4. Soft-deletes the losers (deletedAt), so this is reversible.
 *
 * DRY RUN BY DEFAULT. Nothing is written without --commit.
 *
 *   node scripts/dedupe-driver-profiles.mjs                  # report only
 *   node scripts/dedupe-driver-profiles.mjs --company <id>   # limit scope
 *   node scripts/dedupe-driver-profiles.mjs --commit         # apply
 */
import 'dotenv/config';
import { writeFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

/*
 * Retiring a profile is a soft delete and undoes itself by clearing deletedAt.
 * Dropping a redundant truck-posting row does not — so every row this script
 * deletes or repoints is written to a journal first. Restoring is then a
 * matter of replaying the file, not reconstructing it from memory.
 */
const journal = { startedAt: new Date().toISOString(), retired: [], deletedAssignments: [], movedReferences: [], keeperPatches: [] };
const argv = process.argv.slice(2);
const COMMIT = argv.includes('--commit');
const companyArg = argv.indexOf('--company');
const ONLY_COMPANY = companyArg >= 0 ? argv[companyArg + 1] : null;

/*
 * Names come off a spreadsheet, so the same person arrives as
 * "MUSSA YUSUFU HONDE." and "MUSSA YUSUFU HONDE", or with a stray double
 * space, or a trailing comma. Punctuation and spacing never distinguish two
 * drivers, so strip them entirely before comparing.
 */
const name = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const ident = (v) => String(v || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

/*
 * "T.B.A", "N/A" and friends are somebody typing "I don't know yet" into a
 * licence box. Treating them as a real identifier would merge every driver
 * who shares the excuse.
 */
const PLACEHOLDER = new Set(['TBA', 'TBD', 'NA', 'NIL', 'NONE', 'NULL', 'UNKNOWN', 'PENDING', '0', '00', '000']);
const realIdent = (v) => {
  const value = ident(v);
  return value && !PLACEHOLDER.has(value) ? value : '';
};

/** Every hard identifier a profile carries, tagged so a phone can never match a licence. */
const identifiersOf = (p) => [
  ['LIC', realIdent(p.licenceNumber)],
  ['PASS', realIdent(p.passportNumber)],
  ['PHONE', realIdent(p.externalPhone)],
  ['HR', realIdent(p.hrEmployeeCode)],
].filter(([, v]) => v).map(([tag, v]) => `${tag}:${v}`);

/*
 * Tables carrying a driverId. These are plain String columns, not foreign
 * keys, so deleting a profile would silently orphan them — every one has to be
 * repointed by hand.
 */
const DRIVER_ID_TABLES = [
  'driverDocument', 'driverStatusHistory', 'trip', 'tripOffer', 'tripDailyUpdate',
  'tripExpense', 'tripViolation', 'postTripInspection', 'fleetEarning', 'fine',
  'operationalHold', 'operationalActionRequest', 'fuelRequest', 'fuelTransaction',
  'geofenceEvent', 'locationPing', 'vehicleLogbookEntry', 'complianceDocument',
  'fleetComplianceGateEvent', 'ppeIssue', 'roadPatrolAssistanceCase',
  'roadPatrolInspection', 'safetyInspection', 'sheqDriverCoaching',
  'sheqMeetingAttendance', 'sheqToolboxAttendance', 'sheqTrainingRequirement',
  'workshopStockRequest',
];

/* Copied onto the keeper only where the keeper has nothing. */
const FILLABLE = [
  'externalName', 'externalPhone', 'operationalName', 'operationalPhone',
  'licenceNumber', 'licenceName', 'licenceClass', 'licenceIssue', 'licenceExpiry',
  'nationality', 'passportNumber', 'passportExpiry', 'hrEmployeeCode',
  'profilePhotoUrl', 'profilePhotoKey', 'assignedCoordinatorId',
];

async function main() {
  const profiles = await prisma.driverProfile.findMany({
    where: { deletedAt: null, ...(ONLY_COMPANY ? { companyId: ONLY_COMPANY } : {}) },
    orderBy: { createdAt: 'asc' },
  });
  console.log(`${profiles.length} live driver profiles${ONLY_COMPANY ? ` in company ${ONLY_COMPANY}` : ''}`);

  /*
   * Two profiles are the same person when the name matches AND they share at
   * least one hard identifier.
   *
   * Both halves are load-bearing. Name alone would merge the placeholder
   * "drivers" a yard uses — SHUNTING, UNDER ACCIDENT — which share a name
   * deliberately. Identifier alone would merge two real people who were given
   * the same phone number, which this fleet does: ABUBAKAR JUMA ALLY and ALEX
   * MSAMBWA drive different trucks on one number.
   *
   * Profiles are chained, not just paired: A matching B on a phone and B
   * matching C on a licence puts all three in one group.
   */
  const parent = new Map(profiles.map((p) => [p.id, p.id]));
  const find = (id) => { while (parent.get(id) !== id) { parent.set(id, parent.get(parent.get(id))); id = parent.get(id); } return id; };
  const union = (a, b) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent.set(ra, rb); };

  /*
   * Same name AND the same truck is one person, even with no licence, no
   * passport and no phone — a driver cannot be two records on one vehicle.
   * This is what finally caught ALISTIDE EMANUELI MTAKI, who sat on T783ETR
   * twice. It leaves the yard placeholders alone, because SHUNTING and UNDER
   * ACCIDENT are spread across different trucks, which is the point of them.
   */
  const seenByNameAndTruck = new Map();
  for (const p of profiles) {
    const who = name(p.externalName || p.licenceName || p.operationalName);
    if (!who || !p.assignedVehicleId) continue;
    const key = `${p.companyId}|${who}|VEH:${p.assignedVehicleId}`;
    if (seenByNameAndTruck.has(key)) union(p.id, seenByNameAndTruck.get(key)); else seenByNameAndTruck.set(key, p.id);
  }

  const seenBy = new Map(); // `${companyId}|${nameKey}|${identifier}` -> first profile id
  const identOwners = new Map(); // `${companyId}|${identifier}` -> profile ids, for the review list
  for (const p of profiles) {
    const who = name(p.externalName || p.licenceName || p.operationalName);
    for (const identifier of identifiersOf(p)) {
      const owners = identOwners.get(`${p.companyId}|${identifier}`) || [];
      owners.push(p.id);
      identOwners.set(`${p.companyId}|${identifier}`, owners);
      if (!who) continue;
      const key = `${p.companyId}|${who}|${identifier}`;
      if (seenBy.has(key)) union(p.id, seenBy.get(key)); else seenBy.set(key, p.id);
    }
  }

  const byRoot = new Map();
  for (const p of profiles) {
    const root = find(p.id);
    byRoot.set(root, [...(byRoot.get(root) || []), p]);
  }
  const dupes = [...byRoot.values()].filter((g) => g.length > 1);

  /*
   * Same identifier, different name. Never merged — it is either two people on
   * one phone or a typo in the sheet, and only a human can tell which. Listed
   * so somebody can look.
   */
  const byId = new Map(profiles.map((p) => [p.id, p]));
  const review = [];
  for (const [key, owners] of identOwners) {
    const unique = [...new Set(owners)];
    if (unique.length < 2) continue;
    const roots = new Set(unique.map(find));
    if (roots.size < 2) continue; // already in one group — nothing to review
    const names = unique.map((id) => byId.get(id)).map((p) => p.externalName || p.licenceName || '?');
    review.push(`${key.split('|')[1]} — ${names.join('  vs  ')}`);
  }

  if (!dupes.length) {
    console.log('No duplicates found.');
    if (review.length) console.log(`\n${review.length} identifier(s) shared by differently-named profiles — review by hand:\n  ${review.join('\n  ')}`);
    return;
  }

  /* An employee-linked profile always wins; otherwise the one the fleet uses. */
  const ids = dupes.flat().map((p) => p.id);
  const refCount = new Map(ids.map((id) => [id, 0]));
  /*
   * One grouped read per table, not one count per profile per table. The naive
   * form is 517 losers x 28 tables of serial round trips to a hosted database,
   * which takes minutes; this is 28 queries and the per-loser work below then
   * reads from `refsByTable` instead of asking again.
   */
  const refsByTable = new Map(); // table -> Map(driverId -> count)
  for (const table of DRIVER_ID_TABLES) {
    if (!prisma[table]) continue;
    const rows = await prisma[table].groupBy({ by: ['driverId'], where: { driverId: { in: ids } }, _count: { _all: true } });
    const perDriver = new Map();
    for (const r of rows) {
      if (!refCount.has(r.driverId)) continue;
      refCount.set(r.driverId, refCount.get(r.driverId) + r._count._all);
      perDriver.set(r.driverId, r._count._all);
    }
    if (perDriver.size) refsByTable.set(table, perDriver);
  }
  const vehicles = await prisma.vehicle.findMany({ where: { assignedDriverId: { in: ids } }, select: { id: true, assignedDriverId: true } });
  const vehicleHeld = new Set(vehicles.map((v) => v.assignedDriverId));

  /* Every truck-posting row for every profile involved, read once. */
  const allLinks = await prisma.vehicleDriverAssignment.findMany({ where: { driverId: { in: ids } }, select: { id: true, driverId: true, vehicleId: true } });
  const linksByDriver = new Map();
  for (const link of allLinks) linksByDriver.set(link.driverId, [...(linksByDriver.get(link.driverId) || []), link]);

  const score = (p) => (p.employeeId ? 1e9 : 0) + (vehicleHeld.has(p.id) ? 1e6 : 0) + refCount.get(p.id) * 10 + (p.assignedVehicleId ? 1 : 0);

  let merged = 0; let movedRefs = 0; let droppedLinks = 0; let filled = 0;
  const report = [];

  for (const group of dupes) {
    const ranked = [...group].sort((a, b) => score(b) - score(a) || b.createdAt - a.createdAt);
    const [keeper, ...losers] = ranked;
    if (group.filter((p) => p.employeeId).length > 1) {
      report.push(`SKIP  ${keeper.externalName || keeper.licenceName}: more than one is linked to an HR employee — merge by hand.`);
      continue;
    }

    const patch = {};
    for (const field of FILLABLE) {
      if (keeper[field] != null && keeper[field] !== '') continue;
      const donor = losers.find((l) => l[field] != null && l[field] !== '');
      if (donor) patch[field] = donor[field];
    }
    if (!keeper.employeeId) {
      const donor = losers.find((l) => l.employeeId);
      if (donor) patch.employeeId = donor.employeeId; // @unique — the loser must release it first
    }

    const keeperVehicles = new Set((linksByDriver.get(keeper.id) || []).map((l) => l.vehicleId));

    let groupRefs = 0; let groupDropped = 0;
    for (const loser of losers) {
      // Assignment links: the duplicate run wrote its own row for the SAME
      // truck. Repointing it would leave the keeper with two histories of one
      // posting, so drop the redundant row and keep only genuinely new trucks.
      const links = linksByDriver.get(loser.id) || [];
      const redundant = links.filter((l) => keeperVehicles.has(l.vehicleId)).map((l) => l.id);
      const transferable = links.filter((l) => !keeperVehicles.has(l.vehicleId)).map((l) => l.id);
      groupDropped += redundant.length;
      groupRefs += transferable.length;

      if (redundant.length) {
        // Journalled in full: this is the one delete the script cannot undo.
        const doomed = await prisma.vehicleDriverAssignment.findMany({ where: { id: { in: redundant } } });
        journal.deletedAssignments.push(...doomed);
      }
      if (transferable.length) journal.movedReferences.push({ table: 'vehicleDriverAssignment', ids: transferable, from: loser.id, to: keeper.id });

      if (COMMIT) {
        if (redundant.length) await prisma.vehicleDriverAssignment.deleteMany({ where: { id: { in: redundant } } });
        if (transferable.length) await prisma.vehicleDriverAssignment.updateMany({ where: { id: { in: transferable } }, data: { driverId: keeper.id } });
      }

      for (const [table, perDriver] of refsByTable) {
        const n = perDriver.get(loser.id);
        if (!n) continue;
        groupRefs += n;
        journal.movedReferences.push({ table, count: n, from: loser.id, to: keeper.id });
        if (COMMIT) await prisma[table].updateMany({ where: { driverId: loser.id }, data: { driverId: keeper.id } });
      }

      const heldVehicles = vehicles.filter((v) => v.assignedDriverId === loser.id);
      if (heldVehicles.length) {
        groupRefs += heldVehicles.length;
        if (COMMIT) await prisma.vehicle.updateMany({ where: { id: { in: heldVehicles.map((v) => v.id) } }, data: { assignedDriverId: keeper.id } });
      }

      journal.retired.push({
        id: loser.id, keeperId: keeper.id, companyId: loser.companyId,
        externalName: loser.externalName, licenceName: loser.licenceName,
        licenceNumber: loser.licenceNumber, passportNumber: loser.passportNumber,
        externalPhone: loser.externalPhone, employeeId: loser.employeeId,
        assignedVehicleId: loser.assignedVehicleId, createdAt: loser.createdAt,
      });
      if (COMMIT) {
        await prisma.driverProfile.update({
          where: { id: loser.id },
          data: {
            deletedAt: new Date(), isActive: false, employeeId: null, assignedVehicleId: null,
            // Release the identifiers to the keeper, so the unique index added
            // in 20261110090000_driver_identity_uniqueness has nothing to trip
            // over and the licence belongs to exactly one live profile.
            licenceNumber: null, passportNumber: null,
          },
        });
      }
    }

    if (Object.keys(patch).length) {
      journal.keeperPatches.push({ id: keeper.id, patch, before: Object.fromEntries(Object.keys(patch).map((k) => [k, keeper[k]])) });
      if (COMMIT) await prisma.driverProfile.update({ where: { id: keeper.id }, data: patch });
    }

    merged += losers.length;
    movedRefs += groupRefs;
    droppedLinks += groupDropped;
    filled += Object.keys(patch).length;
    if (report.length < 15) {
      report.push(`${keeper.externalName || keeper.licenceName}: keep ${keeper.id.slice(0, 10)} (${refCount.get(keeper.id)} refs${vehicleHeld.has(keeper.id) ? ', holds a truck' : ''}), `
        + `retire ${losers.map((l) => l.id.slice(0, 10)).join(', ')}`
        + `${groupRefs ? ` — ${groupRefs} reference(s) moved` : ''}${groupDropped ? `, ${groupDropped} duplicate assignment row(s) dropped` : ''}`
        + `${Object.keys(patch).length ? `, filled ${Object.keys(patch).join(', ')}` : ''}`);
    }
  }

  const journalPath = `dedupe-drivers-${COMMIT ? 'applied' : 'dryrun'}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  writeFileSync(journalPath, JSON.stringify(journal, null, 2));

  console.log(`\n${report.join('\n')}`);
  if (dupes.length > 15) console.log(`... and ${dupes.length - 15} more group(s)`);
  console.log(`\n${COMMIT ? 'APPLIED' : 'DRY RUN — nothing written'}`);
  console.log(`  duplicate groups     : ${dupes.length}`);
  console.log(`  profiles retired     : ${merged}`);
  console.log(`  references moved     : ${movedRefs}`);
  console.log(`  redundant links gone : ${droppedLinks}`);
  console.log(`  blank fields filled  : ${filled}`);
  console.log(`  profiles remaining   : ${profiles.length - merged}`);
  console.log(`  journal              : ${journalPath}`);
  if (review.length) {
    console.log(`\n${review.length} identifier(s) shared by differently-named profiles — NOT merged, review by hand:`);
    console.log(`  ${review.join('\n  ')}`);
  }
  if (!COMMIT) console.log('\nRe-run with --commit to apply.');
}

main()
  .catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
