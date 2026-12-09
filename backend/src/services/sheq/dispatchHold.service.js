import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';

// A SHEQ case can put its truck, hooked trailer and driver on a dispatch hold:
// they cannot be allocated to new trips until the case is resolved/closed or
// SHEQ releases the hold. Fleet already treats these statuses as blocking, so
// the hold shows everywhere a truck/trailer/driver status is shown.

export const ACCIDENT_CATEGORIES = new Set(['ROAD_ACCIDENT', 'WORKPLACE_ACCIDENT']);
export const BREAKDOWN_CATEGORIES = new Set([
  'VEHICLE_BREAKDOWN', 'BREAKDOWN_ASSISTANCE', 'BRAKE_PROBLEM', 'STEERING_PROBLEM',
  'ENGINE_PROBLEM', 'TRANSMISSION_PROBLEM', 'UNSAFE_CONDITION',
]);
const SERIOUS_SEVERITIES = new Set(['SERIOUS', 'CRITICAL']);
// Statuses where the case no longer holds anything.
export const RELEASING_CASE_STATUSES = new Set(['RESOLVED', 'CLOSED', 'REJECTED', 'CANCELLED', 'TRANSFERRED']);
const NOT_YET_OPEN = new Set(['DRAFT']);

const VEHICLE_HOLD_STATUSES = new Set(['ACCIDENT', 'BREAKDOWN', 'SUSPENDED']);
const VEHICLE_KEEP_STATUSES = new Set(['RETIRED', 'OUT_OF_SERVICE']);
const TRAILER_HOLD_STATUS = 'OUT_OF_SERVICE';
const DRIVER_HOLD_STATUS = 'SUSPENDED';
const DRIVER_KEEP_STATUSES = new Set(['TERMINATED', 'INACTIVE']);

const code = (report) => String(report.categoryCode || '').toUpperCase();
export const isCaseOpen = (report) => !RELEASING_CASE_STATUSES.has(report.status) && !NOT_YET_OPEN.has(report.status);

/** What an AUTO hold covers for this case, or null when the case does not block. */
export function autoHoldScope(report) {
  if (!report?.relatedVehicleId || !isCaseOpen(report)) return null;
  const c = code(report);
  if (ACCIDENT_CATEGORIES.has(c)) return { trailer: true, driver: true, reason: `${report.categoryLabel || 'Accident'} reported` };
  if (SERIOUS_SEVERITIES.has(report.severity)) return { trailer: true, driver: true, reason: `${report.severity.toLowerCase()} SHEQ case` };
  // A breakdown takes the truck and trailer off the road; the driver is not at fault.
  if (BREAKDOWN_CATEGORIES.has(c)) return { trailer: true, driver: false, reason: `${report.categoryLabel || 'Breakdown'} reported` };
  return null;
}

/** Vehicle status a hold puts the truck in, from the strongest case holding it. */
function vehicleHoldStatus(reports) {
  if (reports.some((r) => ACCIDENT_CATEGORIES.has(code(r)))) return 'ACCIDENT';
  if (reports.some((r) => BREAKDOWN_CATEGORIES.has(code(r)))) return 'BREAKDOWN';
  return 'SUSPENDED';
}

const holdLabel = (r) => `${r.reportNumber}${r.categoryLabel ? ` · ${r.categoryLabel}` : ''}`;

async function findAssets(db, report, { trailer, driver }) {
  const vehicleId = report.relatedVehicleId;
  const trip = report.relatedTripId
    ? await db.trip.findUnique({ where: { id: report.relatedTripId }, select: { trailerId: true, driverId: true } }).catch(() => null)
    : null;
  let trailerId = null;
  if (trailer) {
    trailerId = trip?.trailerId
      || (await db.trailer.findFirst({ where: { assignedVehicleId: vehicleId, deletedAt: null }, select: { id: true } }).catch(() => null))?.id
      || null;
  }
  let driverId = null;
  if (driver) {
    driverId = report.relatedDriverId || trip?.driverId
      || (await db.vehicle.findUnique({ where: { id: vehicleId }, select: { assignedDriverId: true } }).catch(() => null))?.assignedDriverId
      || (await db.driverProfile.findFirst({ where: { assignedVehicleId: vehicleId, deletedAt: null }, select: { id: true } }).catch(() => null))?.id
      || null;
  }
  return { vehicleId, trailerId, driverId };
}

