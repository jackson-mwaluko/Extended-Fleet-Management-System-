import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';

const D = (n) => new Decimal(n || 0);

// Compute profitability for one trip: revenue (from TripBilling, else route
// mileageRate × distance) minus all attributable costs (fuel, driver earnings,
// expenses, driver-responsible fines, workshop for the trip).
export async function tripProfitability(tripId) {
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
  if (!billing && route?.mileageRate) revenue = distance.mul(D(route.mileageRate));

  const fuelCost = fuel.reduce((s, r) => s.plus(D(r.totalAmount)), D(0));
  const earningCost = earnings.reduce((s, r) => s.plus(D(r.amount)), D(0));
  const expenseCost = expenses.reduce((s, r) => s.plus(D(r.amount)), D(0));
  const fineCost = fines.reduce((s, r) => s.plus(D(r.amount)), D(0));
  const totalCost = fuelCost.plus(earningCost).plus(expenseCost).plus(fineCost);
  const margin = revenue.minus(totalCost);
  const marginPct = revenue.gt(0) ? margin.div(revenue).mul(100) : D(0);
  const costPerKm = distance.gt(0) ? totalCost.div(distance) : D(0);

  return {
    tripId, number: trip.number, distanceKm: distance.toFixed(1), currency: billing?.currency || 'TZS',
    revenue: revenue.toFixed(2),
    costs: { fuel: fuelCost.toFixed(2), earnings: earningCost.toFixed(2), expenses: expenseCost.toFixed(2), fines: fineCost.toFixed(2), total: totalCost.toFixed(2) },
    margin: margin.toFixed(2), marginPercent: marginPct.toFixed(1), costPerKm: costPerKm.toFixed(2), profitable: margin.gte(0),
  };
}

export default { tripProfitability };
