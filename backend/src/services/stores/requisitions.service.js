/*
 * Material requisitions: how a job card (or a truck, or a department such as
 * SHEQ for PPE) gets stock out of Stores.
 *
 *   SUBMITTED ──approve──▶ APPROVED ──issue──▶ PARTIALLY_ISSUED ──issue──▶ ISSUED
 *        │                    │                       │
 *        └─reject─▶ REJECTED  └──────── close ────────┴──▶ ISSUED (closed short) / CANCELLED (nothing issued)
 *
 * Approving reserves what the store has free; what it can't cover is the
 * shortage (the purchase requisition in Procurement starts from it). Stock
 * that arrives later tops up reservations, oldest approval first. Issuing
 * draws on the line's reservation first. Parts issued to a job card are
 * added to the job's parts at the average cost, so the job's cost and the
 * books agree; a return puts them back at the same cost.
 */
import Decimal from 'decimal.js';
import ApiError from '../../utils/ApiError.js';
import {
  issueStock, lockJob, lockRequisition, nextStoresNumber, releaseReservation, reserveStock, returnStock, storeItem, warehouseOf, defaultWarehouse,
} from './stock.service.js';
import { computeTotals } from '../workshop/job.service.js';
import { decideOperationalApproval, operationalLevels, startOperationalApproval } from '../approvals/operational.service.js';

const D = (n) => new Decimal(n == null || n === '' ? 0 : n);
const q3 = (d) => D(d).toDecimalPlaces(3).toNumber();

