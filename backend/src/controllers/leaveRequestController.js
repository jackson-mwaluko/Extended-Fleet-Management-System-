import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import { notify } from '../services/notification.service.js';
import { ROLE_RANK } from '../middleware/rbac.js';
import { roleHasPermission } from '../config/permissions.js';
import { canAccessEmployee } from '../utils/hrScope.js';
import { leaveRequestScopeWhere, rangesOverlap, startsInThePast, PAST_LEAVE_MESSAGE } from '../utils/leaveScope.js';
import { calculateLeave } from '../services/leaveCalc.service.js';
import { resolvePolicy, checkStaticEligibility } from '../services/leavePolicy.service.js';
import { recomputeBalance, leaveYearOf } from '../services/leaveBalance.service.js';
import { buildApprovalChain, statusForStage, activeDelegateUserId } from '../services/leaveWorkflow.service.js';
import { managerStepApprover } from '../services/leaveApprover.service.js';
import { notifyPendingApprover } from '../services/leaveNotify.service.js';
import { createLeaveHandoverDraft } from '../services/fleet/handover.service.js';
import { syncDriverLeaveSoon } from '../services/hr/leaveFleetSync.service.js';
import { buildListWorkbook, firstCompanyName, sendWorkbook } from '../utils/exporter.js';
import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { storePrivateFile, readPrivateFile } from '../services/storage.service.js';

/* ── Supporting documents ──────────────────────────────────────────────────
 * The file is uploaded first (private storage) and the request then names it.
 * The upload hands back a token bound to the uploader, so a request can only
 * attach a file its own applicant (or the HR user acting for them) uploaded.
 */
const ATTACHMENT_MAX = 10 * 1024 * 1024;
export const attachmentToken = (userId, key) => crypto.createHmac('sha256', String(env.jwt?.accessSecret || 'leave')).update(`leave-attachment:${userId}:${key}`).digest('hex');
const tokenOk = (userId, key, token) => {
  if (!key || !token) return false;
  const want = Buffer.from(attachmentToken(userId, key));
  const got = Buffer.from(String(token));
  return want.length === got.length && crypto.timingSafeEqual(want, got);
};
export const attachmentPath = (requestId) => `/leave/requests/${requestId}/attachment`;

const ACTIVE_STATUSES = ['SUBMITTED', 'PENDING_MANAGER', 'PENDING_HR', 'PENDING_FINAL_APPROVAL', 'APPROVED'];

const requestInclude = {
  leaveType: { select: { id: true, name: true, colorHex: true, isPaid: true } },
  employee: { select: { id: true, employeeNo: true, firstName: true, lastName: true, departmentId: true, userId: true, companyId: true } },
  actingEmployee: { select: { id: true, firstName: true, lastName: true } },
  approvals: { orderBy: { sequence: 'asc' } },
  days: { orderBy: { date: 'asc' } },
  cancellation: true,
  recall: true,
};

async function nextLeaveNumber() {
  const count = await prisma.leaveRequest.count();
  return `LR-${String(count + 1).padStart(5, '0')}`;
}

// Resolve the employee the request is for: an explicit employeeId (staff only,
// access-checked) or the caller's own linked employee record.
async function resolveTargetEmployee(req) {
  if (req.body.employeeId && (roleHasPermission(req.user.role, 'leave.hr.manage') || ROLE_RANK[req.user.role] >= ROLE_RANK.ICT_ADMIN)) {
    const emp = await prisma.employee.findFirst({ where: { id: req.body.employeeId, deletedAt: null } });
    if (!emp) throw ApiError.notFound('Employee not found');
    if (!(await canAccessEmployee(req.user, emp))) throw ApiError.forbidden('You cannot act for this employee');
    return emp;
  }
  const own = await prisma.employee.findFirst({ where: { userId: req.user.id, deletedAt: null } });
  if (!own) throw ApiError.badRequest('Your account has no employee record; leave cannot be applied for.');
  return own;
}