/** Put each asset in its hold status (remembering the status to restore), or restore it when nothing holds it. */
async function refreshAssets(db, { vehicleId, trailerId, driverId }, actorId) {
  if (vehicleId) {
    const holds = await db.serviceReport.findMany({ where: { heldVehicleId: vehicleId, dispatchHold: true } });
    const v = await db.vehicle.findUnique({ where: { id: vehicleId }, select: { status: true } });
    if (v) {
      if (holds.length && !VEHICLE_KEEP_STATUSES.has(v.status)) {
        const target = vehicleHoldStatus(holds);
        if (v.status !== target) await db.vehicle.update({ where: { id: vehicleId }, data: { status: target } });
      } else if (!holds.length && VEHICLE_HOLD_STATUSES.has(v.status)) {
        const prev = await lastPrevStatus(db, 'heldVehicleId', vehicleId, 'heldVehiclePrevStatus');
        await db.vehicle.update({ where: { id: vehicleId }, data: { status: prev && !VEHICLE_HOLD_STATUSES.has(prev) ? prev : 'AVAILABLE' } });
      }
    }
  }
  if (trailerId) {
    const count = await db.serviceReport.count({ where: { heldTrailerId: trailerId, dispatchHold: true } });
    const t = await db.trailer.findUnique({ where: { id: trailerId }, select: { status: true } });
    if (t) {
      if (count && !['RETIRED', TRAILER_HOLD_STATUS].includes(t.status)) {
        await db.trailer.update({ where: { id: trailerId }, data: { status: TRAILER_HOLD_STATUS } });
      } else if (!count && t.status === TRAILER_HOLD_STATUS) {
        const prev = await lastPrevStatus(db, 'heldTrailerId', trailerId, 'heldTrailerPrevStatus');
        await db.trailer.update({ where: { id: trailerId }, data: { status: prev && prev !== TRAILER_HOLD_STATUS ? prev : 'AVAILABLE' } });
      }
    }
  }
  if (driverId) {
    const holds = await db.serviceReport.findMany({ where: { heldDriverId: driverId, dispatchHold: true }, orderBy: { dispatchHoldAt: 'desc' } });
    const d = await db.driverProfile.findUnique({ where: { id: driverId }, select: { opStatus: true, companyId: true } });
    if (d) {
      if (holds.length && !DRIVER_KEEP_STATUSES.has(d.opStatus) && d.opStatus !== DRIVER_HOLD_STATUS) {
        await db.driverProfile.update({ where: { id: driverId }, data: { opStatus: DRIVER_HOLD_STATUS } });
        await db.driverStatusHistory.create({ data: {
          companyId: d.companyId, driverId, previousStatus: d.opStatus, newStatus: DRIVER_HOLD_STATUS,
          reason: `SHEQ hold: ${holdLabel(holds[0])}${holds[0].dispatchHoldReason ? ` — ${holds[0].dispatchHoldReason}` : ''}`,
          createdById: actorId || holds[0].dispatchHoldById || holds[0].createdById || 'system',
        } }).catch(() => {});
      } else if (!holds.length && d.opStatus === DRIVER_HOLD_STATUS) {
        // Only lift a suspension SHEQ put on; HR/Fleet suspensions have their own open record.
        const open = await db.driverStatusHistory.findMany({ where: { driverId, resolvedAt: null }, orderBy: { createdAt: 'desc' } });
        if (open.every((h) => String(h.reason || '').startsWith('SHEQ hold:'))) {
          const prev = await lastPrevStatus(db, 'heldDriverId', driverId, 'heldDriverPrevStatus');
          const next = prev && prev !== DRIVER_HOLD_STATUS ? prev : 'AVAILABLE';
          await db.driverProfile.update({ where: { id: driverId }, data: { opStatus: next } });
          if (open.length) await db.driverStatusHistory.updateMany({ where: { id: { in: open.map((h) => h.id) } }, data: { resolvedAt: new Date(), effectiveTo: new Date() } });
          await db.driverStatusHistory.create({ data: {
            companyId: d.companyId, driverId, previousStatus: DRIVER_HOLD_STATUS, newStatus: next, actionType: 'REINSTATEMENT',
            reason: 'SHEQ hold released', resolvedAt: new Date(), createdById: actorId || 'system',
          } }).catch(() => {});
        }
      }
    }
  }
}

