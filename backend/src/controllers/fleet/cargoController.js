import { onTripLoaded } from '../../services/fleet/tripStart.service.js';
import prisma from '../../config/prisma.js';
import { notifyReadyToBill } from '../../services/finance/billing.service.js';
import { finishEndedBookings, linkBookingToTrip, startWaitingBookings } from '../../services/fleet/booking.service.js';
import { urlForKey } from '../../services/storage.service.js';
import { cleanShipmentNumber, assertShipmentNumberFree } from '../../services/fleet/reference.js';
import { coordinatorTruckIds, assertCoordinatorTruck } from '../../services/fleet/coordinatorTrucks.js';
import { notifyTripCancelled } from '../../services/fleet/tripCancelNotice.service.js';
import { syncCargoRoutes } from '../../services/fleet/cargoRouteSync.service.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { fleetScopeWhere, fleetPermissionScopeWhere, canAccessFleetCompany, hasFleetPermission } from '../../utils/fleetAccess.js';
import { resolveWriteCompanyId } from '../../utils/companyScope.js';
import {
  CARGO_KIND, CARGO_ACTIVE_STATUSES, allocateCargoTrip, recordCargoLoading, markCargoArrived, completeCargoRouteDetails,
  startCargoTransit, recordCargoOffload, upsertCargoDetention, closeCargoTrip,
  cancelCargoTrip, uploadCargoPod, auditCargoFieldChange, reassignCargoDriver,
} from '../../services/fleet/cargoMovement.service.js';
import { getFleetCargoSettings, ensureFleetCargoSettings } from '../../services/fleet/cargoSettings.service.js';
import { computeCargoDurations } from '../../services/fleet/cargoDurations.js';
import { normalizeMasterText } from '../../services/fleet/cargoNormalize.js';
import { findLoadingSource, loadCargoImportSources } from '../../services/fleet/cargoImportSource.service.js';

/**
 * Whether a shipment crosses a border: its route says so, it is booked as a
 * cross-border operation, or it has already reached a border. Decides whether
 * Border in / Border out come between the start of the journey and arrival.
 */
export function crossesBorder(trip, routeCrossBorder) {
  return Boolean(routeCrossBorder) || Boolean(trip?.borderArrivalAt)
    || String(trip?.complianceOperation || '').toUpperCase() === 'CROSS_BORDER';
}

async function crossBorderRoutes(routeIds) {
  const ids = [...new Set(routeIds.filter(Boolean))];
  if (!ids.length) return new Set();
  const routes = await prisma.route.findMany({ where: { id: { in: ids }, isCrossBorder: true }, select: { id: true } }).catch(() => []);
  return new Set(routes.map((r) => r.id));
}

const shipmentInclude = {
  loadingRecords: { where: { recordSource: 'CARGO_MOVEMENT' }, take: 1 },
  offloadingRecords: { where: { recordSource: 'CARGO_MOVEMENT' }, take: 1 },
  detention: true,
  statusHistory: { orderBy: { createdAt: 'desc' }, take: 20 },
};

async function guardCompany(req, companyId) {
  if (!companyId) throw ApiError.badRequest('companyId is required');
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('No fleet access to this company');
}

async function enrichCargoShipment(trip) {
  if (!trip) return trip;
  const loadingRec = trip.loadingRecords?.[0];
  const offloadRec = trip.offloadingRecords?.[0];
  const [client, cargoType, loadingLocation, destinationLocation, vehicle, trailer, driverRow] = await Promise.all([
    trip.clientId ? prisma.client.findUnique({ where: { id: trip.clientId }, select: { id: true, name: true, code: true } }) : null,
    trip.cargoTypeId ? prisma.cargoType.findUnique({ where: { id: trip.cargoTypeId }, select: { id: true, name: true } }) : null,
    trip.loadingLocationId ? prisma.location.findUnique({ where: { id: trip.loadingLocationId }, select: { id: true, name: true, country: true } }) : null,
    trip.destinationLocationId ? prisma.location.findUnique({ where: { id: trip.destinationLocationId }, select: { id: true, name: true, country: true } }) : null,
    trip.vehicleId ? prisma.vehicle.findUnique({ where: { id: trip.vehicleId }, select: { id: true, registrationNumber: true, assignedDriverId: true } }) : null,
    trip.trailerId ? prisma.trailer.findUnique({ where: { id: trip.trailerId }, select: { id: true, registrationNumber: true } }) : null,
    trip.driverId ? prisma.driverProfile.findUnique({
      where: { id: trip.driverId },
      select: {
        id: true, operationalName: true, externalName: true, licenceNumber: true, licenceClass: true,
        licenceExpiry: true, operationalPhone: true, externalPhone: true, opStatus: true, employeeId: true,
      },
    }) : null,
  ]);
  const employeeRow = driverRow?.employeeId
    ? await prisma.employee.findUnique({ where: { id: driverRow.employeeId }, select: { id: true, employeeNo: true, firstName: true, lastName: true } })
    : null;
  const employee = employeeRow ? { ...employeeRow, employeeNumber: employeeRow.employeeNo } : null;
  const driver = driverRow ? {
    ...driverRow,
    displayName: driverRow.operationalName || driverRow.externalName || 'Driver',
    phone: driverRow.operationalPhone || driverRow.externalPhone || null,
    employee,
  } : null;

  const source = findLoadingSource(trip, vehicle?.registrationNumber, await loadCargoImportSources([trip]));

  const actualOffloadingLocation = offloadRec?.offloadingLocationId
    ? await prisma.location.findUnique({ where: { id: offloadRec.offloadingLocationId }, select: { id: true, name: true, country: true } })
    : null;

  return {
    ...trip,
    client: client || (source.client ? { name: source.client } : null),
    cargoType: cargoType || ((trip.cargoDescription || source.cargoType || source.cargoDescription)
      ? { name: trip.cargoDescription || source.cargoDescription || source.cargoType } : null),
    loadingLocation,
    destinationLocation,
    actualOffloadingLocation,
    vehicle,
    trailer: trailer || (source.trailerRegistration ? { registrationNumber: source.trailerRegistration } : null),
    driver: driver || (source.driverName ? { displayName: source.driverName } : null),
    durations: computeCargoDurations(trip, loadingRec, offloadRec),
  };
}