// Build approvals, set status, and notify. Runs inside a transaction client.
async function runSubmission(tx, request, employee, policy) {
  const chain = buildApprovalChain(policy);

  if (!chain.length) {
    // No approval required → straight to APPROVED.
    await tx.leaveRequest.update({ where: { id: request.id }, data: { status: 'APPROVED', currentStage: null, submittedAt: new Date(), decidedAt: new Date() } });
    return 'APPROVED';
  }

  // Resolve the manager approver (with self-approval / delegation handling).
  // The line manager, else the head of the employee's department.
  const managerUser = await managerStepApprover(employee);
  const delegate = managerUser ? await activeDelegateUserId(managerUser, { companyId: employee.companyId, leaveTypeId: request.leaveTypeId, departmentId: employee.departmentId }) : null;

  const dueHours = policy?.approvalSlaHours || null;
  const dueAt = dueHours ? new Date(Date.now() + dueHours * 3600000) : null;

  for (const step of chain) {
    let approverId = null;
    if (step.stage === 'MANAGER') approverId = delegate || managerUser;      // may equal requester → guarded at approve time
    else if (step.stage === 'FINAL_APPROVAL') approverId = policy?.finalApproverId || null;
    // HR stage: any holder of leave.hr.manage can action it (approverId null).
    await tx.leaveApproval.create({
      data: { leaveRequestId: request.id, stage: step.stage, sequence: step.sequence, status: 'PENDING', approverId, dueAt },
    });
  }

  const firstStage = chain[0].stage;
  await tx.leaveRequest.update({
    where: { id: request.id },
    data: { status: statusForStage(firstStage), currentStage: firstStage, submittedAt: new Date() },
  });
  return statusForStage(firstStage);
}

// POST /api/leave/requests
export const applyLeave = asyncHandler(async (req, res) => {
  const employee = await resolveTargetEmployee(req);
  const { leaveTypeId, startDate, endDate, startPeriod = 'FULL_DAY', endPeriod = 'FULL_DAY', submit = true } = req.body;

  if (new Date(endDate) < new Date(startDate)) throw ApiError.badRequest('End date cannot be before start date.');
  if (startsInThePast(startDate)) throw ApiError.badRequest(PAST_LEAVE_MESSAGE);

  const leaveType = await prisma.leaveType.findFirst({ where: { id: leaveTypeId, deletedAt: null } });
  if (!leaveType) throw ApiError.notFound('Leave type not found');

  const policy = await resolvePolicy(employee, leaveTypeId);

  // Static eligibility (gender, probation, notice, eligibility flag).
  const violations = checkStaticEligibility({ employee, policy, startDate });

  // Half-day allowance.
  const usesHalfDay = startPeriod !== 'FULL_DAY' || endPeriod !== 'FULL_DAY';
  if (usesHalfDay && policy && policy.allowHalfDay === false) violations.push('Half-day requests are not allowed for this leave type.');

  // Day calculation (excludes weekends & public holidays per calendar/policy).
  const { days, totalDays } = await calculateLeave({ companyId: employee.companyId, start: startDate, end: endDate, startPeriod, endPeriod, policy });
  if (totalDays <= 0) violations.push('The selected dates contain no working days.');
  if (policy?.minRequestDays && totalDays < Number(policy.minRequestDays)) violations.push(`Minimum request is ${policy.minRequestDays} day(s).`);
  if (policy?.maxConsecutiveDays && totalDays > policy.maxConsecutiveDays) violations.push(`Maximum is ${policy.maxConsecutiveDays} consecutive day(s).`);

  // An uploaded file must come with the token its upload returned.
  const attachedKey = req.body.supportingDocKey || null;
  if (attachedKey && !tokenOk(req.user.id, attachedKey, req.body.supportingDocToken)) throw ApiError.badRequest('The attachment could not be verified. Upload it again.');

  // Supporting document requirement.
  if (policy?.requiresDocument) {
    const threshold = policy.documentRequiredAfterDays || 0;
    if (totalDays > threshold && !req.body.supportingDocUrl && !attachedKey) violations.push('A supporting document is required for this leave.');
  }

  // Overlap prevention.
  const overlaps = await prisma.leaveRequest.findMany({
    where: { employeeId: employee.id, deletedAt: null, status: { in: ACTIVE_STATUSES } },
    select: { id: true, startDate: true, endDate: true, number: true },
  });
  const clash = overlaps.find((o) => rangesOverlap(startDate, endDate, o.startDate, o.endDate));
  if (clash) throw ApiError.conflict(`This overlaps an existing request (${clash.number || clash.id}).`);

  // Balance sufficiency (paid types without negative allowance).
  const year = leaveYearOf(startDate);
  if (policy && Number(policy.entitledDays) > 0 && !policy.allowNegativeBalance) {
    const bal = await recomputeBalance(prisma, { companyId: employee.companyId, employeeId: employee.id, leaveTypeId, year });
    if (Number(bal.available) < totalDays) violations.push(`Insufficient balance: ${bal.available} day(s) available, ${totalDays} requested.`);
  }

  if (violations.length) throw ApiError.badRequest(violations.join(' '));

  // Create the request + its day breakdown.
  const created = await prisma.leaveRequest.create({
    data: {
      number: await nextLeaveNumber(),
      companyId: employee.companyId,
      employeeId: employee.id,
      leaveTypeId,
      policyId: policy?.id || null,
      startDate: new Date(startDate),
      endDate: new Date(endDate),
      startPeriod, endPeriod, totalDays,
      reason: req.body.reason,
      handoverNotes: req.body.handoverNotes,
      actingEmployeeId: req.body.actingEmployeeId || null,
      supportingDocName: req.body.supportingDocName,
      supportingDocUrl: attachedKey ? null : req.body.supportingDocUrl,
      supportingDocKey: attachedKey,
      status: 'DRAFT',
      createdById: req.user.id,
      updatedById: req.user.id,
      days: { create: days.map((d) => ({ date: d.date, period: d.period, dayValue: d.dayValue, isWorkingDay: d.isWorkingDay, isHoliday: d.isHoliday, holidayName: d.holidayName, counted: d.counted })) },
    },
    include: requestInclude,
  });
  if (attachedKey) await prisma.leaveRequest.update({ where: { id: created.id }, data: { supportingDocUrl: attachmentPath(created.id) } });

  let finalStatus = 'DRAFT';
  if (submit) {
    finalStatus = await prisma.$transaction((tx) => runSubmission(tx, created, employee, policy));
    if (finalStatus !== 'APPROVED') await notifyPendingApprover({ request: created, employee, excludeUserId: req.user.id });
    if (created.actingEmployeeId) {
      const acting = await prisma.employee.findUnique({ where: { id: created.actingEmployeeId }, select: { userId: true } });
      if (acting?.userId) await notify({ userId: acting.userId, type: 'LEAVE', title: 'You have been assigned as acting', message: `You are the acting employee for a leave request by ${employee.firstName} ${employee.lastName}.`, link: '/leave/my-requests' });
    }
  }
  if (finalStatus === 'APPROVED') {
    await recomputeBalance(prisma, { companyId: employee.companyId, employeeId: employee.id, leaveTypeId, year });
    await syncDriverLeaveSoon(created.id);
  }

  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'LeaveRequest', entityId: created.id, metadata: { status: finalStatus } });
  const fresh = await prisma.leaveRequest.findUnique({ where: { id: created.id }, include: requestInclude });
  res.status(201).json({ success: true, data: fresh });
});

