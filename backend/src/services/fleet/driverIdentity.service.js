import crypto from 'crypto';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { hashPassword } from '../../utils/password.js';
import { logActivity } from '../../utils/activity.js';
import { hasFleetRoleBundle } from '../../config/fleetPermissions.js';
import { upsertFleetGrant } from '../../utils/fleetGrant.js';
import { effectiveRoleBundle } from './roleBundle.service.js';
import { assertCoordinatorCapacity } from './capacity.service.js';
import { nextEmployeeNo } from './employeeReference.service.js';
import { pushTruckAssignment } from '../hrClient.js';
import logger from '../../config/logger.js';

export const FLEET_LOGIN_ROLES = new Set(['DRIVER', 'TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER']);

export const FLEET_OPERATIONS_DEPARTMENT_NAME = 'Fleet Operations';

let fleetOpsDepartmentIdCache = null;

/**
 * All driver accounts and employee records must sit under Fleet Operations.
 * There is no admin screen to create this department by hand (the generic
 * departments CRUD has no dedicated UI), so a company that never happened to
 * have one seeded would otherwise be permanently unable to add drivers via
 * HR or Fleet — auto-provision it instead of hard-blocking.
 */
export async function fleetOperationsDepartmentId() {
  if (fleetOpsDepartmentIdCache) return fleetOpsDepartmentIdCache;
  let dept = await prisma.department.findFirst({
    where: { OR: [{ name: FLEET_OPERATIONS_DEPARTMENT_NAME }, { code: 'FLT' }] },
    select: { id: true },
    orderBy: { name: 'asc' },
  });
  if (!dept) {
    dept = await prisma.department.create({ data: { name: FLEET_OPERATIONS_DEPARTMENT_NAME, code: 'FLT' } }).catch(async (e) => {
      if (e.code !== 'P2002') throw e; // another request created it first — just re-fetch.
      return prisma.department.findFirst({ where: { OR: [{ name: FLEET_OPERATIONS_DEPARTMENT_NAME }, { code: 'FLT' }] }, select: { id: true } });
    });
  }
  if (!dept) throw ApiError.badRequest('Fleet Operations department could not be found or created. Contact ICT.');
  fleetOpsDepartmentIdCache = dept.id;
  return fleetOpsDepartmentIdCache;
}

export async function departmentIdForRole(role, requestedDepartmentId = null) {
  if (role === 'DRIVER' || role === 'TRANSPORT_COORDINATOR') return fleetOperationsDepartmentId();
  return requestedDepartmentId || null;
}

export function normalizeDriverUsername(value = '') {
  return String(value)
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/[^A-Z0-9._-]/g, '')
    .slice(0, 40);
}

