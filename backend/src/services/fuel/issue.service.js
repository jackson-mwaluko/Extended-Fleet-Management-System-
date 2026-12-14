/*
 * Recording fuel put into a truck: the one place a FuelTransaction is made
 * from a request, a TC on the road, the driver, Fuel Prep or a voucher. Depot
 * fills go through fuelDepot.service (stock out at average cost) and then
 * linkIssue() so they get the same station / logbook / prep links.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { assertCoordinatorTruck, isCoordinator } from '../fleet/coordinatorTrucks.js';
import { creditLeft, moneyConverter, stationByName } from './station.service.js';
import { checkStationCredit } from './stationAlerts.service.js';
import { assertPriceCurrent } from './monthlyPrice.service.js';

export const FUEL_PAYMENT_METHODS = ['FUEL_CARD', 'VOUCHER', 'CASH', 'DEPOT', 'ACCOUNT'];
export const paymentMethodOf = (v) => { const m = String(v || '').toUpperCase(); return FUEL_PAYMENT_METHODS.includes(m) ? m : null; };
const loadStateOf = (v) => (['LOADED', 'EMPTY'].includes(String(v || '').toUpperCase()) ? String(v).toUpperCase() : 'UNKNOWN');
const gauge = (v) => (v == null || v === '' ? null : Number(v));

/** Litres already issued on a trip, and its allocation. */
export async function tripFuelPosition(tripId) {
  if (!tripId) return null;
  const [trip, issued] = await Promise.all([
    prisma.trip.findUnique({ where: { id: tripId }, select: { fuelAllocationLitres: true } }),
    prisma.fuelTransaction.aggregate({ where: { tripId }, _sum: { litres: true } }),
  ]);
  const allocation = Number(trip?.fuelAllocationLitres || 0);
  return { allocation, issued: Number(issued?._sum?.litres || 0) };
}

/** The station for a fill: the one chosen, else a station with the typed name. */
async function resolveStation(companyId, b) {
  if (b.stationId) {
    const s = await prisma.fuelStation.findFirst({ where: { id: b.stationId, companyId } }).catch(() => null);
    if (!s) throw ApiError.badRequest('Station not found in this company');
    if (!s.isActive) throw ApiError.badRequest(`${s.name} is no longer active`);
    return s;
  }
  return b.stationName ? stationByName(companyId, b.stationName) : null;
}

/**
 * Record a fill. Same checks as before the Fuel module (coordinator's own
 * truck, trip fuel point, duplicates, card and voucher state, request claim),
 * plus the station and the tank gauge before and after.
 */
