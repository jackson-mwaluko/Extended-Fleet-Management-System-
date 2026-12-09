/*
 * Reserve-pool drivers: how a TC gets one onto their truck.
 *
 * The company setting reservePickMode decides:
 *   PICK    — the TC picks the driver straight onto one of their trucks.
 *   REQUEST — the TC asks; a Transport Manager, Operations Manager or Driver Pool
 *             officer approves (the driver goes onto the truck at once) or rejects.
 * Managers and Driver Pool officers always allocate directly.
 */
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { canAccessFleetCompany, fleetScopeWhere, hasFleetPermission } from '../../utils/fleetAccess.js';
import { notify } from '../../services/notification.service.js';
import { canCoordinatorOperateVehicle } from '../../services/fleet/responsibility.service.js';
import { assignDriver, inReservePool } from './registryController.js';

const APPROVER_ROLES = ['SUPER_ADMIN', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'];
const MIN_REASON = 10;

export async function reservePickMode(companyId) {
  const s = companyId ? await prisma.fleetSetting.findUnique({ where: { companyId }, select: { reservePickMode: true } }).catch(() => null) : null;
  return s?.reservePickMode === 'REQUEST' ? 'REQUEST' : 'PICK';
}

/** May this person approve requests (and allocate pool drivers directly)? */
export async function canApprovePoolRequests(user, companyId) {
  if (APPROVER_ROLES.includes(user.role)) return true;
  return await hasFleetPermission(user, 'fleet.driver.manage', companyId) || hasFleetPermission(user, 'fleet.driver.pool.manage', companyId);
}

/**
 * What the reserve-pool button does for this person. Pure; exported for the tests.
 * ALLOCATE: allocate directly (manager, or a Driver Pool officer who is not a TC). PICK: a TC picks
 * straight away. REQUEST: a TC asks for approval. NONE: no button.
 */
export function poolAction({ isTc, canApprove, mode, canAssign }) {
  // Every TC follows the admin's setting, even one with the Driver Pool duty.
  if (isTc) return mode === 'REQUEST' ? 'REQUEST' : 'PICK';
  if (canApprove) return 'ALLOCATE';
  return canAssign ? 'ALLOCATE' : 'NONE';
}

const fullName = (p) => (p ? [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' ') : '');
const ownEmployee = (userId) => prisma.employee.findFirst({ where: { userId, deletedAt: null, isActive: true }, select: { id: true, companyId: true, firstName: true, lastName: true } });

// GET /fleet/reserve-pool/mode — the company setting and what this person's button does.
export const getPoolMode = asyncHandler(async (req, res) => {
  const companyId = req.query.companyId || req.actingCompanyId || req.user.companyId || null;
  const mode = await reservePickMode(companyId);
  const isTc = req.user.role === 'TRANSPORT_COORDINATOR';
  const canApprove = await canApprovePoolRequests(req.user, companyId);
  const canAssign = await hasFleetPermission(req.user, 'fleet.driver.assign', companyId);
  res.json({ success: true, data: { mode, canApprove, action: poolAction({ isTc, canApprove, mode, canAssign }) } });
});

async function decorate(rows) {
  if (!rows.length) return [];
  const [drivers, vehicles, users] = await Promise.all([
    prisma.driverProfile.findMany({ where: { id: { in: rows.map((r) => r.driverId) } }, select: { id: true, externalName: true, operationalName: true, employeeId: true, profilePhotoUrl: true, driverCode: true, category: true, assignedVehicleId: true } }),
    prisma.vehicle.findMany({ where: { id: { in: rows.map((r) => r.vehicleId) } }, select: { id: true, registrationNumber: true, assignedDriverId: true } }),
    prisma.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => [r.requestedById, r.decidedById]).filter(Boolean))] } }, select: { id: true, firstName: true, lastName: true, email: true } }),
  ]);
  const emps = new Map((await prisma.employee.findMany({ where: { id: { in: drivers.map((d) => d.employeeId).filter(Boolean) } }, select: { id: true, firstName: true, middleName: true, lastName: true } })).map((e) => [e.id, e]));
  const dMap = new Map(drivers.map((d) => [d.id, { id: d.id, name: d.operationalName || fullName(emps.get(d.employeeId)) || d.externalName || 'Driver', photoUrl: d.profilePhotoUrl, driverCode: d.driverCode, stillInPool: inReservePool(d) }]));
  const vMap = new Map(vehicles.map((v) => [v.id, v]));
  const uName = new Map(users.map((u) => [u.id, fullName(u) || u.email]));
  return rows.map((r) => ({ ...r, driver: dMap.get(r.driverId) || null, vehicle: vMap.get(r.vehicleId) || null, requestedBy: uName.get(r.requestedById) || null, decidedBy: r.decidedById ? uName.get(r.decidedById) || null : null }));
}

