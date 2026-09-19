import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import { ROLE_RANK } from '../middleware/rbac.js';
import { accessibleCompanyIds } from '../utils/companyScope.js';
import { accessibleFleetCompanyIds, fleetPermissionsForUser } from '../utils/fleetAccess.js';
import { coordinatorEmployeeForUser, activeTemporaryAssignmentsForCoordinator } from '../services/fleet/responsibility.service.js';

const LIMIT = 5;
const SHEQ_SEARCH_ROLES = new Set(['SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN']);

async function fleetSearchScope(user) {
  const permissions = await fleetPermissionsForUser(user).catch(() => []);
  if (!permissions.length) return null;
  const ids = await accessibleFleetCompanyIds(user).catch(() => []);
  let companyWhere = {};
  if (ids !== 'ALL') companyWhere = { companyId: { in: ids.length ? ids : ['__none__'] } };

  if (user.role === 'TRANSPORT_COORDINATOR') {
    const employee = await coordinatorEmployeeForUser(user.id).catch(() => null);
    if (!employee) return { companyWhere: { companyId: '__none__' }, vehicleIds: [] };
    const permanent = await prisma.vehicle.findMany({ where: { companyId: employee.companyId, assignedCoordinatorId: employee.id, deletedAt: null }, select: { id: true } }).catch(() => []);
    const incoming = await activeTemporaryAssignmentsForCoordinator({ companyId: employee.companyId, coordinatorId: employee.id }).catch(() => []);
    return { companyWhere: { companyId: employee.companyId }, vehicleIds: [...new Set([...permanent.map((x) => x.id), ...incoming.map((x) => x.vehicleId)])] };
  }
  if (user.role === 'DRIVER') {
    const emp = await prisma.employee.findFirst({ where: { userId: user.id, deletedAt: null }, select: { id: true, companyId: true } }).catch(() => null);
    const driver = emp ? await prisma.driverProfile.findFirst({ where: { employeeId: emp.id, companyId: emp.companyId, deletedAt: null }, select: { id: true, assignedVehicleId: true } }).catch(() => null) : null;
    return { companyWhere: { companyId: emp?.companyId || '__none__' }, vehicleIds: driver?.assignedVehicleId ? [driver.assignedVehicleId] : [], driverId: driver?.id || null };
  }
  return { companyWhere, vehicleIds: null };
}

