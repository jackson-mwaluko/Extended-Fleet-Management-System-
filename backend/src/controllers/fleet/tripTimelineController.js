/*
 * Route stage configuration, per-trip timelines, and the TAT report.
 *
 * A route used to carry one overstay number for the whole journey, which
 * cannot say where a truck lost its days. These endpoints let TC / TM / OM
 * set an allowance per leg, show what a given trip actually did leg by leg,
 * and roll that up across trips so the fleet can see which leg — or which
 * route, driver or coordinator — is costing it time.
 *
 * All measurement happens in tripStages.service.js, which is pure. Nothing
 * here derives a status of its own, so the board, the alert and the report
 * can never disagree about whether a leg is late.
 */

import prisma from '../../config/prisma.js';
import { assertCoordinatorRoute } from '../../services/fleet/coordinatorTrucks.js';
import { mergeTargets, ownStageTargets, tripTargetsByTrip } from '../../services/fleet/tripPlan.service.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessFleetCompany, fleetScopeWhere, hasFleetPermission } from '../../utils/fleetAccess.js';
import { logActivity } from '../../utils/activity.js';
import { buildTripTimeline, TRIP_STAGES, TRIP_STAGE_KEYS, STAGE_LABELS, TRIP_MILESTONES, tripMilestoneDefs, withBorderFields, borderCrossingSlot, routeBorders } from '../../services/fleet/tripStages.service.js';
import { fleetManagerRecipients, tripPeople } from '../../services/reminder.service.js';
import { notify } from '../../services/notification.service.js';
import { startCargoTransit, markCargoArrived, recordCargoOffload } from '../../services/fleet/cargoMovement.service.js';
import { notifyReadyToBill } from '../../services/finance/billing.service.js';

/*
 * A cargo shipment whose date is recorded moves on with it, so the board and the
 * dates never disagree: "Journey started" on a loaded shipment puts it in transit,
 * "Arrived at offloading site" on one in transit marks it awaiting offload.
 * Loading and offloading carry tonnage and revenue, so those stay with their own
 * forms. Dispatch trips keep their own status flow (inspections, POD).
 */
const CARGO_STATUS_FOR = {
  DEPARTED: { from: ['LOADED'], move: (id, actor, at) => startCargoTransit(id, actor, { at, reason: 'Journey start recorded' }) },
  AT_OFFLOADING: { from: ['IN_TRANSIT', 'AT_BORDER', 'DELAYED'], move: (id, actor, at) => markCargoArrived(id, actor, { at, reason: 'Arrival at offloading site recorded' }) },
};

/*
 * A cargo shipment's dates and its status tell one story. A date can be
 * recorded once the shipment has reached that stage; Journey started and
 * Arrived may also be recorded from the stage just before (the date moves the
 * shipment on). Anything further ahead is refused with the step to take
 * first, so the timeline never says "journey started" while the shipment
 * still waits to load.
 */
const CARGO_RANK = { ALLOCATED: 0, LOADED: 1, IN_TRANSIT: 2, AT_BORDER: 2, DELAYED: 2, ARRIVED: 3, OFFLOADED: 4, CLOSED: 5 };
const groupOf = (key) => (String(key).startsWith('BORDER_') ? 'BORDER' : key);
// [lowest status it may be recorded from, status a recorded date means, the step to take first]
const CARGO_DATE_RULES = {
  LOADED: [1, 1, 'Record loading on the shipment first: it records the tonnes and moves it to Loaded.'],
  DEPARTED: [1, 2, 'The shipment is not loaded yet. Record loading first, then start the journey.'],
  BORDER: [2, 2, 'Start the journey first.'],
  AT_OFFLOADING: [2, 3, 'Start the journey first.'],
  // Recorded from Loaded on: the offloaded tonnes come with it and the shipment is offloaded.
  OFFLOADED: [1, 4, 'Record loading first: offloading compares against the loaded tonnes.'],
};
const isCargo = (trip) => trip?.tripKind === 'CARGO_MOVEMENT';

// Statuses a cargo shipment can be offloaded from (the offload records tonnes, revenue and variance).
const OFFLOADABLE = ['LOADED', 'IN_TRANSIT', 'AT_BORDER', 'DELAYED', 'ARRIVED'];
/** Recording this date offloads the shipment, so it needs the offloaded tonnes. */
export const needsOffloadTonnes = (trip, key) => isCargo(trip) && key === 'OFFLOADED' && OFFLOADABLE.includes(trip.status);

/** Why this date cannot be recorded yet for a cargo shipment (null when it can). */
export function cargoDateBlock(trip, key) {
  if (!isCargo(trip)) return null;
  if (trip.status === 'CANCELLED') return 'This shipment is cancelled.';
  const rank = CARGO_RANK[trip.status];
  const rule = CARGO_DATE_RULES[groupOf(key)];
  if (rank == null || !rule) return null;
  return rank < rule[0] ? rule[2] : null;
}

