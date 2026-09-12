import Decimal from 'decimal.js';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { nextBatchNumber } from './reference.js';

const D = (n) => new Decimal(n || 0);

// Create a batch from a set of payment requests. Requests must be in the same
// company/currency and be at a payable stage. Beneficiary detail is snapshotted
// onto the item so the bank file is stable even if the beneficiary later changes.
const PAYABLE = ['READY_FOR_PAYMENT', 'APPROVED', 'SENT_TO_TREASURY', 'PAYMENT_PREPARED', 'PENDING_TREASURY_VERIFICATION', 'PARTIALLY_PAID'];

export async function createBatch({ companyId, name, bankAccountId, method, paymentRequestIds, scheduledDate }, actor) {
  if (!companyId) throw ApiError.badRequest('companyId is required');
  if (!paymentRequestIds?.length) throw ApiError.badRequest('Select at least one payment request');

  const prs = await prisma.paymentRequest.findMany({
    where: { id: { in: paymentRequestIds }, companyId, deletedAt: null },
    include: { beneficiary: { include: { bankAccounts: { where: { isActive: true } } } } },
  });
  if (prs.length !== paymentRequestIds.length) throw ApiError.badRequest('Some payments were not found in this company');
  const bad = prs.filter((p) => !PAYABLE.includes(p.status));
  if (bad.length) throw ApiError.badRequest(`These payments are not payable: ${bad.map((b) => b.number).join(', ')}`);
  const currencies = [...new Set(prs.map((p) => p.currency))];
  if (currencies.length > 1) throw ApiError.badRequest('A batch must be a single currency');

  const number = await nextBatchNumber();
  const total = prs.reduce((a, p) => a.plus(D(p.outstandingAmount).greaterThan(0) ? p.outstandingAmount : p.totalAmount), D(0));

  const batch = await prisma.paymentBatch.create({
    data: {
      number, companyId, name: name || `Batch ${number}`, bankAccountId: bankAccountId || null,
      method: method || 'BANK_TRANSFER', currency: currencies[0] || 'TZS', status: 'DRAFT',
      totalAmount: total.toFixed(2), count: prs.length, scheduledDate: scheduledDate ? new Date(scheduledDate) : null, createdById: actor.id,
      items: {
        create: prs.map((p, i) => {
          const acct = (p.beneficiary?.bankAccounts || []).find((a) => a.isPrimary) || (p.beneficiary?.bankAccounts || [])[0];
          const amt = D(p.outstandingAmount).greaterThan(0) ? p.outstandingAmount : p.totalAmount;
          return {
            companyId, paymentRequestId: p.id, sequence: i + 1,
            beneficiaryName: p.beneficiary?.name || null, bankName: acct?.bankName || null,
            accountNumber: acct?.accountNumber || acct?.mobileNumber || null, amount: D(amt).toFixed(2), reference: p.number,
          };
        }),
      },
    },
    include: { items: true },
  });
  return batch;
}

export async function approveBatch(id, actor) {
  const batch = await prisma.paymentBatch.findUnique({ where: { id } });
  if (!batch) throw ApiError.notFound('Batch not found');
  if (!['DRAFT', 'PENDING_APPROVAL'].includes(batch.status)) throw ApiError.badRequest('Batch cannot be approved from its current status');
  return prisma.paymentBatch.update({ where: { id }, data: { status: 'APPROVED', approvedById: actor.id, approvedAt: new Date() } });
}

// Escape a CSV field.
const q = (s) => { const v = s == null ? '' : String(s); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };

// Generate a bank file. CSV is the portable default; TZ_EFT is a simple
// fixed-column variant many local banks accept. Returns the file text + name.
export async function generateBankFile(id, format, actor) {
  const batch = await prisma.paymentBatch.findUnique({ where: { id }, include: { items: { orderBy: { sequence: 'asc' } } } });
  if (!batch) throw ApiError.notFound('Batch not found');
  if (!['APPROVED', 'FILE_GENERATED'].includes(batch.status)) throw ApiError.badRequest('Approve the batch before generating a bank file');

  const fmt = format || 'CSV';
  let content;
  if (fmt === 'TZ_EFT') {
    // beneficiary|bank|account|amount|reference  (pipe-delimited, no header)
    content = batch.items.map((it) => [it.beneficiaryName, it.bankName, it.accountNumber, D(it.amount).toFixed(2), it.reference].map((x) => String(x ?? '').replace(/\|/g, ' ')).join('|')).join('\n');
  } else {
    const header = ['Sequence', 'Beneficiary', 'Bank', 'AccountNumber', 'Amount', 'Currency', 'Reference'];
    const lines = batch.items.map((it) => [it.sequence, it.beneficiaryName, it.bankName, it.accountNumber, D(it.amount).toFixed(2), batch.currency, it.reference].map(q).join(','));
    content = [header.join(','), ...lines].join('\n');
  }
  const ext = fmt === 'TZ_EFT' ? 'txt' : 'csv';
  const fileName = `${batch.number}_${fmt}.${ext}`;
  await prisma.paymentBatch.update({ where: { id }, data: { status: 'FILE_GENERATED', fileFormat: fmt, fileName, generatedById: actor.id, generatedAt: new Date() } });
  return { fileName, content, format: fmt, contentType: ext === 'csv' ? 'text/csv' : 'text/plain' };
}

export async function markSubmitted(id, actor) {
  const batch = await prisma.paymentBatch.findUnique({ where: { id } });
  if (!batch) throw ApiError.notFound('Batch not found');
  if (batch.status !== 'FILE_GENERATED') throw ApiError.badRequest('Generate the bank file first');
  return prisma.paymentBatch.update({ where: { id }, data: { status: 'SUBMITTED' } });
}

export default { createBatch, approveBatch, generateBankFile, markSubmitted };
