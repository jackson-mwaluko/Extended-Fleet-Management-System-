import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { fleetScopeWhere, canAccessFleetCompany } from '../../utils/fleetAccess.js';
import { fleetAnalytics } from '../../services/fleet/analytics.service.js';
import { tripProfitability } from '../../services/fleet/profitability.service.js';
import { displayCurrencyFor } from '../../utils/displayCurrency.js';
import { maintenanceRisk } from '../../services/fleet/maintenance.service.js';

export const analyticsDashboard = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const data = await fleetAnalytics(scope);
  res.json({ success: true, data });
});

// Profitability for a single trip.
export const tripProfit = asyncHandler(async (req, res) => {
  const trip = await prisma.trip.findUnique({ where: { id: req.params.tripId }, select: { companyId: true } });
  if (!trip) throw ApiError.notFound('Trip not found');
  if (!(await canAccessFleetCompany(req.user, trip.companyId))) throw ApiError.forbidden('No fleet access');
  const data = await tripProfitability(req.params.tripId, { display: await displayCurrencyFor(req.user) });
  res.json({ success: true, data });
});

// Profitability across recent completed/delivered trips in scope.
export const profitabilitySummary = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const trips = await prisma.trip.findMany({ where: { ...scope, status: { in: ['DELIVERED', 'COMPLETED', 'RETURN_JOURNEY', 'OFFLOADED', 'CLOSED'] } }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true } });
  const rows = [];
  const display = await displayCurrencyFor(req.user);
  for (const t of trips) { const p = await tripProfitability(t.id, { display }); if (p) rows.push(p); }
  const totals = rows.reduce((a, r) => ({ revenue: a.revenue + Number(r.revenue), cost: a.cost + Number(r.costs.total), margin: a.margin + Number(r.margin) }), { revenue: 0, cost: 0, margin: 0 });
  totals.currency = display?.currency || rows[0]?.currency || 'TZS';
  res.json({ success: true, data: { trips: rows, totals } });
});

// Set/update trip billing (revenue) used by profitability.
export const setTripBilling = asyncHandler(async (req, res) => {
  const trip = await prisma.trip.findUnique({ where: { id: req.params.tripId }, select: { companyId: true } });
  if (!trip) throw ApiError.notFound('Trip not found');
  if (!(await canAccessFleetCompany(req.user, trip.companyId))) throw ApiError.forbidden('No fleet access');
  const b = req.body;
  const row = await prisma.tripBilling.upsert({
    where: { tripId: req.params.tripId },
    update: { revenue: b.revenue, currency: b.currency || 'TZS', clientRate: b.clientRate ?? null, invoiceNumber: b.invoiceNumber || null, notes: b.notes || null },
    create: { companyId: trip.companyId, tripId: req.params.tripId, revenue: b.revenue, currency: b.currency || 'TZS', clientRate: b.clientRate ?? null, invoiceNumber: b.invoiceNumber || null, notes: b.notes || null, createdById: req.user.id },
  });
  res.json({ success: true, data: row });
});

// Predictive-maintenance list across the fleet in scope.
export const maintenanceForecast = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const vehicles = await prisma.vehicle.findMany({ where: scope, select: { id: true, registrationNumber: true, currentOdometer: true, companyId: true } });
  const ids = vehicles.map((v) => v.id);
  const [schedules, issues] = await Promise.all([
    prisma.serviceSchedule.findMany({ where: { vehicleId: { in: ids } } }).catch(() => []),
    prisma.vehicleIssue.findMany({ where: { vehicleId: { in: ids }, status: { in: ['REPORTED', 'REVIEWED', 'CONVERTED_TO_JOB'] } }, select: { vehicleId: true, severity: true } }).catch(() => []),
  ]);
  const byVehicleSched = Object.fromEntries(schedules.map((s) => [s.vehicleId, s]));
  const issuesByVehicle = {};
  for (const i of issues) (issuesByVehicle[i.vehicleId] ||= []).push(i);

  const rows = vehicles.map((v) => ({ vehicleId: v.id, registrationNumber: v.registrationNumber, odometer: v.currentOdometer, ...maintenanceRisk({ vehicle: v, schedule: byVehicleSched[v.id], openIssues: issuesByVehicle[v.id] || [] }) }));
  rows.sort((a, b) => b.score - a.score);
  res.json({ success: true, data: rows });
});

export const upsertServiceSchedule = asyncHandler(async (req, res) => {
  const v = await prisma.vehicle.findUnique({ where: { id: req.params.vehicleId }, select: { companyId: true } });
  if (!v) throw ApiError.notFound('Vehicle not found');
  if (!(await canAccessFleetCompany(req.user, v.companyId))) throw ApiError.forbidden('No fleet access');
  const b = req.body;
  const row = await prisma.serviceSchedule.upsert({
    where: { vehicleId: req.params.vehicleId },
    update: { intervalKm: b.intervalKm ?? null, intervalDays: b.intervalDays ?? null, lastServiceKm: b.lastServiceKm ?? null, lastServiceDate: b.lastServiceDate ? new Date(b.lastServiceDate) : null },
    create: { companyId: v.companyId, vehicleId: req.params.vehicleId, intervalKm: b.intervalKm ?? null, intervalDays: b.intervalDays ?? null, lastServiceKm: b.lastServiceKm ?? null, lastServiceDate: b.lastServiceDate ? new Date(b.lastServiceDate) : null, createdById: req.user.id },
  });
  res.json({ success: true, data: row });
});
