/*
 * Centralized procurement (phase 1): one request queue for every department,
 * and each request traceable from submission to handover.
 *
 * - Every purchase requisition carries its requesting department and the
 *   record it came from in that department's module (a job card, an ICT
 *   request, a SHEQ need…), with a link back.
 * - Five statuses are kept apart, each from the records that decide it:
 *     approval     the requisition's approval chain
 *     procurement  sourcing (requests for quotation) and ordering
 *     delivery     goods received against the orders, expected dates, delays
 *     payment      the supplier bills against the orders, paid or not
 *     issuance     stock issued from the store, or the department's receipt confirmation
 *   with the next action, who has it, and how far along the request is.
 * - Procurement's queue lists every department's requests with stock
 *   already available per line; departments see their own ("My requests").
 * - One shared timeline per request: the purchase events, comments and
 *   documents (OperationalComment, entity "PurchaseRequisition").
 * - A Procurement officer is assigned; the requesting department confirms
 *   receipt before the request closes.
 *
 * Reuses the requisition, approval chain, order, receipt, bill and stock
 * records: nothing here duplicates a workflow.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { notify } from '../notification.service.js';
import { PURCHASE_CATEGORIES } from '../approvals/chain.service.js';
import { storeFile } from '../storage.service.js';
import { ASSIGN_OTHERS_ROLES, buyerRolesFor, purchaseStates } from './procurement.service.js';
import { awardStates } from './award.service.js';

export const DEPARTMENTS = {
  WORKSHOP: { label: 'Workshop', link: '/workshop' },
  STORES: { label: 'Stores', link: '/stores' },
  ICT: { label: 'ICT', link: '/ict/purchasing' },
  SHEQ: { label: 'SHEQ', link: '/sheq' },
  FLEET: { label: 'Fleet & Transport', link: '/fleet' },
  FUEL: { label: 'Fuel', link: '/fuel' },
  OPERATIONS: { label: 'Operations', link: '/fleet' },
  HR: { label: 'HR', link: '/hr' },
  FINANCE: { label: 'Finance', link: '/finance' },
  COMPLIANCE: { label: 'Compliance', link: '/compliance' },
  ADMINISTRATION: { label: 'Administration', link: '/' },
  OTHER: { label: 'Other', link: '/' },
};
/** Who handles procurement: the buyers (and, for ICT purchases, ICT's own buyers). */
export const PROCUREMENT_ROLES = ['SUPER_ADMIN', 'WORKSHOP_MANAGER', 'DEPARTMENT_MANAGER', 'ICT_ADMIN', 'GENERAL_MANAGER', 'GCEO', 'GCFO', 'FINANCE_MANAGER', 'PROCUREMENT_MANAGER', 'PROCUREMENT_OFFICER', 'PROCUREMENT_TRAINEE'];
const DAY = 864e5;
const LIVE_PO = (o) => o.status !== 'CANCELLED';
const OPEN_PO = ['ISSUED', 'PARTIALLY_RECEIVED'];

/** The department a requisition came from: as recorded, else as its source shows (pure). */
export function departmentOf(pr) {
  if (pr.requestingDepartment && DEPARTMENTS[pr.requestingDepartment]) return pr.requestingDepartment;
  if (pr.category === 'ICT') return 'ICT';
  if (pr.jobId) return 'WORKSHOP';
  if (['STORES_SHORTAGE', 'REORDER'].includes(pr.source)) return 'STORES';
  return 'OTHER';
}

/** The department a person most likely asks for, from their role, job title or department (pure). */
export function departmentForUser(user = {}, departmentName = '') {
  const role = user.role || '';
  if (role === 'WORKSHOP_MANAGER') return 'WORKSHOP';
  if (role.startsWith('ICT_')) return 'ICT';
  if (role.startsWith('SHEQ_')) return 'SHEQ';
  if (['TRANSPORT_MANAGER', 'TRANSPORT_COORDINATOR', 'TRACKING_OFFICER', 'DRIVER'].includes(role)) return 'FLEET';
  if (role === 'OPERATIONS_MANAGER') return 'OPERATIONS';
  if (role.startsWith('FINANCE_') || ['TREASURY', 'GCFO'].includes(role)) return 'FINANCE';
  if (role === 'HR_MANAGER') return 'HR';
  if (role.startsWith('COMPLIANCE_')) return 'COMPLIANCE';
  const text = `${departmentName} ${user.jobTitle || ''}`.toLowerCase();
  const rules = [[/workshop|maintenance|mechanic/, 'WORKSHOP'], [/store|warehouse|procure/, 'STORES'], [/\bict\b|\bit\b|information/, 'ICT'], [/sheq|safety|health|quality/, 'SHEQ'],
    [/fuel/, 'FUEL'], [/fleet|transport|logistic/, 'FLEET'], [/operation/, 'OPERATIONS'], [/finance|account|treasury/, 'FINANCE'], [/\bhr\b|human|payroll/, 'HR'],
    [/compliance/, 'COMPLIANCE'], [/admin/, 'ADMINISTRATION']];
  return (rules.find(([re]) => re.test(text)) || [null, 'OTHER'])[1];
}

