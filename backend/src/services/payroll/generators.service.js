import prisma from '../../config/prisma.js';
import { D, round2 } from './calcEngine.js';
import { writeRunJournal } from './finance.service.js';
import { earningIdsOf } from './fleetInputs.service.js';

const num = (v) => (v == null ? 0 : Number(v));
const maskAccount = (acc) => (acc && acc.length > 4 ? `****${acc.slice(-4)}` : acc || '');

async function runLines(runId) {
  return prisma.payrollRunEmployee.findMany({
    where: { payrollRunId: runId },
    include: { earnings: true, deductions: true, employerContributions: true, employee: { select: { id: true, employeeNo: true, firstName: true, lastName: true, department: { select: { name: true } }, payrollIdentity: true, bankAccounts: { where: { isPrimary: true }, take: 1 } } } },
  });
}

// ── Payslips ────────────────────────────────────────────────────────────────
const DONE_RUN = ['LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED', 'PAYMENT_SUBMITTED', 'PARTIALLY_PAID', 'PAID', 'COMPLETED'];

export async function generatePayslips(runId) {
  const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
  const period = await prisma.payrollPeriod.findUnique({ where: { id: run.periodId } });
  const config = await prisma.payrollConfiguration.findUnique({ where: { companyId: run.companyId } });
  const lines = await runLines(runId);
  // Year to date: this calendar year's earlier periods of the same company.
  const yearStart = new Date(Date.UTC(new Date(period.startDate).getUTCFullYear(), 0, 1));
  const earlier = await prisma.payrollPeriod.findMany({ where: { companyId: run.companyId, startDate: { gte: yearStart, lt: new Date(period.startDate) } }, select: { id: true } });
  const earlierIds = earlier.map((p) => p.id);
  await prisma.payslip.deleteMany({ where: { payrollRunId: runId } });

  let seq = 0;
  for (const line of lines) {
    seq += 1;
    // eslint-disable-next-line no-await-in-loop
    const ytdLines = earlierIds.length ? await prisma.payrollRunEmployee.findMany({
      where: { companyId: run.companyId, employeeId: line.employeeId, payrollRun: { status: { in: DONE_RUN }, periodId: { in: earlierIds } } },
      select: { grossPay: true, taxableIncome: true, paye: true, netPay: true, nssfEmployee: true },
    }) : [];
    const ytd = ytdLines.reduce(
      (a, l) => ({ gross: a.gross.plus(num(l.grossPay)), taxable: a.taxable.plus(num(l.taxableIncome)), paye: a.paye.plus(num(l.paye)), net: a.net.plus(num(l.netPay)), nssf: a.nssf.plus(num(l.nssfEmployee)) }),
      { gross: D(num(line.grossPay)), taxable: D(num(line.taxableIncome)), paye: D(num(line.paye)), net: D(num(line.netPay)), nssf: D(num(line.nssfEmployee)) },
    );
    const bank = line.employee.bankAccounts?.[0];
    const identity = line.employee.payrollIdentity;
    // Statutory deductions first, then the rest in the order they were taken.
    const deductions = [...line.deductions.filter((d) => d.statutory), ...line.deductions.filter((d) => !d.statutory)];
    const data = {
      company: run.companyId, period: period.name, periodCode: period.periodCode, currency: run.currency,
      employeeNo: line.employee.employeeNo, payrollName: identity?.payrollName || `${line.employee.firstName} ${line.employee.lastName}`,
      category: line.category, department: line.employee.department?.name || null,
      earnings: line.earnings.map((e) => ({ name: e.name, amount: num(e.amount) })),
      deductions: deductions.map((e) => ({ name: e.name, amount: num(e.amount), statutory: e.statutory })),
      employerContributions: line.employerContributions.map((e) => ({ name: e.name, amount: num(e.amount) })),
      gross: num(line.grossPay), taxableIncome: num(line.taxableIncome), paye: num(line.paye), nssfEmployee: num(line.nssfEmployee),
      net: num(line.netPay), paymentMethod: line.paymentMethod, bankAccountMasked: maskAccount(bank?.accountNumber),
      footerNote: config?.payslipFooterNote || null,
      ytd: Object.fromEntries(Object.entries(ytd).map(([k, v]) => [k, round2(v).toNumber()])),
    };
    // eslint-disable-next-line no-await-in-loop
    await prisma.payslip.create({ data: { companyId: run.companyId, payrollRunId: runId, employeeId: line.employeeId, runEmployeeId: line.id, number: `PS-${period.periodCode}-${run.reference.slice(-4)}-${String(seq).padStart(4, '0')}`, netPay: line.netPay, data } });
  }
  if (run.status === 'LOCKED') await prisma.payrollRun.update({ where: { id: runId }, data: { status: 'PAYSLIPS_GENERATED' } });
  return lines.length;
}

