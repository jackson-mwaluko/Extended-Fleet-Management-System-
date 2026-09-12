import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';

const D = (n) => new Decimal(n || 0);

// Aggregate headline fleet KPIs for a company scope (a Prisma where clause).
export async function fleetAnalytics(scope) {
  const [vehicles, trips, fuel, earnings, expenses, fines, completedTrips] = await Promise.all([
    prisma.vehicle.findMany({ where: scope, select: { id: true, status: true, currentOdometer: true, kmPerLitre: true } }),
    prisma.trip.count({ where: scope }),
    prisma.fuelTransaction.findMany({ where: scope, select: { totalAmount: true, litres: true } }),
    prisma.fleetEarning.aggregate({ where: scope, _sum: { amount: true } }).catch(() => ({ _sum: {} })),
    prisma.tripExpense.aggregate({ where: scope, _sum: { amount: true } }).catch(() => ({ _sum: {} })),
    prisma.fine.aggregate({ where: scope, _sum: { amount: true } }).catch(() => ({ _sum: {} })),
    prisma.trip.count({ where: { ...scope, status: 'COMPLETED' } }),
  ]);

  const fuelSpend = fuel.reduce((s, r) => s.plus(D(r.totalAmount)), D(0));
  const fuelLitres = fuel.reduce((s, r) => s.plus(D(r.litres)), D(0));
  const byStatus = {};
  for (const v of vehicles) byStatus[v.status] = (byStatus[v.status] || 0) + 1;
  const utilisation = vehicles.length ? Math.round(((byStatus.IN_TRANSIT || 0) + (byStatus.ASSIGNED || 0)) / vehicles.length * 100) : 0;

  return {
    vehicles: vehicles.length,
    vehiclesByStatus: byStatus,
    utilisationPercent: utilisation,
    trips,
    completedTrips,
    fuel: { spend: fuelSpend.toFixed(2), litres: fuelLitres.toFixed(2), transactions: fuel.length },
    driverEarnings: D(earnings._sum?.amount).toFixed(2),
    tripExpenses: D(expenses._sum?.amount).toFixed(2),
    fines: D(fines._sum?.amount).toFixed(2),
    totalOperatingCost: fuelSpend.plus(D(earnings._sum?.amount)).plus(D(expenses._sum?.amount)).plus(D(fines._sum?.amount)).toFixed(2),
  };
}

export default { fleetAnalytics };
