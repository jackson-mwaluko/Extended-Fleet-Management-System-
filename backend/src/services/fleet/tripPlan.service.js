/*
 * The Trip Plan: one trip's own plan, and how the trip is doing against it.
 *
 *   distance            Trip.standardDistanceKm
 *   overstay / warning  Trip.planOverstayDays / planWarningDays, else the route's
 *   days per stage      TripStageTarget, else the route's RouteStageTarget
 *   refuel stops        TripFuelPoint, else the route's refuel points
 *   rest points, nights TripStop, else the route's rest stops
 *   planned charges     TripPlannedCharge (a budget: weighbridges, tolls, facilitation…)
 *
 * Until someone saves the plan, it shows what the route says ("from route").
 * Actuals come from what the trip already records: stage dates, fuel issued,
 * expenses and fines. Nothing here changes how a trip runs; it plans and compares.
 */
import { z } from 'zod';
import prisma from '../../config/prisma.js';
import { chargeCode } from './chargeExclusion.js';
import { PLANNING_STATUSES } from './routeChargeCoverage.service.js';
import ApiError from '../../utils/ApiError.js';
import { buildTripTimeline, TRIP_STAGES } from './tripStages.service.js';
import { computeTripOverstay } from './overstay.service.js';
import { listSubRoutes } from './subRoute.service.js';

const num = (v) => (v == null || v === '' ? null : Number(v));
const sum = (rows, key) => Math.round(rows.reduce((t, r) => t + (Number(r[key]) || 0), 0) * 100) / 100;

/** The route's stage days with this trip's own laid over them. */
export function mergeTargets(routeRows = [], tripRows = []) {
  const byStage = new Map((routeRows || []).map((r) => [String(r.stage), r]));
  for (const r of tripRows || []) byStage.set(String(r.stage), r);
  return [...byStage.values()];
}

/** One trip's own stage days ([] when none, or before the table exists). */
export async function ownStageTargets(tripId) {
  if (!tripId || !prisma.tripStageTarget?.findMany) return [];
  return prisma.tripStageTarget.findMany({ where: { tripId } }).catch(() => []);
}

/** Each trip's own stage days, for many trips at once (tripId → rows). */
export async function tripTargetsByTrip(tripIds = []) {
  const map = new Map();
  if (!tripIds.length || !prisma.tripStageTarget?.findMany) return map;
  const rows = await prisma.tripStageTarget.findMany({ where: { tripId: { in: tripIds } } }).catch(() => []);
  for (const r of rows) {
    if (!map.has(r.tripId)) map.set(r.tripId, []);
    map.get(r.tripId).push(r);
  }
  return map;
}

