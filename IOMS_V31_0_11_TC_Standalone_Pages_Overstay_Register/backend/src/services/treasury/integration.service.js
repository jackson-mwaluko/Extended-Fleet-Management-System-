import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import { nextPaymentNumber } from './reference.js';
import notifyT from './notify.js';

const D = (n) => new Decimal(n || 0);
const money = (d) => d.toFixed(2);

/**
 * Generic entry point every other module uses to push an already-approved
 * payment into the Treasury queue. Idempotent on `idempotencyKey` so a module
 * can call it repeatedly without creating duplicates.
 *
 * @param {Object} src
 * @param {string} src.companyId
 * @param {string} src.sourceModule  PAYROLL | PROCUREMENT | FLEET | ICT | HR | EXPENSE | ...
 * @param {string} src.sourceRecordType  e.g. 'PayrollRun', 'OvertimeRequest', 'PurchaseOrder'
 * @param {string} src.sourceRecordId
 * @param {string} src.idempotencyKey  unique per source record
 * @param {number} src.amount  total amount (already tax-inclusive)
 * @param {Object} actor
 * @param {boolean} [skipApproval=false]  true when the source already ran its own approval chain
 */
export async function createFromSource(src, actor, { skipApproval = false } = {}) {
  if (src.idempotencyKey) {
    const existing = await prisma.paymentRequest.findUnique({ where: { idempotencyKey: src.idempotencyKey } });
    if (existing) return { request: existing, created: false };
  }

  const number = await nextPaymentNumber();
  const total = D(src.amount);
  const request = await prisma.paymentRequest.create({
    data: {
      number,
      companyId: src.companyId,
      branchId: src.branchId || null,
      departmentId: src.departmentId || null,
      costCentreId: src.costCentreId || null,
      projectId: src.projectId || null,
      sourceModule: src.sourceModule,
      sourceRecordType: src.sourceRecordType || null,
      sourceRecordId: src.sourceRecordId || null,
      idempotencyKey: src.idempotencyKey || null,
      requesterId: src.requesterId || actor?.id || null,
      categoryId: src.categoryId || null,
      beneficiaryId: src.beneficiaryId || null,
      beneficiaryType: src.beneficiaryType || null,
      description: src.description,
      businessJustification: src.businessJustification || null,
      currency: src.currency || 'TZS',
      baseCurrency: src.currency || 'TZS',
      amountBeforeTax: money(D(src.amountBeforeTax ?? total)),
      taxAmount: money(D(src.taxAmount)),
      totalAmount: money(total),
      baseAmount: money(total),
      outstandingAmount: money(total),
      paymentMethod: src.paymentMethod || 'BANK_TRANSFER',
      bankAccountId: src.bankAccountId || null,
      dueDate: src.dueDate ? new Date(src.dueDate) : null,
      priority: src.priority || 'NORMAL',
      invoiceNumber: src.invoiceNumber || null,
      purchaseOrderNumber: src.purchaseOrderNumber || null,
      payrollReference: src.payrollReference || null,
      status: skipApproval ? 'SENT_TO_TREASURY' : 'DRAFT',
      documentStatus: src.documentStatus || 'UPLOADED',
      createdById: actor?.id || null,
    },
  });

  await prisma.paymentStatusHistory.create({
    data: {
      companyId: request.companyId, requestId: request.id,
      newStatus: request.status, action: skipApproval ? 'RECEIVE_FROM_SOURCE' : 'CREATE_FROM_SOURCE',
      userId: actor?.id, userRole: actor?.role,
      comment: `Received from ${src.sourceModule}${src.sourceRecordId ? ` (${src.sourceRecordType} ${src.sourceRecordId})` : ''}`,
    },
  });

  if (skipApproval) {
    await notifyT.notifyStage(request, 'SENT_TO_TREASURY');
  }
  return { request, created: true };
}

/**
 * Payroll → Treasury. Called after a payroll run is locked (its final approval
 * by GCFO/GCEO has already happened). Creates the Treasury payment request and
 * the PayrollPaymentRequest bridge. Payroll does NOT re-run the payment approval
 * chain (config.payrollSkipApprovalChain) — it lands straight in the queue.
 * Treasury sees totals only; individual salary detail needs treasury.payroll.salary.view.
 */
