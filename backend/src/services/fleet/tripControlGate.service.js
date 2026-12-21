/*
 * Trip Control gates — Phase 2: the checks that block.
 *
 * Phase 1 tells everyone what a trip still owes. Here some of it becomes a
 * hard stop:
 *
 *  - DEPARTURE: a truck may not start its journey (or be pushed past it: marked
 *    arrived, offloaded…) without a transport rate, a real fuel source (fuel
 *    issued, or a recorded tank that covers the plan), planned expenses and the
 *    driver's outbound mileage set up and released.
 *  - FINANCIAL_CLOSE: Finance may not reconcile a trip while its expenses,
 *    mileage, fuel, POD or invoice are still open.
 *
 * Each of these can be lifted by an authorised exception (TripControlException):
 * a reason, a corrective action with a due date, approved by someone other than
 * the requester who holds the right role. The exception lifts the gate only —
 * the requirement stays open, and is chased harder once its due date passes.
 *
 * Legal and safety checks (documents, the pre-trip inspection) are never
 * exceptions: they live in their own gates and nothing here can waive them.
 *
 * Every path that moves a trip past departure is covered by a Prisma hook
 * (installTripControlGate), so a status jump from a journey update, an
 * offloading form or anything added later meets the same gate.
 */
import prisma from '../../config/prisma.js';
import { chargeCode, isChargeCode } from './chargeExclusion.js';
import { PLANNING_STATUSES } from './routeChargeCoverage.service.js';
import ApiError from '../../utils/ApiError.js';
import { evaluateTrips, stageOf, STAGE, TRIP_SELECT, GATE_CODES } from './tripControl.service.js';

export { GATE_CODES };

const HOUR = 36e5;

export const GATES = Object.keys(GATE_CODES);

// Who may approve an exception, by requirement. The requester never approves
// their own (Super Admin excepted).
const OPS = ['SUPER_ADMIN', 'GENERAL_MANAGER', 'OPERATIONS_MANAGER', 'TRANSPORT_MANAGER'];
const FIN = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'GCFO'];
export const APPROVER_ROLES = {
  RATE: [...OPS, 'FINANCE_MANAGER', 'GCFO'],
  FUEL_PLAN: [...OPS, 'FUEL_MANAGER'],
  FUEL_SOURCE: [...OPS, 'FUEL_MANAGER'],
  EXPENSE_PLAN: [...OPS, 'FINANCE_MANAGER'],
  MILEAGE_OUT: FIN,
  MILEAGE_RETURN: FIN,
  EXPENSE_SUBMIT: FIN,
  EXPENSE_APPROVAL: FIN,
  EXPENSE_PAYMENT: FIN,
  ADVANCE_RECOVERY: FIN,
  LOAD_WEIGHT: [...OPS, ...FIN],
  POD: [...OPS, ...FIN],
  OFFLOAD_WEIGHT: [...OPS, ...FIN],
  INVOICE: FIN,
};
export const canApprove = (role, code) => (APPROVER_ROLES[isChargeCode(code) ? 'EXPENSE_PLAN' : code] || ['SUPER_ADMIN']).includes(role);

// Statuses that mean the truck has left (or is past leaving).
export const PAST_DEPARTURE = new Set(['DEPARTED', 'IN_TRANSIT', 'AT_BORDER', 'DELAYED', 'ARRIVED', 'OFFLOADING', 'OFFLOADED', 'DELIVERED', 'RETURN_JOURNEY', 'COMPLETED', 'CLOSED']);
const beforeDeparture = (status) => STAGE[stageOf(status)] <= STAGE.LOADING && !['CANCELLED', 'SUSPENDED'].includes(String(status).toUpperCase());

/* ── Exceptions ──────────────────────────────────────────────────────── */

const live = (now) => ({ OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] });

/** Approved, unexpired exceptions on a trip for a gate, by requirement code. */
export async function approvedExceptions(tripId, gate, now = new Date()) {
  const rows = await prisma.tripControlException.findMany({ where: { tripId, gate, status: 'APPROVED', ...live(now) } }).catch(() => []);
  return new Map(rows.map((r) => [r.code, r]));
}

