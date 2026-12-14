/*
 * Fuel loss: fuel a trip used beyond what the truck should have used, kept as
 * a case with everything HR needs to recover it (driver, truck, route, litres,
 * money, evidence) and a ledger of what has been recovered.
 *
 *   fuel used  = tank at start + litres issued − tank at end
 *   expected   = km × L/100km ÷ 100  +  idle days × idle allowance
 *   tolerance  = expected × tolerance %
 *   excess     = fuel used − expected − tolerance      (a case when ≥ minimum litres)
 *   over-ratio = fuel used ÷ expected
 *   amount     = excess × the trip's average price per litre
 *
 * HR hand-off: a confirmed case becomes READY_FOR_HR. Nothing is recovered
 * until HR accepts it and sets the plan; the HR module reads the schedule.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { D, round2 } from '../finance/money.js';
import { resolveFuelProfile, fallbackRate } from '../finance/fuelPlan.service.js';
import { driverNames } from '../finance/tripFinance.service.js';
import { notify } from '../notification.service.js';
import {
  IDLE_STATUSES, LOSS_ACTIONS, LOSS_CAUSES, RECALCULABLE_STATUSES,
} from './constants.js';
import { getFuelOperationalSettings, getFuelSettings } from './settings.service.js';

const n = (v) => (v == null || v === '' ? null : Number(v));
const pos = (v) => (Number(v) > 0 ? Number(v) : null);

/** The loss figures for one trip. Pure: every input is passed in. */
export function computeLoss({ actualKm = null, plannedKm = null, litresPer100Km = null, issues = [], tankStart = null, tankEnd = null, idleDays = 0, settings }) {
  const km = pos(actualKm) ?? pos(plannedKm);
  const kmSource = pos(actualKm) ? 'ACTUAL' : pos(plannedKm) ? 'PLANNED' : null;
  if (!km) return { ok: false, reason: 'NO_DISTANCE' };
  if (!pos(litresPer100Km)) return { ok: false, reason: 'NO_CONSUMPTION_RATE' };
  const issued = issues.reduce((s, t) => s.plus(D(t.litres)), D(0));
  if (issued.lte(0)) return { ok: false, reason: 'NO_FUEL_ISSUED' };

  // Without both tank readings the tank is taken to end where it started.
  const readingMissing = tankStart == null || tankEnd == null;
  const used = readingMissing ? issued : D(tankStart).plus(issued).minus(D(tankEnd));
  const expected = D(km).mul(D(litresPer100Km)).div(100).plus(D(idleDays || 0).mul(D(settings.idleAllowanceLitresPerDay || 0)));
  const tolerance = expected.mul(D(settings.tolerancePercent || 0)).div(100);
  const variance = used.minus(expected);
  const excessRaw = used.minus(expected).minus(tolerance);
  const excess = excessRaw.gt(0) ? excessRaw : D(0);

  // Price: the currency most of the litres were bought in, and only those fills.
  const byCcy = new Map();
  for (const t of issues) {
    const c = String(t.currency || settings.defaultCurrency || 'TZS').toUpperCase();
    const cur = byCcy.get(c) || { litres: D(0), amount: D(0) };
    byCcy.set(c, { litres: cur.litres.plus(D(t.litres)), amount: cur.amount.plus(D(t.totalAmount)) });
  }
  const [currency, totals] = [...byCcy.entries()].sort((a, b) => b[1].litres.cmp(a[1].litres))[0];
  const price = totals.litres.gt(0) ? totals.amount.div(totals.litres) : D(0);

  const minExcess = Number(settings.minExcessLitres || 0);
  const blockedByReading = !!settings.requireEndTankReading && readingMissing;
  return {
    ok: true,
    km: round2(km),
    kmSource,
    issuedLitres: round2(issued),
    usedLitres: round2(used),
    expectedLitres: round2(expected),
    toleranceLitres: round2(tolerance),
    varianceLitres: round2(variance),
    excessLitres: round2(excess),
    expectedLPer100: round2(litresPer100Km),
    actualLPer100: round2(used.div(D(km)).mul(100)),
    overRatio: expected.gt(0) ? Number(used.div(expected).toDecimalPlaces(3)) : null,
    pricePerLitre: round2(price),
    excessAmount: round2(excess.mul(price)),
    currency,
    mixedCurrency: byCcy.size > 1,
    readingMissing,
    idleDays: round2(idleDays || 0),
    opens: excess.gte(D(minExcess)) && excess.gt(0) && !blockedByReading,
    blockedByReading,
  };
}

