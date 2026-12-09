import prisma from '../../config/prisma.js';
import { activeHoldsFor } from '../../services/sheq/dispatchHold.service.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { hashPassword } from '../../utils/password.js';
import { logActivity } from '../../utils/activity.js';
import { canAccessFleetCompany, fleetScopeWhere, hasFleetPermission } from '../../utils/fleetAccess.js';
import { canCoordinatorOperateVehicle } from '../../services/fleet/responsibility.service.js';
import { generateFleetTemporaryPassword, syncDriverUsernameFromVehicle } from '../../services/fleet/driverIdentity.service.js';
import { notify } from '../../services/notification.service.js';
import { assertCoordinatorCapacity } from '../../services/fleet/capacity.service.js';
import { createLoginForDriver, assertStartingPassword, DRIVER_PASSWORD_MIN } from '../../services/fleet/userProvisioning.service.js';
import { syncDriverAssignmentToHr } from './registryController.js';

async function ownEmployee(userId) {
  return prisma.employee.findFirst({
    where: { userId, deletedAt: null },
    select: { id: true, companyId: true, firstName: true, lastName: true, employeeNo: true, profilePhotoUrl: true },
  });
}

async function requireCoordinatorScope(req, driver, requestedCoordinatorId = null) {
  if (req.user.role !== 'TRANSPORT_COORDINATOR') return requestedCoordinatorId;
  const employee = await ownEmployee(req.user.id);
  if (!employee) throw ApiError.forbidden('Your employee profile is not linked to this coordinator account');

  // During an accepted handover, operational control belongs to the receiving
  // TC even though DriverProfile.assignedCoordinatorId remains permanently tied
  // to the original TC. Password reset / on-desk driver operations follow the
  // operational responsibility, not the permanent ownership field.
  if (driver.assignedVehicleId) {
    const allowed = await canCoordinatorOperateVehicle({
      companyId: driver.companyId,
      vehicleId: driver.assignedVehicleId,
      coordinatorId: employee.id,
    });
    if (!allowed) throw ApiError.forbidden('You can only manage drivers on trucks currently under your operational responsibility');
  } else if (driver.assignedCoordinatorId && driver.assignedCoordinatorId !== employee.id) {
    throw ApiError.forbidden('You can only manage drivers assigned to you');
  }

  if (requestedCoordinatorId && requestedCoordinatorId !== employee.id) {
    throw ApiError.forbidden('A transport coordinator can only assign a driver to themselves');
  }
  return employee.id;
}
export const myDriverWorkspace = asyncHandler(async (req, res) => {
  const employee = await ownEmployee(req.user.id);
  if (!employee) throw ApiError.notFound('Your employee profile is not linked to this login');
  
  const driver = await prisma.driverProfile.findFirst({ 
    where: { employeeId: employee.id, deletedAt: null, isActive: true } 
  });
  if (!driver) throw ApiError.notFound('Your driver profile has not been created by HR');
  if (!(await canAccessFleetCompany(req.user, driver.companyId))) throw ApiError.forbidden('No fleet access');

  const vehicle = driver.assignedVehicleId
    ? await prisma.vehicle.findFirst({ where: { id: driver.assignedVehicleId, deletedAt: null } })
    : null;
  
  const coordinator = driver.assignedCoordinatorId
    ? await prisma.employee.findFirst({
      where: { id: driver.assignedCoordinatorId, deletedAt: null },
      select: { id: true, firstName: true, lastName: true, employeeNo: true, personalPhone: true, companyEmail: true },
    })
    : null;

  const activeStatuses = ['OFFERED_TO_DRIVER', 'ACCEPTED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'LOADING', 'LOADED', 'DEPARTED', 'IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'ARRIVED', 'OFFLOADING', 'DELIVERED', 'RETURN_JOURNEY'];
  
  const trip = await prisma.trip.findFirst({
    where: { driverId: driver.id, deletedAt: null, status: { in: activeStatuses } },
    orderBy: [{ expectedDeparture: 'desc' }, { createdAt: 'desc' }],
  }) || await prisma.trip.findFirst({ where: { driverId: driver.id, deletedAt: null }, orderBy: { createdAt: 'desc' } });

  let route = null;
  let updates = [];
  let offloading = null;
  let fuelRequests = [];
  let fuelTransactions = [];
  
  if (trip) {
    [route, updates, offloading, fuelRequests, fuelTransactions] = await Promise.all([
      trip.routeId ? prisma.route.findUnique({ where: { id: trip.routeId }, include: { refuelPoints: { where: { isActive: true }, orderBy: { sequence: 'asc' } } } }) : null,
      prisma.tripDailyUpdate.findMany({ where: { tripId: trip.id }, orderBy: { updateDate: 'desc' }, take: 30 }),
      prisma.offloadingRecord.findFirst({ where: { tripId: trip.id }, orderBy: { createdAt: 'desc' } }),
      prisma.fuelRequest.findMany({ where: { tripId: trip.id }, orderBy: { createdAt: 'desc' }, take: 50 }),
      prisma.fuelTransaction.findMany({ where: { tripId: trip.id }, orderBy: { filledAt: 'desc' }, take: 100 }),
    ]);
  }

  const [tripHistory, workshopRequests, statusHistory] = await Promise.all([
    prisma.trip.findMany({
      where: { driverId: driver.id, deletedAt: null },
      select: { 
        id: true, 
        number: true, 
        origin: true, 
        destination: true, 
        cargoDescription: true, 
        status: true, 
        expectedDeparture: true, 
        actualArrival: true,  // ✅ Fixed: Replaced completedAt with actualArrival
        createdAt: true 
      },
      orderBy: { createdAt: 'desc' }, 
      take: 20,
    }),
    prisma.workshopStockRequest.findMany({ 
      where: { driverId: driver.id }, 
      include: { item: true }, 
      orderBy: { requestedAt: 'desc' }, 
      take: 30 
    }).catch(() => []),
    prisma.driverStatusHistory.findMany({ 
      where: { driverId: driver.id }, 
      orderBy: { createdAt: 'desc' }, 
      take: 20 
    }).catch(() => []),
  ]);
  
  // SHEQ cases holding this driver or their truck from new trips.
  const sheqHolds = await activeHoldsFor({ vehicleId: vehicle?.id, driverId: driver.id });

  const allocated = Number(trip?.fuelAllocationLitres || 0);
  const issued = fuelTransactions.reduce((sum, item) => sum + Number(item.litres || 0), 0);
  const approved = fuelRequests.reduce((sum, item) => sum + Number(item.approvedLitres || 0), 0);
  const percentage = allocated > 0 ? Math.min(100, Math.round((issued / allocated) * 1000) / 10) : 0;

  res.json({ 
    success: true, 
    data: {
      employee, 
      driver, 
      vehicle, 
      coordinator, 
      trip, 
      route, 
      updates, 
      offloading, 
      tripHistory, 
      workshopRequests, 
      statusHistory,
      sheqHolds,
      activeRestriction: statusHistory.find((x) => !x.resolvedAt && ['SUSPENDED', 'MEDICAL_RESTRICTION', 'LICENCE_EXPIRED', 'INACTIVE'].includes(x.newStatus)) || null,
      issuedWorkshopItems: workshopRequests.filter((x) => ['PARTIALLY_FULFILLED', 'FULFILLED'].includes(x.status)),
      fuel: { 
        allocatedLitres: allocated, 
        approvedLitres: approved, 
        issuedLitres: issued, 
        remainingLitres: Math.max(0, allocated - issued), 
        percentage, 
        requests: fuelRequests, 
        transactions: fuelTransactions 
      },
    } 
  });
});
export const listCoordinators = asyncHandler(async (req, res) => {
  // A TC sees only themselves, unless they may hand trucks to other TCs (assign coordinators, or the Driver Pool duty).
  const seesAll = req.user.role !== 'TRANSPORT_COORDINATOR'
    || await hasFleetPermission(req.user, 'fleet.coordinator.assign', req.actingCompanyId || null)
    || await hasFleetPermission(req.user, 'fleet.driver.pool.manage', req.actingCompanyId || null);
  if (!seesAll) {
    const own = await ownEmployee(req.user.id);
    if (!own) return res.json({ success: true, data: [] });
    const row = await prisma.employee.findUnique({ where: { id: own.id }, select: { id: true, employeeNo: true, firstName: true, lastName: true, companyId: true, personalPhone: true, user: { select: { id: true, username: true, email: true, role: true } } } });
    return res.json({ success: true, data: row ? [row] : [] });
  }
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const companyIds = scope.companyId?.in || (typeof scope.companyId === 'string' ? [scope.companyId] : null);
  const rows = await prisma.employee.findMany({
    where: {
      deletedAt: null, isActive: true,
      ...(companyIds ? { companyId: { in: companyIds } } : {}),
      user: { role: 'TRANSPORT_COORDINATOR', isActive: true },
    },
    select: { id: true, employeeNo: true, firstName: true, lastName: true, companyId: true, personalPhone: true, user: { select: { id: true, username: true, email: true, role: true } } },
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
  });
  res.json({ success: true, data: rows });
});

