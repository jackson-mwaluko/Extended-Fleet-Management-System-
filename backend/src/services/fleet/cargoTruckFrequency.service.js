import prisma from '../../config/prisma.js';
import { CARGO_KIND, CARGO_RECORD_SOURCE } from './cargoMovement.service.js';

/** Calendar month key YYYY-MM (UTC). */
export function monthKey(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function monthBounds(key) {
  const [y, m] = String(key).split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1));
  const end = new Date(Date.UTC(y, m, 0, 23, 59, 59, 999));
  return { start, end };
}

export function defaultMonthRange(query = {}) {
  if (query.dateFrom || query.dateTo) {
    const from = query.dateFrom ? new Date(query.dateFrom) : null;
    const to = query.dateTo ? new Date(query.dateTo) : null;
    if (to && !Number.isNaN(to.getTime())) to.setHours(23, 59, 59, 999);
    return {
      from: from && !Number.isNaN(from.getTime()) ? from : null,
      to: to && !Number.isNaN(to.getTime()) ? to : null,
    };
  }
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0, 23, 59, 59, 999));
  return { from: start, to: end };
}

function tripLoadMonth(trip) {
  const loadedAt = trip.loadingRecords?.[0]?.loadedAt;
  return loadedAt ? monthKey(loadedAt) : null;
}

function tripOffloadMonth(trip) {
  const offloadedDate = trip.offloadingRecords?.[0]?.offloadedDate;
  return offloadedDate ? monthKey(offloadedDate) : null;
}

function emptyVehicleBucket(registration = '') {
  return { registration, loads: new Map(), offloads: new Map(), trips: new Map() };
}

function addEvent(map, mk, entry) {
  if (!mk) return;
  if (!map.has(mk)) map.set(mk, []);
  map.get(mk).push(entry);
}

/**
 * In-memory index of cargo trips grouped by truck and calendar month.
 */
export async function buildTruckActivityIndex(companyId) {
  const trips = await prisma.trip.findMany({
    where: { companyId, tripKind: CARGO_KIND, deletedAt: null, vehicleId: { not: null } },
    select: {
      id: true,
      shipmentNumber: true,
      number: true,
      status: true,
      vehicleId: true,
      clientId: true,
      loadingRecords: {
        where: { recordSource: CARGO_RECORD_SOURCE },
        select: { loadedAt: true },
        take: 1,
      },
      offloadingRecords: {
        where: { recordSource: CARGO_RECORD_SOURCE },
        select: { offloadedDate: true },
        take: 1,
      },
    },
    take: 10000,
  });

  const clientIds = [...new Set(trips.map((t) => t.clientId).filter(Boolean))];
  const vehicleIds = [...new Set(trips.map((t) => t.vehicleId).filter(Boolean))];
  const [clients, vehicles] = await Promise.all([
    clientIds.length ? prisma.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, name: true } }) : [],
    vehicleIds.length ? prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, registrationNumber: true } }) : [],
  ]);
  const clientMap = new Map(clients.map((c) => [c.id, c.name]));
  const vehicleMap = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));

  const byVehicle = new Map();

  for (const trip of trips) {
    if (!trip.vehicleId) continue;
    const registration = vehicleMap.get(trip.vehicleId) || '';
    if (!byVehicle.has(trip.vehicleId)) {
      byVehicle.set(trip.vehicleId, emptyVehicleBucket(registration));
    }
    const bucket = byVehicle.get(trip.vehicleId);
    if (registration) bucket.registration = registration;

    const base = {
      tripId: trip.id,
      shipmentNumber: trip.shipmentNumber || trip.number || '',
      clientName: clientMap.get(trip.clientId) || '',
      status: trip.status,
    };

    bucket.trips.set(trip.id, base);

    const loadMk = tripLoadMonth(trip);
    if (loadMk) {
      addEvent(bucket.loads, loadMk, {
        ...base,
        eventDate: trip.loadingRecords[0].loadedAt,
        eventType: 'load',
      });
    }

    const offloadMk = tripOffloadMonth(trip);
    if (offloadMk) {
      addEvent(bucket.offloads, offloadMk, {
        ...base,
        eventDate: trip.offloadingRecords[0].offloadedDate,
        eventType: 'offload',
      });
    }
  }

  return { byVehicle };
}

