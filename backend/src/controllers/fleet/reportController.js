import PDFDocument from 'pdfkit';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { buildListWorkbook, buildSectionWorkbook, sendWorkbook } from '../../utils/exporter.js';
import { buildTruckProfile } from '../../services/fleet/truckProfileReport.service.js';
import { displayCurrencyFor } from '../../utils/displayCurrency.js';
import { buildWordReport } from '../../utils/wordReport.js';
import { loadBrand, fetchLogo } from '../../utils/companyBrand.js';
import { coordinatorCapacityRows } from '../../services/fleet/capacity.service.js';
import { buildMaintenanceHistory } from './maintenanceHistoryController.js';
import { resolveFleetCompanyId } from '../../utils/fleetCompany.js';
import { drawPdfLetterhead, stampPdfFooters } from '../../utils/pdfLetterhead.js';
import { coordinatorEmployeeForUser, activeTemporaryAssignmentsForCoordinator, activeOutgoingAssignmentsForCoordinator } from '../../services/fleet/responsibility.service.js';
import { tripMovementReport, TRIP_MOVEMENT_COLUMNS } from '../../services/fleet/tripMovementReport.service.js';
import { fleetRegisterSummary } from '../../services/fleet/fleetRegister.service.js';
import { driverPoolSummary } from '../../services/fleet/driverPoolDashboard.service.js';
import { listExchanges } from '../../services/fleet/driverExchange.service.js';
import { hasFleetPermission } from '../../utils/fleetAccess.js';

/*
 * Reports only for the people holding a special duty (and Super Admin, who holds
 * every permission). Anyone else, even with fleet.report.export, cannot pull them.
 */
