import prisma from '../config/prisma.js';
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import { canAccessEmployee } from '../utils/hrScope.js';
import { notify } from '../services/notification.service.js';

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
  res.json({ success: true, data });
});

export const addDocument = asyncHandler(async (req, res) => {
  const employee = await loadEmployee(req);
  // File bytes are handled by the shared storage/attachment layer; here we
  // persist the document metadata + resolved URL.
  const { title, type, description, fileName, fileUrl, storageKey, mimeType, sizeBytes, issuedAt, expiresAt, isConfidential } = req.body;
  const doc = await prisma.employeeDocument.create({
    data: {
      employeeId: employee.id, title, type: type || 'OTHER', description,
      fileName: fileName || title, fileUrl: fileUrl || '', storageKey, mimeType, sizeBytes,
      issuedAt: issuedAt ? new Date(issuedAt) : undefined,
      expiresAt: expiresAt ? new Date(expiresAt) : undefined,
      isConfidential: !!isConfidential,
      createdById: req.user.id, updatedById: req.user.id,
    },
  });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'EmployeeDocument', entityId: doc.id, metadata: { employeeId: employee.id } });
  res.status(201).json({ success: true, data: doc });
});

export const deleteDocument = asyncHandler(async (req, res) => {
  const employee = await loadEmployee(req);
  const doc = await prisma.employeeDocument.findUnique({ where: { id: req.params.docId } });
  if (!doc || doc.employeeId !== employee.id) throw ApiError.notFound('Document not found');
  await prisma.employeeDocument.update({ where: { id: doc.id }, data: { deletedAt: new Date() } });
  await logActivity({ userId: req.user.id, action: 'DELETE', entity: 'EmployeeDocument', entityId: doc.id });
  res.json({ success: true, message: 'Document removed' });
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
