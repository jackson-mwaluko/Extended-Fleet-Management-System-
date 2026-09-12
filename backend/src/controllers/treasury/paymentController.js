import prisma from '../../config/prisma.js';
import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { treasuryScopeWhere, canAccessTreasuryCompany, hasTreasuryPermission, maskBankAccount } from '../../utils/treasuryAccess.js';
import paymentSvc from '../../services/treasury/payment.service.js';
import approvalSvc from '../../services/treasury/approval.service.js';

const meta = (req) => ({ ip: req.ip, device: req.get('user-agent') });

// Hydrate lightweight labels (requester, beneficiary, category) without leaking
// bank details. Bank accounts are masked unless the caller can manage them.
async function decorate(pr, req) {
  const [beneficiary, category, bankAccount] = await Promise.all([
    pr.beneficiaryId ? prisma.beneficiary.findUnique({ where: { id: pr.beneficiaryId }, select: { id: true, name: true, type: true, verificationStatus: true } }) : null,
    pr.categoryId ? prisma.paymentCategory.findUnique({ where: { id: pr.categoryId }, select: { id: true, name: true, code: true } }) : null,
    pr.bankAccountId ? prisma.bankAccount.findUnique({ where: { id: pr.bankAccountId }, select: { id: true, accountName: true, accountNumber: true, bankId: true, currency: true } }) : null,
  ]);
  const maskedAccount = bankAccount ? await maskBankAccount(bankAccount, req.user, pr.companyId) : null;
  return { ...pr, beneficiary, category, bankAccount: maskedAccount };
}

// GET /treasury/payments  (and the queue via ?status=...)
export const listPayments = asyncHandler(async (req, res) => {
  const scope = await treasuryScopeWhere(req.user, req.actingCompanyId);
  const where = { ...scope, deletedAt: null };
  const q = req.query;
  if (q.status) where.status = { in: String(q.status).split(',') };
  if (q.sourceModule) where.sourceModule = q.sourceModule;
  if (q.categoryId) where.categoryId = q.categoryId;
  if (q.beneficiaryId) where.beneficiaryId = q.beneficiaryId;
  if (q.priority) where.priority = q.priority;
  if (q.currency) where.currency = q.currency;
  if (q.departmentId) where.departmentId = q.departmentId;
  if (q.assignedTreasuryOfficerId) where.assignedTreasuryOfficerId = q.assignedTreasuryOfficerId;
  if (q.dueBefore) where.dueDate = { lte: new Date(q.dueBefore) };

  const rows = await prisma.paymentRequest.findMany({
    where, orderBy: [{ priority: 'desc' }, { dueDate: 'asc' }, { createdAt: 'desc' }],
    take: Math.min(Number(q.limit) || 100, 500),
  });
  const data = await Promise.all(rows.map((r) => decorate(r, req)));
  res.json({ success: true, data });
});

// GET /treasury/payments/:id
export const getPayment = asyncHandler(async (req, res) => {
  const pr = await prisma.paymentRequest.findUnique({
    where: { id: req.params.id },
    include: {
      items: true,
      approvals: { orderBy: { sequence: 'asc' } },
      statusHistory: { orderBy: { createdAt: 'asc' } },
      comments: { orderBy: { createdAt: 'asc' } },
      documents: { orderBy: { createdAt: 'desc' } },
      executions: { orderBy: { createdAt: 'desc' } },
      reversals: { orderBy: { createdAt: 'desc' } },
    },
  });
  if (!pr) throw ApiError.notFound('Payment request not found');
  if (!(await canAccessTreasuryCompany(req.user, pr.companyId))) throw ApiError.forbidden('No treasury access to this company');
  res.json({ success: true, data: await decorate(pr, req) });
});

