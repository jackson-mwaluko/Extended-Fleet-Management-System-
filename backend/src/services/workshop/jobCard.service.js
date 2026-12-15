/*
 * The job card, upgraded (Workshop & Stores phase 3):
 *
 *  - Labour: each technician's hours at a rate. While a job has labour lines,
 *    its labourCost is their total, so every existing re-total (parts added,
 *    Stores issues, requisitions) stays right without change.
 *  - Estimate vs actual: what the repair should cost, against what it costs;
 *    an overrun past the tolerance tells the Workshop Manager once.
 *  - Final inspection: the workshop's own checklist and road test before a
 *    job is completed and handed to SHEQ; it records the meters and rolls
 *    the job's maintenance plan forward.
 *  - Waiting for payment: an outside garage holding the truck until paid.
 *    Finance hears; when the garage's bill is paid, the workshop hears.
 *  - Breakdowns: a breakdown on a trip opens a grounded job card tied to the
 *    trip; a roadside repair goes through an EMERGENCY purchase requisition
 *    (the purchase chain, where an emergency approver may approve at once).
 *
 * Settings: Setting workshop.jobCard.<companyId> (labour rate, estimate
 * tolerance, whether completion needs a passed inspection, its checklist).
 */
import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { notify } from '../notification.service.js';
import { companyUsers } from '../approvals/chain.service.js';
import { rollForward } from './maintenance.service.js';