export async function sendPayrollToTreasury(runId, actor) {
  const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
  if (!run) throw Object.assign(new Error('Payroll run not found'), { status: 404 });
  if (!['LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED', 'APPROVED'].includes(run.status)) {
    throw Object.assign(new Error('Payroll must be approved and locked before it can be sent to Treasury'), { status: 400 });
  }

  const idempotencyKey = `payroll:${run.id}`;
  const cfg = await prisma.treasuryConfiguration.findUnique({ where: { companyId: run.companyId } });
  const skip = cfg?.payrollSkipApprovalChain !== false;

  const { request, created } = await createFromSource({
    companyId: run.companyId,
    sourceModule: 'PAYROLL',
    sourceRecordType: 'PayrollRun',
    sourceRecordId: run.id,
    idempotencyKey,
    description: `Payroll net pay — ${run.reference}`,
    businessJustification: `Net salaries for ${run.employeeCount} employees (${run.reference})`,
    currency: run.currency,
    amount: run.totalNet,
    priority: 'HIGH',
    payrollReference: run.reference,
    documentStatus: 'VERIFIED',
  }, actor, { skipApproval: skip });

  // Bridge record with the payroll-specific totals.
  const period = run.periodId ? await prisma.payrollPeriod.findUnique({ where: { id: run.periodId } }).catch(() => null) : null;
  const bridge = await prisma.payrollPaymentRequest.upsert({
    where: { payrollRunId: run.id },
    update: { paymentRequestId: request.id, treasuryStatus: request.status },
    create: {
      companyId: run.companyId,
      payrollRunId: run.id,
      paymentRequestId: request.id,
      payrollPeriod: period?.periodCode || null,
      payrollReference: run.reference,
      employeeCount: run.employeeCount,
      totalGross: run.totalGross,
      totalDeductions: run.totalDeductions,
      totalNet: run.totalNet,
      totalEmployerContrib: run.totalEmployerCost,
      currency: run.currency,
      approvalReference: run.reference,
      treasuryStatus: request.status,
      outstandingAmount: run.totalNet,
      createdById: actor?.id || null,
    },
  });

  await notifyT.notifyPermissionHolders('treasury.payroll.receive', run.companyId, {
    pr: request, title: 'Payroll received from HR/Payroll', email: true,
    message: `${run.reference} · ${run.employeeCount} employees · net ${run.currency} ${Number(run.totalNet).toLocaleString()}`,
  });

  return { request, bridge, created };
}

/**
 * Overtime → Treasury. When an overtime request is NOT recovered through the
 * regular payroll run (i.e. it's disbursed directly), push it to Treasury.
 */
export async function sendOvertimeToTreasury(overtimeId, actor) {
  const ot = await prisma.overtimeRequest.findUnique({ where: { id: overtimeId }, include: { employee: true } });
  if (!ot) throw Object.assign(new Error('Overtime request not found'), { status: 404 });
  if (ot.status !== 'APPROVED') throw Object.assign(new Error('Only approved overtime can be sent to Treasury'), { status: 400 });
  if (ot.includedInPayroll) throw Object.assign(new Error('This overtime is already included in a payroll run'), { status: 400 });

  // Resolve an employee beneficiary if one exists.
  let beneficiaryId = null;
  const ben = await prisma.beneficiary.findFirst({ where: { companyId: ot.companyId, employeeId: ot.employeeId, isActive: true } });
  if (ben) beneficiaryId = ben.id;

  const empName = ot.employee ? `${ot.employee.firstName || ''} ${ot.employee.lastName || ''}`.trim() : 'Employee';
  const { request, created } = await createFromSource({
    companyId: ot.companyId,
    sourceModule: 'HR',
    sourceRecordType: 'OvertimeRequest',
    sourceRecordId: ot.id,
    idempotencyKey: `overtime:${ot.id}`,
    beneficiaryId,
    beneficiaryType: 'EMPLOYEE',
    description: `Overtime payment — ${empName} (${ot.reference})`,
    businessJustification: `${ot.hours} hrs @ x${ot.multiplier} on ${new Date(ot.workDate).toISOString().slice(0, 10)}`,
    currency: 'TZS',
    amount: ot.amount,
    priority: 'NORMAL',
    documentStatus: 'UPLOADED',
  }, actor, { skipApproval: true });

  return { request, created };
}

export default { createFromSource, sendPayrollToTreasury, sendOvertimeToTreasury };
