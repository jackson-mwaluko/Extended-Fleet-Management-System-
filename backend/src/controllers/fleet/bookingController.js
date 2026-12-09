/*
 * Truck bookings — /api/fleet/bookings. See services/fleet/booking.service.js.
 *
 *   GET    /bookings                 list + dashboard figures   (fleet.booking.view)
 *   GET    /bookings/trucks          trucks to pick from        (fleet.booking.manage)
 *   GET    /bookings/truck/:id       what a truck brings along  (fleet.booking.manage)
 *   POST   /bookings                 book one truck for a client
 *   PATCH  /bookings/:id             change ETA, place, status (cancel needs a reason)
 *   GET    /bookings/export          the booking sheet (.xlsx)  (fleet.booking.view)
 *   GET    /bookings/import/template the sheet to fill in
 *   POST   /bookings/import/preview  read an uploaded sheet, nothing saved
 *   POST   /bookings/import          save the rows the preview accepted
 */
import ExcelJS from 'exceljs';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessFleetCompany, fleetScopeWhere, hasFleetPermission } from '../../utils/fleetAccess.js';
import { coordinatorEmployeeForUser, canCoordinatorOperateVehicle } from '../../services/fleet/responsibility.service.js';
import { cancelCargoTrip } from '../../services/fleet/cargoMovement.service.js';
import { notifyTripCancelled } from '../../services/fleet/tripCancelNotice.service.js';
import { notify } from '../../services/notification.service.js';
import { logActivity } from '../../utils/activity.js';
import { buildTemplateWorkbook, parseSheetRows } from '../../services/importWorkbook.service.js';
import { OPEN_TRIP_STATUSES } from '../../services/fleet/tripAvailability.service.js';
import {
  ACTIVE_BOOKING, LIVE_BOOKING, BOOKING_SPEC, BOOKING_STATUSES, DEFAULT_WEIGHT_KG, announceBooking, assertTruckFree, bookingCompliance,
  bookingSummary, checkBookingCompliance, createBooking, finishEndedBookings, linkBookedTrips, startBookedTrip, startWaitingBookings, matchBookingRow, normReg, parseEta, parseWeight, truckBookingFacts,
} from '../../services/fleet/booking.service.js';

const op = (v) => (String(v || '').toUpperCase() === 'LOCAL' ? 'LOCAL' : 'TRANSIT');
const text = (v) => { const t = String(v ?? '').trim(); return t || null; };

async function guard(req, companyId) {
  if (!companyId) throw ApiError.badRequest('Select a company first');
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('You do not have access to this company');
}

async function loadVehicle(req, id) {
  const v = await prisma.vehicle.findUnique({ where: { id } });
  if (!v || v.deletedAt) throw ApiError.notFound('Truck not found');
  await guard(req, v.companyId);
  return v;
}

/** A client by id (in the company) or a typed name. */
async function resolveClient(companyId, { clientId, clientName }) {
  if (clientId) {
    const c = await prisma.client.findFirst({ where: { id: clientId, companyId, deletedAt: null }, select: { id: true, name: true } });
    if (!c) throw ApiError.badRequest('That client is not in this company');
    return { clientId: c.id, clientName: c.name };
  }
  const name = text(clientName);
  if (!name) return { clientId: null, clientName: null };
  const c = await prisma.client.findFirst({ where: { companyId, deletedAt: null, name: { equals: name, mode: 'insensitive' } }, select: { id: true, name: true } }).catch(() => null);
  return c ? { clientId: c.id, clientName: c.name } : { clientId: null, clientName: name };
}

const shape = (b) => ({ ...b, weightKg: b.weightKg == null ? null : Number(b.weightKg) });

