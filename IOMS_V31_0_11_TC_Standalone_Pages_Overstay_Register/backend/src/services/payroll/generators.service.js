import prisma from '../../config/prisma.js';
import { D, round2 } from './calcEngine.js';

const num = (v) => (v == null ? 0 : Number(v));
const maskAccount = (acc) => (acc && acc.length > 4 ? `****${acc.slice(-4)}` : acc || '');

async function runLines(runId) {
  return prisma.payrollRunEmployee.findMany({
    where: { payrollRunId: runId },
    include: { earnings: true, deductions: true, employerContributions: true, employee: { select: { id: true, employeeNo: true, firstName: true, lastName: true, department: { select: { name: true } }, payrollIdentity: true, bankAccounts: { where: { isPrimary: true }, take: 1 } } } },
  });
}

// ── Payslips ────────────────────────────────────────────────────────────────
export async function generatePayslips(runId) {
  const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
  const period = await prisma.payrollPeriod.findUnique({ where: { id: run.periodId } });
  const lines = await runLines(runId);
  const year = new Date(period.startDate).getUTCFullYear();
  await prisma.payslip.deleteMany({ where: { payrollRunId: runId } });

  let seq = 0;
  for (const line of lines) {
    seq += 1;
    const ytdLines = await prisma.payrollRunEmployee.findMany({
      where: { companyId: run.companyId, employeeId: line.employeeId, payrollRun: { status: { in: ['LOCKED', 'PAID', 'COMPLETED'] }, periodId: { not: run.periodId } } },
      select: { grossPay: true, paye: true, netPay: true, nssfEmployee: true },
    });
    const ytd = ytdLines.reduce((a, l) => ({ gross: a.gross + num(l.grossPay), paye: a.paye + num(l.paye), net: a.net + num(l.netPay), nssf: a.nssf + num(l.nssfEmployee) }), { gross: num(line.grossPay), paye: num(line.paye), net: num(line.netPay), nssf: num(line.nssfEmployee) });
    const bank = line.employee.bankAccounts?.[0];
    const identity = line.employee.payrollIdentity;
    const data = {
      company: run.companyId, period: period.name, periodCode: period.periodCode,
      employeeNo: line.employee.employeeNo, payrollName: identity?.payrollName || `${line.employee.firstName} ${line.employee.lastName}`,
      category: line.category, department: line.employee.department?.name || null,
      earnings: line.earnings.map((e) => ({ name: e.name, amount: num(e.amount) })),
      deductions: line.deductions.map((e) => ({ name: e.name, amount: num(e.amount) })),
      employerContributions: line.employerContributions.map((e) => ({ name: e.name, amount: num(e.amount) })),
      gross: num(line.grossPay), taxableIncome: num(line.taxableIncome), paye: num(line.paye), nssfEmployee: num(line.nssfEmployee),
      net: num(line.netPay), paymentMethod: line.paymentMethod, bankAccountMasked: maskAccount(bank?.accountNumber),
      ytd,
    };
    await prisma.payslip.create({ data: { companyId: run.companyId, payrollRunId: runId, employeeId: line.employeeId, runEmployeeId: line.id, number: `PS-${period.periodCode}-${String(seq).padStart(4, '0')}`, netPay: line.netPay, data } });
  }
  await prisma.payrollRun.update({ where: { id: runId }, data: { status: 'PAYSLIPS_GENERATED' } });
  return lines.length;
}

