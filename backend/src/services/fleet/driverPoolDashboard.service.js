/*
 * The Driver Pool dashboard (Driver Pool Officer): the company's drivers at a glance.
 *
 *   figures   active drivers, in the reserve pool, without a truck, without a
 *             login, added lately, licences running out, former drivers
 *   pool      every reserve driver with no truck, with photo and last truck
 *   recent    drivers added lately: photo, login, truck, who added them
 *
 * Terminated, inactive or removed drivers only count as "former".
 */
import prisma from '../../config/prisma.js';
import { FORMER_STATUSES, isFormerDriver } from './driverExchange.service.js';

const DAY = 864e5;
const nameOf = (d, emp) => d.operationalName || (emp ? [emp.firstName, emp.lastName].filter(Boolean).join(' ') : null) || d.externalName || 'Driver';

/** @param where  the company scope, e.g. { companyId } */
export async function driverPoolSummary(where, { now = new Date(), withAll = false } = {}) {
  const base = { ...where, deletedAt: null };
  const active = { ...base, isActive: true, opStatus: { notIn: FORMER_STATUSES } };
  const since = (d) => new Date(now.getTime() - d * DAY);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const [drivers, former, added7, added30, addedMonth] = await Promise.all([
    prisma.driverProfile.findMany({
      where: active,
      select: {
        id: true, employeeId: true, operationalName: true, externalName: true, operationalPhone: true, externalPhone: true, profilePhotoUrl: true,
        licenceNumber: true, licenceExpiry: true, category: true, opStatus: true, assignedVehicleId: true, assignedCoordinatorId: true, createdAt: true, createdById: true,
      },
      take: 5000,
    }),
    prisma.driverProfile.count({ where: { ...base, OR: [{ isActive: false }, { opStatus: { in: FORMER_STATUSES } }] } }),
    prisma.driverProfile.count({ where: { ...active, createdAt: { gte: since(7) } } }),
    prisma.driverProfile.count({ where: { ...active, createdAt: { gte: since(30) } } }),
    prisma.driverProfile.count({ where: { ...active, createdAt: { gte: monthStart } } }),
  ]);

  const employeeIds = [...new Set([...drivers.map((d) => d.employeeId), ...drivers.map((d) => d.assignedCoordinatorId)].filter(Boolean))];
  const vehicleIds = [...new Set(drivers.map((d) => d.assignedVehicleId).filter(Boolean))];
  const noTruckIds = drivers.filter((d) => !d.assignedVehicleId).map((d) => d.id);
  const [employees, vehicles, lastRows] = await Promise.all([
    employeeIds.length ? prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, firstName: true, lastName: true, personalPhone: true, profilePhotoUrl: true, userId: true } }) : [],
    vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true, primaryPhotoUrl: true } }) : [],
    noTruckIds.length ? prisma.vehicleDriverAssignment.findMany({ where: { driverId: { in: noTruckIds }, unassignedAt: { not: null } }, orderBy: { unassignedAt: 'desc' }, select: { driverId: true, vehicleId: true, unassignedAt: true } }).catch(() => []) : [],
  ]);
  const lastByDriver = new Map();
  for (const r of lastRows) if (!lastByDriver.has(r.driverId)) lastByDriver.set(r.driverId, r);
  const lastTruckIds = [...new Set([...lastByDriver.values()].map((r) => r.vehicleId))];
  const lastTrucks = lastTruckIds.length ? await prisma.vehicle.findMany({ where: { id: { in: lastTruckIds } }, select: { id: true, registrationNumber: true } }) : [];
  const users = await (async () => {
    const ids = [...new Set([...employees.map((e) => e.userId), ...drivers.map((d) => d.createdById)].filter(Boolean))];
    return ids.length ? prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, isActive: true } }) : [];
  })();
  const E = new Map(employees.map((e) => [e.id, e]));
  const V = new Map(vehicles.map((v) => [v.id, v]));
  const LT = new Map(lastTrucks.map((v) => [v.id, v.registrationNumber]));
  const U = new Map(users.map((u) => [u.id, u]));

  const shape = (d) => {
    const emp = d.employeeId ? E.get(d.employeeId) : null;
    const login = emp?.userId ? U.get(emp.userId) : null;
    const tc = d.assignedCoordinatorId ? E.get(d.assignedCoordinatorId) : null;
    const truck = d.assignedVehicleId ? V.get(d.assignedVehicleId) : null;
    const last = lastByDriver.get(d.id);
    const adder = d.createdById ? U.get(d.createdById) : null;
    return {
      id: d.id, name: nameOf(d, emp), phone: d.operationalPhone || emp?.personalPhone || d.externalPhone || null,
      photoUrl: d.profilePhotoUrl || emp?.profilePhotoUrl || null,
      licenceNumber: d.licenceNumber, licenceExpiry: d.licenceExpiry, category: d.category, opStatus: d.opStatus,
      inPool: d.category === 'RESERVE' && !d.assignedVehicleId,
      hasLogin: Boolean(login && login.isActive !== false),
      truck: truck ? { registrationNumber: truck.registrationNumber, photoUrl: truck.primaryPhotoUrl || null } : null,
      lastTruck: last ? { registrationNumber: LT.get(last.vehicleId) || null, until: last.unassignedAt } : null,
      coordinator: tc ? [tc.firstName, tc.lastName].filter(Boolean).join(' ') : null,
      createdAt: d.createdAt,
      addedBy: adder ? [adder.firstName, adder.lastName].filter(Boolean).join(' ') : (d.createdById ? null : 'Import / HR feed'),
    };
  };
  const all = drivers.map(shape);
  const soon = new Date(now.getTime() + 30 * DAY);
  return {
    totals: {
      drivers: all.length,
      inPool: all.filter((d) => d.inPool).length,
      noTruck: all.filter((d) => !d.truck && !d.inPool).length,
      noLogin: all.filter((d) => !d.hasLogin).length,
      licenceExpiring: all.filter((d) => d.licenceExpiry && new Date(d.licenceExpiry) <= soon).length,
      onTrip: all.filter((d) => d.opStatus === 'ON_TRIP').length,
      former,
    },
    added: { added7, added30, addedMonth },
    pool: all.filter((d) => d.inPool).sort((a, b) => a.name.localeCompare(b.name)),
    recent: [...all].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 24),
    noLogin: all.filter((d) => !d.hasLogin).slice(0, 12),
    ...(withAll ? { all } : {}),
  };
}

export { isFormerDriver };
