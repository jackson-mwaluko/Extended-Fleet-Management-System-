/*
 * Finance → Accounts payable (proposal §9): supplier bills with a three-way
 * check (purchase order, goods received, supplier invoice), verification,
 * approval, full / partial payment, reversal, ageing and supplier balances.
 * Released workshop jobs done by an outside supplier can be turned into a bill
 * in one step, without counting the repair cost twice.
 */
import { applyAdvancesToBill, billDueDate, lockSupplierOrder, supplierObligations } from '../../services/procurement/paymentTerms.service.js';
import { MATCH_OVERRIDE_ROLES, billMatch } from '../../services/procurement/inspection.service.js';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { COST_GROUP_KEYS, PAYABLE_BILL_STATUSES, PAYMENT_METHODS } from '../../services/finance/constants.js';
import { D, ageing, daysOverdue, monthsBetween, periodOf, round2, settledStatus } from '../../services/finance/money.js';
import { converterFor, getFinanceSettings } from '../../services/finance/ledger.service.js';
import {
  assertApprovalAuthority, assertNotSelf, assertPostingPeriodOpen, audit, ccy, dateOr, financeScope, loadOwned, money, nextNumber, withNumberRetry, writeCompany,
} from '../../services/finance/guards.js';
import { recordCashMovement } from './cashController.js';
import { claimFigures } from '../../services/insurance/accounting.js';
import { unbilledReceipts } from '../../services/stores/accounting.js';
import { onWorkshopBillPaid } from '../../services/workshop/jobCard.service.js';
import { treasuryOn, tellTreasury } from '../../services/treasury/access.js';
import { reverseTreasuryLine } from '../../services/treasury/paymentLines.js';

const outstanding = (b) => round2(D(b.amount).minus(D(b.amountPaid)));
const shape = (b, now = new Date()) => ({ ...b, outstanding: outstanding(b), daysOverdue: PAYABLE_BILL_STATUSES.includes(b.status) ? daysOverdue(b.dueDate, now) : 0 });

export const listBills = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const where = { ...companyWhere };
  if (typeof req.query.id === 'string') where.id = req.query.id;
  if (req.query.status === 'OPEN') where.status = { in: PAYABLE_BILL_STATUSES };
  else if (req.query.status === 'PENDING') where.status = { in: ['SUBMITTED', 'VERIFIED'] };
  else if (req.query.status === 'OVERDUE') { where.status = { in: PAYABLE_BILL_STATUSES }; where.dueDate = { lt: new Date() }; }
  else if (req.query.status) where.status = String(req.query.status);
  if (req.query.q) where.OR = [{ number: { contains: String(req.query.q), mode: 'insensitive' } }, { supplierName: { contains: String(req.query.q), mode: 'insensitive' } }, { supplierInvoiceNo: { contains: String(req.query.q), mode: 'insensitive' } }];
  const rows = await prisma.finSupplierBill.findMany({ where, orderBy: { billDate: 'desc' }, take: 500, include: { payments: { orderBy: { paidAt: 'asc' } } } });
  const now = new Date();
  res.json({ success: true, data: rows.map((r) => shape(r, now)) });
});

