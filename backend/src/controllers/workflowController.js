import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import { canAccessEmployee, hrCompanyScopeWhere } from '../utils/hrScope.js';
import { canAccessCompany } from '../utils/companyScope.js';
import { ONBOARDING_TASKS, OFFBOARDING_TASKS, buildTaskSeed, deriveWorkflowStatus } from '../services/hr.service.js';

const workflowInclude = {
  tasks: { orderBy: { sequence: 'asc' } },
  employee: { select: { id: true, employeeNo: true, firstName: true, lastName: true, companyId: true, departmentId: true, userId: true, status: true } },
};

async function loadEmployeeForWrite(req, employeeId) {
  const employee = await prisma.employee.findFirst({ where: { id: employeeId, deletedAt: null } });
  if (!employee) throw ApiError.notFound('Employee not found');
  if (!(await canAccessEmployee(req.user, employee))) throw ApiError.forbidden('You cannot manage this employee');
  return employee;
}

// Generic list for a workflow delegate scoped by company.
function makeList(delegate, entity) {
  return asyncHandler(async (req, res) => {
    const scope = await hrCompanyScopeWhere(req.user, req.actingCompanyId);
    const where = { AND: [scope, { deletedAt: null, ...(req.query.status && { status: req.query.status }) }] };
    const data = await prisma[delegate].findMany({ where, include: workflowInclude, orderBy: { createdAt: 'desc' } });
    res.json({ success: true, data });
  });
}

function makeGet(delegate) {
  return asyncHandler(async (req, res) => {
    const wf = await prisma[delegate].findUnique({ where: { id: req.params.id }, include: workflowInclude });
    if (!wf || wf.deletedAt) throw ApiError.notFound('Workflow not found');
    if (!(await canAccessEmployee(req.user, wf.employee))) throw ApiError.notFound('Workflow not found');
    res.json({ success: true, data: wf });
  });
}

// PATCH a single task, then roll the parent status up.
function makeUpdateTask(delegate, taskDelegate, entity) {
  return asyncHandler(async (req, res) => {
    const task = await prisma[taskDelegate].findUnique({
      where: { id: req.params.taskId },
      include: { workflow: { include: { employee: true } } },
    });
    if (!task || task.workflowId !== req.params.id) throw ApiError.notFound('Task not found');
    if (!(await canAccessEmployee(req.user, task.workflow.employee))) throw ApiError.forbidden('Not permitted');

    const { status, assigneeId, dueDate, notes } = req.body;
    const patch = {
      ...(status && { status }),
      ...(assigneeId !== undefined && { assigneeId }),
      ...(dueDate && { dueDate: new Date(dueDate) }),
      ...(notes !== undefined && { notes }),
    };
    if (status === 'COMPLETED') { patch.completedAt = new Date(); patch.completedById = req.user.id; }
    await prisma[taskDelegate].update({ where: { id: task.id }, data: patch });

    // Recompute workflow status from all tasks.
    const tasks = await prisma[taskDelegate].findMany({ where: { workflowId: req.params.id } });
    const newStatus = deriveWorkflowStatus(tasks);
    const wfPatch = { status: newStatus, updatedById: req.user.id };
    if (newStatus === 'COMPLETED') wfPatch.completedAt = new Date();
    const wf = await prisma[delegate].update({ where: { id: req.params.id }, data: wfPatch, include: workflowInclude });

    await logActivity({ userId: req.user.id, action: 'UPDATE', entity, entityId: req.params.id, metadata: { taskKey: task.key, status } });
    res.json({ success: true, data: wf });
  });
}

// ── Onboarding ─────────────────────────────────────────
export const listOnboarding = makeList('onboardingWorkflow', 'OnboardingWorkflow');
export const getOnboarding = makeGet('onboardingWorkflow');
export const updateOnboardingTask = makeUpdateTask('onboardingWorkflow', 'onboardingTask', 'OnboardingWorkflow');