// GET /api/leave/requests   (scoped: self/team/company)
export const listRequests = asyncHandler(async (req, res) => {
  const scope = await leaveRequestScopeWhere(req.user, req.actingCompanyId);
  const { status, leaveTypeId, employeeId, from, to, mine, page = 1, limit = 25 } = req.query;
  const and = [scope, { deletedAt: null }];
  // ?mine=1 — only the caller's own requests (a manager's scope also covers the team).
  if (mine === '1' || mine === 'true') and.push({ employee: { userId: req.user.id } });
  if (status) and.push({ status });
  if (leaveTypeId) and.push({ leaveTypeId });
  if (employeeId) and.push({ employeeId });
  if (from || to) and.push({ startDate: { ...(from && { gte: new Date(from) }), ...(to && { lte: new Date(to) }) } });
  const where = { AND: and };
  const skip = (Number(page) - 1) * Number(limit);
  const [items, total] = await Promise.all([
    prisma.leaveRequest.findMany({ where, include: requestInclude, orderBy: { createdAt: 'desc' }, skip, take: Number(limit) }),
    prisma.leaveRequest.count({ where }),
  ]);
  res.json({ success: true, data: items, meta: { total, page: Number(page), limit: Number(limit) } });
});

// GET /api/leave/requests/:id
export const getRequest = asyncHandler(async (req, res) => {
  const scope = await leaveRequestScopeWhere(req.user, req.actingCompanyId);
  const request = await prisma.leaveRequest.findFirst({ where: { AND: [scope, { id: req.params.id, deletedAt: null }] }, include: requestInclude });
  if (!request) throw ApiError.notFound('Leave request not found');
  res.json({ success: true, data: request });
});