async function guardCompany(req, companyId) {
  if (!(await canAccessTreasuryCompany(req.user, companyId))) throw ApiError.forbidden('No treasury access to this company');
}
async function loadOwned(req) {
  const pr = await prisma.paymentRequest.findUnique({ where: { id: req.params.id } });
  if (!pr) throw ApiError.notFound('Payment request not found');
  await guardCompany(req, pr.companyId);
  return pr;
}

// POST /treasury/payments
export const createPayment = asyncHandler(async (req, res) => {
  const companyId = req.body.companyId || req.actingCompanyId;
  if (!companyId) throw ApiError.badRequest('companyId is required');
  await guardCompany(req, companyId);
  if (!req.body.description) throw ApiError.badRequest('description is required');
  const pr = await paymentSvc.createRequest({ ...req.body, companyId }, req.user);
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'PaymentRequest', entityId: pr.id, metadata: { number: pr.number, companyId }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: pr });
});

// PATCH /treasury/payments/:id
export const updatePayment = asyncHandler(async (req, res) => {
  const pr = await loadOwned(req);
  const updated = await paymentSvc.updateRequest(pr.id, req.body, req.user).catch((e) => { throw new ApiError(e.status || 400, e.message); });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PaymentRequest', entityId: pr.id, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// POST /treasury/payments/:id/submit
export const submitPayment = asyncHandler(async (req, res) => {
  const pr = await loadOwned(req);
  const result = await paymentSvc.submitRequest(pr.id, req.user).catch((e) => { throw new ApiError(e.status || 400, e.message); });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PaymentRequest', entityId: pr.id, metadata: { action: 'submit' }, ipAddress: req.ip });
  res.json({ success: true, data: result });
});

// Generic approval decision handler bound to a stage.
const decideForStage = (stage) => asyncHandler(async (req, res) => {
  const pr = await loadOwned(req);
  const decision = String(req.body.decision || 'APPROVED').toUpperCase();
  const result = await approvalSvc.decide(pr.id, stage, req.user, decision, req.body.comment, meta(req))
    .catch((e) => { throw new ApiError(e.status || 400, e.message); });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PaymentRequest', entityId: pr.id, metadata: { stage, decision }, ipAddress: req.ip });
  res.json({ success: true, data: result });
});

export const financeReview = decideForStage('FINANCE_MANAGER');
export const gmApprove = decideForStage('GENERAL_MANAGER');
export const finalApprove = decideForStage('FINAL_APPROVAL');

// POST /treasury/payments/:id/emergency-approve
// A single holder of treasury.payment.emergency.approve can fast-track a SMALL
// emergency payment (amount ≤ the Super-Admin-set limit) straight to
// ready-for-payment, bypassing the full FM→GM→Final chain.
export const emergencyApprove = asyncHandler(async (req, res) => {
  const pr = await loadOwned(req);
  const PENDING = ['SUBMITTED', 'PENDING_FINANCE_MANAGER', 'PENDING_GENERAL_MANAGER', 'PENDING_FINAL_APPROVAL', 'APPROVED', 'SENT_TO_TREASURY', 'IN_TREASURY_REVIEW', 'PENDING_TREASURY_VERIFICATION'];
  if (!PENDING.includes(pr.status)) throw ApiError.badRequest('This payment is not awaiting approval');
  const { getEmergencyApprovalLimit } = await import('../settingsController.js');
  const limit = await getEmergencyApprovalLimit();
  if (!(limit > 0)) throw ApiError.badRequest('Emergency approvals are disabled. Ask the Super Admin to set a limit in System Settings.');
  if (Number(pr.totalAmount) > limit) throw ApiError.badRequest(`Amount exceeds the emergency limit of ${limit.toLocaleString()}. Use the normal approval chain.`);
  const reason = req.body.reason && String(req.body.reason).trim();
  if (!reason) throw ApiError.badRequest('An emergency justification is required');

  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.paymentRequest.update({ where: { id: pr.id }, data: { status: 'READY_FOR_PAYMENT', updatedById: req.user.id } });
    await tx.paymentStatusHistory.create({ data: { companyId: pr.companyId, requestId: pr.id, previousStatus: pr.status, newStatus: 'READY_FOR_PAYMENT', action: 'EMERGENCY_APPROVE', userId: req.user.id, userRole: req.user.role, comment: `Emergency fast-track: ${reason}` } });
    return u;
  });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PaymentRequest', entityId: pr.id, metadata: { action: 'emergency-approve', limit }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// POST /treasury/payments/:id/prepare
export const preparePayment = asyncHandler(async (req, res) => {
  const pr = await loadOwned(req);
  const updated = await paymentSvc.prepare(pr.id, req.body, req.user).catch((e) => { throw new ApiError(e.status || 400, e.message); });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PaymentRequest', entityId: pr.id, metadata: { action: 'prepare' }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// POST /treasury/payments/:id/verify
export const verifyPayment = asyncHandler(async (req, res) => {
  const pr = await loadOwned(req);
  const updated = await paymentSvc.verify(pr.id, String(req.body.decision || 'APPROVE').toUpperCase(), req.user, req.body.comment).catch((e) => { throw new ApiError(e.status || 400, e.message); });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PaymentRequest', entityId: pr.id, metadata: { action: 'verify' }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// POST /treasury/payments/:id/execute
export const executePayment = asyncHandler(async (req, res) => {
  const pr = await loadOwned(req);
  const result = await paymentSvc.execute(pr.id, req.body, req.user).catch((e) => { throw new ApiError(e.status || 400, e.message); });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PaymentRequest', entityId: pr.id, metadata: { action: 'execute', amount: req.body.paidAmount }, ipAddress: req.ip });
  res.json({ success: true, data: result });
});

// POST /treasury/payments/:id/cancel
export const cancelPayment = asyncHandler(async (req, res) => {
  const pr = await loadOwned(req);
  const updated = await paymentSvc.cancelRequest(pr.id, req.user, req.body.comment).catch((e) => { throw new ApiError(e.status || 400, e.message); });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PaymentRequest', entityId: pr.id, metadata: { action: 'cancel' }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// POST /treasury/payments/:id/reversals
export const requestReversal = asyncHandler(async (req, res) => {
  const pr = await loadOwned(req);
  const rev = await paymentSvc.requestReversal(pr.id, req.body, req.user).catch((e) => { throw new ApiError(e.status || 400, e.message); });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'PaymentReversal', entityId: rev.id, metadata: { requestId: pr.id }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: rev });
});

// POST /treasury/reversals/:id/record
export const recordReversal = asyncHandler(async (req, res) => {
  const rev = await prisma.paymentReversal.findUnique({ where: { id: req.params.id } });
  if (!rev) throw ApiError.notFound('Reversal not found');
  await guardCompany(req, rev.companyId);
  const updated = await paymentSvc.recordReversal(rev.id, req.body, req.user).catch((e) => { throw new ApiError(e.status || 400, e.message); });
  await logActivity({ userId: req.user.id, action: 'UPDATE', entity: 'PaymentReversal', entityId: rev.id, metadata: { action: 'record' }, ipAddress: req.ip });
  res.json({ success: true, data: updated });
});

// POST /treasury/payments/:id/comments
export const addComment = asyncHandler(async (req, res) => {
  const pr = await loadOwned(req);
  if (!req.body.body) throw ApiError.badRequest('comment body is required');
  const c = await prisma.paymentComment.create({ data: { companyId: pr.companyId, requestId: pr.id, userId: req.user.id, userRole: req.user.role, body: req.body.body, isInternal: !!req.body.isInternal } });
  res.status(201).json({ success: true, data: c });
});

// POST /treasury/payments/:id/documents
export const addDocument = asyncHandler(async (req, res) => {
  const pr = await loadOwned(req);
  const b = req.body;
  if (!b.docType || !b.fileName) throw ApiError.badRequest('docType and fileName are required');
  const doc = await prisma.paymentSupportingDocument.create({
    data: { companyId: pr.companyId, requestId: pr.id, docType: b.docType, fileName: b.fileName, fileUrl: b.fileUrl || null, fileKey: b.fileKey || null, status: 'UPLOADED', required: !!b.required, uploadedById: req.user.id },
  });
  // If every required doc is now present, flip the request doc status.
  const required = await prisma.paymentSupportingDocument.count({ where: { requestId: pr.id, required: true } });
  const verified = await prisma.paymentSupportingDocument.count({ where: { requestId: pr.id, required: true, status: { in: ['UPLOADED', 'VERIFIED'] } } });
  await prisma.paymentRequest.update({ where: { id: pr.id }, data: { documentStatus: required > 0 && verified >= required ? 'VERIFIED' : 'UPLOADED' } });
  await logActivity({ userId: req.user.id, action: 'CREATE', entity: 'PaymentSupportingDocument', entityId: doc.id, metadata: { requestId: pr.id, docType: b.docType }, ipAddress: req.ip });
  res.status(201).json({ success: true, data: doc });
});

// POST /treasury/documents/:docId/verify
export const verifyDocument = asyncHandler(async (req, res) => {
  const doc = await prisma.paymentSupportingDocument.findUnique({ where: { id: req.params.docId } });
  if (!doc) throw ApiError.notFound('Document not found');
  await guardCompany(req, doc.companyId);
  const status = String(req.body.status || 'VERIFIED').toUpperCase();
  const updated = await prisma.paymentSupportingDocument.update({ where: { id: doc.id }, data: { status, reviewedById: req.user.id, reviewedAt: new Date() } });
  res.json({ success: true, data: updated });
});

// ── Branded payments export ──────────────────────────────────────────────────
import { buildListWorkbook, sendWorkbook } from '../../utils/exporter.js';
import { loadBrand, fetchLogo } from '../../utils/companyBrand.js';

// GET /treasury/payments/export.xlsx — branded register of (scoped) payments.
export const exportPayments = asyncHandler(async (req, res) => {
  const scope = await treasuryScopeWhere(req.user, req.actingCompanyId);
  const rows = await prisma.paymentRequest.findMany({ where: { ...scope, deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 5000 });
  const benIds = [...new Set(rows.map((r) => r.beneficiaryId).filter(Boolean))];
  const bens = benIds.length ? await prisma.beneficiary.findMany({ where: { id: { in: benIds } }, select: { id: true, name: true } }) : [];
  const nameById = Object.fromEntries(bens.map((b) => [b.id, b.name]));
  const columns = [
    { header: 'Number', key: 'number', width: 18 },
    { header: 'Description', key: 'description', width: 34 },
    { header: 'Beneficiary', key: 'beneficiary', width: 26 },
    { header: 'Currency', key: 'currency', width: 10 },
    { header: 'Total', key: 'total', width: 16 },
    { header: 'Paid', key: 'paid', width: 16 },
    { header: 'Status', key: 'status', width: 22 },
    { header: 'Due Date', key: 'dueDate', width: 14 },
  ];
  const data = rows.map((r) => ({
    number: r.number, description: r.description, beneficiary: r.beneficiaryId ? (nameById[r.beneficiaryId] || '') : '',
    currency: r.currency, total: Number(r.totalAmount), paid: Number(r.paidAmount || 0), status: r.status,
    dueDate: r.dueDate ? new Date(r.dueDate).toISOString().slice(0, 10) : '',
  }));
  const { company, brand, addressLines } = await loadBrand(req.actingCompanyId);
  const logoBuffer = await fetchLogo(company?.logoUrl);
  const wb = await buildListWorkbook({ title: 'Payments', columns, rows: data, companyName: company?.name, brand, addressLines, logoBuffer });
  await sendWorkbook(res, wb, `treasury-payments-${Date.now()}.xlsx`);
});