/** Each booking with the truck's TC (as it is now) and the truck / driver photos, for the cards. */
async function withPeople(rows) {
  const vehicleIds = [...new Set(rows.map((r) => r.vehicleId))];
  const driverIds = [...new Set(rows.map((r) => r.driverId).filter(Boolean))];
  const [vehicles, drivers] = await Promise.all([
    vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, assignedCoordinatorId: true, primaryPhotoUrl: true } }) : [],
    driverIds.length ? prisma.driverProfile.findMany({ where: { id: { in: driverIds } }, select: { id: true, profilePhotoUrl: true } }) : [],
  ]);
  const tcIds = [...new Set(vehicles.map((v) => v.assignedCoordinatorId).filter(Boolean))];
  const tcs = tcIds.length ? await prisma.employee.findMany({ where: { id: { in: tcIds } }, select: { id: true, firstName: true, lastName: true, personalPhone: true } }) : [];
  const vehicleOf = new Map(vehicles.map((v) => [v.id, v]));
  // A booking without its shipment yet: the trip the truck has to finish first.
  const waitingIds = rows.filter((r) => !r.tripId && ['BOOKED', 'CONFIRMED'].includes(r.status)).map((r) => r.vehicleId);
  const busyTrips = waitingIds.length ? await prisma.trip.findMany({ where: { vehicleId: { in: waitingIds }, deletedAt: null, status: { notIn: ['COMPLETED', 'CLOSED', 'CANCELLED'] } }, select: { vehicleId: true, number: true, shipmentNumber: true, expectedArrival: true } }) : [];
  const busyOf = new Map(busyTrips.map((t) => [t.vehicleId, t]));
  const tcOf = new Map(tcs.map((e) => [e.id, e]));
  const photoOf = new Map(drivers.map((d) => [d.id, d.profilePhotoUrl]));
  return rows.map((r) => {
    const v = vehicleOf.get(r.vehicleId);
    const tc = v?.assignedCoordinatorId ? tcOf.get(v.assignedCoordinatorId) : null;
    const busy = !r.tripId ? busyOf.get(r.vehicleId) : null;
    return { ...r, waitingFor: busy ? (busy.shipmentNumber || busy.number) : null, tcName: tc ? [tc.firstName, tc.lastName].filter(Boolean).join(' ') : null, tcPhone: tc?.personalPhone || null, truckPhotoUrl: v?.primaryPhotoUrl || null, driverPhotoUrl: r.driverId ? photoOf.get(r.driverId) || null : null };
  });
}

export const listBookings = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  // A booked truck that has since been put on a trip shows as Allocated, with the trip.
  await finishEndedBookings(scope).catch(() => 0);
  await startWaitingBookings(scope).catch(() => 0);
  await linkBookedTrips(scope).catch(() => 0);
  const where = { ...scope };
  const status = String(req.query.status || '').toUpperCase();
  if (status === 'ACTIVE') where.status = { in: LIVE_BOOKING };
  else if (BOOKING_STATUSES.includes(status)) where.status = status;
  if (req.query.clientId) where.clientId = String(req.query.clientId);
  const q = text(req.query.search);
  if (q) {
    where.OR = ['number', 'horseReg', 'trailerReg', 'driverName', 'clientName', 'currentLocation', 'licenceNumber', 'passportNumber']
      .map((f) => ({ [f]: { contains: q, mode: 'insensitive' } }));
  }
  const [rows, all] = await Promise.all([
    prisma.truckBooking.findMany({ where, orderBy: [{ createdAt: 'desc' }], take: 1000 }),
    prisma.truckBooking.findMany({ where: { ...scope }, select: { status: true, eta: true, compliance: true, clientId: true, clientName: true } }),
  ]);
  res.json({ success: true, data: { rows: await withPeople(rows.map(shape)), summary: bookingSummary(all) } });
});