const sum = (xs, f) => xs.reduce((t, x) => t + (Number(f(x)) || 0), 0);
const lane = (status, label, tone, extra = {}) => ({ status, label, tone, ...extra });

/**
 * The five statuses of one request, the next action and who has it (pure).
 * ctx: { orders: [{ number, status, expectedAt, lines: [{ quantity, receivedQty }] }],
 *        rfqs: [{ number, status }], bills: [{ purchaseOrderRef, amount, amountPaid, status, dueDate }],
 *        materialRequisition: { status } | null, approval: { waitingFor } | null, now }
 */
export function requestTracker(pr, { orders = [], rfqs = [], bills = [], advances = [], rejected = [], materialRequisition = null, approval = null, now = new Date() } = {}) {
  const live = orders.filter(LIVE_PO);
  const stopped = ['REJECTED', 'CANCELLED'].includes(pr.status);

  // Approval (the requisition, then the second approval of the supplier chosen)
  const awardRfq = !stopped ? rfqs.find((r) => r.status === 'PENDING_APPROVAL') : null;
  const approvalLane = pr.status === 'SUBMITTED' ? lane('PENDING', approval?.waitingFor ? `Waiting for ${approval.waitingFor.label}` : 'Waiting for approval', 'warning')
    : pr.status === 'RETURNED' ? lane('RETURNED', 'Returned for changes', 'warning')
      : pr.status === 'REJECTED' ? lane('REJECTED', 'Rejected', 'error')
        : pr.status === 'CANCELLED' ? lane('CANCELLED', 'Cancelled', 'default')
          : awardRfq ? lane('AWARD_PENDING', awardRfq.waitingFor ? `Supplier choice waiting for ${awardRfq.waitingFor.label}` : 'Supplier choice waiting for approval', 'warning')
            : lane('APPROVED', 'Approved', 'success', { at: pr.approvedAt || null });

  // Procurement (sourcing and ordering)
  const openRfq = rfqs.find((r) => r.status === 'OPEN');
  const procurementLane = stopped ? lane('STOPPED', 'Stopped', 'default')
    : ['SUBMITTED', 'RETURNED'].includes(pr.status) ? lane('WAITING', 'Waiting for approval', 'default')
      : pr.status === 'PARTIALLY_ORDERED' ? lane('PART_ORDERED', 'Partly ordered', 'info', { orders: live.map((o) => o.number) })
        : ['ORDERED', 'CLOSED'].includes(pr.status) ? lane('ORDERED', live.length ? `Ordered: ${live.map((o) => o.number).join(', ')}` : 'Ordered', 'success', { orders: live.map((o) => o.number) })
          : awardRfq ? lane('AWARD_APPROVAL', `Supplier chosen (${awardRfq.number}); waiting for approval`, 'info')
            : openRfq ? lane('SOURCING', `Collecting quotes (${openRfq.number})`, 'info')
            : lane('TO_SOURCE', 'To source and order', 'warning');

  // Delivery (only goods accepted at inspection count as received)
  const numbers0 = new Set(live.map((o) => o.number));
  const ordered = sum(live.flatMap((o) => o.lines || []), (l) => l.quantity);
  const received = sum(live.flatMap((o) => o.lines || []), (l) => Math.min(Number(l.receivedQty || 0), Number(l.quantity || 0)));
  const due = live.filter((o) => OPEN_PO.includes(o.status) && o.expectedAt).map((o) => new Date(o.expectedAt)).sort((a, b) => a - b)[0] || null;
  const late = !!due && due < new Date(new Date(now).toDateString());
  const fullyOrdered = ['ORDERED', 'CLOSED'].includes(pr.status);
  // Goods rejected at inspection and still to go back: a replacement is due.
  const toReturn = rejected.filter((r) => numbers0.has(r.orderNumber) && r.returnStatus === 'TO_RETURN');
  const rejectNote = toReturn.length ? ` · ${toReturn.reduce((t, r) => t + Number(r.rejectedQty || 0), 0)} rejected, replacement due` : '';
  const deliveryLane = !live.length ? lane('NOT_ORDERED', stopped ? '—' : 'Not ordered yet', 'default')
    : received <= 0 && toReturn.length ? lane('AWAITING', `Delivery rejected at inspection${rejectNote.replace(' · ', ': ')}`, 'error', { expectedAt: due, late, rejected: true })
    : received <= 0 ? lane('AWAITING', late ? `Late: expected ${due.toISOString().slice(0, 10)}` : due ? `Expected ${due.toISOString().slice(0, 10)}` : 'Awaiting delivery', late ? 'error' : 'info', { expectedAt: due, late })
      : received + 1e-9 < ordered || !fullyOrdered ? lane('PARTIAL', `Part delivered (${Math.round((received / Math.max(ordered, 1e-9)) * 100)}%)${rejectNote}`, late ? 'error' : 'warning', { expectedAt: due, late })
        : lane('RECEIVED', 'Delivered', 'success');

  // Payment (supplier bills against the orders)
  const numbers = new Set(live.map((o) => o.number));
  const myBills = bills.filter((b) => numbers.has(b.purchaseOrderRef) && !['REJECTED', 'CANCELLED'].includes(b.status));
  const billed = sum(myBills, (b) => b.amount);
  const paid = sum(myBills, (b) => b.amountPaid);
  const orderValue = sum(live, (o) => o.status === 'CLOSED'
    ? sum(o.lines || [], (line) => Number(line.receivedQty) * Number(line.unitCost))
    : o.total);
  const nextDue = myBills.filter((b) => Number(b.amountPaid || 0) + 0.005 < Number(b.amount) && b.dueDate).map((b) => new Date(b.dueDate)).sort((a, b) => a - b)[0] || null;
  const overdue = !!nextDue && nextDue < new Date(new Date(now).toDateString());
  // Advances agreed in the payment terms (payment requests raised with the order).
  const myAdvances = advances.filter((a) => numbers.has(a.purchaseOrderNumber) && !['CANCELLED', 'REJECTED'].includes(a.status));
  const advanceDue = sum(myAdvances, (a) => a.totalAmount) - sum(myAdvances, (a) => a.paidAmount);
  const paymentLane = !live.length ? lane('NOT_DUE', '—', 'default')
    : !myBills.length && myAdvances.length && advanceDue > 0.005 ? lane('ADVANCE_DUE', `Advance to pay (${myAdvances.filter((a) => Number(a.paidAmount) + 0.005 < Number(a.totalAmount)).map((a) => a.number).join(', ')})`, 'warning', { advances: myAdvances.map((a) => a.number) })
    : !myBills.length && myAdvances.length && received <= 0 ? lane('ADVANCE_PAID', 'Advance paid; balance after delivery', 'info')
    : !myBills.length ? lane(received > 0 ? 'TO_BILL' : 'NOT_DUE', received > 0 ? 'Waiting for the supplier’s bill' : 'Nothing due yet', received > 0 ? 'warning' : 'default')
      : paid + 0.005 >= Math.max(billed, orderValue) ? lane('PAID', 'Paid', 'success')
        : paid > 0 ? lane('PART_PAID', 'Part paid', 'warning', { dueAt: nextDue, overdue })
          : lane('BILLED', overdue ? 'Payment overdue' : nextDue ? `Bill due ${nextDue.toISOString().slice(0, 10)}` : 'Billed, not paid', overdue ? 'error' : 'info', { dueAt: nextDue, overdue });

  // Issuance / handover
  const stockOnly = pr.lines?.length > 0 && pr.lines.every((line) => line.itemId);
  const toStock = !pr.materialRequisitionId && (pr.source === 'REORDER' || (pr.requestingDepartment === 'STORES' && stockOnly));
  const issuanceLane = toStock ? lane('TO_STOCK', received > 0 ? 'Into stock' : 'Restocks the store', 'default')
    : pr.receiptConfirmedAt ? lane('CONFIRMED', 'Receipt confirmed', 'success', { at: pr.receiptConfirmedAt })
      : materialRequisition && materialRequisition.status === 'ISSUED' ? lane('ISSUED', 'Issued; to confirm', 'info')
        : materialRequisition && materialRequisition.status === 'PARTIALLY_ISSUED' ? lane('PARTIAL', 'Part issued', 'warning')
          : materialRequisition && deliveryLane.status === 'RECEIVED' ? lane('TO_ISSUE', 'In the store; to issue', 'warning')
            : deliveryLane.status === 'RECEIVED' ? lane('TO_CONFIRM', 'Delivered; to confirm', 'warning')
            : lane('NOT_YET', 'Not yet', 'default');

  // Next action, who has it, progress
  let next = null;
  if (stopped) next = null;
  else if (pr.status === 'SUBMITTED') next = { action: 'Approve the request', who: 'APPROVER', people: approval?.waitingFor?.people?.map((p) => p.name) || [] };
  else if (pr.status === 'RETURNED') next = { action: 'Change and resubmit', who: 'REQUESTER' };
  else if (awardRfq) next = { action: 'Approve the supplier choice', who: 'APPROVER', people: awardRfq.waitingFor?.people?.map((p) => p.name) || [] };
  else if (['APPROVED', 'PARTIALLY_ORDERED'].includes(pr.status)) next = pr.officerId ? { action: openRfq ? 'Collect and compare quotes' : 'Source and order', who: 'OFFICER' } : { action: 'Assign a procurement officer', who: 'PROCUREMENT' };
  else if (paymentLane.status === 'ADVANCE_DUE' && deliveryLane.status !== 'RECEIVED') next = { action: 'Pay the supplier’s advance', who: 'FINANCE' };
  else if (deliveryLane.status !== 'RECEIVED') next = { action: late ? 'Chase the late delivery' : 'Receive the goods', who: 'STORES' };
  else if (['ISSUED', 'TO_CONFIRM'].includes(issuanceLane.status)) next = { action: 'Confirm receipt', who: 'REQUESTER' };
  else if (['TO_ISSUE', 'PARTIAL'].includes(issuanceLane.status)) next = { action: 'Issue to the department', who: 'STORES' };
  else if (['TO_BILL', 'BILLED', 'PART_PAID'].includes(paymentLane.status)) next = { action: paid + 0.005 >= billed ? 'Record the supplier’s bill' : 'Pay the supplier', who: 'FINANCE' };
  const steps = [approvalLane.status === 'APPROVED', ['ORDERED'].includes(procurementLane.status), deliveryLane.status === 'RECEIVED', ['CONFIRMED', 'TO_STOCK'].includes(issuanceLane.status) && deliveryLane.status === 'RECEIVED', paymentLane.status === 'PAID'];
  const stage = stopped ? pr.status
    : pr.status === 'SUBMITTED' || pr.status === 'RETURNED' ? 'APPROVAL'
      : ['APPROVED', 'PARTIALLY_ORDERED'].includes(pr.status) ? 'SOURCING'
        : deliveryLane.status !== 'RECEIVED' ? 'DELIVERY'
          : !['CONFIRMED', 'TO_STOCK'].includes(issuanceLane.status) ? 'HANDOVER'
            : 'DONE';
  return {
    stage, delayed: late || overdue,
    progressPct: stopped ? 0 : Math.round((steps.filter(Boolean).length / steps.length) * 100),
    approval: approvalLane, procurement: procurementLane, delivery: deliveryLane, payment: paymentLane, issuance: issuanceLane, next,
  };
}

