/*
 * Driver exchanges: who drove which truck, who replaced whom, and where the
 * driver who came off went: another truck, the reserve pool, terminated, or
 * no truck yet.
 *
 * Built from VehicleDriverAssignment (one row per driver per truck, opened on
 * assignment and closed when they come off). A change of driver closes the old
 * row and opens the new one at the same moment, so rows on the same truck that
 * close and open within a couple of minutes are one exchange.
 *
 * Former drivers (terminated or inactive) come off their truck and are left
 * out of the lists of drivers to pick from.
 */
import prisma from '../../config/prisma.js';

export const FORMER_STATUSES = ['TERMINATED', 'INACTIVE'];
/** Terminated, inactive or removed: kept for history, never offered for a truck. */
export const isFormerDriver = (d) => Boolean(d && (d.deletedAt || d.isActive === false || FORMER_STATUSES.includes(d.opStatus)));

const SAME_MOMENT_MS = 2 * 60 * 1000;
const near = (a, b) => a && b && Math.abs(new Date(a).getTime() - new Date(b).getTime()) <= SAME_MOMENT_MS;

/**
 * Take a driver off their truck inside a transaction, closing the history row.
 * Returns the truck id they came off, or null.
 */
export async function releaseDriverFromTruck(tx, driver, reason, byId = null) {
  if (!driver?.assignedVehicleId) return null;
  const vehicleId = driver.assignedVehicleId;
  const now = new Date();
  await tx.vehicleDriverAssignment.updateMany({ where: { driverId: driver.id, unassignedAt: null }, data: { unassignedAt: now, endReason: reason, endedById: byId } });
  await tx.vehicle.updateMany({ where: { id: vehicleId, assignedDriverId: driver.id }, data: { assignedDriverId: null } });
  await tx.driverProfile.update({ where: { id: driver.id }, data: { assignedVehicleId: null } });
  return vehicleId;
}

const driverName = (d) => d?.operationalName || (d?.employee ? [d.employee.firstName, d.employee.lastName].filter(Boolean).join(' ') : null) || d?.externalName || 'Driver';

/**
 * Turn assignment rows into exchange events, newest first. Pure, for the tests.
 *
 * @param rows      every assignment row of the trucks in view, and of the drivers involved
 * @param people    Map driverId → { name, opStatus, category, assignedVehicleId, isActive, deletedAt, formerAt }
 * @param trucks    Map vehicleId → registration
 * @param users     Map userId → name
 * @param inView    Set of vehicle ids the viewer may see (null = all in rows)
 */