async function loadCargoShipment(req, id, { forInspection = false } = {}) {
  const trip = await prisma.trip.findFirst({
    where: { id, tripKind: CARGO_KIND, deletedAt: null },
    include: shipmentInclude,
  });
  if (!trip) throw ApiError.notFound('Cargo shipment not found');
  await guardCompany(req, trip.companyId);
  await assertCoordinatorTruck(req.user, trip.vehicleId, 'This shipment is not on one of your trucks');
  const canViewAll = await hasFleetPermission(req.user, 'fleet.cargo.view', trip.companyId);
  const canLoad = trip.status === 'ALLOCATED'
    && await hasFleetPermission(req.user, 'fleet.cargo.loading.all', trip.companyId);
  const canOffload = ['LOADED', 'IN_TRANSIT', 'ARRIVED', 'OFFLOADED'].includes(trip.status)
    && await hasFleetPermission(req.user, 'fleet.cargo.offloading.all', trip.companyId);
  const canInspect = forInspection && ['ALLOCATED', 'LOADED'].includes(trip.status)
    && await hasFleetPermission(req.user, 'fleet.safety.inspect', trip.companyId);
  if (!canViewAll && !canLoad && !canOffload && !canInspect) {
    throw ApiError.forbidden('This shipment is outside your assigned cargo duty');
  }
  return enrichCargoShipment(trip);
}

async function applySearchFilter(baseWhere, search, scope) {
  const term = String(search || '').trim();
  if (!term) return baseWhere;
  const companyFilter = scope.companyId ? scope : {};
  const [vehicles, trailers, drivers, clients] = await Promise.all([
    prisma.vehicle.findMany({
      where: { ...companyFilter, deletedAt: null, registrationNumber: { contains: term, mode: 'insensitive' } },
      select: { id: true },
      take: 30,
    }),
    prisma.trailer.findMany({
      where: { ...companyFilter, deletedAt: null, registrationNumber: { contains: term, mode: 'insensitive' } },
      select: { id: true },
      take: 30,
    }),
    prisma.driverProfile.findMany({
      where: {
        ...companyFilter,
        deletedAt: null,
        OR: [
          { operationalName: { contains: term, mode: 'insensitive' } },
          { externalName: { contains: term, mode: 'insensitive' } },
        ],
      },
      select: { id: true },
      take: 30,
    }),
    prisma.client.findMany({
      where: { ...companyFilter, deletedAt: null, name: { contains: term, mode: 'insensitive' } },
      select: { id: true },
      take: 30,
    }),
  ]);
  const or = [
    { shipmentNumber: { contains: term, mode: 'insensitive' } },
    { number: { contains: term, mode: 'insensitive' } },
    { containerNumber: { contains: term, mode: 'insensitive' } },
    { projectNumber: { contains: term, mode: 'insensitive' } },
    // The client's order number: the TC types it, anyone can find the shipment by it.
    { referenceNumber: { contains: term, mode: 'insensitive' } },
  ];
  if (vehicles.length) or.push({ vehicleId: { in: vehicles.map((v) => v.id) } });
  if (trailers.length) or.push({ trailerId: { in: trailers.map((t) => t.id) } });
  if (drivers.length) or.push({ driverId: { in: drivers.map((d) => d.id) } });
  if (clients.length) or.push({ clientId: { in: clients.map((c) => c.id) } });
  return { AND: [baseWhere, { OR: or }] };
}

