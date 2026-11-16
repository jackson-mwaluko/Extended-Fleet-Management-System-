/*
 * Shaping the Super Admin overview.
 *
 * The Super Admin's dashboard is about the platform, not one company: how much
 * fleet it carries, how many journeys are live, who is using it and what they
 * are doing. The arithmetic for that is kept here, pure, so it can be tested
 * without a database; the controller only fetches.
 *
 * Journey measurement still comes from tripStages.service.js through the
 * journey board, so "delayed" here means exactly what it means on the fleet
 * dashboard and the TAT report.
 */

const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);

/**
 * Where the trucks are. A truck's stored status is not kept up to date by
 * trips, so "on a trip" is counted from open trips, and maintenance only
 * counts trucks that are not also out on one — the three slices add up to the
 * fleet, with nothing counted twice.
 */
export function fleetStatusMix({ total = 0, onTripVehicleIds = [], maintenanceVehicleIds = [] } = {}) {
  const onTrip = new Set(onTripVehicleIds.filter(Boolean));
  const maintenance = maintenanceVehicleIds.filter((id) => id && !onTrip.has(id)).length;
  const inTransit = Math.min(total, onTrip.size);
  const available = Math.max(0, total - inTransit - maintenance);
  return {
    total,
    parts: [
      { key: 'IN_TRANSIT', name: 'On a trip', value: inTransit, percent: pct(inTransit, total) },
      { key: 'AVAILABLE', name: 'Available', value: available, percent: pct(available, total) },
      { key: 'MAINTENANCE', name: 'Maintenance', value: maintenance, percent: pct(maintenance, total) },
    ],
  };
}

/**
 * Open journeys by how they are doing, beside the ones that finished this
 * month. "At risk" is a leg past its warning line but still inside its
 * allowance — the journeys someone can still save.
 */
export function journeyBreakdown(journeys = [], completedThisMonth = 0) {
  const delayed = journeys.filter((j) => j.late).length;
  const atRisk = journeys.filter((j) => !j.late && j.currentStatus === 'APPROACHING').length;
  const onSchedule = journeys.length - delayed - atRisk;
  const total = journeys.length + completedThisMonth;
  return {
    open: journeys.length,
    parts: [
      { key: 'ON_SCHEDULE', name: 'On schedule', value: onSchedule, percent: pct(onSchedule, total) },
      { key: 'AT_RISK', name: 'At risk', value: atRisk, percent: pct(atRisk, total) },
      { key: 'DELAYED', name: 'Delayed', value: delayed, percent: pct(delayed, total) },
      { key: 'COMPLETED', name: 'Completed', value: completedThisMonth, percent: pct(completedThisMonth, total) },
    ],
  };
}

/*
 * Which part of the platform an audit entry belongs to. The log records an
 * entity name, not a module, so this is the one place that says which is
 * which; anything unrecognised is left out rather than guessed at.
 */
const MODULE_OF = [
  ['Fleet Management', /^(vehicle|trailer|driver|fleet|truck|route|handover|coordinator)/i],
  ['Transport Operations', /^(trip|cargo|shipment|journey|fuel|dispatch|dailyupdate|offloading|loading)/i],
  ['Maintenance', /^(workshop|maintenance|job|repair|tyre|part|inspection)/i],
  ['SHEQ', /^(sheq|incident|safety|emergency|capa|hazard|roadpatrol|checklist)/i],
  ['Compliance', /^(compliance|document|licen[cs]e|permit|insurance|closeout)/i],
  ['Administration', /^(user|role|company|permission|setting|auth|login|employee|branch)/i],
];

export function moduleOfEntity(entity) {
  const name = String(entity || '').replace(/[\s_-]/g, '');
  for (const [module, pattern] of MODULE_OF) if (pattern.test(name)) return module;
  return null;
}

/**
 * Activity per module over the window, each as a share of the busiest one.
 * It is a measure of use — how much work was recorded — not of health.
 */
export function moduleUsage(entityCounts = []) {
  const totals = new Map();
  for (const { entity, count } of entityCounts) {
    const module = moduleOfEntity(entity);
    if (!module) continue;
    totals.set(module, (totals.get(module) || 0) + Number(count || 0));
  }
  const max = Math.max(0, ...totals.values());
  return [...totals.entries()]
    .map(([module, actions]) => ({ module, actions, percent: pct(actions, max) }))
    .sort((a, b) => b.actions - a.actions);
}

/** "3d 4h", "5h 12m", "9m" — how long the server has been up since its last restart. */
export function describeUptime(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const d = Math.floor(s / 86400); const h = Math.floor((s % 86400) / 3600); const m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}

/**
 * Recorded actions and sign-ins per day, oldest first, with every day present
 * — a quiet day is a zero on the chart, not a gap that makes the line lie.
 */
export function dailyActivity(rows = [], now = new Date(), days = 14) {
  const DAY = 24 * 60 * 60 * 1000;
  const key = (date) => new Date(date).toISOString().slice(0, 10);
  const buckets = new Map();
  for (let i = days - 1; i >= 0; i--) {
    const date = new Date(now.getTime() - i * DAY);
    buckets.set(key(date), {
      date: key(date),
      day: date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
      actions: 0,
      signIns: 0,
    });
  }
  for (const row of rows) {
    const bucket = buckets.get(key(row.createdAt));
    if (!bucket) continue;
    if (String(row.action || '').toUpperCase() === 'LOGIN') bucket.signIns++;
    else bucket.actions++;
  }
  return [...buckets.values()];
}

/** One row per company: what it carries and how busy it is, biggest fleet first. */
export function tenantRows(companies = [], counts = {}) {
  const of = (list, id) => Number((list || []).find((row) => row.companyId === id)?._count?._all || 0);
  return companies
    .map((company) => ({
      id: company.id,
      name: company.shortName || company.name,
      trucks: of(counts.vehicles, company.id),
      trailers: of(counts.trailers, company.id),
      drivers: of(counts.drivers, company.id),
      users: of(counts.users, company.id),
      openJourneys: of(counts.trips, company.id),
    }))
    .sort((a, b) => b.trucks - a.trucks || a.name.localeCompare(b.name));
}

export default { fleetStatusMix, journeyBreakdown, moduleOfEntity, moduleUsage, describeUptime, dailyActivity, tenantRows };
