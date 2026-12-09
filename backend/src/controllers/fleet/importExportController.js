import ExcelJS from 'exceljs';
import multer from 'multer';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { fleetScopeWhere, canAccessFleetCompany } from '../../utils/fleetAccess.js';
import { ensureQr } from '../../services/fleet/qr.service.js';
import { buildTemplateWorkbook, parseSheetRows } from '../../services/importWorkbook.service.js';
import { loadBrand } from '../../utils/companyBrand.js';
import tripSvc from '../../services/fleet/trip.service.js';
import { normalizeFleetIdentifier, syncFleetAssetIdentity } from '../../services/fleet/assetIdentity.service.js';
import { assertCoordinatorCapacity } from '../../services/fleet/capacity.service.js';
import { resolveOrCreateCoordinatorFromImport } from '../../services/fleet/driverIdentity.service.js';
import { pushExternalDriverToHr, nextDriverCode } from './registryController.js';
import { resolveCoordinatorById, resolveCoordinatorEmploymentId, resolveCoordinatorFromSheet } from '../../services/fleet/coordinatorImportIdentity.js';
import { formatPhone } from '../../utils/phone.js';
import { formatPersonName } from '../../utils/personName.js';
import { resolveImportClient } from '../../services/fleet/cargoImport.service.js';
import { loadFleetRegistrationIndex } from '../../services/fleet/opsImport.service.js';
import { deliverImportResult, wantsImportProgressStream, startImportProgressStream } from '../../services/importProgress.service.js';
import { acquireImportLock, acquireImportLockDb } from '../../services/fleet/importLock.service.js';
import { describeDriverImportError, describeNameNearMiss, findIndistinguishableDriver, isPlaceholderDriverName } from '../../services/fleet/driverDuplicate.service.js';
import { buildPlateIndex, buildSimilarityIndex, describeNewPlate, isPlaceholderPlate, nearbyPlates, normalizePlate } from '../../services/fleet/plateSanity.service.js';

/* ─────────────────────────────────────────────────────────────────────────────
 * Fleet bulk import / export.
 *
 * Three flows are supported:
 *   • vehicles  — bulk-add trucks
 *   • trailers  — bulk-add trailers
 *   • sets      — "complete sets": truck + hooked trailer + driver (phone,
 *                 licence, documents) in a single row, so a whole rig is
 *                 provisioned and hooked up in one import.
 *
 * Every flow is driven by a column *spec* that also generates the downloadable
 * Excel template, so the sheet the user fills in can never drift from the parser.
 * ──────────────────────────────────────────────────────────────────────────── */

// ── Column specifications ────────────────────────────────────────────────────
const VEHICLE_SPEC = [
  { key: 'registrationNumber', header: 'Registration', required: true, example: 'T123ABC', note: 'Primary truck identifier. Unique across trucks and trailers in the selected company after normalization.' },
  { key: 'make', header: 'Make', example: 'Scania', note: 'Manufacturer.' },
  { key: 'model', header: 'Model', example: 'R500', note: 'Model / variant.' },
  { key: 'year', header: 'Year', example: 2022, note: 'Manufacture year (number).' },
  { key: 'chassisNumber', header: 'Chassis Number', example: 'XLER5X20009', note: 'VIN / chassis number.' },
  { key: 'engineNumber', header: 'Engine Number', example: 'DC13-889', note: 'Engine number.' },
  { key: 'ownerName', header: 'Owner', example: 'SSN Group', note: 'Registered owner, lessor or hiring company.' },
  { key: 'ownershipType', header: 'Ownership', example: 'OWNED', note: 'OWNED, LEASED, RENTED or CONTRACTED.' },
  { key: 'fuelType', header: 'Fuel', example: 'DIESEL', note: 'DIESEL, PETROL, ELECTRIC, HYBRID or GAS.' },
  { key: 'tankCapacity', header: 'Tank (L)', example: 700, note: 'Fuel tank capacity in litres (number).' },
  { key: 'kmPerLitre', header: 'Km/Litre', example: 2.8, note: 'Standard fuel consumption (number).' },
  { key: 'payloadCapacity', header: 'Payload (kg)', example: 28000, note: 'Rated payload in kg (number).' },
];

const TRAILER_SPEC = [
  { key: 'registrationNumber', header: 'Registration', required: true, example: 'TRL101AA', note: 'Primary trailer identifier. Unique across trucks and trailers in the selected company after normalization.' },
  { key: 'trailerType', header: 'Type', example: 'FLATBED', note: 'FLATBED, TANKER, CURTAIN_SIDE, LOWBED, TIPPER, CONTAINER…' },
  { key: 'make', header: 'Make', example: 'Afrit', note: 'Manufacturer.' },
  { key: 'model', header: 'Model', example: 'Heavy Duty', note: 'Model / variant.' },
  { key: 'year', header: 'Year', example: 2021, note: 'Manufacture year (number).' },
  { key: 'chassisNumber', header: 'Chassis Number', example: 'TRL-556677', note: 'Chassis number.' },
  { key: 'ownerName', header: 'Owner', example: 'SSN Group', note: 'Registered owner, lessor or hiring company.' },
  { key: 'ownershipType', header: 'Ownership', example: 'OWNED', note: 'OWNED, LEASED, RENTED or CONTRACTED.' },
  { key: 'axles', header: 'Axles', example: 3, note: 'Number of axles (number).' },
  { key: 'payloadCapacity', header: 'Payload (kg)', example: 30000, note: 'Rated payload in kg (number).' },
];

// The "complete set" — a whole rig on one row. Registrations are the keys.
const SET_SPEC = [
  { key: 'truckRegistration', header: 'Truck', required: true, aliases: ['Truck Registration', 'Truck ID', 'Truck ID (Registration)', 'Horse No.', 'Horse No', 'Horse Number', 'Reg No', 'Reg Number', 'Vehicle Registration', 'Truck No', 'Truck No.'], example: 'T123ABC', note: 'Primary truck registration. Created only if new; existing trucks are matched and missing details are updated.' },
  { key: 'trailerRegistration', header: 'Trailer', aliases: ['Trailer Registration'], example: 'TRL101AA', note: 'Trailer registration to create/match and hook. Existing trailers are updated/reassigned rather than rejected. Leave blank for no trailer.' },
  { key: 'driverName', header: 'Driver Name', aliases: ['Name', 'Full Name', 'Driver', "Driver's Name", 'Driver Full Name', 'Driver Fullname'], example: 'John Mushi', note: 'Driver full name. Matched to an existing employee by name/phone, else added as an external driver.' },
  { key: 'driverPhone', header: 'Phone Number', aliases: ['Driver Phone', 'Driver Phone Number', 'Driver Mobile', 'Mobile Number', 'Phone', 'Mobile'], example: '0712345678', note: 'Driver mobile number.' },
  { key: 'licenceNumber', header: 'Licence Number', aliases: ['Driving Licence', 'Driving License', 'Driving Licence Number', 'Driving License Number', 'Driver Licence Number', 'Driver License Number', 'License Number', 'Drivng Licence'], example: 'DL-4455667', note: 'Driving licence number.' },
  { key: 'passportNumber', header: 'Passport Number', aliases: ['Passport No.', 'Passport No', 'Passport #', 'Driver Passport Number'], example: 'AB123456', note: 'For cross-border drivers.' },
  { key: 'truckMake', header: 'Truck Make', example: 'Scania', note: 'Truck manufacturer.' },
  { key: 'truckOwnerName', header: 'Truck Owner', aliases: ['Owner', 'Ownership'], example: 'SSN Group', note: 'Registered truck owner.' },
  { key: 'trailerType', header: 'Trailer Type', example: 'FLATBED', note: 'FLATBED, TANKER, CURTAIN_SIDE, LOWBED, TIPPER, CONTAINER, etc.' },
  { key: 'trailerOwnerName', header: 'Trailer Owner', example: 'SSN Group', note: 'Registered trailer owner.' },
  { key: 'licenceClass', header: 'Licence Class', example: 'C+E', note: 'Licence class/category.' },
  { key: 'licenceExpiry', header: 'Licence Expiry', example: '2027-06-30', note: 'Licence expiry date (YYYY-MM-DD).' },
  { key: 'nationality', header: 'Nationality', example: 'Tanzanian', note: 'Driver nationality.' },
  { key: 'passportExpiry', header: 'Passport Expiry', example: '2029-01-15', note: 'Passport expiry date (YYYY-MM-DD).' },
  { key: 'documents', header: 'Documents', example: 'DRIVING_LICENCE:DL-4455667:2027-06-30 | MEDICAL_CERTIFICATE::2026-12-31', note: 'Optional. One or more docs separated by " | ", each as TYPE:number:expiry.' },
];



const TRIP_SPEC = [
  { key: 'truckRegistration', header: 'Truck Registration', required: true, example: 'T123ABC', note: 'Existing truck registration. Driver, trailer and TC are populated from the truck assignment.' },
  { key: 'clientName', header: 'Client Name', required: true, aliases: ['CLIENT NAME', 'Client'], example: 'INSIGHT FREIGHT', note: 'Required. Added to the client register automatically when new (once per name).' },
  { key: 'routeName', header: 'Configured Route', example: 'Dar es Salaam → Lusaka', note: 'Optional route name. If found, origin/destination and planned fuel are populated.' },
  { key: 'origin', header: 'Origin', example: 'Dar es Salaam', note: 'Required when no configured route is supplied.' },
  { key: 'destination', header: 'Destination', example: 'Lusaka', note: 'Required when no configured route is supplied.' },
  { key: 'cargoDescription', header: 'Cargo Description', example: 'General cargo', note: 'Cargo description.' },
  { key: 'fuelAllocationLitres', header: 'Fuel Allocation (L)', example: 580, note: 'Optional. Route planned fuel is used when blank.' },
  { key: 'expectedDeparture', header: 'Expected Departure', example: '2026-08-10 08:00', note: 'Date/time.' },
  { key: 'expectedArrival', header: 'Expected Arrival', example: '2026-08-13 18:00', note: 'Date/time.' },
  { key: 'referenceNumber', header: 'Client / Order Reference', example: 'PO-2026-1044', note: 'Optional customer or order reference.' },
  { key: 'priority', header: 'Priority', example: 'NORMAL', note: 'LOW, NORMAL, HIGH or URGENT.' },
  { key: 'specialInstructions', header: 'Special Instructions', example: 'Call client one hour before arrival', note: 'Optional instructions.' },
];

// Bulk-add drivers on their own (no truck/trailer). Matches an existing employee
// by phone or name; otherwise creates an external driver (if the company allows).
const DRIVER_SPEC = [
  { key: 'driverName', header: 'Driver Name', required: true, aliases: ['Name', 'Full Name', 'Driver', "Driver's Name", 'Driver Full Name'], example: 'John Mushi', note: 'Full name. Matched to an existing employee by phone or name; otherwise added as an external driver.' },
  { key: 'driverPhone', header: 'Phone', example: '0712345678', note: 'Driver mobile number.' },
  { key: 'licenceNumber', header: 'Licence Number', example: 'DL-4455667', note: 'Driving licence number.' },
  { key: 'licenceClass', header: 'Licence Class', example: 'C+E', note: 'Licence class / category.' },
  { key: 'licenceExpiry', header: 'Licence Expiry', example: '2027-06-30', note: 'Licence expiry (YYYY-MM-DD).' },
  { key: 'nationality', header: 'Nationality', example: 'Tanzanian', note: 'Driver nationality.' },
  { key: 'passportNumber', header: 'Passport Number', example: 'AB123456', note: 'For cross-border drivers.' },
  { key: 'passportExpiry', header: 'Passport Expiry', example: '2029-01-15', note: 'Passport expiry (YYYY-MM-DD).' },
  { key: 'category', header: 'Category', example: 'LOCAL', note: 'LOCAL or CROSS_BORDER (optional).' },
  { key: 'documents', header: 'Documents', example: 'DRIVING_LICENCE:DL-4455667:2027-06-30 | MEDICAL_CERTIFICATE::2026-12-31', note: 'Optional. One or more docs separated by " | ", each as TYPE:number:expiry.' },
];

// A TC's truck sheet: TRUCK | TRAILER | DRIVERS NAME | PHONE | COMMENT.
// The TC is picked on the import screen; every truck in the sheet goes to that
// TC, its trailer is hooked and its driver matched (like a Complete Set). A
// TC Employment ID column is optional, to send one row to a different TC.
const TC_ASSIGN_SPEC = [
  { ...SET_SPEC[0], note: 'Truck registration. Matched to the fleet; a new one is flagged in the preview before it is added.' },
  { ...SET_SPEC[1], note: 'Trailer to hook to this truck. Leave blank to keep the current trailer.' },
  { ...SET_SPEC[2], aliases: [...SET_SPEC[2].aliases, 'Drivers Name', 'Drivers Names', 'Driver Names'], note: 'Driver of this truck. Matched by name or phone; leave blank to keep the current driver.' },
  { key: 'driverPhone', header: 'Phone', aliases: ['Phone Number', 'Driver Phone', 'Driver Phone Number', 'Mobile', 'Mobile Number'], example: '0712345678', note: 'Driver phone number. Replaces the one on file. Format the cells as text.' },
  { ...SET_SPEC[4], aliases: [...SET_SPEC[4].aliases, 'Licence', 'License', 'Licence No', 'Licence No.', 'License No', 'DL Number', 'DL No'], note: 'Driver licence number. Replaces the one on file.' },
  { ...SET_SPEC[5], aliases: [...SET_SPEC[5].aliases, 'Passport'], note: 'Driver passport number. Replaces the one on file.' },
  { key: 'comment', header: 'Comment', aliases: ['Comments', 'Remark', 'Remarks', 'Note', 'Notes'], example: 'Gearbox serviced', note: 'Optional. Saved as a note on the truck.' },
  { key: 'coordinatorName', header: 'TC Name', aliases: ['TC', 'Transport Coordinator', 'TC Names', 'Coordinator', 'Coordinator Name'], example: 'Grace Kimaro', note: 'The TC for this truck, matched to an existing coordinator. Leave the TC columns blank to use the TC picked on the import screen.' },
  { key: 'coordinatorPhone', header: 'TC Phone', aliases: ['TC Phone Number', 'TC Mobile', 'Coordinator Phone'], example: '0755111222', note: 'Optional. The TC\'s registered phone; checked against TC Name. Format the cells as text.' },
  { key: 'coordinatorEmail', header: 'TC Email', aliases: ['TC E-mail', 'Coordinator Email'], example: 'grace.kimaro@company.com', note: 'Optional. The TC\'s login or work email; checked against TC Name.' },
  { key: 'coordinatorEmployeeNo', header: 'TC Employment ID', aliases: ['TC Employee No', 'Employment ID', 'Employee ID', 'TC Employee ID'], example: '', note: 'Optional. Use when two TCs share a name and phone.' },
];

// OPS uses the Complete Sets fields and adds a required TC name per truck.
// TC phone/email are optional and can be used to match or provision the account.
const OPS_SPEC = [
  ...SET_SPEC,
  { key: 'coordinatorName', header: 'TC Name', required: true, aliases: ['TC', 'Transport Coordinator'], example: 'Grace Kimaro', note: 'Required. Matches an existing Transport Coordinator by name, or creates an account if new.' },
  { key: 'coordinatorPhone', header: 'TC Phone', aliases: ['TC Phone Number'], example: '0755111222', note: 'Optional TC phone number.' },
  { key: 'coordinatorEmail', header: 'TC Email', example: 'grace.kimaro@company.com', note: 'Optional TC login email.' },
];

