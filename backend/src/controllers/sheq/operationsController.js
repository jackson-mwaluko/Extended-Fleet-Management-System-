import prisma from '../../config/prisma.js';
import { syncDispatchHold, setDispatchHold } from '../../services/sheq/dispatchHold.service.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { canAccessCompany, accessibleCompanyIds, resolveWriteCompanyId } from '../../utils/companyScope.js';
import { notify } from '../../services/notification.service.js';
import { eventWhen, userIdsFor } from '../../services/sheq/sheqEventNotice.service.js';
import { logActivity } from '../../utils/activity.js';
import { canTransition, nextSheqNumber, slaTargets } from '../../services/sheq/report.service.js';
import { sheqClosurePrecheck } from '../../services/operationalFlow.service.js';
import { assertCompanyUser, assertCompanyRecord, assertSiteDepartment } from '../../services/sheq/referenceValidation.service.js';

async function loadReport(id, user) {
  const report = await prisma.serviceReport.findUnique({ where: { id } });
  if (!report) throw ApiError.notFound('SHEQ case not found');
  if (!(await canAccessCompany(user, report.companyId))) throw ApiError.forbidden('No access to this company');
  return report;
}

async function history(report, toStatus, userId, reason) {
  await prisma.serviceReportStatusHistory.create({ data: { reportId: report.id, fromStatus: report.status, toStatus, byUserId: userId, reason: reason || null } });
}

async function notifyReporter(report, { title, message, email = false } = {}) {
  if (!report?.reporterId) return;
  await notify({
    userId: report.reporterId,
    type: 'SYSTEM',
    title: title || `Update on ${report.reportNumber}`,
    message: message || 'Your reported issue has been updated.',
    link: `/issues/${report.id}`,
    email,
  }).catch(() => {});
}

const RESPONSE_TYPES = new Set(['ACKNOWLEDGEMENT', 'PUBLIC_RESPONSE', 'INTERNAL_NOTE', 'IMMEDIATE_ACTION', 'REQUEST_INFORMATION', 'FIELD_UPDATE', 'MANAGEMENT_DIRECTION', 'ESCALATION', 'RESOLUTION_NOTE']);
const RESPONSE_AUDIENCES = new Set(['REPORTER', 'INTERNAL', 'MANAGEMENT']);

const statusTimes = (status, report = {}) => {
  const now = new Date();
  if (status === 'ACKNOWLEDGED') return { acknowledgedAt: now };
  if (status === 'CONTAINED') return { containedAt: now };
  if (status === 'RESOLVED') return { resolvedAt: now };
  if (status === 'CLOSED') return { closedAt: now };
  if (status === 'REOPENED') return {
    closedAt: null, resolvedAt: null, slaResolveBy: slaTargets(report.severity).slaResolveBy,
    slaResolveEscalatedAt: null, slaResolveRemindedAt: null,
  };
  return {};
};

