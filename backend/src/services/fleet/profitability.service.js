import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import { convertAmount } from '../../utils/displayCurrency.js';

const D = (n) => new Decimal(n || 0);

// Compute profitability for one trip: revenue (from TripBilling, else the
// revenue recorded at offload, else route mileageRate × distance) minus all
// attributable costs (fuel, driver earnings, expenses, company fines).
// Costs are recorded in TZS. With a display currency, revenue and costs are
// converted with the viewer's rate so the margin compares like with like.
export async function tripProfitability(tripId, { display = null } = {}) {
  const trip = await prisma.trip.findUnique({ where: { id: tripId } });
  if (!trip) return null;

  const [billing, route, fuel, earnings, expenses, fines] = await Promise.all([
    prisma.tripBilling.findUnique({ where: { tripId } }).catch(() => null),
    trip.routeId ? prisma.route.findUnique({ where: { id: trip.routeId } }).catch(() => null) : null,
    prisma.fuelTransaction.findMany({ where: { tripId }, select: { totalAmount: true } }),
    prisma.fleetEarning.findMany({ where: { tripId }, select: { amount: true } }),
    prisma.tripExpense.findMany({ where: { tripId }, select: { amount: true } }),
    prisma.fine.findMany({ where: { tripId, responsibleParty: 'COMPANY' }, select: { amount: true } }),
  ]);

  const distance = D(trip.standardDistanceKm || route?.distanceKm || 0);
  let revenue = billing ? D(billing.revenue) : D(0);
  let revenueCurrency = billing?.currency || 'TZS';
  if (!billing && trip.actualRevenue != null) { revenue = D(trip.actualRevenue); revenueCurrency = trip.currency || 'USD'; }
  else if (!billing && route?.mileageRate) revenue = distance.mul(D(route.mileageRate));

  const toDisplay = (value, from) => {
    if (!display) return value;
    const converted = convertAmount(value.toNumber(), from, display);
    return converted == null ? value : D(converted);
  };
  const convertible = !display || convertAmount(1, revenueCurrency, display) != null;
  revenue = toDisplay(revenue, revenueCurrency);
  const cost = (rows, key) => toDisplay(rows.reduce((s, r) => s.plus(D(r[key])), D(0)), 'TZS');

  const fuelCost = cost(fuel, 'totalAmount');
  const earningCost = cost(earnings, 'amount');
  const expenseCost = cost(expenses, 'amount');
  const fineCost = cost(fines, 'amount');
  const totalCost = fuelCost.plus(earningCost).plus(expenseCost).plus(fineCost);
  const margin = revenue.minus(totalCost);
  const marginPct = revenue.gt(0) ? margin.div(revenue).mul(100) : D(0);
  const costPerKm = distance.gt(0) ? totalCost.div(distance) : D(0);

  return {
    tripId, number: trip.number, distanceKm: distance.toFixed(1),
    currency: display && convertible ? display.currency : revenueCurrency,
    revenue: revenue.toFixed(2),
    costs: { fuel: fuelCost.toFixed(2), earnings: earningCost.toFixed(2), expenses: expenseCost.toFixed(2), fines: fineCost.toFixed(2), total: totalCost.toFixed(2) },
    margin: margin.toFixed(2), marginPercent: marginPct.toFixed(1), costPerKm: costPerKm.toFixed(2), profitable: margin.gte(0),
  };
}

export default { tripProfitability };
