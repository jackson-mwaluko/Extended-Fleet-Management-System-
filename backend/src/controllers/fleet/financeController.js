import prisma from '../../config/prisma.js';
import { teamCoordinatorIds } from '../../services/fleet/responsibility.service.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { fleetScopeWhere, canAccessFleetCompany } from '../../utils/fleetAccess.js';
import { assertTransition, markPayablePaid } from '../../services/fleet/payables.service.js';
import { approveExpense, onPlannedChargeSubmitted, onSubmitted, returnExpense, statesFor } from '../../services/approvals/chain.service.js';
import { loadExpenseCategories, resolveCategory } from '../../services/finance/expenseCategories.js';
import { resolveDriverProfileId } from '../../services/fleet/dailyUpdate.service.js';
import { assertCoordinatorTruck, isCoordinator } from '../../services/fleet/coordinatorTrucks.js';
import { payTripMileage, tripMileageStatus } from '../../services/finance/tripMileage.service.js';
import { lockTrips } from '../../services/finance/billing.service.js';
import { MILEAGE_RELEASE_ROLES, onMileageReleased } from '../../services/fleet/tripStart.service.js';
import { activeTemporaryAssignmentsForCoordinator, activeOutgoingAssignmentsForCoordinator, canCoordinatorOperateVehicle } from '../../services/fleet/responsibility.service.js';
import { treasuryOn } from '../../services/treasury/access.js';




async function coordinatorOperationalVehicleIds(req) {
  if (req.user.role !== 'TRANSPORT_COORDINATOR') return null;
  const employee = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null, isActive: true }, select: { id: true, companyId: true } });
  if (!employee) throw ApiError.forbidden('Your Transport Coordinator login is not linked to an employee profile');
  const [incoming, outgoing, permanent] = await Promise.all([
    activeTemporaryAssignmentsForCoordinator({ companyId: employee.companyId, coordinatorId: employee.id }),
    activeOutgoingAssignmentsForCoordinator({ companyId: employee.companyId, coordinatorId: employee.id }),
    prisma.vehicle.findMany({ where: { companyId: employee.companyId, assignedCoordinatorId: employee.id, deletedAt: null, isActive: true }, select: { id: true } }),
  ]);
  const out = new Set(outgoing.map((x) => x.vehicleId));
  return { employee, vehicleIds: [...new Set([...permanent.map((v) => v.id), ...incoming.map((x) => x.vehicleId)])].filter((id) => !out.has(id)) };
}

async function financeRoleScope(req) {
  if (req.user.role === 'DRIVER') {
    const driverId = await resolveDriverProfileId(req.user.id);
    return { driverId: driverId || '__none__' };
  }
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const employee = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null }, select: { id: true } });
    const drivers = employee ? await prisma.driverProfile.findMany({ where: { assignedCoordinatorId: { in: await teamCoordinatorIds(employee.id) }, deletedAt: null }, select: { id: true } }) : [];
    return { driverId: { in: drivers.map((driver) => driver.id).concat('__none__') } };
  }
  return {};
}

async function ownDriverContext(req, tripId = null) {
  const driverId = await resolveDriverProfileId(req.user.id);
  if (!driverId) throw ApiError.forbidden('Your login is not linked to an active driver profile');
  const driver = await prisma.driverProfile.findUnique({ where: { id: driverId } });
  let trip = null;
  if (tripId) {
    trip = await prisma.trip.findFirst({ where: { id: tripId, driverId, deletedAt: null } });
    if (!trip) throw ApiError.forbidden('You can only submit records for your own trip');
  }
  return { driverId, driver, trip };
}

// Claims a driver sends from the phone go straight into the approval queue
// (SUBMITTED); the web form still saves a DRAFT unless it asks to submit.
const initialStatus = (b) => (b.submit === true ? 'SUBMITTED' : 'DRAFT');

// POST /earnings/:id/submit and /expenses/:id/submit — the person who created
// a DRAFT (or had it RETURNED) sends it for approval. Reviewers use /transition.
export function submitOwnPayable(model, entity) {
  return asyncHandler(async (req, res) => {
    const row = await prisma[model].findUnique({ where: { id: req.params.id } });
    if (!row) throw ApiError.notFound(`${entity} not found`);
    await guard(req, row.companyId);
    if (row.createdById !== req.user.id) throw ApiError.forbidden('Only the person who recorded it can submit it');
    assertTransition(row.status, 'SUBMITTED');
    const updated = await updateIfStatus(model, row.id, 'status', row.status, { status: 'SUBMITTED' });
    // A trip expense now follows its company's approval chain from here.
    if (model === 'tripExpense') await onSubmitted(updated, req.user.id);
    await logActivity({ userId: req.user.id, action: 'SUBMIT', entity, entityId: row.id, ipAddress: req.ip });
    res.json({ success: true, data: updated });
  });
}

async function guard(req, companyId) {
  if (!companyId) throw ApiError.badRequest('companyId is required');
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('No fleet access to this company');
}

// Conditional update: the write only lands if the row is still at the status
// that was checked, so two reviewers acting at once cannot both move it.
async function updateIfStatus(model, id, field, expected, data) {
  const result = await prisma[model].updateMany({ where: { id, [field]: expected }, data });
  if (result.count !== 1) throw ApiError.conflict('This record was changed by someone else. Refresh and try again.');
  return prisma[model].findUnique({ where: { id } });
}

