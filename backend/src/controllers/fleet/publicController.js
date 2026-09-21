import crypto from 'crypto';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { canAccessFleetCompany } from '../../utils/fleetAccess.js';
import qrSvc from '../../services/fleet/qr.service.js';
import { storeFile } from '../../services/storage.service.js';

const ipHashOf = (req) => {
  const ip = (req.headers['x-forwarded-for'] || req.ip || '').toString().split(',')[0].trim();
  return ip ? crypto.createHash('sha256').update(ip).digest('hex') : null;
};

// PUBLIC — no auth. Returns only masked, non-sensitive verification info.
export const publicResolve = asyncHandler(async (req, res) => {
  const data = await qrSvc.resolvePublic(req.params.token);
  res.json({ success: true, data });
});

// PUBLIC — no auth. Create an emergency/issue report with abuse controls.
export const publicEmergency = asyncHandler(async (req, res) => {
  const { token } = req.params;
  const result = await qrSvc.createEmergencyReport({ token, ...req.body }, ipHashOf(req));
  res.status(201).json({ success: true, data: result });
});

// PUBLIC — attach photo evidence to a QR emergency report before submission.
export const publicEmergencyPhoto = asyncHandler(async (req, res) => {
  const qr = await prisma.qRCodeRecord.findUnique({ where: { token: req.params.token }, select: { id: true, isActive: true } });
  if (!qr?.isActive) throw ApiError.notFound('QR code not recognised');
  if (!req.file) throw ApiError.badRequest('Select a photo to upload');
  if (!/^image\//i.test(req.file.mimetype || '')) throw ApiError.badRequest('Photo must be an image (PNG, JPG or WEBP)');
  const { url, key } = await storeFile({ mediaType: 'fine-evidence', buffer: req.file.buffer, originalName: req.file.originalname, mimeType: req.file.mimetype });
  res.status(201).json({ success: true, data: { key, url, fileName: req.file.originalname, mimeType: req.file.mimetype, size: req.file.size } });
});

// AUTHENTICATED — full QR operational view after login.
export const privateResolve = asyncHandler(async (req, res) => {
  const qr = await prisma.qRCodeRecord.findUnique({ where: { token: req.params.token }, select: { companyId: true } });
  if (!qr) throw ApiError.notFound('QR code not recognised');
  if (!(await canAccessFleetCompany(req.user, qr.companyId))) throw ApiError.forbidden('No Fleet access to this company');
  const data = await qrSvc.resolvePrivate(req.params.token);
  await logActivity({ userId: req.user.id, action: 'READ', entity: 'FleetQrPrivateView', entityId: req.params.token, ipAddress: req.ip });
  res.json({ success: true, data });
});

// AUTHENTICATED road patrol — richer roadside view.
export const roadPatrolResolve = asyncHandler(async (req, res) => {
  const qr = await prisma.qRCodeRecord.findUnique({ where: { token: req.params.token }, select: { companyId: true } });
  if (!qr) throw ApiError.notFound('QR code not recognised');
  if (!(await canAccessFleetCompany(req.user, qr.companyId))) throw ApiError.forbidden('This QR is outside your Road Patrol company access');
  const data = await qrSvc.resolveRoadPatrol(req.params.token);
  await logActivity({ userId: req.user.id, action: 'READ', entity: 'RoadPatrolScan', entityId: req.params.token, metadata: { companyId: qr.companyId }, ipAddress: req.ip });
  res.json({ success: true, data });
});

// AUTHENTICATED road patrol — submit a roadside inspection.
export const roadPatrolInspect = asyncHandler(async (req, res) => {
  const { token } = req.params;
  const qr = await prisma.qRCodeRecord.findUnique({ where: { token } });
  if (!qr) throw ApiError.notFound('QR code not recognised');
  if (!(await canAccessFleetCompany(req.user, qr.companyId))) throw ApiError.forbidden('This QR is outside your Road Patrol company access');
  const b = req.body;
  // Auto-link to the vehicle's current active trip so the finding shows on the
  // Trip Closeout → Road Patrol tab.
  const activeTrip = qr.vehicleId ? await prisma.trip.findFirst({
    where: { vehicleId: qr.vehicleId, status: { notIn: ['COMPLETED', 'CANCELLED'] }, deletedAt: null },
    orderBy: { updatedAt: 'desc' }, select: { id: true, driverId: true, coordinatorId: true, number: true },
  }).catch(() => null) : null;
  const insp = await prisma.roadPatrolInspection.create({ data: {
    companyId: qr.companyId, qrToken: token, tripId: activeTrip?.id || null, vehicleId: qr.vehicleId || null, trailerId: qr.trailerId || null,
    driverId: activeTrip?.driverId || null,
    officerId: req.user.id, officerName: `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() || null,
    checkpoint: b.checkpoint || null, gpsLat: b.gpsLat ?? null, gpsLng: b.gpsLng ?? null, outcome: b.outcome || 'CLEAR',
    roadworthy: b.roadworthy ?? null, tyreCondition: b.tyreCondition || null, canvasCondition: b.canvasCondition || null,
    trailerCondition: b.trailerCondition || null, visibleDamage: b.visibleDamage || null, documentsVerified: !!b.documentsVerified,
    driverVerified: b.driverVerified ?? null, safetyEquipmentCondition: b.safetyEquipmentCondition || null,
    licenceValid: b.licenceValid ?? null, cargoSealCondition: b.cargoSealCondition || null, observedViolation: b.observedViolation || null,
    observations: b.observations || null, photos: b.photos || null, escalated: b.outcome === 'ESCALATED' || b.outcome === 'HELD',
  } });
  // V15: a critical roadside finding becomes one de-duplicated SHEQ case
  // automatically; Road Patrol never has to re-enter the complete incident card.
  if (insp.escalated || b.outcome === 'HELD') {
    const { autoEscalateRoadPatrol } = await import('../../services/sheq/autoEscalation.service.js');
    await autoEscalateRoadPatrol(insp).catch(() => {});
  }
  // V24: Road Patrol no longer overwrites Fleet's vehicle status. A roadside
  // stop creates a temporary, source-traceable operational hold while the owning
  // department reviews the finding. The master Fleet status remains authoritative.
  if ((b.outcome === 'HELD' || b.outcome === 'ESCALATED') && qr.vehicleId) await prisma.operationalHold.create({ data: {
    companyId: qr.companyId, vehicleId: qr.vehicleId, trailerId: qr.trailerId || null, driverId: activeTrip?.driverId || null,
    sourceModule: 'FLEET', sourceId: insp.id, holdType: 'TRIP_HOLD', severity: 'CRITICAL',
    reason: `Road Patrol ${b.outcome}: ${b.observedViolation || b.observations || 'roadside review required'}`, blocksTrip: true,
    status: 'ACTIVE', openedById: req.user.id, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), metadata: { roadPatrol: true, inspectionId: insp.id },
  } }).catch(() => {});
  // Critical findings notify TC, TM, OM, SHEQ (and Workshop when mechanical).
  if (insp.escalated || b.outcome === 'HELD') {
    try {
      const { notify } = await import('../../services/notification.service.js');
      const mechanical = insp.roadworthy === false || !!b.visibleDamage;
      const roles = ['TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'DEPARTMENT_MANAGER'];
      if (mechanical) roles.push('WORKSHOP_MANAGER');
      const users = await prisma.user.findMany({ where: { role: { in: roles }, companyId: qr.companyId }, select: { id: true } }).catch(() => []);
      await Promise.all(users.map((u) => notify({ userId: u.id, type: 'FLEET', title: 'Critical road patrol finding', message: `Road patrol ${b.outcome} at ${b.checkpoint || 'a checkpoint'}${activeTrip ? ` (trip ${activeTrip.number})` : ''}.`, link: activeTrip ? `/fleet/closeout` : '/fleet/roadpatrol' }).catch(() => {})));
    } catch { /* best effort */ }
  }
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'RoadPatrolInspection', entityId: insp.id, metadata: { outcome: insp.outcome, tripId: activeTrip?.id }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: insp });
});

// Emergency report management (authorised staff).
export const listEmergencies = asyncHandler(async (req, res) => {
  const { fleetScopeWhere } = await import('../../utils/fleetAccess.js');
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const where = { ...scope };
  if (req.query.status) where.status = req.query.status;
  const rows = await prisma.emergencyReport.findMany({ where, orderBy: { createdAt: 'desc' }, take: 300 });

  const vehicleIds = [...new Set(rows.map((r) => r.vehicleId).filter(Boolean))];
  const vehicles = vehicleIds.length ? await prisma.vehicle.findMany({
    where: { id: { in: vehicleIds } },
    select: { id: true, registrationNumber: true, assignedDriverId: true, assignedCoordinatorId: true, status: true },
  }) : [];
  const vehicleMap = new Map(vehicles.map((v) => [v.id, v]));
  const driverIds = [...new Set(vehicles.map((v) => v.assignedDriverId).filter(Boolean))];
  const drivers = driverIds.length ? await prisma.driverProfile.findMany({
    where: { id: { in: driverIds } },
    select: { id: true, employeeId: true, externalName: true, externalPhone: true, licenceNumber: true, opStatus: true },
  }) : [];
  const employeeIds = drivers.map((d) => d.employeeId).filter(Boolean);
  const employees = employeeIds.length ? await prisma.employee.findMany({
    where: { id: { in: employeeIds } },
    select: { id: true, firstName: true, middleName: true, lastName: true, personalPhone: true },
  }) : [];
  const employeeMap = new Map(employees.map((e) => [e.id, e]));
  const driverMap = new Map(drivers.map((d) => {
    const e = d.employeeId ? employeeMap.get(d.employeeId) : null;
    return [d.id, {
      ...d,
      displayName: e ? [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' ') : d.externalName || 'Unnamed driver',
      phone: e?.personalPhone || d.externalPhone || null,
    }];
  }));

  const assignments = vehicleIds.length ? await prisma.vehicleTrailerAssignment.findMany({
    where: { vehicleId: { in: vehicleIds }, unassignedAt: null },
    orderBy: { assignedAt: 'desc' },
  }) : [];
  const trailerByVehicleId = new Map();
  for (const a of assignments) if (!trailerByVehicleId.has(a.vehicleId)) trailerByVehicleId.set(a.vehicleId, a.trailerId);
  const trailerIds = [...new Set(trailerByVehicleId.values())];
  const trailers = trailerIds.length ? await prisma.trailer.findMany({ where: { id: { in: trailerIds } }, select: { id: true, registrationNumber: true, trailerType: true, status: true } }) : [];
  const trailerMap = new Map(trailers.map((t) => [t.id, t]));

  const activeTrips = vehicleIds.length ? await prisma.trip.findMany({
    where: { vehicleId: { in: vehicleIds }, status: { notIn: ['COMPLETED', 'CANCELLED'] }, deletedAt: null },
    orderBy: { updatedAt: 'desc' },
    select: { id: true, vehicleId: true, number: true, status: true, origin: true, destination: true },
  }) : [];
  const tripByVehicleId = new Map();
  for (const trip of activeTrips) if (!tripByVehicleId.has(trip.vehicleId)) tripByVehicleId.set(trip.vehicleId, trip);

  const data = rows.map((row) => {
    const vehicle = row.vehicleId ? vehicleMap.get(row.vehicleId) || null : null;
    return {
      ...row,
      vehicle,
      driver: vehicle?.assignedDriverId ? driverMap.get(vehicle.assignedDriverId) || null : null,
      trailer: vehicle ? trailerMap.get(trailerByVehicleId.get(vehicle.id)) || null : null,
      activeTrip: vehicle ? tripByVehicleId.get(vehicle.id) || null : null,
    };
  });
  res.json({ success: true, data });
});

export const getEmergency = asyncHandler(async (req, res) => {
  const rep = await prisma.emergencyReport.findUnique({ where: { id: req.params.id } });
  if (!rep) throw ApiError.notFound('Report not found');
  if (!(await canAccessFleetCompany(req.user, rep.companyId))) throw ApiError.forbidden('No Fleet access to this company');

  const [company, vehicle] = await Promise.all([
    prisma.company.findUnique({ where: { id: rep.companyId }, select: { id: true, name: true, shortName: true, logoUrl: true, brandPrimary: true, telephone: true, email: true, addressLine1: true, city: true, country: true } }),
    rep.vehicleId ? prisma.vehicle.findUnique({ where: { id: rep.vehicleId } }) : null,
  ]);
  let driver = null; let trailer = null; let coordinator = null; let activeTrip = null; let lastLocation = null;
  if (vehicle) {
    const [driverProfile, trailerAssignment, tc, trip, location] = await Promise.all([
      vehicle.assignedDriverId ? prisma.driverProfile.findUnique({ where: { id: vehicle.assignedDriverId } }) : null,
      prisma.vehicleTrailerAssignment.findFirst({ where: { vehicleId: vehicle.id, unassignedAt: null }, orderBy: { assignedAt: 'desc' } }),
      vehicle.assignedCoordinatorId ? prisma.employee.findUnique({ where: { id: vehicle.assignedCoordinatorId }, select: { id: true, firstName: true, lastName: true, personalPhone: true, companyEmail: true } }) : null,
      prisma.trip.findFirst({ where: { vehicleId: vehicle.id, status: { notIn: ['COMPLETED', 'CANCELLED'] }, deletedAt: null }, orderBy: { updatedAt: 'desc' } }),
      prisma.locationPing.findFirst({ where: { vehicleId: vehicle.id }, orderBy: { createdAt: 'desc' } }),
    ]);
    if (driverProfile) {
      const employee = driverProfile.employeeId ? await prisma.employee.findUnique({ where: { id: driverProfile.employeeId }, select: { id: true, firstName: true, middleName: true, lastName: true, personalPhone: true, companyEmail: true, profilePhotoUrl: true } }) : null;
      driver = { ...driverProfile, employee, displayName: employee ? [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(' ') : driverProfile.externalName || 'Unnamed driver', phone: employee?.personalPhone || driverProfile.externalPhone || null };
    }
    trailer = trailerAssignment ? await prisma.trailer.findUnique({ where: { id: trailerAssignment.trailerId } }) : null;
    coordinator = tc;
    activeTrip = trip;
    lastLocation = location;
  }
  res.json({ success: true, data: { ...rep, company, vehicle, driver, trailer, coordinator, activeTrip, lastLocation } });
});

export const updateEmergency = asyncHandler(async (req, res) => {
  const rep = await prisma.emergencyReport.findUnique({ where: { id: req.params.id } });
  if (!rep) throw ApiError.notFound('Report not found');
  const updated = await prisma.emergencyReport.update({ where: { id: rep.id }, data: { status: req.body.status || rep.status, handledById: req.user.id, handledAt: new Date() } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'EmergencyReport', entityId: rep.id, metadata: { status: updated.status }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});
