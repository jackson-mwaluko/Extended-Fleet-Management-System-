/*
 * GET  /fleet/trips/:id/plan    the trip's plan and how it is going
 * PUT  /fleet/trips/:id/plan    change it (a coordinator: only on their own trucks)
 * GET  /fleet/trips/:id/report  the full trip report, ?format=pdf|docx|xlsx
 * GET  /fleet/trips/:id/sub-routes   changes of offloading point after departure
 * POST /fleet/trips/:id/sub-routes   record one (TC on own trucks, TM/OM); updates the trip at once
 */
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { canAccessFleetCompany } from '../../utils/fleetAccess.js';
import { assertCoordinatorTruck } from '../../services/fleet/coordinatorTrucks.js';
import { resolveDriverProfileId } from '../../services/fleet/dailyUpdate.service.js';
import { loadTripPlan, saveTripPlan, tripReportData } from '../../services/fleet/tripPlan.service.js';
import { listSubRoutes, recordSubRoute } from '../../services/fleet/subRoute.service.js';
import { sendBrandedReport } from './reportController.js';
import { outboundMileage, tripBudget } from '../../services/fleet/tripStart.service.js';
import { loadBrand, fetchLogo } from '../../utils/companyBrand.js';

async function tripFor(req, { write = false } = {}) {
  const trip = await prisma.trip.findFirst({ where: { id: req.params.id, deletedAt: null } });
  if (!trip) throw ApiError.notFound('Trip not found');
  // A driver reads the plan of their own trip (route, stages, stops, refuel points); they never change it.
  if (String(req.user?.role || '').toUpperCase() === 'DRIVER') {
    if (write) throw ApiError.forbidden('Trip plans are kept by coordinators and managers');
    const driverId = await resolveDriverProfileId(req.user.id);
    const profile = driverId ? await prisma.driverProfile.findUnique({ where: { id: driverId }, select: { assignedVehicleId: true } }) : null;
    const own = driverId && (trip.driverId === driverId || (profile?.assignedVehicleId && trip.vehicleId === profile.assignedVehicleId));
    if (!own) throw ApiError.forbidden('This is not your trip');
    return trip;
  }
  if (!(await canAccessFleetCompany(req.user, trip.companyId))) throw ApiError.forbidden('No Fleet access to this company');
  await assertCoordinatorTruck(req.user, trip.vehicleId, 'This trip is not on one of your trucks');
  return trip;
}

/**
 * What the trip is planned to cost (and, for Operations, earn), and whether the
 * driver's outbound mileage is released. A driver sees the costs on the road,
 * not the revenue or profit.
 */
async function budgetFor(trip, user) {
  const [b, m] = await Promise.all([tripBudget(trip.id).catch(() => null), outboundMileage(trip.id).catch(() => null)]);
  if (!b) return null;
  const { trip: _t, ...figures } = b;
  const mileage = m ? { amount: m.leg?.amount ?? 0, state: m.leg?.state || null, needed: m.needed, released: m.released } : null;
  figures.loadedTonnes = _t.loadedTonnes == null ? null : Number(_t.loadedTonnes);
  if (String(user?.role || '').toUpperCase() === 'DRIVER') {
    const { revenue, revenueSource, profit, marginPct, ...costs } = figures;
    return { ...costs, mileage };
  }
  return { ...figures, mileage };
}

export const getTripPlan = asyncHandler(async (req, res) => {
  const trip = await tripFor(req);
  const [plan, budget] = await Promise.all([loadTripPlan(trip), budgetFor(trip, req.user)]);
  res.json({ success: true, data: { ...plan, budget } });
});

export const updateTripPlan = asyncHandler(async (req, res) => {
  const trip = await tripFor(req, { write: true });
  await saveTripPlan(trip, req.body, req.user.id);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'TripPlan', entityId: trip.id, metadata: { parts: Object.keys(req.body || {}) }, ipAddress: req.ip }).catch(() => {});
  const fresh = await prisma.trip.findUnique({ where: { id: trip.id } });
  const [plan, budget] = await Promise.all([loadTripPlan(fresh), budgetFor(fresh, req.user)]);
  res.json({ success: true, data: { ...plan, budget } });
});

export const getSubRoutes = asyncHandler(async (req, res) => {
  const trip = await tripFor(req);
  res.json({ success: true, data: await listSubRoutes(trip.id) });
});

export const postSubRoute = asyncHandler(async (req, res) => {
  const trip = await tripFor(req, { write: true });
  const row = await recordSubRoute(trip, req.body, req.user);
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'TripSubRoute', entityId: row.id, metadata: { tripId: trip.id, from: row.fromPoint, to: row.toPoint, extraKm: Number(row.extraKm ?? 0), chargeMode: row.chargeMode }, ipAddress: req.ip }).catch(() => {});
  const fresh = await prisma.trip.findUnique({ where: { id: trip.id } });
  res.status(201).json({ success: true, data: { subRoute: row, plan: await loadTripPlan(fresh) } });
});

export const tripReport = asyncHandler(async (req, res) => {
  const trip = await tripFor(req);
  // The letterhead of the trip's own company.
  const brand = await loadBrand(trip.companyId);
  const ctx = { companyId: trip.companyId, ...brand, logo: await fetchLogo(brand.company?.logoUrl), preparedBy: [req.user?.firstName, req.user?.lastName].filter(Boolean).join(' ') || req.user?.username || 'System user' };
  return sendBrandedReport(req, res, tripReportData(await loadTripPlan(trip)), ctx);
});
