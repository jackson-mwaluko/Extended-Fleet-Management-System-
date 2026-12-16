/*
 * Payment request types and their beneficiary lines.
 *
 * Every request raised from the Payment Requests page has one or more lines:
 * who is paid, how, how much and why. A single payment has one line; a bulk
 * payment many (approved once on the total, paid line by line by Treasury).
 * An account funding request tops up one or more of the company's own
 * accounts (a project or site account, a mobile money float, petty cash,
 * another group company's account): its lines name the account, and Treasury
 * pays it as a transfer between own accounts.
 *
 * This file is pure apart from the duplicate lookup: the types, the fields
 * each payment method needs, validation, in-batch and recent duplicates, and
 * the per-payment limits Finance can set by method.
 */
import prisma from '../../config/prisma.js';

export const REQUEST_TYPES = {
  PAYMENT: { label: 'Payment', bulk: false, funding: false, docs: [] },
  BULK_PAYMENT: { label: 'Bulk payment', bulk: true, funding: false, docs: ['PAYMENT_SCHEDULE'] },
  ACCOUNT_FUNDING: { label: 'Account funding', bulk: false, funding: true, docs: [] },
  BULK_FUNDING: { label: 'Bulk account funding', bulk: true, funding: true, docs: [] },
  SUPPLIER_PAYMENT: { label: 'Supplier payment', bulk: false, funding: false, docs: ['INVOICE', 'PROFORMA_INVOICE', 'QUOTATION'] },
  REIMBURSEMENT: { label: 'Employee reimbursement', bulk: false, funding: false, docs: ['RECEIPT', 'REIMBURSEMENT_EVIDENCE'] },
  ADVANCE: { label: 'Employee advance', bulk: false, funding: false, docs: [] },
};
export const DOC_TYPES = {
  INVOICE: 'Invoice', PROFORMA_INVOICE: 'Proforma invoice', RECEIPT: 'Receipt', QUOTATION: 'Quotation',
  REIMBURSEMENT_EVIDENCE: 'Reimbursement evidence', PAYMENT_SCHEDULE: 'Payment schedule', CONTRACT: 'Contract', SUPPORTING: 'Other supporting document',
};