export const createBill = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const companyId = await writeCompany(req, body.companyId);
  const settings = await getFinanceSettings(companyId);
  const category = String(body.category || '').toUpperCase();
  if (!COST_GROUP_KEYS.includes(category)) throw ApiError.badRequest('Choose a cost category');
  const amount = money(body.amount);
  const billDate = dateOr(body.billDate);
  let supplierName = String(body.supplierName || '').trim();
  if (body.vendorId) {
    const vendor = await prisma.vendor.findUnique({ where: { id: body.vendorId } });
    if (!vendor || (vendor.companyId && vendor.companyId !== companyId && !vendor.allCompanies)) throw ApiError.badRequest('Supplier not found');
    supplierName = supplierName || vendor.name;
  }
  if (!supplierName) throw ApiError.badRequest('Supplier is required');
  const job = body.workshopJobId ? await prisma.workshopJob.findFirst({
    where: { id: body.workshopJobId, companyId }, select: { id: true, jobNumber: true },
  }) : null;
  if (body.workshopJobId && !job) throw ApiError.badRequest('Workshop job not found in this company');
  // A bill for goods received into Stores: it clears goods received, never a second expense.
  let stockReceiptNo = null;
  if (body.stockReceiptNo) {
    stockReceiptNo = String(body.stockReceiptNo).trim();
    const lines = await prisma.stockMovement.findMany({ where: { companyId, receiptNo: stockReceiptNo, kind: 'RECEIPT' }, select: { currency: true } });
    // A goods received note (procurement) may hold only services: it has no stock lines.
    const grn = stockReceiptNo.startsWith('GRN-') ? await prisma.goodsReceipt.findFirst({ where: { companyId, number: stockReceiptNo }, include: { order: { select: { number: true } } } }) : null;
    if (!lines.length && !grn) throw ApiError.badRequest(`Stores receipt ${stockReceiptNo} not found in this company`);
    if (grn?.inspectionStatus === 'REJECTED') throw ApiError.badRequest(`No goods or services were accepted on ${stockReceiptNo}.`);
    if (grn?.order?.number && body.purchaseOrderRef && grn.order.number !== String(body.purchaseOrderRef).trim()) throw ApiError.badRequest('Select the purchase order that belongs to this receipt.');
    const receiptCurrency = grn?.currency || lines[0]?.currency;
    if (receiptCurrency && ccy(body.currency, receiptCurrency) !== receiptCurrency) throw ApiError.badRequest(`This receipt is in ${receiptCurrency}. Use the same currency on the bill.`);
    if (!body.currency && receiptCurrency) body.currency = receiptCurrency;
    if (grn?.order?.number) body.purchaseOrderRef = grn.order.number;
  }
  const terms = Number.isInteger(Number(body.paymentTermsDays)) ? Number(body.paymentTermsDays) : Number(settings.defaultPaymentTermsDays || 30);
  // A bill for a purchase order with agreed terms falls due by those terms.
  let planDue = null;
  if (!body.dueDate && body.purchaseOrderRef) {
    const po = await prisma.purchaseOrder.findFirst({ where: { companyId, number: String(body.purchaseOrderRef) }, select: { paymentPlan: true, issuedAt: true, expectedAt: true, receipts: { select: { receivedAt: true }, orderBy: { receivedAt: 'desc' }, take: 1 } } }).catch(() => null);
    if (po?.paymentPlan) planDue = billDueDate(po.paymentPlan, { issuedAt: po.issuedAt, expectedAt: po.expectedAt, receivedAt: po.receipts?.[0]?.receivedAt || null, billDate });
  }
  const bill = await withNumberRetry(() => prisma.$transaction(async (tx) => {
    // Check and create under the same lock so repeated submissions cannot bill twice.
    await assertPostingPeriodOpen(tx, companyId, billDate);
    const liveBills = { companyId, status: { notIn: ['CANCELLED', 'REJECTED'] } };
    if (body.supplierInvoiceNo) {
      const dup = await tx.finSupplierBill.findFirst({ where: { ...liveBills, supplierName, supplierInvoiceNo: String(body.supplierInvoiceNo) } });
      if (dup) throw ApiError.conflict(`Supplier invoice ${body.supplierInvoiceNo} from ${supplierName} is already recorded (${dup.number})`);
    }
    if (job) {
      const dup = await tx.finSupplierBill.findFirst({ where: { ...liveBills, workshopJobId: job.id } });
      if (dup) throw ApiError.conflict(`Workshop job ${job.jobNumber} is already billed (${dup.number})`);
    }
    if (stockReceiptNo) {
      const dup = await tx.finSupplierBill.findFirst({ where: { ...liveBills, stockReceiptNo } });
      if (dup) throw ApiError.conflict(`Stores receipt ${stockReceiptNo} is already billed (${dup.number})`);
    }
    return tx.finSupplierBill.create({
      data: {
        companyId,
        number: await nextNumber(tx, 'finSupplierBill', companyId, 'BILL', billDate),
        vendorId: body.vendorId || null,
        supplierName,
        supplierInvoiceNo: body.supplierInvoiceNo || null,
        purchaseOrderRef: body.purchaseOrderRef || null,
        goodsReceived: !!body.goodsReceived || !!body.stockReceiptNo,
        category,
        description: body.description || null,
        vehicleId: body.vehicleId || null,
        tripId: body.tripId || null,
        workshopJobId: job?.id || null,
        costCentreId: body.costCentreId || null,
        isInventory: !!body.isInventory || !!stockReceiptNo,
        stockReceiptNo,
        billDate,
        dueDate: body.dueDate ? dateOr(body.dueDate) : planDue || new Date(billDate.getTime() + terms * 864e5),
        currency: ccy(body.currency, settings.reportingCurrency),
        amount,
        documentKey: body.documentKey || null,
        createdById: req.user.id,
      },
    });
  }));
  await audit(req, 'CREATE', 'FinSupplierBill', bill.id, { number: bill.number, supplierName, amount, currency: bill.currency });
  res.status(201).json({ success: true, data: shape(bill) });
});