async function buildListWhere(req, q) {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const where = { ...scope, tripKind: CARGO_KIND, deletedAt: null };
  if (q.clientId) where.clientId = q.clientId;
  if (q.cargoTypeId) where.cargoTypeId = q.cargoTypeId;
  if (q.direction) where.direction = q.direction;
  if (q.loadingLocationId) where.loadingLocationId = q.loadingLocationId;
  if (q.destinationLocationId) where.destinationLocationId = q.destinationLocationId;
  if (q.vehicleId) where.vehicleId = q.vehicleId;
  if (q.truckNumber) {
    const trucks = await prisma.vehicle.findMany({
      where: { ...scope, registrationNumber: { contains: q.truckNumber.trim(), mode: 'insensitive' } },
      select: { id: true },
    });
    where.vehicleId = { in: trucks.map((truck) => truck.id).filter((id) => !q.vehicleId || id === q.vehicleId) };
  }
  if (q.trailerId) where.trailerId = q.trailerId;
  if (q.driverId) where.driverId = q.driverId;
  if (q.awaitingOffload === 'true') {
    where.status = { in: ['LOADED', 'IN_TRANSIT', 'ARRIVED'] };
  } else if (q.status) {
    // Accept a comma list (e.g. "ALLOCATED,LOADED,IN_TRANSIT") for multi-status views.
    const statuses = String(q.status).split(',').map((s) => s.trim()).filter(Boolean);
    where.status = statuses.length > 1 ? { in: statuses } : statuses[0];
  }
  // Imported shipments carry places as text only, so filter on the snapshot names.
  if (q.loadingPoint) where.loadingPoint = { equals: q.loadingPoint.trim(), mode: 'insensitive' };
  if (q.offloadingPoint) where.offloadingPoint = { equals: q.offloadingPoint.trim(), mode: 'insensitive' };
  if (q.subContractor) where.subContractor = { contains: q.subContractor, mode: 'insensitive' };
  if (q.shipmentNumber) where.shipmentNumber = { contains: q.shipmentNumber, mode: 'insensitive' };
  if (q.projectNumber) where.projectNumber = { contains: q.projectNumber, mode: 'insensitive' };
  if (q.reviewRequired === 'true') where.reviewRequired = true;
  if (q.reviewRequired === 'false') where.reviewRequired = false;
  if (q.dateFrom || q.dateTo) {
    where.allocationDate = {};
    if (q.dateFrom) where.allocationDate.gte = new Date(q.dateFrom);
    if (q.dateTo) where.allocationDate.lte = new Date(q.dateTo);
  }
  return where;
}

export const listShipments = asyncHandler(async (req, res) => {
  const q = req.query;
  let where = await buildListWhere(req, q);
  const coordinatorTrucks = await coordinatorTruckIds(req.user);
  const [viewScope, loadingScope, offloadingScope] = await Promise.all([
    fleetPermissionScopeWhere(req.user, 'fleet.cargo.view', req.actingCompanyId, 'companyId', 'branchId'),
    fleetPermissionScopeWhere(req.user, 'fleet.cargo.loading.all', req.actingCompanyId, 'companyId', 'branchId'),
    fleetPermissionScopeWhere(req.user, 'fleet.cargo.offloading.all', req.actingCompanyId, 'companyId', 'branchId'),
  ]);
  where = {
    AND: [
      where,
      {
        OR: [
          viewScope,
          { AND: [loadingScope, { status: 'ALLOCATED' }] },
          { AND: [offloadingScope, { status: { in: ['LOADED', 'IN_TRANSIT', 'ARRIVED', 'OFFLOADED'] } }] },
        ],
      },
    ],
  };
  // A Transport Coordinator sees exactly the shipments on the trucks they answer for.
  if (coordinatorTrucks) where = { AND: [await buildListWhere(req, q), { vehicleId: { in: coordinatorTrucks } }] };
  if (q.search) {
    const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
    where = await applySearchFilter(where, q.search, scope);
  }
  const page = q.page || 1;
  const limit = q.limit || 50;
  const [total, rows] = await Promise.all([
    prisma.trip.count({ where }),
    prisma.trip.findMany({
      where,
      orderBy: [{ allocationDate: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
      include: shipmentInclude,
    }),
  ]);
  const vehicleIds = [...new Set(rows.map((trip) => trip.vehicleId).filter(Boolean))];
  const clientIds = [...new Set(rows.map((trip) => trip.clientId).filter(Boolean))];
  const [vehicles, clients] = await Promise.all([
    vehicleIds.length ? prisma.vehicle.findMany({
      where: { id: { in: vehicleIds }, companyId: { in: [...new Set(rows.map((trip) => trip.companyId))] } },
      select: { id: true, registrationNumber: true },
    }) : [],
    clientIds.length ? prisma.client.findMany({
      where: { id: { in: clientIds } },
      select: { id: true, name: true },
    }) : [],
  ]);
  const truckNumbers = new Map(vehicles.map((truck) => [truck.id, truck.registrationNumber]));
  const crossRoutes = await crossBorderRoutes(rows.map((trip) => trip.routeId));
  const clientNames = new Map(clients.map((c) => [c.id, c.name]));
  const data = rows.map((trip) => {
    const loadingRec = trip.loadingRecords?.[0];
    const offloadRec = trip.offloadingRecords?.[0];
    const hasOffloading = !!(offloadRec || trip.status === 'OFFLOADED' || trip.status === 'CLOSED');
    return {
      ...trip,
      truckNumber: truckNumbers.get(trip.vehicleId) || '',
      clientName: clientNames.get(trip.clientId) || '',
      crossBorder: crossesBorder(trip, crossRoutes.has(trip.routeId)),
      hasOffloading,
      awaitingOffload: ['LOADED', 'IN_TRANSIT', 'ARRIVED'].includes(trip.status) && !offloadRec,
      durations: computeCargoDurations(trip, loadingRec, offloadRec),
    };
  });
  res.json({ success: true, data, meta: { total, page, limit } });
});

/** Distinct loading / offloading place names used on shipments, for filter dropdowns. */
export const listShipmentPoints = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const base = { ...scope, tripKind: CARGO_KIND, deletedAt: null };
  const [loading, offloading, byClient] = await Promise.all([
    prisma.trip.groupBy({ by: ['loadingPoint'], where: { ...base, loadingPoint: { not: null } }, _count: { _all: true } }),
    prisma.trip.groupBy({ by: ['offloadingPoint'], where: { ...base, offloadingPoint: { not: null } }, _count: { _all: true } }),
    prisma.trip.groupBy({ by: ['clientId'], where: { ...base, clientId: { not: null } }, _count: { _all: true } }),
  ]);
  const clientRows = byClient.length
    ? await prisma.client.findMany({ where: { id: { in: byClient.map((c) => c.clientId) } }, select: { id: true, name: true } })
    : [];
  const clientName = new Map(clientRows.map((c) => [c.id, c.name]));
  const shape = (rows, field) => rows
    .map((r) => ({ name: r[field], count: r._count._all }))
    .filter((r) => r.name && r.name.trim())
    .sort((a, b) => a.name.localeCompare(b.name));
  const clients = byClient
    .map((c) => ({ id: c.clientId, name: clientName.get(c.clientId), count: c._count._all }))
    .filter((c) => c.name)
    .sort((a, b) => a.name.localeCompare(b.name));
  res.json({ success: true, data: { loadingPoints: shape(loading, 'loadingPoint'), offloadingPoints: shape(offloading, 'offloadingPoint'), clients } });
});

