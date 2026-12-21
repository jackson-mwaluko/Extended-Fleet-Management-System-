/*
 * Driver mileage as a real trip cost. A trip's mileage allowance (worked out
 * from its route's leg allowances when it was set up) is recorded as a driver
 * earning, already approved:
 *
 *   outbound (ONGOING_MILEAGE) when the trip is loaded (Finance releases it
 *                              before the journey may start: tripStart.service),
 *   return   (RETURN_MILEAGE)  when the trip is completed or closed.
 *
 * When the journey starts the TC confirms whether the driver has been paid:
 * paid mileage is posted as PAID (payTripMileage); otherwise it stands as owed
 * to the driver until Finance pays it.
 *
 * One earning per leg per trip, tagged source = TRIP_MILEAGE. While unpaid it
 * follows corrections to the allowance; once paid it is never touched.
 *
 * Approval is Finance's alone, once: a new earning waits at MANAGER_APPROVED
 * (agreed with the trip plan) for Finance. Finance's release approves and pays
 * it in one step — with a payment reference and proof — or, when Treasury runs
 * the company's payments, approves it into the Treasury queue. Either way the
 * driver is paid the leg less what was advanced on the trip.
 *
 * Cash advances given to the driver on the trip are recorded as trip
 * expenses (Driver advance / Driver allowance). They are part of the mileage,
 * not an extra cost: they are deducted from what the driver is still owed
 * (advanceDeducted) and left out of the trip's costs (see loadCostLines).
 */
import prisma from '../../config/prisma.js';
import logger from '../../config/logger.js';

