import prisma from '../../config/prisma.js';
import { teamCoordinatorIds } from '../../services/fleet/responsibility.service.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { fleetScopeWhere, canAccessFleetCompany } from '../../utils/fleetAccess.js';
import { assertTransition, markPayablePaid } from '../../services/fleet/payables.service.js';
import { resolveDriverProfileId } from '../../services/fleet/dailyUpdate.service.js';
import { activeTemporaryAssignmentsForCoordinator, activeOutgoingAssignmentsForCoordinator, canCoordinatorOperateVehicle } from '../../services/fleet/responsibility.service.js';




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
    const updated = await prisma[model].update({ where: { id: row.id }, data: { status: 'SUBMITTED' } });
    await logActivity({ userId: req.user.id, action: 'SUBMIT', entity, entityId: row.id, ipAddress: req.ip });
    res.json({ success: true, data: updated });
  });
}

async function guard(req, companyId) {
  if (!companyId) throw ApiError.badRequest('companyId is required');
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('No fleet access to this company');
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
  res.json({ success: true, data: rows });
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
  const updated = await prisma.fleetEarning.update({ where: { id: row.id }, data: { status: to, approvedById: req.user.id } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'FleetEarning', entityId: row.id, metadata: { to }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// Mark an APPROVED earning as paid locally.
export const payEarning = asyncHandler(async (req, res) => {
  const row = await prisma.fleetEarning.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Earning not found');
  await guard(req, row.companyId);
  if (row.status !== 'APPROVED' && row.status !== 'SENT_TO_TREASURY') throw ApiError.badRequest('Only an approved earning can be marked paid');
  const result = await markPayablePaid({ model: 'fleetEarning', record: row }, req.user);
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
  res.json({ success: true, data: rows });
});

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
  const row = await prisma.tripExpense.create({ data: { companyId, tripId: b.tripId || null, driverId: b.driverId || null, vehicleId: b.vehicleId || null, category: b.category || 'OTHER', description: b.description || null, amount: b.amount, currency: b.currency || 'TZS', receiptKey: b.receiptKey || null, status: initialStatus(b), createdById: req.user.id } });
  res.status(201).json({ success: true, data: row });
});

export const transitionExpense = asyncHandler(async (req, res) => {
  const row = await prisma.tripExpense.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Expense not found');
  await guard(req, row.companyId);
  assertTransition(row.status, req.body.to);
  const updated = await prisma.tripExpense.update({ where: { id: row.id }, data: { status: req.body.to, approvedById: req.user.id } });
  res.json({ success: true, data: updated });
});

export const payExpense = asyncHandler(async (req, res) => {
  const row = await prisma.tripExpense.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Expense not found');
  await guard(req, row.companyId);
  if (row.status !== 'APPROVED' && row.status !== 'SENT_TO_TREASURY') throw ApiError.badRequest('Only an approved expense can be marked paid');
  const result = await markPayablePaid({ model: 'tripExpense', record: row }, req.user);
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

  const updated = await prisma.fine.update({ where: { id: row.id }, data });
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