export function buildExchanges(rows, { people = new Map(), trucks = new Map(), users = new Map(), inView = null } = {}) {
  const byTruck = new Map();
  const byDriver = new Map();
  for (const r of rows) {
    if (!byTruck.has(r.vehicleId)) byTruck.set(r.vehicleId, []);
    byTruck.get(r.vehicleId).push(r);
    if (!byDriver.has(r.driverId)) byDriver.set(r.driverId, []);
    byDriver.get(r.driverId).push(r);
  }
  for (const list of [...byTruck.values(), ...byDriver.values()]) list.sort((a, b) => new Date(a.assignedAt) - new Date(b.assignedAt));

  const truck = (id) => (id ? trucks.get(id) || 'a truck' : null);
  const person = (id) => people.get(id) || {};

  // Where a driver went after coming off at `at` on truck `fromTruck`.
  const wentTo = (driverId, at, fromTruck) => {
    const next = (byDriver.get(driverId) || []).find((r) => r.vehicleId !== fromTruck && new Date(r.assignedAt).getTime() >= new Date(at).getTime() - SAME_MOMENT_MS);
    if (next) return { kind: 'TRUCK', label: `Truck ${truck(next.vehicleId)}`, vehicleId: next.vehicleId, at: next.assignedAt };
    const p = person(driverId);
    if (isFormerDriver(p)) return { kind: 'FORMER', label: p.deletedAt ? 'Removed' : p.opStatus === 'INACTIVE' ? 'Inactive' : 'Terminated', at: p.formerAt || null };
    if (p.category === 'RESERVE' && !p.assignedVehicleId) return { kind: 'POOL', label: 'Reserve pool' };
    return { kind: 'NONE', label: 'No truck yet' };
  };
  // Where a driver came from when put on a truck at `at`.
  const cameFrom = (driverId, at, toTruck) => {
    const prev = [...(byDriver.get(driverId) || [])].reverse().find((r) => r.vehicleId !== toTruck && r.unassignedAt && near(r.unassignedAt, at));
    if (prev) return { kind: 'TRUCK', label: `Truck ${truck(prev.vehicleId)}`, vehicleId: prev.vehicleId };
    return (byDriver.get(driverId) || []).some((r) => new Date(r.assignedAt) < new Date(at)) ? { kind: 'NONE', label: 'Off a truck' } : { kind: 'NEW', label: 'First truck' };
  };

  const events = [];
  for (const [vehicleId, list] of byTruck) {
    if (inView && !inView.has(vehicleId)) continue;
    const usedOut = new Set();
    for (const r of list) {
      // The driver who came off this truck at the same moment, if any.
      const out = list.find((o) => o.id !== r.id && o.driverId !== r.driverId && o.unassignedAt && near(o.unassignedAt, r.assignedAt));
      if (out) usedOut.add(out.id);
      events.push({
        id: `in-${r.id}`, type: out ? 'EXCHANGE' : 'ASSIGNED', at: r.assignedAt, vehicleId, truck: truck(vehicleId),
        incoming: { driverId: r.driverId, name: person(r.driverId).name || 'Driver', from: cameFrom(r.driverId, r.assignedAt, vehicleId) },
        outgoing: out ? { driverId: out.driverId, name: person(out.driverId).name || 'Driver', wentTo: wentTo(out.driverId, out.unassignedAt, vehicleId) } : null,
        reason: r.reason || null, by: r.assignedById ? users.get(r.assignedById) || null : null,
      });
    }
    // Came off with nobody put on in their place.
    for (const o of list) {
      if (!o.unassignedAt || usedOut.has(o.id)) continue;
      if (list.some((r) => r.id !== o.id && near(r.assignedAt, o.unassignedAt))) continue;
      events.push({
        id: `off-${o.id}`, type: 'REMOVED', at: o.unassignedAt, vehicleId, truck: truck(vehicleId), incoming: null,
        outgoing: { driverId: o.driverId, name: person(o.driverId).name || 'Driver', wentTo: wentTo(o.driverId, o.unassignedAt, vehicleId) },
        reason: o.endReason || o.reason || null, by: o.endedById ? users.get(o.endedById) || null : null,
      });
    }
  }
  return events.sort((a, b) => new Date(b.at) - new Date(a.at));
}

/**
 * The exchanges a viewer may see.
 * @param companyWhere  { companyId } scope for the viewer
 * @param vehicleIds    limit to these trucks (a TC's), or null
 * @param driverId      only exchanges involving this driver
 * @param vehicleId     only this truck
 * @param since         from this date
 */