/** Everything about one trip's plan and its actuals. `trip` is the Trip row. */
export async function loadTripPlan(trip) {
  const route = trip.routeId ? await prisma.route.findUnique({ where: { id: trip.routeId } }).catch(() => null) : null;
  const [routeTargets, tripTargets, stops, charges, fuelPoints, routeFuel, expenses, fines, fuelIssued, vehicle, driver, trailer] = await Promise.all([
    route ? prisma.routeStageTarget.findMany({ where: { routeId: route.id } }) : [],
    prisma.tripStageTarget.findMany({ where: { tripId: trip.id } }),
    prisma.tripStop.findMany({ where: { tripId: trip.id }, orderBy: { sequence: 'asc' } }),
    prisma.tripPlannedCharge.findMany({ where: { tripId: trip.id }, orderBy: { createdAt: 'asc' } }),
    prisma.tripFuelPoint.findMany({ where: { tripId: trip.id }, orderBy: { sequence: 'asc' } }).catch(() => []),
    route ? prisma.routeRefuelPoint.findMany({ where: { routeId: route.id, isActive: true }, orderBy: { sequence: 'asc' } }) : [],
    prisma.tripExpense.findMany({ where: { tripId: trip.id }, orderBy: { createdAt: 'asc' } }),
    prisma.fine.findMany({ where: { tripId: trip.id }, orderBy: { createdAt: 'asc' } }),
    prisma.fuelTransaction.aggregate({ where: { tripId: trip.id }, _sum: { litres: true, totalAmount: true } }).catch(() => null),
    trip.vehicleId ? prisma.vehicle.findUnique({ where: { id: trip.vehicleId }, select: { id: true, registrationNumber: true, kmPerLitre: true } }) : null,
    trip.driverId ? prisma.driverProfile.findUnique({ where: { id: trip.driverId }, select: { id: true, operationalName: true, externalName: true } }) : null,
    trip.trailerId ? prisma.trailer.findUnique({ where: { id: trip.trailerId }, select: { registrationNumber: true } }).catch(() => null) : null,
  ]);

  const subRoutes = await listSubRoutes(trip.id);
  const exclusions = await prisma.tripControlException.findMany({
    where: { tripId: trip.id, gate: 'EXPENSE_PLAN', status: { in: ['PENDING', 'APPROVED'] } },
    select: { id: true, status: true, reason: true, code: true },
  });
  const merged = mergeTargets(routeTargets, tripTargets);
  const timeline = buildTripTimeline(trip, route, merged);
  const plannedOverstay = trip.planOverstayDays ?? route?.overstayDays ?? null;
  const overstay = computeTripOverstay(trip, route);
  const ownTarget = new Map(tripTargets.map((t) => [String(t.stage), t]));
  const routeTarget = new Map(routeTargets.map((t) => [String(t.stage), t]));
  const crossBorder = Boolean(route?.isCrossBorder) || Boolean(trip.borderArrivalAt);

  const stages = TRIP_STAGES.filter((s) => !s.crossBorderOnly || crossBorder).map((s) => {
    const own = ownTarget.get(s.key);
    const fromRoute = routeTarget.get(s.key);
    const leg = (timeline.stages || []).find((x) => x.key === s.key) || null;
    return {
      stage: s.key, label: s.label, description: s.description,
      targetDays: num(own?.targetDays ?? fromRoute?.targetDays),
      source: own ? 'TRIP' : fromRoute ? 'ROUTE' : null,
      actualDays: leg?.actualDays ?? leg?.elapsedDays ?? null,
      status: leg?.status || 'NOT_STARTED',
      startedAt: leg?.startedAt || null, endedAt: leg?.endedAt || null,
    };
  });

  const routeStops = Array.isArray(route?.restStops) ? route.restStops : [];
  const planStops = stops.length
    ? stops.map((s) => ({ ...s, source: 'TRIP' }))
    : routeStops.map((s, i) => ({ sequence: i + 1, kind: s.type === 'OVERNIGHT' ? 'OVERNIGHT' : 'REST', locationName: s.locationName, country: s.country || null, nights: s.type === 'OVERNIGHT' ? 1 : 0, notes: s.notes || null, source: 'ROUTE' }));
  const planFuel = fuelPoints.length
    ? fuelPoints.map((f) => ({ ...f, expectedLitres: num(f.expectedLitres), source: 'TRIP' }))
    : routeFuel.map((f) => ({ sequence: f.sequence, locationName: f.locationName, region: f.region, country: f.country, stationName: f.stationName, expectedLitres: num(f.expectedLitres), notes: f.notes, source: 'ROUTE' }));

  // Planned charges against what was actually spent, by kind.
  const plannedByCat = new Map();
  for (const c of charges) plannedByCat.set(c.category, (plannedByCat.get(c.category) || 0) + Number(c.plannedAmount));
  const spentByCat = new Map();
  for (const e of expenses) if (e.status !== 'REJECTED') spentByCat.set(e.category, (spentByCat.get(e.category) || 0) + Number(e.amount));
  const chargeCompare = [...new Set([...plannedByCat.keys(), ...spentByCat.keys()])].map((category) => ({
    category, planned: Math.round((plannedByCat.get(category) || 0) * 100) / 100, spent: Math.round((spentByCat.get(category) || 0) * 100) / 100,
  }));

  return {
    trip: {
      id: trip.id, number: trip.number, shipmentNumber: trip.shipmentNumber || null, status: trip.status,
      origin: trip.origin || trip.loadingPoint || null, destination: trip.destination || trip.offloadingPoint || null,
      truck: vehicle?.registrationNumber || null, trailer: trailer?.registrationNumber || null, driver: driver ? driver.operationalName || driver.externalName || null : null,
      currency: trip.currency || route?.currency || 'TZS',
      expectedRevenue: num(trip.expectedRevenue),
      expectedArrival: trip.expectedArrival || null,
      kmPerLitre: num(vehicle?.kmPerLitre),
      // As sold, before any sub route.
      originalDestination: subRoutes[0]?.fromPoint ?? null,
      originalDistanceKm: subRoutes[0]?.previousDistanceKm ?? null,
      originalRevenue: subRoutes[0]?.previousRevenue ?? null,
    },
    subRoutes,
    route: route ? { id: route.id, name: route.name, distanceKm: num(route.distanceKm), overstayDays: route.overstayDays, warningDays: route.warningDays, isCrossBorder: !!route.isCrossBorder } : null,
    plan: {
      saved: Boolean(trip.planUpdatedAt),
      updatedAt: trip.planUpdatedAt || null,
      distanceKm: num(trip.standardDistanceKm ?? route?.distanceKm),
      fuelAllocationLitres: num(trip.fuelAllocationLitres),
      overstayDays: plannedOverstay,
      warningDays: trip.planWarningDays ?? route?.warningDays ?? null,
      overstaySource: trip.planOverstayDays != null ? 'TRIP' : route?.overstayDays != null ? 'ROUTE' : null,
      notes: trip.planNotes || '',
      stages,
      stops: planStops,
      fuelPoints: planFuel,
      exclusions, canExcludeCharges: PLANNING_STATUSES.includes(trip.status),
      charges: charges.map((c) => ({
        ...c, plannedAmount: num(c.plannedAmount),
        exclusionPending: !!c.templateId && exclusions.some((e) => e.status === 'PENDING' && e.code === chargeCode(trip, c)),
      })),
    },
    actual: {
      overstay,
      fuelIssuedLitres: num(fuelIssued?._sum?.litres) || 0,
      fuelCost: num(fuelIssued?._sum?.totalAmount) || 0,
      expenses: expenses.map((e) => ({ id: e.id, category: e.category, description: e.description, amount: num(e.amount), currency: e.currency, status: e.status, createdAt: e.createdAt })),
      fines: fines.map((f) => ({ id: f.id, category: f.category, location: f.location, amount: num(f.amount), currency: f.currency, status: f.status, fineDate: f.fineDate })),
    },
    totals: {
      plannedFuelLitres: Math.round(planFuel.reduce((t, f) => t + (Number(f.expectedLitres) || 0), 0) * 100) / 100,
      plannedCharges: sum(charges, 'plannedAmount'),
      spent: Math.round(expenses.filter((e) => e.status !== 'REJECTED').reduce((t, e) => t + Number(e.amount || 0), 0) * 100) / 100,
      fines: sum(fines, 'amount'),
      plannedNights: planStops.reduce((t, s) => t + (Number(s.nights) || 0), 0),
      chargeCompare,
    },
  };
}

