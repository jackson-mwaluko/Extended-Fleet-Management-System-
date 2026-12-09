import crypto from 'crypto';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { hashPassword } from '../../utils/password.js';
import { logActivity } from '../../utils/activity.js';
import { nextEmployeeNo } from './employeeReference.service.js';
import {
  FLEET_LOGIN_ROLES,
  fleetOperationsDepartmentId,
  generateFleetTemporaryPassword,
  grantFleetRoleBundle,
  normalizeDriverUsername,
  vehicleLoginName,
} from './driverIdentity.service.js';

function randomPassword() {
  return generateFleetTemporaryPassword() || (crypto.randomBytes(9).toString('base64url').slice(0, 10) + 'A1!');
}

async function uniqueInternalEmail(username, employeeNo) {
  const base = String(username || employeeNo || 'driver').toLowerCase().replace(/[^a-z0-9._-]/g, '') || 'driver';
  let email = `${base}@driver.fleetops.local`;
  let index = 1;
  while (await prisma.user.findUnique({ where: { email }, select: { id: true } })) {
    email = `${base}.${index}@driver.fleetops.local`;
    index += 1;
  }
  return email;
}

async function provisionEmployeeUser(employee, opts = {}, actor = {}) {
  if (employee.userId) throw ApiError.conflict('This employee already has a system account');

  const role = opts.role === 'DRIVER' ? 'DRIVER' : (opts.role || 'EMPLOYEE');
  let username = normalizeDriverUsername(opts.username || '');
  if (!username && opts.assignedVehicleId) {
    const login = await vehicleLoginName(opts.assignedVehicleId, employee.companyId);
    username = login?.username || '';
  }
  if (!username && role === 'DRIVER') username = normalizeDriverUsername(`DRV-${employee.employeeNo}`);

  if (username) {
    const taken = await prisma.user.findFirst({ where: { username }, select: { id: true } });
    if (taken) throw ApiError.conflict(`The login username ${username} is already in use`);
  }

  let email = (opts.email || employee.companyEmail || employee.personalEmail || '').trim().toLowerCase();
  if (!email && role === 'DRIVER') email = await uniqueInternalEmail(username, employee.employeeNo);
  if (!email) throw ApiError.badRequest('An email address is required to create a login account');

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) throw ApiError.conflict('A user with that email already exists');

  const tempPassword = opts.password || randomPassword();
  const user = await prisma.user.create({
    data: {
      email,
      username: username || null,
      // Bulk creation hashes the shared starting password once and passes the hash in.
      passwordHash: opts.passwordHash || await hashPassword(tempPassword),
      firstName: employee.firstName,
      lastName: employee.lastName,
      role,
      phone: employee.personalPhone || null,
      companyId: employee.companyId || null,
      jobTitle: opts.jobTitle || null,
      accountType: 'EMPLOYEE',
      mustChangePassword: true,
      passwordChangedAt: null,
    },
  });

  await prisma.employee.update({ where: { id: employee.id }, data: { userId: user.id } });
  if (FLEET_LOGIN_ROLES.has(role)) await grantFleetRoleBundle(user.id, role, employee.companyId, actor.id);
  await logActivity({
    userId: actor.id,
    action: 'CREATE',
    entity: 'User',
    entityId: user.id,
    metadata: { fromEmployee: employee.id, role, username: user.username, mustChangePassword: true },
  });

  return {
    user: { id: user.id, email: user.email, username: user.username, role: user.role, mustChangePassword: user.mustChangePassword },
    loginIdentifier: user.username || user.email,
    tempPassword,
  };
}

export async function attachEmployeeUserToExternalDriver(driverProfile, opts = {}, actor = {}) {
  if (driverProfile.employeeId) throw ApiError.conflict('This driver already has an employee and login linked');
  if (!driverProfile.companyId) throw ApiError.badRequest('This driver has no company to create the account under');

  const sourceName = String(opts.fullName || driverProfile.externalName || driverProfile.licenceName || '').trim();
  const nameParts = sourceName.split(/\s+/).filter(Boolean);
  const firstName = opts.firstName || nameParts[0] || 'External';
  const lastName = opts.lastName || nameParts.slice(1).join(' ') || 'Driver';

  const fleetDeptId = await fleetOperationsDepartmentId();
  const employee = await prisma.employee.create({
    data: {
      employeeNo: await nextEmployeeNo(),
      firstName, lastName,
      companyId: driverProfile.companyId,
      departmentId: fleetDeptId,
      staffType: 'DRIVER',
      personalPhone: opts.phone || driverProfile.externalPhone || driverProfile.operationalPhone || null,
      createdById: actor.id || null,
      updatedById: actor.id || null,
    },
  });

  // Claim the driver for this employee before the login is created: only one
  // of two requests at once links it; the other removes its employee and stops.
  // (The account set-up below runs helpers that do not take a transaction, so
  // the claim is a single conditional update rather than a row lock.)
  const claimed = await prisma.driverProfile.updateMany({
    where: { id: driverProfile.id, employeeId: null },
    data: { employeeId: employee.id, updatedById: actor.id || null },
  });
  if (claimed.count !== 1) {
    await prisma.employee.delete({ where: { id: employee.id } }).catch(() => {});
    throw ApiError.conflict('This driver already has an employee and login linked');
  }

  let account;
  try {
    account = await provisionEmployeeUser(employee, {
      role: 'DRIVER', username: opts.username, email: opts.email, password: opts.password, passwordHash: opts.passwordHash,
      assignedVehicleId: opts.assignedVehicleId || driverProfile.assignedVehicleId,
    }, actor);
  } catch (e) {
    await prisma.driverProfile.updateMany({ where: { id: driverProfile.id, employeeId: employee.id }, data: { employeeId: null } }).catch(() => {});
    await prisma.employee.delete({ where: { id: employee.id } }).catch(() => {});
    throw e;
  }

  const profile = await prisma.driverProfile.findUnique({ where: { id: driverProfile.id } });

  return { employee, profile, ...account };
}

/**
 * Login for any driver without one: external drivers get an employee record
 * and account; drivers already linked to an employee just get the account.
 * `opts.password` sets a shared starting password (always must-change).
 */
export async function createLoginForDriver(driverProfile, opts = {}, actor = {}) {
  if (!driverProfile.employeeId) return attachEmployeeUserToExternalDriver(driverProfile, opts, actor);
  const employee = await prisma.employee.findUnique({ where: { id: driverProfile.employeeId } });
  if (!employee) throw ApiError.badRequest('The linked employee record is missing');
  if (employee.userId) throw ApiError.conflict('This driver already has a login');
  const account = await provisionEmployeeUser(employee, {
    role: 'DRIVER', username: opts.username, email: opts.email, password: opts.password, passwordHash: opts.passwordHash,
    assignedVehicleId: opts.assignedVehicleId || driverProfile.assignedVehicleId,
  }, actor);
  return { employee, profile: driverProfile, ...account };
}

/**
 * Driver passwords are deliberately simple: many drivers sign in on shared phones
 * and use something like 12345678 or their trailer number. Any 4+ characters.
 * (Every other role keeps the 8-character rule.)
 */
export const DRIVER_PASSWORD_MIN = 4;
export function assertStartingPassword(password) {
  const value = String(password ?? '');
  if (value.trim().length < DRIVER_PASSWORD_MIN) throw ApiError.badRequest(`The password needs at least ${DRIVER_PASSWORD_MIN} characters`);
  if (value.length > 128) throw ApiError.badRequest('The password is too long');
  return value;
}

export default { attachEmployeeUserToExternalDriver, createLoginForDriver, assertStartingPassword, DRIVER_PASSWORD_MIN };
