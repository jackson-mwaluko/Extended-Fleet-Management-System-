import prisma from '../../config/prisma.js';
import { resolvePolicy, computeAndUpsert } from './attendance.service.js';

const STAGE_STATUS = { SUPERVISOR: 'PENDING_SUPERVISOR', HR: 'PENDING_HR' };

/** Build the configured correction approval stages. */
export async function buildCorrectionStages(companyId) {
  const policy = await resolvePolicy(companyId);
  const stages = [];
  if (policy?.requireCorrectionSupervisor !== false) stages.push('SUPERVISOR');
  if (policy?.requireCorrectionHr === true) stages.push('HR');
  if (!stages.length) stages.push('SUPERVISOR');
  return stages;
}

export async function createCorrection(recordId, userId, body) {
  const record = await prisma.attendanceRecord.findUnique({ where: { id: recordId } });
  if (!record) throw Object.assign(new Error('Attendance record not found'), { status: 404 });
  const stages = await buildCorrectionStages(record.companyId);
  const correction = await prisma.attendanceCorrectionRequest.create({
    data: {
      companyId: record.companyId, recordId, employeeId: record.employeeId, requestedById: userId,
      originalClockIn: record.clockIn, originalClockOut: record.clockOut, originalStatus: record.status,
      requestedClockIn: body.clockIn ? new Date(body.clockIn) : null, requestedClockOut: body.clockOut ? new Date(body.clockOut) : null,
      requestedStatus: body.status || null, reason: body.reason, status: STAGE_STATUS[stages[0]],
      approvals: { create: stages.map((stage, i) => ({ stage, sequence: i })) },
    },
    include: { approvals: true },
  });
  return correction;
}

export async function decideCorrection(correctionId, stage, userId, decision, comment) {
  const c = await prisma.attendanceCorrectionRequest.findUnique({ where: { id: correctionId }, include: { approvals: { orderBy: { sequence: 'asc' } }, record: true } });
  if (!c) throw Object.assign(new Error('Correction not found'), { status: 404 });
  const current = c.approvals.find((a) => a.stage === stage);
  if (!current) throw Object.assign(new Error('Stage not in this correction'), { status: 400 });
  // Separation of duties: the requester cannot approve their own correction.
  const requesterEmp = await prisma.employee.findUnique({ where: { id: c.employeeId }, select: { userId: true } });
  if (requesterEmp?.userId === userId) throw Object.assign(new Error('You cannot approve your own correction.'), { status: 403 });

  await prisma.attendanceCorrectionApproval.update({ where: { id: current.id }, data: { decision, decidedById: userId, decidedAt: new Date(), comment } });
  if (decision === 'REJECTED') { await prisma.attendanceCorrectionRequest.update({ where: { id: correctionId }, data: { status: 'REJECTED' } }); return { status: 'REJECTED' }; }

  const next = c.approvals.filter((a) => a.sequence > current.sequence)[0];
  if (next) { await prisma.attendanceCorrectionRequest.update({ where: { id: correctionId }, data: { status: STAGE_STATUS[next.stage] } }); return { status: STAGE_STATUS[next.stage] }; }

  // Final approval — apply the correction. Original values remain on the correction row.
  await prisma.attendanceCorrectionRequest.update({ where: { id: correctionId }, data: { status: 'APPROVED' } });
  await computeAndUpsert(c.companyId, c.employeeId, c.record.workDate, {
    clockIn: c.requestedClockIn || c.record.clockIn, clockOut: c.requestedClockOut || c.record.clockOut,
    dayTypeOverride: c.requestedStatus && ['HOLIDAY', 'WEEKEND', 'OFF_DAY'].includes(c.requestedStatus) ? c.requestedStatus : undefined,
    source: c.record.source, remarks: `Corrected: ${c.reason}`,
  }, userId);
  return { status: 'APPROVED', applied: true };
}

export { STAGE_STATUS };
