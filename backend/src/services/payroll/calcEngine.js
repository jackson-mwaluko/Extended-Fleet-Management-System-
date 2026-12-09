import Decimal from 'decimal.js';

Decimal.set({ precision: 30, rounding: Decimal.ROUND_HALF_UP });

export const D = (v) => new Decimal(v == null || v === '' ? 0 : v);
export const round2 = (d) => new Decimal(d).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const round0 = (d) => new Decimal(d).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
const pct = (base, rate) => D(base).times(D(rate)).div(100);
const sum = (list) => list.reduce((s, x) => s.plus(x.amount), D(0));

/** The rounding a company chose for payroll money: 2 decimals or whole shillings. */
export const rounder = (mode) => (mode === 'ROUND_0' ? round0 : round2);

// ── PAYE: progressive bands ──────────────────────────────────────────────────
// bands: [{ lowerBound, upperBound|null, rate(%), baseTax }] ascending by lowerBound.
// Income on a lower bound is taxed in the band below it (520,000 pays 20,000).
export function computePaye(taxableIncome, bands) {
  const income = D(taxableIncome);
  if (income.lte(0) || !bands?.length) return round2(0);
  const sorted = [...bands].sort((a, b) => D(a.lowerBound).minus(D(b.lowerBound)).toNumber());
  let band = sorted[0];
  for (const b of sorted) if (income.gte(D(b.lowerBound))) band = b;
  const over = income.minus(D(band.lowerBound));
  const tax = D(band.baseTax).plus(pct(over, band.rate));
  return round2(Decimal.max(tax, 0));
}

/** Flat-rate PAYE (non-resident employee, secondary employment). */
export function computeFlatPaye(base, rate) {
  return round2(Decimal.max(pct(Decimal.max(D(base), 0), rate), 0));
}

// ── NSSF employee/employer ───────────────────────────────────────────────────
// arrangement overrides rates when provided: '10_10' | '5_15' | 'EMPLOYER_FUNDED'.
export function computeNssf({ base, employeeRate, employerRate, arrangement, maxAmount }) {
  let er = D(employeeRate);
  let pr = D(employerRate);
  if (arrangement === '10_10') { er = D(10); pr = D(10); }
  else if (arrangement === '5_15') { er = D(5); pr = D(15); }
  else if (arrangement === 'EMPLOYER_FUNDED') { pr = D(employeeRate).plus(D(employerRate)); er = D(0); }
  let employee = pct(base, er);
  let employer = pct(base, pr);
  if (maxAmount != null) {
    const cap = D(maxAmount);
    if (employee.gt(cap)) employee = cap;
    if (employer.gt(cap)) employer = cap;
  }
  return { employee: round2(employee), employer: round2(employer) };
}

// ── SDL (employer-only): applies at/above the headcount threshold unless exempt ──
export function computeSdl({ qualifyingGross, rate, headcount, threshold, exempt }) {
  if (exempt || rate == null) return round2(0);
  if (threshold != null && headcount != null && headcount < threshold) return round2(0);
  return round2(pct(qualifyingGross, rate));
}

// ── WCF (employer-only) ──────────────────────────────────────────────────────
export function computeWcf({ qualifyingGross, rate, exempt }) {
  if (exempt || rate == null) return round2(0);
  return round2(pct(qualifyingGross, rate));
}

// ── Proration factor (0..1) ──────────────────────────────────────────────────
const DAY_MS = 86400000;
const utcDay = (d) => { const x = new Date(d); return Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate()); };
function weekdays(from, to) {
  let n = 0;
  for (let t = utcDay(from); t <= utcDay(to); t += DAY_MS) { const wd = new Date(t).getUTCDay(); if (wd !== 0 && wd !== 6) n += 1; }
  return n;
}

