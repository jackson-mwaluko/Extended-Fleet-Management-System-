import { nameMatchScore } from './nameMatch.js';

// Each context: { employeeId, employee, identity, bankAccount, category, totals,
//   previousNet, salaryStructureMissing, terminated, suspended }
// Returns [{ employeeId, code, severity, message }].
export function buildExceptions(contexts) {
  const out = [];
  const add = (employeeId, code, severity, message) => out.push({ employeeId, code, severity, message });

  // Cross-employee duplicate detection.
  const acctSeen = new Map();
  const nidaSeen = new Map();
  const nssfSeen = new Map();

  for (const c of contexts) {
    const name = (e) => `${e?.firstName || ''} ${e?.lastName || ''}`.trim();
    const payrollName = c.identity?.payrollName || name(c.employee);

    if (c.salaryStructureMissing) add(c.employeeId, 'MISSING_SALARY_STRUCTURE', 'BLOCKING', `${payrollName}: no active salary structure.`);
    if (c.terminated) add(c.employeeId, 'TERMINATED_INCLUDED', 'HIGH_RISK', `${payrollName}: terminated employee included in payroll.`);
    if (c.suspended) add(c.employeeId, 'SUSPENDED_INCLUDED', 'HIGH_RISK', `${payrollName}: suspended employee included.`);

    const net = c.totals ? Number(c.totals.netPay) : 0;
    if (net < 0) add(c.employeeId, 'NEGATIVE_NET', 'BLOCKING', `${payrollName}: negative net pay (${net}).`);
    else if (net === 0) add(c.employeeId, 'ZERO_NET', 'WARNING', `${payrollName}: zero net pay.`);

    if (c.previousNet != null && net > 0 && Number(c.previousNet) > 0) {
      const change = Math.abs(net - Number(c.previousNet)) / Number(c.previousNet);
      if (change > 0.5) add(c.employeeId, 'NET_CHANGE', 'WARNING', `${payrollName}: net pay changed ${Math.round(change * 100)}% vs last period.`);
    }

    // Bank account
    if (!c.bankAccount) add(c.employeeId, 'MISSING_BANK', 'HIGH_RISK', `${payrollName}: no bank account on file.`);
    else {
      if (c.bankAccount.verificationStatus !== 'VERIFIED') add(c.employeeId, 'UNVERIFIED_BANK', 'HIGH_RISK', `${payrollName}: bank account not verified.`);
      if (c.bankAccount.changedNearPayroll) add(c.employeeId, 'BANK_CHANGED', 'CRITICAL', `${payrollName}: bank account changed close to payroll.`);
      const bankScore = nameMatchScore(c.bankAccount.accountName, payrollName);
      if (bankScore < 70) add(c.employeeId, 'BANK_NAME_MISMATCH', 'CRITICAL', `${payrollName}: bank name mismatch (score ${bankScore}).`);
      else if (bankScore < 100 && !(c.identity?.verified)) add(c.employeeId, 'BANK_NAME_VARIATION', 'WARNING', `${payrollName}: unverified bank-name variation (score ${bankScore}).`);
      // Duplicate bank account
      const acct = c.bankAccount.accountNumber;
      if (acct) { if (acctSeen.has(acct)) add(c.employeeId, 'DUPLICATE_BANK', 'HIGH_RISK', `${payrollName}: bank account shared with another employee.`); else acctSeen.set(acct, c.employeeId); }
    }

    // Identity / statutory numbers
    if (c.identity?.nidaName && payrollName) {
      const nidaScore = nameMatchScore(c.identity.nidaName, payrollName);
      if (nidaScore < 70) add(c.employeeId, 'NIDA_NAME_MISMATCH', 'WARNING', `${payrollName}: NIDA name mismatch (score ${nidaScore}).`);
    }
    if (!c.identity?.legalName && !c.employee?.lastName) add(c.employeeId, 'MISSING_LEGAL_NAME', 'WARNING', `${payrollName}: missing legal name.`);
    const nida = c.identity?.nidaNumber || c.employee?.nationalId;
    const tin = c.identity?.tin || c.employee?.tin;
    const nssf = c.identity?.nssfNumber || c.employee?.socialSecurityNumber;
    if (!nida) add(c.employeeId, 'MISSING_NIDA', 'INFORMATION', `${payrollName}: missing NIDA number.`);
    if (!tin) add(c.employeeId, 'MISSING_TIN', 'INFORMATION', `${payrollName}: missing TIN.`);
    if (!nssf && c.totals && Number(c.totals.nssfEmployee) > 0) add(c.employeeId, 'MISSING_NSSF', 'WARNING', `${payrollName}: NSSF deducted but no NSSF number.`);
    if (nida) { if (nidaSeen.has(nida)) add(c.employeeId, 'DUPLICATE_NIDA', 'HIGH_RISK', `${payrollName}: duplicate NIDA number.`); else nidaSeen.set(nida, c.employeeId); }
    if (nssf) { if (nssfSeen.has(nssf)) add(c.employeeId, 'DUPLICATE_NSSF', 'HIGH_RISK', `${payrollName}: duplicate NSSF number.`); else nssfSeen.set(nssf, c.employeeId); }

    if (c.category === 'DRIVER' && !c.hasTrips) add(c.employeeId, 'DRIVER_NO_TRIPS', 'INFORMATION', `${payrollName}: driver with no approved trips this period.`);
  }
  return out;
}

export const BLOCKING_SEVERITIES = ['BLOCKING'];
export const hasBlocking = (exceptions) => exceptions.some((e) => e.severity === 'BLOCKING');

export default { buildExceptions, hasBlocking };
