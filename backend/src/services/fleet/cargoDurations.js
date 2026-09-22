function startOfDay(d) {
  const x = new Date(d);
  return new Date(x.getFullYear(), x.getMonth(), x.getDate());
}

/** Whole calendar days between two dates (end − start). */
export function dayDiff(from, to) {
  if (!from || !to) return null;
  const a = startOfDay(from);
  const b = startOfDay(to);
  const ms = b.getTime() - a.getTime();
  if (Number.isNaN(ms)) return null;
  return Math.round(ms / 86400000);
}

/**
 * Operational durations derived from stored timestamps — never manually entered.
 */
export function computeCargoDurations(trip, loadingRec, offloadRec) {
  const allocationDate = trip?.allocationDate || null;
  const loadingDate = loadingRec?.loadedAt || null;
  const transitStartDate = trip?.inTransitAt || null;
  const offloadedDate = offloadRec?.offloadedDate || null;

  return {
    allocationDate,
    loadingDate,
    transitStartDate,
    offloadedDate,
    waitingForLoadingDays: dayDiff(allocationDate, loadingDate),
    loadingToOffloadingDays: dayDiff(loadingDate, offloadedDate),
    transitDays: dayDiff(transitStartDate || loadingDate, offloadedDate),
  };
}