/** Days spent in border / delay statuses, from the trip's status history. */
export function idleDaysFromHistory(history, endAt = new Date()) {
  const rows = [...(history || [])].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  let ms = 0;
  rows.forEach((h, i) => {
    if (!IDLE_STATUSES.includes(h.toStatus)) return;
    const until = rows[i + 1] ? new Date(rows[i + 1].createdAt) : new Date(endAt);
    ms += Math.max(0, until - new Date(h.createdAt));
  });
  return Math.round((ms / 864e5) * 10) / 10;
}

/**
 * Tank at the start and end of the trip, from what drivers and TCs recorded:
 * start = first daily update fuel level, else the first fuel request's "fuel in
 * tank", else the first fill's gauge-before; end = the post-trip fuel reading,
 * else the last daily update (only if after the last fill), else the last
 * fill's gauge-after.
 */
export function tankReadings({ updates = [], requests = [], fills = [], postTripFuel = null }) {
  const ups = updates.filter((u) => u.fuelLevel != null).sort((a, b) => new Date(a.updateDate) - new Date(b.updateDate));
  const reqs = requests.filter((r) => r.availableLitres != null).sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  const fs = [...fills].sort((a, b) => new Date(a.filledAt) - new Date(b.filledAt));
  let start = null; let startSource = null;
  if (ups.length) { start = n(ups[0].fuelLevel); startSource = 'DAILY_UPDATE'; } else if (reqs.length) { start = n(reqs[0].availableLitres); startSource = 'FUEL_REQUEST'; } else if (fs[0]?.tankLevelBefore != null) { start = n(fs[0].tankLevelBefore); startSource = 'FILL_GAUGE'; }
  let end = null; let endSource = null;
  const lastFill = fs[fs.length - 1];
  const lastUp = ups[ups.length - 1];
  if (postTripFuel != null) { end = n(postTripFuel); endSource = 'POST_TRIP'; } else if (lastUp && ups.length > 1 && (!lastFill || new Date(lastUp.updateDate) >= new Date(lastFill.filledAt))) { end = n(lastUp.fuelLevel); endSource = 'DAILY_UPDATE'; } else if (lastFill?.tankLevelAfter != null) { end = n(lastFill.tankLevelAfter); endSource = 'FILL_GAUGE'; }
  return { start, startSource, end, endSource };
}

/** Kilometres actually driven: compliance odometer, else daily-update odometers. */
export function actualDistance({ compliance = null, updates = [] }) {
  if (pos(compliance?.distanceKm)) return { km: Number(compliance.distanceKm), source: 'ODOMETER' };
  if (compliance?.startOdometer != null && compliance?.endOdometer != null && compliance.endOdometer > compliance.startOdometer) return { km: compliance.endOdometer - compliance.startOdometer, source: 'ODOMETER' };
  const odos = updates.map((u) => n(u.odometer)).filter((v) => v > 0);
  if (odos.length >= 2) {
    const km = Math.max(...odos) - Math.min(...odos);
    if (km > 0) return { km, source: 'DAILY_UPDATES' };
  }
  return { km: null, source: null };
}