/** What each payment method needs on a line: required fields and the optional ones shown. */
export const METHOD_FIELDS = {
  BANK_TRANSFER: { label: 'Bank transfer', required: ['bankName', 'accountName', 'accountNumber'], optional: ['branchName', 'swiftCode'] },
  MOBILE_MONEY: { label: 'Mobile money', required: ['mobileNetwork', 'mobileNumber'], optional: ['accountName'] },
  CASH: { label: 'Cash', required: [], optional: [] },
  CHEQUE: { label: 'Cheque', required: ['chequePayee'], optional: [] },
  CORPORATE_CARD: { label: 'Corporate card', required: ['cardReference'], optional: [] },
  INTERNAL_TRANSFER: { label: 'Internal account transfer', required: [], optional: [] },
  INTERNATIONAL_TRANSFER: { label: 'International transfer', required: ['bankName', 'accountName', 'swiftCode', 'country'], optional: ['accountNumber', 'iban', 'branchName'] },
};
export const FIELD_LABEL = {
  bankName: 'Bank', branchName: 'Branch', accountName: 'Account name', accountNumber: 'Account number', swiftCode: 'SWIFT/BIC', iban: 'IBAN',
  country: 'Country', mobileNetwork: 'Network', mobileNumber: 'Mobile number', chequePayee: 'Cheque payable to', cardReference: 'Card (last 4 digits or name)',
};
const TEXT = ['beneficiaryName', 'beneficiaryType', 'bankName', 'branchName', 'accountName', 'accountNumber', 'swiftCode', 'iban', 'country', 'mobileNetwork', 'mobileNumber', 'chequePayee', 'cardReference', 'purpose', 'reference'];
export const MAX_LINES = 500;
const DUPLICATE_DAYS = 30;

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const clean = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const digits = (v) => String(v || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
export const money = (n, c) => `${c || 'TZS'} ${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

export function requestType(v) {
  const t = String(v || 'PAYMENT').toUpperCase();
  return REQUEST_TYPES[t] ? t : null;
}

/**
 * Validate and normalise the lines of a request (pure).
 * input lines: [{ beneficiaryName, paymentMethod, amount, purpose, bankName…, beneficiaryId?, fundAccountId? }]
 * opts: { type, method (the request's default), currency, limits: { METHOD: max }, fundAccounts: Map id → account }
 * Returns { lines, errors: [{ line, field?, message }], total }.
 */
export function validateLines(input, { type = 'PAYMENT', method = 'BANK_TRANSFER', currency = 'TZS', limits = {}, fundAccounts = new Map() } = {}) {
  const t = REQUEST_TYPES[type] || REQUEST_TYPES.PAYMENT;
  const list = Array.isArray(input) ? input : [];
  const errors = [];
  if (!list.length) errors.push({ line: 0, message: t.funding ? 'Choose the account to fund.' : 'Add who is to be paid.' });
  if (!t.bulk && list.length > 1) errors.push({ line: 0, message: `A ${t.label.toLowerCase()} pays one ${t.funding ? 'account' : 'beneficiary'}: use a bulk request for more.` });
  if (list.length > MAX_LINES) errors.push({ line: 0, message: `At most ${MAX_LINES} lines in one request.` });
  const lines = list.slice(0, MAX_LINES).map((raw, i) => {
    const n = i + 1;
    const l = Object.fromEntries(TEXT.map((k) => [k, clean(raw?.[k], k === 'purpose' ? 500 : 200) || null]));
    l.sequence = n;
    l.amount = round2(raw?.amount);
    l.paymentMethod = String(raw?.paymentMethod || method || 'BANK_TRANSFER').toUpperCase();
    l.beneficiaryId = raw?.beneficiaryId || null;
    l.beneficiaryBankAccountId = raw?.beneficiaryBankAccountId || null;
    l.fundAccountId = raw?.fundAccountId || null;
    const err = (message, field = null) => errors.push({ line: n, field, message });
    if (!(l.amount > 0)) err('Enter an amount above zero.', 'amount');
    if (t.funding) {
      const acc = l.fundAccountId ? fundAccounts.get(l.fundAccountId) : null;
      if (!acc) err('Choose one of the company\'s accounts to fund.', 'fundAccountId');
      else {
        if (acc.currency !== currency) err(`${acc.name} is in ${acc.currency}; this request is in ${currency}.`, 'fundAccountId');
        l.beneficiaryName = acc.name;
        l.beneficiaryType = 'OWN_ACCOUNT';
        l.accountName = acc.name;
        l.accountNumber = acc.accountNumber || null;
        l.bankName = acc.bankName || null;
        l.paymentMethod = 'INTERNAL_TRANSFER';
      }
    } else {
      if (!l.beneficiaryName) err('Name who is paid.', 'beneficiaryName');
      const spec = METHOD_FIELDS[l.paymentMethod];
      if (!spec) err('Choose how it is paid.', 'paymentMethod');
      else {
        for (const f of spec.required) if (!l[f]) err(`${FIELD_LABEL[f]} is needed for ${spec.label.toLowerCase()}.`, f);
        if (l.paymentMethod === 'MOBILE_MONEY' && l.mobileNumber && digits(l.mobileNumber).length < 9) err('Enter the full mobile number.', 'mobileNumber');
        // Only the fields the method uses are kept.
        for (const f of Object.keys(FIELD_LABEL)) if (![...spec.required, ...spec.optional].includes(f)) l[f] = null;
      }
    }
    const limit = Number(limits?.[l.paymentMethod]);
    if (limit > 0 && l.amount > limit) err(`${METHOD_FIELDS[l.paymentMethod]?.label || l.paymentMethod} pays at most ${money(limit, currency)} a payment.`, 'amount');
    return l;
  });
  // The same beneficiary account and amount twice in one batch.
  const seen = new Map();
  for (const l of lines) {
    const who = digits(l.accountNumber || l.mobileNumber || l.iban || (l.fundAccountId ? `ACC${l.fundAccountId}` : '')) || clean(l.beneficiaryName).toLowerCase();
    const key = `${who}|${l.amount}`;
    if (who && l.amount > 0) {
      if (seen.has(key)) errors.push({ line: l.sequence, field: 'amount', message: `Same beneficiary and amount as line ${seen.get(key)}. Combine the charges if both are due, or remove the duplicate.` });
      else seen.set(key, l.sequence);
    }
  }
  return { lines, errors, total: round2(lines.reduce((s, l) => s + (l.amount > 0 ? l.amount : 0), 0)) };
}

/**
 * Lines of other requests (open or paid in the last 30 days) to the same
 * account or mobile number for the same amount: a warning on each line, for
 * the requester and the approvers (never a block: rent is paid monthly).
 */
export async function recentDuplicates(companyId, lines, { exceptRequestId = null, db = prisma } = {}) {
  const keys = lines.map((l) => ({ acc: l.accountNumber ? digits(l.accountNumber) : null, mob: l.mobileNumber ? digits(l.mobileNumber) : null, amount: l.amount }));
  const numbers = [...new Set(lines.flatMap((l) => [l.accountNumber, l.mobileNumber]).filter(Boolean))];
  if (!numbers.length) return lines.map(() => []);
  const since = new Date(Date.now() - DUPLICATE_DAYS * 864e5);
  const rows = await db.paymentRequestLine.findMany({
    where: { companyId, createdAt: { gte: since }, status: { not: 'CANCELLED' }, ...(exceptRequestId ? { requestId: { not: exceptRequestId } } : {}), OR: [{ accountNumber: { in: numbers } }, { mobileNumber: { in: numbers } }] },
    include: { request: { select: { number: true, status: true, deletedAt: true } } },
    take: 500,
  }).catch(() => []);
  const live = rows.filter((r) => r.request && !r.request.deletedAt && !['REJECTED', 'CANCELLED'].includes(r.request.status));
  return keys.map((k) => live
    .filter((r) => Math.abs(Number(r.amount) - k.amount) < 0.01 && ((k.acc && digits(r.accountNumber) === k.acc) || (k.mob && digits(r.mobileNumber) === k.mob)))
    .slice(0, 5)
    .map((r) => ({ number: r.request.number, status: r.request.status, amount: Number(r.amount), beneficiary: r.beneficiaryName, at: r.createdAt })));
}

/** Required document types still missing for a request type (pure): [] when satisfied. */
export function missingDocs(type, documents = []) {
  const need = REQUEST_TYPES[type]?.docs || [];
  if (!need.length) return [];
  const have = new Set(documents.map((d) => String(d.docType || '').toUpperCase()));
  return need.some((d) => have.has(d)) ? [] : need;
}

/** The payee summary shown on lists: one name, or "N beneficiaries" (pure). */
export function payeeOf(lines) {
  if (!lines.length) return null;
  return lines.length === 1 ? lines[0].beneficiaryName : `${lines.length} ${lines.every((l) => l.beneficiaryType === 'OWN_ACCOUNT') ? 'accounts' : 'beneficiaries'}`;
}