// ── Driver earnings (mileage + allowances, unified) ──────────────────────────
export const listEarnings = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  let where = { ...scope };
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const operational = await coordinatorOperationalVehicleIds(req);
    const trips = operational.vehicleIds.length
      ? await prisma.trip.findMany({ where: { vehicleId: { in: operational.vehicleIds }, deletedAt: null }, select: { id: true } })
      : [];
    // Earnings without a trip cannot be proven to belong to this TC's trucks, so do not expose them.
    where.tripId = { in: trips.map((trip) => trip.id).concat('__none__') };
  } else {
    Object.assign(where, await financeRoleScope(req));
  }
  if (req.query.status) where.status = req.query.status;
  if (req.query.driverId && req.user.role !== 'DRIVER' && req.user.role !== 'TRANSPORT_COORDINATOR') where.driverId = req.query.driverId;
  const rows = await prisma.fleetEarning.findMany({ where, orderBy: { createdAt: 'desc' }, take: 300 });
  // What is still owed to the driver once cash advanced on the trip is taken off.
  res.json({ success: true, data: rows.map((r) => ({
    ...r,
    automatic: r.source === 'TRIP_MILEAGE',
    netPayable: Math.round((Number(r.amount) - Number(r.advanceDeducted || 0)) * 100) / 100,
  })) });
});

export const createEarning = asyncHandler(async (req, res) => {
  const b = { ...req.body };
  let companyId = b.companyId || req.actingCompanyId;
  if (req.user.role === 'DRIVER') {
    const own = await ownDriverContext(req, b.tripId || null);
    b.driverId = own.driverId;
    companyId = own.driver.companyId;
  }
  await guard(req, companyId);
  if (!b.driverId) throw ApiError.badRequest('driverId is required');
  if (b.amount == null) throw ApiError.badRequest('amount is required');
  const row = await prisma.fleetEarning.create({ data: {
    companyId, tripId: b.tripId || null, driverId: b.driverId, kind: b.kind || 'ONGOING_MILEAGE',
    distanceKm: b.distanceKm ?? null, rate: b.rate ?? null, amount: b.amount, currency: b.currency || 'TZS',
    payVia: b.payVia || 'TREASURY', notes: b.notes || null, status: initialStatus(b), createdById: req.user.id,
  } });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'FleetEarning', entityId: row.id, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

// Advance the approval ladder. `to` is the next FleetApprovalStatus.
export const transitionEarning = asyncHandler(async (req, res) => {
  const row = await prisma.fleetEarning.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Earning not found');
  await guard(req, row.companyId);
  const to = req.body.to;
  assertTransition(row.status, to);
  const updated = await updateIfStatus('fleetEarning', row.id, 'status', row.status, { status: to, approvedById: req.user.id });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'FleetEarning', entityId: row.id, metadata: { to }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// Mark an APPROVED earning as paid locally.
export const payEarning = asyncHandler(async (req, res) => {
  const row = await prisma.fleetEarning.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Earning not found');
  await guard(req, row.companyId);
  if (row.status !== 'APPROVED' && row.status !== 'SENT_TO_TREASURY') throw ApiError.badRequest('Only an approved earning can be marked paid');
  if (row.payVia === 'TREASURY' && await treasuryOn(row.companyId)) throw ApiError.conflict('Treasury pays this company\'s driver allowances. It is waiting in the Treasury queue.');
  const result = await markPayablePaid({ model: 'fleetEarning', record: row }, req.user, req.body || {});
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'FleetEarning', entityId: row.id, metadata: { paid: true }, ipAddress: req.ip });
  res.json({ success: true, data: result });
});

// ── Trip expenses ────────────────────────────────────────────────────────────
export const listExpenses = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  let where = { ...scope };
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const operational = await coordinatorOperationalVehicleIds(req);
    const trips = operational.vehicleIds.length
      ? await prisma.trip.findMany({ where: { vehicleId: { in: operational.vehicleIds }, deletedAt: null }, select: { id: true } })
      : [];
    const tripIds = trips.map((trip) => trip.id);
    where.OR = [
      { vehicleId: { in: operational.vehicleIds.concat('__none__') } },
      { tripId: { in: tripIds.concat('__none__') } },
    ];
  } else {
    Object.assign(where, await financeRoleScope(req));
  }
  if (req.query.status) where.status = req.query.status;
  if (req.query.tripId) {
    if (req.user.role === 'DRIVER') {
      const own = await ownDriverContext(req, req.query.tripId);
      where.tripId = own.trip.id;
    } else if (req.user.role === 'TRANSPORT_COORDINATOR') {
      const allowedTripIds = (where.OR?.find((part) => part.tripId)?.tripId?.in || []);
      if (!allowedTripIds.includes(req.query.tripId)) throw ApiError.forbidden('This trip is not under your current truck responsibility');
      where.tripId = req.query.tripId;
      delete where.OR;
    } else {
      where.tripId = req.query.tripId;
    }
  }
  const rows = await prisma.tripExpense.findMany({ where, orderBy: { createdAt: 'desc' }, take: 300 });
  // Where each one stands in its approval chain: who approved, who is next, and whether this user may act.
  const inChain = rows.filter((r) => ['SUBMITTED', 'COORDINATOR_APPROVED', 'MANAGER_APPROVED', 'FINANCE_APPROVED'].includes(r.status));
  const states = await statesFor(inChain, req.user).catch(() => new Map());
  res.json({ success: true, data: rows.map((r) => (states.has(r.id) ? { ...r, chain: states.get(r.id) } : r)) });
});