export async function listExchanges({ companyWhere, vehicleIds = null, driverId = null, vehicleId = null, since = null }) {
  const truckFilter = vehicleId ? [vehicleId] : vehicleIds;
  if (truckFilter && !truckFilter.length) return [];
  const timeFilter = since ? { OR: [{ assignedAt: { gte: since } }, { unassignedAt: { gte: since } }, { unassignedAt: null }] } : {};
  // The trucks in view (or the driver's trucks), then every row of the drivers on them.
  let truckIds = truckFilter;
  if (driverId) {
    const own = await prisma.vehicleDriverAssignment.findMany({ where: { ...companyWhere, driverId }, select: { vehicleId: true } });
    const ids = [...new Set(own.map((r) => r.vehicleId))];
    truckIds = truckFilter ? ids.filter((id) => truckFilter.includes(id)) : ids;
    // No trucks yet: still show their status changes (leave, suspension…).
    if (!truckIds.length) truckIds = ['__none__'];
  }
  const truckRows = await prisma.vehicleDriverAssignment.findMany({
    where: { ...companyWhere, ...(truckIds ? { vehicleId: { in: truckIds } } : {}), ...timeFilter },
    orderBy: { assignedAt: 'desc' }, take: 3000,
  });
  const driverIds = [...new Set(truckRows.map((r) => r.driverId))];
  const driverRows = driverIds.length ? await prisma.vehicleDriverAssignment.findMany({ where: { driverId: { in: driverIds } }, orderBy: { assignedAt: 'asc' }, take: 6000 }) : [];
  const rows = [...new Map([...truckRows, ...driverRows].map((r) => [r.id, r])).values()];

  const allTruckIds = [...new Set(rows.map((r) => r.vehicleId))];
  const userIds = [...new Set(rows.flatMap((r) => [r.assignedById, r.endedById]).filter(Boolean))];
  const [drivers, vehicles, users, former] = await Promise.all([
    driverIds.length ? prisma.driverProfile.findMany({ where: { id: { in: driverIds } }, select: { id: true, operationalName: true, externalName: true, employeeId: true, opStatus: true, category: true, assignedVehicleId: true, isActive: true, deletedAt: true } }) : [],
    allTruckIds.length ? prisma.vehicle.findMany({ where: { id: { in: allTruckIds } }, select: { id: true, registrationNumber: true } }) : [],
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true } }) : [],
    driverIds.length ? prisma.driverStatusHistory.findMany({ where: { driverId: { in: driverIds }, newStatus: { in: FORMER_STATUSES } }, orderBy: { createdAt: 'desc' }, select: { driverId: true, createdAt: true } }).catch(() => []) : [],
  ]);
  const employees = drivers.some((d) => d.employeeId)
    ? await prisma.employee.findMany({ where: { id: { in: drivers.map((d) => d.employeeId).filter(Boolean) } }, select: { id: true, firstName: true, lastName: true } })
    : [];
  const empById = new Map(employees.map((e) => [e.id, e]));
  const formerAt = new Map();
  for (const f of former) if (!formerAt.has(f.driverId)) formerAt.set(f.driverId, f.createdAt);
  const people = new Map(drivers.map((d) => [d.id, { ...d, name: driverName({ ...d, employee: empById.get(d.employeeId) }), formerAt: formerAt.get(d.id) || null }]));

  let events = buildExchanges(rows, {
    people,
    trucks: new Map(vehicles.map((v) => [v.id, v.registrationNumber])),
    users: new Map(users.map((u) => [u.id, [u.firstName, u.lastName].filter(Boolean).join(' ')])),
    inView: truckIds ? new Set(truckIds) : null,
  });
  if (driverId) events = events.filter((e) => e.incoming?.driverId === driverId || e.outgoing?.driverId === driverId);
  // Status changes of the drivers in view: leave, suspension, medical, termination, back to work.
  const statusDriverIds = driverId ? [driverId] : driverIds;
  const statusRows = statusDriverIds.length ? await prisma.driverStatusHistory.findMany({
    where: { driverId: { in: statusDriverIds }, ...(since ? { createdAt: { gte: since } } : {}), actionType: { in: ['STATUS_CHANGE', 'REINSTATEMENT'] } },
    orderBy: { createdAt: 'desc' }, take: 1000,
  }).catch(() => []) : [];
  const statusPeople = new Map(people);
  const missing = statusRows.map((r) => r.driverId).filter((id) => !statusPeople.has(id));
  if (missing.length) {
    const extra = await prisma.driverProfile.findMany({ where: { id: { in: [...new Set(missing)] } }, select: { id: true, operationalName: true, externalName: true, employeeId: true } });
    for (const d of extra) statusPeople.set(d.id, { name: driverName(d) });
  }
  const statusUserIds = [...new Set(statusRows.map((r) => r.createdById).filter((id) => id && !users.some((u) => u.id === id)))];
  const statusUsers = statusUserIds.length ? await prisma.user.findMany({ where: { id: { in: statusUserIds } }, select: { id: true, firstName: true, lastName: true } }) : [];
  const byName = new Map([...users, ...statusUsers].map((u) => [u.id, [u.firstName, u.lastName].filter(Boolean).join(' ')]));
  events = events.concat(statusRows.map((r) => ({
    id: `status-${r.id}`, type: 'STATUS', at: r.createdAt, truck: null, vehicleId: null, incoming: null, outgoing: null,
    driver: { driverId: r.driverId, name: statusPeople.get(r.driverId)?.name || 'Driver' },
    status: r.newStatus, previousStatus: r.previousStatus, from: r.effectiveFrom, until: r.effectiveTo,
    reason: r.reason || null, by: r.createdById ? byName.get(r.createdById) || null : null, hrLocked: !!r.hrLocked,
  }))).sort((a, b) => new Date(b.at) - new Date(a.at));
  if (since) events = events.filter((e) => new Date(e.at) >= since);
  return events.slice(0, 1000);
}
