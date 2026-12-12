/*
 * Login accounts for HR employees. Restored with the HR module; the driver
 * flows (external drivers, bulk driver logins) live in
 * fleet/userProvisioning.service.js and are re-exported here.
 */
import crypto from 'crypto';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { hashPassword } from '../../utils/password.js';
import { logActivity } from '../../utils/activity.js';
import {
  FLEET_LOGIN_ROLES,
  generateFleetTemporaryPassword,
  grantFleetRoleBundle,
  normalizeDriverUsername,
  vehicleLoginName,
} from '../fleet/driverIdentity.service.js';
import { attachEmployeeUserToExternalDriver } from '../fleet/userProvisioning.service.js';

export { attachEmployeeUserToExternalDriver };

export const HR_ASSIGNABLE_ROLES = [
  'EMPLOYEE', 'DRIVER', 'TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'SHEQ_OFFICER', 'SHEQ_MANAGER',
  'DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT',
  'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO',
];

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

/** Create a linked login account for an existing employee. */
export async function provisionEmployeeUser(employee, opts = {}, actor = {}) {
  if (employee.userId) throw ApiError.conflict('This employee already has a system account');

  const defaultRole = employee.staffType === 'DRIVER' ? 'DRIVER' : 'EMPLOYEE';
  const role = HR_ASSIGNABLE_ROLES.includes(opts.role) ? opts.role : defaultRole;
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
      passwordHash: await hashPassword(tempPassword),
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

export default { provisionEmployeeUser, attachEmployeeUserToExternalDriver, HR_ASSIGNABLE_ROLES };
