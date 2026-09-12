// Pure helpers for the Workshop registers. Unit-tested.

// Legal-minimum tread depth (mm) for heavy vehicles — below this a tyre is unsafe.
export const MIN_TREAD_MM = 1.6;

export function tyreNeedsReplacement(treadDepthMm) {
  if (treadDepthMm == null) return false;
  return Number(treadDepthMm) <= MIN_TREAD_MM;
}

// A tyre can only be fitted to a vehicle if it is NEW, SPARE or RETREAD.
export function canFitTyre(status) {
  return ['NEW', 'SPARE', 'RETREAD'].includes(String(status || '').toUpperCase());
}

// Tool check-out is only allowed from AVAILABLE; check-in returns to AVAILABLE.
export function canCheckOutTool(status) {
  return String(status || '').toUpperCase() === 'AVAILABLE';
}

// A removed part is "resolved" once it has a real disposition (not awaiting).
export function isPartResolved(disposition) {
  return !!disposition && disposition !== 'AWAITING_DECISION';
}

// Tyre cost per km (§30): cost ÷ km run since fitting. null when unknowable.
export function tyreCostPerKm(cost, kmUsed) {
  if (cost == null || kmUsed == null || Number(kmUsed) <= 0) return null;
  return Math.round((Number(cost) / Number(kmUsed)) * 10000) / 10000;
}

export default { MIN_TREAD_MM, tyreNeedsReplacement, canFitTyre, canCheckOutTool, isPartResolved };