// method: CALENDAR_DAYS | WORKING_DAYS | FIXED_30 | SCHEDULED_DAYS | ATTENDANCE_DAYS
export function prorationFactor({ method = 'CALENDAR_DAYS', periodStart, periodEnd, joinDate, exitDate, scheduledDays, workedDays, unpaidLeaveDays = 0, fixedMonthDays = 30 }) {
  const start = utcDay(periodStart);
  const end = utcDay(periodEnd);
  const totalCalendar = Math.round((end - start) / DAY_MS) + 1;

  // Active window within the period (join/exit clipping).
  const activeStart = joinDate && utcDay(joinDate) > start ? utcDay(joinDate) : start;
  const activeEnd = exitDate && utcDay(exitDate) < end ? utcDay(exitDate) : end;
  if (activeEnd < activeStart) return D(0);
  const activeCalendar = Math.round((activeEnd - activeStart) / DAY_MS) + 1;

  let numerator; let denominator;
  if (method === 'FIXED_30') { denominator = fixedMonthDays; numerator = Math.min(activeCalendar, fixedMonthDays); }
  else if (method === 'WORKING_DAYS') { denominator = weekdays(start, end); numerator = weekdays(activeStart, activeEnd); }
  else if (method === 'SCHEDULED_DAYS' && scheduledDays) { denominator = scheduledDays; numerator = Math.round(scheduledDays * (activeCalendar / totalCalendar)); }
  else if (method === 'ATTENDANCE_DAYS' && scheduledDays) { denominator = scheduledDays; numerator = D(workedDays ?? scheduledDays).toNumber(); }
  else { denominator = totalCalendar; numerator = activeCalendar; }

  let factor = D(numerator).div(denominator || 1);
  // Unpaid leave and absence reduce the paid fraction, before any statutory deduction.
  if (unpaidLeaveDays && denominator) factor = factor.minus(D(unpaidLeaveDays).div(denominator));
  factor = Decimal.max(D(0), Decimal.min(D(1), factor));
  return factor.toDecimalPlaces(6, Decimal.ROUND_HALF_UP);
}

// ── Full per-employee calculation (PURE) ─────────────────────────────────────
/**
 * The order follows the payroll specification:
 *  1 salary structure  2 earnings  3 attendance / unpaid leave (proration)
 *  4 gross  5 employee NSSF  6 taxable income  7 PAYE
 *  8 HESLB, health insurance and other deductions  9 total deductions
 *  10 net pay  11 employer contributions  12 total employer cost  13 breakdown
 *
 * input = {
 *   basicSalary, components:[{code,name,type,calcBasis,amount,percentage,isTaxable,isPensionable,
 *      nssfApplicable,sdlApplicable,wcfApplicable}],
 *   tripEarnings, overtimeEarnings: [{code,name,amount,isTaxable}],
 *   adjustments:[{code,name,type:'EARNING'|'DEDUCTION',amount,isTaxable,requiresApproval,approved}],
 *   taxBands, flatPaye:{rate,basis:'TAXABLE'|'GROSS'}|null, payeExempt,
 *   nssfRule:{employeeRate,employerRate,maxAmount}, nssfArrangement,
 *   sdl:{rate,headcount,threshold,exempt}, wcf:{rate,exempt},
 *   heslb:{applicable,rate,basis:'BASIC'|'GROSS',fixed,balance},
 *   health:{applicable,name,employeeRate,employerRate,basis,fixedEmployee,fixedEmployer,maxAmount},
 *   loans, advances:[{id,code,name,installment,outstanding}],
 *   assignments:[{id,code,name,method:'FIXED'|'PERCENT_BASIC'|'PERCENT_GROSS',amount,percentage,remaining}],
 *   caseRecoveries:[{id,code,name,sourceType:'FUEL_LOSS',due}],
 *   maxDeductionPercent, proration, rounding:'ROUND_2'|'ROUND_0'
 * }
 * Statutory rates come only from the input (the database); nothing is assumed.
 * Net pay is never negative: deductions that do not fit are cut and reported in
 * `shortfalls`. Employer contributions never reduce net pay.
 */
