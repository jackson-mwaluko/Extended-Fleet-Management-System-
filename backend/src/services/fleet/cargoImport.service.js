import { assertTruckAvailable, CLOSED_TRIP_STATUSES, truckTripConflict } from './tripAvailability.service.js';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { buildTemplateWorkbook, parseSheetRows } from '../importWorkbook.service.js';
import { normalizeFleetIdentifier } from './assetIdentity.service.js';
import { normalizeAlias } from '../../../prisma/seeds/cargoReference.seed.js';
import { nextTripNumber, nextShipmentNumber } from './reference.js';
import { resolveRateForTrip } from './cargoRate.service.js';
import { getFleetCargoSettings } from './cargoSettings.service.js';
import {
  computeRevenue, computeVariance, exceedsVarianceThreshold, money2,
} from './cargoMoney.js';
import {
  CARGO_KIND, CARGO_RECORD_SOURCE,
} from './cargoMovement.service.js';
import { annotateImportPreview, buildTruckActivityIndex } from './cargoTruckFrequency.service.js';
import { masterTextKey, normalizeMasterText } from './cargoNormalize.js';
import { normalizeCurrency, revenueOrNull, revenueVariance } from '../../utils/revenue.js';

/** Currency from an import cell, or null with a warning when unreadable. */
function importCurrency(value, warnings) {
  try {
    return normalizeCurrency(value, null);
  } catch {
    warnings.push(`Currency "${value}" is not a 3-letter code (USD, TZS…) and will be ignored`);
    return null;
  }
}

/** Loading import columns — aligned with operations loading workbook (Sheet1). */
export const CARGO_LOADING_IMPORT_SPEC = [
  { key: 'truckRegistration', header: 'TRUCK', required: true, width: 14, aliases: ['Truck', 'Horse No.', 'Horse No', 'Truck Registration'], example: 'T123ABC' },
  { key: 'trailerRegistration', header: 'TRAILER', width: 14, aliases: ['Trailer', 'Trailer No.', 'Trailer Registration'], example: 'TRL101AA' },
  { key: 'driverName', header: 'DRIVER NAME', aliases: ['Driver Name', 'Driver'], example: 'JOHN MUSHI', width: 18 },
  { key: 'client', header: 'CLIENT NAME', aliases: ['Client', 'Customer'], example: 'INSIGHT FREIGHT', width: 22 },
  { key: 'route', header: 'ROUTE', width: 28, aliases: ['Route'], example: 'NDOLA, ZAMBIA - DAR ES SALAAM' },
  { key: 'direction', header: 'DIRECTION', aliases: ['Direction', 'NB/SB'], example: 'NB', width: 10 },
  { key: 'loadingPoint', header: 'LOADING POINT', aliases: ['Loading Point'], example: 'NDOLA, ZAMBIA', width: 20 },
  { key: 'destination', header: 'DESTINATION', aliases: ['Destination'], example: 'DAR ES SALAAM', width: 20 },
  { key: 'cargoType', header: 'CARGO DESCRIPTION', aliases: ['Cargo Description', 'Cargo Type', 'Cargo'], example: 'COAL', width: 18 },
  { key: 'containerNumber', header: 'CONTAINER NUMBER', aliases: ['Container Number'], example: 'MSCU1234567', width: 16 },
  { key: 'containerSize', header: 'CONTAINER SIZE', aliases: ['Container Size'], example: 'LOOSE', width: 14 },
  { key: 'allocationDate', header: 'ALLOCATION DATE', aliases: ['Allocation Date'], example: '2026-08-30', width: 14 },
  { key: 'loadingDate', header: 'LOADING DATE', aliases: ['Loading Date'], example: '2026-09-01', width: 14 },
  { key: 'rate', header: 'RATE', aliases: ['RATE ($)', 'Rate', 'Rate / PMT'], example: 95, width: 12 },
  { key: 'currency', header: 'CURRENCY', aliases: ['Currency', 'Curr', 'CCY'], example: 'USD', width: 10 },
  { key: 'actualTonnage', header: 'TONNAGE', aliases: ['Tonnage (Ton)', 'Loaded Tonnage', 'Tonnage'], example: 32, width: 12 },
  { key: 'revenue', header: 'REVENUE', aliases: ['REVENUE ($)', 'Revenue'], example: 3040, width: 12 },
  { key: 'subContractor', header: 'SUB-CON', aliases: ['Sub-Contractor', 'Sub Contractor'], example: 'SUBCO LTD', width: 14 },
  { key: 'comment', header: 'COMMENT', aliases: ['Comment'], example: '', width: 24 },
  { key: 'referenceNumber', header: '269', template: false, aliases: ['Reference', 'Project Number'], example: '', width: 10 },
];

/** Offloading import columns — aligned with operations offloading workbook (Sheet1). */
export const CARGO_OFFLOADING_IMPORT_SPEC = [
  { key: 'truckRegistration', header: 'Horse No. (Truck)', required: true, aliases: ['Truck', 'Horse No.', 'TRUCK'], example: 'T123ABC', width: 14 },
  { key: 'trailerRegistration', header: 'Trailer No.', aliases: ['Trailer', 'TRAILER'], example: 'TRL101AA', width: 14 },
  { key: 'driverName', header: 'Driver Name', aliases: ['Driver', 'DRIVER NAME'], example: 'JOHN MUSHI', width: 18 },
  { key: 'client', header: 'Client', aliases: ['Client Name', 'CLIENT NAME'], example: 'INSIGHT FREIGHT', width: 22 },
  { key: 'cargoType', header: 'Cargo Description', aliases: ['Cargo Type', 'CARGO DESCRIPTION'], example: 'COAL', width: 18 },
  { key: 'loadingPoint', header: 'Loading Point', aliases: ['LOADING POINT'], example: 'NDOLA, ZAMBIA', width: 20 },
  { key: 'offloadingPoint', header: 'Offloading Point / Destination', aliases: ['Destination', 'Offloading Point', 'DESTINATION'], example: 'DAR ES SALAAM', width: 22 },
  { key: 'direction', header: 'Direction', aliases: ['DIRECTION'], example: 'NB', width: 10 },
  { key: 'offloadedDate', header: 'Offloaded Date', required: true, aliases: ['Offloaded date'], example: '2026-09-05', width: 14 },
  { key: 'deliveredTonnage', header: 'Capacity / Tonnage', aliases: ['Delivered Tonnage', 'Tonnage'], example: 31.5, width: 14 },
  { key: 'rate', header: 'Rate / PMT', aliases: ['Rate'], example: 95, width: 12 },
  { key: 'currency', header: 'Currency', aliases: ['CURRENCY', 'Curr', 'CCY'], example: 'USD', width: 10 },
  { key: 'actualRevenue', header: 'Delivered – Actual Revenue', aliases: ['Actual Revenue', 'Revenue'], example: 2992.5, width: 18 },
  { key: 'shipmentNumber', header: 'Shipment Number', template: false, aliases: ['Shipment'], example: 'SHP-202609-0001', width: 16 },
  { key: 'projectNumber', header: 'Project Number', template: false, example: 'PRJ-2026-14', width: 14 },
];

const SPECS = {
  loading: CARGO_LOADING_IMPORT_SPEC,
  offloading: CARGO_OFFLOADING_IMPORT_SPEC,
};

const norm = (s) => String(s || '').trim().toUpperCase();

