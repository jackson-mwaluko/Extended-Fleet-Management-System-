import PDFDocument from 'pdfkit';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { fleetScopeWhere, canAccessFleetCompany, fleetPermissionsForUser } from '../../utils/fleetAccess.js';
import { resolveDriverProfileId } from '../../services/fleet/dailyUpdate.service.js';
import { loadBrand, fetchLogo } from '../../utils/companyBrand.js';
import { buildWordReport } from '../../utils/wordReport.js';
import { drawPdfLetterhead, stampPdfFooters } from '../../utils/pdfLetterhead.js';
import svc from '../../services/fleet/tripCompliance.service.js';
import rulesSvc from '../../services/fleet/safetyRules.service.js';

const pretty = (s) => (s ? String(s).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : '—');
const fmtDate = (d) => (d ? new Date(d).toLocaleString() : '—');

const meta = (req) => ({ ip: (req.headers['x-forwarded-for'] || req.ip || '').toString().split(',')[0].trim() || null, device: req.get('user-agent') || null });

async function canFleetFor(req, companyId) {
  const perms = new Set(await fleetPermissionsForUser(req.user, companyId));
  return (p) => req.user.role === 'SUPER_ADMIN' || perms.has(p);
}

// Hydrate compliance rows with trip + entity labels for the list view.
async function decorate(list) {
  const tripIds = list.map((c) => c.tripId);
  const trips = tripIds.length ? await prisma.trip.findMany({ where: { id: { in: tripIds } } }) : [];
  const tripMap = new Map(trips.map((t) => [t.id, t]));
  const vehIds = [...new Set(trips.map((t) => t.vehicleId).filter(Boolean))];
  const trlIds = [...new Set(trips.map((t) => t.trailerId).filter(Boolean))];
  const drvIds = [...new Set(trips.map((t) => t.driverId).filter(Boolean))];
  const coIds = [...new Set(trips.map((t) => t.coordinatorId).filter(Boolean))];
  const [vehicles, trailers, drivers, coords] = await Promise.all([
    vehIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehIds } }, select: { id: true, registrationNumber: true } }) : [],
    trlIds.length ? prisma.trailer.findMany({ where: { id: { in: trlIds } }, select: { id: true, registrationNumber: true } }) : [],
    drvIds.length ? prisma.driverProfile.findMany({ where: { id: { in: drvIds } }, select: { id: true, externalName: true, employeeId: true } }) : [],
    coIds.length ? prisma.employee.findMany({ where: { id: { in: coIds } }, select: { id: true, firstName: true, lastName: true } }) : [],
  ]);
  const empIds = drivers.map((d) => d.employeeId).filter(Boolean);
  const emps = empIds.length ? await prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, firstName: true, lastName: true } }) : [];
  const empMap = new Map(emps.map((e) => [e.id, e]));
  const vMap = new Map(vehicles.map((v) => [v.id, v]));
  const tMap = new Map(trailers.map((t) => [t.id, t]));
  const cMap = new Map(coords.map((c) => [c.id, `${c.firstName} ${c.lastName}`]));
  const dMap = new Map(drivers.map((d) => [d.id, d.employeeId && empMap.get(d.employeeId) ? `${empMap.get(d.employeeId).firstName} ${empMap.get(d.employeeId).lastName}` : d.externalName]));
  return list.map((c) => {
    const t = tripMap.get(c.tripId);
    return {
      ...c,
      trip: t ? { number: t.number, origin: t.origin, destination: t.destination, actualDeparture: t.actualDeparture, actualArrival: t.actualArrival, routeId: t.routeId } : null,
      vehicleReg: t?.vehicleId ? vMap.get(t.vehicleId)?.registrationNumber : null,
      trailerReg: t?.trailerId ? tMap.get(t.trailerId)?.registrationNumber : null,
      driverName: t?.driverId ? dMap.get(t.driverId) : null,
      coordinatorName: t?.coordinatorId ? cMap.get(t.coordinatorId) : null,
    };
  });
}