export async function recordFuelIssue({ companyId, input, user }) {
  const b = { ...input };
  if (b.litres == null || b.pricePerLitre == null) throw ApiError.badRequest('litres and pricePerLitre are required');
  let request = null;
  if (b.fuelRequestId) {
    request = await prisma.fuelRequest.findFirst({ where: { id: b.fuelRequestId, companyId } });
    if (!request) throw ApiError.badRequest('Fuel request was not found in this company');
    b.tripId = b.tripId || request.tripId;
    b.vehicleId = b.vehicleId || request.vehicleId;
    b.driverId = b.driverId || request.driverId;
    b.fuelPointId = b.fuelPointId || request.fuelPointId;
    b.loadState = b.loadState || request.loadState;
  }
  // The truck comes from the trip when only the trip is given.
  if (!b.vehicleId && b.tripId) b.vehicleId = (await prisma.trip.findFirst({ where: { id: b.tripId, companyId }, select: { vehicleId: true } }))?.vehicleId || null;
  // A Transport Coordinator issues fuel to their own trucks only.
  if (isCoordinator(user)) await assertCoordinatorTruck(user, b.vehicleId, 'You can issue fuel only to your own trucks');
  if (b.fuelPointId) {
    if (!b.tripId) throw ApiError.badRequest('A trip is required when selecting a trip fuel point');
    const point = await prisma.tripFuelPoint.findFirst({ where: { id: b.fuelPointId, tripId: b.tripId, companyId } });
    if (!point) throw ApiError.badRequest('Selected fuel point does not belong to this trip');
    if (!b.stationName) b.stationName = point.stationName || point.locationName;
    if (!b.stationId && point.stationId) b.stationId = point.stationId;
  }
  if (!(Number(b.litres) > 0) || !(Number(b.pricePerLitre) > 0)) throw ApiError.badRequest('Litres and price per litre must be greater than zero');
  const before = gauge(b.tankLevelBefore);
  const after = gauge(b.tankLevelAfter);
  if ((before != null && before < 0) || (after != null && after < 0)) throw ApiError.badRequest('Tank readings cannot be negative');
  const station = await resolveStation(companyId, b);
  if (station && !b.stationName) b.stationName = station.name;
  // A monthly-price station whose new price is overdue (7-day grace over) takes no fuel.
  await assertPriceCurrent(station);
  // Duplicate prevention: the same voucher or receipt is never recorded twice.
  // A fill with no voucher or receipt to identify it is a duplicate when the
  // same truck took the same litres within 10 minutes on the same trip; a fill
  // that carries its own voucher or receipt is judged by that alone, so a new
  // voucher on a later trip is never mistaken for the last trip's fill.
  const filledAt = b.filledAt ? new Date(b.filledAt) : new Date();
  const dupOr = [];
  if (b.voucherNumber) dupOr.push({ voucherNumber: String(b.voucherNumber) });
  if (b.receiptKey) dupOr.push({ receiptKey: String(b.receiptKey) });
  if (b.vehicleId && !b.voucherNumber && !b.receiptKey) dupOr.push({ vehicleId: b.vehicleId, tripId: b.tripId || null, litres: Number(b.litres), filledAt: { gte: new Date(filledAt.getTime() - 6e5), lte: new Date(filledAt.getTime() + 6e5) } });
  if (dupOr.length) {
    const dup = await prisma.fuelTransaction.findFirst({ where: { companyId, OR: dupOr }, select: { id: true } });
    if (dup) throw ApiError.conflict('This fuel transaction is already recorded (same voucher/receipt, or same truck, litres and time)');
  }
  // A card must be active; a voucher must be issued and unused, and is redeemed by this fill.
  let card = null;
  if (b.fuelCardId || b.fuelCardNumber) {
    const last4 = String(b.fuelCardNumber || '').replace(/\D/g, '').slice(-4);
    card = await prisma.fuelCard.findFirst({ where: { companyId, ...(b.fuelCardId ? { id: b.fuelCardId } : { cardLast4: last4 }) } }).catch(() => null);
    if (b.fuelCardId && !card) throw ApiError.badRequest('Fuel card not found');
    if (card && card.status !== 'ACTIVE') throw ApiError.badRequest(`Fuel card ****${card.cardLast4} is ${card.status.toLowerCase()}`);
  }
  let voucher = null;
  if (b.voucherNumber) {
    voucher = await prisma.fuelVoucher.findUnique({ where: { companyId_number: { companyId, number: String(b.voucherNumber).trim() } } }).catch(() => null);
    if (voucher && voucher.status !== 'ISSUED') throw ApiError.conflict(`Voucher ${voucher.number} is ${voucher.status.toLowerCase()}`);
    if (voucher?.expiresAt && voucher.expiresAt < new Date()) throw ApiError.conflict(`Voucher ${voucher.number} has expired`);
  }
  const pos = await tripFuelPosition(b.tripId);
  const isAdditional = b.isAdditional === true || !!request?.isAdditional || !!(pos && pos.allocation > 0 && pos.issued >= pos.allocation);
  const total = Number(b.litres) * Number(b.pricePerLitre);
  // Fuel on a station's credit account comes off its credit: refuse a fill the credit left cannot cover.
  const onAccount = (paymentMethodOf(b.paymentMethod) || request?.paymentMethod) === 'ACCOUNT';
  const fillCcy = String(b.currency || station?.currency || 'TZS').toUpperCase();
  if (onAccount && station?.creditLimit != null) {
    const stationCcy = String(station.currency || 'TZS').toUpperCase();
    const f = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
    // A fill in another currency comes off the credit at Finance's rate on the fill date.
    let charge = total;
    if (fillCcy !== stationCcy) {
      const convert = await moneyConverter(companyId)(stationCcy);
      charge = convert(total, fillCcy, filledAt);
      if (charge == null) throw ApiError.badRequest(`No exchange rate from ${fillCcy} to ${stationCcy}, so this fill cannot come off ${station.name}'s credit (kept in ${stationCcy}). Finance sets rates under Settings → Revenue currency, or issue in ${stationCcy}.`);
    }
    const left = await creditLeft(station);
    if (left != null && charge > left + 0.005) {
      const also = fillCcy !== stationCcy ? ` (${f(total)} ${fillCcy})` : '';
      throw ApiError.badRequest(`Not enough credit at ${station.name}: ${f(Math.max(0, left))} ${stationCcy} left, this fill is ${f(charge)} ${stationCcy}${also}. Pay the station or use another payment method.`);
    }
  }
  // Claim the voucher first, atomically, so two fills can never use it.
  if (voucher) {
    const claimed = await prisma.fuelVoucher.updateMany({ where: { id: voucher.id, status: 'ISSUED' }, data: { status: 'REDEEMED', redeemedAt: new Date() } });
    if (!claimed.count) throw ApiError.conflict(`Voucher ${voucher.number} has just been used`);
  }
  // Claim the fuel request (move it to RECONCILED) the same way, so one request
  // can only ever be reconciled once, even when two people submit together.
  let requestClaimed = false;
  if (b.fuelRequestId) {
    const claimed = await prisma.fuelRequest.updateMany({ where: { id: b.fuelRequestId, companyId, status: { in: ['REQUESTED', 'APPROVED', 'ISSUED'] } }, data: { status: 'RECONCILED' } });
    if (claimed.count !== 1) {
      if (voucher) await prisma.fuelVoucher.update({ where: { id: voucher.id }, data: { status: 'ISSUED', redeemedAt: null } }).catch(() => null);
      throw ApiError.conflict('This fuel request has already been reconciled or was rejected');
    }
    requestClaimed = true;
  }
  const row = await prisma.fuelTransaction.create({ data: {
    companyId, fuelRequestId: b.fuelRequestId || null, tripId: b.tripId || null, vehicleId: b.vehicleId || null, driverId: b.driverId || null,
    fuelPointId: b.fuelPointId || null, loadState: loadStateOf(b.loadState),
    litres: b.litres, pricePerLitre: b.pricePerLitre, totalAmount: total.toFixed(2), currency: fillCcy,
    stationName: b.stationName || null, stationId: station?.id || null, tankLevelBefore: before, tankLevelAfter: after,
    odometer: b.odometer ?? null, receiptKey: b.receiptKey || null, voucherNumber: b.voucherNumber || null,
    gpsLat: b.gpsLat ?? null, gpsLng: b.gpsLng ?? null, createdById: user.id,
    filledAt, paymentMethod: paymentMethodOf(b.paymentMethod) || (card ? 'FUEL_CARD' : voucher ? 'VOUCHER' : null) || request?.paymentMethod || null,
    fuelCardNumber: card ? `****${card.cardLast4}` : (b.fuelCardNumber ? `****${String(b.fuelCardNumber).replace(/\D/g, '').slice(-4)}` : null),
    fuelCardId: card?.id || null, voucherId: voucher?.id || null,
    supplierName: b.supplierName || card?.provider || voucher?.provider || station?.brand || null, isAdditional,
  } }).catch(async (err) => {
    if (voucher) await prisma.fuelVoucher.update({ where: { id: voucher.id }, data: { status: 'ISSUED', redeemedAt: null } }).catch(() => null);
    if (requestClaimed && request) await prisma.fuelRequest.updateMany({ where: { id: request.id, status: 'RECONCILED' }, data: { status: request.status } }).catch(() => null);
    throw err;
  });
  if (voucher) await prisma.fuelVoucher.update({ where: { id: voucher.id }, data: { fuelTransactionId: row.id } }).catch(() => null);
  // Share the reading with the workshop: the truck's odometer only ever moves forward.
  if (row.vehicleId && row.odometer != null && Number(row.odometer) > 0) {
    await prisma.vehicle.updateMany({ where: { id: row.vehicleId, OR: [{ currentOdometer: null }, { currentOdometer: { lt: row.odometer } }] }, data: { currentOdometer: row.odometer } }).catch(() => null);
  }
  await linkIssue(row, { prepId: b.prepId || null });
  if (onAccount && station?.creditLimit != null) checkStationCredit(station.id).catch(() => null);
  return row;
}