// Trip expense fields a creator may set (and edit until it is approved).
const EXPENSE_PAYMENT_METHODS = ['CASH', 'CARD', 'MOBILE_MONEY', 'BANK', 'VOUCHER', 'COMPANY_ACCOUNT'];
const EDITABLE_STATUSES = ['DRAFT', 'SUBMITTED', 'RETURNED'];

async function expenseFields(b, companyId) {
  const categories = await loadExpenseCategories(companyId);
  const resolved = resolveCategory(categories, { categoryCode: b.categoryCode, category: b.category });
  if (!resolved) throw ApiError.badRequest('Choose an active expense category');
  const amount = Number(b.amount);
  if (!(amount > 0)) throw ApiError.badRequest('Amount must be greater than zero');
  const date = b.expenseDate ? new Date(b.expenseDate) : null;
  if (date && Number.isNaN(date.getTime())) throw ApiError.badRequest('Invalid expense date');
  const method = b.paymentMethod ? String(b.paymentMethod).toUpperCase() : null;
  if (method && !EXPENSE_PAYMENT_METHODS.includes(method)) throw ApiError.badRequest(`Payment method must be one of ${EXPENSE_PAYMENT_METHODS.join(', ')}`);
  return {
    category: resolved.category,
    categoryCode: resolved.categoryCode,
    description: b.description || null,
    amount,
    currency: String(b.currency || 'TZS').toUpperCase(),
    receiptKey: b.receiptKey || null,
    expenseDate: date,
    payee: b.payee || null,
    paymentMethod: method,
    notes: b.notes || null,
    workshopJobId: b.workshopJobId || null,
  };
}

// Charges whose planned amount is fixed for the trip; per-km, per-tonne and
// per-day charges depend on the load and still go for approval.
const FIXED_CHARGE_BASES = ['PER_TRIP', 'PER_CROSSING'];

/** A charge on the trip's own route, not yet recorded on this trip. */
async function plannedRouteCharge(trip, id) {
  if (!trip?.routeId) throw ApiError.badRequest('This shipment has no route, so it has no planned charges');
  const charge = await prisma.routeChargeTemplate.findFirst({ where: { id: String(id), routeId: trip.routeId, isActive: true } });
  if (!charge) throw ApiError.badRequest("That charge is not on this shipment's route");
  await assertChargeOpen(prisma, trip.id, charge);
  return charge;
}

/** The charge is not recorded on this trip yet (checked again under the trip lock). */
async function assertChargeOpen(client, tripId, charge) {
  const already = await client.tripExpense.findFirst({ where: { tripId, routeChargeId: charge.id, status: { notIn: ['REJECTED'] } }, select: { id: true } });
  if (already) throw ApiError.conflict(`${charge.label} is already recorded on this shipment`);
}

export const paysPlannedCharge = (charge, fields) => FIXED_CHARGE_BASES.includes(charge.basis || 'PER_TRIP')
  && Math.abs(Number(fields.amount) - Number(charge.amount)) < 0.005
  && String(fields.currency || 'TZS').toUpperCase() === String(charge.currency || 'TZS').toUpperCase();

/** The same trip, category, amount and day (or the same receipt) is a duplicate. */
async function assertNotDuplicate(companyId, data, exceptId = null) {
  const day = data.expenseDate || new Date();
  const start = new Date(day); start.setHours(0, 0, 0, 0);
  const end = new Date(start.getTime() + 864e5);
  const or = [];
  if (data.receiptKey) or.push({ receiptKey: data.receiptKey });
  if (data.tripId) {
    or.push({
      tripId: data.tripId, category: data.category, categoryCode: data.categoryCode, amount: data.amount,
      OR: [{ expenseDate: { gte: start, lt: end } }, { expenseDate: null, createdAt: { gte: start, lt: end } }],
    });
  }
  if (!or.length) return;
  const dup = await prisma.tripExpense.findFirst({ where: { companyId, status: { notIn: ['REJECTED'] }, OR: or, ...(exceptId ? { NOT: { id: exceptId } } : {}) }, select: { id: true } });
  if (dup) throw ApiError.conflict('This expense looks like one already recorded (same receipt, or same trip, category, amount and day)');
}

const writeHistory = (expenseId, userId, action, { fromStatus = null, toStatus = null, changes = null, note = null } = {}) => prisma.tripExpenseHistory
  .create({ data: { expenseId, byUserId: userId, action, fromStatus, toStatus, changes, note } })
  .catch(() => null); // history must never block the expense itself

export const expenseCategories = asyncHandler(async (req, res) => {
  const companyId = req.query.companyId || req.actingCompanyId || req.user.companyId || null;
  const all = await loadExpenseCategories(companyId);
  res.json({ success: true, data: req.query.all === 'true' ? all : all.filter((c) => c.isActive) });
});

const NOT_SPENT = ['REJECTED', 'CANCELLED'];

/**
 * What the trip's plan still has for this category: its planned charges (not
 * the contingency buffer) less what was already asked on the trip. Null when
 * the plan has nothing for it (an additional, unplanned expense) or it is in
 * another currency.
 */
export async function planLeft(tripId, fields, excludeId = null) {
  if (!tripId) return null;
  // Information for the approvers only: it never stops an expense being recorded.
  try { return await readPlanLeft(tripId, fields, excludeId); } catch { return null; }
}