/** Everything about one trip's fuel, with the loss calculation. */
export async function tripLossInputs(tripId, settingsOverride = null) {
  const trip = await prisma.trip.findUnique({
    where: { id: tripId },
    select: {
      id: true, number: true, companyId: true, vehicleId: true, trailerId: true, driverId: true, coordinatorId: true, routeId: true, origin: true, destination: true,
      standardDistanceKm: true, complianceOperation: true, fuelAllocationLitres: true, status: true, loadedAt: true, actualDeparture: true, actualArrival: true, offloadedAt: true, closedAt: true,
    },
  });
  if (!trip) throw ApiError.notFound('Trip not found');
  const [vehicle, trailer, route, fills, requests, updates, compliance, inspection, history, profiles, settings] = await Promise.all([
    trip.vehicleId ? prisma.vehicle.findUnique({ where: { id: trip.vehicleId }, select: { id: true, registrationNumber: true, kmPerLitre: true, fuelType: true } }) : null,
    trip.trailerId ? prisma.trailer.findUnique({ where: { id: trip.trailerId }, select: { registrationNumber: true } }).catch(() => null) : null,
    trip.routeId ? prisma.route.findUnique({ where: { id: trip.routeId }, select: { id: true, name: true, origin: true, destination: true, distanceKm: true, fuelStandardKmPerL: true, isCrossBorder: true, complianceOperation: true } }) : null,
    prisma.fuelTransaction.findMany({ where: { tripId }, orderBy: { filledAt: 'asc' }, select: { id: true, litres: true, totalAmount: true, currency: true, filledAt: true, stationName: true, tankLevelBefore: true, tankLevelAfter: true, paymentMethod: true, receiptKey: true } }),
    prisma.fuelRequest.findMany({ where: { tripId }, select: { availableLitres: true, createdAt: true } }),
    prisma.tripDailyUpdate.findMany({ where: { tripId }, select: { updateDate: true, fuelLevel: true, odometer: true } }),
    prisma.tripCompliance.findUnique({ where: { tripId }, select: { distanceKm: true, startOdometer: true, endOdometer: true } }).catch(() => null),
    prisma.postTripInspection.findUnique({ where: { tripId }, select: { items: { where: { answerType: 'FUEL_LITRES' }, select: { value: true } } } }).catch(() => null),
    prisma.tripStatusHistory.findMany({ where: { tripId }, select: { toStatus: true, createdAt: true } }),
    prisma.fuelProfile.findMany({ where: { companyId: trip.companyId, isActive: true } }),
    settingsOverride ?? getFuelOperationalSettings(trip.companyId),
  ]);
  const operation = route?.isCrossBorder || trip.complianceOperation === 'TRANSIT' || route?.complianceOperation === 'TRANSIT' ? 'TRANSIT' : 'LOCAL';
  const profile = resolveFuelProfile(profiles, { vehicleId: trip.vehicleId, routeId: trip.routeId, operation, loadState: 'LOADED', fuelType: vehicle?.fuelType });
  const rate = profile ? { litresPer100Km: Number(profile.litresPer100Km), source: `PROFILE:${profile.name}` } : fallbackRate(vehicle, route);
  const distance = actualDistance({ compliance, updates });
  const tank = tankReadings({ updates, requests, fills, postTripFuel: inspection?.items?.[0]?.value ?? null });
  const endAt = trip.offloadedAt || trip.actualArrival || trip.closedAt || new Date();
  const idleDays = idleDaysFromHistory(history, endAt);
  const plannedKm = n(trip.standardDistanceKm) ?? n(route?.distanceKm);
  const calc = computeLoss({
    actualKm: distance.km, plannedKm, litresPer100Km: rate?.litresPer100Km, issues: fills, tankStart: tank.start, tankEnd: tank.end, idleDays, settings,
  });
  const names = trip.driverId ? await driverNames([trip.driverId]) : new Map();
  const driver = trip.driverId ? await prisma.driverProfile.findUnique({ where: { id: trip.driverId }, select: { employeeId: true } }).catch(() => null) : null;
  return {
    trip, vehicle, trailer, route, fills, operation, profile, rate, distance, tank, idleDays, plannedKm, calc, settings,
    driverName: names.get(trip.driverId) || null, employeeId: driver?.employeeId || null,
  };
}

