import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { treasuryScopeWhere, canAccessTreasuryCompany } from '../../utils/treasuryAccess.js';
import batchSvc from '../../services/treasury/batch.service.js';

async function guard(req, companyId) {
  if (!(await canAccessTreasuryCompany(req.user, companyId))) throw ApiError.forbidden('No treasury access to this company');
}

// GET /treasury/batches
export const list = asyncHandler(async (req, res) => {
  const scope = await treasuryScopeWhere(req.user, req.actingCompanyId);
  const rows = await prisma.paymentBatch.findMany({ where: scope, orderBy: { createdAt: 'desc' }, take: 100, include: { _count: { select: { items: true } } } });
  res.json({ success: true, data: rows });
});

// GET /treasury/batches/:id
export const get = asyncHandler(async (req, res) => {
  const batch = await prisma.paymentBatch.findUnique({ where: { id: req.params.id }, include: { items: { orderBy: { sequence: 'asc' } } } });
  if (!batch) throw ApiError.notFound('Batch not found');
  await guard(req, batch.companyId);
  res.json({ success: true, data: batch });
});

// GET /treasury/batches-payable  → payment requests eligible to be batched
export const payable = asyncHandler(async (req, res) => {
  const scope = await treasuryScopeWhere(req.user, req.actingCompanyId);
  const rows = await prisma.paymentRequest.findMany({
    where: { ...scope, deletedAt: null, status: { in: ['READY_FOR_PAYMENT', 'PENDING_TREASURY_VERIFICATION', 'PAYMENT_PREPARED', 'PARTIALLY_PAID'] } },
    select: { id: true, number: true, description: true, currency: true, totalAmount: true, outstandingAmount: true, status: true, beneficiaryId: true, companyId: true, dueDate: true, priority: true },
    orderBy: { dueDate: 'asc' }, take: 300,
  });
  const benIds = [...new Set(rows.map((r) => r.beneficiaryId).filter(Boolean))];
  const bens = benIds.length ? await prisma.beneficiary.findMany({ where: { id: { in: benIds } }, select: { id: true, name: true } }) : [];
  const nameById = Object.fromEntries(bens.map((b) => [b.id, b.name]));
  res.json({ success: true, data: rows.map((r) => ({ ...r, beneficiaryName: r.beneficiaryId ? nameById[r.beneficiaryId] : null })) });
});

// POST /treasury/batches  { companyId, name, bankAccountId, method, paymentRequestIds[], scheduledDate }
export const create = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  await guard(req, companyId);
  const batch = await batchSvc.createBatch({ ...req.body, companyId }, req.user);
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'PaymentBatch', entityId: batch.id, metadata: { companyId, count: batch.count }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: batch });
});

// POST /treasury/batches/:id/approve
export const approve = asyncHandler(async (req, res) => {
  const batch = await prisma.paymentBatch.findUnique({ where: { id: req.params.id } });
  if (!batch) throw ApiError.notFound('Batch not found');
  await guard(req, batch.companyId);
  const updated = await batchSvc.approveBatch(batch.id, req.user);
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PaymentBatch', entityId: batch.id, metadata: { status: 'APPROVED' }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// POST /treasury/batches/:id/bank-file  { format }  → returns file content for download
export const bankFile = asyncHandler(async (req, res) => {
  const batch = await prisma.paymentBatch.findUnique({ where: { id: req.params.id } });
  if (!batch) throw ApiError.notFound('Batch not found');
  await guard(req, batch.companyId);
  const file = await batchSvc.generateBankFile(batch.id, req.body.format, req.user);
  await logActivity({ userId: req.user.id, action: 'EXPORT', entity: 'PaymentBatch', entityId: batch.id, metadata: { format: file.format, fileName: file.fileName }, ipAddress: req.ip });
  res.json({ success: true, data: file });
});

// POST /treasury/batches/:id/submitted
export const markSubmitted = asyncHandler(async (req, res) => {
  const batch = await prisma.paymentBatch.findUnique({ where: { id: req.params.id } });
  if (!batch) throw ApiError.notFound('Batch not found');
  await guard(req, batch.companyId);
  const updated = await batchSvc.markSubmitted(batch.id, req.user);
  res.json({ success: true, data: updated });
});