// ── Bank payment file (batch + instructions) ─────────────────────────────────
export async function generateBankFile(runId, method = 'BANK_TRANSFER') {
  const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
  const period = await prisma.payrollPeriod.findUnique({ where: { id: run.periodId } });
  const lines = await runLines(runId);
  const eligible = lines.filter((l) => (l.paymentMethod || 'BANK_TRANSFER') === method && num(l.netPay) > 0);

  // One live batch per method: a paid one stands; an unpaid one is replaced.
  const prior = await prisma.payrollPaymentBatch.findMany({ where: { payrollRunId: runId, method, status: { not: 'CANCELLED' } }, select: { id: true, status: true } });
  if (prior.some((b) => b.status === 'PAID')) throw Object.assign(new Error('Net pay for this method is already paid; the bank file cannot be regenerated.'), { status: 409 });
  if (prior.length) await prisma.payrollPaymentBatch.updateMany({ where: { id: { in: prior.map((b) => b.id) } }, data: { status: 'CANCELLED' } });

  const reference = `PB-${period.periodCode}-${method}-${Date.now().toString().slice(-5)}`;
  let total = D(0);
  const instructions = eligible.map((l) => {
    const bank = l.employee.bankAccounts?.[0];
    const identity = l.employee.payrollIdentity;
    total = total.plus(num(l.netPay));
    return {
      employeeId: l.employeeId,
      payrollName: identity?.payrollName || `${l.employee.firstName} ${l.employee.lastName}`,
      // Bank name comes from the VERIFIED bank record, never auto from NIDA.
      bankAccountName: bank?.accountName || identity?.bankAccountName || '',
      bankName: bank?.bankName || null, bankCode: bank?.bankCode || null, branchCode: bank?.branchCode || null,
      accountNumber: bank?.accountNumber || null, mobileNumber: bank?.mobileNumber || null,
      currency: run.currency, amount: l.netPay, reference: `${reference}-${l.employee.employeeNo}`, status: 'PENDING',
    };
  });

  const batch = await prisma.payrollPaymentBatch.create({
    data: { companyId: run.companyId, payrollRunId: runId, reference, method, currency: run.currency, totalAmount: total.toFixed(2), count: instructions.length, instructions: { create: instructions } },
    include: { instructions: true },
  });
  await prisma.payrollRun.update({ where: { id: runId }, data: { status: 'PAYMENT_FILE_GENERATED' } });
  return batch;
}

export function bankBatchToCsv(batch) {
  const header = 'PayrollName,BankAccountName,BankName,BankCode,BranchCode,AccountNumber,Currency,Amount,Reference';
  const rows = batch.instructions.map((i) => [i.payrollName, i.bankAccountName, i.bankName, i.bankCode, i.branchCode, i.accountNumber, i.currency, num(i.amount).toFixed(2), i.reference].map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','));
  return [header, ...rows].join('\n');
}

// ── Statutory schedule rows (controller streams xlsx) ────────────────────────
export async function statutoryRows(runId, type) {
  const lines = await runLines(runId);
  const field = { PAYE: 'paye', NSSF: 'nssfEmployee', SDL: 'sdl', WCF: 'wcf', HESLB: 'heslb' }[type] || 'paye';
  return lines
    .map((l) => {
      const identity = l.employee.payrollIdentity;
      const base = {
        employeeNo: l.employee.employeeNo, name: identity?.payrollName || `${l.employee.firstName} ${l.employee.lastName}`,
        tin: identity?.tin || null, nssfNumber: identity?.nssfNumber || null, gross: num(l.grossPay), amount: num(l[field]),
      };
      if (type === 'NSSF') { base.employee = num(l.nssfEmployee); base.employer = num(l.nssfEmployer); base.total = num(l.nssfEmployee) + num(l.nssfEmployer); }
      return base;
    })
    .filter((r) => r.amount > 0 || type === 'NSSF');
}

// ── Payroll journal (double-entry, balanced, on Finance posting keys) ──────
export async function generateJournal(runId) {
  const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
  const period = await prisma.payrollPeriod.findUnique({ where: { id: run.periodId } });
  const lines = await prisma.payrollRunEmployee.findMany({ where: { payrollRunId: runId }, include: { deductions: true, employerContributions: true } });
  const inputs = await prisma.driverTripPayrollInput.findMany({ where: { payrollRunId: runId } });
  const fleetTotal = inputs.filter((i) => earningIdsOf(i).length).reduce((a, i) => a + num(i.grossAmount), 0);
  const { journal } = await prisma.$transaction((tx) => writeRunJournal(tx, run, period, lines, fleetTotal));
  return { journal, balanced: D(journal.totalDebit).eq(D(journal.totalCredit)) };
}

export default { generatePayslips, generateBankFile, bankBatchToCsv, statutoryRows, generateJournal };
