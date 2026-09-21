import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { newQrToken, nextEmergencyRef } from './reference.js';
import { maskPhone } from '../../utils/fleetAccess.js';

const ACTIVE_TRIP_STATUSES = [
  'OFFERED_TO_DRIVER', 'ACCEPTED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING',
  'LOADING', 'LOADED', 'DEPARTED', 'IN_TRANSIT', 'DELAYED', 'AT_BORDER',
  'ARRIVED', 'OFFLOADING', 'DELIVERED', 'RETURN_JOURNEY',
];

// Create the permanent QR record for a vehicle/trailer if it doesn't exist.
export async function ensureQr(entityType, id, companyId) {
  const key = entityType === 'VEHICLE' ? 'vehicleId' : 'trailerId';
  const existing = await prisma.qRCodeRecord.findFirst({ where: { [key]: id } });
  if (existing) return existing;
  return prisma.qRCodeRecord.create({ data: { companyId, entityType, [key]: id, token: newQrToken() } });
}

// Load a company's public branding snapshot for QR/public pages.
async function companyBranding(companyId) {
  const c = await prisma.company.findUnique({
    where: { id: companyId },
    select: {
      name: true, shortName: true, logoUrl: true, brandPrimary: true,
      brandSecondary: true, brandAccent: true, addressLine1: true,
      addressLine2: true, street: true, city: true, country: true, poBox: true,
      telephone: true, email: true, website: true,
      facebookUrl: true, instagramUrl: true, linkedinUrl: true,
    },
  }).catch(() => null);
  return c ? { ...c, phone: c.telephone || null } : {};
}



function firstPublicPhoto(photos) {
  if (!photos) return null;
  const list = Array.isArray(photos) ? photos : [photos];
  for (const item of list) {
    if (typeof item === 'string' && item.trim()) return item;
    if (item && typeof item === 'object') {
      const candidate = item.url || item.fileUrl || item.publicUrl || item.src;
      if (candidate) return candidate;
    }
  }
  return null;
}

async function publicComplianceStatus(vehicleId) {
  const docs = await prisma.complianceDocument.findMany({
    where: { vehicleId, blocksTrip: true },
    select: { expiryDate: true },
  });
  if (!docs.length) return 'NOT_RECORDED';
  const now = new Date();
  const soon = new Date(Date.now() + 30 * 864e5);
  if (docs.some((d) => d.expiryDate && d.expiryDate < now)) return 'ATTENTION_REQUIRED';
  if (docs.some((d) => d.expiryDate && d.expiryDate <= soon)) return 'EXPIRING_SOON';
  return 'VALID';
}

async function activeTrailerForVehicle(vehicleId) {
  const assignment = await prisma.vehicleTrailerAssignment.findFirst({
    where: { vehicleId, unassignedAt: null },
    orderBy: { assignedAt: 'desc' },
  });
  if (!assignment) return null;
  return prisma.trailer.findUnique({ where: { id: assignment.trailerId } });
}

