import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessFleetCompany, seesWholeRegister } from '../../utils/fleetAccess.js';
import { canCoordinatorViewVehicle } from '../../services/fleet/responsibility.service.js';
import { driverCargoMetrics } from '../../services/fleet/driverCargoMetrics.js';

const n = (v) => v == null ? null : Number(v);
const label = (v) => String(v || '').replaceAll('_', ' ');
const money = (v, currency) => v == null ? null : `${currency || 'TZS'} ${Number(v).toLocaleString('en', { maximumFractionDigits: 2 })}`;
const tonnes = (v) => v == null ? null : `${Number(v)} t`;
const fields = (values) => Object.entries(values).filter(([, value]) => value != null && value !== '').map(([label, value]) => ({ label, value }));

export function historyRange(query) {
  const range = {};
  for (const key of ['from', 'to']) {
    if (!query[key]) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(query[key])) throw ApiError.badRequest('Use YYYY-MM-DD dates');
    const date = new Date(`${query[key]}T00:00:00.000Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== query[key]) throw ApiError.badRequest('Invalid history date');
    if (key === 'from') range.gte = date;
    else range.lt = new Date(date.getTime() + 86400000);
  }
  if (range.gte && range.lt && range.gte >= range.lt) throw ApiError.badRequest('Start date must not be after end date');
  return range;
}

export function mergeHistoryPages(groups, page, limit) {
  return groups.flat().sort((a, b) => new Date(b.at) - new Date(a.at) || a.id.localeCompare(b.id)).slice((page - 1) * limit, page * limit);
}

const VEHICLE_SELECT = {
  id: true, companyId: true, registrationNumber: true, make: true, model: true, year: true,
  status: true, currentOdometer: true, primaryPhotoUrl: true, deletedAt: true,
};

export const getTruckHistory = asyncHandler(async (req, res) => {
  const vehicle = await prisma.vehicle.findUnique({ where: { id: req.params.id }, select: VEHICLE_SELECT });
  if (!vehicle || vehicle.deletedAt) throw ApiError.notFound('Truck not found');
  if (req.user.role === 'DRIVER') throw ApiError.forbidden('Use your driver trip history for your own trips');
  if (!(await canAccessFleetCompany(req.user, vehicle.companyId)) || (req.actingCompanyId && req.actingCompanyId !== 'ALL' && req.actingCompanyId !== vehicle.companyId)) throw ApiError.forbidden('No access to this company');
  if (req.user.role === 'TRANSPORT_COORDINATOR' && !(await seesWholeRegister(req.user, vehicle.companyId))) {
    const employee = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null, isActive: true }, select: { id: true } });
    if (!employee || !(await canCoordinatorViewVehicle({ companyId: vehicle.companyId, vehicleId: vehicle.id, coordinatorId: employee.id }))) throw ApiError.forbidden('This truck is outside your Fleet responsibility');
  }
  res.json({ success: true, data: await buildTruckHistory(vehicle, req.query) });
});

// GET /fleet/me/truck-history — the driver's own truck, only from the day this
// driver was assigned to it: their trips, plus the truck's maintenance, fuel,
// fines and expenses since then. Never revenue, never earlier drivers' records.
export const getMyTruckHistory = asyncHandler(async (req, res) => {
  const employee = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null }, select: { id: true } });
  const driver = employee ? await prisma.driverProfile.findFirst({ where: { employeeId: employee.id, deletedAt: null, isActive: true }, select: { id: true, assignedVehicleId: true } }) : null;
  if (!driver) throw ApiError.notFound('Your driver profile is not linked to this login');
  if (!driver.assignedVehicleId) throw ApiError.notFound('You are not assigned to a truck yet');
  const vehicle = await prisma.vehicle.findUnique({ where: { id: driver.assignedVehicleId }, select: VEHICLE_SELECT });
  if (!vehicle || vehicle.deletedAt) throw ApiError.notFound('Truck not found');
  const assignment = await prisma.vehicleDriverAssignment.findFirst({
    where: { vehicleId: vehicle.id, driverId: driver.id, unassignedAt: null }, orderBy: { assignedAt: 'desc' }, select: { assignedAt: true },
  });
  const firstTrip = assignment ? null : await prisma.trip.findFirst({ where: { vehicleId: vehicle.id, driverId: driver.id, deletedAt: null }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
  // No assignment record and no trip yet: show nothing older than today.
  const since = assignment?.assignedAt || firstTrip?.createdAt || new Date(new Date().toISOString().slice(0, 10));
  res.json({ success: true, data: await buildTruckHistory(vehicle, req.query, { driverId: driver.id, since }) });
});

/**
 * Truck history records, counts and money totals. With `driverView`, records
 * start at the driver's assignment, trip records are the driver's own and
 * revenue is left out completely.
 */
async function buildTruckHistory(vehicle, query, driverView = null) {
  const range = historyRange(query);
  if (driverView?.since && (!range.gte || range.gte < driverView.since)) range.gte = new Date(driverView.since);
  const page = Number(query.page || 1), limit = 25;
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) throw ApiError.badRequest('Invalid page');
  const base = { companyId: vehicle.companyId, vehicleId: vehicle.id };
  const tripWhere = { ...base, deletedAt: null, ...(driverView ? { driverId: driverView.driverId } : {}) };
  const tripRefs = await prisma.trip.findMany({ where: tripWhere, select: { id: true, number: true } });
  const tripIds = tripRefs.map((t) => t.id);
  // Dispatch invoices take precedence over a trip's revenue snapshot so the
  // same journey is never counted twice in the revenue total.
  const billedTrips = tripIds.length ? await prisma.tripBilling.findMany({ where: { companyId: vehicle.companyId, tripId: { in: tripIds } }, select: { tripId: true } }) : [];
  const byTrip = { companyId: vehicle.companyId, OR: [{ vehicleId: vehicle.id }, { vehicleId: null, tripId: { in: tripIds } }] };
  const sources = [
    { key: 'trips', model: 'trip', where: tripWhere, include: { loadingRecords: { orderBy: { createdAt: 'desc' }, take: 1 }, offloadingRecords: { orderBy: { createdAt: 'desc' }, take: 1 } } },
    { key: 'loading', model: 'loadingRecord', where: { companyId: vehicle.companyId, trip: { is: tripWhere } }, include: { trip: { select: { number: true, loadedTonnes: true } } } },
    { key: 'offloading', model: 'offloadingRecord', where: { companyId: vehicle.companyId, trip: { is: tripWhere } }, include: { trip: { select: { number: true, loadedTonnes: true, offloadedTonnes: true } } } },
    { key: 'maintenance', model: 'workshopJob', where: base, amount: 'totalCost', include: { parts: true, history: { orderBy: { createdAt: 'asc' } } } },
    { key: 'drivers', model: 'vehicleDriverAssignment', where: { ...base, ...(driverView ? { driverId: driverView.driverId } : {}) }, date: 'assignedAt' },
    { key: 'updates', model: 'tripDailyUpdate', where: { companyId: vehicle.companyId, tripId: { in: tripIds } }, date: 'updateDate' },
    { key: 'fines', model: 'fine', where: byTrip, amount: 'amount' },
    { key: 'expenses', model: 'tripExpense', where: byTrip, amount: 'amount' },
    { key: 'revenue', model: 'trip', where: { ...tripWhere, id: { notIn: billedTrips.map((r) => r.tripId) }, actualRevenue: { not: null } }, amount: 'actualRevenue' },
    { key: 'revenue', model: 'tripBilling', where: { companyId: vehicle.companyId, tripId: { in: tripIds } }, amount: 'revenue' },
    { key: 'odometer', model: 'vehicleOdometerEntry', where: base },
    { key: 'fuel', model: 'fuelTransaction', where: byTrip, date: 'filledAt', amount: 'totalAmount' },
  ].filter((source) => !driverView || source.key !== 'revenue')
    .map((source) => ({ ...source, date: source.date || 'createdAt', where: { ...source.where, ...(Object.keys(range).length ? { [source.date || 'createdAt']: range } : {}) } }));
  const category = query.category || 'all';
  if (category !== 'all' && !sources.some((s) => s.key === category)) throw ApiError.badRequest('Unknown history category');
  const results = await Promise.all(sources.map(async (source) => {
    const selected = category === 'all' || category === source.key;
    const [count, rows, totals] = await Promise.all([
      prisma[source.model].count({ where: source.where }),
      selected ? prisma[source.model].findMany({ where: source.where, ...(source.include ? { include: source.include } : {}),
        orderBy: [{ [source.date]: 'desc' }, { id: 'asc' }], take: ['all', 'revenue'].includes(category) ? page * limit : limit,
        ...(['all', 'revenue'].includes(category) ? {} : { skip: (page - 1) * limit }) }) : [],
      source.amount ? prisma[source.model].groupBy({ by: ['currency'], where: source.where, _sum: { [source.amount]: true } }) : [],
    ]);
    return { source, count, rows, totals: totals.map((r) => ({ currency: r.currency, amount: n(r._sum[source.amount]) })) };
  }));
  const driverIds = [...new Set(results.flatMap(({ rows }) => rows.map((r) => r.driverId).filter(Boolean)))];
  const drivers = driverIds.length ? await prisma.driverProfile.findMany({ where: { id: { in: driverIds }, companyId: vehicle.companyId }, select: { id: true, operationalName: true, externalName: true, employeeId: true } }) : [];
  const employees = drivers.length ? await prisma.employee.findMany({ where: { id: { in: drivers.map((d) => d.employeeId).filter(Boolean) }, companyId: vehicle.companyId }, select: { id: true, employeeNo: true, firstName: true, middleName: true, lastName: true } }) : [];
  const driverName = (id) => {
    const d = drivers.find((row) => row.id === id); const e = employees.find((row) => row.id === d?.employeeId);
    return d ? `${d.operationalName || (e && [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' ')) || d.externalName || 'Driver'}${e?.employeeNo ? ` · ${e.employeeNo}` : ''}` : id ? 'Driver record unavailable' : null;
  };
  const starts = tripIds.length ? await prisma.tripDailyUpdate.groupBy({ by: ['tripId'], where: { companyId: vehicle.companyId, tripId: { in: tripIds }, status: 'LOADING' }, _min: { createdAt: true } }) : [];
  const groups = results.map(({ source, rows }) => rows.map((r) => {
    const ref = r.number || r.trip?.number || tripRefs.find((t) => t.id === r.tripId)?.number;
    const record = { id: `${source.key}:${source.model}:${r.id}`, category: source.key, at: r[source.date], title: '', status: label(r.status || r.approvalStatus),
      amount: source.amount ? n(r[source.amount]) : null, currency: r.currency || null, trip: ref || null, details: [] };
    const common = { Driver: driverName(r.driverId), Trip: ref };
    switch (source.key) {
      case 'trips': {
        const metrics = driverCargoMetrics(r, r.loadingRecords[0], r.offloadingRecords[0], starts.find((x) => x.tripId === r.id)?._min.createdAt);
        record.title = `${r.origin || r.loadingPoint || 'Origin not recorded'} → ${r.destination || r.offloadingPoint || 'Destination not recorded'}`;
        record.details = fields({ ...common, 'Trip number': r.number, 'Trip type': label(r.tripKind), Cargo: r.cargoDescription, Loaded: tonnes(metrics.loadedTonnes), Offloaded: tonnes(metrics.offloadedTonnes), Difference: tonnes(metrics.varianceTonnage), 'TAT (hours)': metrics.tatHours, 'TAT basis': metrics.tatStartSource === 'LOADING' ? 'Loading click' : metrics.tatStartAt ? 'Loaded time (fallback)' : null, 'TAT running': metrics.tatRunning ? 'Yes' : null, Departure: r.actualDeparture, Arrival: r.actualArrival, 'Loading time': r.loadingRecords[0]?.loadedAt, 'Offloading completed': metrics.tatEndAt, ...(driverView ? {} : { 'Expected revenue': money(r.expectedRevenue, r.currency), 'Recorded revenue': money(r.actualRevenue, r.currency) }) }); break;
      }
      case 'loading': record.title = 'Loading recorded'; record.details = fields({ ...common, Loaded: tonnes(r.actualTonnage ?? r.trip.loadedTonnes), 'Loaded at': r.loadedAt, Location: r.location, 'Cargo condition': r.cargoCondition, 'Odometer (km)': n(r.odometer), Notes: r.driverComment || r.remarks }); break;
      case 'offloading': {
        const metrics = driverCargoMetrics(r.trip, null, r);
        record.title = 'Offloading recorded'; record.details = fields({ ...common, Offloaded: tonnes(metrics.offloadedTonnes), Difference: tonnes(metrics.varianceTonnage), 'Variance (%)': metrics.variancePercent, Arrival: r.arrivedAt, 'Offload start': r.offloadStart, 'Offload end': r.offloadedDate || r.offloadEnd, 'POD status': r.podKey ? 'Uploaded' : 'Not uploaded', 'Odometer (km)': n(r.finalOdometer), Notes: r.driverComment || r.remarks }); break;
      }
      case 'maintenance': record.title = `${r.jobNumber} · ${r.description || 'Workshop job'}`; record.details = fields({ Diagnosis: r.diagnosis, 'Labour cost': money(r.labourCost, r.currency), 'Parts cost': money(r.partsCost, r.currency), 'Parts used': (r.parts || []).map((p) => `${p.name} × ${p.quantity} · ${money(p.totalCost, r.currency)}`).join('\n'), 'Status history': (r.history || []).map((h) => `${new Date(h.createdAt).toISOString()} · ${label(h.toStatus)}${h.reason ? ` · ${h.reason}` : ''}`).join('\n'), 'Total recorded cost': money(r.totalCost, r.currency), 'Downtime (hours)': n(r.downtimeHours), Released: r.releasedAt, 'Approval status': label(r.approvalStatus), 'Cost responsibility': r.costResponsibility }); break;
      case 'drivers': record.title = driverName(r.driverId) || 'Driver assignment'; record.status = r.unassignedAt ? 'ENDED' : 'ACTIVE'; record.details = fields({ ...common, Assigned: r.assignedAt, Unassigned: r.unassignedAt, Reason: r.reason }); break;
      case 'updates': record.title = label(r.status); record.details = fields({ ...common, Location: r.currentLocation, 'Truck condition': r.truckCondition, 'Cargo condition': r.cargoCondition, 'Odometer (km)': n(r.odometer), 'Delay reason': r.delayReason, Notes: r.remarks || r.checkNotes, 'Entered by role': r.enteredByRole, 'On behalf of driver': r.onBehalfOfDriver ? 'Yes' : 'No' }); break;
      case 'fines': record.title = label(r.category); record.details = fields({ ...common, Description: r.description, Authority: r.authority, Location: r.location, 'Fine date': r.fineDate, 'Control number': r.controlNumber, 'Responsible party': label(r.responsibleParty), 'Approval status': label(r.approvalStatus), 'Driver explanation': r.driverExplanation }); break;
      case 'expenses': record.title = label(r.category); record.details = fields({ ...common, Description: r.description, 'Receipt status': r.receiptKey ? 'Attached' : 'Not attached', 'Approval status': label(r.status) }); break;
      case 'revenue': record.title = `Recorded trip revenue · ${ref || 'Trip'}`; record.details = fields({ ...common, Invoice: r.invoiceNumber, Notes: r.notes, 'Expected revenue': money(r.expectedRevenue, r.currency), 'Recorded revenue': money(r.actualRevenue ?? r.revenue, r.currency), Basis: 'Trip revenue; not a confirmation of customer payment' }); break;
      case 'odometer': record.title = `${Number(r.odometer).toLocaleString()} km`; record.details = fields({ ...common, Source: label(r.source), Note: r.note, 'Photo evidence': r.photoKey ? 'Attached' : 'Not attached' }); break;
      case 'fuel': record.title = `${Number(r.litres)} L · ${r.stationName || 'Fuel issued'}`; record.details = fields({ ...common, 'Price per litre': money(r.pricePerLitre, r.currency), 'Odometer (km)': n(r.odometer), 'Load state': label(r.loadState), Voucher: r.voucherNumber }); break;
    }
    return record;
  }));
  const counts = {};
  const finances = {};
  for (const { source, count, totals } of results) {
    counts[source.key] = (counts[source.key] || 0) + count;
    if (source.amount) {
      finances[source.key] ||= [];
      for (const row of totals) {
        const existing = finances[source.key].find((r) => r.currency === row.currency);
        if (existing) existing.amount += row.amount;
        else finances[source.key].push({ ...row });
      }
    }
  }
  const total = category === 'all' ? Object.values(counts).reduce((sum, value) => sum + value, 0) : counts[category];
  return { vehicle, counts, total, page, limit,
    records: category === 'all' || category === 'revenue' ? mergeHistoryPages(groups, page, limit) : groups.flat(), finances,
    ...(driverView ? { driverView: { since: driverView.since, revenueHidden: true } } : {}),
  };
}