export const getShipment = asyncHandler(async (req, res) => {
  const trip = await loadCargoShipment(req, req.params.id, { forInspection: true });
  const [crossRoutes, mayInspect] = await Promise.all([
    crossBorderRoutes([trip.routeId]),
    hasFleetPermission(req.user, 'fleet.safety.inspect', trip.companyId),
  ]);
  const preTripInspection = mayInspect && ['ALLOCATED', 'LOADED'].includes(trip.status)
    ? await prisma.safetyInspection.findFirst({
      where: { tripId: trip.id, companyId: trip.companyId, vehicleId: trip.vehicleId, driverId: trip.driverId, status: { in: ['IN_PROGRESS', 'BLOCKED'] } },
      orderBy: { createdAt: 'desc' }, include: { results: true },
    })
    : null;
  // Loading document and POD, with links to open them (kept for the record and history).
  const loadingDocKey = trip.loadingRecords?.[0]?.deliveryNoteKey || null;
  const podKey = trip.offloadingRecords?.[0]?.podKey || null;
  const documents = [
    loadingDocKey && { kind: 'LOADING', label: 'Loading document', key: loadingDocKey, url: urlForKey(loadingDocKey) },
    podKey && { kind: 'POD', label: 'Proof of delivery (POD)', key: podKey, url: urlForKey(podKey) },
  ].filter(Boolean);
  res.json({ success: true, data: { ...trip, documents, preTripInspection, crossBorder: crossesBorder(trip, crossRoutes.has(trip.routeId)) } });
});

export const allocateShipment = asyncHandler(async (req, res) => {
  const companyId = await resolveWriteCompanyId(req.user, {
    bodyCompanyId: req.body.companyId,
    actingCompanyId: req.actingCompanyId,
    required: true,
  });
  await guardCompany(req, companyId);
  await assertCoordinatorTruck(req.user, req.body.vehicleId, 'Pick one of your own trucks for this shipment');
  const canOverride = await hasFleetPermission(req.user, 'fleet.cargo.rate.override', companyId);
  const trip = await allocateCargoTrip({ ...req.body, companyId }, req.user, { canOverrideRate: canOverride });

  if (req.body.vehicleId && req.body.driverId && req.body.driverOverrideReason) {
    const vehicle = await prisma.vehicle.findUnique({ where: { id: req.body.vehicleId }, select: { assignedDriverId: true } });
    if (vehicle?.assignedDriverId && vehicle.assignedDriverId !== req.body.driverId) {
      await auditCargoFieldChange({
        tripId: trip.id,
        companyId,
        fieldName: 'driverId',
        oldValue: vehicle.assignedDriverId,
        newValue: req.body.driverId,
        reason: req.body.driverOverrideReason,
        actorId: req.user.id,
      });
    }
  }

  await logActivity({
    userId: req.user.id,
    action: 'CARGO_ALLOCATE',
    entity: 'Trip',
    entityId: trip.id,
    metadata: { shipmentNumber: trip.shipmentNumber, rateOverride: !!trip.rateOverrideReason },
    ipAddress: req.ip,
  });
  await syncCargoRoutes({ companyId }, req.user.id).catch(() => null);
  // A booked truck allocated a shipment: its booking becomes Allocated and points at it.
  await linkBookingToTrip(trip).catch(() => null);
  res.status(201).json({ success: true, data: trip });
});