// GET /fleet/closeout — list closeout records with filters.
export const listCloseouts = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const where = { ...scope };
  const q = req.query;
  if (q.status) where.status = q.status;
  if (q.reviewStatus) where.reviewStatus = q.reviewStatus;
  if (q.violationType) where.violations = { some: { type: q.violationType } };
  const tripWhere = {};
  if (q.vehicleId) tripWhere.vehicleId = q.vehicleId;
  if (q.driverId) tripWhere.driverId = q.driverId;
  if (q.coordinatorId) tripWhere.coordinatorId = q.coordinatorId;
  if (q.routeId) tripWhere.routeId = q.routeId;
  if (q.from || q.to) tripWhere.actualDeparture = { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) };
  if (req.user.role === 'DRIVER') {
    const driverId = await resolveDriverProfileId(req.user.id).catch(() => null);
    tripWhere.driverId = driverId || '__none__';
  }
  if (Object.keys(tripWhere).length) {
    const trips = await prisma.trip.findMany({ where: tripWhere, select: { id: true } });
    where.tripId = { in: trips.map((t) => t.id).concat('__none__') };
  }
  const rows = await prisma.tripCompliance.findMany({ where, orderBy: { updatedAt: 'desc' }, take: 300 });
  res.json({ success: true, data: await decorate(rows) });
});

// GET /fleet/closeout/dashboard — KPI cards + chart aggregates.
export const closeoutDashboard = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const [all, byStatus, violations, vioByDriver, vioByVehicle] = await Promise.all([
    prisma.tripCompliance.findMany({ where: scope, select: { id: true, status: true, safetyScore: true, totalViolations: true } }),
    prisma.tripCompliance.groupBy({ by: ['status'], where: scope, _count: { _all: true } }).catch(() => []),
    prisma.tripViolation.groupBy({ by: ['type'], where: scope, _count: { _all: true } }).catch(() => []),
    prisma.tripViolation.groupBy({ by: ['driverId'], where: { ...scope, driverId: { not: null } }, _count: { _all: true } }).catch(() => []),
    prisma.tripViolation.groupBy({ by: ['vehicleId'], where: { ...scope, vehicleId: { not: null } }, _count: { _all: true } }).catch(() => []),
  ]);
  // Resolve driver / vehicle labels for the top offenders.
  const drvIds = vioByDriver.map((v) => v.driverId).filter(Boolean);
  const vehIds = vioByVehicle.map((v) => v.vehicleId).filter(Boolean);
  const [drivers, vehicles] = await Promise.all([
    drvIds.length ? prisma.driverProfile.findMany({ where: { id: { in: drvIds } }, select: { id: true, externalName: true, employeeId: true } }) : [],
    vehIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehIds } }, select: { id: true, registrationNumber: true } }) : [],
  ]);
  const empIds = drivers.map((d) => d.employeeId).filter(Boolean);
  const emps = empIds.length ? await prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, firstName: true, lastName: true } }) : [];
  const empMap = new Map(emps.map((e) => [e.id, `${e.firstName} ${e.lastName}`]));
  const dMap = new Map(drivers.map((d) => [d.id, d.employeeId ? empMap.get(d.employeeId) : d.externalName]));
  const vMap = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));

  res.json({ success: true, data: {
    kpis: {
      awaitingReview: all.filter((c) => c.status !== 'CLOSED').length,
      highRisk: all.filter((c) => (c.safetyScore ?? 100) < 60).length,
      closed: all.filter((c) => c.status === 'CLOSED').length,
      totalViolations: violations.reduce((a, v) => a + v._count._all, 0),
    },
    byStatus: byStatus.map((s) => ({ status: s.status, count: s._count._all })),
    violationsByType: violations.map((v) => ({ type: v.type, count: v._count._all })),
    violationsByDriver: vioByDriver.map((v) => ({ name: dMap.get(v.driverId) || 'Unknown', count: v._count._all })).sort((a, b) => b.count - a.count).slice(0, 8),
    violationsByVehicle: vioByVehicle.map((v) => ({ name: vMap.get(v.vehicleId) || 'Unknown', count: v._count._all })).sort((a, b) => b.count - a.count).slice(0, 8),
  } });
});

