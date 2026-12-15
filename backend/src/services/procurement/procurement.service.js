/*
 * Workshop & Stores procurement: purchase requisition → purchase order →
 * goods received note (GRN) → the supplier's bill in Finance → payment.
 *
 * Approval is the shared chain engine (approvals/chain.service.js, kind
 * "purchase"): the Super Admin sets amount bands and levels, optionally a
 * chain per purchase category, and emergency approvers. The levels that
 * applied are snapshotted on the requisition when it is submitted; each step
 * is a PurchaseEvent. An EMERGENCY requisition may be completed by an
 * emergency approver ahead of the remaining levels (they are told after).
 *
 * A purchase order can only order what an approved requisition asked for,
 * and not for much more than was approved (priceTolerancePct). Receiving a
 * GRN puts stock lines into Stores at the order's price (a Stores receipt
 * numbered with the GRN number, so Finance bills it once against goods
 * received); service lines post their expense against goods received.
 */
import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import logger from '../../config/logger.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { notify } from '../notification.service.js';
import {
  companyUsers, emergencyPeople, getChain, isEmergency, levelLabel, levelPeople, levelsFor, nameOf, PURCHASE_CATEGORIES,
} from '../approvals/chain.service.js';
import { approvalProgress } from '../payments/paymentRequest.service.js';
import { describePlan, normalisePlan, raiseAdvanceRequests, tellFinanceOfTerms } from './paymentTerms.service.js';
import { defaultWarehouse, nextStoresNumber, receiveStock, reserveStock, storeItem, warehouseOf } from '../stores/stock.service.js';
import { createRequisition, topUpWaiting, lineState } from '../stores/requisitions.service.js';
import { inspectLines, inspectionStatusOf, issueToDepartment, tellRejected } from './inspection.service.js';
import { generateAssetCode } from '../../utils/assetCode.js';

