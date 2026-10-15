import prisma from '../../config/prisma.js';
import { dayDiff } from './cargoDurations.js';
import { computeVariance, computeRevenue } from './cargoMoney.js';
import { findLoadingSource, loadCargoImportSources } from './cargoImportSource.service.js';
import { CARGO_KIND, CARGO_RECORD_SOURCE } from './cargoMovement.service.js';
import {
  buildRepeatTrucksReport,
  buildTruckActivityIndex,
  monthKey,
  truckMonthCounts,
} from './cargoTruckFrequency.service.js';

const fmt = (v) => (v ? new Date(v).toLocaleString('en-GB') : '');
const num = (v, d = 2) => (v == null || v === '' ? '' : Number(v).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: 0 }));

function parseDateRange(q) {
  const from = q.dateFrom ? new Date(q.dateFrom) : null;
  const to = q.dateTo ? new Date(q.dateTo) : null;
  if (to && !Number.isNaN(to.getTime())) to.setHours(23, 59, 59, 999);
  return { from: from && !Number.isNaN(from.getTime()) ? from : null, to: to && !Number.isNaN(to.getTime()) ? to : null };
}

function inRange(value, { from, to }) {
  if (!from && !to) return true;
  if (!value) return false;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return false;
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}

async function enrichTrips(trips) {
  // Historical imports can retain labels in sourceData without a master ID.
  const imported = await loadCargoImportSources(trips);
  const clientIds = [...new Set(trips.map((t) => t.clientId).filter(Boolean))];
  const cargoTypeIds = [...new Set(trips.map((t) => t.cargoTypeId).filter(Boolean))];
  const vehicleIds = [...new Set(trips.map((t) => t.vehicleId).filter(Boolean))];
  const trailerIds = [...new Set(trips.map((t) => t.trailerId).filter(Boolean))];
  const driverIds = [...new Set(trips.map((t) => t.driverId).filter(Boolean))];

  const [clients, cargoTypes, vehicles, trailers, drivers] = await Promise.all([
    clientIds.length ? prisma.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, name: true } }) : [],
    cargoTypeIds.length ? prisma.cargoType.findMany({ where: { id: { in: cargoTypeIds } }, select: { id: true, name: true } }) : [],
    vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } }) : [],
    trailerIds.length ? prisma.trailer.findMany({ where: { id: { in: trailerIds } }, select: { id: true, registrationNumber: true } }) : [],
    driverIds.length ? prisma.driverProfile.findMany({ where: { id: { in: driverIds } }, select: { id: true, operationalName: true, externalName: true } }) : [],
  ]);

  const maps = {
    client: new Map(clients.map((c) => [c.id, c.name])),
    cargoType: new Map(cargoTypes.map((c) => [c.id, c.name])),
    vehicle: new Map(vehicles.map((v) => [v.id, v.registrationNumber])),
    trailer: new Map(trailers.map((t) => [t.id, t.registrationNumber])),
    driver: new Map(drivers.map((d) => [d.id, d.operationalName || d.externalName || 'Driver'])),
  };

  return trips.map((trip) => {
    const source = findLoadingSource(trip, maps.vehicle.get(trip.vehicleId), imported);
    const loading = trip.loadingRecords?.[0] || null;
    const offloading = trip.offloadingRecords?.[0] || null;
    return {
      trip,
      loading,
      offloading,
      source,
      clientName: maps.client.get(trip.clientId) || source.client || '',
      cargoTypeName: maps.cargoType.get(trip.cargoTypeId) || trip.cargoDescription || source.cargoDescription || source.cargoType || '',
      truck: maps.vehicle.get(trip.vehicleId) || source.truckRegistration || '',
      trailer: maps.trailer.get(trip.trailerId) || source.trailerRegistration || '',
      driver: maps.driver.get(trip.driverId) || source.driverName || '',
    };
  });
}

