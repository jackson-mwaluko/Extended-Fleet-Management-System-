// Preventive-maintenance due detection (spec §13). Pure → unit-tested.
// A plan can be km-based, time-based, or both; the worst of the two wins.

const DAY = 864e5;

// Returns { status, dueInKm, dueInDays, nextDueKm, nextDueDate, reasons[] }.
// status: OVERDUE > DUE > DUE_SOON > OK (worst dimension wins).
export function dueStatus(plan, { odometer = null, now = new Date() } = {}) {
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

  const rank = { OVERDUE: 3, DUE: 2, DUE_SOON: 1, OK: 0, null: -1 };
  const worst = [kmStatus, timeStatus].reduce((a, b) => (rank[b] > rank[a] ? b : a), 'OK');
  return { status: worst, dueInKm, dueInDays, nextDueKm, nextDueDate, reasons };
}

export function isDue(status) {
  return status === 'DUE' || status === 'OVERDUE';
}

// Roll a plan forward after a service is completed.
export function rollForward(plan, { odometer = null, date = new Date() } = {}) {
  return { lastServiceKm: odometer != null ? Number(odometer) : plan.lastServiceKm, lastServiceDate: date };
}

export default { dueStatus, isDue, rollForward };