export const OPEN_REQUISITION = ['SUBMITTED', 'APPROVED', 'PARTIALLY_ISSUED'];
export const PURPOSES = ['JOB', 'VEHICLE', 'DEPARTMENT', 'PPE'];
// Who may approve requisitions (never their own, except a Super Admin). Executives see Stores read-only.
export const REQUISITION_APPROVERS = ['SUPER_ADMIN', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER'];
// PPE requisitions (phase 4): SHEQ raises them for an employee; the SHEQ Manager may also approve.
export const PPE_APPROVERS = [...REQUISITION_APPROVERS, 'SHEQ_MANAGER'];
export const approversFor = (purpose) => (purpose === 'PPE' ? PPE_APPROVERS : REQUISITION_APPROVERS);

export async function stockApproval(db, companyId, purpose) {
  const kind = purpose === 'JOB' ? 'workshopParts' : purpose === 'PPE' ? 'sheqPpe' : 'stockIssue';
  if (kind !== 'stockIssue') {
    const levels = await operationalLevels(db, companyId, kind);
    if (levels) return startOperationalApproval(levels, kind);
  }
  return startOperationalApproval(await operationalLevels(db, companyId, 'stockIssue'), 'stockIssue');
}

/** The SHEQ PPE type of a Stores item, from its name (OTHER when it is not clear). */
export function ppeTypeOf(name = '') {
  const n = String(name).toLowerCase();
  const rules = [[/helmet|hard ?hat/, 'HELMET'], [/vest|reflective|hi-?vis/, 'REFLECTIVE_VEST'], [/boot|shoe/, 'SAFETY_BOOTS'], [/glove/, 'GLOVES'],
    [/goggle|glasses|eye|face ?shield/, 'EYE_PROTECTION'], [/ear|hearing/, 'HEARING_PROTECTION'], [/respirator|mask|dust/, 'RESPIRATOR'],
    [/overall|coverall|dust ?coat/, 'COVERALLS'], [/harness|lanyard|fall/, 'FALL_PROTECTION'], [/rain|raincoat|poncho/, 'RAIN_GEAR']];
  return (rules.find(([re]) => re.test(n)) || [null, 'OTHER'])[1];
}

/** What is still owed on a line, reserved, and short (pure). */
export function lineState(l) {
  const outstanding = q3(Decimal.max(0, D(l.quantity).minus(D(l.issuedQty))));
  const reserved = q3(Decimal.min(D(l.reservedQty), D(outstanding)));
  return { outstanding, reserved, short: q3(Decimal.max(0, D(outstanding).minus(D(reserved)))), returnable: q3(Decimal.max(0, D(l.issuedQty).minus(D(l.returnedQty)))) };
}

/** Status from the lines (pure). */
export function statusFromLines(lines) {
  const issuedAny = lines.some((l) => D(l.issuedQty).gt(0));
  const allDone = lines.every((l) => D(l.issuedQty).gte(D(l.quantity)));
  if (allDone) return 'ISSUED';
  return issuedAny ? 'PARTIALLY_ISSUED' : 'APPROVED';
}

async function loadReq(tx, id, companyIds = null) {
  const r = await tx.materialRequisition.findUnique({ where: { id }, include: { lines: true } });
  if (!r || (companyIds && !companyIds.includes(r.companyId))) throw ApiError.notFound('Requisition not found');
  return r;
}

/** Raise a requisition. A job card's truck and trip are taken from the job. */
export async function createRequisition(tx, input, actor) {
  const companyId = input.companyId;
  const purpose = String(input.purpose || (input.jobId ? 'JOB' : 'DEPARTMENT')).toUpperCase();
  if (!PURPOSES.includes(purpose)) throw ApiError.badRequest('Purpose must be JOB, VEHICLE, DEPARTMENT or PPE');
  const lines = (input.lines || []).filter((l) => l && l.itemId);
  if (!lines.length) throw ApiError.badRequest('Add at least one item');
  const warehouse = input.warehouseId ? await warehouseOf(tx, companyId, input.warehouseId) : await defaultWarehouse(tx, companyId);
  let job = null;
  if (purpose === 'JOB') {
    if (!input.jobId) throw ApiError.badRequest('Choose the job card the parts are for');
    job = await tx.workshopJob.findUnique({ where: { id: input.jobId } });
    if (!job || job.companyId !== companyId) throw ApiError.badRequest('Job card not found for this company');
    if (['COMPLETED', 'RELEASED'].includes(job.status)) throw ApiError.badRequest(`${job.jobNumber} is ${job.status.toLowerCase()}: parts can no longer be requested for it`);
  }
  if (purpose === 'VEHICLE' && !input.vehicleId) throw ApiError.badRequest('Choose the truck');
  if (purpose === 'DEPARTMENT' && !String(input.department || '').trim()) throw ApiError.badRequest('Enter the department the items are for');
  if (purpose === 'PPE') {
    if (!input.recipientEmployeeId && !input.recipientDriverId) throw ApiError.badRequest('Choose who receives the PPE');
    if (input.recipientEmployeeId && !(await tx.employee.findFirst({ where: { id: input.recipientEmployeeId, companyId }, select: { id: true } }))) throw ApiError.badRequest('Employee not found in this company');
    if (input.recipientDriverId && !(await tx.driverProfile.findFirst({ where: { id: input.recipientDriverId, companyId }, select: { id: true } }))) throw ApiError.badRequest('Driver not found in this company');
  }
  const seen = new Set();
  const data = [];
  for (const l of lines) {
    if (seen.has(l.itemId)) throw ApiError.badRequest('Each item can appear only once: change its quantity instead');
    seen.add(l.itemId);
    await storeItem(tx, companyId, l.itemId);
    const qty = Number(l.quantity);
    if (!Number.isFinite(qty) || qty <= 0) throw ApiError.badRequest('Each quantity must be greater than zero');
    data.push({ itemId: l.itemId, quantity: q3(qty), notes: l.notes || null });
  }
  const number = await nextStoresNumber(tx, 'materialRequisition', companyId, 'MR');
  const approvalProgress = await stockApproval(tx, companyId, purpose);
  return tx.materialRequisition.create({ data: {
    companyId, number, warehouseId: warehouse.id, purpose,
    jobId: job?.id || null, vehicleId: job?.vehicleId || input.vehicleId || null, tripId: job?.sourceTripId || input.tripId || null,
    department: purpose === 'DEPARTMENT' ? String(input.department).trim() : purpose === 'PPE' ? (input.department || 'SHEQ') : (input.department || null),
    recipientEmployeeId: purpose === 'PPE' ? input.recipientEmployeeId || null : null,
    recipientDriverId: purpose === 'PPE' ? input.recipientDriverId || null : null,
    priority: String(input.priority || 'NORMAL').toUpperCase() === 'URGENT' ? 'URGENT' : 'NORMAL',
    notes: input.notes || null, requestedById: actor.id, status: 'SUBMITTED',
    ...(approvalProgress && { approvalProgress }),
    lines: { create: data },
  }, include: { lines: true } });
}

/** Approve (optionally cutting quantities) and reserve what the store has free. */
export async function approveRequisition(tx, id, actor, { lines: cuts = [], companyIds = null } = {}) {
  await lockRequisition(tx, id);
  const r = await loadReq(tx, id, companyIds);
  if (r.status !== 'SUBMITTED') throw ApiError.conflict(`This requisition is already ${r.status.toLowerCase().replace(/_/g, ' ')}`);
  const approval = decideOperationalApproval(r.approvalProgress, actor, r.requestedById);
  if (!r.approvalProgress) {
    if (!approversFor(r.purpose).includes(actor.role)) throw ApiError.forbidden(r.purpose === 'PPE' ? 'Only a Workshop, Department or SHEQ Manager can approve PPE requisitions' : 'Only a Workshop or Department Manager can approve requisitions');
    if (r.requestedById === actor.id && actor.role !== 'SUPER_ADMIN') throw ApiError.forbidden('You cannot approve your own requisition');
  }
  if (!approval.final) {
    if (cuts?.length) throw ApiError.badRequest('Quantities can only be reduced at the final approval');
    await tx.materialRequisition.update({ where: { id }, data: { approvalProgress: approval.progress } });
    return loadReq(tx, id);
  }
  const cutBy = new Map((cuts || []).map((c) => [c.lineId, Number(c.quantity)]));
  for (const l of r.lines) {
    let qty = Number(l.quantity);
    if (cutBy.has(l.id)) {
      const n = cutBy.get(l.id);
      if (!Number.isFinite(n) || n < 0 || n > qty) throw ApiError.badRequest('An approved quantity can only be lowered');
      qty = q3(n);
    }
    const reserved = qty > 0 ? await reserveStock(tx, { companyId: r.companyId, warehouseId: r.warehouseId, itemId: l.itemId, wanted: qty, actor }) : 0;
    await tx.materialRequisitionLine.update({ where: { id: l.id }, data: { quantity: qty, reservedQty: reserved } });
  }
  await tx.materialRequisition.update({ where: { id }, data: { status: 'APPROVED', approvedById: actor.id, approvedAt: new Date(), ...(approval.progress && { approvalProgress: approval.progress }) } });
  return loadReq(tx, id);
}

export async function rejectRequisition(tx, id, actor, { reason, companyIds = null } = {}) {
  if (!reason || String(reason).trim().length < 3) throw ApiError.badRequest('Give the reason for rejecting');
  await lockRequisition(tx, id);
  const r = await loadReq(tx, id, companyIds);
  if (r.status !== 'SUBMITTED') throw ApiError.conflict('Only a requisition waiting for approval can be rejected');
  if (r.approvalProgress) decideOperationalApproval(r.approvalProgress, actor, r.requestedById, { reject: true });
  else if (!approversFor(r.purpose).includes(actor.role)) throw ApiError.forbidden('Only a Workshop or Department Manager can reject requisitions');
  await tx.materialRequisition.update({ where: { id }, data: { status: 'REJECTED', rejectedById: actor.id, rejectionReason: String(reason).trim(), closedAt: new Date() } });
  return loadReq(tx, id);
}

/** Try again to reserve what is still short on an approved requisition. */
export async function topUpRequisition(tx, r, actor = null) {
  let added = 0;
  for (const l of r.lines) {
    const { short } = lineState(l);
    if (short <= 0) continue;
    const got = await reserveStock(tx, { companyId: r.companyId, warehouseId: r.warehouseId, itemId: l.itemId, wanted: short, actor });
    if (got > 0) { added += got; await tx.materialRequisitionLine.update({ where: { id: l.id }, data: { reservedQty: q3(D(l.reservedQty).plus(got)) } }); }
  }
  return added;
}

/** After stock arrives in a store: reserve it for open requisitions waiting on it, oldest approval first. */
export async function topUpWaiting(tx, { companyId, warehouseId, itemIds }) {
  const waiting = await tx.materialRequisition.findMany({
    where: { companyId, warehouseId, status: { in: ['APPROVED', 'PARTIALLY_ISSUED'] } },
    include: { lines: true }, orderBy: { approvedAt: 'asc' },
  });
  const ids = new Set(itemIds);
  const touched = [];
  for (const r of waiting) {
    if (!r.lines.some((l) => ids.has(l.itemId) && lineState(l).short > 0)) continue;
    await lockRequisition(tx, r.id);
    const fresh = await loadReq(tx, r.id);
    const only = { ...fresh, lines: fresh.lines.filter((l) => ids.has(l.itemId)) };
    if (await topUpRequisition(tx, only)) touched.push(fresh);
  }
  return touched;
}

/**
 * Issue stock against an approved requisition. lines: [{ lineId, quantity }];
 * without lines, everything reserved is issued. Job card parts are recorded
 * on the job at the cost they left the store.
 */
export async function issueRequisition(tx, id, actor, { lines: wanted = null, companyIds = null } = {}) {
  await lockRequisition(tx, id);
  const r = await loadReq(tx, id, companyIds);
  if (!['APPROVED', 'PARTIALLY_ISSUED'].includes(r.status)) throw ApiError.conflict(r.status === 'SUBMITTED' ? 'Approve the requisition before issuing' : `This requisition is ${r.status.toLowerCase().replace(/_/g, ' ')}`);
  const plan = wanted?.length
    ? wanted.map((w) => ({ line: r.lines.find((l) => l.id === w.lineId), qty: Number(w.quantity) }))
    : r.lines.map((l) => ({ line: l, qty: lineState(l).reserved }));
  if (plan.some((p) => !p.line)) throw ApiError.badRequest('Line not found on this requisition');
  const todo = plan.filter((p) => p.qty > 0);
  if (!todo.length) throw ApiError.badRequest('Nothing to issue: no stock is reserved for this requisition yet');
  if (new Set(todo.map(({ line }) => line.id)).size !== todo.length) throw ApiError.badRequest('Enter each requisition line once per issue.');
  let job = null;
  if (r.jobId) {
    await lockJob(tx, r.jobId);
    job = await tx.workshopJob.findUnique({ where: { id: r.jobId } });
  }
  const issued = [];
  for (const { line, qty } of todo) {
    const st = lineState(line);
    if (D(qty).gt(D(st.outstanding).plus(1e-9))) throw ApiError.badRequest(`Only ${st.outstanding} more can be issued on this line`);
    const res = await issueStock(tx, {
      companyId: r.companyId, warehouseId: r.warehouseId, itemId: line.itemId, quantity: qty, fromReserved: st.reserved, actor,
      reason: r.jobId ? `Issued to job card ${job?.jobNumber || ''}`.trim() : `Issued on ${r.number}`, reference: r.number,
      jobId: r.jobId, vehicleId: r.vehicleId, tripId: r.tripId, requisitionId: r.id, requisitionLineId: line.id,
    });
    await tx.materialRequisitionLine.update({ where: { id: line.id }, data: {
      issuedQty: q3(D(line.issuedQty).plus(qty)), reservedQty: q3(Decimal.max(0, D(line.reservedQty).minus(res.reservedUsed))),
    } });
    if (job) {
      await tx.workshopPart.create({ data: {
        companyId: r.companyId, jobId: job.id, inventoryItemId: line.itemId, name: res.item.name,
        quantity: q3(qty), unitCost: res.unitCost, totalCost: res.totalCost, issuedFromStock: true,
      } });
    }
    issued.push({ lineId: line.id, itemId: line.itemId, name: res.item.name, quantity: q3(qty), unitCost: res.unitCost, totalCost: res.totalCost, movementId: res.movement.id });
  }
  if (job) await retotalJob(tx, job.id);
  // PPE: each issue is also recorded in the SHEQ PPE register against the person.
  if (r.purpose === 'PPE') {
    for (const it of issued) {
      await tx.ppeIssue.create({ data: {
        companyId: r.companyId, employeeId: r.recipientEmployeeId || null, driverId: r.recipientDriverId || null,
        ppeType: ppeTypeOf(it.name), quantity: Math.max(1, Math.round(Number(it.quantity))), issuedById: actor.id,
        issuedFor: `${r.number} · ${it.name}`.slice(0, 190), condition: 'NEW',
      } });
    }
  }
  const fresh = await loadReq(tx, id);
  await tx.materialRequisition.update({ where: { id }, data: { status: statusFromLines(fresh.lines) } });
  return { requisition: await loadReq(tx, id), issued, job };
}

/** Return issued stock to the store at the cost it was issued at. */
export async function returnRequisition(tx, id, actor, { lineId, quantity, reason = null, companyIds = null } = {}) {
  await lockRequisition(tx, id);
  const r = await loadReq(tx, id, companyIds);
  const line = r.lines.find((l) => l.id === lineId);
  if (!line) throw ApiError.badRequest('Line not found on this requisition');
  const qty = Number(quantity);
  const { returnable } = lineState(line);
  if (!(qty > 0) || D(qty).gt(D(returnable).plus(1e-9))) throw ApiError.badRequest(`Up to ${returnable} can be returned on this line`);
  const outs = await tx.stockMovement.findMany({ where: { requisitionLineId: line.id, kind: 'ISSUE' } });
  const outQty = outs.reduce((s, m) => s.plus(D(m.qty).abs()), D(0));
  const outValue = outs.reduce((s, m) => s.plus(D(m.totalCost).abs()), D(0));
  const unitCost = outQty.gt(0) ? outValue.div(outQty).toDecimalPlaces(4).toNumber() : null;
  let job = null;
  if (r.jobId) { await lockJob(tx, r.jobId); job = await tx.workshopJob.findUnique({ where: { id: r.jobId } }); }
  const res = await returnStock(tx, {
    companyId: r.companyId, warehouseId: r.warehouseId, itemId: line.itemId, quantity: qty, unitCost, postingKey: outs[0]?.postingKey || null, actor,
    reason: reason || `Returned on ${r.number}`, reference: r.number, jobId: r.jobId, vehicleId: r.vehicleId, tripId: r.tripId, requisitionId: r.id, requisitionLineId: line.id,
  });
  await tx.materialRequisitionLine.update({ where: { id: line.id }, data: { returnedQty: q3(D(line.returnedQty).plus(qty)) } });
  if (job) {
    // A credit line on the job: the parts list shows what went back, and the job total drops.
    const total = D(qty).mul(D(res.unitCost)).toDecimalPlaces(2).toNumber();
    await tx.workshopPart.create({ data: { companyId: r.companyId, jobId: job.id, inventoryItemId: line.itemId, name: `Returned to stores: ${res.item.name}`, quantity: -q3(qty), unitCost: res.unitCost, totalCost: -total, issuedFromStock: true } });
    await retotalJob(tx, job.id);
  }
  return loadReq(tx, id);
}

/** Close: give back any reservation. Nothing issued → CANCELLED; otherwise ISSUED (closed short). */
export async function closeRequisition(tx, id, actor, { reason = null, companyIds = null } = {}) {
  await lockRequisition(tx, id);
  const r = await loadReq(tx, id, companyIds);
  if (!OPEN_REQUISITION.includes(r.status)) throw ApiError.conflict('This requisition is already closed');
  const mine = r.requestedById === actor.id;
  if (!mine && !REQUISITION_APPROVERS.includes(actor.role)) throw ApiError.forbidden('Only the requester or a manager can close this requisition');
  for (const l of r.lines) {
    const { reserved } = lineState(l);
    if (reserved > 0) await releaseReservation(tx, { companyId: r.companyId, warehouseId: r.warehouseId, itemId: l.itemId, quantity: reserved });
    if (D(l.reservedQty).gt(0)) await tx.materialRequisitionLine.update({ where: { id: l.id }, data: { reservedQty: 0 } });
  }
  const issuedAny = r.lines.some((l) => D(l.issuedQty).gt(0));
  await tx.materialRequisition.update({ where: { id }, data: { status: issuedAny ? 'ISSUED' : 'CANCELLED', closedAt: new Date(), ...(reason ? { notes: [r.notes, `Closed: ${reason}`].filter(Boolean).join('\n') } : {}) } });
  return loadReq(tx, id);
}

/** Re-total a job card from its parts (the caller holds the job lock). */
export async function retotalJob(tx, jobId) {
  const job = await tx.workshopJob.findUnique({ where: { id: jobId } });
  const parts = await tx.workshopPart.findMany({ where: { jobId } });
  const { partsCost, totalCost } = computeTotals(job?.labourCost, parts);
  return tx.workshopJob.update({ where: { id: jobId }, data: { partsCost, totalCost } });
}

export default { createRequisition, approveRequisition, rejectRequisition, issueRequisition, returnRequisition, closeRequisition, topUpWaiting, topUpRequisition, lineState, statusFromLines };