export const patchShipment = asyncHandler(async (req, res) => {
  const trip = await loadCargoShipment(req, req.params.id);
  const closed = trip.status === 'CLOSED';
  const canEditClosed = await hasFleetPermission(req.user, 'fleet.cargo.edit.closed', trip.companyId);
  const canAllocate = await hasFleetPermission(req.user, 'fleet.cargo.allocate', trip.companyId);
  if (closed) {
    if (!canEditClosed) throw ApiError.forbidden('Closed shipments can only be edited by authorized managers');
    if (!req.body.reason) throw ApiError.badRequest('A reason is required when editing a closed shipment');
  } else if (!canAllocate) {
    throw ApiError.forbidden('Open shipments can only be edited by users who can allocate cargo');
  }

  const allowed = ['projectNumber', 'subContractor', 'comment', 'referenceNumber'];
  const data = {};
  for (const key of allowed) {
    if (key in req.body) {
      data[key] = key === 'subContractor' ? normalizeMasterText(req.body[key]) : req.body[key];
    }
  }

  // The shipment number, typed to match the company's other system.
  if ('shipmentNumber' in req.body) {
    const typed = cleanShipmentNumber(req.body.shipmentNumber);
    if (!typed) throw ApiError.badRequest('Type the shipment number');
    if (typed !== trip.shipmentNumber) {
      await assertShipmentNumberFree(trip.companyId, typed, trip.id);
      data.shipmentNumber = typed;
    }
  }

  if ('driverId' in req.body && req.body.driverId && req.body.driverId !== trip.driverId) {
    if (!req.body.reason) throw ApiError.badRequest('A reason is required when changing the driver');
    await reassignCargoDriver(trip.id, req.body.driverId, req.user, { reason: req.body.reason });
  }

  if (!Object.keys(data).length && !('driverId' in req.body) && !('shipmentNumber' in req.body)) {
    throw ApiError.badRequest('No editable fields provided');
  }

  if (closed && Object.keys(data).length) {
    for (const [field, newValue] of Object.entries(data)) {
      const oldValue = trip[field];
      if (String(oldValue ?? '') !== String(newValue ?? '')) {
        await auditCargoFieldChange({
          tripId: trip.id,
          companyId: trip.companyId,
          fieldName: field,
          oldValue,
          newValue,
          reason: req.body.reason,
          actorId: req.user.id,
        });
      }
    }
  }

  const updated = Object.keys(data).length
    ? await prisma.trip.update({
      where: { id: trip.id },
      data: { ...data, updatedById: req.user.id },
      include: shipmentInclude,
    })
    : await prisma.trip.findFirst({ where: { id: trip.id }, include: shipmentInclude });
  if (data.shipmentNumber) await prisma.truckBooking.updateMany({ where: { tripId: trip.id }, data: { tripNumber: data.shipmentNumber } }).catch(() => null);

  await logActivity({ userId: req.user.id, action: 'CARGO_UPDATE', entity: 'Trip', entityId: trip.id, metadata: { ...data, driverId: req.body.driverId }, ipAddress: req.ip });
  res.json({ success: true, data: await enrichCargoShipment(updated) });
});

export const loadShipment = asyncHandler(async (req, res) => {
  const trip = await loadCargoShipment(req, req.params.id);
  const canOverrideRate = await hasFleetPermission(req.user, 'fleet.cargo.rate.override', trip?.companyId);
  const rec = await recordCargoLoading(req.params.id, req.body, req.user, { canOverrideRate });
  // Plan the shipment's money on the loaded tonnes and tell Finance, fuel and the driver.
  await onTripLoaded(req.params.id, req.user);
  await logActivity({ userId: req.user.id, action: 'CARGO_LOAD', entity: 'LoadingRecord', entityId: rec.id, ipAddress: req.ip });
  res.status(201).json({ success: true, data: rec });
});

export const startTransit = asyncHandler(async (req, res) => {
  await loadCargoShipment(req, req.params.id);
  const trip = await startCargoTransit(req.params.id, req.user, req.body);
  await logActivity({ userId: req.user.id, action: 'CARGO_TRANSIT', entity: 'Trip', entityId: trip.id, ipAddress: req.ip });
  res.json({ success: true, data: trip });
});

export const markArrived = asyncHandler(async (req, res) => {
  await loadCargoShipment(req, req.params.id);
  const trip = await markCargoArrived(req.params.id, req.user, req.body);
  await logActivity({ userId: req.user.id, action: 'CARGO_ARRIVED', entity: 'Trip', entityId: trip.id, ipAddress: req.ip });
  res.json({ success: true, data: trip });
});

export const offloadShipment = asyncHandler(async (req, res) => {
  const trip = await loadCargoShipment(req, req.params.id);
  const canOverrideRate = await hasFleetPermission(req.user, 'fleet.cargo.rate.override', trip?.companyId);
  const rec = await recordCargoOffload(req.params.id, req.body, req.user, { canOverrideRate });
  await logActivity({ userId: req.user.id, action: 'CARGO_OFFLOAD', entity: 'OffloadingRecord', entityId: rec.id, ipAddress: req.ip });
  notifyReadyToBill(req.params.id); // Finance hears the truck can be billed (never blocks the reply)
  res.status(201).json({ success: true, data: rec });
});

