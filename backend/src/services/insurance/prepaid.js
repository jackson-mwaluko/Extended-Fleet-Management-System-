/*
 * Prepaid insurance, spread over the cover (pure).
 *
 * A premium (or an endorsement's change to it) is spread over the days of the
 * cover, month by month: each month gets its share of the days. The month's
 * share is recognised on its last day (or the cover's last day).
 *
 * Nothing is backdated: months that ended before the premium was booked (the
 * policy went live after its start) are recognised together on the day it was
 * booked. When a policy is cancelled, whatever is left is recognised on the
 * day it was cancelled.
 */
const DAY = 864e5;
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const utcDay = (d) => { const x = new Date(d); return Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate()); };
const monthKey = (t) => new Date(t).toISOString().slice(0, 7);

/**
 * Each month's share of `amount` over [from, to) (to exclusive, whole days).
 * Returns [{ month: 'YYYY-MM', date, amount }]; the shares add up to `amount`.
 */
export function spread(amount, from, to) {
  const total = round2(amount);
  const start = utcDay(from);
  const end = Math.max(utcDay(to), start + DAY);
  const days = (end - start) / DAY;
  const out = [];
  let cursor = start;
  let given = 0;
  while (cursor < end) {
    const d = new Date(cursor);
    const nextMonth = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    const segEnd = Math.min(end, nextMonth);
    const last = segEnd >= end;
    const share = last ? round2(total - given) : round2((total * ((segEnd - cursor) / DAY)) / days);
    given = round2(given + share);
    // Recognised on the segment's last day (its start, so a report to that day includes it).
    out.push({ month: monthKey(cursor), date: new Date(segEnd - DAY), amount: share });
    cursor = segEnd;
  }
  return out;
}

/**
 * What to post for one premium layer, up to `until`.
 *   amount     premium or endorsement change (may be negative)
 *   from, to   its cover (to exclusive)
 *   postedAt   when it was booked (nothing is recognised before)
 *   stopAt     cancellation: the rest is recognised then
 * Returns [{ key, date, amount }], key 'YYYY-MM', 'CATCHUP' or 'CANCEL'.
 */
export function recognitionEntries({ amount, from, to, postedAt, stopAt = null, until = new Date() }) {
  if (!Number(amount) || !postedAt) return [];
  const months = spread(amount, from, to);
  const posted = new Date(postedAt).getTime();
  const stop = stopAt ? Math.max(new Date(stopAt).getTime(), posted) : null;
  const out = [];
  let catchup = 0;
  let cancel = 0;
  for (const m of months) {
    const t = m.date.getTime();
    if (stop != null && t > stop) cancel = round2(cancel + m.amount);
    else if (t < posted) catchup = round2(catchup + m.amount);
    else out.push({ key: m.month, date: m.date, amount: m.amount });
  }
  if (catchup) out.unshift({ key: 'CATCHUP', date: new Date(posted), amount: catchup });
  if (cancel) out.push({ key: 'CANCEL', date: new Date(stop), amount: cancel });
  const cap = new Date(until).getTime();
  return out.filter((e) => e.date.getTime() <= cap);
}

/** The premium layers of a policy: its premium, then each endorsement's change. */
export function policyLayers(policy) {
  if (!policy?.activatedAt) return [];
  const start = new Date(policy.startDate);
  const layers = [{
    id: policy.id, kind: 'POLICY', amount: Number(policy.premium), from: start, to: policy.endDate, postedAt: policy.activatedAt,
  }];
  for (const e of policy.endorsements || []) {
    if (!Number(e.premiumChange)) continue;
    const eff = new Date(e.effectiveDate);
    layers.push({
      id: `E${e.id}`, kind: 'ENDORSEMENT', endorsementId: e.id, amount: Number(e.premiumChange),
      from: eff > start ? eff : start, to: policy.endDate,
      postedAt: new Date(Math.max(new Date(e.recordedAt).getTime(), new Date(policy.activatedAt).getTime())),
    });
  }
  return layers;
}

/** Totals for the policy page: booked, recognised so far, still prepaid, and the months ahead. */
export function prepaidSummary(policy, now = new Date()) {
  const stopAt = policy.status === 'CANCELLED' ? policy.cancelledAt : null;
  let total = 0;
  let recognised = 0;
  const byMonth = new Map();
  for (const l of policyLayers(policy)) {
    total = round2(total + l.amount);
    const all = recognitionEntries({ ...l, stopAt, until: new Date(8.64e15) });
    for (const e of all) {
      const done = e.date.getTime() <= new Date(now).getTime();
      if (done) recognised = round2(recognised + e.amount);
      const k = e.key === 'CATCHUP' || e.key === 'CANCEL' ? monthKey(e.date) : e.key;
      const row = byMonth.get(k) || { month: k, amount: 0, recognised: true };
      row.amount = round2(row.amount + e.amount);
      row.recognised = row.recognised && done;
      byMonth.set(k, row);
    }
  }
  return { total, recognised, remaining: round2(total - recognised), months: [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month)) };
}
