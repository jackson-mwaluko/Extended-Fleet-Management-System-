import { OPEN_TRIP_STATUSES, CLOSED_TRIP_STATUSES } from './tripAvailability.service.js';
import prisma from '../../config/prisma.js';
import { findLoadingSource, loadCargoImportSources } from './cargoImportSource.service.js';

const key = (value) => String(value || '').trim().replace(/\s+/g, ' ').toUpperCase();
const numeric = (value) => value == null ? null : Number(value);
const sum = (items, field) => Math.round(items.reduce((total, item) => total + Number(item[field] || 0), 0) * 100) / 100;
const activeStatuses = new Set(OPEN_TRIP_STATUSES);
const truckKey = (trip) => trip.vehicleId ? `${trip.companyId}:${trip.vehicleId}` : trip.truck ? `${trip.companyId}:${key(trip.truck)}` : null;
const clientKey = (trip) => trip.client ? `${trip.companyId}:${key(trip.client)}` : null;
const countDistinct = (items, getKey) => new Set(items.map(getKey).filter(Boolean)).size;

export function summarizeRouteTrips(trips) {
  const perTruck = new Map();
  for (const trip of trips.filter(t => activeStatuses.has(t.status))) {
    const id = truckKey(trip);
    if (id) perTruck.set(id, (perTruck.get(id) || 0) + 1);
  }
  return {
    trucksWithMultipleActiveTrips: [...perTruck.values()].filter(count => count > 1).length,
    tripCount: trips.length,
    truckCount: countDistinct(trips, truckKey),
    activeTruckCount: countDistinct(trips.filter((t) => activeStatuses.has(t.status)), truckKey),
    clientCount: countDistinct(trips, clientKey),
    fuelAllocatedLitres: sum(trips, 'fuelAllocationLitres'),
    fuelFilledLitres: sum(trips, 'fuelFilledLitres'),
    missingFuelAllocations: trips.filter((t) => t.fuelAllocationLitres == null).length,
  };
}

export function groupRouteTrips(trips, routes) {
  const routeMap = new Map(routes.map((route) => [route.id, route]));
  const groups = new Map();
  for (const trip of trips) {
    const origin = trip.loadingPoint || trip.origin || '';
    const destination = trip.offloadingPoint || trip.destination || '';
    const linked = routeMap.get(trip.routeId);
    const matches = !trip.routeId && origin && destination ? routes.filter((r) => r.isActive !== false && r.companyId === trip.companyId
      && key(r.origin) === key(origin) && key(r.destination) === key(destination)) : [];
    const route = linked?.companyId === trip.companyId ? linked : matches.length === 1 ? matches[0] : null;
    const groupId = route ? `route:${route.id}` : JSON.stringify([trip.companyId, key(origin), key(destination)]);
    if (!groups.has(groupId)) groups.set(groupId, {
      id: groupId, routeId: route?.id || null, companyId: trip.companyId,
      name: route?.name || [origin, destination].filter(Boolean).join(' → ') || 'Route not recorded',
      origin: route?.origin || origin, destination: route?.destination || destination,
      configured: !!route, distanceKm: numeric(route?.distanceKm), expectedHours: numeric(route?.expectedHours),
      createdAt: route?.createdAt || trip.createdAt, createdAtLabel: route ? 'Route created' : 'First trip created',
      refuelPoints: route?.refuelPoints || [], restStops: Array.isArray(route?.restStops) ? route.restStops : [],
      trips: [],
    });
    const group = groups.get(groupId);
    group.trips.push({ ...trip, routeMatch: trip.routeId === route?.id ? 'CONFIGURED' : route ? 'EXACT_ENDPOINTS' : 'RECORDED' });
    if (!route && new Date(trip.createdAt) < new Date(group.createdAt)) group.createdAt = trip.createdAt;
  }
  return [...groups.values()].map((group) => {
    const distances = [...new Set(group.trips.map((t) => t.standardDistanceKm).filter((n) => n != null))];
    const distanceKm = group.distanceKm ?? (distances.length === 1 ? distances[0] : null);
    const clients = [...new Set(group.trips.map((t) => t.client).filter(Boolean))].map((name) => {
      const clientTrips = group.trips.filter((t) => t.client === name);
      return { name, ...summarizeRouteTrips(clientTrips), trucks: [...new Set(clientTrips.map((t) => t.truck).filter(Boolean))] };
    });
    return { ...group, distanceKm, clients, ...summarizeRouteTrips(group.trips) };
  }).sort((a, b) => b.activeTruckCount - a.activeTruckCount || b.truckCount - a.truckCount || a.name.localeCompare(b.name));
}

