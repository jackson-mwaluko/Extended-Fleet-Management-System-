/*
 * Workshop & Stores phase 4: the workshop's links to the other departments.
 * Every link reuses the one job intake (createWorkshopJob), whose
 * (source, sourceRef) check makes each request idempotent, so a record can
 * never open two job cards.
 *
 *  - SHEQ: an NCR, a corrective action or a failed inspection finding on a
 *    truck opens a workshop request; SHEQ must release it (sheqReleaseRequired).
 *  - Compliance: a failed inspection or roadworthiness check opens a job; when a
 *    linked repair is released, Compliance is told so certification can go on.
 *  - Insurance: when a job on a live claim is released, the claim handlers hear
 *    the final repair cost (the claim reads the job's costs and estimate).
 *  - Fuel: "send to workshop" on a fuel-loss case opens a job; a daily sweep
 *    flags trucks whose km/L is well below the fleet's; workshop fuel (road
 *    tests, engine runs) is recorded against the job, apart from trip fuel.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import logger from '../../config/logger.js';
import { notify } from '../notification.service.js';
import { companyUsers } from '../approvals/chain.service.js';
import { createWorkshopJob } from './intake.service.js';
import { WORKSHOP_LEADS, jobCardSettings } from './jobCard.service.js';

export const SHEQ_SOURCES = { NCR: 'SHEQ_NCR', CORRECTIVE_ACTION: 'SHEQ_CORRECTIVE_ACTION', INSPECTION_FINDING: 'SHEQ_INSPECTION' };
export const COMPLIANCE_ROLES = ['COMPLIANCE_MANAGER', 'COMPLIANCE_OFFICER'];
const CLAIM_ROLES = ['COMPLIANCE_MANAGER', 'COMPLIANCE_OFFICER', 'FINANCE_MANAGER'];
const FUEL_WATCH = ['OPERATIONS_MANAGER', 'TRANSPORT_MANAGER'];
/** Sources whose repair Compliance waits on before it re-inspects or certifies. */
export const COMPLIANCE_SOURCES = ['COMPLIANCE', 'SHEQ_INSPECTION', 'ROAD_PATROL'];
const OPS_ROLES = ['OPERATIONS_MANAGER', 'TRANSPORT_MANAGER'];
const DAY_MS = 864e5;
const dayText = (d) => new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
export const FUEL_PURPOSES = ['TRIP', 'WORKSHOP'];
const EXCESSIVE_BELOW = 0.25;

/** SHEQ severities (MINOR/MODERATE/SERIOUS/CRITICAL) as workshop severities. */
export function workshopSeverity(s) {
  const v = String(s || '').toUpperCase();
  if (v === 'CRITICAL' || v === 'MAJOR') return 'CRITICAL';
  if (v === 'SERIOUS' || v === 'HIGH') return 'HIGH';
  if (v === 'MINOR' || v === 'LOW') return 'LOW';
  return 'MEDIUM';
}

async function tellRoles(companyId, roles, payload, extra = []) {
  const ids = [...new Set([...(await companyUsers(companyId, roles).catch(() => [])).map((u) => u.id), ...extra].filter(Boolean))];
  for (const userId of ids) await notify({ userId, type: 'FLEET', severity: 'ACTION_REQUIRED', ...payload }).catch(() => null);
  return ids.length;
}

async function tellWorkshop(job, title, message) {
  await tellRoles(job.companyId, WORKSHOP_LEADS, { title, message, link: '/workshop/issues' });
}

/* ── SHEQ → Workshop ──────────────────────────────────────────────────── */