/* ── The gate ────────────────────────────────────────────────────────── */

/**
 * What blocks a trip at a gate. For DEPARTURE the trip is judged as if it is
 * loaded and leaving, whatever step it is jumping from.
 */
export async function gateBlockers(tripOrId, gate, now = new Date()) {
  const id = typeof tripOrId === 'string' ? tripOrId : tripOrId.id;
  const trip = await prisma.trip.findUnique({ where: { id }, select: TRIP_SELECT });
  if (!trip) throw ApiError.notFound('Trip not found');
  const judged = gate === 'DEPARTURE' && STAGE[stageOf(trip.status)] < STAGE.LOADING ? { ...trip, status: 'LOADED' } : trip;
  const [ev] = await evaluateTrips([judged], now);
  const waived = await approvedExceptions(id, gate, now);
  const open = ev.requirements.filter((r) => GATE_CODES[gate].includes(r.code) && r.open);
  return {
    trip,
    blockers: open.filter((r) => !waived.has(r.code)),
    waived: open.filter((r) => waived.has(r.code)).map((r) => ({ ...r, exception: waived.get(r.code) })),
  };
}

const DEPT = { COMMERCIAL: 'Commercial', FUEL: 'Fuel', FLEET: 'Fleet', FINANCE: 'Finance', TREASURY: 'Treasury' };
const GATE_WORDS = {
  DEPARTURE: { title: 'Journey blocked', fix: 'Fix them, or ask a manager to approve an exception for this trip.' },
  FINANCIAL_CLOSE: { title: 'Cannot close this trip financially', fix: 'Settle them, or ask Finance management to approve an exception.' },
};

/** The error a blocked gate raises: every blocker at once, with who must act. */
export function gateError(gate, blockers, trip) {
  const words = GATE_WORDS[gate];
  const list = blockers.map((b) => `${b.label} (${DEPT[b.department] || b.department}): ${b.detail}`);
  const err = ApiError.badRequest(
    `${words.title}${trip?.number ? ` for ${trip.number}` : ''} — ${blockers.length} thing${blockers.length === 1 ? ' is' : 's are'} missing. ${list.join(' ')} ${words.fix}`,
    {
      code: 'TRIP_CONTROL_BLOCKED', gate, tripId: trip?.id,
      blockers: blockers.map((b) => ({ code: b.code, label: b.label, department: b.department, status: b.status, detail: b.detail, action: b.action || null })),
    },
  );
  err.code = 'TRIP_CONTROL_BLOCKED';
  return err;
}

/** Refuse to pass a gate while anything blocks it. */
export async function assertGate(tripOrId, gate, now = new Date()) {
  const { trip, blockers } = await gateBlockers(tripOrId, gate, now);
  if (blockers.length) throw gateError(gate, blockers, trip);
  return { trip };
}

export const assertDepartureControl = (trip) => assertGate(trip, 'DEPARTURE');
export const assertFinancialCloseControl = (trip) => assertGate(trip, 'FINANCIAL_CLOSE');

/* ── Requesting and deciding exceptions ──────────────────────────────── */

const clean = (v) => String(v ?? '').trim();

async function lockPlanningTrip(tx, id) {
  await tx.$executeRaw`SELECT id FROM "Trip" WHERE id = ${id} FOR UPDATE`;
  const trip = await tx.trip.findUnique({ where: { id } });
  if (!trip || trip.deletedAt || !PLANNING_STATUSES.includes(trip.status)) {
    throw ApiError.conflict('Only trips still being planned can exclude standard charges.');
  }
  return trip;
}

export async function listExceptions(tripId) {
  return prisma.tripControlException.findMany({ where: { tripId }, orderBy: { requestedAt: 'desc' } });
}

/**
 * Ask for an exception on one requirement at one gate. The requirement must be
 * one the gate blocks on and must actually be open; one pending request per
 * requirement at a time.
 */
