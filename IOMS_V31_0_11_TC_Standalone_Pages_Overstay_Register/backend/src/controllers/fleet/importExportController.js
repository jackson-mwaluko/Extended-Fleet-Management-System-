import ExcelJS from 'exceljs';
import multer from 'multer';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { fleetScopeWhere, canAccessFleetCompany } from '../../utils/fleetAccess.js';
import { ensureQr } from '../../services/fleet/qr.service.js';
import { buildTemplateWorkbook, parseSheetRows } from '../../services/hr/bulkImport.service.js';
import { loadBrand } from '../../utils/companyBrand.js';
import tripSvc from '../../services/fleet/trip.service.js';
import { normalizeFleetIdentifier, syncFleetAssetIdentity } from '../../services/fleet/assetIdentity.service.js';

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
  { key: 'truckRegistration', header: 'Truck Registration', required: true, example: 'T123ABC', note: 'Primary truck identifier. Created only if new; existing trucks are matched and missing details are updated.' },
  { key: 'truckMake', header: 'Truck Make', example: 'Scania', note: 'Truck manufacturer.' },
  { key: 'truckModel', header: 'Truck Model', example: 'R500', note: 'Truck model.' },
  { key: 'truckChassisNumber', header: 'Truck Chassis Number', example: 'XLER5X20009', note: 'Truck VIN / chassis number.' },
  { key: 'truckOwnerName', header: 'Truck Owner', example: 'SSN Group', note: 'Registered truck owner.' },
  { key: 'trailerRegistration', header: 'Trailer Registration', example: 'TRL101AA', note: 'Trailer registration to create/match and hook. Existing trailers are updated/reassigned rather than rejected. Leave blank for no trailer.' },
  { key: 'trailerType', header: 'Trailer Type', example: 'FLATBED', note: 'FLATBED, TANKER, CURTAIN_SIDE…' },
  { key: 'trailerChassisNumber', header: 'Trailer Chassis Number', example: 'TRL-556677', note: 'Trailer chassis number.' },
  { key: 'trailerOwnerName', header: 'Trailer Owner', example: 'SSN Group', note: 'Registered trailer owner.' },
  { key: 'driverName', header: 'Driver Name', example: 'John Mushi', note: 'Driver full name. Matched to an existing employee by name/phone, else added as an external driver.' },
  { key: 'driverPhone', header: 'Driver Phone', example: '0712345678', note: 'Driver mobile number.' },
  { key: 'licenceNumber', header: 'Licence Number', example: 'DL-4455667', note: 'Driving licence number.' },
  { key: 'licenceClass', header: 'Licence Class', example: 'C+E', note: 'Licence class/category.' },
  { key: 'licenceExpiry', header: 'Licence Expiry', example: '2027-06-30', note: 'Licence expiry date (YYYY-MM-DD).' },
  { key: 'nationality', header: 'Nationality', example: 'Tanzanian', note: 'Driver nationality.' },
  { key: 'passportNumber', header: 'Passport Number', example: 'AB123456', note: 'For cross-border drivers.' },
  { key: 'passportExpiry', header: 'Passport Expiry', example: '2029-01-15', note: 'Passport expiry (YYYY-MM-DD).' },
  { key: 'documents', header: 'Documents', example: 'DRIVING_LICENCE:DL-4455667:2027-06-30 | MEDICAL_CERTIFICATE::2026-12-31', note: 'Optional. One or more docs separated by " | ", each as TYPE:number:expiry.' },
];