// PUBLIC payload — only non-sensitive verification info. Never returns driver
// phone/licence, route, client, cargo, location, financials, etc.
export async function resolvePublic(token, { record = true } = {}) {
  const qr = await prisma.qRCodeRecord.findUnique({ where: { token } });
  if (!qr || !qr.isActive) throw ApiError.notFound('QR code not recognised');
  if (record) {
    await prisma.qRCodeRecord.update({
      where: { id: qr.id },
      data: { scanCount: { increment: 1 }, lastScannedAt: new Date() },
    });
  }

  const branding = await companyBranding(qr.companyId);
  const base = { verified: true, entityType: qr.entityType, company: branding };

  if (qr.entityType === 'VEHICLE') {
    const v = await prisma.vehicle.findUnique({ where: { id: qr.vehicleId } });
    if (!v || v.deletedAt) throw ApiError.notFound('Vehicle not found');
    const [lastInspection, complianceStatus] = await Promise.all([
      prisma.safetyInspection.findFirst({
        where: { vehicleId: v.id },
        orderBy: { createdAt: 'desc' },
        select: { status: true, createdAt: true },
      }),
      publicComplianceStatus(v.id),
    ]);
    return {
      ...base,
      registrationNumber: v.registrationNumber,
      makeModel: [v.make, v.model].filter(Boolean).join(' ') || null,
      year: v.year,
      colour: v.colour,
      // Sensitive identity/operational fields (chassis, owner, ownership, the
      // hooked trailer and any driver/cargo/trip data) are intentionally NOT
      // exposed on the unauthenticated public payload. Authorised staff read
      // them from the authenticated endpoint after signing in.
      operationalStatus: v.status,
      photoUrl: firstPublicPhoto(v.photos),
      lastSafetyStatus: lastInspection?.status || 'UNKNOWN',
      lastSafetyAt: lastInspection?.createdAt || null,
      complianceStatus,
    };
  }

  const t = await prisma.trailer.findUnique({ where: { id: qr.trailerId } });
  if (!t || t.deletedAt) throw ApiError.notFound('Trailer not found');
  return {
    ...base,
    registrationNumber: t.registrationNumber,
    makeModel: [t.make, t.model].filter(Boolean).join(' ') || null,
    year: t.year,
    trailerType: t.trailerType,
    // Sensitive fields (chassis, owner, ownership) omitted from public payload.
    operationalStatus: t.status,
    photoUrl: firstPublicPhoto(t.photos),
  };
}