export const saveDetention = asyncHandler(async (req, res) => {
  await loadCargoShipment(req, req.params.id);
  const row = await upsertCargoDetention(req.params.id, req.body, req.user);
  res.json({ success: true, data: row });
});

/** PATCH /cargo/shipments/:id/route-details — the TC completes a booked truck's shipment. */
export const completeRouteDetails = asyncHandler(async (req, res) => {
  const trip = await loadCargoShipment(req, req.params.id);
  if (trip.vehicleId) await assertCoordinatorTruck(req.user, trip.vehicleId, 'Only the TC of this truck (or TM / OM) can complete its route');
  const updated = await completeCargoRouteDetails(trip.id, req.body || {}, req.user);
  await logActivity({ userId: req.user.id, action: 'CARGO_ROUTE_DETAILS', entity: 'Trip', entityId: trip.id, metadata: { shipmentNumber: trip.shipmentNumber }, ipAddress: req.ip });
  await syncCargoRoutes({ companyId: trip.companyId }, req.user.id).catch(() => null);
  res.json({ success: true, data: updated });
});

export const closeShipment = asyncHandler(async (req, res) => {
  await loadCargoShipment(req, req.params.id);
  const trip = await closeCargoTrip(req.params.id, req.user, req.body);
  await logActivity({ userId: req.user.id, action: 'CARGO_CLOSE', entity: 'Trip', entityId: trip.id, ipAddress: req.ip });
  // The truck is free: a booking waiting for it opens its shipment now.
  // Its booking is done; then a booking waiting for this truck can start.
  await finishEndedBookings({ tripId: trip.id }).catch(() => 0);
  if (trip.vehicleId) await startWaitingBookings({ vehicleId: trip.vehicleId }).catch(() => 0);
  res.json({ success: true, data: trip });
});

export const cancelShipment = asyncHandler(async (req, res) => {
  await loadCargoShipment(req, req.params.id);
  const trip = await cancelCargoTrip(req.params.id, req.user, req.body);
  await logActivity({ userId: req.user.id, action: 'CARGO_CANCEL', entity: 'Trip', entityId: trip.id, metadata: { reason: req.body.reason }, ipAddress: req.ip });
  await notifyTripCancelled(trip.id, req.user, req.body.reason);
  // A booked shipment cancelled: its booking is cancelled with it.
  await prisma.truckBooking.updateMany({ where: { tripId: trip.id, status: 'ALLOCATED' }, data: { status: 'CANCELLED', cancelReason: `Shipment ${trip.shipmentNumber || trip.number} cancelled${req.body.reason ? `: ${req.body.reason}` : ''}` } }).catch(() => null);
  // The truck is free: a booking waiting for it opens its shipment now.
  if (trip.vehicleId) await startWaitingBookings({ vehicleId: trip.vehicleId }).catch(() => 0);
  res.json({ success: true, data: trip });
});

export const uploadPod = asyncHandler(async (req, res) => {
  await loadCargoShipment(req, req.params.id);
  const result = await uploadCargoPod(req.params.id, req.body, req.user);
  await logActivity({ userId: req.user.id, action: 'CARGO_POD', entity: 'Trip', entityId: req.params.id, metadata: result, ipAddress: req.ip });
  res.json({ success: true, data: result });
});