/** What a SHEQ record says about the truck, ready for the job intake. */
async function sheqSource(kind, id) {
  if (kind === 'NCR') {
    const n = await prisma.sheqQualityNcr.findUnique({ where: { id } });
    if (!n) throw ApiError.notFound('NCR not found');
    return { companyId: n.companyId, ref: n.ncrNumber, vehicleId: n.relatedVehicleId, tripId: n.relatedTripId, driverId: n.relatedDriverId, severity: n.severity, text: n.nonconformity, label: `NCR ${n.ncrNumber}` };
  }
  if (kind === 'CORRECTIVE_ACTION') {
    const a = await prisma.correctiveAction.findUnique({ where: { id } });
    if (!a) throw ApiError.notFound('Corrective action not found');
    const report = a.reportId ? await prisma.serviceReport.findUnique({ where: { id: a.reportId }, select: { relatedVehicleId: true, severity: true } }).catch(() => null) : null;
    return { companyId: a.companyId, ref: a.actionNumber, vehicleId: report?.relatedVehicleId || null, severity: a.priority || report?.severity, text: a.description, label: `corrective action ${a.actionNumber}` };
  }
  if (kind === 'INSPECTION_FINDING') {
    const f = await prisma.inspectionFinding.findUnique({ where: { id }, include: { inspection: true } });
    if (!f) throw ApiError.notFound('Inspection finding not found');
    if (f.result !== 'FAIL') throw ApiError.badRequest('Only a failed inspection item goes to the workshop');
    const report = f.serviceReportId ? await prisma.serviceReport.findUnique({ where: { id: f.serviceReportId }, select: { relatedVehicleId: true } }).catch(() => null) : null;
    return {
      companyId: f.inspection.companyId, ref: f.id, vehicleId: report?.relatedVehicleId || null, severity: f.severity,
      text: `${f.itemText}${f.comment ? `: ${f.comment}` : ''}`, label: `inspection ${f.inspection.inspectionNumber}`,
    };
  }
  throw ApiError.badRequest('Send an NCR, a corrective action or a failed inspection item');
}

/**
 * Open (or find) the workshop request for a SHEQ record. The truck comes from
 * the record when it names one, else from the request. SHEQ releases the repair.
 */
export async function sheqWorkshopRequest(kind, id, input = {}, actor) {
  const k = String(kind || '').toUpperCase();
  const src = await sheqSource(k, id);
  const vehicleId = input.vehicleId || src.vehicleId;
  if (!vehicleId) throw ApiError.badRequest('Choose the truck that needs the repair');
  const severity = workshopSeverity(src.severity);
  const critical = severity === 'CRITICAL';
  const { job, created } = await createWorkshopJob({
    companyId: src.companyId, vehicleId,
    description: String(input.description || src.text || '').trim() || `Repair raised from ${src.label}`,
    defect: src.text, category: input.category || 'SHEQ', severity,
    operationalImpact: input.operationalImpact || (critical ? 'GROUNDED' : severity === 'HIGH' ? 'RESTRICTED' : 'MONITOR'),
    safetyCritical: input.safetyCritical ?? (critical || severity === 'HIGH'), sheqReleaseRequired: true,
    source: SHEQ_SOURCES[k], sourceRef: src.ref, sourceTripId: src.tripId || null, sourceDriverId: src.driverId || null,
    createdById: actor?.id || null, createdByRole: actor?.role || null,
  });
  if (created) await tellWorkshop(job, `New SHEQ repair: ${job.jobNumber}`, `Raised from ${src.label}. SHEQ must test and release the truck after the repair.`);
  return { job, created, source: SHEQ_SOURCES[k], sourceRef: src.ref };
}

/** The job cards raised from these SHEQ records: { [sourceRef]: { id, jobNumber, status } }. */
export async function jobsForSources(companyId, source, refs = []) {
  const list = [...new Set(refs.filter(Boolean))];
  if (!list.length) return {};
  const rows = await prisma.workshopJob.findMany({ where: { ...(companyId ? { companyId } : {}), source, sourceRef: { in: list } }, select: { id: true, jobNumber: true, status: true, sourceRef: true } });
  return Object.fromEntries(rows.map((r) => [r.sourceRef, { id: r.id, jobNumber: r.jobNumber, status: r.status }]));
}

/* ── Compliance → Workshop ────────────────────────────────────────────── */