/**
 * GET /finance/payables/supplier-obligations: every purchase order still owing its
 * supplier, with its terms and schedule (advances requested and paid, billed,
 * outstanding, next due, overdue), until settled; cancelled orders with an advance to recover.
 */
export const supplierObligationsList = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const rows = await supplierObligations(companyWhere);
  const totals = {};
  for (const r of rows) {
    const t = totals[r.currency] || (totals[r.currency] = { outstanding: 0, overdue: 0, advancePaid: 0, toRecover: 0, orders: 0 });
    t.outstanding += r.outstanding; t.overdue += r.overdue; t.advancePaid += r.advancePaid - r.advanceApplied; t.toRecover += r.toRecover; t.orders += 1;
  }
  for (const t of Object.values(totals)) for (const k of ['outstanding', 'overdue', 'advancePaid', 'toRecover']) t[k] = round2(t[k]);
  res.json({ success: true, data: { rows, totals } });
});

/** Stores receipts no live bill covers yet: Finance turns each into the supplier's bill. */
export const stockReceiptCandidates = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const rows = await unbilledReceipts(companyWhere);
  const vendors = await prisma.vendor.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.vendorId).filter(Boolean))] } }, select: { id: true, name: true } });
  const vendorBy = new Map(vendors.map((v) => [v.id, v.name]));
  res.json({ success: true, data: rows.slice(0, 200).map((r) => ({ ...r, supplierName: r.supplierName || vendorBy.get(r.vendorId) || 'Supplier' })) });
});

/** GET /finance/bills/:id/match: the three-way match (purchase order, goods accepted, bill). */
export const billMatchCheck = asyncHandler(async (req, res) => {
  const bill = await loadOwned(req, 'finSupplierBill', req.params.id);
  res.json({ success: true, data: { ...(await billMatch(bill)), canOverride: MATCH_OVERRIDE_ROLES.includes(req.user.role) } });
});

/**
 * Finance confirms the bill matches the purchase order and what was received.
 * A purchase order bill must pass the three-way match; one that does not needs a
 * Finance Manager (or Group CFO / Super Admin) to verify it with a reason.
 */
export const verifyBill = asyncHandler(async (req, res) => {
  const bill = await loadOwned(req, 'finSupplierBill', req.params.id);
  if (bill.status !== 'SUBMITTED') throw ApiError.conflict('Only a submitted bill can be verified');
  if (!bill.goodsReceived && !req.body?.goodsReceived) throw ApiError.badRequest('Confirm the goods or services were received before verifying');
  const match = await billMatch(bill);
  const override = String(req.body?.matchOverrideReason || '').trim();
  if (match.status === 'VARIANCE') {
    const why = match.checks.filter((c) => !c.ok).map((c) => c.text).join('; ');
    if (!override) throw ApiError.conflict(`The bill does not match: ${why}. Correct it, or a Finance Manager verifies it with a reason.`);
    if (!MATCH_OVERRIDE_ROLES.includes(req.user.role)) throw ApiError.forbidden(`The bill does not match (${why}): only a Finance Manager can verify it anyway`);
  }
  const updated = await prisma.finSupplierBill.update({ where: { id: bill.id }, data: {
    status: 'VERIFIED', goodsReceived: true, verifiedById: req.user.id, verifiedAt: new Date(),
    matchStatus: match.status, matchResult: match, matchCheckedAt: new Date(), matchOverrideReason: match.status === 'VARIANCE' ? override.slice(0, 500) : null,
  } });
  await audit(req, 'VERIFY', 'FinSupplierBill', bill.id, { number: bill.number, match: match.status, ...(match.status === 'VARIANCE' ? { override } : {}) });
  res.json({ success: true, data: shape(updated) });
});