/** Case fields from the trip snapshot and calculation. */
function caseData(x) {
  const { trip, vehicle, trailer, route, calc, tank, distance } = x;
  return {
    companyId: trip.companyId,
    readingMissing: calc.readingMissing,
    driverId: trip.driverId, employeeId: x.employeeId, driverName: x.driverName, coordinatorId: trip.coordinatorId,
    tripId: trip.id, tripNumber: trip.number, vehicleId: trip.vehicleId, horseReg: vehicle?.registrationNumber || null, trailerReg: trailer?.registrationNumber || null,
    loadState: 'LOADED', operation: x.operation,
    routeId: trip.routeId, routeName: route?.name || null, origin: trip.origin || route?.origin || null, destination: trip.destination || route?.destination || null,
    tripStart: trip.loadedAt || trip.actualDeparture, tripEnd: trip.offloadedAt || trip.actualArrival || trip.closedAt,
    plannedKm: x.plannedKm, actualKm: distance.km, kmSource: distance.source || (calc.kmSource === 'PLANNED' ? 'PLANNED' : null),
    allocatedLitres: n(trip.fuelAllocationLitres), issuedLitres: calc.issuedLitres, tankStartLitres: tank.start, tankEndLitres: tank.end,
    usedLitres: calc.usedLitres, expectedLitres: calc.expectedLitres, toleranceLitres: calc.toleranceLitres, excessLitres: calc.excessLitres,
    expectedLPer100: calc.expectedLPer100, actualLPer100: calc.actualLPer100, overRatio: calc.overRatio,
    pricePerLitre: calc.pricePerLitre, excessAmount: calc.excessAmount, currency: calc.currency,
    calculation: {
      rateSource: x.rate?.source || null, tankStartSource: tank.startSource, tankEndSource: tank.endSource, idleDays: calc.idleDays,
      tolerancePercent: x.settings.tolerancePercent, minExcessLitres: x.settings.minExcessLitres, idleAllowanceLitresPerDay: x.settings.idleAllowanceLitresPerDay,
      varianceLitres: calc.varianceLitres, mixedCurrency: calc.mixedCurrency, calculatedAt: new Date().toISOString(),
    },
  };
}

const caseTxRows = (fills) => fills.map((f) => ({
  fuelTransactionId: f.id, litres: Number(f.litres), amount: Number(f.totalAmount), currency: f.currency || 'TZS', filledAt: f.filledAt, stationName: f.stationName || null,
}));

/** The next case number for a company and year: FLR-2026-0001. */
async function nextNumber(companyId, year) {
  const prefix = `FLR-${year}-`;
  const last = await prisma.fuelLossCase.findFirst({ where: { companyId, number: { startsWith: prefix } }, orderBy: { number: 'desc' }, select: { number: true } });
  const seq = last ? Number(last.number.slice(prefix.length)) + 1 : 1;
  return `${prefix}${String(seq).padStart(4, '0')}`;
}

async function createCase(data, fills, event) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const number = await nextNumber(data.companyId, new Date().getFullYear());
    try {
      return await prisma.fuelLossCase.create({
        data: {
          ...data, number,
          transactions: { create: caseTxRows(fills) },
          events: { create: [event] },
        },
      });
    } catch (e) {
      if (e?.code !== 'P2002' || attempt === 4) throw e;
    }
  }
  return null;
}

/**
 * Check one trip and open, update or close its case. A case someone has
 * already acted on (notified, confirmed, sent to HR…) is never recalculated.
 */
export async function detectForTrip(tripId, { userId = null, detectedBy = 'AUTO_TRIP_CLOSE', settings = null } = {}) {
  const x = await tripLossInputs(tripId, settings);
  const existing = await prisma.fuelLossCase.findFirst({ where: { tripId, status: { notIn: ['WAIVED'] } }, orderBy: { createdAt: 'desc' } })
    || await prisma.fuelLossCase.findFirst({ where: { tripId }, orderBy: { createdAt: 'desc' } });
  if (existing && !RECALCULABLE_STATUSES.includes(existing.status)) return { result: 'UNCHANGED', case: existing, calc: x.calc };
  if (!x.calc.ok) return { result: 'SKIPPED', reason: x.calc.reason, case: existing || null, calc: x.calc };
  if (!x.calc.opens) {
    if (existing && RECALCULABLE_STATUSES.includes(existing.status)) {
      const closed = await prisma.fuelLossCase.update({
        where: { id: existing.id },
        data: { ...caseData(x), status: 'WAIVED', waiveReason: 'Recalculated: fuel used is within tolerance', events: { create: [{ action: 'RECALCULATED', fromStatus: existing.status, toStatus: 'WAIVED', note: 'Within tolerance after recalculation', userId }] } },
      });
      return { result: 'CLOSED', case: closed, calc: x.calc };
    }
    return { result: 'WITHIN_TOLERANCE', reason: x.calc.blockedByReading ? 'END_TANK_READING_REQUIRED' : 'WITHIN_TOLERANCE', case: null, calc: x.calc };
  }
  const status = x.calc.readingMissing ? 'UNDER_REVIEW' : 'DETECTED';
  const data = { ...caseData(x), status, detectedBy };
  if (existing) {
    await prisma.fuelLossCaseTransaction.deleteMany({ where: { caseId: existing.id } });
    const updated = await prisma.fuelLossCase.update({
      where: { id: existing.id },
      data: { ...data, detectedBy: existing.detectedBy, transactions: { create: caseTxRows(x.fills) }, events: { create: [{ action: 'RECALCULATED', fromStatus: existing.status, toStatus: status, note: `Excess ${x.calc.excessLitres} L`, userId }] } },
    });
    return { result: 'UPDATED', case: updated, calc: x.calc };
  }
  const created = await createCase({ ...data, createdById: userId }, x.fills, { action: 'DETECTED', toStatus: status, note: `Excess ${x.calc.excessLitres} L (${x.calc.overRatio}× expected)${x.calc.readingMissing ? '; tank reading missing' : ''}`, userId });
  return { result: 'OPENED', case: created, calc: x.calc };
}

