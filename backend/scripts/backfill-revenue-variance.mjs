import 'dotenv/config';
import prisma from '../src/config/prisma.js';
import { revenueVariance } from '../src/utils/revenue.js';

// Fills currency and expected-vs-actual revenue on offloading records created
// before those fields existed, from the trip's expected revenue (set at
// loading), actual revenue and tonnes. Run after migration
// 20261017150000_revenue_currency_and_variance.
// Read-only by default; pass --apply to write. Optional --company=<companyId>.
const apply = process.argv.includes('--apply');
const companyId = process.argv.find((arg) => arg.startsWith('--company='))?.slice('--company='.length);
try {
  const rows = await prisma.offloadingRecord.findMany({
    where: { ...(companyId ? { companyId } : {}), revenueVarianceReason: null, offloadedDate: { not: null } },
    select: {
      id: true, tripId: true, actualRevenue: true, offloadedTonnes: true,
      trip: { select: { number: true, currency: true, expectedRevenue: true, actualRevenue: true, loadedTonnes: true } },
    },
  });
  const counts = {};
  for (const r of rows) {
    if (!r.trip) continue;
    const actual = r.actualRevenue ?? r.trip.actualRevenue;
    const check = revenueVariance({
      expectedRevenue: r.trip.expectedRevenue,
      actualRevenue: actual,
      loadedTonnage: r.trip.loadedTonnes,
      deliveredTonnage: r.offloadedTonnes,
    });
    counts[check.revenueVarianceReason] = (counts[check.revenueVarianceReason] || 0) + 1;
    console.log(`${apply ? 'set ' : 'would set'} ${r.trip.number}: ${check.revenueVarianceReason}${check.revenueVariance != null ? ` ${check.revenueVariance} ${r.trip.currency}` : ''}`);
    if (!apply) continue;
    await prisma.offloadingRecord.update({
      where: { id: r.id },
      data: { ...check, actualRevenue: actual ?? null, currency: actual == null ? null : r.trip.currency },
    });
  }
  console.log(`${rows.length} offloading records · ${JSON.stringify(counts)}${apply ? '' : ' · dry run (pass --apply to write)'}`);
} finally {
  await prisma.$disconnect();
}