// AUTHENTICATED payload — complete operational details, still scoped by the
// controller to a company the caller is authorised to access.
export async function resolvePrivate(token) {
  const qr = await prisma.qRCodeRecord.findUnique({ where: { token } });
  if (!qr || !qr.isActive) throw ApiError.notFound('QR code not recognised');
  const company = await companyBranding(qr.companyId);

  if (qr.entityType === 'TRAILER') {
    const trailer = await prisma.trailer.findUnique({ where: { id: qr.trailerId } });
    if (!trailer || trailer.deletedAt) throw ApiError.notFound('Trailer not found');
    const assignment = await prisma.vehicleTrailerAssignment.findFirst({
      where: { trailerId: trailer.id, unassignedAt: null },
      orderBy: { assignedAt: 'desc' },
    });
    const vehicle = assignment
      ? await prisma.vehicle.findUnique({ where: { id: assignment.vehicleId } })
      : null;
    return { entityType: 'TRAILER', companyId: qr.companyId, company, qr, trailer, currentVehicle: vehicle };
  }

  const vehicle = await prisma.vehicle.findUnique({ where: { id: qr.vehicleId } });
  if (!vehicle || vehicle.deletedAt) throw ApiError.notFound('Vehicle not found');

  const [trailer, driverProfile, coordinator, activeTrip, lastLocation, compliance,
    openIssues, workshopJobs, lastSafety, patrolHistory, fuelTotals] = await Promise.all([
    activeTrailerForVehicle(vehicle.id),
    vehicle.assignedDriverId
      ? prisma.driverProfile.findUnique({ where: { id: vehicle.assignedDriverId } })
      : null,
    vehicle.assignedCoordinatorId
      ? prisma.employee.findUnique({
        where: { id: vehicle.assignedCoordinatorId },
        select: { id: true, employeeNo: true, firstName: true, lastName: true, companyEmail: true, personalPhone: true },
      })
      : null,
    prisma.trip.findFirst({
      where: { vehicleId: vehicle.id, status: { in: ACTIVE_TRIP_STATUSES }, deletedAt: null },
      orderBy: { updatedAt: 'desc' },
      include: {
        statusHistory: { orderBy: { createdAt: 'desc' }, take: 20 },
        loadingRecords: { orderBy: { createdAt: 'desc' }, take: 3 },
        offloadingRecords: { orderBy: { createdAt: 'desc' }, take: 3 },
      },
    }),
    prisma.locationPing.findFirst({ where: { vehicleId: vehicle.id }, orderBy: { createdAt: 'desc' } }),
    prisma.complianceDocument.findMany({ where: { vehicleId: vehicle.id }, orderBy: { expiryDate: 'asc' } }),
    prisma.vehicleIssue.findMany({
      where: { vehicleId: vehicle.id, status: { notIn: ['CLOSED', 'DISMISSED'] } },
      orderBy: { createdAt: 'desc' }, take: 20,
    }),
    prisma.workshopJob.findMany({
      where: { vehicleId: vehicle.id, status: { not: 'RELEASED' } },
      orderBy: { createdAt: 'desc' }, take: 20,
    }),
    prisma.safetyInspection.findFirst({
      where: { vehicleId: vehicle.id }, orderBy: { createdAt: 'desc' },
      include: { results: true },
    }),
    prisma.roadPatrolInspection.findMany({ where: { vehicleId: vehicle.id }, orderBy: { createdAt: 'desc' }, take: 10 }),
    prisma.fuelTransaction.aggregate({
      where: { vehicleId: vehicle.id },
      _sum: { litres: true, totalAmount: true },
      _count: { _all: true },
    }),
  ]);

  let driver = null;
  if (driverProfile) {
    const employee = driverProfile.employeeId
      ? await prisma.employee.findUnique({
        where: { id: driverProfile.employeeId },
        select: {
          id: true, employeeNo: true, firstName: true, middleName: true, lastName: true,
          personalPhone: true, companyEmail: true, profilePhotoUrl: true,
        },
      })
      : null;
    driver = { ...driverProfile, employee, displayName: employee
      ? [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(' ')
      : driverProfile.externalName };
  }

  let tripDetails = null;
  if (activeTrip) {
    const [route, client, updates, fuelRequests, expenses, billing] = await Promise.all([
      activeTrip.routeId ? prisma.route.findUnique({ where: { id: activeTrip.routeId }, include: { refuelPoints: { orderBy: { sequence: 'asc' } } } }) : null,
      activeTrip.clientId ? prisma.client.findUnique({ where: { id: activeTrip.clientId } }) : null,
      prisma.tripDailyUpdate.findMany({ where: { tripId: activeTrip.id }, orderBy: { updateDate: 'desc' }, take: 20 }),
      prisma.fuelRequest.findMany({ where: { tripId: activeTrip.id }, orderBy: { createdAt: 'desc' }, take: 20 }),
      prisma.tripExpense.findMany({ where: { tripId: activeTrip.id }, orderBy: { createdAt: 'desc' }, take: 20 }),
      prisma.tripBilling.findUnique({ where: { tripId: activeTrip.id } }),
    ]);
    tripDetails = { ...activeTrip, route, client, updates, fuelRequests, expenses, billing };
  }

  return {
    entityType: 'VEHICLE', companyId: qr.companyId, company,
    qr: { token: qr.token, scanCount: qr.scanCount, lastScannedAt: qr.lastScannedAt, createdAt: qr.createdAt },
    vehicle, trailer, driver, coordinator, activeTrip: tripDetails, lastLocation,
    compliance, openIssues, workshopJobs, lastSafety, patrolHistory, fuelTotals,
  };
}

// ROAD PATROL payload — richer, authenticated (fleet.roadpatrol.inspect). Shows
// driver name + document validity but still masks the driver's phone.
export async function resolveRoadPatrol(token) {
  const qr = await prisma.qRCodeRecord.findUnique({ where: { token } });
  if (!qr || !qr.isActive) throw ApiError.notFound('QR code not recognised');
  const branding = await companyBranding(qr.companyId);
  if (qr.entityType !== 'VEHICLE') {
    const t = await prisma.trailer.findUnique({ where: { id: qr.trailerId } });
    return { entityType: 'TRAILER', company: branding, trailer: t && { registrationNumber: t.registrationNumber, trailerType: t.trailerType, chassisNumber: t.chassisNumber, ownerName: t.ownerName, status: t.status } };
  }
  const v = await prisma.vehicle.findUnique({ where: { id: qr.vehicleId } });
  if (!v) throw ApiError.notFound('Vehicle not found');
  let driver = null;
  if (v.assignedDriverId) {
    const d = await prisma.driverProfile.findUnique({ where: { id: v.assignedDriverId } });
    if (d) {
      let name = d.externalName;
      let phone = d.externalPhone;
      if (d.employeeId) {
        const e = await prisma.employee.findUnique({ where: { id: d.employeeId }, select: { firstName: true, lastName: true, personalPhone: true } });
        if (e) { name = `${e.firstName} ${e.lastName}`; phone = e.personalPhone; }
      }
      driver = { name, licenceClass: d.licenceClass, licenceExpiry: d.licenceExpiry, opStatus: d.opStatus, phoneMasked: maskPhone(phone) };
    }
  }
  const activeTrip = await prisma.trip.findFirst({
    where: { vehicleId: v.id, status: { in: ACTIVE_TRIP_STATUSES } },
    orderBy: { createdAt: 'desc' }, select: { number: true, status: true },
  });
  const lastInspection = await prisma.safetyInspection.findFirst({ where: { vehicleId: v.id }, orderBy: { createdAt: 'desc' }, select: { status: true, criticalFailures: true, createdAt: true } });
  return {
    entityType: 'VEHICLE', company: branding,
    vehicle: { id: v.id, registrationNumber: v.registrationNumber, makeModel: [v.make, v.model].filter(Boolean).join(' '), chassisNumber: v.chassisNumber, ownerName: v.ownerName, status: v.status },
    driver, activeTripStatus: activeTrip?.status || null, lastSafety: lastInspection || null,
  };
}

function normalisePhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.length >= 7 ? String(value).trim().slice(0, 40) : null;
}

