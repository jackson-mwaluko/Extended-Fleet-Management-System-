/*
 * Shared Finance rules: company scope, role gates, period locks, document
 * numbering and segregation of duties (proposal §11, §15.3).
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessCompany, companyScopeWhere } from '../../utils/companyScope.js';
import { logActivity } from '../../utils/activity.js';
import { getFinanceSettings } from './ledger.service.js';
import { makeConverter, periodOf } from './money.js';
import { companyRatesToTzs } from '../../utils/displayCurrency.js';
import { SENIOR_APPROVE_ROLES } from './constants.js';

/**
 * Finance role gate. Unlike the legacy `authorize`, this one lets GCFO/GCEO
 * perform the finance actions they are explicitly listed for (approvals,
 * period close). Only the roles named on each route get through.
 */
export const financeRoles = (...roles) => (req, _res, next) => {
  if (!req.user) return next(ApiError.unauthorized());
  if (roles.flat().includes(req.user.role)) return next();
  return next(ApiError.forbidden('Your role cannot perform this finance action'));
};

/**
 * Fuel endpoints shared with the Fuel module: a finance role, or one of the
 * Fleet fuel permissions (Fuel Manager / Fuel Officer work here too).
 */
export const financeOrFuel = (roles, fuelKeys) => async (req, _res, next) => {
  try {
    if (!req.user) return next(ApiError.unauthorized());
    if (roles.flat().includes(req.user.role)) return next();
    const { hasFleetPermission } = await import('../../utils/fleetAccess.js');
    for (const key of fuelKeys) {
      // eslint-disable-next-line no-await-in-loop
      if (await hasFleetPermission(req.user, key, req.actingCompanyId || null)) return next();
    }
    return next(ApiError.forbidden('Your role cannot perform this fuel action'));
  } catch (e) { return next(e); }
};

/** Prisma where-fragment for the companies this user may see (no shared rows). */
export const financeScope = (req) => companyScopeWhere(req.user, 'companyId', req.actingCompanyId, { includeShared: false });

/** The single company a write applies to: the acting company, else the user's own. */
export async function writeCompany(req, explicit = null) {
  const companyId = explicit || req.actingCompanyId || req.user?.companyId || null;
  if (!companyId) throw ApiError.badRequest('Choose a company in the top bar before recording finance transactions');
  if (!(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('You do not have access to this company');
  return companyId;
}

/** Load a finance record and confirm the user may act on its company. */
export async function loadOwned(req, delegate, id, include = undefined) {
  const row = await prisma[delegate].findUnique({ where: { id }, ...(include ? { include } : {}) });
  if (!row) throw ApiError.notFound();
  if (!(await canAccessCompany(req.user, row.companyId))) throw ApiError.notFound();
  return row;
}

/** Refuse writes dated in a closed financial period. */
export async function assertPeriodOpen(companyId, date, client = prisma) {
  const period = periodOf(date || new Date());
  const row = await client.finPeriod.findUnique({ where: { companyId_period: { companyId, period } } });
  if (row?.status === 'CLOSED') throw ApiError.conflict(`Financial period ${period} is closed. Ask the CFO to reopen it or date the entry in an open period.`);
}

/** Serialize register posting and period status changes for a company. */
export async function lockFinancePeriods(tx, companyId) {
  await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR NO KEY UPDATE`;
}

/** Check the posting date under the same lock used to close the month. */
export async function assertPostingPeriodOpen(tx, companyId, date) {
  await lockFinancePeriods(tx, companyId);
  await assertPeriodOpen(companyId, date, tx);
}

/** Users should not approve restricted transactions they submitted themselves. */
export function assertNotSelf(row, user, action = 'approve') {
  if (user.role === 'SUPER_ADMIN') return;
  if (row.createdById && row.createdById === user.id) throw ApiError.forbidden(`You cannot ${action} a transaction you recorded yourself`);
}

/** Above the threshold, only management may approve (proposal §11). */
export async function assertApprovalAuthority(user, companyId, amount, currency) {
  const settings = await getFinanceSettings(companyId);
  const threshold = Number(settings.approvalThreshold || 0);
  if (!(threshold > 0)) return;
  const rates = await companyRatesToTzs(companyId);
  const convert = makeConverter(settings.approvalThresholdCurrency || 'TZS', rates?.toTzs || { TZS: 1 });
  const value = convert(amount, currency);
  // An amount we cannot convert is treated as above the threshold.
  if ((value == null || value > threshold) && !SENIOR_APPROVE_ROLES.includes(user.role)) {
    throw ApiError.forbidden(`Amounts above ${threshold.toLocaleString()} ${settings.approvalThresholdCurrency} need management (CFO/CEO) approval`);
  }
}

/**
 * Next document number like INV-2026-00042, unique per company. The caller
 * retries on a unique-constraint clash (two people saving at once).
 */
export async function nextNumber(client, delegate, companyId, prefix, date = new Date()) {
  const stem = `${prefix}-${new Date(date).getUTCFullYear()}-`;
  const last = await client[delegate].findFirst({
    where: { companyId, number: { startsWith: stem } },
    orderBy: { number: 'desc' },
    select: { number: true },
  });
  const seq = last ? Number(last.number.slice(stem.length)) + 1 : 1;
  return `${stem}${String(Number.isFinite(seq) ? seq : 1).padStart(5, '0')}`;
}

/** Run `fn` and retry a few times if a generated number clashes. */
export async function withNumberRetry(fn, attempts = 4) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await fn();
    } catch (error) {
      if (error?.code !== 'P2002' || i === attempts - 1) throw error;
    }
  }
  return null;
}

export const audit = (req, action, entity, entityId, metadata = {}) => logActivity({
  userId: req.user?.id,
  action,
  entity,
  entityId,
  metadata,
  ipAddress: req.ip,
});

export const money = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw ApiError.badRequest('Amount must be greater than zero');
  return Math.round(n * 100) / 100;
};

export const dateOr = (v, fallback = new Date()) => {
  if (!v) return fallback;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw ApiError.badRequest('Invalid date');
  return d;
};

export const ccy = (v, fallback = 'TZS') => String(v || fallback).trim().toUpperCase().slice(0, 3);