/** Check finished trips of the last `days` days that have fuel on them. */
export async function detectRecent(companyId, { days = 30, userId = null } = {}) {
  const settings = await getFuelOperationalSettings(companyId);
  const since = new Date(Date.now() - days * 864e5);
  const trips = await prisma.trip.findMany({
    where: {
      companyId, deletedAt: null, status: { in: ['DELIVERED', 'OFFLOADED', 'COMPLETED', 'CLOSED'] },
      OR: [{ closedAt: { gte: since } }, { offloadedAt: { gte: since } }, { actualArrival: { gte: since } }, { updatedAt: { gte: since } }],
    },
    select: { id: true },
    take: 500,
  });
  const withFuel = new Set((await prisma.fuelTransaction.findMany({ where: { tripId: { in: trips.map((t) => t.id) } }, select: { tripId: true }, distinct: ['tripId'] })).map((f) => f.tripId));
  const tally = { checked: 0, OPENED: 0, UPDATED: 0, CLOSED: 0, UNCHANGED: 0, SKIPPED: 0, WITHIN_TOLERANCE: 0, failed: 0 };
  for (const t of trips) {
    if (!withFuel.has(t.id)) continue;
    tally.checked += 1;
    try {
      // eslint-disable-next-line no-await-in-loop
      const r = await detectForTrip(t.id, { userId, settings });
      tally[r.result] = (tally[r.result] || 0) + 1;
    } catch { tally.failed += 1; }
  }
  return tally;
}

/** Open a case by hand (statement line, depot dip, GPS gap, or judgement). */
export async function openManualCase(companyId, b, userId) {
  if (!b.tripId) throw ApiError.badRequest('Choose the trip the loss belongs to');
  const trip = await prisma.trip.findFirst({ where: { id: b.tripId, companyId }, select: { id: true } });
  if (!trip) throw ApiError.badRequest('Trip not found in this company');
  const x = await tripLossInputs(b.tripId);
  const litres = n(b.excessLitres);
  if (!(litres > 0)) throw ApiError.badRequest('Enter the litres lost');
  const price = n(b.pricePerLitre) ?? (x.calc.ok ? x.calc.pricePerLitre : null);
  if (!(price > 0)) throw ApiError.badRequest('Enter the price per litre');
  const base = x.calc.ok ? caseData(x) : caseData({ ...x, calc: { readingMissing: true, issuedLitres: x.fills.reduce((s, f) => s + Number(f.litres), 0), currency: b.currency || x.settings.defaultCurrency } });
  const detectedBy = ['STATEMENT', 'DIP', 'GPS', 'MANUAL'].includes(String(b.detectedBy || '').toUpperCase()) ? String(b.detectedBy).toUpperCase() : 'MANUAL';
  const cause = b.cause && LOSS_CAUSES.includes(String(b.cause).toUpperCase()) ? String(b.cause).toUpperCase() : null;
  return createCase({
    ...base, status: 'UNDER_REVIEW', detectedBy, cause,
    excessLitres: round2(litres), pricePerLitre: round2(price), excessAmount: round2(D(litres).mul(D(price))), currency: String(b.currency || base.currency || 'TZS').toUpperCase(),
    evidence: b.evidence || (b.note ? { note: String(b.note).slice(0, 2000) } : null), createdById: userId,
  }, x.fills, { action: 'OPENED_MANUALLY', toStatus: 'UNDER_REVIEW', note: b.note ? String(b.note).slice(0, 500) : `${detectedBy}: ${litres} L`, userId });
}

