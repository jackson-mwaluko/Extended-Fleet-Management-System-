import prisma from '../../config/prisma.js';
import { resolvePolicy } from './attendance.service.js';

const num = (v) => (v == null ? 0 : Number(v));
const periodOf = (d) => { const x = new Date(d); return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, '0')}`; };
const KIND = { NORMAL: 'OVERTIME', WEEKEND: 'WEEKEND', PUBLIC_HOLIDAY: 'HOLIDAY', NIGHT: 'OVERTIME' };

function multiplierFor(type, policy) {
  if (type === 'WEEKEND') return num(policy?.weekendOvertimeMultiplier) || 2;
  if (type === 'PUBLIC_HOLIDAY') return num(policy?.holidayOvertimeMultiplier) || 2;
  if (type === 'NIGHT') return num(policy?.nightShiftMultiplier) || 1.25;
  return num(policy?.normalOvertimeMultiplier) || 1.5;
}

export async function createOvertime(companyId, employeeId, body, userId) {
  const policy = await resolvePolicy(companyId);
  const multiplier = body.multiplier != null ? num(body.multiplier) : multiplierFor(body.type || 'NORMAL', policy);
  const hourlyRate = body.hourlyRate != null ? num(body.hourlyRate) : null;
  const amount = hourlyRate != null ? num(body.hours) * hourlyRate * multiplier : 0;
  const ref = `OT-${new Date().getFullYear()}-${Date.now().toString().slice(-6)}`;
  return prisma.overtimeRequest.create({
    data: {
      companyId, employeeId, reference: ref, workDate: new Date(body.workDate), type: body.type || 'NORMAL', mode: body.mode || 'POST_WORK',
      plannedStart: body.plannedStart ? new Date(body.plannedStart) : null, plannedEnd: body.plannedEnd ? new Date(body.plannedEnd) : null,
      hours: num(body.hours).toFixed(2), multiplier: multiplier.toFixed(2), hourlyRate: hourlyRate != null ? hourlyRate.toFixed(2) : null,
      amount: amount.toFixed(2), reason: body.reason, attendanceRecordId: body.attendanceRecordId || null,
      status: 'DRAFT', createdById: userId,
    },
  });
}

export async function submitOvertime(overtimeId) {
  const ot = await prisma.overtimeRequest.findUnique({ where: { id: overtimeId } });
  if (!ot) throw Object.assign(new Error('Overtime not found'), { status: 404 });
  const policy = await resolvePolicy(ot.companyId);
  const stages = ['MANAGER'];
  if (policy?.requireOvertimeHr === true) stages.push('HR');
  await prisma.overtimeApproval.deleteMany({ where: { overtimeId } });
  await prisma.overtimeApproval.createMany({ data: stages.map((stage, i) => ({ overtimeId, stage, sequence: i })) });
  return prisma.overtimeRequest.update({ where: { id: overtimeId }, data: { status: 'PENDING_MANAGER', submittedAt: new Date() } });
}

export async function decideOvertime(overtimeId, stage, userId, decision, comment) {
  const ot = await prisma.overtimeRequest.findUnique({ where: { id: overtimeId }, include: { approvals: { orderBy: { sequence: 'asc' } } } });
  if (!ot) throw Object.assign(new Error('Overtime not found'), { status: 404 });
  const current = ot.approvals.find((a) => a.stage === stage);
  if (!current) throw Object.assign(new Error('Stage not in this request'), { status: 400 });
  const applicant = await prisma.employee.findUnique({ where: { id: ot.employeeId }, select: { userId: true } });
  if (applicant?.userId === userId) throw Object.assign(new Error('You cannot approve your own overtime.'), { status: 403 });

  await prisma.overtimeApproval.update({ where: { id: current.id }, data: { decision, decidedById: userId, decidedAt: new Date(), comment } });
  if (decision === 'REJECTED') { await prisma.overtimeRequest.update({ where: { id: overtimeId }, data: { status: 'REJECTED', decidedAt: new Date() } }); return { status: 'REJECTED' }; }
  const next = ot.approvals.filter((a) => a.sequence > current.sequence)[0];
  if (next) { await prisma.overtimeRequest.update({ where: { id: overtimeId }, data: { status: next.stage === 'HR' ? 'PENDING_HR' : 'PENDING_MANAGER' } }); return { status: 'PENDING' }; }

  // Final approval — mark approved and feed payroll (overtime is paid ONLY after approval).
  const period = periodOf(ot.workDate);
  await prisma.$transaction(async (tx) => {
    await tx.overtimeRequest.update({ where: { id: overtimeId }, data: { status: 'APPROVED', decidedAt: new Date(), includedInPayroll: true, payrollPeriodId: period } });
    const existing = await tx.payrollOvertimeInput.findFirst({ where: { companyId: ot.companyId, employeeId: ot.employeeId, period, kind: KIND[ot.type] || 'OVERTIME' } });
    const hours = num(ot.hours); const rate = num(ot.hourlyRate); const amount = num(ot.amount);
    if (existing) {
      await tx.payrollOvertimeInput.update({ where: { id: existing.id }, data: { hours: (num(existing.hours) + hours).toFixed(2), amount: (num(existing.amount) + amount).toFixed(2), approved: true } });
    } else {
      await tx.payrollOvertimeInput.create({ data: { companyId: ot.companyId, employeeId: ot.employeeId, period, hours: hours.toFixed(2), hourlyRate: rate.toFixed(2), multiplier: num(ot.multiplier).toFixed(2), kind: KIND[ot.type] || 'OVERTIME', amount: amount.toFixed(2), approved: true } });
    }
    // Reflect approved overtime on the attendance record's payable field.
    if (ot.attendanceRecordId) await tx.attendanceRecord.update({ where: { id: ot.attendanceRecordId }, data: { payableOvertimeHours: hours.toFixed(2), approvedOvertimeAmount: amount.toFixed(2) } });
  });
  return { status: 'APPROVED', includedInPayroll: true };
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