export async function requestException(tripId, body, actor, now = new Date()) {
  const gate = clean(body.gate || 'DEPARTURE').toUpperCase();
  const code = clean(body.code).toUpperCase();
  const exclusion = gate === 'EXPENSE_PLAN';
  if (!exclusion && !GATES.includes(gate)) throw ApiError.badRequest('Unknown gate');
  if (!exclusion && !GATE_CODES[gate].includes(code)) throw ApiError.badRequest('That requirement cannot be waived at this gate. Safety and legal checks are never waived.');
  const reason = clean(body.reason);
  const correctiveAction = clean(body.correctiveAction);
  if (reason.length < 10) throw ApiError.badRequest('Give the reason for the exception (at least 10 characters)');
  if (correctiveAction.length < 5) throw ApiError.badRequest('Say what will be done to put it right');
  const due = body.correctiveDueAt ? new Date(body.correctiveDueAt) : null;
  if (!due || Number.isNaN(due.getTime()) || due <= now) throw ApiError.badRequest('Set a future date by which it will be put right');
  if (due - now > 30 * 24 * HOUR) throw ApiError.badRequest('The corrective action must be due within 30 days');

  if (exclusion) {
    return prisma.$transaction(async (tx) => {
      const trip = await lockPlanningTrip(tx, tripId);
      const charge = await tx.tripPlannedCharge.findFirst({
        where: { id: clean(body.chargeId), tripId, companyId: trip.companyId, source: 'ROUTE_TEMPLATE' },
      });
      if (!charge?.templateId) throw ApiError.conflict('This standard charge changed. Refresh the trip plan.');
      const key = { tripId, gate, code: chargeCode(trip, charge) };
      const existing = await tx.tripControlException.findFirst({ where: { ...key, status: { in: ['PENDING', 'APPROVED'] } } });
      if (existing) throw ApiError.conflict('An exclusion is already pending or approved for this charge.');
      const label = [charge.description || charge.category, charge.location, charge.currency, charge.plannedAmount].filter(Boolean).join(' ');
      return tx.tripControlException.create({ data: {
        ...key, companyId: trip.companyId, reason: label + ' - ' + reason, correctiveAction, correctiveDueAt: due,
        requestedById: actor.id, requestedAt: now,
      } });
    });
  }
  const { trip, blockers } = await gateBlockers(tripId, gate, now);
  if (!blockers.some((b) => b.code === code)) throw ApiError.conflict('That requirement is not blocking this trip, so no exception is needed');
  const pending = await prisma.tripControlException.findFirst({ where: { tripId, gate, code, status: 'PENDING' } });
  if (pending) throw ApiError.conflict('An exception for this is already waiting for approval');

  return prisma.tripControlException.create({ data: {
    companyId: trip.companyId, tripId, gate, code, reason, correctiveAction, correctiveDueAt: due,
    evidenceKey: clean(body.evidenceKey) || null, requestedById: actor.id, requestedAt: now,
  } });
}

/**
 * Approve or reject a pending exception. Approval needs the requirement's
 * approver role and someone other than the requester. An approved departure
 * exception must be used within 48 hours.
 */
export async function decideException(exceptionId, { approve, note }, actor, now = new Date()) {
  const ex = await prisma.tripControlException.findUnique({ where: { id: exceptionId } });
  if (!ex) throw ApiError.notFound('Exception not found');
  if (ex.status !== 'PENDING') throw ApiError.conflict(`This exception is already ${ex.status.toLowerCase()}`);
  if (!canApprove(actor.role, ex.code)) throw ApiError.forbidden('Your role cannot decide this exception');
  if (ex.requestedById === actor.id && actor.role !== 'SUPER_ADMIN') throw ApiError.forbidden('You cannot decide your own exception request');
  if (ex.gate === 'EXPENSE_PLAN' && approve) {
    const approved = await prisma.$transaction(async (tx) => {
      const trip = await lockPlanningTrip(tx, ex.tripId);
      const rows = await tx.tripPlannedCharge.findMany({ where: { tripId: trip.id, source: 'ROUTE_TEMPLATE' } });
      const charge = rows.find((row) => chargeCode(trip, row) === ex.code);
      if (!charge) throw ApiError.conflict('The charge changed. Reject this request and review the current plan.');
      const decision = await tx.tripControlException.update({
        where: { id: ex.id, status: 'PENDING' },
        data: { status: 'APPROVED', decidedById: actor.id, decidedAt: now, decisionNote: clean(note) || null },
      });
      await tx.tripPlannedCharge.delete({ where: { id: charge.id, tripId: trip.id } });
      return decision;
    });
    const { scheduleCalibration } = await import('../finance/tripCalibration.service.js');
    scheduleCalibration(ex.tripId, actor.id, 0);
    return approved;
  }
  const decisionNote = clean(note) || null;
  if (!approve && !decisionNote) throw ApiError.badRequest('Give a reason for rejecting');
  return prisma.tripControlException.update({ where: { id: ex.id, status: 'PENDING' }, data: {
    status: approve ? 'APPROVED' : 'REJECTED', decidedById: actor.id, decidedAt: now, decisionNote,
    expiresAt: approve && ex.gate === 'DEPARTURE' ? new Date(now.getTime() + 48 * HOUR) : null,
  } });
}

