import Decimal from 'decimal.js';

Decimal.set({ precision: 30, rounding: Decimal.ROUND_HALF_UP });

export const D = (v) => new Decimal(v == null || v === '' ? 0 : v);
export const round2 = (d) => new Decimal(d).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const pct = (base, rate) => D(base).times(D(rate)).div(100);

// ── PAYE: progressive bands ──────────────────────────────────────────────────
// bands: [{ lowerBound, upperBound|null, rate(%), baseTax }] ascending by lowerBound.
export function computePaye(taxableIncome, bands) {
  const income = D(taxableIncome);
  if (income.lte(0) || !bands?.length) return round2(0);
  const sorted = [...bands].sort((a, b) => D(a.lowerBound).minus(D(b.lowerBound)).toNumber());
  let band = sorted[0];
  for (const b of sorted) if (income.gt(D(b.lowerBound)) || income.eq(D(b.lowerBound))) band = b;
  // tax = baseTax + (income - lowerBound) * rate%
  const over = income.minus(D(band.lowerBound));
  const tax = D(band.baseTax).plus(pct(over, band.rate));
  return round2(Decimal.max(tax, 0));
}

// ── NSSF employee/employer ───────────────────────────────────────────────────
// arrangement overrides rates when provided: '10_10' | '5_15' | 'EMPLOYER_FUNDED'.
export function computeNssf({ base, employeeRate, employerRate, arrangement, maxAmount }) {
  let er = D(employeeRate);
  let pr = D(employerRate);
  if (arrangement === '10_10') { er = D(10); pr = D(10); }
  else if (arrangement === '5_15') { er = D(5); pr = D(15); }
  else if (arrangement === 'EMPLOYER_FUNDED') { er = D(0); pr = D(employerRate).gt(0) ? D(employerRate) : D(20); }
  let employee = pct(base, er);
  let employer = pct(base, pr);
  if (maxAmount != null) {
    const cap = D(maxAmount);
    if (employee.gt(cap)) employee = cap;
    if (employer.gt(cap)) employer = cap;
  }
  return { employee: round2(employee), employer: round2(employer) };
}

// ── SDL (employer-only) — applies at/above headcount threshold unless exempt ──
export function computeSdl({ qualifyingGross, rate, headcount, threshold, exempt }) {
  if (exempt) return round2(0);
  if (threshold != null && headcount != null && headcount < threshold) return round2(0);
  return round2(pct(qualifyingGross, rate));
}

// ── WCF (employer-only) ──────────────────────────────────────────────────────
export function computeWcf({ qualifyingGross, rate, exempt }) {
  if (exempt) return round2(0);
  return round2(pct(qualifyingGross, rate));
}

// ── Proration factor (0..1) ──────────────────────────────────────────────────
// method: CALENDAR_DAYS | WORKING_DAYS | FIXED_30 | SCHEDULED_DAYS | ATTENDANCE_DAYS
export function prorationFactor({ method = 'CALENDAR_DAYS', periodStart, periodEnd, joinDate, exitDate, scheduledDays, workedDays, unpaidLeaveDays = 0, fixedMonthDays = 30 }) {
  const start = new Date(periodStart);
  const end = new Date(periodEnd);
  const dayMs = 86400000;
  const totalCalendar = Math.round((end - start) / dayMs) + 1;

  // Active window within the period (join/exit clipping).
  const activeStart = joinDate && new Date(joinDate) > start ? new Date(joinDate) : start;
  const activeEnd = exitDate && new Date(exitDate) < end ? new Date(exitDate) : end;
  if (activeEnd < activeStart) return round2(0);
  const activeCalendar = Math.round((activeEnd - activeStart) / dayMs) + 1;

  let numerator; let denominator;
  if (method === 'FIXED_30') { denominator = fixedMonthDays; numerator = Math.min(activeCalendar, fixedMonthDays); }
  else if (method === 'SCHEDULED_DAYS' && scheduledDays) { denominator = scheduledDays; numerator = scheduledDays; }
  else if (method === 'ATTENDANCE_DAYS' && scheduledDays) { denominator = scheduledDays; numerator = D(workedDays ?? scheduledDays).toNumber(); }
  else { denominator = totalCalendar; numerator = activeCalendar; }

  let factor = D(numerator).div(denominator || 1);
  // Unpaid leave reduces the paid fraction of the (already clipped) window.
  if (unpaidLeaveDays && denominator) factor = factor.minus(D(unpaidLeaveDays).div(denominator));
  factor = Decimal.max(D(0), Decimal.min(D(1), factor));
  return factor.toDecimalPlaces(6, Decimal.ROUND_HALF_UP);
}