const TRIP_SPEC = [
  { key: 'truckRegistration', header: 'Truck Registration', required: true, example: 'T123ABC', note: 'Existing truck registration. Driver, trailer and TC are populated from the truck assignment.' },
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
  { key: 'driverName', header: 'Driver Name', required: true, example: 'John Mushi', note: 'Full name. Matched to an existing employee by phone or name; otherwise added as an external driver.' },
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

// Bulk assign trucks to a Transport Coordinator. Truck is matched by
// registration; the TC is matched by employee number, phone, or full name.
const TC_ASSIGN_SPEC = [
  { key: 'truckRegistration', header: 'Truck Registration', required: true, example: 'T123ABC', note: 'Existing truck registration to (re)assign.' },
  { key: 'coordinatorEmployeeNo', header: 'TC Employee No', example: 'EMP-0231', note: 'Transport Coordinator employee number (most reliable match).' },
  { key: 'coordinatorPhone', header: 'TC Phone', example: '0755111222', note: 'TC mobile number (used if employee number is blank).' },
  { key: 'coordinatorName', header: 'TC Name', example: 'Grace Kimaro', note: 'TC full name (used if number and phone are blank).' },
];

const SPECS = { vehicles: VEHICLE_SPEC, trailers: TRAILER_SPEC, sets: SET_SPEC, trips: TRIP_SPEC, drivers: DRIVER_SPEC, 'tc-assignments': TC_ASSIGN_SPEC };
const DOC_TYPES = new Set(['DRIVING_LICENCE', 'PASSPORT', 'VISA', 'NIDA', 'MEDICAL_CERTIFICATE', 'DEFENSIVE_DRIVING', 'DANGEROUS_GOODS', 'CROSS_BORDER_PERMIT', 'EMPLOYMENT_DOC', 'OTHER']);

// ── Small helpers ────────────────────────────────────────────────────────────
const num = (v) => { if (v === '' || v == null) return null; const n = Number(v); return Number.isNaN(n) ? null : n; };
const int = (v) => { const n = num(v); return n == null ? null : Math.trunc(n); };
const date = (v) => { if (!v) return null; const d = v instanceof Date ? v : new Date(v); return Number.isNaN(d.getTime()) ? null : d; };
const upper = (v, fallback = null) => (v ? String(v).trim().toUpperCase() : fallback);

async function assetByRegistration(companyId, registrationNumber, assetType) {
  const identifierKey = normalizeFleetIdentifier(registrationNumber);
  if (!identifierKey) return null;

  // Preferred lookup: the normalized Fleet identity index.
  const identity = await prisma.fleetAssetIdentity.findUnique({
    where: { companyId_identifierKind_identifierKey: { companyId, identifierKind: 'REGISTRATION', identifierKey } },
  }).catch(() => null);
  if (identity) {
    if (identity.assetType !== assetType) {
      const kind = identity.assetType === 'VEHICLE' ? 'truck' : 'trailer';
      throw ApiError.conflict(`Registration ${registrationNumber} already belongs to an existing ${kind}.`);
    }
    const indexed = assetType === 'VEHICLE'
      ? await prisma.vehicle.findUnique({ where: { id: identity.assetId } })
      : await prisma.trailer.findUnique({ where: { id: identity.assetId } });
    if (indexed) return indexed;
  }

  // Compatibility lookup for fleet assets created before FleetAssetIdentity was
  // introduced. This is important for Complete Set imports: an already-created
  // truck/trailer must be UPDATED/MATCHED, never rejected merely because its
  // normalized identity row has not been backfilled yet.
  const model = assetType === 'VEHICLE' ? prisma.vehicle : prisma.trailer;
  const candidates = await model.findMany({
    where: { companyId, deletedAt: null },
    select: { id: true, registrationNumber: true },
  });
  const match = candidates.find((row) => normalizeFleetIdentifier(row.registrationNumber) === identifierKey);
  return match ? model.findUnique({ where: { id: match.id } }) : null;
}

async function requireCompany(req) {
  const companyId = req.body.companyId || req.actingCompanyId;
  if (!companyId) throw ApiError.badRequest('Select a company first (use the company switcher), then import.');
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('You do not have fleet access to this company');
  return companyId;
}

// Accept rows from either an uploaded spreadsheet (multipart file) or a JSON rows[] body.
async function resolveRows(req, spec) {
  if (req.file?.buffer) return parseSheetRows(req.file.buffer, spec);
  const rows = Array.isArray(req.body.rows) ? req.body.rows.map((r, i) => ({ __row: i + 2, ...r })) : [];
  return { rows, errors: [] };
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
  wb.creator = 'IOMS Fleet';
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
  const titles = { vehicles: 'Trucks', trailers: 'Trailers', sets: 'Complete Sets', drivers: 'Drivers', 'tc-assignments': 'Truck → TC Assignments' };
  const wb = await buildTemplateWorkbook({
    title: titles[entity], spec, brand, companyName: company?.name,
    instructions: [
      'Fill one row per record. The first row is a live example — overwrite or delete it.',
      'Columns marked * are required. Extra columns are ignored, so you can keep your own notes.',
      'Re-importing a record with the same Registration Number updates it instead of creating a duplicate.',
    ],
  });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="fleet-${entity}-template.xlsx"`);
  await wb.xlsx.write(res); res.end();
});

// The all-in-one sample workbook: one styled sheet per flow + an instructions
// sheet, so a user can download a single file and choose how to import.
export const sampleWorkbook = asyncHandler(async (req, res) => {
  const { company, brand } = await loadBrand(req.actingCompanyId);
  const primaryArgb = `FF${(brand?.primary || '4F46E5').replace('#', '').toUpperCase()}`;
  const wb = new ExcelJS.Workbook();
  wb.creator = company?.name || 'IOMS Fleet';

  // Cover / instructions sheet.
  const cover = wb.addWorksheet('Read Me', { views: [{ showGridLines: false }] });
  cover.columns = [{ width: 3 }, { width: 100 }];
  const line = (text, opts = {}) => { const row = cover.addRow(['', text]); const cell = row.getCell(2); cell.font = { size: opts.size || 11, bold: !!opts.bold, color: { argb: opts.color || 'FF334155' } }; cell.alignment = { wrapText: true, vertical: 'middle' }; if (opts.height) row.height = opts.height; return row; };
  line(`${company?.name || 'IOMS'} — Fleet Bulk Import Workbook`, { bold: true, size: 16, color: primaryArgb, height: 26 });
  line('Use the tabs below to add trucks, trailers, or complete rigs in bulk.', { size: 11 });
  line('');
  line('Trucks tab', { bold: true, color: primaryArgb });
  line('Add trucks and other vehicles. Registration is the required primary identifier.');
  line('Trailers tab', { bold: true, color: primaryArgb });
  line('Add trailers. Registration is the required primary identifier.');
  line('Complete Sets tab', { bold: true, color: primaryArgb });
  line('Add a whole rig on one row: truck + trailer (hooked automatically) + driver with phone, licence and documents.');
  line('The driver is matched to an existing employee by name or phone; otherwise an external driver is created.');
  line('Trips tab', { bold: true, color: primaryArgb });
  line('Create draft trips by truck registration. The assigned driver, hooked trailer and TC are inherited automatically.');
  line('Trucks already reserved by an unfinished trip, or missing an assignment, are skipped and reported by row.');
  line('Documents column: separate multiple documents with " | " and write each as TYPE:number:expiry, e.g.');
  line('   DRIVING_LICENCE:DL-4455667:2027-06-30 | MEDICAL_CERTIFICATE::2026-12-31', { color: 'FF64748B' });
  line('');
  line('General notes', { bold: true, color: primaryArgb });
  line('• Columns marked * are required.  • Dates use YYYY-MM-DD.  • Registration and chassis numbers are normalized and cannot duplicate a truck OR trailer.');
  line('• Delete the grey example row on each tab before importing, or just overwrite it.');

  const addSheet = (name, spec) => {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = spec.map((c) => ({ key: c.key, width: Math.max(16, (c.header || '').length + 4) }));
    const header = ws.getRow(1);
    spec.forEach((c, i) => {
      const cell = header.getCell(i + 1);
      cell.value = c.header + (c.required ? ' *' : '');
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: primaryArgb } };
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.alignment = { vertical: 'middle', wrapText: true };
    });
    header.height = 24;
    const example = ws.addRow(Object.fromEntries(spec.map((c) => [c.key, c.example ?? ''])));
    example.eachCell((cell) => { cell.font = { italic: true, color: { argb: 'FF94A3B8' } }; });
    return ws;
  };
  addSheet('Trucks', VEHICLE_SPEC);
  addSheet('Trailers', TRAILER_SPEC);
  addSheet('Complete Sets', SET_SPEC);
  addSheet('Trips', TRIP_SPEC);

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="fleet-bulk-import-sample.xlsx"`);
  await wb.xlsx.write(res); res.end();
});