export async function cancelException(exceptionId, actor) {
  const ex = await prisma.tripControlException.findUnique({ where: { id: exceptionId } });
  if (!ex) throw ApiError.notFound('Exception not found');
  if (ex.status !== 'PENDING') throw ApiError.conflict('Only a pending request can be withdrawn');
  if (ex.requestedById !== actor.id && actor.role !== 'SUPER_ADMIN') throw ApiError.forbidden('Only the requester can withdraw it');
  return prisma.tripControlException.update({ where: { id: ex.id, status: 'PENDING' }, data: { status: 'CANCELLED', decidedById: actor.id, decidedAt: new Date() } });
}

/** Record a Super Admin's mileage-gate override as an approved exception, so every gate sees it. */
export async function recordMileageOverride(trip, actor, reason, now = new Date()) {
  return Promise.resolve().then(() => prisma.tripControlException.create({ data: {
    companyId: trip.companyId, tripId: trip.id, gate: 'DEPARTURE', code: 'MILEAGE_OUT', status: 'APPROVED',
    reason, correctiveAction: 'Finance to release the driver\'s outbound mileage', correctiveDueAt: new Date(now.getTime() + 24 * HOUR),
    requestedById: actor.id, requestedAt: now, decidedById: actor.id, decidedAt: now, decisionNote: 'Mileage gate override at departure',
    expiresAt: new Date(now.getTime() + 48 * HOUR),
  } })).catch(() => null);
}

/* ── Financial lock ──────────────────────────────────────────────────── */

// Once Finance reconciles a trip, what it was reconciled on stays put until
// Finance reopens it. Payment progress (status, paid dates, references) may
// still be recorded; amounts, quantities and which trip a cost belongs to may not.
const LOCKED_FIELDS = {
  Trip: ['rate', 'rateBasis', 'currency', 'expectedRevenue', 'actualRevenue', 'loadedTonnes', 'offloadedTonnes', 'billableQuantity', 'cargoRateId'],
  TripExpense: ['tripId', 'category', 'categoryCode', 'amount', 'currency'],
  FuelTransaction: ['tripId', 'litres', 'pricePerLitre', 'totalAmount', 'currency'],
  FleetEarning: ['tripId', 'kind', 'rate', 'amount', 'currency'],
  TripPlannedCharge: null, // any change
};
const DELEGATE = { Trip: 'trip', TripExpense: 'tripExpense', FuelTransaction: 'fuelTransaction', FleetEarning: 'fleetEarning', TripPlannedCharge: 'tripPlannedCharge' };
const ALWAYS = new Set(['create', 'createMany', 'delete', 'deleteMany', 'upsert']);
const CHANGES = new Set(['update', 'updateMany']);
const sid = (v) => (typeof v === 'string' ? v : null);

const touchesLocked = (model, data) => {
  const fields = LOCKED_FIELDS[model];
  if (fields === null) return true;
  const rows = Array.isArray(data) ? data : [data || {}];
  return rows.some((row) => fields.some((f) => f in row && row[f] !== undefined));
};

