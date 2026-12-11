import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import { canAccessEmployee, employeeScopeWhere } from '../utils/hrScope.js';
import { notify } from '../services/notification.service.js';
import { storePrivateFile, readPrivateFile } from '../services/storage.service.js';

// Load the parent employee and enforce that the caller may access it.
async function loadEmployee(req) {
  const employee = await prisma.employee.findFirst({ where: { id: req.params.id, deletedAt: null } });
  if (!employee) throw ApiError.notFound('Employee not found');
  if (!(await canAccessEmployee(req.user, employee))) throw ApiError.notFound('Employee not found');
  return employee;
}

// ── Bank accounts (hr.employee.bank.*) ─────────────────
export const listBankAccounts = asyncHandler(async (req, res) => {
  const employee = await loadEmployee(req);
  const data = await prisma.employeeBankAccount.findMany({ where: { employeeId: employee.id }, orderBy: { isPrimary: 'desc' } });
  res.json({ success: true, data });
});

export const addBankAccount = asyncHandler(async (req, res) => {
  const employee = await loadEmployee(req);
  const account = await prisma.employeeBankAccount.create({
    data: { ...req.body, employeeId: employee.id, createdById: req.user.id, updatedById: req.user.id },
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'EmployeeBankAccount', entityId: account.id, metadata: { employeeId: employee.id } });
  res.status(201).json({ success: true, data: account });
});

export const deleteBankAccount = asyncHandler(async (req, res) => {
  const employee = await loadEmployee(req);
  const acct = await prisma.employeeBankAccount.findUnique({ where: { id: req.params.accountId } });
  if (!acct || acct.employeeId !== employee.id) throw ApiError.notFound('Bank account not found');
  await prisma.employeeBankAccount.delete({ where: { id: acct.id } });
  await logActivity({ userId: req.user.id, action: 'DELETE', entity: 'EmployeeBankAccount', entityId: acct.id });
  res.json({ success: true, message: 'Bank account removed' });
});