/** Normalized text for import matching (spacing, commas, dashes). */
export function importTextKey(value) {
  return String(value || '')
    .trim()
    .replace(/[,;]/g, ' ')
    .replace(/[\u2013\u2014–—]/g, ' ')
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

const locKey = importTextKey;

export function directionImportKey(value) {
  const k = importTextKey(value);
  if (['NB', 'NORTH BOUND', 'NORTHBOUND', 'N'].includes(k)) return 'NB';
  if (['SB', 'SOUTH BOUND', 'SOUTHBOUND', 'S'].includes(k)) return 'SB';
  return k;
}

function tripDestinationLabel(trip) {
  return trip?.offloadingPoint || trip?.destination || '';
}

export function normalizeOffloadingImportRow(row) {
  const next = { ...row };
  if (!next.cargoDescription && next.cargoType) next.cargoDescription = next.cargoType;
  if (!next.offloadingPoint && next.destination) next.offloadingPoint = next.destination;
  if (next.direction) next.direction = directionImportKey(next.direction);
  return next;
}

const OFFLOADING_OPEN_STATUSES = ['LOADED', 'IN_TRANSIT', 'ARRIVED'];
const PERSISTED_MATCH_STATUSES = new Set(['AUTO', 'ALIAS', 'UNMATCHED', 'AMBIGUOUS', 'INVALID']);

export function persistedCargoMatchStatus(...statuses) {
  return statuses.find((status) => PERSISTED_MATCH_STATUSES.has(status)) || 'AUTO';
}

function cargoLabel(row) {
  return row.cargoDescription || row.cargoType;
}

const ROUTE_SEPARATORS = [' → ', ' -> ', ' - ', ' – ', ' — '];

export function normalizeLoadingImportRow(row) {
  const next = { ...row };
  if (next.loadingPoint || next.destination || !next.route) return next;
  const raw = String(next.route).trim();
  for (const sep of ROUTE_SEPARATORS) {
    if (!raw.includes(sep)) continue;
    const [origin, ...rest] = raw.split(sep);
    const dest = rest.join(sep).trim();
    if (origin?.trim() && dest) {
      next.loadingPoint = origin.trim();
      next.destination = dest;
      break;
    }
  }
  return next;
}

export function loadingImportRowFingerprint(row) {
  return [
    normalizeFleetIdentifier(row.truckRegistration),
    locKey(row.loadingPoint),
    locKey(row.destination),
    locKey(row.client),
    locKey(row.loadingDate) || locKey(row.allocationDate) || `row:${row.__row || ''}`,
    locKey(row.direction),
  ].join('|');
}

/** Backfill missing historical dates so rows can import without allocation/loading columns filled. */
export function resolveLoadingImportDates(row) {
  const parsedLoading = parseDateValue(row.loadingDate);
  const parsedAllocation = parseDateValue(row.allocationDate);
  const warnings = [];
  let loadingDate = parsedLoading;
  let allocationDate = parsedAllocation;

  if (row.loadingDate && !parsedLoading) warnings.push('Loading date is invalid and will be inferred');
  if (row.allocationDate && !parsedAllocation) warnings.push('Allocation date is invalid and will be inferred');

  if (!loadingDate && allocationDate) {
    loadingDate = allocationDate;
    warnings.push('Loading date missing; allocation date used');
  }
  if (!allocationDate && loadingDate) allocationDate = loadingDate;
  if (!loadingDate && !allocationDate) {
    const fallback = new Date();
    fallback.setHours(12, 0, 0, 0);
    loadingDate = fallback;
    allocationDate = fallback;
    warnings.push('Allocation and loading dates missing; import date used');
  }
  return { loadingDate, allocationDate, warnings };
}

function loadingRouteLabel(row, loadingLabel, destLabel) {
  if (row.route) return String(row.route).trim();
  const parts = [loadingLabel || row.loadingPoint, destLabel || row.destination].filter(Boolean);
  return parts.length === 2 ? parts.join(' - ') : parts[0] || '';
}

const LOADING_TEMPLATE_FORMULA_ROWS = 300;

function applyLoadingImportSheetFormulas(ws, startRow = 2) {
  const endRow = startRow + LOADING_TEMPLATE_FORMULA_ROWS - 1;
  for (let r = startRow; r <= endRow; r += 1) {
    ws.getRow(r).getCell(5).value = { formula: `IF(AND(G${r}="",H${r}=""),"",G${r}&" - "&H${r})` };
    ws.getRow(r).getCell(16).value = { formula: `IF(OR(N${r}="",O${r}=""),"",N${r}*O${r})` };
  }
}

function fmtMoney(n) {
  if (n == null || n === '' || Number.isNaN(Number(n))) return '';
  return Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function fmtDateOnly(v) {
  if (!v) return '';
  const d = parseDateValue(v);
  return d ? d.toISOString().slice(0, 10) : String(v);
}

function parseDateValue(v) {
  if (!v) return null;
  if (v instanceof Date) return v;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function parseContainerSize(v) {
  const s = norm(v).replace(/\s+/g, '');
  if (['C20', '20', '20FT'].includes(s)) return 'C20';
  if (['C40', '40', '40FT'].includes(s)) return 'C40';
  if (['LOOSE', 'BULK', 'TON'].includes(s)) return 'LOOSE';
  return s;
}

function parseOptionalNumber(v) {
  if (v == null || v === '') return null;
  const parsed = Number(v);
  return Number.isFinite(parsed) ? parsed : null;
}

export function inferHistoricalContainerSize(row) {
  const parsed = parseContainerSize(row?.containerSize);
  if (['C20', 'C40', 'LOOSE'].includes(parsed)) return { value: parsed, warning: null };
  if (row?.containerNumber) {
    return {
      value: null,
      warning: parsed
        ? `Container size "${row.containerSize}" is not recognised and will be left blank`
        : 'Container size is missing and will be left blank; the container number will still be imported',
    };
  }
  return {
    value: 'LOOSE',
    warning: parsed
      ? `Container size "${row.containerSize}" is not recognised; treated as LOOSE because no container number is present`
      : 'Container size is missing; treated as LOOSE because no container number is present',
  };
}

async function loadMasterMaps(companyId) {
  const [clients, aliases, cargoTypes, locations, vehicles, trailers, drivers] = await Promise.all([
    prisma.client.findMany({ where: { companyId, deletedAt: null, isActive: true }, select: { id: true, name: true } }),
    prisma.clientAlias.findMany({ where: { companyId }, select: { id: true, alias: true, clientId: true } }),
    prisma.cargoType.findMany({ where: { companyId, deletedAt: null, isActive: true }, select: { id: true, name: true } }),
    prisma.location.findMany({ where: { companyId, deletedAt: null, isActive: true }, select: { id: true, name: true, country: true } }),
    prisma.vehicle.findMany({ where: { companyId, deletedAt: null }, select: { id: true, registrationNumber: true } }),
    prisma.trailer.findMany({ where: { companyId, deletedAt: null }, select: { id: true, registrationNumber: true } }),
    prisma.driverProfile.findMany({ where: { companyId, deletedAt: null }, select: { id: true, operationalName: true, externalName: true } }),
  ]);

  const clientByName = new Map(clients.map((c) => [norm(c.name), c]));
  const aliasByKey = new Map(aliases.map((a) => [norm(a.alias), a]));
  const cargoByName = new Map(cargoTypes.map((c) => [norm(c.name), c]));
  const locByName = new Map();
  for (const l of locations) {
    locByName.set(norm(l.name), l);
    if (l.country) locByName.set(norm(`${l.name}, ${l.country}`), l);
  }
  const vehicleByReg = new Map(vehicles.map((v) => [normalizeFleetIdentifier(v.registrationNumber), v]));
  const trailerByReg = new Map(trailers.map((t) => [normalizeFleetIdentifier(t.registrationNumber), t]));
  const driverByName = new Map();
  for (const d of drivers) {
    if (d.operationalName) driverByName.set(norm(d.operationalName), d);
    if (d.externalName) driverByName.set(norm(d.externalName), d);
  }

  return { clientByName, aliasByKey, cargoByName, locByName, vehicleByReg, trailerByReg, driverByName };
}

function matchClient(raw, maps) {
  const key = norm(raw);
  if (!key) return { status: 'INVALID', message: 'Client is required' };
  const direct = maps.clientByName.get(key);
  if (direct) return { status: 'AUTO', clientId: direct.id, clientName: direct.name };
  const alias = maps.aliasByKey.get(normalizeAlias(raw));
  if (alias) {
    const client = [...maps.clientByName.values()].find((c) => c.id === alias.clientId);
    return { status: 'ALIAS', clientId: alias.clientId, clientName: client?.name || raw };
  }
  return { status: 'UNMATCHED', message: `Client "${raw}" not found` };
}

/** Match or create cargo clients once per import batch (no duplicate register rows). */
export async function resolveImportClient(raw, maps, companyId, actor, session = {}) {
  const matched = matchClient(raw, maps);
  if (matched.clientId || matched.status === 'ALIAS') return matched;
  if (matched.status === 'INVALID') return matched;

  const name = normalizeMasterText(raw);
  if (!name) return matched;
  const key = masterTextKey(name);
  const pending = session.pendingClients;

  if (pending?.has(key)) {
    const id = pending.get(key);
    return id
      ? { status: 'AUTO', clientId: id, clientName: name }
      : { status: 'AUTO', clientId: null, clientName: name, willCreate: true };
  }

  const existing = [...maps.clientByName.values()].find((c) => masterTextKey(c.name) === key);
  if (existing) {
    maps.clientByName.set(norm(existing.name), existing);
    pending?.set(key, existing.id);
    return { status: 'AUTO', clientId: existing.id, clientName: existing.name };
  }

  if (session.dryRun) {
    pending?.set(key, null);
    return { status: 'AUTO', clientId: null, clientName: name, willCreate: true };
  }

  const created = await prisma.client.create({
    data: { companyId, name, createdById: actor.id },
    select: { id: true, name: true },
  });
  maps.clientByName.set(norm(created.name), created);
  pending?.set(key, created.id);
  return { status: 'AUTO', clientId: created.id, clientName: created.name, created: true };
}

async function ensureResolvedImportClient(resolved, maps, companyId, actor, session) {
  if (resolved.clientId) return;
  const raw = resolved.clientName || resolved.client;
  if (!raw) return;
  const client = await resolveImportClient(raw, maps, companyId, actor, { ...session, dryRun: false });
  resolved.clientId = client.clientId || null;
  resolved.clientName = client.clientName || normalizeMasterText(raw);
}

function matchOne(raw, map, label) {
  const key = norm(raw);
  if (!key) return { status: 'INVALID', message: `${label} is required` };
  const hit = map.get(key);
  if (!hit) return { status: 'UNMATCHED', message: `${label} "${raw}" not found in master data` };
  return { status: 'AUTO', id: hit.id, label: hit.name || hit.registrationNumber || raw };
}

function matchRegistration(raw, map, label) {
  const key = normalizeFleetIdentifier(raw);
  if (!key) return { status: 'INVALID', message: `${label} is required` };
  const hit = map.get(key);
  if (!hit) return { status: 'UNMATCHED', message: `${label} "${raw}" not found in fleet registry` };
  return { status: 'AUTO', id: hit.id, label: hit.registrationNumber || raw };
}

function matchDriver(raw, maps) {
  const key = norm(raw);
  if (!key) return { status: 'INVALID', message: 'Driver is required' };
  const hits = [...maps.driverByName.entries()].filter(([k]) => k.includes(key) || key.includes(k));
  if (hits.length === 1) return { status: 'AUTO', id: hits[0][1].id, label: hits[0][1].operationalName || hits[0][1].externalName };
  if (hits.length > 1) return { status: 'AMBIGUOUS', message: `Multiple drivers match "${raw}"` };
  const exact = maps.driverByName.get(key);
  if (exact) return { status: 'AUTO', id: exact.id, label: exact.operationalName || exact.externalName };
  return { status: 'UNMATCHED', message: `Driver "${raw}" not found` };
}

async function evaluateLoadingRow(row, maps, companyId, options = {}) {
  row = normalizeLoadingImportRow(row);
  const client = await resolveImportClient(row.client, maps, companyId, options.actor, options.importSession);
  const cargo = matchOne(cargoLabel(row), maps.cargoByName, 'Cargo description');
  const loading = matchOne(row.loadingPoint, maps.locByName, 'Loading point');
  const dest = matchOne(row.destination, maps.locByName, 'Destination');
  const truck = matchRegistration(row.truckRegistration, maps.vehicleByReg, 'Truck');
  const trailer = matchRegistration(row.trailerRegistration, maps.trailerByReg, 'Trailer');
  const driver = matchDriver(row.driverName, maps);

  const inferredContainer = inferHistoricalContainerSize(row);
  const containerSize = inferredContainer.value;
  const { loadingDate, allocationDate, warnings: dateWarnings } = resolveLoadingImportDates(row);
  const direction = norm(row.direction);
  const actualTonnage = parseOptionalNumber(row.actualTonnage);
  const rate = parseOptionalNumber(row.rate);
  const expectedRevenue = parseOptionalNumber(row.revenue);

  const blockingIssues = [];
  const warnings = [];
  const isProblem = (match) => ['INVALID', 'UNMATCHED', 'AMBIGUOUS'].includes(match?.status);

  if (isProblem(truck)) blockingIssues.push(truck);
  if (client.willCreate) warnings.push(`Client "${client.clientName}" will be added to the register automatically`);
  else if (isProblem(client)) warnings.push(client.message);
  for (const match of [cargo, loading, dest, trailer, driver]) {
    if (isProblem(match)) warnings.push(match.message);
  }
  if (inferredContainer.warning) warnings.push(inferredContainer.warning);
  warnings.push(...dateWarnings);
  if (direction && !['NB', 'SB'].includes(direction)) warnings.push(`Direction "${row.direction}" is not recognised and will be left blank`);
  if (row.actualTonnage !== '' && row.actualTonnage != null && actualTonnage == null) warnings.push('Tonnage is not numeric and will be left blank');
  if (row.rate !== '' && row.rate != null && rate == null) warnings.push('Rate is not numeric and will be left blank');
  if (row.revenue !== '' && row.revenue != null && expectedRevenue == null) warnings.push('Revenue is not numeric and will be left blank');
  const currency = importCurrency(row.currency, warnings);
  if (containerSize === 'LOOSE' && !actualTonnage) {
    warnings.push('Loaded tonnage is missing for LOOSE cargo');
  }
  if (containerSize !== 'LOOSE' && !row.containerNumber) {
    warnings.push('Container number is missing for this container shipment');
  }

  const shipmentNumber = String(row.shipmentNumber || '').trim();
  let existingTrip = null;
  if (shipmentNumber) {
    existingTrip = await prisma.trip.findFirst({
      where: { companyId, shipmentNumber, tripKind: CARGO_KIND, deletedAt: null },
      include: { loadingRecords: { where: { recordSource: CARGO_RECORD_SOURCE }, take: 1 } },
    });
    if (existingTrip?.loadingRecords?.length) {
      blockingIssues.push({ status: 'INVALID', message: `Shipment ${shipmentNumber} already has a cargo loading record` });
    }
  }

  if (!existingTrip && truck.id && !trailer.id) {
    blockingIssues.push({ status: 'INVALID', message: `Truck ${truck.label || row.truckRegistration} has no trailer. Hook a trailer before creating the shipment.` });
  }

  if (!existingTrip && truck.id && !driver.id) {
    blockingIssues.push({ status: 'INVALID', message: `Truck ${truck.label || row.truckRegistration} has no driver. Assign a driver before creating the shipment.` });
  }

  if (!existingTrip && truck.id) {
    const activeTrip = await prisma.trip.findFirst({
      where: { companyId, vehicleId: truck.id, deletedAt: null, status: { notIn: CLOSED_TRIP_STATUSES } },
      select: { id: true, number: true, shipmentNumber: true, status: true, vehicleId: true },
      orderBy: { createdAt: 'asc' },
    });
    if (activeTrip) blockingIssues.push({ status: 'INVALID', message: truckTripConflict(activeTrip).message });
  }

  if ((truck.id || truck.vehicleId) && existingTrip) {
    const conflict = await prisma.trip.findFirst({ where: {
      vehicleId: truck.vehicleId || truck.id, deletedAt: null, status: { notIn: CLOSED_TRIP_STATUSES },
      id: { not: existingTrip.id },
    } });
    if (conflict) blockingIssues.push({ status: 'INVALID', message: truckTripConflict(conflict).message });
  }
  if (existingTrip && existingTrip.status !== 'ALLOCATED') blockingIssues.push({ status: 'INVALID', message: 'Loading can only be added to an allocated shipment.' });
  const worst = blockingIssues[0];
  const warningMatch = [cargo, loading, dest, trailer, driver].find(isProblem)
    || (isProblem(client) ? client : null);
  const matchStatus = persistedCargoMatchStatus(worst?.status, warningMatch?.status, client.status);

  const ready = !blockingIssues.length;
  const status = !ready ? (worst?.status?.toLowerCase() || 'invalid') : warnings.length ? 'warning' : 'ready';

  let revenuePreview = '';
  if (ready) {
    if (row.revenue != null && row.revenue !== '') revenuePreview = fmtMoney(row.revenue);
    else if (rate != null && actualTonnage != null) {
      try {
        revenuePreview = fmtMoney(computeRevenue({
          rate,
          quantity: actualTonnage,
          rateBasis: containerSize === 'LOOSE' ? 'PER_TON' : 'PER_CONTAINER',
          containerSize,
        }).toNumber());
      } catch { /* preview only */ }
    }
  }

  return {
    row: row.__row,
    truckRegistration: row.truckRegistration || truck.label || '',
    trailerRegistration: row.trailerRegistration || trailer.label || '',
    driverName: row.driverName || driver.label || '',
    direction: row.direction || '',
    client: client.clientName || row.client,
    route: loadingRouteLabel(row, row.loadingPoint || loading.label, row.destination || dest.label),
    cargoDescription: cargo.label || cargoLabel(row),
    loadingPoint: row.loadingPoint || loading.label || '',
    destination: row.destination || dest.label || '',
    containerNumber: row.containerNumber || '',
    containerSize: containerSize || row.containerSize || '',
    allocationDate: fmtDateOnly(allocationDate || row.allocationDate),
    loadingDate: fmtDateOnly(loadingDate || row.loadingDate),
    actualTonnage: row.actualTonnage ?? '',
    rate: row.rate ?? '',
    currency: currency || '',
    revenue: revenuePreview,
    referenceNumber: row.referenceNumber ?? '',
    subContractor: row.subContractor || '',
    comment: row.comment || '',
    shipmentNumber: shipmentNumber || '(auto)',
    status,
    matchStatus,
    message: !ready
      ? (blockingIssues.map((issue) => issue.message).filter(Boolean).join('; ') || 'Invalid row')
      : warnings.length
        ? `Will import with warning: ${warnings.join('; ')}`
        : (existingTrip ? 'Will add loading to existing shipment' : 'Will create historical loaded shipment'),
    include: ready,
    resolved: ready ? {
      existingTripId: existingTrip?.id || null,
      clientId: client.clientId || null,
      clientName: client.clientName || normalizeMasterText(row.client),
      cargoTypeId: cargo.id || null,
      loadingLocationId: loading.id || null,
      destinationLocationId: dest.id || null,
      vehicleId: truck.id,
      trailerId: trailer.id || null,
      driverId: driver.id || null,
      containerSize,
      loadingDate,
      allocationDate,
      shipmentNumber: shipmentNumber || null,
      actualTonnage,
      containerNumber: row.containerNumber || null,
      direction: ['NB', 'SB'].includes(direction) ? direction : null,
      subContractor: row.subContractor || null,
      referenceNumber: row.referenceNumber ? String(row.referenceNumber).trim() : null,
      rate,
      currency,
      expectedRevenue,
      comment: row.comment || null,
      cargoDescription: cargoLabel(row) || null,
      loadingPoint: row.loadingPoint,
      destination: row.destination,
    } : null,
    sourceData: row,
  };
}

/** Trip has clientId/cargoTypeId only — attach { name } for import matching (no Prisma relations). */
export async function attachTripMasterNames(tripOrTrips) {
  const list = Array.isArray(tripOrTrips) ? tripOrTrips : (tripOrTrips ? [tripOrTrips] : []);
  if (!list.length) return Array.isArray(tripOrTrips) ? [] : null;
  const clientIds = [...new Set(list.map((t) => t.clientId).filter(Boolean))];
  const cargoTypeIds = [...new Set(list.map((t) => t.cargoTypeId).filter(Boolean))];
  const [clients, cargoTypes] = await Promise.all([
    clientIds.length ? prisma.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, name: true } }) : [],
    cargoTypeIds.length ? prisma.cargoType.findMany({ where: { id: { in: cargoTypeIds } }, select: { id: true, name: true } }) : [],
  ]);
  const clientById = new Map(clients.map((c) => [c.id, c]));
  const cargoById = new Map(cargoTypes.map((c) => [c.id, c]));
  const enrich = (t) => ({
    ...t,
    client: t.clientId && clientById.has(t.clientId) ? { name: clientById.get(t.clientId).name } : null,
    cargoType: t.cargoTypeId && cargoById.has(t.cargoTypeId) ? { name: cargoById.get(t.cargoTypeId).name } : null,
  });
  const enriched = list.map(enrich);
  return Array.isArray(tripOrTrips) ? enriched : enriched[0] || null;
}

