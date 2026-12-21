import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { ensureFleetCargoSettings } from './cargoSettings.service.js';
import { basisOf, billableQuantity, computeRevenue } from './cargoMoney.js';

function isEffective(rate, at) {
  const t = new Date(at);
  if (new Date(rate.effectiveFrom) > t) return false;
  if (rate.effectiveTo && new Date(rate.effectiveTo) < t) return false;
  return rate.isActive;
}

/**
 * Resolve the single applicable CargoRate for allocation date.
 * Deterministic: highest priority, then latest effectiveFrom, then id.
 */
export async function resolveCargoRate({
  companyId,
  clientId,
  cargoTypeId,
  loadingLocationId,
  destinationLocationId,
  containerSize,
  allocationDate = new Date(),
}) {
  const candidates = await prisma.cargoRate.findMany({
    where: {
      companyId,
      clientId,
      cargoTypeId,
      loadingLocationId,
      destinationLocationId,
      containerSize,
      isActive: true,
      status: 'APPROVED', // a rate waiting for approval (or rejected) never prices a trip
    },
    orderBy: [{ priority: 'desc' }, { effectiveFrom: 'desc' }, { id: 'asc' }],
  });

  const matches = candidates.filter((r) => isEffective(r, allocationDate));
  if (!matches.length) {
    const err = ApiError.badRequest('No approved cargo rate matches this client, cargo, route and container size on the allocation date');
    err.noRate = true;
    throw err;
  }
  if (matches.length > 1 && matches[0].priority === matches[1].priority && matches[0].effectiveFrom.getTime() === matches[1].effectiveFrom.getTime()) {
    throw ApiError.badRequest('Ambiguous cargo rate configuration — multiple rates match with the same priority and effective date');
  }
  return matches[0];
}

export async function resolveRateForTrip(trip, { overrideRate, overrideReason, actor, canOverride = false } = {}) {
  if (overrideRate != null) {
    if (!canOverride) throw ApiError.forbidden('Only authorized managers may override the cargo rate');
    if (!String(overrideReason || '').trim()) throw ApiError.badRequest('Rate override requires a reason');
    return {
      rate: overrideRate,
      rateBasis: trip.rateBasis,
      currency: trip.currency,
      cargoRateId: null,
      minimum: null,
      rateOverrideReason: overrideReason.trim(),
      overridden: true,
    };
  }

  if (!trip.clientId || !trip.cargoTypeId || !trip.loadingLocationId || !trip.destinationLocationId || !trip.containerSize) {
    throw ApiError.badRequest('Client, cargo, loading point, destination and container size are required to resolve rate');
  }

  const settings = await ensureFleetCargoSettings(trip.companyId);
  // No rate set yet is not a reason to stop: the shipment goes ahead without a
  // rate, and revenue is worked out once a rate is added.
  const matched = await resolveCargoRate({
    companyId: trip.companyId,
    clientId: trip.clientId,
    cargoTypeId: trip.cargoTypeId,
    loadingLocationId: trip.loadingLocationId,
    destinationLocationId: trip.destinationLocationId,
    containerSize: trip.containerSize,
    allocationDate: trip.allocationDate || new Date(),
  }).catch((err) => { if (err?.noRate) return null; throw err; });

  if (!matched) {
    return {
      rate: null,
      rateBasis: trip.rateBasis,
      currency: trip.currency || settings.defaultCurrency || 'USD',
      cargoRateId: null,
      minimum: null,
      rateOverrideReason: null,
      overridden: false,
    };
  }

  return {
    rate: matched.rate,
    rateBasis: matched.rateBasis,
    currency: matched.currency || settings.defaultCurrency || 'USD',
    cargoRateId: matched.id,
    minimum: matched.minimumCharge ?? null,
    rateOverrideReason: null,
    overridden: false,
  };
}

/**
 * Revenue for a trip at a given tonnage, for offload/loading paths outside the
 * cargo desk (driver/TC daily updates, trip offloading). Uses the trip's rate
 * snapshot; when the trip has none, tries the rate card and returns the
 * snapshot fields to store. Returns null when no rate or quantity applies.
 */
export async function revenueForTrip(trip, tonnes) {
  let snap = trip.rate != null ? { rate: trip.rate, rateBasis: trip.rateBasis, minimum: trip.rateMinimum ?? null } : null;
  let tripPatch = {};
  if (!snap) {
    try {
      const r = await resolveRateForTrip(trip);
      if (r.rate == null) return null;
      snap = r;
      // Trip.currency defaults to TZS, so it only reflects a real choice once a
      // rate exists; an unpriced trip takes the rate card's currency.
      tripPatch = { cargoRateId: r.cargoRateId, rate: r.rate, rateBasis: r.rateBasis, rateMinimum: r.minimum ?? null, currency: r.currency || trip.currency };
    } catch {
      return null;
    }
  }
  const basis = basisOf(snap.rateBasis, trip.containerSize);
  // A flat rate on loose cargo is one amount for the truck, not per tonne.
  const quantity = billableQuantity({ rateBasis: basis, containerSize: trip.containerSize, tonnes, billableQuantity: trip.billableQuantity, distanceKm: trip.standardDistanceKm });
  if (quantity == null || !(Number(quantity) > 0)) return null;
  try {
    return { revenue: computeRevenue({ rate: snap.rate, quantity, rateBasis: basis, containerSize: trip.containerSize, minimum: snap.minimum }), tripPatch };
  } catch {
    return null;
  }
}