export const approveBill = asyncHandler(async (req, res) => {
  const bill = await loadOwned(req, 'finSupplierBill', req.params.id);
  if (bill.status !== 'VERIFIED') throw ApiError.conflict('Verify the bill before approving it');
  assertNotSelf(bill, req.user);
  await assertApprovalAuthority(req.user, bill.companyId, bill.amount, bill.currency);
  const { updated, advance } = await withNumberRetry(() => prisma.$transaction(async (tx) => {
    await assertPostingPeriodOpen(tx, bill.companyId, bill.billDate);
    if (bill.purchaseOrderRef) await lockSupplierOrder(tx, bill.companyId, bill.purchaseOrderRef);
    const result = await tx.finSupplierBill.updateMany({ where: { id: bill.id, status: 'VERIFIED' }, data: { status: 'APPROVED', approvedById: req.user.id, approvedAt: new Date() } });
    if (!result.count) throw ApiError.conflict('The bill changed while it was being approved');
    const approved = await tx.finSupplierBill.findUniqueOrThrow({ where: { id: bill.id } });
    const advance = await applyAdvancesToBill(tx, approved, req.user, { nextNumber, settledStatus });
    return { updated: advance > 0 ? await tx.finSupplierBill.findUniqueOrThrow({ where: { id: bill.id } }) : approved, advance };
  }));
  await audit(req, 'APPROVE', 'FinSupplierBill', bill.id, { number: bill.number, ...(advance > 0 ? { advanceApplied: advance } : {}) });
  // Treasury pays this company's bills: tell its officers the bill is in their queue.
  if (PAYABLE_BILL_STATUSES.includes(updated.status) && await treasuryOn(bill.companyId)) await tellTreasury(updated).catch(() => null);
  res.json({ success: true, data: { ...shape(updated), advanceApplied: advance } });
});

export const rejectBill = asyncHandler(async (req, res) => {
  const reason = String(req.body?.reason || '').trim();
  if (!reason) throw ApiError.badRequest('A reason is required');
  const bill = await loadOwned(req, 'finSupplierBill', req.params.id);
  if (!['SUBMITTED', 'VERIFIED'].includes(bill.status)) throw ApiError.conflict('Only a bill awaiting approval can be rejected');
  const updated = await prisma.finSupplierBill.update({ where: { id: bill.id }, data: { status: 'REJECTED', rejectionReason: reason } });
  await audit(req, 'REJECT', 'FinSupplierBill', bill.id, { number: bill.number, reason });
  res.json({ success: true, data: shape(updated) });
});

async function lockBill(tx, id) {
  await tx.$queryRaw`SELECT id FROM "FinSupplierBill" WHERE id = ${id} FOR UPDATE`;
  return tx.finSupplierBill.findUniqueOrThrow({ where: { id } });
}

async function settleBillPayments(tx, bill) {
  const payments = await tx.finSupplierPayment.aggregate({ where: { billId: bill.id, reversedAt: null }, _sum: { amount: true } });
  const paid = round2(payments._sum.amount);
  await tx.finSupplierBill.update({ where: { id: bill.id }, data: {
    amountPaid: paid, status: settledStatus(bill.amount, paid, { openStatus: 'APPROVED', partStatus: 'PARTIALLY_PAID', paidStatus: 'PAID' }),
  } });
}

/**
 * Pay (part of) an approved bill: the supplier payment, the bill's paid amount
 * and status, and the cash movement on the account. Used by Finance's Pay
 * button, and by Treasury when the Treasury module runs this company's payments.
 */
