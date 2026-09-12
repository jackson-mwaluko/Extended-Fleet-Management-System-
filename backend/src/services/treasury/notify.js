import prisma from '../../config/prisma.js';
import { notify } from '../notification.service.js';
import { hasTreasuryPermission } from '../../utils/treasuryAccess.js';

// Treasury notifications reuse the platform notification system but NEVER expose
// sensitive bank details (account numbers, balances, beneficiary bank details).
// They carry only: reference, company, beneficiary name, amount, currency,
// status, required action and a link to the record.

const money = (n, ccy = 'TZS') => `${ccy} ${Number(n || 0).toLocaleString()}`;

/** Notify a single user about a payment event. */
export async function notifyPayment(userId, { pr, title, message, email = false }) {
  if (!userId) return null;
  return notify({
    userId,
    type: 'TREASURY',
    title,
    message: message || `${pr.number} · ${money(pr.totalAmount, pr.currency)} · ${String(pr.status).replaceAll('_', ' ')}`,
    link: `/treasury/payments/${pr.id}`,
    email,
  });
}

/**
 * Notify everyone who holds a given treasury permission for the payment's
 * company (e.g. all finance reviewers when a payment reaches finance review).
 * Grant-driven, so only authorised users are ever told — matching the queue.
 */
export async function notifyPermissionHolders(permission, companyId, payload) {
  const grants = await prisma.treasuryAccessGrant.findMany({
    where: {
      permission, isActive: true,
      OR: [{ companyId: null }, { companyId }],
      AND: [{ effectiveFrom: { lte: new Date() } }, { OR: [{ effectiveTo: null }, { effectiveTo: { gte: new Date() } }] }],
    },
    select: { userId: true },
  });
  const userIds = [...new Set(grants.map((g) => g.userId))];
  await Promise.all(userIds.map((uid) => notifyPayment(uid, payload)));
  return userIds.length;
}

/** Given a payment stage, tell the users who can act on it next. */
export async function notifyStage(pr, stage) {
  const permByStage = {
    FINANCE_MANAGER: 'treasury.payment.finance.review',
    GENERAL_MANAGER: 'treasury.payment.gm.approve',
    FINAL_APPROVAL: 'treasury.payment.final.approve',
    TREASURY_VERIFICATION: 'treasury.payment.verify',
    SENT_TO_TREASURY: 'treasury.payment.prepare',
  };
  const titleByStage = {
    FINANCE_MANAGER: 'Finance Manager review required',
    GENERAL_MANAGER: 'GM approval required',
    FINAL_APPROVAL: 'GCFO / GCEO approval required',
    TREASURY_VERIFICATION: 'Treasury verification required',
    SENT_TO_TREASURY: 'Payment sent to Treasury',
  };
  const perm = permByStage[stage];
  if (!perm) return 0;
  return notifyPermissionHolders(perm, pr.companyId, {
    pr, title: titleByStage[stage],
    message: `${pr.number} · ${money(pr.totalAmount, pr.currency)} awaiting your action`,
    email: true,
  });
}

export default { notifyPayment, notifyPermissionHolders, notifyStage };