export async function buildTripRouteOverview(where, query = {}) {
  // Fetch the full authorised view: the former 300-row list cap understated totals.
  const trips = await prisma.trip.findMany({ where: { AND: [where, { status: { notIn: CLOSED_TRIP_STATUSES } }] }, orderBy: { createdAt: 'desc' },
    include: { loadingRecords: { where: { recordSource: 'CARGO_MOVEMENT' }, take: 1 } } });
  if (!trips.length) return { routes: [], summary: { ...summarizeRouteTrips([]), routeCount: 0, totalRouteDistanceKm: 0, missingDistances: 0 } };
  const ids = (field) => [...new Set(trips.map((t) => t[field]).filter(Boolean))];
  const companyIds = ids('companyId');
  const [routes, vehicles, clients, drivers, trailers, fuelPoints, fuelTransactions, sources] = await Promise.all([
    prisma.route.findMany({ where: { companyId: { in: companyIds } }, include: { refuelPoints: { where: { isActive: true }, orderBy: { sequence: 'asc' } } } }),
    prisma.vehicle.findMany({ where: { id: { in: ids('vehicleId') }, companyId: { in: companyIds } }, select: { id: true, registrationNumber: true } }),
    prisma.client.findMany({ where: { id: { in: ids('clientId') }, companyId: { in: companyIds } }, select: { id: true, name: true } }),
    prisma.driverProfile.findMany({ where: { id: { in: ids('driverId') }, companyId: { in: companyIds } }, select: { id: true, operationalName: true, externalName: true } }),
    prisma.trailer.findMany({ where: { id: { in: ids('trailerId') }, companyId: { in: companyIds } }, select: { id: true, registrationNumber: true } }),
    prisma.tripFuelPoint.findMany({ where: { tripId: { in: ids('id') }, companyId: { in: companyIds } }, orderBy: { sequence: 'asc' } }),
    prisma.fuelTransaction.findMany({ where: { tripId: { in: ids('id') }, companyId: { in: companyIds } },
      select: { id: true, tripId: true, stationName: true, litres: true, filledAt: true }, orderBy: { filledAt: 'desc' } }),
    loadCargoImportSources(trips),
  ]);
  const map = (rows, field) => new Map(rows.map((r) => [r.id, r[field]]));
  const trucks = map(vehicles, 'registrationNumber');
  const clientNames = map(clients, 'name');
  const trailerNames = map(trailers, 'registrationNumber');
  const driverNames = new Map(drivers.map((d) => [d.id, d.operationalName || d.externalName]));
  const enriched = trips.map((trip) => {
    const source = findLoadingSource(trip, trucks.get(trip.vehicleId), sources);
    const fills = fuelTransactions.filter((f) => f.tripId === trip.id).map((f) => ({ ...f, litres: numeric(f.litres) }));
    return {
      id: trip.id, number: trip.number, shipmentNumber: trip.shipmentNumber, companyId: trip.companyId,
      tripKind: trip.tripKind, routeId: trip.routeId, status: trip.status, vehicleId: trip.vehicleId,
      origin: trip.origin, destination: trip.destination, loadingPoint: trip.loadingPoint, offloadingPoint: trip.offloadingPoint,
      createdAt: trip.createdAt, expectedDeparture: trip.expectedDeparture, expectedArrival: trip.expectedArrival,
      truck: trucks.get(trip.vehicleId) || source.truckRegistration || '',
      client: clientNames.get(trip.clientId) || source.client || '',
      driver: driverNames.get(trip.driverId) || source.driverName || '',
      trailer: trailerNames.get(trip.trailerId) || source.trailerRegistration || '',
      cargo: trip.cargoDescription || trip.cargoCategory || source.cargoType || '',
      standardDistanceKm: numeric(trip.standardDistanceKm), fuelAllocationLitres: numeric(trip.fuelAllocationLitres),
      fuelFilledLitres: sum(fills, 'litres'), fuelTransactions: fills,
      fuelPoints: fuelPoints.filter((p) => p.tripId === trip.id),
    };
  });
  let grouped = groupRouteTrips(enriched, routes);
  const terms = String(query.search || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
  // Search selects complete routes, so their totals and drill-down stay consistent.
  grouped = grouped.filter((r) => terms.every((term) => [r.name, r.origin, r.destination,
    ...r.trips.flatMap((t) => [t.truck, t.client, t.driver, t.number])].join(' ').toLowerCase().includes(term)));
  return { routes: grouped, summary: { ...summarizeRouteTrips(grouped.flatMap((r) => r.trips)),
    routeCount: grouped.length, totalRouteDistanceKm: sum(grouped, 'distanceKm'), missingDistances: grouped.filter((r) => r.distanceKm == null).length } };
}
