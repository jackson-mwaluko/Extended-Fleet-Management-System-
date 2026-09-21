import prisma from '../../config/prisma.js';
import { nextReportNumber, slaTargets } from './report.service.js';
import { notify } from '../notification.service.js';

const DEFAULT_RULES = {
  autoRoadPatrol: true,
  autoEmergencyReports: true,
  autoHighRiskTrip: true,
  safetyScoreThreshold: 60,
  violationCountThreshold: 5,
  noGoZoneAlwaysEscalate: true,
  notifyManagementCritical: true,
};

export async function getEscalationRules(companyId) {
  const specific = companyId ? await prisma.sheqFleetEscalationRule.findUnique({ where: { companyId } }).catch(() => null) : null;
  const global = await prisma.sheqFleetEscalationRule.findFirst({ where: { companyId: null, isActive: true } }).catch(() => null);
  const row = specific?.isActive ? specific : global;
  return { ...DEFAULT_RULES, ...(row || {}), source: specific?.isActive ? 'COMPANY' : global ? 'GLOBAL' : 'DEFAULT' };
}

async function notifySheq(report, rules = DEFAULT_RULES) {
  const roles = rules.notifyManagementCritical === false ? ['SHEQ_OFFICER', 'SHEQ_MANAGER'] : ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'];
  const users = await prisma.user.findMany({ where: { isActive: true, role: { in: roles }, OR: [{ companyId: report.companyId }, { allCompanies: true }, { role: 'SUPER_ADMIN' }] }, select: { id: true, role: true } }).catch(() => []);
  const critical = report.severity === 'CRITICAL';
  await Promise.all(users.map((u) => notify({ userId: u.id, type: 'SHEQ', title: `${critical ? 'Critical ' : ''}SHEQ alert ${report.reportNumber}`, message: report.description.slice(0, 180), link: `/sheq/cases/${report.id}`, email: critical && ['SHEQ_MANAGER', 'GENERAL_MANAGER', 'SUPER_ADMIN'].includes(u.role) }).catch(() => {})));
}

async function createOnce({ sourceType, sourceId, data, rules = DEFAULT_RULES }) {
  const existing = await prisma.serviceReport.findFirst({ where: { relatedIncidentType: sourceType, relatedIncidentId: sourceId } });
  if (existing) return { report: existing, created: false };
  const { slaAckBy, slaResolveBy } = slaTargets(data.severity || 'SERIOUS');
  const report = await prisma.serviceReport.create({ data: { ...data, reportNumber: await nextReportNumber(), status: 'SUBMITTED', urgency: data.severity === 'CRITICAL' ? 'CRITICAL' : 'HIGH', relatedIncidentType: sourceType, relatedIncidentId: sourceId, sheqLinked: true, sheqLinkedAt: new Date(), sheqLinkReason: `Automatic Fleet escalation: ${sourceType}`, slaAckBy, slaResolveBy } });
  await prisma.serviceReportStatusHistory.create({ data: { reportId: report.id, toStatus: 'SUBMITTED', reason: `Automatically escalated from ${sourceType}` } });
  await notifySheq(report, rules);
  return { report, created: true };
}

