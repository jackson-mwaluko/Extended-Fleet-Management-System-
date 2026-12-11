/*
 * Repayment terms an employee (drivers included) can choose for a loan or a
 * salary advance: everything at the next payroll, or spread over 3, 6, 9
 * months, 1, 2, 3, 4 or 5 years. Each instalment is cut from that month's
 * payroll (run.service picks up live loans and advances).
 */
export const REPAYMENT_TERMS = [1, 3, 6, 9, 12, 24, 36, 48, 60];
export const MAX_TERM = REPAYMENT_TERMS[REPAYMENT_TERMS.length - 1];

/** "Next payroll", "3 months", "1 year", "2 years" … */
export function termLabel(months) {
  const n = Number(months);
  if (n === 1) return 'Next payroll';
  if (n % 12 === 0) return n === 12 ? '1 year' : `${n / 12} years`;
  return `${n} months`;
}

/** The terms allowed under a ceiling (a loan type's maxInstallments, an advance policy's maxRecoveryPeriods). */
export function termsUpTo(max) {
  const cap = Number(max) > 0 ? Number(max) : MAX_TERM;
  const terms = REPAYMENT_TERMS.filter((t) => t <= cap);
  return terms.length ? terms : [1];
}

/**
 * The allowed term for a requested number of months: the shortest term that
 * covers it (2 → 3, 10 → 12), never past the ceiling. Older app versions
 * send any number, so this snaps rather than refuses.
 */
export function snapTerm(value, max) {
  const terms = termsUpTo(max);
  const n = Math.max(1, parseInt(value, 10) || 1);
  return terms.find((t) => t >= n) ?? terms[terms.length - 1];
}

/** The next allowed term after `months`, or null when it is already the longest. */
export function nextTerm(months, max) {
  return termsUpTo(max).find((t) => t > months) ?? null;
}

export const termOptions = (max) => termsUpTo(max).map((months) => ({ months, label: termLabel(months) }));

export default { REPAYMENT_TERMS, MAX_TERM, termLabel, termsUpTo, snapTerm, nextTerm, termOptions };