/** Status the asset had before the most recent hold on it. */
async function lastPrevStatus(db, field, id, prevField) {
  const row = await db.serviceReport.findFirst({ where: { [field]: id, [prevField]: { not: null } }, orderBy: { dispatchHoldAt: 'desc' }, select: { [prevField]: true } });
  return row?.[prevField] || null;
}

/**
 * Lock the held assets (Vehicle, Trailer, DriverProfile — the same order as
 * trip allocation) around a hold change. Without it, releasing case A while
 * case B applies a hold to the same truck could count no holds before B
 * commits and restore the truck to AVAILABLE. Runs in the caller's
 * transaction when given one, otherwise opens its own.
 */
async function withAssetLocks(db, { vehicleId, trailerId, driverId }, fn) {
  const run = async (tx) => {
    if (vehicleId) await tx.$executeRaw`SELECT id FROM "Vehicle" WHERE id = ${vehicleId} FOR UPDATE`;
    if (trailerId) await tx.$executeRaw`SELECT id FROM "Trailer" WHERE id = ${trailerId} FOR UPDATE`;
    if (driverId) await tx.$executeRaw`SELECT id FROM "DriverProfile" WHERE id = ${driverId} FOR UPDATE`;
    return fn(tx);
  };
  return typeof db.$transaction === 'function' ? db.$transaction(run) : run(db);
}

async function applyHold(db, report, { mode, reason, trailer, driver, actorId }) {
  const assets = await findAssets(db, report, { trailer, driver });
  return withAssetLocks(db, assets, (tx) => applyHoldLocked(tx, report, assets, { mode, reason, actorId }));
}

async function applyHoldLocked(db, report, assets, { mode, reason, actorId }) {
  // Remember what to restore, unless the asset is already held by another case.
  const [v, t, d] = await Promise.all([
    db.vehicle.findUnique({ where: { id: assets.vehicleId }, select: { status: true } }),
    assets.trailerId ? db.trailer.findUnique({ where: { id: assets.trailerId }, select: { status: true } }) : null,
    assets.driverId ? db.driverProfile.findUnique({ where: { id: assets.driverId }, select: { opStatus: true } }) : null,
  ]);
  const updated = await db.serviceReport.update({ where: { id: report.id }, data: {
    dispatchHold: true, dispatchHoldMode: mode, dispatchHoldReason: reason || null,
    dispatchHoldAt: new Date(), dispatchHoldById: actorId || null,
    dispatchHoldReleasedAt: null, dispatchHoldReleasedById: null, dispatchHoldReleaseReason: null,
    heldVehicleId: assets.vehicleId, heldTrailerId: assets.trailerId, heldDriverId: assets.driverId,
    heldVehiclePrevStatus: v && !VEHICLE_HOLD_STATUSES.has(v.status) ? v.status : report.heldVehiclePrevStatus || null,
    heldTrailerPrevStatus: t && t.status !== TRAILER_HOLD_STATUS ? t.status : report.heldTrailerPrevStatus || null,
    heldDriverPrevStatus: d && d.opStatus !== DRIVER_HOLD_STATUS ? d.opStatus : report.heldDriverPrevStatus || null,
  } });
  await refreshAssets(db, assets, actorId);
  return updated;
}

