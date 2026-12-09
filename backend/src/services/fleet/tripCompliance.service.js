import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { notify } from '../notification.service.js';
import { getEffectiveRules } from './safetyRules.service.js';

const CLOSEOUT_ELIGIBLE = ['ARRIVED', 'OFFLOADING', 'COMPLETED'];

// The sign-off pipeline, in order. Each entry maps the pending status to the
// stage acted on and the status it advances to.
const PIPELINE = [
  { status: 'AWAITING_DRIVER', stage: 'DRIVER', decision: 'CONFIRMED', next: 'AWAITING_TRACKING' },
  { status: 'AWAITING_TRACKING', stage: 'TRACKING', decision: 'VERIFIED', next: 'AWAITING_TC' },
  { status: 'AWAITING_TC', stage: 'TC', decision: 'REVIEWED', next: 'AWAITING_SHEQ' },
  { status: 'AWAITING_SHEQ', stage: 'SHEQ', decision: 'REVIEWED', next: 'AWAITING_MANAGEMENT' },
  { status: 'AWAITING_MANAGEMENT', stage: 'MANAGEMENT', decision: 'APPROVED', next: 'CLOSED' },
];

const num = (v) => Number(v || 0);

// ── Safety score ─────────────────────────────────────────────────────────────
// Transparent: score = base − Σ(weight × count) per violation type, clamped 0–100.
export function computeScore(violations, rules) {
  const weights = rules.weights || {};
  const counts = {};
  for (const v of violations) {
    if (v.status === 'DISMISSED') continue;
    counts[v.type] = (counts[v.type] || 0) + 1;
  }
  const base = Number(rules.scoreBase || 100);
  const lines = [];
  let deduction = 0;
  for (const [type, count] of Object.entries(counts)) {
    const w = Number(weights[type] || 0);
    const points = w * count;
    deduction += points;
    lines.push({ type, count, weight: w, points });
  }
  const score = Math.max(0, Math.min(100, Math.round(base - deduction)));
  return { score, base, deduction, lines };
}

