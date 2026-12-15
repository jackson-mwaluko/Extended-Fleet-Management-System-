import { randomUUID } from 'node:crypto';
import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { resolvePolicy, startOfDay } from './attendance.service.js';

const num = (v) => (v == null ? 0 : Number(v));
const periodOf = (d) => new Date(d).toISOString().slice(0, 7);
const KIND = { NORMAL: 'OVERTIME', WEEKEND: 'WEEKEND', PUBLIC_HOLIDAY: 'HOLIDAY', NIGHT: 'OVERTIME' };
const PENDING = { MANAGER: 'PENDING_MANAGER', HR: 'PENDING_HR' };

function multiplierFor(type, policy) {
  if (type === 'WEEKEND') return num(policy?.weekendOvertimeMultiplier) || 2;
  if (type === 'PUBLIC_HOLIDAY') return num(policy?.holidayOvertimeMultiplier) || 2;
  if (type === 'NIGHT') return num(policy?.nightShiftMultiplier) || 1.25;
  return num(policy?.normalOvertimeMultiplier) || 1.5;
}

function positiveDecimal(value, label, max) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0.01 || n > max) {
    throw ApiError.badRequest(`${label} must be a positive amount within the supported range.`);
  }
  return new Decimal(n).toDecimalPlaces(2);
}

function overtimeAmount(hours, rate, multiplier) {
  const amount = new Decimal(hours.toString()).times(rate).times(multiplier.toString()).toDecimalPlaces(2);
  if (amount.lt(0.01) || amount.gt(9999999999999.99)) throw ApiError.badRequest('Overtime pay is outside the supported range. Check the hours, rate and multiplier.');
  return amount.toFixed(2);
}

export async function createOvertime(companyId, employeeId, body, userId) {
  const date = new Date(body.workDate);
  if (!body.workDate || !Number.isFinite(date.getTime())) throw ApiError.badRequest('A valid work date is required.');
  const workDate = startOfDay(date);
  const policy = await resolvePolicy(companyId, workDate);
  const type = body.type || 'NORMAL';
  if (!Object.hasOwn(KIND, type)) throw ApiError.badRequest('Invalid overtime type.');
  const hours = positiveDecimal(body.hours, 'Overtime hours', 9999.99);
  const multiplier = positiveDecimal(body.multiplier ?? multiplierFor(type, policy), 'Overtime multiplier', 999.99);
  const rate = body.hourlyRate == null ? null : positiveDecimal(body.hourlyRate, 'Hourly rate', 9999999999999.99);
  const record = await prisma.attendanceRecord.findFirst({
    where: { companyId, employeeId, workDate, ...(body.attendanceRecordId && { id: body.attendanceRecordId }) },
    select: { id: true },
  });
  if (body.attendanceRecordId && !record) throw ApiError.badRequest('The attendance record does not match this employee and work date.');
  const reference = `OT-${workDate.getUTCFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`;
  return prisma.overtimeRequest.create({
    data: {
      companyId, employeeId, reference, workDate, type, mode: body.mode || 'POST_WORK',
      plannedStart: body.plannedStart ? new Date(body.plannedStart) : null, plannedEnd: body.plannedEnd ? new Date(body.plannedEnd) : null,
      hours: hours.toFixed(2), multiplier: multiplier.toFixed(2), hourlyRate: rate?.toFixed(2),
      amount: rate ? overtimeAmount(hours, rate, multiplier) : '0', reason: body.reason, attendanceRecordId: record?.id,
      status: 'DRAFT', createdById: userId,
    },
  });
}

export async function submitOvertime(overtimeId) {
  const request = await prisma.overtimeRequest.findUnique({ where: { id: overtimeId } });
  if (!request) throw ApiError.notFound('Overtime not found.');
  const policy = await resolvePolicy(request.companyId, request.workDate);
  const stages = policy?.requireOvertimeHr
    ? (policy.requireOvertimeManager ? ['MANAGER', 'HR'] : ['HR'])
    : ['MANAGER'];
  return prisma.$transaction(async (tx) => {
    const moved = await tx.overtimeRequest.updateMany({
      where: { id: overtimeId, status: 'DRAFT' }, data: { status: PENDING[stages[0]], submittedAt: new Date() },
    });
    if (!moved.count) throw ApiError.conflict('Only draft overtime requests can be submitted.');
    await tx.overtimeApproval.deleteMany({ where: { overtimeId } });
    await tx.overtimeApproval.createMany({ data: stages.map((stage, sequence) => ({ overtimeId, stage, sequence })) });
    return tx.overtimeRequest.findUnique({ where: { id: overtimeId } });
  });
}

