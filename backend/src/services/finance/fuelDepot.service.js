/*
 * Company fuel depots. A bulk delivery is stock (inventory), never a truck
 * expense; fuel becomes a truck's cost only when it is issued to the truck,
 * at the depot's weighted average cost, as an ordinary FuelTransaction
 * (paymentMethod DEPOT) — so trip, truck and route costing need nothing new
 * and nothing is counted twice. Dip readings book shrinkage or gains.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { D, round2 } from './money.js';

/** New balance and weighted average cost after litres in at unitCost. */
export function receiveInto({ balanceL, avgCost }, litres, unitCost) {
  const bal = D(balanceL);
  const inL = D(litres);
  const newBal = bal.plus(inL);
  const value = bal.mul(D(avgCost)).plus(inL.mul(D(unitCost)));
  return { balanceL: round2(newBal), avgCost: newBal.gt(0) ? Number(value.div(newBal).toDecimalPlaces(4)) : Number(unitCost) };
}

/** Issue litres out: the balance drops, the average cost stays. */
export function issueFrom({ balanceL, avgCost }, litres) {
  const out = D(litres);
  if (out.gt(D(balanceL))) throw ApiError.badRequest(`Only ${round2(balanceL)} L in the depot`);
  return { balanceL: round2(D(balanceL).minus(out)), avgCost: Number(avgCost), cost: round2(out.mul(D(avgCost))) };
}

/** A dip reading's difference from the book balance (− = loss). */
export const dipVariance = (balanceL, dipL) => round2(D(dipL).minus(D(balanceL)));

const SERIAL = { isolationLevel: 'Serializable' };

async function withRetry(fn, attempts = 3) {
  for (let i = 0; i < attempts; i += 1) {
    try { return await fn(); } catch (e) { if (e?.code !== 'P2034' || i === attempts - 1) throw e; }
  }
  return null;
}

async function lockedDepot(tx, depotId, companyId) {
  const depot = await tx.fuelDepot.findUnique({ where: { id: depotId } });
  if (!depot || depot.companyId !== companyId) throw ApiError.notFound('Depot not found');
  if (!depot.isActive) throw ApiError.badRequest('This depot is closed');
  return depot;
}

/** Bulk delivery into the depot. */
export function receiveFuel({ companyId, depotId, litres, unitCost, currency, movedAt = new Date(), supplierName, supplierBillId, reference, note, userId }) {
  if (!(Number(litres) > 0) || !(Number(unitCost) > 0)) throw ApiError.badRequest('Litres and cost per litre must be greater than zero');
  return withRetry(() => prisma.$transaction(async (tx) => {
    const depot = await lockedDepot(tx, depotId, companyId);
    if (currency && currency !== depot.currency) throw ApiError.badRequest(`The depot is kept in ${depot.currency}`);
    if (depot.capacityL && D(depot.balanceL).plus(D(litres)).gt(D(depot.capacityL))) throw ApiError.badRequest(`That would exceed the tank capacity of ${Number(depot.capacityL)} L`);
    const next = receiveInto(depot, litres, unitCost);
    await tx.fuelDepot.update({ where: { id: depot.id }, data: { balanceL: next.balanceL, avgCost: next.avgCost } });
    return tx.fuelDepotMovement.create({
      data: {
        companyId, depotId, type: 'RECEIPT', movedAt, litres: Number(litres), unitCost: Number(unitCost), totalCost: round2(D(litres).mul(D(unitCost))),
        balanceAfterL: next.balanceL, avgCostAfter: next.avgCost, supplierName: supplierName || null, supplierBillId: supplierBillId || null, reference: reference || null, note: note || null, createdById: userId,
      },
    });
  }, SERIAL));
}