// ── Documents (hr.employee.documents.*) ────────────────
export const listDocuments = asyncHandler(async (req, res) => {
  const employee = await loadEmployee(req);
  const data = await prisma.employeeDocument.findMany({
    where: { employeeId: employee.id, deletedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  res.json({ success: true, data: data.map((d) => docOut(employee.id, d)) });
});

// The file itself goes to private storage (no public URL); fileUrl points at
// the authenticated download endpoint below.
const docOut = (employeeId, d) => ({
  ...d,
  storageKey: undefined,
  hasFile: !!d.storageKey,
  fileUrl: d.storageKey ? `/hr/employees/${employeeId}/documents/${d.id}/file` : (d.fileUrl || null),
});

export const addDocument = asyncHandler(async (req, res) => {
  const employee = await loadEmployee(req);
  if (!req.file) throw ApiError.badRequest('Attach the document file');
  const { title, type, description, issuedAt, expiresAt, isConfidential } = req.body;
  const stored = await storePrivateFile({
    bucket: 'hr-document', buffer: req.file.buffer, originalName: req.file.originalname, mimeType: req.file.mimetype,
  });
  const doc = await prisma.employeeDocument.create({
    data: {
      employeeId: employee.id, title, type: type || 'OTHER', description,
      fileName: req.file.originalname, fileUrl: '', storageKey: stored.key,
      mimeType: req.file.mimetype, sizeBytes: req.file.size,
      issuedAt: issuedAt ? new Date(issuedAt) : undefined,
      expiresAt: expiresAt ? new Date(expiresAt) : undefined,
      isConfidential: !!isConfidential,
      createdById: req.user.id, updatedById: req.user.id,
    },
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'EmployeeDocument', entityId: doc.id, metadata: { employeeId: employee.id, type: doc.type } });
  res.status(201).json({ success: true, data: docOut(employee.id, doc) });
});

// GET /api/hr/employees/:id/documents/:docId/file — streams the private file.
export const downloadDocument = asyncHandler(async (req, res) => {
  const employee = await loadEmployee(req);
  const doc = await prisma.employeeDocument.findFirst({ where: { id: req.params.docId, employeeId: employee.id, deletedAt: null } });
  if (!doc?.storageKey) throw ApiError.notFound('Document not found');
  const buffer = await readPrivateFile(doc.storageKey);
  if (!buffer) throw ApiError.notFound('The stored file could not be found');
  await logActivity({ userId: req.user.id, action: 'VIEW', entity: 'EmployeeDocument', entityId: doc.id, metadata: { employeeId: employee.id } });
  const safe = String(doc.fileName || 'document').replace(/[^\w.\- ]+/g, '_');
  res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${safe}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(buffer);
});

export const deleteDocument = asyncHandler(async (req, res) => {
  const employee = await loadEmployee(req);
  const doc = await prisma.employeeDocument.findUnique({ where: { id: req.params.docId } });
  if (!doc || doc.employeeId !== employee.id) throw ApiError.notFound('Document not found');
  await prisma.employeeDocument.update({ where: { id: doc.id }, data: { deletedAt: new Date() } });
  await logActivity({ userId: req.user.id, action: 'DELETE', entity: 'EmployeeDocument', entityId: doc.id });
  res.json({ success: true, message: 'Document removed' });
});

// GET /api/hr/documents/expiring?days=30 — renewals queue across the caller's scope.
export const listExpiringDocuments = asyncHandler(async (req, res) => {
  const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 365);
  const horizon = new Date(Date.now() + days * 86_400_000);
  const scope = await employeeScopeWhere(req.user, req.actingCompanyId);
  const rows = await prisma.employeeDocument.findMany({
    where: { deletedAt: null, expiresAt: { not: null, lte: horizon }, employee: { AND: [scope, { deletedAt: null, isActive: true }] } },
    select: {
      id: true, title: true, type: true, expiresAt: true, storageKey: true, fileUrl: true,
      employee: { select: { id: true, employeeNo: true, firstName: true, lastName: true } },
    },
    orderBy: { expiresAt: 'asc' },
    take: 200,
  });
  const now = Date.now();
  res.json({
    success: true,
    data: rows.map((d) => ({ ...docOut(d.employee.id, d), expired: d.expiresAt.getTime() < now })),
  });
});

// ── Disciplinary records (hr.disciplinary.manage) ──────
export const listDisciplinary = asyncHandler(async (req, res) => {
  const employee = await loadEmployee(req);
  const data = await prisma.employeeDisciplinaryRecord.findMany({
    where: { employeeId: employee.id, deletedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  res.json({ success: true, data });
});

export const addDisciplinary = asyncHandler(async (req, res) => {
  const employee = await loadEmployee(req);
  const { incidentDate, ...rest } = req.body;
  const record = await prisma.employeeDisciplinaryRecord.create({
    data: {
      ...rest, employeeId: employee.id,
      incidentDate: incidentDate ? new Date(incidentDate) : undefined,
      issuedById: req.user.id, createdById: req.user.id, updatedById: req.user.id,
    },
  });
  // A formal HR suspension must immediately block Fleet assignment and expose
  // the reason/progress to authorised Fleet managers. The HR record remains the
  // legal source; DriverStatusHistory is the operational mirror.
  if (record.type === 'SUSPENSION') {
    const driver = await prisma.driverProfile.findFirst({ where: { employeeId: employee.id, deletedAt: null } });
    if (driver) {
      await prisma.$transaction([
        prisma.driverProfile.update({ where: { id: driver.id }, data: { opStatus: 'SUSPENDED', updatedById: req.user.id } }),
        prisma.driverStatusHistory.create({ data: {
          companyId: driver.companyId, driverId: driver.id, previousStatus: driver.opStatus, newStatus: 'SUSPENDED',
          reason: record.description || record.title, progressNote: record.actionTaken || null,
          effectiveFrom: record.incidentDate || new Date(), createdById: req.user.id,
        } }),
      ]);
      if (employee.userId) await notify({
        userId: employee.userId, type: 'FLEET', title: 'Driver status: Suspended',
        message: record.description || record.title, link: '/fleet/driver',
      });
      if (driver.assignedCoordinatorId) {
        const coordinator = await prisma.employee.findUnique({ where: { id: driver.assignedCoordinatorId }, select: { userId: true } });
        if (coordinator?.userId) await notify({
          userId: coordinator.userId, type: 'FLEET', title: 'Assigned driver suspended',
          message: record.description || record.title, link: '/fleet/drivers',
        });
      }
    }
  }
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'EmployeeDisciplinaryRecord', entityId: record.id, metadata: { employeeId: employee.id } });
  res.status(201).json({ success: true, data: record });
});

// ── Hiring background: education, work experience, certifications ──
// (hr.employee.view to read; hr.employee.edit to change)
const BACKGROUND = {
  qualifications: { model: 'employeeQualification', entity: 'EmployeeQualification', orderBy: [{ endYear: 'desc' }, { createdAt: 'desc' }], dates: [] },
  experiences: { model: 'employeeExperience', entity: 'EmployeeExperience', orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }], dates: ['startDate', 'endDate'] },
  certifications: { model: 'employeeCertification', entity: 'EmployeeCertification', orderBy: [{ issuedAt: 'desc' }, { createdAt: 'desc' }], dates: ['issuedAt', 'expiresAt'] },
};

function backgroundHandlers(kind) {
  const cfg = BACKGROUND[kind];
  return {
    list: asyncHandler(async (req, res) => {
      const employee = await loadEmployee(req);
      res.json({ success: true, data: await prisma[cfg.model].findMany({ where: { employeeId: employee.id }, orderBy: cfg.orderBy }) });
    }),
    add: asyncHandler(async (req, res) => {
      const employee = await loadEmployee(req);
      const data = Object.fromEntries(Object.entries(req.body).map(([k, v]) => [k, v === '' ? null : v]));
      for (const f of cfg.dates) data[f] = data[f] ? new Date(data[f]) : null;
      const row = await prisma[cfg.model].create({ data: { ...data, employeeId: employee.id, createdById: req.user.id, updatedById: req.user.id } });
      await logActivity({ userId: req.user.id, action: 'CREATE', entity: cfg.entity, entityId: row.id, metadata: { employeeId: employee.id } });
      res.status(201).json({ success: true, data: row });
    }),
    remove: asyncHandler(async (req, res) => {
      const employee = await loadEmployee(req);
      const row = await prisma[cfg.model].findUnique({ where: { id: req.params.itemId } });
      if (!row || row.employeeId !== employee.id) throw ApiError.notFound('Record not found');
      await prisma[cfg.model].delete({ where: { id: row.id } });
      await logActivity({ userId: req.user.id, action: 'DELETE', entity: cfg.entity, entityId: row.id, metadata: { employeeId: employee.id } });
      res.json({ success: true, message: 'Removed' });
    }),
  };
}
export const qualifications = backgroundHandlers('qualifications');
export const experiences = backgroundHandlers('experiences');
export const certifications = backgroundHandlers('certifications');
