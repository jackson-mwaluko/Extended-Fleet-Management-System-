import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { fleetScopeWhere, canAccessFleetCompany } from '../../utils/fleetAccess.js';
import { ingestPing } from '../../services/fleet/geofence.service.js';
import { notify } from '../../services/notification.service.js';

async function guard(req, companyId) {
  if (!companyId) throw ApiError.badRequest('companyId is required');
  if (!(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('No fleet access to this company');
}

export const listGeofences = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const rows = await prisma.geofence.findMany({ where: scope, orderBy: { createdAt: 'desc' } });
  res.json({ success: true, data: rows });
});

export const createGeofence = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  await guard(req, companyId);
  const b = req.body;
  if (b.type === 'POLYGON' && (!Array.isArray(b.polygon) || b.polygon.length < 3)) throw ApiError.badRequest('A polygon geofence needs at least 3 points');
  if ((b.type || 'CIRCLE') === 'CIRCLE' && (b.centerLat == null || b.centerLng == null || !b.radiusM)) throw ApiError.badRequest('A circle geofence needs centre + radius');
  const row = await prisma.geofence.create({ data: {
    companyId, name: b.name, type: b.type || 'CIRCLE', centerLat: b.centerLat ?? null, centerLng: b.centerLng ?? null, radiusM: b.radiusM ?? null,
    polygon: b.polygon ?? null, alertOnEnter: !!b.alertOnEnter, alertOnExit: b.alertOnExit !== false, createdById: req.user.id,
  } });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'Geofence', entityId: row.id, ipAddress: req.ip });
  res.status(201).json({ success: true, data: row });
});

export const updateGeofence = asyncHandler(async (req, res) => {
  const row = await prisma.geofence.findUnique({ where: { id: req.params.id } });
  if (!row) throw ApiError.notFound('Geofence not found');
  await guard(req, row.companyId);
  const b = req.body; const data = {};
  for (const k of ['name', 'radiusM', 'centerLat', 'centerLng', 'polygon', 'alertOnEnter', 'alertOnExit', 'isActive']) if (k in b) data[k] = b[k];
  const updated = await prisma.geofence.update({ where: { id: row.id }, data });
  res.json({ success: true, data: updated });
});

export const listEvents = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const where = { ...scope }; if (req.query.tripId) where.tripId = req.query.tripId; if (req.query.vehicleId) where.vehicleId = req.query.vehicleId;
  const rows = await prisma.geofenceEvent.findMany({ where, orderBy: { occurredAt: 'desc' }, take: 200 });
  res.json({ success: true, data: rows });
});

// Ingest a location ping (from the driver app or a telematics webhook adapter).
// Persists the ping, evaluates active geofences, records ENTER/EXIT events, and
// notifies fleet monitors on alerting fences.
export const ingest = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  await guard(req, companyId);
  const { vehicleId, tripId, driverId, lat, lng } = req.body;
  if (lat == null || lng == null) throw ApiError.badRequest('lat and lng are required');
  const { events } = await ingestPing({ companyId, vehicleId, tripId, driverId, lat: Number(lat), lng: Number(lng) }, req.user);
  // Best-effort notify the reporter; monitor fan-out is handled by dashboards/polling.
  for (const ev of events) {
    await notify({ userId: req.user.id, type: 'FLEET', title: `Geofence ${ev.type}`, message: `Vehicle crossed a geofence boundary (${ev.type}).`, link: '/fleet/tracking' }).catch(() => {});
  }
  res.status(201).json({ success: true, data: { events } });
});