// GET /fleet/pool-requests?status=PENDING — approvers see every request in their companies; a TC their own.
export const listPoolRequests = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const status = req.query.status ? String(req.query.status).toUpperCase() : undefined;
  const canApprove = await canApprovePoolRequests(req.user, req.actingCompanyId || null);
  const where = { AND: [scope, ...(status ? [{ status }] : []), ...(canApprove && req.user.role !== 'TRANSPORT_COORDINATOR' ? [] : [{ OR: [{ requestedById: req.user.id }, ...(canApprove ? [{ status: 'PENDING' }] : [])] }])] };
  const rows = await prisma.driverPoolRequest.findMany({ where, orderBy: { createdAt: 'desc' }, take: 300 });
  res.json({ success: true, data: await decorate(rows), meta: { canApprove } });
});

async function approverUserIds(companyId) {
  const [byRole, byDuty] = await Promise.all([
    prisma.user.findMany({ where: { isActive: true, role: { in: ['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'] }, OR: [{ companyId }, { companies: { some: { id: companyId } } }] }, select: { id: true } }).catch(() => []),
    prisma.fleetBundleAssignment.findMany({ where: { bundle: 'DRIVER_POOL_OFFICER', OR: [{ companyId }, { companyId: null }] }, select: { userId: true } }).catch(() => []),
  ]);
  return [...new Set([...byRole.map((u) => u.id), ...byDuty.map((a) => a.userId)])];
}