export const assignmentOptions = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const companyFilter = scope.companyId ? scope : {};

  const ownTrucks = await coordinatorTruckIds(req.user);
  const vehicles = await prisma.vehicle.findMany({
    where: { ...companyFilter, deletedAt: null, isActive: true, ...(ownTrucks ? { id: { in: ownTrucks } } : {}) },
    select: { id: true, registrationNumber: true, status: true, companyId: true, assignedDriverId: true, make: true, model: true },
    orderBy: { registrationNumber: 'asc' },
  });
  const vehicleIds = vehicles.map((v) => v.id);

  const [trailers, hookAssignments, activeTrips] = await Promise.all([
    prisma.trailer.findMany({
      where: { ...companyFilter, deletedAt: null, isActive: true },
      select: { id: true, registrationNumber: true, status: true, companyId: true, assignedVehicleId: true },
      orderBy: { registrationNumber: 'asc' },
    }),
    vehicleIds.length
      ? prisma.vehicleTrailerAssignment.findMany({
        where: { vehicleId: { in: vehicleIds }, unassignedAt: null },
        orderBy: { assignedAt: 'desc' },
        select: { vehicleId: true, trailerId: true },
      })
      : [],
    prisma.trip.findMany({
      where: {
        ...companyFilter,
        tripKind: CARGO_KIND,
        status: { in: CARGO_ACTIVE_STATUSES },
        deletedAt: null,
      },
      select: {
        id: true, shipmentNumber: true, number: true, status: true,
        vehicleId: true, trailerId: true, driverId: true,
      },
    }),
  ]);

  const linkedDriverIds = [...new Set(
    vehicles.flatMap((v) => [v.assignedDriverId].filter(Boolean)),
  )];
  const drivers = await prisma.driverProfile.findMany({
    where: {
      ...companyFilter,
      deletedAt: null,
      OR: [
        { isActive: true },
        ...(vehicleIds.length ? [{ assignedVehicleId: { in: vehicleIds } }] : []),
        ...(linkedDriverIds.length ? [{ id: { in: linkedDriverIds } }] : []),
      ],
    },
    select: {
      id: true, operationalName: true, externalName: true, opStatus: true, licenceExpiry: true,
      licenceNumber: true, licenceClass: true, operationalPhone: true, externalPhone: true,
      assignedVehicleId: true, companyId: true, employeeId: true, isActive: true,
    },
    // Every driver: a cap here cut real drivers off the list (a company has
    // 570+), so a truck with a driver looked driverless and the form went blank.
    orderBy: [{ operationalName: 'asc' }, { externalName: 'asc' }],
  });

  // Trucks booked for a client: the allocate form shows it and fills in that client.
  const bookings = vehicleIds.length ? await prisma.truckBooking.findMany({ where: { vehicleId: { in: vehicleIds }, status: { in: ['BOOKED', 'CONFIRMED'] } }, select: { vehicleId: true, number: true, clientId: true, clientName: true, eta: true, status: true } }).catch(() => []) : [];
  const bookingByVehicle = new Map(bookings.map((b) => [b.vehicleId, b]));
  const busyVehicle = new Map(activeTrips.filter((t) => t.vehicleId).map((t) => [t.vehicleId, t]));
  const busyTrailer = new Map(activeTrips.filter((t) => t.trailerId).map((t) => [t.trailerId, t]));
  const busyDriver = new Map(activeTrips.filter((t) => t.driverId).map((t) => [t.driverId, t]));

  const mapBusy = (trip) => ({
    shipmentNumber: trip.shipmentNumber || trip.number,
    status: trip.status,
  });

  const trailerByVehicle = new Map(
    trailers.filter((t) => t.assignedVehicleId).map((t) => [t.assignedVehicleId, t]),
  );
  const trailerById = new Map(trailers.map((t) => [t.id, t]));
  const driverByVehicle = new Map(
    drivers.filter((d) => d.assignedVehicleId).map((d) => [d.assignedVehicleId, d]),
  );
  const latestTrailerByVehicle = new Map();
  for (const a of hookAssignments) {
    if (!latestTrailerByVehicle.has(a.vehicleId)) latestTrailerByVehicle.set(a.vehicleId, a.trailerId);
  }

  res.json({
    success: true,
    data: {
      trucks: vehicles.map((v) => {
        const hookedTrailerId = latestTrailerByVehicle.get(v.id) || trailerByVehicle.get(v.id)?.id || null;
        const hookedTrailer = (hookedTrailerId && trailerById.get(hookedTrailerId))
          || trailerByVehicle.get(v.id)
          || null;
        const hookedDriver = (v.assignedDriverId && drivers.find((d) => d.id === v.assignedDriverId))
          || driverByVehicle.get(v.id)
          || null;
        const assignedDriverId = hookedDriver?.id ?? v.assignedDriverId ?? null;
        return {
          ...v,
          assignedTrailerId: hookedTrailer?.id ?? null,
          assignedTrailerRegistration: hookedTrailer?.registrationNumber ?? null,
          assignedDriverId,
          assignedDriverName: hookedDriver
            ? (hookedDriver.operationalName || hookedDriver.externalName || null)
            : null,
          available: !busyVehicle.has(v.id) && !['UNDER_MAINTENANCE', 'BREAKDOWN', 'ACCIDENT', 'SUSPENDED', 'OUT_OF_SERVICE', 'RETIRED'].includes(v.status),
          blockingShipment: busyVehicle.has(v.id) ? mapBusy(busyVehicle.get(v.id)) : null,
          booking: bookingByVehicle.get(v.id) || null,
        };
      }),
      trailers: trailers.map((t) => ({
        ...t,
        available: !busyTrailer.has(t.id) && !['UNDER_MAINTENANCE', 'OUT_OF_SERVICE', 'RETIRED'].includes(t.status),
        blockingShipment: busyTrailer.has(t.id) ? mapBusy(busyTrailer.get(t.id)) : null,
      })),
      drivers: drivers.map((d) => {
        const licenceExpired = d.licenceExpiry && new Date(d.licenceExpiry) < new Date();
        const ineligible = ['SUSPENDED', 'TERMINATED', 'INACTIVE', 'ON_LEAVE', 'MEDICAL_RESTRICTION', 'LICENCE_EXPIRED'].includes(d.opStatus);
        return {
          ...d,
          displayName: d.operationalName || d.externalName || 'Driver',
          phone: d.operationalPhone || d.externalPhone || null,
          licenceExpired,
          available: !busyDriver.has(d.id) && !ineligible,
          ineligible,
          blockingShipment: busyDriver.has(d.id) ? mapBusy(busyDriver.get(d.id)) : null,
        };
      }),
    },
  });
});

export const getSettings = asyncHandler(async (req, res) => {
  const companyId = await resolveWriteCompanyId(req.user, {
    bodyCompanyId: req.query.companyId,
    actingCompanyId: req.actingCompanyId,
    required: true,
  });
  await guardCompany(req, companyId);
  const settings = await getFleetCargoSettings(companyId);
  res.json({ success: true, data: settings });
});

