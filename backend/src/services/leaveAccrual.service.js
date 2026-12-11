/*
 * Leave accrual: turns each leave type's policy into days earned, counted
 * from the employee's start date (onboarding).
 *
 *   MONTHLY  — days per year ÷ 12 for every full month worked, credited on each
 *              monthly anniversary of the start date. 28 days a year → 2.33 a
 *              month; the rounding is spread so 12 months make exactly 28.
 *   ANNUAL / NONE — the full year's days up front, available from the start
 *              date, with no share for joining mid-year (e.g. sick leave:
 *              126 days in full).
 *
 * Each credit is a SCHEDULED LeaveAccrual row (period "2026-03" or "2026"), so
 * the balance formula in leaveBalance.service stays the single source of
 * truth. Re-running is safe: rows are only rewritten when what is owed changed
 * (new start date, new days per year). A manual entitlement HR set for the
 * year (an OPENING accrual) takes precedence and is left alone.
 */
import prisma from '../config/prisma.js';
import { recomputeBalance } from './leaveBalance.service.js';

const num = (v) => Number(v || 0);
const round2 = (n) => Math.round(n * 100) / 100;
const ymKey = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
const LEFT = ['RESIGNED', 'TERMINATED', 'RETIRED', 'DECEASED', 'DRAFT'];

const utcDay = (v) => { const d = new Date(v); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); };

/** The same day `n` months after `start` (31 Jan + 1 month → 28/29 Feb). */
export function addMonths(start, n) {
  const s = utcDay(start);
  const y = s.getUTCFullYear(); const m = s.getUTCMonth() + n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(s.getUTCDate(), last)));
}

/** Days per year, what a month earns, and how — read from a policy. */
export function ruleOf(policy) {
  if (!policy) return null;
  const perYear = num(policy.entitledDays);
  const frequency = policy.accrualFrequency || 'ANNUAL';
  const monthly = policy.accrualAmount != null ? num(policy.accrualAmount) : perYear / 12;
  return { policyId: policy.id, perYear, frequency, monthly: round2(monthly), monthlyExact: monthly, genderEligibility: policy.genderEligibility || null };
}

/**
 * PURE: the credits an employee has earned in `year` up to `today`.
 * Returns [{ periodLabel, amount, note }].
 */
export function earnedCredits(rule, { startDate, year, today = new Date() }) {
  if (!rule || !startDate || !(rule.perYear > 0 || rule.monthlyExact > 0)) return [];
  const start = utcDay(startDate);
  const now = utcDay(today);
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const yearEnd = new Date(Date.UTC(year, 11, 31));
  const until = now < yearEnd ? now : yearEnd;
  if (start > until) return [];

  if (rule.frequency === 'MONTHLY') {
    const out = [];
    // First anniversary that can fall in this year.
    let k = Math.max(1, (year - start.getUTCFullYear()) * 12 - start.getUTCMonth() - 1);
    for (let guard = 0; guard < 40; guard += 1, k += 1) {
      const at = addMonths(start, k);
      if (at > until) break;
      if (at < yearStart) continue;
      out.push({ at, periodLabel: ymKey(at) });
    }
    // Spread the rounding so twelve months add up to the yearly figure.
    return out.map((c, i) => ({
      periodLabel: c.periodLabel,
      amount: round2(round2(rule.monthlyExact * (i + 1)) - round2(rule.monthlyExact * i)),
      note: `Month ${i + 1} of ${year} worked (from ${start.toISOString().slice(0, 10)})`,
    }));
  }

  // Up front: the whole year in full, from the start date.
  return [{ periodLabel: String(year), amount: round2(rule.perYear), note: `${year} entitlement` }];
}

/* ── Which policy applies ─────────────────────────────────────────────── */

const live = (a, today) => a.isActive !== false && (!a.effectiveFrom || new Date(a.effectiveFrom) <= today) && (!a.effectiveTo || new Date(a.effectiveTo) >= today);

/** The best policy for this employee and leave type: assigned to them, their department, their company, then the default. */
export function pickPolicy(policies, employee, leaveTypeId, today = new Date()) {
  let best = null; let bestScore = -1;
  for (const p of policies) {
    if (p.leaveTypeId !== leaveTypeId || p.isActive === false || p.deletedAt) continue;
    if (p.companyId && p.companyId !== employee.companyId) continue;
    const assignments = (p.assignments || []).filter((a) => live(a, today));
    let score;
    if (!assignments.length) score = 1;
    else {
      score = -1;
      for (const a of assignments) {
        if (a.companyId && a.companyId !== employee.companyId) continue;
        if (a.employeeId) { if (a.employeeId === employee.id) score = Math.max(score, 40 + (a.priority || 0)); continue; }
        if (a.departmentId) { if (a.departmentId === employee.departmentId) score = Math.max(score, 30 + (a.priority || 0)); continue; }
        if (a.jobGradeId || a.employmentTypeId) continue;
        score = Math.max(score, 20 + (a.priority || 0));
      }
      if (score < 0) continue;
    }
    if (p.companyId) score += 0.5;
    if (score > bestScore || (score === bestScore && new Date(p.updatedAt || 0) > new Date(best?.updatedAt || 0))) { best = p; bestScore = score; }
  }
  return best;
}

async function loadSetup(companyId) {
  const [types, policies] = await Promise.all([
    prisma.leaveType.findMany({ where: { isActive: true, deletedAt: null, ...(companyId ? { OR: [{ companyId }, { companyId: null }] } : {}) }, select: { id: true, companyId: true, name: true } }),
    prisma.leavePolicy.findMany({ where: { isActive: true, deletedAt: null, ...(companyId ? { OR: [{ companyId }, { companyId: null }] } : {}) }, include: { assignments: true } }),
  ]);
  return { types, policies };
}