export const DUTY_REPORTS = {
  'fleet-additions': 'fleet.register.view',
  'driver-pool': 'fleet.driver.pool.manage',
  'driver-exchanges': 'fleet.driver.pool.manage',
};
const stamp = (v) => (v ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const periodOf = (req, fallbackDays = 30) => {
  const from = req.query.dateFrom ? new Date(req.query.dateFrom) : null;
  const to = req.query.dateTo ? new Date(req.query.dateTo) : null;
  if (to && !Number.isNaN(to.getTime())) to.setHours(23, 59, 59, 999);
  return {
    from: from && !Number.isNaN(from.getTime()) ? from : new Date(Date.now() - fallbackDays * 864e5),
    to: to && !Number.isNaN(to.getTime()) ? to : null,
    label: req.query.dateFrom || req.query.dateTo ? reportPeriod(req) : `Last ${fallbackDays} days`,
  };
};

/** The three duty reports. `where` is the company scope. */
async function dutyReport(key, req, companyId) {
  const where = { companyId };
  const period = periodOf(req);
  if (key === 'fleet-additions') {
    const r = await fleetRegisterSummary(where, { from: period.from, to: period.to, take: 5000 });
    const rows = r.recent;
    return {
      title: 'Fleet Additions Report',
      reportPeriod: `Trucks and trailers added · ${period.label}`,
      columns: [
        { header: 'Type', key: 'type', width: 9 }, { header: 'Plate', key: 'plate', width: 13 }, { header: 'Make / model', key: 'description', width: 22 },
        { header: 'Chassis', key: 'chassis', width: 20 }, { header: 'Company', key: 'company', width: 18 }, { header: 'Added on', key: 'added', width: 17 },
        { header: 'Added by', key: 'addedBy', width: 18 }, { header: 'TC / hooked to', key: 'link', width: 18 }, { header: 'Driver', key: 'driver', width: 18 },
        { header: 'Status', key: 'status', width: 13 }, { header: 'Compliance documents', key: 'docs', width: 16 },
      ],
      rows: rows.map((x) => ({
        type: x.kind === 'TRUCK' ? 'Truck' : 'Trailer', plate: x.registrationNumber, description: x.description || '—', chassis: x.chassisNumber || '—',
        company: x.company || '—', added: stamp(x.createdAt), addedBy: x.addedBy || '—',
        link: x.kind === 'TRUCK' ? (x.coordinator || 'No TC') : (x.hookedTo ? `On ${x.hookedTo}` : 'Not hooked'),
        driver: x.kind === 'TRUCK' ? (x.driver?.name || 'No driver') : '—',
        status: `${pretty(x.status)}${x.isActive ? '' : ' (inactive)'}`, docs: x.complianceDocuments ? String(x.complianceDocuments) : 'Missing',
      })),
      summary: {
        'Trucks added': rows.filter((x) => x.kind === 'TRUCK').length,
        'Trailers added': rows.filter((x) => x.kind === 'TRAILER').length,
        'Still without compliance documents': rows.filter((x) => x.isActive && !x.complianceDocuments).length,
        'Trucks on the books': r.totals.trucks, 'Trailers on the books': r.totals.trailers,
        'Trucks without a TC': r.gaps.trucksNoTc,
      },
    };
  }
  if (key === 'driver-pool') {
    const r = await driverPoolSummary(where, { withAll: true });
    const inPeriod = r.all.filter((d) => new Date(d.createdAt) >= period.from && (!period.to || new Date(d.createdAt) <= period.to))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const driverCols = [
      { header: 'Driver', key: 'name', width: 22 }, { header: 'Phone', key: 'phone', width: 14 }, { header: 'Licence', key: 'licence', width: 16 },
      { header: 'Licence expiry', key: 'licenceExpiry', width: 13 }, { header: 'Truck / last truck', key: 'truck', width: 18 }, { header: 'TC', key: 'tc', width: 18 },
      { header: 'Login', key: 'login', width: 9 }, { header: 'In pool', key: 'pool', width: 8 }, { header: 'Added on', key: 'added', width: 17 }, { header: 'Added by', key: 'addedBy', width: 18 },
    ];
    const row = (d) => ({
      name: d.name, phone: d.phone || '—', licence: d.licenceNumber || '—', licenceExpiry: d.licenceExpiry ? date(d.licenceExpiry) : '—',
      truck: d.truck ? d.truck.registrationNumber : d.lastTruck?.registrationNumber ? `Last: ${d.lastTruck.registrationNumber}` : 'None',
      tc: d.coordinator || '—', login: d.hasLogin ? 'Yes' : 'No', pool: d.inPool ? 'Yes' : 'No', added: stamp(d.createdAt), addedBy: d.addedBy || '—',
    });
    return {
      title: 'Driver Pool Report',
      reportPeriod: `Drivers added · ${period.label}`,
      summary: {
        'Active drivers': r.totals.drivers, 'In the reserve pool': r.totals.inPool, 'Without a truck': r.totals.noTruck,
        'Without a login': r.totals.noLogin, 'Licences expired or ending in 30 days': r.totals.licenceExpiring,
        'Added in the period': inPeriod.length, 'Former drivers': r.totals.former,
      },
      sections: [
        { title: 'Drivers added in the period', columns: driverCols, rows: inPeriod.map(row) },
        { title: 'Reserve pool now', columns: driverCols, rows: r.pool.map(row) },
        { title: 'Drivers who cannot sign in yet', columns: driverCols, rows: r.all.filter((d) => !d.hasLogin).map(row) },
      ],
      columns: [], rows: [],
    };
  }
  // driver-exchanges
  const events = await listExchanges({ companyWhere: where, since: period.from });
  const rows = events.filter((e) => !period.to || new Date(e.at) <= period.to);
  return {
    title: 'Driver Exchange Report',
    reportPeriod: `Driver changes on trucks · ${period.label}`,
    columns: [
      { header: 'When', key: 'when', width: 17 }, { header: 'Truck', key: 'truck', width: 12 }, { header: 'What happened', key: 'what', width: 15 },
      { header: 'Driver on', key: 'on', width: 20 }, { header: 'Came from', key: 'from', width: 16 }, { header: 'Driver off', key: 'off', width: 20 },
      { header: 'Went to', key: 'went', width: 16 }, { header: 'Reason', key: 'reason', width: 28 }, { header: 'By', key: 'by', width: 16 },
    ],
    rows: rows.map((e) => ({
      when: stamp(e.at), truck: e.truck, what: { EXCHANGE: 'Driver changed', ASSIGNED: 'Driver put on', REMOVED: 'Driver taken off' }[e.type] || e.type,
      on: e.incoming?.name || '—', from: e.incoming?.from?.label || '—', off: e.outgoing?.name || '—', went: e.outgoing?.wentTo?.label || '—',
      reason: e.reason || '—', by: e.by || '—',
    })),
    summary: {
      'Changes': rows.length,
      'Drivers changed': rows.filter((e) => e.type === 'EXCHANGE').length,
      'Put on an empty truck': rows.filter((e) => e.type === 'ASSIGNED').length,
      'Taken off (no replacement)': rows.filter((e) => e.type === 'REMOVED').length,
      'Went to the reserve pool': rows.filter((e) => e.outgoing?.wentTo?.kind === 'POOL').length,
      'Terminated / inactive': rows.filter((e) => e.outgoing?.wentTo?.kind === 'FORMER').length,
    },
  };
}

const pretty = (v) => v == null ? '' : String(v).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const date = (v) => v ? new Date(v).toLocaleDateString('en-GB') : '—';
const money = (v, ccy = 'TZS') => `${ccy} ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const num = (v, digits = 2) => Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: digits });

function dateFilter(req, field = 'createdAt') {
  const from = req.query.dateFrom ? new Date(req.query.dateFrom) : null;
  const to = req.query.dateTo ? new Date(req.query.dateTo) : null;
  if (to && !Number.isNaN(to.getTime())) to.setHours(23, 59, 59, 999);
  if ((!from || Number.isNaN(from.getTime())) && (!to || Number.isNaN(to.getTime()))) return {};
  return { [field]: { ...(from && !Number.isNaN(from.getTime()) ? { gte: from } : {}), ...(to && !Number.isNaN(to.getTime()) ? { lte: to } : {}) } };
}

const reportPeriod = (req) => req.query.dateFrom || req.query.dateTo
  ? `${req.query.dateFrom ? date(req.query.dateFrom) : 'Beginning'} – ${req.query.dateTo ? date(req.query.dateTo) : 'Present'}`
  : 'All available records';

function withinDateRange(req, value) {
  if (!value) return false;
  const when = new Date(value);
  if (Number.isNaN(when.getTime())) return false;
  const from = req.query.dateFrom ? new Date(req.query.dateFrom) : null;
  const to = req.query.dateTo ? new Date(req.query.dateTo) : null;
  if (to && !Number.isNaN(to.getTime())) to.setHours(23, 59, 59, 999);
  if (from && !Number.isNaN(from.getTime()) && when < from) return false;
  if (to && !Number.isNaN(to.getTime()) && when > to) return false;
  return true;
}

async function driverNameMap(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const profiles = await prisma.driverProfile.findMany({ where: { id: { in: unique } }, select: { id: true, employeeId: true, externalName: true } });
  const employeeIds = profiles.map((p) => p.employeeId).filter(Boolean);
  const employees = employeeIds.length ? await prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, firstName: true, middleName: true, lastName: true } }) : [];
  const em = new Map(employees.map((e) => [e.id, [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' ')]));
  return new Map(profiles.map((p) => [p.id, p.externalName || em.get(p.employeeId) || 'Driver']));
}

async function context(req) {
  const companyId = await resolveFleetCompanyId(req, { vehicleId: req.query.vehicleId || null });
  const loaded = await loadBrand(companyId);
  return { companyId, ...loaded, logo: await fetchLogo(loaded.company?.logoUrl) };
}


async function tcReportScope(req, companyId) {
  if (String(req.user?.role || '').toUpperCase() !== 'TRANSPORT_COORDINATOR') return null;
  const employee = await coordinatorEmployeeForUser(req.user.id);
  if (!employee || employee.companyId !== companyId) throw ApiError.forbidden('Transport Coordinator employee record is not linked to this Fleet company');
  const [permanent, incoming, outgoing] = await Promise.all([
    prisma.vehicle.findMany({ where: { companyId, assignedCoordinatorId: employee.id, deletedAt: null, isActive: true }, select: { id: true } }),
    activeTemporaryAssignmentsForCoordinator({ companyId, coordinatorId: employee.id }),
    activeOutgoingAssignmentsForCoordinator({ companyId, coordinatorId: employee.id }),
  ]);
  const handedOut = new Set(outgoing.map((x) => x.vehicleId));
  const vehicleIds = [...new Set([
    ...permanent.map((x) => x.id).filter((id) => !handedOut.has(id)),
    ...incoming.map((x) => x.vehicleId),
  ])];
  return { employee, vehicleIds, vehicleIdSet: new Set(vehicleIds) };
}

function scopedVehicleWhere(tcScope, field = 'vehicleId') {
  return tcScope ? { [field]: { in: tcScope.vehicleIds } } : {};
}

async function reportData(req, companyId) {
  const key = String(req.roadPatrolOnly ? 'road-patrol-findings' : req.query.report || 'vehicle-register');
  // Duty reports: only for the holder of that duty.
  if (DUTY_REPORTS[key]) {
    if (!(await hasFleetPermission(req.user, DUTY_REPORTS[key], companyId))) throw ApiError.forbidden('This report is only for the people holding that special duty');
    return dutyReport(key, req, companyId);
  }
  // Every other report needs Fleet report access (a duty holder alone does not get them).
  if (!req.roadPatrolOnly && !(await hasFleetPermission(req.user, 'fleet.report.export', companyId))) throw ApiError.forbidden('You do not have access to Fleet reports');
  const tcScope = await tcReportScope(req, companyId);
  if (key === 'coordinator-capacity') {
    const rowsAll = await coordinatorCapacityRows(companyId);
    const rows0 = tcScope ? rowsAll.filter((row) => row.id === tcScope.employee.id) : rowsAll;
    return {
      title: 'Transport Coordinator Capacity Report',
      reportPeriod: reportPeriod(req),
      columns: [
        { header: 'Employee No.', key: 'employeeNo', width: 14 }, { header: 'Transport Coordinator', key: 'name', width: 25 },
        { header: 'Permanent', key: 'assigned', width: 11 }, { header: 'Permanent Max', key: 'max', width: 13 },
        { header: 'Permanent %', key: 'utilisation', width: 12 }, { header: 'Truck Limit Source', key: 'truckLimitSourceLabel', width: 16 },
        { header: 'Handover Active', key: 'handoverAssigned', width: 14 }, { header: 'Handover Pending', key: 'handoverPending', width: 15 },
        { header: 'Handover Reserved', key: 'handoverReserved', width: 16 }, { header: 'Handover Max', key: 'handoverMax', width: 14 },
        { header: 'Handover %', key: 'handoverUtilisation', width: 12 }, { header: 'Handover Limit Source', key: 'handoverLimitSourceLabel', width: 18 },
        { header: 'Approved Leave', key: 'leave', width: 22 },
      ],
      rows: rows0.map((r) => ({
        ...r,
        utilisation: `${r.percentage}%`,
        handoverUtilisation: `${r.handoverPercentage}%`,
        truckLimitSourceLabel: pretty(r.truckLimitSource),
        handoverLimitSourceLabel: pretty(r.handoverLimitSource),
        leave: r.approvedLeave ? `${date(r.approvedLeave.startDate)} – ${date(r.approvedLeave.endDate)}` : 'No',
      })),
      summary: {
        'Transport Coordinators': rows0.length,
        'Total permanently assigned trucks': rows0.reduce((sum, row) => sum + row.assigned, 0),
        'Active handover trucks': rows0.reduce((sum, row) => sum + row.handoverAssigned, 0),
        'Pending handover reservations': rows0.reduce((sum, row) => sum + row.handoverPending, 0),
        'TCs at/near permanent limit': rows0.filter((row) => row.capacityStatus !== 'AVAILABLE').length,
        'TCs at/near handover limit': rows0.filter((row) => row.handoverCapacityStatus !== 'AVAILABLE').length,
      },
    };
  }
  if (key === 'handovers') {
    const handovers = await prisma.fleetCoordinatorHandover.findMany({ where: { companyId, ...dateFilter(req), ...(tcScope ? { OR: [{ sourceCoordinatorId: tcScope.employee.id }, { invites: { some: { recipientCoordinatorId: tcScope.employee.id } } }] } : {}) }, include: { invites: { include: { vehicles: true } } }, orderBy: { createdAt: 'desc' } });
    const ids = [...new Set(handovers.flatMap((h) => [h.sourceCoordinatorId, ...h.invites.map((i) => i.recipientCoordinatorId)]))];
    const emps = ids.length ? await prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, middleName: true, lastName: true } }) : [];
    const names = new Map(emps.map((e) => [e.id, [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' ')]));
    const rows = handovers.flatMap((h) => { const visibleInvites = tcScope && h.sourceCoordinatorId !== tcScope.employee.id ? h.invites.filter((i) => i.recipientCoordinatorId === tcScope.employee.id) : h.invites; return visibleInvites.length ? visibleInvites.map((i) => ({
      reference: h.id.slice(-8).toUpperCase(), source: names.get(h.sourceCoordinatorId) || '—', recipient: names.get(i.recipientCoordinatorId) || '—',
      reason: pretty(h.reasonType), period: `${date(h.startDate)} – ${date(h.endDate)}`, trucks: i.vehicles.length,
      inviteStatus: pretty(i.status), handoverStatus: pretty(h.status), created: date(h.createdAt),
    })) : [{ reference: h.id.slice(-8).toUpperCase(), source: names.get(h.sourceCoordinatorId) || '—', recipient: 'Not distributed', reason: pretty(h.reasonType), period: `${date(h.startDate)} – ${date(h.endDate)}`, trucks: 0, inviteStatus: 'Draft', handoverStatus: pretty(h.status), created: date(h.createdAt) }]; });
    return {
      title: 'Fleet Responsibility Handover Report',
      reportPeriod: reportPeriod(req),
      columns: [
        { header: 'Reference', key: 'reference', width: 14 }, { header: 'Source TC', key: 'source', width: 24 }, { header: 'Receiving TC', key: 'recipient', width: 24 },
        { header: 'Reason', key: 'reason', width: 16 }, { header: 'Cover Period', key: 'period', width: 22 }, { header: 'Trucks', key: 'trucks', width: 10 },
        { header: 'Invitation', key: 'inviteStatus', width: 14 }, { header: 'Overall Status', key: 'handoverStatus', width: 16 },
      ], rows,
      summary: { 'Handover records': handovers.length, 'Active/partial': handovers.filter((h) => ['ACTIVE', 'PARTIALLY_ACCEPTED'].includes(h.status)).length, 'Pending invitations': tcScope ? handovers.flatMap((h) => h.invites).filter((i) => (h.sourceCoordinatorId === tcScope.employee.id || i.recipientCoordinatorId === tcScope.employee.id) && i.status === 'PENDING').length : handovers.flatMap((h) => h.invites).filter((i) => i.status === 'PENDING').length, 'Completed': handovers.filter((h) => h.status === 'COMPLETED').length },
    };
  }
  if (key === 'trip-safety') {
    const scopedTrips = tcScope ? await prisma.trip.findMany({ where: { companyId, vehicleId: { in: tcScope.vehicleIds }, deletedAt: null }, select: { id: true } }) : null;
    const records = await prisma.tripCompliance.findMany({
      where: { companyId, ...dateFilter(req), ...(tcScope ? { tripId: { in: scopedTrips.map((t) => t.id) } } : {}) },
      include: { violations: { select: { id: true } }, signOffs: { select: { stage: true } } },
      orderBy: { updatedAt: 'desc' },
      take: 3000,
    });
    const trips = records.length ? await prisma.trip.findMany({ where: { id: { in: records.map((r) => r.tripId) }, ...(tcScope ? { vehicleId: { in: tcScope.vehicleIds } } : {}) } }) : [];
    const tm = new Map(trips.map((t) => [t.id, t]));
    const vehicleIds = [...new Set(trips.map((t) => t.vehicleId).filter(Boolean))];
    const vehicles = vehicleIds.length ? await prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } }) : [];
    const vm = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
    const dm = await driverNameMap(trips.map((t) => t.driverId));
    return {
      title: 'Trip Safety and Driver Performance Report',
      reportPeriod: reportPeriod(req),
      columns: [
        { header: 'Trip No.', key: 'trip', width: 16 }, { header: 'Truck', key: 'truck', width: 16 },
        { header: 'Driver', key: 'driver', width: 26 }, { header: 'Route', key: 'route', width: 30 },
        { header: 'Max Speed', key: 'maxSpeed', width: 14 }, { header: 'Violations', key: 'violations', width: 12 },
        { header: 'Safety Score', key: 'score', width: 14 }, { header: 'Sign-offs', key: 'signoffs', width: 14 },
        { header: 'Status', key: 'status', width: 20 },
      ],
      rows: records.map((r) => {
        const t = tm.get(r.tripId);
        return {
          trip: t?.number || r.tripId,
          truck: vm.get(t?.vehicleId) || '—',
          driver: dm.get(t?.driverId) || '—',
          route: [t?.origin, t?.destination].filter(Boolean).join(' → ') || '—',
          maxSpeed: r.maxSpeedKph != null ? `${num(r.maxSpeedKph, 1)} km/h` : '—',
          violations: r.totalViolations,
          score: r.safetyScore != null ? `${r.safetyScore}/100` : 'Pending',
          signoffs: `${new Set(r.signOffs.map((s) => s.stage)).size}/5`,
          status: pretty(r.status),
        };
      }),
      summary: {
        'Trips reviewed': records.length,
        'Closed trips': records.filter((r) => r.status === 'CLOSED').length,
        'High-risk trips (score < 60)': records.filter((r) => r.safetyScore != null && r.safetyScore < 60).length,
        'Total violations': records.reduce((sum, r) => sum + Number(r.totalViolations || 0), 0),
        'Average safety score': records.filter((r) => r.safetyScore != null).length
          ? `${Math.round(records.filter((r) => r.safetyScore != null).reduce((sum, r) => sum + r.safetyScore, 0) / records.filter((r) => r.safetyScore != null).length)}/100`
          : '—',
      },
    };
  }
  if (key === 'driver-violations' || key === 'truck-violations') {
    const violations = await prisma.tripViolation.findMany({
      where: { companyId, ...dateFilter(req, 'recordedAt'), ...scopedVehicleWhere(tcScope) },
      orderBy: { recordedAt: 'desc' },
      take: 10000,
    });
    const byDriver = key === 'driver-violations';
    const groupKey = (v) => byDriver ? (v.driverId || '__unassigned__') : (v.vehicleId || '__unassigned__');
    const grouped = new Map();
    violations.forEach((v) => {
      const id = groupKey(v);
      if (!grouped.has(id)) grouped.set(id, { id, total: 0, open: 0, types: {} });
      const row = grouped.get(id);
      row.total += 1;
      if (!['CLOSED', 'DISMISSED'].includes(v.status)) row.open += 1;
      row.types[v.type] = (row.types[v.type] || 0) + 1;
    });
    let names;
    if (byDriver) names = await driverNameMap([...grouped.keys()].filter((id) => id !== '__unassigned__'));
    else {
      const vehicleRows = await prisma.vehicle.findMany({ where: { id: { in: [...grouped.keys()].filter((id) => id !== '__unassigned__') } }, select: { id: true, registrationNumber: true } });
      names = new Map(vehicleRows.map((v) => [v.id, v.registrationNumber]));
    }
    const rows = [...grouped.values()].map((g) => ({
      subject: g.id === '__unassigned__' ? 'Unassigned' : names.get(g.id) || g.id,
      total: g.total,
      overspeeding: g.types.OVERSPEEDING || 0,
      harshBraking: g.types.HARSH_BRAKING || 0,
      nightDriving: g.types.NIGHT_DRIVING || 0,
      idling: g.types.EXCESSIVE_IDLING || 0,
      noGo: g.types.NO_GO_ZONE || 0,
      open: g.open,
    })).sort((a, b) => b.total - a.total);
    const typeCounts = violations.reduce((acc, violation) => {
      acc[violation.type] = (acc[violation.type] || 0) + 1;
      return acc;
    }, {});
    const mostFrequentType = Object.entries(typeCounts).sort((a, b) => b[1] - a[1])[0]?.[0];
    return {
      title: byDriver ? 'Driver Violation Summary' : 'Truck Violation Summary',
      reportPeriod: reportPeriod(req),
      columns: [
        { header: byDriver ? 'Driver' : 'Truck', key: 'subject', width: 28 },
        { header: 'Total', key: 'total', width: 10 }, { header: 'Overspeeding', key: 'overspeeding', width: 14 },
        { header: 'Harsh Braking', key: 'harshBraking', width: 14 }, { header: 'Night Driving', key: 'nightDriving', width: 14 },
        { header: 'Idling', key: 'idling', width: 10 }, { header: 'No-go Zone', key: 'noGo', width: 12 },
        { header: 'Open / Action', key: 'open', width: 14 },
      ], rows,
      summary: {
        [byDriver ? 'Drivers with violations' : 'Trucks with violations']: rows.length,
        'Total violations': violations.length,
        'Open / action required': rows.reduce((sum, r) => sum + r.open, 0),
        'Most frequent type': mostFrequentType ? pretty(mostFrequentType) : '—',
      },
    };
  }
  if (key === 'vehicle-logbook') {
    const entries = await prisma.vehicleLogbookEntry.findMany({ where: { companyId, ...dateFilter(req, 'entryDate'), ...scopedVehicleWhere(tcScope) }, orderBy: { entryDate: 'desc' }, take: 10000 });
    const vehicleIds = [...new Set(entries.map((e) => e.vehicleId).filter(Boolean))];
    const tripIds = [...new Set(entries.map((e) => e.tripId).filter(Boolean))];
    const [vehicles, trips, dm] = await Promise.all([
      vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } }) : [],
      tripIds.length ? prisma.trip.findMany({ where: { id: { in: tripIds } }, select: { id: true, number: true } }) : [],
      driverNameMap(entries.map((e) => e.driverId)),
    ]);
    const vm = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
    const tm = new Map(trips.map((t) => [t.id, t.number]));
    return {
      title: 'Vehicle Fuel, Oil and Repair Logbook',
      reportPeriod: reportPeriod(req),
      columns: [
        { header: 'Date', key: 'entryDate', width: 14 }, { header: 'Type', key: 'type', width: 12 },
        { header: 'Truck', key: 'truck', width: 16 }, { header: 'Trip', key: 'trip', width: 16 },
        { header: 'Driver', key: 'driver', width: 24 }, { header: 'Distance', key: 'distance', width: 13 },
        { header: 'Fuel', key: 'fuel', width: 12 }, { header: 'Oil', key: 'oil', width: 12 },
        { header: 'Repair / Service', key: 'repair', width: 34 }, { header: 'Cost', key: 'cost', width: 16 },
        { header: 'Status', key: 'status', width: 14 },
      ],
      rows: entries.map((e) => ({
        entryDate: date(e.entryDate), type: pretty(e.type), truck: vm.get(e.vehicleId) || e.vehicleId,
        trip: tm.get(e.tripId) || '—', driver: dm.get(e.driverId) || '—',
        distance: e.distanceKm != null ? `${num(e.distanceKm, 1)} km` : '—',
        fuel: e.fuelLitres != null ? `${num(e.fuelLitres)} L` : '—', oil: e.oilLitres != null ? `${num(e.oilLitres)} L` : '—',
        repair: e.repairDescription || e.workshopJobNumber || e.notes || '—',
        cost: money(Number(e.fuelCost || 0) + Number(e.repairCost || 0)), status: pretty(e.status),
      })),
      summary: {
        'Logbook entries': entries.length,
        'Distance travelled': `${num(entries.reduce((sum, e) => sum + Number(e.distanceKm || 0), 0), 1)} km`,
        'Fuel recorded': `${num(entries.reduce((sum, e) => sum + Number(e.fuelLitres || 0), 0))} L`,
        'Oil recorded': `${num(entries.reduce((sum, e) => sum + Number(e.oilLitres || 0), 0))} L`,
        'Fuel + repair cost': money(entries.reduce((sum, e) => sum + Number(e.fuelCost || 0) + Number(e.repairCost || 0), 0)),
      },
    };
  }
  if (key === 'fuel-efficiency') {
    const entries = await prisma.vehicleLogbookEntry.findMany({ where: { companyId, type: 'FUEL', ...dateFilter(req, 'entryDate'), ...scopedVehicleWhere(tcScope) }, orderBy: { entryDate: 'desc' }, take: 10000 });
    const vehicleIds = [...new Set(entries.map((e) => e.vehicleId))];
    const vehicles = vehicleIds.length ? await prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true, kmPerLitre: true } }) : [];
    const vm = new Map(vehicles.map((v) => [v.id, v]));
    const grouped = new Map();
    entries.forEach((e) => {
      if (!grouped.has(e.vehicleId)) grouped.set(e.vehicleId, { distance: 0, fuel: 0, cost: 0, transactions: 0 });
      const g = grouped.get(e.vehicleId);
      g.distance += Number(e.distanceKm || 0); g.fuel += Number(e.fuelLitres || 0); g.cost += Number(e.fuelCost || 0); g.transactions += 1;
    });
    const rows = [...grouped.entries()].map(([vehicleId, g]) => {
      const vehicle = vm.get(vehicleId);
      const standard = Number(vehicle?.kmPerLitre || 0);
      const expected = standard > 0 ? g.distance / standard : 0;
      return {
        truck: vehicle?.registrationNumber || vehicleId, distance: `${num(g.distance, 1)} km`, fuel: `${num(g.fuel)} L`,
        kmPerLitre: g.fuel > 0 ? num(g.distance / g.fuel, 2) : '—', standard: standard || '—',
        expected: standard > 0 ? `${num(expected)} L` : '—', variance: standard > 0 ? `${num(g.fuel - expected)} L` : '—',
        cost: money(g.cost), transactions: g.transactions,
      };
    }).sort((a, b) => Number(String(b.variance).replace(/[^0-9.-]/g, '')) - Number(String(a.variance).replace(/[^0-9.-]/g, '')));
    const totalDistance = entries.reduce((sum, e) => sum + Number(e.distanceKm || 0), 0);
    const totalFuel = entries.reduce((sum, e) => sum + Number(e.fuelLitres || 0), 0);
    return {
      title: 'Fuel Efficiency Report', reportPeriod: reportPeriod(req),
      columns: [
        { header: 'Truck', key: 'truck', width: 18 }, { header: 'Distance', key: 'distance', width: 14 },
        { header: 'Actual Fuel', key: 'fuel', width: 14 }, { header: 'Actual Km/L', key: 'kmPerLitre', width: 13 },
        { header: 'Standard Km/L', key: 'standard', width: 14 }, { header: 'Expected Fuel', key: 'expected', width: 14 },
        { header: 'Variance', key: 'variance', width: 14 }, { header: 'Fuel Cost', key: 'cost', width: 18 },
        { header: 'Transactions', key: 'transactions', width: 12 },
      ], rows,
      summary: {
        'Trucks analysed': rows.length, 'Total distance': `${num(totalDistance, 1)} km`,
        'Total fuel': `${num(totalFuel)} L`, 'Fleet average km/L': totalFuel > 0 ? num(totalDistance / totalFuel, 2) : '—',
        'Total fuel cost': money(entries.reduce((sum, e) => sum + Number(e.fuelCost || 0), 0)),
      },
    };
  }
  if (key === 'repair-cost') {
    const [entries, jobs] = await Promise.all([
      prisma.vehicleLogbookEntry.findMany({ where: { companyId, type: { in: ['REPAIR', 'SERVICE', 'DEFECT'] }, ...dateFilter(req, 'entryDate'), ...scopedVehicleWhere(tcScope) }, take: 10000 }),
      prisma.workshopJob.findMany({ where: { companyId, ...dateFilter(req), ...scopedVehicleWhere(tcScope) }, take: 10000 }),
    ]);
    const vehicleIds = [...new Set([...entries.map((e) => e.vehicleId), ...jobs.map((j) => j.vehicleId)].filter(Boolean))];
    const vehicles = vehicleIds.length ? await prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } }) : [];
    const vm = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
    const grouped = new Map();
    const get = (id) => { if (!grouped.has(id)) grouped.set(id, { logbook: 0, workshop: 0, downtime: 0, open: 0, jobs: 0 }); return grouped.get(id); };
    const workshopNumbers = new Set(jobs.map((job) => String(job.jobNumber || '').trim()).filter(Boolean));
    // A logbook repair can reference the same Workshop job. Exclude those
    // linked costs here so the total report does not count one repair twice.
    entries.forEach((entry) => {
      const linkedJob = String(entry.workshopJobNumber || '').trim();
      if (linkedJob && workshopNumbers.has(linkedJob)) return;
      const group = get(entry.vehicleId);
      group.logbook += Number(entry.repairCost || 0);
    });
    jobs.forEach((job) => {
      const group = get(job.vehicleId);
      group.workshop += Number(job.totalCost || 0);
      group.downtime += Number(job.downtimeHours || 0);
      group.jobs += 1;
      if (!['COMPLETED', 'RELEASED', 'CANCELLED'].includes(job.status)) group.open += 1;
    });
    const rows = [...grouped.entries()].map(([vehicleId, g]) => ({ truck: vm.get(vehicleId) || vehicleId, logbook: money(g.logbook), workshop: money(g.workshop), total: money(g.logbook + g.workshop), jobs: g.jobs, open: g.open, downtime: `${num(g.downtime, 1)} hrs` })).sort((a, b) => Number(String(b.total).replace(/[^0-9.-]/g, '')) - Number(String(a.total).replace(/[^0-9.-]/g, '')));
    return {
      title: 'Repair Cost Report', reportPeriod: reportPeriod(req),
      columns: [
        { header: 'Truck', key: 'truck', width: 18 }, { header: 'Unlinked Logbook Cost', key: 'logbook', width: 22 },
        { header: 'Workshop Cost', key: 'workshop', width: 18 }, { header: 'Total Repair Cost', key: 'total', width: 20 },
        { header: 'Workshop Jobs', key: 'jobs', width: 14 }, { header: 'Open Jobs', key: 'open', width: 12 },
        { header: 'Downtime', key: 'downtime', width: 14 },
      ], rows,
      summary: {
        'Trucks with repair activity': rows.length, 'Workshop jobs': jobs.length,
        'Open jobs': jobs.filter((j) => !['COMPLETED', 'RELEASED', 'CANCELLED'].includes(j.status)).length,
        'Total repair cost': money([...grouped.values()].reduce((sum, group) => sum + group.logbook + group.workshop, 0)),
        'Total downtime': `${num(jobs.reduce((sum, j) => sum + Number(j.downtimeHours || 0), 0), 1)} hours`,
      },
    };
  }
  if (key === 'road-patrol-findings') {
    const inspections = await prisma.roadPatrolInspection.findMany({ where: { companyId, ...dateFilter(req), ...scopedVehicleWhere(tcScope), ...(req.roadPatrolOnly ? { officerId: req.user.id } : req.query.officerId ? { officerId: String(req.query.officerId) } : {}) }, orderBy: { createdAt: 'desc' }, take: 10000 });
    const vehicleIds = [...new Set(inspections.map((i) => i.vehicleId).filter(Boolean))];
    const tripIds = [...new Set(inspections.map((i) => i.tripId).filter(Boolean))];
    const [vehicles, trips, dm] = await Promise.all([
      vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } }) : [],
      tripIds.length ? prisma.trip.findMany({ where: { id: { in: tripIds } }, select: { id: true, number: true } }) : [],
      driverNameMap(inspections.map((i) => i.driverId)),
    ]);
    const vm = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
    const tm = new Map(trips.map((t) => [t.id, t.number]));
    return {
      title: 'Road Patrol Findings Report', reportPeriod: reportPeriod(req),
      columns: [
        { header: 'Date / Time', key: 'when', width: 20 }, { header: 'Checkpoint', key: 'checkpoint', width: 24 },
        { header: 'Truck', key: 'truck', width: 16 }, { header: 'Trip', key: 'trip', width: 16 },
        { header: 'Driver', key: 'driver', width: 24 }, { header: 'Outcome', key: 'outcome', width: 14 },
        { header: 'Observed Finding', key: 'finding', width: 36 }, { header: 'Escalated', key: 'escalated', width: 12 },
      ],
      rows: inspections.map((i) => ({
        when: new Date(i.createdAt).toLocaleString(), checkpoint: i.checkpoint || '—', truck: vm.get(i.vehicleId) || '—',
        trip: tm.get(i.tripId) || '—', driver: dm.get(i.driverId) || '—', outcome: pretty(i.outcome),
        finding: i.observedViolation || i.observations || i.visibleDamage || 'No adverse finding', escalated: i.escalated ? 'Yes' : 'No',
      })),
      summary: {
        'Road Patrol inspections': inspections.length,
        'Clear': inspections.filter((i) => i.outcome === 'CLEAR').length,
        'Observations / held': inspections.filter((i) => ['OBSERVATION', 'HELD'].includes(i.outcome)).length,
        'Escalated': inspections.filter((i) => i.escalated || i.outcome === 'ESCALATED').length,
        'Mechanical concerns': inspections.filter((i) => i.roadworthy === false || i.visibleDamage).length,
      },
    };
  }
  if (key === 'truck-profile') {
    if (!req.query.vehicleId) throw ApiError.badRequest('Choose a truck');
    if (tcScope && !tcScope.vehicleIdSet.has(String(req.query.vehicleId))) throw ApiError.forbidden('This truck is not currently under your operational responsibility');
    const profile = await buildTruckProfile(req.query.vehicleId, { from: req.query.dateFrom || null, to: req.query.dateTo || null, display: await displayCurrencyFor(req.user) });
    if (profile.vehicle.companyId !== companyId) throw ApiError.forbidden('This truck belongs to another company');
    return { title: profile.title, reportPeriod: profile.reportPeriod, summary: profile.summary, sections: profile.sections, columns: [], rows: [] };
  }
  if (key === 'maintenance-history') {
    if (req.query.vehicleId) {
      if (tcScope && !tcScope.vehicleIdSet.has(String(req.query.vehicleId))) throw ApiError.forbidden('This truck is not currently under your operational responsibility');
      const history = await buildMaintenanceHistory(req.query.vehicleId, req.user);
      const timeline = req.query.dateFrom || req.query.dateTo
        ? history.timeline.filter((item) => withinDateRange(req, item.at))
        : history.timeline;
      return {
        title: `Maintenance History — ${history.vehicle.registrationNumber}`,
        reportPeriod: reportPeriod(req),
        columns: [
          { header: 'Date', key: 'date', width: 14 }, { header: 'Type', key: 'type', width: 18 }, { header: 'Reference / Description', key: 'title', width: 34 },
          { header: 'Status', key: 'status', width: 16 }, { header: 'Details', key: 'detail', width: 34 }, { header: 'Cost', key: 'cost', width: 18 },
        ],
        rows: timeline.map((x) => ({ date: date(x.at), type: pretty(x.type), title: x.title, status: pretty(x.status), detail: x.detail || '—', cost: x.cost != null ? money(x.cost, history.summary.currency) : '—' })),
        summary: {
          'Truck': history.vehicle.registrationNumber,
          'Current odometer': history.vehicle.currentOdometer != null ? `${Number(history.vehicle.currentOdometer).toLocaleString()} km` : '—',
          'Timeline records': timeline.length,
          'Workshop jobs in period': timeline.filter((item) => item.type === 'WORKSHOP_JOB').length,
          'Maintenance cost in period': money(timeline.reduce((sum, item) => sum + Number(item.cost || 0), 0), history.summary.currency),
          'Current open jobs': history.summary.openJobs,
          'Current due maintenance tasks': history.summary.dueMaintenancePlans,
        },
      };
    }
    const jobs = await prisma.workshopJob.findMany({ where: { companyId, ...dateFilter(req), ...scopedVehicleWhere(tcScope) }, orderBy: { createdAt: 'desc' } });
    const vehicleIds = [...new Set(jobs.map((j) => j.vehicleId))];
    const vehicles = vehicleIds.length ? await prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } }) : [];
    const vm = new Map(vehicles.map((v) => [v.id, v]));
    return {
      title: 'Fleet Maintenance Report',
      reportPeriod: reportPeriod(req),
      columns: [
        { header: 'Job No.', key: 'jobNumber', width: 16 }, { header: 'Truck', key: 'truck', width: 20 }, { header: 'Description', key: 'description', width: 36 },
        { header: 'Status', key: 'status', width: 16 }, { header: 'Safety Critical', key: 'safetyCritical', width: 15 }, { header: 'Downtime', key: 'downtime', width: 14 },
        { header: 'Total Cost', key: 'cost', width: 18 }, { header: 'Created', key: 'created', width: 14 }, { header: 'Released', key: 'released', width: 14 },
      ],
      rows: jobs.map((j) => ({ jobNumber: j.jobNumber, truck: vm.get(j.vehicleId) ? vm.get(j.vehicleId).registrationNumber : j.vehicleId, description: j.description || j.diagnosis || '—', status: pretty(j.status), safetyCritical: j.safetyCritical ? 'Yes' : 'No', downtime: j.downtimeHours != null ? `${Number(j.downtimeHours)} hrs` : '—', cost: money(j.totalCost, j.currency), created: date(j.createdAt), released: date(j.releasedAt) })),
      summary: { 'Workshop jobs': jobs.length, 'Open jobs': jobs.filter((j) => !['COMPLETED', 'RELEASED', 'CANCELLED'].includes(j.status)).length, 'Safety-critical jobs': jobs.filter((j) => j.safetyCritical).length, 'Total maintenance cost': money(jobs.reduce((s, j) => s + Number(j.totalCost || 0), 0), jobs[0]?.currency || 'TZS'), 'Total downtime': `${jobs.reduce((s, j) => s + Number(j.downtimeHours || 0), 0)} hours` },
    };
  }
  // Every trip with each step's date, client, driver, cargo and where it is now.
  if (key === 'trip-movement') {
    const from = req.query.dateFrom ? new Date(req.query.dateFrom) : null;
    const to = req.query.dateTo ? new Date(req.query.dateTo) : null;
    if (to && !Number.isNaN(to.getTime())) to.setHours(23, 59, 59, 999);
    const data = await tripMovementReport({ companyId, vehicleIds: tcScope ? tcScope.vehicleIds : null, from: from && !Number.isNaN(from.getTime()) ? from : null, to: to && !Number.isNaN(to.getTime()) ? to : null });
    return {
      title: tcScope ? 'Trip Movement & Status Report — My Trucks' : 'Trip Movement & Status Report',
      reportPeriod: `All open trips, plus trips created ${req.query.dateFrom || req.query.dateTo ? reportPeriod(req) : 'in the last 30 days'}`,
      columns: TRIP_MOVEMENT_COLUMNS,
      rows: data.rows,
      summary: data.summary,
    };
  }
  if (key === 'trips') {
    const trips = await prisma.trip.findMany({ where: { companyId, deletedAt: null, ...dateFilter(req), ...scopedVehicleWhere(tcScope) }, orderBy: { createdAt: 'desc' }, take: 2000 });
    return {
      title: 'Fleet Trip Report',
      reportPeriod: reportPeriod(req),
      columns: [
        { header: 'Trip No.', key: 'number', width: 16 }, { header: 'Origin', key: 'origin', width: 20 }, { header: 'Destination', key: 'destination', width: 20 },
        { header: 'Cargo', key: 'cargo', width: 28 }, { header: 'Status', key: 'status', width: 18 }, { header: 'Departure', key: 'departure', width: 14 },
        { header: 'Arrival', key: 'arrival', width: 14 }, { header: 'Fuel Allocation', key: 'fuel', width: 16 },
      ],
      rows: trips.map((t) => ({ number: t.number, origin: t.origin || '—', destination: t.destination || '—', cargo: t.cargoDescription || t.cargoCategory || '—', status: pretty(t.status), departure: date(t.actualDeparture || t.expectedDeparture), arrival: date(t.actualArrival || t.expectedArrival), fuel: t.fuelAllocationLitres != null ? `${Number(t.fuelAllocationLitres)} L` : '—' })),
      summary: { 'Trips': trips.length, 'Active': trips.filter((t) => !['COMPLETED', 'CANCELLED'].includes(t.status)).length, 'Completed': trips.filter((t) => t.status === 'COMPLETED').length, 'Delayed': trips.filter((t) => t.status === 'DELAYED').length },
    };
  }

  const vehicles = await prisma.vehicle.findMany({ where: { companyId, deletedAt: null, ...(tcScope ? { id: { in: tcScope.vehicleIds } } : {}) }, orderBy: { registrationNumber: 'asc' } });
  const coordinatorIds = [...new Set(vehicles.map((v) => v.assignedCoordinatorId).filter(Boolean))];
  const coordinators = coordinatorIds.length ? await prisma.employee.findMany({ where: { id: { in: coordinatorIds } }, select: { id: true, firstName: true, middleName: true, lastName: true } }) : [];
  const cm = new Map(coordinators.map((e) => [e.id, [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' ')]));
  return {
    title: 'Fleet Vehicle Register',
    reportPeriod: reportPeriod(req),
    columns: [
      { header: 'Registration', key: 'registrationNumber', width: 18 }, { header: 'Make / Model', key: 'makeModel', width: 24 },
      { header: 'Chassis Number', key: 'chassisNumber', width: 24 }, { header: 'Owner', key: 'ownerName', width: 26 },
      { header: 'Ownership', key: 'ownershipType', width: 14 }, { header: 'Status', key: 'status', width: 18 },
      { header: 'Transport Coordinator', key: 'coordinator', width: 28 }, { header: 'Odometer', key: 'odometer', width: 14 },
      { header: 'Km/L', key: 'efficiency', width: 10 }, { header: 'Tracker', key: 'tracker', width: 18 },
    ],
    rows: vehicles.map((v) => ({ registrationNumber: v.registrationNumber, makeModel: [v.make, v.model].filter(Boolean).join(' ') || '—', chassisNumber: v.chassisNumber || '—', ownerName: v.ownerName || '—', ownershipType: pretty(v.ownershipType), status: pretty(v.status), coordinator: cm.get(v.assignedCoordinatorId) || 'Unassigned', odometer: v.currentOdometer != null ? Number(v.currentOdometer).toLocaleString() : '—', efficiency: v.kmPerLitre != null ? Number(v.kmPerLitre) : '—', tracker: v.trackerDeviceId || '—' })),
    summary: { 'Total trucks': vehicles.length, 'Available': vehicles.filter((v) => v.status === 'AVAILABLE').length, 'In transit': vehicles.filter((v) => v.status === 'IN_TRANSIT').length, 'Under maintenance/breakdown': vehicles.filter((v) => ['UNDER_MAINTENANCE', 'BREAKDOWN'].includes(v.status)).length, 'Unassigned to TC': vehicles.filter((v) => !v.assignedCoordinatorId).length },
  };
}

function streamPdf(res, { title, columns = [], rows = [], summary, reportPeriod, sections = [] }, ctx) {
  const allTables = [...(columns.length ? [{ columns, rows }] : []), ...sections.filter((sec) => sec.layout !== 'fields')];
  const landscape = allTables.some((t) => t.columns.length > 8);
  // Very wide tables (e.g. Trip Movement, 20+ columns) get an A3 page so they stay readable.
  const wide = allTables.some((t) => t.columns.length > 14);
  const doc = new PDFDocument({ size: wide ? 'A3' : 'A4', layout: landscape ? 'landscape' : 'portrait', margin: 42, bufferPages: true });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now()}.pdf"`);
  doc.pipe(res);
  const primary = `#${ctx.brand.primary}`;
  const muted = '#64748B';
  const pageContentWidth = doc.page.width - 84;
  const bottom = () => doc.page.height - 72;
  const first = drawPdfLetterhead(doc, ctx, { title, reportPeriod, preparedBy: ctx.preparedBy });
  let y = first.bodyY + 4;
  const newPage = () => { doc.addPage(); y = drawPdfLetterhead(doc, ctx, { title: `${title} — continued`, generatedAt: false }).bodyY + 4; };
  if (!sections.length) { doc.fillColor(muted).font('Helvetica').fontSize(8).text(`${rows.length} record(s)`, 42, y); y += 18; }
  if (summary && Object.keys(summary).length) {
    const entries = Object.entries(summary);
    const cols = 2; const boxW = (pageContentWidth - 15) / 2; const boxH = 38;
    entries.forEach(([k, v], i) => {
      const x = 42 + (i % cols) * (boxW + 15); const yy = y + Math.floor(i / cols) * 45;
      doc.roundedRect(x, yy, boxW, boxH, 5).fillAndStroke('#F8FAFC', '#E2E8F0');
      doc.fillColor(muted).font('Helvetica').fontSize(7).text(k.toUpperCase(), x + 8, yy + 7, { width: boxW - 16 });
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(11).text(String(v), x + 8, yy + 19, { width: boxW - 16, height: 16, ellipsis: true });
    });
    y += Math.ceil(entries.length / cols) * 45 + 8;
  }
  const rowHeight = sections.length ? 18 : 24;
  // Label/value sections as a compact 3-across grid instead of a long table.
  const drawFields = (data) => {
    const per = 3; const gap = 8; const boxW = (pageContentWidth - gap * (per - 1)) / per; const boxH = 30;
    data.forEach((r, i) => {
      if (i % per === 0) { if (i) y += boxH + 6; if (y + boxH > bottom()) newPage(); }
      const x = 42 + (i % per) * (boxW + gap);
      doc.roundedRect(x, y, boxW, boxH, 4).fillAndStroke('#F8FAFC', '#E2E8F0');
      doc.fillColor(muted).font('Helvetica').fontSize(6.5).text(String(r.field).toUpperCase(), x + 6, y + 5, { width: boxW - 12, height: 9, ellipsis: true });
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.5).text(String(r.value ?? '—'), x + 6, y + 15, { width: boxW - 12, height: 11, ellipsis: true });
    });
    if (data.length) y += boxH + 4;
  };
  const drawTable = (cols, data) => {
    const widths = cols.map((c) => c.pdfWidth || Math.max(52, Math.min(130, (c.width || 20) * 4)));
    const total = widths.reduce((a2, b2) => a2 + b2, 0);
    const scale = pageContentWidth / total; // always span the full width
    const w = widths.map((x) => x * scale);
    const drawHeader = () => {
      let x = 42;
      cols.forEach((c, i) => { doc.rect(x, y, w[i], rowHeight).fill(primary); doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(7).text(c.header, x + 4, y + (rowHeight - 8) / 2, { width: w[i] - 8, height: 9, ellipsis: true }); x += w[i]; });
      y += rowHeight;
    };
    if (!data.length) {
      doc.fillColor(muted).font('Helvetica-Oblique').fontSize(8).text(sections.length ? 'No records for this truck.' : 'No records', 42, y); y += 14;
      return;
    }
    if (y + rowHeight * 2 > bottom()) newPage();
    drawHeader();
    data.forEach((r, idx) => {
      if (y + rowHeight > bottom()) { newPage(); drawHeader(); }
      let x = 42;
      cols.forEach((c, i) => { doc.rect(x, y, w[i], rowHeight).fillAndStroke(idx % 2 ? '#FFFFFF' : '#F8FAFC', '#E2E8F0'); doc.fillColor('#1E293B').font('Helvetica').fontSize(7).text(String(r[c.key] ?? ''), x + 4, y + (rowHeight - 8) / 2, { width: w[i] - 8, height: rowHeight - 6, ellipsis: true }); x += w[i]; });
      y += rowHeight;
    });
  };
  if (columns.length) drawTable(columns, rows);
  for (const section of sections) {
    if (y + (section.rows.length ? 60 : 30) > bottom()) newPage();
    y += 10;
    doc.fillColor(primary).font('Helvetica-Bold').fontSize(11).text(section.title, 42, y);
    doc.fillColor(muted).font('Helvetica').fontSize(8).text(`${section.rows.length} record(s)`, 42, y + 2, { width: pageContentWidth, align: 'right' });
    y += 16;
    if (section.layout === 'fields') drawFields(section.rows); else drawTable(section.columns, section.rows);
  }
  stampPdfFooters(doc, ctx, { reportTitle: title });
  doc.end();
}

