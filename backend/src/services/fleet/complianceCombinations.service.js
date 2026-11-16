/*
 * Full compliance: every truck as the combination it runs in — the truck,
 * the trailer hooked to it, and its driver — and whether that combination
 * could go on a local trip and on a transit trip today.
 *
 * One combination per truck. Its status:
 *   INCOMPLETE     no trailer hooked, or no driver assigned — it cannot run as a set
 *   NOT_COMPLIANT  a required document of any of the three is expired, missing or rejected
 *   EXPIRING       nothing is out, but something runs out within its alert window
 *   COMPLIANT      everything required is in date
 * Readiness is the share of the three's required documents that are in date
 * and not about to run out. Local and transit verdicts come from the same gate
 * dispatch applies (evaluateTripCompliance), run against one snapshot of the
 * documents so ~600 trucks × 2 operations cost no extra queries.
 */
import prisma from '../../config/prisma.js';
import {
  buildComplianceAssetRows, buildComplianceDriverRows, evaluateTripCompliance, loadComplianceReadinessContext,
} from './compliance.service.js';

export const COMBINATION_STATUSES = ['COMPLIANT', 'EXPIRING', 'NOT_COMPLIANT', 'INCOMPLETE'];
const OUT = new Set(['EXPIRED', 'MISSING', 'REJECTED']);
const OWNER_WORD = { VEHICLE: 'Truck', TRAILER: 'Trailer', DRIVER: 'Driver' };

/** The required documents of the parts present, each tagged with whose it is. */
export function combinationItems({ truck, trailer, driver }) {
  return [['VEHICLE', truck], ['TRAILER', trailer], ['DRIVER', driver]]
    .filter(([, row]) => row)
    .flatMap(([ownerType, row]) => (row.items || []).filter((i) => i.required !== false).map((i) => ({ ...i, ownerType })));
}

/** What is wrong, worst first, in words: "Trailer Insurance (Expired)", "Driver PDP (14 days)". */
export function combinationIssues(items) {
  const rank = { EXPIRED: 0, REJECTED: 1, MISSING: 2, EXPIRING: 3 };
  return items
    .filter((i) => i.status in rank)
    .sort((a, b) => rank[a.status] - rank[b.status] || (a.daysLeft ?? 0) - (b.daysLeft ?? 0))
    .map((i) => {
      const label = String(i.label || i.typeCode || '').replace(/\s+expiry$/i, '');
      const state = i.status === 'EXPIRING' ? `${i.daysLeft} days` : i.status === 'MISSING' ? 'Missing' : i.status === 'REJECTED' ? 'Rejected' : 'Expired';
      return { ownerType: i.ownerType, typeCode: i.typeCode, status: i.status, daysLeft: i.daysLeft ?? null, text: `${OWNER_WORD[i.ownerType]} ${label} (${state})` };
    });
}

/** The combination's status and readiness, from its parts. */
export function combinationStatus({ truck, trailer, driver }) {
  const items = combinationItems({ truck, trailer, driver });
  const inDate = items.filter((i) => ['VALID', 'UNVERIFIED'].includes(i.status)).length;
  const readiness = items.length ? Math.round((inDate / items.length) * 100) : 100;
  let status = 'COMPLIANT';
  if (!trailer || !driver) status = 'INCOMPLETE';
  else if (items.some((i) => OUT.has(i.status))) status = 'NOT_COMPLIANT';
  else if (items.some((i) => i.status === 'EXPIRING')) status = 'EXPIRING';
  const dated = [truck, trailer, driver].filter((r) => r?.nextExpiryDate).sort((a, b) => new Date(a.nextExpiryDate) - new Date(b.nextExpiryDate));
  return {
    status, readiness, issues: combinationIssues(items),
    nextExpiryDate: dated[0]?.nextExpiryDate || null, nextExpiryDays: dated[0]?.nextExpiryDays ?? null,
  };
}