/** Fill a truck from the depot: stock out, and the truck's fuel transaction at average cost. */
// purpose WORKSHOP (with workshopJobId): fuel for a job card's road test or engine run, kept apart from trip fuel.
export function issueFuel({ companyId, depotId, litres, vehicleId, tripId = null, driverId = null, odometer = null, movedAt = new Date(), reference, note, userId, purpose = 'TRIP', workshopJobId = null }) {
  if (!(Number(litres) > 0)) throw ApiError.badRequest('Litres must be greater than zero');
  if (!vehicleId) throw ApiError.badRequest('Choose the truck being filled');
  return withRetry(() => prisma.$transaction(async (tx) => {
    const depot = await lockedDepot(tx, depotId, companyId);
    const vehicle = await tx.vehicle.findFirst({ where: { id: vehicleId, companyId }, select: { id: true } });
    if (!vehicle) throw ApiError.badRequest('Truck not found in this company');
    let trip = null;
    if (tripId) {
      trip = await tx.trip.findFirst({ where: { id: tripId, companyId }, select: { id: true, driverId: true } });
      if (!trip) throw ApiError.badRequest('Trip not found in this company');
    }
    const next = issueFrom(depot, litres);
    await tx.fuelDepot.update({ where: { id: depot.id }, data: { balanceL: next.balanceL } });
    const txn = await tx.fuelTransaction.create({
      data: {
        companyId, tripId: trip?.id || null, vehicleId, driverId: driverId || trip?.driverId || null,
        litres: Number(litres), pricePerLitre: round2(depot.avgCost), totalAmount: next.cost, currency: depot.currency,
        stationName: depot.name, odometer: odometer ?? null, voucherNumber: reference || null, filledAt: movedAt,
        paymentMethod: 'DEPOT', depotId: depot.id, supplierName: depot.name,
        purpose: purpose === 'WORKSHOP' ? 'WORKSHOP' : 'TRIP', workshopJobId: purpose === 'WORKSHOP' ? workshopJobId : null,
        // Issued from the company's own stock: the issue note is the evidence.
        reconciled: true, reconciledAt: new Date(), reconciledById: userId, reconcileNote: 'Issued from depot stock',
        createdById: userId,
      },
    });
    const movement = await tx.fuelDepotMovement.create({
      data: {
        companyId, depotId, type: 'ISSUE', movedAt, litres: -Number(litres), unitCost: Number(depot.avgCost), totalCost: -next.cost,
        balanceAfterL: next.balanceL, avgCostAfter: Number(depot.avgCost), fuelTransactionId: txn.id, vehicleId, tripId: trip?.id || null,
        reference: reference || null, note: note || null, createdById: userId,
      },
    });
    return { movement, transaction: txn };
  }, SERIAL));
}

/** Record a physical dip; the difference to the book balance is booked at average cost. */
export function recordDip({ companyId, depotId, dipReadingL, movedAt = new Date(), note, userId }) {
  if (!(Number(dipReadingL) >= 0)) throw ApiError.badRequest('Enter the litres measured in the tank');
  return withRetry(() => prisma.$transaction(async (tx) => {
    const depot = await lockedDepot(tx, depotId, companyId);
    const diff = dipVariance(depot.balanceL, dipReadingL);
    if (diff !== 0 && !String(note || '').trim()) throw ApiError.badRequest(`The tank is ${Math.abs(diff)} L ${diff < 0 ? 'short' : 'over'}: explain the difference`);
    await tx.fuelDepot.update({ where: { id: depot.id }, data: { balanceL: Number(dipReadingL) } });
    return tx.fuelDepotMovement.create({
      data: {
        companyId, depotId, type: 'DIP_ADJUSTMENT', movedAt, litres: diff, unitCost: Number(depot.avgCost), totalCost: round2(D(diff).mul(D(depot.avgCost))),
        balanceAfterL: Number(dipReadingL), avgCostAfter: Number(depot.avgCost), dipReadingL: Number(dipReadingL), note: note || null, createdById: userId,
      },
    });
  }, SERIAL));
}
