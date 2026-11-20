/*
 * One truck's drivers over time: who drove it, from when until when, who put
 * them on and why, who took them off and why, and who took over.
 *
 * Rows closed before the endReason column existed kept only one reason, the
 * closing one (it overwrote the start reason), so for those the reason is
 * shown as the end reason and the start reason is unknown.
 */
import prisma from '../../config/prisma.js';

const DAY = 86400000;
const nameOf = (u) => (u ? [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email || null : null);
const driverName = (d, e) => d?.operationalName || (e ? [e.firstName, e.lastName].filter(Boolean).join(' ') : null) || d?.externalName || d?.licenceName || 'Driver';

/**
 * Turn a truck's assignment rows into stints, newest first. Pure; exported for the tests.
 * @param rows     VehicleDriverAssignment rows of one truck
 * @param drivers  Map driverId -> { name, photoUrl }
 * @param users    Map userId -> name
 */
export function buildStints(rows, { drivers = new Map(), users = new Map(), now = new Date() } = {}) {
  const sorted = [...rows].sort((a, b) => new Date(a.assignedAt) - new Date(b.assignedAt));
  return sorted.map((r, i) => {
    const legacy = r.unassignedAt && r.endReason == null && r.endedById == null;
    const next = sorted.slice(i + 1).find((n) => n.driverId !== r.driverId);
    const prev = sorted.slice(0, i).reverse().find((p) => p.driverId !== r.driverId);
    const end = r.unassignedAt ? new Date(r.unassignedAt) : null;
    // Taken over: the next driver put on within a day of this one coming off.
    const takenOverBy = end && next && Math.abs(new Date(next.assignedAt) - end) <= DAY ? next : null;
    const tookOverFrom = prev && prev.unassignedAt && Math.abs(new Date(prev.unassignedAt) - new Date(r.assignedAt)) <= DAY ? prev : null;
    const d = drivers.get(r.driverId) || {};
    return {
      id: r.id,
      driver: { id: r.driverId, name: d.name || 'Driver', photoUrl: d.photoUrl || null },
      from: r.assignedAt,
      until: r.unassignedAt || null,
      current: !r.unassignedAt,
      days: Math.max(0, Math.round(((end || now) - new Date(r.assignedAt)) / DAY)),
      putOnBy: r.assignedById ? users.get(r.assignedById) || null : null,
      putOnReason: legacy ? null : r.reason || null,
      takenOffBy: r.endedById ? users.get(r.endedById) || null : null,
      takenOffReason: legacy ? r.reason || null : r.endReason || null,
      takenOverBy: takenOverBy ? { id: takenOverBy.driverId, name: (drivers.get(takenOverBy.driverId) || {}).name || 'Driver' } : null,
      tookOverFrom: tookOverFrom ? { id: tookOverFrom.driverId, name: (drivers.get(tookOverFrom.driverId) || {}).name || 'Driver' } : null,
    };
  }).reverse();
}

export async function truckDriverHistory(vehicleId) {
  const rows = await prisma.vehicleDriverAssignment.findMany({ where: { vehicleId }, orderBy: { assignedAt: 'asc' }, take: 500 });
  const driverIds = [...new Set(rows.map((r) => r.driverId))];
  const userIds = [...new Set(rows.flatMap((r) => [r.assignedById, r.endedById]).filter(Boolean))];
  const [profiles, users] = await Promise.all([
    driverIds.length ? prisma.driverProfile.findMany({ where: { id: { in: driverIds } }, select: { id: true, operationalName: true, externalName: true, licenceName: true, employeeId: true, profilePhotoUrl: true } }) : [],
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true, email: true } }) : [],
  ]);
  const empIds = profiles.map((p) => p.employeeId).filter(Boolean);
  const employees = empIds.length ? await prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, firstName: true, lastName: true } }) : [];
  const emp = new Map(employees.map((e) => [e.id, e]));
  return buildStints(rows, {
    drivers: new Map(profiles.map((p) => [p.id, { name: driverName(p, emp.get(p.employeeId)), photoUrl: p.profilePhotoUrl || null }])),
    users: new Map(users.map((u) => [u.id, nameOf(u)])),
  });
}
