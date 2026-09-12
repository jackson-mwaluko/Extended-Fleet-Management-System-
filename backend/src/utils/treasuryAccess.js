import prisma from '../config/prisma.js';
import { isTreasuryPermission, TREASURY_PERMISSION_KEYS } from '../config/treasuryPermissions.js';

const now = () => new Date();

// The platform owner explicitly requires SUPER_ADMIN to see everything, so it
// bypasses the confidential grant checks below. Every other role — including
// ICT_ADMIN and ordinary system admins — gets NO treasury access without an
// explicit TreasuryAccessGrant. This is the core of the treasury separation of
// technical administration from treasury business access.
const isSuper = (user) => user?.role === 'SUPER_ADMIN';

// Segregation of duties: administrators (including SUPER_ADMIN) may SEE treasury
// but must never approve, emergency-approve or execute/pay a payment on the
// strength of an admin role alone. These action permissions require a real,
// explicit TreasuryAccessGrant — the admin all-access override does NOT cover
// them. Business approvers (FM, GM, GCFO/GCEO, Treasury) hold them directly.
export const PAYMENT_ACTION_KEYS = new Set([
  'treasury.payment.finance.review',
  'treasury.payment.gm.approve',
  'treasury.payment.final.approve',
  'treasury.payment.emergency.approve',
  'treasury.payment.execute',
  'treasury.payment.markpaid',
]);

const activeGrantWhere = (userId, permission) => ({
  userId,
  permission,
  isActive: true,
  effectiveFrom: { lte: now() },
  OR: [{ effectiveTo: null }, { effectiveTo: { gte: now() } }],
});

/**
 * Does the user hold `permission`, optionally for `companyId`?
 * A grant with companyId === null is group-level and satisfies any company.
 * Role and SUPER_ADMIN are intentionally ignored except the owner override.
 */
export async function hasTreasuryPermission(user, permission, companyId = null) {
  if (!user || !isTreasuryPermission(permission)) return false;
  // Super admin sees everything, but cannot approve/execute payments by role
  // alone — those require an explicit grant even for the owner.
  if (isSuper(user)) return !PAYMENT_ACTION_KEYS.has(permission);
  const grants = await prisma.treasuryAccessGrant.findMany({
    where: activeGrantWhere(user.id, permission),
    select: { companyId: true },
  });
  if (!grants.length) return false;
  if (companyId == null) return true;
  return grants.some((g) => g.companyId == null || g.companyId === companyId);
}

/** All treasury permission keys the user currently holds (for /me & UI gating). */
export async function treasuryPermissionsForUser(user, companyId = null) {
  if (!user) return [];
  // Super admin holds every treasury key EXCEPT the payment action keys, which
  // must be granted explicitly (keeps admins out of the approval/pay chain).
  if (isSuper(user)) return Array.from(TREASURY_PERMISSION_KEYS).filter((k) => !PAYMENT_ACTION_KEYS.has(k));
  const grants = await prisma.treasuryAccessGrant.findMany({
    where: {
      userId: user.id, isActive: true,
      effectiveFrom: { lte: now() },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: now() } }],
    },
    select: { permission: true, companyId: true },
  });
  const keys = new Set();
  for (const g of grants) {
    if (companyId == null || g.companyId == null || g.companyId === companyId) keys.add(g.permission);
  }
  return Array.from(keys);
}

/** Companies the user may access treasury for. 'ALL' if any group-level grant. */
export async function accessibleTreasuryCompanyIds(user) {
  if (!user) return [];
  if (isSuper(user)) return 'ALL';
  const grants = await prisma.treasuryAccessGrant.findMany({
    where: {
      userId: user.id, isActive: true,
      effectiveFrom: { lte: now() },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: now() } }],
    },
    select: { companyId: true },
  });
  if (grants.some((g) => g.companyId == null)) return 'ALL';
  return Array.from(new Set(grants.map((g) => g.companyId).filter(Boolean)));
}

/**
 * Prisma where-fragment on `companyId` limiting treasury rows to the companies
 * the user may access. An acting-company header can only NARROW, never widen.
 */
export async function treasuryScopeWhere(user, actingCompanyId = null, field = 'companyId') {
  const ids = await accessibleTreasuryCompanyIds(user);
  if (ids === 'ALL') return actingCompanyId ? { [field]: actingCompanyId } : {};
  let allowed = ids;
  if (actingCompanyId) allowed = ids.includes(actingCompanyId) ? [actingCompanyId] : ids;
  if (!allowed.length) return { [field]: '__none__' };
  return { [field]: { in: allowed } };
}

export async function canAccessTreasuryCompany(user, companyId) {
  const ids = await accessibleTreasuryCompanyIds(user);
  return ids === 'ALL' || ids.includes(companyId);
}

// ── Field-level masking ──────────────────────────────────────────────────────
// Sensitive identifiers are masked unless the caller holds the relevant
// permission. Masking mirrors the spec examples (****6789, 06****697).

export function maskAccountNumber(value) {
  if (!value) return value;
  const s = String(value);
  if (s.length <= 4) return '****';
  return '****' + s.slice(-4);
}

export function maskMobile(value) {
  if (!value) return value;
  const s = String(value);
  if (s.length <= 4) return '****';
  return s.slice(0, 2) + '****' + s.slice(-3);
}

/**
 * Return a copy of a BankAccount with the account number masked unless the user
 * holds treasury.bankaccount.manage (full detail) for that company.
 */
export async function maskBankAccount(account, user, companyId) {
  if (!account) return account;
  const full = await hasTreasuryPermission(user, 'treasury.bankaccount.manage', companyId);
  if (full) return account;
  return { ...account, accountNumber: maskAccountNumber(account.accountNumber), masked: true };
}

/**
 * Mask a beneficiary bank account unless the user can manage beneficiaries.
 */
export async function maskBeneficiaryAccount(acct, user, companyId) {
  if (!acct) return acct;
  const full = await hasTreasuryPermission(user, 'treasury.beneficiary.manage', companyId);
  if (full) return acct;
  return {
    ...acct,
    accountNumber: maskAccountNumber(acct.accountNumber),
    mobileNumber: maskMobile(acct.mobileNumber),
    masked: true,
  };
}

export default {
  hasTreasuryPermission,
  treasuryPermissionsForUser,
  accessibleTreasuryCompanyIds,
  treasuryScopeWhere,
  canAccessTreasuryCompany,
  maskAccountNumber,
  maskMobile,
  maskBankAccount,
  maskBeneficiaryAccount,
};