/** A failed inspection or roadworthiness check: open the repair on the truck. */
export async function complianceWorkshopRequest(input = {}, actor) {
  const vehicle = input.vehicleId ? await prisma.vehicle.findUnique({ where: { id: input.vehicleId }, select: { id: true, companyId: true } }) : null;
  if (!vehicle) throw ApiError.badRequest('Choose the truck');
  const defect = String(input.defect || '').trim();
  if (!defect) throw ApiError.badRequest('Say what failed the inspection');
  let ref = null; let label = 'compliance inspection';
  if (input.documentId) {
    const doc = await prisma.complianceDocument.findUnique({ where: { id: input.documentId }, select: { id: true, vehicleId: true, typeCode: true, kind: true } });
    if (!doc || doc.vehicleId !== vehicle.id) throw ApiError.badRequest('That compliance document is not on this truck');
    ref = `DOC:${doc.id}`; label = `${String(doc.typeCode || doc.kind || 'inspection').replace(/_/g, ' ').toLowerCase()}`;
  } else if (input.patrolId) {
    ref = `PATROL:${input.patrolId}`; label = 'road patrol inspection';
  }
  const blocks = input.blocksTrip !== false;
  const { job, created } = await createWorkshopJob({
    companyId: vehicle.companyId, vehicleId: vehicle.id, description: `${label}: ${defect}`, defect, category: 'COMPLIANCE',
    severity: blocks ? 'HIGH' : 'MEDIUM', operationalImpact: input.operationalImpact || (blocks ? 'TRIP_BLOCKER' : 'MONITOR'),
    safetyCritical: !!input.safetyCritical, source: 'COMPLIANCE', sourceRef: ref,
    createdById: actor?.id || null, createdByRole: actor?.role || null,
  });
  if (created) await tellWorkshop(job, `Compliance repair: ${job.jobNumber}`, `Failed ${label}: ${defect}. Compliance is told when the truck is released.`);
  return { job, created };
}

/** The truck's inspection or certificate documents that are expired or not verified (what Compliance follows up). */
async function inspectionGaps(vehicleId, now = new Date()) {
  return prisma.complianceDocument.findMany({
    where: { vehicleId, kind: { in: ['INSPECTION', 'SAFETY_STICKER', 'SPEED_LIMITER'] }, OR: [{ expiryDate: { lt: now } }, { verificationStatus: { in: ['REJECTED'] } }] },
    select: { id: true, typeCode: true, kind: true, expiryDate: true }, take: 10,
  }).catch(() => []);
}

/* ── After a job is released (called from sheqDecideJob) ──────────────── */

