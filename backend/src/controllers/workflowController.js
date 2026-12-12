import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import { canAccessEmployee, hrCompanyScopeWhere } from '../utils/hrScope.js';
import { canAccessCompany } from '../utils/companyScope.js';
import { ONBOARDING_TASKS, OFFBOARDING_TASKS, buildTaskSeed, deriveWorkflowStatus } from '../services/hr.service.js';
import {
  TASK_DOCUMENTS, DRIVER_ONBOARDING_TASKS, MAX_DOCUMENT_BYTES, requirementFor, templateWithDocuments, withDriverTasks,
  missingDriverTasks, canSkip, documentsByTask, documentFileType,
} from '../services/hr/onboardingDocs.service.js';
import { storeFile, storePrivateFile, deleteFile } from '../services/storage.service.js';
import { saveDriverDocument } from '../services/fleet/driverDocuments.service.js';
import { assertNoDuplicateDriver } from '../services/fleet/driverDuplicate.service.js';
import { syncEmployeeDriverStatus } from '../services/hr/employeeDriverStatus.service.js';

const workflowInclude = {
  tasks: { orderBy: { sequence: 'asc' } },
  employee: {
    select: {
      id: true, employeeNo: true, firstName: true, lastName: true, companyId: true, departmentId: true, userId: true, status: true,
      staffType: true, profilePhotoUrl: true, employmentStartDate: true,
      position: { select: { title: true } }, department: { select: { name: true } },
    },
  },
};

const DAY = 24 * 60 * 60 * 1000;
/** New hires get two weeks to finish onboarding unless HR picks a date. */
export const ONBOARDING_TARGET_DAYS = 14;
const OPEN = (status) => status !== 'COMPLETED' && status !== 'CANCELLED';

/** The day a workflow should be finished by: target date for onboarding, exit date / last day for offboarding. */
export function dueDateOf(wf) {
  return wf.targetCompletionDate || wf.exitDate || wf.lastWorkingDay || null;
}

/** Open and past its due day. */
export function isOverdue(wf, now = new Date()) {
  const due = dueDateOf(wf);
  return Boolean(OPEN(wf.status) && due && new Date(due).getTime() < now.getTime());
}

const decorate = (wf, now = new Date()) => (wf ? { ...wf, overdue: isOverdue(wf, now) } : wf);

/** How a stored employee document is opened: private files through the HR endpoint, fleet scans by their URL. */
const documentOut = (employeeId, d) => ({
  id: d.id, type: d.type, title: d.title, description: d.description, fileName: d.fileName, mimeType: d.mimeType,
  sizeBytes: d.sizeBytes, expiresAt: d.expiresAt, createdAt: d.createdAt,
  fileUrl: d.storageKey ? `/hr/employees/${employeeId}/documents/${d.id}/file` : (d.fileUrl || null),
});

/** An onboarding with what each step asks for and the document on file for it. */
async function withDocuments(wf) {
  if (!wf?.tasks?.length) return wf;
  const types = [...new Set(wf.tasks.map((t) => TASK_DOCUMENTS[t.key]?.type).filter(Boolean))];
  const docs = types.length
    ? await prisma.employeeDocument.findMany({ where: { employeeId: wf.employeeId || wf.employee?.id, deletedAt: null, type: { in: types } } })
    : [];
  const byTask = documentsByTask(wf.tasks, docs);
  const employeeId = wf.employeeId || wf.employee?.id;
  return {
    ...wf,
    tasks: wf.tasks.map((t) => ({
      ...t,
      requirement: requirementFor(t.key),
      canSkip: canSkip(t.key),
      document: byTask[t.id] ? documentOut(employeeId, byTask[t.id]) : null,
    })),
  };
}

/**
 * When onboarding finishes, the new hire is no longer "Onboarding": they are on
 * Probation while a probation end date lies ahead, otherwise Active. Their
 * employment start date (which leave and payroll count from) is the onboarding
 * start date when HR has not set one. Statuses HR chose otherwise (suspended,
 * resigned…) are left alone.
 */
export function statusAfterOnboarding(employee, now = new Date()) {
  if (!employee || !['ONBOARDING', 'DRAFT'].includes(employee.status)) return null;
  return employee.probationEndDate && new Date(employee.probationEndDate) > now ? 'PROBATION' : 'ACTIVE';
}

