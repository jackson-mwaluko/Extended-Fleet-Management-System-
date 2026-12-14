/*
 * Finance → driver mileage before departure.
 *
 * GET  /finance/mileage/pending            loaded trips whose outbound mileage waits for Finance
 * POST /finance/mileage/:tripId/release    { paymentMethod?, paidOn?, note? } pay it; the truck may leave
 */
import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { audit, financeScope } from '../../services/finance/guards.js';
import { payTripMileage, tripMileageStatus } from '../../services/finance/tripMileage.service.js';
import { mileageToRelease, onMileageReleased } from '../../services/fleet/tripStart.service.js';

export const PAYMENT_METHODS = ['CASH', 'CARD', 'MOBILE_MONEY', 'BANK', 'VOUCHER', 'COMPANY_ACCOUNT'];

export const pendingMileage = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const rows = await mileageToRelease(companyWhere);
  res.json({ success: true, data: { rows, total: rows.reduce((s, r) => s + Number(r.amount || 0), 0) } });
});

export const releaseMileage = asyncHandler(async (req, res) => {
  const companyWhere = await financeScope(req);
  const trip = await prisma.trip.findFirst({ where: { ...companyWhere, id: String(req.params.tripId), deletedAt: null }, select: { id: true, number: true, status: true, driverId: true } });
  if (!trip) throw ApiError.notFound('Trip not found');
  if (!trip.driverId) throw ApiError.badRequest('This trip has no driver to pay');
  if (['CANCELLED', 'DRAFT', 'DECLINED'].includes(trip.status)) throw ApiError.badRequest('Mileage is released once the trip is loaded');
  const paymentMethod = String(req.body?.paymentMethod || 'CASH').toUpperCase();
  if (!PAYMENT_METHODS.includes(paymentMethod)) throw ApiError.badRequest(`Payment method must be one of ${PAYMENT_METHODS.join(', ')}`);
  const paidOn = req.body?.paidOn ? new Date(req.body.paidOn) : new Date();
  if (Number.isNaN(paidOn.getTime()) || paidOn.getTime() > Date.now() + 864e5) throw ApiError.badRequest('Enter the date the driver was paid (not in the future)');
  const result = await payTripMileage(trip.id, { kinds: ['ONGOING_MILEAGE'], paymentMethod, paidOn, note: String(req.body?.note || '').trim(), actor: req.user });
  if (!result.paid.length) throw ApiError.badRequest(result.skipped[0]?.reason || 'Nothing to release');
  await audit(req, 'MILEAGE_RELEASE', 'Trip', trip.id, { paid: result.paid, paymentMethod });
  await onMileageReleased(trip.id, req.user);
  const { legs } = await tripMileageStatus(trip.id);
  res.json({ success: true, data: { ...result, legs } });
});