export async function onJobReleased(job) {
  if (!job?.id) return null;
  const out = { compliance: 0, insurance: 0 };
  try {
    const reg = (await prisma.vehicle.findUnique({ where: { id: job.vehicleId }, select: { registrationNumber: true } }).catch(() => null))?.registrationNumber || 'The truck';
    const gaps = await inspectionGaps(job.vehicleId);
    if (COMPLIANCE_SOURCES.includes(job.source) || gaps.length) {
      const what = gaps.length ? ` Still to clear: ${gaps.map((g) => String(g.typeCode || g.kind).replace(/_/g, ' ').toLowerCase()).join(', ')}.` : '';
      out.compliance = await tellRoles(job.companyId, COMPLIANCE_ROLES, {
        title: `${reg}: repair done · ${job.jobNumber}`,
        message: `The workshop repair was tested and released. Continue the inspection or certification.${what}`,
        link: `/fleet/vehicles/${job.vehicleId}`,
      });
    }
    // A road patrol finding: the officer who found it checks the fix.
    if (job.source === 'ROAD_PATROL' && job.sourceRef) {
      const insp = await prisma.roadPatrolInspection.findUnique({ where: { id: job.sourceRef }, select: { officerId: true } }).catch(() => null);
      if (insp?.officerId) {
        await notify({ userId: insp.officerId, type: 'FLEET', severity: 'INFO', title: `${reg}: your road patrol finding was repaired`, message: `${job.jobNumber} was tested and released. Verify the fix on the next stop.`, link: '/fleet/roadpatrol' }).catch(() => null);
        out.patrol = 1;
      }
    }
    const claim = await prisma.insuranceClaim.findFirst({ where: { workshopJobId: job.id, deletedAt: null, status: { notIn: ['CLOSED', 'REJECTED', 'WITHDRAWN', 'CANCELLED'] } }, select: { id: true, number: true, createdById: true } }).catch(() => null);
    if (claim) {
      const fresh = await prisma.workshopJob.findUnique({ where: { id: job.id }, select: { totalCost: true, currency: true } }).catch(() => null);
      out.insurance = await tellRoles(job.companyId, CLAIM_ROLES, {
        title: `Insured repair finished · ${claim.number}`,
        message: `${reg}: ${job.jobNumber} was released. Final repair cost ${fresh?.currency || ''} ${Number(fresh?.totalCost || 0).toLocaleString()}. Send the invoice to the insurer and record the settlement.`.replace(/\s+/g, ' '),
        link: `/compliance/insurance?claim=${claim.id}`,
      }, [claim.createdById]);
    }
  } catch (err) {
    logger.warn({ err: err.message, job: job.id }, 'Release follow-ups not sent');
  }
  return out;
}

/* ── Fuel ─────────────────────────────────────────────────────────────── */

/** "Send to workshop" on a fuel-loss case: a mechanical cause gets a job card. */
export async function fuelLossToWorkshop(c, actor) {
  if (!c?.vehicleId) return null;
  const { job, created } = await createWorkshopJob({
    companyId: c.companyId, vehicleId: c.vehicleId,
    description: `High fuel use on trip ${c.tripNumber || ''}: ${Number(c.excessLitres || 0)} L above expected. Check injectors, leaks, filters and air intake.`.replace(/\s+/g, ' '),
    defect: 'Abnormal fuel consumption', category: 'FUEL_SYSTEM', severity: 'MEDIUM', operationalImpact: 'MONITOR',
    source: 'FUEL_LOSS', sourceRef: c.number, sourceTripId: c.tripId || null, createdById: actor?.id || null, createdByRole: actor?.role || null,
  });
  if (created) await tellWorkshop(job, `Fuel system check: ${job.jobNumber}`, `Fuel-loss case ${c.number} was sent to the workshop as a mechanical cause.`);
  return job;
}

/** Trucks whose km/L is EXCESSIVE_BELOW under the fleet's (pure, for the tests). */
export function abnormalTrucks(rows = [], fleetKmPerL = null) {
  if (!(fleetKmPerL > 0)) return [];
  return rows.filter((r) => r.kmPerL != null && r.kmPerL > 0 && r.kmPerL < fleetKmPerL * (1 - EXCESSIVE_BELOW));
}

/** Daily: tell the workshop and fleet managers about trucks using too much fuel (once a week per truck). */
export async function runFuelAbnormalSweep({ now = new Date() } = {}) {
  const { efficiency } = await import('../fuel/efficiency.service.js');
  const companies = await prisma.company.findMany({ where: { deletedAt: null, isActive: true }, select: { id: true } }).catch(() => []);
  let flagged = 0;
  for (const { id: companyId } of companies) {
    const eff = await efficiency(companyId, { from: new Date(now.getTime() - 30 * 864e5), to: now, groupBy: 'vehicle' }).catch(() => null);
    const bad = abnormalTrucks(eff?.rows || [], eff?.total?.kmPerL ?? null);
    if (!bad.length) continue;
    const users = [...new Set([...(await companyUsers(companyId, [...WORKSHOP_LEADS, ...FUEL_WATCH]).catch(() => [])).map((u) => u.id)])];
    for (const r of bad) {
      flagged += 1;
      for (const userId of users) {
        await notify({
          userId, type: 'FLEET', severity: 'WARNING', title: `High fuel use: ${r.label || 'a truck'}`,
          message: `${r.kmPerL} km/L over the last 30 days against the fleet's ${eff.total.kmPerL}. Investigate, and open a workshop check if it is mechanical.`,
          link: `/fuel?tab=insights&vehicle=${r.key}`, onceSince: new Date(now.getTime() - 7 * 864e5),
        }).catch(() => null);
      }
    }
  }
  return { flagged };
}