// ── Full per-employee calculation (PURE) ─────────────────────────────────────
/**
 * input = {
 *   basicSalary, components:[{code,name,type,calcBasis,amount,percentage,isTaxable,isPensionable,
 *      nssfApplicable,sdlApplicable,wcfApplicable,payeApplicable}],
 *   tripEarnings:[{code,name,amount,isTaxable}], overtimeEarnings:[{code,name,amount,isTaxable}],
 *   adjustments:[{code,name,type:'EARNING'|'DEDUCTION',amount,isTaxable,statutory,requiresApproval,approved}],
 *   taxBands, nssfRule, nssfArrangement, sdl:{rate,headcount,threshold,exempt},
 *   wcf:{rate,exempt}, heslb:{applicable,amount}, otherStatutory:[{code,name,amount}],
 *   loans:[{code,installment,outstanding}], advances:[{code,installment,outstanding}],
 *   proration (factor Decimal), payeExempt
 * }
 * All money returned as Decimal (2dp). Caller persists.
 */
export function calculateEmployee(input) {
  const factor = input.proration != null ? D(input.proration) : D(1);
  const earnings = [];
  const deductions = [];
  const employer = [];

  // 1. Basic salary (prorated)
  const basic = round2(D(input.basicSalary).times(factor));
  earnings.push({ code: 'BASIC', name: 'Basic Salary', amount: basic, isTaxable: true, isPensionable: true, nssfApplicable: true, sdlApplicable: true, wcfApplicable: true, source: 'STRUCTURE' });

  // 2. Fixed & percent-of-basic components
  const grossPercentComps = [];
  for (const c of input.components || []) {
    if (c.type !== 'EARNING') continue;
    let amt;
    if (c.calcBasis === 'PERCENT_BASIC') amt = pct(basic, c.percentage);
    else if (c.calcBasis === 'PERCENT_GROSS') { grossPercentComps.push(c); continue; }
    else amt = D(c.amount).times(factor); // FIXED and others prorate with basic
    earnings.push({ code: c.code, name: c.name, amount: round2(amt), isTaxable: c.isTaxable !== false, isPensionable: c.isPensionable !== false, nssfApplicable: c.nssfApplicable !== false, sdlApplicable: c.sdlApplicable !== false, wcfApplicable: c.wcfApplicable !== false, source: 'STRUCTURE' });
  }

  // 3. Variable earnings — driver trips & overtime (NOT prorated; already earned)
  for (const t of input.tripEarnings || []) earnings.push({ code: t.code || 'TRIP', name: t.name, amount: round2(t.amount), isTaxable: t.isTaxable !== false, isPensionable: false, nssfApplicable: false, sdlApplicable: true, wcfApplicable: true, source: 'TRIP' });
  for (const o of input.overtimeEarnings || []) earnings.push({ code: o.code || 'OT', name: o.name, amount: round2(o.amount), isTaxable: o.isTaxable !== false, isPensionable: false, nssfApplicable: false, sdlApplicable: true, wcfApplicable: true, source: 'OVERTIME' });

  // 4. Percent-of-gross components (applied to running subtotal)
  const subtotal = earnings.reduce((s, e) => s.plus(e.amount), D(0));
  for (const c of grossPercentComps) {
    const amt = round2(pct(subtotal, c.percentage));
    earnings.push({ code: c.code, name: c.name, amount: amt, isTaxable: c.isTaxable !== false, isPensionable: c.isPensionable !== false, nssfApplicable: c.nssfApplicable !== false, sdlApplicable: c.sdlApplicable !== false, wcfApplicable: c.wcfApplicable !== false, source: 'STRUCTURE' });
  }

  // 5. Earning adjustments
  for (const a of (input.adjustments || []).filter((x) => x.type === 'EARNING')) {
    earnings.push({ code: a.code || 'ADJ', name: a.name, amount: round2(a.amount), isTaxable: a.isTaxable !== false, isPensionable: false, nssfApplicable: false, sdlApplicable: true, wcfApplicable: true, source: 'ADJUSTMENT' });
  }

  // Totals over earnings
  const gross = round2(earnings.reduce((s, e) => s.plus(e.amount), D(0)));
  const pensionable = round2(earnings.filter((e) => e.isPensionable).reduce((s, e) => s.plus(e.amount), D(0)));
  const taxableGross = round2(earnings.filter((e) => e.isTaxable).reduce((s, e) => s.plus(e.amount), D(0)));
  const sdlBase = round2(earnings.filter((e) => e.sdlApplicable).reduce((s, e) => s.plus(e.amount), D(0)));
  const wcfBase = round2(earnings.filter((e) => e.wcfApplicable).reduce((s, e) => s.plus(e.amount), D(0)));

  // 6. NSSF (employee is pre-tax deductible under TZ PAYE)
  const nssf = computeNssf({ base: pensionable, employeeRate: input.nssfRule?.employeeRate ?? 10, employerRate: input.nssfRule?.employerRate ?? 10, arrangement: input.nssfArrangement, maxAmount: input.nssfRule?.maxAmount });
  if (nssf.employee.gt(0)) deductions.push({ code: 'NSSF', name: 'NSSF (Employee)', amount: nssf.employee, statutory: true });
  if (nssf.employer.gt(0)) employer.push({ code: 'NSSF_ER', name: 'NSSF (Employer)', amount: nssf.employer });

  // 7. PAYE on (taxableGross − NSSF employee)
  const taxableIncome = round2(Decimal.max(taxableGross.minus(nssf.employee), 0));
  const paye = input.payeExempt ? round2(0) : computePaye(taxableIncome, input.taxBands);
  if (paye.gt(0)) deductions.push({ code: 'PAYE', name: 'PAYE', amount: paye, statutory: true });

  // 8. HESLB + other statutory employee deductions
  let heslb = round2(0);
  if (input.heslb?.applicable) { heslb = round2(input.heslb.amount || 0); if (heslb.gt(0)) deductions.push({ code: 'HESLB', name: 'HESLB', amount: heslb, statutory: true }); }
  let otherStatutory = D(0);
  for (const s of input.otherStatutory || []) { const amt = round2(s.amount); otherStatutory = otherStatutory.plus(amt); deductions.push({ code: s.code, name: s.name, amount: amt, statutory: true }); }

  // 9. Loans & advances — capped at outstanding and never driving net below 0
  const statutoryTotal = nssf.employee.plus(paye).plus(heslb).plus(otherStatutory);
  let available = gross.minus(statutoryTotal);
  let loanTotal = D(0);
  for (const l of (input.loans || [])) {
    const cap = Decimal.min(D(l.installment), D(l.outstanding), Decimal.max(available, 0));
    const amt = round2(cap);
    if (amt.gt(0)) { deductions.push({ code: l.code || 'LOAN', name: l.name || 'Loan repayment', amount: amt }); loanTotal = loanTotal.plus(amt); available = available.minus(amt); }
  }
  let advanceTotal = D(0);
  for (const a of (input.advances || [])) {
    const cap = Decimal.min(D(a.installment), D(a.outstanding), Decimal.max(available, 0));
    const amt = round2(cap);
    if (amt.gt(0)) { deductions.push({ code: a.code || 'ADVANCE', name: a.name || 'Salary advance', amount: amt }); advanceTotal = advanceTotal.plus(amt); available = available.minus(amt); }
  }

  // 10. Deduction adjustments (require approval to apply)
  let otherDeductions = D(0);
  for (const a of (input.adjustments || []).filter((x) => x.type === 'DEDUCTION')) {
    if (a.requiresApproval && !a.approved) continue; // e.g. traffic fine / damage awaiting approval
    const amt = round2(a.amount);
    otherDeductions = otherDeductions.plus(amt);
    deductions.push({ code: a.code || 'DED', name: a.name, amount: amt, requiresApproval: !!a.requiresApproval, approved: a.approved !== false });
  }

  // 11. SDL & WCF (employer)
  const sdl = computeSdl({ qualifyingGross: sdlBase, rate: input.sdl?.rate ?? 3.5, headcount: input.sdl?.headcount, threshold: input.sdl?.threshold, exempt: input.sdl?.exempt });
  if (sdl.gt(0)) employer.push({ code: 'SDL', name: 'SDL', amount: sdl });
  const wcf = computeWcf({ qualifyingGross: wcfBase, rate: input.wcf?.rate ?? 0.5, exempt: input.wcf?.exempt });
  if (wcf.gt(0)) employer.push({ code: 'WCF', name: 'WCF', amount: wcf });

  const totalDeductions = round2(deductions.reduce((s, d) => s.plus(d.amount), D(0)));
  const netPay = round2(gross.minus(totalDeductions));
  const employerContribTotal = round2(employer.reduce((s, e) => s.plus(e.amount), D(0)));
  const employerCost = round2(gross.plus(employerContribTotal));

  return {
    earnings, deductions, employerContributions: employer,
    totals: {
      basicSalary: basic, grossPay: gross, pensionable, taxableIncome, paye,
      nssfEmployee: nssf.employee, nssfEmployer: nssf.employer, sdl, wcf, heslb,
      loanDeduction: round2(loanTotal), advanceDeduction: round2(advanceTotal),
      otherDeductions: round2(otherStatutory.plus(otherDeductions)),
      totalDeductions, netPay, employerCost, prorationFactor: factor,
    },
  };
}

export default { D, round2, computePaye, computeNssf, computeSdl, computeWcf, prorationFactor, calculateEmployee };