// POST /api/leave/requests/:id/submit  (submit a draft)
export const submitRequest = asyncHandler(async (req, res) => {
  const request = await prisma.leaveRequest.findFirst({ where: { id: req.params.id, deletedAt: null }, include: { employee: true } });
  if (!request) throw ApiError.notFound('Leave request not found');
  const ownedByCaller = request.employee.userId === req.user.id;
  if (!ownedByCaller && !roleHasPermission(req.user.role, 'leave.hr.manage')) throw ApiError.forbidden('Not permitted');
  if (!['DRAFT', 'RETURNED'].includes(request.status)) throw ApiError.badRequest('Only draft or returned requests can be submitted.');
  // A draft kept until its first day has gone by cannot be sent any more.
  if (startsInThePast(request.startDate)) throw ApiError.badRequest(PAST_LEAVE_MESSAGE);

  const policy = request.policyId ? await prisma.leavePolicy.findUnique({ where: { id: request.policyId } }) : await resolvePolicy(request.employee, request.leaveTypeId);
  const status = await prisma.$transaction((tx) => runSubmission(tx, request, request.employee, policy));
  if (status !== 'APPROVED') await notifyPendingApprover({ request, employee: request.employee, excludeUserId: req.user.id });
  if (status === 'APPROVED') {
    await recomputeBalance(prisma, { companyId: request.companyId, employeeId: request.employeeId, leaveTypeId: request.leaveTypeId, year: leaveYearOf(request.startDate) });
    await createLeaveHandoverDraft(request.id, req.user.id).catch(() => null);
    await syncDriverLeaveSoon(request.id);
  }
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'LeaveRequest', entityId: request.id, metadata: { submitted: true } });
  const fresh = await prisma.leaveRequest.findUnique({ where: { id: request.id }, include: requestInclude });
  res.json({ success: true, data: fresh });
});

// POST /api/leave/requests/:id/cancel
export const cancelRequest = asyncHandler(async (req, res) => {
  const scope = await leaveRequestScopeWhere(req.user, req.actingCompanyId);
  const request = await prisma.leaveRequest.findFirst({ where: { AND: [scope, { id: req.params.id, deletedAt: null }] }, include: { employee: true } });
  if (!request) throw ApiError.notFound('Leave request not found');
  if (['CANCELLED', 'REJECTED', 'RECALLED', 'COMPLETED'].includes(request.status)) throw ApiError.badRequest('This request cannot be cancelled.');

  const refunded = request.status === 'APPROVED' ? request.totalDays : null;
  await prisma.$transaction(async (tx) => {
    await tx.leaveCancellation.create({ data: { companyId: request.companyId, leaveRequestId: request.id, reason: req.body.reason, refundedDays: refunded, cancelledById: req.user.id } });
    await tx.leaveRequest.update({ where: { id: request.id }, data: { status: 'CANCELLED', decidedAt: new Date(), updatedById: req.user.id } });
  });
  await recomputeBalance(prisma, { companyId: request.companyId, employeeId: request.employeeId, leaveTypeId: request.leaveTypeId, year: leaveYearOf(request.startDate) });
  await syncDriverLeaveSoon(request.id); // a cancelled driver leave frees them in Fleet
  if (request.employee.userId) await notify({ userId: request.employee.userId, type: 'LEAVE', title: 'Leave cancelled', message: `Your leave request ${request.number} was cancelled.`, link: '/leave/my-requests' });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'LeaveRequest', entityId: request.id, metadata: { cancelled: true } });
  res.json({ success: true, message: 'Leave request cancelled' });
});

