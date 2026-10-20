import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { accessibleCompanyIds, canAccessCompany } from '../../utils/companyScope.js';

async function scopeWhere(req) {
  const ids = await accessibleCompanyIds(req.user);
  return ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
}

const fullName = (e) => e ? [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' ') : null;

export const driverSafety = asyncHandler(async (req, res) => {
  const scope = await scopeWhere(req);
  // Only the columns this list uses: full profiles carry heavy fields and made this ~2s slower.
  const drivers = await prisma.driverProfile.findMany({
    where: { ...scope, isActive: true, deletedAt: null }, orderBy: { safetyScore: 'asc' }, take: 600,
    select: { id: true, companyId: true, employeeId: true, externalName: true, externalPhone: true, licenceNumber: true, licenceExpiry: true, opStatus: true, assignedVehicleId: true, safetyScore: true, riskRating: true },
  });
  const ids = drivers.map((d) => d.id);
  const employeeIds = drivers.map((d) => d.employeeId).filter(Boolean);
  const [employees, violations, cases, patrol] = await Promise.all([
    employeeIds.length ? prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, firstName: true, middleName: true, lastName: true, personalPhone: true } }) : [],
    ids.length ? prisma.tripViolation.groupBy({ by: ['driverId'], where: { driverId: { in: ids }, status: { not: 'DISMISSED' } }, _count: { _all: true } }).catch(() => []) : [],
    ids.length ? prisma.serviceReport.groupBy({ by: ['relatedDriverId'], where: { relatedDriverId: { in: ids }, OR: [{ serviceArea: { in: ['SAFETY', 'HEALTH', 'ENVIRONMENT', 'QUALITY', 'SECURITY'] } }, { sheqLinked: true }], status: { notIn: ['CLOSED', 'CANCELLED', 'REJECTED'] } }, _count: { _all: true } }).catch(() => []) : [],
    ids.length ? prisma.roadPatrolInspection.groupBy({ by: ['driverId'], where: { driverId: { in: ids }, escalated: true }, _count: { _all: true } }).catch(() => []) : [],
  ]);
  const emp = new Map(employees.map((e) => [e.id, e]));
  const vmap = new Map(violations.map((v) => [v.driverId, v._count._all]));
  const cmap = new Map(cases.map((v) => [v.relatedDriverId, v._count._all]));
  const pmap = new Map(patrol.map((v) => [v.driverId, v._count._all]));
  res.json({ success: true, data: drivers.map((d) => ({
    id: d.id, companyId: d.companyId, name: fullName(emp.get(d.employeeId)) || d.externalName || 'Unnamed driver', phone: emp.get(d.employeeId)?.personalPhone || d.externalPhone || null,
    licenceNumber: d.licenceNumber, licenceExpiry: d.licenceExpiry, opStatus: d.opStatus, assignedVehicleId: d.assignedVehicleId,
    safetyScore: d.safetyScore, riskRating: d.riskRating, violations: vmap.get(d.id) || 0, openCases: cmap.get(d.id) || 0, criticalPatrolFindings: pmap.get(d.id) || 0,
  })) });
});

