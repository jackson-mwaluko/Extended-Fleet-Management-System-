/*
 * Trip Movement & Status Report: every trip in one table, with each step's date.
 *
 *   who        trip, truck, trailer, driver, client, cargo type
 *   where      route, current stage, last known location (and when)
 *   when       allocated, loading started, loaded, dispatched, border in,
 *              border out, at offloading, offloaded
 *   how        tonnes loaded / offloaded, days on the trip, overstay
 *
 * Which trips: every open trip, plus trips created in the period (or the last
 * 30 days when no period is chosen). A TC gets their own (and team) trucks only.
 */
import prisma from '../../config/prisma.js';
import { computeTripOverstay } from './overstay.service.js';

const CLOSED = ['COMPLETED', 'CLOSED', 'CANCELLED', 'DECLINED'];
const pretty = (v) => (v == null ? '' : String(v).replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()));
/** 14/11/26 08:30, or — */
export const when = (v) => {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${String(d.getFullYear()).slice(2)} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
const num = (v) => (v == null ? null : Number(v));
const tonnes = (v) => (v == null ? '—' : `${Number(v).toLocaleString('en-GB', { maximumFractionDigits: 2 })}`);

/** Where a trip stands, in a few words. Exported for the tests. */
export function stageOf(t) {
  const s = String(t.status || '').toUpperCase();
  if (CLOSED.includes(s)) return pretty(s);
  if (t.offloadEnd || ['OFFLOADED', 'DELIVERED'].includes(s)) return 'Offloaded';
  if (t.offloadStart || s === 'OFFLOADING') return 'Offloading';
  if (t.offloadingSiteArrivalAt || s === 'ARRIVED') return 'At offloading site';
  if (t.borderExitAt) return 'Past the border';
  if (t.borderArrivalAt || s === 'AT_BORDER') return 'At the border';
  if (t.actualDeparture || ['DEPARTED', 'IN_TRANSIT', 'DELAYED', 'RETURN_JOURNEY'].includes(s)) return s === 'DELAYED' ? 'In transit (delayed)' : 'In transit';
  if (t.loadedAt || s === 'LOADED') return 'Loaded, waiting to depart';
  if (t.loadingStartAt || s === 'LOADING') return 'Loading';
  return pretty(s) || 'Allocated';
}

/**
 * @param companyId
 * @param vehicleIds  a TC's trucks, or null for everyone
 * @param from / to   the period (Date or null)
 */
export async function tripMovementReport({ companyId, vehicleIds = null, from = null, to = null, now = new Date() }) {
  if (vehicleIds && !vehicleIds.length) return emptyReport();
  const periodFrom = from || new Date(now.getTime() - 30 * 864e5);
  const created = { createdAt: { gte: periodFrom, ...(to ? { lte: to } : {}) } };
  const trips = await prisma.trip.findMany({
    where: {
      companyId, deletedAt: null,
      ...(vehicleIds ? { vehicleId: { in: vehicleIds } } : {}),
      OR: [{ status: { notIn: CLOSED } }, created],
    },
    orderBy: [{ createdAt: 'desc' }],
    take: 3000,
  });
  if (!trips.length) return emptyReport();

  const ids = trips.map((t) => t.id);
  const pick = (k) => [...new Set(trips.map((t) => t[k]).filter(Boolean))];
  const [vehicles, trailers, drivers, clients, cargoTypes, routes, loadings, offloadings, loadingStarts, updates, pings] = await Promise.all([
    prisma.vehicle.findMany({ where: { id: { in: pick('vehicleId') } }, select: { id: true, registrationNumber: true, assignedCoordinatorId: true } }),
    pick('trailerId').length ? prisma.trailer.findMany({ where: { id: { in: pick('trailerId') } }, select: { id: true, registrationNumber: true } }) : [],
    pick('driverId').length ? prisma.driverProfile.findMany({ where: { id: { in: pick('driverId') } }, select: { id: true, operationalName: true, externalName: true, employeeId: true, operationalPhone: true } }) : [],
    pick('clientId').length ? prisma.client.findMany({ where: { id: { in: pick('clientId') } }, select: { id: true, name: true } }) : [],
    pick('cargoTypeId').length ? prisma.cargoType.findMany({ where: { id: { in: pick('cargoTypeId') } }, select: { id: true, name: true } }).catch(() => []) : [],
    pick('routeId').length ? prisma.route.findMany({ where: { id: { in: pick('routeId') } } }) : [],
    prisma.loadingRecord.findMany({ where: { tripId: { in: ids } }, orderBy: { createdAt: 'desc' }, select: { tripId: true, loadedAt: true, actualTonnage: true } }),
    prisma.offloadingRecord.findMany({ where: { tripId: { in: ids } }, orderBy: { createdAt: 'desc' }, select: { tripId: true, arrivedAt: true, offloadStart: true, offloadEnd: true, offloadedTonnes: true } }),
    prisma.tripDailyUpdate.findMany({ where: { tripId: { in: ids }, status: 'LOADING' }, orderBy: { createdAt: 'asc' }, select: { tripId: true, createdAt: true } }).catch(() => []),
    prisma.tripDailyUpdate.findMany({ where: { tripId: { in: ids } }, orderBy: { updateDate: 'desc' }, select: { tripId: true, currentLocation: true, currentRegion: true, updateDate: true } }).catch(() => []),
    prisma.locationPing.findMany({ where: { vehicleId: { in: pick('vehicleId') } }, orderBy: { createdAt: 'desc' }, distinct: ['vehicleId'], select: { vehicleId: true, gpsLat: true, gpsLng: true, createdAt: true } }).catch(() => []),
  ]);
  const employeeIds = [...new Set([...drivers.map((d) => d.employeeId), ...vehicles.map((v) => v.assignedCoordinatorId)].filter(Boolean))];
  const employees = employeeIds.length ? await prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, firstName: true, lastName: true } }) : [];
  const person = new Map(employees.map((e) => [e.id, [e.firstName, e.lastName].filter(Boolean).join(' ')]));
  const byId = (rows) => new Map(rows.map((r) => [r.id, r]));
  const first = (rows) => { const m = new Map(); for (const r of rows) if (!m.has(r.tripId)) m.set(r.tripId, r); return m; };
  const V = byId(vehicles); const T = byId(trailers); const D = byId(drivers); const C = byId(clients); const CT = byId(cargoTypes); const R = byId(routes);
  const L = first(loadings); const O = first(offloadings); const LS = first(loadingStarts); const U = first(updates);
  const P = new Map(pings.map((p) => [p.vehicleId, p]));

  const rows = trips.map((t) => {
    const lr = L.get(t.id); const or = O.get(t.id); const up = U.get(t.id); const ping = t.vehicleId ? P.get(t.vehicleId) : null;
    const driver = t.driverId ? D.get(t.driverId) : null;
    const loadedAt = lr?.loadedAt || t.loadedAt || null;
    const offloadStart = or?.offloadStart || null;
    const offloadEnd = or?.offloadEnd || t.offloadedAt || null;
    const atOffloading = t.offloadingSiteArrivalAt || or?.arrivedAt || null;
    const loadingStartAt = LS.get(t.id)?.createdAt || null;
    const open = !CLOSED.includes(String(t.status || '').toUpperCase());
    const place = up && (up.currentLocation || up.currentRegion) ? [up.currentLocation, up.currentRegion].filter(Boolean).join(', ') : null;
    const location = !open ? '—'
      : place ? `${place} · ${when(up.updateDate)}`
        : ping ? `GPS ${Number(ping.gpsLat).toFixed(4)}, ${Number(ping.gpsLng).toFixed(4)} · ${when(ping.createdAt)}` : 'Not reported';
    const start = t.allocationDate || t.createdAt;
    const end = open ? now : (offloadEnd || t.actualArrival || t.updatedAt);
    const days = start ? Math.max(0, Math.round(((new Date(end) - new Date(start)) / 864e5) * 10) / 10) : null;
    const overstay = open ? computeTripOverstay(t, t.routeId ? R.get(t.routeId) : null) : null;
    const vehicle = t.vehicleId ? V.get(t.vehicleId) : null;
    return {
      number: t.shipmentNumber ? `${t.number} / ${t.shipmentNumber}` : t.number,
      truck: vehicle?.registrationNumber || '—',
      trailer: t.trailerId ? T.get(t.trailerId)?.registrationNumber || '—' : '—',
      driver: driver ? driver.operationalName || person.get(driver.employeeId) || driver.externalName || 'Driver' : '—',
      driverPhone: driver?.operationalPhone || '',
      coordinator: vehicle?.assignedCoordinatorId ? person.get(vehicle.assignedCoordinatorId) || '—' : '—',
      client: t.clientId ? C.get(t.clientId)?.name || '—' : '—',
      cargo: [t.cargoTypeId ? CT.get(t.cargoTypeId)?.name : null, t.cargoDescription || t.cargoCategory].filter(Boolean).join(' · ') || '—',
      route: `${t.origin || t.loadingPoint || '—'} → ${t.destination || t.offloadingPoint || '—'}`,
      stage: stageOf({ ...t, loadedAt, loadingStartAt, offloadStart, offloadEnd, offloadingSiteArrivalAt: atOffloading }),
      location,
      allocated: when(t.allocationDate || t.createdAt),
      loadingStart: when(loadingStartAt),
      loaded: when(loadedAt),
      dispatched: when(t.actualDeparture),
      borderIn: when(t.borderArrivalAt),
      borderOut: when(t.borderExitAt),
      atOffloading: when(atOffloading),
      offloaded: when(offloadEnd),
      tonnes: `${tonnes(num(t.loadedTonnes) ?? num(lr?.actualTonnage))} / ${tonnes(num(t.offloadedTonnes) ?? num(or?.offloadedTonnes))}`,
      days: days == null ? '—' : days,
      overstay: overstay?.status ? pretty(overstay.status) : '—',
      _open: open, _status: String(t.status || '').toUpperCase(), _stage: null,
    };
  });

  const count = (fn) => rows.filter(fn).length;
  const stageCount = (...names) => count((r) => r._open && names.some((n) => r.stage.startsWith(n)));
  return {
    rows: rows.map(({ _open, _status, _stage, ...r }) => r),
    summary: {
      'Trips in report': rows.length,
      'Open now': count((r) => r._open),
      Loading: stageCount('Loading', 'Loaded'),
      'In transit': stageCount('In transit'),
      'At / past the border': stageCount('At the border', 'Past the border'),
      'At offloading / offloading': stageCount('At offloading', 'Offloading'),
      Completed: count((r) => r._status === 'COMPLETED'),
      'Delayed or overstaying': count((r) => r._open && (r._status === 'DELAYED' || /overstay|warning/i.test(r.overstay))),
    },
  };
}