// ── Bank payment file (batch + instructions) ─────────────────────────────────
export async function generateBankFile(runId, method = 'BANK_TRANSFER') {
  const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
  const period = await prisma.payrollPeriod.findUnique({ where: { id: run.periodId } });
  const lines = await runLines(runId);
  const eligible = lines.filter((l) => (l.paymentMethod || 'BANK_TRANSFER') === method && num(l.netPay) > 0);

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

// ── Payroll journal (double-entry, balanced) ─────────────────────────────────
export async function generateJournal(runId) {
  const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
  const period = await prisma.payrollPeriod.findUnique({ where: { id: run.periodId } });
  const agg = await prisma.payrollRunEmployee.aggregate({
    where: { payrollRunId: runId },
    _sum: { grossPay: true, paye: true, nssfEmployee: true, nssfEmployer: true, sdl: true, wcf: true, heslb: true, loanDeduction: true, advanceDeduction: true, otherDeductions: true, netPay: true },
  });
  const s = agg._sum;
  const lines = [
    { account: 'Salary & Wages Expense', description: 'Gross pay', debit: num(s.grossPay), credit: 0 },
    { account: 'NSSF Employer Expense', description: 'Employer NSSF', debit: num(s.nssfEmployer), credit: 0 },
    { account: 'SDL Expense', description: 'Skills Development Levy', debit: num(s.sdl), credit: 0 },
    { account: 'WCF Expense', description: 'Workers Compensation Fund', debit: num(s.wcf), credit: 0 },
    { account: 'PAYE Payable', description: 'PAYE to TRA', debit: 0, credit: num(s.paye) },
    { account: 'NSSF Payable', description: 'NSSF employee + employer', debit: 0, credit: num(s.nssfEmployee) + num(s.nssfEmployer) },
    { account: 'SDL Payable', description: 'SDL payable', debit: 0, credit: num(s.sdl) },
    { account: 'WCF Payable', description: 'WCF payable', debit: 0, credit: num(s.wcf) },
    { account: 'HESLB Payable', description: 'HESLB payable', debit: 0, credit: num(s.heslb) },
    { account: 'Staff Loan Receivable', description: 'Loan recoveries', debit: 0, credit: num(s.loanDeduction) },
    { account: 'Salary Advance Receivable', description: 'Advance recoveries', debit: 0, credit: num(s.advanceDeduction) },
    { account: 'Other Deductions Payable', description: 'Other deductions', debit: 0, credit: num(s.otherDeductions) },
    { account: 'Net Salary Payable (Bank)', description: 'Net pay to bank', debit: 0, credit: num(s.netPay) },
  ].filter((l) => l.debit !== 0 || l.credit !== 0);

  const totalDebit = round2(lines.reduce((a, l) => a.plus(l.debit), D(0)));
  const totalCredit = round2(lines.reduce((a, l) => a.plus(l.credit), D(0)));
  await prisma.payrollJournal.deleteMany({ where: { payrollRunId: runId } });
  const journal = await prisma.payrollJournal.create({
    data: {
      companyId: run.companyId, payrollRunId: runId, reference: `JV-${period.periodCode}`,
      totalDebit: totalDebit.toFixed(2), totalCredit: totalCredit.toFixed(2),
      lines: { create: lines.map((l) => ({ account: l.account, description: l.description, debit: D(l.debit).toFixed(2), credit: D(l.credit).toFixed(2) })) },
    },
    include: { lines: true },
  });
  return { journal, balanced: totalDebit.eq(totalCredit) };
}

// ── Statutory liabilities snapshot ───────────────────────────────────────────
export async function snapshotLiabilities(runId) {
  const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
  await prisma.payrollLiability.deleteMany({ where: { payrollRunId: runId } });
  const entries = [
    { type: 'PAYE', amount: num(run.totalPaye) },
    { type: 'NSSF', amount: num(run.totalNssfEmployee) + num(run.totalNssfEmployer) },
    { type: 'SDL', amount: num(run.totalSdl) },
    { type: 'WCF', amount: num(run.totalWcf) },
  ].filter((e) => e.amount > 0);
  await prisma.payrollLiability.createMany({ data: entries.map((e) => ({ companyId: run.companyId, payrollRunId: runId, type: e.type, amount: D(e.amount).toFixed(2) })) });
  return entries.length;
}

export default { generatePayslips, generateBankFile, bankBatchToCsv, statutoryRows, generateJournal, snapshotLiabilities };