/** Fuel used by the workshop on a job (road tests, engine runs): kept apart from trip fuel. */
export async function recordWorkshopFuel(job, input = {}, actor) {
  const litres = Number(input.litres);
  const price = Number(input.pricePerLitre);
  if (!(litres > 0)) throw ApiError.badRequest('Enter the litres');
  if (!input.depotId && (!(price >= 0) || input.pricePerLitre === '' || input.pricePerLitre == null)) throw ApiError.badRequest('Enter the price per litre');
  if (job.status === 'RELEASED') throw ApiError.badRequest('This job card is closed');
  // From the company's own depot: stock out at average cost (the price comes from the depot).
  if (input.depotId) {
    const { issueFuel } = await import('../finance/fuelDepot.service.js');
    const out = await issueFuel({ companyId: job.companyId, depotId: input.depotId, litres, vehicleId: job.vehicleId, odometer: input.odometer != null && input.odometer !== '' ? Number(input.odometer) : null, reference: job.jobNumber, note: `Workshop fuel · ${job.jobNumber}`, userId: actor.id, purpose: 'WORKSHOP', workshopJobId: job.id });
    return out.transaction;
  }
  const row = await prisma.fuelTransaction.create({ data: {
    companyId: job.companyId, vehicleId: job.vehicleId, litres, pricePerLitre: price, totalAmount: Math.round(litres * price * 100) / 100,
    currency: input.currency || job.currency || 'TZS', stationName: input.stationName || null, odometer: input.odometer != null && input.odometer !== '' ? Number(input.odometer) : null,
    paymentMethod: input.paymentMethod || null, supplierName: input.supplierName || null,
    purpose: 'WORKSHOP', workshopJobId: job.id, filledAt: input.filledAt ? new Date(input.filledAt) : new Date(), createdById: actor.id,
  } });
  return row;
}

export async function removeWorkshopFuel(job, fuelId) {
  // Depot issues are reconciled stock movements: they are reversed in the depot, not deleted here.
  const res = await prisma.fuelTransaction.deleteMany({ where: { id: fuelId, workshopJobId: job.id, purpose: 'WORKSHOP', reconciled: false } });
  if (!res.count) throw ApiError.notFound('Fuel line not found, or already reconciled');
  return true;
}

/* ── Road patrol and roadside assistance ──────────────────────────────── */

/** How a road patrol finding affects the truck (pure, for the tests). */
export function patrolImpact(insp = {}) {
  if (insp.escalated || insp.recommendation === 'STOP_ESCALATE' || insp.outcome === 'ESCALATED') return 'GROUNDED';
  if (insp.roadworthy === false) return 'TRIP_BLOCKER';
  return 'MONITOR';
}