/**
 * Sends a report as Excel, Word or PDF with the company letterhead, logo and
 * brand colour. Shared by the Fleet and the Compliance reports, so they look
 * the same. `data` = { title, reportPeriod, summary, columns, rows, sections }.
 */
export async function sendBrandedReport(req, res, data, ctx) {
  const format = String(req.query.format || 'xlsx').toLowerCase();
  const filename = data.title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  if (format === 'xlsx' || format === 'excel') {
    if (data.sections?.length) {
      const book = await buildSectionWorkbook({ title: data.title, summary: data.summary, sections: data.sections, companyName: ctx.company?.name, brand: ctx.brand, addressLines: ctx.addressLines, logoBuffer: ctx.logo });
      return sendWorkbook(res, book, `${filename}-${Date.now()}.xlsx`);
    }
    const wb = await buildListWorkbook({ title: data.title, columns: data.columns, rows: data.rows, companyName: ctx.company?.name, brand: ctx.brand, addressLines: ctx.addressLines, logoBuffer: ctx.logo });
    const ws = wb.worksheets[0];
    if (data.summary && ws) {
      const summaryText = Object.entries(data.summary).map(([k, v]) => `${k}: ${v}`).join('  ·  ');
      ws.getCell('A2').value = `${summaryText}  ·  Exported ${new Date().toLocaleString()}`;
    }
    return sendWorkbook(res, wb, `${filename}-${Date.now()}.xlsx`);
  }
  if (format === 'docx' || format === 'word') {
    const buffer = await buildWordReport({ companyId: ctx.companyId, title: data.title, columns: data.columns, rows: data.rows, sections: data.sections || [], summary: data.summary, reportPeriod: data.reportPeriod, preparedBy: ctx.preparedBy, emergencyContacts: ctx.company?.telephone || null });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}-${Date.now()}.docx"`);
    return res.end(buffer);
  }
  if (format === 'pdf') return streamPdf(res, data, ctx);
  throw ApiError.badRequest('format must be xlsx, docx or pdf');
}

/** The letterhead context (company, brand, logo) for a report request. */
export async function reportContext(req) {
  const ctx = await context(req);
  ctx.preparedBy = [req.user?.firstName, req.user?.lastName].filter(Boolean).join(' ') || req.user?.username || 'System user';
  return ctx;
}

export const exportReport = asyncHandler(async (req, res) => {
  const ctx = await reportContext(req);
  const data = await reportData(req, ctx.companyId);
  return sendBrandedReport(req, res, data, ctx);
});
