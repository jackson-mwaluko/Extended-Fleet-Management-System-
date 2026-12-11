/*
 * Salaries stay private in Finance. Payroll reaches Finance as totals (the
 * journal, statutory payables, net-pay batches, truck costs); the pay of one
 * named person is shown only to someone holding the payroll.salary.view grant.
 *
 * Driver payroll shares in the cost lines are the one place a person's pay
 * could be read: for everyone else they are merged into one "Driver payroll"
 * line per truck and month, with no driver or employee on it. Totals do not
 * change, so profitability is the same for everyone.
 */
import { hasPayrollPermission } from '../../utils/payrollAccess.js';

export const canSeeSalaries = (user, companyId = null) => hasPayrollPermission(user, 'payroll.salary.view', companyId);

const monthOf = (d) => new Date(d).toISOString().slice(0, 7);

/** PURE: payroll cost lines merged per truck and month, without who was paid. */
export function mergePayrollLines(lines) {
  const out = [];
  const merged = new Map();
  for (const l of lines) {
    if (l.source !== 'PAYROLL') { out.push(l); continue; }
    const month = monthOf(l.date);
    const key = `${l.vehicleId || ''}|${month}|${l.currency || ''}`;
    const have = merged.get(key);
    if (have) { have.amount = Math.round((have.amount + Number(l.amount || 0)) * 100) / 100; continue; }
    const row = {
      ...l, sourceId: `payroll:${key}`, amount: Number(l.amount || 0), driverId: null, employeeId: null,
      label: `Driver payroll ${month} (combined)`, private: true,
    };
    merged.set(key, row);
    out.push(row);
  }
  return out;
}

/** Cost lines as this user may see them. */
export async function costLinesFor(user, lines, companyId = null) {
  if (!lines.some((l) => l.source === 'PAYROLL')) return lines;
  return (await canSeeSalaries(user, companyId)) ? lines : mergePayrollLines(lines);
}