export function getTruckMonthStats(index, vehicleId, mk) {
  const bucket = index.byVehicle.get(vehicleId);
  if (!bucket || !mk) {
    return { loadCount: 0, offloadCount: 0, loads: [], offloads: [], customers: [] };
  }
  const loads = bucket.loads.get(mk) || [];
  const offloads = bucket.offloads.get(mk) || [];
  const customers = [...new Set([...loads, ...offloads].map((e) => e.clientName).filter(Boolean))];
  return {
    loadCount: loads.length,
    offloadCount: offloads.length,
    loads,
    offloads,
    customers,
    registration: bucket.registration,
  };
}

export function buildRepeatWarningMessages({ stats, eventType, clientName, registration, importAdds = 1 }) {
  const warnings = [];
  const reg = registration || 'Truck';
  const projectedLoads = stats.loadCount + (eventType === 'load' ? importAdds : 0);
  const projectedOffloads = stats.offloadCount + (eventType === 'offload' ? importAdds : 0);

  if (eventType === 'load' && projectedLoads >= 2) {
    warnings.push(`${reg} loaded ${projectedLoads} times this month${clientName ? ` (incl. ${clientName})` : ''}`);
  }
  if (eventType === 'offload' && projectedOffloads >= 2) {
    warnings.push(`${reg} offloaded ${projectedOffloads} times this month`);
  }
  if (eventType === 'load' && projectedLoads > projectedOffloads) {
    const pending = projectedLoads - projectedOffloads;
    if (pending > 0 && projectedLoads >= 2) {
      warnings.push(`${reg} has ${pending} load(s) awaiting offload this month`);
    }
  }
  return warnings;
}

/**
 * Attach non-blocking repeat-truck warnings to import preview rows.
 */
export function annotateImportPreview(preview, kind, index) {
  const importLoadCounts = new Map();
  const importOffloadCounts = new Map();

  for (const row of preview) {
    if (row.status !== 'ready' || !row.resolved) continue;

    let vehicleId;
    let eventDate;
    let eventType;
    let clientName = row.client || '';

    if (kind === 'loading') {
      vehicleId = row.resolved.vehicleId;
      eventDate = row.resolved.loadingDate;
      eventType = 'load';
    } else {
      vehicleId = row.resolved.vehicleId;
      eventDate = row.resolved.offloadedDate;
      eventType = 'offload';
      clientName = row.resolved.clientName || clientName;
    }

    const mk = monthKey(eventDate);
    if (!vehicleId || !mk) continue;

    const stats = getTruckMonthStats(index, vehicleId, mk);
    const reg = row.truckRegistration || stats.registration || 'Truck';

    const priorImportLoads = importLoadCounts.get(`${vehicleId}|${mk}`) || 0;
    const priorImportOffloads = importOffloadCounts.get(`${vehicleId}|${mk}`) || 0;

    const adjustedStats = {
      ...stats,
      loadCount: stats.loadCount + priorImportLoads,
      offloadCount: stats.offloadCount + priorImportOffloads,
    };

    const warnings = buildRepeatWarningMessages({
      stats: adjustedStats,
      eventType,
      clientName,
      registration: reg,
      importAdds: 1,
    });

    if (warnings.length) {
      row.warnings = warnings;
      row.status = 'warning';
      row.include = true;
      row.message = `${row.message} · ${warnings.join(' · ')}`;
      row.repeatTruck = {
        registration: reg,
        month: mk,
        loadCount: adjustedStats.loadCount + (eventType === 'load' ? 1 : 0),
        offloadCount: adjustedStats.offloadCount + (eventType === 'offload' ? 1 : 0),
      };
    }

    if (kind === 'loading') {
      importLoadCounts.set(`${vehicleId}|${mk}`, priorImportLoads + 1);
    } else {
      importOffloadCounts.set(`${vehicleId}|${mk}`, priorImportOffloads + 1);
    }
  }

  return preview;
}