/* ── Loading ─────────────────────────────────────────────────────────────── */

async function contextFor(prs, user = null) {
  const ids = prs.map((p) => p.id);
  if (!ids.length) return { orders: new Map(), rfqs: new Map(), bills: [], mrs: new Map(), states: new Map(), names: new Map(), stock: new Map() };
  const [orders, rfqs, mrs, states] = await Promise.all([
    prisma.purchaseOrder.findMany({ where: { requisitionId: { in: ids } }, select: { id: true, number: true, requisitionId: true, status: true, expectedAt: true, supplierName: true, total: true, currency: true, lines: { select: { quantity: true, receivedQty: true, unitCost: true } } } }),
    prisma.purchaseRfq.findMany({ where: { requisitionId: { in: ids } }, select: { id: true, companyId: true, number: true, requisitionId: true, status: true, approvalChain: true, recommendedById: true } }).catch(() => []),
    prisma.materialRequisition.findMany({ where: { id: { in: prs.map((p) => p.materialRequisitionId).filter(Boolean) } }, select: { id: true, number: true, status: true } }),
    purchaseStates(prs, user),
  ]);
  // Supplier choices waiting for the second approval: who they wait for.
  const pending = rfqs.filter((r) => r.status === 'PENDING_APPROVAL');
  if (pending.length) {
    const st = await awardStates(pending).catch(() => new Map());
    for (const r of pending) r.waitingFor = st.get(r.id)?.waitingFor || null;
  }
  // Goods rejected at inspection on these orders.
  const rejected = orders.length ? await (async () => prisma.goodsReceiptLine.findMany({ where: { rejectedQty: { gt: 0 }, receipt: { orderId: { in: orders.map((o) => o.id) } } }, select: { rejectedQty: true, returnStatus: true, receipt: { select: { orderId: true } } } }))().catch(() => []) : [];
  const orderNo = new Map(orders.map((o) => [o.id, o.number]));
  // Purchase order numbers are unique within a company.
  const companyOf = new Map(prs.map((pr) => [pr.id, pr.companyId]));
  const orderCompanies = new Map();
  for (const order of orders) {
    const companyId = companyOf.get(order.requisitionId);
    if (!orderCompanies.has(companyId)) orderCompanies.set(companyId, []);
    orderCompanies.get(companyId).push(order.number);
  }
  const orderGroups = [...orderCompanies];
  const [advances, bills] = orderGroups.length ? await Promise.all([
    prisma.paymentRequest.findMany({
      where: {
        OR: orderGroups.map(([companyId, numbers]) => ({ companyId, purchaseOrderNumber: { in: numbers } })),
        deletedAt: null, riskFlags: { path: ['category'], equals: 'SUPPLIER_ADVANCE' },
      },
      select: { companyId: true, number: true, status: true, totalAmount: true, paidAmount: true, purchaseOrderNumber: true },
    }),
    prisma.finSupplierBill.findMany({
      where: { OR: orderGroups.map(([companyId, numbers]) => ({ companyId, purchaseOrderRef: { in: numbers } })) },
      select: { companyId: true, purchaseOrderRef: true, amount: true, amountPaid: true, status: true, dueDate: true },
    }),
  ]) : [[], []];
  const userIds = [...new Set(prs.flatMap((p) => [p.requestedById, p.officerId, p.receiptConfirmedById]).filter(Boolean))];
  const itemIds = [...new Set(prs.flatMap((p) => (p.lines || []).map((l) => l.itemId)).filter(Boolean))];
  const [users, balances] = await Promise.all([
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true } }) : [],
    itemIds.length ? prisma.stockBalance.findMany({ where: { itemId: { in: itemIds } }, select: { itemId: true, quantity: true, reserved: true } }) : [],
  ]);
  const group = (rows, key) => rows.reduce((m, r) => m.set(r[key], [...(m.get(r[key]) || []), r]), new Map());
  const stock = new Map();
  for (const b of balances) stock.set(b.itemId, (stock.get(b.itemId) || 0) + Math.max(0, Number(b.quantity) - Number(b.reserved || 0)));
  return {
    orders: group(orders, 'requisitionId'), rfqs: group(rfqs, 'requisitionId'), bills, rejected: rejected.map((r) => ({ orderId: r.receipt.orderId, orderNumber: orderNo.get(r.receipt.orderId), rejectedQty: Number(r.rejectedQty), returnStatus: r.returnStatus })), advances: advances.map((a) => ({ ...a, totalAmount: Number(a.totalAmount), paidAmount: Number(a.paidAmount || 0) })),
    mrs: new Map(mrs.map((m) => [m.id, m])), states,
    names: new Map(users.map((u) => [u.id, `${u.firstName || ''} ${u.lastName || ''}`.trim()])), stock,
  };
}