// GET /fleet/closeout/:id — full detail for the tabbed page.
export const getCloseout = asyncHandler(async (req, res) => {
  const compliance = await prisma.tripCompliance.findUnique({ where: { id: req.params.id }, include: { violations: { orderBy: { recordedAt: 'asc' } }, signOffs: { orderBy: { createdAt: 'asc' } } } });
  if (!compliance) throw ApiError.notFound('Compliance record not found');
  if (!(await canAccessFleetCompany(req.user, compliance.companyId))) throw ApiError.forbidden('No fleet access to this company');

  const trip = await prisma.trip.findUnique({ where: { id: compliance.tripId } });
  const [vehicle, trailer, driverProfile, route, client, roadPatrol, logbook, offloading, workshopJobs, audit] = await Promise.all([
    trip?.vehicleId ? prisma.vehicle.findUnique({ where: { id: trip.vehicleId } }) : null,
    trip?.trailerId ? prisma.trailer.findUnique({ where: { id: trip.trailerId } }) : null,
    trip?.driverId ? prisma.driverProfile.findUnique({ where: { id: trip.driverId } }) : null,
    trip?.routeId ? prisma.route.findUnique({ where: { id: trip.routeId } }) : null,
    trip?.clientId ? prisma.client.findUnique({ where: { id: trip.clientId } }) : null,
    prisma.roadPatrolInspection.findMany({ where: { tripId: compliance.tripId }, orderBy: { createdAt: 'desc' } }).catch(() => []),
    prisma.vehicleLogbookEntry.findMany({ where: { tripId: compliance.tripId }, orderBy: { entryDate: 'desc' } }).catch(() => []),
    prisma.offloadingRecord.findFirst({ where: { tripId: compliance.tripId }, orderBy: { createdAt: 'desc' } }).catch(() => null),
    trip?.vehicleId ? prisma.workshopJob.findMany({ where: { vehicleId: trip.vehicleId }, orderBy: { createdAt: 'desc' }, take: 10 }).catch(() => []) : [],
    prisma.activityLog.findMany({ where: { entity: 'TripCompliance', entityId: req.params.id }, orderBy: { createdAt: 'desc' }, take: 50 }).catch(() => []),
  ]);
  let coordinator = null;
  if (trip?.coordinatorId) coordinator = await prisma.employee.findUnique({ where: { id: trip.coordinatorId }, select: { id: true, firstName: true, lastName: true, personalPhone: true } }).catch(() => null);
  let driver = driverProfile;
  if (driverProfile?.employeeId) {
    const e = await prisma.employee.findUnique({ where: { id: driverProfile.employeeId }, select: { firstName: true, lastName: true, personalPhone: true } }).catch(() => null);
    driver = { ...driverProfile, displayName: e ? `${e.firstName} ${e.lastName}` : driverProfile.externalName, phone: e?.personalPhone };
  }
  const canFleet = await canFleetFor(req, compliance.companyId);
  res.json({ success: true, data: {
    ...compliance, trip, vehicle, trailer, driver, coordinator, route, client, offloading,
    roadPatrol, logbook, workshopJobs, audit,
    permissions: {
      tracking: canFleet('fleet.tracking.verify'), review: canFleet('fleet.compliance.review'),
      close: canFleet('fleet.compliance.close'), reopen: canFleet('fleet.compliance.reopen'), isDriver: req.user.role === 'DRIVER',
    },
  } });
});

// POST /fleet/trips/:id/closeout — open/refresh a closeout for a trip.
export const openCloseout = asyncHandler(async (req, res) => {
  const trip = await prisma.trip.findUnique({ where: { id: req.params.id }, select: { companyId: true } });
  if (!trip) throw ApiError.notFound('Trip not found');
  if (!(await canAccessFleetCompany(req.user, trip.companyId))) throw ApiError.forbidden('No fleet access to this company');
  const compliance = await svc.ensureCompliance(req.params.id);
  res.status(201).json({ success: true, data: compliance });
});

// POST /fleet/closeout/:id/signoff
export const signOff = asyncHandler(async (req, res) => {
  const compliance = await prisma.tripCompliance.findUnique({ where: { id: req.params.id }, select: { companyId: true } });
  if (!compliance) throw ApiError.notFound('Compliance record not found');
  if (!(await canAccessFleetCompany(req.user, compliance.companyId))) throw ApiError.forbidden('No fleet access to this company');
  const canFleet = await canFleetFor(req, compliance.companyId);
  const m = meta(req);
  const updated = await svc.signOff(req.params.id, req.user, { decision: req.body.decision, comment: req.body.comment, ip: m.ip, device: m.device }, { canFleet });
  res.json({ success: true, data: updated });
});

// POST /fleet/closeout/:id/reopen
export const reopenCloseout = asyncHandler(async (req, res) => {
  const compliance = await prisma.tripCompliance.findUnique({ where: { id: req.params.id }, select: { companyId: true } });
  if (!compliance) throw ApiError.notFound('Compliance record not found');
  if (!(await canAccessFleetCompany(req.user, compliance.companyId))) throw ApiError.forbidden('No fleet access to this company');
  const canFleet = await canFleetFor(req, compliance.companyId);
  const updated = await svc.reopen(req.params.id, req.user, req.body.reason, { canFleet });
  res.json({ success: true, data: updated });
});