export const vehicleSafety = asyncHandler(async (req, res) => {
  const scope = await scopeWhere(req);
  const vehicles = await prisma.vehicle.findMany({ where: { ...scope, isActive: true, deletedAt: null }, orderBy: { registrationNumber: 'asc' }, take: 1000, select: { id: true, companyId: true, registrationNumber: true, make: true, model: true, status: true, assignedDriverId: true, currentOdometer: true } });
  const ids = vehicles.map((v) => v.id);
  const [violations, cases, patrol, jobs] = await Promise.all([
    ids.length ? prisma.tripViolation.groupBy({ by: ['vehicleId'], where: { vehicleId: { in: ids }, status: { not: 'DISMISSED' } }, _count: { _all: true } }).catch(() => []) : [],
    ids.length ? prisma.serviceReport.groupBy({ by: ['relatedVehicleId'], where: { relatedVehicleId: { in: ids }, OR: [{ serviceArea: { in: ['SAFETY', 'HEALTH', 'ENVIRONMENT', 'QUALITY', 'SECURITY'] } }, { sheqLinked: true }], status: { notIn: ['CLOSED', 'CANCELLED', 'REJECTED'] } }, _count: { _all: true } }).catch(() => []) : [],
    ids.length ? prisma.roadPatrolInspection.groupBy({ by: ['vehicleId'], where: { vehicleId: { in: ids }, escalated: true }, _count: { _all: true } }).catch(() => []) : [],
    ids.length ? prisma.workshopJob.groupBy({ by: ['vehicleId'], where: { vehicleId: { in: ids }, status: { notIn: ['COMPLETED', 'RELEASED'] } }, _count: { _all: true } }).catch(() => []) : [],
  ]);
  const map = (rows, key) => new Map(rows.map((r) => [r[key], r._count._all]));
  const vm = map(violations, 'vehicleId'), cm = map(cases, 'relatedVehicleId'), pm = map(patrol, 'vehicleId'), jm = map(jobs, 'vehicleId');
  res.json({ success: true, data: vehicles.map((v) => ({ ...v, violations: vm.get(v.id) || 0, openCases: cm.get(v.id) || 0, criticalPatrolFindings: pm.get(v.id) || 0, openWorkshopJobs: jm.get(v.id) || 0 })) });
});