export async function paySupplierBill(billId, user, body = {}, finalizeTreasuryLine) {
  const bill = await prisma.finSupplierBill.findUnique({ where: { id: billId } });
  if (!bill) throw ApiError.notFound('Bill not found');
  if (!PAYABLE_BILL_STATUSES.includes(bill.status)) throw ApiError.conflict('Only an approved bill can be paid');
  const amount = money(body.amount);
  if (D(amount).gt(outstanding(bill))) throw ApiError.badRequest(`Amount exceeds the unpaid balance of ${outstanding(bill).toLocaleString()} ${bill.currency}`);
  const paidAt = dateOr(body.paidAt);
  const payment = await withNumberRetry(() => prisma.$transaction(async (tx) => {
    await assertPostingPeriodOpen(tx, bill.companyId, paidAt);
    const fresh = await lockBill(tx, bill.id);
    if (!PAYABLE_BILL_STATUSES.includes(fresh.status) || D(amount).gt(outstanding(fresh))) throw ApiError.conflict('The bill balance changed. Refresh it before recording another payment.');
    const created = await tx.finSupplierPayment.create({
      data: {
        companyId: bill.companyId,
        number: await nextNumber(tx, 'finSupplierPayment', bill.companyId, 'PAY', paidAt),
        billId: bill.id,
        amount,
        currency: bill.currency,
        paidAt,
        method: PAYMENT_METHODS.includes(body.method) ? body.method : 'BANK',
        reference: body.reference || null,
        accountId: body.accountId || null,
        createdById: user.id,
      },
    });
    await settleBillPayments(tx, fresh);
    if (body.accountId) {
      await recordCashMovement(tx, { companyId: bill.companyId, accountId: body.accountId, direction: 'OUT', amount, currency: bill.currency, txnDate: paidAt, description: `Payment ${created.number} · ${bill.supplierName} · ${bill.number}`, reference: body.reference, sourceType: 'SUPPLIER_PAYMENT', sourceId: created.id, userId: user.id });
    }
    await finalizeTreasuryLine?.(tx, created.id);
    return created;
  }));
  // A garage holding a truck until paid: tell the workshop once the bill is settled.
  if (bill.workshopJobId) {
    const fresh = await prisma.finSupplierBill.findUnique({ where: { id: bill.id } }).catch(() => null);
    await onWorkshopBillPaid(fresh).catch(() => null);
  }
  return payment;
}

export const payBill = asyncHandler(async (req, res) => {
  const bill = await loadOwned(req, 'finSupplierBill', req.params.id);
  // With the Treasury module on, Treasury pays approved bills (they wait in its queue).
  if (await treasuryOn(bill.companyId)) throw ApiError.conflict('Treasury pays this company\'s bills. The approved bill is waiting in the Treasury payment queue.');
  const payment = await paySupplierBill(bill.id, req.user, req.body || {});
  await audit(req, 'PAY', 'FinSupplierBill', bill.id, { payment: payment.number, amount: Number(payment.amount) });
  res.status(201).json({ success: true, data: payment });
});

export const reversePayment = asyncHandler(async (req, res) => {
  const reason = String(req.body?.reason || '').trim();
  if (!reason) throw ApiError.badRequest('A reason is required');
  const payment = await loadOwned(req, 'finSupplierPayment', req.params.paymentId);
  if (payment.reversedAt) throw ApiError.conflict('This payment is already reversed');
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await assertPostingPeriodOpen(tx, payment.companyId, now);
    const bill = await lockBill(tx, payment.billId);
    const reversed = await tx.finSupplierPayment.updateMany({ where: { id: payment.id, reversedAt: null }, data: { reversedAt: now, reversedById: req.user.id, reversalReason: reason } });
    if (!reversed.count) throw ApiError.conflict('This payment is already reversed');
    await settleBillPayments(tx, bill);
    if (payment.accountId) {
      await recordCashMovement(tx, { companyId: payment.companyId, accountId: payment.accountId, direction: 'IN', amount: Number(payment.amount), currency: payment.currency, txnDate: now, description: `Reversal of ${payment.number}: ${reason}`, reference: payment.reference, sourceType: 'REVERSAL', sourceId: payment.id, userId: req.user.id });
    }
    await reverseTreasuryLine(tx, { companyId: payment.companyId, sourceType: 'SUPPLIER_BILL', sourceId: bill.id, executionId: payment.id, reversedAt: now, reason });
  });
  await audit(req, 'REVERSE', 'FinSupplierPayment', payment.id, { reason });
  res.json({ success: true });
});