// POST /fleet/closeout/:id/violations — Tracking Officer records a violation.
export const addViolation = asyncHandler(async (req, res) => {
  const compliance = await prisma.tripCompliance.findUnique({ where: { id: req.params.id } });
  if (!compliance) throw ApiError.notFound('Compliance record not found');
  if (!(await canAccessFleetCompany(req.user, compliance.companyId))) throw ApiError.forbidden('No fleet access to this company');
  if (compliance.status === 'CLOSED') throw ApiError.badRequest('Cannot add violations to a closed record');
  const trip = await prisma.trip.findUnique({ where: { id: compliance.tripId }, select: { vehicleId: true, driverId: true } });
  const b = req.body;
  // Lock the close-out record and re-check CLOSED, so a violation cannot slip
  // in while the record is being closed.
  const v = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "TripCompliance" WHERE id = ${compliance.id} FOR UPDATE`;
    const current = await tx.tripCompliance.findUnique({ where: { id: compliance.id }, select: { status: true } });
    if (current?.status === 'CLOSED') throw ApiError.badRequest('Cannot add violations to a closed record');
    return tx.tripViolation.create({ data: {
      companyId: compliance.companyId, complianceId: compliance.id, tripId: compliance.tripId, vehicleId: trip?.vehicleId || null, driverId: trip?.driverId || null,
      type: b.type || 'OTHER', recordedAt: b.recordedAt ? new Date(b.recordedAt) : new Date(), gpsLat: b.gpsLat ?? null, gpsLng: b.gpsLng ?? null,
      location: b.location || null, recordedValue: b.recordedValue ?? null, allowedLimit: b.allowedLimit ?? null, durationMinutes: b.durationMinutes ?? null,
      trackingReference: b.trackingReference || null, trackingOfficerComment: b.trackingOfficerComment || null,
      source: 'TRACKING_OFFICER', status: 'VERIFIED', verifiedById: req.user.id,
    } });
  });
  await svc.recompute(compliance.id);
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'TripCompliance', entityId: compliance.id, metadata: { violation: v.type }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: v });
});

// PATCH /fleet/closeout/violations/:id — role-scoped annotation/verification.
export const updateViolation = asyncHandler(async (req, res) => {
  const v = await prisma.tripViolation.findUnique({ where: { id: req.params.id } });
  if (!v) throw ApiError.notFound('Violation not found');
  if (!(await canAccessFleetCompany(req.user, v.companyId))) throw ApiError.forbidden('No fleet access to this company');
  const compliance = await prisma.tripCompliance.findUnique({ where: { id: v.complianceId }, select: { status: true } });
  if (compliance?.status === 'CLOSED') throw ApiError.badRequest('Record is closed');
  const canFleet = await canFleetFor(req, v.companyId);
  const b = req.body; const data = {};

  if (req.user.role === 'DRIVER') {
    if (b.driverExplanation != null) data.driverExplanation = String(b.driverExplanation).slice(0, 2000);
  } else {
    if (canFleet('fleet.tracking.verify')) {
      if (b.trackingOfficerComment != null) data.trackingOfficerComment = b.trackingOfficerComment;
      if (b.status && ['VERIFIED', 'DISMISSED', 'OPEN'].includes(b.status)) { data.status = b.status; data.verifiedById = req.user.id; }
      if (b.recordedValue != null && b.trackingOfficerComment) data.recordedValue = b.recordedValue;
    }
    if (canFleet('fleet.compliance.review') || canFleet('fleet.compliance.close')) {
      if (b.tcComment != null) data.tcComment = b.tcComment;
      if (b.sheqAction != null) data.sheqAction = b.sheqAction;
      if (b.status && ['ACTIONED', 'EXPLAINED', 'DISMISSED', 'CLOSED', 'VERIFIED'].includes(b.status)) data.status = b.status;
    }
  }
  if (!Object.keys(data).length) throw ApiError.forbidden('You have no editable fields on this violation');
  const updated = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "TripCompliance" WHERE id = ${v.complianceId} FOR UPDATE`;
    const current = await tx.tripCompliance.findUnique({ where: { id: v.complianceId }, select: { status: true } });
    if (current?.status === 'CLOSED') throw ApiError.badRequest('Record is closed');
    return tx.tripViolation.update({ where: { id: v.id }, data });
  });
  await svc.recompute(v.complianceId);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'TripCompliance', entityId: v.complianceId, metadata: { violation: v.id, fields: Object.keys(data) }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// ── Safety rules ─────────────────────────────────────────────────────────────
export const getRules = asyncHandler(async (req, res) => {
  const [rows, effective] = await Promise.all([rulesSvc.listRules(), rulesSvc.getEffectiveRules(req.query.companyId || req.actingCompanyId)]);
  res.json({ success: true, data: { rules: rows, effective, defaults: rulesSvc.DEFAULT_RULES } });
});

