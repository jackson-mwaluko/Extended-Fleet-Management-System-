import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { treasuryScopeWhere, hasTreasuryPermission } from '../../utils/treasuryAccess.js';

const D = (n) => new Decimal(n || 0);
const sum = (rows, f) => rows.reduce((a, r) => a.plus(D(r[f])), D(0)).toFixed(2);

const AWAITING_TREASURY = ['SENT_TO_TREASURY', 'IN_TREASURY_REVIEW', 'PAYMENT_PREPARED', 'PENDING_TREASURY_VERIFICATION', 'READY_FOR_PAYMENT'];
const PENDING_APPROVAL = ['SUBMITTED', 'PENDING_FINANCE_MANAGER', 'PENDING_GENERAL_MANAGER', 'PENDING_FINAL_APPROVAL'];

// GET /treasury/dashboard
export const dashboard = asyncHandler(async (req, res) => {
  const scope = await treasuryScopeWhere(req.user, req.actingCompanyId);
  const base = { ...scope, deletedAt: null };
  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  const [all, banks] = await Promise.all([
    prisma.paymentRequest.findMany({ where: base, select: { status: true, totalAmount: true, paidAmount: true, currency: true, dueDate: true, sourceModule: true, priority: true, paymentDate: true } }),
    hasTreasuryPermission(req.user, 'treasury.bankbalance.view', req.actingCompanyId)
      ? prisma.bankAccount.findMany({ where: { ...scope, isActive: true, deletedAt: null }, select: { availableBalance: true, currency: true, companyId: true } })
      : Promise.resolve(null),
  ]);

  const byStatus = (statuses) => all.filter((r) => statuses.includes(r.status));
  const awaitingTreasury = byStatus(AWAITING_TREASURY);
  const pendingApproval = byStatus(PENDING_APPROVAL);
  const dueToday = all.filter((r) => r.dueDate && new Date(r.dueDate) <= now && !['PAID', 'REVERSED', 'CANCELLED', 'REJECTED'].includes(r.status));
  const overdue = all.filter((r) => r.dueDate && new Date(r.dueDate) < startOfDay && !['PAID', 'REVERSED', 'CANCELLED', 'REJECTED'].includes(r.status));
  const paidToday = all.filter((r) => r.status === 'PAID' && r.paymentDate && new Date(r.paymentDate) >= startOfDay);
  const paidMonth = all.filter((r) => r.status === 'PAID' && r.paymentDate && new Date(r.paymentDate) >= startOfMonth);

  const payrollAwaiting = awaitingTreasury.filter((r) => r.sourceModule === 'PAYROLL');
  const statutoryDue = all.filter((r) => r.sourceModule === 'STATUTORY' && AWAITING_TREASURY.includes(r.status));
  const supplierDue = all.filter((r) => r.sourceModule === 'PROCUREMENT' && AWAITING_TREASURY.includes(r.status));

  const totalAvailableCash = banks ? sum(banks, 'availableBalance') : null;
  const cashByCurrency = banks
    ? Object.entries(banks.reduce((m, b) => { m[b.currency] = D(m[b.currency] || 0).plus(D(b.availableBalance)).toFixed(2); return m; }, {}))
        .map(([currency, amount]) => ({ currency, amount }))
    : null;

  res.json({
    success: true,
    data: {
      totalAvailableCash,
      cashByCurrency,
      counts: {
        awaitingTreasury: awaitingTreasury.length,
        pendingApproval: pendingApproval.length,
        pendingVerification: byStatus(['PAYMENT_PREPARED', 'PENDING_TREASURY_VERIFICATION']).length,
        dueToday: dueToday.length,
        overdue: overdue.length,
        payrollAwaiting: payrollAwaiting.length,
        statutoryDue: statutoryDue.length,
        supplierDue: supplierDue.length,
        paidToday: paidToday.length,
        paidThisMonth: paidMonth.length,
        failed: byStatus(['PAYMENT_FAILED']).length,
        reversalRequests: byStatus(['REVERSAL_REQUESTED']).length,
        reversed: byStatus(['REVERSED']).length,
      },
      amounts: {
        awaitingTreasury: sum(awaitingTreasury, 'totalAmount'),
        overdue: sum(overdue, 'totalAmount'),
        payrollAwaiting: sum(payrollAwaiting, 'totalAmount'),
        paidToday: sum(paidToday, 'paidAmount'),
        paidThisMonth: sum(paidMonth, 'paidAmount'),
      },
      highRiskAlerts: all.filter((r) => ['URGENT', 'CRITICAL'].includes(r.priority) && AWAITING_TREASURY.includes(r.status)).length,
    },
  });
});

// GET /treasury/sidebar-badges — small counts for nav badges.
export const badges = asyncHandler(async (req, res) => {
  const scope = await treasuryScopeWhere(req.user, req.actingCompanyId);
  const base = { ...scope, deletedAt: null };
  const [pendingTreasury, pendingVerification, payrollAwaiting, failed, reversalRequests, overdueAdvances] = await Promise.all([
    prisma.paymentRequest.count({ where: { ...base, status: { in: AWAITING_TREASURY } } }),
    prisma.paymentRequest.count({ where: { ...base, status: { in: ['PAYMENT_PREPARED', 'PENDING_TREASURY_VERIFICATION'] } } }),
    prisma.paymentRequest.count({ where: { ...base, sourceModule: 'PAYROLL', status: { in: AWAITING_TREASURY } } }),
    prisma.paymentRequest.count({ where: { ...base, status: 'PAYMENT_FAILED' } }),
    prisma.paymentRequest.count({ where: { ...base, status: 'REVERSAL_REQUESTED' } }),
    Promise.resolve(0),
  ]);
  res.json({ success: true, data: { pendingTreasury, pendingVerification, payrollAwaiting, failed, reversalRequests, overdueAdvances } });
});