/** One request as the queue and the departments see it. */
function shapeRequest(pr, ctx) {
  const dept = departmentOf(pr);
  const orders = (ctx.orders.get(pr.id) || []).map((o) => ({ ...o, total: Number(o.total) }));
  const orderIds = new Set(orders.map((o) => o.id));
  const mr = pr.materialRequisitionId ? ctx.mrs.get(pr.materialRequisitionId) || null : null;
  const tracker = requestTracker(pr, {
    orders, rfqs: ctx.rfqs.get(pr.id) || [],
    advances: (ctx.advances || []).filter((a) => a.companyId === pr.companyId),
    rejected: (ctx.rejected || []).filter((row) => orderIds.has(row.orderId)),
    bills: ctx.bills.filter((b) => b.companyId === pr.companyId),
    materialRequisition: mr, approval: ctx.states.get(pr.id),
  });
  return {
    id: pr.id, number: pr.number, companyId: pr.companyId, status: pr.status, category: pr.category, categoryLabel: PURCHASE_CATEGORIES[pr.category] || pr.category,
    urgency: pr.urgency, justification: pr.justification, currency: pr.currency, estimatedTotal: Number(pr.estimatedTotal), createdAt: pr.createdAt, neededBy: pr.neededBy,
    department: dept, departmentLabel: DEPARTMENTS[dept].label, departmentNote: pr.department || null,
    source: {
      module: pr.sourceModule || null, type: pr.sourceRecordType || null, id: pr.sourceRecordId || null,
      label: pr.sourceLabel || (mr ? `Stores requisition ${mr.number}` : null),
      link: pr.sourceLink || (pr.jobId ? `/workshop` : null),
    },
    requestedById: pr.requestedById, requestedByName: ctx.names.get(pr.requestedById) || null,
    officerId: pr.officerId, officerName: pr.officerId ? ctx.names.get(pr.officerId) || null : null,
    receiptConfirmedAt: pr.receiptConfirmedAt, receiptConfirmedByName: pr.receiptConfirmedById ? ctx.names.get(pr.receiptConfirmedById) || null : null, receiptNote: pr.receiptNote,
    lines: (pr.lines || []).map((l) => ({ id: l.id, itemId: l.itemId, description: l.description, unit: l.unit, quantity: Number(l.quantity), orderedQty: Number(l.orderedQty || 0), estUnitCost: Number(l.estUnitCost), inStock: l.itemId ? Math.round((ctx.stock.get(l.itemId) || 0) * 1000) / 1000 : null })),
    orders: orders.map((o) => ({ id: o.id, number: o.number, status: o.status, supplierName: o.supplierName, total: o.total, currency: o.currency, expectedAt: o.expectedAt })),
    tracker,
  };
}