// POST /sheq/reports/:id/take — officer takes ownership from the unassigned desk.
export const takeCase = asyncHandler(async (req, res) => {
  const report = await loadReport(req.params.id, req.user);
  if (report.assignedToId && report.assignedToId !== req.user.id && req.user.role !== 'SHEQ_MANAGER' && req.user.role !== 'SUPER_ADMIN') {
    throw ApiError.conflict('This case is already assigned to another officer');
  }
  const nextStatus = ['SUBMITTED', 'ACKNOWLEDGED'].includes(report.status) ? 'ASSIGNED' : report.status;
  const assignmentChanged = report.assignedToId !== req.user.id;
  // Take it in one conditional write: an officer only wins an unassigned case
  // (or one already theirs), and nobody's status change is overwritten.
  const canReassign = req.user.role === 'SHEQ_MANAGER' || req.user.role === 'SUPER_ADMIN';
  const taken = await prisma.serviceReport.updateMany({
    where: { id: report.id, status: report.status, ...(canReassign ? {} : { OR: [{ assignedToId: null }, { assignedToId: req.user.id }] }) },
    data: {
      assignedToId: req.user.id, managerId: report.managerId || req.user.id, status: nextStatus,
      ...(report.status === 'SUBMITTED' && !report.acknowledgedAt ? { acknowledgedAt: new Date() } : {}),
    },
  });
  if (taken.count !== 1) throw ApiError.conflict('This case was just taken or changed by another officer. Refresh and try again.');
  const updated = await prisma.serviceReport.findUnique({ where: { id: report.id } });
  if (nextStatus !== report.status) await history(report, nextStatus, req.user.id, 'Case taken from SHEQ desk');
  await syncDispatchHold(report.id, req.user.id);
  if ((assignmentChanged || nextStatus !== report.status) && report.reporterId && report.reporterId !== req.user.id) {
    const assigneeName = [req.user.firstName, req.user.lastName].filter(Boolean).join(' ') || 'a SHEQ team member';
    await notifyReporter(report, {
      title: `Your issue ${report.reportNumber} has been assigned`,
      message: `${assigneeName} has taken responsibility for your reported issue${nextStatus !== report.status ? ' and the status is now assigned' : ''}.`,
    });
  }
  await logActivity({ userId: req.user.id, action: 'SHEQ_TAKE_CASE', entity: 'ServiceReport', entityId: report.id, metadata: { reportNumber: report.reportNumber }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// POST /sheq/reports/:id/respond — structured desk response + optional workflow move.
export const respondCase = asyncHandler(async (req, res) => {
  const report = await loadReport(req.params.id, req.user);
  const body = String(req.body.body || '').trim();
  if (!body) throw ApiError.badRequest('Response body is required');
  const audience = String(req.body.audience || 'REPORTER').toUpperCase();
  const type = String(req.body.type || (audience === 'INTERNAL' ? 'INTERNAL_NOTE' : 'PUBLIC_RESPONSE')).toUpperCase();
  const toStatus = req.body.toStatus ? String(req.body.toStatus).toUpperCase() : null;

  if (!RESPONSE_AUDIENCES.has(audience)) throw ApiError.badRequest('Invalid SHEQ response audience');
  if (!RESPONSE_TYPES.has(type)) throw ApiError.badRequest('Invalid SHEQ response type');
  if (toStatus && !canTransition(report.status, toStatus)) throw ApiError.badRequest(`Cannot move ${report.status} → ${toStatus}`);
  if (['REJECTED', 'REOPENED', 'CANCELLED', 'WAITING_REPORTER'].includes(toStatus) && !req.body.reason) throw ApiError.badRequest('A reason is required for this status');

  let effectiveStatus = toStatus || report.status;
  if (!toStatus && type === 'ACKNOWLEDGEMENT' && report.status === 'SUBMITTED') effectiveStatus = 'ACKNOWLEDGED';
  const willTransition = effectiveStatus !== report.status;

  const result = await prisma.$transaction(async (tx) => {
    // Lock the case, confirm nobody moved it since we validated the
    // transition, and run the closure gate under the lock.
    await tx.$executeRaw`SELECT id FROM "ServiceReport" WHERE id = ${report.id} FOR UPDATE`;
    const current = await tx.serviceReport.findUnique({ where: { id: report.id }, select: { status: true } });
    if (current?.status !== report.status) throw ApiError.conflict(`This case was just moved to ${current?.status} by someone else. Refresh and try again.`);
    if (toStatus === 'CLOSED') {
      const check = await sheqClosurePrecheck({ companyId: report.companyId, reportId: report.id });
      if (!check.eligible) {
        const failed = check.checks.filter((item) => !item.passed).map((item) => `${item.label}: ${item.reason}`).join(' | ');
        throw ApiError.badRequest(`SHEQ closure readiness ${check.score} passed. ${failed}`);
      }
    }
    const response = await tx.sheqCaseResponse.create({ data: {
      reportId: report.id, type, audience, body, actionTaken: req.body.actionTaken || null,
      authorId: req.user.id, statusAfter: effectiveStatus,
    } });
    // Public responses are mirrored into the unified comment stream so the
    // original reporter sees the same conversation from My Reported Issues.
    if (audience === 'REPORTER') await tx.serviceReportComment.create({ data: { reportId: report.id, authorId: req.user.id, body, isInternal: false } });
    else if (audience === 'INTERNAL') await tx.serviceReportComment.create({ data: { reportId: report.id, authorId: req.user.id, body, isInternal: true } });

  const data = {
    lastResponseAt: new Date(),
    ...(willTransition ? { status: effectiveStatus, ...statusTimes(effectiveStatus, report) } : {}),
    ...(willTransition && report.status === 'SUBMITTED' && !report.acknowledgedAt ? { acknowledgedAt: new Date() } : {}),
  };
    if (req.body.actionTaken && !report.immediateAction) data.immediateAction = String(req.body.actionTaken).slice(0, 4000);
    return { response, report: await tx.serviceReport.update({ where: { id: report.id }, data }) };
  }, { timeout: 20000 });

  if (willTransition) await history(report, effectiveStatus, req.user.id, req.body.reason || `SHEQ desk response: ${type}`);
  if (willTransition) await syncDispatchHold(report.id, req.user.id);
  if (report.reporterId && report.reporterId !== req.user.id) {
    if (willTransition) {
      const prettyStatus = String(effectiveStatus).replace(/_/g, ' ').toLowerCase();
      await notifyReporter(report, {
        title: `Issue ${report.reportNumber} is now ${prettyStatus}`,
        message: audience === 'REPORTER' ? `Status changed to ${prettyStatus}. ${body.slice(0, 150)}` : `Status changed from ${String(report.status).replace(/_/g, ' ').toLowerCase()} to ${prettyStatus}.`,
        email: ['RESOLVED', 'CLOSED'].includes(effectiveStatus),
      });
    } else if (audience === 'REPORTER') {
      await notifyReporter(report, { title: `Update on ${report.reportNumber}`, message: body.slice(0, 180) });
    }
  }
  await logActivity({ userId: req.user.id, action: 'SHEQ_RESPOND', entity: 'ServiceReport', entityId: report.id, metadata: { type, audience, status: effectiveStatus }, ipAddress: req.ip });
  res.json({ success: true, data: result });
});

// POST /sheq/reports/:id/escalate — raises priority and alerts SHEQ management.
export const escalateCase = asyncHandler(async (req, res) => {
  const report = await loadReport(req.params.id, req.user);
  const reason = String(req.body.reason || '').trim();
  if (!reason) throw ApiError.badRequest('Escalation reason is required');
  const severity = req.body.severity && ['MINOR', 'MODERATE', 'SERIOUS', 'CRITICAL'].includes(req.body.severity) ? req.body.severity : report.severity;
  const result = await prisma.$transaction(async (tx) => {
    const updated = await tx.serviceReport.update({ where: { id: report.id }, data: { escalationLevel: { increment: 1 }, severity, urgency: severity === 'CRITICAL' ? 'CRITICAL' : report.urgency, lastResponseAt: new Date() } });
    await tx.sheqCaseResponse.create({ data: { reportId: report.id, type: 'ESCALATION', audience: 'MANAGEMENT', body: reason, authorId: req.user.id, statusAfter: report.status } });
    await tx.serviceReportComment.create({ data: { reportId: report.id, authorId: req.user.id, body: `Escalated to management: ${reason}`, isInternal: false } });
    return updated;
  });

  // Escalating to SERIOUS/CRITICAL puts the truck on hold.
  await syncDispatchHold(report.id, req.user.id);
  const recipients = await prisma.user.findMany({ where: { companyId: report.companyId, isActive: true, role: { in: ['SHEQ_MANAGER', 'GENERAL_MANAGER', 'GCEO', 'SUPER_ADMIN'] } }, select: { id: true } }).catch(() => []);
  await Promise.all(recipients.map((u) => notify({ userId: u.id, type: 'SHEQ', title: `Escalated ${report.reportNumber}`, message: reason.slice(0, 180), link: `/sheq/cases/${report.id}`, email: severity === 'CRITICAL' }).catch(() => {})));
  await logActivity({ userId: req.user.id, action: 'SHEQ_ESCALATE', entity: 'ServiceReport', entityId: report.id, metadata: { level: result.escalationLevel, severity }, ipAddress: req.ip });
  res.json({ success: true, data: result });
});

// GET /sheq/actions?scope=mine|team
export const listActions = asyncHandler(async (req, res) => {
  const ids = await accessibleCompanyIds(req.user);
  const where = ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
  if (req.query.scope === 'mine') where.responsibleUserId = req.user.id;
  if (req.query.status) where.status = req.query.status;
  const rows = await prisma.correctiveAction.findMany({ where, orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }], take: 300 });
  res.json({ success: true, data: rows });
});

function addFrequency(date, frequency) {
  const d = new Date(date);
  if (frequency === 'DAILY') d.setDate(d.getDate() + 1);
  else if (frequency === 'WEEKLY') d.setDate(d.getDate() + 7);
  else if (frequency === 'MONTHLY') d.setMonth(d.getMonth() + 1);
  else if (frequency === 'QUARTERLY') d.setMonth(d.getMonth() + 3);
  else if (frequency === 'SEMI_ANNUAL') d.setMonth(d.getMonth() + 6);
  else d.setFullYear(d.getFullYear() + 1);
  return d;
}

// GET/POST /sheq/inspection-schedules
export const listInspectionSchedules = asyncHandler(async (req, res) => {
  const ids = await accessibleCompanyIds(req.user);
  const where = ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
  const rows = await prisma.sheqInspectionSchedule.findMany({ where, orderBy: { nextDueAt: 'asc' }, take: 300 });
  res.json({ success: true, data: rows });
});

export const createInspectionSchedule = asyncHandler(async (req, res) => {
  const companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: req.body.companyId, actingCompanyId: req.actingCompanyId, required: true });
  if (!req.body.name || !req.body.inspectionType || !req.body.nextDueAt) throw ApiError.badRequest('name, inspectionType and nextDueAt are required');
  if (req.body.templateId) {
    const template = await prisma.inspectionTemplate.findFirst({ where: { id: req.body.templateId, isActive: true, OR: [{ companyId }, { companyId: null }] }, select: { id: true } });
    if (!template) throw ApiError.badRequest('Inspection template was not found in this company');
  }
  await assertSiteDepartment(companyId, { siteId: req.body.siteId });
  await assertCompanyUser(req.body.responsibleId, companyId, 'Inspection owner');
  const row = await prisma.sheqInspectionSchedule.create({ data: {
    companyId, name: req.body.name, inspectionType: req.body.inspectionType, templateId: req.body.templateId || null,
    siteId: req.body.siteId || null, location: req.body.location || null, responsibleId: req.body.responsibleId || null,
    frequency: req.body.frequency || 'MONTHLY', nextDueAt: new Date(req.body.nextDueAt), notes: req.body.notes || null, createdById: req.user.id,
  } });
  res.status(201).json({ success: true, data: row });
});

