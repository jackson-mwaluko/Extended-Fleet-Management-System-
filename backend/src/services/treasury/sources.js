/*
 * What Treasury pays, one adapter per kind of payable. Each one says:
 *   list(companyIds)  what is approved (and, where the source has the step,
 *                     verified) and still owed: the queue
 *   get(id)           one of those, only while it is payable
 *   peek(id)          one, whatever its state (for its status)
 *   pay(line, user, p) pays it through the source's own rules, in one
 *                     transaction with the cash leaving the account, and
 *                     returns { executionId, posting? }
 *
 * Who posts the ledger entry:
 *   PAYMENT_REQUEST, SUPPLIER_BILL, PAYROLL_*  their own code, as before
 *   SALARY_ADVANCE, STAFF_LOAN                 Treasury: Dr Staff loans & advances
 *                                              (what payroll will recover), Cr the bank
 *                                              (paid out), Cr Other income (fees, interest)
 *   TRIP_EXPENSE, DRIVER_EARNING               Treasury: Dr Driver & trip claims payable, Cr the bank
 *   FINANCE_EXPENSE                            Treasury: Dr Accounts payable, Cr the bank
 *   PETTY_CASH_TOPUP                           a transfer between the two accounts (posted as a transfer)
 *   FACILITY_REPAYMENT                         the facility movement it records (financing.service):
 *                                              Dr loans & borrowings, Dr finance costs, Cr the bank
 * Treasury's entries are kept on the line (PaymentBatchItem.posting) and read
 * by journal.service, so each is posted once and never changes.
 */
import crypto from 'crypto';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { notify } from '../notification.service.js';
import { recordPayment } from '../payments/paymentRequest.service.js';
import { paySupplierBill } from '../../controllers/finance/payablesController.js';
import { recordCashMovement } from '../../controllers/finance/cashController.js';
import { payBatch, payLiability } from '../payroll/finance.service.js';
import { disburseLoanTx } from '../advance/loan.service.js';
import { payInstalmentTx } from './financing.service.js';
import { getLine, listLines, onLineFailed, payLine, peekLine, requestsWithLines } from '../payments/requestLinePayment.js';
import { PAYABLE_BILL_STATUSES } from '../finance/constants.js';
import { netPayable } from '../fleet/payables.service.js';

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const metaOf = (r) => (r?.riskFlags && typeof r.riskFlags === 'object' && !Array.isArray(r.riskFlags) ? r.riskFlags : {});
const fullName = (p) => [p?.firstName, p?.middleName, p?.lastName].filter(Boolean).join(' ');
const BILL_METHOD = { BANK_TRANSFER: 'BANK', INTERNAL_TRANSFER: 'BANK', OTHER: 'BANK', MOBILE_MONEY: 'MOBILE_MONEY', CHEQUE: 'CHEQUE', CASH: 'CASH' };
const PAYABLE_RUN = ['LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED', 'PAYMENT_SUBMITTED', 'PAID'];
const FLEET_OPEN = ['APPROVED', 'SENT_TO_TREASURY'];
const cash = (accountId) => `CASH:${accountId}`;