const STAGES = ['APPROVAL', 'SOURCING', 'DELIVERY', 'HANDOVER', 'DONE', 'REJECTED', 'CANCELLED'];

/** Procurement's queue: every department's requests (all categories), newest first. */
export async function requestQueue(companyWhere, user, { department = null, stage = null } = {}) {
  const prs = await prisma.purchaseRequisition.findMany({
    where: { ...companyWhere, ...(department && DEPARTMENTS[department] ? { requestingDepartment: department } : {}) },
    include: { lines: true }, orderBy: { createdAt: 'desc' }, take: 400,
  });
  const ctx = await contextFor(prs, user);
  const rows = prs.map((p) => shapeRequest(p, ctx));
  return stage && STAGES.includes(stage) ? rows.filter((r) => r.tracker.stage === stage) : rows;
}

/** A department's own requests: the person's, and those of the department they manage. */
export async function myRequests(user) {
  const managed = await prisma.department.findMany({ where: { managerId: user.id }, select: { name: true } }).catch(() => []);
  const prs = await prisma.purchaseRequisition.findMany({
    where: { OR: [{ requestedById: user.id }, ...(managed.length ? [{ department: { in: managed.map((d) => d.name) } }] : [])] },
    include: { lines: true }, orderBy: { createdAt: 'desc' }, take: 200,
  });
  const ctx = await contextFor(prs, user);
  return prs.map((p) => shapeRequest(p, ctx));
}