/**
 * Dates already recorded ahead of the shipment's status (recorded before the
 * check above existed, or moved back since). Each says how to put it right:
 * move the shipment on from that date when one step is missing, or clear it.
 */
export function cargoDateMismatches(trip, milestones) {
  if (!isCargo(trip)) return [];
  const rank = CARGO_RANK[trip.status];
  if (rank == null) return [];
  return milestones.filter((m) => m.at).flatMap((m) => {
    const rule = CARGO_DATE_RULES[groupOf(m.key)];
    if (!rule || rank >= rule[1]) return [];
    const follow = CARGO_STATUS_FOR[m.key];
    return [{ key: m.key, label: m.label, at: m.at, status: trip.status, fix: follow && follow.from.includes(trip.status) ? 'MOVE' : 'CLEAR' }];
  });
}
import { computeTripOverstay } from '../../services/fleet/overstay.service.js';

async function guard(req, companyId) {
  if (!companyId) throw ApiError.badRequest('Select a company first');
  if (!(await canAccessFleetCompany(req.user, companyId))) {
    throw ApiError.forbidden('You do not have fleet access to this company');
  }
}

/** Days must be a sane, positive number — an allowance of 400 days is a typo. */
const parseDays = (value, label) => {
  if (value === null || value === '' || value === undefined) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw ApiError.badRequest(`${label} must be a number of days (0 or more)`);
  if (n > 365) throw ApiError.badRequest(`${label} cannot exceed 365 days`);
  return Math.round(n * 100) / 100;
};

// ── Configuration ────────────────────────────────────────────────────────────

/** GET /fleet/routes/:id/stages — the legs, configured or not. */
export const getRouteStages = asyncHandler(async (req, res) => {
  const route = await prisma.route.findUnique({ where: { id: req.params.id } });
  if (!route) throw ApiError.notFound('Route not found');
  await guard(req, route.companyId);

  const targets = await prisma.routeStageTarget.findMany({ where: { routeId: route.id } });
  const byStage = new Map(targets.map((t) => [t.stage, t]));

  /*
   * Every leg is returned, configured or not, so the screen can show the whole
   * journey with blanks to fill rather than making someone guess which legs
   * exist. Border legs are marked rather than hidden: a route can be switched
   * to cross-border later.
   */
  const stages = TRIP_STAGES.map((definition) => {
    const target = byStage.get(definition.key);
    return {
      stage: definition.key,
      label: definition.label,
      description: definition.description,
      crossBorderOnly: Boolean(definition.crossBorderOnly),
      applies: !definition.crossBorderOnly || Boolean(route.isCrossBorder),
      targetDays: target ? Number(target.targetDays) : null,
      warnDays: target?.warnDays != null ? Number(target.warnDays) : null,
      notes: target?.notes || null,
    };
  });

  const configured = stages.filter((s) => s.targetDays != null);
  res.json({
    success: true,
    data: {
      routeId: route.id,
      routeName: route.name,
      isCrossBorder: route.isCrossBorder,
      overstayDays: route.overstayDays,
      stages,
      plannedTatDays: configured.length
        ? Math.round(configured.reduce((sum, s) => sum + s.targetDays, 0) * 100) / 100
        : null,
    },
  });
});

/**
 * PUT /fleet/routes/:id/stages — replace the configuration for a route.
 *
 * Sent whole rather than patched per leg: the screen edits the journey as one
 * thing, and a partial save that left a stale leg behind would quietly change
 * the planned TAT.
 */