/** Trucks to pick from: hooked trailer, driver, on a trip or already booked. */
export const bookingTrucks = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const vehicles = await prisma.vehicle.findMany({
    where: { ...scope, deletedAt: null, isActive: true },
    select: { id: true, registrationNumber: true, make: true, model: true, status: true, companyId: true, assignedDriverId: true, assignedCoordinatorId: true },
    orderBy: { registrationNumber: 'asc' },
  });
  const ids = vehicles.map((v) => v.id);
  const tcIds = [...new Set(vehicles.map((v) => v.assignedCoordinatorId).filter(Boolean))];
  const tcs = tcIds.length ? await prisma.employee.findMany({ where: { id: { in: tcIds } }, select: { id: true, firstName: true, lastName: true } }) : [];
  const tcName = new Map(tcs.map((e) => [e.id, [e.firstName, e.lastName].filter(Boolean).join(' ')]));
  const [hooks, trailers, drivers, trips, booked] = await Promise.all([
    prisma.vehicleTrailerAssignment.findMany({ where: { vehicleId: { in: ids }, unassignedAt: null }, orderBy: { assignedAt: 'desc' }, select: { vehicleId: true, trailerId: true } }),
    prisma.trailer.findMany({ where: { ...scope, deletedAt: null }, select: { id: true, registrationNumber: true, trailerType: true, assignedVehicleId: true } }),
    prisma.driverProfile.findMany({ where: { ...scope, deletedAt: null, OR: [{ assignedVehicleId: { in: ids } }, { id: { in: vehicles.map((v) => v.assignedDriverId).filter(Boolean) } }] }, select: { id: true, operationalName: true, externalName: true, assignedVehicleId: true } }),
    prisma.trip.findMany({ where: { vehicleId: { in: ids }, deletedAt: null, status: { in: OPEN_TRIP_STATUSES } }, select: { vehicleId: true, expectedArrival: true } }),
    prisma.truckBooking.findMany({ where: { vehicleId: { in: ids }, status: { in: ACTIVE_BOOKING } }, select: { vehicleId: true, number: true, clientName: true } }),
  ]);
  const trailerById = new Map(trailers.map((t) => [t.id, t]));
  const hookOf = new Map();
  for (const h of hooks) if (!hookOf.has(h.vehicleId)) hookOf.set(h.vehicleId, trailerById.get(h.trailerId));
  for (const t of trailers) if (t.assignedVehicleId && !hookOf.has(t.assignedVehicleId)) hookOf.set(t.assignedVehicleId, t);
  const driverById = new Map(drivers.map((d) => [d.id, d]));
  const driverOf = (v) => driverById.get(v.assignedDriverId) || drivers.find((d) => d.assignedVehicleId === v.id) || null;
  const tripOf = new Map(trips.map((t) => [t.vehicleId, t]));
  const bookedOf = new Map(booked.map((b) => [b.vehicleId, b]));
  res.json({
    success: true,
    data: vehicles.map((v) => {
      const d = driverOf(v);
      const t = hookOf.get(v.id);
      return {
        id: v.id, registrationNumber: v.registrationNumber, make: v.make, model: v.model, status: v.status,
        assignedTrailerRegistration: t?.registrationNumber || null, assignedDriverName: d ? (d.operationalName || d.externalName) : null,
        onTrip: tripOf.has(v.id), freeAt: tripOf.get(v.id)?.expectedArrival || null, booking: bookedOf.get(v.id) || null,
        coordinatorName: v.assignedCoordinatorId ? tcName.get(v.assignedCoordinatorId) || null : null,
      };
    }),
  });
});

export const bookingTruck = asyncHandler(async (req, res) => {
  const vehicle = await loadVehicle(req, req.params.id);
  res.json({ success: true, data: await truckBookingFacts(vehicle, { operation: op(req.query.operation) }) });
});

