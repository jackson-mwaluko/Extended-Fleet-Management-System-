/*
 * Truck bookings: a truck offered to a client for a coming load.
 *
 *   • one active booking (BOOKED / CONFIRMED) per truck
 *   • picking a truck fills in its hooked trailer, its driver (phone, licence,
 *     passport), the truck / trailer / driver compliance and their documents
 *   • ETA = when the truck is expected to be free of its current route
 *   • the truck's TC and its driver are told about every booking
 *
 * The sheet a client receives keeps the columns of the booking format:
 * Transporter, Horse Reg, Trailer, Driver Name, Phone Number, Driving Licence,
 * Passport No., Type of Trailer, Weight (KG), ETA, Current Location.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { reserveSequenceValue, maxNumericSuffix } from '../../utils/numberSequence.js';
import { OPEN_TRIP_STATUSES, CLOSED_TRIP_STATUSES, assertTruckAvailable } from './tripAvailability.service.js';
import { nextTripNumber, nextShipmentNumber } from './reference.js';
import { evaluateTripCompliance, describeComplianceIssue } from './compliance.service.js';
import { driverDocuments } from './driverDocuments.service.js';
import { currentCard } from './assetCard.service.js';
import { tripPeople } from '../reminder.service.js';
import { notify } from '../notification.service.js';

export const ACTIVE_BOOKING = ['BOOKED', 'CONFIRMED'];
// What the bookings page counts as current: waiting for the truck, or already its shipment.
export const LIVE_BOOKING = [...ACTIVE_BOOKING, 'ALLOCATED'];
export const BOOKING_STATUSES = ['BOOKED', 'CONFIRMED', 'ALLOCATED', 'COMPLETED', 'CANCELLED'];
export const DEFAULT_WEIGHT_KG = 32000;

/** The booking sheet's columns, in the client's order (also the bulk-upload spec). */
export const BOOKING_SPEC = [
  { key: 'transporter', header: 'Transporter', example: 'SSN T GROUP', width: 16 },
  { key: 'horseReg', header: 'Horse Reg', required: true, example: 'T525EUC', aliases: ['Horse', 'Truck', 'Truck Reg', 'Horse Registration'], width: 12 },
  { key: 'trailerReg', header: 'Trailer', example: 'T949EUA', aliases: ['Trailer Reg'], width: 12 },
  { key: 'driverName', header: 'Driver Name', example: 'PAUL STEPHANO MRUMA', aliases: ['Driver'], width: 34 },
  { key: 'driverPhone', header: 'Phone Number', example: '255 782 725 864', aliases: ['Phone', 'Driver Phone'], width: 18 },
  { key: 'licenceNumber', header: 'Driving Licence', example: '4004563055', aliases: ['Drivng Licence', 'Licence', 'License', 'Driving License', 'Licence No'], width: 16 },
  { key: 'passportNumber', header: 'Passport No.', example: 'AB0959999', aliases: ['Passport', 'Passport No', 'Passport Number'], width: 14 },
  { key: 'trailerType', header: 'Type of Trailer', example: 'FLATBED', aliases: ['Trailer Type', 'Type of trailer'], width: 16 },
  { key: 'weightKg', header: 'Weight (KG)', example: '32,000kg', aliases: ['Weight(KG)', 'Weight', 'Weight KG'], width: 13 },
  { key: 'eta', header: 'ETA', example: '23-Nov-26', aliases: ['ETA2', 'ETA Date', 'Available'], width: 12 },
  { key: 'currentLocation', header: 'Current Location', example: 'Dar es Salaam', aliases: ['Location'], width: 18 },
  { key: 'client', header: 'Client', example: 'ACME MINING', aliases: ['Customer'], width: 18 },
];

const norm = (v) => String(v ?? '').replace(/\s+/g, '').toUpperCase();
const text = (v) => { const t = String(v ?? '').trim(); return t || null; };