async function driverSnapshotForVehicle(vehicleId) {
  if (!vehicleId) return null;
  const vehicle = await prisma.vehicle.findUnique({
    where: { id: vehicleId },
    select: { registrationNumber: true, assignedDriverId: true },
  }).catch(() => null);
  if (!vehicle?.assignedDriverId) return { vehicleReg: vehicle?.registrationNumber || null, driver: null };
  const driverProfile = await prisma.driverProfile.findUnique({ where: { id: vehicle.assignedDriverId } }).catch(() => null);
  if (!driverProfile) return { vehicleReg: vehicle.registrationNumber, driver: null };
  const employee = driverProfile.employeeId
    ? await prisma.employee.findUnique({
      where: { id: driverProfile.employeeId },
      select: {
        employeeNo: true, firstName: true, middleName: true, lastName: true,
        personalPhone: true, companyEmail: true,
      },
    }).catch(() => null)
    : null;
  const displayName = employee
    ? [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(' ')
    : driverProfile.externalName || 'Unnamed driver';
  return {
    vehicleReg: vehicle.registrationNumber,
    driver: {
      displayName,
      employeeNo: employee?.employeeNo || null,
      phone: employee?.personalPhone || driverProfile.externalPhone || null,
      licenceNumber: driverProfile.licenceNumber || null,
      licenceClass: driverProfile.licenceClass || null,
      licenceExpiry: driverProfile.licenceExpiry || null,
      email: employee?.companyEmail || null,
    },
  };
}

// Public emergency report with basic abuse controls (hashed IP + light rate cap).
export async function createEmergencyReport({ token, category, description, reporterName, reporterPhone, gpsLat, gpsLng, photoKeys, reporterUserId }, ipHash) {
  const qr = await prisma.qRCodeRecord.findUnique({ where: { token } });
  if (!qr || !qr.isActive) throw ApiError.notFound('QR code not recognised');
  if (!description || String(description).trim().length < 5) throw ApiError.badRequest('Please describe the issue');
  const phone = normalisePhone(reporterPhone);
  if (!phone) throw ApiError.badRequest('Reporter phone number is required');
  const lat = gpsLat != null ? Number(gpsLat) : null;
  const lng = gpsLng != null ? Number(gpsLng) : null;
  if (lat == null || lng == null || Number.isNaN(lat) || Number.isNaN(lng)) {
    throw ApiError.badRequest('Location is required — enable GPS and share your position');
  }

  let reporterLabel = reporterName?.slice(0, 120) || null;
  if (reporterUserId) {
    const staff = await prisma.user.findUnique({
      where: { id: reporterUserId },
      select: { firstName: true, lastName: true, email: true, role: true, employee: { select: { employeeNo: true, personalPhone: true } } },
    }).catch(() => null);
    if (staff) {
      const staffName = [staff.firstName, staff.lastName].filter(Boolean).join(' ') || staff.email;
      const badge = staff.employee?.employeeNo ? `Staff · ${staff.employee.employeeNo}` : `Staff · ${staff.role || 'employee'}`;
      reporterLabel = `${staffName} (${badge})`.slice(0, 120);
    }
  }
  if (ipHash) {
    const recent = await prisma.emergencyReport.count({ where: { ipHash, createdAt: { gte: new Date(Date.now() - 10 * 60 * 1000) } } });
    if (recent >= 5) throw ApiError.tooMany ? ApiError.tooMany('Too many reports, please try later') : ApiError.badRequest('Too many reports, please try later');
  }
  const reference = await nextEmergencyRef();
  const driverSnapshot = await driverSnapshotForVehicle(qr.vehicleId);
  const contextLines = [];
  if (driverSnapshot?.driver) {
    const d = driverSnapshot.driver;
    contextLines.push(
      `Assigned driver: ${d.displayName}`,
      d.employeeNo ? `Employee no: ${d.employeeNo}` : null,
      d.phone ? `Driver phone: ${d.phone}` : null,
      d.licenceNumber ? `Licence: ${d.licenceNumber}${d.licenceClass ? ` (${d.licenceClass})` : ''}` : null,
      d.email ? `Driver email: ${d.email}` : null,
    );
  }
  if (reporterLabel) contextLines.push(`Reporter: ${reporterLabel}`);
  contextLines.push(`Reporter phone: ${phone}`);
  const enrichedDescription = [
    String(description).slice(0, 1800),
    contextLines.filter(Boolean).length ? `\n\n--- Response contacts ---\n${contextLines.filter(Boolean).join('\n')}` : '',
  ].join('');

  const report = await prisma.emergencyReport.create({
    data: {
      reference, companyId: qr.companyId, qrToken: token, vehicleId: qr.vehicleId || null,
      category, description: enrichedDescription.slice(0, 4000), reporterName: reporterLabel,
      reporterPhone: phone, gpsLat: lat, gpsLng: lng,
      photoKeys: photoKeys || null, ipHash: ipHash || null,
    },
  });
  // V15: public QR emergencies automatically enter the SHEQ desk as a linked
  // case. Dynamic import avoids coupling the public QR resolver to SHEQ startup.
  try {
    const { autoEscalateEmergencyReport } = await import('../sheq/autoEscalation.service.js');
    await autoEscalateEmergencyReport(report);
  } catch { /* emergency reporting must never fail because SHEQ notification failed */ }
  // V24: Road Patrol is now a live roadside-response desk. Public QR emergencies
  // must reach patrol officers immediately as well as SHEQ, without duplicating
  // the source EmergencyReport record.
  try {
    const [{ notify }, grants] = await Promise.all([
      import('../notification.service.js'),
      prisma.fleetAccessGrant.findMany({ where: { permission: 'fleet.roadpatrol.inspect', isActive: true, OR: [{ companyId: null }, { companyId: qr.companyId }] }, select: { userId: true }, distinct: ['userId'] }),
    ]);
    const critical = ['ACCIDENT','DANGEROUS_DRIVING','BREAKDOWN','UNSAFE_CONDITION'].includes(String(category || '').toUpperCase());
    for (const g of grants.slice(0, 30)) {
      await notify({ userId: g.userId, type: 'FLEET', title: `Road Patrol emergency · ${reference}`, message: String(description).slice(0, 240), link: '/fleet/roadpatrol/emergencies', severity: critical ? 'CRITICAL' : 'ACTION_REQUIRED', requiresAcknowledgement: critical, groupKey: `roadpatrol-emergency:${report.id}` }).catch(() => null);
    }
  } catch { /* emergency creation remains authoritative even if notifications fail */ }
  return { reference: report.reference, status: report.status };
}

export default { ensureQr, resolvePublic, resolvePrivate, resolveRoadPatrol, createEmergencyReport };