// POST /sheq/inspection-schedules/run — generates due Inspection rows once.
export const runInspectionSchedules = asyncHandler(async (req, res) => {
  const ids = await accessibleCompanyIds(req.user);
  const scope = ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
  const now = new Date();
  const due = await prisma.sheqInspectionSchedule.findMany({ where: { ...scope, isActive: true, nextDueAt: { lte: now } }, take: 200 });
  const created = [];
  for (const s of due) {
    // Claim this due date first: a second run at the same moment finds the
    // schedule already advanced and generates nothing for it.
    const row = await prisma.$transaction(async (tx) => {
      const claimed = await tx.sheqInspectionSchedule.updateMany({ where: { id: s.id, nextDueAt: s.nextDueAt }, data: { lastGeneratedAt: now, nextDueAt: addFrequency(s.nextDueAt, s.frequency) } });
      if (claimed.count !== 1) return null;
      const inspectionNumber = await nextSheqNumber('INSP');
      return tx.inspection.create({ data: {
        inspectionNumber, companyId: s.companyId, templateId: s.templateId, inspectionType: s.inspectionType,
        siteId: s.siteId, location: s.location, inspectorId: s.responsibleId, scheduledFor: s.nextDueAt,
        status: 'SCHEDULED', notes: `Generated from recurring schedule: ${s.name}`, createdById: req.user.id,
      } });
    });
    if (row) created.push(row);
  }
  res.json({ success: true, data: { generated: created.length, inspections: created } });
});

