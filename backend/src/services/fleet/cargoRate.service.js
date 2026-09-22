import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { ensureFleetCargoSettings } from './cargoSettings.service.js';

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
    },
    orderBy: [{ priority: 'desc' }, { effectiveFrom: 'desc' }, { id: 'asc' }],
  });

  const matches = candidates.filter((r) => isEffective(r, allocationDate));
  if (!matches.length) {
    throw ApiError.badRequest('No active cargo rate matches this client, cargo, route and container size on the allocation date');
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
      rateOverrideReason: overrideReason.trim(),
      overridden: true,
    };
  }

  if (!trip.clientId || !trip.cargoTypeId || !trip.loadingLocationId || !trip.destinationLocationId || !trip.containerSize) {
    throw ApiError.badRequest('Client, cargo, loading point, destination and container size are required to resolve rate');
  }

  const settings = await ensureFleetCargoSettings(trip.companyId);
  const matched = await resolveCargoRate({
    companyId: trip.companyId,
    clientId: trip.clientId,
    cargoTypeId: trip.cargoTypeId,
    loadingLocationId: trip.loadingLocationId,
    destinationLocationId: trip.destinationLocationId,
    containerSize: trip.containerSize,
    allocationDate: trip.allocationDate || new Date(),
  });

  return {
    rate: matched.rate,
    rateBasis: matched.rateBasis,
    currency: matched.currency || settings.defaultCurrency || 'USD',
    cargoRateId: matched.id,
    rateOverrideReason: null,
    overridden: false,
  };
}