/** An unroadworthy or mechanical road patrol finding opens a job card (once per inspection). */
export async function roadPatrolToWorkshop(insp, vehicle, trip, actor) {
  if (!insp?.id || !vehicle?.id || !(insp.roadworthy === false || insp.mechanicalConcern)) return null;
  const impact = patrolImpact(insp);
  const text = String(insp.observedViolation || insp.issueText || insp.observations || 'Road patrol found a mechanical problem').slice(0, 1500);
  const { job, created } = await createWorkshopJob({
    companyId: vehicle.companyId, vehicleId: vehicle.id, description: `Road patrol finding: ${text}`, defect: text, category: 'ROAD_PATROL',
    severity: impact === 'GROUNDED' ? 'CRITICAL' : impact === 'TRIP_BLOCKER' ? 'HIGH' : 'MEDIUM', operationalImpact: impact,
    safetyCritical: impact !== 'MONITOR', source: 'ROAD_PATROL', sourceRef: insp.id, sourceTripId: trip?.id || insp.tripId || null, sourceDriverId: insp.driverId || null,
    createdById: actor?.id || null, createdByRole: actor?.role || null,
  });
  if (created) {
    await tellRoles(vehicle.companyId, [...WORKSHOP_LEADS, ...OPS_ROLES], {
      title: `Road patrol repair: ${job.jobNumber} · ${vehicle.registrationNumber || ''}`.trim(),
      message: `${impact === 'MONITOR' ? 'Mechanical concern' : impact === 'GROUNDED' ? 'Truck stopped' : 'Not roadworthy: no new trips until repaired'}. ${text}`,
      link: '/workshop/issues', severity: impact === 'MONITOR' ? 'ACTION_REQUIRED' : 'CRITICAL',
    });
  }
  return job;
}

const ASSIST_IMPACT = { BREAKDOWN: 'GROUNDED', TYRE: 'TRIP_BLOCKER', MECHANICAL: 'RESTRICTED' };

/**
 * A driver's (or patrol officer's) request for roadside help with a breakdown, a tyre or
 * a mechanical fault opens a breakdown job card tied to the trip. An open breakdown job
 * on the same truck from the last day is used instead of opening a second one.
 */
export async function assistanceToWorkshop(row, vehicle, trip, actor) {
  const type = String(row?.assistanceType || '').toUpperCase();
  if (!ASSIST_IMPACT[type] || !vehicle?.id) return null;
  const recent = await prisma.workshopJob.findFirst({
    where: { companyId: vehicle.companyId, vehicleId: vehicle.id, source: { in: ['BREAKDOWN', 'ROADSIDE_ASSISTANCE'] }, status: { not: 'RELEASED' }, createdAt: { gte: new Date(Date.now() - DAY_MS) } },
    orderBy: { createdAt: 'desc' },
  }).catch(() => null);
  if (recent) return { job: recent, created: false };
  const location = String(row.locationText || 'the roadside').slice(0, 200);
  const what = String(row.description || type.toLowerCase()).slice(0, 1500);
  const { job, created } = await createWorkshopJob({
    companyId: vehicle.companyId, vehicleId: vehicle.id, description: `${type === 'BREAKDOWN' ? 'Breakdown' : type === 'TYRE' ? 'Tyre problem' : 'Mechanical fault'} at ${location}: ${what}`,
    defect: what, category: type === 'TYRE' ? 'TYRES' : 'BREAKDOWN', severity: type === 'MECHANICAL' ? 'MEDIUM' : 'HIGH', operationalImpact: ASSIST_IMPACT[type],
    source: 'ROADSIDE_ASSISTANCE', sourceRef: row.id, sourceTripId: trip?.id || row.tripId || null, sourceDriverId: row.driverId || null,
    createdById: actor?.id || null, createdByRole: actor?.role || null,
  });
  if (created) {
    const breakdown = { location, reportedAt: new Date().toISOString(), tripId: trip?.id || row.tripId || null, tripNumber: trip?.number || null, roadside: false, garage: null, estimatedCost: null, currency: 'TZS', purchaseRequisitionId: null, assistanceRef: row.reference || null, note: `Raised from roadside assistance ${row.reference || ''}`.trim() };
    await prisma.workshopJob.update({ where: { id: job.id }, data: { breakdown } }).catch(() => null);
    if (type === 'BREAKDOWN') await prisma.vehicle.update({ where: { id: vehicle.id }, data: { status: 'BREAKDOWN' } }).catch(() => null);
    await tellRoles(vehicle.companyId, [...WORKSHOP_LEADS, ...OPS_ROLES], {
      title: `${type === 'BREAKDOWN' ? 'Breakdown' : 'Roadside repair'}: ${job.jobNumber} · ${vehicle.registrationNumber || ''}`.trim(),
      message: `${location}${trip?.number ? ` · trip ${trip.number}` : ''}: ${what}`, link: '/workshop/issues', severity: type === 'BREAKDOWN' ? 'CRITICAL' : 'ACTION_REQUIRED',
    });
  }
  return { job, created };
}