function applyOffloadingCandidateFilters(trips, row, {
  trailerId = null,
  clientId = null,
  useLoading = true,
  useDestination = true,
  useDirection = true,
  useClient = true,
  useCargo = true,
} = {}) {
  let filtered = trips;
  if (useLoading && row.loadingPoint) {
    filtered = filtered.filter((t) => locKey(t.loadingPoint) === locKey(row.loadingPoint));
  }
  if (useDestination && row.offloadingPoint) {
    const want = locKey(row.offloadingPoint);
    filtered = filtered.filter((t) => locKey(tripDestinationLabel(t)) === want);
  }
  if (useDirection && row.direction) {
    const want = directionImportKey(row.direction);
    filtered = filtered.filter((t) => !t.direction || directionImportKey(t.direction) === want);
  }
  if (useClient) {
    if (clientId) filtered = filtered.filter((t) => t.clientId === clientId);
    else if (row.client) {
      const want = locKey(row.client);
      filtered = filtered.filter((t) => locKey(t.client?.name) === want);
    }
  }
  const cargo = cargoLabel(row);
  if (useCargo && cargo) {
    const want = locKey(cargo);
    filtered = filtered.filter((t) => locKey(t.cargoType?.name || t.cargoDescription) === want);
  }
  if (trailerId) {
    const byTrailer = filtered.filter((t) => t.trailerId === trailerId);
    if (byTrailer.length === 1) return byTrailer;
    if (byTrailer.length > 1) filtered = byTrailer;
  }
  return filtered;
}