export const supplierSummary = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const { convert, currency } = await converterFor(req.actingCompanyId || req.user.companyId, req.query.currency);
  const bills = await prisma.finSupplierBill.findMany({ where: { ...companyWhere, status: { notIn: ['CANCELLED', 'REJECTED'] } }, include: { payments: { where: { reversedAt: null }, select: { paidAt: true, amount: true } } } });
  const now = new Date();
  const by = new Map();
  for (const b of bills) {
    const key = b.vendorId || b.supplierName;
    const row = by.get(key) || { vendorId: b.vendorId, supplier: b.supplierName, bills: 0, billed: 0, paid: 0, outstanding: 0, overdue: 0, pending: 0 };
    const total = convert(b.amount, b.currency, b.billDate);
    if (total == null) continue;
    const paid = convert(b.amountPaid, b.currency, b.billDate);
    row.bills += 1; row.billed += total; row.paid += paid;
    if (PAYABLE_BILL_STATUSES.includes(b.status)) { row.outstanding += total - paid; if (daysOverdue(b.dueDate, now) > 0) row.overdue += total - paid; }
    if (['SUBMITTED', 'VERIFIED'].includes(b.status)) row.pending += total;
    by.set(key, row);
  }
  const rows = [...by.values()].map((r) => ({ ...r, billed: round2(r.billed), paid: round2(r.paid), outstanding: round2(r.outstanding), overdue: round2(r.overdue), pending: round2(r.pending) })).sort((a, b) => b.outstanding - a.outstanding);
  const openBills = bills.filter((b) => PAYABLE_BILL_STATUSES.includes(b.status));
  const open = openBills.map((b) => ({ dueDate: b.dueDate, outstanding: outstanding(b), currency: b.currency, date: b.billDate }));

  // Billed against paid, month by month over the last six months.
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
  const trendBy = new Map(monthsBetween(start, now).map((m) => [m, { period: m, billed: 0, paid: 0 }]));
  for (const b of bills) {
    const bk = trendBy.get(periodOf(b.billDate));
    if (bk) bk.billed += convert(b.amount, b.currency, b.billDate) || 0;
    for (const pmt of b.payments || []) {
      const pk = trendBy.get(periodOf(pmt.paidAt));
      if (pk) pk.paid += convert(pmt.amount, b.currency, pmt.paidAt) || 0;
    }
  }
  const trend = [...trendBy.values()].map((x) => ({ ...x, billed: round2(x.billed), paid: round2(x.paid) }));
  const thisMonth = trend[trend.length - 1] || { billed: 0, paid: 0 };
  const lastMonth = trend[trend.length - 2] || { billed: 0, paid: 0 };
  const weekAhead = new Date(now.getTime() + 7 * 864e5);
  const dueSoon = openBills.filter((b) => b.dueDate >= now && b.dueDate <= weekAhead);
  const pendingBills = bills.filter((b) => ['SUBMITTED', 'VERIFIED'].includes(b.status));
  const value = (list) => round2(list.reduce((x, b) => x + (convert(outstanding(b), b.currency, b.billDate) || 0), 0));
  const totals = {
    openBills: openBills.length,
    overdueBills: openBills.filter((b) => daysOverdue(b.dueDate, now) > 0).length,
    suppliers: rows.filter((r) => r.outstanding > 0).length,
    dueNext7Days: value(dueSoon),
    dueNext7DaysBills: dueSoon.length,
    pendingBills: pendingBills.length,
    pending: round2(rows.reduce((x, r) => x + r.pending, 0)),
    paidThisMonth: thisMonth.paid,
    paidLastMonth: lastMonth.paid,
    billedThisMonth: thisMonth.billed,
    billedLastMonth: lastMonth.billed,
  };
  res.json({ success: true, data: { currency, rows, ageing: ageing(open, convert, now), totals, trend } });
});

/**
 * Released/completed outside-supplier workshop jobs not yet billed. An insured
 * repair is billed once it has an insurance claim: in full when the insurer
 * pays the company, only the company's share when the insurer pays the repairer
 * (known once the insurer approves). amountToBill is what the bill should be.
 */
