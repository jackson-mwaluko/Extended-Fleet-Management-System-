import 'dotenv/config';
import prisma from '../src/config/prisma.js';
import { revenueForTrip } from '../src/services/fleet/cargoRate.service.js';

// Fills actual revenue on offloaded trips that were offloaded through the
// driver/TC daily update or trip offloading paths, which used to skip pricing.
// Read-only by default; pass --apply to write. Optional --company=<companyId>.
const apply = process.argv.includes('--apply');
const companyId = process.argv.find((arg) => arg.startsWith('--company='))?.slice('--company='.length);
try {
  const trips = await prisma.trip.findMany({
    where: {
      ...(companyId ? { companyId } : {}),
      deletedAt: null,
      actualRevenue: null,
      offloadedTonnes: { not: null },
      status: { in: ['OFFLOADING', 'OFFLOADED', 'DELIVERED', 'RETURN_JOURNEY', 'CLOSED', 'COMPLETED'] },
    },
  });
  let priced = 0;
  let skipped = 0;
  for (const trip of trips) {
    const result = await revenueForTrip(trip, Number(trip.offloadedTonnes));
    if (!result) { skipped += 1; console.log(`skip  ${trip.number}: no matching rate`); continue; }
    priced += 1;
    console.log(`${apply ? 'set ' : 'would set'} ${trip.number}: ${result.revenue} ${trip.currency || result.tripPatch.currency || ''}`);
    if (!apply) continue;
    await prisma.$transaction(async (tx) => {
      await tx.trip.update({ where: { id: trip.id }, data: { ...result.tripPatch, actualRevenue: result.revenue } });
      const offload = await tx.offloadingRecord.findFirst({ where: { tripId: trip.id }, orderBy: { createdAt: 'desc' } });
      if (offload && offload.actualRevenue == null) {
        await tx.offloadingRecord.update({ where: { id: offload.id }, data: { actualRevenue: result.revenue } });
      }
    });
  }
  console.log(`\n${trips.length} offloaded trips without revenue · ${priced} priced · ${skipped} without a rate${apply ? '' : ' · dry run, pass --apply to write'}`);
} finally {
  await prisma.$disconnect();
}