const D = (n) => new Decimal(n == null || n === '' ? 0 : n);
const q3 = (d) => D(d).toDecimalPlaces(3).toNumber();
const m2 = (d) => D(d).toDecimalPlaces(2).toNumber();
const money = (v, c) => `${c || 'TZS'} ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

export const OPEN_PR = ['SUBMITTED', 'RETURNED', 'APPROVED', 'PARTIALLY_ORDERED'];
export const ORDERABLE_PR = ['APPROVED', 'PARTIALLY_ORDERED'];
export const OPEN_PO = ['ISSUED', 'PARTIALLY_RECEIVED'];
export const URGENCIES = ['NORMAL', 'URGENT', 'EMERGENCY'];
// Who raises orders and receives goods (a store keeper receives into their own store).
/*
 * The procurement team. Workshop and Department Managers keep buying as before.
 *   Procurement Manager  everything a buyer does, assigns requests to the team, can sit on approval chains
 *   Procurement Officer  takes requests, sends for quotes, recommends suppliers, raises orders, receives goods
 *   Procurement Trainee  sees the queue, records supplier quotes and documents, comments; nothing that commits money
 */
export const PROCUREMENT_TEAM = ['PROCUREMENT_MANAGER', 'PROCUREMENT_OFFICER', 'PROCUREMENT_TRAINEE'];
export const BUYER_ROLES = ['SUPER_ADMIN', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER', 'PROCUREMENT_MANAGER', 'PROCUREMENT_OFFICER'];
/** Who records supplier quotes and their documents (buyers, and the trainee). */
export const QUOTE_ROLES = [...BUYER_ROLES, 'PROCUREMENT_TRAINEE'];
/** Who may put another buyer in charge of a request (anyone in BUYER_ROLES may take one themselves). */
export const ASSIGN_OTHERS_ROLES = ['SUPER_ADMIN', 'PROCUREMENT_MANAGER', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER'];
/** Who records quotes for a category (pure). */
export const quoteRolesFor = (category) => (category === 'ICT' ? ICT_BUYER_ROLES : QUOTE_ROLES);
// ICT buys its own equipment, licences and services (category ICT).
export const ICT_BUYER_ROLES = ['SUPER_ADMIN', 'ICT_ADMIN'];
export const buyerRolesFor = (category) => (category === 'ICT' ? ICT_BUYER_ROLES : BUYER_ROLES);
/** Where a purchase's notices point: ICT purchasing for ICT, else Workshop Stores. */
export const purchasingLink = (category) => (category === 'ICT' ? '/ict/purchasing' : '/stores/purchasing');
const FINANCE_TELL = ['FINANCE_MANAGER', 'FINANCE_OFFICER'];

// Item category → purchase category (for the approval chain override).
const CATEGORY_OF_ITEM = {
  SPARE_PART: 'PARTS', BATTERY: 'PARTS', OTHER_WORKSHOP: 'PARTS', TYRE: 'TYRES', LUBRICANT: 'LUBRICANTS',
  PPE: 'PPE', SAFETY_ITEM: 'PPE', TOOL: 'TOOLS', WORKSHOP_ASSET: 'TOOLS', WORKSHOP_CONSUMABLE: 'CONSUMABLES',
};
export const purchaseCategoryOf = (itemCategory) => CATEGORY_OF_ITEM[itemCategory] || 'OTHER';

// What a service / non-stock line is charged to when its goods are received.
export const SERVICE_ACCOUNTS = {
  'COST:WORKSHOP': 'Workshop & maintenance (outside repairs, services)',
  MAINTENANCE_PARTS_EXPENSE: 'Maintenance: spare parts',
  TYRE_EXPENSE: 'Tyres',
  LUBRICANT_EXPENSE: 'Lubricants & oils',
  WORKSHOP_CONSUMABLES_EXPENSE: 'Workshop consumables & tools',
  PPE_EXPENSE: 'PPE & safety equipment',
  'COST:ADMINISTRATION': 'Administration',
  // ICT: hardware is capitalised (a fixed asset); software, internet and supplies are expenses.
  IT_EQUIPMENT: 'IT equipment (capitalised: laptops, desktops, network, phones)',
  IT_SOFTWARE_EXPENSE: 'Software, licences & subscriptions',
  IT_COMMUNICATIONS_EXPENSE: 'Internet & communications',
  IT_SUPPLIES_EXPENSE: 'IT supplies, accessories & repairs',
  'COST:OTHER': 'Other',
};
/** Accounts an ICT purchase line may be charged to. */
export const ICT_ACCOUNTS = ['IT_EQUIPMENT', 'IT_SOFTWARE_EXPENSE', 'IT_COMMUNICATIONS_EXPENSE', 'IT_SUPPLIES_EXPENSE'];
const DEFAULT_SERVICE_ACCOUNT = {
  SERVICES: 'COST:WORKSHOP', PARTS: 'MAINTENANCE_PARTS_EXPENSE', TYRES: 'TYRE_EXPENSE', LUBRICANTS: 'LUBRICANT_EXPENSE',
  PPE: 'PPE_EXPENSE', TOOLS: 'WORKSHOP_CONSUMABLES_EXPENSE', CONSUMABLES: 'WORKSHOP_CONSUMABLES_EXPENSE', ICT: 'IT_EQUIPMENT', OTHER: 'COST:OTHER',
};

/* ── Settings ─────────────────────────────────────────────────────────── */

// evaluationWeights: how quotes are scored (services/procurement/award.service.js), in per cent.
// lpoValidDays / poConditions: the printed PO and LPO (purchaseOrderPdf.service.js); no conditions = the standard wording.
export const DEFAULT_PROCUREMENT_SETTINGS = { priceTolerancePct: 10, evaluationWeights: { price: 50, quality: 20, delivery: 15, warranty: 10, terms: 5 }, lpoValidDays: 30, poConditions: null };
export const MAX_PO_CONDITIONS = 15;
const settingsKey = (companyId) => `procurement.settings.${companyId}`;
export async function procurementSettings(companyId) {
  const row = companyId ? await prisma.setting.findUnique({ where: { key: settingsKey(companyId) } }).catch(() => null) : null;
  let saved = {};
  try { saved = row?.value ? JSON.parse(row.value) : {}; } catch { saved = {}; }
  return { ...DEFAULT_PROCUREMENT_SETTINGS, ...saved };
}
export async function saveProcurementSettings(companyId, input, actor) {
  const current = await procurementSettings(companyId);
  const pct = input?.priceTolerancePct === undefined ? current.priceTolerancePct : Number(input.priceTolerancePct);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) throw ApiError.badRequest('Price tolerance must be between 0 and 100 per cent');
  let weights = current.evaluationWeights;
  if (input?.evaluationWeights !== undefined) {
    const w = input.evaluationWeights || {};
    weights = {};
    for (const k of Object.keys(DEFAULT_PROCUREMENT_SETTINGS.evaluationWeights)) {
      const v = Number(w[k] ?? 0);
      if (!Number.isFinite(v) || v < 0 || v > 100) throw ApiError.badRequest('Each evaluation weight is between 0 and 100');
      weights[k] = v;
    }
    if (Object.values(weights).reduce((a, b) => a + b, 0) <= 0) throw ApiError.badRequest('Give at least one evaluation criterion a weight');
  }
  // The printed order: how long an LPO stays valid, and its conditions (none = the standard wording).
  let lpoValidDays = current.lpoValidDays ?? DEFAULT_PROCUREMENT_SETTINGS.lpoValidDays;
  if (input?.lpoValidDays !== undefined) {
    lpoValidDays = Number(input.lpoValidDays);
    if (!Number.isInteger(lpoValidDays) || lpoValidDays < 1 || lpoValidDays > 365) throw ApiError.badRequest('An LPO is valid for 1 to 365 days');
  }
  let poConditions = current.poConditions ?? null;
  if (input?.poConditions !== undefined) {
    if (input.poConditions === null) poConditions = null;
    else {
      if (!Array.isArray(input.poConditions)) throw ApiError.badRequest('Conditions are a list');
      const list = input.poConditions.map((c) => String(c ?? '').trim()).filter(Boolean);
      if (list.length > MAX_PO_CONDITIONS) throw ApiError.badRequest(`At most ${MAX_PO_CONDITIONS} conditions`);
      if (list.some((c) => c.length > 400)) throw ApiError.badRequest('Keep each condition under 400 characters');
      poConditions = list.length ? list : null;
    }
  }
  const value = JSON.stringify({ priceTolerancePct: pct, evaluationWeights: weights, lpoValidDays, poConditions });
  await prisma.setting.upsert({ where: { key: settingsKey(companyId) }, create: { key: settingsKey(companyId), value }, update: { value } });
  await logActivity({ userId: actor.id, action: 'UPDATE', entity: 'ProcurementSettings', entityId: companyId, metadata: { priceTolerancePct: pct, evaluationWeights: weights, lpoValidDays, poConditions } }).catch(() => null);
  return { priceTolerancePct: pct, evaluationWeights: weights, lpoValidDays, poConditions };
}

/** Over the approved amount by more than the tolerance (pure). */
export function overApproved(approved, ordered, pct) {
  return D(ordered).gt(D(approved).mul(D(1).plus(D(pct).div(100))).plus(0.005));
}

/* ── Helpers ──────────────────────────────────────────────────────────── */

const chainOf = (companyId, category) => getChain(companyId, { kind: 'purchase', department: PURCHASE_CATEGORIES[category] ? category : null });
const metaOf = (pr) => (pr?.approvalChain && typeof pr.approvalChain === 'object' ? pr.approvalChain : {});
const asRequest = (pr) => ({ status: pr.status, riskFlags: { chain: metaOf(pr).chain || [] } });
const requesters = (pr) => [pr.requestedById];
const titleOf = (pr) => `${pr.number} · ${money(pr.estimatedTotal, pr.currency)}`;

async function event(client, { companyId, requisitionId = null, orderId = null }, action, { from = null, to = null, user = null, comment = null } = {}) {
  return client.purchaseEvent.create({ data: { companyId, requisitionId, orderId, action, fromStatus: from, toStatus: to, userId: user?.id || null, userRole: user?.role || null, comment } });
}

/** Where a requester follows their purchase: their own request, open to every department. */
const requestLink = (pr) => `/procurement/requests?open=${pr.id}`;

async function tell(userIds, { title, message, severity = 'INFO', category = null, link = purchasingLink(category) }) {
  for (const userId of [...new Set(userIds.filter(Boolean))]) {
    await notify({ userId, type: 'PROCUREMENT', severity, title, message, link }).catch(() => null);
  }
}

async function buyersOf(companyId, warehouseId = null, category = null) {
  const people = (await companyUsers(companyId, buyerRolesFor(category).filter((r) => r !== 'SUPER_ADMIN')).catch(() => [])).map((u) => u.id);
  if (warehouseId) {
    const w = await prisma.storeWarehouse.findUnique({ where: { id: warehouseId }, select: { keeperId: true } }).catch(() => null);
    if (w?.keeperId) people.push(w.keeperId);
  }
  return people;
}

async function historyFor(ids) {
  if (!ids.length) return new Map();
  const rows = await prisma.purchaseEvent.findMany({ where: { requisitionId: { in: ids } }, orderBy: { createdAt: 'asc' } });
  const users = [...new Set(rows.map((r) => r.userId).filter(Boolean))];
  const people = users.length ? await prisma.user.findMany({ where: { id: { in: users } }, select: { id: true, firstName: true, lastName: true, email: true } }) : [];
  const name = new Map(people.map((u) => [u.id, nameOf(u)]));
  const out = new Map();
  for (const r of rows) {
    if (!out.has(r.requisitionId)) out.set(r.requisitionId, []);
    out.get(r.requisitionId).push({ ...r, userName: name.get(r.userId) || null });
  }
  return out;
}

/** Approval state for many requisitions: levels, approvals, who it waits for, whether `user` may act. */
export async function purchaseStates(prs, user = null, historyMap = null) {
  const hist = historyMap || await historyFor(prs.map((r) => r.id));
  const out = new Map();
  const peopleCache = new Map();
  for (const pr of prs) {
    const p = approvalProgress(asRequest(pr), hist.get(pr.id) || []);
    const { current, ...st } = p;
    st.waitingFor = null;
    st.history = (hist.get(pr.id) || []).map((h) => ({ action: h.action, at: h.createdAt, by: h.userName, role: h.userRole, comment: h.comment, toStatus: h.toStatus }));
    if (current) {
      const k = `${pr.companyId}|${JSON.stringify(current)}`;
      if (!peopleCache.has(k)) peopleCache.set(k, await levelPeople(current, pr.companyId));
      const people = peopleCache.get(k);
      st.waitingFor = { step: p.done + 1, label: levelLabel(current), people: people.map((u) => ({ id: u.id, name: nameOf(u), role: u.role })) };
      if (user) {
        const chain = await chainOf(pr.companyId, pr.category);
        const already = st.approvals.some((a) => a.by?.id === user.id);
        const own = requesters(pr).includes(user.id);
        const emergency = isEmergency(user, chain) || user.role === 'SUPER_ADMIN';
        st.yourTurn = people.some((u) => u.id === user.id) && !already && !own;
        st.canAct = st.yourTurn || (emergency && (!own || user.role === 'SUPER_ADMIN'));
        st.actsAsEmergency = st.canAct && !st.yourTurn;
      }
    }
    out.set(pr.id, st);
  }
  return out;
}

async function loadPr(client, id) {
  const pr = await client.purchaseRequisition.findUnique({ where: { id: String(id) }, include: { lines: true } });
  if (!pr) throw ApiError.notFound('Purchase requisition not found');
  return pr;
}

async function cleanLines(tx, companyId, lines) {
  const list = (lines || []).filter((l) => l && (l.itemId || String(l.description || '').trim()));
  if (!list.length) throw ApiError.badRequest('Add at least one item or service');
  const out = [];
  const categories = [];
  for (const l of list) {
    const qty = Number(l.quantity);
    const cost = Number(l.estUnitCost ?? l.unitCost ?? 0);
    if (!Number.isFinite(qty) || qty <= 0) throw ApiError.badRequest('Each quantity must be greater than zero');
    if (!Number.isFinite(cost) || cost < 0) throw ApiError.badRequest('An estimated cost cannot be negative');
    let description = String(l.description || '').trim();
    let unit = l.unit || null;
    if (l.itemId) {
      const item = await storeItem(tx, companyId, l.itemId);
      description = description || item.name;
      unit = unit || item.unit;
      categories.push(purchaseCategoryOf(item.category));
    } else {
      categories.push('SERVICES');
    }
    out.push({ itemId: l.itemId || null, description, unit, quantity: q3(qty), estUnitCost: D(cost).toDecimalPlaces(4).toNumber(), materialLineId: l.materialLineId || null });
  }
  const total = out.reduce((s, l) => s.plus(D(l.quantity).mul(l.estUnitCost)), D(0));
  return { lines: out, total: m2(total), category: [...new Set(categories)].length === 1 ? categories[0] : 'OTHER' };
}

/** Snapshot the levels that apply and record the submission. */
async function submit(tx, pr, user, { resubmit = false } = {}) {
  const chain = await chainOf(pr.companyId, pr.category);
  const base = await levelsFor(chain, pr.companyId, pr.estimatedTotal, pr.currency, new Date());
  // An urgent purchase goes one band up only if asked; an emergency one may be completed by an emergency approver.
  const { levels, band } = base;
  const approvalChain = { chain: levels, bandUpTo: band.upTo, chainCurrency: chain.currency, emergency: pr.urgency === 'EMERGENCY', escalatedSteps: [] };
  const fresh = await tx.purchaseRequisition.update({ where: { id: pr.id }, data: { approvalChain, status: 'SUBMITTED', rejectionReason: null }, include: { lines: true } });
  await event(tx, { companyId: pr.companyId, requisitionId: pr.id }, 'SUBMIT', { from: resubmit ? pr.status : null, to: 'SUBMITTED', user, comment: resubmit ? 'Resubmitted' : null });
  return { fresh, levels };
}

async function notifyFirst(pr, levels) {
  if (!levels.length) return;
  const people = await levelPeople(levels[0], pr.companyId);
  await tell(people.map((u) => u.id).filter((id) => !requesters(pr).includes(id)), {
    severity: pr.urgency === 'NORMAL' ? 'ACTION_REQUIRED' : 'ACTION_REQUIRED',
    title: `Your approval: purchase requisition (step 1 of ${levels.length})${pr.urgency !== 'NORMAL' ? ` · ${pr.urgency}` : ''}`,
    message: `${titleOf(pr)} · ${pr.justification}`,
    link: '/approvals',
  });
  if (pr.urgency === 'EMERGENCY') {
    const chain = await chainOf(pr.companyId, pr.category);
    const em = await emergencyPeople(chain, pr.companyId);
    await tell(em.map((u) => u.id).filter((id) => !requesters(pr).includes(id)), { severity: 'ACTION_REQUIRED', title: `Emergency purchase: ${pr.number}`, message: `${titleOf(pr)} · ${pr.justification}. As an emergency approver you may approve it ahead of the remaining levels.`, link: '/approvals' });
  }
}

/* ── Purchase requisitions ────────────────────────────────────────────── */

/** Raise and submit a purchase requisition. */
export async function createPurchaseRequisition(input, actor) {
  const companyId = input.companyId;
  if (!companyId) throw ApiError.badRequest('Choose the company');
  const justification = String(input.justification || '').trim();
  if (justification.length < 5) throw ApiError.badRequest('Say why the purchase is needed');
  const urgency = URGENCIES.includes(String(input.urgency || '').toUpperCase()) ? String(input.urgency).toUpperCase() : 'NORMAL';
  const ict = String(input.category || '').toUpperCase() === 'ICT';
  if (ict && (input.lines || []).some((l) => l?.itemId)) throw ApiError.badRequest('ICT purchases are described line by line, not taken from the Workshop store list');
  const pr = await prisma.$transaction(async (tx) => {
    const { lines, total, category } = await cleanLines(tx, companyId, input.lines);
    let mr = null;
    if (input.materialRequisitionId) {
      mr = await tx.materialRequisition.findUnique({ where: { id: input.materialRequisitionId }, include: { lines: true } });
      if (!mr || mr.companyId !== companyId) throw ApiError.badRequest('Stores requisition not found');
      const covered = lines.map((l) => l.materialLineId).filter(Boolean);
      if (covered.length) {
        const open = await tx.purchaseRequisition.findMany({ where: { companyId, materialRequisitionId: mr.id, status: { in: OPEN_PR } }, include: { lines: true } });
        const dup = open.find((o) => o.lines.some((l) => covered.includes(l.materialLineId)));
        if (dup) throw ApiError.conflict(`These shortages are already on purchase requisition ${dup.number}`);
      }
    }
    const warehouse = input.warehouseId ? await warehouseOf(tx, companyId, input.warehouseId) : mr ? { id: mr.warehouseId } : null;
    const number = await nextStoresNumber(tx, 'purchaseRequisition', companyId, 'PRQ');
    const created = await tx.purchaseRequisition.create({ data: {
      companyId, number, status: 'SUBMITTED',
      source: mr ? 'STORES_SHORTAGE' : (String(input.source || '').toUpperCase() === 'REORDER' ? 'REORDER' : 'MANUAL'),
      category: PURCHASE_CATEGORIES[String(input.category || '').toUpperCase()] ? String(input.category).toUpperCase() : category,
      urgency, warehouseId: warehouse?.id || null, materialRequisitionId: mr?.id || null,
      jobId: mr?.jobId || input.jobId || null, vehicleId: mr?.vehicleId || input.vehicleId || null, tripId: mr?.tripId || input.tripId || null,
      department: input.department || null, justification, currency: String(input.currency || 'TZS').toUpperCase().slice(0, 3), estimatedTotal: total,
      preferredVendorId: input.preferredVendorId || null, preferredSupplier: input.preferredSupplier || null,
      neededBy: input.neededBy ? new Date(input.neededBy) : null, requestedById: actor.id,
      // Centralized procurement: the requesting department and the record in its module.
      requestingDepartment: input.requestingDepartment || (String(input.category || '').toUpperCase() === 'ICT' ? 'ICT' : (mr?.jobId || input.jobId) ? 'WORKSHOP' : mr || String(input.source || '').toUpperCase() === 'REORDER' ? 'STORES' : 'OTHER'),
      sourceModule: input.sourceModule ? String(input.sourceModule).slice(0, 40) : null,
      sourceRecordType: input.sourceRecordType ? String(input.sourceRecordType).slice(0, 60) : (mr ? 'MaterialRequisition' : null),
      sourceRecordId: input.sourceRecordId ? String(input.sourceRecordId).slice(0, 60) : (mr ? mr.id : null),
      sourceLabel: input.sourceLabel ? String(input.sourceLabel).slice(0, 200) : (mr ? `Stores requisition ${mr.number}` : null),
      sourceLink: input.sourceLink && String(input.sourceLink).startsWith('/') ? String(input.sourceLink).slice(0, 300) : null,
      lines: { create: lines },
    }, include: { lines: true } });
    return (await submit(tx, created, actor)).fresh;
  });
  await logActivity({ userId: actor.id, action: 'CREATE', entity: 'PurchaseRequisition', entityId: pr.id, metadata: { number: pr.number, total: Number(pr.estimatedTotal), urgency: pr.urgency } }).catch(() => null);
  await notifyFirst(pr, metaOf(pr).chain || []);
  return pr;
}

/** Approve the level waiting on `user` (or complete an emergency as an emergency approver). */
export async function approvePurchaseRequisition(id, user, { note = null, ip = null } = {}) {
  const pr = await loadPr(prisma, id);
  if (pr.status !== 'SUBMITTED') throw ApiError.conflict('This requisition is not waiting for approval');
  const st = (await purchaseStates([pr], user)).get(pr.id);
  if (!st.waitingFor) throw ApiError.conflict('This requisition has passed every approval level');
  if (requesters(pr).includes(user.id) && user.role !== 'SUPER_ADMIN') throw ApiError.forbidden('You cannot approve a purchase you requested yourself');
  if (!st.canAct) {
    const already = st.approvals.some((a) => a.by?.id === user.id);
    throw ApiError.forbidden(already
      ? 'You have already approved an earlier level of this requisition; the next level needs someone else'
      : `This requisition is waiting for ${st.waitingFor.label}${st.waitingFor.people.length ? ` (${st.waitingFor.people.map((p) => p.name).join(', ')})` : ''}`);
  }
  const completesEmergency = !!metaOf(pr).emergency && !!st.actsAsEmergency;
  const last = completesEmergency || st.done + 1 >= st.total;
  const to = last ? 'APPROVED' : 'SUBMITTED';
  const res = await prisma.purchaseRequisition.updateMany({ where: { id: pr.id, status: 'SUBMITTED', updatedAt: pr.updatedAt }, data: { status: to, ...(last ? { approvedAt: new Date() } : {}) } });
  if (!res.count) throw ApiError.conflict('Someone else acted on this requisition just now; refresh and try again');
  await event(prisma, { companyId: pr.companyId, requisitionId: pr.id }, st.actsAsEmergency ? 'APPROVE_EMERGENCY' : 'APPROVE_STEP', { from: 'SUBMITTED', to, user, comment: note });
  if (last) await event(prisma, { companyId: pr.companyId, requisitionId: pr.id }, 'APPROVED', { from: 'SUBMITTED', to: 'APPROVED', user, comment: completesEmergency ? 'Approved as an emergency' : null });
  await logActivity({ userId: user.id, action: 'APPROVE', entity: 'PurchaseRequisition', entityId: pr.id, metadata: { step: st.done + 1, of: st.total, to, emergency: !!st.actsAsEmergency }, ipAddress: ip }).catch(() => null);
  const fresh = await loadPr(prisma, pr.id);
  if (last) {
    await tell(requesters(fresh), { category: fresh.category, link: requestLink(fresh), title: `Purchase approved: ${fresh.number}`, message: `${titleOf(fresh)} ${completesEmergency ? 'was approved as an emergency' : 'passed every approval level'}. A purchase order can now be raised.` });
    await tell((await buyersOf(fresh.companyId, fresh.warehouseId, fresh.category)).filter((x) => x !== user.id), { category: fresh.category, severity: 'ACTION_REQUIRED', title: `Raise a purchase order: ${fresh.number}`, message: `${titleOf(fresh)} · ${fresh.justification}${fresh.urgency !== 'NORMAL' ? ` · ${fresh.urgency}` : ''}` });
    if (completesEmergency) {
      for (const l of st.levels.slice(st.done)) {
        const people = await levelPeople({ roles: l.roles, userIds: l.userIds }, fresh.companyId);
        await tell(people.map((u) => u.id).filter((x) => x !== user.id), { title: 'Emergency purchase approved: for your review', message: `${titleOf(fresh)} was approved as an emergency by ${user.firstName || 'an emergency approver'} before it reached ${l.label}.` });
      }
    }
  } else {
    const lvl = st.levels[st.done + 1];
    if (lvl) {
      const people = await levelPeople({ roles: lvl.roles, userIds: lvl.userIds }, fresh.companyId);
      await tell(people.map((u) => u.id).filter((x) => !requesters(fresh).includes(x)), { severity: 'ACTION_REQUIRED', title: `Your approval: purchase requisition (step ${st.done + 2} of ${st.total})`, message: `${titleOf(fresh)} · ${fresh.justification}`, link: '/approvals' });
    }
  }
  return fresh;
}

/** Send it back to the requester to fix (return) or refuse it (reject). */
export async function returnPurchaseRequisition(id, user, { reject = false, reason = null, ip = null } = {}) {
  const pr = await loadPr(prisma, id);
  if (pr.status !== 'SUBMITTED') throw ApiError.conflict('This requisition is not waiting for approval');
  const why = String(reason || '').trim();
  if (!why) throw ApiError.badRequest(reject ? 'Give a reason when rejecting' : 'Say what needs to change');
  const st = (await purchaseStates([pr], user)).get(pr.id);
  const chain = await chainOf(pr.companyId, pr.category);
  const atLevel = st.waitingFor?.people.some((p) => p.id === user.id);
  if (!(atLevel || isEmergency(user, chain) || user.role === 'SUPER_ADMIN')) throw ApiError.forbidden(st.waitingFor ? `Only ${st.waitingFor.label} can return or reject it at this step` : 'Not allowed');
  const to = reject ? 'REJECTED' : 'RETURNED';
  const res = await prisma.purchaseRequisition.updateMany({ where: { id: pr.id, status: 'SUBMITTED', updatedAt: pr.updatedAt }, data: { status: to, rejectionReason: why, ...(reject ? { closedAt: new Date() } : {}) } });
  if (!res.count) throw ApiError.conflict('Someone else acted on this requisition just now; refresh and try again');
  await event(prisma, { companyId: pr.companyId, requisitionId: pr.id }, reject ? 'REJECT' : 'RETURN', { from: 'SUBMITTED', to, user, comment: why });
  await logActivity({ userId: user.id, action: reject ? 'REJECT' : 'RETURN', entity: 'PurchaseRequisition', entityId: pr.id, metadata: { reason: why }, ipAddress: ip }).catch(() => null);
  await tell(requesters(pr), { category: pr.category, link: requestLink(pr), severity: 'ACTION_REQUIRED', title: `Purchase requisition ${reject ? 'rejected' : 'returned'}: ${pr.number}`, message: `${titleOf(pr)}: ${why}` });
  return loadPr(prisma, pr.id);
}

/** The requester fixes a returned requisition and sends it again (the chain is worked out afresh). */
export async function resubmitPurchaseRequisition(id, user, changes = {}) {
  const pr0 = await loadPr(prisma, id);
  if (pr0.status !== 'RETURNED') throw ApiError.conflict('Only a returned requisition can be resubmitted');
  if (!requesters(pr0).includes(user.id) && user.role !== 'SUPER_ADMIN') throw ApiError.forbidden('Only the requester can resubmit it');
  const pr = await prisma.$transaction(async (tx) => {
    const data = {};
    if (changes.lines) {
      const { lines, total } = await cleanLines(tx, pr0.companyId, changes.lines);
      await tx.purchaseRequisitionLine.deleteMany({ where: { requisitionId: pr0.id } });
      for (const l of lines) await tx.purchaseRequisitionLine.create({ data: { ...l, requisitionId: pr0.id } });
      data.estimatedTotal = total;
    }
    if (changes.justification) data.justification = String(changes.justification).trim();
    if (changes.urgency && URGENCIES.includes(String(changes.urgency).toUpperCase())) data.urgency = String(changes.urgency).toUpperCase();
    const updated = Object.keys(data).length ? await tx.purchaseRequisition.update({ where: { id: pr0.id }, data, include: { lines: true } }) : pr0;
    return (await submit(tx, updated, user, { resubmit: true })).fresh;
  });
  await notifyFirst(pr, metaOf(pr).chain || []);
  return pr;
}

/** Withdraw a requisition nothing has been ordered on; one partly ordered is closed (no more orders). */
export async function cancelPurchaseRequisition(id, user, { reason = null } = {}) {
  const pr = await loadPr(prisma, id);
  if (!OPEN_PR.includes(pr.status)) throw ApiError.conflict('This requisition is already closed');
  if (!requesters(pr).includes(user.id) && !BUYER_ROLES.includes(user.role)) throw ApiError.forbidden('Only the requester or a Workshop Manager can cancel it');
  const ordered = pr.lines.some((l) => D(l.orderedQty).gt(0));
  const to = ordered ? 'CLOSED' : 'CANCELLED';
  const res = await prisma.purchaseRequisition.updateMany({ where: { id: pr.id, updatedAt: pr.updatedAt }, data: { status: to, closedAt: new Date() } });
  if (!res.count) throw ApiError.conflict('Someone else acted on this requisition just now; refresh and try again');
  await event(prisma, { companyId: pr.companyId, requisitionId: pr.id }, ordered ? 'CLOSED' : 'CANCEL', { from: pr.status, to, user, comment: reason || null });
  return loadPr(prisma, pr.id);
}

/** Lines to buy for a Stores requisition's shortages (a prefill: the user edits and submits it). */
export async function shortagePrefill(materialRequisitionId) {
  const mr = await prisma.materialRequisition.findUnique({ where: { id: materialRequisitionId }, include: { lines: true } });
  if (!mr) throw ApiError.notFound('Stores requisition not found');
  const short = mr.lines.map((l) => ({ l, ...lineState(l) })).filter((x) => x.short > 0);
  if (!short.length || !['APPROVED', 'PARTIALLY_ISSUED'].includes(mr.status)) throw ApiError.badRequest('Nothing on this requisition is short');
  const items = await prisma.inventoryItem.findMany({ where: { id: { in: short.map((x) => x.l.itemId) } } });
  const bal = await prisma.stockBalance.findMany({ where: { warehouseId: mr.warehouseId, itemId: { in: short.map((x) => x.l.itemId) } } });
  const byId = new Map(items.map((i) => [i.id, i]));
  const cost = new Map(bal.map((b) => [b.itemId, Number(b.avgCost || 0)]));
  return {
    companyId: mr.companyId, materialRequisitionId: mr.id, warehouseId: mr.warehouseId, jobId: mr.jobId, vehicleId: mr.vehicleId,
    urgency: mr.priority === 'URGENT' ? 'URGENT' : 'NORMAL',
    justification: `Short in Stores for ${mr.number}`,
    lines: short.map((x) => ({ itemId: x.l.itemId, description: byId.get(x.l.itemId)?.name || 'Item', unit: byId.get(x.l.itemId)?.unit, quantity: x.short, estUnitCost: cost.get(x.l.itemId) || Number(byId.get(x.l.itemId)?.unitCost || 0), materialLineId: x.l.id })),
  };
}

/** Requisitions waiting for approval, as approvals-inbox items. */
export async function purchaseInbox(user, { companyId = null } = {}) {
  const rows = await prisma.purchaseRequisition.findMany({ where: { status: 'SUBMITTED', ...(companyId ? { companyId } : {}) }, include: { lines: true }, orderBy: { createdAt: 'asc' }, take: 300 });
  if (!rows.length) return [];
  const states = await purchaseStates(rows, user);
  const creators = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.requestedById))] } }, select: { id: true, firstName: true, lastName: true, email: true } });
  const nm = new Map(creators.map((u) => [u.id, nameOf(u)]));
  return rows.map((r) => ({
    id: r.id, kind: 'PURCHASE_REQUISITION', actionPath: `/approvals/purchase/${r.id}`, companyId: r.companyId, number: r.number,
    description: `Purchase: ${r.lines.map((l) => `${q3(l.quantity)} × ${l.description}`).join(', ')}`.slice(0, 240),
    justification: r.justification, category: r.category, categoryLabel: PURCHASE_CATEGORIES[r.category] || r.category,
    department: 'WORKSHOP_STORES', urgency: r.urgency, isEmergency: r.urgency === 'EMERGENCY',
    amount: Number(r.estimatedTotal), currency: r.currency, status: r.status, createdAt: r.createdAt,
    createdBy: { id: r.requestedById, name: nm.get(r.requestedById) || null },
    ...states.get(r.id),
  })).filter((x) => x.waitingFor);
}

/** Remind a level that has sat too long, and tell the emergency approvers (once per level). */
export async function runPurchaseSweep({ now = new Date() } = {}) {
  const out = { escalated: 0 };
  try {
    const waiting = await prisma.purchaseRequisition.findMany({ where: { status: 'SUBMITTED' }, take: 500 });
    const hist = await historyFor(waiting.map((r) => r.id));
    for (const pr of waiting) {
      const chain = await chainOf(pr.companyId, pr.category);
      const hours = Number(chain.escalateAfterHours || 0);
      if (!(hours > 0)) continue;
      const p = approvalProgress(asRequest(pr), hist.get(pr.id) || []);
      if (!p.current || !p.waitingSince) continue;
      const step = p.done + 1;
      const meta = metaOf(pr);
      if ((meta.escalatedSteps || []).includes(step)) continue;
      if (now - new Date(p.waitingSince) < hours * 36e5) continue;
      await prisma.purchaseRequisition.update({ where: { id: pr.id }, data: { approvalChain: { ...meta, escalatedSteps: [...(meta.escalatedSteps || []), step] } } });
      await event(prisma, { companyId: pr.companyId, requisitionId: pr.id }, 'ESCALATED', { comment: `Waiting at ${levelLabel(p.current)} for over ${hours} h` });
      const people = [...await levelPeople(p.current, pr.companyId), ...await emergencyPeople(chain, pr.companyId)];
      await tell(people.map((u) => u.id).filter((x) => !requesters(pr).includes(x)), { severity: 'ACTION_REQUIRED', title: `Overdue approval: ${pr.number}`, message: `${titleOf(pr)} has waited over ${hours} h at ${levelLabel(p.current)}.`, link: '/approvals' });
      out.escalated += 1;
    }
  } catch (err) {
    logger.warn({ err: err.message }, 'Purchase requisition sweep failed');
  }
  return out;
}

/* ── Purchase orders ──────────────────────────────────────────────────── */

async function lockRow(tx, table, id) {
  if (typeof tx.$executeRawUnsafe !== 'function') return;
  if (!['PurchaseRequisition', 'PurchaseOrder'].includes(table)) throw new Error('lockRow: unknown table');
  await tx.$executeRawUnsafe(`SELECT id FROM "${table}" WHERE id = $1 FOR UPDATE`, id);
}

/** What has been ordered on a requisition so far, at the orders' prices (live orders only). */
async function orderedValue(tx, requisitionId) {
  const orders = await tx.purchaseOrder.findMany({ where: { requisitionId, status: { not: 'CANCELLED' } }, include: { lines: true } });
  return orders.reduce((s, o) => s.plus(o.lines.reduce((t, l) => {
    // A closed order counts only what it actually received.
    const qty = o.status === 'CLOSED' ? D(l.receivedQty) : D(l.quantity);
    return t.plus(qty.mul(D(l.unitCost)));
  }, D(0))), D(0));
}

/** Order (some of) an approved requisition from a supplier. */
/**
 * Raise a purchase order on an approved requisition. `approvedAmount` (internal, never
 * from a request body) is a higher total management approved in the award approval.
 */
export async function createPurchaseOrder(input, actor, { approvedAmount = null } = {}) {
  // Structured payment terms (full / part advance, on delivery, credit, instalments, custom).
  const paymentPlan = normalisePlan(input.paymentPlan);
  const po = await prisma.$transaction(async (tx) => {
    await lockRow(tx, 'PurchaseRequisition', input.requisitionId);
    const pr = await loadPr(tx, input.requisitionId);
    if (!ORDERABLE_PR.includes(pr.status)) throw ApiError.conflict(pr.status === 'SUBMITTED' ? 'The requisition is still waiting for approval' : `The requisition is ${pr.status.toLowerCase().replace(/_/g, ' ')}`);
    let supplierName = String(input.supplierName || '').trim();
    if (input.vendorId) {
      const v = await tx.vendor.findUnique({ where: { id: input.vendorId } });
      if (!v || (v.companyId && v.companyId !== pr.companyId && !v.allCompanies)) throw ApiError.badRequest('Supplier not found');
      // The supplier register can block a supplier: no new orders from it.
      const profile = tx.supplierProfile ? await tx.supplierProfile.findUnique({ where: { companyId_vendorId: { companyId: pr.companyId, vendorId: v.id } } }) : null;
      if (profile?.status === 'BLOCKED') throw ApiError.badRequest(`${v.name} is blocked${profile.statusReason ? `: ${profile.statusReason}` : ''}`);
      supplierName = supplierName || v.name;
    }
    if (!supplierName) throw ApiError.badRequest('Choose or enter the supplier');
    const wanted = (input.lines || []).filter((l) => Number(l.quantity) > 0);
    if (!wanted.length) throw ApiError.badRequest('Order at least one line');
    if (new Set(wanted.map((line) => line.requisitionLineId)).size !== wanted.length) throw ApiError.badRequest('Enter each requisition line once per purchase order.');
    const lines = [];
    for (const w of wanted) {
      const pl = pr.lines.find((l) => l.id === w.requisitionLineId);
      if (!pl) throw ApiError.badRequest('Line not found on the requisition');
      const left = q3(D(pl.quantity).minus(D(pl.orderedQty)));
      const qty = q3(w.quantity);
      if (qty > left + 1e-9) throw ApiError.badRequest(`Only ${left} more of ${pl.description} can be ordered on ${pr.number}`);
      const unitCost = Number(w.unitCost ?? pl.estUnitCost);
      if (!Number.isFinite(unitCost) || unitCost < 0) throw ApiError.badRequest('Enter the unit price of each line');
      // An ICT line goes to an ICT account (hardware is capitalised); others to any service account.
      const allowed = pr.category === 'ICT' ? ICT_ACCOUNTS.includes(w.postingKey) : !!SERVICE_ACCOUNTS[w.postingKey];
      const postingKey = pl.itemId ? null : (allowed ? w.postingKey : DEFAULT_SERVICE_ACCOUNT[pr.category] || 'COST:OTHER');
      lines.push({ pl, data: { requisitionLineId: pl.id, itemId: pl.itemId, description: pl.description, unit: pl.unit, quantity: qty, unitCost: D(unitCost).toDecimalPlaces(4).toNumber(), postingKey } });
    }
    const total = m2(lines.reduce((s, l) => s.plus(D(l.data.quantity).mul(l.data.unitCost)), D(0)));
    const { priceTolerancePct } = await procurementSettings(pr.companyId);
    const before = await orderedValue(tx, pr.id);
    const ceiling = approvedAmount != null && D(approvedAmount).gt(D(pr.estimatedTotal)) ? approvedAmount : pr.estimatedTotal;
    if (overApproved(ceiling, before.plus(total), priceTolerancePct)) {
      throw ApiError.badRequest(`Orders would total ${money(m2(before.plus(total)), pr.currency)}, more than ${priceTolerancePct}% over the approved ${money(pr.estimatedTotal, pr.currency)}: raise a new requisition for the difference`);
    }
    const needsStore = lines.some((l) => l.data.itemId);
    const warehouseId = needsStore ? (input.warehouseId ? (await warehouseOf(tx, pr.companyId, input.warehouseId)).id : pr.warehouseId || (await defaultWarehouse(tx, pr.companyId)).id) : (input.warehouseId || pr.warehouseId || null);
    const number = await nextStoresNumber(tx, 'purchaseOrder', pr.companyId, 'PO');
    const order = await tx.purchaseOrder.create({ data: {
      companyId: pr.companyId, number, requisitionId: pr.id, vendorId: input.vendorId || null, supplierName, warehouseId,
      status: 'ISSUED', currency: pr.currency, total, expectedAt: input.expectedAt ? new Date(input.expectedAt) : null,
      paymentTerms: describePlan(paymentPlan) || input.paymentTerms || null, paymentPlan: paymentPlan || undefined, notes: input.notes || null, createdById: actor.id,
      lines: { create: lines.map((l) => l.data) },
    }, include: { lines: true } });
    for (const l of lines) await tx.purchaseRequisitionLine.update({ where: { id: l.pl.id }, data: { orderedQty: q3(D(l.pl.orderedQty).plus(l.data.quantity)) } });
    const fresh = await loadPr(tx, pr.id);
    const allOrdered = fresh.lines.every((l) => D(l.orderedQty).gte(D(l.quantity)));
    await tx.purchaseRequisition.update({ where: { id: pr.id }, data: { status: allOrdered ? 'ORDERED' : 'PARTIALLY_ORDERED' } });
    await event(tx, { companyId: pr.companyId, requisitionId: pr.id, orderId: order.id }, 'ORDERED', { from: pr.status, to: allOrdered ? 'ORDERED' : 'PARTIALLY_ORDERED', user: actor, comment: `${number} · ${supplierName} · ${money(total, pr.currency)}` });
    return { order, pr };
  });
  await logActivity({ userId: actor.id, action: 'CREATE', entity: 'PurchaseOrder', entityId: po.order.id, metadata: { number: po.order.number, total: Number(po.order.total), requisition: po.pr.number } }).catch(() => null);
  // Finance gets the agreed terms, and a payment request for each advance.
  const advances = paymentPlan ? await raiseAdvanceRequests(po.order, actor).catch((e) => ({ raised: [], errors: [e.message] })) : { raised: [], errors: [] };
  await tellFinanceOfTerms(po.order, advances).catch(() => null);
  if (advances.raised.length) {
    await event(prisma, { companyId: po.pr.companyId, requisitionId: po.pr.id, orderId: po.order.id }, 'ADVANCE_REQUESTED', { user: actor, comment: advances.raised.map((r) => `${r.number} ${money(r.amount, po.order.currency)}`).join(', ') }).catch(() => null);
  }
  po.order.advanceRequests = advances.raised;
  po.order.advanceErrors = advances.errors;
  await tell(requesters(po.pr), { category: po.pr.category, link: requestLink(po.pr), title: `Ordered: ${po.order.number}`, message: `${po.pr.number} ordered from ${po.order.supplierName} · ${money(po.order.total, po.order.currency)}${po.order.expectedAt ? ` · expected ${po.order.expectedAt.toISOString().slice(0, 10)}` : ''}` });
  return po.order;
}

const ASSET_TYPES = ['LAPTOP', 'DESKTOP', 'PRINTER', 'ROUTER', 'SWITCH', 'UPS', 'MOBILE_PHONE', 'CCTV_DEVICE', 'OTHER'];

/** Asset details for a received hardware line, checked before anything is written (pure). */
export function hardwareAssets(line, qty, input = {}) {
  if (!Number.isInteger(Number(qty))) throw ApiError.badRequest(`${line.description}: equipment is received in whole units`);
  const serials = (input.serialNumbers || input.assets?.map((a) => a.serialNumber) || []).map((x) => String(x || '').trim());
  if (serials.length > qty) throw ApiError.badRequest(`${line.description}: ${serials.length} serial numbers for ${qty} received`);
  const given = serials.filter(Boolean);
  if (new Set(given).size !== given.length) throw ApiError.badRequest(`${line.description}: a serial number is repeated`);
  const type = ASSET_TYPES.includes(String(input.assetType || '').toUpperCase()) ? String(input.assetType).toUpperCase() : null;
  return Array.from({ length: qty }, (_, i) => ({ serialNumber: serials[i] || null, name: String(input.assetName || line.description).slice(0, 200), type, categoryId: input.assetCategoryId || null }));
}

const isHardware = (ol) => !ol.itemId && ol.postingKey === 'IT_EQUIPMENT';

/** Whole units, serials not repeated and not already on the asset register (before the GRN is written). */
async function checkIctAssets(tx, po, plan, wanted) {
  for (const p of plan.filter((x) => isHardware(x.ol))) {
    const rows = hardwareAssets(p.ol, Number(p.qty), wanted.find((w) => w.orderLineId === p.ol.id) || {});
    for (const row of rows) {
      if (row.serialNumber && await tx.asset.findFirst({ where: { serialNumber: row.serialNumber, companyId: po.companyId }, select: { id: true } })) {
        throw ApiError.conflict(`Serial number ${row.serialNumber} is already registered as an asset`);
      }
    }
  }
}

/** ICT hardware received on a GRN is registered as ICT assets, linked to the order and the GRN line. */
async function registerIctAssets(tx, { po, grn, plan, wanted, actor }) {
  const hardware = plan.filter((p) => isHardware(p.ol));
  if (!hardware.length) return [];
  const company = await tx.company.findUnique({ where: { id: po.companyId } }).catch(() => null);
  const created = [];
  for (const p of hardware) {
    const input = wanted.find((w) => w.orderLineId === p.ol.id) || {};
    const grnLine = grn.lines.find((l) => l.orderLineId === p.ol.id);
    const rows = hardwareAssets(p.ol, Number(p.qty), input);
    const category = rows[0]?.categoryId ? await tx.assetCategory.findUnique({ where: { id: rows[0].categoryId } }).catch(() => null) : null;
    for (const row of rows) {
      const assetCode = await generateAssetCode({ company, category, site: null, location: null });
      const asset = await tx.asset.create({ data: {
        assetCode, serialNumber: row.serialNumber, name: row.name, type: row.type, status: 'IN_STOCK', sourceModule: 'ICT',
        companyId: po.companyId, categoryId: category?.id || null, vendorId: po.vendorId || null,
        purchaseDate: new Date(), purchaseCost: Number(p.ol.unitCost),
        purchaseOrderId: po.id, goodsReceiptLineId: grnLine?.id || null,
        history: { create: { action: 'CREATED', details: `Received on ${grn.number} (${po.number}) from ${po.supplierName}`, performedBy: actor.id } },
      }, select: { id: true, assetCode: true, serialNumber: true } });
      created.push(asset);
    }
  }
  return created;
}

/** Receive goods against an order: a GRN. Stock lines go into Stores at the order price. */
export async function receiveGoods(orderId, input, actor) {
  const out = await prisma.$transaction(async (tx) => {
    await lockRow(tx, 'PurchaseOrder', orderId);
    const po = await tx.purchaseOrder.findUnique({ where: { id: orderId }, include: { lines: true } });
    if (!po) throw ApiError.notFound('Purchase order not found');
    if (!OPEN_PO.includes(po.status)) throw ApiError.conflict(`This order is ${po.status.toLowerCase().replace(/_/g, ' ')}`);
    const supplierRef = String(input.supplierRef || '').trim() || null;
    if (supplierRef) {
      const existing = await tx.goodsReceipt.findFirst({ where: { orderId: po.id, supplierRef }, select: { number: true } });
      if (existing) throw ApiError.conflict(`This supplier delivery is already recorded on ${existing.number}.`);
    }
    const wanted = (input.lines || []).filter((l) => Number(l.quantity) > 0);
    // Quality inspection: delivered, rejected (with the reason) and accepted per line.
    // Only what was accepted goes into stock, counts as received and can be billed.
    const inspected = inspectLines(po.lines, wanted);
    const plan = inspected.filter((p) => p.qty > 0);
    // ICT hardware: check units and serial numbers before anything is written.
    await checkIctAssets(tx, po, plan, wanted);
    const number = await nextStoresNumber(tx, 'goodsReceipt', po.companyId, 'GRN');
    const stock = plan.filter((p) => p.ol.itemId);
    const inspection = inspectionStatusOf(inspected);
    const movements = stock.length ? await receiveStock(tx, {
      companyId: po.companyId, warehouseId: po.warehouseId, actor, mode: 'SUPPLIER', receiptNo: number,
      lines: stock.map((p) => ({ itemId: p.ol.itemId, quantity: p.qty, unitCost: Number(p.ol.unitCost) })),
      vendorId: po.vendorId, supplierName: po.supplierName, supplierRef, currency: po.currency,
      reason: `Received on ${po.number}`,
    }) : [];
    const movementOf = new Map(stock.map((p, i) => [p.ol.id, movements[i]?.id || null]));
    const lines = inspected.map((p) => ({
      orderLineId: p.ol.id, itemId: p.ol.itemId, quantity: p.qty, unitCost: Number(p.ol.unitCost), totalCost: m2(D(p.qty).mul(D(p.ol.unitCost))),
      movementId: movementOf.get(p.ol.id) || null, postingKey: p.ol.itemId ? null : p.ol.postingKey || 'COST:OTHER',
      deliveredQty: p.delivered, rejectedQty: p.rejected, rejectReason: p.rejectReason, returnStatus: p.rejected > 0 ? 'TO_RETURN' : null,
    }));
    const value = m2(lines.reduce((s, l) => s.plus(l.totalCost), D(0)));
    const grn = await tx.goodsReceipt.create({ data: {
      companyId: po.companyId, number, orderId: po.id, warehouseId: po.warehouseId, supplierRef,
      currency: po.currency, value, notes: input.notes || null, receivedById: actor.id, lines: { create: lines },
      inspectionStatus: inspection, inspectedById: actor.id, inspectionNotes: input.inspectionNotes ? String(input.inspectionNotes).slice(0, 1000) : null,
    }, include: { lines: true } });
    for (const p of plan) await tx.purchaseOrderLine.update({ where: { id: p.ol.id }, data: { receivedQty: q3(D(p.ol.receivedQty).plus(p.qty)) } });
    const assets = await registerIctAssets(tx, { po, grn, plan, wanted, actor });
    const fresh = await tx.purchaseOrder.findUnique({ where: { id: po.id }, include: { lines: true } });
    const all = fresh.lines.every((l) => D(l.receivedQty).gte(D(l.quantity)));
    // A delivery rejected in full leaves a fresh order as it was.
    const to = all ? 'RECEIVED' : po.status === 'ISSUED' && !plan.length ? 'ISSUED' : 'PARTIALLY_RECEIVED';
    await tx.purchaseOrder.update({ where: { id: po.id }, data: { status: to } });
    const rejectedNote = inspected.filter((p) => p.rejected > 0).map((p) => `${p.rejected} ${p.ol.description} rejected (${p.rejectReason})`).join('; ');
    await event(tx, { companyId: po.companyId, requisitionId: po.requisitionId, orderId: po.id }, inspection === 'REJECTED' ? 'REJECTED_ON_DELIVERY' : 'RECEIVED', { from: po.status, to, user: actor, comment: `${number} · ${money(value, po.currency)}${rejectedNote ? ` · ${rejectedNote}` : ''}` });
    // Stock bought for a department: an approved requisition for it, with the stock reserved, for Stores to issue.
    const prFull = po.requisitionId ? await tx.purchaseRequisition.findUnique({ where: { id: po.requisitionId }, include: { lines: true } }) : null;
    const issued = await issueToDepartment(tx, {
      pr: prFull, po, stockLines: stock, actor,
      deps: { createRequisition, reserveStock, departmentLabel: (p) => p.department || String(p.requestingDepartment || 'Department').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()) },
    });
    const topped = stock.length && po.warehouseId ? await topUpWaiting(tx, { companyId: po.companyId, warehouseId: po.warehouseId, itemIds: stock.map((p) => p.ol.itemId) }) : [];
    return { grn, po, topped, assets, inspected, issued };
  });
  await logActivity({ userId: actor.id, action: 'GOODS_RECEIVED', entity: 'GoodsReceipt', entityId: out.grn.id, metadata: { number: out.grn.number, order: out.po.number, value: Number(out.grn.value) } }).catch(() => null);
  const pr = out.po.requisitionId ? await prisma.purchaseRequisition.findUnique({ where: { id: out.po.requisitionId } }) : null;
  if (pr && Number(out.grn.value) > 0) await tell(requesters(pr), { category: pr.category, title: `Goods received: ${out.po.number}`, message: `${out.grn.number} · ${money(out.grn.value, out.grn.currency)} from ${out.po.supplierName}${out.issued ? `. Stores will issue it to you (${out.issued.number}).` : ''}`, link: `/procurement/requests?open=${pr.id}` });
  await tellRejected({ po: out.po, grn: out.grn, lines: out.inspected, pr, buyerIds: (await buyersOf(out.po.companyId, out.po.warehouseId, pr?.category).catch(() => [])).filter((x) => x !== actor.id) }).catch(() => null);
  const finance = (await companyUsers(out.po.companyId, FINANCE_TELL).catch(() => [])).map((u) => u.id);
  if (Number(out.grn.value) > 0) await tell(finance, { title: `Supplier bill to record: ${out.grn.number}`, message: `${out.po.supplierName} · ${money(out.grn.value, out.grn.currency)} received on ${out.po.number}`, link: '/finance/payables?tab=stores' });
  if (out.assets.length) {
    await tell([actor.id, ...(pr ? requesters(pr) : [])], { category: 'ICT', title: `${out.assets.length} asset${out.assets.length === 1 ? '' : 's'} registered from ${out.grn.number}`, message: out.assets.slice(0, 5).map((a) => `${a.assetCode}${a.serialNumber ? ` (${a.serialNumber})` : ''}`).join(', ') + (out.assets.length > 5 ? '…' : ''), link: '/assets' });
  }
  for (const r of out.topped) await tell([r.requestedById], { title: `Stock arrived for ${r.number}`, message: 'Items you were waiting for are now reserved and can be issued.', link: '/stores/requisitions' });
  return out.grn;
}

/** Cancel an order nothing was received on, or close one part-received (no more deliveries). */
export async function cancelPurchaseOrder(orderId, user, { reason = null } = {}) {
  if (!reason || String(reason).trim().length < 3) throw ApiError.badRequest('Give the reason');
  const po = await prisma.$transaction(async (tx) => {
    await lockRow(tx, 'PurchaseOrder', orderId);
    const o = await tx.purchaseOrder.findUnique({ where: { id: orderId }, include: { lines: true } });
    if (!o) throw ApiError.notFound('Purchase order not found');
    if (!OPEN_PO.includes(o.status)) throw ApiError.conflict(`This order is already ${o.status.toLowerCase().replace(/_/g, ' ')}`);
    const received = o.lines.some((l) => D(l.receivedQty).gt(0));
    const to = received ? 'CLOSED' : 'CANCELLED';
    await tx.purchaseOrder.update({ where: { id: o.id }, data: { status: to, ...(received ? { closedAt: new Date() } : { cancelledAt: new Date() }), cancelReason: String(reason).trim() } });
    // What will not come back on the requisition, so it can be ordered elsewhere.
    if (o.requisitionId) {
      await lockRow(tx, 'PurchaseRequisition', o.requisitionId);
      const pr = await loadPr(tx, o.requisitionId);
      for (const l of o.lines) {
        const back = q3(D(l.quantity).minus(D(l.receivedQty)));
        const pl = pr.lines.find((x) => x.id === l.requisitionLineId);
        if (pl && back > 0) await tx.purchaseRequisitionLine.update({ where: { id: pl.id }, data: { orderedQty: q3(Decimal.max(0, D(pl.orderedQty).minus(back))) } });
      }
      if (['ORDERED', 'PARTIALLY_ORDERED'].includes(pr.status)) {
        const fresh = await loadPr(tx, pr.id);
        const any = fresh.lines.some((l) => D(l.orderedQty).gt(0));
        await tx.purchaseRequisition.update({ where: { id: pr.id }, data: { status: any ? 'PARTIALLY_ORDERED' : 'APPROVED' } });
      }
    }
    await event(tx, { companyId: o.companyId, requisitionId: o.requisitionId, orderId: o.id }, received ? 'CLOSED' : 'CANCEL', { from: o.status, to, user, comment: String(reason).trim() });
    return { ...o, status: to };
  });
  await logActivity({ userId: user.id, action: po.status === 'CLOSED' ? 'CLOSE' : 'CANCEL', entity: 'PurchaseOrder', entityId: po.id, metadata: { reason } }).catch(() => null);
  return po;
}

export default {
  createPurchaseRequisition, approvePurchaseRequisition, returnPurchaseRequisition, resubmitPurchaseRequisition, cancelPurchaseRequisition,
  createPurchaseOrder, receiveGoods, cancelPurchaseOrder, purchaseStates, purchaseInbox, runPurchaseSweep, shortagePrefill, procurementSettings,
};