const OFFLOADING_MATCH_TIERS = [
  { name: 'full', loose: false, flags: { useLoading: true, useDestination: true, useDirection: true, useClient: true, useCargo: true } },
  { name: 'no-cargo', loose: true, flags: { useLoading: true, useDestination: true, useDirection: true, useClient: true, useCargo: false } },
  { name: 'no-direction', loose: true, flags: { useLoading: true, useDestination: true, useDirection: false, useClient: true, useCargo: true } },
  { name: 'route-client', loose: true, flags: { useLoading: true, useDestination: true, useDirection: false, useClient: true, useCargo: false } },
];

export function matchOffloadingTripCandidates(trips, row, { trailerId = null, clientId = null } = {}) {
  for (const tier of OFFLOADING_MATCH_TIERS) {
    const filtered = applyOffloadingCandidateFilters(trips, row, { trailerId, clientId, ...tier.flags });
    if (filtered.length === 1) return { trip: filtered[0], matchTier: tier.name, loose: tier.loose };
    if (filtered.length > 1) return { ambiguous: true, count: filtered.length, matchTier: tier.name };
  }
  return { trip: null, openCount: trips.length };
}

export function filterOffloadingTripCandidates(trips, row, { trailerId = null, consumedTripIds = null, clientId = null } = {}) {
  let filtered = (trips || []).filter((t) => !t.offloadingRecords?.length && OFFLOADING_OPEN_STATUSES.includes(t.status));
  if (consumedTripIds?.size) filtered = filtered.filter((t) => !consumedTripIds.has(t.id));
  const matched = matchOffloadingTripCandidates(filtered, row, { trailerId, clientId });
  if (matched.trip) return [matched.trip];
  if (matched.ambiguous) return filtered;
  return [];
}

