// Preventive-maintenance due detection (spec §13). Pure → unit-tested.
// A plan can be km-based, time-based, engine-hours-based, or any mix; the worst dimension wins.

const DAY = 864e5;

// Returns { status, dueInKm, dueInDays, dueInHours, nextDueKm, nextDueDate, nextDueHours, reasons[] }.
// status: OVERDUE > DUE > DUE_SOON > OK (worst dimension wins).
export function dueStatus(plan, { odometer = null, engineHours = null, now = new Date() } = {}) {
  const reasons = [];
  let kmStatus = null, dueInKm = null, nextDueKm = null;
  let timeStatus = null, dueInDays = null, nextDueDate = null;

  // Mileage dimension.
  if (plan.intervalKm && odometer != null && plan.lastServiceKm != null) {
    nextDueKm = Number(plan.lastServiceKm) + plan.intervalKm;
    dueInKm = Math.round(nextDueKm - Number(odometer));
    const lead = plan.leadKm ?? Math.round(plan.intervalKm * 0.1);
    if (dueInKm <= 0) { kmStatus = 'OVERDUE'; reasons.push(`Overdue by ${Math.abs(dueInKm)} km`); }
    else if (dueInKm <= lead) { kmStatus = 'DUE_SOON'; reasons.push(`Due in ${dueInKm} km`); }
    else kmStatus = 'OK';
  } else if (plan.intervalKm && odometer != null && plan.lastServiceKm == null) {
    // Never serviced: treat as due once we have any interval.
    kmStatus = 'DUE'; reasons.push('No recorded service yet');
  }

  // Time dimension.
  if (plan.intervalDays && plan.lastServiceDate) {
    const due = new Date(new Date(plan.lastServiceDate).getTime() + plan.intervalDays * DAY);
    nextDueDate = due.toISOString();
    dueInDays = Math.floor((due.getTime() - now.getTime()) / DAY);
    const lead = plan.leadDays ?? Math.max(3, Math.round(plan.intervalDays * 0.1));
    if (dueInDays <= 0) { timeStatus = 'OVERDUE'; reasons.push(`Overdue by ${Math.abs(dueInDays)} day(s)`); }
    else if (dueInDays <= lead) { timeStatus = 'DUE_SOON'; reasons.push(`Due in ${dueInDays} day(s)`); }
    else timeStatus = 'OK';
  } else if (plan.intervalDays && !plan.lastServiceDate) {
    timeStatus = 'DUE'; reasons.push('No recorded service date yet');
  }

  // Engine-hours dimension (hour meter).
  let hoursStatus = null, dueInHours = null, nextDueHours = null;
  if (plan.intervalHours && engineHours != null && plan.lastServiceHours != null) {
    nextDueHours = Number(plan.lastServiceHours) + plan.intervalHours;
    dueInHours = Math.round(nextDueHours - Number(engineHours));
    const lead = plan.leadHours ?? Math.round(plan.intervalHours * 0.1);
    if (dueInHours <= 0) { hoursStatus = 'OVERDUE'; reasons.push(`Overdue by ${Math.abs(dueInHours)} engine hours`); }
    else if (dueInHours <= lead) { hoursStatus = 'DUE_SOON'; reasons.push(`Due in ${dueInHours} engine hours`); }
    else hoursStatus = 'OK';
  } else if (plan.intervalHours && engineHours != null && plan.lastServiceHours == null) {
    hoursStatus = 'DUE'; reasons.push('No recorded service hours yet');
  }

  const rank = { OVERDUE: 3, DUE: 2, DUE_SOON: 1, OK: 0, null: -1 };
  const worst = [kmStatus, timeStatus, hoursStatus].reduce((a, b) => (rank[b] > rank[a] ? b : a), 'OK');
  return { status: worst, dueInKm, dueInDays, dueInHours, nextDueKm, nextDueDate, nextDueHours, reasons };
}

export function isDue(status) {
  return status === 'DUE' || status === 'OVERDUE';
}

// Roll a plan forward after a service is completed.
export function rollForward(plan, { odometer = null, engineHours = null, date = new Date() } = {}) {
  return {
    lastServiceKm: odometer != null ? Number(odometer) : plan.lastServiceKm, lastServiceDate: date,
    ...(plan.intervalHours || engineHours != null ? { lastServiceHours: engineHours != null ? Number(engineHours) : plan.lastServiceHours ?? null } : {}),
  };
}

export default { dueStatus, isDue, rollForward };
