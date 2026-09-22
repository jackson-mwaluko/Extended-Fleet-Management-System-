import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { parseSheetRows } from '../importWorkbook.service.js';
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

/** Loading import columns — truck → driver → trip → cargo → dates → financials. */
export const CARGO_LOADING_IMPORT_SPEC = [
  { key: 'truckRegistration', header: 'Truck', required: true, width: 14, aliases: ['Horse No.', 'Horse No', 'Truck Registration'], example: 'T123ABC' },
  { key: 'trailerRegistration', header: 'Trailer', required: true, width: 14, aliases: ['Trailer No.', 'Trailer Registration'], example: 'TRL101AA' },
  { key: 'driverName', header: 'Driver Name', required: true, aliases: ['Driver'], example: 'JOHN MUSHI', width: 18 },
  { key: 'direction', header: 'Direction', example: 'NB', width: 10, aliases: ['NB/SB'] },
  { key: 'client', header: 'Client', required: true, aliases: ['Customer', 'Client Name'], example: 'INSIGHT FREIGHT', width: 22 },
  { key: 'cargoType', header: 'Cargo Description', required: true, aliases: ['Cargo Type', 'Cargo'], example: 'COAL', width: 18 },
  { key: 'loadingPoint', header: 'Loading Point', required: true, example: 'NDOLA, ZAMBIA', width: 20 },
  { key: 'destination', header: 'Destination', required: true, example: 'DAR ES SALAAM', width: 20 },
  { key: 'containerNumber', header: 'Container Number', example: 'MSCU1234567', width: 16 },
  { key: 'containerSize', header: 'Container Size', required: true, example: 'LOOSE', width: 14 },
  { key: 'allocationDate', header: 'Allocation Date', example: '2026-08-30', width: 14 },
  { key: 'loadingDate', header: 'Loading Date', required: true, example: '2026-09-01', width: 14 },
  { key: 'actualTonnage', header: 'Tonnage (Ton)', aliases: ['Loaded Tonnage', 'Tonnage'], example: 32, width: 12 },
  { key: 'rate', header: 'Rate', example: 95, width: 10 },
  { key: 'revenue', header: 'Revenue', example: 3040, width: 12 },
  { key: 'referenceNumber', header: '269', example: '', width: 10 },
  { key: 'subContractor', header: 'Sub-Contractor', aliases: ['Sub Contractor'], example: 'SUBCO LTD', width: 16 },
  { key: 'comment', header: 'Comment', example: '', width: 24 },
];

/** Offloading import columns — aligned with loading; truck/trailer/driver stay connected. */
export const CARGO_OFFLOADING_IMPORT_SPEC = [
  { key: 'truckRegistration', header: 'Horse No. (Truck)', required: true, aliases: ['Truck', 'Horse No.'], example: 'T123ABC', width: 14 },
  { key: 'trailerRegistration', header: 'Trailer No.', aliases: ['Trailer'], example: 'TRL101AA', width: 14 },
  { key: 'driverName', header: 'Driver Name', aliases: ['Driver'], example: 'JOHN MUSHI', width: 18 },
  { key: 'shipmentNumber', header: 'Shipment Number', required: true, example: 'SHP-202609-0001', width: 16 },
  { key: 'projectNumber', header: 'Project Number', example: 'PRJ-2026-14', width: 14 },
  { key: 'client', header: 'Client', example: 'INSIGHT FREIGHT', width: 22 },
  { key: 'cargoType', header: 'Cargo Description', aliases: ['Cargo Type'], example: 'COAL', width: 18 },
  { key: 'loadingPoint', header: 'Loading Point', example: 'NDOLA, ZAMBIA', width: 20 },
  { key: 'offloadingPoint', header: 'Offloading Point / Destination', aliases: ['Destination', 'Offloading Point'], example: 'DAR ES SALAAM', width: 22 },
  { key: 'direction', header: 'Direction', example: 'NB', width: 10 },
  { key: 'offloadedDate', header: 'Offloaded Date', required: true, example: '2026-09-05', width: 14 },
  { key: 'deliveredTonnage', header: 'Capacity / Tonnage', aliases: ['Delivered Tonnage', 'Tonnage'], example: 31.5, width: 14 },
  { key: 'rate', header: 'Rate / PMT', aliases: ['Rate'], example: 95, width: 12 },
  { key: 'actualRevenue', header: 'Delivered – Actual Revenue', aliases: ['Actual Revenue', 'Revenue'], example: 2992.5, width: 18 },
];