const tell = (userIds, title, message, link) => Promise.all([...new Set(userIds.filter(Boolean))].map((userId) => notify({ userId, type: 'SYSTEM', title, message, link }).catch(() => null)));
const money = (n, c) => `${c || 'TZS'} ${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

/** The cash leaving the instruction's account, tagged to the Treasury line. */
const cashOut = (tx, { companyId, line, p, description }) => recordCashMovement(tx, {
  companyId, accountId: p.accountId, direction: 'OUT', amount: Number(line.amount), currency: line.currency, txnDate: p.paidAt,
  description: description.slice(0, 250), reference: p.reference, sourceType: 'TREASURY_PAYMENT', sourceId: line.id, userId: p.user.id,
});

/** An employee's name, login and salary account (for the beneficiary). */
async function employeeOf(employeeId) {
  if (!employeeId) return null;
  return prisma.employee.findUnique({
    where: { id: employeeId },
    select: { id: true, firstName: true, middleName: true, lastName: true, userId: true, personalPhone: true, bankAccounts: { select: { bankName: true, accountNumber: true, accountName: true }, take: 1 } },
  }).catch(() => null);
}
async function driverEmployee(driverId) {
  if (!driverId) return null;
  const d = await prisma.driverProfile.findUnique({ where: { id: driverId }, select: { employeeId: true } }).catch(() => null);
  return employeeOf(d?.employeeId);
}
const bankOf = (e) => ({ bankName: e?.bankAccounts?.[0]?.bankName || null, accountNumber: e?.bankAccounts?.[0]?.accountNumber || null });

/* ── Phase 1 sources ──────────────────────────────────────────────────── */

// Account funding requests are paid as transfers between own accounts (not through this source).
const REQUEST_WHERE = { status: { in: ['READY_FOR_PAYMENT', 'PARTIALLY_PAID'] }, deletedAt: null, outstandingAmount: { gt: 0 }, requestType: { notIn: ['ACCOUNT_FUNDING', 'BULK_FUNDING'] } };
function requestShape(r, destination) {
  const m = metaOf(r);
  return {
    sourceType: 'PAYMENT_REQUEST', sourceId: r.id, companyId: r.companyId, requestId: r.id, requestUpdatedAt: r.updatedAt, number: r.number,
    description: [r.description, m.sourceLabel].filter(Boolean).join(' · '), department: m.department || null,
    beneficiary: m.payee || null, approved: Number(r.totalAmount), outstanding: Number(r.outstandingAmount), currency: r.currency,
    dueDate: r.dueDate, priority: m.emergency ? 'EMERGENCY' : (r.priority === 'HIGH' || r.priority === 'URGENT' ? 'URGENT' : 'NORMAL'),
    paymentMethod: r.paymentMethod,
    bankName: destination?.bankName || null, accountNumber: destination?.accountNumber || null,
    mobileMoneyNumber: r.mobileMoneyNumber || destination?.mobileNumber || null,
    link: `/finance/payment-requests?id=${r.id}`, requiresAccount: true,
  };
}

async function requestDestinations(rows) {
  const ids = [...new Set(rows.map((r) => r.beneficiaryBankAccountId).filter(Boolean))];
  const accounts = ids.length ? await prisma.beneficiaryBankAccount.findMany({
    where: { id: { in: ids }, isActive: true, verificationStatus: 'VERIFIED' },
    select: { id: true, companyId: true, beneficiaryId: true, currency: true, bankName: true, accountNumber: true, mobileNumber: true },
  }) : [];
  const byId = new Map(accounts.map((a) => [a.id, a]));
  return rows.map((r) => {
    const account = byId.get(r.beneficiaryBankAccountId);
    const destination = account && account.companyId === r.companyId && account.beneficiaryId === r.beneficiaryId && account.currency === r.currency ? account : null;
    return requestShape(r, destination);
  });
}

function billShape(b) {
  return {
    sourceType: 'SUPPLIER_BILL', sourceId: b.id, companyId: b.companyId, number: b.number,
    description: [b.supplierName, b.supplierInvoiceNo ? `invoice ${b.supplierInvoiceNo}` : null, b.description].filter(Boolean).join(' · '),
    department: b.workshopJobId ? 'WORKSHOP' : b.stockReceiptNo || b.purchaseOrderRef ? 'PROCUREMENT' : 'FINANCE',
    beneficiary: b.supplierName, approved: Number(b.amount), outstanding: round2(Number(b.amount) - Number(b.amountPaid)), currency: b.currency,
    dueDate: b.dueDate, priority: 'NORMAL', link: `/finance/payables?bill=${b.id}`, requiresAccount: true,
  };
}

/* ── The adapters ─────────────────────────────────────────────────────── */

export const SOURCES = {
  PAYMENT_REQUEST: {
    label: 'Payment request',
    // A request with beneficiary lines is paid line by line (PAYMENT_REQUEST_LINE), never as a whole.
    async list(ids) {
      const rows = await prisma.paymentRequest.findMany({ where: { ...REQUEST_WHERE, companyId: { in: ids } }, take: 1000 });
      const lined = await requestsWithLines(rows.map((r) => r.id));
      return requestDestinations(rows.filter((r) => !lined.has(r.id)));
    },
    async get(id) {
      const r = await prisma.paymentRequest.findFirst({ where: { id, ...REQUEST_WHERE } });
      if (!r || (await requestsWithLines([r.id])).has(r.id)) return null;
      return (await requestDestinations([r]))[0];
    },
    async peek(id) {
      const r = await prisma.paymentRequest.findUnique({ where: { id } });
      return r ? { ...requestShape(r), treasuryEligible: !r.deletedAt && (REQUEST_WHERE.status.in.includes(r.status) || r.status === 'PAID') } : null;
    },
    async pay(line, user, p) {
      const out = await recordPayment(line.sourceId, user, {
        amount: Number(line.amount), accountId: p.accountId, paymentDate: p.paidAt, method: p.method, reference: p.reference,
        bankCharges: p.bankCharges || 0, receiptKey: p.receiptKey, receiptUrl: p.receiptUrl, receiptName: p.receiptName,
        note: `Treasury ${p.number}`, viaTreasury: true,
      }, p.finalize);
      return { executionId: out.execution.id };
    },
  },

  // Payment requests phase 3: each beneficiary line of a request on its own (services/payments/requestLinePayment.js).
  PAYMENT_REQUEST_LINE: {
    label: 'Payment request line',
    async list(ids) { return listLines(ids); },
    async get(id) { return getLine(id); },
    async peek(id) { return peekLine(id); },
    async pay(line, user, p) { return payLine(line, user, p); },
    async onFail(line, reason) { return onLineFailed(line, reason); },
  },

  SUPPLIER_BILL: {
    label: 'Supplier bill',
    async list(ids) { return (await prisma.finSupplierBill.findMany({ where: { status: { in: PAYABLE_BILL_STATUSES }, companyId: { in: ids } }, take: 1000 })).map(billShape).filter((o) => o.outstanding > 0.005); },
    async get(id) { const b = await prisma.finSupplierBill.findFirst({ where: { id, status: { in: PAYABLE_BILL_STATUSES } } }); return b ? billShape(b) : null; },
    async peek(id) { const b = await prisma.finSupplierBill.findUnique({ where: { id } }); return b ? billShape(b) : null; },
    async pay(line, user, p) {
      const payment = await paySupplierBill(line.sourceId, user, { amount: Number(line.amount), paidAt: p.paidAt, method: BILL_METHOD[p.method] || 'BANK', reference: p.reference, accountId: p.accountId }, p.finalize);
      const bill = await prisma.finSupplierBill.findUnique({ where: { id: line.sourceId }, select: { createdById: true, number: true, supplierName: true, currency: true } }).catch(() => null);
      if (bill) await tell([bill.createdById], `Paid: supplier bill ${bill.number}`, `${money(line.amount, bill.currency)} paid to ${bill.supplierName} by Treasury${p.reference ? ` (ref ${p.reference})` : ''}.`, `/finance/payables?bill=${line.sourceId}`);
      return { executionId: payment.id };
    },
  },

  PAYROLL_NET_PAY: {
    label: 'Net salaries', requiresAccount: false,
    async list(ids) {
      const rows = await prisma.payrollPaymentBatch.findMany({ where: { companyId: { in: ids }, status: { in: ['GENERATED', 'SUBMITTED'] } }, take: 300 });
      return (await Promise.all(rows.map((b) => this.shape(b)))).filter(Boolean);
    },
    async shape(b, { any = false } = {}) {
      const run = await prisma.payrollRun.findUnique({ where: { id: b.payrollRunId }, select: { reference: true, status: true, lockedAt: true } }).catch(() => null);
      if (!any && (!run || !PAYABLE_RUN.includes(run.status))) return null;
      const open = ['GENERATED', 'SUBMITTED'].includes(b.status);
      return {
        sourceType: 'PAYROLL_NET_PAY', sourceId: b.id, companyId: b.companyId, number: b.reference, department: 'HR',
        description: `Net salaries · payroll ${run?.reference || ''} · ${b.count} employees`, beneficiary: `Employees (${b.count})`,
        bankName: b.bankName || null, accountNumber: null, approved: Number(b.totalAmount), outstanding: open ? Number(b.totalAmount) : 0,
        currency: b.currency || 'TZS', dueDate: run?.lockedAt || null, priority: 'URGENT', link: '/finance/payables?tab=payroll', requiresAccount: false, wholeOnly: true,
      };
    },
    async get(id) { const b = await prisma.payrollPaymentBatch.findFirst({ where: { id, status: { in: ['GENERATED', 'SUBMITTED'] } } }); return b ? this.shape(b) : null; },
    async peek(id) { const b = await prisma.payrollPaymentBatch.findUnique({ where: { id } }); return b ? this.shape(b, { any: true }) : null; },
    async pay(line, user, p) {
      const out = await payBatch(line.sourceId, { accountId: p.accountId, paidAt: p.paidAt, reference: p.reference }, user, async () => true);
      return { executionId: out.id };
    },
  },

  PAYROLL_STATUTORY: {
    label: 'Statutory payment', requiresAccount: true,
    async list(ids) {
      const rows = await prisma.payrollLiability.findMany({ where: { companyId: { in: ids }, status: { in: ['PENDING', 'FILED'] } }, take: 500 });
      return (await Promise.all(rows.map((l) => this.shape(l)))).filter(Boolean);
    },
    async shape(l, { any = false } = {}) {
      const run = await prisma.payrollRun.findUnique({ where: { id: l.payrollRunId }, select: { reference: true, status: true } }).catch(() => null);
      if (!any && (!run || !PAYABLE_RUN.includes(run.status))) return null;
      const open = ['PENDING', 'FILED'].includes(l.status);
      return {
        sourceType: 'PAYROLL_STATUTORY', sourceId: l.id, companyId: l.companyId, number: `${l.type} ${l.periodCode || ''}`.trim(), department: 'HR',
        description: `${l.type} ${l.periodCode || ''} · payroll ${run?.reference || ''}`.replace(/\s+/g, ' ').trim(), beneficiary: l.payee || l.type,
        approved: Number(l.amount), outstanding: open ? Number(l.amount) : 0, currency: l.currency || 'TZS', dueDate: l.dueDate,
        priority: 'URGENT', link: '/finance/payables?tab=payroll', requiresAccount: true, wholeOnly: true,
      };
    },
    async get(id) { const l = await prisma.payrollLiability.findFirst({ where: { id, status: { in: ['PENDING', 'FILED'] } } }); return l ? this.shape(l) : null; },
    async peek(id) { const l = await prisma.payrollLiability.findUnique({ where: { id } }); return l ? this.shape(l, { any: true }) : null; },
    async pay(line, user, p) {
      await payLiability(line.sourceId, { accountId: p.accountId, paidAt: p.paidAt, reference: p.reference }, user, async () => true);
      return { executionId: line.sourceId };
    },
  },

  SALARY_ADVANCE: {
    label: 'Salary advance', requiresAccount: true,
    async shape(r) {
      const e = await employeeOf(r.employeeId);
      return {
        sourceType: 'SALARY_ADVANCE', sourceId: r.id, companyId: r.companyId, number: r.reference, department: 'HR',
        description: `Salary advance for ${fullName(e)}`, beneficiary: fullName(e) || null, ...bankOf(e),
        approved: Number(r.netDisbursed), outstanding: r.status === 'APPROVED' ? Number(r.netDisbursed) : 0, currency: 'TZS',
        dueDate: r.decidedAt || r.updatedAt || null, priority: 'NORMAL', link: '/advances/approvals', requiresAccount: true, wholeOnly: true,
        employeeUserId: e?.userId || null,
      };
    },
    async list(ids) { return Promise.all((await prisma.salaryAdvanceRequest.findMany({ where: { companyId: { in: ids }, status: 'APPROVED' }, take: 500 })).map((r) => this.shape(r))); },
    async get(id) { const r = await prisma.salaryAdvanceRequest.findFirst({ where: { id, status: 'APPROVED' } }); return r ? this.shape(r) : null; },
    async peek(id) { const r = await prisma.salaryAdvanceRequest.findUnique({ where: { id } }); return r ? this.shape(r) : null; },
    async pay(line, user, p) {
      const out = await prisma.$transaction(async (tx) => {
        const r = await tx.salaryAdvanceRequest.findUnique({ where: { id: line.sourceId } });
        const claimed = await tx.salaryAdvanceRequest.updateMany({ where: { id: line.sourceId, status: 'APPROVED' }, data: { status: 'DISBURSED', disbursedAt: p.paidAt } });
        if (claimed.count !== 1) throw ApiError.conflict('This advance is no longer approved and unpaid.');
        await tx.salaryAdvanceDisbursement.create({ data: { companyId: r.companyId, requestId: r.id, method: p.method, reference: p.reference, amount: r.netDisbursed, bankAccountId: p.accountId, disbursedById: user.id, notes: `Treasury ${p.number}` } });
        await cashOut(tx, { companyId: r.companyId, line, p, description: `Salary advance ${r.reference} · Treasury ${p.number}` });
        // What payroll will recover, the cash paid out, and the advance fee earned.
        const receivable = round2(r.outstanding);
        const net = round2(r.netDisbursed);
        return { r, posting: [
          { key: 'STAFF_RECEIVABLE', side: 'D', amount: receivable },
          { key: cash(p.accountId), side: 'C', amount: net },
          ...(receivable - net > 0.005 ? [{ key: 'OTHER_INCOME', side: 'C', amount: round2(receivable - net) }] : []),
        ] };
      });
      const e = await employeeOf(out.r.employeeId);
      await tell([e?.userId, out.r.createdById], `Salary advance paid: ${out.r.reference}`, `${money(out.r.netDisbursed)} was paid to you on ${p.paidAt.toISOString().slice(0, 10)}${p.reference ? ` (ref ${p.reference})` : ''}.`, '/advances');
      return { executionId: out.r.id, posting: out.posting };
    },
  },

  STAFF_LOAN: {
    label: 'Staff loan', requiresAccount: true,
    async shape(l) {
      const e = await employeeOf(l.employeeId);
      const net = round2(Number(l.principal) - Number(l.processingFee || 0));
      return {
        sourceType: 'STAFF_LOAN', sourceId: l.id, companyId: l.companyId, number: l.reference, department: 'HR',
        description: `Staff loan for ${fullName(e)}`, beneficiary: fullName(e) || null, ...bankOf(e),
        approved: net, outstanding: l.status === 'APPROVED' ? net : 0, currency: 'TZS', dueDate: l.approvedAt || null,
        priority: 'NORMAL', link: '/loans', requiresAccount: true, wholeOnly: true,
      };
    },
    async list(ids) { return Promise.all((await prisma.employeeLoan.findMany({ where: { companyId: { in: ids }, status: 'APPROVED' }, take: 500 })).map((l) => this.shape(l))); },
    async get(id) { const l = await prisma.employeeLoan.findFirst({ where: { id, status: 'APPROVED' } }); return l ? this.shape(l) : null; },
    async peek(id) { const l = await prisma.employeeLoan.findUnique({ where: { id } }); return l ? this.shape(l) : null; },
    async pay(line, user, p) {
      const out = await prisma.$transaction(async (tx) => {
        const loan = await tx.employeeLoan.findUnique({ where: { id: line.sourceId } });
        if (!loan) throw ApiError.notFound('Loan not found');
        const quote = await disburseLoanTx(tx, loan, user.id);
        await cashOut(tx, { companyId: loan.companyId, line, p, description: `Staff loan ${loan.reference} · Treasury ${p.number}` });
        const receivable = round2(quote.totalPayable);
        const net = round2(Number(line.amount));
        return { loan, posting: [
          { key: 'STAFF_RECEIVABLE', side: 'D', amount: receivable },
          { key: cash(p.accountId), side: 'C', amount: net },
          ...(receivable - net > 0.005 ? [{ key: 'OTHER_INCOME', side: 'C', amount: round2(receivable - net) }] : []),
        ] };
      });
      const e = await employeeOf(out.loan.employeeId);
      await tell([e?.userId, out.loan.createdById], `Loan paid out: ${out.loan.reference}`, `${money(line.amount)} was paid to you on ${p.paidAt.toISOString().slice(0, 10)}. Repayments start with payroll.`, '/loans');
      return { executionId: out.loan.id, posting: out.posting };
    },
  },

  TRIP_EXPENSE: {
    label: 'Trip expense', requiresAccount: true,
    // Planned route charges included: once Finance approves them they are paid here like any trip expense.
    where: { status: { in: FLEET_OPEN }, workshopJobId: null },
    async shape(x) {
      const [e, trip] = await Promise.all([driverEmployee(x.driverId), x.tripId ? prisma.trip.findUnique({ where: { id: x.tripId }, select: { number: true } }).catch(() => null) : null]);
      return {
        sourceType: 'TRIP_EXPENSE', sourceId: x.id, companyId: x.companyId, number: `${trip?.number || 'Trip'} · ${String(x.categoryCode || x.category).toLowerCase().replace(/_/g, ' ')}`, department: 'OPERATIONS',
        description: [x.description, x.isEmergency ? 'emergency' : null].filter(Boolean).join(' · ') || 'Trip expense', beneficiary: x.payee || fullName(e) || null, ...bankOf(e),
        approved: Number(x.amount), outstanding: FLEET_OPEN.includes(x.status) ? Number(x.amount) : 0, currency: x.currency, dueDate: x.expenseDate || x.createdAt,
        priority: x.isEmergency ? 'EMERGENCY' : 'NORMAL', link: x.tripId ? `/fleet/trips/${x.tripId}/updates` : '/fleet', requiresAccount: true, wholeOnly: true,
        driverUserId: e?.userId || null, createdById: x.createdById,
      };
    },
    async list(ids) { return Promise.all((await prisma.tripExpense.findMany({ where: { ...this.where, companyId: { in: ids } }, take: 1000 })).map((x) => this.shape(x))); },
    async get(id) { const x = await prisma.tripExpense.findFirst({ where: { id, ...this.where } }); return x ? this.shape(x) : null; },
    async peek(id) { const x = await prisma.tripExpense.findUnique({ where: { id } }); return x ? this.shape(x) : null; },
    async pay(line, user, p) {
      const o = await this.peek(line.sourceId);
      const posting = await prisma.$transaction(async (tx) => {
        const x = await tx.tripExpense.findUnique({ where: { id: line.sourceId } });
        const claimed = await tx.tripExpense.updateMany({ where: { id: line.sourceId, status: { in: FLEET_OPEN } }, data: { status: 'PAID', paymentRequestId: null, paidAt: p.paidAt, paidById: user.id, paidVia: 'TREASURY', paymentReference: p.reference || p.number, paidAccountId: p.accountId || null } });
        if (claimed.count !== 1) throw ApiError.conflict('This expense is no longer approved and unpaid.');
        await tx.tripExpenseHistory.create({ data: { expenseId: x.id, byUserId: user.id, action: 'PAY', fromStatus: x.status, toStatus: 'PAID', note: `Treasury ${p.number}${p.reference ? ` · ref ${p.reference}` : ''}` } });
        await cashOut(tx, { companyId: x.companyId, line, p, description: `Trip expense · ${o.number} · Treasury ${p.number}` });
        return [{ key: 'FLEET_PAYABLE', side: 'D', amount: Number(line.amount) }, { key: cash(p.accountId), side: 'C', amount: Number(line.amount) }];
      });
      await tell([o.driverUserId, o.createdById], 'Trip expense paid', `${o.number}: ${money(line.amount, o.currency)} paid by Treasury${p.reference ? ` (ref ${p.reference})` : ''}.`, o.link);
      return { executionId: line.sourceId, posting };
    },
  },

  DRIVER_EARNING: {
    label: 'Driver allowance', requiresAccount: true,
    where: { status: { in: FLEET_OPEN }, payVia: 'TREASURY', payrollExported: false },
    async shape(m) {
      const [e, trip] = await Promise.all([driverEmployee(m.driverId), m.tripId ? prisma.trip.findUnique({ where: { id: m.tripId }, select: { number: true } }).catch(() => null) : null]);
      return {
        sourceType: 'DRIVER_EARNING', sourceId: m.id, companyId: m.companyId, number: `${trip?.number || 'Driver'} · ${String(m.kind).toLowerCase().replace(/_/g, ' ')}`, department: 'OPERATIONS',
        description: `Driver ${String(m.kind).toLowerCase().replace(/_/g, ' ')}${m.distanceKm ? ` · ${Number(m.distanceKm)} km` : ''}`, beneficiary: fullName(e) || null, ...bankOf(e),
        // Cash advanced on the trip is already in the driver's hands: Treasury pays the rest.
        approved: netPayable(m), outstanding: FLEET_OPEN.includes(m.status) ? netPayable(m) : 0, currency: m.currency, dueDate: m.createdAt,
        priority: 'NORMAL', link: '/fleet', requiresAccount: true, wholeOnly: true, driverUserId: e?.userId || null,
      };
    },
    async list(ids) { return Promise.all((await prisma.fleetEarning.findMany({ where: { ...this.where, companyId: { in: ids } }, take: 1000 })).map((m) => this.shape(m))); },
    async get(id) { const m = await prisma.fleetEarning.findFirst({ where: { id, ...this.where } }); return m ? this.shape(m) : null; },
    async peek(id) { const m = await prisma.fleetEarning.findUnique({ where: { id } }); return m ? this.shape(m) : null; },
    async pay(line, user, p) {
      const o = await this.peek(line.sourceId);
      const posting = await prisma.$transaction(async (tx) => {
        const claimed = await tx.fleetEarning.updateMany({ where: { id: line.sourceId, ...this.where }, data: { status: 'PAID', paymentRequestId: null, paidAt: p.paidAt, paidById: user.id, paidVia: 'TREASURY', paymentReference: p.reference || p.number, paidAccountId: p.accountId || null } });
        if (claimed.count !== 1) throw ApiError.conflict('This allowance is no longer approved and unpaid (or goes through payroll).');
        await cashOut(tx, { companyId: o.companyId, line, p, description: `Driver allowance · ${o.number} · Treasury ${p.number}` });
        return [{ key: 'FLEET_PAYABLE', side: 'D', amount: Number(line.amount) }, { key: cash(p.accountId), side: 'C', amount: Number(line.amount) }];
      });
      await tell([o.driverUserId], 'Allowance paid', `${o.number}: ${money(line.amount, o.currency)} paid to you${p.reference ? ` (ref ${p.reference})` : ''}.`, '/');
      return { executionId: line.sourceId, posting };
    },
  },

  FINANCE_EXPENSE: {
    label: 'Expense', requiresAccount: true,
    where: { status: 'APPROVED', paidAt: null, accountId: null },
    shape(x) {
      return {
        sourceType: 'FINANCE_EXPENSE', sourceId: x.id, companyId: x.companyId, number: x.number, department: 'FINANCE',
        description: x.description || 'Expense', beneficiary: x.payee || null, approved: Number(x.amount), outstanding: x.paidAt || x.status !== 'APPROVED' ? 0 : Number(x.amount),
        currency: x.currency, dueDate: x.expenseDate, priority: 'NORMAL', link: '/finance/expenses', requiresAccount: true, wholeOnly: true, createdById: x.createdById,
      };
    },
    async list(ids) { return (await prisma.finExpense.findMany({ where: { ...this.where, companyId: { in: ids } }, take: 1000 })).map((x) => this.shape(x)); },
    async get(id) { const x = await prisma.finExpense.findFirst({ where: { id, ...this.where } }); return x ? this.shape(x) : null; },
    async peek(id) { const x = await prisma.finExpense.findUnique({ where: { id } }); return x ? this.shape(x) : null; },
    async pay(line, user, p) {
      const posting = await prisma.$transaction(async (tx) => {
        const x = await tx.finExpense.findUnique({ where: { id: line.sourceId } });
        const claimed = await tx.finExpense.updateMany({ where: { id: line.sourceId, ...this.where }, data: { paidAt: p.paidAt, paidById: user.id, paymentReference: p.reference || null } });
        if (claimed.count !== 1) throw ApiError.conflict('This expense is no longer approved and unpaid.');
        await cashOut(tx, { companyId: x.companyId, line, p, description: `Expense ${x.number} · ${x.description || ''} · Treasury ${p.number}` });
        const legs = [{ key: 'AP', side: 'D', amount: Number(line.amount) }, { key: cash(p.accountId), side: 'C', amount: Number(line.amount) }];
        await p.finalize(tx, x.id, legs);
        return legs;
      });
      const x = await prisma.finExpense.findUnique({ where: { id: line.sourceId }, select: { createdById: true, number: true, currency: true } }).catch(() => null);
      if (x) await tell([x.createdById], `Paid: expense ${x.number}`, `${money(line.amount, x.currency)} paid by Treasury${p.reference ? ` (ref ${p.reference})` : ''}.`, '/finance/expenses');
      return { executionId: line.sourceId, posting };
    },
  },

  PETTY_CASH_TOPUP: {
    label: 'Petty cash top-up', requiresAccount: false,
    /** Funds below their float: the top-up that brings them back to it. */
    async shapes(funds) {
      const accIds = funds.map((f) => f.bankAccountId).filter(Boolean);
      if (!accIds.length) return [];
      const [accounts, sums, people] = await Promise.all([
        prisma.finAccount.findMany({ where: { id: { in: accIds } } }),
        prisma.finCashTransaction.groupBy({ by: ['accountId', 'direction'], where: { accountId: { in: accIds } }, _sum: { amount: true } }),
        prisma.user.findMany({ where: { id: { in: funds.map((f) => f.custodianId).filter(Boolean) } }, select: { id: true, firstName: true, lastName: true } }),
      ]);
      const bal = new Map(accounts.map((a) => [a.id, Number(a.openingBalance)]));
      for (const s of sums) bal.set(s.accountId, round2((bal.get(s.accountId) || 0) + (s.direction === 'IN' ? 1 : -1) * Number(s._sum.amount || 0)));
      const who = Object.fromEntries(people.map((u) => [u.id, fullName(u)]));
      return funds.filter((f) => f.bankAccountId && bal.has(f.bankAccountId)).map((f) => {
        const balance = bal.get(f.bankAccountId);
        const owed = round2(Math.max(0, Number(f.floatAmount) - balance));
        return {
          sourceType: 'PETTY_CASH_TOPUP', sourceId: f.id, companyId: f.companyId, number: `Petty cash · ${f.name}`, department: 'ADMINISTRATION',
          description: `Top up ${f.name} to its float of ${money(f.floatAmount, f.currency)} (now ${money(balance, f.currency)})`, beneficiary: who[f.custodianId] || f.name,
          approved: Number(f.floatAmount), outstanding: f.isActive ? owed : 0, currency: f.currency, dueDate: null,
          priority: balance < Number(f.lowBalanceThreshold) ? 'URGENT' : 'NORMAL', link: '/treasury/petty-cash', requiresAccount: false, toAccountId: f.bankAccountId, custodianId: f.custodianId,
        };
      });
    },
    async list(ids) { return (await this.shapes(await prisma.pettyCashFund.findMany({ where: { companyId: { in: ids }, isActive: true } }))).filter((o) => o.outstanding > 0.005); },
    async get(id) { const f = await prisma.pettyCashFund.findFirst({ where: { id, isActive: true } }); const [o] = f ? await this.shapes([f]) : []; return o && o.outstanding > 0.005 ? o : null; },
    async peek(id) { const f = await prisma.pettyCashFund.findUnique({ where: { id } }); const [o] = f ? await this.shapes([f]) : []; return o || null; },
    async pay(line, user, p) {
      const o = await this.peek(line.sourceId);
      if (!o) throw ApiError.notFound('Petty cash fund not found');
      const group = crypto.randomUUID();
      await prisma.$transaction(async (tx) => {
        const common = { companyId: o.companyId, amount: Number(line.amount), currency: line.currency, txnDate: p.paidAt, reference: p.reference, sourceType: 'TRANSFER', transferGroup: group, userId: user.id };
        await recordCashMovement(tx, { ...common, accountId: p.accountId, direction: 'OUT', description: `${o.number} · Treasury ${p.number}` });
        await recordCashMovement(tx, { ...common, accountId: o.toAccountId, direction: 'IN', description: `${o.number} · Treasury ${p.number}` });
        await tx.pettyCashTransaction.create({ data: { companyId: o.companyId, fundId: o.sourceId, type: 'REPLENISHMENT', txnDate: p.paidAt, description: `Top-up by Treasury ${p.number}`, amount: Number(line.amount), reference: p.reference || null, status: 'APPROVED', recordedById: user.id, approvedById: user.id, approvedAt: new Date() } });
      });
      await tell([o.custodianId], 'Petty cash topped up', `${money(line.amount, line.currency)} added to ${o.number.replace('Petty cash · ', '')}.`, '/treasury/petty-cash');
      return { executionId: group };
    },
  },

  // Phase 3: loan and facility instalments, in the queue from 30 days before they are due.
  FACILITY_REPAYMENT: {
    label: 'Loan repayment', requiresAccount: false,
    LEAD_DAYS: 30,
    async shapes(rows) {
      const facilities = await prisma.treasuryFacility.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.facilityId))] } } });
      const fac = new Map(facilities.map((f) => [f.id, f]));
      return rows.filter((r) => fac.has(r.facilityId)).map((r) => {
        const f = fac.get(r.facilityId);
        const total = round2(Number(r.principal) + Number(r.interest) + Number(r.fees));
        return {
          sourceType: 'FACILITY_REPAYMENT', sourceId: r.id, companyId: r.companyId, number: `${f.reference || f.name} #${r.sequence}`, department: 'TREASURY',
          description: `Instalment ${r.sequence} · ${f.name}: principal ${money(r.principal, r.currency)}, interest ${money(r.interest, r.currency)}${Number(r.fees) ? `, fees ${money(r.fees, r.currency)}` : ''}`,
          beneficiary: f.lender, approved: total, outstanding: r.status === 'DUE' && f.status === 'ACTIVE' ? total : 0, currency: r.currency, dueDate: r.dueDate,
          priority: new Date(r.dueDate) < new Date(Date.now() - 864e5) ? 'URGENT' : 'NORMAL', link: '/treasury/financing', requiresAccount: false, wholeOnly: true,
        };
      });
    },
    async list(ids) {
      const until = new Date(Date.now() + this.LEAD_DAYS * 864e5);
      return this.shapes(await prisma.treasuryFacilityInstalment.findMany({ where: { companyId: { in: ids }, status: 'DUE', dueDate: { lte: until } }, take: 1000 }));
    },
    async get(id) { const r = await prisma.treasuryFacilityInstalment.findFirst({ where: { id, status: 'DUE' } }); const [o] = r ? await this.shapes([r]) : []; return o && o.outstanding > 0.005 ? o : null; },
    async peek(id) { const r = await prisma.treasuryFacilityInstalment.findUnique({ where: { id } }); const [o] = r ? await this.shapes([r]) : []; return o || null; },
    async pay(line, user, p) {
      const m = await prisma.$transaction(async (tx) => {
        const r = await tx.treasuryFacilityInstalment.findUnique({ where: { id: line.sourceId } });
        if (!r) throw ApiError.notFound('Instalment not found');
        return payInstalmentTx(tx, r, { accountId: p.accountId, paidAt: p.paidAt, reference: p.reference, userId: user.id, batchItemId: line.id, number: p.number });
      });
      // Posted by journal.service from the facility movement, so no posting on the line.
      return { executionId: m.id };
    },
  },
};

export const SOURCE_TYPES = Object.keys(SOURCES);