// GET /sheq/reports/:id/context — one linked Fleet/Driver/Workshop safety view.
export const caseContext = asyncHandler(async (req, res) => {
  const report = await prisma.serviceReport.findUnique({ where: { id: req.params.id } });
  if (!report) throw ApiError.notFound('SHEQ case not found');
  if (!(await canAccessCompany(req.user, report.companyId))) throw ApiError.forbidden('No access to this company');

  const [vehicle, driver, trip, emergencySource] = await Promise.all([
    report.relatedVehicleId ? prisma.vehicle.findFirst({ where: { id: report.relatedVehicleId, companyId: report.companyId } }).catch(() => null) : null,
    report.relatedDriverId ? prisma.driverProfile.findFirst({ where: { id: report.relatedDriverId, companyId: report.companyId } }).catch(() => null) : null,
    report.relatedTripId ? prisma.trip.findFirst({ where: { id: report.relatedTripId, companyId: report.companyId } }).catch(() => null) : null,
    report.relatedIncidentType === 'EMERGENCY_REPORT' && report.relatedIncidentId
      ? prisma.emergencyReport.findFirst({ where: { id: report.relatedIncidentId, companyId: report.companyId } }).catch(() => null)
      : null,
  ]);
  const actualVehicle = vehicle || (trip?.vehicleId ? await prisma.vehicle.findFirst({ where: { id: trip.vehicleId, companyId: report.companyId } }).catch(() => null) : null);
  let actualDriver = driver || (trip?.driverId ? await prisma.driverProfile.findFirst({ where: { id: trip.driverId, companyId: report.companyId } }).catch(() => null) : null);
  if (!actualDriver && actualVehicle?.assignedDriverId) {
    actualDriver = await prisma.driverProfile.findFirst({ where: { id: actualVehicle.assignedDriverId, companyId: report.companyId } }).catch(() => null);
  }
  let actualTrip = trip;
  if (!actualTrip && actualVehicle?.id) {
    actualTrip = await prisma.trip.findFirst({
      where: { companyId: report.companyId, vehicleId: actualVehicle.id, deletedAt: null, status: { notIn: ['COMPLETED', 'CANCELLED'] } },
      orderBy: { updatedAt: 'desc' },
    }).catch(() => null);
  }
  const currentTrailerAssignment = !actualTrip?.trailerId && actualVehicle?.id ? await prisma.vehicleTrailerAssignment.findFirst({ where: { vehicleId: actualVehicle.id, companyId: report.companyId, unassignedAt: null }, orderBy: { assignedAt: 'desc' }, select: { trailerId: true } }).catch(() => null) : null;
  const contextTrailerId = actualTrip?.trailerId || currentTrailerAssignment?.trailerId || null;
  const [employee, trailer, coordinator, compliance, patrol, workshopJobs, priorCases] = await Promise.all([
    actualDriver?.employeeId ? prisma.employee.findFirst({ where: { id: actualDriver.employeeId, companyId: report.companyId }, select: { id: true, employeeNo: true, firstName: true, middleName: true, lastName: true, personalPhone: true, companyEmail: true } }).catch(() => null) : null,
    contextTrailerId ? prisma.trailer.findFirst({ where: { id: contextTrailerId, companyId: report.companyId } }).catch(() => null) : null,
    actualTrip?.coordinatorId ? prisma.employee.findFirst({ where: { id: actualTrip.coordinatorId, companyId: report.companyId }, select: { id: true, firstName: true, middleName: true, lastName: true, personalPhone: true } }).catch(() => null) : null,
    actualTrip?.id ? prisma.tripCompliance.findFirst({ where: { tripId: actualTrip.id, companyId: report.companyId }, include: { violations: { orderBy: { recordedAt: 'desc' } }, signOffs: { orderBy: { createdAt: 'asc' } } } }).catch(() => null) : null,
    actualVehicle?.id ? prisma.roadPatrolInspection.findMany({ where: { companyId: report.companyId, vehicleId: actualVehicle.id }, orderBy: { createdAt: 'desc' }, take: 10 }).catch(() => []) : [],
    actualVehicle?.id ? prisma.workshopJob.findMany({ where: { companyId: report.companyId, vehicleId: actualVehicle.id }, orderBy: { createdAt: 'desc' }, take: 10 }).catch(() => []) : [],
    (actualVehicle?.id || actualDriver?.id) ? prisma.serviceReport.findMany({ where: { companyId: report.companyId, id: { not: report.id }, AND: [{ OR: [{ relatedVehicleId: actualVehicle?.id || '__none__' }, { relatedDriverId: actualDriver?.id || '__none__' }] }, { OR: [{ serviceArea: { in: ['SAFETY', 'HEALTH', 'ENVIRONMENT', 'QUALITY', 'SECURITY'] } }, { sheqLinked: true }] }] }, orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, reportNumber: true, categoryLabel: true, severity: true, status: true, createdAt: true } }).catch(() => []) : [],
  ]);

  const emergencyPhotos = emergencySource?.photoKeys
    ? (Array.isArray(emergencySource.photoKeys) ? emergencySource.photoKeys : [emergencySource.photoKeys]).filter(Boolean)
    : [];

  res.json({ success: true, data: {
    vehicle: actualVehicle,
    driver: actualDriver ? {
      ...actualDriver,
      displayName: fullName(employee) || actualDriver.externalName,
      phone: employee?.personalPhone || actualDriver.externalPhone,
      employee,
    } : null,
    trip: actualTrip,
    trailer,
    coordinator: coordinator ? { ...coordinator, displayName: fullName(coordinator) } : null,
    compliance, patrol, workshopJobs, priorCases,
    emergencySource: emergencySource ? {
      id: emergencySource.id,
      reference: emergencySource.reference,
      category: emergencySource.category,
      description: emergencySource.description,
      reporterName: emergencySource.reporterName,
      reporterPhone: emergencySource.reporterPhone,
      gpsLat: emergencySource.gpsLat,
      gpsLng: emergencySource.gpsLng,
      photoKeys: emergencyPhotos,
      createdAt: emergencySource.createdAt,
      qrToken: emergencySource.qrToken,
    } : null,
  } });
});

export default { driverSafety, vehicleSafety, caseContext };