/* ── Expected completion (ETA) ────────────────────────────────────────── */

/** The words for an ETA change (pure, for the tests). */
export function etaMessage(job, before, after, reg = null) {
  const truck = reg || job.jobNumber;
  if (!after) return { title: `ETA cleared · ${truck}`, message: `${job.jobNumber}: the workshop no longer gives a date for this truck.` };
  if (!before) return { title: `Expected back ${dayText(after)} · ${truck}`, message: `${job.jobNumber}: the workshop expects the truck ready on ${dayText(after)}.` };
  const later = new Date(after) > new Date(before);
  return { title: `ETA ${later ? 'moved out' : 'brought forward'} · ${truck}`, message: `${job.jobNumber}: now expected ready on ${dayText(after)} (was ${dayText(before)}).` };
}

/** Days a truck has been in the workshop (for the release notice). */
export function daysIn(job, now = new Date()) {
  return Math.max(0, Math.round(((job.releasedAt ? new Date(job.releasedAt) : now) - new Date(job.createdAt)) / DAY_MS * 10) / 10);
}

/** Daily: job cards past their ETA, to the workshop leads and Operations (once a day per job). */
export async function runWorkshopEtaSweep({ now = new Date() } = {}) {
  const late = await prisma.workshopJob.findMany({
    where: { status: { not: 'RELEASED' }, expectedReadyAt: { lt: now } },
    select: { id: true, companyId: true, vehicleId: true, jobNumber: true, expectedReadyAt: true, status: true }, take: 2000,
  }).catch(() => []);
  const regs = new Map((late.length ? await prisma.vehicle.findMany({ where: { id: { in: [...new Set(late.map((j) => j.vehicleId))] } }, select: { id: true, registrationNumber: true } }).catch(() => []) : []).map((v) => [v.id, v.registrationNumber]));
  const usersBy = new Map();
  let told = 0;
  for (const j of late) {
    if (!usersBy.has(j.companyId)) usersBy.set(j.companyId, (await companyUsers(j.companyId, [...WORKSHOP_LEADS, ...OPS_ROLES]).catch(() => [])).map((u) => u.id));
    const days = Math.max(1, Math.floor((now - new Date(j.expectedReadyAt)) / DAY_MS));
    for (const userId of usersBy.get(j.companyId)) {
      await notify({
        userId, type: 'FLEET', severity: 'WARNING', title: `Past its ETA: ${regs.get(j.vehicleId) || j.jobNumber}`,
        message: `${j.jobNumber} was expected ready on ${dayText(j.expectedReadyAt)} (${days} day${days === 1 ? '' : 's'} late) and is still ${String(j.status).toLowerCase().replace(/_/g, ' ')}. Set a new date or release it.`,
        link: `/workshop/issues?job=${j.id}`, onceSince: new Date(now.getTime() - 20 * 3600e3),
      }).catch(() => null);
    }
    told += 1;
  }
  return { late: told };
}

/* ── Job cards stuck in a stage ───────────────────────────────────────── */

// Who hears first for each stage, and who is added when it is twice over the limit.
const STAGE_OWNERS = { COMPLETED: ['SHEQ_MANAGER', 'SHEQ_OFFICER'], TESTING: ['SHEQ_MANAGER', 'SHEQ_OFFICER'], AWAITING_PAYMENT: ['FINANCE_MANAGER'], AWAITING_APPROVAL: ['WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER'] };
const ESCALATE_TO = ['GENERAL_MANAGER', 'OPERATIONS_MANAGER'];

