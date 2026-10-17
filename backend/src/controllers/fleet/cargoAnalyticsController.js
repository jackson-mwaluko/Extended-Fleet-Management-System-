import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessFleetCompany, fleetScopeWhere } from '../../utils/fleetAccess.js';
import { resolveFleetCompanyId } from '../../utils/fleetCompany.js';
import { logActivity } from '../../utils/activity.js';
import { buildCargoAnalytics, monthBounds } from '../../services/fleet/cargoAnalytics.service.js';
import { displayCurrencyFor } from '../../utils/displayCurrency.js';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export const getCargoAnalytics = asyncHandler(async (req, res) => {
  const q = req.query;
  if (q.month && !MONTH_RE.test(q.month)) throw ApiError.badRequest('month must be YYYY-MM');
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const data = await buildCargoAnalytics(scope, {
    month: q.month,
    clientId: q.clientId || undefined,
    loadingPoint: q.loadingPoint?.trim() || undefined,
    offloadingPoint: q.offloadingPoint?.trim() || undefined,
    truckNumber: q.truckNumber?.trim() || undefined,
    display: await displayCurrencyFor(req.user),
  });
  res.json({ success: true, data });
});

export const listCargoTargets = asyncHandler(async (req, res) => {
  const scope = await fleetScopeWhere(req.user, req.actingCompanyId);
  const rows = await prisma.cargoMonthlyTarget.findMany({
    where: { ...(scope.companyId ? { companyId: scope.companyId } : {}) },
    orderBy: { month: 'desc' },
    take: 36,
  });
  res.json({ success: true, data: rows });
});

/** Create or replace the revenue target for one month (PUT /cargo/targets/:month). */
export const setCargoTarget = asyncHandler(async (req, res) => {
  const { month } = req.params;
  if (!MONTH_RE.test(month) || !monthBounds(month)) throw ApiError.badRequest('month must be YYYY-MM');
  const revenueTarget = Number(req.body.revenueTarget);
  if (!Number.isFinite(revenueTarget) || revenueTarget < 0) throw ApiError.badRequest('revenueTarget must be a positive number');
  const tonnageTarget = req.body.tonnageTarget === '' || req.body.tonnageTarget == null ? null : Number(req.body.tonnageTarget);
  if (tonnageTarget != null && (!Number.isFinite(tonnageTarget) || tonnageTarget < 0)) throw ApiError.badRequest('tonnageTarget must be a positive number');

  const companyId = await resolveFleetCompanyId(req, { required: true });
  if (!companyId || !(await canAccessFleetCompany(req.user, companyId))) throw ApiError.forbidden('No fleet access to this company');

  const data = {
    revenueTarget,
    tonnageTarget,
    currency: String(req.body.currency || 'USD').toUpperCase().slice(0, 3),
    notes: req.body.notes ? String(req.body.notes).slice(0, 500) : null,
    updatedById: req.user.id,
  };
  const row = await prisma.cargoMonthlyTarget.upsert({
    where: { companyId_month: { companyId, month } },
    create: { companyId, month, ...data },
    update: data,
  });
  await logActivity({ userId: req.user.id, action: 'CARGO_TARGET_SET', entity: 'CargoMonthlyTarget', entityId: row.id, metadata: { month, revenueTarget }, ipAddress: req.ip });
  res.json({ success: true, data: row });
});