export function explainOffloadingTripMiss(openCount, row, truckLabel) {
  if (!openCount) {
    return `No LOADED/IN_TRANSIT shipment for truck ${truckLabel}. Import historical loading first (or record loading on Allocate → Record Loading).`;
  }
  const parts = ['client', 'loading point', 'destination', 'cargo', 'direction'].filter((p) => {
    if (p === 'client') return !!row.client;
    if (p === 'loading point') return !!row.loadingPoint;
    if (p === 'destination') return !!row.offloadingPoint;
    if (p === 'cargo') return !!cargoLabel(row);
    if (p === 'direction') return !!row.direction;
    return false;
  });
  const detail = parts.length ? ` (${parts.join(', ')})` : '';
  return `Truck ${truckLabel} has ${openCount} loaded shipment(s) awaiting offload, but none match this row${detail}. Check text matches the loading import, or add shipment number.`;
}

async function resolveOffloadingImportTrip(row, maps, companyId, { consumedTripIds = null, clientId = null } = {}) {
  const shipmentNumber = String(row.shipmentNumber || '').trim();
  const include = {
    loadingRecords: { where: { recordSource: CARGO_RECORD_SOURCE }, take: 1 },
    offloadingRecords: { where: { recordSource: CARGO_RECORD_SOURCE }, take: 1 },
  };
  if (shipmentNumber) {
    const trip = await prisma.trip.findFirst({
      where: { companyId, shipmentNumber, tripKind: CARGO_KIND, deletedAt: null },
      include,
    });
    const enriched = await attachTripMasterNames(trip);
    return enriched ? { trip: enriched } : null;
  }
  const truck = matchRegistration(row.truckRegistration, maps.vehicleByReg, 'Truck');
  if (!truck.id) return null;
  const trailer = row.trailerRegistration ? matchRegistration(row.trailerRegistration, maps.trailerByReg, 'Trailer') : null;
  const candidates = await prisma.trip.findMany({
    where: {
      companyId,
      tripKind: CARGO_KIND,
      deletedAt: null,
      vehicleId: truck.id,
      status: { in: OFFLOADING_OPEN_STATUSES },
    },
    include,
    orderBy: { createdAt: 'asc' },
  });
  const enriched = await attachTripMasterNames(candidates);
  let open = enriched.filter((t) => !t.offloadingRecords?.length && OFFLOADING_OPEN_STATUSES.includes(t.status));
  if (consumedTripIds?.size) open = open.filter((t) => !consumedTripIds.has(t.id));
  const matched = matchOffloadingTripCandidates(open, row, { trailerId: trailer?.id || null, clientId });
  if (matched.trip) return { trip: matched.trip, matchTier: matched.matchTier, loose: matched.loose };
  if (matched.ambiguous) return { ambiguous: true, count: matched.count };
  return { miss: true, openCount: open.length };
}