export const createTruckBooking = asyncHandler(async (req, res) => {
  const vehicle = await loadVehicle(req, String(req.body.vehicleId || ''));
  await assertTruckFree(vehicle.id);
  const operation = op(req.body.operation);
  const facts = await truckBookingFacts(vehicle, { operation, withDocuments: false });
  const client = await resolveClient(vehicle.companyId, req.body);
  if (!client.clientId && !client.clientName) throw ApiError.badRequest('Pick the client this truck is booked for');
  // ETA (when the truck is free of its current route) is what a booking is planned on.
  if (!req.body.eta) throw ApiError.badRequest(`Enter the ETA for ${vehicle.registrationNumber} — when it is free of its current route`);
  const eta = parseEta(req.body.eta);
  if (!eta) throw ApiError.badRequest('ETA is not a date');
  const booking = await createBooking({
    companyId: vehicle.companyId, vehicleId: vehicle.id, trailerId: facts.trailer?.id || null, driverId: facts.driver?.id || null,
    ...client, operation,
    transporter: text(req.body.transporter) || facts.transporter,
    horseReg: vehicle.registrationNumber, trailerReg: facts.trailer?.registrationNumber || null,
    trailerType: text(req.body.trailerType) || facts.suggested.trailerType,
    driverName: facts.driver?.name || null, driverPhone: facts.driver?.phone || null,
    licenceNumber: facts.driver?.licenceNumber || null, passportNumber: facts.driver?.passportNumber || null,
    weightKg: parseWeight(req.body.weightKg) ?? DEFAULT_WEIGHT_KG,
    eta, currentLocation: text(req.body.currentLocation) ?? facts.suggested.currentLocation,
    compliance: { ready: facts.compliance.ready, blockers: facts.compliance.blockers },
    notes: text(req.body.notes), status: 'BOOKED', source: 'FORM',
    createdById: req.user.id, updatedById: req.user.id,
  });
  // The booking is the trip: the shipment opens now, or when the truck's current trip closes.
  const started = await startBookedTrip(booking, req.user.id).catch(() => ({ trip: null }));
  const told = await announceBooking(booking);
  // Documents missing, expired or running out around the ETA: Compliance, TC, TM / OM and the driver hear now.
  const check = await checkBookingCompliance(booking, { force: true }).catch(() => ({ issues: [], alerted: 0 }));
  await logActivity({ userId: req.user.id, action: 'BOOKING_CREATE', entity: 'TruckBooking', entityId: booking.id, metadata: { number: booking.number, truck: booking.horseReg, client: booking.clientName }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: { ...shape(booking), notified: told, complianceIssues: check.issues.map((i) => i.text), complianceAlerted: check.alerted, shipment: started.trip ? { id: started.trip.id, number: started.trip.shipmentNumber } : null, waitingFor: started.waitingFor ? (started.waitingFor.shipmentNumber || started.waitingFor.number) : null } });
});