function compactTruckToken(value = '') {
  return String(value).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Resolve a driver login when the typed value is a truck registration rather
 * than the synced username. Spaces and hyphens are ignored so "T 123 ABC"
 * matches a vehicle stored as "T-123-ABC".
 */
export async function findDriverAccountByTruckNumber(identifier) {
  const compact = compactTruckToken(identifier);
  if (compact.length < 3) return null;
  const prefix = compact.slice(0, 3);
  const vehicles = await prisma.vehicle.findMany({
    where: {
      deletedAt: null,
      assignedDriverId: { not: null },
      registrationNumber: { contains: prefix, mode: 'insensitive' },
    },
    select: { registrationNumber: true, assignedDriverId: true },
    take: 80,
  });
  const match = vehicles.find((row) => compactTruckToken(row.registrationNumber) === compact);
  if (!match?.assignedDriverId) return null;
  const driver = await prisma.driverProfile.findUnique({
    where: { id: match.assignedDriverId },
    select: { employeeId: true, deletedAt: true },
  });
  if (!driver || driver.deletedAt || !driver.employeeId) return null;
  const employee = await prisma.employee.findFirst({
    where: { id: driver.employeeId, deletedAt: null },
    select: { userId: true },
  });
  if (!employee?.userId) return null;
  return prisma.user.findUnique({
    where: { id: employee.userId },
    select: { id: true, isActive: true, accountExpiresAt: true, passwordHash: true, role: true },
  });
}

export function generateFleetTemporaryPassword() {
  const body = crypto.randomBytes(8).toString('base64url').slice(0, 10);
  return `${body}A1!`;
}

export async function vehicleLoginName(vehicleId, companyId) {
  if (!vehicleId) return null;
  const vehicle = await prisma.vehicle.findFirst({
    where: { id: vehicleId, companyId, deletedAt: null },
    select: { id: true, registrationNumber: true, companyId: true },
  });
  if (!vehicle) throw ApiError.badRequest('The selected truck does not belong to this company');
  return { vehicle, username: normalizeDriverUsername(vehicle.registrationNumber) };
}

export async function grantFleetRoleBundle(userId, role, companyId, actorId) {
  const bundle = await effectiveRoleBundle(role);
  if (!bundle.length) return 0;
  let changed = 0;
  for (const permission of bundle) {
    // eslint-disable-next-line no-await-in-loop
    await upsertFleetGrant(userId, companyId, permission, actorId, `HR ${role} access bundle`);
    changed += 1;
  }
  return changed;
}

// Roles that get a Fleet bundle (any role in FLEET_ROLE_BUNDLES, DRIVER handled
// separately via ensureDriverProfileForUser) must have an explicit company scope
// before they're created/edited — otherwise there's no safe default: a blank
// scope could either mean "not provisioned yet" or "every company", and the two
// must never be confused.
export function assertFleetCompanyScope(role, { companyId, companyIds, allCompanies } = {}) {
  if (role === 'DRIVER' || !hasFleetRoleBundle(role)) return;
  const hasScope = !!allCompanies || !!companyId || (Array.isArray(companyIds) && companyIds.length > 0);
  if (!hasScope) throw ApiError.badRequest('Select a company (or All companies) for this role before it can be granted Fleet access');
}

// Grants a role's Fleet bundle across whichever company scope was chosen for the
// user (single company, an explicit list, or group-wide via allCompanies).
export async function grantFleetRoleBundleForCompanies(userId, role, { companyId, companyIds, allCompanies } = {}, actorId) {
  if (role === 'DRIVER' || !hasFleetRoleBundle(role)) return 0;
  if (allCompanies) return grantFleetRoleBundle(userId, role, null, actorId);
  if (companyId) return grantFleetRoleBundle(userId, role, companyId, actorId);
  if (Array.isArray(companyIds) && companyIds.length) {
    let total = 0;
    for (const id of companyIds) {
      // eslint-disable-next-line no-await-in-loop
      total += await grantFleetRoleBundle(userId, role, id, actorId);
    }
    return total;
  }
  return 0;
}

export async function ensureDriverProfile(employee, setup = {}, actor = {}) {
  if (!employee?.id) throw ApiError.badRequest('Employee is required');
  if (!employee.companyId) throw ApiError.badRequest('A driver must belong to a company');

  const fleetDeptId = await fleetOperationsDepartmentId();
  if (employee.departmentId !== fleetDeptId || employee.staffType !== 'DRIVER') {
    employee = await prisma.employee.update({
      where: { id: employee.id },
      data: { departmentId: fleetDeptId, staffType: 'DRIVER', updatedById: actor.id || null },
    });
    if (employee.userId) {
      await prisma.user.update({ where: { id: employee.userId }, data: { departmentId: fleetDeptId } }).catch(() => {});
    }
  }

  const coordinatorId = setup.assignedCoordinatorId || null;
  if (coordinatorId) {
    const coordinator = await prisma.employee.findFirst({
      where: {
        id: coordinatorId, companyId: employee.companyId, deletedAt: null, isActive: true,
        user: { role: 'TRANSPORT_COORDINATOR', isActive: true },
      },
      select: { id: true },
    });
    if (!coordinator) throw ApiError.badRequest('The selected transport coordinator is invalid');
  }

  let vehicle = null;
  if (setup.assignedVehicleId) {
    vehicle = await prisma.vehicle.findFirst({
      where: { id: setup.assignedVehicleId, companyId: employee.companyId, deletedAt: null, isActive: true },
      select: { id: true, assignedDriverId: true, assignedCoordinatorId: true, registrationNumber: true },
    });
    if (!vehicle) throw ApiError.badRequest('The selected truck is invalid');
    if (coordinatorId && vehicle.assignedCoordinatorId !== coordinatorId) {
      await assertCoordinatorCapacity({
        companyId: employee.companyId,
        coordinatorId,
        additional: 1,
        excludeVehicleId: vehicle.id,
      });
    }
  }

  const existing = await prisma.driverProfile.findUnique({ where: { employeeId: employee.id } });
  const category = setup.category || (existing ? undefined : 'GENERAL');
  const profile = existing
    ? await prisma.driverProfile.update({
      where: { id: existing.id },
      data: {
        ...(category ? { category } : {}),
        assignedCoordinatorId: coordinatorId || existing.assignedCoordinatorId,
        assignedVehicleId: vehicle?.id ?? existing.assignedVehicleId,
        licenceNumber: setup.licenceNumber || existing.licenceNumber,
        licenceClass: setup.licenceClass || existing.licenceClass,
        licenceName: setup.licenceName || existing.licenceName,
        updatedById: actor.id || null,
        isActive: true,
        deletedAt: null,
      },
    })
    : await prisma.driverProfile.create({
      data: {
        companyId: employee.companyId,
        employeeId: employee.id,
        category: category || 'GENERAL',
        assignedCoordinatorId: coordinatorId,
        assignedVehicleId: vehicle?.id || null,
        licenceNumber: setup.licenceNumber || null,
        licenceClass: setup.licenceClass || null,
        licenceName: setup.licenceName || null,
        createdById: actor.id || null,
        updatedById: actor.id || null,
      },
    });

  if (vehicle) {
    // One active driver per truck and one active truck per driver. Lock the
    // truck, then the driver rows (id order), and work from the truck's current
    // driver so two pairings of the same truck run one after the other.
    const displacedDriverId = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${vehicle.id} FOR UPDATE`;
      const current = await tx.vehicle.findUnique({ where: { id: vehicle.id }, select: { assignedDriverId: true } });
      const previousDriverId = current?.assignedDriverId || null;
      for (const id of [...new Set([profile.id, previousDriverId].filter(Boolean))].sort()) {
        // eslint-disable-next-line no-await-in-loop
        await tx.$executeRaw`SELECT id FROM "DriverProfile" WHERE id = ${id} FOR UPDATE`;
      }
      // Giving the truck to a new TC: lock the TC (Employee, last in the lock
      // order) and re-count, so two hand-ins can't both fit the last slot.
      if (coordinatorId) {
        const truck = await tx.vehicle.findUnique({ where: { id: vehicle.id }, select: { assignedCoordinatorId: true } });
        if (truck?.assignedCoordinatorId !== coordinatorId) {
          await tx.$executeRaw`SELECT id FROM "Employee" WHERE id = ${coordinatorId} FOR UPDATE`;
          await assertCoordinatorCapacity({ companyId: employee.companyId, coordinatorId, additional: 1, excludeVehicleId: vehicle.id }, tx);
        }
      }
      await tx.vehicleDriverAssignment.updateMany({
        where: { companyId: employee.companyId, unassignedAt: null, OR: [{ vehicleId: vehicle.id }, { driverId: profile.id }] },
        data: { unassignedAt: new Date(), endReason: 'Reassigned through HR/Fleet', endedById: actor.id || null },
      });
      await tx.vehicle.updateMany({
        where: { companyId: employee.companyId, assignedDriverId: profile.id, id: { not: vehicle.id } },
        data: { assignedDriverId: null },
      });
      if (previousDriverId && previousDriverId !== profile.id) {
        await tx.driverProfile.updateMany({ where: { id: previousDriverId }, data: { assignedVehicleId: null } });
      }
      await tx.vehicle.update({
        where: { id: vehicle.id },
        data: { assignedDriverId: profile.id, assignedCoordinatorId: coordinatorId || undefined, updatedById: actor.id || null },
      });
      await tx.driverProfile.update({ where: { id: profile.id }, data: { assignedVehicleId: vehicle.id } });
      await tx.vehicleDriverAssignment.create({
        data: { companyId: employee.companyId, vehicleId: vehicle.id, driverId: profile.id, assignedById: actor.id || null, reason: 'Assigned through HR/Fleet' },
      });
      return previousDriverId && previousDriverId !== profile.id ? previousDriverId : null;
    });
    if (displacedDriverId) await releaseDriverUsername(displacedDriverId);
    await syncDriverUsernameFromVehicle(profile.id, actor.id).catch((error) => {
      if (error.statusCode === 409) throw error;
      return null;
    });
  }

  return prisma.driverProfile.findUnique({ where: { id: profile.id } });
}

/** Link a TRANSPORT_COORDINATOR login to an employee record so truck assignment works. */
export async function ensureCoordinatorEmployeeForUser(user, opts = {}, actor = {}) {
  if (!user?.id || user.role !== 'TRANSPORT_COORDINATOR') return null;
  const companyId = user.companyId || opts.companyId;
  if (!companyId) throw ApiError.badRequest('A Transport Coordinator account must have a primary company');

  const fleetDeptId = await fleetOperationsDepartmentId();
  let employee = await prisma.employee.findFirst({ where: { userId: user.id, deletedAt: null } });
  if (!employee) {
    employee = await prisma.employee.create({
      data: {
        employeeNo: await nextEmployeeNo(),
        firstName: user.firstName,
        lastName: user.lastName,
        companyId,
        departmentId: fleetDeptId,
        staffType: 'STAFF',
        userId: user.id,
        personalPhone: user.phone || null,
        companyEmail: user.email,
        createdById: actor.id || null,
        updatedById: actor.id || null,
      },
    });
  } else if (!employee.isActive) {
    employee = await prisma.employee.update({
      where: { id: employee.id },
      data: { isActive: true, departmentId: employee.departmentId || fleetDeptId, updatedById: actor.id || null },
    });
  }

  if (user.departmentId !== fleetDeptId) {
    await prisma.user.update({ where: { id: user.id }, data: { departmentId: fleetDeptId } }).catch(() => {});
  }
  await grantFleetRoleBundle(user.id, 'TRANSPORT_COORDINATOR', companyId, actor.id).catch(() => {});
  return employee;
}

function splitCoordinatorName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) throw ApiError.badRequest('TC Name is required');
  if (parts.length === 1) return { firstName: parts[0], lastName: parts[0] };
  return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
}

async function uniqueCoordinatorEmail(baseSlug) {
  const base = String(baseSlug || 'tc').toLowerCase().replace(/[^a-z0-9._-]/g, '') || 'tc';
  let email = `${base}@tc.fleetops.local`;
  let index = 1;
  while (await prisma.user.findUnique({ where: { email }, select: { id: true } })) {
    email = `${base}.${index}@tc.fleetops.local`;
    index += 1;
  }
  return email;
}

/** Match an existing TC employee or create a login + employee record during bulk import. */
export async function resolveOrCreateCoordinatorFromImport({ companyId, name, phone, email, employeeNo, dryRun = false }, actor = {}) {
  const { firstName, lastName } = splitCoordinatorName(name);
  const phoneNorm = phone ? String(phone).trim() : null;
  const emailNorm = email ? String(email).trim().toLowerCase() : null;
  const employeeNoNorm = employeeNo ? String(employeeNo).trim() : null;

  const tcEmployeeWhere = (extra = {}) => ({
    companyId,
    deletedAt: null,
    isActive: true,
    ...extra,
    user: { is: { isActive: true, role: 'TRANSPORT_COORDINATOR' } },
  });

  if (employeeNoNorm) {
    const hit = await prisma.employee.findFirst({ where: tcEmployeeWhere({ employeeNo: employeeNoNorm }), select: { id: true } });
    if (hit) return { employeeId: hit.id, created: false };
  }
  if (phoneNorm) {
    const hit = await prisma.employee.findFirst({ where: tcEmployeeWhere({ personalPhone: phoneNorm }), select: { id: true } });
    if (hit) return { employeeId: hit.id, created: false };
  }
  if (emailNorm) {
    const user = await prisma.user.findFirst({
      where: { email: emailNorm, isActive: true, role: 'TRANSPORT_COORDINATOR' },
      select: { id: true },
    });
    if (user) {
      const hit = await prisma.employee.findFirst({ where: { userId: user.id, companyId, deletedAt: null }, select: { id: true } });
      if (hit) return { employeeId: hit.id, created: false };
    }
  }
  const nameHit = await prisma.employee.findFirst({
    where: tcEmployeeWhere({
      firstName: { equals: firstName, mode: 'insensitive' },
      lastName: { equals: lastName, mode: 'insensitive' },
    }),
    select: { id: true },
  });
  if (nameHit) return { employeeId: nameHit.id, created: false };

  let resolvedEmail = emailNorm;
  if (resolvedEmail) {
    const clash = await prisma.user.findFirst({ where: { email: resolvedEmail }, select: { id: true } });
    if (clash) throw ApiError.conflict(`Email ${resolvedEmail} is already in use`);
  } else {
    resolvedEmail = await uniqueCoordinatorEmail(`${firstName}.${lastName}`);
  }

  if (dryRun) return { employeeId: null, created: false, wouldCreate: true, email: resolvedEmail };

  const fleetDeptId = await fleetOperationsDepartmentId();
  const tempPassword = generateFleetTemporaryPassword();
  const user = await prisma.user.create({
    data: {
      email: resolvedEmail,
      passwordHash: await hashPassword(tempPassword),
      firstName,
      lastName,
      role: 'TRANSPORT_COORDINATOR',
      departmentId: fleetDeptId,
      companyId,
      companies: { connect: [{ id: companyId }] },
      phone: phoneNorm,
      jobTitle: 'Transport Coordinator',
      mustChangePassword: true,
      accountType: 'EMPLOYEE',
    },
  });

  const employee = await ensureCoordinatorEmployeeForUser(user, { companyId }, actor);
  await grantFleetRoleBundleForCompanies(user.id, 'TRANSPORT_COORDINATOR', { companyId }, actor.id).catch(() => {});
  await logActivity({
    userId: actor.id,
    action: 'CREATE',
    entity: 'User',
    entityId: user.id,
    metadata: { fromImport: true, role: 'TRANSPORT_COORDINATOR', employeeId: employee.id },
  });

  return { employeeId: employee.id, created: true, userId: user.id, email: resolvedEmail, tempPassword };
}

/** Link a DRIVER login to HR employee + fleet driver profile (regular or reserve pool). */
export async function ensureDriverProfileForUser(user, opts = {}, actor = {}) {
  if (!user?.id || user.role !== 'DRIVER') return null;
  const companyId = user.companyId || opts.companyId;
  if (!companyId) throw ApiError.badRequest('A driver account must have a primary company');

  const fleetDeptId = await fleetOperationsDepartmentId();
  let employee = await prisma.employee.findFirst({ where: { userId: user.id, deletedAt: null } });
  if (!employee) {
    employee = await prisma.employee.create({
      data: {
        employeeNo: await nextEmployeeNo(),
        firstName: user.firstName,
        lastName: user.lastName,
        companyId,
        departmentId: fleetDeptId,
        staffType: 'DRIVER',
        userId: user.id,
        personalPhone: user.phone || null,
        companyEmail: user.email,
        createdById: actor.id || null,
        updatedById: actor.id || null,
      },
    });
  } else {
    const employeePatch = { staffType: 'DRIVER', departmentId: fleetDeptId, updatedById: actor.id || null };
    employee = employee.staffType === 'DRIVER' && employee.departmentId === fleetDeptId
      ? employee
      : await prisma.employee.update({ where: { id: employee.id }, data: employeePatch });
  }

  const isReserve = opts.driverPool === 'reserve' || opts.isReserve === true;
  const isRegular = opts.driverPool === 'regular';
  const category = isReserve ? 'RESERVE' : (isRegular ? 'GENERAL' : (opts.category || undefined));
  const profile = await ensureDriverProfile(employee, { ...opts, ...(category ? { category } : {}) }, actor);
  await grantFleetRoleBundle(user.id, 'DRIVER', companyId, actor.id).catch(() => {});
  if (user.departmentId !== fleetDeptId) {
    await prisma.user.update({ where: { id: user.id }, data: { departmentId: fleetDeptId } }).catch(() => {});
  }
  return profile;
}

/** Assign (or clear) a driver's truck pairing — used by fleet registry and user admin. */
export async function assignDriverToVehicle({ vehicleId, driverId, actorId, reason = 'Fleet assignment', skipCoordinatorCheck = false, coordinatorEmployeeId = null }) {
  const v = await prisma.vehicle.findUnique({ where: { id: vehicleId } });
  if (!v || v.deletedAt) throw ApiError.notFound('Vehicle not found');

  let selectedDriver = null;
  if (driverId) {
    selectedDriver = await prisma.driverProfile.findFirst({ where: { id: driverId, companyId: v.companyId, deletedAt: null, isActive: true } });
    if (!selectedDriver) throw ApiError.badRequest('The selected driver is invalid');
    if (!skipCoordinatorCheck && coordinatorEmployeeId && selectedDriver.assignedCoordinatorId !== coordinatorEmployeeId) {
      throw ApiError.forbidden('You can only assign trucks to drivers coordinated by you');
    }
    if (v.assignedDriverId === driverId && selectedDriver.assignedVehicleId === v.id) {
      return { vehicleId: v.id, driverId, unchanged: true };
    }
    if (!['AVAILABLE', 'ASSIGNED'].includes(selectedDriver.opStatus)) {
      const restriction = await prisma.driverStatusHistory.findFirst({ where: { driverId: selectedDriver.id, resolvedAt: null }, orderBy: { createdAt: 'desc' } }).catch(() => null);
      const suffix = selectedDriver.opStatus === 'ON_TRIP' ? ' End or cancel the active trip before changing the driver/truck pairing.' : '';
      throw ApiError.badRequest(`Driver cannot change truck assignment while ${selectedDriver.opStatus}${restriction?.reason ? `: ${restriction.reason}` : ''}.${suffix}`);
    }
  }

  const previousDriverId = await prisma.$transaction(async (tx) => {
    // Lock order: the trucks (this one and the driver's current one, id order),
    // then the driver rows (id order); then re-read and work from fresh rows.
    const driverTruckId = selectedDriver?.assignedVehicleId && selectedDriver.assignedVehicleId !== v.id ? selectedDriver.assignedVehicleId : null;
    for (const id of [...new Set([v.id, driverTruckId].filter(Boolean))].sort()) {
      // eslint-disable-next-line no-await-in-loop
      await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${id} FOR UPDATE`;
    }
    const current = await tx.vehicle.findUnique({ where: { id: v.id } });
    if (!current || current.deletedAt) throw ApiError.notFound('Vehicle not found');
    const prevDriverId = current.assignedDriverId || null;
    for (const id of [...new Set([driverId, prevDriverId].filter(Boolean))].sort()) {
      // eslint-disable-next-line no-await-in-loop
      await tx.$executeRaw`SELECT id FROM "DriverProfile" WHERE id = ${id} FOR UPDATE`;
    }
    if (driverId) {
      const fresh = await tx.driverProfile.findUnique({ where: { id: driverId }, select: { assignedVehicleId: true, opStatus: true, isActive: true, deletedAt: true } });
      if (!fresh || fresh.deletedAt || !fresh.isActive) throw ApiError.badRequest('The selected driver is invalid');
      // The driver moved to another truck (or onto a trip) since it was checked.
      if ((fresh.assignedVehicleId || null) !== (selectedDriver.assignedVehicleId || null) || !['AVAILABLE', 'ASSIGNED'].includes(fresh.opStatus)) {
        throw ApiError.conflict('This driver was changed by someone else — reload and try again');
      }
    }
    await tx.vehicleDriverAssignment.updateMany({
      where: { companyId: v.companyId, unassignedAt: null, OR: [{ vehicleId: v.id }, ...(driverId ? [{ driverId }] : [])] },
      data: { unassignedAt: new Date(), endReason: reason || 'Driver/truck reassigned', endedById: actorId || null },
    });
    if (prevDriverId && prevDriverId !== driverId) {
      await tx.driverProfile.updateMany({ where: { id: prevDriverId }, data: { assignedVehicleId: null } });
    }
    if (driverId) {
      if (driverTruckId) {
        await tx.vehicle.updateMany({ where: { id: driverTruckId }, data: { assignedDriverId: null } });
      }
      await tx.vehicleDriverAssignment.create({
        data: { companyId: v.companyId, vehicleId: v.id, driverId, assignedById: actorId || null, reason: reason || 'Fleet assignment' },
      });
      await tx.driverProfile.update({ where: { id: driverId }, data: { assignedVehicleId: v.id, updatedById: actorId || null } });
    }
    await tx.vehicle.update({ where: { id: v.id }, data: { assignedDriverId: driverId || null, updatedById: actorId || null } });
    return prevDriverId;
  });

  if (previousDriverId && previousDriverId !== driverId) await releaseDriverUsername(previousDriverId);
  const username = driverId ? await syncDriverUsernameFromVehicle(driverId, actorId) : null;

  // Notify Django HR of the assignment change (fire-and-forget — never blocks the response)
  _notifyHrTruckAssignment({ driverId, previousDriverId, vehicle: v, reason, actorId }).catch(() => {});

  return { vehicleId: v.id, driverId: driverId || null, username, vehicle: v };
}