async function finishOnboarding(workflow, userId) {
  const employee = await prisma.employee.findUnique({ where: { id: workflow.employeeId }, select: { id: true, status: true, probationEndDate: true, employmentStartDate: true } });
  const status = statusAfterOnboarding(employee);
  if (!employee || (!status && employee.employmentStartDate)) return null;
  const data = {};
  if (status) data.status = status;
  if (!employee.employmentStartDate && workflow.startDate) data.employmentStartDate = workflow.startDate;
  if (!Object.keys(data).length) return null;
  await prisma.employee.update({ where: { id: employee.id }, data });
  if (status) {
    await prisma.employmentHistory.create({ data: { employeeId: employee.id, event: 'STATUS_CHANGE', title: `Status → ${status} (onboarding completed)`, createdById: userId } }).catch(() => {});
    await syncEmployeeDriverStatus(employee.id, { reason: 'Onboarding completed', userId }).catch(() => {});
  }
  await logActivity({ userId, action: 'UPDATE', entity: 'Employee', entityId: employee.id, metadata: { onboardingCompleted: workflow.id, ...data } });
  return data;
}

const WORKFLOW_TABLE = { onboardingWorkflow: 'OnboardingWorkflow', offboardingWorkflow: 'OffboardingWorkflow' };

/** Hold the workflow row until this transaction ends (no-op where raw SQL is unavailable, e.g. tests). */
/** Hold the employee row, so two "start onboarding" clicks cannot both pass the duplicate check. */
async function lockEmployee(tx, employeeId) {
  if (typeof tx.$queryRaw !== 'function') return;
  await tx.$queryRaw`SELECT id FROM "Employee" WHERE id = ${employeeId} FOR UPDATE`;
}

async function lockWorkflow(tx, delegate, workflowId) {
  if (typeof tx.$queryRawUnsafe !== 'function') return;
  await tx.$queryRawUnsafe(`SELECT id FROM "${WORKFLOW_TABLE[delegate]}" WHERE id = $1 FOR UPDATE`, workflowId);
}

/**
 * Recompute a workflow's status from its steps and save it.
 *
 * Two steps ticked at the same moment used to race here: each read the steps
 * before the other's tick was visible, so the last writer could leave a fully
 * ticked workflow IN_PROGRESS, or both could see "just completed" and finish
 * the onboarding twice. The workflow row is now locked while the steps are
 * read and the status written, so the second request waits and sees both.
 */
async function rollUp(delegate, taskDelegate, workflowId, userId) {
  const { wf, before, status } = await prisma.$transaction(async (tx) => {
    await lockWorkflow(tx, delegate, workflowId);
    const before = await tx[delegate].findUnique({ where: { id: workflowId }, select: { status: true } });
    const tasks = await tx[taskDelegate].findMany({ where: { workflowId } });
    const status = deriveWorkflowStatus(tasks);
    const patch = { status, updatedById: userId };
    if (status === 'COMPLETED' && before?.status !== 'COMPLETED') patch.completedAt = new Date();
    const wf = await tx[delegate].update({ where: { id: workflowId }, data: patch, include: workflowInclude });
    return { wf, before, status };
  });
  if (delegate === 'onboardingWorkflow' && status === 'COMPLETED' && before?.status !== 'COMPLETED') {
    const changed = await finishOnboarding(wf, userId);
    if (changed?.status && wf.employee) wf.employee = { ...wf.employee, status: changed.status };
  }
  return wf;
}

/**
 * The checklist to seed: the one HR picked in the wizard, or the defaults.
 * Picked items keep a default's key when they share its title; custom ones get CUSTOM_n.
 */
export function checklistSeed(picked, defaults) {
  if (!Array.isArray(picked) || !picked.length) return buildTaskSeed(defaults);
  const byKey = new Map(defaults.map((d) => [d.key, d]));
  const seen = new Set();
  const tasks = [];
  picked.forEach((item, i) => {
    const title = String(item.title || '').trim();
    if (!title) return;
    let key = item.key && byKey.has(item.key) ? item.key : `CUSTOM_${i + 1}`;
    if (seen.has(key)) key = `${key}_${i + 1}`;
    seen.add(key);
    tasks.push({ key, title });
  });
  return buildTaskSeed(tasks.length ? tasks : defaults);
}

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
    const rows = await prisma[delegate].findMany({ where, include: workflowInclude, orderBy: { createdAt: 'desc' } });
    // Onboardings finished before completion updated the employee: catch them up once.
    if (delegate === 'onboardingWorkflow') {
      const stillOpen = new Set(rows.filter((w) => OPEN(w.status)).map((w) => w.employeeId));
      for (const wf of rows.filter((w) => w.status === 'COMPLETED' && !stillOpen.has(w.employeeId) && (['ONBOARDING', 'DRAFT'].includes(w.employee?.status) || !w.employee?.employmentStartDate))) {
        const changed = await finishOnboarding(wf, req.user.id).catch(() => null);
        if (changed && wf.employee) wf.employee = { ...wf.employee, ...changed };
      }
    }
    const now = new Date();
    res.json({ success: true, data: rows.map((wf) => decorate(wf, now)) });
  });
}