export async function buildRepeatTrucksReport(companyWhere, query = {}) {
  const companyId = companyWhere.companyId;
  if (!companyId) {
    return { title: 'Repeat Trucks Report', columns: [], rows: [], summary: {} };
  }

  const range = defaultMonthRange(query);
  const index = await buildTruckActivityIndex(companyId);
  const reportRows = [];

  for (const [vehicleId, bucket] of index.byVehicle.entries()) {
    const months = new Set([...bucket.loads.keys(), ...bucket.offloads.keys()]);

    for (const mk of months) {
      const { start, end } = monthBounds(mk);
      if (range.from && end < range.from) continue;
      if (range.to && start > range.to) continue;

      const stats = getTruckMonthStats(index, vehicleId, mk);
      if (stats.loadCount < 2 && stats.offloadCount < 2) continue;

      const tripIds = new Set([
        ...stats.loads.map((e) => e.tripId),
        ...stats.offloads.map((e) => e.tripId),
      ]);

      const tripLines = [...tripIds].map((id) => {
        const t = bucket.trips.get(id);
        if (!t) return null;
        const loadEv = stats.loads.find((e) => e.tripId === id);
        const offloadEv = stats.offloads.find((e) => e.tripId === id);
        const loadDt = loadEv?.eventDate ? new Date(loadEv.eventDate).toISOString().slice(0, 10) : '—';
        const offloadDt = offloadEv?.eventDate ? new Date(offloadEv.eventDate).toISOString().slice(0, 10) : '—';
        return `${t.shipmentNumber} ${t.clientName} (load ${loadDt}, offload ${offloadDt}, ${t.status})`;
      }).filter(Boolean);

      const flags = [];
      if (stats.loadCount >= 2) flags.push(`Loaded ${stats.loadCount}×`);
      if (stats.offloadCount >= 2) flags.push(`Offloaded ${stats.offloadCount}×`);
      if (stats.loadCount > stats.offloadCount) {
        flags.push(`${stats.loadCount - stats.offloadCount} awaiting offload`);
      }

      reportRows.push({
        truck: bucket.registration || vehicleId,
        month: mk,
        loadCount: stats.loadCount,
        offloadCount: stats.offloadCount,
        totalTrips: tripIds.size,
        customers: stats.customers.join('; '),
        flags: flags.join(' · '),
        trips: tripLines.join(' | '),
      });
    }
  }

  reportRows.sort((a, b) => a.truck.localeCompare(b.truck) || a.month.localeCompare(b.month));

  return {
    title: 'Repeat Trucks Report',
    columns: [
      { header: 'Truck', key: 'truck', width: 14 },
      { header: 'Month', key: 'month', width: 10 },
      { header: 'Loads', key: 'loadCount', width: 8 },
      { header: 'Offloads', key: 'offloadCount', width: 10 },
      { header: 'Total trips', key: 'totalTrips', width: 12 },
      { header: 'Customers', key: 'customers', width: 28 },
      { header: 'Flags', key: 'flags', width: 24 },
      { header: 'Trip detail', key: 'trips', width: 60 },
    ],
    rows: reportRows,
    summary: {
      'Repeat trucks': reportRows.length,
      'Total loads (repeat rows)': reportRows.reduce((s, r) => s + r.loadCount, 0),
      'Total offloads (repeat rows)': reportRows.reduce((s, r) => s + r.offloadCount, 0),
    },
  };
}

/** Month load/offload counts for a truck — used on loading/offloading reports. */
export function truckMonthCounts(index, vehicleId, mk) {
  if (!vehicleId || !mk) return { loadsInMonth: 0, offloadsInMonth: 0 };
  const stats = getTruckMonthStats(index, vehicleId, mk);
  return { loadsInMonth: stats.loadCount, offloadsInMonth: stats.offloadCount };
}