export const workshopCandidates = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const billed = await prisma.finSupplierBill.findMany({ where: { ...companyWhere, workshopJobId: { not: null }, status: { notIn: ['CANCELLED', 'REJECTED'] } }, select: { workshopJobId: true } });
  const jobs = await prisma.workshopJob.findMany({
    where: { ...companyWhere, vendorId: { not: null }, totalCost: { gt: 0 }, status: { in: ['AWAITING_PAYMENT', 'COMPLETED', 'RELEASED'] }, id: { notIn: billed.map((b) => b.workshopJobId) }, AND: [{ OR: [{ costResponsibility: null }, { costResponsibility: { not: 'INSURANCE' } }] }] },
    select: { id: true, jobNumber: true, vehicleId: true, vendorId: true, description: true, totalCost: true, currency: true, releasedAt: true, companyId: true },
    orderBy: { updatedAt: 'desc' },
    take: 100,
  });
  const insured = await prisma.workshopJob.findMany({
    where: { ...companyWhere, vendorId: { not: null }, totalCost: { gt: 0 }, status: { in: ['AWAITING_PAYMENT', 'COMPLETED', 'RELEASED'] }, id: { notIn: billed.map((b) => b.workshopJobId) }, costResponsibility: 'INSURANCE' },
    select: { id: true, jobNumber: true, vehicleId: true, vendorId: true, description: true, totalCost: true, currency: true, releasedAt: true, companyId: true },
    orderBy: { updatedAt: 'desc' },
    take: 100,
  });
  // Parts the job drew from Stores are already costed when issued: the repairer bills only the rest.
  const allJobIds = [...jobs, ...insured].map((j) => j.id);
  const stockParts = allJobIds.length ? await prisma.workshopPart.findMany({ where: { jobId: { in: allJobIds }, issuedFromStock: true }, select: { jobId: true, totalCost: true } }) : [];
  const fromStores = new Map();
  for (const p of stockParts) fromStores.set(p.jobId, (fromStores.get(p.jobId) || 0) + Number(p.totalCost || 0));
  // So is the company's own technicians' labour (paid through payroll).
  const ownLabour = allJobIds.length ? await prisma.workshopLabour.findMany({ where: { jobId: { in: allJobIds }, internal: true }, select: { jobId: true, cost: true } }).catch(() => []) : [];
  for (const l of ownLabour) fromStores.set(l.jobId, (fromStores.get(l.jobId) || 0) + Number(l.cost || 0));
  const outside = (j) => Math.round((Number(j.totalCost) - (fromStores.get(j.id) || 0)) * 100) / 100;
  for (let i = jobs.length - 1; i >= 0; i -= 1) {
    const due = outside(jobs[i]);
    if (due > 0) jobs[i] = { ...jobs[i], amountToBill: due, storesParts: fromStores.get(jobs[i].id) || 0 };
    else jobs.splice(i, 1);
  }
  const claims = insured.length ? await prisma.insuranceClaim.findMany({ where: { workshopJobId: { in: insured.map((j) => j.id) }, deletedAt: null }, orderBy: { createdAt: 'asc' } }) : [];
  const claimByJob = new Map(claims.map((c) => [c.workshopJobId, c]));
  for (const j of insured) {
    const claim = claimByJob.get(j.id);
    if (!claim) continue;
    const due = claimFigures(claim, { jobCost: outside(j) }).companyBill;
    if (!(due > 0)) continue; // waiting for the insurer's decision, or the insurer pays it all
    jobs.push({ ...j, amountToBill: due, claim: { id: claim.id, number: claim.number, status: claim.status, settlementMode: claim.settlementMode } });
  }
  const [vendors, vehicles] = await Promise.all([
    prisma.vendor.findMany({ where: { id: { in: [...new Set(jobs.map((j) => j.vendorId))] } }, select: { id: true, name: true } }),
    prisma.vehicle.findMany({ where: { id: { in: [...new Set(jobs.map((j) => j.vehicleId))] } }, select: { id: true, registrationNumber: true } }),
  ]);
  const vendorBy = new Map(vendors.map((v) => [v.id, v.name]));
  const vehicleBy = new Map(vehicles.map((v) => [v.id, v.registrationNumber]));
  res.json({ success: true, data: jobs.map((j) => ({ amountToBill: Number(j.totalCost), ...j, supplierName: vendorBy.get(j.vendorId) || 'Supplier', vehicle: vehicleBy.get(j.vehicleId) || null })) });
});

export const suppliers = asyncHandler(async (req, res) => {
  const companyId = req.actingCompanyId || req.user.companyId || null;
  const rows = await prisma.vendor.findMany({
    where: companyId ? { OR: [{ companyId }, { companyId: null }, { allCompanies: true }] } : {},
    select: { id: true, name: true, category: true },
    orderBy: { name: 'asc' },
  });
  res.json({ success: true, data: rows });
});
