/*
 * Treasury: who does what, and whether a company runs its payments through
 * Treasury.
 *
 * The 'treasury' module is opt-in per company (Settings → Modules). While it
 * is off, Finance pays exactly as before. While it is on, Finance verifies and
 * Treasury executes: Finance's own Pay buttons refuse, and approved, verified
 * payments wait in the Treasury queue.
 *
 * Roles are checked on the person's own role (the role ladder gives Treasury
 * Manager / Assistant / Intern the Treasury base role).
 */
import { getModuleVisibility } from '../moduleVisibility.service.js';
import { notify } from '../notification.service.js';
import { companyUsers } from '../approvals/chain.service.js';

export const ownRole = (user) => user?.actualRole || user?.role;

// Prepare and execute payments.
export const TREASURY_OPERATORS = ['SUPER_ADMIN', 'TREASURY_MANAGER', 'TREASURY'];
// See the Treasury module (dashboard, queue, instructions).
export const TREASURY_VIEWERS = [...TREASURY_OPERATORS, 'TREASURY_ASSISTANT', 'TREASURY_INTERN', 'GCFO', 'GCEO', 'GENERAL_MANAGER', 'FINANCE_MANAGER'];

export const canOperate = (user) => TREASURY_OPERATORS.includes(ownRole(user));
export const canViewTreasury = (user) => TREASURY_VIEWERS.includes(ownRole(user));

/** True when this company's payments are executed by Treasury. */
export async function treasuryOn(companyId) {
  if (!companyId) return false;
  const modules = await getModuleVisibility(companyId).catch(() => ({}));
  return modules?.treasury === true;
}

/** Tells the company's Treasury officers that an approved supplier bill is waiting in their queue. */
export async function tellTreasury(bill) {
  const officers = await companyUsers(bill.companyId, TREASURY_OPERATORS.filter((r) => r !== 'SUPER_ADMIN')).catch(() => []);
  const left = Number(bill.amount) - Number(bill.amountPaid || 0);
  for (const u of officers) {
    await notify({
      userId: u.id, type: 'SYSTEM', link: '/treasury/queue', groupKey: `treasury-bill:${bill.id}`,
      title: `To pay: supplier bill ${bill.number}`,
      message: `${bill.supplierName} · ${bill.currency} ${left.toLocaleString('en-US', { maximumFractionDigits: 2 })} is approved and waiting in the Treasury queue (due ${new Date(bill.dueDate).toISOString().slice(0, 10)}).`,
    }).catch(() => null);
  }
}