const D = (n) => new Decimal(n == null || n === '' ? 0 : n);
const m2 = (d) => D(d).toDecimalPlaces(2).toNumber();
const money = (v, c) => `${c || 'TZS'} ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

export const WORKSHOP_LEADS = ['WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER'];
const FINANCE_TELL = ['FINANCE_MANAGER', 'FINANCE_OFFICER'];

export const DEFAULT_INSPECTION_ITEMS = [
  { code: 'REPAIR_DONE', label: 'Reported fault repaired and checked' },
  { code: 'BRAKES', label: 'Brakes and air system' },
  { code: 'STEERING', label: 'Steering and suspension' },
  { code: 'TYRES', label: 'Tyres, wheel nuts torqued' },
  { code: 'LIGHTS', label: 'Lights and indicators' },
  { code: 'LEAKS', label: 'No oil, fuel, coolant or air leaks' },
  { code: 'FLUIDS', label: 'Fluid levels topped up' },
  { code: 'TOOLS_CLEAR', label: 'Tools and old parts removed from the truck' },
];
// How long a job card may sit in a stage before it is escalated (hours); 0 turns a stage off.
export const DEFAULT_STAGE_LIMITS = { REPORTED: 12, REVIEWED: 12, ASSIGNED: 24, DIAGNOSIS: 24, AWAITING_APPROVAL: 24, WAITING_FOR_PARTS: 72, UNDER_REPAIR: 72, AWAITING_PAYMENT: 48, COMPLETED: 24, TESTING: 24 };
export const DEFAULT_JOB_SETTINGS = { labourRate: 0, estimateTolerancePct: 10, requireFinalInspection: true, inspectionItems: DEFAULT_INSPECTION_ITEMS, stageLimitsHours: DEFAULT_STAGE_LIMITS };

const settingsKey = (companyId) => `workshop.jobCard.${companyId}`;
export async function jobCardSettings(companyId) {
  const row = companyId ? await prisma.setting.findUnique({ where: { key: settingsKey(companyId) } }).catch(() => null) : null;
  let saved = {};
  try { saved = row?.value ? JSON.parse(row.value) : {}; } catch { saved = {}; }
  const out = { ...DEFAULT_JOB_SETTINGS, ...saved };
  if (!Array.isArray(out.inspectionItems) || !out.inspectionItems.length) out.inspectionItems = DEFAULT_INSPECTION_ITEMS;
  out.stageLimitsHours = { ...DEFAULT_STAGE_LIMITS, ...(saved.stageLimitsHours || {}) };
  return out;
}
export async function saveJobCardSettings(companyId, input, actor) {
  const cur = await jobCardSettings(companyId);
  const next = { ...cur };
  if (input.labourRate !== undefined) {
    const r = Number(input.labourRate);
    if (!Number.isFinite(r) || r < 0) throw ApiError.badRequest('The labour rate cannot be negative');
    next.labourRate = r;
  }
  if (input.estimateTolerancePct !== undefined) {
    const p = Number(input.estimateTolerancePct);
    if (!Number.isFinite(p) || p < 0 || p > 100) throw ApiError.badRequest('The estimate tolerance must be between 0 and 100 per cent');
    next.estimateTolerancePct = p;
  }
  if (input.requireFinalInspection !== undefined) next.requireFinalInspection = !!input.requireFinalInspection;
  if (input.inspectionItems !== undefined) {
    const items = (input.inspectionItems || []).map((i, n) => ({ code: String(i.code || `ITEM_${n + 1}`).toUpperCase().replace(/[^A-Z0-9_]/g, '_').slice(0, 40), label: String(i.label || '').trim().slice(0, 160) })).filter((i) => i.label);
    if (!items.length) throw ApiError.badRequest('The inspection needs at least one item');
    next.inspectionItems = items;
  }
  if (input.stageLimitsHours !== undefined) {
    const limits = { ...cur.stageLimitsHours };
    for (const [k, v] of Object.entries(input.stageLimitsHours || {})) {
      if (!(k in DEFAULT_STAGE_LIMITS)) throw ApiError.badRequest(`Unknown stage ${k}`);
      const h = Number(v);
      if (!Number.isFinite(h) || h < 0 || h > 2000) throw ApiError.badRequest('A stage limit is 0 to 2000 hours (0 turns it off)');
      limits[k] = h;
    }
    next.stageLimitsHours = limits;
  }
  const value = JSON.stringify(next);
  await prisma.setting.upsert({ where: { key: settingsKey(companyId) }, create: { key: settingsKey(companyId), value }, update: { value } });
  await logActivity({ userId: actor.id, action: 'UPDATE', entity: 'WorkshopJobCardSettings', entityId: companyId, metadata: { labourRate: next.labourRate, estimateTolerancePct: next.estimateTolerancePct } }).catch(() => null);
  return next;
}

/* ── Pure rules ───────────────────────────────────────────────────────── */

/** Labour lines → { cost, hours, internal (payroll labour, never billed by a garage) }. */
export function labourTotals(lines = []) {
  let cost = D(0); let hours = D(0); let internal = D(0);
  for (const l of lines) {
    cost = cost.plus(D(l.cost)); hours = hours.plus(D(l.hours));
    if (l.internal !== false) internal = internal.plus(D(l.cost));
  }
  return { cost: m2(cost), hours: D(hours).toDecimalPlaces(2).toNumber(), internal: m2(internal) };
}

/** Estimate against actual (pure). over: the actual is past the estimate by more than the tolerance. */
export function estimateVariance(estimate, job, tolerancePct = 10) {
  if (!estimate || estimate.total == null) return null;
  const actual = { labourCost: Number(job.labourCost || 0), partsCost: Number(job.partsCost || 0), total: Number(job.totalCost || 0) };
  const diff = m2(D(actual.total).minus(D(estimate.total)));
  const pct = Number(estimate.total) > 0 ? D(diff).div(D(estimate.total)).mul(100).toDecimalPlaces(1).toNumber() : null;
  const over = D(actual.total).gt(D(estimate.total).mul(D(1).plus(D(tolerancePct).div(100))).plus(0.005));
  return {
    estimate: { labourCost: Number(estimate.labourCost || 0), partsCost: Number(estimate.partsCost || 0), outsideCost: Number(estimate.outsideCost || 0), total: Number(estimate.total) },
    actual, diff, pct, over, tolerancePct,
  };
}

/** A final inspection's result (pure): every item ok, and the road test passed when it was done. */
export function inspectionResult(items = [], roadTest = null) {
  const list = items.map((i) => ({ code: i.code, label: i.label, ok: i.ok === true, note: i.note ? String(i.note).slice(0, 300) : null }));
  const failed = list.filter((i) => !i.ok);
  return { items: list, failed: failed.map((i) => i.label), passed: list.length > 0 && !failed.length && roadTest !== false };
}

/** May this job be marked COMPLETED (sent to SHEQ)? (pure) */
export function completionCheck(job, settings = DEFAULT_JOB_SETTINGS) {
  if (!settings.requireFinalInspection) return { ok: true };
  const fi = job.finalInspection;
  if (job.sheqReturnedAt && !(new Date(fi?.at).getTime() > new Date(job.sheqReturnedAt).getTime())) {
    return { ok: false, needsFreshInspection: true, reason: 'Record a new final inspection after SHEQ sends the job back' };
  }
  if (!fi) return { ok: false, reason: 'Record the final inspection before completing the job' };
  if (!fi.passed) return { ok: false, reason: `The final inspection did not pass${fi.failed?.length ? `: ${fi.failed.join(', ')}` : ''}` };
  return { ok: true };
}

/** Can this job wait for an outside garage's payment? (pure) */
export function paymentHoldCheck(job) {
  if (!job.vendorId) return { ok: false, reason: 'Only a job with an outside garage (supplier) can wait for payment' };
  if (!['UNDER_REPAIR', 'WAITING_FOR_PARTS', 'DIAGNOSIS'].includes(job.status)) return { ok: false, reason: `A job ${String(job.status).toLowerCase().replace(/_/g, ' ')} cannot wait for payment` };
  return { ok: true };
}

/* ── Helpers ──────────────────────────────────────────────────────────── */

async function lockJob(tx, jobId) {
  if (typeof tx.$executeRawUnsafe === 'function') await tx.$executeRawUnsafe('SELECT id FROM "WorkshopJob" WHERE id = $1 FOR UPDATE', jobId);
}
async function tell(userIds, payload) {
  for (const userId of [...new Set(userIds.filter(Boolean))]) {
    await notify({ userId, type: 'FLEET', severity: 'ACTION_REQUIRED', link: '/workshop/issues', ...payload }).catch(() => null);
  }
}
const leadsOf = async (companyId) => (await companyUsers(companyId, WORKSHOP_LEADS).catch(() => [])).map((u) => u.id);

/** Re-total a job from its parts and labour (the caller holds the job lock). */
export async function retotalWithLabour(tx, jobId) {
  const job = await tx.workshopJob.findUnique({ where: { id: jobId } });
  const [parts, lines] = await Promise.all([tx.workshopPart.findMany({ where: { jobId } }), tx.workshopLabour.findMany({ where: { jobId } })]);
  const labourCost = lines.length ? labourTotals(lines).cost : Number(job.labourCost || 0);
  const partsCost = m2(parts.reduce((s, p) => s.plus(D(p.totalCost)), D(0)));
  return tx.workshopJob.update({ where: { id: jobId }, data: { labourCost, partsCost, totalCost: m2(D(partsCost).plus(labourCost)) } });
}

/** Tell the Workshop leads once when the actual cost runs past the estimate. */
export async function checkOverrun(jobId) {
  const job = await prisma.workshopJob.findUnique({ where: { id: jobId } });
  if (!job?.estimate || job.estimate.overrunNotifiedAt) return null;
  const { estimateTolerancePct } = await jobCardSettings(job.companyId);
  const v = estimateVariance(job.estimate, job, estimateTolerancePct);
  if (!v?.over) return v;
  await prisma.workshopJob.update({ where: { id: job.id }, data: { estimate: { ...job.estimate, overrunNotifiedAt: new Date().toISOString() } } });
  await tell(await leadsOf(job.companyId), {
    title: `Over estimate: ${job.jobNumber}`,
    message: `${job.jobNumber} has cost ${money(v.actual.total, job.currency)} against an estimate of ${money(v.estimate.total, job.currency)} (${v.pct > 0 ? '+' : ''}${v.pct}%).`,
  });
  return v;
}

/* ── Labour ───────────────────────────────────────────────────────────── */

/** Add a technician's hours. internal: a company technician (an employee); otherwise an outside garage's labour. */
export async function addLabour(job, input, actor) {
  if (job.status === 'RELEASED') throw ApiError.conflict('This job card is closed');
  const hours = Number(input.hours);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 31) throw ApiError.badRequest('Enter the hours worked');
  let technicianName = String(input.technicianName || '').trim();
  let internal = input.internal !== false;
  let technicianId = input.technicianId || null;
  if (technicianId) {
    const emp = await prisma.employee.findUnique({ where: { id: technicianId }, select: { id: true, firstName: true, lastName: true, companyId: true } });
    if (!emp || (emp.companyId && emp.companyId !== job.companyId)) throw ApiError.badRequest('Technician not found in this company');
    technicianName = technicianName || `${emp.firstName} ${emp.lastName}`.trim();
    internal = true;
  } else if (internal && !technicianName) {
    throw ApiError.badRequest('Choose the technician');
  }
  if (!internal) technicianName = technicianName || 'Outside garage labour';
  const settings = await jobCardSettings(job.companyId);
  const rate = input.rate != null && input.rate !== '' ? Number(input.rate) : Number(settings.labourRate || 0);
  if (!Number.isFinite(rate) || rate < 0) throw ApiError.badRequest('The rate cannot be negative');
  const workDate = input.workDate ? new Date(input.workDate) : new Date();
  if (Number.isNaN(workDate.getTime())) throw ApiError.badRequest('The work date is not a valid date');
  const out = await prisma.$transaction(async (tx) => {
    await lockJob(tx, job.id);
    const line = await tx.workshopLabour.create({ data: {
      companyId: job.companyId, jobId: job.id, technicianId, technicianName, internal, hours, rate, cost: m2(D(hours).mul(rate)),
      workDate, notes: input.notes || null, createdById: actor.id,
    } });
    return { line, job: await retotalWithLabour(tx, job.id) };
  });
  await logActivity({ userId: actor.id, action: 'WORKSHOP_LABOUR_ADD', entity: 'WorkshopJob', entityId: job.id, metadata: { technicianName, hours, rate } }).catch(() => null);
  await checkOverrun(job.id).catch(() => null);
  return out;
}

export async function removeLabour(job, lineId, actor) {
  if (job.status === 'RELEASED') throw ApiError.conflict('This job card is closed');
  const out = await prisma.$transaction(async (tx) => {
    await lockJob(tx, job.id);
    const gone = await tx.workshopLabour.deleteMany({ where: { id: lineId, jobId: job.id } });
    if (gone.count !== 1) throw ApiError.notFound('Labour line not found on this job');
    // The last line gone: labour falls back to nothing recorded, not to a stale figure.
    const left = await tx.workshopLabour.findMany({ where: { jobId: job.id } });
    if (!left.length) await tx.workshopJob.update({ where: { id: job.id }, data: { labourCost: 0 } });
    return retotalWithLabour(tx, job.id);
  });
  await logActivity({ userId: actor.id, action: 'WORKSHOP_LABOUR_REMOVE', entity: 'WorkshopJob', entityId: job.id, metadata: { lineId } }).catch(() => null);
  return out;
}

/* ── Estimate ─────────────────────────────────────────────────────────── */

export async function saveEstimate(job, input, actor) {
  if (job.status === 'RELEASED') throw ApiError.conflict('This job card is closed');
  const n = (k) => {
    const v = input[k] == null || input[k] === '' ? 0 : Number(input[k]);
    if (!Number.isFinite(v) || v < 0) throw ApiError.badRequest('Estimate figures cannot be negative');
    return v;
  };
  const labourHours = n('labourHours');
  const settings = await jobCardSettings(job.companyId);
  const labourCost = input.labourCost != null && input.labourCost !== '' ? n('labourCost') : m2(D(labourHours).mul(settings.labourRate || 0));
  const partsCost = n('partsCost');
  const outsideCost = n('outsideCost');
  const total = m2(D(labourCost).plus(partsCost).plus(outsideCost));
  if (!(total > 0)) throw ApiError.badRequest('Enter what the repair should cost');
  const estimate = {
    labourHours, labourCost, partsCost, outsideCost, total, notes: input.notes ? String(input.notes).slice(0, 1000) : null,
    byId: actor.id, at: new Date().toISOString(), revision: (job.estimate?.revision || 0) + 1, overrunNotifiedAt: null,
  };
  const updated = await prisma.workshopJob.update({ where: { id: job.id }, data: { estimate } });
  await logActivity({ userId: actor.id, action: 'WORKSHOP_ESTIMATE', entity: 'WorkshopJob', entityId: job.id, metadata: { total, revision: estimate.revision } }).catch(() => null);
  await checkOverrun(job.id).catch(() => null);
  return updated;
}

/* ── Final inspection ─────────────────────────────────────────────────── */

export async function recordFinalInspection(job, input, actor) {
  if (!['UNDER_REPAIR', 'WAITING_FOR_PARTS', 'AWAITING_PAYMENT', 'TESTING', 'DIAGNOSIS'].includes(job.status)) {
    throw ApiError.conflict(`A job ${String(job.status).toLowerCase().replace(/_/g, ' ')} cannot be inspected`);
  }
  const settings = await jobCardSettings(job.companyId);
  const answers = new Map((input.items || []).map((i) => [i.code, i]));
  const items = settings.inspectionItems.map((it) => ({ ...it, ok: answers.get(it.code)?.ok === true, note: answers.get(it.code)?.note || null }));
  const roadTest = input.roadTest === undefined || input.roadTest === null ? null : !!input.roadTest;
  const result = inspectionResult(items, roadTest);
  const odometer = input.odometer != null && input.odometer !== '' ? Number(input.odometer) : null;
  const engineHours = input.engineHours != null && input.engineHours !== '' ? Number(input.engineHours) : null;
  if ((odometer != null && (!Number.isFinite(odometer) || odometer < 0)) || (engineHours != null && (!Number.isFinite(engineHours) || engineHours < 0))) {
    throw ApiError.badRequest('Meter readings must be positive numbers');
  }
  const vehicle = await prisma.vehicle.findUnique({ where: { id: job.vehicleId }, select: { currentOdometer: true, engineHours: true } });
  if (odometer != null && vehicle?.currentOdometer != null && odometer < Number(vehicle.currentOdometer) - 0.5) {
    throw ApiError.badRequest(`The odometer reading is below the truck's last reading (${Number(vehicle.currentOdometer)} km)`);
  }
  if (engineHours != null && vehicle?.engineHours != null && engineHours < Number(vehicle.engineHours) - 0.5) {
    throw ApiError.badRequest(`The hour meter reading is below the truck's last reading (${Number(vehicle.engineHours)} h)`);
  }
  const finalInspection = {
    ...result, roadTest, odometer, engineHours, notes: input.notes ? String(input.notes).slice(0, 1000) : null, byId: actor.id, at: new Date().toISOString(),
  };
  const updated = await prisma.workshopJob.update({ where: { id: job.id }, data: { finalInspection } });
  const meters = {};
  if (odometer != null && (vehicle?.currentOdometer == null || odometer > Number(vehicle.currentOdometer))) meters.currentOdometer = odometer;
  if (engineHours != null) { meters.engineHours = engineHours; meters.engineHoursAt = new Date(); }
  if (Object.keys(meters).length) await prisma.vehicle.update({ where: { id: job.vehicleId }, data: meters }).catch(() => null);
  await logActivity({ userId: actor.id, action: 'WORKSHOP_FINAL_INSPECTION', entity: 'WorkshopJob', entityId: job.id, metadata: { passed: result.passed, failed: result.failed } }).catch(() => null);
  return updated;
}