/* ── Applying credits ─────────────────────────────────────────────────── */

const signature = (rows) => rows.map((r) => `${r.periodLabel}:${round2(num(r.amount)).toFixed(2)}`).sort().join('|');

/** When the employee started: employment start, else contract start, else the onboarding start. */
export async function startDateOf(employee) {
  if (employee?.employmentStartDate) return employee.employmentStartDate;
  if (employee?.contractStartDate) return employee.contractStartDate;
  if (!employee?.id) return null;
  const onboarding = await prisma.onboardingWorkflow.findFirst({
    where: { employeeId: employee.id, deletedAt: null, startDate: { not: null } }, orderBy: { startDate: 'asc' }, select: { startDate: true },
  }).catch(() => null);
  return onboarding?.startDate || null;
}

/**
 * Brings one employee's accruals for `year` in line with their policies.
 * Returns { changed, skipped } counts by leave type.
 */
export async function accrueEmployee(employee, { year, today = new Date(), setup } = {}) {
  const out = { changed: 0, unchanged: 0, manual: 0, noStartDate: false };
  if (!employee || LEFT.includes(employee.status)) return out;
  const startDate = await startDateOf(employee);
  if (!startDate) { out.noStartDate = true; return out; }
  const { types, policies } = setup || await loadSetup(employee.companyId);
  const existing = await prisma.leaveAccrual.findMany({ where: { employeeId: employee.id, year }, select: { leaveTypeId: true, source: true, periodLabel: true, amount: true } });
  const haveBalance = new Set((await prisma.leaveBalance.findMany({ where: { employeeId: employee.id, year }, select: { leaveTypeId: true } })).map((b) => b.leaveTypeId));

  for (const type of types) {
    if (type.companyId && type.companyId !== employee.companyId) continue;
    const rule = ruleOf(pickPolicy(policies, employee, type.id, today));
    if (!rule) continue;
    if (rule.genderEligibility && employee.gender && rule.genderEligibility !== employee.gender) continue;
    const mine = existing.filter((a) => a.leaveTypeId === type.id);
    if (mine.some((a) => a.source === 'OPENING')) { out.manual += 1; continue; } // HR set this year by hand
    if (!(rule.perYear > 0)) continue;
    const owed = earnedCredits(rule, { startDate, year, today });
    const scheduled = mine.filter((a) => a.source === 'SCHEDULED');
    // Unchanged credits and a balance row already there: nothing to do. (A type
    // with days always gets a row, so "0 days, earns 2.33 a month" can show.)
    if (signature(owed) === signature(scheduled) && haveBalance.has(type.id)) { out.unchanged += 1; continue; }
    await prisma.$transaction(async (tx) => {
      // One writer at a time per employee, type and year: a page load and the
      // background recalculation can run together, and without this both delete
      // then both insert, doubling the credit (126 → 252). The delete below
      // runs after the lock, so it sees and replaces the other writer's rows.
      if (tx.$executeRaw) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`leave-accrual:${employee.id}:${type.id}:${year}`}))`;
      await tx.leaveAccrual.deleteMany({ where: { employeeId: employee.id, leaveTypeId: type.id, year, source: 'SCHEDULED' } });
      if (owed.length) {
        await tx.leaveAccrual.createMany({ data: owed.map((c) => ({ companyId: employee.companyId, employeeId: employee.id, leaveTypeId: type.id, year, amount: c.amount, source: 'SCHEDULED', periodLabel: c.periodLabel, note: c.note })) });
      }
      await recomputeBalance(tx, { companyId: employee.companyId, employeeId: employee.id, leaveTypeId: type.id, year });
    });
    out.changed += 1;
  }
  return out;
}

/** Every current employee (of one company, or all). */
export async function runAccruals({ companyId = null, year = new Date().getUTCFullYear(), today = new Date() } = {}) {
  const employees = await prisma.employee.findMany({
    where: { deletedAt: null, status: { notIn: LEFT }, ...(companyId ? { companyId } : {}) },
    select: { id: true, companyId: true, departmentId: true, gender: true, status: true, employmentStartDate: true, contractStartDate: true },
  });
  const setups = new Map();
  const summary = { employees: employees.length, updated: 0, noStartDate: 0, manual: 0, failed: 0 };
  for (const e of employees) {
    const key = e.companyId || '';
    if (!setups.has(key)) setups.set(key, await loadSetup(e.companyId));
    try {
      const r = await accrueEmployee(e, { year, today, setup: setups.get(key) });
      if (r.noStartDate) summary.noStartDate += 1;
      if (r.changed) summary.updated += 1;
      summary.manual += r.manual;
    } catch {
      summary.failed += 1;
    }
  }
  return summary;
}

/* ── The rule shown for each leave type ───────────────────────────────── */

/** The default (unassigned) policy of each leave type, as a rule. */
export async function defaultRules(scopeWhere = {}) {
  const policies = await prisma.leavePolicy.findMany({
    where: { AND: [scopeWhere, { isActive: true, deletedAt: null }] },
    include: { assignments: { select: { id: true } } },
    orderBy: { updatedAt: 'desc' },
  });
  const out = {};
  for (const p of policies) {
    if (p.assignments.length || out[p.leaveTypeId]) continue;
    out[p.leaveTypeId] = ruleOf(p);
  }
  return out;
}

export default { addMonths, ruleOf, earnedCredits, pickPolicy, accrueEmployee, runAccruals, defaultRules };
