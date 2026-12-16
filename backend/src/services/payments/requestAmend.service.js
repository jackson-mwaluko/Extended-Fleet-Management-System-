/*
 * Amending a payment request after it was submitted.
 *
 *   Finance (the verify roles: Finance Manager, Finance Officer, Treasury,
 *   GCFO, Super Admin) reviews requests from every department and may correct
 *   amounts, beneficiaries and their accounts, payment methods, the
 *   accounting allocation (category, department, business unit, cost
 *   centre), dates and documents: while it is in approval, approved, or
 *   scheduled; on a partly paid request only the allocation and documents.
 *   The requester corrects their own request once it is returned, then
 *   resubmits it.
 *
 * Every amendment needs a reason and keeps each field's old and new value
 * (PaymentRequestAmendment, shown on the request). A material change by
 * Finance (the total goes up, a beneficiary or their account changes, a
 * beneficiary is added, or a payment method changes) sends the request back
 * into its approval chain for a fresh round: approvals given for the old
 * details never cover the new ones. A request inside a Treasury payment
 * cannot have its lines changed until that payment is cancelled.
 * The requester is told of every amendment by Finance.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { canAccessCompany } from '../../utils/companyScope.js';
import { FINANCE_VERIFY_ROLES } from '../finance/constants.js';
import { PAYMENT_CATEGORIES } from './categories.js';
import { addHistory, loadRequest, notifyLevel, requesterIds, submitToChain, tell } from './paymentRequest.service.js';
import { DOC_TYPES, FIELD_LABEL, METHOD_FIELDS, payeeOf } from './requestLines.js';
import { checkLines, DEPARTMENTS, PRIORITIES } from './requestHub.service.js';

const FINANCE_STATUSES = ['SUBMITTED', 'APPROVED', 'READY_FOR_PAYMENT', 'PARTIALLY_PAID', 'RETURNED'];
const REAPPROVE_FROM = ['SUBMITTED', 'APPROVED', 'READY_FOR_PAYMENT'];
const LINE_FIELDS = ['beneficiaryName', 'paymentMethod', 'fundAccountId', 'bankName', 'branchName', 'accountName', 'accountNumber', 'swiftCode', 'iban', 'country', 'mobileNetwork', 'mobileNumber', 'chequePayee', 'cardReference', 'amount', 'purpose', 'reference'];
// Who is paid and where the money goes: changing any of these needs approval again.
const IDENTITY = new Set(['beneficiaryName', 'fundAccountId', 'bankName', 'accountNumber', 'swiftCode', 'iban', 'mobileNumber', 'chequePayee', 'cardReference', 'paymentMethod']);
const HEADER_LABEL = {
  description: 'Purpose', justification: 'Justification', department: 'Department', departmentId: 'Business unit', costCentreId: 'Cost centre', category: 'Accounting category',
  paymentMethod: 'Preferred payment method', dueDate: 'Preferred payment date', priority: 'Priority', total: 'Total',
};
const LINE_LABEL = { ...FIELD_LABEL, beneficiaryName: 'Beneficiary', paymentMethod: 'Payment method', fundAccountId: 'Account to fund', amount: 'Amount', purpose: 'Purpose', reference: 'Reference' };
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const norm = (v) => (v == null || v === '' ? null : v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'number' ? round2(v) : String(v).trim());
const bad = (m) => ApiError.badRequest(m);
const isFinance = (user) => FINANCE_VERIFY_ROLES.includes(user.role);

/**
 * What changed between two versions of a request (pure).
 * before/after: { header: {...}, lines: [{ id?, sequence, ...LINE_FIELDS }] }
 * Returns { changes: [{ field, label, line?, from, to }], material }.
 */
export function diffRequest(before, after) {
  const changes = [];
  let material = false;
  for (const [k, label] of Object.entries(HEADER_LABEL)) {
    if (!(k in after.header)) continue;
    const from = norm(before.header[k]);
    const to = norm(after.header[k]);
    if (from === to) continue;
    changes.push({ field: k, label, from, to });
    if (k === 'total' && Number(to) > Number(from) + 0.005) material = true;
    if (k === 'paymentMethod') material = true;
  }
  const old = new Map(before.lines.map((l) => [l.id, l]));
  const kept = new Set();
  for (const l of after.lines) {
    const prev = l.id ? old.get(l.id) : null;
    if (!prev) {
      changes.push({ field: 'line', label: 'Beneficiary added', line: l.sequence, from: null, to: `${l.beneficiaryName} · ${l.amount}` });
      material = true;
      continue;
    }
    kept.add(prev.id);
    const codes = (line) => (line.charges || []).map((charge) => charge.code).sort().join(', ');
    const oldCodes = codes(prev);
    const newCodes = codes(l);
    if (oldCodes !== newCodes) {
      changes.push({ field: 'charges', label: 'Saved charges', line: l.sequence, from: oldCodes || null, to: newCodes || null });
      material = true;
    }
    for (const f of LINE_FIELDS) {
      const from = norm(prev[f]);
      const to = norm(l[f]);
      if (from === to) continue;
      changes.push({ field: f, label: LINE_LABEL[f] || f, line: l.sequence, from, to });
      if (IDENTITY.has(f)) material = true;
      if (f === 'amount' && Number(to) > Number(from) + 0.005) material = true;
    }
  }
  for (const prev of before.lines) {
    if (!kept.has(prev.id)) changes.push({ field: 'line', label: 'Beneficiary removed', line: prev.sequence, from: `${prev.beneficiaryName} · ${norm(prev.amount)}`, to: null });
  }
  return { changes, material };
}