// ── Importers ────────────────────────────────────────────────────────────────
export const importVehicles = asyncHandler(async (req, res) => {
  const companyId = await requireCompany(req);
  const { rows, errors } = await resolveRows(req, VEHICLE_SPEC);
  if (!rows.length && !errors.length) throw ApiError.badRequest('The sheet has no data rows to import');

  const results = { created: 0, updated: 0, skipped: 0, errors: [...errors] };
  for (const r of rows) {
    const registrationNumber = normalizeFleetIdentifier(r.registrationNumber || r.Registration);
    if (!registrationNumber) { results.skipped++; results.errors.push(`Row ${r.__row}: missing registration number`); continue; }
    const data = {
      registrationNumber, make: r.make || null, model: r.model || null, year: int(r.year),
      fuelType: upper(r.fuelType, 'DIESEL'), tankCapacity: num(r.tankCapacity), kmPerLitre: num(r.kmPerLitre),
      payloadCapacity: num(r.payloadCapacity), chassisNumber: normalizeFleetIdentifier(r.chassisNumber), engineNumber: normalizeFleetIdentifier(r.engineNumber),
      ownershipType: upper(r.ownershipType, 'OWNED'), ownerName: r.ownerName || null, updatedById: req.user.id,
    };
    try {
      const existing = await assetByRegistration(companyId, registrationNumber, 'VEHICLE');
      let vehicle;
      if (existing) {
        vehicle = await prisma.$transaction(async (tx) => {
          const row = await tx.vehicle.update({ where: { id: existing.id }, data });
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
        results.created++;
      }
    } catch (e) {
      results.skipped++;
      results.errors.push(`Row ${r.__row}: ${e.message || (e.code === 'P2002' ? 'duplicate registration/chassis' : 'could not save')}`);
    }
  }
  await logActivity({ userId: req.user.id, action: 'IMPORT', entity: 'Vehicle', metadata: results, ipAddress: req.ip });
  res.json({ success: true, data: results });
});

export const importTrailers = asyncHandler(async (req, res) => {
  const companyId = await requireCompany(req);
  const { rows, errors } = await resolveRows(req, TRAILER_SPEC);
  if (!rows.length && !errors.length) throw ApiError.badRequest('The sheet has no data rows to import');

  const results = { created: 0, updated: 0, skipped: 0, errors: [...errors] };
  for (const r of rows) {
    const registrationNumber = normalizeFleetIdentifier(r.registrationNumber || r.Registration);
    if (!registrationNumber) { results.skipped++; results.errors.push(`Row ${r.__row}: missing registration number`); continue; }
    const data = {
      registrationNumber, trailerType: upper(r.trailerType), make: r.make || null, model: r.model || null, year: int(r.year),
      axles: int(r.axles), payloadCapacity: num(r.payloadCapacity), chassisNumber: normalizeFleetIdentifier(r.chassisNumber),
      ownershipType: upper(r.ownershipType, 'OWNED'), ownerName: r.ownerName || null, updatedById: req.user.id,
    };
    try {
      const existing = await assetByRegistration(companyId, registrationNumber, 'TRAILER');
      let trailer;
      if (existing) {
        trailer = await prisma.$transaction(async (tx) => {
          const row = await tx.trailer.update({ where: { id: existing.id }, data });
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
        results.created++;
      }
    } catch (e) {
      results.skipped++;
      results.errors.push(`Row ${r.__row}: ${e.message || (e.code === 'P2002' ? 'duplicate registration/chassis' : 'could not save')}`);
    }
  }
  await logActivity({ userId: req.user.id, action: 'IMPORT', entity: 'Trailer', metadata: results, ipAddress: req.ip });
  res.json({ success: true, data: results });
});



// Create draft trips in bulk using the truck registration as the key. The
// permanent truck assignment supplies the driver, hooked trailer and TC. Rows
// are skipped when the truck is still on an unfinished route or is incomplete.
export const importTrips = asyncHandler(async (req, res) => {
  const companyId = await requireCompany(req);
  const { rows, errors } = await resolveRows(req, TRIP_SPEC);
  if (!rows.length && !errors.length) throw ApiError.badRequest('The sheet has no data rows to import');

  const results = { created: 0, skipped: 0, errors: [...errors] };
  for (const r of rows) {
    const registrationNumber = normalizeFleetIdentifier(r.truckRegistration);
    if (!registrationNumber) { results.skipped++; results.errors.push(`Row ${r.__row}: missing truck registration`); continue; }
    try {
      const vehicle = await assetByRegistration(companyId, registrationNumber, 'VEHICLE');
      if (!vehicle) throw new Error(`truck ${registrationNumber} was not found`);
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

      await tripSvc.createTrip({
        companyId,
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
      results.skipped++;
      results.errors.push(`Row ${r.__row} (${registrationNumber}): ${e.message || 'could not create trip'}`);
    }
  }
  await logActivity({ userId: req.user.id, action: 'IMPORT', entity: 'Trip', metadata: results, ipAddress: req.ip });
  res.json({ success: true, data: results });
});

// Provision/update a whole rig (truck + trailer + driver + documents) per row.
// Existing assets are matched by normalized registration and their MISSING
// information is filled in. Existing values are never silently overwritten.
// Hooking/driver assignments are updated to the uploaded Complete Set instead
// of rejecting the row because the truck/trailer already exists.
export const importSets = asyncHandler(async (req, res) => {
  const companyId = await requireCompany(req);
  const { rows, errors } = await resolveRows(req, SET_SPEC);
  if (!rows.length && !errors.length) throw ApiError.badRequest('The sheet has no data rows to import');

  const results = {
    rowsProcessed: 0,
    trucksCreated: 0, trucksMatched: 0, trucksUpdated: 0, truckFieldsUpdated: 0,
    trailersCreated: 0, trailersMatched: 0, trailersUpdated: 0, trailerFieldsUpdated: 0,
    driversCreated: 0, driversMatched: 0, driversUpdated: 0, driverFieldsUpdated: 0,
    setsCreated: 0, setsUpdated: 0, unchanged: 0,
    trailersHooked: 0, trailersReassigned: 0, driverAssignments: 0, driversReassigned: 0,
    documentsCreated: 0, documentsUpdated: 0,
    skipped: 0, warnings: [], errors: [...errors],
  };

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
  const warn = (r, message) => results.warnings.push(`Row ${r.__row}: ${message}`);

  for (const r of rows) {
    results.rowsProcessed++;
    if (!r.truckRegistration) {
      results.skipped++; results.errors.push(`Row ${r.__row}: missing truck registration`); continue;
    }

    const truckRegistration = normalizeFleetIdentifier(r.truckRegistration);
    const trailerRegistration = normalizeFleetIdentifier(r.trailerRegistration);
    try {
      // ── 1) Truck: match first, create only when genuinely new. ─────────────
      let truck = await assetByRegistration(companyId, truckRegistration, 'VEHICLE');
      let truckChanged = false;
      if (!truck) {
        const data = {
          companyId, registrationNumber: truckRegistration,
          make: r.truckMake || null, model: r.truckModel || null,
          chassisNumber: normalizeFleetIdentifier(r.truckChassisNumber),
          ownerName: r.truckOwnerName || null,
          createdById: req.user.id, updatedById: req.user.id,
        };
        truck = await prisma.$transaction(async (tx) => {
          const row = await tx.vehicle.create({ data });
          await syncFleetAssetIdentity({ companyId, assetType: 'VEHICLE', assetId: row.id, registrationNumber: row.registrationNumber, chassisNumber: row.chassisNumber, tx });
          return row;
        });
        await ensureQr('VEHICLE', truck.id, companyId);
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
          if (fields.length) {
            results.trucksUpdated++; results.truckFieldsUpdated += fields.length; truckChanged = true;
          }
        }
        // Best-effort identity backfill for old records; a stale/conflicting
        // chassis identity must not reject the Complete Set row.
        await syncFleetAssetIdentity({ companyId, assetType: 'VEHICLE', assetId: truck.id, registrationNumber: truck.registrationNumber, chassisNumber: truck.chassisNumber }).catch((e) => warn(r, `truck identity index could not be fully refreshed: ${e.message}`));
      }

      // Capture current relationships before changing them so the summary can
      // distinguish a new Complete Set from an updated one.
      const [previousTrailerLink, previousDriverLink] = await Promise.all([
        prisma.vehicleTrailerAssignment.findFirst({ where: { companyId, vehicleId: truck.id, unassignedAt: null }, orderBy: { assignedAt: 'desc' } }),
        prisma.vehicleDriverAssignment.findFirst({ where: { companyId, vehicleId: truck.id, unassignedAt: null }, orderBy: { assignedAt: 'desc' } }),
      ]);
      const hadSet = !!(previousTrailerLink || previousDriverLink);
      let relationshipChanged = false;

      // ── 2) Trailer: same update-not-reject behaviour. ──────────────────────
      let trailer = null;
      if (trailerRegistration) {
        trailer = await assetByRegistration(companyId, trailerRegistration, 'TRAILER');
        if (!trailer) {
          const data = {
            companyId, registrationNumber: trailerRegistration,
            trailerType: upper(r.trailerType),
            chassisNumber: normalizeFleetIdentifier(r.trailerChassisNumber),
            ownerName: r.trailerOwnerName || null,
            createdById: req.user.id, updatedById: req.user.id,
          };
          trailer = await prisma.$transaction(async (tx) => {
            const row = await tx.trailer.create({ data });
            await syncFleetAssetIdentity({ companyId, assetType: 'TRAILER', assetId: row.id, registrationNumber: row.registrationNumber, chassisNumber: row.chassisNumber, tx });
            return row;
          });
          await ensureQr('TRAILER', trailer.id, companyId);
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
            if (fields.length) { results.trailersUpdated++; results.trailerFieldsUpdated += fields.length; }
          }
          await syncFleetAssetIdentity({ companyId, assetType: 'TRAILER', assetId: trailer.id, registrationNumber: trailer.registrationNumber, chassisNumber: trailer.chassisNumber }).catch((e) => warn(r, `trailer identity index could not be fully refreshed: ${e.message}`));
        }

        const sameHook = previousTrailerLink?.trailerId === trailer.id;
        if (!sameHook) {
          const trailerOldLink = await prisma.vehicleTrailerAssignment.findFirst({ where: { companyId, trailerId: trailer.id, unassignedAt: null }, orderBy: { assignedAt: 'desc' } });
          await prisma.$transaction(async (tx) => {
            await tx.vehicleTrailerAssignment.updateMany({ where: { companyId, unassignedAt: null, OR: [{ vehicleId: truck.id }, { trailerId: trailer.id }] }, data: { unassignedAt: new Date() } });
            await tx.trailer.updateMany({ where: { companyId, assignedVehicleId: truck.id, NOT: { id: trailer.id } }, data: { assignedVehicleId: null } });
            await tx.trailer.update({ where: { id: trailer.id }, data: { assignedVehicleId: truck.id, updatedById: req.user.id } });
            await tx.vehicleTrailerAssignment.create({ data: { companyId, vehicleId: truck.id, trailerId: trailer.id, assignedById: req.user.id } });
          });
          results.trailersHooked++; relationshipChanged = true;
          if (trailerOldLink && trailerOldLink.vehicleId !== truck.id) results.trailersReassigned++;
        } else if (trailer.assignedVehicleId !== truck.id) {
          await prisma.trailer.update({ where: { id: trailer.id }, data: { assignedVehicleId: truck.id, updatedById: req.user.id } });
          relationshipChanged = true;
        }
      }

      // ── 3) Driver: match employee profile or existing external profile. ────
      let driver = null;
      if (r.driverName || r.driverPhone || r.licenceNumber) {
        const driverName = String(r.driverName || '').trim();
        const driverPhone = String(r.driverPhone || '').trim();
        const licenceNumber = String(r.licenceNumber || '').trim();
        const nameParts = driverName.split(/\s+/).filter(Boolean);
        const first = nameParts[0]; const last = nameParts.slice(1).join(' ');
        let employee = null;
        if (driverPhone) employee = await prisma.employee.findFirst({ where: { companyId, deletedAt: null, personalPhone: driverPhone }, select: { id: true } });
        if (!employee && first && last) employee = await prisma.employee.findFirst({ where: { companyId, deletedAt: null, firstName: { equals: first, mode: 'insensitive' }, lastName: { equals: last, mode: 'insensitive' } }, select: { id: true } });

        if (employee) driver = await prisma.driverProfile.findUnique({ where: { employeeId: employee.id } });
        if (!driver && licenceNumber) driver = await prisma.driverProfile.findFirst({ where: { companyId, deletedAt: null, licenceNumber: { equals: licenceNumber, mode: 'insensitive' } } });
        if (!driver && driverPhone) driver = await prisma.driverProfile.findFirst({ where: { companyId, deletedAt: null, externalPhone: driverPhone } });
        if (!driver && driverName) driver = await prisma.driverProfile.findFirst({ where: { companyId, deletedAt: null, externalName: { equals: driverName, mode: 'insensitive' } } });

        const incomingDriver = {
          licenceNumber: licenceNumber || null,
          licenceClass: r.licenceClass || null,
          licenceName: driverName || null,
          licenceExpiry: date(r.licenceExpiry), nationality: r.nationality || null,
          passportNumber: r.passportNumber || null, passportExpiry: date(r.passportExpiry),
        };

        if (driver) {
          results.driversMatched++;
          const { patch, fields } = fillMissing(driver, incomingDriver, ['licenceNumber', 'licenceClass', 'licenceName', 'licenceExpiry', 'nationality', 'passportNumber', 'passportExpiry']);
          if (fields.length) {
            driver = await prisma.driverProfile.update({ where: { id: driver.id }, data: { ...patch, updatedById: req.user.id } });
            results.driversUpdated++; results.driverFieldsUpdated += fields.length;
          }
        } else if (employee) {
          driver = await prisma.driverProfile.create({ data: { companyId, employeeId: employee.id, createdById: req.user.id, updatedById: req.user.id, ...incomingDriver } });
          results.driversCreated++;
        } else {
          const setting = await prisma.fleetSetting.findUnique({ where: { companyId } }).catch(() => null);
          if (!setting?.allowExternalDrivers) {
            warn(r, `driver "${driverName || licenceNumber || driverPhone}" was not matched; truck/trailer set was still updated. Enable external drivers or create the employee/driver first to assign the driver.`);
          } else {
            driver = await prisma.driverProfile.create({ data: { companyId, externalName: driverName || 'External driver', externalPhone: driverPhone || null, createdById: req.user.id, updatedById: req.user.id, ...incomingDriver } });
            results.driversCreated++;
          }
        }
      }

      // ── 4) Driver assignment updates the active set rather than rejecting. ─
      if (driver) {
        const sameDriver = previousDriverLink?.driverId === driver.id;
        if (!sameDriver) {
          const priorDriverVehicle = await prisma.vehicleDriverAssignment.findFirst({ where: { companyId, driverId: driver.id, unassignedAt: null }, orderBy: { assignedAt: 'desc' } });
          await prisma.$transaction(async (tx) => {
            await tx.vehicleDriverAssignment.updateMany({ where: { companyId, unassignedAt: null, OR: [{ vehicleId: truck.id }, { driverId: driver.id }] }, data: { unassignedAt: new Date(), reason: 'Complete Set bulk update' } });
            await tx.vehicle.updateMany({ where: { companyId, assignedDriverId: driver.id, NOT: { id: truck.id } }, data: { assignedDriverId: null } });
            await tx.driverProfile.updateMany({ where: { companyId, assignedVehicleId: truck.id, NOT: { id: driver.id } }, data: { assignedVehicleId: null } });
            await tx.vehicleDriverAssignment.create({ data: { companyId, vehicleId: truck.id, driverId: driver.id, assignedById: req.user.id, reason: 'Complete Set bulk update' } });
            await tx.vehicle.update({ where: { id: truck.id }, data: { assignedDriverId: driver.id, updatedById: req.user.id } });
            await tx.driverProfile.update({ where: { id: driver.id }, data: { assignedVehicleId: truck.id, updatedById: req.user.id } });
          });
          results.driverAssignments++; relationshipChanged = true;
          if (priorDriverVehicle && priorDriverVehicle.vehicleId !== truck.id) results.driversReassigned++;
        } else {
          // Repair denormalised pointers on older data without creating a new
          // assignment-history row.
          await Promise.all([
            truck.assignedDriverId === driver.id ? null : prisma.vehicle.update({ where: { id: truck.id }, data: { assignedDriverId: driver.id, updatedById: req.user.id } }),
            driver.assignedVehicleId === truck.id ? null : prisma.driverProfile.update({ where: { id: driver.id }, data: { assignedVehicleId: truck.id, updatedById: req.user.id } }),
          ].filter(Boolean));
        }

        // ── 5) Documents: update/match rather than duplicate blindly. ─────────
        if (r.documents) {
          for (const chunk of String(r.documents).split('|')) {
            const [rawType, rawNumber, rawExpiry] = chunk.split(':').map((x) => (x || '').trim());
            const type = upper(rawType); const number = rawNumber || null; const expiryDate = date(rawExpiry);
            if (!type || !DOC_TYPES.has(type)) { warn(r, `ignored unknown driver document type "${rawType}"`); continue; }
            const existingDoc = await prisma.driverDocument.findFirst({ where: { companyId, driverId: driver.id, type, ...(number ? { number } : {}) }, orderBy: { createdAt: 'desc' } });
            if (!existingDoc) {
              await prisma.driverDocument.create({ data: { companyId, driverId: driver.id, type, number, expiryDate } });
              results.documentsCreated++;
            } else {
              const patch = {};
              if (missing(existingDoc.number) && number) patch.number = number;
              if (!existingDoc.expiryDate && expiryDate) patch.expiryDate = expiryDate;
              if (Object.keys(patch).length) { await prisma.driverDocument.update({ where: { id: existingDoc.id }, data: patch }); results.documentsUpdated++; }
            }
          }
        }
      }

      if (!hadSet && (trailer || driver)) results.setsCreated++;
      else if (relationshipChanged) results.setsUpdated++;
      else if (!truckChanged && !relationshipChanged) results.unchanged++;
    } catch (e) {
      results.skipped++;
      results.errors.push(`Row ${r.__row} (${truckRegistration || r.truckRegistration}): ${e.message || 'could not update Complete Set'}`);
    }
  }

  await logActivity({ userId: req.user.id, action: 'IMPORT', entity: 'FleetSet', metadata: results, ipAddress: req.ip });
  res.json({ success: true, data: results });
});

// ── Bulk drivers ─────────────────────────────────────────────────────────────
export const importDrivers = asyncHandler(async (req, res) => {
  const companyId = await requireCompany(req);
  const { rows, errors } = await resolveRows(req, DRIVER_SPEC);
  if (!rows.length && !errors.length) throw ApiError.badRequest('The sheet has no data rows to import');

  const setting = await prisma.fleetSetting.findUnique({ where: { companyId } }).catch(() => null);
  const results = { created: 0, updated: 0, documents: 0, skipped: 0, errors: [...errors] };
  for (const r of rows) {
    if (!r.driverName && !r.driverPhone && !r.licenceNumber) { results.skipped++; results.errors.push(`Row ${r.__row}: needs at least a name, phone or licence number`); continue; }
    try {
      const nameParts = String(r.driverName || '').trim().split(/\s+/);
      const first = nameParts[0]; const last = nameParts.slice(1).join(' ');
      let employee = null;
      if (r.driverPhone) employee = await prisma.employee.findFirst({ where: { companyId, deletedAt: null, personalPhone: String(r.driverPhone).trim() }, select: { id: true } });
      if (!employee && first && last) employee = await prisma.employee.findFirst({ where: { companyId, deletedAt: null, firstName: { equals: first, mode: 'insensitive' }, lastName: { equals: last, mode: 'insensitive' } }, select: { id: true } });

      const driverData = {
        licenceNumber: r.licenceNumber || null, licenceClass: r.licenceClass || null, licenceName: r.driverName || null,
        licenceExpiry: date(r.licenceExpiry), nationality: r.nationality || null,
        passportNumber: r.passportNumber || null, passportExpiry: date(r.passportExpiry),
        ...(r.category ? { category: upper(r.category) } : {}), updatedById: req.user.id,
      };

      let driver = null; let wasUpdate = false;
      if (employee) {
        const existing = await prisma.driverProfile.findUnique({ where: { employeeId: employee.id } });
        if (existing) { driver = await prisma.driverProfile.update({ where: { id: existing.id }, data: driverData }); wasUpdate = true; }
        else driver = await prisma.driverProfile.create({ data: { companyId, employeeId: employee.id, createdById: req.user.id, ...driverData } });
      } else {
        if (!setting?.allowExternalDrivers) { results.skipped++; results.errors.push(`Row ${r.__row}: "${r.driverName || 'driver'}" has no matching employee; enable "external drivers" in Fleet configuration to import external drivers`); continue; }
        driver = await prisma.driverProfile.create({ data: { companyId, externalName: r.driverName || 'External driver', externalPhone: r.driverPhone || null, createdById: req.user.id, ...driverData } });
      }
      if (wasUpdate) results.updated++; else results.created++;

      if (r.documents) {
        for (const chunk of String(r.documents).split('|')) {
          const [rawType, number, expiry] = chunk.split(':').map((s) => (s || '').trim());
          const type = upper(rawType);
          if (!type || !DOC_TYPES.has(type)) continue;
          await prisma.driverDocument.create({ data: { companyId, driverId: driver.id, type, number: number || null, expiryDate: date(expiry) } });
          results.documents++;
        }
      }
    } catch (e) { results.skipped++; results.errors.push(`Row ${r.__row}: ${e.message || 'could not import'}`); }
  }
  await logActivity({ userId: req.user.id, action: 'IMPORT', entity: 'FleetDriver', metadata: results, ipAddress: req.ip });
  res.json({ success: true, data: results });
});

// ── Bulk truck → Transport Coordinator assignment ────────────────────────────
export const importTruckCoordinators = asyncHandler(async (req, res) => {
  if (req.user.role === 'TRANSPORT_COORDINATOR') throw ApiError.forbidden('Transport Coordinators cannot bulk reassign trucks between coordinators. Transport/Operations management controls this assignment.');
  const companyId = await requireCompany(req);
  const { rows, errors } = await resolveRows(req, TC_ASSIGN_SPEC);
  if (!rows.length && !errors.length) throw ApiError.badRequest('The sheet has no data rows to import');

  const results = { assigned: 0, unchanged: 0, skipped: 0, errors: [...errors] };
  for (const r of rows) {
    if (!r.truckRegistration) { results.skipped++; results.errors.push(`Row ${r.__row}: missing truck registration`); continue; }
    try {
      const truck = await assetByRegistration(companyId, normalizeFleetIdentifier(r.truckRegistration), 'VEHICLE');
      if (!truck) { results.skipped++; results.errors.push(`Row ${r.__row}: truck ${r.truckRegistration} not found`); continue; }

      // Resolve the coordinator: employee number → phone → full name. Must be an
      // active employee whose user account has the TRANSPORT_COORDINATOR role.
      const tcWhere = { companyId, deletedAt: null, isActive: true, user: { is: { isActive: true, role: 'TRANSPORT_COORDINATOR' } } };
      let coordinator = null;
      if (r.coordinatorEmployeeNo) coordinator = await prisma.employee.findFirst({ where: { ...tcWhere, employeeNo: String(r.coordinatorEmployeeNo).trim() }, select: { id: true } });
      if (!coordinator && r.coordinatorPhone) coordinator = await prisma.employee.findFirst({ where: { ...tcWhere, personalPhone: String(r.coordinatorPhone).trim() }, select: { id: true } });
      if (!coordinator && r.coordinatorName) {
        const parts = String(r.coordinatorName).trim().split(/\s+/); const first = parts[0]; const last = parts.slice(1).join(' ');
        if (first && last) coordinator = await prisma.employee.findFirst({ where: { ...tcWhere, firstName: { equals: first, mode: 'insensitive' }, lastName: { equals: last, mode: 'insensitive' } }, select: { id: true } });
      }
      if (!coordinator) { results.skipped++; results.errors.push(`Row ${r.__row}: no active Transport Coordinator matched (${r.coordinatorEmployeeNo || r.coordinatorPhone || r.coordinatorName || 'blank'})`); continue; }

      if (truck.assignedCoordinatorId === coordinator.id) { results.unchanged++; continue; }

      await prisma.$transaction(async (tx) => {
        await tx.vehicle.update({ where: { id: truck.id }, data: { assignedCoordinatorId: coordinator.id, updatedById: req.user.id } });
        if (truck.assignedDriverId) await tx.driverProfile.update({ where: { id: truck.assignedDriverId }, data: { assignedCoordinatorId: coordinator.id, updatedById: req.user.id } });
        await tx.trip.updateMany({ where: { vehicleId: truck.id, deletedAt: null, status: { notIn: ['COMPLETED', 'CANCELLED'] } }, data: { coordinatorId: coordinator.id, updatedById: req.user.id } });
      });
      results.assigned++;
    } catch (e) { results.skipped++; results.errors.push(`Row ${r.__row}: ${e.message || 'could not assign'}`); }
  }
  await logActivity({ userId: req.user.id, action: 'IMPORT', entity: 'FleetTruckCoordinator', metadata: results, ipAddress: req.ip });
  res.json({ success: true, data: results });
});

// In-memory upload for bulk-import spreadsheets (<= 8 MB, .xlsx/.xls/.csv).
const SHEET_RE = /\.(xlsx|xls|csv)$/i;
export const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => (SHEET_RE.test(file.originalname) ? cb(null, true) : cb(new ApiError(400, 'Please upload an Excel (.xlsx) or CSV file'))),
});