async function evaluateOffloadingRow(row, maps, companyId, options = {}) {
  row = normalizeOffloadingImportRow(row);
  const shipmentNumber = String(row.shipmentNumber || '').trim();
  const offloadedDate = parseDateValue(row.offloadedDate);
  const truck = matchRegistration(row.truckRegistration, maps.vehicleByReg, 'Truck');
  const trailer = row.trailerRegistration ? matchRegistration(row.trailerRegistration, maps.trailerByReg, 'Trailer') : null;
  const driver = row.driverName ? matchDriver(row.driverName, maps) : null;
  const clientResolved = row.client
    ? await resolveImportClient(row.client, maps, companyId, options.actor, { dryRun: true, pendingClients: new Map() })
    : null;
  const clientId = clientResolved?.clientId || null;
  const issues = [];
  const warnings = [];

  if (truck.status === 'INVALID' || truck.status === 'UNMATCHED') issues.push({ message: truck.message || 'Truck is required' });
  if (!offloadedDate) issues.push({ message: 'Offloaded date is invalid or missing' });
  if (trailer?.status === 'UNMATCHED') issues.push({ message: trailer.message });
  if (driver?.status === 'UNMATCHED' || driver?.status === 'AMBIGUOUS') issues.push({ message: driver.message });

  let trip = null;
  let matchLoose = false;
  if (!issues.length) {
    const resolved = await resolveOffloadingImportTrip(row, maps, companyId, { ...options, clientId });
    if (resolved?.ambiguous) {
      issues.push({ message: `Multiple loaded shipments match this row (${resolved.count}). Add shipment number or narrow client/route.` });
    } else if (resolved?.miss) {
      issues.push({
        message: explainOffloadingTripMiss(resolved.openCount, row, row.truckRegistration || truck.label || ''),
      });
    } else if (resolved?.trip) {
      trip = resolved.trip;
      matchLoose = !!resolved.loose;
      if (matchLoose) warnings.push('Matched with relaxed cargo/direction rules — confirm the shipment before import.');
    } else if (resolved && resolved.id) {
      trip = resolved;
    }
  }
  if (!issues.length && shipmentNumber && !trip) {
    issues.push({ message: `Shipment ${shipmentNumber} not found` });
  }

  let tripClientName = '';
  let tripTruckReg = '';
  let tripTrailerReg = '';
  let tripDriverName = '';
  let tripCargoName = '';
  if (trip) {
    const [clientRow, vehicleRow, trailerRow, driverRow, cargoRow] = await Promise.all([
      trip.clientId ? prisma.client.findUnique({ where: { id: trip.clientId }, select: { name: true } }) : null,
      trip.vehicleId ? prisma.vehicle.findUnique({ where: { id: trip.vehicleId }, select: { registrationNumber: true } }) : null,
      trip.trailerId ? prisma.trailer.findUnique({ where: { id: trip.trailerId }, select: { registrationNumber: true } }) : null,
      trip.driverId ? prisma.driverProfile.findUnique({ where: { id: trip.driverId }, select: { operationalName: true, externalName: true } }) : null,
      trip.cargoTypeId ? prisma.cargoType.findUnique({ where: { id: trip.cargoTypeId }, select: { name: true } }) : null,
    ]);
    tripClientName = clientRow?.name || '';
    tripTruckReg = vehicleRow?.registrationNumber || '';
    tripTrailerReg = trailerRow?.registrationNumber || '';
    tripDriverName = driverRow?.operationalName || driverRow?.externalName || '';
    tripCargoName = cargoRow?.name || '';
  }

  if (trip && truck.id && trip.vehicleId && trip.vehicleId !== truck.id) {
    issues.push({ message: `Truck ${row.truckRegistration} does not match shipment (${tripTruckReg})` });
  }
  if (trip && trailer?.id && trip.trailerId && trip.trailerId !== trailer.id) {
    issues.push({ message: `Trailer ${row.trailerRegistration} does not match shipment (${tripTrailerReg})` });
  }
  if (trip && driver?.id && trip.driverId && trip.driverId !== driver.id) {
    issues.push({ message: `Driver ${row.driverName} does not match shipment (${tripDriverName})` });
  }
  if (row.client && tripClientName && norm(row.client) !== norm(tripClientName)) {
    issues.push({ message: `Client "${row.client}" does not match shipment (${tripClientName})` });
  }
  if (cargoLabel(row) && tripCargoName && norm(cargoLabel(row)) !== norm(tripCargoName)) {
    issues.push({ message: `Cargo "${cargoLabel(row)}" does not match shipment (${tripCargoName})` });
  }
  if (trip?.offloadingRecords?.length) issues.push({ message: `Shipment ${shipmentNumber} already offloaded` });
  if (trip && !['LOADED', 'IN_TRANSIT', 'ARRIVED', 'OFFLOADED'].includes(trip.status)) {
    issues.push({ message: `Shipment status ${trip.status} cannot receive offloading import` });
  }
  if (trip?.containerSize === 'LOOSE' && !Number(row.deliveredTonnage)) {
    issues.push({ message: 'Capacity / tonnage is required for LOOSE cargo' });
  }

  let offloadingLocationId = trip?.destinationLocationId || null;
  if (row.offloadingPoint) {
    const loc = matchOne(row.offloadingPoint, maps.locByName, 'Offloading point');
    if (loc.id) offloadingLocationId = loc.id;
    else issues.push({ message: loc.message });
  }

  const currency = importCurrency(row.currency, warnings);
  const ready = !issues.length;
  const rowStatus = ready ? (warnings.length ? 'warning' : 'ready') : 'invalid';
  const rateVal = row.rate != null && row.rate !== '' ? Number(row.rate) : (trip?.rate != null ? Number(trip.rate) : null);
  let revenuePreview = '';
  if (ready) {
    if (row.actualRevenue != null && row.actualRevenue !== '') revenuePreview = fmtMoney(row.actualRevenue);
    else if (rateVal != null && trip) {
      const qty = trip.containerSize === 'LOOSE' ? Number(row.deliveredTonnage) : 1;
      try {
        revenuePreview = fmtMoney(computeRevenue({
          rate: rateVal,
          quantity: qty,
          rateBasis: trip.rateBasis,
          containerSize: trip.containerSize,
        }).toNumber());
      } catch { /* preview only */ }
    }
  }

  return {
    row: row.__row,
    truckRegistration: row.truckRegistration || tripTruckReg,
    trailerRegistration: row.trailerRegistration || tripTrailerReg,
    driverName: row.driverName || tripDriverName,
    shipmentNumber: shipmentNumber || trip?.shipmentNumber || '',
    projectNumber: row.projectNumber || trip?.projectNumber || '',
    client: row.client || tripClientName,
    cargoDescription: cargoLabel(row) || tripCargoName,
    loadingPoint: row.loadingPoint || trip?.loadingPoint || '',
    offloadingPoint: row.offloadingPoint || trip?.offloadingPoint || '',
    direction: row.direction || trip?.direction || '',
    offloadedDate: fmtDateOnly(offloadedDate || row.offloadedDate),
    deliveredTonnage: row.deliveredTonnage ?? '',
    rate: rateVal ?? '',
    currency: currency || trip?.currency || '',
    actualRevenue: revenuePreview,
    status: rowStatus,
    matchStatus: ready ? 'AUTO' : 'INVALID',
    message: ready ? (warnings[0] || 'Will record historical offloading') : issues[0]?.message,
    include: ready,
    resolved: ready ? {
      tripId: trip.id,
      vehicleId: trip.vehicleId,
      clientName: tripClientName,
      offloadedDate,
      deliveredTonnage: row.deliveredTonnage ? Number(row.deliveredTonnage) : null,
      offloadingLocationId,
      containerSize: trip.containerSize,
      rateOverride: row.rate ? Number(row.rate) : null,
      actualRevenueOverride: row.actualRevenue ? Number(row.actualRevenue) : null,
      currency,
    } : null,
    sourceData: row,
  };
}

function resolveExpectedRevenue({ rate, quantity, rateBasis, containerSize, override }) {
  if (override != null && override !== '') return money2(override);
  if (rate == null || rate === '') return null;
  return computeRevenue({ rate, quantity, rateBasis, containerSize });
}

async function resolveHistoricalRate(draft, resolved, settings, actor) {
  if (resolved.rate != null) {
    return resolveRateForTrip(draft, {
      overrideRate: resolved.rate,
      overrideReason: 'Historical import override',
      actor,
      canOverride: true,
    });
  }

  const hasCompleteMasterData = draft.clientId && draft.cargoTypeId
    && draft.loadingLocationId && draft.destinationLocationId;
  if (hasCompleteMasterData) {
    try {
      return await resolveRateForTrip(draft, { actor });
    } catch {
      // Historical rows may pre-date the configured rate card. Preserve the
      // operational record and leave its rate blank for later review.
    }
  }

  return {
    rate: null,
    rateBasis: draft.rateBasis,
    currency: settings.defaultCurrency || 'USD',
    cargoRateId: null,
    rateOverrideReason: null,
    overridden: false,
  };
}