const STOP_KINDS = ['REST', 'OVERNIGHT', 'WEIGHBRIDGE', 'BORDER', 'CHECKPOINT', 'OTHER'];
const CHARGE_KINDS = ['TOLL', 'BORDER_FEE', 'PARKING', 'WEIGHBRIDGE', 'FACILITATION', 'ROAD_PERMIT', 'CUSTOMS', 'ACCOMMODATION', 'MEALS', 'LOADING', 'OFFLOADING', 'OTHER'];
const opt = (schema) => z.preprocess((v) => (v === '' || v == null ? null : v), schema.nullable());

export const tripPlanSchema = z.object({
  distanceKm: opt(z.coerce.number().min(0).max(100000)).optional(),
  overstayDays: opt(z.coerce.number().int().min(0).max(365)).optional(),
  warningDays: opt(z.coerce.number().int().min(0).max(365)).optional(),
  notes: z.string().max(4000).optional(),
  stages: z.array(z.object({
    stage: z.enum(TRIP_STAGES.map((s) => s.key)),
    targetDays: opt(z.coerce.number().min(0).max(365)),
  })).max(20).optional(),
  stops: z.array(z.object({
    kind: z.enum(STOP_KINDS).default('REST'),
    locationName: z.string().trim().min(1).max(200),
    region: opt(z.string().trim().max(120)).optional(),
    country: opt(z.string().trim().max(120)).optional(),
    nights: z.coerce.number().int().min(0).max(60).default(0),
    notes: opt(z.string().trim().max(1000)).optional(),
  })).max(100).optional(),
  fuelPoints: z.array(z.object({
    locationName: z.string().trim().min(1).max(200),
    stationName: opt(z.string().trim().max(200)).optional(),
    region: opt(z.string().trim().max(120)).optional(),
    country: opt(z.string().trim().max(120)).optional(),
    expectedLitres: opt(z.coerce.number().min(0).max(100000)).optional(),
    notes: opt(z.string().trim().max(1000)).optional(),
  })).max(60).optional(),
  charges: z.array(z.object({
    category: z.enum(CHARGE_KINDS),
    description: opt(z.string().trim().max(300)).optional(),
    location: opt(z.string().trim().max(200)).optional(),
    plannedAmount: z.coerce.number().min(0).max(1e12),
    currency: z.string().trim().max(8).default('TZS'),
  })).max(100).optional(),
});