// POST /fleet/pool-requests { driverId, vehicleId, reason?, note? } — a TC asks for a reserve driver.
export const createPoolRequest = asyncHandler(async (req, res) => {
  const { driverId, vehicleId } = req.body || {};
  const driver = await prisma.driverProfile.findUnique({ where: { id: driverId || '' } });
  if (!driver || driver.deletedAt) throw ApiError.notFound('Driver not found');
  if (!(await canAccessFleetCompany(req.user, driver.companyId))) throw ApiError.forbidden('No access to this company');
  if (!inReservePool(driver)) throw ApiError.badRequest('This driver is no longer in the reserve pool');
  const vehicle = await prisma.vehicle.findFirst({ where: { id: vehicleId || '', companyId: driver.companyId, deletedAt: null } });
  if (!vehicle) throw ApiError.badRequest('Pick one of your trucks');
  const me = await ownEmployee(req.user.id);
  if (req.user.role === 'TRANSPORT_COORDINATOR' && !(me && await canCoordinatorOperateVehicle({ companyId: vehicle.companyId, vehicleId: vehicle.id, coordinatorId: me.id }))) {
    throw ApiError.forbidden('You can request a driver for your own trucks only');
  }
  const reason = String(req.body.reason || '').trim() || null;
  if (vehicle.assignedDriverId && String(reason || '').length < MIN_REASON) throw ApiError.badRequest(`Say clearly why the truck's current driver should come off (at least ${MIN_REASON} characters)`);
  // Lock the driver row so a double submit cannot open two PENDING requests.
  const row = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "DriverProfile" WHERE id = ${driver.id} FOR UPDATE`;
    const already = await tx.driverPoolRequest.findFirst({ where: { driverId: driver.id, requestedById: req.user.id, status: 'PENDING' } });
    if (already) throw ApiError.conflict('You already asked for this driver; wait for the answer or cancel that request');
    return tx.driverPoolRequest.create({ data: {
      companyId: driver.companyId, driverId: driver.id, vehicleId: vehicle.id, requestedById: req.user.id, coordinatorId: me?.id || null,
      reason, note: String(req.body.note || '').trim() || null,
    } });
  });
  const [decorated] = await decorate([row]);
  const who = fullName(req.user) || req.user.email || 'A Transport Coordinator';
  for (const userId of await approverUserIds(driver.companyId)) {
    if (userId === req.user.id) continue;
    await notify({ userId, type: 'FLEET', title: 'Reserve driver requested', message: `${who} asks for ${decorated.driver?.name || 'a reserve driver'} on ${vehicle.registrationNumber}.`, link: '/fleet/driver-requests' }).catch(() => {});
  }
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'DriverPoolRequest', entityId: row.id, metadata: { driverId: driver.id, vehicleId: vehicle.id, reason }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: decorated });
});

async function loadPending(req) {
  const row = await prisma.driverPoolRequest.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Request not found');
  if (!(await canAccessFleetCompany(req.user, row.companyId))) throw ApiError.forbidden('No access to this company');
  if (row.status !== 'PENDING') throw ApiError.conflict(`This request was already ${row.status.toLowerCase()}`);
  return row;
}

// Conditional update: decide the request only while it is still PENDING, so two
// managers (or a manager and the TC cancelling) cannot both act on it.
async function decidePending(id, data) {
  const result = await prisma.driverPoolRequest.updateMany({ where: { id, status: 'PENDING' }, data });
  if (result.count !== 1) {
    const now = await prisma.driverPoolRequest.findUnique({ where: { id }, select: { status: true } });
    throw ApiError.conflict(`This request was already ${String(now?.status || 'decided').toLowerCase()}`);
  }
}
const tellRequester = (row, title, message) => notify({ userId: row.requestedById, type: 'FLEET', title, message, link: '/fleet/driver-requests' }).catch(() => {});

/** Run the normal "put this driver on the truck" with all its checks, history and notices. */
function allocate(req, row) {
  return new Promise((resolve, reject) => {
    const fakeReq = Object.assign(Object.create(req), { params: { id: row.vehicleId }, body: { driverId: row.driverId, reason: row.reason || 'Reserve-pool request approved' }, approvedPoolRequest: true });
    const fakeRes = { status() { return this; }, json: (body) => resolve(body) };
    assignDriver(fakeReq, fakeRes, (err) => (err ? reject(err) : resolve(null)));
  });
}

// POST /fleet/pool-requests/:id/approve { note? } — the driver goes onto the truck now.
export const approvePoolRequest = asyncHandler(async (req, res) => {
  const row = await loadPending(req);
  if (!(await canApprovePoolRequests(req.user, row.companyId))) throw ApiError.forbidden('Approving needs a Transport Manager, Operations Manager or the Driver Pool duty');
  if (row.requestedById === req.user.id) throw ApiError.forbidden('Someone else has to approve your own request');
  const driver = await prisma.driverProfile.findUnique({ where: { id: row.driverId } });
  if (!inReservePool(driver)) {
    await decidePending(row.id, { status: 'REJECTED', decidedById: req.user.id, decidedAt: new Date(), decisionNote: 'The driver is no longer in the reserve pool' });
    throw ApiError.conflict('The driver is no longer in the reserve pool; the request was closed');
  }
  const note = String(req.body?.note || '').trim() || null;
  // Claim the request before allocating, so a double approve allocates once.
  // If the allocation fails the claim is handed back to PENDING.
  await decidePending(row.id, { status: 'APPROVED', decidedById: req.user.id, decidedAt: new Date(), decisionNote: note });
  try {
    await allocate(req, row);
  } catch (err) {
    await prisma.driverPoolRequest.updateMany({ where: { id: row.id, status: 'APPROVED' }, data: { status: 'PENDING', decidedById: null, decidedAt: null, decisionNote: null } });
    throw err;
  }
  // Anyone else waiting for the same driver is told he has gone.
  const others = await prisma.driverPoolRequest.findMany({ where: { driverId: row.driverId, status: 'PENDING', id: { not: row.id } } });
  for (const o of others) {
    const closed = await prisma.driverPoolRequest.updateMany({ where: { id: o.id, status: 'PENDING' }, data: { status: 'REJECTED', decidedById: req.user.id, decidedAt: new Date(), decisionNote: 'Given to another truck' } });
    if (closed.count === 1) await tellRequester(o, 'Reserve driver request closed', 'The driver you asked for was given to another truck.');
  }
  const [d] = await decorate([{ ...row, status: 'APPROVED' }]);
  await tellRequester(row, 'Reserve driver approved', `${d.driver?.name || 'The driver'} is now on ${d.vehicle?.registrationNumber || 'your truck'}.`);
  await logActivity({ userId: req.user.id, action: 'APPROVE', entity: 'DriverPoolRequest', entityId: row.id, metadata: { driverId: row.driverId, vehicleId: row.vehicleId, note }, ipAddress: req.ip });
  res.json({ success: true, data: d });
});

// POST /fleet/pool-requests/:id/reject { note } — with a reason the TC sees.
export const rejectPoolRequest = asyncHandler(async (req, res) => {
  const row = await loadPending(req);
  if (!(await canApprovePoolRequests(req.user, row.companyId))) throw ApiError.forbidden('Rejecting needs a Transport Manager, Operations Manager or the Driver Pool duty');
  const note = String(req.body?.note || '').trim();
  if (note.length < 5) throw ApiError.badRequest('Say why the request is rejected (at least 5 characters)');
  await decidePending(row.id, { status: 'REJECTED', decidedById: req.user.id, decidedAt: new Date(), decisionNote: note });
  await tellRequester(row, 'Reserve driver request rejected', note);
  await logActivity({ userId: req.user.id, action: 'REJECT', entity: 'DriverPoolRequest', entityId: row.id, metadata: { note }, ipAddress: req.ip });
  res.json({ success: true });
});

// POST /fleet/pool-requests/:id/cancel — the TC takes their request back.
export const cancelPoolRequest = asyncHandler(async (req, res) => {
  const row = await loadPending(req);
  if (row.requestedById !== req.user.id) throw ApiError.forbidden('Only the person who asked can cancel');
  await decidePending(row.id, { status: 'CANCELLED', decidedAt: new Date() });
  res.json({ success: true });
});
