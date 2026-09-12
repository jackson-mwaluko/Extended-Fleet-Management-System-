// Predictive-maintenance heuristic. Pure function so it is fully testable and
// deterministic; inputs come from the vehicle, its service schedule, and open
// issues. Produces km/day remaining until the next service and a risk level.

const SEVERITY_WEIGHT = { LOW: 1, MEDIUM: 3, HIGH: 6, CRITICAL: 12 };
const DAY = 24 * 60 * 60 * 1000;

export function maintenanceRisk({ vehicle, schedule, openIssues = [], now = new Date() }) {
  const odo = Number(vehicle?.currentOdometer ?? 0);
  let kmRemaining = null; let daysRemaining = null;

  if (schedule?.intervalKm && schedule?.lastServiceKm != null) {
    const nextDueKm = Number(schedule.lastServiceKm) + Number(schedule.intervalKm);
    kmRemaining = Math.round(nextDueKm - odo);
  }
  if (schedule?.intervalDays && schedule?.lastServiceDate) {
    const nextDueDate = new Date(new Date(schedule.lastServiceDate).getTime() + schedule.intervalDays * DAY);
    daysRemaining = Math.floor((nextDueDate.getTime() - now.getTime()) / DAY);
  }

  // Issue pressure from open (unresolved) issues, weighted by severity.
  const issuePressure = openIssues.reduce((s, i) => s + (SEVERITY_WEIGHT[i.severity] || 1), 0);
  const hasCritical = openIssues.some((i) => i.severity === 'CRITICAL');

  // Score 0–100: closer to / past service due and heavier issue pressure = higher.
  let score = Math.min(60, issuePressure * 5);
  if (kmRemaining != null) { if (kmRemaining <= 0) score += 30; else if (kmRemaining <= 1000) score += 20; else if (kmRemaining <= 3000) score += 10; }
  if (daysRemaining != null) { if (daysRemaining <= 0) score += 20; else if (daysRemaining <= 7) score += 12; else if (daysRemaining <= 30) score += 6; }
  if (hasCritical) score = Math.max(score, 85);
  score = Math.min(100, score);

  const level = score >= 75 ? 'HIGH' : score >= 40 ? 'MEDIUM' : 'LOW';
  const dueNow = (kmRemaining != null && kmRemaining <= 0) || (daysRemaining != null && daysRemaining <= 0) || hasCritical;

  return { score, level, dueNow, kmRemaining, daysRemaining, openIssues: openIssues.length, hasCritical };
}

export default { maintenanceRisk };