function baseRow(ctx) {
  const { trip: t } = ctx;
  return {
    shipmentNumber: t.shipmentNumber || '',
    tripNumber: t.number || '',
    client: ctx.clientName,
    cargoType: ctx.cargoTypeName,
    direction: t.direction || '',
    loadingPoint: t.loadingPoint || ctx.loading?.location || t.origin || ctx.source.loadingPoint || '',
    destination: t.offloadingPoint || t.destination || ctx.source.destination || '',
    truck: ctx.truck,
    trailer: ctx.trailer,
    driver: ctx.driver,
    containerSize: t.containerSize || '',
    containerNumber: t.containerNumber || ctx.loading?.containerNumber || ctx.source.containerNumber || '',
    projectNumber: t.projectNumber || ctx.source.projectNumber || '',
    subContractor: t.subContractor || ctx.source.subContractor || '',
    referenceNumber: t.referenceNumber || ctx.source.referenceNumber || '',
    allocationDate: fmt(t.allocationDate),
    rate: num(t.rate),
    rateBasis: t.rateBasis || '',
    currency: t.currency || 'USD',
    status: t.status || '',
    comment: t.comment || '',
  };
}

export async function buildLoadingReport(companyWhere, query = {}) {
  const range = parseDateRange(query);
  const trips = await prisma.trip.findMany({
    where: {
      ...companyWhere,
      tripKind: CARGO_KIND,
      deletedAt: null,
      status: { in: ['LOADED', 'IN_TRANSIT', 'ARRIVED', 'OFFLOADED', 'CLOSED'] },
      ...(query.status ? { AND: [{ status: query.status }] } : {}),
      ...(query.shipmentNumber ? { shipmentNumber: { contains: query.shipmentNumber, mode: 'insensitive' } } : {}),
      ...(['true', 'false'].includes(query.reviewRequired) ? { reviewRequired: query.reviewRequired === 'true' } : {}),
      ...(query.clientId ? { clientId: query.clientId } : {}),
    },
    include: {
      loadingRecords: { where: { recordSource: CARGO_RECORD_SOURCE }, take: 1 },
      offloadingRecords: { where: { recordSource: CARGO_RECORD_SOURCE }, take: 1 },
      detention: true,
    },
    orderBy: [{ allocationDate: 'desc' }, { createdAt: 'desc' }],
    take: 5000,
  });

  const companyId = companyWhere.companyId;
  const truckIndex = companyId ? await buildTruckActivityIndex(companyId) : null;

  const enriched = await enrichTrips(trips);
  const rows = enriched
    .filter((ctx) => ctx.loading && inRange(ctx.loading.loadedAt, range))
    .map((ctx) => {
      const base = baseRow(ctx);
      const mk = monthKey(ctx.loading.loadedAt);
      const freq = truckIndex ? truckMonthCounts(truckIndex, ctx.trip.vehicleId, mk) : { loadsInMonth: '', offloadsInMonth: '' };
      return {
        ...base,
        id: ctx.trip.id,
        route: [base.loadingPoint, base.destination].filter(Boolean).join(' → '),
        direction: ctx.trip.direction === 'SB' ? 'SN' : ctx.trip.direction || '',
        tat: dayDiff(ctx.loading.loadedAt, ctx.offloading?.offloadedDate) ?? '',
        loadingDate: fmt(ctx.loading?.loadedAt),
        actualTonnage: num(ctx.loading?.actualTonnage ?? ctx.trip.loadedTonnes),
        sealNumber: ctx.loading?.sealNumber || ctx.trip.sealNumber || '',
        expectedRevenue: num(ctx.trip.expectedRevenue ?? ctx.loading?.expectedRevenue),
        loadingRemarks: ctx.loading?.remarks || ctx.trip.comment || ctx.source.comment || '',
        truckLoadsInMonth: freq.loadsInMonth || 0,
        truckOffloadsInMonth: freq.offloadsInMonth || 0,
        repeatFlag: freq.loadsInMonth >= 2 || freq.offloadsInMonth >= 2 ? 'Yes' : '',
      };
    })
    .filter((row) => {
      if (query.client && row.client !== query.client) return false;
      const terms = String(query.search || '').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
      const searchable = Object.entries(row).filter(([key]) => key !== 'id').map(([, value]) => String(value ?? '')).join(' ').toLocaleLowerCase();
      return terms.every((term) => searchable.includes(term));
    });

  return {
    title: 'Cargo Loading Report',
    clientNames: [...new Set(enriched.filter((ctx) => ctx.loading).map((ctx) => ctx.clientName).filter(Boolean))].sort(),
    columns: [
      { header: 'Truck number', key: 'truck', width: 16 },
      { header: 'Client', key: 'client', width: 22 },
      { header: 'Route', key: 'route', width: 32 },
      { header: 'Direction', key: 'direction', width: 10 },
      { header: 'TAT', key: 'tat', width: 10 },
      { header: 'Tonnage', key: 'actualTonnage', width: 10 },
      { header: 'Date', key: 'loadingDate', width: 20 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Expected revenue', key: 'expectedRevenue', width: 18 },
      { header: 'Shipment #', key: 'shipmentNumber', width: 16 },
      { header: 'Trip #', key: 'tripNumber', width: 14 },
      { header: 'Cargo type', key: 'cargoType', width: 16 },
      { header: 'Loading point', key: 'loadingPoint', width: 22 },
      { header: 'Destination', key: 'destination', width: 22 },
      { header: 'Trailer', key: 'trailer', width: 14 },
      { header: 'Driver', key: 'driver', width: 18 },
      { header: 'Container', key: 'containerSize', width: 10 },
      { header: 'Container #', key: 'containerNumber', width: 14 },
      { header: 'Project #', key: 'projectNumber', width: 14 },
      { header: 'Sub-contractor', key: 'subContractor', width: 18 },
      { header: 'Allocated', key: 'allocationDate', width: 18 },
      { header: 'Seal', key: 'sealNumber', width: 12 },
      { header: 'Rate', key: 'rate', width: 12 },
      { header: 'Basis', key: 'rateBasis', width: 14 },
      { header: 'Currency', key: 'currency', width: 10 },
      { header: 'Reference #', key: 'referenceNumber', width: 18 },
      { header: 'Truck loads (month)', key: 'truckLoadsInMonth', width: 14 },
      { header: 'Truck offloads (month)', key: 'truckOffloadsInMonth', width: 16 },
      { header: 'Repeat truck', key: 'repeatFlag', width: 12 },
      { header: 'Remarks', key: 'loadingRemarks', width: 24 },
    ],
    rows,
    summary: {
      Records: rows.length,
      'Repeat trucks flagged': rows.filter((r) => r.repeatFlag === 'Yes').length,
      'Total tonnage': rows.reduce((s, r) => s + Number(String(r.actualTonnage).replace(/,/g, '') || 0), 0).toLocaleString(undefined, { maximumFractionDigits: 2 }),
    },
  };
}

export async function buildOffloadingReport(companyWhere, query = {}) {
  const range = parseDateRange(query);
  const trips = await prisma.trip.findMany({
    where: {
      ...companyWhere,
      tripKind: CARGO_KIND,
      deletedAt: null,
      status: { in: ['OFFLOADED', 'CLOSED'] },
      ...(query.status ? { AND: [{ status: query.status }] } : {}),
      ...(query.clientId ? { clientId: query.clientId } : {}),
      ...(['true', 'false'].includes(query.reviewRequired) ? { reviewRequired: query.reviewRequired === 'true' } : {}),
    },
    include: {
      loadingRecords: { where: { recordSource: CARGO_RECORD_SOURCE }, take: 1 },
      offloadingRecords: { where: { recordSource: CARGO_RECORD_SOURCE }, take: 1 },
      detention: true,
    },
    orderBy: [{ allocationDate: 'desc' }, { createdAt: 'desc' }],
    take: 5000,
  });

  const companyId = companyWhere.companyId;
  const truckIndex = companyId ? await buildTruckActivityIndex(companyId) : null;

  const enriched = await enrichTrips(trips);
  const rows = enriched
    .filter((ctx) => ctx.offloading && inRange(ctx.offloading.offloadedDate, range))
    .map((ctx) => {
      const base = baseRow(ctx);
      const loaded = ctx.loading?.actualTonnage ?? ctx.trip.loadedTonnes;
      const delivered = ctx.offloading.offloadedTonnes ?? ctx.trip.offloadedTonnes;
      const variance = loaded != null && delivered != null
        ? computeVariance({ loadedTonnage: loaded, deliveredTonnage: delivered }) : null;
      // Recorded actual revenue includes any explicit historical import override.
      // For older records without it, derive it from the delivered quantity.
      let actualRevenue = ctx.offloading.actualRevenue ?? ctx.trip.actualRevenue;
      if (actualRevenue == null && ctx.trip.rate != null) {
        const perTon = ctx.trip.rateBasis === 'PER_TON' || (!ctx.trip.rateBasis && ctx.trip.containerSize === 'LOOSE');
        const quantity = perTon ? delivered : (ctx.trip.billableQuantity ?? 1);
        if (quantity != null && Number(quantity) > 0) {
          actualRevenue = computeRevenue({ rate: ctx.trip.rate, quantity, rateBasis: ctx.trip.rateBasis, containerSize: ctx.trip.containerSize });
        } else if (quantity != null && Number(quantity) === 0) actualRevenue = 0;
      }
      const loadMk = ctx.loading?.loadedAt ? monthKey(ctx.loading.loadedAt) : null;
      const offloadMk = monthKey(ctx.offloading.offloadedDate);
      const loadFreq = truckIndex && loadMk ? truckMonthCounts(truckIndex, ctx.trip.vehicleId, loadMk) : { loadsInMonth: 0, offloadsInMonth: 0 };
      const offloadFreq = truckIndex && offloadMk ? truckMonthCounts(truckIndex, ctx.trip.vehicleId, offloadMk) : { loadsInMonth: 0, offloadsInMonth: 0 };
      const repeat = loadFreq.loadsInMonth >= 2 || offloadFreq.offloadsInMonth >= 2;
      return {
        ...base,
        id: ctx.trip.id,
        route: [base.loadingPoint, base.destination].filter(Boolean).join(' → '),
        direction: ctx.trip.direction === 'SB' ? 'SN' : ctx.trip.direction || '',
        tat: dayDiff(ctx.loading?.loadedAt, ctx.offloading.offloadedDate) ?? '',
        loadingDate: fmt(ctx.loading?.loadedAt),
        loadedTonnage: num(loaded),
        offloadedDate: fmt(ctx.offloading?.offloadedDate),
        deliveredTonnage: num(delivered),
        varianceTonnage: num(variance?.varianceTonnage),
        variancePercent: num(variance?.variancePercent),
        actualRevenue: num(actualRevenue),
        podStatus: ctx.trip.podStatus || ctx.offloading?.podStatus || '',
        reviewRequired: ctx.trip.reviewRequired ? 'Yes' : 'No',
        offloadingRemarks: ctx.offloading?.remarks || '',
        truckLoadsInMonth: loadFreq.loadsInMonth,
        truckOffloadsInMonth: offloadFreq.offloadsInMonth,
        repeatFlag: repeat ? 'Yes' : '',
      };
    })
    .filter((row) => {
      if (query.client && row.client !== query.client) return false;
      const terms = String(query.search || '').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
      const searchable = Object.entries(row).filter(([key]) => key !== 'id').map(([, value]) => String(value ?? '')).join(' ').toLocaleLowerCase();
      return terms.every((term) => searchable.includes(term));
    });

  return {
    title: 'Cargo Offloading Report',
    clientNames: [...new Set(enriched.filter((ctx) => ctx.offloading).map((ctx) => ctx.clientName).filter(Boolean))].sort(),
    columns: [
      { header: 'Truck number', key: 'truck', width: 16 },
      { header: 'Client', key: 'client', width: 22 },
      { header: 'Route', key: 'route', width: 32 },
      { header: 'Direction', key: 'direction', width: 10 },
      { header: 'TAT', key: 'tat', width: 10 },
      { header: 'Tonnage', key: 'deliveredTonnage', width: 11 },
      { header: 'Date', key: 'offloadedDate', width: 20 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Ton difference', key: 'varianceTonnage', width: 16 },
      { header: 'Actual revenue', key: 'actualRevenue', width: 18 },
      { header: 'Shipment #', key: 'shipmentNumber', width: 16 },
      { header: 'Loading point', key: 'loadingPoint', width: 18 },
      { header: 'Destination', key: 'destination', width: 18 },
      { header: 'Driver', key: 'driver', width: 18 },
      { header: 'Loaded', key: 'loadingDate', width: 18 },
      { header: 'Loaded t', key: 'loadedTonnage', width: 10 },
      { header: 'Variance %', key: 'variancePercent', width: 10 },
      { header: 'Currency', key: 'currency', width: 10 },
      { header: 'POD', key: 'podStatus', width: 10 },
      { header: 'Review', key: 'reviewRequired', width: 8 },
      { header: 'Truck loads (load month)', key: 'truckLoadsInMonth', width: 16 },
      { header: 'Truck offloads (offload month)', key: 'truckOffloadsInMonth', width: 18 },
      { header: 'Repeat truck', key: 'repeatFlag', width: 12 },
      { header: 'Remarks', key: 'offloadingRemarks', width: 24 },
    ],
    rows,
    summary: {
      Records: rows.length,
      'Repeat trucks flagged': rows.filter((r) => r.repeatFlag === 'Yes').length,
      'Review flagged': rows.filter((r) => r.reviewRequired === 'Yes').length,
    },
  };
}

export async function buildDetentionReport(companyWhere, query = {}) {
  const range = parseDateRange(query);
  const trips = await prisma.trip.findMany({
    where: {
      ...companyWhere,
      tripKind: CARGO_KIND,
      deletedAt: null,
      detention: { is: { detentionDays: { gte: 0 } } },
      ...(query.clientId ? { clientId: query.clientId } : {}),
    },
    include: {
      detention: true,
      loadingRecords: { where: { recordSource: CARGO_RECORD_SOURCE }, take: 1 },
      offloadingRecords: { where: { recordSource: CARGO_RECORD_SOURCE }, take: 1 },
    },
    orderBy: [{ allocationDate: 'desc' }],
    take: 5000,
  });

  const enriched = await enrichTrips(trips);
  const rows = enriched
    .filter((ctx) => ctx.trip.detention && inRange(ctx.trip.detention.updatedAt || ctx.trip.detention.createdAt, range))
    .map((ctx) => {
      const d = ctx.trip.detention;
      return {
        shipmentNumber: ctx.trip.shipmentNumber || '',
        client: ctx.clientName,
        route: [ctx.trip.loadingPoint, ctx.trip.offloadingPoint].filter(Boolean).join(' → '),
        truck: ctx.truck,
        status: ctx.trip.status || '',
        detentionDays: num(d.detentionDays, 1),
        ratePerDay: num(d.ratePerDay),
        totalDetention: num(d.totalDetention),
        discountPercent: num(d.discountPercent, 1),
        amountAfterDiscount: num(d.amountAfterDiscount),
        currency: d.currency || ctx.trip.currency || 'USD',
        remarks: d.remarks || '',
      };
    });

  return {
    title: 'Cargo Detention Report',
    columns: [
      { header: 'Shipment #', key: 'shipmentNumber', width: 16 },
      { header: 'Client', key: 'client', width: 22 },
      { header: 'Route', key: 'route', width: 28 },
      { header: 'Truck', key: 'truck', width: 14 },
      { header: 'Status', key: 'status', width: 12 },
      { header: 'Days', key: 'detentionDays', width: 8 },
      { header: 'Rate/day', key: 'ratePerDay', width: 12 },
      { header: 'Total', key: 'totalDetention', width: 12 },
      { header: 'Discount %', key: 'discountPercent', width: 10 },
      { header: 'After discount', key: 'amountAfterDiscount', width: 14 },
      { header: 'Currency', key: 'currency', width: 10 },
      { header: 'Remarks', key: 'remarks', width: 24 },
    ],
    rows,
    summary: {
      Records: rows.length,
      'Total after discount': rows.reduce((s, r) => s + Number(String(r.amountAfterDiscount).replace(/,/g, '') || 0), 0).toLocaleString(undefined, { maximumFractionDigits: 2 }),
    },
  };
}

export const REPORT_BUILDERS = {
  loading: buildLoadingReport,
  offloading: buildOffloadingReport,
  detention: buildDetentionReport,
  'repeat-trucks': buildRepeatTrucksReport,
};