export async function autoEscalateEmergencyReport(emergency) {
  if (!emergency?.id || !emergency.companyId) return null;
  const rules = await getEscalationRules(emergency.companyId);
  if (!rules.autoEmergencyReports) return null;
  const category = String(emergency.category || 'OTHER').toUpperCase();
  const criticalCategories = new Set(['ACCIDENT', 'DANGEROUS_DRIVING', 'BREAKDOWN', 'UNSAFE_CONDITION', 'ENVIRONMENTAL']);
  const severity = criticalCategories.has(category) ? 'CRITICAL' : 'SERIOUS';
  const mechanical = category === 'BREAKDOWN';
  const [vehicle, trip] = emergency.vehicleId ? await Promise.all([
    prisma.vehicle.findUnique({ where: { id: emergency.vehicleId }, select: { registrationNumber: true, assignedDriverId: true } }).catch(() => null),
    prisma.trip.findFirst({
      where: { vehicleId: emergency.vehicleId, deletedAt: null, status: { in: ['ACCEPTED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'LOADING', 'LOADED', 'DEPARTED', 'IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'ARRIVED', 'OFFLOADING', 'RETURN_JOURNEY', 'SUSPENDED'] } },
      orderBy: { updatedAt: 'desc' }, select: { id: true, driverId: true, number: true, origin: true, destination: true },
    }).catch(() => null),
  ]) : [null, null];
  let driverLine = '';
  const driverId = trip?.driverId || vehicle?.assignedDriverId || null;
  if (driverId) {
    const driverProfile = await prisma.driverProfile.findUnique({ where: { id: driverId } }).catch(() => null);
    if (driverProfile) {
      const employee = driverProfile.employeeId
        ? await prisma.employee.findUnique({ where: { id: driverProfile.employeeId }, select: { firstName: true, middleName: true, lastName: true, employeeNo: true, personalPhone: true } }).catch(() => null)
        : null;
      const name = employee ? [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(' ') : driverProfile.externalName;
      driverLine = [
        name ? `Driver: ${name}` : null,
        employee?.employeeNo ? `Employee no: ${employee.employeeNo}` : null,
        employee?.personalPhone || driverProfile.externalPhone ? `Driver phone: ${employee?.personalPhone || driverProfile.externalPhone}` : null,
        driverProfile.licenceNumber ? `Licence: ${driverProfile.licenceNumber}` : null,
      ].filter(Boolean).join(' · ');
    }
  }
  const reporterLine = [
    emergency.reporterName ? `Reporter: ${emergency.reporterName}` : null,
    emergency.reporterPhone ? `Reporter phone: ${emergency.reporterPhone}` : null,
  ].filter(Boolean).join(' · ');
  const tripLine = trip ? `Trip ${trip.number || trip.id}: ${trip.origin || '—'} → ${trip.destination || '—'}` : '';
  const vehicleLine = vehicle?.registrationNumber ? `Vehicle ${vehicle.registrationNumber}` : '';
  const sheqDescription = [
    `Fleet emergency ${emergency.reference || ''}: ${emergency.description}`,
    [vehicleLine, tripLine, driverLine, reporterLine].filter(Boolean).join('\n'),
  ].filter(Boolean).join('\n\n');
  const gpsLat = emergency.gpsLat ?? null;
  const gpsLng = emergency.gpsLng ?? null;
  const result = await createOnce({
    sourceType: 'EMERGENCY_REPORT', sourceId: emergency.id, rules,
    data: {
      companyId: emergency.companyId, serviceArea: category === 'ENVIRONMENTAL' ? 'ENVIRONMENT' : 'SAFETY',
      responsibleArea: category === 'ENVIRONMENTAL' ? 'ENVIRONMENT' : 'SAFETY',
      categoryCode: `FLEET_EMERGENCY_${category}`, categoryLabel: `Fleet emergency: ${category.replaceAll('_', ' ').toLowerCase()}`,
      severity, description: sheqDescription.slice(0, 4000),
      relatedVehicleId: emergency.vehicleId || null, relatedDriverId: trip?.driverId || vehicle?.assignedDriverId || null, relatedTripId: trip?.id || null,
      gpsLat, gpsLng,
      location: gpsLat != null && gpsLng != null ? `${Number(gpsLat)}, ${Number(gpsLng)}` : null,
      vehicleInvolved: !!emergency.vehicleId, workshopPending: mechanical, createdById: null, reporterId: null,
      isAnonymous: !emergency.reporterName, eventAt: emergency.createdAt || new Date(),
      witnessDetails: reporterLine || null,
    },
  });
  if (result?.created && result?.report) {
    const photoList = Array.isArray(emergency.photoKeys) ? emergency.photoKeys : (emergency.photoKeys ? [emergency.photoKeys] : []);
    await Promise.all(photoList.filter(Boolean).slice(0, 6).map((url, index) => prisma.serviceReportAttachment.create({
      data: {
        reportId: result.report.id,
        fileKey: String(url),
        fileName: `QR evidence ${index + 1}`,
        kind: /^https?:\/\/.+\.(mp4|webm|mov)/i.test(String(url)) ? 'VIDEO' : 'IMAGE',
      },
    }).catch(() => null)));
  }
  if (mechanical && result?.report) await prisma.workshopLink.upsert({ where: { reportId: result.report.id }, update: {}, create: { companyId: emergency.companyId, reportId: result.report.id, vehicleId: emergency.vehicleId || null, status: 'PENDING', createdById: null } }).catch(() => {});
  return result;
}

export async function autoEscalateRoadPatrol(inspection) {
  if (!inspection?.id || !inspection.companyId || !inspection.escalated) return null;
  const rules = await getEscalationRules(inspection.companyId);
  if (!rules.autoRoadPatrol) return null;
  const mechanical = inspection.roadworthy === false || !!inspection.visibleDamage;
  const severity = inspection.outcome === 'HELD' || inspection.roadworthy === false ? 'CRITICAL' : 'SERIOUS';
  const result = await createOnce({
    sourceType: 'ROAD_PATROL_INSPECTION', sourceId: inspection.id,
    rules,
    data: {
      companyId: inspection.companyId, serviceArea: 'SAFETY', responsibleArea: 'SAFETY', categoryCode: 'ROAD_PATROL_CRITICAL', categoryLabel: 'Critical road patrol finding',
      severity, description: `Road Patrol ${inspection.outcome} at ${inspection.checkpoint || 'checkpoint'}: ${inspection.observedViolation || inspection.observations || 'Safety-critical finding requires SHEQ review.'}`,
      location: inspection.checkpoint || null, relatedVehicleId: inspection.vehicleId || null, relatedDriverId: inspection.driverId || null, relatedTripId: inspection.tripId || null,
      gpsLat: inspection.gpsLat ?? null, gpsLng: inspection.gpsLng ?? null, vehicleInvolved: !!inspection.vehicleId, workshopPending: mechanical,
      createdById: inspection.officerId || null, reporterId: inspection.officerId || null, eventAt: inspection.createdAt || new Date(),
    },
  });
  if (mechanical && result?.report) await prisma.workshopLink.upsert({ where: { reportId: result.report.id }, update: {}, create: { companyId: inspection.companyId, reportId: result.report.id, vehicleId: inspection.vehicleId || null, status: 'PENDING', createdById: inspection.officerId || null } }).catch(() => {});
  return result;
}

export async function autoEscalateTripCompliance(compliance) {
  if (!compliance?.id || !compliance.companyId) return null;
  const rules = await getEscalationRules(compliance.companyId);
  if (!rules.autoHighRiskTrip) return null;
  const violations = await prisma.tripViolation.findMany({ where: { complianceId: compliance.id, status: { not: 'DISMISSED' } }, select: { type: true } }).catch(() => []);
  const noGo = violations.some((v) => v.type === 'NO_GO_ZONE');
  const should = Number(compliance.safetyScore ?? 100) < Number(rules.safetyScoreThreshold) || Number(compliance.totalViolations || 0) >= Number(rules.violationCountThreshold) || (rules.noGoZoneAlwaysEscalate && noGo);
  if (!should) return null;
  const trip = await prisma.trip.findUnique({ where: { id: compliance.tripId }, select: { id: true, number: true, vehicleId: true, driverId: true, origin: true, destination: true } }).catch(() => null);
  if (!trip) return null;
  const severity = Number(compliance.safetyScore ?? 100) < 40 || noGo ? 'CRITICAL' : 'SERIOUS';
  return createOnce({
    sourceType: 'TRIP_COMPLIANCE', sourceId: compliance.id,
    rules,
    data: {
      companyId: compliance.companyId, serviceArea: 'SAFETY', responsibleArea: 'SAFETY', categoryCode: 'TRIP_HIGH_RISK', categoryLabel: 'High-risk trip safety alert', severity,
      description: `Trip ${trip.number} requires SHEQ review. Safety score ${compliance.safetyScore ?? 'n/a'}/100 with ${compliance.totalViolations || 0} active violation(s)${noGo ? ', including a no-go-zone event' : ''}.`,
      relatedVehicleId: trip.vehicleId || null, relatedDriverId: trip.driverId || null, relatedTripId: trip.id, vehicleInvolved: !!trip.vehicleId,
      createdById: null, reporterId: null, eventAt: new Date(),
    },
  });
}

export async function saveEscalationRules(companyId, body) {
  const data = {
    autoRoadPatrol: body.autoRoadPatrol !== false, autoEmergencyReports: body.autoEmergencyReports !== false, autoHighRiskTrip: body.autoHighRiskTrip !== false,
    safetyScoreThreshold: Math.max(0, Math.min(100, Number(body.safetyScoreThreshold ?? 60))),
    violationCountThreshold: Math.max(1, Number(body.violationCountThreshold ?? 5)),
    noGoZoneAlwaysEscalate: body.noGoZoneAlwaysEscalate !== false, notifyManagementCritical: body.notifyManagementCritical !== false,
    isActive: body.isActive !== false,
  };
  if (companyId) return prisma.sheqFleetEscalationRule.upsert({ where: { companyId }, update: data, create: { companyId, ...data } });
  const existing = await prisma.sheqFleetEscalationRule.findFirst({ where: { companyId: null } });
  return existing ? prisma.sheqFleetEscalationRule.update({ where: { id: existing.id }, data }) : prisma.sheqFleetEscalationRule.create({ data: { companyId: null, ...data } });
}

export default { getEscalationRules, autoEscalateEmergencyReport, autoEscalateRoadPatrol, autoEscalateTripCompliance, saveEscalationRules };