export const updateTruckBooking = asyncHandler(async (req, res) => {
  const row = await prisma.truckBooking.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Booking not found');
  await guard(req, row.companyId);
  const data = { updatedById: req.user.id };
  if ('eta' in req.body) {
    const eta = req.body.eta ? parseEta(req.body.eta) : null;
    if (req.body.eta && !eta) throw ApiError.badRequest('ETA is not a date');
    data.eta = eta;
  }
  if ('currentLocation' in req.body) data.currentLocation = text(req.body.currentLocation);
  if ('weightKg' in req.body) data.weightKg = parseWeight(req.body.weightKg);
  if ('trailerType' in req.body) data.trailerType = text(req.body.trailerType);
  if ('notes' in req.body) data.notes = text(req.body.notes);
  if ('clientId' in req.body || 'clientName' in req.body) Object.assign(data, await resolveClient(row.companyId, req.body));
  let verb = null;
  if (req.body.status) {
    const status = String(req.body.status).toUpperCase();
    if (!BOOKING_STATUSES.includes(status)) throw ApiError.badRequest(`Status must be one of ${BOOKING_STATUSES.join(', ')}`);
    if (status === 'CANCELLED') {
      // Already its shipment: cancel the shipment (the booking is cancelled with it), not the booking alone.
      if (row.status === 'ALLOCATED' && row.tripId) throw ApiError.badRequest(`${row.number} is already shipment ${row.tripNumber || ''}. Cancel the shipment instead — the booking is cancelled with it.`.replace(/\s+/g, ' '));
      if (['COMPLETED', 'CANCELLED'].includes(row.status)) throw ApiError.badRequest(`${row.number} is already ${row.status.toLowerCase()}`);
      const reason = text(req.body.reason);
      if (!reason || reason.length < 5) throw ApiError.badRequest('Say why the booking is cancelled');
      data.cancelReason = reason;
      verb = 'no longer booked';
    }
    if (ACTIVE_BOOKING.includes(status) && !ACTIVE_BOOKING.includes(row.status)) await assertTruckFree(row.vehicleId, row.id);
    if (status === 'CONFIRMED' && row.status !== 'CONFIRMED') verb = 'confirmed';
    data.status = status;
  }
  // Refresh the truck's trailer, driver and compliance from the fleet now.
  if (req.body.refresh) {
    const vehicle = await prisma.vehicle.findUnique({ where: { id: row.vehicleId } });
    if (vehicle) {
      const f = await truckBookingFacts(vehicle, { operation: row.operation, withDocuments: false });
      Object.assign(data, {
        trailerId: f.trailer?.id || null, trailerReg: f.trailer?.registrationNumber || null, driverId: f.driver?.id || null,
        driverName: f.driver?.name || null, driverPhone: f.driver?.phone || null, licenceNumber: f.driver?.licenceNumber || null,
        passportNumber: f.driver?.passportNumber || null, compliance: { ready: f.compliance.ready, blockers: f.compliance.blockers },
      });
    }
  }
  // Lock the truck, then write only if the booking is still at the status read
  // above; a booking re-activated here re-checks "one truck, one booking" under the lock.
  const updated = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${row.vehicleId} FOR UPDATE`;
    if (data.status && ACTIVE_BOOKING.includes(data.status) && !ACTIVE_BOOKING.includes(row.status)) await assertTruckFree(row.vehicleId, row.id, tx);
    const result = await tx.truckBooking.updateMany({ where: { id: row.id, status: row.status }, data });
    if (result.count !== 1) throw ApiError.conflict(`${row.number} was just changed by someone else. Refresh and try again.`);
    return tx.truckBooking.findUnique({ where: { id: row.id } });
  });
  if (verb) await announceBooking(updated, { verb });
  // A new ETA or a refresh can change what must be valid on loading day.
  if ('eta' in req.body || req.body.refresh) await checkBookingCompliance(updated).catch(() => null);
  await logActivity({ userId: req.user.id, action: 'BOOKING_UPDATE', entity: 'TruckBooking', entityId: row.id, metadata: { number: row.number, changes: Object.keys(data) }, ipAddress: req.ip });
  res.json({ success: true, data: shape(updated) });
});

// ── The booking sheet ───────────────────────────────────────────────────────

const RED = 'FFFF0000';
const AMBER = 'FFFFC000';
const fmtEta = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', timeZone: 'UTC' }).replace(/ /g, '-') : '');
const fmtKg = (n) => (n == null ? '' : `${Number(n).toLocaleString('en-US')}kg`);

/** The sheet in the client's format: red header, amber operational columns. */
export async function bookingWorkbook(rows) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'FleetOps';
  const ws = wb.addWorksheet('Bookings', { views: [{ state: 'frozen', ySplit: 1 }] });
  const cols = [...BOOKING_SPEC, { key: 'number', header: 'Booking No.', width: 12 }, { key: 'status', header: 'Status', width: 11 }];
  ws.columns = cols.map((c) => ({ key: c.key, width: c.width || 14 }));
  const header = ws.addRow(cols.map((c) => c.header));
  header.height = 22;
  header.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: RED } };
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
  });
  const amber = new Set(['transporter', 'trailerType', 'weightKg', 'eta', 'currentLocation']);
  for (const b of rows) {
    const r = ws.addRow({
      transporter: b.transporter || '', horseReg: b.horseReg, trailerReg: b.trailerReg || '', driverName: b.driverName || '',
      driverPhone: b.driverPhone || '', licenceNumber: b.licenceNumber || '', passportNumber: b.passportNumber || '',
      trailerType: b.trailerType || '', weightKg: fmtKg(b.weightKg), eta: fmtEta(b.eta), currentLocation: b.currentLocation || '',
      client: b.clientName || '', number: b.number, status: b.status,
    });
    r.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      const key = cols[colNumber - 1]?.key;
      cell.font = { bold: true, size: 11 };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
      if (amber.has(key)) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: AMBER } };
    });
  }
  return wb;
}

export const exportBookings = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const where = { ...scope };
  const status = String(req.query.status || 'ACTIVE').toUpperCase();
  if (status === 'ACTIVE') where.status = { in: LIVE_BOOKING };
  else if (BOOKING_STATUSES.includes(status)) where.status = status;
  if (req.query.clientId) where.clientId = String(req.query.clientId);
  if (req.query.ids) where.id = { in: String(req.query.ids).split(',').filter(Boolean) };
  const rows = await prisma.truckBooking.findMany({ where, orderBy: [{ clientName: 'asc' }, { horseReg: 'asc' }] });
  const wb = await bookingWorkbook(rows);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="truck-bookings-${new Date().toISOString().slice(0, 10)}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
});

export const bookingTemplate = asyncHandler(async (_req, res) => {
  const wb = await buildTemplateWorkbook({
    title: 'Truck bookings', spec: BOOKING_SPEC, companyName: 'FleetOps',
    instructions: ['One row per truck — a truck can be on one active booking at a time.', 'Horse Reg must be a truck in the fleet; the rest is filled from the fleet when left empty.', 'ETA: when the truck is free of its current route, e.g. 23-Nov-26.'],
  });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="truck-bookings-template.xlsx"');
  await wb.xlsx.write(res);
  res.end();
});

/** Lookups for matching uploaded rows to the fleet. */
async function fleetLookups(scope) {
  const [vehicles, trailers, drivers, booked] = await Promise.all([
    prisma.vehicle.findMany({ where: { ...scope, deletedAt: null }, select: { id: true, registrationNumber: true, companyId: true } }),
    prisma.trailer.findMany({ where: { ...scope, deletedAt: null }, select: { id: true, registrationNumber: true, trailerType: true } }),
    prisma.driverProfile.findMany({ where: { ...scope, deletedAt: null }, select: { id: true, operationalName: true, externalName: true, licenceName: true, operationalPhone: true, externalPhone: true, licenceNumber: true, passportNumber: true } }),
    prisma.truckBooking.findMany({ where: { ...scope, status: { in: ACTIVE_BOOKING } }, select: { vehicleId: true } }),
  ]);
  const byName = new Map();
  for (const d of drivers) for (const n of [d.operationalName, d.externalName, d.licenceName]) if (n) byName.set(normReg(n), d);
  return {
    vehiclesByReg: new Map(vehicles.map((v) => [normReg(v.registrationNumber), v])),
    trailersByReg: new Map(trailers.map((t) => [normReg(t.registrationNumber), t])),
    driversByLicence: new Map(drivers.filter((d) => d.licenceNumber).map((d) => [normReg(d.licenceNumber), d])),
    driversByName: byName,
    bookedVehicleIds: new Set(booked.map((b) => b.vehicleId)),
    seenRegs: new Set(),
  };
}

export const previewBookingImport = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('Choose the booking sheet (.xlsx or .csv)');
  const { rows, errors } = await parseSheetRows(req.file.buffer, BOOKING_SPEC, { filename: req.file.originalname });
  const lookups = await fleetLookups(await fleetScopeWhere(req.user, req.actingCompanyId));
  const matched = rows.map((r) => matchBookingRow(r, lookups));
  res.json({
    success: true,
    data: {
      rows: matched, errors,
      counts: { ok: matched.filter((r) => r.status === 'OK').length, warn: matched.filter((r) => r.status === 'WARN').length, error: matched.filter((r) => r.status === 'ERROR').length },
    },
  });
});

/**
 * Save the accepted preview rows. Each row is matched again (a truck booked in
 * the meantime is refused), then booked for the row's client or the one picked.
 */
export const importBookings = asyncHandler(async (req, res) => {
  const incoming = Array.isArray(req.body.rows) ? req.body.rows : [];
  if (!incoming.length) throw ApiError.badRequest('No rows to import');
  if (incoming.length > 500) throw ApiError.badRequest('Import at most 500 bookings at a time');
  const operation = op(req.body.operation);
  const lookups = await fleetLookups(await fleetScopeWhere(req.user, req.actingCompanyId));
  const created = [];
  const skipped = [];
  for (const raw of incoming) {
    const v = raw.values || {};
    const m = matchBookingRow({ __row: raw.row, horseReg: raw.horseReg, trailerReg: v.trailerReg, driverName: v.driverName, driverPhone: v.driverPhone, licenceNumber: v.licenceNumber, passportNumber: v.passportNumber, trailerType: v.trailerType, weightKg: v.weightKg, eta: v.eta, currentLocation: v.currentLocation, client: v.client, transporter: v.transporter }, lookups);
    if (m.status === 'ERROR') { skipped.push({ row: raw.row, horseReg: raw.horseReg, reason: m.messages.join('; ') }); continue; }
    try {
      await guard(req, m.companyId);
      const client = await resolveClient(m.companyId, v.client ? { clientName: v.client } : { clientId: req.body.clientId, clientName: req.body.clientName });
      if (!client.clientId && !client.clientName) throw ApiError.badRequest('No client on the row and none picked');
      const compliance = await bookingCompliance({ companyId: m.companyId, vehicleId: m.vehicleId, trailerId: m.trailerId, driverId: m.driverId, operation });
      const booking = await createBooking({
        companyId: m.companyId, vehicleId: m.vehicleId, trailerId: m.trailerId, driverId: m.driverId, ...client, operation,
        transporter: m.values.transporter, horseReg: m.horseReg, trailerReg: m.values.trailerReg, trailerType: m.values.trailerType,
        driverName: m.values.driverName, driverPhone: m.values.driverPhone, licenceNumber: m.values.licenceNumber, passportNumber: m.values.passportNumber,
        weightKg: m.values.weightKg, eta: m.values.eta ? new Date(m.values.eta) : null, currentLocation: m.values.currentLocation,
        compliance: { ready: compliance.ready, blockers: compliance.blockers },
        status: 'BOOKED', source: 'IMPORT', createdById: req.user.id, updatedById: req.user.id,
      });
      lookups.bookedVehicleIds.add(m.vehicleId);
      await startBookedTrip(booking, req.user.id).catch(() => null);
      await announceBooking(booking);
      await checkBookingCompliance(booking, { force: true }).catch(() => null);
      created.push({ id: booking.id, number: booking.number, horseReg: booking.horseReg });
    } catch (e) {
      skipped.push({ row: raw.row, horseReg: raw.horseReg, reason: e.message || 'Could not book' });
    }
  }
  await logActivity({ userId: req.user.id, action: 'BOOKING_IMPORT', entity: 'TruckBooking', metadata: { created: created.length, skipped: skipped.length }, ipAddress: req.ip });
  res.status(created.length ? 201 : 200).json({ success: true, data: { created, skipped } });
});

/**
 * GET /bookings/for?vehicleId=…|driverId=… — the truck's (or driver's truck's)
 * current booking, for the truck and driver pages: client, ETA, the trip it
 * became, and its compliance problems. Anyone who can see the truck may see it.
 */
export const bookingFor = asyncHandler(async (req, res) => {
  const vehicleId = text(req.query.vehicleId);
  const driverId = text(req.query.driverId);
  if (!vehicleId && !driverId) throw ApiError.badRequest('Say which truck or driver');
  const where = vehicleId ? { vehicleId } : { driverId };
  const row = await prisma.truckBooking.findFirst({ where: { ...where, status: { in: [...ACTIVE_BOOKING, 'ALLOCATED'] } }, orderBy: { createdAt: 'desc' } });
  if (!row) return res.json({ success: true, data: null });
  await guard(req, row.companyId);
  const [withTc] = await withPeople([shape(row)]);
  const canCancel = !['COMPLETED', 'CANCELLED'].includes(row.status) && await mayCancel(req.user, row);
  res.json({ success: true, data: { ...withTc, canCancel } });
});

// ── Cancelling a booking ────────────────────────────────────────────────────
// Booking Officers, TM and OM may cancel any booking; a TC the bookings of the
// trucks they run (own or covering on a handover). Always with a reason. A
// booking already allocated as a shipment that has not loaded yet is cancelled
// together with its shipment; once loaded it goes through the shipment.

/** May this person cancel this booking? */
async function mayCancel(user, row) {
  if (await hasFleetPermission(user, 'fleet.booking.manage', row.companyId)) return true;
  if (user.role !== 'TRANSPORT_COORDINATOR') return false;
  const employee = await coordinatorEmployeeForUser(user.id).catch(() => null);
  if (!employee) return false;
  return canCoordinatorOperateVehicle({ companyId: row.companyId, vehicleId: row.vehicleId, coordinatorId: employee.id }).catch(() => false);
}

export const cancelTruckBooking = asyncHandler(async (req, res) => {
  const row = await prisma.truckBooking.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Booking not found');
  await guard(req, row.companyId);
  if (!(await mayCancel(req.user, row))) throw ApiError.forbidden('Only the TC of this truck, a Booking Officer, TM or OM can cancel this booking');
  const reason = text(req.body?.reason);
  if (!reason || reason.length < 5) throw ApiError.badRequest('Say why the booking is cancelled');
  if (['COMPLETED', 'CANCELLED'].includes(row.status)) throw ApiError.badRequest(`${row.number} is already ${row.status.toLowerCase()}`);

  // Already its shipment: cancel that too, if the truck has not loaded yet.
  let shipmentTrip = null;
  if (row.status === 'ALLOCATED' && row.tripId) {
    const trip = await prisma.trip.findUnique({ where: { id: row.tripId }, select: { id: true, status: true, shipmentNumber: true, number: true, tripKind: true } });
    if (trip && !['CANCELLED', 'CLOSED', 'COMPLETED'].includes(trip.status)) {
      if (trip.tripKind !== 'CARGO_MOVEMENT' || trip.status !== 'ALLOCATED') {
        throw ApiError.badRequest(`${row.number} is already on ${trip.shipmentNumber || trip.number} (${String(trip.status).toLowerCase().replace(/_/g, ' ')}). Ask TM / OM to cancel the shipment.`);
      }
      shipmentTrip = trip;
    }
  }

  // Claim the booking first (conditional on the status read above), so two
  // cancels at once, or a cancel racing an allocation, cascade only once.
  const claimed = await prisma.truckBooking.updateMany({ where: { id: row.id, status: row.status }, data: { status: 'CANCELLED', cancelReason: reason, updatedById: req.user.id } });
  if (claimed.count !== 1) throw ApiError.conflict(`${row.number} was just changed by someone else. Refresh and try again.`);
  let shipmentCancelled = null;
  if (shipmentTrip) {
    try {
      await cancelCargoTrip(shipmentTrip.id, req.user, { reason: `Booking ${row.number} cancelled: ${reason}` });
    } catch (err) {
      // The shipment could not be cancelled: hand the booking back as it was.
      await prisma.truckBooking.updateMany({ where: { id: row.id, status: 'CANCELLED' }, data: { status: row.status, cancelReason: row.cancelReason ?? null, updatedById: row.updatedById ?? null } }).catch(() => null);
      throw err;
    }
    await notifyTripCancelled(shipmentTrip.id, req.user, `Booking ${row.number} cancelled: ${reason}`).catch(() => null);
    shipmentCancelled = shipmentTrip.shipmentNumber || shipmentTrip.number;
  }

  const updated = await prisma.truckBooking.findUnique({ where: { id: row.id } });
  // The TC and driver; whoever made the booking; TM / OM.
  await announceBooking(updated, { verb: 'no longer booked' });
  const who = [req.user.firstName, req.user.lastName].filter(Boolean).join(' ') || 'Someone';
  const message = `${who} cancelled ${row.number} — ${row.horseReg} for ${row.clientName || 'the client'}${shipmentCancelled ? ` (shipment ${shipmentCancelled} cancelled too)` : ''}. Reason: ${reason}`;
  const managers = await prisma.user.findMany({ where: { isActive: true, role: { in: ['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'] }, OR: [{ companyId: row.companyId }, { employee: { is: { companyId: row.companyId } } }] }, select: { id: true } }).catch(() => []);
  const tell = new Set([row.createdById, ...managers.map((u) => u.id)].filter((id) => id && id !== req.user.id));
  await Promise.all([...tell].map((userId) => notify({ userId, type: 'FLEET', severity: 'WARNING', title: `Booking ${row.number} cancelled`, message, link: '/fleet/bookings' }).catch(() => null)));
  await logActivity({ userId: req.user.id, action: 'BOOKING_CANCEL', entity: 'TruckBooking', entityId: row.id, metadata: { number: row.number, reason, shipmentCancelled }, ipAddress: req.ip });
  // The truck is free: a booking waiting for it can start.
  await startWaitingBookings({ vehicleId: row.vehicleId }).catch(() => 0);
  res.json({ success: true, data: { ...shape(updated), shipmentCancelled } });
});