// GET /api/leave/requests/:id/form.xlsx  (approved leave form)
export const downloadForm = asyncHandler(async (req, res) => {
  const scope = await leaveRequestScopeWhere(req.user, req.actingCompanyId);
  const r = await prisma.leaveRequest.findFirst({ where: { AND: [scope, { id: req.params.id, deletedAt: null }] }, include: requestInclude });
  if (!r) throw ApiError.notFound('Leave request not found');

  const rows = [
    { field: 'Request No', value: r.number || r.id },
    { field: 'Employee', value: `${r.employee.firstName} ${r.employee.lastName} (${r.employee.employeeNo})` },
    { field: 'Leave Type', value: r.leaveType.name },
    { field: 'Start', value: r.startDate.toISOString().slice(0, 10) + (r.startPeriod !== 'FULL_DAY' ? ` (${r.startPeriod})` : '') },
    { field: 'End', value: r.endDate.toISOString().slice(0, 10) + (r.endPeriod !== 'FULL_DAY' ? ` (${r.endPeriod})` : '') },
    { field: 'Total Days', value: String(r.totalDays) },
    { field: 'Status', value: r.status },
    { field: 'Acting Employee', value: r.actingEmployee ? `${r.actingEmployee.firstName} ${r.actingEmployee.lastName}` : '—' },
    { field: 'Reason', value: r.reason || '—' },
    { field: 'Handover Notes', value: r.handoverNotes || '—' },
  ];
  const wb = await buildListWorkbook({
    title: `Leave Form ${r.number || ''}`.trim(),
    columns: [{ header: 'Field', key: 'field', width: 22 }, { header: 'Value', key: 'value', width: 50 }],
    rows, companyName: await firstCompanyName(),
  });
  await sendWorkbook(res, wb, `leave-form-${r.number || r.id}.xlsx`);
});

export { ACTIVE_STATUSES, requestInclude, runSubmission };


// POST /api/leave/attachments  (multipart "file") → { key, name, token }
export const uploadAttachment = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('Choose a file to attach.');
  if (req.file.size > ATTACHMENT_MAX) throw ApiError.badRequest('The attachment must be 10 MB or smaller.');
  if (!/\.(pdf|png|jpe?g|webp)$/i.test(req.file.originalname)) throw ApiError.badRequest('Attach a PDF, JPG or PNG file.');
  const stored = await storePrivateFile({ bucket: 'hr-document', buffer: req.file.buffer, originalName: req.file.originalname, mimeType: req.file.mimetype });
  res.status(201).json({ success: true, data: { key: stored.key, name: req.file.originalname, size: req.file.size, token: attachmentToken(req.user.id, stored.key) } });
});

// GET /api/leave/requests/:id/attachment — anyone who can see the request.
export const downloadAttachment = asyncHandler(async (req, res) => {
  const scope = await leaveRequestScopeWhere(req.user, req.actingCompanyId);
  const r = await prisma.leaveRequest.findFirst({ where: { AND: [scope, { id: req.params.id, deletedAt: null }] }, select: { id: true, supportingDocKey: true, supportingDocName: true } });
  if (!r || !r.supportingDocKey) throw ApiError.notFound('No attachment on this request');
  const buffer = await readPrivateFile(r.supportingDocKey);
  if (!buffer) throw ApiError.notFound('The stored file could not be found');
  const name = String(r.supportingDocName || 'attachment').replace(/[^\w.\- ]+/g, '_');
  const ext = name.split('.').pop().toLowerCase();
  res.setHeader('Content-Type', { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }[ext] || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="${name}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(buffer);
});

// POST /api/leave/requests/preview { leaveTypeId?, startDate, endDate, startPeriod?, endPeriod? }
// Working days the request would count (weekends and public holidays left out),
// and the balance left for that type — the same calculation applying uses.
export const previewLeave = asyncHandler(async (req, res) => {
  const employee = await resolveTargetEmployee(req);
  const { leaveTypeId, startDate, endDate, startPeriod = 'FULL_DAY', endPeriod = 'FULL_DAY' } = req.body || {};
  if (!startDate || !endDate) throw ApiError.badRequest('startDate and endDate are required.');
  if (new Date(endDate) < new Date(startDate)) throw ApiError.badRequest('End date cannot be before start date.');
  const policy = leaveTypeId ? await resolvePolicy(employee, leaveTypeId) : null;
  const { days, totalDays } = await calculateLeave({ companyId: employee.companyId, start: startDate, end: endDate, startPeriod, endPeriod, policy });
  let available = null;
  if (leaveTypeId) {
    const bal = await prisma.leaveBalance.findUnique({ where: { employeeId_leaveTypeId_year: { employeeId: employee.id, leaveTypeId, year: leaveYearOf(startDate) } } }).catch(() => null);
    available = bal ? Number(bal.available) : null;
  }
  res.json({
    success: true,
    data: {
      totalDays: Number(totalDays), available, pastStart: startsInThePast(startDate),
      holidays: days.filter((d) => d.isHoliday).map((d) => ({ date: d.date, name: d.holidayName })),
    },
  });
});