function makeGet(delegate) {
  return asyncHandler(async (req, res) => {
    let wf = await prisma[delegate].findUnique({ where: { id: req.params.id }, include: workflowInclude });
    if (!wf || wf.deletedAt) throw ApiError.notFound('Workflow not found');
    if (!(await canAccessEmployee(req.user, wf.employee))) throw ApiError.notFound('Workflow not found');
    if (delegate === 'onboardingWorkflow') {
      // A driver's onboarding started before the licence and passport steps existed gets them now.
      const missing = OPEN(wf.status) ? missingDriverTasks(wf.tasks, wf.employee?.staffType) : [];
      if (missing.length) {
        const next = wf.tasks.reduce((n, t) => Math.max(n, t.sequence + 1), 0);
        await prisma.onboardingTask.createMany({ data: missing.map((t, i) => ({ workflowId: wf.id, key: t.key, title: t.title, sequence: next + i, status: 'PENDING' })) });
        wf = await rollUp(delegate, 'onboardingTask', wf.id, req.user.id);
      }
      wf = await withDocuments(wf);
    }
    res.json({ success: true, data: decorate(wf) });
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
    if (taskDelegate === 'onboardingTask') {
      if (!OPEN(task.workflow.status)) throw ApiError.badRequest('This onboarding is closed');
      if (status === 'SKIPPED' && !canSkip(task.key)) throw ApiError.badRequest(`${task.title} cannot be skipped`);
      const need = TASK_DOCUMENTS[task.key];
      if (status === 'COMPLETED' && need) {
        const docs = await prisma.employeeDocument.findMany({ where: { employeeId: task.workflow.employeeId, deletedAt: null, type: need.type } });
        if (!documentsByTask([task], docs)[task.id]) throw ApiError.badRequest(`Upload the ${need.title.toLowerCase()} first`);
      }
    }
    const patch = {
      ...(status && { status }),
      ...(assigneeId !== undefined && { assigneeId }),
      ...(dueDate && { dueDate: new Date(dueDate) }),
      ...(notes !== undefined && { notes }),
    };
    if (status === 'COMPLETED') { patch.completedAt = new Date(); patch.completedById = req.user.id; }
    await prisma[taskDelegate].update({ where: { id: task.id }, data: patch });

    // Recompute workflow status from all tasks.
    let wf = await rollUp(delegate, taskDelegate, req.params.id, req.user.id);
    if (taskDelegate === 'onboardingTask') wf = await withDocuments(wf);

    await logActivity({ userId: req.user.id, action: 'UPDATE', entity, entityId: req.params.id, metadata: { taskKey: task.key, status } });
    res.json({ success: true, data: decorate(wf) });
  });
}

/** The default checklist, for the wizard's Checklist step. */
const makeTemplate = (defaults) => asyncHandler(async (_req, res) => {
  res.json({ success: true, data: defaults.map((t) => ({ key: t.key, title: t.title })) });
});
/** The onboarding checklist, with what each step asks for; the driver-only steps are flagged. */
export const onboardingTemplate = asyncHandler(async (_req, res) => {
  res.json({ success: true, data: templateWithDocuments(ONBOARDING_TASKS) });
});
export const offboardingTemplate = makeTemplate(OFFBOARDING_TASKS);

// ── Onboarding ─────────────────────────────────────────
export const listOnboarding = makeList('onboardingWorkflow', 'OnboardingWorkflow');
export const getOnboarding = makeGet('onboardingWorkflow');
export const updateOnboardingTask = makeUpdateTask('onboardingWorkflow', 'onboardingTask', 'OnboardingWorkflow');