async function releaseHold(db, report, { reason, actorId, manual = false }) {
  const assets = { vehicleId: report.heldVehicleId, trailerId: report.heldTrailerId, driverId: report.heldDriverId };
  return withAssetLocks(db, assets, async (tx) => {
    const updated = await tx.serviceReport.update({ where: { id: report.id }, data: {
      dispatchHold: false, dispatchHoldReleasedAt: new Date(), dispatchHoldReleasedById: actorId || null,
      dispatchHoldReleaseReason: reason || null, ...(manual ? { dispatchHoldManualRelease: true } : {}),
    } });
    await refreshAssets(tx, assets, actorId);
    return updated;
  });
}

/**
 * Bring a case's hold in line with its status: auto-hold accident, breakdown
 * and serious cases while open, release any hold once the case is resolved,
 * closed, rejected, cancelled or transferred. Persistence errors propagate
 * so safety-critical callers cannot silently skip a required hold.
 */
export async function syncDispatchHold(reportId, actorId = null, db = prisma) {
  try {
    const report = await db.serviceReport.findUnique({ where: { id: reportId } });
    if (!report) return null;
    if (report.dispatchHold && !isCaseOpen(report)) {
      return await releaseHold(db, report, { reason: `Case ${report.status.toLowerCase().replace(/_/g, ' ')}`, actorId });
    }
    if (!report.dispatchHold && !report.dispatchHoldManualRelease) {
      const scope = autoHoldScope(report);
      if (scope) return await applyHold(db, report, { mode: 'AUTO', reason: scope.reason, trailer: scope.trailer, driver: scope.driver, actorId });
    }
    return report;
  } catch (err) {
    console.error('[sheq] dispatch hold sync failed', reportId, err?.message);
    throw err;
  }
}

/** SHEQ decision on any case: hold the truck (optionally trailer/driver) or release it early. */
export async function setDispatchHold(reportId, { hold, reason, includeTrailer = true, includeDriver = false }, actor) {
  const report = await prisma.serviceReport.findUnique({ where: { id: reportId } });
  if (!report) throw ApiError.notFound('Case not found');
  const why = String(reason || '').trim();
  if (!why) throw ApiError.badRequest(hold ? 'Give a reason for blocking the truck' : 'Give a reason for releasing the truck');
  if (hold) {
    if (!report.relatedVehicleId) throw ApiError.badRequest('Link a truck to this case before blocking it');
    if (!isCaseOpen(report)) throw ApiError.badRequest('This case is no longer open — reopen it to block the truck');
    if (report.dispatchHold) await releaseHold(prisma, report, { reason: 'Hold updated', actorId: actor.id });
    const fresh = await prisma.serviceReport.findUnique({ where: { id: reportId } });
    return applyHold(prisma, fresh, { mode: 'MANUAL', reason: why, trailer: !!includeTrailer, driver: !!includeDriver, actorId: actor.id });
  }
  if (!report.dispatchHold) throw ApiError.badRequest('This case is not blocking any truck');
  return releaseHold(prisma, report, { reason: why, actorId: actor.id, manual: true });
}

/**
 * SHEQ passed the repaired truck: lift this case's hold on the truck and its
 * trailer. A driver hold stays until the case itself is resolved or released.
 */
export async function releaseVehicleFromCaseHold(reportId, { reason, actorId } = {}, db = prisma) {
  const report = await db.serviceReport.findUnique({ where: { id: reportId } });
  if (!report?.dispatchHold || !report.heldVehicleId) return null;
  if (!report.heldDriverId) {
    return releaseHold(db, report, { reason: reason || 'Truck passed SHEQ testing', actorId, manual: true });
  }
  const assets = { vehicleId: report.heldVehicleId, trailerId: report.heldTrailerId };
  return withAssetLocks(db, assets, (tx) => releaseVehicleLocked(tx, report, assets, reason));
}