// GET/POST /sheq/toolbox-talks and attendance.
export const listToolboxTalks = asyncHandler(async (req, res) => {
  const ids = await accessibleCompanyIds(req.user);
  const where = ids === 'ALL' ? {} : { companyId: { in: ids.length ? ids : ['__none__'] } };
  if (req.query.status) where.status = req.query.status;
  const rows = await prisma.sheqToolboxTalk.findMany({ where, include: { _count: { select: { attendance: { where: { confirmedAt: { not: null } } } } }, attendance: { select: { recognitionSentAt: true, confirmedAt: true } } }, orderBy: [{ scheduledFor: 'desc' }, { createdAt: 'desc' }], take: 300 });
  res.json({ success: true, data: rows });
});

export const getToolboxTalk = asyncHandler(async (req, res) => {
  const talk = await prisma.sheqToolboxTalk.findUnique({ where: { id: req.params.id }, include: { attendance: { orderBy: { createdAt: 'asc' } } } });
  if (!talk) throw ApiError.notFound('Toolbox talk not found');
  if (!(await canAccessCompany(req.user, talk.companyId))) throw ApiError.forbidden('No access to this company');
  res.json({ success: true, data: talk });
});

export const createToolboxTalk = asyncHandler(async (req, res) => {
  const companyId = await resolveWriteCompanyId(req.user, { bodyCompanyId: req.body.companyId, actingCompanyId: req.actingCompanyId, required: true });
  if (!req.body.topic) throw ApiError.badRequest('topic is required');
  await assertSiteDepartment(companyId, req.body);
  const speakerUserIds = [...new Set(req.body.speakerUserIds || [])];
  for (const userId of speakerUserIds) await assertCompanyUser(userId, companyId, 'Speaker');
  await assertCompanyUser(req.body.conductedById || speakerUserIds[0] || req.user.id, companyId, 'Talk leader');
  // Invited attendees: stored as attendance rows without confirmedAt until marked present.
  const inviteeEmployeeIds = [...new Set(req.body.inviteeEmployeeIds || [])];
  const inviteeDriverIds = [...new Set(req.body.inviteeDriverIds || [])];
  for (const id of inviteeEmployeeIds) await assertCompanyRecord(prisma.employee, id, companyId, 'Invited attendee');
  for (const id of inviteeDriverIds) await assertCompanyRecord(prisma.driverProfile, id, companyId, 'Invited driver');
  const row = await prisma.sheqToolboxTalk.create({ data: {
    attendance: { create: [
      ...inviteeEmployeeIds.map((employeeId) => ({ employeeId, confirmedAt: null })),
      ...inviteeDriverIds.map((driverId) => ({ driverId, confirmedAt: null })),
    ] },
    talkNumber: await nextSheqNumber('TT'), companyId, topic: req.body.topic, category: req.body.category || null,
    siteId: req.body.siteId || null, location: req.body.location || null, departmentId: req.body.departmentId || null,
    scheduledFor: req.body.scheduledFor ? new Date(req.body.scheduledFor) : null, conductedAt: req.body.conductedAt ? new Date(req.body.conductedAt) : null,
    speakerName: req.body.speakerName || null,
    speakerUserIds, conductedById: req.body.conductedById || speakerUserIds[0] || req.user.id, status: req.body.status || 'PLANNED', summary: req.body.summary || null, createdById: req.user.id,
  } });
  const when = row.scheduledFor ? ` on ${eventWhen(row.scheduledFor)}${row.location ? ` at ${row.location}` : ''}` : '';
  await Promise.all(speakerUserIds.map((userId) => notify({ userId, type: 'SHEQ', title: 'You have been selected as a toolbox talk speaker', message: `You have been selected to speak at ${row.topic}${when}.`, link: '/sheq/toolbox-talks' }).catch(() => null)));
  if (inviteeEmployeeIds.length || inviteeDriverIds.length) {
    const invitees = (await userIdsFor({ employeeIds: inviteeEmployeeIds, driverIds: inviteeDriverIds })).filter((u) => !speakerUserIds.includes(u));
    await Promise.all(invitees.map((userId) => notify({ userId, type: 'SHEQ', title: 'You are invited to a toolbox talk', message: `${row.topic}${when}.${row.scheduledFor ? ' You will get a reminder the day before.' : ''}`, link: '/sheq/toolbox-talks' }).catch(() => null)));
  }
  res.status(201).json({ success: true, data: row });
});