export const setRouteStages = asyncHandler(async (req, res) => {
  const route = await prisma.route.findUnique({ where: { id: req.params.id } });
  if (!route) throw ApiError.notFound('Route not found');
  await guard(req, route.companyId);
  assertCoordinatorRoute(req.user, route);

  const incoming = Array.isArray(req.body?.stages) ? req.body.stages : null;
  if (!incoming) throw ApiError.badRequest('Provide stages: [{ stage, targetDays, warnDays? }]');

  const rows = [];
  const seen = new Set();
  for (const entry of incoming) {
    const stage = String(entry?.stage || '').toUpperCase();
    if (!TRIP_STAGE_KEYS.includes(stage)) throw ApiError.badRequest(`Unknown stage "${entry?.stage}"`);
    if (seen.has(stage)) throw ApiError.badRequest(`${STAGE_LABELS[stage]} is listed twice`);
    seen.add(stage);

    const targetDays = parseDays(entry.targetDays, `${STAGE_LABELS[stage]} allowance`);
    if (targetDays == null) continue; // a blank leg means "not measured", not zero
    const warnDays = parseDays(entry.warnDays, `${STAGE_LABELS[stage]} warning`);
    if (warnDays != null && warnDays > targetDays) {
      throw ApiError.badRequest(`${STAGE_LABELS[stage]}: the warning cannot come after the allowance runs out`);
    }
    rows.push({
      companyId: route.companyId,
      routeId: route.id,
      stage,
      targetDays,
      warnDays,
      notes: entry.notes ? String(entry.notes).slice(0, 500) : null,
      createdById: req.user.id,
      updatedById: req.user.id,
    });
  }

  await prisma.$transaction([
    prisma.routeStageTarget.deleteMany({ where: { routeId: route.id } }),
    ...(rows.length ? [prisma.routeStageTarget.createMany({ data: rows })] : []),
  ]);
  await logActivity({
    userId: req.user.id, action: 'UPDATE', entity: 'RouteStageTarget', entityId: route.id,
    metadata: { stages: rows.map((r) => ({ stage: r.stage, targetDays: r.targetDays })) }, ipAddress: req.ip,
  });

  const saved = await prisma.routeStageTarget.findMany({ where: { routeId: route.id } });
  res.json({
    success: true,
    data: {
      routeId: route.id,
      stages: saved.map((t) => ({ stage: t.stage, targetDays: Number(t.targetDays), warnDays: t.warnDays != null ? Number(t.warnDays) : null, notes: t.notes })),
      plannedTatDays: saved.length ? Math.round(saved.reduce((sum, t) => sum + Number(t.targetDays), 0) * 100) / 100 : null,
    },
  });
});

/** GET /fleet/stages — the catalogue, so a client never hardcodes the legs. */
export const listTripStages = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: TRIP_STAGES.map((s) => ({
      stage: s.key, label: s.label, description: s.description, crossBorderOnly: Boolean(s.crossBorderOnly),
    })),
  });
});

// ── One trip ─────────────────────────────────────────────────────────────────

/*
 * Refuelling and overstay sit on the same line as the legs because that is how
 * a delay is actually explained: a truck that lost two days before the border
 * and refuelled twice on that leg is a different story from one that refuelled
 * once and still lost the days.
 */
async function fuelForTrips(tripIds) {
  if (!tripIds.length) return new Map();
  const [transactions, requests] = await Promise.all([
    prisma.fuelTransaction.findMany({
      where: { tripId: { in: tripIds } },
      select: { id: true, tripId: true, litres: true, odometer: true, filledAt: true, stationName: true, totalAmount: true, pricePerLitre: true, currency: true },
      orderBy: { filledAt: 'asc' },
    }).catch(() => []),
    prisma.fuelRequest.findMany({
      where: { tripId: { in: tripIds } },
      select: { id: true, tripId: true, requestedLitres: true, approvedLitres: true, expectedLitres: true, status: true, createdAt: true, stationName: true, isEmergency: true },
      orderBy: { createdAt: 'asc' },
    }).catch(() => []),
  ]);
  const byTrip = new Map();
  const bucket = (tripId) => {
    if (!byTrip.has(tripId)) byTrip.set(tripId, { transactions: [], requests: [], totalLitres: 0 });
    return byTrip.get(tripId);
  };
  for (const row of transactions) {
    const b = bucket(row.tripId);
    b.transactions.push({
      ...row,
      litres: Number(row.litres),
      odometer: row.odometer != null ? Number(row.odometer) : null,
      totalAmount: row.totalAmount != null ? Number(row.totalAmount) : null,
      pricePerLitre: row.pricePerLitre != null ? Number(row.pricePerLitre) : null,
    });
    b.totalLitres += Number(row.litres) || 0;
  }
  for (const row of requests) bucket(row.tripId).requests.push(row);
  return byTrip;
}

/** Attach each refuel to the leg it happened during. */
function placeFuelOnStages(stages, fuel) {
  if (!fuel?.transactions?.length) return stages;
  return stages.map((stage) => {
    if (!stage.startedAt) return stage;
    const from = new Date(stage.startedAt).getTime();
    const to = stage.endedAt ? new Date(stage.endedAt).getTime() : Infinity;
    const during = fuel.transactions.filter((f) => {
      const at = new Date(f.filledAt).getTime();
      return at >= from && at < to;
    });
    return during.length
      ? { ...stage, refuels: during, refuelLitres: Math.round(during.reduce((s, f) => s + (f.litres || 0), 0) * 100) / 100 }
      : stage;
  });
}