const SPECS = {
  loading: CARGO_LOADING_IMPORT_SPEC,
  offloading: CARGO_OFFLOADING_IMPORT_SPEC,
};

const norm = (s) => String(s || '').trim().toUpperCase();

function cargoLabel(row) {
  return row.cargoDescription || row.cargoType;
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
  return { status: 'UNMATCHED', message: `Client "${raw}" not found — add a client alias first` };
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

async function evaluateLoadingRow(row, maps, companyId) {
  const client = matchClient(row.client, maps);
  const cargo = matchOne(cargoLabel(row), maps.cargoByName, 'Cargo description');
  const loading = matchOne(row.loadingPoint, maps.locByName, 'Loading point');
  const dest = matchOne(row.destination, maps.locByName, 'Destination');
  const truck = matchRegistration(row.truckRegistration, maps.vehicleByReg, 'Truck');
  const trailer = matchRegistration(row.trailerRegistration, maps.trailerByReg, 'Trailer');
  const driver = matchDriver(row.driverName, maps);

  const containerSize = parseContainerSize(row.containerSize);
  const loadingDate = parseDateValue(row.loadingDate);
  const allocationDate = parseDateValue(row.allocationDate) || loadingDate;

  const issues = [client, cargo, loading, dest, truck, trailer, driver]
    .filter((x) => x.status === 'INVALID' || x.status === 'UNMATCHED' || x.status === 'AMBIGUOUS');

  if (!['C20', 'C40', 'LOOSE'].includes(containerSize)) {
    issues.push({ status: 'INVALID', message: 'Container size must be C20, C40 or LOOSE' });
  }
  if (!loadingDate) issues.push({ status: 'INVALID', message: 'Loading date is invalid' });
  if (containerSize === 'LOOSE' && !Number(row.actualTonnage)) {
    issues.push({ status: 'INVALID', message: 'Loaded tonnage is required for LOOSE cargo' });
  }
  if (containerSize !== 'LOOSE' && !row.containerNumber) {
    issues.push({ status: 'INVALID', message: 'Container number is required for container shipments' });
  }

  const shipmentNumber = String(row.shipmentNumber || '').trim();
  let existingTrip = null;
  if (shipmentNumber) {
    existingTrip = await prisma.trip.findFirst({
      where: { companyId, shipmentNumber, tripKind: CARGO_KIND, deletedAt: null },
      include: { loadingRecords: { where: { recordSource: CARGO_RECORD_SOURCE }, take: 1 } },
    });
    if (existingTrip?.loadingRecords?.length) {
      issues.push({ status: 'INVALID', message: `Shipment ${shipmentNumber} already has a cargo loading record` });
    }
  }

  const worst = issues[0];
  const matchStatus = worst?.status === 'UNMATCHED' ? 'UNMATCHED'
    : worst?.status === 'AMBIGUOUS' ? 'AMBIGUOUS'
      : worst?.status === 'INVALID' ? 'INVALID'
        : client.status === 'ALIAS' ? 'ALIAS' : 'AUTO';

  const ready = !issues.length;

  let revenuePreview = '';
  if (ready) {
    if (row.revenue != null && row.revenue !== '') revenuePreview = fmtMoney(row.revenue);
    else if (row.rate && row.actualTonnage) {
      try {
        revenuePreview = fmtMoney(computeRevenue({
          rate: Number(row.rate),
          quantity: Number(row.actualTonnage),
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
    cargoDescription: cargo.label || cargoLabel(row),
    loadingPoint: row.loadingPoint || loading.label || '',
    destination: row.destination || dest.label || '',
    containerNumber: row.containerNumber || '',
    containerSize: containerSize || row.containerSize || '',
    allocationDate: fmtDateOnly(allocationDate || row.allocationDate),
    loadingDate: fmtDateOnly(loadingDate || row.loadingDate),
    actualTonnage: row.actualTonnage ?? '',
    rate: row.rate ?? '',
    revenue: revenuePreview,
    referenceNumber: row.referenceNumber ?? '',
    subContractor: row.subContractor || '',
    comment: row.comment || '',
    shipmentNumber: shipmentNumber || '(auto)',
    status: ready ? 'ready' : (worst?.status?.toLowerCase() || 'invalid'),
    matchStatus,
    message: ready ? (existingTrip ? 'Will add loading to existing shipment' : 'Will create historical loaded shipment') : (worst?.message || 'Invalid row'),
    include: ready,
    resolved: ready ? {
      existingTripId: existingTrip?.id || null,
      clientId: client.clientId,
      cargoTypeId: cargo.id,
      loadingLocationId: loading.id,
      destinationLocationId: dest.id,
      vehicleId: truck.id,
      trailerId: trailer.id,
      driverId: driver.id,
      containerSize,
      loadingDate,
      allocationDate,
      shipmentNumber: shipmentNumber || null,
      actualTonnage: row.actualTonnage ? Number(row.actualTonnage) : null,
      containerNumber: row.containerNumber || null,
      direction: row.direction ? norm(row.direction) : null,
      subContractor: row.subContractor || null,
      referenceNumber: row.referenceNumber ? String(row.referenceNumber).trim() : null,
      rate: row.rate ? Number(row.rate) : null,
      expectedRevenue: row.revenue ? Number(row.revenue) : null,
      comment: row.comment || null,
      loadingPoint: row.loadingPoint,
      destination: row.destination,
    } : null,
    sourceData: row,
  };
}

async function evaluateOffloadingRow(row, maps, companyId) {
  const shipmentNumber = String(row.shipmentNumber || '').trim();
  const offloadedDate = parseDateValue(row.offloadedDate);
  const truck = matchRegistration(row.truckRegistration, maps.vehicleByReg, 'Truck');
  const trailer = row.trailerRegistration ? matchRegistration(row.trailerRegistration, maps.trailerByReg, 'Trailer') : null;
  const driver = row.driverName ? matchDriver(row.driverName, maps) : null;
  const issues = [];

  if (truck.status === 'INVALID' || truck.status === 'UNMATCHED') issues.push({ message: truck.message || 'Truck is required' });
  if (!shipmentNumber) issues.push({ message: 'Shipment number is required' });
  if (!offloadedDate) issues.push({ message: 'Offloaded date is invalid' });
  if (trailer?.status === 'UNMATCHED') issues.push({ message: trailer.message });
  if (driver?.status === 'UNMATCHED' || driver?.status === 'AMBIGUOUS') issues.push({ message: driver.message });

  const trip = shipmentNumber ? await prisma.trip.findFirst({
    where: { companyId, shipmentNumber, tripKind: CARGO_KIND, deletedAt: null },
    include: {
      loadingRecords: { where: { recordSource: CARGO_RECORD_SOURCE }, take: 1 },
      offloadingRecords: { where: { recordSource: CARGO_RECORD_SOURCE }, take: 1 },
    },
  }) : null;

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

  if (shipmentNumber && !trip) issues.push({ message: `Shipment ${shipmentNumber} not found` });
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
  if (trip && !['LOADED', 'IN_TRANSIT', 'OFFLOADED'].includes(trip.status)) {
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

  const ready = !issues.length;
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
    shipmentNumber,
    projectNumber: row.projectNumber || trip?.projectNumber || '',
    client: row.client || tripClientName,
    cargoDescription: cargoLabel(row) || tripCargoName,
    loadingPoint: row.loadingPoint || trip?.loadingPoint || '',
    offloadingPoint: row.offloadingPoint || trip?.offloadingPoint || '',
    direction: row.direction || trip?.direction || '',
    offloadedDate: fmtDateOnly(offloadedDate || row.offloadedDate),
    deliveredTonnage: row.deliveredTonnage ?? '',
    rate: rateVal ?? '',
    actualRevenue: revenuePreview,
    status: ready ? 'ready' : 'invalid',
    matchStatus: ready ? 'AUTO' : 'INVALID',
    message: ready ? 'Will record historical offloading' : issues[0]?.message,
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
    } : null,
    sourceData: row,
  };
}

function resolveExpectedRevenue({ rate, quantity, rateBasis, containerSize, override }) {
  if (override != null && override !== '') return money2(override);
  return computeRevenue({ rate, quantity, rateBasis, containerSize });
}

async function commitLoadingRow(resolved, companyId, actor) {
  const settings = await getFleetCargoSettings(companyId);

  return prisma.$transaction(async (tx) => {
    if (resolved.existingTripId) {
      const trip = await tx.trip.findUnique({ where: { id: resolved.existingTripId } });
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
      return trip;
    }

    const [number, shipmentNumber] = await Promise.all([
      nextTripNumber(),
      resolved.shipmentNumber ? Promise.resolve(resolved.shipmentNumber) : nextShipmentNumber(companyId),
    ]);

    if (resolved.shipmentNumber) {
      const dup = await tx.trip.findFirst({ where: { companyId, shipmentNumber, deletedAt: null } });
      if (dup) throw ApiError.conflict(`Shipment number ${shipmentNumber} already exists`);
    }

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

    const rateSnap = await resolveRateForTrip(draft, {
      overrideRate: resolved.rate,
      overrideReason: resolved.rate ? 'Historical import override' : null,
      actor,
      canOverride: !!resolved.rate,
    });

    const qty = resolved.containerSize === 'LOOSE' ? resolved.actualTonnage : 1;
    const expectedRevenue = resolveExpectedRevenue({
      rate: rateSnap.rate,
      quantity: qty,
      rateBasis: rateSnap.rateBasis,
      containerSize: resolved.containerSize,
      override: resolved.expectedRevenue,
    });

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
        remarks: resolved.comment,
        location: resolved.loadingPoint,
      },
    });

    await tx.tripStatusHistory.create({
      data: { tripId: trip.id, fromStatus: null, toStatus: 'LOADED', changedById: actor.id, reason: 'Historical loading import' },
    });

    return trip;
  });
}

async function commitOffloadingRow(resolved, companyId, actor) {
  const settings = await getFleetCargoSettings(companyId);

  return prisma.$transaction(async (tx) => {
    const trip = await tx.trip.findUnique({
      where: { id: resolved.tripId },
      include: { loadingRecords: { where: { recordSource: CARGO_RECORD_SOURCE }, take: 1 } },
    });

    const loadingRec = trip.loadingRecords[0];
    const loadedTonnage = Number(loadingRec?.actualTonnage ?? trip.loadedTonnes ?? 0);
    const qty = resolved.containerSize === 'LOOSE' ? resolved.deliveredTonnage : 1;
    const rate = resolved.rateOverride != null ? resolved.rateOverride : trip.rate;
    const actualRevenue = resolved.actualRevenueOverride != null
      ? money2(resolved.actualRevenueOverride)
      : computeRevenue({
        rate,
        quantity: qty,
        rateBasis: trip.rateBasis,
        containerSize: trip.containerSize,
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
        varianceTonnage: variance.varianceTonnage,
        variancePercent: variance.variancePercent,
        podStatus: 'PENDING',
      },
    });

    return tx.trip.update({
      where: { id: trip.id },
      data: {
        status: 'OFFLOADED',
        offloadedTonnes: resolved.deliveredTonnage,
        rate: resolved.rateOverride != null ? resolved.rateOverride : trip.rate,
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
  buffer, kind, companyId, actor, dryRun, excludeRows = new Set(), fileName = null,
}) {
  const spec = SPECS[kind];
  if (!spec) throw ApiError.badRequest('Import kind must be loading or offloading');

  const { rows, errors: parseErrors } = await parseSheetRows(buffer, spec);
  if (!rows.length && !parseErrors.length) throw ApiError.badRequest('The sheet has no data rows to import');

  const maps = await loadMasterMaps(companyId);
  const evaluate = kind === 'loading' ? evaluateLoadingRow : evaluateOffloadingRow;

  const preview = [];
  for (const row of rows) {
    preview.push(await evaluate(row, maps, companyId));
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
          errors: p.status === 'ready' ? null : [{ message: p.message }],
        })),
      },
    },
    include: { rows: true },
  });

  const results = { batchId: batch.id, created: 0, skipped: 0, errors: [...parseErrors] };

  for (const p of preview) {
    if (excludeRows.has(p.row)) { results.skipped++; continue; }
    if ((p.status !== 'ready' && p.status !== 'warning') || !p.resolved) {
      results.skipped++;
      results.errors.push(`Row ${p.row}: ${p.message}`);
      continue;
    }
    try {
      if (kind === 'loading') await commitLoadingRow(p.resolved, companyId, actor);
      else await commitOffloadingRow(p.resolved, companyId, actor);
      results.created++;
    } catch (e) {
      results.skipped++;
      results.errors.push(`Row ${p.row}: ${e.message || 'Commit failed'}`);
    }
  }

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