/** The trips a write would change locked figures on (null = not a locking write). Exported for the tests. */
export async function lockTargets(params, db = prisma) {
  const { model, action, args = {} } = params;
  if (!(model in LOCKED_FIELDS)) return [];
  if (!ALWAYS.has(action) && !CHANGES.has(action)) return [];
  if (CHANGES.has(action) && !touchesLocked(model, args.data)) return [];
  if (action === 'upsert' && !touchesLocked(model, args.update) && !touchesLocked(model, args.create)) return [];
  if (model === 'Trip') {
    if (action !== 'update' && action !== 'updateMany') return [];
    const id = sid(args.where?.id);
    return id ? [id] : [];
  }
  const ids = new Set();
  const fromData = (d) => { if (d && sid(d.tripId)) ids.add(d.tripId); };
  (Array.isArray(args.data) ? args.data : [args.data]).forEach(fromData);
  fromData(args.create);
  if (sid(args.where?.tripId)) ids.add(args.where.tripId);
  // A change by id: the row's own trip (also when moving a cost to another trip).
  if (action !== 'create' && action !== 'createMany' && args.where && !sid(args.where.tripId)) {
    const rows = await db[DELEGATE[model]].findMany({ where: args.where, select: { tripId: true }, take: 200 }).catch(() => []);
    rows.forEach((r) => r.tripId && ids.add(r.tripId));
  }
  return [...ids];
}

export async function assertNotFinanciallyClosed(tripIds, db = prisma) {
  if (!tripIds.length) return;
  const closed = await db.tripFinancialReview.findMany({ where: { tripId: { in: tripIds }, status: 'RECONCILED' }, select: { tripId: true } });
  if (!closed.length) return;
  const trips = await db.trip.findMany({ where: { id: { in: closed.map((c) => c.tripId) } }, select: { number: true } });
  const err = ApiError.conflict(`${trips.map((t) => t.number).join(', ') || 'This trip'} is financially closed. Its revenue, costs, fuel and mileage are locked — Finance must reopen the trip before they can change.`, { code: 'TRIP_FINANCIALLY_CLOSED', tripIds: closed.map((c) => c.tripId) });
  err.code = 'TRIP_FINANCIALLY_CLOSED';
  throw err;
}

/* ── The hook: every path, one gate ──────────────────────────────────── */

const statusOf = (data) => {
  const s = data?.status;
  return typeof s === 'string' ? s : typeof s?.set === 'string' ? s.set : null;
};

/** Departure check for a status write that jumps a trip past departure. Exported for the tests. */
export async function departureCheck(params, db = prisma) {
  if (params.model !== 'Trip' || !['update', 'updateMany'].includes(params.action)) return [];
  const to = statusOf(params.args?.data);
  if (!to || !PAST_DEPARTURE.has(to)) return [];
  // By id, or by a list of ids (status moves are written with updateMany guarded on the old status).
  const where = params.args?.where || {};
  const ids = sid(where.id) ? [where.id] : Array.isArray(where.id?.in) ? where.id.in.filter(sid) : [];
  const leaving = [];
  for (const id of ids) {
    const current = await db.trip.findUnique({ where: { id } });
    if (!current || !beforeDeparture(current.status)) continue;
    // Safety and legal first: never waived.
    const { assertDepartureSafety } = await import('./tripStart.service.js');
    await assertDepartureSafety(current);
    await assertGate(id, 'DEPARTURE');
    leaving.push(id);
  }
  return leaving;
}

/** Freeze the plan of trips that just left, once their write has committed. */
function freezeAfterDeparture(ids) {
  if (!ids?.length || process.env.NODE_ENV === 'test') return;
  setTimeout(async () => {
    const { freezeBaseline } = await import('../finance/tripCalibration.service.js');
    for (const id of ids) await freezeBaseline(id);
  }, 3000);
}

export function installTripControlGate(client = prisma) {
  if (typeof client?.$use !== 'function' || client.__tripControlGate) return false;
  client.__tripControlGate = true;
  client.$use(async (params, next) => {
    const leaving = await departureCheck(params, prisma);
    await assertNotFinanciallyClosed(await lockTargets(params, prisma), prisma);
    const result = await next(params);
    freezeAfterDeparture(leaving);
    return result;
  });
  return true;
}
