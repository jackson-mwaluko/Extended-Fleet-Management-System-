/*
 * Driver advances on a trip: issued, settled against mileage, recovered.
 *
 * Cash advanced to a driver on a trip (trip expense Driver advance / Driver
 * allowance, once approved) is part of the driver's mileage, not an extra cost:
 * each mileage leg is paid less what was advanced (tripMileage.service.js). When
 * the advances come to more than the trip's mileage, the driver owes the
 * difference. Finance recovers it — cash handed back (with a reference and
 * proof) or deducted from the driver's pay — and the trip's books settle.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { ADVANCE_CODES } from '../finance/tripMileage.service.js';

const ADVANCE_COUNTS = ['FINANCE_APPROVED', 'APPROVED', 'SENT_TO_TREASURY', 'PAID'];
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
export const RECOVERY_METHODS = ['CASH_RETURNED', 'PAYROLL'];

/**
 * Pure: a trip's advance position. Advances and recoveries in shillings only
 * (mileage is paid in TZS). `final` = both legs are due (the trip is done), so
 * an excess is owed by the driver rather than waiting for the return leg.
 */
export function settlementOf({ trip, advances = [], earnings = [], recoveries = [] }) {
  const tzs = (r) => String(r.currency || 'TZS').toUpperCase() === 'TZS';
  const advanced = round2(advances.filter(tzs).filter((a) => ADVANCE_COUNTS.includes(a.status)).reduce((s, a) => s + Number(a.amount || 0), 0));
  const mileage = round2(Number(trip.mileageAllowance || 0) + Number(trip.returnMileageAllowance || 0));
  const settled = round2(earnings.reduce((s, e) => s + Math.min(Number(e.advanceDeducted || 0), Number(e.amount || 0)), 0));
  const recovered = round2(recoveries.filter(tzs).reduce((s, r) => s + Number(r.amount || 0), 0));
  const final = ['COMPLETED', 'CLOSED'].includes(String(trip.status).toUpperCase());
  // Not yet covered by mileage: still to be settled by the return leg, or owed back.
  const open = round2(Math.max(0, advanced - settled - recovered));
  const owedByDriver = final ? open : round2(Math.max(0, advanced - mileage - recovered));
  return { currency: 'TZS', advanced, mileage, settled, recovered, open, owedByDriver, final };
}

/** A trip's advance position, loaded. */
export async function tripAdvanceSettlement(tripId, db = prisma) {
  const trip = await db.trip.findUnique({ where: { id: tripId }, select: { id: true, number: true, companyId: true, driverId: true, status: true, mileageAllowance: true, returnMileageAllowance: true, deletedAt: true } });
  if (!trip || trip.deletedAt) throw ApiError.notFound('Trip not found');
  const [advances, earnings, recoveries] = await Promise.all([
    db.tripExpense.findMany({ where: { tripId, categoryCode: { in: ADVANCE_CODES } }, select: { id: true, amount: true, currency: true, status: true, expenseDate: true, createdAt: true, paidAt: true, paymentReference: true } }),
    db.fleetEarning.findMany({ where: { tripId, source: 'TRIP_MILEAGE' }, select: { kind: true, amount: true, advanceDeducted: true, status: true } }),
    db.driverAdvanceRecovery.findMany({ where: { tripId }, orderBy: { recoveredAt: 'desc' } }),
  ]);
  return { trip, ...settlementOf({ trip, advances, earnings, recoveries }), advances, recoveries };
}

const period = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

/**
 * Record money recovered from the driver against the trip's excess advance.
 * CASH_RETURNED needs a reference and proof (and moves money into the account
 * named); PAYROLL raises a one-off (or instalment) deduction on the driver's pay.
 */
export async function recordAdvanceRecovery(tripId, body, actor, now = new Date()) {
  const st = await tripAdvanceSettlement(tripId);
  const method = String(body.method || '').toUpperCase();
  if (!RECOVERY_METHODS.includes(method)) throw ApiError.badRequest('Choose how it was recovered: cash returned or from pay');
  if (!(st.owedByDriver > 0)) throw ApiError.conflict('The driver owes nothing on this trip\'s advances');
  const amount = round2(body.amount ?? st.owedByDriver);
  if (!(amount > 0)) throw ApiError.badRequest('Enter the amount recovered');
  if (amount > st.owedByDriver + 0.005) throw ApiError.badRequest(`The driver owes ${st.owedByDriver.toLocaleString('en-US')} TZS on this trip; you cannot recover more`);
  const reference = String(body.reference || '').trim() || null;
  const evidenceKey = String(body.evidenceKey || '').trim() || null;
  const accountId = body.accountId ? String(body.accountId) : null;
  if (method === 'CASH_RETURNED' && (!reference || !evidenceKey)) throw ApiError.badRequest('Cash returned needs the receipt reference and proof (receipt or deposit slip)');

  let employeeId = null;
  if (method === 'PAYROLL') {
    const driver = await prisma.driverProfile.findUnique({ where: { id: st.trip.driverId }, select: { employeeId: true } });
    if (!driver?.employeeId) throw ApiError.badRequest('The driver is not linked to an employee, so it cannot be taken from pay');
    employeeId = driver.employeeId;
  }
  const instalments = Math.max(1, Math.min(12, parseInt(body.instalments, 10) || 1));

  return prisma.$transaction(async (tx) => {
    const rec = await tx.driverAdvanceRecovery.create({ data: {
      companyId: st.trip.companyId, tripId, driverId: st.trip.driverId, amount, currency: 'TZS', method,
      reference, evidenceKey, accountId: method === 'CASH_RETURNED' ? accountId : null, note: String(body.note || '').trim() || null,
      recoveredAt: now, recordedById: actor.id,
    } });
    if (method === 'CASH_RETURNED' && accountId) {
      const { recordCashMovement } = await import('../../controllers/finance/cashController.js');
      await recordCashMovement(tx, {
        companyId: st.trip.companyId, accountId, direction: 'IN', amount, currency: 'TZS', txnDate: now,
        description: `Driver advance returned · ${st.trip.number} · ref ${reference}`.slice(0, 250), reference, sourceType: 'ADVANCE_RECOVERY', sourceId: rec.id, userId: actor.id,
      });
    }
    if (method === 'PAYROLL') {
      const monthly = Math.ceil((amount / instalments) * 100) / 100;
      await tx.employeeDeductionAssignment.create({ data: {
        companyId: st.trip.companyId, employeeId, code: 'ADVANCE_TRIP', name: `Trip advance ${st.trip.number}`.slice(0, 80),
        method: 'FIXED', frequency: instalments === 1 ? 'ONE_TIME' : 'INSTALMENT', amount: instalments === 1 ? amount : monthly,
        totalAmount: instalments === 1 ? null : amount, startPeriod: period(now), priority: 150,
        reason: `Advance beyond the mileage on trip ${st.trip.number}`, sourceType: 'ADVANCE', sourceId: rec.id, createdById: actor.id,
      } });
    }
    return rec;
  });
}