export const createOnboarding = asyncHandler(async (req, res) => {
  const employee = await loadEmployeeForWrite(req, req.body.employeeId);
  const companyId = employee.companyId || req.actingCompanyId || null;
  if (companyId && !(await canAccessCompany(req.user, companyId))) throw ApiError.forbidden('Company not accessible');

  const startDate = req.body.startDate ? new Date(req.body.startDate) : new Date();
  const targetCompletionDate = req.body.targetCompletionDate
    ? new Date(req.body.targetCompletionDate)
    : new Date(startDate.getTime() + ONBOARDING_TARGET_DAYS * DAY);
  if (targetCompletionDate < startDate) throw ApiError.badRequest('The target date cannot be before the start date');

  const wf = await prisma.$transaction(async (tx) => {
    // Checked under the employee lock, so a double submit cannot open two.
    await lockEmployee(tx, employee.id);
    const open = await tx.onboardingWorkflow.findFirst({
      where: { employeeId: employee.id, deletedAt: null, status: { in: ['NOT_STARTED', 'IN_PROGRESS'] } }, select: { id: true },
    });
    if (open) throw ApiError.conflict('This employee already has an onboarding in progress');
    const created = await tx.onboardingWorkflow.create({
      data: {
        employeeId: employee.id, companyId,
        status: 'IN_PROGRESS',
        startDate, targetCompletionDate,
        assignedToId: req.body.assignedToId, notes: req.body.notes,
        createdById: req.user.id, updatedById: req.user.id,
        tasks: { create: onboardingSeed(req.body.tasks, employee.staffType) },
      },
      include: workflowInclude,
    });
    if (employee.status === 'DRAFT') {
      await tx.employee.update({ where: { id: employee.id }, data: { status: 'ONBOARDING' } });
    }
    return created;
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'OnboardingWorkflow', entityId: wf.id, metadata: { employeeId: employee.id } });
  res.status(201).json({ success: true, data: decorate(await withDocuments(wf)) });
});

/** The picked steps (or the defaults), with a driver's licence and passport steps always on the end. */
export function onboardingSeed(picked, staffType) {
  const chosen = checklistSeed(picked, [...ONBOARDING_TASKS, ...DRIVER_ONBOARDING_TASKS]).map(({ key, title }) => ({ key, title }));
  return buildTaskSeed(withDriverTasks(chosen, staffType));
}

/**
 * POST /hr/onboarding/:id/tasks/:taskId/document (multipart: file, number?, expiryDate?)
 * Saves the paper a step asks for on the employee's file and ticks the step off.
 * A driver's licence or passport also goes to their fleet profile and the Compliance register.
 */