/** Who may amend now, and how (null when nobody may). */
export function amendRole(user, r) {
  if (isFinance(user) && FINANCE_STATUSES.includes(r.status)) return 'FINANCE';
  if (r.status === 'RETURNED' && (requesterIds(r).includes(user.id) || user.role === 'SUPER_ADMIN')) return 'REQUESTER';
  return null;
}

// A Treasury payment not yet paid or cancelled, for the whole request or any of its lines: its
// instruction holds the beneficiary's account, so the lines may not change under it.
export function liveTreasuryLine(requestId, lineIds, db = prisma) {
  return db.paymentBatchItem.findFirst({
    where: {
      OR: [
        { sourceType: 'PAYMENT_REQUEST', sourceId: requestId },
        { sourceType: 'PAYMENT_REQUEST_LINE', sourceId: { in: lineIds } },
      ],
      status: { in: ['PENDING', 'PROCESSING'] },
      batch: { status: { in: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SUBMITTED'] } },
    },
    include: { batch: { select: { number: true } } },
  });
}

/**
 * Amend a request. body: { reason, description?, justification?, department?, departmentId?, costCentreId?,
 * category? (Finance), paymentMethod?, dueDate?, priority?, lines? (the full new list; existing lines keep
 * their id), addDocuments? [{ docType, fileName, fileKey, fileUrl, line? }], removeDocumentIds? [] }
 */
export async function amend(req, id, body = {}) {
  const user = req.user;
  const r = await loadRequest(id);
  if (!(await canAccessCompany(user, r.companyId))) throw ApiError.forbidden('No access to this company');
  const role = amendRole(user, r);
  if (!role) throw ApiError.forbidden(isFinance(user) ? 'This request can no longer be amended.' : 'Only Finance amends a request; you can correct yours once it is returned to you.');
  const reason = String(body.reason || '').trim();
  if (role === 'FINANCE' && reason.length < 3) throw bad('Say why the request is amended.');
  const meta = r.riskFlags && typeof r.riskFlags === 'object' ? r.riskFlags : {};
  const oldLines = await prisma.paymentRequestLine.findMany({ where: { requestId: r.id }, orderBy: { sequence: 'asc' } });
  const touchesLines = Array.isArray(body.lines) || body.paymentMethod !== undefined;
  if (touchesLines && Number(r.paidAmount) > 0.005) throw ApiError.conflict('Part of it is paid: only the accounting allocation and documents can be amended now.');
  const assertUnlocked = async (db) => {
    const live = await liveTreasuryLine(r.id, oldLines.map((line) => line.id), db);
    if (live) throw ApiError.conflict(`It is in Treasury payment ${live.batch.number}. Treasury must cancel the instruction before the lines can change.`);
  };
  if (touchesLines) await assertUnlocked(prisma);

  // The new version.
  const header = {};
  if (body.description !== undefined) { header.description = String(body.description || '').trim().slice(0, 500); if (header.description.length < 3) throw bad('Say what the payment is for.'); }
  if (body.justification !== undefined) header.justification = String(body.justification || '').trim().slice(0, 2000) || null;
  if (body.department !== undefined) { header.department = String(body.department || '').toUpperCase(); if (!DEPARTMENTS[header.department]) throw bad('Choose the department.'); }
  if (body.departmentId !== undefined) header.departmentId = body.departmentId || null;
  if (body.costCentreId !== undefined) header.costCentreId = body.costCentreId || null;
  if (body.category !== undefined) {
    if (role !== 'FINANCE') throw ApiError.forbidden('Only Finance sets the accounting category.');
    const cat = PAYMENT_CATEGORIES.find((c) => c.code === String(body.category).toUpperCase() && !c.postingOnly);
    if (!cat || (cat.transfer !== (meta.category === 'ACCOUNT_FUNDING'))) throw bad('Choose an accounting category for this kind of request.');
    header.category = cat.code;
  }
  if (body.paymentMethod !== undefined) { header.paymentMethod = String(body.paymentMethod || '').toUpperCase(); if (!METHOD_FIELDS[header.paymentMethod]) throw bad('Choose the payment method.'); }
  if (body.dueDate !== undefined) { header.dueDate = body.dueDate ? new Date(body.dueDate) : null; if (header.dueDate && Number.isNaN(header.dueDate.getTime())) throw bad('Enter the preferred payment date.'); }
  if (body.priority !== undefined) { header.priority = String(body.priority || '').toUpperCase(); if (!PRIORITIES[header.priority]) throw bad('Choose the priority.'); }
  for (const [k, model] of [['departmentId', 'department'], ['costCentreId', 'costCentre']]) {
    if (!header[k]) continue;
    const row = await prisma[model].findUnique({ where: { id: String(header[k]) }, select: { companyId: true } }).catch(() => null);
    if (!row || (row.companyId && row.companyId !== r.companyId)) throw bad(`Choose one of the company's ${model === 'department' ? 'business units' : 'cost centres'}.`);
  }

  let newLines = null;
  if (Array.isArray(body.lines)) {
    const priced = oldLines.some((line) => line.charges?.length);
    const { lines, errors } = await checkLines(r.companyId, {
      requestType: r.requestType, currency: r.currency, paymentMethod: header.paymentMethod || r.paymentMethod, lines: body.lines, fleetAssets: r.fleetAssets,
    }, { exceptRequestId: r.id, useSavedAmounts: !priced });
    if (errors.length) throw bad(errors.map((e) => (e.line ? `Line ${e.line}: ${e.message}` : e.message)).join(' '));
    const known = new Set(oldLines.map((l) => l.id));
    newLines = lines.map((l, i) => ({ ...l, id: known.has(body.lines[i]?.id) ? body.lines[i].id : null }));
    header.total = round2(newLines.reduce((s, l) => s + l.amount, 0));
  }

  const before = {
    header: { description: r.description, justification: r.businessJustification, department: meta.department, departmentId: r.departmentId, costCentreId: r.costCentreId, category: meta.category, paymentMethod: r.paymentMethod, dueDate: r.dueDate, priority: r.priority, total: Number(r.totalAmount) },
    lines: oldLines.map((l) => ({ ...l, amount: Number(l.amount) })),
  };
  const { changes, material } = diffRequest(before, { header, lines: newLines || before.lines });
  const addDocs = (Array.isArray(body.addDocuments) ? body.addDocuments : []).filter((d) => d && (d.fileKey || d.fileUrl)).slice(0, 50);
  const removeIds = (Array.isArray(body.removeDocumentIds) ? body.removeDocumentIds : []).map(String);
  const removed = removeIds.length ? await prisma.paymentSupportingDocument.findMany({ where: { id: { in: removeIds }, requestId: r.id } }) : [];
  for (const d of addDocs) changes.push({ field: 'document', label: 'Document added', line: Number(d.line) || null, from: null, to: `${d.fileName || 'document'} (${DOC_TYPES[String(d.docType || '').toUpperCase()] || 'supporting'})` });
  for (const d of removed) changes.push({ field: 'document', label: 'Document removed', from: d.fileName, to: null });
  if (!changes.length) throw bad('Nothing was changed.');

  const reapproval = role === 'FINANCE' && material && REAPPROVE_FROM.includes(r.status);
  const out = await prisma.$transaction(async (tx) => {
    const data = { updatedById: user.id };
    if (header.description !== undefined) data.description = header.description;
    if (header.justification !== undefined) data.businessJustification = header.justification;
    if (header.departmentId !== undefined) data.departmentId = header.departmentId;
    if (header.costCentreId !== undefined) data.costCentreId = header.costCentreId;
    if (header.paymentMethod !== undefined) data.paymentMethod = header.paymentMethod;
    if (header.dueDate !== undefined) data.dueDate = header.dueDate;
    if (header.priority !== undefined) data.priority = meta.emergency ? 'CRITICAL' : header.priority;
    if (header.total !== undefined) Object.assign(data, { totalAmount: header.total, amountBeforeTax: header.total, baseAmount: header.total, outstandingAmount: round2(header.total - Number(r.paidAmount || 0)) });
    data.riskFlags = { ...meta, ...(header.department ? { department: header.department } : {}), ...(header.category ? { category: header.category } : {}), ...(newLines ? { payee: payeeOf(newLines) } : {}) };
    const updated = await tx.paymentRequest.updateMany({ where: { id: r.id, status: r.status, updatedAt: r.updatedAt }, data });
    if (!updated.count) throw ApiError.conflict('The request changed while you were editing it. Refresh and try again.');
    if (touchesLines) await assertUnlocked(tx);
    let fresh = await tx.paymentRequest.findUnique({ where: { id: r.id } });
    if (newLines) {
      const keep = new Set(newLines.filter((l) => l.id).map((l) => l.id));
      const gone = oldLines.filter((l) => !keep.has(l.id)).map((l) => l.id);
      if (gone.length) {
        await tx.paymentSupportingDocument.updateMany({ where: { lineId: { in: gone } }, data: { lineId: null } });
        await tx.paymentRequestLine.deleteMany({ where: { id: { in: gone } } });
      }
      for (const l of newLines) {
        const fields = Object.fromEntries([...LINE_FIELDS, 'beneficiaryId', 'beneficiaryBankAccountId', 'beneficiaryType'].map((f) => [f, l[f] ?? null]));
        const lineData = { ...fields, sequence: l.sequence, duplicateOf: l.duplicateOf?.length ? l.duplicateOf : undefined, charges: l.charges };
        if (l.id) await tx.paymentRequestLine.update({ where: { id: l.id }, data: lineData });
        else await tx.paymentRequestLine.create({ data: { ...lineData, companyId: r.companyId, requestId: r.id } });
      }
    }
    if (removed.length) await tx.paymentSupportingDocument.deleteMany({ where: { id: { in: removed.map((d) => d.id) } } });
    const lineIds = newLines ? (await tx.paymentRequestLine.findMany({ where: { requestId: r.id }, orderBy: { sequence: 'asc' } })).map((l) => l.id) : oldLines.map((l) => l.id);
    for (const d of addDocs) {
      await tx.paymentSupportingDocument.create({ data: { companyId: r.companyId, requestId: r.id, lineId: d.line ? lineIds[Number(d.line) - 1] || null : null, docType: DOC_TYPES[String(d.docType || '').toUpperCase()] ? String(d.docType).toUpperCase() : 'SUPPORTING', fileName: String(d.fileName || 'document').slice(0, 200), fileKey: d.fileKey || null, fileUrl: d.fileUrl || null, uploadedById: user.id } });
    }
    const why = reason || 'Corrected by the requester';
    await addHistory(tx, fresh, 'AMEND', { from: r.status, to: r.status, user, comment: why });
    let levels = [];
    if (reapproval) {
      // A fresh approval round on the amended details: the old approvals do not cover them.
      const restarted = await submitToChain(tx, { ...fresh, status: r.status }, user);
      fresh = restarted.fresh;
      levels = restarted.levels;
      await addHistory(tx, fresh, 'REAPPROVAL', { from: r.status, to: 'SUBMITTED', user, comment: 'Material amendment: back for approval' });
    }
    const amendment = await tx.paymentRequestAmendment.create({ data: {
      companyId: r.companyId, requestId: r.id, userId: user.id, userRole: user.role, byFinance: role === 'FINANCE', reason: why,
      changes, material, reapproval, statusBefore: r.status, statusAfter: fresh.status,
    } });
    return { fresh, levels, amendment };
  });

  await logActivity({ userId: user.id, action: 'AMEND', entity: 'PaymentRequest', entityId: r.id, metadata: { number: r.number, material, reapproval, fields: changes.map((c) => c.field) }, ipAddress: req.ip }).catch(() => null);
  const summary = changes.slice(0, 4).map((c) => `${c.label}${c.line ? ` (line ${c.line})` : ''}: ${c.from ?? '—'} → ${c.to ?? '—'}`).join('; ');
  if (role === 'FINANCE') {
    await tell(requesterIds(out.fresh).filter((x) => x !== user.id), out.fresh, {
      severity: reapproval ? 'WARNING' : 'INFO', title: `Amended by Finance: ${out.fresh.number}`,
      message: `${reason}. ${summary}${changes.length > 4 ? ` and ${changes.length - 4} more` : ''}.${reapproval ? ' The change is material, so it goes through approval again.' : ''}`,
      link: `/payment-requests?id=${r.id}`,
    }).catch(() => null);
    if (reapproval && out.levels[0]) await notifyLevel(out.fresh, out.levels[0], 1, out.levels.length).catch(() => null);
  }
  return out;
}

/** The amendments of a request, newest first, with who made them. */
export async function amendmentsOf(requestId) {
  const rows = await prisma.paymentRequestAmendment.findMany({ where: { requestId }, orderBy: { createdAt: 'desc' } }).catch(() => []);
  const ids = [...new Set(rows.map((a) => a.userId).filter(Boolean))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, email: true } }) : [];
  const name = Object.fromEntries(users.map((u) => [u.id, [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email]));
  return rows.map((a) => ({ ...a, by: name[a.userId] || null }));
}