/**
 * After any fill: mark the truck's prepared fuel as issued, and attach a
 * typed logbook fill for the same truck and litres (within a day) so the fill
 * is counted once.
 */
export async function linkIssue(txn, { prepId = null } = {}) {
  if (!txn) return;
  // Links are a convenience: a failure here must never undo the fill itself.
  try {
    const prepWhere = prepId ? { id: prepId, companyId: txn.companyId, status: 'PREPARED' }
      : txn.tripId ? { companyId: txn.companyId, tripId: txn.tripId, status: 'PREPARED' } : null;
    if (prepWhere) await prisma.fuelPrep.updateMany({ where: prepWhere, data: { status: 'ISSUED', fuelTransactionId: txn.id } });
  } catch { /* the prep stays PREPARED and can be closed by hand */ }
  try {
    if (!txn.vehicleId) return;
    const at = new Date(txn.filledAt || Date.now()).getTime();
    const entry = await prisma.vehicleLogbookEntry.findFirst({
      where: { vehicleId: txn.vehicleId, type: 'FUEL', fuelTransactionId: null, fuelLitres: Number(txn.litres), entryDate: { gte: new Date(at - 864e5), lte: new Date(at + 864e5) } },
      orderBy: { entryDate: 'asc' },
      select: { id: true },
    });
    if (entry) await prisma.vehicleLogbookEntry.updateMany({ where: { id: entry.id, fuelTransactionId: null }, data: { fuelTransactionId: txn.id } });
  } catch { /* unlinked logbook fills are still flagged by mergeLogbook's own checks */ }
}