/** After a job is completed: roll its maintenance plan forward with the inspection's meter readings. */
export async function onJobCompleted(job) {
  if (!job.maintenancePlanId) return null;
  const plan = await prisma.maintenancePlan.findUnique({ where: { id: job.maintenancePlanId } }).catch(() => null);
  if (!plan) return null;
  const vehicle = await prisma.vehicle.findUnique({ where: { id: job.vehicleId }, select: { currentOdometer: true, engineHours: true } }).catch(() => null);
  const fi = job.finalInspection || {};
  const odometer = fi.odometer ?? (vehicle?.currentOdometer != null ? Number(vehicle.currentOdometer) : null);
  const engineHours = fi.engineHours ?? (vehicle?.engineHours != null ? Number(vehicle.engineHours) : null);
  return prisma.maintenancePlan.update({ where: { id: plan.id }, data: rollForward(plan, { odometer, engineHours, date: new Date() }) }).catch(() => null);
}

/* ── Waiting for an outside garage's payment ──────────────────────────── */

/** Data and notices when a job moves to AWAITING_PAYMENT (called by advanceJob). */
export function paymentHoldData(job, actor, note = null) {
  const check = paymentHoldCheck(job);
  if (!check.ok) throw ApiError.badRequest(check.reason);
  return { awaitingPayment: { since: new Date().toISOString(), resumeStatus: job.status, note: note || null, byId: actor.id, paidAt: null } };
}
export async function notifyPaymentHold(job) {
  const vendor = job.vendorId ? await prisma.vendor.findUnique({ where: { id: job.vendorId }, select: { name: true } }).catch(() => null) : null;
  const finance = (await companyUsers(job.companyId, FINANCE_TELL).catch(() => [])).map((u) => u.id);
  await tell(finance, {
    title: `Garage waiting for payment: ${job.jobNumber}`,
    message: `${vendor?.name || 'The garage'} holds the truck until paid · ${money(job.totalCost, job.currency)} so far. Record and pay the garage's bill to release it.`,
    link: '/finance/payables?tab=workshop',
  });
}

