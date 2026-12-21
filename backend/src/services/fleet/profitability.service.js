/*
 * Fleet's view of a trip's profit. It is Finance's trip P&L (see
 * services/finance/tripFinance.service.js), so Fleet and Finance never show
 * different figures for the same trip: revenue from the invoice (else what
 * the delivered trip bills, else the expected revenue), every approved cost,
 * the frozen baseline, and whether the figures are still provisional.
 */
import { tripProfit } from '../finance/tripFinance.service.js';

const f2 = (n) => Number(n || 0).toFixed(2);

export async function tripProfitability(tripId, { display = null } = {}) {
  const p = await tripProfit(tripId, { currency: display?.currency || null });
  if (!p) return null;
  const src = p.costBySource || {};
  const fuel = Number(p.costGroups?.FUEL || 0);
  const earnings = Number(src.DRIVER_EARNING || 0);
  const fines = Number(p.costGroups?.FINES || 0);
  const total = Number(p.totalCost || 0);
  const revenue = Number(p.revenue || 0);
  const margin = revenue - total;
  return {
    tripId, number: p.number, distanceKm: Number(p.distanceKm || 0).toFixed(1),
    currency: p.currency,
    revenue: f2(revenue), revenueSource: p.revenueSource,
    costs: { fuel: f2(fuel), earnings: f2(earnings), expenses: f2(total - fuel - earnings - fines), fines: f2(fines), total: f2(total) },
    margin: f2(margin), marginPercent: revenue > 0 ? ((margin / revenue) * 100).toFixed(1) : '0.0',
    costPerKm: Number(p.distanceKm) > 0 ? (total / Number(p.distanceKm)).toFixed(2) : '0.00',
    profitable: margin >= 0,
    baseline: p.baseline, vsBaseline: p.vsBaseline, provisional: p.provisional, provisionalReasons: p.provisionalReasons,
  };
}

export default { tripProfitability };