export async function decideOvertime(overtimeId, stage, userId, decision, comment, hourlyRate) {
  if (!Object.hasOwn(PENDING, stage) || !['APPROVED', 'REJECTED'].includes(decision)) throw ApiError.badRequest('Invalid overtime approval stage or decision.');
  return prisma.$transaction(async (tx) => {
    const ot = await tx.overtimeRequest.findUnique({
      where: { id: overtimeId },
      include: { approvals: { orderBy: { sequence: 'asc' } }, employee: { select: { userId: true } } },
    });
    if (!ot) throw ApiError.notFound('Overtime not found.');
    const current = ot.approvals.find((step) => step.decision === 'PENDING');
    if (ot.status !== PENDING[stage] || current?.stage !== stage) throw ApiError.conflict('This overtime request is no longer awaiting this decision.');
    if (ot.employee.userId === userId || ot.createdById === userId) throw ApiError.forbidden('You cannot approve or reject overtime you requested.');
    if (ot.approvals.some((step) => step.decidedById === userId)) throw ApiError.forbidden('A different reviewer is required for this stage.');

    const next = ot.approvals.find((step) => step.sequence > current.sequence);
    const final = decision === 'APPROVED' && !next;
    const decidedAt = new Date();
    const status = decision === 'REJECTED' ? 'REJECTED' : final ? 'APPROVED' : PENDING[next.stage];
    const data = { status, ...(decision === 'REJECTED' && { decidedAt }) };
    if (final) {
      const rate = positiveDecimal(hourlyRate ?? ot.hourlyRate, 'Hourly rate', 9999999999999.99);
      const hours = positiveDecimal(ot.hours, 'Overtime hours', 9999.99);
      const amount = overtimeAmount(hours, rate, ot.multiplier);
      Object.assign(data, { hourlyRate: rate.toFixed(2), amount, decidedAt, includedInPayroll: true, payrollPeriodId: periodOf(ot.workDate) });
    }

    // Claim the current stage before writing any approval or payroll data.
    const moved = await tx.overtimeRequest.updateMany({ where: { id: overtimeId, status: ot.status }, data });
    if (!moved.count) throw ApiError.conflict('This overtime request has already been reviewed.');
    await tx.overtimeApproval.update({ where: { id: current.id }, data: { decision, decidedById: userId, decidedAt, comment } });
    if (!final) return { status };

    // A row per request keeps its own rate and multiplier intact for payroll.
    await tx.payrollOvertimeInput.create({ data: {
      companyId: ot.companyId, employeeId: ot.employeeId, period: data.payrollPeriodId,
      hours: ot.hours, hourlyRate: data.hourlyRate, multiplier: ot.multiplier, kind: KIND[ot.type], amount: data.amount, approved: true,
    } });
    const record = await tx.attendanceRecord.findUnique({
      where: { companyId_employeeId_workDate: { companyId: ot.companyId, employeeId: ot.employeeId, workDate: ot.workDate } },
    });
    if (record) {
      const updated = await tx.attendanceRecord.update({ where: { id: record.id }, data: {
        payableOvertimeHours: { increment: ot.hours }, approvedOvertimeAmount: { increment: data.amount },
      } });
      if (ot.attendanceRecordId !== record.id) await tx.overtimeRequest.update({ where: { id: overtimeId }, data: { attendanceRecordId: record.id } });
      if (num(updated.payableOvertimeHours) >= num(updated.overtimeHours) + num(updated.weekendOvertimeHours) + num(updated.holidayOvertimeHours)) {
        await tx.attendanceException.updateMany({ where: { recordId: record.id, type: 'OVERTIME_UNAPPROVED', resolved: false }, data: { resolved: true, resolvedAt: decidedAt, resolvedById: userId } });
      }
    }
    return { status, includedInPayroll: true };
  });
}

/** Auto-create an overtime request from a computed attendance record's overtime hours. */
export async function autoGenerateOvertime(record, userId = null) {
  const otHours = num(record.overtimeHours) + num(record.weekendOvertimeHours) + num(record.holidayOvertimeHours);
  if (otHours <= 0) return null;
  const type = num(record.holidayOvertimeHours) > 0 ? 'PUBLIC_HOLIDAY' : num(record.weekendOvertimeHours) > 0 ? 'WEEKEND' : 'NORMAL';
  const exists = await prisma.overtimeRequest.findFirst({ where: { companyId: record.companyId, employeeId: record.employeeId, workDate: record.workDate } });
  if (exists) return exists;
  return createOvertime(record.companyId, record.employeeId, { workDate: record.workDate, type, mode: 'AUTO_CALCULATED', hours: otHours, attendanceRecordId: record.id, reason: 'Auto-calculated from attendance' }, userId);
}

export { periodOf, KIND };