export const updateSettings = asyncHandler(async (req, res) => {
  const companyId = await resolveWriteCompanyId(req.user, {
    bodyCompanyId: req.body.companyId || req.query.companyId,
    actingCompanyId: req.actingCompanyId,
    required: true,
  });
  await guardCompany(req, companyId);
  await ensureFleetCargoSettings(companyId, req.user.id);
  const updated = await prisma.fleetCargoSettings.update({
    where: { companyId },
    data: { ...req.body, updatedById: req.user.id },
  });
  res.json({ success: true, data: updated });
});

/**
 * GET /cargo/shipments/:id/activity — what happened to the truck during this
 * shipment: its fines, expenses and fuel (recorded against the shipment, or
 * against the truck between allocation and close), and the status changes.
 * Totals per currency.
 */
export const shipmentActivity = asyncHandler(async (req, res) => {
  const trip = await loadCargoShipment(req, req.params.id);
  const from = trip.allocationDate || trip.createdAt;
  const to = trip.closedAt || new Date();
  const during = (field) => ({ [field]: { gte: from, lte: to } });
  const onThis = (extra) => (trip.vehicleId ? { OR: [{ tripId: trip.id }, { tripId: null, vehicleId: trip.vehicleId, ...extra }] } : { tripId: trip.id });
  const [fines, expenses, fuel, history] = await Promise.all([
    prisma.fine.findMany({ where: { companyId: trip.companyId, ...onThis(during('createdAt')) }, orderBy: { createdAt: 'desc' }, take: 100 }).catch(() => []),
    prisma.tripExpense.findMany({ where: { companyId: trip.companyId, ...onThis(during('createdAt')) }, orderBy: { createdAt: 'desc' }, take: 100 }).catch(() => []),
    prisma.fuelTransaction.findMany({ where: { companyId: trip.companyId, ...onThis(during('filledAt')) }, orderBy: { filledAt: 'desc' }, take: 100 }).catch(() => []),
    prisma.tripStatusHistory.findMany({ where: { tripId: trip.id }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, fromStatus: true, toStatus: true, reason: true, createdAt: true, changedById: true } }).catch(() => []),
  ]);
  const userIds = [...new Set(history.map((h) => h.changedById).filter(Boolean))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true } }).catch(() => []) : [];
  const nameOf = new Map(users.map((u) => [u.id, [u.firstName, u.lastName].filter(Boolean).join(' ')]));
  const n = (v) => (v == null ? 0 : Number(v));
  const items = [
    ...fines.map((f) => ({ id: `fine:${f.id}`, kind: 'FINE', at: f.fineDate || f.createdAt, title: `Fine · ${String(f.category || 'Fine').replace(/_/g, ' ').toLowerCase()}`, detail: [f.location, f.reference, f.description].filter(Boolean).join(' · '), amount: n(f.amount), currency: f.currency, status: f.status })),
    ...expenses.map((e) => ({ id: `expense:${e.id}`, kind: 'EXPENSE', at: e.createdAt, title: `Expense · ${String(e.category || 'Other').replace(/_/g, ' ').toLowerCase()}`, detail: e.description || '', amount: n(e.amount), currency: e.currency, status: e.status })),
    ...fuel.map((t) => ({ id: `fuel:${t.id}`, kind: 'FUEL', at: t.filledAt || t.createdAt, title: `Fuel · ${n(t.litres).toLocaleString('en-US')} L`, detail: [t.stationName, t.pricePerLitre != null ? `${n(t.pricePerLitre).toLocaleString('en-US')} / L` : null].filter(Boolean).join(' · '), amount: n(t.totalAmount), currency: t.currency, status: null })),
    ...history.map((h) => ({ id: `status:${h.id}`, kind: 'STATUS', at: h.createdAt, title: h.fromStatus && h.fromStatus !== h.toStatus ? `${String(h.fromStatus).replace(/_/g, ' ').toLowerCase()} → ${String(h.toStatus).replace(/_/g, ' ').toLowerCase()}` : String(h.toStatus || '').replace(/_/g, ' ').toLowerCase(), detail: [h.reason, nameOf.get(h.changedById) && `by ${nameOf.get(h.changedById)}`].filter(Boolean).join(' · '), amount: null, currency: null, status: null })),
  ].sort((a, b) => new Date(b.at) - new Date(a.at));
  const totals = {};
  for (const it of items) {
    if (it.amount == null || !['FINE', 'EXPENSE', 'FUEL'].includes(it.kind)) continue;
    const key = `${it.kind}:${it.currency || 'TZS'}`;
    totals[key] = (totals[key] || 0) + it.amount;
  }
  res.json({
    success: true,
    data: {
      items,
      counts: { fines: fines.length, expenses: expenses.length, fuel: fuel.length },
      totals: Object.entries(totals).map(([k, amount]) => { const [kind, currency] = k.split(':'); return { kind, currency, amount: Math.round(amount * 100) / 100 }; }),
      litres: Math.round(fuel.reduce((x, t) => x + n(t.litres), 0) * 100) / 100,
      window: { from, to: trip.closedAt || null },
    },
  });
});