/** Who may see a request: its requester, its officer, Procurement and Stores, approvers, its department's manager. */
async function assertCanSee(pr, user) {
  if (pr.requestedById === user.id || pr.officerId === user.id) return;
  if (PROCUREMENT_ROLES.includes(user.role) || ['SUPER_ADMIN'].includes(user.role)) return;
  const { STORES_VIEW_ROLES } = await import('../../controllers/workshop/storesController.js');
  if (STORES_VIEW_ROLES.includes(user.role)) return;
  if (pr.category === 'ICT' && ['ICT_ADMIN', 'ICT_TECHNICIAN'].includes(user.role)) return;
  const st = (await purchaseStates([pr], user)).get(pr.id);
  if (st?.yourTurn || st?.approvals?.some((a) => a.by?.id === user.id)) return;
  if (pr.department) {
    const dept = await prisma.department.findFirst({ where: { name: pr.department, managerId: user.id }, select: { id: true } }).catch(() => null);
    if (dept) return;
  }
  throw ApiError.notFound('Purchase request not found');
}

/**
 * The purchase requests behind a record in another module (a job card, a stores
 * requisition, or any source record), so that module shows how its purchase is
 * going. Only those the person may see.
 */
export async function linkedRequests(user, { jobId = null, materialRequisitionId = null, sourceRecordType = null, sourceRecordId = null } = {}) {
  const or = [
    ...(jobId ? [{ jobId: String(jobId) }] : []),
    ...(materialRequisitionId ? [{ materialRequisitionId: String(materialRequisitionId) }] : []),
    ...(sourceRecordType && sourceRecordId ? [{ sourceRecordType: String(sourceRecordType), sourceRecordId: String(sourceRecordId) }] : []),
  ];
  if (!or.length) return [];
  const prs = await prisma.purchaseRequisition.findMany({ where: { OR: or }, include: { lines: true }, orderBy: { createdAt: 'desc' }, take: 50 });
  // Those the person may open in full; anyone else who can see the record in that company
  // sees how the purchase is going, without amounts and without opening it.
  const { canAccessCompany } = await import('../../utils/companyScope.js');
  const visible = [];
  const limited = new Set();
  for (const pr of prs) {
    try { await assertCanSee(pr, user); visible.push(pr); } catch {
      if (await canAccessCompany(user, pr.companyId).catch(() => false)) { visible.push(pr); limited.add(pr.id); }
    }
  }
  if (!visible.length) return [];
  const ctx = await contextFor(visible, user);
  return visible.map((p) => {
    const row = shapeRequest(p, ctx);
    if (!limited.has(p.id)) return row;
    return { ...row, limited: true, estimatedTotal: null, justification: null, lines: row.lines.map((l) => ({ ...l, estUnitCost: null })), orders: row.orders.map((o) => ({ ...o, total: null })) };
  });
}

async function loadRequest(id) {
  const pr = await prisma.purchaseRequisition.findUnique({ where: { id: String(id) }, include: { lines: true } });
  if (!pr) throw ApiError.notFound('Purchase request not found');
  return pr;
}

