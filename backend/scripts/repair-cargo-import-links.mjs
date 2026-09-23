import 'dotenv/config';
import prisma from '../src/config/prisma.js';
import { matchesLegacyLoadingSource } from '../src/services/fleet/cargoImportSource.service.js';

// Read-only by default. --apply only attaches uniquely identified saved source
// rows to their trips; it never invents clients or changes movement details.
const companyId = process.argv.find((arg) => arg.startsWith('--company='))?.slice('--company='.length);
if (!companyId) throw new Error('Provide --company=<companyId>');
try {
  const [trips, vehicles, sources, batches] = await Promise.all([
    prisma.trip.findMany({ where: { companyId, tripKind: 'CARGO_MOVEMENT', deletedAt: null }, include: {
      loadingRecords: { where: { recordSource: 'CARGO_MOVEMENT' }, take: 1 },
    } }),
    prisma.vehicle.findMany({ where: { companyId }, select: { id: true, registrationNumber: true } }),
    prisma.cargoImportBatchRow.findMany({ where: { batch: { companyId, kind: 'LOADING', status: { in: ['COMMITTED', 'PENDING'] } } },
      include: { batch: { select: { companyId: true, createdAt: true, committedAt: true } } } }),
    prisma.cargoImportBatch.findMany({ where: { companyId, kind: 'LOADING' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
  ]);
  // An interrupted old import may remain PENDING after committing some trips.
  // A subsequent batch gives it a conservative end boundary for recovery.
  for (const row of sources) {
    if (!row.batch.committedAt) {
      row.batch.committedAt = batches.find((batch) => batch.createdAt > row.batch.createdAt)?.createdAt || null;
    }
  }
  const vehicleMap = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const candidates = sources.filter((row) => !row.tripId && !row.errors?.length).map((row) => ({
    row, matches: trips.filter((trip) => matchesLegacyLoadingSource(trip, vehicleMap.get(trip.vehicleId), row)),
  }));
  const pairs = candidates.filter(({ matches }) => matches.length === 1).filter(({ matches }) =>
    candidates.filter((candidate) => candidate.matches.some((trip) => trip.id === matches[0].id)).length === 1
    && !sources.some((row) => row.tripId === matches[0].id));
  const summary = {
    mode: process.argv.includes('--apply') ? 'apply' : 'preview',
    totalTrips: trips.length, missingClientIds: trips.filter((t) => !t.clientId).length,
    alreadyLinked: sources.filter((r) => r.tripId).length,
    safeLinks: pairs.length,
    recoveredClients: pairs.filter(({ row, matches }) => !matches[0].clientId && row.sourceData?.client).length,
    unmatchedOrAmbiguous: candidates.length - pairs.length,
    examples: pairs.filter(({ matches }) => ['T970EMR', 'T586ERA'].includes(vehicleMap.get(matches[0].vehicleId)))
      .map(({ row, matches }) => ({ truck: vehicleMap.get(matches[0].vehicleId), client: row.sourceData.client })),
  };
  if (process.argv.includes('--apply')) {
    const changes = await prisma.$transaction(pairs.map(({ row, matches }) => prisma.cargoImportBatchRow.updateMany({
      where: { id: row.id, tripId: null, batch: { companyId, kind: 'LOADING', status: { in: ['COMMITTED', 'PENDING'] } } },
      data: { tripId: matches[0].id },
    })));
    summary.updated = changes.reduce((total, result) => total + result.count, 0);
  }
  console.log(JSON.stringify(summary, null, 2));
} catch (error) {
  console.error(JSON.stringify({ error: error.code || error.name }));
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