/** The headline figures for the page. */
export function summarizeCombinations(rows = []) {
  const count = (fn) => rows.filter(fn).length;
  const total = rows.length;
  const pct = (n) => (total ? Math.round((n / total) * 1000) / 10 : 0);
  const byStatus = Object.fromEntries(COMBINATION_STATUSES.map((s) => [s, count((r) => r.status === s)]));
  const localReady = count((r) => r.local?.eligible);
  const transitReady = count((r) => r.transit?.eligible);
  const bad = (part) => count((r) => r[part] && OUT.has(r[part].status));
  return {
    total, ...byStatus,
    percent: Object.fromEntries(COMBINATION_STATUSES.map((s) => [s, pct(byStatus[s])])),
    readinessPercent: pct(byStatus.COMPLIANT),
    local: { ready: localReady, percent: pct(localReady) },
    transit: { ready: transitReady, percent: pct(transitReady) },
    nonCompliantBy: {
      trucks: { count: bad('truck'), percent: pct(bad('truck')) },
      trailers: { count: bad('trailer'), percent: pct(bad('trailer')) },
      drivers: { count: bad('driver'), percent: pct(bad('driver')) },
    },
  };
}

const verdict = (r) => ({
  eligible: r.eligible,
  passed: r.checked.filter((c) => c.status === 'OK').length,
  total: r.checked.length,
  blockers: r.blockers.map((b) => b.message),
});

export async function buildComplianceCombinations(companyId) {
  // The ids first (cheap), so the gate's document snapshot can load while
  // the compliance rows are built, instead of after them.
  const [vehicleIds, trailerIds, profiles, setting] = await Promise.all([
    prisma.vehicle.findMany({ where: { companyId, deletedAt: null }, select: { id: true } }).then((r) => r.map((x) => x.id)).catch(() => []),
    prisma.trailer.findMany({ where: { companyId, deletedAt: null }, select: { id: true } }).then((r) => r.map((x) => x.id)).catch(() => []),
    prisma.driverProfile.findMany({ where: { companyId, deletedAt: null, isActive: true } }).catch(() => []),
    prisma.fleetSetting.findUnique({ where: { companyId } }).catch(() => null),
  ]);
  const [trucks, trailers, drivers, context] = await Promise.all([
    buildComplianceAssetRows({ companyId, ownerType: 'VEHICLE' }),
    buildComplianceAssetRows({ companyId, ownerType: 'TRAILER' }),
    buildComplianceDriverRows({ companyId }),
    // One snapshot of every document the gate will read.
    loadComplianceReadinessContext({ companyId, setting, drivers: profiles, vehicleIds, trailerIds }),
  ]);
  const trailerOf = new Map();
  for (const t of trailers) if (t.hookedTruckId && !trailerOf.has(t.hookedTruckId)) trailerOf.set(t.hookedTruckId, t);
  const driverOf = new Map();
  for (const d of drivers) if (d.vehicleId && !driverOf.has(d.vehicleId)) driverOf.set(d.vehicleId, d);

  const rows = [];
  for (const truck of trucks) {
    const trailer = trailerOf.get(truck.id) || null;
    const driver = driverOf.get(truck.id) || null;
    const args = { companyId, vehicleId: truck.id, trailerId: trailer?.id || null, driverId: driver?.id || null, gate: 'PREVIEW', writeAudit: false, context };
    const [local, transit] = await Promise.all([
      evaluateTripCompliance({ ...args, operation: 'LOCAL' }),
      evaluateTripCompliance({ ...args, operation: 'TRANSIT' }),
    ]);
    const part = (row, extra) => (row ? { id: row.id, status: row.overallStatus, percent: row.compliancePercent ?? null, ...extra } : null);
    rows.push({
      id: truck.id,
      truck: part(truck, { registrationNumber: truck.registrationNumber, make: truck.make, model: truck.model }),
      trailer: part(trailer, { registrationNumber: trailer?.registrationNumber, trailerType: trailer?.trailerType || null }),
      driver: part(driver, { name: driver?.name, phone: driver?.phone || null }),
      coordinatorName: truck.coordinatorName || driver?.coordinatorName || null,
      local: verdict(local),
      transit: verdict(transit),
      // The furthest the combination could go today.
      operation: transit.eligible ? 'TRANSIT' : local.eligible ? 'LOCAL' : 'NONE',
      ...combinationStatus({ truck, trailer, driver }),
    });
  }
  return { rows, summary: summarizeCombinations(rows), generatedAt: new Date().toISOString() };
}

export default { buildComplianceCombinations, combinationStatus, combinationIssues, summarizeCombinations };