// Derive violations from tracking pings when GPS data exists. Overspeeding and
// night-driving are inferred from LocationPing (speed + timestamp) — recorded
// telematics only; nothing is invented on the driver's behalf.
async function deriveGpsViolations(trip, compliance, rules) {
  const pings = await prisma.locationPing.findMany({
    where: { tripId: trip.id, speed: { not: null } },
    orderBy: { createdAt: 'asc' },
    select: { gpsLat: true, gpsLng: true, speed: true, createdAt: true },
  }).catch(() => []);
  if (!pings.length) return { created: 0, maxSpeed: null };


  const limit = Number(rules.maxSpeedKph || 80);
  const nightStart = Number(rules.nightStartHour ?? 22);
  const nightEnd = Number(rules.nightEndHour ?? 5);
  const isNight = (d) => { const h = new Date(d).getHours(); return nightStart > nightEnd ? (h >= nightStart || h < nightEnd) : (h >= nightStart && h < nightEnd); };

  const rows = [];
  let nightMinutes = 0;
  let prev = null;
  for (const p of pings) {
    const sp = num(p.speed);
    if (sp > limit) rows.push({ type: 'OVERSPEEDING', recordedValue: sp, allowedLimit: limit, recordedAt: p.createdAt, gpsLat: p.gpsLat, gpsLng: p.gpsLng });
    if (isNight(p.createdAt) && sp > 5 && prev && isNight(prev.createdAt)) {
      nightMinutes += Math.min(30, (new Date(p.createdAt) - new Date(prev.createdAt)) / 60000);
    }
    prev = p;
  }
  const allowedNight = Number(rules.allowedNightMinutes || 0);
  if (nightMinutes > allowedNight) {
    rows.push({ type: 'NIGHT_DRIVING', recordedValue: Math.round(nightMinutes), allowedLimit: allowedNight, durationMinutes: Math.round(nightMinutes), recordedAt: pings[pings.length - 1].createdAt });
  }

  // Lock the compliance record so the "already derived?" check and the insert
  // happen as one step: two refreshes at once derive the violations once.
  // (recompute runs after this commits — it reaches the SHEQ escalation, which
  // locks the same row on its own connection.)
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "TripCompliance" WHERE id = ${compliance.id} FOR UPDATE`;
    const already = await tx.tripViolation.count({ where: { tripId: trip.id, source: 'GPS_IMPORT' } });
    if (already) return { created: 0, maxSpeed: pings.reduce((m, p) => Math.max(m, num(p.speed)), 0) };
    if (rows.length) {
      await tx.tripViolation.createMany({
        data: rows.map((r) => ({
          companyId: trip.companyId, complianceId: compliance.id, tripId: trip.id, vehicleId: trip.vehicleId, driverId: trip.driverId,
          type: r.type, recordedAt: r.recordedAt || null, gpsLat: r.gpsLat ?? null, gpsLng: r.gpsLng ?? null,
          recordedValue: r.recordedValue ?? null, allowedLimit: r.allowedLimit ?? null, durationMinutes: r.durationMinutes ?? null,
          trackingReference: 'GPS', source: 'GPS_IMPORT', status: 'OPEN',
        })),
      });
    }
    return { created: rows.length };
  });
}

// Create/refresh the compliance record for an eligible trip and recompute score.
export async function ensureCompliance(tripId, { deriveGps = true } = {}) {
  const trip = await prisma.trip.findUnique({ where: { id: tripId } });
  if (!trip || trip.deletedAt) throw ApiError.notFound('Trip not found');
  if (!CLOSEOUT_ELIGIBLE.includes(trip.status)) throw ApiError.badRequest('Trip is not yet at closeout stage');

  const rules = await getEffectiveRules(trip.companyId);
  let compliance = await prisma.tripCompliance.findUnique({ where: { tripId } });
  const pod = await prisma.offloadingRecord.findFirst({ where: { tripId, podKey: { not: null } }, select: { id: true } });
  const podStatus = pod ? 'RECEIVED' : 'PENDING';

  if (!compliance) {
    compliance = await prisma.tripCompliance.create({ data: { companyId: trip.companyId, tripId, status: 'AWAITING_DRIVER', podStatus } });
  } else if (compliance.podStatus !== podStatus && compliance.status !== 'CLOSED') {
    await prisma.tripCompliance.update({ where: { id: compliance.id }, data: { podStatus } });
  }

  if (deriveGps) await deriveGpsViolations(trip, compliance, rules).catch(() => {});
  return recompute(compliance.id, rules);
}

// Recompute derived fields (score, totals, max speed) from current violations.
export async function recompute(complianceId, rules = null) {
  const compliance = await prisma.tripCompliance.findUnique({ where: { id: complianceId }, include: { violations: true } });
  if (!compliance) throw ApiError.notFound('Compliance record not found');
  const effective = rules || await getEffectiveRules(compliance.companyId);
  const { score, base, deduction, lines } = computeScore(compliance.violations, effective);
  const maxSpeed = compliance.violations.filter((v) => v.type === 'OVERSPEEDING').reduce((m, v) => Math.max(m, num(v.recordedValue)), 0);
  const active = compliance.violations.filter((v) => v.status !== 'DISMISSED').length;
  const reviewStatus = compliance.status === 'CLOSED' ? 'CLEARED' : active === 0 ? 'CLEARED' : score < 60 ? 'FLAGGED' : 'IN_REVIEW';
  const updated = await prisma.tripCompliance.update({
    where: { id: complianceId },
    data: {
      safetyScore: score, totalViolations: active, maxSpeedKph: maxSpeed || null, reviewStatus,
      scoreBreakdown: { base, deduction, lines, computedAt: new Date().toISOString(), rulesSource: effective.source },
    },
  });
  // V15: high-risk Fleet closeouts automatically surface on the SHEQ desk.
  if (reviewStatus === 'FLAGGED' || active >= 5 || compliance.violations.some((v) => v.status !== 'DISMISSED' && v.type === 'NO_GO_ZONE')) {
    const { autoEscalateTripCompliance } = await import('../sheq/autoEscalation.service.js');
    await autoEscalateTripCompliance(updated).catch(() => {});
  }
  return updated;
}

// ── Sign-off workflow ────────────────────────────────────────────────────────
async function notifyRoles(companyId, roles, payload) {
  const users = await prisma.user.findMany({ where: { role: { in: roles }, companyId }, select: { id: true } }).catch(() => []);
  await Promise.all(users.map((u) => notify({ userId: u.id, type: 'FLEET', ...payload }).catch(() => {})));
}

const NEXT_ROLES = {
  AWAITING_TRACKING: ['TRACKING_OFFICER'],
  // Transport Managers no longer sign off (all approvals rest with the OM).
  AWAITING_TC: ['TRANSPORT_COORDINATOR', 'OPERATIONS_MANAGER'],
  AWAITING_SHEQ: ['SHEQ_OFFICER', 'SHEQ_MANAGER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER'],
  AWAITING_MANAGEMENT: ['OPERATIONS_MANAGER'],
};

export async function signOff(complianceId, actor, { decision, comment, ip, device }, { canFleet }) {
  const compliance = await prisma.tripCompliance.findUnique({ where: { id: complianceId } });
  if (!compliance) throw ApiError.notFound('Compliance record not found');
  if (compliance.status === 'CLOSED') throw ApiError.badRequest('This trip is already closed');
  const step = PIPELINE.find((p) => p.status === compliance.status);
  if (!step) throw ApiError.badRequest('This record is not awaiting a sign-off');

  const role = actor.role;
  const isSuper = role === 'SUPER_ADMIN';
  const allowed = {
    DRIVER: () => role === 'DRIVER' || canFleet('fleet.compliance.close'),
    TRACKING: () => canFleet('fleet.tracking.verify'),
    TC: () => canFleet('fleet.compliance.review') || canFleet('fleet.compliance.close'),
    SHEQ: () => canFleet('fleet.compliance.review') || canFleet('fleet.compliance.close'),
    MANAGEMENT: () => canFleet('fleet.compliance.close'),
  }[step.stage];
  if (!isSuper && !(allowed && allowed())) throw ApiError.forbidden(`You are not authorised for the ${step.stage} sign-off`);

  const returning = String(decision || '').toUpperCase() === 'RETURNED';
  if (returning && step.stage === 'DRIVER') throw ApiError.badRequest('The driver cannot return the record');
  if (returning && (!comment || comment.trim().length < 3)) throw ApiError.badRequest('A reason is required to return the record');

  if (step.stage === 'MANAGEMENT' && !returning) {
    const pod = await prisma.offloadingRecord.findFirst({ where: { tripId: compliance.tripId, podKey: { not: null } }, select: { id: true } });
    if (!pod) throw ApiError.badRequest('Cannot close: Proof of Delivery has not been captured for this trip');
    const priorStages = ['DRIVER', 'TRACKING', 'TC', 'SHEQ'];
    const done = await prisma.tripSignOff.findMany({ where: { complianceId, stage: { in: priorStages }, decision: { not: 'RETURNED' } }, select: { stage: true } });
    const doneStages = new Set(done.map((d) => d.stage));
    const missing = priorStages.filter((s) => !doneStages.has(s));
    if (missing.length) throw ApiError.badRequest(`Cannot close: missing sign-offs (${missing.join(', ')})`);
  }

  const employee = await prisma.employee.findFirst({ where: { userId: actor.id }, select: { id: true } }).catch(() => null);
  const decisionValue = returning ? 'RETURNED' : step.decision;
  const newStatus = returning ? 'RETURNED_FOR_CORRECTION' : step.next;

  const updated = await prisma.$transaction(async (tx) => {
    // Advance only from the status this sign-off was checked against: a second
    // sign-off of the same stage (or any concurrent change) loses with a 409.
    const data = { status: newStatus };
    if (newStatus === 'CLOSED') { data.closedAt = new Date(); data.closedById = actor.id; data.reviewStatus = 'CLEARED'; }
    const moved = await tx.tripCompliance.updateMany({ where: { id: complianceId, status: compliance.status }, data });
    if (moved.count !== 1) throw ApiError.conflict('This closeout was signed by someone else — reload and try again');
    await tx.tripSignOff.create({
      data: {
        companyId: compliance.companyId, complianceId, tripId: compliance.tripId, stage: step.stage, decision: decisionValue,
        userId: actor.id, employeeId: employee?.id || null, role, comment: comment || null, ipAddress: ip || null, device: device || null,
      },
    });
    return tx.tripCompliance.findUnique({ where: { id: complianceId } });
  });

  await logActivity({ userId: actor.id, action: returning ? 'RETURN' : 'APPROVE', entity: 'TripCompliance', entityId: complianceId, metadata: { stage: step.stage, status: newStatus }, ipAddress: ip });

  const trip = await prisma.trip.findUnique({ where: { id: compliance.tripId }, select: { number: true, driverId: true } }).catch(() => null);
  const link = `/fleet/closeout/${complianceId}`;
  if (returning) {
    const dp = trip?.driverId ? await prisma.driverProfile.findUnique({ where: { id: trip.driverId }, select: { userId: true } }).catch(() => null) : null;
    if (dp?.userId) await notify({ userId: dp.userId, type: 'FLEET', title: 'Trip closeout returned', message: `Trip ${trip?.number || ''} was returned for correction: ${comment}`, link }).catch(() => {});
  } else if (NEXT_ROLES[newStatus]) {
    await notifyRoles(compliance.companyId, NEXT_ROLES[newStatus], { title: 'Trip closeout awaiting you', message: `Trip ${trip?.number || ''} is awaiting your sign-off.`, link });
  }
  return updated;
}

export async function reopen(complianceId, actor, reason, { canFleet }) {
  const compliance = await prisma.tripCompliance.findUnique({ where: { id: complianceId } });
  if (!compliance) throw ApiError.notFound('Compliance record not found');
  if (compliance.status !== 'CLOSED') throw ApiError.badRequest('Only a closed record can be reopened');
  if (actor.role !== 'SUPER_ADMIN' && !canFleet('fleet.compliance.reopen')) throw ApiError.forbidden('Not authorised to reopen closeouts');
  if (!reason || reason.trim().length < 3) throw ApiError.badRequest('A reason is required to reopen a closed record');
  const updated = await prisma.tripCompliance.update({
    where: { id: complianceId },
    data: { status: 'AWAITING_MANAGEMENT', reopenReason: reason, reopenedById: actor.id, closedAt: null, closedById: null },
  });
  await logActivity({ userId: actor.id, action: 'REOPEN', entity: 'TripCompliance', entityId: complianceId, metadata: { reason } });
  return updated;
}

export default { ensureCompliance, recompute, signOff, reopen, computeScore, CLOSEOUT_ELIGIBLE };