export const addToolboxAttendance = asyncHandler(async (req, res) => {
  const talk = await prisma.sheqToolboxTalk.findUnique({ where: { id: req.params.id } });
  if (!talk) throw ApiError.notFound('Toolbox talk not found');
  if (!(await canAccessCompany(req.user, talk.companyId))) throw ApiError.forbidden('No access to this company');
  const rows = (Array.isArray(req.body.attendees) ? req.body.attendees : [req.body]).slice(0, 500)
    .filter((a) => a.employeeId || a.driverId || a.attendeeName);
  for (const a of rows) {
    await assertCompanyRecord(prisma.employee, a.employeeId, talk.companyId, 'Attendee');
    await assertCompanyRecord(prisma.driverProfile, a.driverId, talk.companyId, 'Driver attendee');
  }
  // Lock the talk while matching invitations, so two people marking the same
  // invitee present at once confirm one row instead of adding a duplicate.
  const created = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "SheqToolboxTalk" WHERE id = ${talk.id} FOR UPDATE`;
    const out = [];
    for (const a of rows) {
      const confirmedAt = a.confirmedAt ? new Date(a.confirmedAt) : new Date();
      const invited = (a.employeeId || a.driverId) ? await tx.sheqToolboxAttendance.findFirst({ where: { toolboxTalkId: talk.id, confirmedAt: null, ...(a.employeeId ? { employeeId: a.employeeId } : { driverId: a.driverId }) } }) : null;
      out.push(invited
        ? await tx.sheqToolboxAttendance.update({ where: { id: invited.id }, data: { confirmedAt, signatureKey: a.signatureKey || invited.signatureKey } })
        : await tx.sheqToolboxAttendance.create({ data: { toolboxTalkId: talk.id, employeeId: a.employeeId || null, driverId: a.driverId || null, attendeeName: a.attendeeName || null, confirmedAt, signatureKey: a.signatureKey || null } }));
    }
    return out;
  }, { timeout: 30000 });
  res.status(201).json({ success: true, data: created });
});

export const completeToolboxTalk = asyncHandler(async (req, res) => {
  const talk = await prisma.sheqToolboxTalk.findUnique({ where: { id: req.params.id } });
  if (!talk) throw ApiError.notFound('Toolbox talk not found');
  if (!(await canAccessCompany(req.user, talk.companyId))) throw ApiError.forbidden('No access to this company');
  const updated = await prisma.sheqToolboxTalk.update({ where: { id: talk.id }, data: { status: 'COMPLETED', conductedAt: req.body.conductedAt ? new Date(req.body.conductedAt) : new Date(), summary: req.body.summary ?? talk.summary, ...(Array.isArray(req.body.photoKeys) ? { photoKeys: req.body.photoKeys.slice(0, 20) } : {}) } });
  res.json({ success: true, data: updated });
});

export const recognizeToolboxAttendees = asyncHandler(async (req, res) => {
  const talk = await prisma.sheqToolboxTalk.findUnique({ where: { id: req.params.id } });
  if (!talk) throw ApiError.notFound('Toolbox talk not found');
  if (!(await canAccessCompany(req.user, talk.companyId))) throw ApiError.forbidden('No access to this company');
  if (talk.status !== 'COMPLETED') throw ApiError.badRequest('Complete the toolbox talk before recognizing attendees');
  // Only people who actually attended (invitees have no confirmedAt until marked present).
  const attendance = await prisma.sheqToolboxAttendance.findMany({ where: { toolboxTalkId: talk.id, recognitionSentAt: null, confirmedAt: { not: null } } });
  const employeeIds = [...new Set(attendance.map((a) => a.employeeId).filter(Boolean))];
  const driverIds = [...new Set(attendance.map((a) => a.driverId).filter(Boolean))];
  const drivers = driverIds.length ? await prisma.driverProfile.findMany({ where: { id: { in: driverIds }, companyId: talk.companyId }, select: { id: true, employeeId: true } }) : [];
  const targetEmployeeIds = [...new Set([...employeeIds, ...drivers.map((d) => d.employeeId).filter(Boolean)])];
  const employees = targetEmployeeIds.length ? await prisma.employee.findMany({ where: { id: { in: targetEmployeeIds }, companyId: talk.companyId }, select: { id: true, userId: true } }) : [];
  const employeeUser = new Map(employees.map((e) => [e.id, e.userId]));
  const driverEmployee = new Map(drivers.map((d) => [d.id, d.employeeId]));
  const rowsByUser = new Map();
  for (const attendee of attendance) {
    const employeeId = attendee.employeeId || driverEmployee.get(attendee.driverId);
    const userId = employeeId ? employeeUser.get(employeeId) : null;
    if (userId) rowsByUser.set(userId, [...(rowsByUser.get(userId) || []), attendee.id]);
  }
  let sent = 0;
  for (const [userId, attendanceIds] of rowsByUser) {
    // Claim the rows before notifying, so two clicks can't thank someone twice.
    const sentAt = new Date();
    const claimed = await prisma.sheqToolboxAttendance.updateMany({ where: { id: { in: attendanceIds }, recognitionSentAt: null }, data: { recognitionSentAt: sentAt } });
    if (!claimed.count) continue;
    const notification = await notify({ userId, type: 'SHEQ', title: 'Thank you for taking part', message: `Thank you for attending ${talk.topic}. Your participation and commitment to safety are recognized.`, link: '/sheq/toolbox-talks' }).catch(() => null);
    if (!notification) {
      // Not delivered: release the claim so a later run can retry.
      await prisma.sheqToolboxAttendance.updateMany({ where: { id: { in: attendanceIds }, recognitionSentAt: sentAt }, data: { recognitionSentAt: null } }).catch(() => {});
      continue;
    }
    sent += 1;
  }
  res.json({ success: true, data: { notified: sent, skipped: attendance.length - [...rowsByUser.values()].flat().length } });
});

export default { takeCase, respondCase, escalateCase, listActions, listInspectionSchedules, createInspectionSchedule, runInspectionSchedules, listToolboxTalks, getToolboxTalk, createToolboxTalk, addToolboxAttendance, completeToolboxTalk, recognizeToolboxAttendees };

// POST /sheq/reports/:id/dispatch-hold { hold, reason, includeTrailer, includeDriver }
// SHEQ decides on any case whether its truck (and crew) may take new trips.
export const setCaseDispatchHold = asyncHandler(async (req, res) => {
  const report = await loadReport(req.params.id, req.user);
  const hold = req.body.hold === true || req.body.hold === 'true';
  const updated = await setDispatchHold(report.id, {
    hold, reason: req.body.reason, includeTrailer: req.body.includeTrailer !== false, includeDriver: !!req.body.includeDriver,
  }, req.user);
  const reason = String(req.body.reason || '').trim();
  await prisma.serviceReportComment.create({ data: {
    reportId: report.id, authorId: req.user.id, isInternal: true,
    body: hold ? `Truck blocked from new trips: ${reason}` : `Truck released for new trips: ${reason}`,
  } }).catch(() => {});
  await logActivity({ userId: req.user.id, action: hold ? 'SHEQ_DISPATCH_HOLD' : 'SHEQ_DISPATCH_RELEASE', entity: 'ServiceReport', entityId: report.id, metadata: { reason, vehicleId: updated.heldVehicleId, trailerId: updated.heldTrailerId, driverId: updated.heldDriverId }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