/** Save a trip's plan. Each list sent replaces that list; lists not sent are left alone. */
export async function saveTripPlan(trip, body, userId) {
  const parsed = tripPlanSchema.safeParse(body || {});
  if (!parsed.success) throw ApiError.badRequest(parsed.error.issues[0]?.message || 'The trip plan is not valid');
  const p = parsed.data;
  const companyId = trip.companyId;
  const base = { companyId, tripId: trip.id };

  await prisma.$transaction(async (tx) => {
    // Lock the trip first: two saves of one plan run one after the other, so
    // a list is never the delete of one save mixed with the rows of another.
    await tx.$executeRaw`SELECT id FROM "Trip" WHERE id = ${trip.id} FOR UPDATE`;
    await tx.trip.update({
      where: { id: trip.id },
      data: {
        ...('distanceKm' in p ? { standardDistanceKm: p.distanceKm } : {}),
        ...('overstayDays' in p ? { planOverstayDays: p.overstayDays } : {}),
        ...('warningDays' in p ? { planWarningDays: p.warningDays } : {}),
        ...('notes' in p ? { planNotes: p.notes || null } : {}),
        planUpdatedAt: new Date(), planUpdatedById: userId,
      },
    });
    if (p.stages) {
      await tx.tripStageTarget.deleteMany({ where: { tripId: trip.id } });
      const rows = p.stages.filter((s) => s.targetDays != null);
      if (rows.length) await tx.tripStageTarget.createMany({ data: rows.map((s) => ({ ...base, stage: s.stage, targetDays: s.targetDays, updatedById: userId })) });
    }
    if (p.stops) {
      await tx.tripStop.deleteMany({ where: { tripId: trip.id } });
      if (p.stops.length) await tx.tripStop.createMany({ data: p.stops.map((s, i) => ({ ...base, sequence: i + 1, kind: s.kind, locationName: s.locationName, region: s.region || null, country: s.country || null, nights: s.nights, notes: s.notes || null, createdById: userId })) });
    }
    if (p.fuelPoints) {
      await tx.tripFuelPoint.deleteMany({ where: { tripId: trip.id } });
      if (p.fuelPoints.length) await tx.tripFuelPoint.createMany({ data: p.fuelPoints.map((f, i) => ({ ...base, sequence: i + 1, locationName: f.locationName, stationName: f.stationName || null, region: f.region || null, country: f.country || null, expectedLitres: f.expectedLitres ?? null, notes: f.notes || null, createdById: userId })) });
    }
    if (p.charges) {
      await tx.tripPlannedCharge.deleteMany({ where: { tripId: trip.id, source: 'MANUAL' } });
      if (p.charges.length) await tx.tripPlannedCharge.createMany({ data: p.charges.map((c) => ({ ...base, category: c.category, description: c.description || null, location: c.location || null, plannedAmount: c.plannedAmount, currency: c.currency || 'TZS', createdById: userId })) });
    }
  });
}