export const createOnboarding = asyncHandler(async (req, res) => {
  const employee = await loadEmployeeForWrite(req, req.body.employeeId);
  const companyId = employee.companyId || req.actingCompanyId || null;
  if (companyId && !(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');

  const wf = await prisma.$transaction(async (tx) => {
    const created = await tx.onboardingWorkflow.create({
      data: {
        employeeId: employee.id, companyId,
        status: 'IN_PROGRESS',
        startDate: req.body.startDate ? new Date(req.body.startDate) : new Date(),
        targetCompletionDate: req.body.targetCompletionDate ? new Date(req.body.targetCompletionDate) : undefined,
        assignedToId: req.body.assignedToId, notes: req.body.notes,
        createdById: req.user.id, updatedById: req.user.id,
        tasks: { create: buildTaskSeed(ONBOARDING_TASKS) },
      },
      include: workflowInclude,
    });
    if (employee.status === 'DRAFT') {
      await tx.employee.update({ where: { id: employee.id }, data: { status: 'ONBOARDING' } });
    }
    return created;
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'OnboardingWorkflow', entityId: wf.id, metadata: { employeeId: employee.id } });
  res.status(201).json({ success: true, data: wf });
});

export const cancelOnboarding = asyncHandler(async (req, res) => {
  const wf = await prisma.onboardingWorkflow.findUnique({ where: { id: req.params.id }, include: { employee: true } });
  if (!wf) throw ApiError.notFound('Workflow not found');
  if (!(await canAccessEmployee(req.user, wf.employee))) throw ApiError.forbidden('Not permitted');
  const updated = await prisma.onboardingWorkflow.update({ where: { id: wf.id }, data: { status: 'CANCELLED', updatedById: req.user.id } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'OnboardingWorkflow', entityId: wf.id, metadata: { cancelled: true } });
  res.json({ success: true, data: updated });
});

// ── Offboarding ────────────────────────────────────────
export const listOffboarding = makeList('offboardingWorkflow', 'OffboardingWorkflow');
export const getOffboarding = makeGet('offboardingWorkflow');
export const updateOffboardingTask = makeUpdateTask('offboardingWorkflow', 'offboardingTask', 'OffboardingWorkflow');

export const createOffboarding = asyncHandler(async (req, res) => {
  const employee = await loadEmployeeForWrite(req, req.body.employeeId);
  const companyId = employee.companyId || req.actingCompanyId || null;
  if (companyId && !(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');

  const wf = await prisma.offboardingWorkflow.create({
    data: {
      employeeId: employee.id, companyId,
      status: 'IN_PROGRESS',
      reason: req.body.reason || 'RESIGNATION',
      noticeDate: req.body.noticeDate ? new Date(req.body.noticeDate) : undefined,
      lastWorkingDay: req.body.lastWorkingDay ? new Date(req.body.lastWorkingDay) : undefined,
      exitDate: req.body.exitDate ? new Date(req.body.exitDate) : undefined,
      assignedToId: req.body.assignedToId, notes: req.body.notes,
      createdById: req.user.id, updatedById: req.user.id,
      tasks: { create: buildTaskSeed(OFFBOARDING_TASKS) },
    },
    include: workflowInclude,
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'OffboardingWorkflow', entityId: wf.id, metadata: { employeeId: employee.id } });
  res.status(201).json({ success: true, data: wf });
});

export const cancelOffboarding = asyncHandler(async (req, res) => {
  const wf = await prisma.offboardingWorkflow.findUnique({ where: { id: req.params.id }, include: { employee: true } });
  if (!wf) throw ApiError.notFound('Workflow not found');
  if (!(await canAccessEmployee(req.user, wf.employee))) throw ApiError.forbidden('Not permitted');
  const updated = await prisma.offboardingWorkflow.update({ where: { id: wf.id }, data: { status: 'CANCELLED', updatedById: req.user.id } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'OffboardingWorkflow', entityId: wf.id, metadata: { cancelled: true } });
  res.json({ success: true, data: updated });
});