export const MILEAGE_SOURCE = 'TRIP_MILEAGE';
// Trip expense categories that are cash advanced to the driver against mileage.
export const ADVANCE_CODES = ['DRIVER_ADVANCE', 'DRIVER_ALLOWANCE'];
// From loading on, the outbound mileage is due: Finance releases it before the truck may leave.
export const OUTBOUND_DONE = ['LOADED', 'DEPARTED', 'IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'ARRIVED', 'OFFLOADING', 'OFFLOADED', 'DELIVERED', 'RETURN_JOURNEY', 'COMPLETED', 'CLOSED'];
export const RETURN_DONE = ['COMPLETED', 'CLOSED'];
const SETTLED = ['PAID', 'SENT_TO_TREASURY'];
// An advance counts against mileage once it is approved (it is then, or soon, in the driver's hands).
const ADVANCE_COUNTS = ['FINANCE_APPROVED', 'APPROVED', 'SENT_TO_TREASURY', 'PAID'];
// A new mileage earning waits for Finance's single approval.
export const AWAITING_FINANCE = 'MANAGER_APPROVED';

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

/** Which legs are due, and for how much, given the trip as it stands. */
export function mileageLegs(trip) {
  return [
    { kind: 'ONGOING_MILEAGE', label: 'Outbound mileage', amount: round2(trip.mileageAllowance), due: OUTBOUND_DONE.includes(trip.status) },
    { kind: 'RETURN_MILEAGE', label: 'Return mileage', amount: round2(trip.returnMileageAllowance), due: RETURN_DONE.includes(trip.status) },
  ];
}

/** Spread the advances over the legs, outbound first; each leg takes at most its own amount. */
export function allocateAdvances(advanced, legs) {
  let left = round2(advanced);
  return legs.map((leg) => {
    const take = Math.max(0, Math.min(left, Number(leg.amount || 0)));
    left = round2(left - take);
    return round2(take);
  });
}

/**
 * Bring a trip's mileage earnings in line with its status, allowances and
 * advances. Returns { created, updated, removed }. Never throws to callers
 * that pass { quiet: true }.
 */
export async function syncTripMileage(tripId, { actorId = null, client = prisma } = {}) {
  const out = { created: 0, updated: 0, removed: 0 };
  const trip = await client.trip.findUnique({
    where: { id: tripId },
    select: { id: true, number: true, companyId: true, driverId: true, status: true, deletedAt: true, mileageAllowance: true, returnMileageAllowance: true },
  });
  if (!trip) return out;
  const existing = await client.fleetEarning.findMany({ where: { tripId: trip.id, source: MILEAGE_SOURCE } });
  const unpaid = (e) => !SETTLED.includes(e.status);

  // A cancelled or deleted trip owes no mileage that has not been paid yet.
  if (trip.deletedAt || trip.status === 'CANCELLED' || !trip.driverId) {
    for (const e of existing.filter(unpaid)) { await client.fleetEarning.delete({ where: { id: e.id } }); out.removed += 1; }
    return out;
  }

  const legs = mileageLegs(trip).filter((l) => l.due && l.amount > 0);
  const paidKinds = new Set(existing.filter((e) => !unpaid(e)).map((e) => e.kind));
  const advances = await client.tripExpense.findMany({
    where: { tripId: trip.id, categoryCode: { in: ADVANCE_CODES }, status: { in: ADVANCE_COUNTS } },
    select: { amount: true, currency: true },
  });
  // Mileage is paid in shillings; advances in another currency are not netted off here.
  const advanced = advances.filter((a) => String(a.currency || 'TZS').toUpperCase() === 'TZS').reduce((s, a) => s + Number(a.amount || 0), 0);
  // Advances only come off mileage still owed; mileage already paid is settled.
  const owed = legs.map((l) => (paidKinds.has(l.kind) ? { ...l, amount: 0 } : l));
  const deducted = allocateAdvances(advanced, owed);

  for (const [i, leg] of legs.entries()) {
    const advanceDeducted = deducted[i] || null;
    const notes = `${leg.label} for trip ${trip.number}, from the trip's mileage allowance${advanceDeducted ? `. TZS ${advanceDeducted.toLocaleString('en-US')} already advanced on the trip: pay TZS ${round2(leg.amount - advanceDeducted).toLocaleString('en-US')}` : ''}`;
    const row = existing.find((e) => e.kind === leg.kind);
    if (!row) {
      try {
        await client.fleetEarning.create({ data: {
          companyId: trip.companyId, tripId: trip.id, driverId: trip.driverId, kind: leg.kind, amount: leg.amount, currency: 'TZS',
          // Agreed with the trip plan; waits for Finance's one approval (release).
          status: AWAITING_FINANCE, source: MILEAGE_SOURCE, advanceDeducted, notes, createdById: actorId,
        } });
        out.created += 1;
      } catch (err) {
        if (err?.code !== 'P2002') throw err; // recorded a moment ago (e.g. paid by the TC): leave it
      }
    } else if (unpaid(row) && (Number(row.amount) !== leg.amount || Number(row.advanceDeducted || 0) !== Number(advanceDeducted || 0) || row.driverId !== trip.driverId)) {
      await client.fleetEarning.update({ where: { id: row.id }, data: { amount: leg.amount, advanceDeducted, driverId: trip.driverId, notes } });
      out.updated += 1;
    }
  }
  // An allowance taken back to zero drops its unpaid earning.
  for (const e of existing.filter(unpaid)) {
    const leg = mileageLegs(trip).find((l) => l.kind === e.kind);
    if (leg && leg.due && !(leg.amount > 0)) { await client.fleetEarning.delete({ where: { id: e.id } }); out.removed += 1; }
  }
  return out;
}

/* ── Keep it in step with every write ─────────────────────────────────────── */

const pending = new Map();
let timer = null;
const syncing = new Set();
const TRIP_FIELDS = ['status', 'mileageAllowance', 'returnMileageAllowance', 'driverId', 'deletedAt'];

export function scheduleMileageSync(tripId, actorId = null) {
  if (!tripId || process.env.NODE_ENV === 'test' || syncing.has(tripId)) return;
  pending.set(tripId, actorId ?? pending.get(tripId) ?? null);
  if (timer) return;
  timer = setTimeout(async () => {
    timer = null;
    for (const [id, actor] of [...pending.entries()]) {
      pending.delete(id);
      syncing.add(id);
      try { await syncTripMileage(id, { actorId: actor }); } catch (err) { logger.warn({ err: err.message, tripId: id }, 'Trip mileage sync failed'); } finally { syncing.delete(id); }
    }
  }, 1500);
  timer.unref?.();
}

/** Which trips a Prisma write affects (status, allowances, driver, or an advance). */
export function tripsForMileage(params, result) {
  const { model, action, args = {} } = params;
  const keys = Object.keys(args.data || {});
  if (model === 'Trip' && action === 'update' && keys.some((k) => TRIP_FIELDS.includes(k))) return [result?.id || args.where?.id];
  if (model === 'Trip' && action === 'updateMany' && keys.some((k) => TRIP_FIELDS.includes(k)) && typeof args.where?.id === 'string') return [args.where.id];
  if (model === 'TripExpense' && ['create', 'update'].includes(action)) {
    const code = result?.categoryCode || args.data?.categoryCode;
    if (ADVANCE_CODES.includes(code) || (action === 'update' && keys.includes('status') && ADVANCE_CODES.includes(result?.categoryCode))) return [result?.tripId || args.data?.tripId];
  }
  return [];
}

export function installTripMileage(client = prisma) {
  if (typeof client?.$use !== 'function' || client.__tripMileage) return false;
  client.__tripMileage = true;
  client.$use(async (params, next) => {
    const result = await next(params);
    try { for (const id of tripsForMileage(params, result)) if (id) scheduleMileageSync(id); } catch { /* never affects the write */ }
    return result;
  });
  return true;
}

/** Safety net and first fill: trips offloaded in the last N days. */
export async function syncRecentMileage({ days = 120, limit = 300 } = {}) {
  const trips = await prisma.trip.findMany({
    where: { deletedAt: null, driverId: { not: null }, status: { in: OUTBOUND_DONE }, updatedAt: { gte: new Date(Date.now() - days * 864e5) } },
    select: { id: true }, orderBy: { updatedAt: 'desc' }, take: limit,
  });
  let changed = 0;
  for (const t of trips) {
    try { const r = await syncTripMileage(t.id); changed += r.created + r.updated + r.removed; } catch (err) { logger.warn({ err: err.message, tripId: t.id }, 'Trip mileage sync failed'); }
  }
  return changed;
}

/* ── Paid at the start of the journey ─────────────────────────────────────── */

const LEG_LABEL = { ONGOING_MILEAGE: 'Outbound mileage', RETURN_MILEAGE: 'Return mileage' };

/** The trip's mileage legs with what is recorded and paid. */
export async function tripMileageStatus(tripId, client = prisma) {
  const trip = await client.trip.findUnique({
    where: { id: tripId },
    select: { id: true, number: true, companyId: true, vehicleId: true, driverId: true, status: true, deletedAt: true, mileageAllowance: true, returnMileageAllowance: true },
  });
  if (!trip || trip.deletedAt) return null;
  const earnings = await client.fleetEarning.findMany({ where: { tripId, source: MILEAGE_SOURCE } });
  const legs = mileageLegs(trip).map((l) => {
    const e = earnings.find((x) => x.kind === l.kind);
    return {
      kind: l.kind, label: l.label, amount: l.amount, currency: 'TZS',
      state: !e ? 'NOT_RECORDED' : SETTLED.includes(e.status) ? 'PAID' : 'OWED',
      earningId: e?.id || null, note: e?.notes || null, advanceDeducted: e?.advanceDeducted == null ? null : Number(e.advanceDeducted),
      // What is still to hand over: the leg less the cash advanced on the trip.
      net: round2(Math.max(0, l.amount - Number(e?.advanceDeducted || 0))),
      status: e?.status || null, awaitingFinance: !!e && !SETTLED.includes(e.status) && e.status !== 'APPROVED',
      paidAt: e && SETTLED.includes(e.status) ? (e.paidAt || e.updatedAt) : null, paidVia: e?.paidVia || null, paymentReference: e?.paymentReference || null,
    };
  });
  return { trip, legs };
}

const METHOD_LABEL = { CASH: 'cash', MOBILE_MONEY: 'mobile money', BANK: 'bank transfer', CARD: 'card', VOUCHER: 'voucher', COMPANY_ACCOUNT: 'company account' };

/**
 * Finance releases mileage legs — its one approval. Each leg is brought up to
 * date first (amount, advance), then:
 *  - nothing left to pay (all advanced): settled by the advance, no proof needed;
 *  - Treasury runs the company's payments: approved into the Treasury queue;
 *  - otherwise paid now, net of advances, with a reference and proof of payment
 *    (and, when an account is named, the money leaves it).
 * Returns { paid, sentToTreasury, skipped }.
 */
export async function payTripMileage(tripId, { kinds = ['ONGOING_MILEAGE'], payment = {}, note = '', actor = null, treasury = false } = {}, client = prisma) {
  await syncTripMileage(tripId, { actorId: actor?.id || null, client }).catch(() => null);
  const status = await tripMileageStatus(tripId, client);
  if (!status) return { paid: [], sentToTreasury: [], skipped: [] };
  const { trip, legs } = status;
  const { markPayablePaid, paymentProof } = await import('../fleet/payables.service.js');
  const paid = [];
  const sentToTreasury = [];
  const skipped = [];
  for (const kind of [...new Set(kinds)]) {
    const leg = legs.find((l) => l.kind === kind);
    if (!leg) { skipped.push({ kind, reason: 'Unknown mileage leg' }); continue; }
    if (!(leg.amount > 0)) { skipped.push({ kind, reason: `${LEG_LABEL[kind]} has no allowance on this trip` }); continue; }
    if (leg.state === 'PAID') { skipped.push({ kind, reason: `${LEG_LABEL[kind]} is already paid` }); continue; }
    if (!leg.earningId) { skipped.push({ kind, reason: `${LEG_LABEL[kind]} is not due yet` }); continue; }
    const row = await client.fleetEarning.findUnique({ where: { id: leg.earningId } });
    const approve = { status: 'APPROVED', approvedById: actor?.id || null };
    if (leg.net <= 0) {
      // The advances already cover it: nothing changes hands.
      await client.fleetEarning.updateMany({ where: { id: row.id, status: { notIn: SETTLED } }, data: { ...approve, status: 'PAID', paidAt: new Date(), paidById: actor?.id || null, paidVia: 'ADVANCE', paymentReference: 'Covered by trip advances', notes: `${LEG_LABEL[kind]} for trip ${trip.number}: covered in full by cash advanced on the trip` } });
      paid.push({ kind, amount: leg.amount, net: 0 });
      continue;
    }
    if (treasury) {
      if (row.status !== 'APPROVED') await client.fleetEarning.updateMany({ where: { id: row.id, status: { notIn: [...SETTLED, 'APPROVED'] } }, data: approve });
      sentToTreasury.push({ kind, amount: leg.amount, net: leg.net });
      continue;
    }
    const proof = paymentProof(payment);
    const how = METHOD_LABEL[proof.paymentMethod] || 'cash';
    if (SETTLED.includes(row.status)) { skipped.push({ kind, reason: row.status === 'PAID' ? `${LEG_LABEL[kind]} is already paid` : `${LEG_LABEL[kind]} is with Treasury to pay` }); continue; }
    const notes = `${LEG_LABEL[kind]} for trip ${trip.number}: ${leg.net.toLocaleString('en-US')} TZS paid to the driver by ${how} on ${proof.paidAt.toISOString().slice(0, 10)}, ref ${proof.reference}${leg.advanceDeducted ? ` (${leg.advanceDeducted.toLocaleString('en-US')} TZS advanced on the trip)` : ''}${note ? ` · ${note}` : ''}`;
    // Approve and pay in one conditional write (with the cash movement): it only succeeds
    // while the earning is still in the status read above, so a concurrent payment fails.
    await markPayablePaid({ model: 'fleetEarning', record: { ...row, status: 'APPROVED' }, extra: { approvedById: actor?.id || null, notes }, fromStatuses: [row.status] }, actor, payment);
    paid.push({ kind, amount: leg.amount, net: leg.net, reference: proof.reference });
  }
  return { paid, sentToTreasury, skipped };
}
