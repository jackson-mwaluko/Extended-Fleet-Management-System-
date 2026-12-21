/*
 * Finance → driver mileage before departure.
 *
 * GET  /finance/mileage/pending            loaded trips whose outbound mileage waits for Finance
 * POST /finance/mileage/:tripId/release    { reference, evidenceKey, paymentMethod?, accountId?, paidOn?, note? }
 *   Finance's one approval: pays it net of advances (the truck may leave), or with
 *   Treasury on sends it to the Treasury queue.
 */
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { audit, financeScope } from '../../services/finance/guards.js';
import { payTripMileage, tripMileageStatus } from '../../services/finance/tripMileage.service.js';
import { mileageToRelease, onMileageReleased } from '../../services/fleet/tripStart.service.js';
import { treasuryOn } from '../../services/treasury/access.js';

export const PAYMENT_METHODS = ['CASH', 'CARD', 'MOBILE_MONEY', 'BANK', 'VOUCHER', 'COMPANY_ACCOUNT'];

export const pendingMileage = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const rows = await mileageToRelease(companyWhere);
  const companyId = req.actingCompanyId || req.user?.companyId || rows[0]?.companyId || null;
  const toRelease = rows.filter((r) => !r.withTreasury);
  res.json({ success: true, data: { rows, total: toRelease.reduce((s, r) => s + Number(r.net ?? r.amount ?? 0), 0), treasury: await treasuryOn(companyId) } });
});

export const releaseMileage = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const trip = await prisma.trip.findFirst({ where: { ...companyWhere, id: String(req.params.tripId), deletedAt: null }, select: { id: true, number: true, status: true, driverId: true, companyId: true } });
  if (!trip) throw ApiError.notFound('Trip not found');
  if (!trip.driverId) throw ApiError.badRequest('This trip has no driver to pay');
  if (['CANCELLED', 'DRAFT', 'DECLINED'].includes(trip.status)) throw ApiError.badRequest('Mileage is released once the trip is loaded');
  const treasury = await treasuryOn(trip.companyId);
  const result = await payTripMileage(trip.id, { kinds: ['ONGOING_MILEAGE'], payment: req.body || {}, note: String(req.body?.note || '').trim(), actor: req.user, treasury });
  if (!result.paid.length && !result.sentToTreasury.length) throw ApiError.badRequest(result.skipped[0]?.reason || 'Nothing to release');
  await audit(req, 'MILEAGE_RELEASE', 'Trip', trip.id, { paid: result.paid, sentToTreasury: result.sentToTreasury, reference: req.body?.reference || null });
  if (result.paid.length) await onMileageReleased(trip.id, req.user);
  const { legs } = await tripMileageStatus(trip.id);
  res.json({ success: true, data: { ...result, legs } });
});
