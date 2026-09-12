// Pure SHEQ KPI helpers (spec §36). Rate metrics need a reliable exposure-hours
// denominator — per the spec, they return null (→ "n/a") when hours are missing
// or zero, so the dashboard never shows a fabricated safety rate.

export function closureRate(closed, total) {
  if (!total || total <= 0) return null;
  return Math.round((closed / total) * 100);
}

export function averageDays(totalDays, count) {
  if (!count || count <= 0) return null;
  return Math.round((totalDays / count) * 10) / 10;
}

// Total Recordable Incident Rate = recordable × 200,000 / hours.
export function trir(recordable, hours) {
  if (!hours || hours <= 0) return null;
  return Math.round((recordable * 200000 / hours) * 100) / 100;
}

// Lost Time Injury Frequency Rate = lost-time injuries × 1,000,000 / hours.
export function ltifr(lostTime, hours) {
  if (!hours || hours <= 0) return null;
  return Math.round((lostTime * 1000000 / hours) * 100) / 100;
}

// Severity Rate = lost days × 200,000 / hours.
export function severityRate(lostDays, hours) {
  if (!hours || hours <= 0) return null;
  return Math.round((lostDays * 200000 / hours) * 100) / 100;
}

export default { closureRate, averageDays, trir, ltifr, severityRate };