/** GET /fleet/trips/:id/timeline */
export const getTripTimeline = asyncHandler(async (req, res) => {
  const trip = await prisma.trip.findUnique({ where: { id: req.params.id } });
  if (!trip || trip.deletedAt) throw ApiError.notFound('Trip not found');
  await guard(req, trip.companyId);

  const [route, targets, vehicle, trailer, driver, coordinator, fuelByTrip] = await Promise.all([
    trip.routeId ? prisma.route.findUnique({ where: { id: trip.routeId } }) : null,
    trip.routeId ? prisma.routeStageTarget.findMany({ where: { routeId: trip.routeId } }) : [],
    trip.vehicleId ? prisma.vehicle.findUnique({ where: { id: trip.vehicleId }, select: { id: true, registrationNumber: true } }) : null,
    trip.trailerId ? prisma.trailer.findUnique({ where: { id: trip.trailerId }, select: { id: true, registrationNumber: true } }) : null,
    trip.driverId ? prisma.driverProfile.findUnique({ where: { id: trip.driverId }, select: { id: true, externalName: true, licenceName: true, operationalName: true } }) : null,
    trip.coordinatorId ? prisma.employee.findUnique({ where: { id: trip.coordinatorId }, select: { id: true, firstName: true, lastName: true } }) : null,
    fuelForTrips([req.params.id]),
  ]);

  const timeline = buildTripTimeline(trip, route, mergeTargets(targets, await ownStageTargets(trip.id)));
  const fuel = fuelByTrip.get(trip.id) || { transactions: [], requests: [], totalLitres: 0 };
  const [milestones, rights, canAssignRoute, canManageRoutes] = await Promise.all([
    milestonesOf(trip, timeline.crossBorder, route),
    milestoneRights(req.user, trip),
    // A trip with no route (or one whose route has no leg allowances) is fixed from here.
    req.user?.role === 'DRIVER' ? false : hasFleetPermission(req.user, 'fleet.trip.update', trip.companyId).catch(() => false),
    req.user?.role === 'DRIVER' ? false : hasFleetPermission(req.user, 'fleet.route.manage', trip.companyId).catch(() => false),
  ]);

  res.json({
    success: true,
    data: {
      trip: {
        id: trip.id, number: trip.number, status: trip.status, companyId: trip.companyId,
        origin: trip.origin, destination: trip.destination,
        loadingPoint: trip.loadingPoint, offloadingPoint: trip.offloadingPoint,
        tripKind: trip.tripKind,
        loadedTonnes: trip.loadedTonnes == null ? null : Number(trip.loadedTonnes),
        offloadedTonnes: trip.offloadedTonnes == null ? null : Number(trip.offloadedTonnes),
      },
      route: route ? { id: route.id, name: route.name, isCrossBorder: route.isCrossBorder, overstayDays: route.overstayDays, borders: routeBorders(route) } : null,
      truck: vehicle?.registrationNumber || null,
      trailer: trailer?.registrationNumber || null,
      driver: driver ? (driver.operationalName || driver.externalName || driver.licenceName) : null,
      coordinator: coordinator ? [coordinator.firstName, coordinator.lastName].filter(Boolean).join(' ') : null,
      ...timeline,
      stages: placeFuelOnStages(timeline.stages, fuel),
      // The whole-journey view stays alongside the legs: a trip can be inside
      // every leg allowance and still be over the route's total.
      overstay: computeTripOverstay(trip, route),
      fuel: { totalLitres: Math.round(fuel.totalLitres * 100) / 100, transactions: fuel.transactions, requests: fuel.requests },
      // Configured by nobody means every leg reads NO_TARGET — say so plainly
      // rather than showing a timeline that can never be late.
      configured: targets.length > 0,
      milestones,
      status: trip.status,
      tripKind: trip.tripKind || null,
      mismatches: cargoDateMismatches(trip, milestones),
      canRecord: rights.can,
      canCorrect: rights.canCorrect,
      canClear: rights.canClear,
      canAssignRoute,
      canManageRoutes,
    },
  });
});

// ── Milestones: the dates a trip is measured by ─────────────────────────────

/**
 * Who may record a trip's dates.
 *
 * TM, OM and super admins record and correct any date, and may clear one
 * recorded by mistake. A Transport Coordinator and a loading officer record
 * and correct. A driver records the dates of their own trip, but a date that
 * is already set stays as it is for them — a correction goes through the TC,
 * so a driver cannot edit their way out of a late leg.
 */