function emptyReport() {
  return { rows: [], summary: { 'Trips in report': 0, 'Open now': 0 } };
}

export const TRIP_MOVEMENT_COLUMNS = [
  { header: 'Trip / Shipment', key: 'number', width: 18 },
  { header: 'Truck', key: 'truck', width: 12 },
  { header: 'Trailer', key: 'trailer', width: 12 },
  { header: 'Driver', key: 'driver', width: 20 },
  { header: 'Driver phone', key: 'driverPhone', width: 14 },
  { header: 'TC', key: 'coordinator', width: 16 },
  { header: 'Client', key: 'client', width: 20 },
  { header: 'Cargo', key: 'cargo', width: 20 },
  { header: 'Route', key: 'route', width: 26 },
  { header: 'Stage now', key: 'stage', width: 18 },
  { header: 'Current location', key: 'location', width: 28 },
  { header: 'Allocated', key: 'allocated', width: 14 },
  { header: 'Loading started', key: 'loadingStart', width: 14 },
  { header: 'Loaded', key: 'loaded', width: 14 },
  { header: 'Dispatched', key: 'dispatched', width: 14 },
  { header: 'Border in', key: 'borderIn', width: 14 },
  { header: 'Border out', key: 'borderOut', width: 14 },
  { header: 'At offloading', key: 'atOffloading', width: 14 },
  { header: 'Offloaded', key: 'offloaded', width: 14 },
  { header: 'Tonnes loaded / offloaded', key: 'tonnes', width: 16 },
  { header: 'Days on trip', key: 'days', width: 10 },
  { header: 'Overstay', key: 'overstay', width: 14 },
];