async function commitLoadingRow(resolved, companyId, actor, settings, importRowId, importSession = null) {
  if (importSession) {
    await ensureResolvedImportClient(resolved, importSession.maps, companyId, actor, importSession);
  }
  if (!resolved.existingTripId && resolved.vehicleId && !resolved.trailerId) {
    throw ApiError.badRequest('A trailer must be assigned to the truck before creating the shipment.');
  }
  if (!resolved.existingTripId && resolved.vehicleId && !resolved.driverId) {
    throw ApiError.badRequest('A driver must be assigned to the truck before creating the shipment.');
  }
  if (resolved.existingTripId) {
    return prisma.$transaction(async (tx) => {
      // The trip first (before the truck), so two imports of the same row run one after the other.
      await tx.$executeRaw`SELECT id FROM "Trip" WHERE id = ${resolved.existingTripId} FOR UPDATE`;
      await assertTruckAvailable(tx, { vehicleId: resolved.vehicleId, excludeTripId: resolved.existingTripId });
      const trip = await tx.trip.findUnique({ where: { id: resolved.existingTripId } });
      if (!trip || trip.deletedAt || trip.status !== 'ALLOCATED') throw ApiError.conflict('The existing trip is no longer allocated. Refresh the import preview.');
      const loaded = await tx.loadingRecord.findFirst({ where: { tripId: trip.id, recordSource: CARGO_RECORD_SOURCE } });
      if (loaded) throw ApiError.conflict('This shipment already has a cargo loading record');
      await assertTruckAvailable(tx, { vehicleId: trip.vehicleId, excludeTripId: trip.id });
      const qty = resolved.containerSize === 'LOOSE' ? resolved.actualTonnage : 1;
      const expectedRevenue = resolveExpectedRevenue({
        rate: trip.rate,
        quantity: qty,
        rateBasis: trip.rateBasis,
        containerSize: trip.containerSize,
        override: resolved.expectedRevenue,
      });
      await tx.loadingRecord.create({
        data: {
          companyId,
          tripId: trip.id,
          recordSource: CARGO_RECORD_SOURCE,
          loadedAt: resolved.loadingDate,
          loadedById: actor.id,
          actualTonnage: resolved.actualTonnage,
          expectedRevenue,
          remarks: resolved.comment,
          location: resolved.loadingPoint,
        },
      });
      await tx.trip.update({
        where: { id: trip.id },
        data: {
          status: 'LOADED',
          loadedTonnes: resolved.actualTonnage,
          expectedRevenue,
          referenceNumber: resolved.referenceNumber ?? trip.referenceNumber,
          billableQuantity: resolved.containerSize === 'LOOSE' ? resolved.actualTonnage : trip.billableQuantity,
          updatedById: actor.id,
        },
      });
      await tx.tripStatusHistory.create({
        data: { tripId: trip.id, fromStatus: trip.status, toStatus: 'LOADED', changedById: actor.id, reason: 'Historical import' },
      });
      await tx.cargoImportBatchRow.update({ where: { id: importRowId }, data: { tripId: trip.id } });
      return trip;
    });
  }

  // Resolve references and rates before opening the write transaction. Keeping
  // nested global Prisma queries inside an interactive transaction consumed
  // multiple pool connections per row and made large imports time out.
  const [number, shipmentNumber] = await Promise.all([
    nextTripNumber(),
    resolved.shipmentNumber ? Promise.resolve(resolved.shipmentNumber) : nextShipmentNumber(companyId),
  ]);

  const draft = {
    companyId,
    tripKind: CARGO_KIND,
    clientId: resolved.clientId,
    cargoTypeId: resolved.cargoTypeId,
    loadingLocationId: resolved.loadingLocationId,
    destinationLocationId: resolved.destinationLocationId,
    containerSize: resolved.containerSize,
    allocationDate: resolved.allocationDate,
    rateBasis: resolved.containerSize === 'LOOSE' ? 'PER_TON' : 'PER_CONTAINER',
    billableQuantity: resolved.containerSize === 'LOOSE' ? null : 1,
    currency: settings.defaultCurrency || 'USD',
  };

  const rateSnap = await resolveHistoricalRate(draft, resolved, settings, actor);
  if (resolved.currency) rateSnap.currency = resolved.currency;

  const qty = resolved.containerSize === 'LOOSE' ? resolved.actualTonnage : 1;
  const expectedRevenue = resolveExpectedRevenue({
    rate: rateSnap.rate,
    quantity: qty,
    rateBasis: rateSnap.rateBasis,
    containerSize: resolved.containerSize,
    override: resolved.expectedRevenue,
  });

  return prisma.$transaction(async (tx) => {
    await assertTruckAvailable(tx, { vehicleId: resolved.vehicleId });
    if (resolved.shipmentNumber) {
      const dup = await tx.trip.findFirst({ where: { companyId, shipmentNumber, deletedAt: null } });
      if (dup) throw ApiError.conflict(`Shipment number ${shipmentNumber} already exists`);
    }

    // Imported loaded trips remain open until delivery and closeout. Keep the
    // same one-open-trip rule as normal allocation, including historical loads.
    const trip = await tx.trip.create({
      data: {
        number,
        shipmentNumber,
        companyId,
        tripKind: CARGO_KIND,
        status: 'LOADED',
        clientId: resolved.clientId,
        cargoTypeId: resolved.cargoTypeId,
        loadingLocationId: resolved.loadingLocationId,
        destinationLocationId: resolved.destinationLocationId,
        loadingPoint: resolved.loadingPoint,
        offloadingPoint: resolved.destination,
        cargoDescription: resolved.cargoDescription,
        vehicleId: resolved.vehicleId,
        trailerId: resolved.trailerId,
        driverId: resolved.driverId,
        direction: resolved.direction,
        projectNumber: resolved.projectNumber,
        containerSize: resolved.containerSize,
        containerNumber: resolved.containerSize === 'LOOSE' ? null : resolved.containerNumber,
        cargoRateId: rateSnap.cargoRateId,
        rate: rateSnap.rate,
        rateBasis: rateSnap.rateBasis,
        rateOverrideReason: rateSnap.rateOverrideReason,
        billableQuantity: resolved.containerSize === 'LOOSE' ? resolved.actualTonnage : 1,
        currency: rateSnap.currency,
        expectedRevenue,
        loadedTonnes: resolved.actualTonnage,
        subContractor: resolved.subContractor,
        referenceNumber: resolved.referenceNumber,
        comment: resolved.comment,
        allocationDate: resolved.allocationDate,
        createdById: actor.id,
        updatedById: actor.id,
      },
    });

    await tx.loadingRecord.create({
      data: {
        companyId,
        tripId: trip.id,
        recordSource: CARGO_RECORD_SOURCE,
        loadedAt: resolved.loadingDate,
        loadedById: actor.id,
        actualTonnage: resolved.actualTonnage,
        expectedRevenue,
        currency: expectedRevenue == null ? null : rateSnap.currency,
        remarks: resolved.comment,
        location: resolved.loadingPoint,
      },
    });

    await tx.tripStatusHistory.create({
      data: { tripId: trip.id, fromStatus: null, toStatus: 'LOADED', changedById: actor.id, reason: 'Historical loading import' },
    });
    await tx.cargoImportBatchRow.update({ where: { id: importRowId }, data: { tripId: trip.id } });

    return trip;
  });
}

async function commitOffloadingRow(resolved, companyId, actor, importRowId) {
  const settings = await getFleetCargoSettings(companyId);

  return prisma.$transaction(async (tx) => {
    // Lock the trip so two imports of the same shipment cannot both offload it.
    await tx.$executeRaw`SELECT id FROM "Trip" WHERE id = ${resolved.tripId} FOR UPDATE`;
    const trip = await tx.trip.findUnique({
      where: { id: resolved.tripId },
      include: { loadingRecords: { where: { recordSource: CARGO_RECORD_SOURCE }, take: 1 } },
    });

    if (!trip || !['LOADED', 'IN_TRANSIT', 'ARRIVED', 'OFFLOADED'].includes(trip.status)) throw ApiError.conflict('The trip is no longer open for offloading. Refresh the import preview.');
    const offloaded = await tx.offloadingRecord.findFirst({ where: { tripId: trip.id, recordSource: CARGO_RECORD_SOURCE } });
    if (offloaded) throw ApiError.conflict(`Shipment ${trip.shipmentNumber || trip.number} already offloaded`);
    const loadingRec = trip.loadingRecords[0];
    const loadedTonnage = Number(loadingRec?.actualTonnage ?? trip.loadedTonnes ?? 0);
    const qty = resolved.containerSize === 'LOOSE' ? resolved.deliveredTonnage : 1;
    const rate = resolved.rateOverride != null ? resolved.rateOverride : trip.rate;
    const actualRevenue = resolved.actualRevenueOverride != null
      ? money2(resolved.actualRevenueOverride)
      : revenueOrNull({
        rate,
        quantity: qty,
        rateBasis: trip.rateBasis,
        containerSize: trip.containerSize,
      });
    const currency = resolved.currency || trip.currency;
    const revenueCheck = revenueVariance({
      expectedRevenue: loadingRec?.expectedRevenue ?? trip.expectedRevenue,
      actualRevenue,
      loadedTonnage: loadingRec?.actualTonnage ?? trip.loadedTonnes,
      deliveredTonnage: resolved.deliveredTonnage,
      rateChanged: resolved.rateOverride != null && trip.rate != null && Number(trip.rate) !== Number(resolved.rateOverride),
    });
    const variance = computeVariance({ loadedTonnage, deliveredTonnage: resolved.deliveredTonnage ?? loadedTonnage });
    const reviewRequired = trip.containerSize === 'LOOSE' && exceedsVarianceThreshold({
      loadedTonnage,
      deliveredTonnage: resolved.deliveredTonnage,
      tonnageThreshold: settings.varianceTonnageThreshold,
      percentThreshold: settings.variancePercentThreshold,
    });

    await tx.offloadingRecord.create({
      data: {
        companyId,
        tripId: trip.id,
        recordSource: CARGO_RECORD_SOURCE,
        offloadedDate: resolved.offloadedDate,
        offloadedById: actor.id,
        offloadingLocationId: resolved.offloadingLocationId,
        offloadedTonnes: resolved.deliveredTonnage,
        actualRevenue,
        currency: actualRevenue == null ? null : currency,
        ...revenueCheck,
        varianceTonnage: variance.varianceTonnage,
        variancePercent: variance.variancePercent,
        podStatus: 'PENDING',
      },
    });

    await tx.cargoImportBatchRow.update({ where: { id: importRowId }, data: { tripId: trip.id } });
    return tx.trip.update({
      where: { id: trip.id },
      data: {
        status: 'OFFLOADED',
        offloadedTonnes: resolved.deliveredTonnage,
        rate: resolved.rateOverride != null ? resolved.rateOverride : trip.rate,
        currency,
        actualRevenue,
        reviewRequired,
        reviewReason: reviewRequired ? `Variance exceeded on import (${variance.varianceTonnage}t)` : null,
        podStatus: 'PENDING',
        updatedById: actor.id,
      },
    });
  });
}