export const uploadOnboardingDocument = asyncHandler(async (req, res) => {
  const task = await prisma.onboardingTask.findUnique({
    where: { id: req.params.taskId },
    include: { workflow: { include: { employee: true } } },
  });
  if (!task || task.workflowId !== req.params.id || task.workflow.deletedAt) throw ApiError.notFound('Step not found');
  const employee = task.workflow.employee;
  if (!(await canAccessEmployee(req.user, employee))) throw ApiError.forbidden('Not permitted');
  if (!OPEN(task.workflow.status)) throw ApiError.badRequest('This onboarding is closed');
  const need = TASK_DOCUMENTS[task.key];
  if (!need) throw ApiError.badRequest('This step has no document to upload');

  if (!req.file?.buffer?.length) throw ApiError.badRequest(`Attach the ${need.title.toLowerCase()}`);
  if (req.file.size > MAX_DOCUMENT_BYTES) throw ApiError.badRequest('The file is larger than 10 MB');
  const kind = documentFileType(req.file.buffer);
  if (!kind) throw ApiError.badRequest('Upload a PDF or a photo (JPG, PNG or WEBP)');

  const number = String(req.body.number ?? '').trim().slice(0, 60) || null;
  if (need.numberRequired && !number) throw ApiError.badRequest(`Type the ${need.title.toLowerCase()} number`);
  const expiresAt = req.body.expiryDate ? new Date(req.body.expiryDate) : null;
  if (expiresAt && Number.isNaN(expiresAt.getTime())) throw ApiError.badRequest('The expiry date is not a date');
  if (need.expiryRequired && !expiresAt) throw ApiError.badRequest(`Pick the ${need.title.toLowerCase()} expiry date`);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  if (expiresAt && expiresAt < today) throw ApiError.badRequest(`This ${need.title.toLowerCase()} has expired`);

  const driver = need.driverDoc ? await prisma.driverProfile.findUnique({ where: { employeeId: employee.id } }) : null;
  const usable = driver && !driver.deletedAt ? driver : null;
  // Refuse a licence or passport already on another driver before anything is stored.
  if (usable && number) {
    const field = need.driverDoc === 'DRIVING_LICENCE' ? 'licenceNumber' : 'passportNumber';
    if (number !== usable[field]) await assertNoDuplicateDriver(usable.companyId, { [field]: number }, usable.id);
  }

  const originalName = `${need.title.replace(/\s+/g, '-').toLowerCase()}.${kind.ext}`;
  // Licence and passport live where Fleet keeps them; everything else in the private HR bucket.
  const stored = need.driverDoc
    ? await storeFile({ mediaType: 'fleet-document', buffer: req.file.buffer, originalName, mimeType: kind.mime })
    : await storePrivateFile({ bucket: 'hr-document', buffer: req.file.buffer, originalName, mimeType: kind.mime });

  let doc;
  try {
    if (usable) await saveDriverDocument(usable, need.driverDoc, { number, expiryDate: expiresAt, fileUrl: stored.url, fileKey: stored.key }, req.user.id);
    doc = await prisma.employeeDocument.create({
      data: {
        employeeId: employee.id, type: need.type, title: need.title,
        description: number ? `No. ${number}` : null,
        fileName: req.file.originalname || originalName,
        fileUrl: need.driverDoc ? stored.url : '', storageKey: need.driverDoc ? null : stored.key,
        mimeType: kind.mime, sizeBytes: req.file.size, expiresAt,
        isConfidential: true, createdById: req.user.id, updatedById: req.user.id,
      },
    });
  } catch (e) {
    await deleteFile(stored.key);
    throw e;
  }

  await prisma.onboardingTask.update({ where: { id: task.id }, data: { status: 'COMPLETED', completedAt: new Date(), completedById: req.user.id } });
  const wf = await withDocuments(await rollUp('onboardingWorkflow', 'onboardingTask', task.workflowId, req.user.id));
  await logActivity({
    userId: req.user.id, action: 'CREATE', entity: 'EmployeeDocument', entityId: doc.id,
    metadata: { employeeId: employee.id, onboardingId: task.workflowId, taskKey: task.key, fleet: Boolean(usable) },
  });
  res.status(201).json({ success: true, data: decorate(wf), fleetSynced: Boolean(usable) });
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

  if (req.body.noticeDate && req.body.lastWorkingDay && new Date(req.body.lastWorkingDay) < new Date(req.body.noticeDate)) {
    throw ApiError.badRequest('The last working day cannot be before the notice date');
  }

  const wf = await prisma.$transaction(async (tx) => {
    await lockEmployee(tx, employee.id);
    const open = await tx.offboardingWorkflow.findFirst({
      where: { employeeId: employee.id, deletedAt: null, status: { in: ['NOT_STARTED', 'IN_PROGRESS'] } }, select: { id: true },
    });
    if (open) throw ApiError.conflict('This employee already has an offboarding in progress');
    return tx.offboardingWorkflow.create({
      data: {
        employeeId: employee.id, companyId,
        status: 'IN_PROGRESS',
        reason: req.body.reason || 'RESIGNATION',
        noticeDate: req.body.noticeDate ? new Date(req.body.noticeDate) : undefined,
        lastWorkingDay: req.body.lastWorkingDay ? new Date(req.body.lastWorkingDay) : undefined,
        exitDate: req.body.exitDate ? new Date(req.body.exitDate) : undefined,
        assignedToId: req.body.assignedToId, notes: req.body.notes,
        createdById: req.user.id, updatedById: req.user.id,
        tasks: { create: checklistSeed(req.body.tasks, OFFBOARDING_TASKS) },
      },
      include: workflowInclude,
    });
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'OffboardingWorkflow', entityId: wf.id, metadata: { employeeId: employee.id } });
  res.status(201).json({ success: true, data: decorate(wf) });
});

export const cancelOffboarding = asyncHandler(async (req, res) => {
  const wf = await prisma.offboardingWorkflow.findUnique({ where: { id: req.params.id }, include: { employee: true } });
  if (!wf) throw ApiError.notFound('Workflow not found');
  if (!(await canAccessEmployee(req.user, wf.employee))) throw ApiError.forbidden('Not permitted');
  const updated = await prisma.offboardingWorkflow.update({ where: { id: wf.id }, data: { status: 'CANCELLED', updatedById: req.user.id } });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'OffboardingWorkflow', entityId: wf.id, metadata: { cancelled: true } });
  res.json({ success: true, data: updated });
});
