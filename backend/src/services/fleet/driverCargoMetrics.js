import { computeVariance } from './cargoMoney.js';

// TAT starts at the first Loading click; older trips can only use Loaded time.
export function driverCargoMetrics(trip, loading, offloading, loadingStartedAt = null, now = new Date()) {
  const loadedTonnes = loading?.actualTonnage ?? trip.loadedTonnes ?? null;
  const offloadedTonnes = offloading?.offloadedTonnes ?? trip.offloadedTonnes ?? null;
  const startAt = loadingStartedAt || loading?.loadedAt || null;
  const endAt = offloading?.offloadedDate || offloading?.offloadEnd || null;
  const elapsed = startAt ? new Date(endAt || now) - new Date(startAt) : NaN;
  return {
    loadedTonnes: loadedTonnes == null ? null : Number(loadedTonnes),
    offloadedTonnes: offloadedTonnes == null ? null : Number(offloadedTonnes),
    ...(loadedTonnes != null && offloadedTonnes != null
      ? computeVariance({ loadedTonnage: loadedTonnes, deliveredTonnage: offloadedTonnes })
      : { varianceTonnage: null, variancePercent: null }),
    tatStartAt: startAt,
    tatEndAt: endAt,
    tatStartSource: loadingStartedAt ? 'LOADING' : startAt ? 'LOADED' : null,
    tatHours: Number.isFinite(elapsed) && elapsed >= 0 ? Math.round(elapsed / 36000) / 100 : null,
    tatRunning: Boolean(startAt && !endAt),
  };
}