const SPECS = { vehicles: VEHICLE_SPEC, trailers: TRAILER_SPEC, sets: SET_SPEC, trips: TRIP_SPEC, drivers: DRIVER_SPEC, 'tc-assignments': TC_ASSIGN_SPEC, ops: OPS_SPEC };
const DOC_TYPES = new Set(['DRIVING_LICENCE', 'PASSPORT', 'VISA', 'NIDA', 'MEDICAL_CERTIFICATE', 'DEFENSIVE_DRIVING', 'DANGEROUS_GOODS', 'CROSS_BORDER_PERMIT', 'EMPLOYMENT_DOC', 'OTHER']);

// ── Small helpers ────────────────────────────────────────────────────────────
const num = (v) => { if (v === '' || v == null) return null; const n = Number(v); return Number.isNaN(n) ? null : n; };
const int = (v) => { const n = num(v); return n == null ? null : Math.trunc(n); };
const date = (v) => { if (!v) return null; const d = v instanceof Date ? v : new Date(v); return Number.isNaN(d.getTime()) ? null : d; };
const upper = (v, fallback = null) => (v ? String(v).trim().toUpperCase() : fallback);
const OWNERSHIP_TYPES = new Set(['OWNED', 'LEASED', 'RENTED', 'CONTRACTED']);
function importedOwnership(ownerType, ownerName) {
  const normalized = upper(ownerType);
  const validType = OWNERSHIP_TYPES.has(normalized);
  return {
    ownershipType: validType ? normalized : 'OWNED',
    ownerName: ownerName || (!validType && normalized ? String(ownerType).trim() : null),
    ownershipTypeSource: validType ? ownerType : null,
  };
}
const comparableImportValue = (value) => value == null || value === '' ? '' : value instanceof Date ? value.getTime() : String(value).trim();
const displayImportValue = (value) => value == null || value === '' ? '(blank)' : value instanceof Date ? value.toISOString().slice(0, 10) : String(value);
const hasImportValue = (value) => value !== null && value !== undefined && String(value).trim() !== '';
function onlyProvidedImportValues(data, sourceByField) {
  const result = { ...data };
  Object.entries(sourceByField).forEach(([field, source]) => { if (!hasImportValue(source)) delete result[field]; });
  return result;
}
function importChangeConfirmations(existing, incoming, labels) {
  return Object.entries(labels).flatMap(([key, label]) => {
    if (!(key in incoming) || comparableImportValue(existing?.[key]) === comparableImportValue(incoming?.[key])) return [];
    return [{ type: label, from: displayImportValue(existing?.[key]), to: displayImportValue(incoming?.[key]) }];
  });
}

async function requireCompany(req) {
  const companyId = req.body.companyId || req.actingCompanyId;
  if (!companyId || companyId === 'ALL') throw ApiError.badRequest('Select a company first (use the company switcher), then import.');
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('You do not have fleet access to this company');
  return companyId;
}

/*
 * Commit imports hold the company's import lock for the whole run; previews
 * never take it, because a preview writes nothing and cannot collide.
 *
 * Without this, an operator whose progress stream died would upload the same
 * sheet again while the first run was still writing. The second run matches
 * against a snapshot taken before the first run's rows existed, so it matches
 * nothing and creates a second copy of every driver. See importLock.service.js.
 */
/*
 * One last look at the live table before an import creates a driver.
 *
 * The in-memory snapshot an import matches against is loaded once, at the
 * start of the run, so it cannot see a driver another process wrote a moment
 * ago. withImportLock() stops two runs overlapping inside one backend process;
 * this covers the rest — a second backend task, a retried request, anything
 * that writes between the snapshot and this row.
 *
 * Only on the create path, so a file of known drivers costs nothing extra.
 */