const isPeriod = (p) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(p || ''));
/** This month (YYYY-MM) in East Africa Time, where the company runs payroll. */
const currentPeriod = (now) => new Date(now.getTime() + 3 * 3600_000).toISOString().slice(0, 7);

/** Who to tell about a case: the driver's user account. */
async function driverUserId(lossCase) {
  if (!lossCase.employeeId) return null;
  const emp = await prisma.employee.findUnique({ where: { id: lossCase.employeeId }, select: { userId: true } }).catch(() => null);
  return emp?.userId || null;
}

/**
 * Move a case through its workflow. Each action is valid only from the
 * statuses in LOSS_ACTIONS and the move is a conditional update, so two
 * people acting at once cannot both win.
 */
export async function applyLossAction(caseId, action, b, user) {
  const rule = LOSS_ACTIONS[action];
  if (!rule) throw ApiError.badRequest('Unknown action');
  const c = await prisma.fuelLossCase.findUnique({ where: { id: caseId } });
  if (!c) throw ApiError.notFound('Fuel loss case not found');
  if (!rule.from.includes(c.status)) throw ApiError.conflict(`This case is ${c.status.toLowerCase().replace(/_/g, ' ')}; ${action.toLowerCase().replace(/_/g, ' ')} is not possible now`);
  const note = b.note ? String(b.note).trim().slice(0, 2000) : null;
  const now = new Date();
  const data = {};
  let autoTo = null;
  switch (action) {
    case 'REVIEW':
      Object.assign(data, { reviewedById: user.id, reviewedAt: now });
      break;
    case 'NOTIFY_DRIVER':
      Object.assign(data, { driverNotifiedAt: now, reviewedById: c.reviewedById || user.id, reviewedAt: c.reviewedAt || now });
      break;
    case 'EXPLAIN': {
      const text = String(b.explanation || '').trim();
      if (text.length < 5) throw ApiError.badRequest('Write the explanation');
      Object.assign(data, { driverExplanation: text.slice(0, 4000), driverRespondedAt: now });
      break;
    }
    case 'CONFIRM': {
      const cause = String(b.cause || c.cause || '').toUpperCase();
      if (!LOSS_CAUSES.includes(cause)) throw ApiError.badRequest('Choose the cause before confirming');
      if (cause === 'MECHANICAL') throw ApiError.badRequest('A mechanical cause goes to the workshop, not to the driver');
      if (cause === 'DATA_ERROR') throw ApiError.badRequest('A data error is waived, not confirmed');
      Object.assign(data, { cause, confirmedById: user.id, confirmedAt: now, decisionNote: note ?? c.decisionNote });
      break;
    }
    case 'WAIVE':
      if (!note) throw ApiError.badRequest('Give the reason for waiving');
      Object.assign(data, { waivedById: user.id, waiveReason: note, cause: b.cause && LOSS_CAUSES.includes(String(b.cause).toUpperCase()) ? String(b.cause).toUpperCase() : c.cause });
      break;
    case 'TO_WORKSHOP':
      Object.assign(data, { cause: 'MECHANICAL', decisionNote: note || 'Sent to the workshop: mechanical cause' });
      break;
    case 'APPROVE':
      if (c.approvedAt) throw ApiError.conflict('Already approved');
      Object.assign(data, { approvedById: user.id, approvedAt: now });
      break;
    case 'SEND_TO_HR': {
      const settings = await getFuelSettings(c.companyId);
      const threshold = settings.approvalThresholdAmount;
      if (threshold != null && Number(c.excessAmount) >= threshold && !c.approvedAt) throw ApiError.badRequest(`Cases of ${threshold} or more need management approval before HR`);
      if (!(Number(c.excessAmount) > 0)) throw ApiError.badRequest('There is no amount to recover');
      Object.assign(data, { readyForHrAt: now });
      // Automatic payroll recovery: the case goes straight into recovery from
      // this month, in the company's default instalments; the next payroll run
      // deducts it. HR can still write it off.
      if (settings.autoRecoverInPayroll) {
        const amount = Number(c.excessAmount);
        const instalments = settings.recoveryInstalments || 1;
        autoTo = 'RECOVERING';
        Object.assign(data, {
          hrAcceptedAt: now, recoveryAmount: round2(amount), instalments, monthlyAmount: round2(D(amount).div(instalments)),
          startPeriod: currentPeriod(now), balance: round2(amount),
        });
      }
      break;
    }
    case 'HR_ACCEPT': {
      const amount = n(b.recoveryAmount) ?? Number(c.excessAmount);
      const instalments = n(b.instalments) ?? 1;
      if (!(amount > 0)) throw ApiError.badRequest('The amount to recover must be above zero');
      if (amount > Number(c.excessAmount)) throw ApiError.badRequest('HR cannot recover more than the case amount');
      if (!(Number.isInteger(instalments) && instalments >= 1 && instalments <= 36)) throw ApiError.badRequest('Instalments must be 1 to 36');
      if (!isPeriod(b.startPeriod)) throw ApiError.badRequest('Start month is YYYY-MM');
      Object.assign(data, {
        hrAcceptedById: user.id, hrAcceptedAt: now, recoveryAmount: round2(amount), instalments, monthlyAmount: round2(D(amount).div(instalments)), startPeriod: b.startPeriod, balance: round2(amount), decisionNote: note ?? c.decisionNote,
      });
      break;
    }
    case 'HR_RETURN':
      if (!note) throw ApiError.badRequest('Tell the fuel team why it is returned');
      Object.assign(data, { readyForHrAt: null, confirmedAt: null, confirmedById: null, approvedAt: null, approvedById: null, decisionNote: note });
      break;
    case 'WRITE_OFF':
      if (!note) throw ApiError.badRequest('Give the reason for writing off');
      Object.assign(data, { writtenOffById: user.id, writeOffReason: note });
      break;
    case 'REOPEN':
      Object.assign(data, { waivedById: null, waiveReason: null });
      break;
    default:
      break;
  }
  const to = autoTo || rule.to || c.status;
  const res = await prisma.fuelLossCase.updateMany({ where: { id: c.id, status: c.status }, data: { ...data, status: to } });
  if (res.count !== 1) throw ApiError.conflict('Someone else has just changed this case; reload it');
  await prisma.fuelLossCaseEvent.create({ data: { caseId: c.id, action, fromStatus: c.status, toStatus: to, note: action === 'EXPLAIN' ? 'Driver explanation added' : autoTo ? [note, `Into payroll recovery automatically: ${data.recoveryAmount} ${c.currency || ''} over ${data.instalments} month(s) from ${data.startPeriod}`.replace(/\s+/g, ' ')].filter(Boolean).join(' · ') : note, userId: user.id } });
  if (action === 'TO_WORKSHOP') {
    // A mechanical cause gets a real job card (idempotent on the case number).
    await import('../workshop/integrations.service.js').then((m) => m.fuelLossToWorkshop(c, user)).catch(() => null);
  }
  if (autoTo === 'RECOVERING') {
    const uid = await driverUserId(c);
    if (uid) {
      await notify({
        userId: uid, type: 'FUEL_LOSS', severity: 'WARNING', title: 'Fuel loss to be recovered from your salary',
        message: `Trip ${c.tripNumber || ''}: ${data.recoveryAmount} ${c.currency || ''} will be deducted through payroll${data.instalments > 1 ? ` in ${data.instalments} monthly instalments of ${data.monthlyAmount}` : ''}, starting ${data.startPeriod}.`.replace(/\s+/g, ' '),
        link: `/fuel?tab=loss&case=${c.id}`,
      }).catch(() => null);
    }
  }
  if (action === 'NOTIFY_DRIVER') {
    const uid = await driverUserId(c);
    if (uid) {
      await notify({
        userId: uid, type: 'FUEL_LOSS', severity: 'WARNING', title: `Fuel used above expected on trip ${c.tripNumber || ''}`.trim(),
        message: `Trip ${c.tripNumber || ''} (${c.horseReg || ''}) used ${Number(c.excessLitres)} L more than expected. Please give your explanation.`, link: `/fuel?tab=loss&case=${c.id}`,
      }).catch(() => null);
    }
  }
  return prisma.fuelLossCase.findUnique({ where: { id: c.id }, include: { transactions: true, recoveries: { orderBy: { createdAt: 'asc' } }, events: { orderBy: { createdAt: 'asc' } } } });
}