export async function runCargoImport({
  buffer, kind, companyId, actor, dryRun, excludeRows = new Set(), fileName = null, onProgress = null,
}) {
  const spec = SPECS[kind];
  if (!spec) throw ApiError.badRequest('Import kind must be loading or offloading');

  const { rows, errors: parseErrors } = await parseSheetRows(buffer, spec, { filename: fileName || '' });
  if (!rows.length && !parseErrors.length) throw ApiError.badRequest('The sheet has no data rows to import');

  const maps = await loadMasterMaps(companyId);
  const importSession = { dryRun, pendingClients: new Map(), maps, actor, companyId };
  const totalWork = dryRun ? rows.length : rows.length * 2;
  const progress = (phase, processed, phaseProcessed, phaseTotal = rows.length) => {
    onProgress?.({ phase, processed, total: totalWork, phaseProcessed, phaseTotal });
  };

  const preview = [];
  progress('validating', 0, 0);
  const consumedOffloadTripIds = new Set();
  for (const [index, row] of rows.entries()) {
    const item = kind === 'offloading'
      ? await evaluateOffloadingRow(row, maps, companyId, { consumedTripIds: consumedOffloadTripIds })
      : await evaluateLoadingRow(row, maps, companyId, { importSession, actor });
    if (kind === 'offloading' && item.resolved?.tripId) consumedOffloadTripIds.add(item.resolved.tripId);
    preview.push(item);
    progress('validating', index + 1, index + 1);
  }

  // Detect conflicts inside the spreadsheet itself. Database checks cannot see
  // a duplicate that exists only in another row of the same pending upload.
  if (kind === 'loading') {
    const byShipment = new Map();
    for (const item of preview.filter((entry) => entry.resolved)) {
      const shipment = item.resolved.shipmentNumber;
      if (shipment) {
        if (!byShipment.has(shipment)) byShipment.set(shipment, []);
        byShipment.get(shipment).push(item);
      }
    }
    for (const [shipment, matches] of byShipment) {
      if (matches.length < 2) continue;
      for (const item of matches) {
        item.status = 'invalid'; item.include = false;
        item.message = `Duplicate shipment number ${shipment} appears ${matches.length} times in this file`;
      }
    }
    const byFingerprint = new Map();
    for (const item of preview.filter((entry) => entry.resolved)) {
      const fp = loadingImportRowFingerprint(item.sourceData || {});
      if (!byFingerprint.has(fp)) byFingerprint.set(fp, []);
      byFingerprint.get(fp).push(item);
    }
    for (const matches of byFingerprint.values()) {
      if (matches.length < 2) continue;
      for (const item of matches) {
        item.status = 'invalid'; item.include = false;
        item.message = 'Duplicate loading row in this file (same truck, route, client and loading date).';
      }
    }
    // Loading imports create a LOADED trip that remains open through offloading
    // and closeout. Do not show two rows for one truck as independently ready;
    // the second would be rejected at commit by the same serialized trip guard.
    const byTruck = new Map();
    for (const item of preview.filter((entry) => entry.resolved && ['ready', 'warning'].includes(entry.status))) {
      const vehicleId = item.resolved.vehicleId;
      if (!vehicleId) continue;
      if (!byTruck.has(vehicleId)) byTruck.set(vehicleId, item);
      else {
        const first = byTruck.get(vehicleId);
        item.status = 'invalid'; item.include = false;
        item.message = `Truck already appears in row ${first.row}; close its current trip before importing another one.`;
      }
    }
  }

  const truckIndex = await buildTruckActivityIndex(companyId);
  annotateImportPreview(preview, kind, truckIndex);

  const summary = {
    total: rows.length,
    ready: preview.filter((p) => p.status === 'ready' || p.status === 'warning').length,
    warnings: preview.filter((p) => p.status === 'warning').length,
    excluded: preview.filter((p) => p.status !== 'ready' && p.status !== 'warning').length,
    auto: preview.filter((p) => p.matchStatus === 'AUTO').length,
    alias: preview.filter((p) => p.matchStatus === 'ALIAS').length,
  };

  if (dryRun) {
    return { preview, summary, parseErrors };
  }

  const batch = await prisma.cargoImportBatch.create({
    data: {
      companyId,
      kind: kind.toUpperCase(),
      fileName,
      dryRun: false,
      status: 'PENDING',
      summary,
      createdById: actor.id,
      rows: {
        create: preview.map((p) => ({
          rowNumber: p.row,
          sourceData: p.sourceData,
          matchStatus: p.matchStatus,
          tripId: p.resolved?.tripId || p.resolved?.existingTripId || null,
          errors: p.status === 'ready' || p.status === 'warning' ? null : [{ message: p.message }],
        })),
      },
    },
    include: { rows: true },
  });

  const results = { batchId: batch.id, created: 0, skipped: 0, errors: [...parseErrors] };
  const settings = kind === 'loading' ? await getFleetCargoSettings(companyId) : null;

  progress('importing', rows.length, 0);
  for (const [index, p] of preview.entries()) {
    if (excludeRows.has(p.row)) {
      results.skipped++;
      progress('importing', rows.length + index + 1, index + 1);
      continue;
    }
    if ((p.status !== 'ready' && p.status !== 'warning') || !p.resolved) {
      results.skipped++;
      results.errors.push(`Row ${p.row}: ${p.message}`);
      progress('importing', rows.length + index + 1, index + 1);
      continue;
    }
    try {
      const importRowId = batch.rows.find((r) => r.rowNumber === p.row).id;
      if (kind === 'loading') await commitLoadingRow(p.resolved, companyId, actor, settings, importRowId, importSession);
      else await commitOffloadingRow(p.resolved, companyId, actor, importRowId);
      results.created++;
    } catch (e) {
      results.skipped++;
      results.errors.push(`Row ${p.row}: ${e.message || 'Commit failed'}`);
    }
    progress('importing', rows.length + index + 1, index + 1);
  }

  onProgress?.({ phase: 'finalizing', processed: totalWork, total: totalWork, phaseProcessed: rows.length, phaseTotal: rows.length });
  await prisma.cargoImportBatch.update({
    where: { id: batch.id },
    data: {
      status: results.created > 0 ? 'COMMITTED' : 'FAILED',
      committedById: actor.id,
      committedAt: new Date(),
      summary: { ...summary, ...results },
    },
  });

  return results;
}

export function cargoImportSpec(kind) {
  return SPECS[kind];
}

export function cargoImportTemplateSpec(kind) {
  return (SPECS[kind] || []).filter((c) => c.template !== false);
}

export async function buildCargoImportTemplateWorkbook({ kind, brand, companyName }) {
  const spec = cargoImportTemplateSpec(kind);
  const wb = await buildTemplateWorkbook({
    title: `Historical Cargo ${kind[0].toUpperCase()}${kind.slice(1)} Import`,
    spec,
    brand,
    companyName,
    includeNotesSheet: false,
    markRequired: false,
  });
  const ws = wb.worksheets[0];
  if (kind === 'loading') {
    ws.name = 'Sheet1';
    applyLoadingImportSheetFormulas(ws, 2);
  }
  if (kind === 'offloading') {
    ws.name = 'Sheet1';
  }
  return wb;
}