export const assignCoordinator = asyncHandler(async (req, res) => {
  if (req.user.role === 'TRANSPORT_COORDINATOR') throw ApiError.forbidden('Transport Coordinators cannot reassign driver/truck ownership to another coordinator. Transport/Operations management controls this assignment.');
  const driver = await prisma.driverProfile.findUnique({ where: { id: req.params.id } });
  if (!driver) throw ApiError.notFound('Driver not found');
  if (!(await canAccessFleetCompany(req.user, driver.companyId))) throw ApiError.forbidden('No fleet access');
  let coordinatorId = req.body.coordinatorId || null;
  coordinatorId = await requireCoordinatorScope(req, driver, coordinatorId);
  if (coordinatorId) {
    const coordinator = await prisma.employee.findFirst({
      where: {
        id: coordinatorId,
        companyId: driver.companyId,
        deletedAt: null,
        isActive: true,
        user: { is: { isActive: true, role: 'TRANSPORT_COORDINATOR' } },
      },
      select: { id: true },
    });
    if (!coordinator) throw ApiError.badRequest('Coordinator not found in this company');
    if (driver.assignedVehicleId) {
      const vehicle = await prisma.vehicle.findUnique({ where: { id: driver.assignedVehicleId }, select: { assignedCoordinatorId: true } });
      if (vehicle?.assignedCoordinatorId !== coordinatorId) {
        await assertCoordinatorCapacity({ companyId: driver.companyId, coordinatorId, additional: 1, excludeVehicleId: driver.assignedVehicleId });
      }
    }
  }
  const previousCoordinatorId = driver.assignedCoordinatorId;
  const updated = await prisma.$transaction(async (tx) => {
    // Lock the truck, the driver and the new TC (Vehicle, DriverProfile,
    // Employee), then re-check the TC's capacity against the locked state.
    if (driver.assignedVehicleId) await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${driver.assignedVehicleId} FOR UPDATE`;
    await tx.$executeRaw`SELECT id FROM "DriverProfile" WHERE id = ${driver.id} FOR UPDATE`;
    if (coordinatorId) await tx.$executeRaw`SELECT id FROM "Employee" WHERE id = ${coordinatorId} FOR UPDATE`;
    const fresh = await tx.driverProfile.findUnique({ where: { id: driver.id }, select: { assignedVehicleId: true } });
    if ((fresh?.assignedVehicleId || null) !== (driver.assignedVehicleId || null)) throw ApiError.conflict('This driver’s truck was just changed by someone else. Refresh and try again.');
    if (coordinatorId && driver.assignedVehicleId) {
      const vehicle = await tx.vehicle.findUnique({ where: { id: driver.assignedVehicleId }, select: { assignedCoordinatorId: true } });
      if (vehicle?.assignedCoordinatorId !== coordinatorId) {
        await assertCoordinatorCapacity({ companyId: driver.companyId, coordinatorId, additional: 1, excludeVehicleId: driver.assignedVehicleId }, tx);
      }
    }
    const profile = await tx.driverProfile.update({ where: { id: driver.id }, data: { assignedCoordinatorId: coordinatorId, updatedById: req.user.id } });
    if (driver.assignedVehicleId) {
      await tx.vehicle.update({ where: { id: driver.assignedVehicleId }, data: { assignedCoordinatorId: coordinatorId, updatedById: req.user.id } });
      await tx.trip.updateMany({
        where: { vehicleId: driver.assignedVehicleId, deletedAt: null, status: { notIn: ['COMPLETED', 'CANCELLED'] } },
        data: { coordinatorId, updatedById: req.user.id },
      });
    }
    return profile;
  });
  if (coordinatorId && coordinatorId !== previousCoordinatorId) {
    const coordinator = await prisma.employee.findUnique({ where: { id: coordinatorId }, select: { userId: true } });
    if (coordinator?.userId) await notify({ userId: coordinator.userId, type: 'FLEET', title: 'New driver assigned to you', message: 'A driver has been added to your Fleet responsibility.', link: '/fleet/drivers' });
  }
  if (driver.employeeId && coordinatorId !== previousCoordinatorId) {
    const driverEmployee = await prisma.employee.findUnique({ where: { id: driver.employeeId }, select: { userId: true } });
    if (driverEmployee?.userId) await notify({ userId: driverEmployee.userId, type: 'FLEET', title: 'Transport Coordinator assigned', message: 'Your Transport Coordinator has been updated.', link: '/fleet/driver' });
  }
  await logActivity({ userId: req.user.id, action: 'ASSIGN_COORDINATOR', entity: 'DriverProfile', entityId: driver.id, metadata: { previousCoordinatorId, coordinatorId }, ipAddress: req.ip });
  const hrSync = driver.assignedVehicleId && coordinatorId !== previousCoordinatorId
    ? await syncDriverAssignmentToHr(driver.id)
    : null;
  res.json({ success: true, data: { ...updated, hrSync } });
});

export const resetDriverPassword = asyncHandler(async (req, res) => {
  const driver = await prisma.driverProfile.findUnique({ where: { id: req.params.id } });
  if (!driver?.employeeId) throw ApiError.notFound('Linked driver employee not found');
  if (!(await canAccessFleetCompany(req.user, driver.companyId))) throw ApiError.forbidden('No fleet access');
  await requireCoordinatorScope(req, driver);
  const employee = await prisma.employee.findUnique({ where: { id: driver.employeeId }, select: { userId: true, firstName: true, lastName: true } });
  if (!employee?.userId) throw ApiError.badRequest('This driver does not yet have a login account');
  const temporaryPassword = req.body.password || generateFleetTemporaryPassword();
  if (req.body.password) assertStartingPassword(temporaryPassword);
  const username = await syncDriverUsernameFromVehicle(driver.id, req.user.id).catch((error) => {
    if (error.statusCode === 409) throw error;
    return null;
  });
  const user = await prisma.user.update({
    where: { id: employee.userId },
    data: { passwordHash: await hashPassword(temporaryPassword), mustChangePassword: true, passwordChangedAt: null, failedLoginAttempts: 0, lockedUntil: null, isActive: true },
    select: { id: true, username: true, email: true },
  });
  await prisma.refreshToken.updateMany({ where: { userId: user.id, revoked: false }, data: { revoked: true } });
  await logActivity({ userId: req.user.id, action: 'RESET_PASSWORD', entity: 'User', entityId: user.id, metadata: { driverId: driver.id }, ipAddress: req.ip });
  res.json({ success: true, data: { username: username || user.username || user.email, temporaryPassword, mustChangePassword: true }, message: 'Driver password reset successfully' });
});

// Give an "external" driver (added by bulk import or manually with no linked
// employee) a real Employee record + login, so they show up under both the
// Fleet driver roster (already true) and Users & Roles (which only lists
// login accounts). Keeps the existing DriverProfile — see
// attachEmployeeUserToExternalDriver() for why a fresh one isn't created.
// POST /fleet/drivers/bulk-create-login { driverIds, password }
// One shared starting password for every new login; each driver must change it
// at first sign-in. TCs can only do this for drivers under their responsibility.
export const bulkCreateDriverLogins = asyncHandler(async (req, res) => {
  const ids = [...new Set((Array.isArray(req.body.driverIds) ? req.body.driverIds : []).map(String))];
  if (!ids.length) throw ApiError.badRequest('Select at least one driver');
  const password = assertStartingPassword(req.body.password);
  // Same starting password for everyone: hash it once rather than once per driver.
  const passwordHash = await hashPassword(password);
  const drivers = await prisma.driverProfile.findMany({ where: { id: { in: ids }, deletedAt: null } });
  const byId = new Map(drivers.map((d) => [d.id, d]));
  // passwordMode TRAILER: each driver's starting password is the trailer hooked to
  // their truck (e.g. T465EQE); drivers without one get the shared password.
  const trailerByDriver = new Map();
  if (req.body.passwordMode === 'TRAILER') {
    const vehicleIds = [...new Set(drivers.map((d) => d.assignedVehicleId).filter(Boolean))];
    const assignments = vehicleIds.length ? await prisma.vehicleTrailerAssignment.findMany({
      where: { vehicleId: { in: vehicleIds }, unassignedAt: null }, orderBy: { assignedAt: 'desc' }, select: { vehicleId: true, trailerId: true },
    }) : [];
    const trailerIdByVehicle = new Map();
    for (const a of assignments) if (!trailerIdByVehicle.has(a.vehicleId)) trailerIdByVehicle.set(a.vehicleId, a.trailerId);
    const trailers = trailerIdByVehicle.size ? await prisma.trailer.findMany({ where: { id: { in: [...trailerIdByVehicle.values()] } }, select: { id: true, registrationNumber: true } }) : [];
    const regById = new Map(trailers.map((t) => [t.id, String(t.registrationNumber || '').replace(/\s+/g, '').toUpperCase()]));
    for (const d of drivers) {
      const reg = regById.get(trailerIdByVehicle.get(d.assignedVehicleId));
      if (reg && reg.length >= DRIVER_PASSWORD_MIN) trailerByDriver.set(d.id, reg);
    }
  }
  const created = []; const skipped = [];
  // One at a time: usernames come from truck numbers and must stay unique.
  for (const id of ids) {
    const driver = byId.get(id);
    const name = driver?.operationalName || driver?.externalName || 'Driver';
    try {
      if (!driver) throw ApiError.notFound('Driver not found');
      if (!(await canAccessFleetCompany(req.user, driver.companyId))) throw ApiError.forbidden('No fleet access to this company');
      await requireCoordinatorScope(req, driver);
      const trailerPassword = trailerByDriver.get(id);
      const result = await createLoginForDriver(driver, trailerPassword
        ? { password: trailerPassword, passwordHash: await hashPassword(trailerPassword) }
        : { password, passwordHash }, req.user);
      created.push({
        driverId: id,
        name: [result.employee?.firstName, result.employee?.lastName].filter(Boolean).join(' ') || name,
        loginIdentifier: result.loginIdentifier,
        passwordSource: trailerPassword ? 'TRAILER' : 'SHARED',
        ...(trailerPassword ? { startingPassword: trailerPassword } : {}),
      });
    } catch (e) {
      skipped.push({ driverId: id, name, reason: e.message || 'Could not create login' });
    }
  }
  await logActivity({ userId: req.user.id, action: 'BULK_CREATE_DRIVER_LOGINS', entity: 'DriverProfile', entityId: null, metadata: { created: created.length, skipped: skipped.length }, ipAddress: req.ip });
  res.status(created.length ? 201 : 200).json({ success: true, data: { created, skipped, mustChangePassword: true } });
});

export const createDriverLogin = asyncHandler(async (req, res) => {
  const driver = await prisma.driverProfile.findUnique({ where: { id: req.params.id } });
  if (!driver || driver.deletedAt) throw ApiError.notFound('Driver not found');
  if (!(await canAccessFleetCompany(req.user, driver.companyId))) throw ApiError.forbidden('No fleet access');
  await requireCoordinatorScope(req, driver);
  const { employee, profile, user, loginIdentifier, tempPassword } = await createLoginForDriver(driver, {
    firstName: req.body.firstName, lastName: req.body.lastName, phone: req.body.phone,
    username: req.body.username, email: req.body.email,
    password: req.body.password ? assertStartingPassword(req.body.password) : undefined,
  }, req.user);

  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'DriverProfile', entityId: profile.id, metadata: { createdLoginForEmployeeId: employee.id, userId: user.id }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: { employeeId: employee.id, user, loginIdentifier, temporaryPassword: tempPassword, mustChangePassword: true }, message: 'Login account created' });
});