/** One request with its tracker and the shared timeline (events, comments, documents). */
export async function requestDetail(id, user) {
  const pr = await loadRequest(id);
  await assertCanSee(pr, user);
  const ctx = await contextFor([pr], user);
  const row = shapeRequest(pr, ctx);
  const orderIds = row.orders.map((o) => o.id);
  const [events, comments] = await Promise.all([
    prisma.purchaseEvent.findMany({ where: { OR: [{ requisitionId: pr.id }, ...(orderIds.length ? [{ orderId: { in: orderIds } }] : [])] }, orderBy: { createdAt: 'asc' } }),
    prisma.operationalComment.findMany({ where: { entityType: 'PurchaseRequisition', entityId: pr.id }, orderBy: { createdAt: 'asc' } }),
  ]);
  const people = [...new Set([...events.map((e) => e.userId), ...comments.map((c) => c.userId)].filter(Boolean))];
  const users = people.length ? await prisma.user.findMany({ where: { id: { in: people } }, select: { id: true, firstName: true, lastName: true } }) : [];
  const nameOf = new Map(users.map((u) => [u.id, `${u.firstName || ''} ${u.lastName || ''}`.trim()]));
  const timeline = [
    ...events.map((e) => ({ id: e.id, kind: 'EVENT', at: e.createdAt, action: e.action, from: e.fromStatus, to: e.toStatus, by: nameOf.get(e.userId) || null, text: e.comment })),
    ...comments.map((c) => ({ id: c.id, kind: (c.attachments || []).length ? 'DOCUMENT' : 'COMMENT', at: c.createdAt, by: nameOf.get(c.userId) || null, text: c.body, attachments: c.attachments || [] })),
  ].sort((a, b) => new Date(a.at) - new Date(b.at));
  const canBuy = buyerRolesFor(pr.category).includes(user.role);
  return {
    ...row, timeline,
    can: {
      assign: canBuy, comment: true,
      confirmReceipt: (pr.requestedById === user.id || user.role === 'SUPER_ADMIN') && !pr.receiptConfirmedAt && ['ISSUED', 'TO_CONFIRM'].includes(row.tracker.issuance.status),
    },
  };
}

/** People to tell about a change on a request (never the one who made it). */
const partiesOf = (pr, actorId) => [...new Set([pr.requestedById, pr.officerId].filter((u) => u && u !== actorId))];
const linkOf = (pr) => `/procurement/requests?open=${pr.id}`;

/** Put a Procurement officer in charge (a buyer; themselves by default). */
export async function assignOfficer(id, { officerId = null }, actor) {
  const pr = await loadRequest(id);
  if (!buyerRolesFor(pr.category).includes(actor.role)) throw ApiError.forbidden(actor.role === 'PROCUREMENT_TRAINEE' ? 'A Procurement Trainee cannot take or assign requests: a Procurement Officer or Manager does' : 'Only a buyer can take or assign requests');
  const target = officerId || actor.id;
  // Anyone who buys may take a request; putting someone else in charge is the Procurement Manager's (or a manager's).
  if (target !== actor.id && !ASSIGN_OTHERS_ROLES.includes(actor.role) && pr.category !== 'ICT') throw ApiError.forbidden('Only the Procurement Manager assigns requests to others');
  const officer = await prisma.user.findUnique({ where: { id: target }, select: { id: true, firstName: true, lastName: true, role: true, isActive: true } });
  if (!officer || !officer.isActive) throw ApiError.badRequest('That person cannot handle purchases');
  if (!buyerRolesFor(pr.category).includes(officer.role)) throw ApiError.badRequest('The officer must be a buyer');
  await prisma.$transaction([
    prisma.purchaseRequisition.update({ where: { id: pr.id }, data: { officerId: officer.id, officerAssignedAt: new Date() } }),
    prisma.purchaseEvent.create({ data: { companyId: pr.companyId, requisitionId: pr.id, action: 'ASSIGNED', userId: actor.id, userRole: actor.role, comment: `${officer.firstName || ''} ${officer.lastName || ''}`.trim() } }),
  ]);
  const name = `${officer.firstName || ''} ${officer.lastName || ''}`.trim();
  for (const userId of partiesOf({ ...pr, officerId: officer.id }, actor.id)) {
    await notify({ userId, type: 'PROCUREMENT', title: `${pr.number}: ${name} is handling it`, message: userId === officer.id ? 'You are the Procurement officer for this request.' : `${name} in Procurement is sourcing your request.`, link: linkOf(pr) }).catch(() => null);
  }
  return requestDetail(pr.id, actor);
}