async function readPlanLeft(tripId, fields, excludeId) {
  const sameCategory = fields.categoryCode
    ? { OR: [{ categoryCode: fields.categoryCode }, { categoryCode: null, category: fields.category }] }
    : { category: fields.category };
  const planned = await prisma.tripPlannedCharge.findMany({ where: { tripId, source: { not: 'CONTINGENCY' }, ...sameCategory }, select: { plannedAmount: true, currency: true } });
  if (!planned.length) return null;
  const ccy = String(fields.currency || 'TZS').toUpperCase();
  if (planned.some((c) => String(c.currency || 'TZS').toUpperCase() !== ccy)) return null;
  const spent = await prisma.tripExpense.aggregate({
    where: { tripId, status: { notIn: NOT_SPENT }, currency: ccy, ...sameCategory, ...(excludeId ? { id: { not: excludeId } } : {}) },
    _sum: { amount: true },
  });
  const total = planned.reduce((sum, c) => sum + Number(c.plannedAmount), 0);
  return Math.max(0, Math.round((total - Number(spent._sum.amount || 0)) * 100) / 100);
}

const truthy = (v) => v === true || v === 'true' || v === 1 || v === '1';

export const createExpense = asyncHandler(async (req, res) => {
  const b = { ...req.body };
  let companyId = b.companyId || req.actingCompanyId;
  if (req.user.role === 'DRIVER') {
    const own = await ownDriverContext(req, b.tripId || null);
    b.driverId = own.driverId;
    b.vehicleId = own.trip?.vehicleId || own.driver.assignedVehicleId || null;
    companyId = own.driver.companyId;
  }
  await guard(req, companyId);
  let trip = null;
  if (b.tripId) {
    trip = await prisma.trip.findFirst({ where: { id: b.tripId, companyId, deletedAt: null }, select: { id: true, vehicleId: true, driverId: true, routeId: true } });
    if (!trip) throw ApiError.badRequest('Trip not found in this company');
  }
  // A Transport Coordinator records expenses on their own trucks only.
  if (isCoordinator(req.user)) await assertCoordinatorTruck(req.user, b.vehicleId || trip?.vehicleId, 'You can record expenses only on your own trucks');
  const fields = await expenseFields(b, companyId);
  const charge = b.routeChargeId ? await plannedRouteCharge(trip, b.routeChargeId) : null;
  // A planned charge at its planned amount needs one approval (the final level,
  // normally Finance) and is then paid like any expense. Paid differently, it
  // goes through the full approval chain as usual.
  const asPlanned = !!charge && paysPlannedCharge(charge, fields);
  // Beyond the plan (or an emergency on the road): kept on the expense so the approvers see it.
  const plannedAmount = charge ? null : await planLeft(trip?.id, fields);
  const data = {
    companyId,
    tripId: trip?.id || null,
    // Linked to the trip: its truck, driver and route unless given.
    driverId: b.driverId || trip?.driverId || null,
    vehicleId: b.vehicleId || trip?.vehicleId || null,
    routeId: trip?.routeId || null,
    ...fields,
    ...(charge ? { routeChargeId: charge.id } : {}),
    isEmergency: !asPlanned && truthy(b.isEmergency),
    plannedAmount,
    status: asPlanned ? 'SUBMITTED' : initialStatus(b),
    createdById: req.user.id,
  };
  // A planned charge is checked against the charge itself (once per trip), not by amount and day.
  if (!charge) await assertNotDuplicate(companyId, data);
  const row = charge
    // Locked on the trip: two taps (or two people) cannot record the same charge twice.
    ? await prisma.$transaction(async (tx) => {
      await lockTrips(tx, [trip.id]);
      await assertChargeOpen(tx, trip.id, charge);
      return tx.tripExpense.create({ data });
    })
    : await prisma.tripExpense.create({ data });
  if (row.status === 'SUBMITTED') await (asPlanned ? onPlannedChargeSubmitted : onSubmitted)(row, req.user.id);
  await writeHistory(row.id, req.user.id, 'CREATE', { toStatus: row.status, note: asPlanned ? `Planned route charge "${charge.label}" at the planned amount: one approval before payment` : null });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'TripExpense', entityId: row.id, metadata: { amount: row.amount, category: row.categoryCode || row.category, tripId: row.tripId }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

/** Change an expense before it is approved (creator, or a reviewer when returned). */
export const updateExpense = asyncHandler(async (req, res) => {
  const row = await prisma.tripExpense.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Expense not found');
  await guard(req, row.companyId);
  if (!EDITABLE_STATUSES.includes(row.status)) throw ApiError.conflict('An expense can only be changed before it is approved');
  if (row.createdById !== req.user.id && req.user.role === 'DRIVER') throw ApiError.forbidden('You can only change your own expenses');
  const merged = { ...row, ...req.body, amount: req.body.amount ?? row.amount, categoryCode: req.body.categoryCode ?? (req.body.category ? null : row.categoryCode) };
  const fields = await expenseFields(merged, row.companyId);
  await assertNotDuplicate(row.companyId, { ...fields, tripId: row.tripId }, row.id);
  const changes = {};
  for (const [k, v] of Object.entries(fields)) {
    const before = row[k] instanceof Date ? row[k].toISOString() : row[k] == null ? null : String(row[k]);
    const after = v instanceof Date ? v.toISOString() : v == null ? null : String(v);
    if (before !== after) changes[k] = { from: before, to: after };
  }
  if (!Object.keys(changes).length) return res.json({ success: true, data: row });
  const updated = await prisma.tripExpense.update({ where: { id: row.id }, data: fields });
  await writeHistory(row.id, req.user.id, 'EDIT', { fromStatus: row.status, toStatus: row.status, changes, note: req.body.note || null });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'TripExpense', entityId: row.id, metadata: changes, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

export const expenseHistory = asyncHandler(async (req, res) => {
  const row = await prisma.tripExpense.findUnique({ where: { id: req.params.id }, include: { history: { orderBy: { createdAt: 'asc' } } } });
  if (!row) throw ApiError.notFound('Expense not found');
  await guard(req, row.companyId);
  res.json({ success: true, data: row.history });
});

export const transitionExpense = asyncHandler(async (req, res) => {
  const row = await prisma.tripExpense.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Expense not found');
  const to = req.body.to;
  const reason = String(req.body.reason || req.body.note || '').trim() || null;
  // Approving, returning and rejecting follow the company's approval chain:
  // only the level it waits for (or an emergency approver) may act, one step at a time.
  if (to === 'RETURNED' || to === 'REJECTED') {
    return res.json({ success: true, data: await returnExpense(row.id, req.user, { reject: to === 'REJECTED', reason, ip: req.ip }) });
  }
  if (['COORDINATOR_APPROVED', 'MANAGER_APPROVED', 'FINANCE_APPROVED', 'APPROVED'].includes(to)) {
    return res.json({ success: true, data: await approveExpense(row.id, req.user, { note: reason, ip: req.ip }) });
  }
  await guard(req, row.companyId);
  assertTransition(row.status, to);
  const updated = await updateIfStatus('tripExpense', row.id, 'status', row.status, { status: to });
  if (to === 'SUBMITTED') await onSubmitted(updated, req.user.id);
  else await writeHistory(row.id, req.user.id, 'TRANSITION', { fromStatus: row.status, toStatus: to, note: reason });
  await logActivity({ userId: req.user.id, action: 'TRANSITION', entity: 'TripExpense', entityId: row.id, metadata: { from: row.status, to, reason }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

export const payExpense = asyncHandler(async (req, res) => {
  const row = await prisma.tripExpense.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Expense not found');
  await guard(req, row.companyId);
  if (row.status !== 'APPROVED' && row.status !== 'SENT_TO_TREASURY') throw ApiError.badRequest('Only an approved expense can be marked paid');
  // Route charges go through Treasury too, like every other trip expense.
  if (!row.workshopJobId && await treasuryOn(row.companyId)) throw ApiError.conflict('Treasury pays this company\'s trip expenses. It is waiting in the Treasury queue.');
  const result = await markPayablePaid({ model: 'tripExpense', record: row }, req.user, req.body || {});
  await prisma.tripExpenseHistory.create({ data: { expenseId: row.id, byUserId: req.user.id, action: 'PAY', fromStatus: row.status, toStatus: 'PAID' } }).catch(() => null);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'TripExpense', entityId: row.id, metadata: { paid: true }, ipAddress: req.ip });
  res.json({ success: true, data: result });
});

// ── Fines (never auto-deducted from payroll) ─────────────────────────────────
export const listFines = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  let where;
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const tc = await coordinatorOperationalVehicleIds(req);
    where = { ...scope, vehicleId: { in: tc.vehicleIds.length ? tc.vehicleIds : ['__none__'] } };
  } else {
    const roleScope = await financeRoleScope(req);
    where = { ...scope, ...roleScope };
  }
  if (req.query.status) where.status = req.query.status;
  const rows = await prisma.fine.findMany({ where, orderBy: { createdAt: 'desc' }, take: 300 });
  res.json({ success: true, data: rows });
});

export const createFine = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  await guard(req, companyId);
  const b = req.body;
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    if (!b.vehicleId) throw ApiError.badRequest('Select one of your trucks for the fine');
    const tc = await coordinatorOperationalVehicleIds(req);
    if (!tc.vehicleIds.includes(b.vehicleId) || !(await canCoordinatorOperateVehicle({ companyId: tc.employee.companyId, vehicleId: b.vehicleId, coordinatorId: tc.employee.id }))) throw ApiError.forbidden('You can only record fines for trucks currently under your operational responsibility');
  }
  let driverId = b.driverId || null;
  if (req.user.role === 'DRIVER') driverId = await resolveDriverProfileId(req.user.id).catch(() => null);
  const row = await prisma.fine.create({ data: {
    companyId, tripId: b.tripId || null, driverId, vehicleId: b.vehicleId || null, trailerId: b.trailerId || null,
    category: b.category || 'OTHER', authority: b.authority || null, reference: b.reference || null, fineDate: b.fineDate ? new Date(b.fineDate) : null,
    location: b.location || null, amount: b.amount, currency: b.currency || 'TZS', description: b.description || null,
    controlNumber: b.controlNumber || null,
    attachments: Array.isArray(b.attachments) && b.attachments.length ? b.attachments : undefined,
    documentKey: Array.isArray(b.attachments) && b.attachments[0]?.key ? b.attachments[0].key : (b.documentKey || null),
    driverExplanation: b.driverExplanation || null, responsibleParty: b.responsibleParty || 'DRIVER',
    approvalStatus: 'SUBMITTED', status: 'RECORDED', submittedById: req.user.id, createdById: req.user.id,
  } });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'Fine', entityId: row.id, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

// First approval belongs to the Operations Manager; Transport Managers no
// longer approve (fleetPermissions.js TM_REMOVED_APPROVAL_KEYS).
const FINE_MANAGER_ROLES = ['OPERATIONS_MANAGER', 'SUPER_ADMIN'];
const FINE_GM_ROLES = ['SUPER_ADMIN'];

// Advance a fine through the approval ladder. Body: { action: 'APPROVE'|'REJECT', reason }.
export const transitionFine = asyncHandler(async (req, res) => {
  const row = await prisma.fine.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Fine not found');
  const { accessibleCompanyIds } = await import('../../utils/companyScope.js');
  const companyIds = await accessibleCompanyIds(req.user);
  if (companyIds !== 'ALL' && !companyIds.includes(row.companyId)) throw ApiError.forbidden('No access to this company');
  const action = String(req.body.action || '').toUpperCase();
  const reason = req.body.reason || null;
  const role = req.user.role;
  const data = {};
  const stage = row.approvalStatus;
  if ([row.createdById, row.submittedById].includes(req.user.id)) throw ApiError.forbidden('You cannot approve or reject your own fine');
  if (stage === 'MANAGER_APPROVED' && row.managerApprovedById === req.user.id) throw ApiError.forbidden('Final approval requires a different approver');

  // Approver eligibility is role-driven, but we also honour explicit fleet
  // permissions so any custom role granted first-review or final-approval can
  // act — keeping "whoever can approve it can see and action it" consistent.
  const { hasFleetPermission } = await import('../../utils/fleetAccess.js');
  const isManagerApprover = FINE_MANAGER_ROLES.includes(role)
    || await hasFleetPermission(req.user, 'fleet.fine.review', row.companyId)
    || await hasFleetPermission(req.user, 'fleet.fine.manage', row.companyId);
  const isFinalApprover = FINE_GM_ROLES.includes(role)
    || await hasFleetPermission(req.user, 'fleet.fine.approve', row.companyId);

  if (action === 'REJECT') {
    if (!reason || String(reason).trim().length < 3) throw ApiError.badRequest('A reason is required to reject a fine');
    const canReject = (stage === 'SUBMITTED' && isManagerApprover)
      || (stage === 'MANAGER_APPROVED' && isFinalApprover);
    if (!canReject) throw ApiError.forbidden('You cannot reject this fine at its current stage');
    data.approvalStatus = 'REJECTED'; data.rejectionReason = reason; data.status = 'DISPUTED';
  } else if (action === 'APPROVE') {
    if (stage === 'SUBMITTED') {
      if (!isManagerApprover) throw ApiError.forbidden('First approval is done by the Operations Manager');
      data.approvalStatus = 'MANAGER_APPROVED'; data.managerApprovedById = req.user.id; data.rejectionReason = null;
    } else if (stage === 'MANAGER_APPROVED') {
      if (!isFinalApprover) throw ApiError.forbidden('Final approval is done by the General Manager');
      data.approvalStatus = 'SENT_TO_TREASURY'; data.gmApprovedById = req.user.id; data.status = 'CONFIRMED';
      data.paymentRequestId = null;
    } else {
      throw ApiError.badRequest(`A fine at stage ${stage} cannot be approved`);
    }
  } else {
    throw ApiError.badRequest('action must be APPROVE or REJECT');
  }

  const updated = await updateIfStatus('fine', row.id, 'approvalStatus', stage, data);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Fine', entityId: row.id, metadata: { approvalStatus: updated.approvalStatus, action }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

export const updateFine = asyncHandler(async (req, res) => {
  const row = await prisma.fine.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Fine not found');
  await guard(req, row.companyId);
  if (req.user.role === 'TRANSPORT_COORDINATOR') {
    const tc = await coordinatorOperationalVehicleIds(req);
    if (!row.vehicleId || !tc.vehicleIds.includes(row.vehicleId)) throw ApiError.forbidden('You can only edit fines for trucks currently under your operational responsibility');
    if (req.body.vehicleId && !tc.vehicleIds.includes(req.body.vehicleId)) throw ApiError.forbidden("You cannot move this fine to another coordinator\'s truck");
  }
  const b = req.body; const data = {};
  for (const k of ['responsibleParty', 'driverExplanation', 'description', 'authority', 'reference', 'controlNumber', 'amount', 'category', 'vehicleId', 'driverId', 'attachments']) if (k in b) data[k] = b[k];
  const updated = await prisma.fine.update({ where: { id: row.id }, data });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'Fine', entityId: row.id, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

/* ── Planned route charges for many trucks at once ────────────────────────── */

// Trips on the road (or about to be) whose planned charges are being paid.
const BOARD_EXCLUDED = ['DRAFT', 'AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'DECLINED', 'COMPLETED', 'CLOSED', 'CANCELLED', 'SUSPENDED'];
const driverLabel = (d) => d?.operationalName || d?.licenceName || d?.externalName || null;

/** Trips the caller may record charges on: the company scope, a TC's own trucks only. */
async function chargeableTrips(req, extra = {}) {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const where = { ...scope, deletedAt: null, routeId: { not: null }, status: { notIn: BOARD_EXCLUDED }, ...extra };
  const operational = await coordinatorOperationalVehicleIds(req);
  if (operational) where.vehicleId = { in: operational.vehicleIds.concat('__none__') };
  return prisma.trip.findMany({
    where, orderBy: { createdAt: 'desc' }, take: 500,
    select: { id: true, number: true, shipmentNumber: true, status: true, companyId: true, routeId: true, vehicleId: true, driverId: true, loadingPoint: true, offloadingPoint: true },
  });
}

/**
 * GET /fleet/expenses/planned-charges?routeId=
 * Every active trip with its route's planned charges and whether each is
 * already recorded, so many trucks' charges can be posted in one go.
 */
export const plannedChargeBoard = asyncHandler(async (req, res) => {
  const trips = await chargeableTrips(req, req.query.routeId ? { routeId: String(req.query.routeId) } : {});
  const routeIds = [...new Set(trips.map((t) => t.routeId))];
  const vehicleIds = [...new Set(trips.map((t) => t.vehicleId).filter(Boolean))];
  const driverIds = [...new Set(trips.map((t) => t.driverId).filter(Boolean))];
  const [routes, templates, vehicles, drivers, recorded] = await Promise.all([
    routeIds.length ? prisma.route.findMany({ where: { id: { in: routeIds } }, select: { id: true, name: true, origin: true, destination: true } }) : [],
    routeIds.length ? prisma.routeChargeTemplate.findMany({ where: { routeId: { in: routeIds }, clientId: null, isActive: true }, orderBy: { sequence: 'asc' } }) : [],
    vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } }) : [],
    driverIds.length ? prisma.driverProfile.findMany({ where: { id: { in: driverIds } }, select: { id: true, operationalName: true, licenceName: true, externalName: true } }).catch(() => []) : [],
    trips.length ? prisma.tripExpense.findMany({ where: { tripId: { in: trips.map((t) => t.id) }, routeChargeId: { not: null }, status: { notIn: ['REJECTED'] } }, select: { tripId: true, routeChargeId: true, status: true, amount: true, currency: true, expenseDate: true, createdAt: true } }) : [],
  ]);
  const routeBy = new Map(routes.map((r) => [r.id, r]));
  const regBy = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  const driverBy = new Map(drivers.map((d) => [d.id, driverLabel(d)]));
  const recBy = new Map(recorded.map((e) => [`${e.tripId}|${e.routeChargeId}`, { status: e.status, amount: Number(e.amount), currency: e.currency, date: e.expenseDate || e.createdAt }]));
  const chargesBy = new Map();
  for (const c of templates) {
    if (!chargesBy.has(c.routeId)) chargesBy.set(c.routeId, []);
    chargesBy.get(c.routeId).push(c);
  }
  const rows = trips.map((t) => ({
    id: t.id, number: t.number, shipmentNumber: t.shipmentNumber, status: t.status,
    truck: regBy.get(t.vehicleId) || null, driver: driverBy.get(t.driverId) || null,
    from: t.loadingPoint, to: t.offloadingPoint,
    route: routeBy.get(t.routeId) ? { id: t.routeId, name: routeBy.get(t.routeId).name } : null,
    charges: (chargesBy.get(t.routeId) || []).map((c) => ({
      id: c.id, code: c.code, label: c.label, location: c.location, basis: c.basis, amount: Number(c.amount), currency: c.currency,
      fixed: FIXED_CHARGE_BASES.includes(c.basis || 'PER_TRIP'), recorded: recBy.get(`${t.id}|${c.id}`) || null,
    })),
  })).filter((t) => t.charges.length);
  res.json({ success: true, data: { trips: rows, routes: routes.filter((r) => rows.some((t) => t.route?.id === r.id)) } });
});

/**
 * POST /fleet/expenses/planned-charges
 * { items: [{ tripId, routeChargeId }], expenseDate?, paymentMethod?, payee? }
 * Records each planned charge at its planned amount, for one approval (the
 * final level, normally Finance) before it is paid. Items that cannot post are
 * reported, not failed as a whole.
 */
export const postPlannedCharges = asyncHandler(async (req, res) => {
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  if (!items.length) throw ApiError.badRequest('Choose at least one charge to post');
  if (items.length > 500) throw ApiError.badRequest('Post at most 500 charges at a time');
  const expenseDate = req.body.expenseDate ? new Date(req.body.expenseDate) : null;
  if (expenseDate && Number.isNaN(expenseDate.getTime())) throw ApiError.badRequest('Invalid date paid');
  const paymentMethod = String(req.body.paymentMethod || 'CASH').toUpperCase();
  if (!EXPENSE_PAYMENT_METHODS.includes(paymentMethod)) throw ApiError.badRequest(`Payment method must be one of ${EXPENSE_PAYMENT_METHODS.join(', ')}`);
  const payee = req.body.payee ? String(req.body.payee).trim() || null : null;

  const tripIds = [...new Set(items.map((i) => String(i.tripId)))];
  const trips = new Map((await chargeableTrips(req, { id: { in: tripIds } })).map((t) => [t.id, t]));
  const posted = [];
  const skipped = [];
  const categoriesBy = new Map();
  for (const item of items) {
    const trip = trips.get(String(item.tripId));
    const skip = (reason) => skipped.push({ tripId: item.tripId, routeChargeId: item.routeChargeId, reason });
    if (!trip) { skip('Trip not found, not active, or not one of your trucks'); continue; }
    try {
      const charge = await plannedRouteCharge(trip, item.routeChargeId);
      if (!FIXED_CHARGE_BASES.includes(charge.basis || 'PER_TRIP')) { skip(`${charge.label} depends on the load: add it on the shipment with the amount paid`); continue; }
      if (!categoriesBy.has(trip.companyId)) categoriesBy.set(trip.companyId, await loadExpenseCategories(trip.companyId));
      const cats = categoriesBy.get(trip.companyId);
      const resolved = resolveCategory(cats, { categoryCode: charge.code }) || resolveCategory(cats, { categoryCode: 'OTHER' });
      if (!resolved) { skip('No active expense category for this charge'); continue; }
      const row = await prisma.$transaction(async (tx) => {
        await lockTrips(tx, [trip.id]);
        await assertChargeOpen(tx, trip.id, charge);
        return tx.tripExpense.create({ data: {
        companyId: trip.companyId, tripId: trip.id, driverId: trip.driverId || null, vehicleId: trip.vehicleId || null, routeId: trip.routeId,
        category: resolved.category, categoryCode: resolved.categoryCode,
        description: [charge.label, charge.location && charge.location !== charge.label ? charge.location : null].filter(Boolean).join(' · '),
        amount: Number(charge.amount), currency: String(charge.currency || 'TZS').toUpperCase(),
        expenseDate, paymentMethod, payee,
        routeChargeId: charge.id, status: 'SUBMITTED', createdById: req.user.id,
      } });
      });
      await onPlannedChargeSubmitted(row, req.user.id);
      await writeHistory(row.id, req.user.id, 'CREATE', { toStatus: 'SUBMITTED', note: `Planned route charge "${charge.label}" recorded in bulk at the planned amount: one approval before payment` });
      posted.push({ id: row.id, tripId: trip.id, routeChargeId: charge.id, amount: Number(row.amount), currency: row.currency });
    } catch (e) {
      skip(e.message || 'Could not post');
    }
  }
  if (posted.length) {
    await logActivity({ userId: req.user.id, action: 'BULK_PLANNED_CHARGES', entity: 'TripExpense', entityId: posted[0].id, metadata: { posted: posted.length, skipped: skipped.length, trips: new Set(posted.map((p) => p.tripId)).size }, ipAddress: req.ip });
  }
  res.status(posted.length ? 201 : 200).json({ success: true, data: { posted, skipped } });
});

/* ── Driver mileage on a trip: paid at the start of the journey ───────────── */

async function mileageTrip(req) {
  const status = await tripMileageStatus(String(req.params.id));
  if (!status) throw ApiError.notFound('Trip not found');
  await guard(req, status.trip.companyId);
  if (isCoordinator(req.user)) await assertCoordinatorTruck(req.user, status.trip.vehicleId, 'You can only post mileage on your own trucks');
  return status;
}

const MILEAGE_KINDS = ['ONGOING_MILEAGE', 'RETURN_MILEAGE'];

/** GET /fleet/trips/:id/mileage — each leg's allowance and whether it is recorded, owed or paid. */
export const getTripMileage = asyncHandler(async (req, res) => {
  const { trip, legs } = await mileageTrip(req);
  const driver = trip.driverId ? await prisma.driverProfile.findUnique({ where: { id: trip.driverId }, select: { operationalName: true, licenceName: true, externalName: true } }).catch(() => null) : null;
  res.json({ success: true, data: {
    tripId: trip.id, number: trip.number, status: trip.status, hasDriver: !!trip.driverId,
    driver: driver?.operationalName || driver?.licenceName || driver?.externalName || null,
    legs,
    // Finance pays mileage (its one approval); with Treasury on it is queued for Treasury instead.
    canPay: MILEAGE_RELEASE_ROLES.includes(req.user?.role),
    treasury: await treasuryOn(trip.companyId),
  } });
});

/**
 * POST /fleet/trips/:id/mileage/pay { kinds?, paymentMethod?, paidOn?, note? }
 * Finance releases a trip's mileage — its one approval. Paid now with a
 * reference and proof of payment, or (Treasury on) approved into the Treasury
 * queue. Fleet staff no longer mark mileage paid: they see it waiting for Finance.
 */
export const payTripMileageNow = asyncHandler(async (req, res) => {
  if (!MILEAGE_RELEASE_ROLES.includes(req.user?.role)) {
    throw ApiError.forbidden('Driver mileage is approved and paid by Finance. It is waiting for Finance on this trip.');
  }
  const { trip } = await mileageTrip(req);
  if (!trip.driverId) throw ApiError.badRequest('This trip has no driver to pay');
  if (['CANCELLED', 'DRAFT', 'DECLINED'].includes(trip.status)) throw ApiError.badRequest('Mileage is paid once the trip is under way');
  const kinds = (Array.isArray(req.body.kinds) && req.body.kinds.length ? req.body.kinds : ['ONGOING_MILEAGE']).map(String);
  if (kinds.some((k) => !MILEAGE_KINDS.includes(k))) throw ApiError.badRequest('Choose outbound and/or return mileage');
  const companyId = (await prisma.trip.findUnique({ where: { id: trip.id }, select: { companyId: true } }))?.companyId;
  const treasury = await treasuryOn(companyId);
  const result = await payTripMileage(trip.id, { kinds, payment: req.body || {}, note: String(req.body.note || '').trim(), actor: req.user, treasury });
  if (!result.paid.length && !result.sentToTreasury.length) throw ApiError.badRequest(result.skipped[0]?.reason || 'Nothing to pay');
  await logActivity({ userId: req.user.id, action: 'MILEAGE_PAID', entity: 'Trip', entityId: trip.id, metadata: { paid: result.paid, sentToTreasury: result.sentToTreasury, reference: req.body.reference || null }, ipAddress: req.ip });
  if (result.paid.some((p) => p.kind === 'ONGOING_MILEAGE')) await onMileageReleased(trip.id, req.user);
  const { legs } = await tripMileageStatus(trip.id);
  res.json({ success: true, data: { ...result, legs } });
});