export const saveRules = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || null;
  const row = await rulesSvc.upsertRule(companyId, req.body);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'FleetSafetyRule', entityId: row.id, metadata: { companyId: companyId || 'GLOBAL' }, ipAddress: req.ip });
  res.json({ success: true, data: row });
});

// Shared dataset for the detailed PDF and Word Trip Safety reports.
async function loadTripSafetyReport(req) {
  const compliance = await prisma.tripCompliance.findUnique({
    where: { id: req.params.id },
    include: {
      violations: { orderBy: { recordedAt: 'asc' } },
      signOffs: { orderBy: { createdAt: 'asc' } },
    },
  });
  if (!compliance) throw ApiError.notFound('Compliance record not found');
  if (!(await canAccessFleetCompany(req.user, compliance.companyId))) throw ApiError.forbidden('No fleet access to this company');

  const trip = await prisma.trip.findUnique({ where: { id: compliance.tripId } });
  const [vehicle, trailer, driverProfile, coordinator, client, loadedBrand] = await Promise.all([
    trip?.vehicleId ? prisma.vehicle.findUnique({ where: { id: trip.vehicleId } }) : null,
    trip?.trailerId ? prisma.trailer.findUnique({ where: { id: trip.trailerId } }) : null,
    trip?.driverId ? prisma.driverProfile.findUnique({ where: { id: trip.driverId } }) : null,
    trip?.coordinatorId ? prisma.employee.findUnique({ where: { id: trip.coordinatorId }, select: { id: true, firstName: true, middleName: true, lastName: true } }) : null,
    trip?.clientId ? prisma.client.findUnique({ where: { id: trip.clientId }, select: { id: true, name: true } }) : null,
    loadBrand(compliance.companyId),
  ]);

  let driverName = driverProfile?.externalName || '—';
  if (driverProfile?.employeeId) {
    const employee = await prisma.employee.findUnique({
      where: { id: driverProfile.employeeId },
      select: { firstName: true, middleName: true, lastName: true },
    }).catch(() => null);
    if (employee) driverName = [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(' ');
  }

  const signoffEmployeeIds = compliance.signOffs.map((item) => item.employeeId).filter(Boolean);
  const signoffEmployees = signoffEmployeeIds.length ? await prisma.employee.findMany({
    where: { id: { in: signoffEmployeeIds } },
    select: { id: true, firstName: true, middleName: true, lastName: true },
  }) : [];
  const signoffNames = new Map(signoffEmployees.map((employee) => [
    employee.id,
    [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(' '),
  ]));

  const logo = await fetchLogo(loadedBrand.company?.logoUrl);
  return {
    compliance, trip, vehicle, trailer, coordinator, client, driverName, signoffNames,
    reportContext: { ...loadedBrand, logo },
    preparedBy: [req.user?.firstName, req.user?.lastName].filter(Boolean).join(' ') || req.user?.username || 'System user',
  };
}

const scoreLabel = (score) => (score >= 80 ? 'Compliant' : score >= 60 ? 'Warning' : 'Critical');
const scoreColour = (score) => (score >= 80 ? '#16A34A' : score >= 60 ? '#D97706' : '#DC2626');

function signoffDetail(signoff, names) {
  if (!signoff) return 'Pending';
  const signer = names.get(signoff.employeeId) || signoff.role || 'System user';
  return [
    pretty(signoff.decision),
    signer,
    signoff.role ? `Role: ${pretty(signoff.role)}` : null,
    fmtDate(signoff.createdAt),
    signoff.comment || null,
  ].filter(Boolean).join(' · ');
}

// GET /fleet/closeout/:id/report.pdf — branded Trip Safety & Driver Performance
// report, resembling the SSN paper card but with digital data + signatures.
export const tripSafetyReport = asyncHandler(async (req, res) => {
  const data = await loadTripSafetyReport(req);
  const {
    compliance, trip, vehicle, trailer, coordinator, client, driverName, signoffNames,
    reportContext, preparedBy,
  } = data;

  const title = 'Trip Safety & Driver Performance Report';
  const reportPeriod = `${trip?.actualDeparture ? new Date(trip.actualDeparture).toLocaleDateString('en-GB') : 'Trip start'} – ${trip?.actualArrival ? new Date(trip.actualArrival).toLocaleDateString('en-GB') : 'Trip closeout'}`;
  const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="trip-safety-${trip?.number || 'report'}.pdf"`);
  doc.pipe(res);

  const M = 42;
  const CW = doc.page.width - M * 2;
  const primary = `#${reportContext.brand.primary}`;
  const muted = '#64748B';
  const ink = '#0F172A';
  const pageBottom = () => doc.page.height - 72;
  let y = drawPdfLetterhead(doc, reportContext, { title, reportPeriod, preparedBy }).bodyY + 6;

  const addPage = (sectionTitle = null) => {
    doc.addPage();
    y = drawPdfLetterhead(doc, reportContext, { title: `${title} — continued`, generatedAt: false }).bodyY + 6;
    if (sectionTitle) {
      doc.fillColor(primary).font('Helvetica-Bold').fontSize(12).text(sectionTitle, M, y);
      y += 20;
    }
  };
  const ensure = (height, sectionTitle = null) => { if (y + height > pageBottom()) addPage(sectionTitle); };
  const field = (label, value, x, yy, width) => {
    doc.fillColor(muted).font('Helvetica-Bold').fontSize(6.8).text(String(label).toUpperCase(), x, yy, { width });
    doc.fillColor(ink).font('Helvetica').fontSize(8.8).text(String(value ?? '—'), x, yy + 9, { width, height: 23, ellipsis: true });
  };

  // Digital equivalent of the original paper-card overview.
  const score = compliance.safetyScore ?? 0;
  doc.roundedRect(M, y, CW, 82, 8).fillAndStroke('#F8FAFC', '#E2E8F0');
  const badgeX = M + CW - 108;
  doc.roundedRect(badgeX, y + 8, 96, 66, 8).fill(scoreColour(score));
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(28).text(String(score), badgeX, y + 15, { width: 96, align: 'center' });
  doc.font('Helvetica').fontSize(7).text(`${scoreLabel(score).toUpperCase()} · /100`, badgeX, y + 49, { width: 96, align: 'center' });

  const overview = [
    ['Trip number', trip?.number], ['Truck', vehicle?.registrationNumber], ['Trailer', trailer?.registrationNumber],
    ['Driver', driverName], ['Transport Coordinator', coordinator ? [coordinator.firstName, coordinator.middleName, coordinator.lastName].filter(Boolean).join(' ') : '—'], ['Client', client?.name],
  ];
  const colWidth = (CW - 128) / 3;
  overview.forEach(([label, value], index) => {
    const col = index % 3; const row = Math.floor(index / 3);
    field(label, value, M + 12 + col * colWidth, y + 10 + row * 34, colWidth - 10);
  });
  y += 94;

  ensure(118);
  doc.fillColor(primary).font('Helvetica-Bold').fontSize(12).text('Trip and Compliance Overview', M, y); y += 19;
  const overview2 = [
    ['Origin', trip?.origin], ['Destination', trip?.destination], ['Cargo', trip?.cargoDescription || trip?.cargoCategory],
    ['Start date/time', fmtDate(trip?.actualDeparture)], ['End date/time', fmtDate(trip?.actualArrival)], ['POD status', pretty(compliance.podStatus)],
    ['Start odometer', compliance.startOdometer], ['End odometer', compliance.endOdometer], ['Distance', compliance.distanceKm != null ? `${Number(compliance.distanceKm).toLocaleString()} km` : '—'],
    ['Maximum speed', compliance.maxSpeedKph != null ? `${Number(compliance.maxSpeedKph).toFixed(1)} km/h` : '—'], ['Total violations', compliance.totalViolations], ['Closeout status', pretty(compliance.status)],
  ];
  overview2.forEach(([label, value], index) => {
    const col = index % 3; const row = Math.floor(index / 3);
    field(label, value, M + col * (CW / 3), y + row * 34, CW / 3 - 8);
  });
  y += Math.ceil(overview2.length / 3) * 34 + 10;

  ensure(58, 'Safety Score Calculation');
  doc.fillColor(primary).font('Helvetica-Bold').fontSize(12).text('Safety Score Calculation', M, y); y += 18;
  const breakdown = compliance.scoreBreakdown || {};
  const lines = Array.isArray(breakdown.lines) ? breakdown.lines : [];
  doc.fillColor(ink).font('Helvetica').fontSize(8.5).text(`Base score: ${breakdown.base ?? 100}  ·  Rule source: ${pretty(breakdown.rulesSource || 'DEFAULT')}`, M, y, { width: CW });
  y += 14;
  if (!lines.length) {
    doc.fillColor('#16A34A').font('Helvetica-Bold').fontSize(8.5).text('No deductions — fully compliant.', M, y);
    y += 16;
  } else {
    lines.forEach((line) => {
      ensure(16, 'Safety Score Calculation');
      doc.fillColor(ink).font('Helvetica').fontSize(8.2)
        .text(`${pretty(line.type)}: ${line.count} × ${line.weight} = −${line.points} point(s)`, M, y, { width: CW });
      y += 14;
    });
  }

  ensure(52, 'Driving Behaviour Violations');
  doc.fillColor(primary).font('Helvetica-Bold').fontSize(12).text('Driving Behaviour Violations', M, y); y += 18;
  const widths = [105, 66, 62, 58, 103, 67];
  const headers = ['Violation type', 'Recorded', 'Allowed', 'Duration', 'Date / time', 'Status'];
  const drawViolationHeader = () => {
    let x = M;
    headers.forEach((header, index) => {
      doc.rect(x, y, widths[index], 22).fill(primary);
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(6.8).text(header, x + 4, y + 7, { width: widths[index] - 8, ellipsis: true });
      x += widths[index];
    });
    y += 22;
  };
  drawViolationHeader();
  if (!compliance.violations.length) {
    doc.rect(M, y, CW, 24).fillAndStroke('#F8FAFC', '#E2E8F0');
    doc.fillColor('#16A34A').font('Helvetica-Bold').fontSize(8).text('No violations — compliant driving.', M + 6, y + 8);
    y += 24;
  } else {
    compliance.violations.forEach((violation, index) => {
      if (y + 25 > pageBottom()) { addPage('Driving Behaviour Violations'); drawViolationHeader(); }
      const values = [
        pretty(violation.type), violation.recordedValue ?? '—', violation.allowedLimit ?? '—',
        violation.durationMinutes != null ? `${Number(violation.durationMinutes)} min` : '—',
        fmtDate(violation.recordedAt), pretty(violation.status),
      ];
      let x = M;
      values.forEach((value, col) => {
        doc.rect(x, y, widths[col], 25).fillAndStroke(index % 2 ? '#FFFFFF' : '#F8FAFC', '#E2E8F0');
        doc.fillColor(ink).font('Helvetica').fontSize(7).text(String(value), x + 4, y + 6, { width: widths[col] - 8, height: 16, ellipsis: true });
        x += widths[col];
      });
      y += 25;
      const comments = [
        violation.location ? `Location: ${violation.location}` : null,
        violation.trackingReference ? `Tracking ref: ${violation.trackingReference}` : null,
        violation.driverExplanation ? `Driver: ${violation.driverExplanation}` : null,
        violation.trackingOfficerComment ? `Tracking: ${violation.trackingOfficerComment}` : null,
        violation.tcComment ? `TC: ${violation.tcComment}` : null,
        violation.sheqAction ? `SHEQ: ${violation.sheqAction}` : null,
      ].filter(Boolean).join(' · ');
      if (comments) {
        const h = Math.max(17, doc.heightOfString(comments, { width: CW - 12, fontSize: 7 }) + 8);
        if (y + h > pageBottom()) addPage('Driving Behaviour Violations');
        doc.rect(M, y, CW, h).fillAndStroke('#FFFFFF', '#E2E8F0');
        doc.fillColor(muted).font('Helvetica-Oblique').fontSize(7).text(comments, M + 6, y + 4, { width: CW - 12 });
        y += h;
      }
    });
  }

  y += 12;
  ensure(110, 'Digital Sign-offs');
  doc.fillColor(primary).font('Helvetica-Bold').fontSize(12).text('Digital Sign-offs', M, y); y += 18;
  const stages = ['DRIVER', 'TRACKING', 'TC', 'SHEQ', 'MANAGEMENT'];
  stages.forEach((stage, index) => {
    ensure(27, 'Digital Sign-offs');
    const signoff = [...compliance.signOffs].reverse().find((item) => item.stage === stage);
    doc.rect(M, y, CW, 25).fillAndStroke(index % 2 ? '#FFFFFF' : '#F8FAFC', '#E2E8F0');
    doc.fillColor(ink).font('Helvetica-Bold').fontSize(7.5).text(pretty(stage), M + 6, y + 8, { width: 80 });
    doc.fillColor(signoff ? '#166534' : '#94A3B8').font(signoff ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.4)
      .text(signoffDetail(signoff, signoffNames), M + 92, y + 6, { width: CW - 98, height: 17, ellipsis: true });
    y += 25;
  });

  stampPdfFooters(doc, reportContext, { reportTitle: title });
  await logActivity({
    userId: req.user.id, action: 'EXPORT', entity: 'TripCompliance', entityId: compliance.id,
    metadata: { format: 'pdf' }, ipAddress: req.ip,
  }).catch(() => {});
  doc.end();
});

// GET /fleet/closeout/:id/report.docx — same digital card content in Word.
export const tripSafetyWordReport = asyncHandler(async (req, res) => {
  const data = await loadTripSafetyReport(req);
  const {
    compliance, trip, vehicle, trailer, coordinator, client, driverName, signoffNames,
    reportContext, preparedBy,
  } = data;
  const score = compliance.safetyScore ?? 0;
  const coordinatorName = coordinator ? [coordinator.firstName, coordinator.middleName, coordinator.lastName].filter(Boolean).join(' ') : '—';
  const scoreLines = Array.isArray(compliance.scoreBreakdown?.lines) ? compliance.scoreBreakdown.lines : [];
  const scoreCalculation = scoreLines.length
    ? scoreLines.map((line) => `${pretty(line.type)}: ${line.count} × ${line.weight} = −${line.points}`).join('; ')
    : 'No deductions — fully compliant.';
  const stages = ['DRIVER', 'TRACKING', 'TC', 'SHEQ', 'MANAGEMENT'];
  const approvalInfo = stages.map((stage) => ({
    label: pretty(stage),
    value: signoffDetail([...compliance.signOffs].reverse().find((item) => item.stage === stage), signoffNames),
  }));

  const buffer = await buildWordReport({
    companyId: compliance.companyId,
    title: 'Trip Safety & Driver Performance Report',
    reportPeriod: `${trip?.actualDeparture ? new Date(trip.actualDeparture).toLocaleDateString('en-GB') : 'Trip start'} – ${trip?.actualArrival ? new Date(trip.actualArrival).toLocaleDateString('en-GB') : 'Trip closeout'}`,
    preparedBy,
    emergencyContacts: reportContext.company?.telephone || null,
    summary: {
      'Trip number': trip?.number || '—',
      'Truck / trailer': [vehicle?.registrationNumber, trailer?.registrationNumber].filter(Boolean).join(' / ') || '—',
      'Driver': driverName,
      'Transport Coordinator': coordinatorName,
      'Client': client?.name || '—',
      'Route': [trip?.origin, trip?.destination].filter(Boolean).join(' → ') || '—',
      'Cargo': trip?.cargoDescription || trip?.cargoCategory || '—',
      'Trip dates': `${fmtDate(trip?.actualDeparture)} – ${fmtDate(trip?.actualArrival)}`,
      'Odometer / distance': `${compliance.startOdometer ?? '—'} → ${compliance.endOdometer ?? '—'} · ${compliance.distanceKm != null ? `${Number(compliance.distanceKm)} km` : '—'}`,
      'POD / closeout': `${pretty(compliance.podStatus)} · ${pretty(compliance.status)}`,
      'Maximum speed': compliance.maxSpeedKph != null ? `${Number(compliance.maxSpeedKph).toFixed(1)} km/h` : '—',
      'Safety score': `${score}/100 · ${scoreLabel(score)}`,
      'Score calculation': scoreCalculation,
    },
    columns: [
      { header: 'Violation Type', key: 'type' },
      { header: 'Recorded', key: 'recorded' },
      { header: 'Allowed', key: 'allowed' },
      { header: 'Duration', key: 'duration' },
      { header: 'Date / Time', key: 'when' },
      { header: 'Location / Reference', key: 'location' },
      { header: 'Driver / Review Comments', key: 'comments' },
      { header: 'Status', key: 'status' },
    ],
    rows: compliance.violations.map((violation) => ({
      type: pretty(violation.type),
      recorded: violation.recordedValue ?? '—',
      allowed: violation.allowedLimit ?? '—',
      duration: violation.durationMinutes != null ? `${Number(violation.durationMinutes)} min` : '—',
      when: fmtDate(violation.recordedAt),
      location: [violation.location, violation.trackingReference].filter(Boolean).join(' · ') || '—',
      comments: [
        violation.driverExplanation ? `Driver: ${violation.driverExplanation}` : null,
        violation.trackingOfficerComment ? `Tracking: ${violation.trackingOfficerComment}` : null,
        violation.tcComment ? `TC: ${violation.tcComment}` : null,
        violation.sheqAction ? `SHEQ: ${violation.sheqAction}` : null,
      ].filter(Boolean).join(' · ') || '—',
      status: pretty(violation.status),
    })),
    approvalInfo,
  });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  res.setHeader('Content-Disposition', `attachment; filename="trip-safety-${trip?.number || 'report'}.docx"`);
  await logActivity({
    userId: req.user.id, action: 'EXPORT', entity: 'TripCompliance', entityId: compliance.id,
    metadata: { format: 'docx' }, ipAddress: req.ip,
  }).catch(() => {});
  res.end(buffer);
});

export default {
  listCloseouts, closeoutDashboard, getCloseout, openCloseout, signOff, reopenCloseout,
  addViolation, updateViolation, getRules, saveRules, tripSafetyReport, tripSafetyWordReport,
};