async function _notifyHrTruckAssignment({ driverId, previousDriverId, vehicle, reason, actorId }) {
  const now = new Date().toISOString();
  const profilesNeeded = [...new Set([driverId, previousDriverId].filter(Boolean))];
  if (!profilesNeeded.length) return;

  // Look up profiles WITH their latest assignment records so we can send fleet_assignment_id
  const profiles = await prisma.driverProfile.findMany({
    where: { id: { in: profilesNeeded }, hrEmployeeCode: { not: null } },
    select: { id: true, hrEmployeeCode: true },
  });

  // Fetch the assignment record just created/closed for each driver
  const assignments = await prisma.vehicleDriverAssignment.findMany({
    where: { vehicleId: vehicle.id, driverId: { in: profilesNeeded } },
    orderBy: { assignedAt: 'desc' },
    take: profilesNeeded.length * 2,
  });

  // Resolve actor name for HR record
  let actorName = '';
  if (actorId) {
    const actor = await prisma.user.findUnique({ where: { id: actorId }, select: { firstName: true, lastName: true } }).catch(() => null);
    if (actor) actorName = `${actor.firstName} ${actor.lastName}`.trim();
  }

  for (const profile of profiles) {
    const isNewDriver = profile.id === driverId;
    // Find the matching fleet assignment record
    const matchingAssignment = assignments.find((a) =>
      a.driverId === profile.id && (isNewDriver ? !a.unassignedAt : !!a.unassignedAt),
    ) || assignments.find((a) => a.driverId === profile.id);

    pushTruckAssignment(profile.hrEmployeeCode, {
      action: isNewDriver ? 'assigned' : 'unassigned',
      fleet_assignment_id: matchingAssignment?.id || '',
      vehicle_reg: vehicle.registrationNumber,
      vehicle_make: vehicle.make || '',
      vehicle_model: vehicle.model || '',
      assigned_at: matchingAssignment?.assignedAt?.toISOString() || now,
      unassigned_at: matchingAssignment?.unassignedAt?.toISOString() || (isNewDriver ? undefined : now),
      reason: reason || 'Fleet assignment',
      assigned_by: actorName,
    }).catch((err) => logger.warn({ err: err.message }, 'HR truck assignment notify failed'));
  }
}