async function findExistingDriverLive(companyId, { name, phone, licence }) {
  const or = [];
  if (licence) or.push({ licenceNumber: { equals: licence, mode: 'insensitive' } });
  if (phone) or.push({ externalPhone: phone });
  if (name) {
    or.push({ externalName: { equals: name, mode: 'insensitive' } });
    or.push({ licenceName: { equals: name, mode: 'insensitive' } });
    or.push({ operationalName: { equals: name, mode: 'insensitive' } });
  }
  if (!or.length) return null;
  const candidates = await prisma.driverProfile.findMany({
    where: { companyId, deletedAt: null, OR: or },
    select: {
      id: true, employeeId: true, licenceNumber: true, licenceClass: true, licenceName: true,
      licenceExpiry: true, nationality: true, passportNumber: true, passportExpiry: true,
      externalPhone: true, externalName: true, operationalName: true, assignedVehicleId: true,
      assignedCoordinatorId: true,
    },
    take: 5,
  });
  if (candidates.length !== 1) return null; // ambiguous — leave it to the normal rules
  const found = candidates[0];
  if (!name) return found;
  // Never merge two people who merely share a phone or a mistyped licence.
  const key = String(name).trim().toLowerCase().replace(/\s+/g, ' ');
  const names = [found.externalName, found.licenceName, found.operationalName]
    .map((value) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ')).filter(Boolean);
  return names.length === 0 || names.includes(key) ? found : null;
}

async function withImportLock(req, kind, run) {
  const companyId = await requireCompany(req);
  const release = acquireImportLock(companyId, kind, req.user?.id);
  let releaseDb = null;
  try {
    // The in-process lock above can't see another backend process; the
    // database lock row (one conditional UPDATE) covers that.
    releaseDb = await acquireImportLockDb(companyId, kind, req.user?.id);
    return await run(companyId);
  } finally {
    if (releaseDb) await releaseDb();
    release();
  }
}

// Accept rows from either an uploaded spreadsheet (multipart file) or a JSON rows[] body.
async function resolveRows(req, spec) {
  const parsed = req.file?.buffer
    ? await parseSheetRows(req.file.buffer, spec, { filename: req.file.originalname })
    : { rows: Array.isArray(req.body.rows) ? req.body.rows.map((r, i) => ({ __row: i + 2, ...r })) : [], errors: [] };
  // Phones as +255 XXX XXX XXX from the first moment, so matching and previews agree with what is saved.
  for (const row of parsed.rows) {
    for (const key of Object.keys(row)) if (/Phone$/.test(key) && row[key] != null && row[key] !== '') row[key] = formatPhone(row[key]);
    // Driver names tidied to Title Case the same way they are saved.
    if (typeof row.driverName === 'string' && row.driverName.trim()) row.driverName = formatPersonName(row.driverName);
  }
  return parsed;
}

function tickProgress(onProgress, processed, total) {
  if (processed === total || processed % 5 === 0) onProgress?.({ processed, total });
}

function existingVehicleFromIndex(index, registrationNumber) {
  const hit = index.findAssetByRegistration(registrationNumber);
  if (hit?.assetType === 'TRAILER') {
    throw ApiError.conflict(`Registration ${registrationNumber} already belongs to an existing trailer.`);
  }
  return hit?.assetType === 'VEHICLE' ? hit.record : null;
}

function existingTrailerFromIndex(index, registrationNumber) {
  const hit = index.findAssetByRegistration(registrationNumber);
  if (hit?.assetType === 'VEHICLE') {
    throw ApiError.conflict(`Registration ${registrationNumber} already belongs to an existing truck.`);
  }
  return hit?.assetType === 'TRAILER' ? hit.record : null;
}

function assetFromImportIndex(index, registrationNumber, assetType) {
  const hit = index.findAssetByRegistration(registrationNumber);
  if (hit && hit.assetType !== assetType) {
    const kind = hit.assetType === 'VEHICLE' ? 'truck' : 'trailer';
    throw ApiError.conflict(`Registration ${registrationNumber} already belongs to an existing ${kind}.`);
  }
  return hit?.record || null;
}

// ── Export (unchanged behaviour, extended entities) ──────────────────────────
const EXPORT_SHEETS = {
  vehicles: { model: 'vehicle', columns: [['Registration', 'registrationNumber'], ['Make', 'make'], ['Model', 'model'], ['Year', 'year'], ['Chassis Number', 'chassisNumber'], ['Owner', 'ownerName'], ['Ownership', 'ownershipType'], ['Fuel', 'fuelType'], ['Km/Litre', 'kmPerLitre'], ['Status', 'status']] },
  trailers: { model: 'trailer', columns: [['Registration', 'registrationNumber'], ['Type', 'trailerType'], ['Make', 'make'], ['Model', 'model'], ['Chassis Number', 'chassisNumber'], ['Owner', 'ownerName'], ['Ownership', 'ownershipType'], ['Axles', 'axles'], ['Payload', 'payloadCapacity'], ['Status', 'status']] },
  drivers: { model: 'driverProfile', columns: [['Licence #', 'licenceNumber'], ['Licence class', 'licenceClass'], ['Licence expiry', 'licenceExpiry'], ['Category', 'category'], ['Status', 'opStatus']] },
  trips: { model: 'trip', columns: [['Trip #', 'number'], ['Origin', 'origin'], ['Destination', 'destination'], ['Cargo', 'cargoDescription'], ['Loaded tonnes', 'loadedTonnes'], ['Status', 'status'], ['Created', 'createdAt']] },
};

export const exportEntity = asyncHandler(async (req, res) => {
  const cfg = EXPORT_SHEETS[req.params.entity];
  if (!cfg) throw ApiError.badRequest('Unknown export entity');
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const rows = await prisma[cfg.model].findMany({ where: { ...scope, deletedAt: null }, take: 5000 });

  const wb = new ExcelJS.Workbook();
  wb.creator = 'FleetOps Fleet';
  const ws = wb.addWorksheet(req.params.entity[0].toUpperCase() + req.params.entity.slice(1));
  ws.columns = cfg.columns.map(([header, key]) => ({ header, key, width: Math.max(14, header.length + 4) }));
  ws.getRow(1).font = { bold: true };
  for (const r of rows) {
    const obj = {};
    for (const [, key] of cfg.columns) { let v = r[key]; if (v instanceof Date) v = v.toISOString().slice(0, 10); obj[key] = v ?? ''; }
    ws.addRow(obj);
  }
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="fleet-${req.params.entity}-${Date.now()}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
});

// ── Templates ────────────────────────────────────────────────────────────────
// A single per-entity Excel template (kept for the individual Vehicles/Trailers pages).
export const importTemplate = asyncHandler(async (req, res) => {
  const entity = req.params.entity;
  const spec = SPECS[entity];
  if (!spec) throw ApiError.badRequest('Unknown entity');
  const { company, brand } = await loadBrand(req.actingCompanyId);
  const titles = { vehicles: 'Trucks', trailers: 'Trailers', sets: 'Complete Sets', drivers: 'Drivers', 'tc-assignments': 'Truck → TC Assignments', ops: 'OPS Import' };
  const wb = await buildTemplateWorkbook({
    title: titles[entity], spec, brand, companyName: company?.name,
  });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="fleet-${entity}-template.xlsx"`);
  await wb.xlsx.write(res); res.end();
});

// ── Importers ────────────────────────────────────────────────────────────────
// Each importer below is a single dry-run-aware function rather than two
// separately-written ones (preview vs commit), so the two paths can never
// silently drift apart: preview always exercises the exact same lookups the
// commit will use, it just skips the write.
async function runVehicleImport(req, dryRun, onProgress) {
  const companyId = await requireCompany(req);
  const { rows, errors } = await resolveRows(req, VEHICLE_SPEC);
  if (!rows.length && !errors.length) throw ApiError.badRequest('The sheet has no data rows to import');
  const excludeRows = dryRun ? new Set() : parseExcludeRows(req);
  const fleetIndex = await loadFleetRegistrationIndex(companyId);

  const preview = [];
  const results = { created: 0, updated: 0, skipped: 0, errors: [...errors] };
  tickProgress(onProgress, 0, rows.length);
  let processed = 0;
  for (const r of rows) {
    const registrationNumber = normalizeFleetIdentifier(r.registrationNumber || r.Registration);
    if (!registrationNumber) {
      if (dryRun) preview.push({ row: r.__row, registrationNumber: r.registrationNumber || r.Registration || '', make: r.make || null, status: 'invalid', message: 'Missing registration number', include: false });
      else { results.skipped++; results.errors.push(`Row ${r.__row}: missing registration number`); }
      continue; // eslint-disable-line no-continue
    }
    const ownership = importedOwnership(r.ownershipType, r.ownerName);
    const data = {
      registrationNumber, make: r.make || null, model: r.model || null, year: int(r.year),
      fuelType: upper(r.fuelType, 'DIESEL'), tankCapacity: num(r.tankCapacity), kmPerLitre: num(r.kmPerLitre),
      payloadCapacity: num(r.payloadCapacity), chassisNumber: normalizeFleetIdentifier(r.chassisNumber), engineNumber: normalizeFleetIdentifier(r.engineNumber),
      ownershipType: ownership.ownershipType, ownerName: ownership.ownerName, updatedById: req.user.id,
    };
    const updateData = onlyProvidedImportValues(data, {
      make: r.make, model: r.model, year: r.year, fuelType: r.fuelType, tankCapacity: r.tankCapacity,
      kmPerLitre: r.kmPerLitre, payloadCapacity: r.payloadCapacity, chassisNumber: r.chassisNumber,
      engineNumber: r.engineNumber, ownershipType: ownership.ownershipTypeSource, ownerName: ownership.ownerName,
    });

    if (dryRun) {
      try {
        const existing = existingVehicleFromIndex(fleetIndex, registrationNumber);
        const changeConfirmations = existing ? importChangeConfirmations(existing, updateData, {
          make: 'Truck make', model: 'Truck model', year: 'Truck year', chassisNumber: 'Truck chassis',
          engineNumber: 'Truck engine', fuelType: 'Fuel type', tankCapacity: 'Tank capacity', kmPerLitre: 'Km/Litre',
          payloadCapacity: 'Payload capacity', ownershipType: 'Ownership', ownerName: 'Truck owner',
        }) : [];
        preview.push({
          row: r.__row, registrationNumber, make: data.make, model: data.model,
          action: existing ? (changeConfirmations.length ? 'update' : 'unchanged') : 'create', status: 'ready',
          message: existing ? (changeConfirmations.length ? 'Will update supplied truck details; blank cells keep saved values' : 'No changes; existing truck values will be kept') : 'Will create a new truck',
          changeConfirmations, requiresConfirmation: changeConfirmations.length > 0, include: true,
        });
      } catch (e) {
        preview.push({ row: r.__row, registrationNumber, make: data.make, model: data.model, status: 'invalid', message: e.message, include: false });
      }
      processed += 1;
      tickProgress(onProgress, processed, rows.length);
      continue; // eslint-disable-line no-continue
    }

    if (excludeRows.has(r.__row)) { results.skipped++; processed += 1; tickProgress(onProgress, processed, rows.length); continue; } // eslint-disable-line no-continue
    try {
      const existing = existingVehicleFromIndex(fleetIndex, registrationNumber);
      let vehicle;
      if (existing) {
        const changes = importChangeConfirmations(existing, updateData, {
          make: 'Truck make', model: 'Truck model', year: 'Truck year', chassisNumber: 'Truck chassis',
          engineNumber: 'Truck engine', fuelType: 'Fuel type', tankCapacity: 'Tank capacity', kmPerLitre: 'Km/Litre',
          payloadCapacity: 'Payload capacity', ownershipType: 'Ownership', ownerName: 'Truck owner',
        });
        if (!changes.length) { results.skipped++; processed += 1; tickProgress(onProgress, processed, rows.length); continue; }
        vehicle = await prisma.$transaction(async (tx) => {
          const row = await tx.vehicle.update({ where: { id: existing.id }, data: updateData });
          await syncFleetAssetIdentity({ companyId, assetType: 'VEHICLE', assetId: row.id, registrationNumber: row.registrationNumber, chassisNumber: row.chassisNumber, tx });
          return row;
        });
        results.updated++;
      } else {
        vehicle = await prisma.$transaction(async (tx) => {
          const row = await tx.vehicle.create({ data: { companyId, createdById: req.user.id, ...data } });
          await syncFleetAssetIdentity({ companyId, assetType: 'VEHICLE', assetId: row.id, registrationNumber: row.registrationNumber, chassisNumber: row.chassisNumber, tx });
          return row;
        });
        await ensureQr('VEHICLE', vehicle.id, companyId);
        fleetIndex.setVehicle(vehicle);
        results.created++;
      }
    } catch (e) {
      results.skipped++;
      results.errors.push(`Row ${r.__row}: ${e.message || (e.code === 'P2002' ? 'duplicate registration/chassis' : 'could not save')}`);
    }
    processed += 1;
    tickProgress(onProgress, processed, rows.length);
  }

  if (dryRun) {
    return { preview, summary: { total: rows.length, ready: preview.filter((p) => p.status === 'ready').length, excluded: preview.filter((p) => p.status !== 'ready').length }, parseErrors: errors };
  }
  return results;
}

export const importVehicles = asyncHandler(async (req, res) => withImportLock(req, 'truck', async () => {
  await deliverImportResult(req, res, {
    dryRun: false,
    run: (onProgress) => runVehicleImport(req, false, onProgress),
    after: (results) => logActivity({ userId: req.user.id, action: 'IMPORT', entity: 'Vehicle', metadata: results, ipAddress: req.ip }),
  });
}));

export const previewVehicles = asyncHandler(async (req, res) => {
  await deliverImportResult(req, res, { dryRun: true, run: (onProgress) => runVehicleImport(req, true, onProgress) });
});

async function runTrailerImport(req, dryRun, onProgress) {
  const companyId = await requireCompany(req);
  const { rows, errors } = await resolveRows(req, TRAILER_SPEC);
  if (!rows.length && !errors.length) throw ApiError.badRequest('The sheet has no data rows to import');
  const excludeRows = dryRun ? new Set() : parseExcludeRows(req);
  const fleetIndex = await loadFleetRegistrationIndex(companyId);

  const preview = [];
  const results = { created: 0, updated: 0, skipped: 0, errors: [...errors] };
  tickProgress(onProgress, 0, rows.length);
  let processed = 0;
  for (const r of rows) {
    const registrationNumber = normalizeFleetIdentifier(r.registrationNumber || r.Registration);
    if (!registrationNumber) {
      if (dryRun) preview.push({ row: r.__row, registrationNumber: r.registrationNumber || r.Registration || '', status: 'invalid', message: 'Missing registration number', include: false });
      else { results.skipped++; results.errors.push(`Row ${r.__row}: missing registration number`); }
      continue; // eslint-disable-line no-continue
    }
    const ownership = importedOwnership(r.ownershipType, r.ownerName);
    const data = {
      registrationNumber, trailerType: upper(r.trailerType), make: r.make || null, model: r.model || null, year: int(r.year),
      axles: int(r.axles), payloadCapacity: num(r.payloadCapacity), chassisNumber: normalizeFleetIdentifier(r.chassisNumber),
      ownershipType: ownership.ownershipType, ownerName: ownership.ownerName, updatedById: req.user.id,
    };
    const updateData = onlyProvidedImportValues(data, {
      trailerType: r.trailerType, make: r.make, model: r.model, year: r.year, axles: r.axles,
      payloadCapacity: r.payloadCapacity, chassisNumber: r.chassisNumber, ownershipType: ownership.ownershipTypeSource, ownerName: ownership.ownerName,
    });

    if (dryRun) {
      try {
        const existing = existingTrailerFromIndex(fleetIndex, registrationNumber);
        const changeConfirmations = existing ? importChangeConfirmations(existing, updateData, {
          trailerType: 'Trailer type', make: 'Trailer make', model: 'Trailer model', year: 'Trailer year',
          axles: 'Axles', payloadCapacity: 'Payload capacity', chassisNumber: 'Trailer chassis',
          ownershipType: 'Ownership', ownerName: 'Trailer owner',
        }) : [];
        preview.push({
          row: r.__row, registrationNumber, trailerType: data.trailerType, make: data.make,
          action: existing ? (changeConfirmations.length ? 'update' : 'unchanged') : 'create', status: 'ready',
          message: existing ? (changeConfirmations.length ? 'Will update supplied trailer details; blank cells keep saved values' : 'No changes; existing trailer values will be kept') : 'Will create a new trailer',
          changeConfirmations, requiresConfirmation: changeConfirmations.length > 0, include: true,
        });
      } catch (e) {
        preview.push({ row: r.__row, registrationNumber, status: 'invalid', message: e.message, include: false });
      }
      processed += 1;
      tickProgress(onProgress, processed, rows.length);
      continue; // eslint-disable-line no-continue
    }

    if (excludeRows.has(r.__row)) { results.skipped++; processed += 1; tickProgress(onProgress, processed, rows.length); continue; } // eslint-disable-line no-continue
    try {
      const existing = existingTrailerFromIndex(fleetIndex, registrationNumber);
      let trailer;
      if (existing) {
        const changes = importChangeConfirmations(existing, updateData, {
          trailerType: 'Trailer type', make: 'Trailer make', model: 'Trailer model', year: 'Trailer year',
          axles: 'Axles', payloadCapacity: 'Payload capacity', chassisNumber: 'Trailer chassis',
          ownershipType: 'Ownership', ownerName: 'Trailer owner',
        });
        if (!changes.length) { results.skipped++; processed += 1; tickProgress(onProgress, processed, rows.length); continue; }
        trailer = await prisma.$transaction(async (tx) => {
          const row = await tx.trailer.update({ where: { id: existing.id }, data: updateData });
          await syncFleetAssetIdentity({ companyId, assetType: 'TRAILER', assetId: row.id, registrationNumber: row.registrationNumber, chassisNumber: row.chassisNumber, tx });
          return row;
        });
        results.updated++;
      } else {
        trailer = await prisma.$transaction(async (tx) => {
          const row = await tx.trailer.create({ data: { companyId, createdById: req.user.id, ...data } });
          await syncFleetAssetIdentity({ companyId, assetType: 'TRAILER', assetId: row.id, registrationNumber: row.registrationNumber, chassisNumber: row.chassisNumber, tx });
          return row;
        });
        await ensureQr('TRAILER', trailer.id, companyId);
        fleetIndex.setTrailer(trailer);
        results.created++;
      }
    } catch (e) {
      // Soft-deleted trailers still occupy the company/registration unique
      // key. Re-importing one should restore and update that record instead
      // of failing after preview described it as a new trailer.
      if (e.code === 'P2002') {
        const archived = await prisma.trailer.findUnique({
          where: { companyId_registrationNumber: { companyId, registrationNumber } },
        }).catch(() => null);
        if (archived) {
          try {
            const restoredTrailer = await prisma.$transaction(async (tx) => {
              const row = await tx.trailer.update({
                where: { id: archived.id },
                data: { ...updateData, deletedAt: null, updatedById: req.user.id },
              });
              await syncFleetAssetIdentity({ companyId, assetType: 'TRAILER', assetId: row.id, registrationNumber: row.registrationNumber, chassisNumber: row.chassisNumber, tx });
              return row;
            });
            await ensureQr('TRAILER', restoredTrailer.id, companyId);
            fleetIndex.setTrailer(restoredTrailer);
            results.updated++;
            processed += 1;
            tickProgress(onProgress, processed, rows.length);
            continue; // eslint-disable-line no-continue
          } catch (restoreError) {
            e = restoreError;
          }
        }
      }
      results.skipped++;
      results.errors.push(`Row ${r.__row}: ${e.message || (e.code === 'P2002' ? 'duplicate registration/chassis' : 'could not save')}`);
    }
    processed += 1;
    tickProgress(onProgress, processed, rows.length);
  }

  if (dryRun) {
    return { preview, summary: { total: rows.length, ready: preview.filter((p) => p.status === 'ready').length, excluded: preview.filter((p) => p.status !== 'ready').length }, parseErrors: errors };
  }
  return results;
}

export const importTrailers = asyncHandler(async (req, res) => withImportLock(req, 'trailer', async () => {
  await deliverImportResult(req, res, {
    dryRun: false,
    run: (onProgress) => runTrailerImport(req, false, onProgress),
    after: (results) => logActivity({ userId: req.user.id, action: 'IMPORT', entity: 'Trailer', metadata: results, ipAddress: req.ip }),
  });
}));

export const previewTrailers = asyncHandler(async (req, res) => {
  await deliverImportResult(req, res, { dryRun: true, run: (onProgress) => runTrailerImport(req, true, onProgress) });
});



// Create draft trips in bulk using the truck registration as the key. The
// permanent truck assignment supplies the driver, hooked trailer and TC. Rows
// are skipped when the truck is still on an unfinished route or is incomplete.
async function runTripImport(req, dryRun, onProgress) {
  const companyId = await requireCompany(req);
  const { rows, errors } = await resolveRows(req, TRIP_SPEC);
  if (!rows.length && !errors.length) throw ApiError.badRequest('The sheet has no data rows to import');
  const excludeRows = dryRun ? new Set() : parseExcludeRows(req);
  const [fleetIndex, clients, aliases] = await Promise.all([
    loadFleetRegistrationIndex(companyId),
    prisma.client.findMany({ where: { companyId, deletedAt: null, isActive: true }, select: { id: true, name: true } }),
    prisma.clientAlias.findMany({ where: { companyId }, select: { id: true, alias: true, clientId: true } }),
  ]);
  const clientMaps = {
    clientByName: new Map(clients.map((c) => [String(c.name || '').trim().toUpperCase(), c])),
    aliasByKey: new Map(aliases.map((a) => [String(a.alias || '').trim().toUpperCase(), a])),
  };
  const clientSession = { dryRun, pendingClients: new Map() };

  const preview = [];
  const seenTrucks = new Map();
  const results = { created: 0, skipped: 0, errors: [...errors] };
  tickProgress(onProgress, 0, rows.length);
  let processed = 0;
  for (const r of rows) {
    const registrationNumber = normalizeFleetIdentifier(r.truckRegistration);
    if (!registrationNumber) {
      if (dryRun) preview.push({ row: r.__row, registrationNumber: r.truckRegistration || '', status: 'invalid', message: 'Missing truck registration', include: false });
      else { results.skipped++; results.errors.push(`Row ${r.__row}: missing truck registration`); }
      processed += 1;
      tickProgress(onProgress, processed, rows.length);
      continue; // eslint-disable-line no-continue
    }
    try {
      const clientName = String(r.clientName || '').trim();
      if (!clientName) throw new Error('client name is required');
      const clientMatch = await resolveImportClient(clientName, clientMaps, companyId, req.user, clientSession);
      if (!clientMatch.clientId && !clientMatch.willCreate) throw new Error(clientMatch.message || 'client name is required');
      if (!dryRun && !clientMatch.clientId) {
        const ensured = await resolveImportClient(clientName, clientMaps, companyId, req.user, { ...clientSession, dryRun: false });
        if (!ensured.clientId) throw new Error(`could not register client "${clientName}"`);
        clientMatch.clientId = ensured.clientId;
        clientMatch.clientName = ensured.clientName;
      }
      const client = { id: clientMatch.clientId, name: clientMatch.clientName || clientName };
      const vehicle = fleetIndex.getVehicle(registrationNumber);
      if (!vehicle) throw new Error(`truck ${registrationNumber} was not found`);
      if (dryRun && seenTrucks.has(vehicle.id)) throw new Error(`truck already appears in row ${seenTrucks.get(vehicle.id)}. Only one open trip per truck is allowed.`);
      const bundle = await tripSvc.resolveVehicleTripBundle({ companyId, vehicleId: vehicle.id });
      if (bundle.activeTrip) throw new Error(`truck is still on trip ${bundle.activeTrip.number} (${bundle.activeTrip.status})`);
      if (!bundle.driver) throw new Error('truck has no assigned driver');
      if (!bundle.trailer) throw new Error('truck has no hooked trailer');
      if (!bundle.coordinator) throw new Error('truck has no assigned Transport Coordinator');

      let route = null;
      if (r.routeName) route = await prisma.route.findFirst({ where: { companyId, name: { equals: String(r.routeName).trim(), mode: 'insensitive' }, isActive: true } });
      const refuelPoints = route ? await prisma.routeRefuelPoint.findMany({ where: { routeId: route.id, isActive: true }, select: { expectedLitres: true } }) : [];
      const plannedFuel = refuelPoints.reduce((sum, point) => sum + Number(point.expectedLitres || 0), 0);
      const origin = route?.origin || r.origin || null;
      const destination = route?.destination || r.destination || null;
      if (!origin || !destination) throw new Error('origin and destination are required when no configured route is matched');

      if (dryRun) {
        seenTrucks.set(vehicle.id, r.__row);
        preview.push({ row: r.__row, registrationNumber, client: client.name, origin, destination, driver: bundle.driver?.displayName || null, status: 'ready', message: 'Will create trip', include: true });
        continue; // eslint-disable-line no-continue
      }
      if (excludeRows.has(r.__row)) { results.skipped++; continue; } // eslint-disable-line no-continue

      await tripSvc.createTrip({
        companyId,
        clientId: client.id,
        vehicleId: vehicle.id,
        routeId: route?.id || null,
        origin,
        destination,
        cargoDescription: r.cargoDescription || null,
        fuelAllocationLitres: num(r.fuelAllocationLitres) ?? (plannedFuel || null),
        expectedDeparture: date(r.expectedDeparture),
        expectedArrival: date(r.expectedArrival),
        referenceNumber: r.referenceNumber || null,
        priority: upper(r.priority, 'NORMAL'),
        specialInstructions: r.specialInstructions || null,
      }, req.user);
      results.created++;
    } catch (e) {
      if (dryRun) preview.push({ row: r.__row, registrationNumber, status: 'invalid', message: e.message || 'could not create trip', include: false });
      else {
        results.skipped++;
        results.errors.push(`Row ${r.__row} (${registrationNumber}): ${e.message || 'could not create trip'}`);
      }
    }
    processed += 1;
    tickProgress(onProgress, processed, rows.length);
  }

  if (dryRun) {
    return { preview, summary: { total: rows.length, ready: preview.filter((p) => p.status === 'ready').length, excluded: preview.filter((p) => p.status !== 'ready').length }, parseErrors: errors };
  }
  return results;
}

export const importTrips = asyncHandler(async (req, res) => withImportLock(req, 'trip', async () => {
  await deliverImportResult(req, res, {
    dryRun: false,
    run: (onProgress) => runTripImport(req, false, onProgress),
    after: (results) => logActivity({ userId: req.user.id, action: 'IMPORT', entity: 'Trip', metadata: results, ipAddress: req.ip }),
  });
}));

export const previewTrips = asyncHandler(async (req, res) => {
  await deliverImportResult(req, res, { dryRun: true, run: (onProgress) => runTripImport(req, true, onProgress) });
});

// Provision/update a whole rig (truck + trailer + driver + documents) per row.
// Existing assets are matched by normalized registration and their MISSING
// information is filled in. Existing values are never silently overwritten.
// Hooking/driver assignments are updated to the uploaded Complete Set instead
// of rejecting the row because the truck/trailer already exists.
export const importSets = asyncHandler(async (req, res) => withImportLock(req, 'Complete Set', () => runSetsImport(req, res, false)));

// POST /fleet/import/sets/preview — same matching logic, but every create/
// update/hook is simulated in memory instead of written, so a later row in
// the same file that references an earlier row's "new" truck/trailer/driver
// still resolves to it (see simulatedTrucks/simulatedTrailers/simulatedDrivers
// below). Streams progress the same way commit does, ending with a `preview`
// array instead of final counts.
export const previewImportSets = asyncHandler(async (req, res) => runSetsImport(req, res, true));

const rowNamesTc = (r) => ['coordinatorEmployeeNo', 'coordinatorName', 'coordinatorPhone', 'coordinatorEmail'].some((k) => String(r[k] ?? '').trim());

async function runSetsImport(req, res, dryRun, opsMode = false, tcMode = false) {
  if (tcMode && req.user.role === 'TRANSPORT_COORDINATOR') throw ApiError.forbidden('Transport Coordinators cannot bulk reassign trucks between coordinators. Transport/Operations management controls this assignment.');
  const companyId = await requireCompany(req);
  const { rows, errors } = await resolveRows(req, tcMode ? TC_ASSIGN_SPEC : opsMode ? OPS_SPEC : SET_SPEC);
  if (!rows.length && !errors.length) throw ApiError.badRequest('The sheet has no data rows to import');
  /*
   * Corrections confirmed one by one at preview ("use T611EQH", "use the
   * driver IDDI RASHID MAHONDE") arrive as { [row]: { field: value } } and
   * replace the sheet's cell before any matching runs.
   */
  let corrections = {};
  try {
    const raw = req.body?.corrections;
    corrections = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : {};
  } catch { corrections = {}; }
  for (const r of rows) {
    for (const key of ['driverPhone', 'coordinatorPhone']) if (r[key] != null && r[key] !== '') r[key] = formatPhone(r[key]);
    const fix = corrections?.[r.__row];
    if (!fix || typeof fix !== 'object') continue;
    for (const field of ['truckRegistration', 'trailerRegistration', 'driverName']) {
      if (typeof fix[field] === 'string' && fix[field].trim()) r[field] = fix[field].trim();
    }
    // "Same person — rename them to the sheet's spelling": match the existing driver, then rename.
    if (typeof fix.driverRename === 'string' && fix.driverRename.trim()) r.__driverRename = formatPersonName(fix.driverRename);
  }
  // TC sheet: the coordinator picked on the screen, unless a row names another by Employment ID.
  let pickedCoordinator = null;
  if (tcMode) {
    const pickedId = String(req.body?.coordinatorId || '').trim();
    if (pickedId) pickedCoordinator = await resolveCoordinatorById(companyId, pickedId);
    else if (!rows.some((r) => rowNamesTc(r))) throw ApiError.badRequest('Pick the Transport Coordinator these trucks belong to, or fill the TC Name / TC Phone columns');
  }

  let excludeRows = new Set();
  if (!dryRun) {
    try { excludeRows = new Set((JSON.parse(req.body?.excludeRows || '[]')).map(Number)); } catch { /* ignore malformed */ }
  }

  // A large Complete Set import can take minutes (each row is several
  // sequential DB round trips: match/create truck, trailer, driver, hook,
  // documents). Rather than hold one silent request open the whole time —
  // which some intermediary proxy or the browser can drop as "idle", losing
  // all feedback while the backend keeps writing in the background — stream
  // newline-delimited JSON progress events as rows complete, for both the
  // preview pass and the real commit pass.
  res.setHeader('Content-Type', 'application/x-ndjson');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  const send = (event) => { try { res.write(`${JSON.stringify(event)}\n`); } catch { /* client gone — keep processing so data is still saved */ } };
  send({ type: 'start', total: rows.length });
  const sendProgress = (processed) => {
    if (processed === rows.length || processed % 5 === 0) send({ type: 'progress', processed, total: rows.length });
  };

  // Load the import's matching data once. Previously each row repeated asset,
  // employee, driver, assignment, and settings lookups, which made a 600-row
  // file perform thousands of serial reads before accounting for writes.
  let preload;
  try {
    preload = await Promise.all([
    loadFleetRegistrationIndex(companyId, { details: true }),
    prisma.fleetSetting.findUnique({ where: { companyId } }).catch(() => null),
    prisma.employee.findMany({
      where: { companyId, deletedAt: null },
      select: { id: true, firstName: true, middleName: true, lastName: true, personalPhone: true },
    }),
    prisma.driverProfile.findMany({
      where: { companyId, deletedAt: null },
      select: {
        id: true, employeeId: true, licenceNumber: true, licenceClass: true, licenceName: true,
        licenceExpiry: true, nationality: true, passportNumber: true, passportExpiry: true,
        externalPhone: true, externalName: true, operationalName: true, assignedVehicleId: true,
        assignedCoordinatorId: true,
      },
    }),
    prisma.vehicleTrailerAssignment.findMany({
      where: { companyId, unassignedAt: null },
      orderBy: { assignedAt: 'desc' },
      select: { id: true, vehicleId: true, trailerId: true, assignedAt: true },
    }),
    prisma.vehicleDriverAssignment.findMany({
      where: { companyId, unassignedAt: null },
      orderBy: { assignedAt: 'desc' },
      select: { id: true, vehicleId: true, driverId: true, assignedAt: true },
    }),
    ]);
  } catch (error) {
    send({ type: 'error', message: error.message || 'Could not load import matching data' });
    res.end();
    return;
  }
  const [fleetIndex, fleetSetting, employees, drivers, trailerLinks, driverLinks] = preload;

  /*
   * An OPS sheet dispatches a fleet that already exists, so a row that CREATES
   * a truck or trailer deserves a second look — and a created plate one
   * character from an existing one deserves a hard stare. On 10 Nov 2026
   * thirteen trailers were invented this way from typos like T835EMV for
   * T835EMW, and the real trailers sat idle while phantoms held their trucks.
   */
  const truckPlates = buildPlateIndex([...fleetIndex.vehicleById.values()].map((v) => v.registrationNumber));
  const trailerPlates = buildPlateIndex([...fleetIndex.trailerById.values()].map((t) => t.registrationNumber));
  const hookedTrailerIds = new Set(trailerLinks.map((link) => link.trailerId));
  const idleTrailerPlates = new Set([...fleetIndex.trailerById.values()]
    .filter((t) => !hookedTrailerIds.has(t.id))
    .map((t) => normalizePlate(t.registrationNumber)));
  // Same question as the plate index, asked of driver names: MUSSA YUSUFU
  // HONDE. and MUSSA YUSUFU HONDE are one character apart and became two
  // records. Placeholders are excluded — a yard needs one SHUNTING per truck.
  const driverNameIndex = buildSimilarityIndex(
    drivers.flatMap((d) => [d.externalName, d.licenceName, d.operationalName])
      .filter((name) => name && !isPlaceholderDriverName(name)),
  );
  // Index key -> the name as written, so the warning can say WHO is close.
  const driverDisplayNames = new Map(drivers.flatMap((d) => [d.externalName, d.licenceName, d.operationalName])
    .filter(Boolean).map((name) => [normalizePlate(name), String(name).trim()]));
  const newAssetsByRow = new Map();
  const notePlate = (rowNo, message) => {
    newAssetsByRow.set(rowNo, [...(newAssetsByRow.get(rowNo) || []), message]);
    // The result screen has to carry this too — a commit that silently
    // invents assets is the whole bug.
    if (!dryRun) results.warnings.push(`Row ${rowNo}: ${message}`);
  };
  const matchKey = (value) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  /*
   * Spreadsheet names carry stray punctuation: "MUSSA YUSUFU HONDE." and
   * "MUSSA YUSUFU HONDE" are one person, but matchKey keeps the full stop and
   * treats them as two. Nine driver duplicates came from exactly that. The
   * loose key drops everything that is not a letter or a digit.
   */
  const looseKey = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const normalizeDriverIdentifier = (value) => String(value || '').trim().toUpperCase().replace(/[\s-]/g, '');
  const maskDriverIdentifier = (value) => {
    const normalized = normalizeDriverIdentifier(value);
    return normalized ? `****${normalized.slice(-4)}` : '';
  };
  const importNamesByPhone = new Map();
  const importNamesByLicence = new Map();
  for (const row of rows) {
    const phone = formatPhone(row.driverPhone) || '';
    const name = matchKey(row.driverName);
    const licence = matchKey(row.licenceNumber);
    if (!name) continue;
    if (phone) {
      const names = importNamesByPhone.get(phone) || new Set();
      names.add(name);
      importNamesByPhone.set(phone, names);
    }
    if (licence) {
      const names = importNamesByLicence.get(licence) || new Set();
      names.add(name);
      importNamesByLicence.set(licence, names);
    }
  }
  const hasAmbiguousImportPhone = (phone) => (importNamesByPhone.get(formatPhone(phone) || '')?.size || 0) > 1;
  const hasAmbiguousImportLicence = (licence) => (importNamesByLicence.get(matchKey(licence))?.size || 0) > 1;
  const addIndex = (index, key, value) => {
    if (!key) return;
    const entries = index.get(key) || [];
    if (!entries.some((entry) => entry.id === value.id)) entries.push(value);
    index.set(key, entries);
  };
  const employeeNameKeys = (employee) => [
    [employee.firstName, employee.lastName].filter(Boolean).join(' '),
    [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(' '),
  ].map(matchKey).filter(Boolean);
  const driverNameKeys = (driver) => {
    const employee = driver.employeeId ? employeeById.get(driver.employeeId) : null;
    return [driver.externalName, driver.licenceName, driver.operationalName, ...(employee ? employeeNameKeys(employee) : [])]
      .map(matchKey).filter(Boolean);
  };
  const employeeById = new Map(employees.map((employee) => [employee.id, employee]));
  const employeeByPhone = new Map();
  const employeeByName = new Map();
  for (const employee of employees) {
    const phone = formatPhone(employee.personalPhone) || '';
    if (phone) addIndex(employeeByPhone, phone, employee);
    for (const name of employeeNameKeys(employee)) addIndex(employeeByName, name, employee);
  }
  const driverById = new Map();
  const driverByEmployee = new Map();
  const driverByLicence = new Map();
  const driverByPassport = new Map();
  const driverByPhone = new Map();
  const driverByName = new Map();
  const driverByLooseName = new Map();
  const cacheDriver = (driver) => {
    driverById.set(driver.id, driver);
    if (driver.employeeId) driverByEmployee.set(driver.employeeId, driver);
    const licence = matchKey(driver.licenceNumber);
    const passport = normalizeDriverIdentifier(driver.passportNumber);
    const phone = formatPhone(driver.externalPhone) || '';
    if (licence) addIndex(driverByLicence, licence, driver);
    if (passport) addIndex(driverByPassport, passport, driver);
    if (phone) addIndex(driverByPhone, phone, driver);
    for (const name of driverNameKeys(driver)) {
      addIndex(driverByName, name, driver);
      addIndex(driverByLooseName, looseKey(name), driver);
    }
  };
  drivers.forEach(cacheDriver);
  const identifierConflictsByRow = new Map();
  const addIdentifierConflict = (row, field, value, source, conflictsWith) => {
    let rowConflicts = identifierConflictsByRow.get(row.__row);
    if (!rowConflicts) { rowConflicts = new Map(); identifierConflictsByRow.set(row.__row, rowConflicts); }
    let conflict = rowConflicts.get(field);
    if (!conflict) {
      conflict = {
        row: row.__row,
        truck: row.truckRegistration || '',
        driver: row.driverName || '',
        field,
        maskedValue: maskDriverIdentifier(value),
        sources: new Set(),
        conflictsWith: new Set(),
        action: 'Identifier skipped; other row details imported',
      };
      rowConflicts.set(field, conflict);
    }
    conflict.sources.add(source);
    (conflictsWith || []).forEach((entry) => { if (entry) conflict.conflictsWith.add(entry); });
  };
  const identifierDefinitions = [
    { key: 'licenceNumber', label: 'Licence Number', owners: new Map(), normalize: normalizeDriverIdentifier },
    { key: 'passportNumber', label: 'Passport Number', owners: new Map(), normalize: normalizeDriverIdentifier },
  ];
  for (const definition of identifierDefinitions) {
    const importedByValue = new Map();
    for (const row of rows) {
      const valueKey = definition.normalize(row[definition.key]);
      const nameKey = matchKey(row.driverName);
      if (!valueKey || !nameKey) continue;
      const entries = importedByValue.get(valueKey) || [];
      entries.push(row);
      importedByValue.set(valueKey, entries);
    }
    for (const entries of importedByValue.values()) {
      const distinctNames = new Set(entries.map((entry) => matchKey(entry.driverName)));
      if (distinctNames.size < 2) continue;
      for (const row of entries) {
        const otherRows = entries.filter((entry) => matchKey(entry.driverName) !== matchKey(row.driverName));
        addIdentifierConflict(row, definition.label, row[definition.key], 'Spreadsheet', otherRows.map((entry) => `row ${entry.__row}, truck ${entry.truckRegistration || '—'}, driver ${entry.driverName || '—'}`));
      }
    }

    for (const driver of drivers) {
      const valueKey = definition.normalize(driver[definition.key]);
      if (!valueKey) continue;
      const owners = definition.owners.get(valueKey) || [];
      owners.push(driver);
      definition.owners.set(valueKey, owners);
    }
    for (const row of rows) {
      const valueKey = definition.normalize(row[definition.key]);
      const nameKey = matchKey(row.driverName);
      if (!valueKey || !nameKey) continue;
      const owners = definition.owners.get(valueKey) || [];
      const conflictingOwners = owners.filter((owner) => !driverNameKeys(owner).includes(nameKey));
      if (!conflictingOwners.length && owners.length < 2) continue;
      const reportOwners = owners.length > 1 ? owners : conflictingOwners;
      addIdentifierConflict(row, definition.label, row[definition.key], 'Existing fleet', reportOwners.map((owner) => {
        const ownerName = driverNameKeys(owner)[0] || 'Existing driver';
        const assignedTruck = owner.assignedVehicleId ? fleetIndex.vehicleById.get(owner.assignedVehicleId)?.registrationNumber : null;
        return `existing driver ${ownerName}${assignedTruck ? ` on truck ${assignedTruck}` : ''}`;
      }));
    }
  }
  const identifierConflictRecords = (rowNo) => [...(identifierConflictsByRow.get(rowNo)?.values() || [])].map((conflict) => ({
    ...conflict,
    sources: [...conflict.sources].join(' + '),
    conflictsWith: [...conflict.conflictsWith].join(' | '),
  }));
  const chooseByName = (candidates, name, getNames) => {
    const key = matchKey(name);
    if (!key) return null;
    const matches = (candidates || []).filter((candidate) => getNames(candidate).includes(key));
    return matches.length === 1 ? matches[0] : null;
  };
  const findEmployee = (name, phone) => {
    const byName = chooseByName(employeeByName.get(matchKey(name)), name, employeeNameKeys);
    const byPhone = employeeByPhone.get(formatPhone(phone) || '') || [];
    if (byName && (hasAmbiguousImportPhone(phone) || !byPhone.length || byPhone.some((candidate) => candidate.id === byName.id))) return byName;
    if (byPhone.length === 1 && !hasAmbiguousImportPhone(phone)) return byPhone[0];
    return byName;
  };
  const findDriver = (name, phone, licence, employee) => {
    const key = matchKey(name);
    const byLicence = driverByLicence.get(matchKey(licence)) || [];
    const licenceMatch = chooseByName(byLicence, name, driverNameKeys);
    if (licenceMatch) return licenceMatch;
    if (byLicence.length === 1 && !hasAmbiguousImportLicence(licence)) return byLicence[0];
    if (employee) {
      const linked = driverByEmployee.get(employee.id);
      if (linked) return linked;
    }
    const byName = chooseByName(driverByName.get(key), name, driverNameKeys);
    if (byName) return byName;
    // Same name once punctuation is ignored — "HONDE." is "HONDE".
    const loose = looseKey(name);
    const byLoose = (driverByLooseName.get(loose) || []).filter((candidate) => driverNameKeys(candidate).some((n) => looseKey(n) === loose));
    if (byLoose.length === 1) return byLoose[0];
    const byPhone = driverByPhone.get(formatPhone(phone) || '') || [];
    const phoneMatch = chooseByName(byPhone, name, driverNameKeys);
    if (phoneMatch) return phoneMatch;
    if (byPhone.length === 1 && !driverNameKeys(byPhone[0]).length) return byPhone[0];
    return null;
  };
  const currentTrailerByVehicle = new Map();
  const currentTrailerByTrailer = new Map();
  for (const link of trailerLinks) {
    if (!currentTrailerByVehicle.has(link.vehicleId)) currentTrailerByVehicle.set(link.vehicleId, link);
    if (!currentTrailerByTrailer.has(link.trailerId)) currentTrailerByTrailer.set(link.trailerId, link);
  }
  const currentDriverByVehicle = new Map();
  const currentDriverByDriver = new Map();
  for (const link of driverLinks) {
    if (!currentDriverByVehicle.has(link.vehicleId)) currentDriverByVehicle.set(link.vehicleId, link);
    if (!currentDriverByDriver.has(link.driverId)) currentDriverByDriver.set(link.driverId, link);
  }
  const coordinatorCache = new Map();
  // TC sheet: Employment ID, else the row's TC phone / email / name, else the TC picked on the screen.
  const resolveRowTc = async (r) => {
    const employeeNo = String(r.coordinatorEmployeeNo ?? '').trim();
    const tcDetails = { name: r.coordinatorName, phone: r.coordinatorPhone, email: r.coordinatorEmail };
    const tcKey = rowNamesTc(r) ? `tc:${JSON.stringify([employeeNo, matchKey(tcDetails.name), String(tcDetails.phone ?? '').trim(), matchKey(tcDetails.email)])}` : 'tc-picked';
    let resolved = coordinatorCache.get(tcKey);
    if (!resolved) {
      resolved = employeeNo ? await resolveCoordinatorEmploymentId(companyId, employeeNo, tcDetails.phone)
        : rowNamesTc(r) ? await resolveCoordinatorFromSheet(companyId, tcDetails)
          : pickedCoordinator;
      coordinatorCache.set(tcKey, resolved);
    }
    return resolved;
  };
  const importDriverIds = new Set();
  for (const row of rows) {
    const name = String(row.driverName || '').trim();
    const phone = formatPhone(row.driverPhone) || '';
    const licence = String(row.licenceNumber || '').trim();
    const employee = findEmployee(name, phone);
    const existingDriver = findDriver(name, phone, licence, employee);
    if (existingDriver) importDriverIds.add(existingDriver.id);
  }
  let driverDocuments = [];
  if (importDriverIds.size) {
    try {
      driverDocuments = await prisma.driverDocument.findMany({
        where: { companyId, driverId: { in: [...importDriverIds] } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, driverId: true, type: true, number: true, expiryDate: true, createdAt: true },
      });
    } catch (error) {
      send({ type: 'error', message: error.message || 'Could not load existing driver documents' });
      res.end();
      return;
    }
  }
  const documentByDriverTypeNumber = new Map();
  const latestDocumentByDriverType = new Map();
  const documentKey = (driverId, type, number) => `${driverId}|${type}|${number || ''}`;
  for (const document of driverDocuments) {
    const typeKey = `${document.driverId}|${document.type}`;
    if (!latestDocumentByDriverType.has(typeKey)) latestDocumentByDriverType.set(typeKey, document);
    if (document.number && !documentByDriverTypeNumber.has(documentKey(document.driverId, document.type, document.number))) {
      documentByDriverTypeNumber.set(documentKey(document.driverId, document.type, document.number), document);
    }
  }

  const results = {
    rowsProcessed: 0,
    trucksCreated: 0, trucksMatched: 0, trucksUpdated: 0, truckFieldsUpdated: 0,
    trailersCreated: 0, trailersMatched: 0, trailersUpdated: 0, trailerFieldsUpdated: 0,
    driversCreated: 0, driversMatched: 0, driversUpdated: 0, driverFieldsUpdated: 0,
    setsCreated: 0, setsUpdated: 0, unchanged: 0,
    trailersHooked: 0, trailersReassigned: 0, driverAssignments: 0, driversReassigned: 0,
    coordinatorsCreated: 0, coordinatorsAssigned: 0,
    documentsCreated: 0, documentsUpdated: 0,
    identifierConflictCount: 0, identifierConflicts: [],
    skipped: 0, warnings: [], errors: [...errors],
  };
  const preview = [];
  const warningsByRow = new Map();

  const missing = (value) => value == null || String(value).trim() === '';
  const fillMissing = (existing, incoming, keys) => {
    const patch = {}; const fields = [];
    for (const key of keys) {
      if (incoming[key] != null && incoming[key] !== '' && missing(existing?.[key])) {
        patch[key] = incoming[key]; fields.push(key);
      }
    }
    return { patch, fields };
  };
  const warn = (r, message) => {
    results.warnings.push(`Row ${r.__row}: ${message}`);
    const rowWarnings = warningsByRow.get(r.__row) || [];
    rowWarnings.push(message);
    warningsByRow.set(r.__row, rowWarnings);
  };

  /*
   * "792ERU" in a sheet is trailer T792ERU with the leading T dropped — a
   * common way plates get typed. When the plate as typed is not on the fleet
   * but the same plate with "T" in front is (and is the same kind of asset),
   * use the existing one and say so, instead of creating a phantom.
   */
  const withCountryPrefix = (r, plate, assetType, kind) => {
    if (!plate || /^T/i.test(plate) || fleetIndex.findAssetByRegistration(plate)) return plate;
    const hit = fleetIndex.findAssetByRegistration(`T${plate}`);
    if (hit?.assetType !== assetType) return plate;
    warn(r, `${kind} ${plate} read as T${plate} (already on the fleet).`);
    return `T${plate}`;
  };

  // Preview never persists a create — these hold "would create" rows in
  // memory so a later row in the SAME file that references one resolves to
  // it instead of preview showing a duplicate second create.
  const simulatedTrucks = new Map();
  const simulatedTrailers = new Map();

  // Near-misses put to the operator one by one at preview: "use T611EQH?".
  const suggestionsByRow = new Map();
  const suggest = (rowNo, suggestion) => {
    if (!suggestion.options?.length) return;
    suggestionsByRow.set(rowNo, [...(suggestionsByRow.get(rowNo) || []), suggestion]);
  };
  // Where each candidate is today, so the operator can tell which one is meant.
  const personName = (e) => [e?.firstName, e?.middleName, e?.lastName].filter(Boolean).join(' ');
  const trailerWhere = (plate) => {
    const hit = fleetIndex.findAssetByRegistration(plate);
    if (hit?.assetType !== 'TRAILER') return '';
    const link = currentTrailerByTrailer.get(hit.record.id);
    const onTruck = link ? fleetIndex.vehicleById.get(link.vehicleId) : null;
    return onTruck ? `Now hooked to ${onTruck.registrationNumber}` : 'Not hooked to any truck';
  };
  const truckWhere = (plate) => {
    const hit = fleetIndex.findAssetByRegistration(plate);
    if (hit?.assetType !== 'VEHICLE') return '';
    const vehicle = hit.record;
    const link = currentTrailerByVehicle.get(vehicle.id);
    const trailer = link ? fleetIndex.trailerById.get(link.trailerId) : null;
    const tc = vehicle.assignedCoordinatorId ? personName(employeeById.get(vehicle.assignedCoordinatorId)) : '';
    return [tc ? `TC ${tc}` : 'No TC', trailer ? `trailer ${trailer.registrationNumber}` : 'no trailer'].join(' · ');
  };
  const driverWhere = (name) => {
    const found = driverByName.get(matchKey(name)) || [];
    if (!found.length) return '';
    const d = found[0];
    const truckOf = d.assignedVehicleId ? fleetIndex.vehicleById.get(d.assignedVehicleId) : null;
    return [truckOf ? `Drives ${truckOf.registrationNumber}` : 'Not on a truck', d.licenceNumber ? `licence ${d.licenceNumber}` : '', d.externalPhone || ''].filter(Boolean).join(' · ');
  };
  const notesFor = (options, where) => Object.fromEntries(options.map((option) => [option, where(option)]));

  /*
   * TC sheet = the TC's whole list. A truck the sheet's TCs hold today that is
   * NOT on the sheet comes off them, so a 54-row sheet leaves the TC with 54
   * trucks. Shown at preview; done before the rows (so the TC's limit counts
   * the new list, not old + new) only when the operator keeps it ticked.
   */
  const release = { count: 0, trucks: [] };
  if (tcMode) {
    const sheetTruckIds = new Set();
    const sheetTcs = new Map();
    for (const r of rows) {
      const plate = normalizeFleetIdentifier(r.truckRegistration);
      if (!plate) continue;
      const hit = fleetIndex.findAssetByRegistration(plate) || (/^T/i.test(plate) ? null : fleetIndex.findAssetByRegistration(`T${plate}`));
      if (hit?.assetType === 'VEHICLE') sheetTruckIds.add(hit.record.id);
      try {
        const tc = await resolveRowTc(r);
        if (tc?.employeeId) sheetTcs.set(tc.employeeId, tc.name);
      } catch { /* that row reports its own TC problem */ }
    }
    for (const vehicle of fleetIndex.vehicleById.values()) {
      if (!vehicle.assignedCoordinatorId || !sheetTcs.has(vehicle.assignedCoordinatorId) || sheetTruckIds.has(vehicle.id)) continue;
      release.trucks.push({ id: vehicle.id, registration: vehicle.registrationNumber, tc: sheetTcs.get(vehicle.assignedCoordinatorId) });
    }
    release.trucks.sort((a, b) => String(a.registration).localeCompare(String(b.registration)));
    release.count = release.trucks.length;
    const doRelease = String(req.body?.releaseMissing ?? '') === '1' || req.body?.releaseMissing === true;
    if (!dryRun && doRelease && release.count) {
      const ids = release.trucks.map((t) => t.id);
      await prisma.$transaction(async (tx) => {
        await tx.vehicle.updateMany({ where: { companyId, id: { in: ids } }, data: { assignedCoordinatorId: null, updatedById: req.user.id } });
        await tx.driverProfile.updateMany({ where: { companyId, assignedVehicleId: { in: ids } }, data: { assignedCoordinatorId: null, updatedById: req.user.id } });
      });
      for (const id of ids) {
        const vehicle = fleetIndex.vehicleById.get(id);
        if (vehicle) fleetIndex.setVehicle({ ...vehicle, assignedCoordinatorId: null });
      }
      results.trucksReleased = ids.length;
    }
  }

  try {
  for (const r of rows) {
    results.rowsProcessed++;
    const rowNo = r.__row;
    let placeholderRow = false;

    // "UNALLOCATED" is not a registration; creating an asset from it is how a
    // trailer called UNALLOCATED ended up hooked to a truck.
    for (const [label, value] of [['truck', r.truckRegistration], ['trailer', r.trailerRegistration]]) {
      if (!isPlaceholderPlate(value)) continue;
      const message = `"${String(value).trim()}" is not a ${label} registration. Leave the cell blank if there is no ${label}.`;
      results.skipped++; results.errors.push(`Row ${rowNo}: ${message}`);
      if (dryRun) preview.push({ row: rowNo, truck: r.truckRegistration || null, trailer: r.trailerRegistration || null, driver: r.driverName || null, status: 'invalid', message, include: false });
      sendProgress(results.rowsProcessed);
      placeholderRow = true;
      break;
    }
    if (placeholderRow) continue;

    if (!r.truckRegistration) {
      results.skipped++; results.errors.push(`Row ${rowNo}: missing truck registration`);
      if (dryRun) preview.push({ row: rowNo, truck: null, trailer: null, driver: null, status: 'invalid', message: 'Missing truck registration', include: false });
      sendProgress(results.rowsProcessed);
      continue;
    }
    if (opsMode && !String(r.coordinatorName || '').trim()) {
      results.skipped++; results.errors.push(`Row ${rowNo}: missing TC Name`);
      if (dryRun) preview.push({ row: rowNo, truck: r.truckRegistration, trailer: r.trailerRegistration || null, driver: r.driverName || null, driverPhone: r.driverPhone || null, licenceNumber: r.licenceNumber || null, passportNumber: r.passportNumber || null, coordinatorName: '', status: 'invalid', message: 'Missing TC Name', include: false });
      sendProgress(results.rowsProcessed);
      continue;
    }
    if (tcMode && !pickedCoordinator && !rowNamesTc(r)) {
      results.skipped++; results.errors.push(`Row ${rowNo}: no TC — pick one on the import screen or fill TC Name / TC Phone`);
      if (dryRun) preview.push({ row: rowNo, truck: r.truckRegistration, trailer: r.trailerRegistration || null, driver: r.driverName || null, driverPhone: r.driverPhone || null, comment: r.comment || null, coordinatorName: '', status: 'invalid', message: 'No TC for this truck', include: false });
      sendProgress(results.rowsProcessed);
      continue;
    }
    if (!dryRun && excludeRows.has(rowNo)) {
      results.skipped++;
      sendProgress(results.rowsProcessed);
      continue;
    }

    const rowIdentifierConflicts = identifierConflictRecords(rowNo);
    for (const conflict of rowIdentifierConflicts) {
      warn(r, `${conflict.field} ${conflict.maskedValue} is used for a different driver; that identifier will be skipped and the rest of this row can still import.`);
      if (!dryRun) {
        results.identifierConflicts.push(conflict);
        results.identifierConflictCount++;
      }
    }

    const truckRegistration = withCountryPrefix(r, normalizeFleetIdentifier(r.truckRegistration), 'VEHICLE', 'Truck');
    const trailerRegistration = withCountryPrefix(r, normalizeFleetIdentifier(r.trailerRegistration), 'TRAILER', 'Trailer');
    let truckChanged = false;
    let relationshipChanged = false;
    let driverChanged = false;
    let docsChanged = 0;
    let driverLabel = null;
    try {
      // ── 1) Truck: match first, create only when genuinely new. ─────────────
      let truck = simulatedTrucks.get(truckRegistration) || assetFromImportIndex(fleetIndex, truckRegistration, 'VEHICLE');
      if (!truck && tcMode) {
        const near = nearbyPlates(truckPlates, truckRegistration);
        const error = new Error(near.length
          ? `Truck ${truckRegistration} is not on the fleet — did you mean ${near.join(' or ')}?`
          : `Truck ${truckRegistration} is not on the fleet. A TC sheet only uses existing trucks — add the truck first.`);
        error.suggestions = near.length ? [{
          field: 'truckRegistration', label: 'Truck', typed: truckRegistration, options: near,
          typedNote: 'Not on your fleet', optionNotes: notesFor(near, truckWhere),
        }] : [];
        throw error;
      }
      if (!truck) {
        { const near = nearbyPlates(truckPlates, truckRegistration);
          suggest(rowNo, { field: 'truckRegistration', label: 'Truck', typed: truckRegistration, options: near, typedNote: 'Not on your fleet', optionNotes: notesFor(near, truckWhere) }); }
        const data = {
          companyId, registrationNumber: truckRegistration,
          make: r.truckMake || null, model: r.truckModel || null,
          chassisNumber: normalizeFleetIdentifier(r.truckChassisNumber),
          ownerName: r.truckOwnerName || null,
          createdById: req.user.id, updatedById: req.user.id,
        };
        if (dryRun) {
          truck = { id: `preview-truck-${rowNo}`, ...data };
        } else {
          truck = await prisma.$transaction(async (tx) => {
            const row = await tx.vehicle.create({ data });
            await syncFleetAssetIdentity({ companyId, assetType: 'VEHICLE', assetId: row.id, registrationNumber: row.registrationNumber, chassisNumber: row.chassisNumber, tx });
            return row;
          });
          await ensureQr('VEHICLE', truck.id, companyId);
          fleetIndex.setVehicle(truck);
        }
        simulatedTrucks.set(truckRegistration, truck);
        notePlate(rowNo, describeNewPlate('Truck', truckRegistration, truckPlates));
        results.trucksCreated++; truckChanged = true;
      } else {
        results.trucksMatched++;
        const incoming = {
          make: r.truckMake || null,
          model: r.truckModel || null,
          chassisNumber: normalizeFleetIdentifier(r.truckChassisNumber),
          ownerName: r.truckOwnerName || null,
        };
        let { patch, fields } = fillMissing(truck, incoming, ['make', 'model', 'chassisNumber', 'ownerName']);
        if (fields.length) {
          if (dryRun) {
            truck = { ...truck, ...patch };
          } else {
            // Chassis can legitimately conflict with a bad spreadsheet value. Do
            // not reject an otherwise valid existing Complete Set: keep the
            // existing asset, skip only that unsafe field, and continue.
            try {
              truck = await prisma.$transaction(async (tx) => {
                const row = await tx.vehicle.update({ where: { id: truck.id }, data: { ...patch, updatedById: req.user.id } });
                await syncFleetAssetIdentity({ companyId, assetType: 'VEHICLE', assetId: row.id, registrationNumber: row.registrationNumber, chassisNumber: row.chassisNumber, tx });
                return row;
              });
            } catch (e) {
              if (patch.chassisNumber) {
                warn(r, `truck ${truck.registrationNumber}: uploaded chassis was not applied (${e.message}); other missing details were still updated`);
                ({ patch, fields } = fillMissing(truck, { ...incoming, chassisNumber: null }, ['make', 'model', 'ownerName']));
                if (fields.length) truck = await prisma.vehicle.update({ where: { id: truck.id }, data: { ...patch, updatedById: req.user.id } });
              } else throw e;
            }
          }
          if (fields.length) {
            results.trucksUpdated++; results.truckFieldsUpdated += fields.length; truckChanged = true;
          }
          simulatedTrucks.set(truckRegistration, truck);
          fleetIndex.setVehicle(truck);
        }
        // Best-effort identity backfill for old records; a stale/conflicting
        // chassis identity must not reject the Complete Set row.
        if (!dryRun) {
          await syncFleetAssetIdentity({ companyId, assetType: 'VEHICLE', assetId: truck.id, registrationNumber: truck.registrationNumber, chassisNumber: truck.chassisNumber }).catch((e) => warn(r, `truck identity index could not be fully refreshed: ${e.message}`));
        }
      }

      // TC sheet comment: kept as a note on the truck (added once, never repeated).
      let commentSaved = false;
      const comment = tcMode ? String(r.comment ?? '').trim() : '';
      if (comment && !String(truck.notes || '').includes(comment)) {
        const notes = truck.notes ? `${truck.notes}\n${comment}` : comment;
        truck = dryRun ? { ...truck, notes } : await prisma.vehicle.update({ where: { id: truck.id }, data: { notes, updatedById: req.user.id } });
        simulatedTrucks.set(truckRegistration, truck);
        if (!dryRun) fleetIndex.setVehicle(truck);
        results.notesSaved = (results.notesSaved || 0) + 1;
        commentSaved = true; truckChanged = true;
      }

      // Capture current relationships before changing them so the summary can
      // distinguish a new Complete Set from an updated one.
      const previousTrailerLink = currentTrailerByVehicle.get(truck.id) || null;
      const previousDriverLink = currentDriverByVehicle.get(truck.id) || null;
      const hadSet = !!(previousTrailerLink || previousDriverLink);
      const changeConfirmations = [];
      let previousDriverName = '';
      let previousTrailerRegistration = '';
      let previousCoordinatorName = '';
      if (dryRun && previousDriverLink) {
        const previousDriver = driverById.get(previousDriverLink.driverId);
        const previousEmployee = previousDriver?.employeeId
          ? employeeById.get(previousDriver.employeeId)
          : null;
        previousDriverName = previousDriver?.operationalName
          || [previousEmployee?.firstName, previousEmployee?.middleName, previousEmployee?.lastName].filter(Boolean).join(' ')
          || previousDriver?.externalName || previousDriver?.licenceName || 'Current driver';
      }
      if (dryRun && previousTrailerLink) {
        const previousTrailer = fleetIndex.trailerById.get(previousTrailerLink.trailerId);
        previousTrailerRegistration = previousTrailer?.registrationNumber || 'Current trailer';
      }
      if (dryRun && truck.assignedCoordinatorId) {
        const previousCoordinator = employeeById.get(truck.assignedCoordinatorId);
        previousCoordinatorName = [previousCoordinator?.firstName, previousCoordinator?.middleName, previousCoordinator?.lastName].filter(Boolean).join(' ') || 'Current TC';
      }

      // ── 2) Trailer: same update-not-reject behaviour. ──────────────────────
      let trailer = null;
      if (trailerRegistration) {
        trailer = simulatedTrailers.get(trailerRegistration) || assetFromImportIndex(fleetIndex, trailerRegistration, 'TRAILER');
        if (!trailer) {
          const data = {
            companyId, registrationNumber: trailerRegistration,
            trailerType: upper(r.trailerType),
            chassisNumber: normalizeFleetIdentifier(r.trailerChassisNumber),
            ownerName: r.trailerOwnerName || null,
            createdById: req.user.id, updatedById: req.user.id,
          };
          if (dryRun) {
            trailer = { id: `preview-trailer-${rowNo}`, ...data };
          } else {
            trailer = await prisma.$transaction(async (tx) => {
              const row = await tx.trailer.create({ data });
              await syncFleetAssetIdentity({ companyId, assetType: 'TRAILER', assetId: row.id, registrationNumber: row.registrationNumber, chassisNumber: row.chassisNumber, tx });
              return row;
            });
            fleetIndex.setTrailer(trailer);
            await ensureQr('TRAILER', trailer.id, companyId);
          }
          simulatedTrailers.set(trailerRegistration, trailer);
          notePlate(rowNo, describeNewPlate('Trailer', trailerRegistration, trailerPlates, { idle: idleTrailerPlates }));
          { const near = nearbyPlates(trailerPlates, trailerRegistration);
            suggest(rowNo, {
              field: 'trailerRegistration', label: 'Trailer', typed: trailerRegistration, options: near,
              current: previousTrailerRegistration || null, typedNote: 'Not on your fleet', optionNotes: notesFor(near, trailerWhere),
            }); }
          results.trailersCreated++;
        } else {
          results.trailersMatched++;
          const incoming = {
            trailerType: upper(r.trailerType),
            chassisNumber: normalizeFleetIdentifier(r.trailerChassisNumber),
            ownerName: r.trailerOwnerName || null,
          };
          let { patch, fields } = fillMissing(trailer, incoming, ['trailerType', 'chassisNumber', 'ownerName']);
          if (fields.length) {
            if (dryRun) {
              trailer = { ...trailer, ...patch };
            } else {
              try {
                trailer = await prisma.$transaction(async (tx) => {
                  const row = await tx.trailer.update({ where: { id: trailer.id }, data: { ...patch, updatedById: req.user.id } });
                  await syncFleetAssetIdentity({ companyId, assetType: 'TRAILER', assetId: row.id, registrationNumber: row.registrationNumber, chassisNumber: row.chassisNumber, tx });
                  return row;
                });
              } catch (e) {
                if (patch.chassisNumber) {
                  warn(r, `trailer ${trailer.registrationNumber}: uploaded chassis was not applied (${e.message}); other missing details were still updated`);
                  ({ patch, fields } = fillMissing(trailer, { ...incoming, chassisNumber: null }, ['trailerType', 'ownerName']));
                  if (fields.length) trailer = await prisma.trailer.update({ where: { id: trailer.id }, data: { ...patch, updatedById: req.user.id } });
                } else throw e;
              }
            }
            if (fields.length) { results.trailersUpdated++; results.trailerFieldsUpdated += fields.length; }
            simulatedTrailers.set(trailerRegistration, trailer);
          }
          if (!dryRun) {
            await syncFleetAssetIdentity({ companyId, assetType: 'TRAILER', assetId: trailer.id, registrationNumber: trailer.registrationNumber, chassisNumber: trailer.chassisNumber }).catch((e) => warn(r, `trailer identity index could not be fully refreshed: ${e.message}`));
          }
        }

        const sameHook = previousTrailerLink?.trailerId === trailer.id;
        if (!sameHook) {
          if (dryRun && previousTrailerLink) {
            changeConfirmations.push({ type: 'Trailer', from: previousTrailerRegistration, to: trailer.registrationNumber || trailerRegistration });
          }
          const trailerOldLink = currentTrailerByTrailer.get(trailer.id) || null;
          if (dryRun && trailerOldLink && trailerOldLink.vehicleId !== truck.id) {
            const priorVehicle = fleetIndex.vehicleById.get(trailerOldLink.vehicleId);
            changeConfirmations.push({
              type: 'Trailer truck',
              from: `${trailer.registrationNumber} on ${priorVehicle?.registrationNumber || 'another truck'}`,
              to: `${trailer.registrationNumber} on ${truck.registrationNumber}`,
            });
          }
          if (!dryRun) {
            await prisma.$transaction(async (tx) => {
              await tx.vehicleTrailerAssignment.updateMany({ where: { companyId, unassignedAt: null, OR: [{ vehicleId: truck.id }, { trailerId: trailer.id }] }, data: { unassignedAt: new Date() } });
              await tx.trailer.updateMany({ where: { companyId, assignedVehicleId: truck.id, NOT: { id: trailer.id } }, data: { assignedVehicleId: null } });
              await tx.trailer.update({ where: { id: trailer.id }, data: { assignedVehicleId: truck.id, updatedById: req.user.id } });
              await tx.vehicleTrailerAssignment.create({ data: { companyId, vehicleId: truck.id, trailerId: trailer.id, assignedById: req.user.id } });
            });
          }
          for (const oldLink of [previousTrailerLink, trailerOldLink]) {
            if (!oldLink) continue;
            if (currentTrailerByVehicle.get(oldLink.vehicleId)?.id === oldLink.id) currentTrailerByVehicle.delete(oldLink.vehicleId);
            if (currentTrailerByTrailer.get(oldLink.trailerId)?.id === oldLink.id) currentTrailerByTrailer.delete(oldLink.trailerId);
          }
          const nextTrailerLink = { id: `import-${rowNo}-trailer-link`, vehicleId: truck.id, trailerId: trailer.id };
          currentTrailerByVehicle.set(truck.id, nextTrailerLink);
          currentTrailerByTrailer.set(trailer.id, nextTrailerLink);
          results.trailersHooked++; relationshipChanged = true;
          if (trailerOldLink && trailerOldLink.vehicleId !== truck.id) results.trailersReassigned++;
        } else if (trailer.assignedVehicleId !== truck.id) {
          if (!dryRun) await prisma.trailer.update({ where: { id: trailer.id }, data: { assignedVehicleId: truck.id, updatedById: req.user.id } });
          relationshipChanged = true;
        }
      }

      // ── 3) Driver: match employee profile or existing external profile. ────
      let driver = null;
      let employee = null;
      if (r.driverName || r.driverPhone || r.licenceNumber) {
        const driverName = String(r.driverName || '').trim();
        const driverPhone = String(r.driverPhone || '').trim();
        const licenceNumber = String(r.licenceNumber || '').trim();
        driverLabel = driverName || driverPhone || licenceNumber || null;
        employee = findEmployee(driverName, driverPhone);
        driver = findDriver(driverName, driverPhone, licenceNumber, employee);

        const incomingDriver = {
          licenceNumber: rowIdentifierConflicts.some((conflict) => conflict.field === 'Licence Number') ? null : licenceNumber || null,
          licenceClass: r.licenceClass || null,
          licenceName: driverName || null,
          licenceExpiry: date(r.licenceExpiry), nationality: r.nationality || null,
          passportNumber: rowIdentifierConflicts.some((conflict) => conflict.field === 'Passport Number') ? null : r.passportNumber || null, passportExpiry: date(r.passportExpiry),
          ...(!employee ? { externalPhone: driverPhone || null } : {}),
        };

        if (driver) {
          results.driversMatched++;
          const { patch, fields } = fillMissing(driver, incomingDriver, ['licenceNumber', 'licenceClass', 'licenceName', 'licenceExpiry', 'nationality', 'passportNumber', 'passportExpiry', ...(!driver.employeeId ? ['externalPhone'] : [])]);
          // TC sheet: the sheet is the truth — its phone, licence and passport replace the old ones.
          if (tcMode) {
            const digits = (value) => String(value || '').replace(/[^0-9]/g, '').replace(/^0(?=\d{9}$)/, '255');
            const ident = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
            const overrides = [
              // [field, label, sheet value (null when it clashes with another driver), same()]
              ['externalPhone', 'Driver phone', !driver.employeeId ? driverPhone : '', digits],
              ['licenceNumber', 'Licence number', incomingDriver.licenceNumber, ident],
              ['passportNumber', 'Passport number', incomingDriver.passportNumber, ident],
            ];
            for (const [field, label, value, same] of overrides) {
              if (!value || field in patch || same(driver[field]) === same(value)) continue;
              if (dryRun) changeConfirmations.push({ type: label, from: driver[field] || '(none)', to: value });
              patch[field] = value; fields.push(field);
            }
          }
          // A driver created by an earlier import with no recognizable Driver
          // Name column falls back to the placeholder "External driver" (or a
          // blank name). fillMissing() would never replace it since the field
          // isn't "empty" — heal it explicitly once a real name is uploaded.
          // Confirmed at preview: same person, the sheet's spelling is the right one.
          const renameTo = r.__driverRename;
          if (renameTo && driver.employeeId) {
            warn(r, `driver ${driverName} is a staff member — change the name on their employee record instead.`);
          } else if (renameTo) {
            const oldKey = matchKey(driver.externalName || driver.licenceName || driver.operationalName || '');
            const renamed = ['externalName', 'licenceName', 'operationalName']
              .filter((field) => (field === 'externalName' || (driver[field] && matchKey(driver[field]) === oldKey)) && driver[field] !== renameTo);
            if (renamed.length && dryRun) changeConfirmations.push({ type: 'Driver name', from: driver.externalName || driver.licenceName || driverName, to: renameTo });
            for (const field of renamed) { patch[field] = renameTo; if (!fields.includes(field)) fields.push(field); }
            if ('licenceName' in patch) patch.licenceName = renameTo; // filled from the old spelling above
          }
          if (renameTo && !driver.employeeId) {
            // Renamed above; the placeholder check below does not apply.
          } else if (!driver.employeeId && driverName && (!driver.externalName || /^external driver$/i.test(driver.externalName))) {
            patch.externalName = driverName; fields.push('externalName');
          } else if (!driver.employeeId && !driverName && (!driver.externalName || /^external driver$/i.test(driver.externalName))) {
            warn(r, `driver ${driverPhone || licenceNumber || 'record'} still has no name — the "Driver Name" column was not recognized in your file (or was left blank).`);
          }
          if (fields.length) {
            if (dryRun) {
              driver = { ...driver, ...patch };
              cacheDriver(driver);
            } else {
              driver = await prisma.driverProfile.update({ where: { id: driver.id }, data: { ...patch, updatedById: req.user.id } });
              cacheDriver(driver);
            }
            results.driversUpdated++; results.driverFieldsUpdated += fields.length; driverChanged = true;
          }
        } else if (employee) {
          if (dryRun) {
            driver = { id: `preview-driver-${rowNo}`, companyId, employeeId: employee.id, ...incomingDriver };
            cacheDriver(driver);
          } else {
            driver = await prisma.driverProfile.create({ data: { companyId, employeeId: employee.id, createdById: req.user.id, updatedById: req.user.id, ...incomingDriver } });
            cacheDriver(driver);
          }
          results.driversCreated++; driverChanged = true;
        } else {
          const phone = formatPhone(driverPhone) || '';
          const phoneCandidates = [
            ...(employeeByPhone.get(phone) || []),
            ...(driverByPhone.get(phone) || []),
          ];
          const licenceCandidates = driverByLicence.get(matchKey(licenceNumber)) || [];
          const incomingNameKey = matchKey(driverName);
          const conflictingPhone = phone && phoneCandidates.some((candidate) => {
            const names = candidate.firstName !== undefined
              ? employeeNameKeys(candidate)
              : driverNameKeys(candidate);
            return names.length > 0 && !names.includes(incomingNameKey);
          });
          const conflictingLicence = hasAmbiguousImportLicence(licenceNumber)
            && licenceCandidates.every((candidate) => !driverNameKeys(candidate).includes(incomingNameKey));
          if (conflictingPhone || conflictingLicence) {
            warn(r, 'an identifier is shared by different driver names; a separate driver record will be used to keep the truck assignments distinct.');
          }
          if (!fleetSetting?.allowExternalDrivers) {
            warn(r, `driver "${driverName || licenceNumber || driverPhone}" was not matched; truck/trailer set was still updated. Enable external drivers or create the employee/driver first to assign the driver.`);
          } else {
            if (!driverName) warn(r, `driver phone/licence was provided but no name — the "Driver Name" column was not recognized in your file (or was left blank). The driver was still created; open it and add a name, or fix the column header and re-upload.`);
            /*
             * A driver with the same name and nothing to tell them apart is
             * not a second person. Refuse the row rather than filing a
             * duplicate: if they really are two drivers, a licence number or
             * a phone distinguishes them and this stops applying.
             */
            const twin = findIndistinguishableDriver(
              { name: driverName, licenceNumber, passportNumber: r.passportNumber, externalPhone: driverPhone },
              [...driverById.values()],
            );
            if (twin) {
              throw new Error(`driver "${driverName}" is already on this fleet with no licence or phone to tell the two apart. Add a licence number or phone to this row if they are different people, or remove the row.`);
            }
            // One character out is a question, not a refusal — brothers on one
            // fleet can have names that close.
            const nameWarning = describeNameNearMiss(driverName, driverNameIndex, driverDisplayNames);
            if (nameWarning) {
              notePlate(rowNo, nameWarning);
              const close = nearbyPlates(driverNameIndex, normalizePlate(driverName)).map((key) => driverDisplayNames.get(key)).filter(Boolean);
              const options = [...new Set(close)];
              suggest(rowNo, {
                field: 'driverName', label: 'Driver', typed: driverName, options,
                current: previousDriverName || null, typedNote: 'No driver with this exact name', optionNotes: notesFor(options, driverWhere),
              });
            }

            // One last look at the live table before creating. The snapshot
            // this import matches against cannot see a driver written after
            // the run began — see findExistingDriverLive.
            const live = dryRun ? null : await findExistingDriverLive(companyId, { name: driverName, phone: driverPhone, licence: licenceNumber });
            if (live) {
              driver = live;
              cacheDriver(driver);
              results.driversMatched++;
            } else if (dryRun) {
              driver = { id: `preview-driver-${rowNo}`, companyId, externalName: driverName || null, externalPhone: driverPhone || null, ...incomingDriver };
              cacheDriver(driver);
              results.driversCreated++;
            } else {
              driver = await prisma.driverProfile.create({ data: { companyId, externalName: driverName || null, externalPhone: driverPhone || null, createdById: req.user.id, updatedById: req.user.id, ...incomingDriver } });
              cacheDriver(driver);
              // Push to HR enrollment queue (fire-and-forget)
              pushExternalDriverToHr(driver, companyId, { autoEnroll: true }).catch(() => {});
              results.driversCreated++;
            }
            driverChanged = true;
          }
        }
      }

      // ── 4) Driver assignment updates the active set rather than rejecting. ─
      if (driver) {
        const sameDriver = previousDriverLink?.driverId === driver.id;
        if (!sameDriver) {
          if (dryRun && previousDriverLink) {
            changeConfirmations.push({ type: 'Driver', from: previousDriverName, to: driverLabel || driver.externalName || driver.licenceName || 'Uploaded driver' });
          }
          const priorDriverVehicle = currentDriverByDriver.get(driver.id) || null;
          if (dryRun && priorDriverVehicle && priorDriverVehicle.vehicleId !== truck.id) {
            const priorVehicle = fleetIndex.vehicleById.get(priorDriverVehicle.vehicleId);
            changeConfirmations.push({
              type: 'Driver truck',
              from: `${driverLabel || driver.externalName || 'Uploaded driver'} on ${priorVehicle?.registrationNumber || 'another truck'}`,
              to: `${driverLabel || driver.externalName || 'Uploaded driver'} on ${truck.registrationNumber}`,
            });
          }
          if (!dryRun) {
            await prisma.$transaction(async (tx) => {
              await tx.vehicleDriverAssignment.updateMany({ where: { companyId, unassignedAt: null, OR: [{ vehicleId: truck.id }, { driverId: driver.id }] }, data: { unassignedAt: new Date(), endReason: 'Complete Set bulk update', endedById: req.user.id } });
              await tx.vehicle.updateMany({ where: { companyId, assignedDriverId: driver.id, NOT: { id: truck.id } }, data: { assignedDriverId: null } });
              await tx.driverProfile.updateMany({ where: { companyId, assignedVehicleId: truck.id, NOT: { id: driver.id } }, data: { assignedVehicleId: null } });
              await tx.vehicleDriverAssignment.create({ data: { companyId, vehicleId: truck.id, driverId: driver.id, assignedById: req.user.id, reason: 'Complete Set bulk update' } });
              await tx.vehicle.update({ where: { id: truck.id }, data: { assignedDriverId: driver.id, updatedById: req.user.id } });
              await tx.driverProfile.update({ where: { id: driver.id }, data: { assignedVehicleId: truck.id, updatedById: req.user.id } });
            });
          }
          for (const oldLink of [previousDriverLink, priorDriverVehicle]) {
            if (!oldLink) continue;
            if (currentDriverByVehicle.get(oldLink.vehicleId)?.id === oldLink.id) currentDriverByVehicle.delete(oldLink.vehicleId);
            if (currentDriverByDriver.get(oldLink.driverId)?.id === oldLink.id) currentDriverByDriver.delete(oldLink.driverId);
          }
          const nextDriverLink = { id: `import-${rowNo}-driver-link`, vehicleId: truck.id, driverId: driver.id };
          currentDriverByVehicle.set(truck.id, nextDriverLink);
          currentDriverByDriver.set(driver.id, nextDriverLink);
          truck = { ...truck, assignedDriverId: driver.id };
          fleetIndex.setVehicle(truck);
          driver = { ...driver, assignedVehicleId: truck.id };
          cacheDriver(driver);
          results.driverAssignments++; relationshipChanged = true;
          if (priorDriverVehicle && priorDriverVehicle.vehicleId !== truck.id) results.driversReassigned++;
        } else if (!dryRun) {
          // Repair denormalised pointers on older data without creating a new
          // assignment-history row.
          await Promise.all([
            truck.assignedDriverId === driver.id ? null : prisma.vehicle.update({ where: { id: truck.id }, data: { assignedDriverId: driver.id, updatedById: req.user.id } }),
            driver.assignedVehicleId === truck.id ? null : prisma.driverProfile.update({ where: { id: driver.id }, data: { assignedVehicleId: truck.id, updatedById: req.user.id } }),
          ].filter(Boolean));
          truck = { ...truck, assignedDriverId: driver.id };
          fleetIndex.setVehicle(truck);
          driver = { ...driver, assignedVehicleId: truck.id };
          cacheDriver(driver);
        }

        // ── 5) Documents: update/match rather than duplicate blindly. ─────────
        if (r.documents) {
          for (const chunk of String(r.documents).split('|')) {
            const [rawType, rawNumber, rawExpiry] = chunk.split(':').map((x) => (x || '').trim());
            const type = upper(rawType);
            const documentIdentityField = type === 'DRIVING_LICENCE' ? 'Licence Number' : type === 'PASSPORT' ? 'Passport Number' : null;
            const sourceIdentity = type === 'DRIVING_LICENCE' ? r.licenceNumber : type === 'PASSPORT' ? r.passportNumber : null;
            const documentNumberConflicted = !!documentIdentityField
              && rowIdentifierConflicts.some((conflict) => conflict.field === documentIdentityField)
              && normalizeDriverIdentifier(rawNumber) === normalizeDriverIdentifier(sourceIdentity);
            const number = documentNumberConflicted ? null : rawNumber || null;
            const expiryDate = date(rawExpiry);
            if (!type || !DOC_TYPES.has(type)) { warn(r, `ignored unknown driver document type "${rawType}"`); continue; }
            const existingDoc = String(driver.id).startsWith('preview-driver-')
              ? null
              : number
                ? documentByDriverTypeNumber.get(documentKey(driver.id, type, number)) || null
                : latestDocumentByDriverType.get(`${driver.id}|${type}`) || null;
            if (!existingDoc) {
              if (!dryRun) {
                const createdDoc = await prisma.driverDocument.create({ data: { companyId, driverId: driver.id, type, number, expiryDate } });
                const typeKey = `${driver.id}|${type}`;
                if (!latestDocumentByDriverType.has(typeKey)) latestDocumentByDriverType.set(typeKey, createdDoc);
                if (number) documentByDriverTypeNumber.set(documentKey(driver.id, type, number), createdDoc);
              }
              results.documentsCreated++; docsChanged++;
            } else {
              const patch = {};
              if (missing(existingDoc.number) && number) patch.number = number;
              if (!existingDoc.expiryDate && expiryDate) patch.expiryDate = expiryDate;
              if (Object.keys(patch).length) {
                if (!dryRun) {
                  const updatedDoc = await prisma.driverDocument.update({ where: { id: existingDoc.id }, data: patch });
                  if (updatedDoc.number) documentByDriverTypeNumber.set(documentKey(driver.id, type, updatedDoc.number), updatedDoc);
                  if (latestDocumentByDriverType.get(`${driver.id}|${type}`)?.id === updatedDoc.id) latestDocumentByDriverType.set(`${driver.id}|${type}`, updatedDoc);
                }
                results.documentsUpdated++; docsChanged++;
              }
            }
          }
        }
      }

      let coordinatorChanged = false;
      let coordinatorLabel = null;
      let coordinatorPhoneLabel = null;
      if (opsMode || tcMode) {
        let resolved;
        if (tcMode) {
          resolved = await resolveRowTc(r);
          coordinatorLabel = resolved.name;
          coordinatorPhoneLabel = resolved.phone || null;
        } else {
          coordinatorLabel = String(r.coordinatorName || '').trim();
          const coordinatorKey = matchKey(coordinatorLabel);
          resolved = coordinatorCache.get(coordinatorKey);
          if (!resolved) {
            resolved = await resolveOrCreateCoordinatorFromImport({
              companyId,
              name: coordinatorLabel,
              phone: r.coordinatorPhone,
              email: r.coordinatorEmail,
              dryRun,
            }, req.user);
            if (resolved.created) results.coordinatorsCreated++;
            coordinatorCache.set(coordinatorKey, { ...resolved, created: false });
          }
        }
        coordinatorChanged = !!resolved.wouldCreate || (!!resolved.employeeId && truck.assignedCoordinatorId !== resolved.employeeId);
        if (dryRun && resolved.employeeId && truck.assignedCoordinatorId && truck.assignedCoordinatorId !== resolved.employeeId) {
          changeConfirmations.push({ type: 'TC', from: previousCoordinatorName, to: coordinatorLabel || 'Uploaded TC' });
        }
        if (resolved.employeeId && truck.assignedCoordinatorId !== resolved.employeeId) {
          try {
            await assertCoordinatorCapacity({ companyId, coordinatorId: resolved.employeeId, additional: 1, excludeVehicleId: truck.id });
          } catch (e) {
            const max = e.details?.max;
            if (max == null) throw e;
            throw new Error(`${coordinatorLabel || 'This TC'} already has ${max} trucks — the most allowed (${e.details?.limitSource === 'COORDINATOR' ? 'their own limit' : 'the company limit'} in Fleet Settings → TC capacity). Raise the limit, or move trucks they no longer run to another TC, then import again.`);
          }
          const coordinatorDriverId = driver?.id || truck.assignedDriverId;
          if (!dryRun) {
            await prisma.$transaction(async (tx) => {
              await tx.vehicle.update({ where: { id: truck.id }, data: { assignedCoordinatorId: resolved.employeeId, updatedById: req.user.id } });
              if (coordinatorDriverId) {
                await tx.driverProfile.update({ where: { id: coordinatorDriverId }, data: { assignedCoordinatorId: resolved.employeeId, updatedById: req.user.id } });
              }
              await tx.trip.updateMany({
                where: { vehicleId: truck.id, deletedAt: null, status: { notIn: ['COMPLETED', 'CANCELLED'] } },
                data: { coordinatorId: resolved.employeeId, updatedById: req.user.id },
              });
            });
          }
          truck = { ...truck, assignedCoordinatorId: resolved.employeeId };
          fleetIndex.setVehicle(truck);
          if (coordinatorDriverId) {
            const assignedDriver = driverById.get(coordinatorDriverId);
            if (assignedDriver) cacheDriver({ ...assignedDriver, assignedCoordinatorId: resolved.employeeId });
          }
          results.coordinatorsAssigned++;
        }
      }

      if (!hadSet && (trailer || driver)) results.setsCreated++;
      else if (relationshipChanged) results.setsUpdated++;
      else if (!truckChanged && !relationshipChanged && !coordinatorChanged) results.unchanged++;

      if (dryRun) {
        const externalDriverBlocked = (opsMode || tcMode) && (warningsByRow.get(rowNo) || []).some((message) => /was not matched; truck\/trailer set was still updated/i.test(message));
        const newAssetRow = newAssetsByRow.get(rowNo) || [];
        const rowReady = !externalDriverBlocked && (truckChanged || commentSaved || relationshipChanged || driverChanged || docsChanged > 0 || coordinatorChanged || rowIdentifierConflicts.length > 0);
        const parts = [];
        if (truckChanged) parts.push('truck details');
        if (relationshipChanged) parts.push('truck/trailer/driver link');
        if (driverChanged) parts.push('driver details');
        if (docsChanged) parts.push(`${docsChanged} document(s)`);
        if (coordinatorChanged) parts.push(`TC ${coordinatorLabel}`);
        if (commentSaved) parts.push('comment');
        if (rowIdentifierConflicts.length) parts.push(`${rowIdentifierConflicts.length} identifier conflict(s) skipped`);
        preview.push({
          row: rowNo,
          truck: truckRegistration,
          trailer: trailerRegistration || null,
          driver: driverLabel,
          driverPhone: r.driverPhone || null,
          licenceNumber: r.licenceNumber || null,
          passportNumber: r.passportNumber || null,
          identifierConflicts: rowIdentifierConflicts,
          coordinatorName: coordinatorLabel,
          coordinatorPhone: coordinatorPhoneLabel,
          comment: r.comment || null,
          changeConfirmations: [...changeConfirmations, ...newAssetRow.map((message) => ({ type: 'New asset', from: 'not on this fleet', to: message }))],
          newAssets: newAssetRow,
          suggestions: suggestionsByRow.get(rowNo) || [],
          requiresConfirmation: changeConfirmations.length > 0 || newAssetRow.length > 0,
          status: externalDriverBlocked ? 'invalid' : rowReady ? 'ready' : 'unchanged',
          message: [
            externalDriverBlocked ? 'Blocked until the driver can be added' : rowReady ? `Will update: ${parts.join(', ')}` : 'No changes — already matches',
            ...newAssetRow,
            ...changeConfirmations.map((change) => `Change ${change.type}: ${change.from} → ${change.to}`),
            ...(warningsByRow.get(rowNo) || []),
          ].join(' · '),
          include: rowReady,
        });
      }
    } catch (e) {
      // The database refuses a duplicate licence outright; say which driver
      // owns it rather than surfacing the raw constraint name.
      const reason = describeDriverImportError(e) || e.message || 'could not update Complete Set';
      results.skipped++;
      results.errors.push(`Row ${rowNo} (${truckRegistration || r.truckRegistration}): ${reason}`);
      if (dryRun) preview.push({ row: rowNo, truck: truckRegistration || r.truckRegistration || null, trailer: trailerRegistration || null, driver: driverLabel || r.driverName || null, driverPhone: r.driverPhone || null, licenceNumber: r.licenceNumber || null, passportNumber: r.passportNumber || null, comment: r.comment || null, suggestions: [...(e.suggestions || []), ...(suggestionsByRow.get(rowNo) || [])], status: 'invalid', message: reason, include: false });
    }
    sendProgress(results.rowsProcessed);
  }

  if (dryRun) {
    send({
      type: 'done',
      data: {
        preview,
        summary: {
          total: rows.length,
          ready: preview.filter((p) => p.status === 'ready').length,
          excluded: preview.filter((p) => p.status !== 'ready').length,
          identifierConflictCount: [...identifierConflictsByRow.values()].reduce((total, conflicts) => total + conflicts.size, 0),
          // Counted separately so the screen can lead with it: on a dispatch
          // sheet, a new truck or trailer is the exception, not the norm.
          newAssetRows: [...newAssetsByRow.keys()].length,
          newAssetWarnings: [...newAssetsByRow.values()].flat(),
          suggestionCount: preview.reduce((total, row) => total + (row.suggestions?.length || 0), 0),
          ...(tcMode ? { release } : {}),
        },
        parseErrors: errors,
      },
    });
  } else {
    await logActivity({ userId: req.user.id, action: 'IMPORT', entity: tcMode ? 'FleetTruckCoordinator' : 'FleetSet', metadata: results, ipAddress: req.ip });
    send({ type: 'done', data: results });
  }
  } catch (e) {
    send({ type: 'error', message: e.message || 'Import failed unexpectedly', data: results });
  } finally {
    res.end();
  }
}

// ── Bulk drivers ─────────────────────────────────────────────────────────────
async function runDriverImport(req, dryRun, onProgress) {
  const companyId = await requireCompany(req);
  // From the Driver Pool page: new drivers go into the reserve pool (no TC, no truck) for any TC to pick.
  const toPool = String(req.query?.reservePool || '') === '1';
  const newDriverExtras = async () => ({ driverCode: await nextDriverCode(companyId), ...(toPool ? { category: 'RESERVE', assignedCoordinatorId: null } : {}) });
  const { rows, errors } = await resolveRows(req, DRIVER_SPEC);
  if (!rows.length && !errors.length) throw ApiError.badRequest('The sheet has no data rows to import');
  const excludeRows = dryRun ? new Set() : parseExcludeRows(req);

  const [setting, employees, driverProfiles] = await Promise.all([
    prisma.fleetSetting.findUnique({ where: { companyId } }).catch(() => null),
    prisma.employee.findMany({
      where: { companyId, deletedAt: null },
      select: { id: true, firstName: true, lastName: true, personalPhone: true },
    }),
    prisma.driverProfile.findMany({
      where: { companyId, deletedAt: null },
    }),
  ]);
  const normalizeName = (value) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const normalizeIdentifier = (value) => String(value || '').trim().toUpperCase().replace(/[\s-]/g, '');
  const maskIdentifier = (value) => `****${normalizeIdentifier(value).slice(-4)}`;
  const employeeNames = new Map(employees.map((item) => [item.id, normalizeName(`${item.firstName || ''} ${item.lastName || ''}`)]));
  const driverOwnerName = (profile) => normalizeName(profile.externalName || profile.licenceName || employeeNames.get(profile.employeeId) || '');
  const identifierConflictsByRow = new Map();
  const addDriverIdentifierConflict = (row, field, value, sources, conflictsWith) => {
    const entries = identifierConflictsByRow.get(row.__row) || [];
    if (!entries.some((entry) => entry.field === field)) entries.push({
      row: row.__row, truck: '', driver: row.driverName || '', field,
      maskedValue: maskIdentifier(value), sources, conflictsWith: conflictsWith.join(' | '),
      action: 'Identifier skipped; other driver details imported',
    });
    identifierConflictsByRow.set(row.__row, entries);
  };
  const identifierDefinitions = [
    { key: 'licenceNumber', label: 'Licence Number' },
    { key: 'passportNumber', label: 'Passport Number' },
  ];
  for (const definition of identifierDefinitions) {
    const imported = new Map();
    for (const row of rows) {
      const value = normalizeIdentifier(row[definition.key]);
      if (!value || !normalizeName(row.driverName)) continue;
      const group = imported.get(value) || [];
      group.push(row); imported.set(value, group);
    }
    for (const [value, group] of imported) {
      if (new Set(group.map((row) => normalizeName(row.driverName))).size < 2) continue;
      for (const row of group) {
        const others = group.filter((candidate) => normalizeName(candidate.driverName) !== normalizeName(row.driverName));
        addDriverIdentifierConflict(row, definition.label, value, 'Spreadsheet', others.map((item) => `row ${item.__row}, driver ${item.driverName || '—'}`));
      }
    }
    const existingByValue = new Map();
    for (const profile of driverProfiles) {
      const value = normalizeIdentifier(profile[definition.key]);
      if (!value) continue;
      const group = existingByValue.get(value) || [];
      group.push(profile); existingByValue.set(value, group);
    }
    for (const row of rows) {
      const value = normalizeIdentifier(row[definition.key]);
      const name = normalizeName(row.driverName);
      if (!value || !name) continue;
      const owners = existingByValue.get(value) || [];
      const conflicts = owners.filter((owner) => driverOwnerName(owner) !== name);
      if (conflicts.length || owners.length > 1) {
        const reportOwners = owners.length > 1 ? owners : conflicts;
        addDriverIdentifierConflict(row, definition.label, value, 'Existing fleet', reportOwners.map((owner) => `existing driver ${driverOwnerName(owner) || 'Unknown driver'}`));
      }
    }
  }
  const driverIdentifierConflicts = (rowNo) => identifierConflictsByRow.get(rowNo) || [];
  const employeeByPhone = new Map();
  const employeeByName = new Map();
  for (const employee of employees) {
    const phone = formatPhone(employee.personalPhone) || '';
    const name = normalizeName(`${employee.firstName || ''} ${employee.lastName || ''}`);
    if (phone && !employeeByPhone.has(phone)) employeeByPhone.set(phone, employee);
    if (name && !employeeByName.has(name)) employeeByName.set(name, employee);
  }
  const profileByEmployee = new Map(driverProfiles.filter((profile) => profile.employeeId).map((profile) => [profile.employeeId, profile]));
  const preview = [];
  const results = { created: 0, updated: 0, documents: 0, skipped: 0, errors: [...errors], identifierConflictCount: 0, identifierConflicts: [] };
  tickProgress(onProgress, 0, rows.length);
  let processed = 0;
  for (const r of rows) {
    if (!r.driverName && !r.driverPhone && !r.licenceNumber) {
      if (dryRun) preview.push({ row: r.__row, driverName: r.driverName || '', status: 'invalid', message: 'Needs at least a name, phone or licence number', include: false });
      else { results.skipped++; results.errors.push(`Row ${r.__row}: needs at least a name, phone or licence number`); }
      continue; // eslint-disable-line no-continue
    }
    try {
      const rowIdentifierConflicts = driverIdentifierConflicts(r.__row);
      const licenceConflicted = rowIdentifierConflicts.some((conflict) => conflict.field === 'Licence Number');
      const passportConflicted = rowIdentifierConflicts.some((conflict) => conflict.field === 'Passport Number');
      const nameParts = String(r.driverName || '').trim().split(/\s+/);
      const first = nameParts[0]; const last = nameParts.slice(1).join(' ');
      let employee = null;
      if (r.driverPhone) employee = employeeByPhone.get(formatPhone(r.driverPhone)) || null;
      if (!employee && first && last) employee = employeeByName.get(normalizeName(`${first} ${last}`)) || null;

      const driverData = {
        licenceNumber: licenceConflicted ? null : r.licenceNumber || null, licenceClass: r.licenceClass || null, licenceName: r.driverName || null,
        licenceExpiry: date(r.licenceExpiry), nationality: r.nationality || null,
        passportNumber: passportConflicted ? null : r.passportNumber || null, passportExpiry: date(r.passportExpiry),
        ...(r.category ? { category: upper(r.category) } : {}), updatedById: req.user.id,
      };
      const driverUpdateData = onlyProvidedImportValues(driverData, {
        licenceNumber: licenceConflicted ? '' : r.licenceNumber, licenceClass: r.licenceClass, licenceName: r.driverName,
        licenceExpiry: r.licenceExpiry, nationality: r.nationality, passportNumber: passportConflicted ? '' : r.passportNumber,
        passportExpiry: r.passportExpiry, category: r.category,
      });

      if (!employee && !setting?.allowExternalDrivers) {
        const msg = `"${r.driverName || 'driver'}" has no matching employee; enable "external drivers" in Fleet configuration to import external drivers`;
        if (dryRun) preview.push({ row: r.__row, driverName: r.driverName || null, status: 'invalid', message: msg, include: false });
        else { results.skipped++; results.errors.push(`Row ${r.__row}: ${msg}`); }
        continue; // eslint-disable-line no-continue
      }

      const docCount = r.documents ? String(r.documents).split('|').filter((chunk) => { const type = upper((chunk.split(':')[0] || '').trim()); return type && DOC_TYPES.has(type); }).length : 0;

      if (dryRun) {
        const existing = employee ? profileByEmployee.get(employee.id) || null : null;
        const changeConfirmations = existing ? importChangeConfirmations(existing, driverUpdateData, {
          licenceNumber: 'Licence number', licenceClass: 'Licence class', licenceName: 'Licence name',
          licenceExpiry: 'Licence expiry', nationality: 'Nationality', passportNumber: 'Passport number',
          passportExpiry: 'Passport expiry', category: 'Driver category',
        }) : [];
        preview.push({
          row: r.__row, driverName: r.driverName || null, matchedEmployee: !!employee,
          action: existing ? (changeConfirmations.length ? 'update' : 'unchanged') : 'create', status: 'ready',
          message: `${existing ? (changeConfirmations.length ? 'Will update supplied driver details; blank cells keep saved values' : 'No changes; existing driver values will be kept') : `Will create ${employee ? 'matched employee driver' : 'external driver'}${toPool ? ' in the reserve pool' : ''}`}${docCount ? ` + ${docCount} document(s)` : ''}${rowIdentifierConflicts.length ? `; ${rowIdentifierConflicts.length} duplicate licence/passport value(s) will be skipped` : ''}`,
          changeConfirmations, requiresConfirmation: changeConfirmations.length > 0,
          identifierConflicts: rowIdentifierConflicts,
          include: true,
        });
        continue; // eslint-disable-line no-continue
      }
      if (excludeRows.has(r.__row)) { results.skipped++; continue; } // eslint-disable-line no-continue

      for (const conflict of rowIdentifierConflicts) {
        results.identifierConflicts.push(conflict);
        results.identifierConflictCount++;
      }

      let driver = null; let wasUpdate = false; let wasUnchanged = false;
      if (employee) {
        const existing = profileByEmployee.get(employee.id) || null;
        if (existing) {
          const changes = importChangeConfirmations(existing, driverUpdateData, {
            licenceNumber: 'Licence number', licenceClass: 'Licence class', licenceName: 'Licence name',
            licenceExpiry: 'Licence expiry', nationality: 'Nationality', passportNumber: 'Passport number',
            passportExpiry: 'Passport expiry', category: 'Driver category',
          });
          if (!changes.length) { driver = existing; wasUnchanged = true; }
          else { driver = await prisma.driverProfile.update({ where: { id: existing.id }, data: driverUpdateData }); wasUpdate = true; }
        }
        else driver = await prisma.driverProfile.create({ data: { companyId, employeeId: employee.id, createdById: req.user.id, ...driverData, ...(await newDriverExtras()) } });
        profileByEmployee.set(employee.id, driver);
      } else {
        // One last look at the live table — see findExistingDriverLive.
        const live = await findExistingDriverLive(companyId, { name: r.driverName, phone: r.driverPhone, licence: r.licenceNumber });
        if (live) { driver = live; wasUnchanged = true; }
        else {
          driver = await prisma.driverProfile.create({ data: { companyId, externalName: r.driverName || null, externalPhone: r.driverPhone || null, createdById: req.user.id, ...driverData, ...(await newDriverExtras()) } });
          // Push to HR enrollment queue (fire-and-forget)
          pushExternalDriverToHr(driver, companyId, { autoEnroll: true }).catch(() => {});
        }
      }
      if (wasUpdate) results.updated++; else if (wasUnchanged) results.skipped++; else results.created++;

      if (r.documents) {
        for (const chunk of String(r.documents).split('|')) {
          const [rawType, rawNumber, expiry] = chunk.split(':').map((s) => (s || '').trim());
          const type = upper(rawType);
          if (!type || !DOC_TYPES.has(type)) continue; // eslint-disable-line no-continue
          const isConflictedDocument = (type === 'DRIVING_LICENCE' && licenceConflicted && normalizeIdentifier(rawNumber) === normalizeIdentifier(r.licenceNumber))
            || (type === 'PASSPORT' && passportConflicted && normalizeIdentifier(rawNumber) === normalizeIdentifier(r.passportNumber));
          const number = isConflictedDocument ? null : rawNumber;
          await prisma.driverDocument.create({ data: { companyId, driverId: driver.id, type, number: number || null, expiryDate: date(expiry) } });
          results.documents++;
        }
      }
    } catch (e) {
      if (dryRun) preview.push({ row: r.__row, driverName: r.driverName || null, status: 'invalid', message: e.message || 'could not import', include: false });
      else { results.skipped++; results.errors.push(`Row ${r.__row}: ${e.message || 'could not import'}`); }
    }
    processed += 1;
    tickProgress(onProgress, processed, rows.length);
  }

  if (dryRun) {
    return { preview, summary: { total: rows.length, ready: preview.filter((p) => p.status === 'ready').length, excluded: preview.filter((p) => p.status !== 'ready').length, identifierConflictCount: [...identifierConflictsByRow.values()].reduce((total, items) => total + items.length, 0) }, parseErrors: errors };
  }
  return results;
}

export const importDrivers = asyncHandler(async (req, res) => withImportLock(req, 'driver', async () => {
  await deliverImportResult(req, res, {
    dryRun: false,
    run: (onProgress) => runDriverImport(req, false, onProgress),
    after: (results) => logActivity({ userId: req.user.id, action: 'IMPORT', entity: 'FleetDriver', metadata: results, ipAddress: req.ip }),
  });
}));

export const previewDrivers = asyncHandler(async (req, res) => {
  await deliverImportResult(req, res, { dryRun: true, run: (onProgress) => runDriverImport(req, true, onProgress) });
});

// ── TC truck sheet: Truck | Trailer | Driver Name | Phone | Comment ─────────
// Runs through the Complete Set importer (trailer hooked, driver matched) and
// gives every truck to the TC picked on the screen.
export const importTruckCoordinators = asyncHandler(async (req, res) => withImportLock(req, 'TC assignment', () => runSetsImport(req, res, false, false, true)));
export const previewTruckCoordinators = asyncHandler(async (req, res) => runSetsImport(req, res, true, false, true));

function parseExcludeRows(req) {
  const raw = req.body?.excludeRows;
  if (raw == null || raw === '') return new Set();
  try {
    const arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return new Set((Array.isArray(arr) ? arr : []).map(Number));
  } catch {
    return new Set();
  }
}

export const previewOpsImport = asyncHandler(async (req, res) => runSetsImport(req, res, true, true));
export const importOps = asyncHandler(async (req, res) => withImportLock(req, 'OPS', () => runSetsImport(req, res, false, true)));

// In-memory upload for bulk-import spreadsheets (<= 8 MB, .xlsx/.xls/.csv).
const SHEET_RE = /\.(xlsx|xls|csv)$/i;
export const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => (SHEET_RE.test(file.originalname) ? cb(null, true) : cb(new ApiError(400, 'Please upload an Excel (.xlsx) or CSV file'))),
});