export async function milestoneRights(user, trip) {
  const role = user?.role;
  if (['SUPER_ADMIN', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'].includes(role)) return { can: true, canCorrect: true, canClear: true, as: role };
  if (role === 'TRANSPORT_COORDINATOR') return { can: true, canCorrect: true, canClear: false, as: role };
  if (role === 'DRIVER') {
    const people = await tripPeople(trip);
    const own = Boolean(people.driverUserId) && people.driverUserId === user.id;
    return { can: own, canCorrect: false, canClear: false, as: 'DRIVER' };
  }
  if (await hasFleetPermission(user, 'fleet.cargo.loading.all', trip.companyId).catch(() => false)) {
    return { can: true, canCorrect: true, canClear: false, as: 'LOADING_OFFICER' };
  }
  return { can: false, canCorrect: false, canClear: false, as: role || null };
}

const FUTURE_SLACK_MS = 10 * 60 * 1000;
const fmtWhen = (d) => new Date(d).toISOString().replace('T', ' ').slice(0, 16);

/**
 * Check a date against the ones around it: a milestone cannot come before one
 * that happens earlier in a trip, nor after one that happens later.
 * Returns the problem in words, or null.
 */
export function milestoneOrderProblem(rawTrip, milestone, at, list = TRIP_MILESTONES) {
  const trip = withBorderFields(rawTrip);
  const index = list.findIndex((m) => m.key === milestone.key);
  for (const earlier of list.slice(0, index)) {
    const value = trip?.[earlier.field];
    if (value && at < new Date(value)) return `${milestone.label} cannot be before ${earlier.label} (${fmtWhen(value)} UTC).`;
  }
  for (const later of list.slice(index + 1)) {
    const value = trip?.[later.field];
    if (value && at > new Date(value)) return `${milestone.label} cannot be after ${later.label} (${fmtWhen(value)} UTC).`;
  }
  return null;
}

/** The trip's dates, each with who recorded it last, for the milestones card. */
async function milestonesOf(rawTrip, crossBorder, route = null) {
  const trip = withBorderFields(rawTrip);
  const logs = await prisma.activityLog.findMany({
    where: { entity: 'Trip', entityId: trip.id, action: 'MILESTONE' },
    orderBy: { createdAt: 'desc' },
    take: 60,
    select: { createdAt: true, metadata: true, user: { select: { firstName: true, lastName: true } } },
  }).catch(() => []);
  const lastBy = new Map();
  for (const log of logs) {
    const key = log.metadata?.milestone;
    if (key && !lastBy.has(key)) {
      lastBy.set(key, {
        by: [log.user?.firstName, log.user?.lastName].filter(Boolean).join(' ') || null,
        as: log.metadata?.recordedAs || null,
        at: log.createdAt,
        note: log.metadata?.note || null,
      });
    }
  }
  return tripMilestoneDefs(route, trip, crossBorder)
    .map((m) => {
      const at = trip[m.field] || null;
      return { key: m.key, label: m.label, closes: m.closes, border: m.border || null, at, recorded: lastBy.get(m.key) || null, blocked: at ? null : cargoDateBlock(rawTrip, m.key), needsTonnes: !at && needsOffloadTonnes(rawTrip, m.key) };
    });
}

/**
 * PATCH /fleet/trips/:id/milestones  { milestone, at, note }
 *
 * Records one of the seven dates. `at` may be in the past — a driver out of
 * signal records the border crossing when they are back in range — but not in
 * the future, and never out of order with the dates around it. A null `at`
 * clears a date recorded by mistake (TM / OM only).
 *
 * The moment a date closes a leg that took longer than its allowance, the
 * driver, their TC and TM / OM hear about it — the hourly sweep only sees
 * legs still running, and a late leg closed in one go would otherwise slip by.
 */
export const recordTripMilestone = asyncHandler(async (req, res) => {
  const trip = await prisma.trip.findUnique({ where: { id: req.params.id } });
  if (!trip || trip.deletedAt) throw ApiError.notFound('Trip not found');
  await guard(req, trip.companyId);

  const [route, targets] = await Promise.all([
    trip.routeId ? prisma.route.findUnique({ where: { id: trip.routeId } }) : null,
    trip.routeId ? prisma.routeStageTarget.findMany({ where: { routeId: trip.routeId } }).catch(() => []) : [],
  ]);
  // This trip's dates — one Border in / out pair per crossing on its route.
  const crossBorder = buildTripTimeline(trip, route, []).crossBorder;
  const defs = tripMilestoneDefs(route, trip, crossBorder);
  const milestone = defs.find((m) => m.key === String(req.body?.milestone || '').toUpperCase());
  if (!milestone) throw ApiError.badRequest(`Unknown milestone. Use one of: ${defs.map((m) => m.key).join(', ')}`);
  const flat = withBorderFields(trip);

  const rights = await milestoneRights(req.user, trip);
  if (!rights.can) throw ApiError.forbidden('Only the trip driver, a loading officer, a Transport Coordinator, TM or OM can record trip dates');

  const before = flat[milestone.field];
  const clearing = req.body.at === null || req.body.at === '';
  if (clearing && !rights.canClear) throw ApiError.forbidden('Only TM or OM can clear a recorded date');
  if (before && !clearing && !rights.canCorrect) {
    throw ApiError.forbidden(`${milestone.label} is already recorded (${fmtWhen(before)} UTC). Ask your Transport Coordinator to correct it.`);
  }

  let at = null;
  if (!clearing) {
    const blocked = cargoDateBlock(trip, milestone.key);
    if (blocked) throw ApiError.badRequest(`${milestone.label} cannot be recorded yet. ${blocked}`);
    at = new Date(req.body.at ?? Date.now());
    if (Number.isNaN(at.getTime())) throw ApiError.badRequest('Enter a valid date and time');
    if (at.getTime() > Date.now() + FUTURE_SLACK_MS) throw ApiError.badRequest(`${milestone.label} cannot be in the future`);
    const problem = milestoneOrderProblem(trip, milestone, at, defs);
    if (problem) throw ApiError.badRequest(problem);
  }
  const note = String(req.body?.note || '').trim().slice(0, 500) || null;

  if (at && needsOffloadTonnes(trip, milestone.key)) {
    const tonnes = Number(String(req.body?.offloadedTonnes ?? '').replace(/,/g, ''));
    if (!(tonnes > 0)) throw ApiError.badRequest('Enter the tonnes offloaded: they are billed and compared with the loaded tonnes');
    if (tonnes > 200) throw ApiError.badRequest('Enter the offloaded load in tonnes, not kilograms');
    const canOverrideRate = await hasFleetPermission(req.user, 'fleet.cargo.rate.override', trip.companyId).catch(() => false);
    const rec = await recordCargoOffload(trip.id, { offloadedDate: at.toISOString(), deliveredTonnage: tonnes, remarks: note }, req.user, { canOverrideRate });
    await logActivity({ userId: req.user.id, action: 'CARGO_OFFLOAD', entity: 'OffloadingRecord', entityId: rec.id, metadata: { via: 'trip dates', tonnes }, ipAddress: req.ip });
    notifyReadyToBill(trip.id);
    const updated = await prisma.trip.findUnique({ where: { id: trip.id } });
    const loaded = Number(trip.loadedTonnes || 0) || null;
    const timeline = buildTripTimeline(updated, route, mergeTargets(targets, await ownStageTargets(updated.id)));
    return res.json({ success: true, data: {
      ...timeline, movedTo: 'OFFLOADED',
      offload: {
        loadedTonnes: loaded, offloadedTonnes: tonnes,
        differenceTonnes: loaded ? Math.round((tonnes - loaded) * 100) / 100 : null,
        differencePct: loaded ? Math.round(((tonnes - loaded) / loaded) * 10000) / 100 : null,
        revenue: updated.actualRevenue == null ? null : Number(updated.actualRevenue), currency: updated.currency,
        reviewRequired: !!updated.reviewRequired, reviewReason: updated.reviewReason || null,
      },
    } });
  }

  // The first crossing is a trip column; later crossings live in trip.borderCrossings.
  const slot = borderCrossingSlot(milestone.field);
  // Lock the trip and rebuild the write from the row as it is now: the border
  // crossings are one JSON array, so writing it from the earlier read could
  // drop a crossing another user just recorded.
  const { updated: saved, statusNow } = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "Trip" WHERE id = ${trip.id} FOR UPDATE`;
    const current = await tx.trip.findUnique({ where: { id: trip.id } });
    if (!current || current.deletedAt) throw ApiError.notFound('Trip not found');
    const recorded = withBorderFields(current)[milestone.field];
    if (recorded && !clearing && !rights.canCorrect) {
      throw ApiError.forbidden(`${milestone.label} is already recorded (${fmtWhen(recorded)} UTC). Ask your Transport Coordinator to correct it.`);
    }
    if (at) {
      const problem = milestoneOrderProblem(current, milestone, at, defs);
      if (problem) throw ApiError.badRequest(problem);
    }
    let data;
    if (slot) {
      const crossings = Array.isArray(current.borderCrossings) ? current.borderCrossings.map((c) => ({ ...c })) : [];
      while (crossings.length <= slot.index) crossings.push({ inAt: null, outAt: null });
      crossings[slot.index][slot.key] = at ? at.toISOString() : null;
      data = { borderCrossings: crossings };
    } else {
      data = { [milestone.field]: at };
    }
    const row = await tx.trip.update({ where: { id: trip.id }, data: { ...data, updatedById: req.user.id } });
    return { updated: row, statusNow: current.status };
  });
  let updated = saved;
  const follow = at && trip.tripKind === 'CARGO_MOVEMENT' ? CARGO_STATUS_FOR[milestone.key] : null;
  let movedTo = null;
  if (follow && follow.from.includes(statusNow)) {
    updated = await follow.move(trip.id, req.user, at);
    movedTo = updated.status;
  }
  await logActivity({
    userId: req.user.id, action: 'MILESTONE', entity: 'Trip', entityId: trip.id,
    metadata: { milestone: milestone.key, field: milestone.field, from: before, to: at, note, recordedAs: rights.as, tripNumber: trip.number },
  });

  const timeline = buildTripTimeline(updated, route, mergeTargets(targets, await ownStageTargets(updated.id)));

  // A leg just closed over its allowance: tell the people who answer for it now.
  const closed = at && milestone.closes ? timeline.stages.find((s) => s.stage === milestone.closes) : null;
  let alerted = 0;
  if (closed?.status === 'LATE') {
    const vehicle = trip.vehicleId ? await prisma.vehicle.findUnique({ where: { id: trip.vehicleId }, select: { registrationNumber: true } }).catch(() => null) : null;
    const people = await tripPeople(trip);
    const managers = (await fleetManagerRecipients(trip.companyId)).map((u) => u.id);
    const recipients = [...new Set([people.driverUserId, people.coordinatorUserId, ...managers].filter(Boolean))];
    const message = `${vehicle?.registrationNumber || 'Truck'} on trip ${trip.number} took ${closed.actualDays} day(s) for "${closed.label}" against the ${closed.targetDays}-day allowance — ${closed.overDays} day(s) over.`;
    for (const userId of recipients) {
      await notify({
        userId, type: 'FLEET', severity: 'ACTION_REQUIRED',
        title: `${closed.label} finished late — ${trip.number}`,
        message, link: `/fleet/trips/${trip.id}/timeline?stage=${closed.stage}`,
      }).catch(() => null);
      alerted++;
    }
  }

  res.json({
    success: true,
    data: {
      milestone: milestone.key, at, alerted, movedTo,
      milestones: await milestonesOf(updated, timeline.crossBorder, route),
      stages: timeline.stages,
    },
  });
});

// ── Report ───────────────────────────────────────────────────────────────────

const avg = (values) => (values.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100) / 100 : null);

/**
 * GET /fleet/reports/tat
 *
 * Turnaround across trips, grouped by leg and by whoever is being asked about
 * it — driver, coordinator, route or truck. The caller picks the lens; the
 * numbers underneath are the same ones the board and the alerts use.
 */
export const getTatReport = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.query.companyId || req.actingCompanyId);
  const { from, to, routeId, driverId, coordinatorId, vehicleId, status } = req.query;

  const where = {
    ...scope,
    deletedAt: null,
    ...(routeId ? { routeId } : {}),
    ...(driverId ? { driverId } : {}),
    ...(coordinatorId ? { coordinatorId } : {}),
    ...(vehicleId ? { vehicleId } : {}),
    ...(status ? { status: { in: String(status).split(',').map((s) => s.trim().toUpperCase()) } } : {}),
  };
  // Window on the journey's own start, not createdAt: a trip entered late but
  // run last month belongs in last month.
  if (from || to) {
    where.OR = [
      { actualDeparture: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } },
      { actualDeparture: null, createdAt: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } },
    ];
  }

  const trips = await prisma.trip.findMany({ where, orderBy: { actualDeparture: 'desc' }, take: 2000 });
  if (!trips.length) {
    return res.json({ success: true, data: { rows: [], byStage: [], byRoute: [], byDriver: [], byCoordinator: [], totals: { trips: 0 } } });
  }

  const ids = (key) => [...new Set(trips.map((t) => t[key]).filter(Boolean))];
  const [routes, targets, vehicles, drivers, coordinators, fuelByTrip] = await Promise.all([
    prisma.route.findMany({ where: { id: { in: ids('routeId') } } }),
    prisma.routeStageTarget.findMany({ where: { routeId: { in: ids('routeId') } } }),
    prisma.vehicle.findMany({ where: { id: { in: ids('vehicleId') } }, select: { id: true, registrationNumber: true } }),
    prisma.driverProfile.findMany({ where: { id: { in: ids('driverId') } }, select: { id: true, externalName: true, licenceName: true, operationalName: true } }),
    prisma.employee.findMany({ where: { id: { in: ids('coordinatorId') } }, select: { id: true, firstName: true, lastName: true } }),
    fuelForTrips(trips.map((t) => t.id)),
  ]);

  const routeById = new Map(routes.map((r) => [r.id, r]));
  const vehicleById = new Map(vehicles.map((v) => [v.id, v]));
  const driverById = new Map(drivers.map((d) => [d.id, d.operationalName || d.externalName || d.licenceName || 'Driver']));
  const coordinatorById = new Map(coordinators.map((c) => [c.id, [c.firstName, c.lastName].filter(Boolean).join(' ') || 'Coordinator']));
  const targetsByRoute = new Map();
  // Each trip's own stage days (Trip Plan) over its route's.
  const ownTargets = await tripTargetsByTrip(trips.map((t) => t.id));
  for (const t of targets) targetsByRoute.set(t.routeId, [...(targetsByRoute.get(t.routeId) || []), t]);

  const rows = [];
  const stageBuckets = new Map();
  const group = (map, key, label) => {
    if (!key) return null;
    if (!map.has(key)) map.set(key, { key, label, trips: 0, tat: [], variance: [], late: 0, breachedLegs: 0 });
    return map.get(key);
  };
  const byRoute = new Map(); const byDriver = new Map(); const byCoordinator = new Map();

  for (const trip of trips) {
    const route = trip.routeId ? routeById.get(trip.routeId) : null;
    const timeline = buildTripTimeline(trip, route, mergeTargets(targetsByRoute.get(trip.routeId), ownTargets.get(trip.id)));
    const fuel = fuelByTrip.get(trip.id);

    for (const stage of timeline.stages) {
      if (stage.actualDays == null) continue;
      if (!stageBuckets.has(stage.stage)) {
        stageBuckets.set(stage.stage, { stage: stage.stage, label: stage.label, samples: [], over: [], late: 0, worstDays: 0, worstTrip: null });
      }
      const bucket = stageBuckets.get(stage.stage);
      bucket.samples.push(stage.actualDays);
      if (stage.targetDays != null) bucket.over.push(stage.overDays);
      if (stage.status === 'LATE' || stage.status === 'BREACHED') {
        bucket.late++;
        if (stage.overDays > bucket.worstDays) { bucket.worstDays = stage.overDays; bucket.worstTrip = trip.number; }
      }
    }

    const late = timeline.breachedStages.length > 0;
    for (const [map, key, label] of [
      [byRoute, trip.routeId, route?.name || 'Unrouted'],
      [byDriver, trip.driverId, driverById.get(trip.driverId)],
      [byCoordinator, trip.coordinatorId, coordinatorById.get(trip.coordinatorId)],
    ]) {
      const bucket = group(map, key, label);
      if (!bucket) continue;
      bucket.trips++;
      if (timeline.actualTatDays != null) bucket.tat.push(timeline.actualTatDays);
      if (timeline.varianceDays != null) bucket.variance.push(timeline.varianceDays);
      if (late) bucket.late++;
      bucket.breachedLegs += timeline.breachedStages.length;
    }

    rows.push({
      tripId: trip.id,
      number: trip.number,
      status: trip.status,
      route: route?.name || null,
      truck: trip.vehicleId ? vehicleById.get(trip.vehicleId)?.registrationNumber || null : null,
      driver: trip.driverId ? driverById.get(trip.driverId) : null,
      coordinator: trip.coordinatorId ? coordinatorById.get(trip.coordinatorId) : null,
      startedAt: timeline.startedAt,
      finishedAt: timeline.finishedAt,
      plannedTatDays: timeline.plannedTatDays,
      actualTatDays: timeline.actualTatDays,
      varianceDays: timeline.varianceDays,
      currentStage: timeline.currentStage,
      currentStatus: timeline.currentStatus,
      breachedStages: timeline.breachedStages,
      worstStage: timeline.worstStage,
      overstayReason: trip.overstayReason || null,
      overstayExplanation: trip.overstayExplanation || null,
      overstayReviewStatus: trip.overstayReviewStatus || null,
      refuelCount: fuel?.transactions?.length || 0,
      refuelLitres: fuel ? Math.round(fuel.totalLitres * 100) / 100 : 0,
      stages: timeline.stages.map((s) => ({ stage: s.stage, actualDays: s.actualDays, targetDays: s.targetDays, overDays: s.overDays, status: s.status })),
    });
  }

  const finish = (map) => [...map.values()]
    .map((b) => ({
      key: b.key, label: b.label, trips: b.trips,
      avgTatDays: avg(b.tat), avgVarianceDays: avg(b.variance),
      lateTrips: b.late, breachedLegs: b.breachedLegs,
      onTimeRate: b.trips ? Math.round(((b.trips - b.late) / b.trips) * 100) : null,
    }))
    .sort((a, b) => (b.avgVarianceDays ?? -Infinity) - (a.avgVarianceDays ?? -Infinity));

  res.json({
    success: true,
    data: {
      rows,
      byStage: [...stageBuckets.values()].map((b) => ({
        stage: b.stage, label: b.label, samples: b.samples.length,
        avgDays: avg(b.samples), avgOverDays: avg(b.over),
        lateCount: b.late,
        lateRate: b.samples.length ? Math.round((b.late / b.samples.length) * 100) : 0,
        worstDays: b.worstDays || null, worstTrip: b.worstTrip,
      })),
      byRoute: finish(byRoute),
      byDriver: finish(byDriver),
      byCoordinator: finish(byCoordinator),
      totals: {
        trips: rows.length,
        avgTatDays: avg(rows.map((r) => r.actualTatDays).filter((n) => n != null)),
        avgVarianceDays: avg(rows.map((r) => r.varianceDays).filter((n) => n != null)),
        lateTrips: rows.filter((r) => r.breachedStages.length).length,
        refuelLitres: Math.round(rows.reduce((sum, r) => sum + r.refuelLitres, 0) * 100) / 100,
      },
    },
  });
});

export default {
  getRouteStages, setRouteStages, listTripStages, getTripTimeline, getTatReport, recordTripMilestone,
};