export async function releaseDriverUsername(driverId) {
  if (!driverId) return null;
  const driver = await prisma.driverProfile.findUnique({ where: { id: driverId }, select: { employeeId: true } });
  if (!driver?.employeeId) return null;
  const employee = await prisma.employee.findUnique({ where: { id: driver.employeeId }, select: { userId: true, employeeNo: true } });
  if (!employee?.userId) return null;
  const base = normalizeDriverUsername(`DRV-${employee.employeeNo || driverId.slice(-8)}`) || `DRV-${driverId.slice(-8).toUpperCase()}`;
  let username = base;
  let suffix = 1;
  while (await prisma.user.findFirst({ where: { username, id: { not: employee.userId } }, select: { id: true } })) {
    username = `${base}-${suffix}`.slice(0, 40);
    suffix += 1;
  }
  await prisma.user.update({ where: { id: employee.userId }, data: { username } });
  await prisma.refreshToken.updateMany({ where: { userId: employee.userId, revoked: false }, data: { revoked: true } }).catch(() => {});
  return username;
}

export async function syncDriverUsernameFromVehicle(driverId, actorId) {
  const driver = await prisma.driverProfile.findUnique({ where: { id: driverId } });
  if (!driver?.employeeId || !driver.assignedVehicleId) return null;
  const [employee, vehicle] = await Promise.all([
    prisma.employee.findUnique({ where: { id: driver.employeeId }, select: { userId: true } }),
    prisma.vehicle.findUnique({ where: { id: driver.assignedVehicleId }, select: { registrationNumber: true } }),
  ]);
  if (!employee?.userId || !vehicle) return null;
  const username = normalizeDriverUsername(vehicle.registrationNumber);
  if (!username) return null;
  const conflict = await prisma.user.findFirst({ where: { username, id: { not: employee.userId } }, select: { id: true } });
  if (conflict) throw ApiError.conflict(`The truck login username ${username} is already in use`);
  await prisma.user.update({ where: { id: employee.userId }, data: { username } });
  return username;
}