/** "32,000kg", "32000", 32000 → 32000; nonsense → null. */
export function parseWeight(value) {
  if (value == null || value === '') return null;
  const n = Number(String(value).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

const MONTHS = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, SEPT: 8, OCT: 9, NOV: 10, DEC: 11 };

/** "23-Nov-26", "23/11/2026", "2026-11-23", a Date or an Excel serial → Date (or null). */
export function parseEta(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const s = String(value).trim();
  if (/^\d{5}(\.\d+)?$/.test(s)) { // Excel serial day
    const d = new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  let m = /^(\d{1,2})[-\s/.]([A-Za-z]{3,4})[-\s/.,]*(\d{2,4})$/.exec(s);
  if (m && MONTHS[m[2].toUpperCase()] != null) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return new Date(Date.UTC(y, MONTHS[m[2].toUpperCase()], Number(m[1]), 8));
  }
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(s);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const d = new Date(Date.UTC(y, Number(m[2]) - 1, Number(m[1]), 8));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** A truck's Transport Coordinator: name, phone and photo. */
export async function coordinatorOf(employeeId) {
  if (!employeeId) return null;
  const e = await prisma.employee.findUnique({ where: { id: employeeId }, select: { id: true, firstName: true, lastName: true, personalPhone: true, profilePhotoUrl: true } }).catch(() => null);
  return e ? { id: e.id, name: [e.firstName, e.lastName].filter(Boolean).join(' '), phone: e.personalPhone || null, photoUrl: e.profilePhotoUrl || null } : null;
}

const driverName = (d) => d?.operationalName || d?.externalName || d?.licenceName || null;
const driverPhone = (d) => d?.operationalPhone || d?.externalPhone || null;

/** The trailer hooked to a truck now. */
async function hookedTrailer(vehicleId) {
  const hook = await prisma.vehicleTrailerAssignment.findFirst({ where: { vehicleId, unassignedAt: null }, orderBy: { assignedAt: 'desc' }, select: { trailerId: true } }).catch(() => null);
  if (hook?.trailerId) return prisma.trailer.findUnique({ where: { id: hook.trailerId } });
  return prisma.trailer.findFirst({ where: { assignedVehicleId: vehicleId, deletedAt: null } }).catch(() => null);
}

async function truckDriver(vehicle) {
  if (vehicle.assignedDriverId) {
    const d = await prisma.driverProfile.findFirst({ where: { id: vehicle.assignedDriverId, deletedAt: null } }).catch(() => null);
    if (d) return d;
  }
  return prisma.driverProfile.findFirst({ where: { assignedVehicleId: vehicle.id, deletedAt: null } }).catch(() => null);
}

/** Truck / trailer / driver compliance for the kind of trip, in plain rows. */
export async function bookingCompliance({ companyId, vehicleId, trailerId, driverId, operation }) {
  const result = await evaluateTripCompliance({ companyId, vehicleId, trailerId, driverId, operation: operation === 'LOCAL' ? 'LOCAL' : 'TRANSIT', gate: 'PREVIEW' }).catch(() => null);
  if (!result) return { checked: false, ready: null, blockers: [], items: [] };
  const row = (b) => ({
    ownerType: b.ownerType, kind: b.kind, status: b.status, reason: b.reason || null,
    expiryDate: b.expiryDate || null, daysLeft: b.daysLeft ?? null, blocksTrip: !!b.blocksTrip,
    message: b.reason ? describeComplianceIssue(b) : null,
  });
  return { checked: true, ready: !!result.eligible, blockers: (result.blockers || []).map(row), items: (result.checked || []).map(row) };
}

/**
 * Everything a booking needs about one truck: its trailer and driver, the
 * compliance and documents of all three, where it is and when it is free.
 */
export async function truckBookingFacts(vehicle, { operation = 'TRANSIT', withDocuments = true } = {}) {
  const [trailer, driver, openTrip, lastTrip, company, active, coordinator] = await Promise.all([
    hookedTrailer(vehicle.id),
    truckDriver(vehicle),
    prisma.trip.findFirst({ where: { vehicleId: vehicle.id, deletedAt: null, status: { in: OPEN_TRIP_STATUSES } }, orderBy: { createdAt: 'desc' }, select: { id: true, number: true, shipmentNumber: true, status: true, expectedArrival: true, destination: true, offloadingPoint: true } }).catch(() => null),
    prisma.trip.findFirst({ where: { vehicleId: vehicle.id, deletedAt: null, status: { notIn: OPEN_TRIP_STATUSES } }, orderBy: { updatedAt: 'desc' }, select: { destination: true, offloadingPoint: true } }).catch(() => null),
    prisma.company.findUnique({ where: { id: vehicle.companyId }, select: { name: true } }).catch(() => null),
    prisma.truckBooking.findFirst({ where: { vehicleId: vehicle.id, status: { in: ACTIVE_BOOKING } }, select: { id: true, number: true, clientName: true, eta: true, status: true } }).catch(() => null),
    coordinatorOf(vehicle.assignedCoordinatorId),
  ]);
  const compliance = await bookingCompliance({ companyId: vehicle.companyId, vehicleId: vehicle.id, trailerId: trailer?.id || null, driverId: driver?.id || null, operation });
  let documents = null;
  if (withDocuments) {
    const [truckCard, trailerCard, driverDocs] = await Promise.all([
      currentCard('VEHICLE', vehicle).catch(() => ({ card: null })),
      trailer ? currentCard('TRAILER', trailer).catch(() => ({ card: null })) : { card: null },
      driver ? driverDocuments(driver).catch(() => []) : [],
    ]);
    documents = {
      truckCard: truckCard.card, trailerCard: trailerCard.card,
      driver: driverDocs.map((d) => ({ type: d.type, number: d.number, expiryDate: d.expiryDate, fileUrl: d.fileUrl, verified: d.verified })),
    };
  }
  // Free when the current trip arrives; idle now otherwise.
  const freeAt = openTrip?.expectedArrival || null;
  const freeWhere = openTrip ? (openTrip.offloadingPoint || openTrip.destination) : (lastTrip?.offloadingPoint || lastTrip?.destination || null);
  return {
    vehicle: { id: vehicle.id, registrationNumber: vehicle.registrationNumber, status: vehicle.status, make: vehicle.make, model: vehicle.model, photoUrl: vehicle.primaryPhotoUrl || null, coordinatorId: vehicle.assignedCoordinatorId || null },
    coordinator,
    trailer: trailer ? { id: trailer.id, registrationNumber: trailer.registrationNumber, trailerType: trailer.trailerType, status: trailer.status, payloadCapacity: trailer.payloadCapacity } : null,
    driver: driver ? { id: driver.id, name: driverName(driver), phone: driverPhone(driver), photoUrl: driver.profilePhotoUrl || null, licenceNumber: driver.licenceNumber, licenceExpiry: driver.licenceExpiry, passportNumber: driver.passportNumber, passportExpiry: driver.passportExpiry, opStatus: driver.opStatus } : null,
    transporter: company?.name || null,
    onTrip: openTrip ? { id: openTrip.id, number: openTrip.shipmentNumber || openTrip.number, status: openTrip.status, expectedArrival: openTrip.expectedArrival, destination: freeWhere } : null,
    suggested: {
      eta: freeAt || new Date(),
      currentLocation: freeWhere,
      trailerType: trailer?.trailerType || null,
      weightKg: DEFAULT_WEIGHT_KG,
    },
    activeBooking: active,
    compliance,
    documents,
  };
}

/**
 * The next booking number for a company: BKG-0001, BKG-0002… Reserved from an
 * atomic per-company counter, so two people booking at once get different
 * numbers instead of both reading the same last number.
 */
export async function nextBookingNumber(companyId) {
  const n = await reserveSequenceValue({ key: `BKG:${companyId}`, seed: () => maxNumericSuffix('truckBooking', 'number', 'BKG-', { where: { companyId } }) });
  return `BKG-${String(n).padStart(4, '0')}`;
}

/**
 * Create one booking (one truck). The retry only covers a number typed in by hand elsewhere.
 * An active booking is checked and created under the truck's row lock, so two
 * people booking the same truck at once cannot both get it (checkTruckFree:
 * false skips the check).
 */
export async function createBooking(data, { checkTruckFree = true } = {}) {
  const active = ACTIVE_BOOKING.includes(data.status || 'BOOKED');
  for (let attempt = 0; attempt < 5; attempt++) {
    const number = await nextBookingNumber(data.companyId);
    try {
      if (!checkTruckFree || !active || !data.vehicleId) return await prisma.truckBooking.create({ data: { ...data, number } });
      return await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${data.vehicleId} FOR UPDATE`;
        await assertTruckFree(data.vehicleId, null, tx);
        return tx.truckBooking.create({ data: { ...data, number } });
      });
    } catch (e) {
      if (e?.code !== 'P2002') throw e;
    }
  }
  throw ApiError.conflict('Could not number the booking; try again');
}

/**
 * A truck already on an active booking cannot be booked again. Pass a
 * transaction (after locking the truck's Vehicle row) to make the check hold
 * until that transaction commits.
 */
export async function assertTruckFree(vehicleId, exceptId = null, db = prisma) {
  const taken = await db.truckBooking.findFirst({ where: { vehicleId, status: { in: ACTIVE_BOOKING }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { number: true, clientName: true } });
  if (taken) throw ApiError.conflict(`This truck is already booked on ${taken.number}${taken.clientName ? ` for ${taken.clientName}` : ''}. One truck per booking — cancel or complete that one first.`);
}

const fmtDay = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : 'not set');

/** Tell the truck's TC and its driver about a booking. Returns how many were told. */
export async function announceBooking(booking, { verb = 'booked' } = {}) {
  const vehicle = await prisma.vehicle.findUnique({ where: { id: booking.vehicleId }, select: { assignedCoordinatorId: true } }).catch(() => null);
  const people = await tripPeople({ driverId: booking.driverId, coordinatorId: vehicle?.assignedCoordinatorId || null });
  const client = booking.clientName ? ` for ${booking.clientName}` : '';
  const where = booking.currentLocation ? ` at ${booking.currentLocation}` : '';
  const sends = [];
  if (people.coordinatorUserId) {
    sends.push(notify({
      userId: people.coordinatorUserId, type: 'FLEET', severity: 'INFO',
      title: `Truck ${booking.horseReg} ${verb}${client}`,
      message: `${booking.number}: ${booking.horseReg}${booking.trailerReg ? ` / ${booking.trailerReg}` : ''}${booking.driverName ? ` with ${booking.driverName}` : ''} is ${verb}${client}. Expected free ${fmtDay(booking.eta)}${where}.`,
      link: `/fleet/vehicles/${booking.vehicleId}/360`,
    }).catch(() => null));
  }
  if (people.driverUserId && people.driverUserId !== people.coordinatorUserId) {
    sends.push(notify({
      userId: people.driverUserId, type: 'FLEET', severity: 'INFO',
      title: `Your truck ${booking.horseReg} is ${verb}${client}`,
      message: `Booking ${booking.number}: your truck is expected to be ready on ${fmtDay(booking.eta)}${where}. Your TC will share the details.`,
      link: '/fleet/driver',
    }).catch(() => null));
  }
  await Promise.all(sends);
  return sends.length;
}

/** The figures on the bookings dashboard. */
export function bookingSummary(rows, now = new Date()) {
  const active = rows.filter((r) => LIVE_BOOKING.includes(r.status));
  const weekEnd = new Date(now.getTime() + 7 * 86400000);
  const dayEnd = new Date(now); dayEnd.setUTCHours(23, 59, 59, 999);
  return {
    total: rows.length,
    active: active.length,
    confirmed: rows.filter((r) => r.status === 'CONFIRMED').length,
    allocated: rows.filter((r) => r.status === 'ALLOCATED').length,
    freeNow: active.filter((r) => !r.eta || new Date(r.eta) <= dayEnd).length,
    freeThisWeek: active.filter((r) => r.eta && new Date(r.eta) > dayEnd && new Date(r.eta) <= weekEnd).length,
    notReady: active.filter((r) => r.compliance && r.compliance.ready === false).length,
    cancelled: rows.filter((r) => r.status === 'CANCELLED').length,
    clients: new Set(active.map((r) => r.clientId || r.clientName).filter(Boolean)).size,
  };
}

/** Match an uploaded row to the fleet. Exported for the tests. */
export function matchBookingRow(row, { vehiclesByReg, trailersByReg, driversByLicence, driversByName, bookedVehicleIds, seenRegs }) {
  const problems = [];
  const notes = [];
  const reg = norm(row.horseReg);
  const vehicle = vehiclesByReg.get(reg) || null;
  if (!vehicle) problems.push(`Truck ${row.horseReg} is not in the fleet`);
  else if (bookedVehicleIds.has(vehicle.id)) problems.push(`${vehicle.registrationNumber} is already on an active booking`);
  if (reg && seenRegs.has(reg)) problems.push(`${row.horseReg} appears twice in the file — one truck per booking`);
  seenRegs.add(reg);
  const trailer = row.trailerReg ? trailersByReg.get(norm(row.trailerReg)) || null : null;
  if (row.trailerReg && !trailer) notes.push(`Trailer ${row.trailerReg} is not in the fleet — kept as typed`);
  const driver = (row.licenceNumber && driversByLicence.get(norm(row.licenceNumber)))
    || (row.driverName && driversByName.get(norm(row.driverName))) || null;
  if ((row.driverName || row.licenceNumber) && !driver) notes.push('Driver not found in the fleet — kept as typed');
  const eta = parseEta(row.eta);
  if (row.eta && !eta) problems.push(`ETA "${row.eta}" is not a date`);
  return {
    row: row.__row, horseReg: vehicle?.registrationNumber || text(row.horseReg), vehicleId: vehicle?.id || null, companyId: vehicle?.companyId || null,
    trailerId: trailer?.id || null, driverId: driver?.id || null,
    values: {
      transporter: text(row.transporter), trailerReg: trailer?.registrationNumber || text(row.trailerReg), trailerType: text(row.trailerType) || trailer?.trailerType || null,
      driverName: text(row.driverName) || driverName(driver), driverPhone: text(row.driverPhone) || driverPhone(driver),
      licenceNumber: text(row.licenceNumber) || driver?.licenceNumber || null, passportNumber: text(row.passportNumber) || driver?.passportNumber || null,
      weightKg: parseWeight(row.weightKg) ?? DEFAULT_WEIGHT_KG, eta: eta ? eta.toISOString() : null, currentLocation: text(row.currentLocation), client: text(row.client),
    },
    status: problems.length ? 'ERROR' : notes.length ? 'WARN' : 'OK',
    messages: [...problems, ...notes],
  };
}

// ── Compliance on booked trucks ─────────────────────────────────────────────
// A booked truck must be able to load on its ETA. Every truck, trailer or
// driver document that is missing, expired, not dispatchable, or runs out
// before ETA + EXPIRY_WINDOW_DAYS is a problem. Compliance, the TC, TM / OM and
// the driver are told once per change in the list of problems.

export const EXPIRY_WINDOW_DAYS = 30;
const OWNER_WORD = { VEHICLE: 'Truck', TRAILER: 'Trailer', DRIVER: 'Driver' };
const prettyKind = (k) => String(k || 'document').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

/** The compliance problems of a booking, in words. Exported for the tests. */
export function bookingComplianceIssues(compliance, eta, now = new Date()) {
  const items = [...(compliance?.items || []), ...(compliance?.blockers || [])];
  const by = new Map();
  const limit = new Date((eta ? new Date(eta) : now).getTime() + EXPIRY_WINDOW_DAYS * 86400000);
  for (const it of items) {
    const key = `${it.ownerType}:${it.kind}`;
    if (by.has(key)) continue;
    const expiry = it.expiryDate ? new Date(it.expiryDate) : null;
    const reason = String(it.reason || '').toUpperCase();
    let problem = null;
    if (!expiry && (reason.includes('MISSING') || it.status !== 'OK')) problem = 'missing';
    else if (expiry && expiry < now) problem = `expired ${fmtDay(expiry)}`;
    else if (expiry && expiry <= limit) problem = `expires ${fmtDay(expiry)}`;
    else if (it.status && it.status !== 'OK') problem = reason ? reason.replace(/_/g, ' ').toLowerCase() : 'not valid for dispatch';
    if (problem) by.set(key, { key, ownerType: it.ownerType, kind: it.kind, problem, text: `${OWNER_WORD[it.ownerType] || it.ownerType} ${prettyKind(it.kind)}: ${problem}` });
  }
  return [...by.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/**
 * Paperwork a booked truck should have on file, whether or not a compliance
 * rule asks for it: the truck and trailer registration cards, and the driver's
 * licence and passport (passport on Transit bookings) — the number and an
 * uploaded scan, valid past the ETA. Exported for the tests.
 */
export function documentIssues({ trailer, driver, truckCard, trailerCard, driverDocs = [], operation, eta, now = new Date() }) {
  const out = [];
  const add = (key, ownerType, problem, text, link) => out.push({ key, ownerType, kind: key.split(':')[1], problem, text, link });
  const limit = new Date((eta ? new Date(eta) : now).getTime() + EXPIRY_WINDOW_DAYS * 86400000);
  const card = (who, ownerType, c) => {
    if (!c) add(`${ownerType}:REGISTRATION_CARD`, ownerType, 'missing', `${who} registration card: missing — upload it if you have it`);
    else if (!c.fileUrl) add(`${ownerType}:REGISTRATION_CARD`, ownerType, 'no file', `${who} registration card: no scan uploaded — upload it if you have it`);
  };
  card('Truck', 'VEHICLE', truckCard);
  if (!trailer) add('TRAILER:NONE', 'TRAILER', 'none', 'No trailer hooked to the truck');
  else card('Trailer', 'TRAILER', trailerCard);
  if (!driver) {
    add('DRIVER:NONE', 'DRIVER', 'none', 'No driver assigned to the truck');
    return out;
  }
  const docs = [['DRIVING_LICENCE', 'Driver licence']];
  if (operation !== 'LOCAL') docs.push(['PASSPORT', 'Driver passport']);
  for (const [type, label] of docs) {
    const d = driverDocs.find((x) => x.type === type);
    const expiry = d?.expiryDate ? new Date(d.expiryDate) : null;
    if (!d?.number && !d?.fileUrl) add(`DRIVER:${type}`, 'DRIVER', 'missing', `${label}: missing — upload it if you have it`);
    else if (!d.fileUrl) add(`DRIVER:${type}`, 'DRIVER', 'no file', `${label} ${d.number}: no scan uploaded — upload it if you have it`);
    else if (expiry && expiry < now) add(`DRIVER:${type}`, 'DRIVER', `expired ${fmtDay(expiry)}`, `${label}: expired ${fmtDay(expiry)}`);
    else if (expiry && expiry <= limit) add(`DRIVER:${type}`, 'DRIVER', `expires ${fmtDay(expiry)}`, `${label}: expires ${fmtDay(expiry)}`);
  }
  return out;
}

/** Load what documentIssues needs for a booking, from the fleet as it is now. */
export async function bookingDocumentIssues(booking) {
  const [vehicle, trailer, driver] = await Promise.all([
    prisma.vehicle.findUnique({ where: { id: booking.vehicleId } }).catch(() => null),
    booking.trailerId ? prisma.trailer.findUnique({ where: { id: booking.trailerId } }).catch(() => null) : null,
    booking.driverId ? prisma.driverProfile.findUnique({ where: { id: booking.driverId } }).catch(() => null) : null,
  ]);
  if (!vehicle) return [];
  const [truckCard, trailerCard, driverDocs] = await Promise.all([
    currentCard('VEHICLE', vehicle).then((r) => r.card).catch(() => null),
    trailer ? currentCard('TRAILER', trailer).then((r) => r.card).catch(() => null) : null,
    driver ? driverDocuments(driver).catch(() => []) : [],
  ]);
  return documentIssues({ trailer, driver, truckCard, trailerCard, driverDocs, operation: booking.operation, eta: booking.eta });
}

async function managersOf(companyId) {
  return prisma.user.findMany({
    where: { isActive: true, role: { in: ['TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'] }, OR: [{ companyId }, { employee: { is: { companyId } } }] },
    select: { id: true },
  }).catch(() => []);
}

/** Tell Compliance, the TC, TM / OM and the driver about a booked truck's documents. Returns how many were told. */
export async function alertBookingCompliance(booking, issues) {
  if (!issues.length) return 0;
  const { complianceRecipients } = await import('./complianceIntake.service.js');
  const vehicle = await prisma.vehicle.findUnique({ where: { id: booking.vehicleId }, select: { assignedCoordinatorId: true } }).catch(() => null);
  const [compliance, managers, people] = await Promise.all([
    complianceRecipients(booking.companyId),
    managersOf(booking.companyId),
    tripPeople({ driverId: booking.driverId, coordinatorId: vehicle?.assignedCoordinatorId || null }),
  ]);
  const client = booking.clientName || 'a client';
  const list = issues.map((i) => i.text).join(' · ');
  const base = `${booking.horseReg}${booking.trailerReg ? ` / ${booking.trailerReg}` : ''} is booked for ${client} (${booking.number}) and expected to load on ${fmtDay(booking.eta)}.`;
  const sends = new Map();
  const add = (userId, link, message) => { if (userId && !sends.has(userId)) sends.set(userId, { link, message }); };
  // Paperwork about the driver is uploaded on the driver's page; the rest on the truck's.
  const driverOnly = issues.every((i) => i.ownerType === 'DRIVER');
  const where = driverOnly && booking.driverId ? `/fleet/drivers/${booking.driverId}/360` : `/fleet/vehicles/${booking.vehicleId}/360`;
  for (const u of compliance) add(u.id, where, `${base} Please check, renew or upload before the ETA: ${list}.`);
  for (const u of managers) add(u.id, '/fleet/bookings', `${base} To sort out: ${list}.`);
  add(people.coordinatorUserId, where, `${base} Upload or renew before loading if you have them, or follow up with Compliance: ${list}.`);
  add(people.driverUserId, '/fleet/driver', `Your truck ${booking.horseReg} is booked for ${client} to load on ${fmtDay(booking.eta)}. Documents to sort out (bring or upload them if you have them): ${list}.`);
  await Promise.all([...sends.entries()].map(([userId, m]) => notify({
    userId, type: 'FLEET', severity: 'ACTION_REQUIRED',
    title: `Booked truck ${booking.horseReg}: ${issues.length} document${issues.length === 1 ? '' : 's'} to sort out before loading`,
    message: m.message, link: m.link,
  }).catch(() => null)));
  return sends.size;
}

/**
 * Check one booking's compliance now: keep the result on the booking and tell
 * people when the problems differ from what they were last told.
 */
export async function checkBookingCompliance(booking, { force = false } = {}) {
  if (!ACTIVE_BOOKING.includes(booking.status)) return { issues: [], alerted: 0 };
  const compliance = await bookingCompliance({ companyId: booking.companyId, vehicleId: booking.vehicleId, trailerId: booking.trailerId, driverId: booking.driverId, operation: booking.operation });
  const docs = await bookingDocumentIssues(booking).catch(() => []);
  // Rule problems first; a paperwork problem on the same document adds the "upload it" advice.
  const seen = new Set();
  const issues = [...bookingComplianceIssues(compliance, booking.eta), ...docs]
    .filter((i) => { const k = `${i.key}|${i.problem}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => a.key.localeCompare(b.key));
  const key = issues.map((i) => `${i.key}=${i.problem}`).join('|') || null;
  const data = { compliance: { ready: compliance.ready, blockers: compliance.blockers, issues: issues.map((i) => i.text) } };
  let alerted = 0;
  if (key && (force || key !== booking.complianceAlertKey)) {
    // Claim the alert first: only the run that moves the key from what it read
    // sends it, so two checks at once tell people once.
    const claimed = await prisma.truckBooking.updateMany({
      where: { id: booking.id, complianceAlertKey: booking.complianceAlertKey ?? null },
      data: { complianceAlertKey: key, complianceAlertedAt: new Date() },
    }).catch(() => ({ count: 0 }));
    if (claimed.count === 1) alerted = await alertBookingCompliance(booking, issues);
  } else if (!key && booking.complianceAlertKey) {
    data.complianceAlertKey = null;
  }
  await prisma.truckBooking.update({ where: { id: booking.id }, data }).catch(() => null);
  return { issues, alerted };
}

// ── Booking → trip ──────────────────────────────────────────────────────────

/** The truck now has a trip: its active booking becomes ALLOCATED and points at the trip. */
export async function linkBookingToTrip(trip) {
  if (!trip?.vehicleId) return null;
  const booking = await prisma.truckBooking.findFirst({ where: { vehicleId: trip.vehicleId, status: { in: ACTIVE_BOOKING } }, orderBy: { createdAt: 'desc' } }).catch(() => null);
  if (!booking) return null;
  // Only while the booking is still active: two links at once move it once.
  const moved = await prisma.truckBooking.updateMany({
    where: { id: booking.id, status: { in: ACTIVE_BOOKING } },
    data: { status: 'ALLOCATED', tripId: trip.id, tripNumber: trip.shipmentNumber || trip.number || null, allocatedAt: new Date() },
  }).catch(() => ({ count: 0 }));
  const updated = moved.count === 1 ? await prisma.truckBooking.findUnique({ where: { id: booking.id } }).catch(() => null) : null;
  if (updated && booking.clientId && trip.clientId && booking.clientId !== trip.clientId) {
    // Different client on the trip: say so to whoever booked it.
    if (booking.createdById) {
      await notify({ userId: booking.createdById, type: 'FLEET', severity: 'WARNING', title: `${booking.horseReg} went on a trip for another client`, message: `${booking.number} was booked for ${booking.clientName}; the truck is now on ${updated.tripNumber}.`, link: '/fleet/bookings' }).catch(() => null);
    }
  }
  return updated;
}

/**
 * Bookings whose truck has since been put on a trip (allocated at any point,
 * not only when the trip was created): link them. Returns how many.
 */
export async function linkBookedTrips(where = {}) {
  const active = await prisma.truckBooking.findMany({ where: { ...where, status: { in: ACTIVE_BOOKING } }, select: { id: true, vehicleId: true, createdAt: true } }).catch(() => []);
  if (!active.length) return 0;
  const trips = await prisma.trip.findMany({
    where: { vehicleId: { in: active.map((b) => b.vehicleId) }, deletedAt: null, status: { in: OPEN_TRIP_STATUSES } },
    select: { id: true, vehicleId: true, number: true, shipmentNumber: true, clientId: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
  }).catch(() => []);
  let linked = 0;
  for (const b of active) {
    // A trip opened after the booking was made (the one it was on when booked is what the ETA is about).
    const trip = trips.find((t) => t.vehicleId === b.vehicleId && t.createdAt >= b.createdAt);
    if (trip && await linkBookingToTrip(trip)) linked++;
  }
  return linked;
}

/** Daily: link bookings that became trips, then check every active booking's compliance. */
export async function runBookingSweep() {
  const finished = await finishEndedBookings();
  const started = await startWaitingBookings();
  const linked = await linkBookedTrips();
  const active = await prisma.truckBooking.findMany({ where: { status: { in: ACTIVE_BOOKING } } }).catch(() => []);
  let alerted = 0;
  for (const b of active) alerted += (await checkBookingCompliance(b).catch(() => ({ alerted: 0 }))).alerted;
  return { finished, started, linked, checked: active.length, alerted };
}

// ── A booking is the trip ───────────────────────────────────────────────────
// Booking a truck allocates it to the client: a cargo shipment (ALLOCATED) is
// opened with the truck, trailer, driver and TC — no second trip to create.
// The route, places and cargo are added later by the TC. A truck still on its
// current trip waits: its shipment opens the moment that trip closes.

/** The client record for a booking (a typed new name becomes a client). */
async function bookingClientId(booking) {
  if (booking.clientId) return booking.clientId;
  const name = String(booking.clientName || '').trim();
  if (!name) return null;
  // Find-or-create under the company's row lock, so two bookings typing the
  // same new client name make one client.
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "Company" WHERE id = ${booking.companyId} FOR UPDATE`;
    const found = await tx.client.findFirst({ where: { companyId: booking.companyId, deletedAt: null, name: { equals: name, mode: 'insensitive' } }, select: { id: true } });
    if (found) return found.id;
    const made = await tx.client.create({ data: { companyId: booking.companyId, name } });
    return made.id;
  }).catch(() => null);
}

/** Does a shipment still need its route details? Exported for the tests. */
export function needsRouteDetails(trip) {
  return Boolean(trip) && (!trip.loadingLocationId || !trip.destinationLocationId || !trip.cargoTypeId);
}

/**
 * Open the booked truck's shipment now, if the truck is free. Returns
 * { trip } when opened, { waitingFor } when the truck is still on a trip.
 */
export async function startBookedTrip(booking, actorId = null) {
  if (!booking || booking.tripId || !ACTIVE_BOOKING.includes(booking.status)) return { trip: null };
  const busy = await prisma.trip.findFirst({
    where: { vehicleId: booking.vehicleId, deletedAt: null, status: { notIn: CLOSED_TRIP_STATUSES } },
    select: { id: true, number: true, shipmentNumber: true, status: true, expectedArrival: true },
    orderBy: { createdAt: 'asc' },
  }).catch(() => null);
  if (busy) return { trip: null, waitingFor: busy };

  const [vehicle, clientId] = await Promise.all([
    prisma.vehicle.findUnique({ where: { id: booking.vehicleId }, select: { assignedCoordinatorId: true, registrationNumber: true } }).catch(() => null),
    bookingClientId(booking),
  ]);
  const [number, shipmentNumber] = await Promise.all([nextTripNumber(), nextShipmentNumber(booking.companyId)]);
  let trip;
  try {
    trip = await prisma.$transaction(async (tx) => {
      // The same one-open-trip-per-truck rule every other way of creating a trip follows.
      await assertTruckAvailable(tx, { vehicleId: booking.vehicleId });
      const t = await tx.trip.create({
        data: {
          number, shipmentNumber, companyId: booking.companyId, tripKind: 'CARGO_MOVEMENT', status: 'ALLOCATED',
          clientId, vehicleId: booking.vehicleId, trailerId: booking.trailerId || null, driverId: booking.driverId || null,
          coordinatorId: vehicle?.assignedCoordinatorId || null,
          allocationDate: new Date(), expectedLoadingAt: booking.eta || null,
          complianceOperation: booking.operation === 'LOCAL' ? 'LOCAL' : 'TRANSIT',
          comment: `Booked truck ${booking.number}${booking.clientName ? ` for ${booking.clientName}` : ''} — route details to be added by the TC`,
          createdById: actorId || booking.createdById || null, updatedById: actorId || booking.createdById || null,
        },
      });
      await tx.tripStatusHistory.create({ data: { tripId: t.id, fromStatus: null, toStatus: 'ALLOCATED', changedById: actorId || booking.createdById || null, reason: `Allocated from booking ${booking.number}` } });
      return t;
    }, { maxWait: 10000, timeout: 20000 });
  } catch (e) {
    // Someone put the truck on a trip in the meantime: the booking waits for it.
    if (e?.statusCode === 409 || e?.status === 409) return { trip: null };
    throw e;
  }

  await prisma.truckBooking.update({
    where: { id: booking.id },
    data: { status: 'ALLOCATED', tripId: trip.id, tripNumber: shipmentNumber, allocatedAt: new Date(), ...(clientId && !booking.clientId ? { clientId } : {}) },
  }).catch(() => null);

  // The TC completes the route; the driver knows the load is coming.
  const people = await tripPeople({ driverId: booking.driverId, coordinatorId: vehicle?.assignedCoordinatorId || null });
  const when = fmtDay(booking.eta);
  const sends = [];
  if (people.coordinatorUserId) {
    sends.push(notify({
      userId: people.coordinatorUserId, type: 'FLEET', severity: 'ACTION_REQUIRED',
      title: `Add the route for ${shipmentNumber} — ${booking.horseReg} booked for ${booking.clientName || 'a client'}`,
      message: `Booking ${booking.number} is now shipment ${shipmentNumber}, allocated to ${booking.horseReg}, to load on ${when}. Add the route, loading point, destination and cargo type — no need to create another trip.`,
      link: `/fleet/trips?shipment=${trip.id}`,
    }).catch(() => null));
  }
  if (people.driverUserId && people.driverUserId !== people.coordinatorUserId) {
    sends.push(notify({
      userId: people.driverUserId, type: 'FLEET', severity: 'INFO',
      title: `New load: ${shipmentNumber} for ${booking.clientName || 'a client'}`,
      message: `Your truck ${booking.horseReg} is allocated to ${booking.clientName || 'a client'} (${shipmentNumber}), to load on ${when}. Your TC will share the route.`,
      link: '/fleet/driver',
    }).catch(() => null));
  }
  await Promise.all(sends);
  return { trip };
}

/** Bookings whose truck has become free since: open their shipments. Returns how many. */
export async function startWaitingBookings(where = {}) {
  const waiting = await prisma.truckBooking.findMany({ where: { ...where, status: { in: ACTIVE_BOOKING }, tripId: null }, orderBy: { createdAt: 'asc' } }).catch(() => []);
  let started = 0;
  for (const b of waiting) {
    const r = await startBookedTrip(b).catch(() => ({ trip: null }));
    if (r.trip) started++;
  }
  return started;
}


// ── Closing a booking ───────────────────────────────────────────────────────
// A booking ends with its shipment: closed or completed → COMPLETED,
// cancelled → CANCELLED. Done when the trip closes, and swept for any trip
// closed some other way (driver updates, imports, a TC closing it later).

/** What a booking becomes when its trip has ended, or null while it runs. Exported for the tests. */
export function bookingOutcome(tripStatus) {
  const s = String(tripStatus || '').toUpperCase();
  if (s === 'CLOSED' || s === 'COMPLETED') return 'COMPLETED';
  if (s === 'CANCELLED') return 'CANCELLED';
  return null;
}

/** Finish the bookings of ended trips. Returns how many. */
export async function finishEndedBookings(where = {}) {
  const live = await prisma.truckBooking.findMany({ where: { ...where, status: 'ALLOCATED', tripId: { not: null } }, select: { id: true, tripId: true, tripNumber: true } }).catch(() => []);
  if (!live.length) return 0;
  const trips = await prisma.trip.findMany({ where: { id: { in: live.map((b) => b.tripId) } }, select: { id: true, status: true, deletedAt: true } }).catch(() => []);
  const tripOf = new Map(trips.map((t) => [t.id, t]));
  let done = 0;
  for (const b of live) {
    const t = tripOf.get(b.tripId);
    const outcome = t?.deletedAt ? 'CANCELLED' : bookingOutcome(t?.status);
    if (!outcome) continue;
    await prisma.truckBooking.update({
      where: { id: b.id },
      data: outcome === 'COMPLETED'
        ? { status: 'COMPLETED' }
        : { status: 'CANCELLED', cancelReason: `Shipment ${b.tripNumber || ''} ${t?.deletedAt ? 'removed' : 'cancelled'}`.replace(/\s+/g, ' ').trim() },
    }).catch(() => null);
    done++;
  }
  return done;
}

export { norm as normReg };