export function calculateEmployee(input) {
  const R = rounder(input.rounding);
  const factor = input.proration != null ? D(input.proration) : D(1);
  const earnings = [];
  const deductions = [];
  const employer = [];
  const shortfalls = [];
  const flags = {};

  // 1–3. Basic salary from the structure, prorated for joiners, leavers and unpaid days.
  const basic = R(D(input.basicSalary).times(factor));
  earnings.push({ code: 'BASIC', name: 'Basic Salary', amount: basic, isTaxable: true, isPensionable: true, sdlApplicable: true, wcfApplicable: true, source: 'STRUCTURE' });

  // 2. Fixed and percent-of-basic components
  const grossPercentComps = [];
  for (const c of input.components || []) {
    if (c.type !== 'EARNING') continue;
    let amt;
    if (c.calcBasis === 'PERCENT_BASIC') amt = pct(basic, c.percentage);
    else if (c.calcBasis === 'PERCENT_GROSS') { grossPercentComps.push(c); continue; }
    else amt = D(c.amount).times(factor); // FIXED and others prorate with basic
    earnings.push({ code: c.code, name: c.name, amount: R(amt), isTaxable: c.isTaxable !== false, isPensionable: c.isPensionable !== false, sdlApplicable: c.sdlApplicable !== false, wcfApplicable: c.wcfApplicable !== false, source: 'STRUCTURE' });
  }

  // Variable earnings: driver trips and overtime, already earned, not prorated.
  for (const t of input.tripEarnings || []) earnings.push({ code: t.code || 'TRIP', name: t.name, amount: R(t.amount), isTaxable: t.isTaxable !== false, isPensionable: false, sdlApplicable: true, wcfApplicable: true, source: 'TRIP' });
  for (const o of input.overtimeEarnings || []) earnings.push({ code: o.code || 'OT', name: o.name, amount: R(o.amount), isTaxable: o.isTaxable !== false, isPensionable: false, sdlApplicable: true, wcfApplicable: true, source: 'OVERTIME' });

  // Percent-of-gross components, on the running subtotal
  const subtotal = sum(earnings);
  for (const c of grossPercentComps) {
    earnings.push({ code: c.code, name: c.name, amount: R(pct(subtotal, c.percentage)), isTaxable: c.isTaxable !== false, isPensionable: c.isPensionable !== false, sdlApplicable: c.sdlApplicable !== false, wcfApplicable: c.wcfApplicable !== false, source: 'STRUCTURE' });
  }

  // Earning adjustments
  for (const a of (input.adjustments || []).filter((x) => x.type === 'EARNING')) {
    earnings.push({ code: a.code || 'ADJ', name: a.name, amount: R(a.amount), isTaxable: a.isTaxable !== false, isPensionable: false, sdlApplicable: true, wcfApplicable: true, source: 'ADJUSTMENT' });
  }

  // 4. Gross and the bases derived from it
  const gross = R(sum(earnings));
  const pensionable = R(sum(earnings.filter((e) => e.isPensionable)));
  const taxableGross = R(sum(earnings.filter((e) => e.isTaxable)));
  const sdlBase = R(sum(earnings.filter((e) => e.sdlApplicable)));
  const wcfBase = R(sum(earnings.filter((e) => e.wcfApplicable)));

  // Every employee deduction goes through here so net pay can never fall below zero.
  let available = gross;
  const take = (line, wanted) => {
    const want = R(Decimal.max(D(wanted), 0));
    const amt = R(Decimal.min(want, Decimal.max(available, 0)));
    if (want.gt(amt)) shortfalls.push({ code: line.code, name: line.name, scheduled: want, deducted: amt, sourceType: line.sourceType || null, sourceId: line.sourceId || null });
    if (amt.gt(0)) { deductions.push({ ...line, amount: amt }); available = available.minus(amt); }
    return amt;
  };

  // 5. Employee NSSF (deductible before PAYE)
  let nssf = { employee: round2(0), employer: round2(0) };
  if (input.nssfRule) {
    nssf = computeNssf({ base: pensionable, employeeRate: input.nssfRule.employeeRate, employerRate: input.nssfRule.employerRate, arrangement: input.nssfArrangement, maxAmount: input.nssfRule.maxAmount });
    nssf = { employee: R(nssf.employee), employer: R(nssf.employer) };
  }
  const nssfEmployee = take({ code: 'NSSF', name: 'NSSF (Employee)', statutory: true }, nssf.employee);

  // 6. Taxable income
  const taxableIncome = R(Decimal.max(taxableGross.minus(nssfEmployee), 0));

  // 7. PAYE: progressive for resident primary employment, flat otherwise.
  let payeDue = D(0);
  if (!input.payeExempt) {
    if (input.flatPaye) payeDue = computeFlatPaye(input.flatPaye.basis === 'GROSS' ? taxableGross : taxableIncome, input.flatPaye.rate);
    else payeDue = computePaye(taxableIncome, input.taxBands);
  }
  const paye = take({ code: 'PAYE', name: 'PAYE', statutory: true }, R(payeDue));

  // 8a. HESLB: a rate of basic (or gross), never more than the balance owed.
  let heslb = R(0);
  const h = input.heslb;
  if (h?.applicable) {
    let due = h.rate != null && D(h.rate).gt(0) ? pct(h.basis === 'GROSS' ? gross : basic, h.rate) : D(h.fixed ?? h.amount ?? 0);
    if (h.balance != null) {
      if (D(h.balance).lte(0)) { due = D(0); flags.heslbStopped = true; }
      else due = Decimal.min(due, D(h.balance));
    }
    heslb = take({ code: 'HESLB', name: 'HESLB', statutory: true, sourceType: 'HESLB' }, R(due));
  }

  // 8b. Health insurance: employee share deducted, employer share on top.
  let healthEmployee = R(0);
  let healthEmployer = R(0);
  const hi = input.health;
  if (hi?.applicable) {
    const base = hi.basis === 'GROSS' ? gross : basic;
    let ee = D(hi.fixedEmployee || 0).plus(pct(base, hi.employeeRate || 0));
    let er = D(hi.fixedEmployer || 0).plus(pct(base, hi.employerRate || 0));
    if (hi.maxAmount != null) { ee = Decimal.min(ee, D(hi.maxAmount)); er = Decimal.min(er, D(hi.maxAmount)); }
    const code = hi.code || 'NHIF';
    healthEmployee = take({ code, name: `${hi.name || code} (Employee)`, statutory: true }, R(ee));
    healthEmployer = R(er);
    if (healthEmployer.gt(0)) employer.push({ code: `${code}_ER`, name: `${hi.name || code} (Employer)`, amount: healthEmployer });
  }

  // 8c. Voluntary deductions: loans, advances, assigned deductions, approved
  // adjustments. Each takes the lesser of its instalment and the balance, all
  // within the company's cap on voluntary deductions.
  const capPct = input.maxDeductionPercent != null && D(input.maxDeductionPercent).gt(0) ? D(input.maxDeductionPercent) : null;
  let voluntaryRoom = capPct ? R(pct(gross, capPct)) : null;
  const takeVoluntary = (line, wanted) => {
    const want = R(Decimal.max(D(wanted), 0));
    let allowed = want;
    if (voluntaryRoom != null) allowed = Decimal.min(allowed, Decimal.max(voluntaryRoom, 0));
    const before = shortfalls.length;
    const amt = take(line, allowed);
    if (want.gt(amt)) {
      shortfalls.length = before;
      shortfalls.push({ code: line.code, name: line.name, scheduled: want, deducted: amt, sourceType: line.sourceType || null, sourceId: line.sourceId || null, capped: voluntaryRoom != null && allowed.lt(want) });
    }
    if (voluntaryRoom != null) voluntaryRoom = voluntaryRoom.minus(amt);
    return amt;
  };

  let loanTotal = D(0);
  for (const l of input.loans || []) {
    loanTotal = loanTotal.plus(takeVoluntary({ code: l.code || 'LOAN', name: l.name || 'Loan repayment', sourceType: 'LOAN', sourceId: l.id || null }, Decimal.min(D(l.installment), D(l.outstanding))));
  }
  let advanceTotal = D(0);
  for (const a of input.advances || []) {
    advanceTotal = advanceTotal.plus(takeVoluntary({ code: a.code || 'ADVANCE', name: a.name || 'Salary advance', sourceType: 'ADVANCE', sourceId: a.id || null }, Decimal.min(D(a.installment), D(a.outstanding))));
  }
  let otherDeductions = D(0);
  for (const a of input.assignments || []) {
    let due = a.method === 'PERCENT_BASIC' ? pct(basic, a.percentage) : a.method === 'PERCENT_GROSS' ? pct(gross, a.percentage) : D(a.amount);
    if (a.remaining != null) due = Decimal.min(due, Decimal.max(D(a.remaining), 0));
    otherDeductions = otherDeductions.plus(takeVoluntary({ code: a.code, name: a.name, sourceType: 'ASSIGNMENT', sourceId: a.id || null }, due));
  }
  // Fuel loss cases HR accepted for recovery: this month's instalment.
  for (const c of input.caseRecoveries || []) {
    otherDeductions = otherDeductions.plus(takeVoluntary({ code: c.code, name: c.name, sourceType: c.sourceType || 'FUEL_LOSS', sourceId: c.id || null }, c.due));
  }
  for (const a of (input.adjustments || []).filter((x) => x.type === 'DEDUCTION')) {
    if (a.requiresApproval && !a.approved) continue; // e.g. a traffic fine awaiting approval
    otherDeductions = otherDeductions.plus(takeVoluntary({ code: a.code || 'DED', name: a.name, requiresApproval: !!a.requiresApproval, approved: a.approved !== false }, a.amount));
  }

  // 9–10. Totals and net pay
  const totalDeductions = R(sum(deductions));
  const netPay = R(gross.minus(totalDeductions));

  // 11. Employer contributions
  if (nssf.employer.gt(0)) employer.unshift({ code: 'NSSF_ER', name: 'NSSF (Employer)', amount: nssf.employer });
  const sdl = R(computeSdl({ qualifyingGross: sdlBase, rate: input.sdl?.rate, headcount: input.sdl?.headcount, threshold: input.sdl?.threshold, exempt: input.sdl?.exempt }));
  if (sdl.gt(0)) employer.push({ code: 'SDL', name: 'SDL', amount: sdl });
  const wcf = R(computeWcf({ qualifyingGross: wcfBase, rate: input.wcf?.rate, exempt: input.wcf?.exempt }));
  if (wcf.gt(0)) employer.push({ code: 'WCF', name: 'WCF', amount: wcf });

  // 12. Total employer cost
  const employerContribTotal = R(sum(employer));
  const employerCost = R(gross.plus(employerContribTotal));

  // 13. Breakdown
  return {
    earnings, deductions, employerContributions: employer, shortfalls, flags,
    totals: {
      basicSalary: basic, grossPay: gross, pensionable, taxableIncome, paye,
      nssfEmployee, nssfEmployer: nssf.employer, sdl, wcf, heslb,
      healthEmployee, healthEmployer,
      loanDeduction: R(loanTotal), advanceDeduction: R(advanceTotal),
      otherDeductions: R(otherDeductions.plus(healthEmployee)),
      totalDeductions, netPay, employerCost, prorationFactor: factor,
    },
  };
}

export default { D, round2, rounder, computePaye, computeFlatPaye, computeNssf, computeSdl, computeWcf, prorationFactor, calculateEmployee };