async function releaseVehicleLocked(db, report, assets, reason) {
  const updated = await db.serviceReport.update({ where: { id: report.id }, data: {
    heldVehicleId: null, heldTrailerId: null,
    dispatchHoldReason: `${report.dispatchHoldReason || 'Hold'} · truck released: ${reason || 'passed SHEQ testing'}`,
  } });
  // Restore using this case's remembered statuses when nothing else holds them.
  if ((await db.serviceReport.count({ where: { heldVehicleId: assets.vehicleId, dispatchHold: true } })) === 0) {
    const v = await db.vehicle.findUnique({ where: { id: assets.vehicleId }, select: { status: true } });
    if (v && VEHICLE_HOLD_STATUSES.has(v.status)) {
      const prev = report.heldVehiclePrevStatus;
      await db.vehicle.update({ where: { id: assets.vehicleId }, data: { status: prev && !VEHICLE_HOLD_STATUSES.has(prev) ? prev : 'AVAILABLE' } });
    }
  }
  if (assets.trailerId && (await db.serviceReport.count({ where: { heldTrailerId: assets.trailerId, dispatchHold: true } })) === 0) {
    const t = await db.trailer.findUnique({ where: { id: assets.trailerId }, select: { status: true } });
    if (t?.status === TRAILER_HOLD_STATUS) {
      const prev = report.heldTrailerPrevStatus;
      await db.trailer.update({ where: { id: assets.trailerId }, data: { status: prev && prev !== TRAILER_HOLD_STATUS ? prev : 'AVAILABLE' } });
    }
  }
  return updated;
}

/** Put a truck back in its SHEQ hold status if any case still holds it (after another module changed its status). */
export async function reapplyVehicleHoldStatus(vehicleId, db = prisma) {
  if (!vehicleId) return;
  try { await withAssetLocks(db, { vehicleId }, (tx) => refreshAssets(tx, { vehicleId }, null)); } catch { /* status display only */ }
}

/** Active holds on any of these assets, newest first. */
export async function activeHoldsFor({ vehicleId, trailerId, driverId }, db = prisma) {
  const or = [
    vehicleId && { heldVehicleId: vehicleId },
    trailerId && { heldTrailerId: trailerId },
    driverId && { heldDriverId: driverId },
  ].filter(Boolean);
  if (!or.length) return [];
  return db.serviceReport.findMany({
      where: { dispatchHold: true, OR: or },
      orderBy: { dispatchHoldAt: 'desc' },
      select: { id: true, reportNumber: true, categoryLabel: true, severity: true, status: true, dispatchHoldMode: true, dispatchHoldReason: true, dispatchHoldAt: true, heldVehicleId: true, heldTrailerId: true, heldDriverId: true },
    });
}

/** Refuse a new allocation while SHEQ holds the truck, trailer or driver. */
export async function assertNoSheqHold(db, { vehicleId, trailerId, driverId }) {
  const holds = await activeHoldsFor({ vehicleId, trailerId, driverId }, db);
  if (!holds.length) return;
  const h = holds[0];
  const what = h.heldVehicleId === vehicleId && vehicleId ? 'Truck' : h.heldTrailerId === trailerId && trailerId ? 'Trailer' : 'Driver';
  throw new ApiError(409, `${what} is on SHEQ hold (${holdLabel(h)}${h.dispatchHoldReason ? ` — ${h.dispatchHoldReason}` : ''}). SHEQ must resolve the case or release the hold before a new trip.`,
    { code: 'SHEQ_HOLD', reportId: h.id, reportNumber: h.reportNumber });
}

export default { syncDispatchHold, setDispatchHold, activeHoldsFor, assertNoSheqHold, autoHoldScope };