// GET /api/search?q=... — V22 searches across connected operational entities,
// but every section stays company/role scoped. Search never broadens access.
export const globalSearch = asyncHandler(async (req, res) => {
  const q = (req.query.q || '').trim();
  if (q.length < 2) return res.json({ success: true, data: {} });

  const isStaff = ROLE_RANK[req.user.role] >= ROLE_RANK.ICT_TECHNICIAN;
  const like = (field) => ({ [field]: { contains: q, mode: 'insensitive' } });
  const tasks = [];

  // Existing ICT search behavior.
  tasks.push(prisma.ticket.findMany({
    where: { ...(isStaff ? {} : { requesterId: req.user.id }), OR: [like('subject'), like('ticketNo')] },
    select: { id: true, ticketNo: true, subject: true, status: true, priority: true }, orderBy: { createdAt: 'desc' }, take: LIMIT,
  }).then((rows) => ({ key: 'tickets', rows })));
  tasks.push(prisma.asset.findMany({
    where: { ...(isStaff ? {} : { status: 'IN_STOCK' }), OR: [like('name'), like('serialNumber'), like('assetCode'), like('model'), like('manufacturer')] },
    select: { id: true, assetCode: true, serialNumber: true, name: true, type: true, status: true, linkedVehicleId: true, fleetTechnologyRole: true }, orderBy: { createdAt: 'desc' }, take: LIMIT,
  }).then((rows) => ({ key: 'assets', rows })));
  tasks.push(prisma.knowledgeArticle.findMany({ where: { isPublished: true, OR: [like('title'), like('category')] }, select: { id: true, title: true, category: true }, orderBy: { views: 'desc' }, take: LIMIT }).then((rows) => ({ key: 'knowledge', rows })));

  if (isStaff) {
    tasks.push(prisma.project.findMany({ where: { OR: [like('name'), like('code')] }, select: { id: true, name: true, code: true, status: true }, orderBy: { createdAt: 'desc' }, take: LIMIT }).then((rows) => ({ key: 'projects', rows })));
    tasks.push(prisma.document.findMany({ where: { OR: [like('title'), like('fileName')] }, select: { id: true, title: true, category: true }, orderBy: { createdAt: 'desc' }, take: LIMIT }).then((rows) => ({ key: 'documents', rows })));
    tasks.push(prisma.user.findMany({ where: { OR: [like('firstName'), like('lastName'), like('email')] }, select: { id: true, firstName: true, lastName: true, email: true, role: true }, orderBy: { firstName: 'asc' }, take: LIMIT }).then((rows) => ({ key: 'users', rows })));
  }

  // V22 connected Fleet search.
  const fs = await fleetSearchScope(req.user);
  if (fs) {
    const vehicleWhere = { ...fs.companyWhere, deletedAt: null, ...(Array.isArray(fs.vehicleIds) ? { id: { in: fs.vehicleIds.length ? fs.vehicleIds : ['__none__'] } } : {}) };
    const vehicles = await prisma.vehicle.findMany({ where: { ...vehicleWhere, OR: [like('registrationNumber'), like('chassisNumber'), like('make'), like('model')] }, select: { id: true, registrationNumber: true, make: true, model: true, status: true }, take: LIMIT }).catch(() => []);
    if (vehicles.length) tasks.push(Promise.resolve({ key: 'vehicles', rows: vehicles }));

    const scopedVehicleIds = Array.isArray(fs.vehicleIds) ? fs.vehicleIds : null;
    const tripWhere = { ...fs.companyWhere, deletedAt: null, ...(scopedVehicleIds ? { vehicleId: { in: scopedVehicleIds.length ? scopedVehicleIds : ['__none__'] } } : {}) };
    tasks.push(prisma.trip.findMany({ where: { ...tripWhere, OR: [like('number'), like('origin'), like('destination'), like('cargoDescription')] }, select: { id: true, number: true, origin: true, destination: true, status: true, vehicleId: true }, orderBy: { createdAt: 'desc' }, take: LIMIT }).then((rows) => ({ key: 'trips', rows })).catch(() => ({ key: 'trips', rows: [] })));

    let driverWhere = { ...fs.companyWhere, deletedAt: null };
    if (req.user.role === 'DRIVER') driverWhere.id = fs.driverId || '__none__';
    else if (scopedVehicleIds) driverWhere.assignedVehicleId = { in: scopedVehicleIds.length ? scopedVehicleIds : ['__none__'] };
    tasks.push(prisma.driverProfile.findMany({ where: { ...driverWhere, OR: [like('operationalName'), like('externalName'), like('operationalPhone'), like('externalPhone'), like('licenceNumber'), like('passportNumber')] }, select: { id: true, operationalName: true, externalName: true, operationalPhone: true, externalPhone: true, licenceNumber: true, opStatus: true, assignedVehicleId: true }, take: LIMIT }).then((rows) => ({ key: 'drivers', rows })).catch(() => ({ key: 'drivers', rows: [] })));

    // Trailer search is constrained through the currently scoped truck set for TC/driver.
    if (scopedVehicleIds) {
      const hooks = await prisma.vehicleTrailerAssignment.findMany({ where: { vehicleId: { in: scopedVehicleIds.length ? scopedVehicleIds : ['__none__'] }, unassignedAt: null }, select: { trailerId: true } }).catch(() => []);
      const trailerIds = hooks.map((x) => x.trailerId);
      tasks.push(prisma.trailer.findMany({ where: { ...fs.companyWhere, id: { in: trailerIds.length ? trailerIds : ['__none__'] }, deletedAt: null, OR: [like('registrationNumber'), like('chassisNumber'), like('make'), like('model')] }, select: { id: true, registrationNumber: true, make: true, model: true, status: true }, take: LIMIT }).then((rows) => ({ key: 'trailers', rows })).catch(() => ({ key: 'trailers', rows: [] })));
    } else {
      tasks.push(prisma.trailer.findMany({ where: { ...fs.companyWhere, deletedAt: null, OR: [like('registrationNumber'), like('chassisNumber'), like('make'), like('model')] }, select: { id: true, registrationNumber: true, make: true, model: true, status: true }, take: LIMIT }).then((rows) => ({ key: 'trailers', rows })).catch(() => ({ key: 'trailers', rows: [] })));
    }

    if (req.user.role !== 'DRIVER') tasks.push(prisma.workshopJob.findMany({ where: { ...fs.companyWhere, ...(scopedVehicleIds ? { vehicleId: { in: scopedVehicleIds.length ? scopedVehicleIds : ['__none__'] } } : {}), OR: [like('jobNumber'), like('description'), like('diagnosis')] }, select: { id: true, jobNumber: true, description: true, diagnosis: true, status: true, vehicleId: true }, orderBy: { createdAt: 'desc' }, take: LIMIT }).then((rows) => ({ key: 'workshopJobs', rows })).catch(() => ({ key: 'workshopJobs', rows: [] })));
  }

  if (SHEQ_SEARCH_ROLES.has(req.user.role)) {
    const ids = await accessibleCompanyIds(req.user);
    const companyWhere = ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
    tasks.push(prisma.serviceReport.findMany({ where: { ...companyWhere, OR: [like('reportNumber'), like('description'), like('categoryLabel')] }, select: { id: true, reportNumber: true, categoryLabel: true, severity: true, status: true }, orderBy: { createdAt: 'desc' }, take: LIMIT }).then((rows) => ({ key: 'sheqCases', rows })).catch(() => ({ key: 'sheqCases', rows: [] })));
  }

  const settled = await Promise.all(tasks);
  const data = {};
  for (const { key, rows } of settled) if (rows?.length) data[key] = rows;
  res.json({ success: true, data });
});