/** Record money recovered. The balance never goes below zero; at zero the case is recovered. */
export async function recordRecovery(caseId, b, user) {
  const amount = n(b.amount);
  if (!(amount > 0)) throw ApiError.badRequest('Enter the amount recovered');
  if (!isPeriod(b.period)) throw ApiError.badRequest('Month is YYYY-MM');
  const source = ['PAYROLL', 'CASH', 'MANUAL'].includes(String(b.source || '').toUpperCase()) ? String(b.source).toUpperCase() : 'PAYROLL';
  return prisma.$transaction(async (tx) => {
    const c = await tx.fuelLossCase.findUnique({ where: { id: caseId } });
    if (!c) throw ApiError.notFound('Fuel loss case not found');
    if (c.status !== 'RECOVERING') throw ApiError.conflict('Recovery is recorded only once HR has accepted the case');
    const claimed = await tx.fuelLossCase.updateMany({
      where: { id: c.id, status: 'RECOVERING', balance: { gte: amount } },
      data: { balance: { decrement: amount }, recoveredAmount: { increment: amount } },
    });
    if (claimed.count !== 1) throw ApiError.badRequest(`That is more than the ${Number(c.balance)} still to recover`);
    const after = await tx.fuelLossCase.findUnique({ where: { id: c.id }, select: { balance: true } });
    const balanceAfter = round2(after.balance);
    const row = await tx.fuelLossRecovery.create({
      data: { companyId: c.companyId, caseId: c.id, period: b.period, amount: round2(amount), balanceAfter, source, reference: b.reference ? String(b.reference).slice(0, 120) : null, note: b.note ? String(b.note).slice(0, 500) : null, recordedById: user.id },
    });
    if (balanceAfter <= 0) {
      await tx.fuelLossCase.update({ where: { id: c.id }, data: { status: 'RECOVERED' } });
      await tx.fuelLossCaseEvent.create({ data: { caseId: c.id, action: 'RECOVERED', fromStatus: 'RECOVERING', toStatus: 'RECOVERED', note: 'Fully recovered', userId: user.id } });
    }
    return row;
  });
}