/** The requesting department confirms it received what it asked for; a fully delivered request closes. */
export async function confirmReceipt(id, { note = null }, actor) {
  const pr = await loadRequest(id);
  const detail = await requestDetail(pr.id, actor);
  if (!detail.can.confirmReceipt) throw ApiError.conflict(pr.receiptConfirmedAt ? 'Receipt is already confirmed' : 'Only the requester can confirm, once the goods are delivered or issued');
  const close = pr.status === 'ORDERED' && detail.tracker.delivery.status === 'RECEIVED';
  await prisma.$transaction([
    prisma.purchaseRequisition.update({ where: { id: pr.id }, data: { receiptConfirmedAt: new Date(), receiptConfirmedById: actor.id, receiptNote: note ? String(note).slice(0, 500) : null, ...(close ? { status: 'CLOSED', closedAt: new Date() } : {}) } }),
    prisma.purchaseEvent.create({ data: { companyId: pr.companyId, requisitionId: pr.id, action: 'RECEIPT_CONFIRMED', fromStatus: pr.status, toStatus: close ? 'CLOSED' : pr.status, userId: actor.id, userRole: actor.role, comment: note ? String(note).slice(0, 500) : null } }),
  ]);
  for (const userId of partiesOf(pr, actor.id)) await notify({ userId, type: 'PROCUREMENT', title: `${pr.number}: receipt confirmed`, message: 'The department confirmed it received what it asked for.', link: linkOf(pr) }).catch(() => null);
  await logActivity({ userId: actor.id, action: 'UPDATE', entity: 'PurchaseRequisition', entityId: pr.id, metadata: { number: pr.number, receiptConfirmed: true, closed: close } }).catch(() => null);
  return requestDetail(pr.id, actor);
}

/** A comment on the shared timeline; the requester and the officer are told. */
export async function addRequestComment(id, { body }, actor) {
  const pr = await loadRequest(id);
  await assertCanSee(pr, actor);
  const text = String(body || '').trim();
  if (!text) throw ApiError.badRequest('Write the comment');
  await prisma.operationalComment.create({ data: { companyId: pr.companyId, entityType: 'PurchaseRequisition', entityId: pr.id, userId: actor.id, body: text.slice(0, 4000) } });
  for (const userId of partiesOf(pr, actor.id)) await notify({ userId, type: 'PROCUREMENT', title: `${pr.number}: new comment`, message: text.slice(0, 160), link: linkOf(pr) }).catch(() => null);
  return requestDetail(pr.id, actor);
}

export const DOCUMENT_TYPES = { QUOTATION: 'Quotation', PROFORMA: 'Proforma invoice', SPECIFICATION: 'Specification', DELIVERY_NOTE: 'Delivery note', INVOICE: 'Invoice', OTHER: 'Other' };

/** A supporting document (quotation, proforma, specification…) on the shared timeline. */
export async function addRequestDocument(id, file, { docType = 'OTHER', note = null }, actor) {
  const pr = await loadRequest(id);
  await assertCanSee(pr, actor);
  if (!file?.buffer) throw ApiError.badRequest('Choose the file to attach');
  const type = DOCUMENT_TYPES[docType] ? docType : 'OTHER';
  const stored = await storeFile({ mediaType: 'other-files', buffer: file.buffer, originalName: file.originalname, mimeType: file.mimetype });
  await prisma.operationalComment.create({ data: {
    companyId: pr.companyId, entityType: 'PurchaseRequisition', entityId: pr.id, userId: actor.id,
    body: `${DOCUMENT_TYPES[type]}: ${file.originalname}${note ? ` — ${String(note).slice(0, 300)}` : ''}`,
    attachments: [{ name: file.originalname, url: stored.url, key: stored.key, docType: type, size: file.size || null }],
  } });
  for (const userId of partiesOf(pr, actor.id)) await notify({ userId, type: 'PROCUREMENT', title: `${pr.number}: ${DOCUMENT_TYPES[type].toLowerCase()} attached`, message: file.originalname, link: linkOf(pr) }).catch(() => null);
  return requestDetail(pr.id, actor);
}

/**
 * Late deliveries: open orders past their expected date. The requester and
 * the officer are told once a week while it stays late.
 */
export async function runDeliveryDelaySweep({ now = new Date() } = {}) {
  const today = new Date(now.toDateString());
  const late = await prisma.purchaseOrder.findMany({ where: { status: { in: OPEN_PO }, expectedAt: { lt: today }, requisitionId: { not: null } }, select: { id: true, number: true, supplierName: true, expectedAt: true, requisitionId: true }, take: 500 });
  if (!late.length) return { late: 0, told: 0 };
  const prs = await prisma.purchaseRequisition.findMany({ where: { id: { in: late.map((o) => o.requisitionId) } }, select: { id: true, number: true, requestedById: true, officerId: true } });
  const prBy = new Map(prs.map((p) => [p.id, p]));
  let told = 0;
  for (const o of late) {
    const pr = prBy.get(o.requisitionId);
    if (!pr) continue;
    const days = Math.round((today - new Date(o.expectedAt)) / DAY);
    for (const userId of [pr.requestedById, pr.officerId].filter(Boolean)) {
      // eslint-disable-next-line no-await-in-loop
      const sent = await notify({ userId, type: 'PROCUREMENT', severity: 'WARNING', title: `${pr.number}: delivery is late`, message: `${o.number} from ${o.supplierName} was expected ${days} day${days === 1 ? '' : 's'} ago.`, link: linkOf(pr), groupKey: `po-late-${o.id}`, onceSince: new Date(now.getTime() - 7 * DAY) }).catch(() => null);
      if (sent) told += 1;
    }
  }
  return { late: late.length, told };
}