/** A supplier bill was paid: if it is a garage's bill for a job waiting for payment, tell the workshop. */
export async function onWorkshopBillPaid(bill) {
  if (!bill?.workshopJobId || bill.status !== 'PAID') return null;
  const job = await prisma.workshopJob.findUnique({ where: { id: bill.workshopJobId } }).catch(() => null);
  if (!job || job.status !== 'AWAITING_PAYMENT') return null;
  await prisma.workshopJob.update({ where: { id: job.id }, data: { awaitingPayment: { ...(job.awaitingPayment || {}), paidAt: new Date().toISOString(), billNumber: bill.number } } });
  await tell(await leadsOf(job.companyId), {
    title: `Garage paid: collect ${job.jobNumber}`,
    message: `${bill.supplierName} was paid (${bill.number}). Collect the truck and finish the job card.`,
  });
  return job;
}

/* ── Breakdowns ───────────────────────────────────────────────────────── */

/**
 * A truck broke down (on a trip or not): a grounded job card tied to the trip
 * and its driver. A roadside repair with a cost becomes an EMERGENCY purchase
 * requisition for the job (raised by the caller, see the controller).
 */
export async function breakdownJobInput(input, actor) {
  const location = String(input.location || '').trim();
  const description = String(input.description || '').trim();
  if (!description) throw ApiError.badRequest('Say what happened');
  if (!location) throw ApiError.badRequest('Say where the truck is');
  let trip = null;
  if (input.tripId) {
    trip = await prisma.trip.findUnique({ where: { id: input.tripId }, select: { id: true, companyId: true, vehicleId: true, driverId: true, number: true, status: true } });
    if (!trip) throw ApiError.badRequest('Trip not found');
  } else if (input.vehicleId) {
    trip = await prisma.trip.findFirst({
      where: { vehicleId: input.vehicleId, status: { in: ['LOADING', 'LOADED', 'DEPARTED', 'IN_TRANSIT', 'DELAYED', 'AT_BORDER', 'ARRIVED', 'OFFLOADING', 'RETURN_JOURNEY'] } },
      orderBy: { createdAt: 'desc' }, select: { id: true, companyId: true, vehicleId: true, driverId: true, number: true, status: true },
    }).catch(() => null);
  }
  const vehicleId = input.vehicleId || trip?.vehicleId;
  if (!vehicleId) throw ApiError.badRequest('Choose the truck or the trip');
  const companyId = input.companyId || trip?.companyId;
  const roadside = !!input.roadside;
  const estimatedCost = roadside && input.estimatedCost != null && input.estimatedCost !== '' ? Number(input.estimatedCost) : null;
  if (estimatedCost != null && (!Number.isFinite(estimatedCost) || estimatedCost < 0)) throw ApiError.badRequest('The repair cost cannot be negative');
  return {
    trip,
    job: {
      companyId, vehicleId, description: `Breakdown at ${location}: ${description}`, defect: description, category: 'BREAKDOWN',
      severity: input.severity || 'HIGH', operationalImpact: 'GROUNDED', safetyCritical: !!input.safetyCritical,
      source: 'BREAKDOWN', sourceRef: `BD:${vehicleId}:${new Date().toISOString().slice(0, 13)}`, sourceTripId: trip?.id || null, sourceDriverId: trip?.driverId || null,
      createdById: actor.id, createdByRole: actor.role,
    },
    breakdown: {
      location, reportedAt: new Date().toISOString(), tripId: trip?.id || null, tripNumber: trip?.number || null,
      roadside, garage: input.garage ? String(input.garage).slice(0, 160) : null, estimatedCost, currency: String(input.currency || 'TZS').toUpperCase().slice(0, 3),
      purchaseRequisitionId: null,
    },
  };
}

export default {
  jobCardSettings, saveJobCardSettings, labourTotals, estimateVariance, inspectionResult, completionCheck, paymentHoldCheck,
  addLabour, removeLabour, saveEstimate, recordFinalInspection, onJobCompleted, onWorkshopBillPaid, breakdownJobInput,
};