/**
 * What HR should recover in a month: every case being recovered whose plan
 * has started, the instalment (never more than the balance).
 */
export async function hrSchedule(companyId, period) {
  if (!isPeriod(period)) throw ApiError.badRequest('Month is YYYY-MM');
  const cases = await prisma.fuelLossCase.findMany({
    where: { companyId, status: 'RECOVERING', startPeriod: { lte: period }, balance: { gt: 0 } },
    orderBy: [{ driverName: 'asc' }, { number: 'asc' }],
    include: { recoveries: { where: { period }, select: { amount: true } } },
  });
  return cases.map((c) => {
    const already = c.recoveries.reduce((s, r) => s + Number(r.amount), 0);
    const due = Math.max(0, Math.min(Number(c.monthlyAmount || 0), Number(c.balance) + already) - already);
    return {
      caseId: c.id, number: c.number, employeeId: c.employeeId, driverId: c.driverId, driverName: c.driverName, tripNumber: c.tripNumber, horseReg: c.horseReg,
      routeName: c.routeName, excessLitres: Number(c.excessLitres), currency: c.currency, recoveryAmount: Number(c.recoveryAmount), monthlyAmount: Number(c.monthlyAmount),
      balance: Number(c.balance), recordedThisMonth: round2(already), dueThisMonth: round2(due),
    };
  });
}

/**
 * Best-effort check after a trip finishes or its post-trip fuel reading comes
 * in. Runs after the response; any failure is logged, never thrown, so it can
 * never block closing a trip.
 */
export function checkTripFuelLater(tripId) {
  if (!tripId) return;
  setImmediate(async () => {
    try {
      const t = await prisma.trip.findUnique({ where: { id: tripId }, select: { companyId: true } });
      if (!t) return;
      const settings = await getFuelOperationalSettings(t.companyId);
      if (!settings.autoDetectOnClose) return;
      await detectForTrip(tripId, { settings });
    } catch (err) {
      try { const { default: logger } = await import('../../config/logger.js'); logger.warn({ err, tripId }, 'Fuel loss check failed'); } catch { /* no logger */ }
    }
  });
}