const pretty = (v) => String(v || '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const day = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const money = (v, cur) => `${cur} ${Number(v || 0).toLocaleString('en-GB', { maximumFractionDigits: 2 })}`;

/** The full trip report: plan against actual, as sections for the branded PDF / Word / Excel. */
export function tripReportData(data) {
  const { trip, route, plan, actual, totals } = data;
  const subRoutes = data.subRoutes || [];
  const cur = trip.currency;
  return {
    title: `Trip Report — ${trip.shipmentNumber || trip.number}`,
    reportPeriod: `${trip.origin || '—'} → ${trip.destination || '—'} · ${pretty(trip.status)}`,
    summary: {
      Truck: trip.truck || '—',
      Driver: trip.driver || '—',
      Route: route?.name || 'Custom route',
      'Distance (km)': plan.distanceKm ?? '—',
      'Overstay allowed (days)': plan.overstayDays ?? '—',
      'Overstay status': pretty(actual.overstay?.status || 'NOT_CONFIGURED'),
      'Fuel planned / issued (L)': `${totals.plannedFuelLitres} / ${actual.fuelIssuedLitres}`,
      'Charges planned / spent': `${money(totals.plannedCharges, cur)} / ${money(totals.spent, cur)}`,
      Fines: money(totals.fines, cur),
      'Planned nights on the road': totals.plannedNights,
      ...(subRoutes.length ? {
        'Original offloading point': trip.originalDestination || '—',
        'Sub routes': subRoutes.length,
        'Distance as sold → now (km)': `${trip.originalDistanceKm ?? '—'} → ${plan.distanceKm ?? '—'}`,
        'Revenue as sold → now': `${money(trip.originalRevenue, cur)} → ${money(trip.expectedRevenue, cur)}`,
      } : {}),
    },
    sections: [
      ...(subRoutes.length ? [{
        title: 'Sub routes (offloading point changed after departure)',
        columns: [{ header: '#', key: 'sequence', width: 5 }, { header: 'When', key: 'when', width: 13 }, { header: 'From → to', key: 'change', width: 30 }, { header: 'Truck was at', key: 'at', width: 18 }, { header: 'Km before → after', key: 'km', width: 16 }, { header: 'Extra km', key: 'extra', width: 10 }, { header: 'Charge', key: 'charge', width: 22 }, { header: 'Extra fuel (L)', key: 'fuel', width: 12 }, { header: 'Extra days', key: 'days', width: 10 }, { header: 'Client ref / asked by', key: 'ref', width: 22 }],
        rows: subRoutes.map((s) => ({
          sequence: s.sequence, when: day(s.changedAt), change: `${s.fromPoint || '—'} → ${s.toPoint}`, at: s.truckLocation || '—',
          km: `${s.previousDistanceKm ?? '—'} → ${s.newDistanceKm ?? '—'}`, extra: s.extraKm ?? '—',
          charge: s.chargeMode === 'NONE' ? `No charge${s.reason ? ` (${s.reason})` : ''}` : s.chargeMode === 'RERATE' ? `Re-rated to ${money(s.newRevenue, s.currency)}` : `${money(s.chargeAmount, s.currency)}${s.chargeMode === 'EXTRA_KM' && s.ratePerKm != null ? ` (${s.ratePerKm}/km)` : ''}`,
          fuel: s.extraFuelLitres ?? '—', days: s.extraDays ?? '—', ref: [s.clientReference, s.requestedBy].filter(Boolean).join(' · ') || '—',
        })),
      }] : []),
      {
        title: 'Days per stage: plan against actual',
        columns: [{ header: 'Stage', key: 'label', width: 22 }, { header: 'What it covers', key: 'description', width: 34 }, { header: 'Planned days', key: 'planned', width: 12 }, { header: 'Actual days', key: 'actual', width: 12 }, { header: 'Started', key: 'started', width: 14 }, { header: 'Finished', key: 'ended', width: 14 }, { header: 'Status', key: 'status', width: 14 }],
        rows: plan.stages.map((s) => ({ label: s.label, description: s.description, planned: s.targetDays ?? '—', actual: s.actualDays == null ? '—' : Math.round(s.actualDays * 10) / 10, started: day(s.startedAt), ended: day(s.endedAt), status: pretty(s.status) })),
      },
      {
        title: 'Refuel stops',
        columns: [{ header: '#', key: 'sequence', width: 6 }, { header: 'Place', key: 'locationName', width: 26 }, { header: 'Station', key: 'stationName', width: 22 }, { header: 'Country', key: 'country', width: 14 }, { header: 'Planned litres', key: 'litres', width: 14 }],
        rows: plan.fuelPoints.map((f, i) => ({ sequence: i + 1, locationName: f.locationName, stationName: f.stationName || '—', country: f.country || '—', litres: f.expectedLitres ?? '—' })),
      },
      {
        title: 'Rest points, overnights and stops',
        columns: [{ header: '#', key: 'sequence', width: 6 }, { header: 'Kind', key: 'kind', width: 14 }, { header: 'Place', key: 'locationName', width: 28 }, { header: 'Country', key: 'country', width: 14 }, { header: 'Nights', key: 'nights', width: 8 }, { header: 'Notes', key: 'notes', width: 30 }],
        rows: plan.stops.map((s, i) => ({ sequence: i + 1, kind: pretty(s.kind), locationName: s.locationName, country: s.country || '—', nights: s.nights || 0, notes: s.notes || '—' })),
      },
      {
        title: 'Planned charges (weighbridges, tolls, facilitation…)',
        columns: [{ header: 'Kind', key: 'category', width: 16 }, { header: 'Where', key: 'location', width: 22 }, { header: 'Details', key: 'description', width: 28 }, { header: 'Planned', key: 'amount', width: 16 }],
        rows: plan.charges.map((c) => ({ category: pretty(c.category), location: c.location || '—', description: c.description || '—', amount: money(c.plannedAmount, c.currency) })),
      },
      {
        title: 'Charges: planned against spent',
        columns: [{ header: 'Kind', key: 'category', width: 18 }, { header: 'Planned', key: 'planned', width: 16 }, { header: 'Spent', key: 'spent', width: 16 }, { header: 'Difference', key: 'diff', width: 16 }],
        rows: totals.chargeCompare.map((c) => ({ category: pretty(c.category), planned: money(c.planned, cur), spent: money(c.spent, cur), diff: money(c.planned - c.spent, cur) })),
      },
      {
        title: 'Expenses recorded',
        columns: [{ header: 'Date', key: 'date', width: 14 }, { header: 'Kind', key: 'category', width: 16 }, { header: 'Details', key: 'description', width: 30 }, { header: 'Amount', key: 'amount', width: 16 }, { header: 'Status', key: 'status', width: 14 }],
        rows: actual.expenses.map((e) => ({ date: day(e.createdAt), category: pretty(e.category), description: e.description || '—', amount: money(e.amount, e.currency), status: pretty(e.status) })),
      },
      {
        title: 'Fines',
        columns: [{ header: 'Date', key: 'date', width: 14 }, { header: 'Kind', key: 'category', width: 18 }, { header: 'Where', key: 'location', width: 24 }, { header: 'Amount', key: 'amount', width: 16 }, { header: 'Status', key: 'status', width: 14 }],
        rows: actual.fines.map((f) => ({ date: day(f.fineDate), category: pretty(f.category), location: f.location || '—', amount: money(f.amount, f.currency), status: pretty(f.status) })),
      },
    ],
  };
}