/** How far a job is over its stage limit: null (fine), 1 (over) or 2 (twice over). Pure, for the tests. */
export function stageEscalation(enteredAt, limitHours, now = new Date()) {
  if (!(Number(limitHours) > 0) || !enteredAt) return null;
  const hours = (now - new Date(enteredAt)) / 3600e3;
  if (hours >= 2 * limitHours) return { level: 2, hours: Math.floor(hours) };
  if (hours >= limitHours) return { level: 1, hours: Math.floor(hours) };
  return null;
}

/** Hourly: job cards past their stage limit go to the stage's owners; twice over, to the GM and Operations too. */
export async function runStageEscalationSweep({ now = new Date() } = {}) {
  const jobs = await prisma.workshopJob.findMany({
    where: { status: { notIn: ['RELEASED'] } },
    select: { id: true, companyId: true, vehicleId: true, jobNumber: true, status: true, createdAt: true, updatedAt: true }, take: 3000,
  }).catch(() => []);
  if (!jobs.length) return { escalated: 0 };
  const history = await prisma.workshopJobStatusHistory.findMany({ where: { jobId: { in: jobs.map((j) => j.id) } }, select: { jobId: true, toStatus: true, createdAt: true }, orderBy: { createdAt: 'desc' } }).catch(() => []);
  const entered = new Map();
  for (const h of history) { const k = `${h.jobId}:${h.toStatus}`; if (!entered.has(k)) entered.set(k, h.createdAt); }
  const regs = new Map((await prisma.vehicle.findMany({ where: { id: { in: [...new Set(jobs.map((j) => j.vehicleId))] } }, select: { id: true, registrationNumber: true } }).catch(() => [])).map((v) => [v.id, v.registrationNumber]));
  const settings = new Map(); const people = new Map();
  const usersOf = async (companyId, roles) => {
    const k = `${companyId}:${roles.join(',')}`;
    if (!people.has(k)) people.set(k, (await companyUsers(companyId, roles).catch(() => [])).map((u) => u.id));
    return people.get(k);
  };
  let escalated = 0;
  for (const j of jobs) {
    if (!settings.has(j.companyId)) settings.set(j.companyId, await jobCardSettings(j.companyId).catch(() => ({ stageLimitsHours: {} })));
    const limit = settings.get(j.companyId).stageLimitsHours?.[j.status];
    const since = entered.get(`${j.id}:${j.status}`) || (j.status === 'REPORTED' ? j.createdAt : j.updatedAt);
    const esc = stageEscalation(since, limit, now);
    if (!esc) continue;
    escalated += 1;
    const owners = [...WORKSHOP_LEADS, ...(STAGE_OWNERS[j.status] || [])];
    const roles = esc.level === 2 ? [...new Set([...owners, ...ESCALATE_TO])] : [...new Set(owners)];
    const stage = String(j.status).toLowerCase().replace(/_/g, ' ');
    for (const userId of await usersOf(j.companyId, roles)) {
      await notify({
        userId, type: 'FLEET', severity: esc.level === 2 ? 'CRITICAL' : 'WARNING',
        title: `${esc.level === 2 ? 'Escalated' : 'Stuck'}: ${regs.get(j.vehicleId) || j.jobNumber} · ${stage}`,
        message: `${j.jobNumber} has been ${stage} for ${esc.hours} hours (limit ${limit}).${esc.level === 2 ? ' Twice over the limit: the General Manager and Operations are now told.' : ''}`,
        link: `/workshop/issues?job=${j.id}`, onceSince: new Date(now.getTime() - 20 * 3600e3),
      }).catch(() => null);
    }
  }
  return { escalated };
}

export default { stageEscalation, runStageEscalationSweep, roadPatrolToWorkshop, assistanceToWorkshop, etaMessage, daysIn, runWorkshopEtaSweep, patrolImpact, sheqWorkshopRequest, jobsForSources, complianceWorkshopRequest, onJobReleased, fuelLossToWorkshop, abnormalTrucks, runFuelAbnormalSweep, recordWorkshopFuel, removeWorkshopFuel, workshopSeverity };
