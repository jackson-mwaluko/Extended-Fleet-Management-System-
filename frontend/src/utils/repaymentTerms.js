// Repayment choices for loans and salary advances (drivers included): all at
// the next payroll, or spread over 3, 6, 9 months or 1–5 years. Each
// instalment is cut from payroll. Mirrors backend services/advance/terms.js.
export const REPAYMENT_TERMS = [1, 3, 6, 9, 12, 24, 36, 48, 60];

export function termLabel(months) {
  const n = Number(months);
  if (n === 1) return 'Next payroll';
  if (n % 12 === 0) return n === 12 ? '1 year' : `${n / 12} years`;
  return `${n} months`;
}

/** Terms allowed under a ceiling (loan type maxInstallments / advance policy maxRecoveryPeriods). */
export function termsUpTo(max) {
  const cap = Number(max) > 0 ? Number(max) : 60;
  const terms = REPAYMENT_TERMS.filter((t) => t <= cap);
  return terms.length ? terms : [1];
}

/** [{ months, label }] — prefers the list the server sent, else builds one. */
export function termOptions(max, fromServer) {
  if (Array.isArray(fromServer) && fromServer.length) return fromServer;
  return termsUpTo(max).map((months) => ({ months, label: termLabel(months) }));
}

/** Keep a chosen term valid when the list changes (e.g. another loan type). */
export const fitTerm = (value, options) => (options.some((o) => o.months === Number(value)) ? Number(value) : options[0]?.months ?? 1);
