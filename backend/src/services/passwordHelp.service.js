/*
 * Forgotten password, for accounts that cannot receive a reset email.
 *
 * Drivers sign in with a username (their truck number) and their accounts carry
 * a stand-in address (…@driver.fleetops.local) that no mail can reach. When such
 * a person asks for a reset, the people who can reset it are told instead:
 *
 *   a driver   → the TC running their truck now (temporary TC during a handover),
 *                and the company's Transport and Operations Managers
 *   anyone else → the company's ICT Admins (and Super Admins)
 *
 * They reset it (Drivers page / Users & Roles) and hand over the temporary password.
 * Repeated requests within 15 minutes are ignored so nobody gets flooded.
 */
import prisma from '../config/prisma.js';
import logger from '../config/logger.js';
import { notify } from './notification.service.js';
import { operationalCoordinatorIdForVehicle } from './fleet/responsibility.service.js';

const QUIET_MS = 15 * 60 * 1000;
const lastAsked = new Map(); // userId → time of the last request

/** True when mail can really reach this address. Exported for the tests. */
export function canReceiveEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return false;
  return !/\.(local|localhost|invalid)$/.test(e);
}

const nameOf = (u) => [u?.firstName, u?.lastName].filter(Boolean).join(' ') || u?.username || u?.email || 'A user';

/** Who should reset this account's password: [{ userId, link }]. */
export async function passwordHelpers(user) {
  const companyId = user.companyId || null;
  const out = new Map();
  const add = (id, link) => { if (id && id !== user.id && !out.has(id)) out.set(id, link); };

  if (user.role === 'DRIVER') {
    const employee = await prisma.employee.findFirst({ where: { userId: user.id, deletedAt: null }, select: { id: true, companyId: true } });
    const driver = employee ? await prisma.driverProfile.findFirst({ where: { employeeId: employee.id, deletedAt: null }, select: { companyId: true, assignedVehicleId: true, assignedCoordinatorId: true } }) : null;
    let coordinatorId = driver?.assignedCoordinatorId || null;
    if (driver?.assignedVehicleId) {
      const vehicle = await prisma.vehicle.findUnique({ where: { id: driver.assignedVehicleId }, select: { assignedCoordinatorId: true } });
      coordinatorId = await operationalCoordinatorIdForVehicle({ companyId: driver.companyId, vehicleId: driver.assignedVehicleId, permanentCoordinatorId: vehicle?.assignedCoordinatorId || coordinatorId }).catch(() => coordinatorId);
    }
    const tc = coordinatorId ? await prisma.employee.findUnique({ where: { id: coordinatorId }, select: { userId: true } }) : null;
    add(tc?.userId, '/fleet/drivers');
    const managers = await prisma.user.findMany({
      where: { isActive: true, role: { in: ['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'] }, ...((driver?.companyId || employee?.companyId || companyId) ? { companyId: driver?.companyId || employee?.companyId || companyId } : {}) },
      select: { id: true },
    });
    for (const m of managers) add(m.id, '/fleet/drivers');
  }
  if (!out.size) {
    const admins = await prisma.user.findMany({
      where: { isActive: true, OR: [{ role: 'SUPER_ADMIN' }, { role: 'ICT_ADMIN', ...(companyId ? { companyId } : {}) }] },
      select: { id: true },
    });
    for (const a of admins) add(a.id, '/users');
  }
  return [...out.entries()].map(([userId, link]) => ({ userId, link }));
}

/** Tell the helpers. Returns how many were told (0 when asked again too soon). */
export async function askForPasswordReset(user, now = Date.now()) {
  const last = lastAsked.get(user.id);
  if (last !== undefined && now - last < QUIET_MS) return 0;
  lastAsked.set(user.id, now);
  const helpers = await passwordHelpers(user);
  const who = nameOf(user);
  const login = user.username || user.email;
  for (const h of helpers) {
    await notify({
      userId: h.userId, type: 'SYSTEM', severity: 'ACTION_REQUIRED',
      title: 'Password reset requested',
      message: `${who}${login ? ` (${login})` : ''} cannot sign in and asked for a new password. Reset it and give them the temporary password.`,
      link: h.link, groupKey: `pwhelp:${user.id}`,
    }).catch(() => {});
  }
  logger.info({ userId: user.id, helpers: helpers.length }, 'Password reset help requested');
  return helpers.length;
}

/** For the tests. */
export function _resetPasswordHelpThrottle() { lastAsked.clear(); }
