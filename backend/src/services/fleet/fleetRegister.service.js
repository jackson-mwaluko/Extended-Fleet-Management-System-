/*
 * The Fleet Register: what is on the books and what was added lately.
 *
 *   totals          trucks and trailers (active), by status
 *   added           in the last 7 / 30 days, this month
 *   gaps            trucks without a TC or driver, trailers not hooked,
 *                   and recent additions still without compliance documents
 *   recent          the latest additions: type, plate, make/model, date added,
 *                   who added it, and whether Compliance has its documents
 *
 * Every new truck or trailer (one at a time or a bulk upload) also notifies
 * Compliance; see complianceIntake.service.js.
 */
import prisma from '../../config/prisma.js';

const DAY = 864e5;

/** @param where  the company scope, e.g. { companyId } or { companyId: { in: [...] } } */
export async function fleetRegisterSummary(where, { days = 90, from = null, to = null, take = 300 } = {}) {
  const base = { ...where, deletedAt: null };
  const now = Date.now();
  const since = (d) => new Date(now - d * DAY);
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const count = (model, extra = {}) => prisma[model].count({ where: { ...base, ...extra } });
  // The additions listed: the given period, or the last `days`.
  const added = { gte: from || since(days), ...(to ? { lte: to } : {}) };

  const [
    trucks, trailers, trucksInactive, trailersInactive,
    trucks7, trucks30, trucksMonth, trailers7, trailers30, trailersMonth,
    trucksNoTc, trucksNoDriver, trailersUnhooked,
    truckStatus, trailerStatus,
    recentTrucks, recentTrailers,
  ] = await Promise.all([
    count('vehicle', { isActive: true }), count('trailer', { isActive: true }),
    count('vehicle', { isActive: false }), count('trailer', { isActive: false }),
    count('vehicle', { createdAt: { gte: since(7) } }), count('vehicle', { createdAt: { gte: since(30) } }), count('vehicle', { createdAt: { gte: monthStart } }),
    count('trailer', { createdAt: { gte: since(7) } }), count('trailer', { createdAt: { gte: since(30) } }), count('trailer', { createdAt: { gte: monthStart } }),
    count('vehicle', { isActive: true, assignedCoordinatorId: null }), count('vehicle', { isActive: true, assignedDriverId: null }), count('trailer', { isActive: true, assignedVehicleId: null }),
    prisma.vehicle.groupBy({ by: ['status'], where: { ...base, isActive: true }, _count: { _all: true } }).catch(() => []),
    prisma.trailer.groupBy({ by: ['status'], where: { ...base, isActive: true }, _count: { _all: true } }).catch(() => []),
    prisma.vehicle.findMany({
      where: { ...base, createdAt: added }, orderBy: { createdAt: 'desc' }, take,
      select: { id: true, companyId: true, registrationNumber: true, make: true, model: true, year: true, chassisNumber: true, status: true, isActive: true, assignedCoordinatorId: true, assignedDriverId: true, primaryPhotoUrl: true, createdAt: true, createdById: true },
    }),
    prisma.trailer.findMany({
      where: { ...base, createdAt: added }, orderBy: { createdAt: 'desc' }, take,
      select: { id: true, companyId: true, registrationNumber: true, make: true, model: true, year: true, trailerType: true, chassisNumber: true, status: true, isActive: true, assignedVehicleId: true, photos: true, createdAt: true, createdById: true },
    }),
  ]);

  // Compliance documents, who added it, the company, the TC, the hooked truck.
  const truckIds = recentTrucks.map((t) => t.id);
  const trailerIds = recentTrailers.map((t) => t.id);
  const userIds = [...new Set([...recentTrucks, ...recentTrailers].map((r) => r.createdById).filter(Boolean))];
  const companyIds = [...new Set([...recentTrucks, ...recentTrailers].map((r) => r.companyId))];
  const tcIds = [...new Set(recentTrucks.map((t) => t.assignedCoordinatorId).filter(Boolean))];
  const hookIds = [...new Set(recentTrailers.map((t) => t.assignedVehicleId).filter(Boolean))];
  const driverIds = [...new Set(recentTrucks.map((t) => t.assignedDriverId).filter(Boolean))];
  const [truckDocs, trailerDocs, users, companies, tcs, hooks, crew] = await Promise.all([
    truckIds.length ? prisma.complianceDocument.groupBy({ by: ['vehicleId'], where: { vehicleId: { in: truckIds } }, _count: { _all: true } }).catch(() => []) : [],
    trailerIds.length ? prisma.complianceDocument.groupBy({ by: ['trailerId'], where: { trailerId: { in: trailerIds } }, _count: { _all: true } }).catch(() => []) : [],
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true } }) : [],
    companyIds.length ? prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, name: true } }) : [],
    tcIds.length ? prisma.employee.findMany({ where: { id: { in: tcIds } }, select: { id: true, firstName: true, lastName: true } }) : [],
    hookIds.length ? prisma.vehicle.findMany({ where: { id: { in: hookIds } }, select: { id: true, registrationNumber: true } }) : [],
    driverIds.length ? prisma.driverProfile.findMany({ where: { id: { in: driverIds } }, select: { id: true, operationalName: true, externalName: true, profilePhotoUrl: true, employeeId: true } }) : [],
  ]);
  const crewEmployees = crew.some((d) => d.employeeId) ? await prisma.employee.findMany({ where: { id: { in: crew.map((d) => d.employeeId).filter(Boolean) } }, select: { id: true, firstName: true, lastName: true, profilePhotoUrl: true } }) : [];
  const crewEmp = new Map(crewEmployees.map((e) => [e.id, e]));
  const driverOf = new Map(crew.map((d) => { const e = d.employeeId ? crewEmp.get(d.employeeId) : null; return [d.id, { name: d.operationalName || (e ? [e.firstName, e.lastName].filter(Boolean).join(' ') : null) || d.externalName || 'Driver', photoUrl: d.profilePhotoUrl || e?.profilePhotoUrl || null }]; }));
  const firstPhoto = (photos) => { const list = Array.isArray(photos) ? photos : []; const p = list[0]; return typeof p === 'string' ? p : p?.url || null; };
  const docs = new Map([...truckDocs.map((d) => [d.vehicleId, d._count._all]), ...trailerDocs.map((d) => [d.trailerId, d._count._all])]);
  const person = (p) => (p ? [p.firstName, p.lastName].filter(Boolean).join(' ') : null);
  const userName = new Map(users.map((u) => [u.id, person(u)]));
  const companyName = new Map(companies.map((c) => [c.id, c.name]));
  const tcName = new Map(tcs.map((e) => [e.id, person(e)]));
  const hookReg = new Map(hooks.map((v) => [v.id, v.registrationNumber]));

  const recent = [
    ...recentTrucks.map((t) => ({
      id: t.id, kind: 'TRUCK', registrationNumber: t.registrationNumber, description: [t.make, t.model, t.year].filter(Boolean).join(' ') || null,
      chassisNumber: t.chassisNumber, status: t.status, isActive: t.isActive, createdAt: t.createdAt,
      addedBy: userName.get(t.createdById) || (t.createdById ? null : 'Import / HR feed'), company: companyName.get(t.companyId) || null,
      coordinator: tcName.get(t.assignedCoordinatorId) || null, hasDriver: Boolean(t.assignedDriverId),
      driver: t.assignedDriverId ? driverOf.get(t.assignedDriverId) || null : null, photoUrl: t.primaryPhotoUrl || null,
      complianceDocuments: docs.get(t.id) || 0,
    })),
    ...recentTrailers.map((t) => ({
      id: t.id, kind: 'TRAILER', registrationNumber: t.registrationNumber, description: [t.trailerType, t.make, t.model, t.year].filter(Boolean).join(' ') || null,
      chassisNumber: t.chassisNumber, status: t.status, isActive: t.isActive, createdAt: t.createdAt,
      addedBy: userName.get(t.createdById) || (t.createdById ? null : 'Import / HR feed'), company: companyName.get(t.companyId) || null,
      hookedTo: hookReg.get(t.assignedVehicleId) || null, photoUrl: firstPhoto(t.photos),
      complianceDocuments: docs.get(t.id) || 0,
    })),
  ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  // Additions per week over the period, for the chart.
  const weeks = Math.ceil(days / 7);
  const perWeek = Array.from({ length: weeks }, (_, i) => {
    const end = now - i * 7 * DAY; const start = end - 7 * DAY;
    const inWeek = (r) => { const t = new Date(r.createdAt).getTime(); return t > start && t <= end; };
    return { weekStart: new Date(start).toISOString().slice(0, 10), trucks: recentTrucks.filter(inWeek).length, trailers: recentTrailers.filter(inWeek).length };
  }).reverse();

  const statusMap = (rows) => Object.fromEntries(rows.map((r) => [r.status, r._count._all]));
  return {
    days,
    totals: { trucks, trailers, trucksInactive, trailersInactive, truckStatus: statusMap(truckStatus), trailerStatus: statusMap(trailerStatus) },
    added: { trucks7, trucks30, trucksMonth, trailers7, trailers30, trailersMonth },
    gaps: {
      trucksNoTc, trucksNoDriver, trailersUnhooked,
      withoutCompliance: recent.filter((r) => r.isActive && !r.complianceDocuments).length,
    },
    perWeek,
    recent,
  };
}
