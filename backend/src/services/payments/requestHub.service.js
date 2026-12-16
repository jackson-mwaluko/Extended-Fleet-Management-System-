/*
 * The Payment Requests page: one place where Finance and every department
 * raise, follow and approve payment requests. It adds to the payment request
 * service (paymentRequest.service.js), which keeps the rules: the approval
 * chain (kind 'payment', amount bands, emergency approvers), Finance's check,
 * Treasury's queue, the postings and the notifications.
 *
 *   options   what the form needs: request types, payment methods and their
 *             fields, departments, cost centres, saved beneficiaries, the
 *             company's own accounts (for funding), the requester's own
 *             salary account (for reimbursements and advances)
 *   check     validate lines and find duplicates without saving (the form
 *             and imports use it)
 *   create    a request with its lines and documents: submitted into its
 *             chain, or kept as a draft
 *   draft     change a draft, submit it, or delete it
 *   hub       the tabs: My requests, Awaiting my approval, Pending Finance
 *             verification, Approved – awaiting Treasury, Partially paid,
 *             Paid, Returned & rejected; with counts
 *   detail    the request with its lines, documents (per line too), and an
 *             approval timeline with the time spent at each step
 *   voucher   the payment request voucher (PDF)
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { logActivity } from '../../utils/activity.js';
import { accessibleCompanyIds, canAccessCompany, companyScopeWhere } from '../../utils/companyScope.js';
import { getFinanceSettings } from '../finance/ledger.service.js';
import { companyRatesToTzs } from '../../utils/displayCurrency.js';
import { FINANCE_VIEW_ROLES, FINANCE_VERIFY_ROLES } from '../finance/constants.js';
import { nameOf } from '../approvals/chain.service.js';
import { PAYMENT_CATEGORIES } from './categories.js';
import {
  createPaymentRequest, describeRequests, paymentInbox, requestDetail, saveLines, submitDraftRequest,
} from './paymentRequest.service.js';
import {
  DOC_TYPES, FIELD_LABEL, MAX_LINES, METHOD_FIELDS, REQUEST_TYPES, missingDocs, payeeOf, recentDuplicates, requestType, validateLines,
} from './requestLines.js';
import { amountInWords, letterheadFor, render } from '../treasury/documents.service.js';
import { priceRequestLines, requestFleet } from './requestPricing.js';

export const DEPARTMENTS = {
  GENERAL: 'General', FINANCE: 'Finance', OPERATIONS: 'Operations', HR: 'HR & Payroll', PROCUREMENT: 'Procurement', WORKSHOP: 'Workshop',
  COMPLIANCE: 'Compliance', INSURANCE: 'Insurance', ICT: 'ICT', SHEQ: 'SHEQ', ADMINISTRATION: 'Administration',
};
export const PRIORITIES = { LOW: 'Low', NORMAL: 'Normal', HIGH: 'High', URGENT: 'Urgent' };
// The ledger account a request type posts to on approval (Finance can change the accounts per category).
const CATEGORY_OF = { PAYMENT: 'GENERAL', BULK_PAYMENT: 'GENERAL', SUPPLIER_PAYMENT: 'GENERAL', REIMBURSEMENT: 'EMPLOYEE_REIMBURSEMENT', ADVANCE: 'EMPLOYEE_ADVANCE', ACCOUNT_FUNDING: 'ACCOUNT_FUNDING', BULK_FUNDING: 'ACCOUNT_FUNDING' };
export const TABS = {
  mine: 'My requests', approve: 'Awaiting my approval', verify: 'Pending Finance verification', treasury: 'Approved – awaiting Treasury',
  partial: 'Partially paid', paid: 'Paid', returned: 'Returned & rejected', drafts: 'Drafts',
};
const TAB_STATUS = {
  verify: ['APPROVED'], treasury: ['READY_FOR_PAYMENT'], partial: ['PARTIALLY_PAID'], paid: ['PAID'], returned: ['RETURNED', 'REJECTED'], drafts: ['DRAFT'],
};
const bad = (m) => ApiError.badRequest(m);
const isFinance = (user) => FINANCE_VIEW_ROLES.includes(user.role);
const text = (v, max) => String(v ?? '').trim().slice(0, max);

async function companyFor(req, companyId) {
  const id = String(companyId || req.actingCompanyId || req.user.companyId || '');
  const ids = await accessibleCompanyIds(req.user);
  if (!id || (ids !== 'ALL' && !ids.includes(id))) throw ApiError.forbidden('Choose one of your companies');
  return id;
}

async function fundAccountsFor(companyId) {
  const rows = await prisma.finAccount.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true, kind: true, bankName: true, accountNumber: true, currency: true } });
  return new Map(rows.map((a) => [a.id, a]));
}

/**
 * The currencies a request can be in (never typed): TZS and USD, every
 * currency with an exchange rate set by Finance, the currencies of the
 * company's bank and cash accounts, and of its saved charges.
 */
export async function currenciesFor(companyId, { settings = null, accounts = null } = {}) {
  const [s, accs, rates] = await Promise.all([
    settings || getFinanceSettings(companyId).catch(() => ({})),
    accounts || prisma.finAccount.findMany({ where: { companyId, isActive: true }, select: { currency: true } }).catch(() => []),
    companyRatesToTzs(companyId).catch(() => null),
  ]);
  const codes = new Set(['TZS', 'USD', ...Object.keys(rates?.toTzs || {}), ...accs.map((a) => a.currency), ...(s?.paymentRequestCharges || []).map((c) => c.currency)].filter(Boolean).map((c) => String(c).toUpperCase()));
  const NAMES = { TZS: 'Tanzanian shilling', USD: 'US dollar', KES: 'Kenyan shilling', UGX: 'Ugandan shilling', RWF: 'Rwandan franc', ZMW: 'Zambian kwacha', MWK: 'Malawian kwacha', CDF: 'Congolese franc', BIF: 'Burundian franc', EUR: 'Euro', GBP: 'Pound sterling', ZAR: 'South African rand', MZN: 'Mozambican metical', CNY: 'Chinese yuan', AED: 'UAE dirham' };
  return [...codes].sort((a, b) => (a === 'TZS' ? -1 : b === 'TZS' ? 1 : a === 'USD' ? -1 : b === 'USD' ? 1 : a.localeCompare(b)))
    .map((code) => ({ code, name: NAMES[code] || code, rateToTzs: rates?.toTzs?.[code] ?? (code === 'TZS' ? 1 : null), charges: (s?.paymentRequestCharges || []).filter((c) => c.currency === code).length }));
}

/** What the request form needs, for one company. */
export async function options(req, { companyId } = {}) {
  const cid = await companyFor(req, companyId);
  const [departments, costCentres, beneficiaries, accounts, me, settings, fleetAssets, companies] = await Promise.all([
    prisma.department.findMany({ where: { OR: [{ companyId: cid }, { companyId: null }] }, select: { id: true, name: true }, orderBy: { name: 'asc' } }).catch(() => []),
    prisma.costCentre.findMany({ where: { OR: [{ companyId: cid }, { companyId: null }], isActive: true, deletedAt: null }, select: { id: true, name: true, code: true }, orderBy: { name: 'asc' } }).catch(() => []),
    prisma.beneficiary.findMany({
      where: { companyId: cid, isActive: true, deletedAt: null, blacklisted: false }, orderBy: { name: 'asc' }, take: 1000,
      select: { id: true, name: true, type: true, phone: true, bankAccounts: { select: { id: true, bankName: true, branchName: true, swiftCode: true, accountName: true, accountNumber: true, mobileNumber: true, currency: true, isPrimary: true } } },
    }).catch(() => []),
    fundAccountsFor(cid),
    prisma.employee.findFirst({ where: { userId: req.user.id }, select: { firstName: true, lastName: true, personalPhone: true, bankAccounts: { select: { bankName: true, accountNumber: true, accountName: true }, take: 1 } } }).catch(() => null),
    getFinanceSettings(cid),
    requestFleet(cid),
    prisma.company.findMany({ where: { deletedAt: null }, select: { id: true, name: true } }).then(async (all) => {
      const ids = await accessibleCompanyIds(req.user);
      return ids === 'ALL' ? all : all.filter((c) => ids.includes(c.id));
    }),
  ]);
  return {
    companyId: cid, companies,
    types: Object.entries(REQUEST_TYPES).map(([key, t]) => ({ key, ...t, docs: t.docs.map((d) => ({ key: d, label: DOC_TYPES[d] })) })),
    methods: Object.entries(METHOD_FIELDS).map(([key, m]) => ({ key, ...m, limit: Number(settings.paymentLimits?.[key]) || null })),
    fieldLabels: FIELD_LABEL, docTypes: DOC_TYPES, departments: DEPARTMENTS, priorities: PRIORITIES,
    // Finance sets the accounting category when it amends a request.
    categories: PAYMENT_CATEGORIES.filter((c) => !c.postingOnly && (!c.department || c.code === 'GENERAL')).map((c) => ({ code: c.code, label: c.label, transfer: !!c.transfer })),
    orgDepartments: departments, costCentres,
    beneficiaries: beneficiaries.map((b) => ({ id: b.id, name: b.name, type: b.type, phone: b.phone, accounts: b.bankAccounts })),
    accounts: [...accounts.values()],
    fleetAssets, charges: settings.paymentRequestCharges || [],
    currencies: await currenciesFor(cid, { settings, accounts: [...accounts.values()] }),
    me: me ? { name: [me.firstName, me.lastName].filter(Boolean).join(' '), phone: me.personalPhone || null, bank: me.bankAccounts?.[0] || null } : null,
  };
}

/** Validate a request's lines for a company, with duplicates (nothing saved). */
export async function checkLines(companyId, body, { exceptRequestId = null, useSavedAmounts = false } = {}) {
  const type = requestType(body.requestType);
  if (!type) throw bad('Choose the kind of request.');
  const currency = text(body.currency || 'TZS', 3).toUpperCase();
  const [settings, fundAccounts, fleetAssets] = await Promise.all([
    getFinanceSettings(companyId), REQUEST_TYPES[type].funding ? fundAccountsFor(companyId) : new Map(), requestFleet(companyId, body.fleetAssets ?? []),
  ]);
  const input = Array.isArray(body.lines) ? body.lines.slice(0, MAX_LINES + 1) : [];
  const priced = useSavedAmounts ? { lines: input, errors: [] } : priceRequestLines(input, settings.paymentRequestCharges || [], fleetAssets, currency);
  const out = validateLines(priced.lines, { type, method: body.paymentMethod, currency, limits: settings.paymentLimits, fundAccounts });
  const invalidPrices = new Set(priced.errors.map((error) => error.line));
  out.errors = [...priced.errors, ...out.errors.filter((error) => error.field !== 'amount' || !invalidPrices.has(error.line))];
  const dupes = await recentDuplicates(companyId, out.lines, { exceptRequestId });
  out.lines.forEach((line, index) => {
    line.duplicateOf = dupes[index];
    line.charges = priced.lines[index]?.charges;
    line.chargeCodes = priced.lines[index]?.chargeCodes;
  });
  if (out.total >= 1e16) out.errors.push({ line: 0, field: 'amount', message: 'The total exceeds the maximum request amount.' });
  return { type, currency, fleetAssets, ...out };
}

export async function check(req, body = {}) {
  const companyId = await companyFor(req, body.companyId);
  const { lines, errors, total, currency } = await checkLines(companyId, body, { exceptRequestId: body.requestId ? String(body.requestId) : null });
  return { lines, errors, total, currency, warnings: lines.filter((l) => l.duplicateOf?.length).map((l) => ({ line: l.sequence, message: `Looks like ${l.duplicateOf.map((d) => `${d.number} (${d.beneficiary}, ${d.status.toLowerCase().replace(/_/g, ' ')})`).join(', ')}: same account and amount in the last 30 days.` })) };
}

function headerOf(body, type) {
  const description = text(body.description, 500);
  if (description.length < 3) throw bad('Say what the payment is for.');
  const priority = String(body.priority || 'NORMAL').toUpperCase();
  if (!PRIORITIES[priority]) throw bad('Choose the priority.');
  const department = String(body.department || 'GENERAL').toUpperCase();
  if (!DEPARTMENTS[department]) throw bad('Choose the department.');
  const method = REQUEST_TYPES[type].funding ? 'INTERNAL_TRANSFER' : String(body.paymentMethod || 'BANK_TRANSFER').toUpperCase();
  if (!METHOD_FIELDS[method]) throw bad('Choose the payment method.');
  const due = body.dueDate ? new Date(body.dueDate) : null;
  if (due && Number.isNaN(due.getTime())) throw bad('Enter the preferred payment date.');
  return { description, priority, department, method, due, justification: text(body.justification, 2000) || null, emergency: body.isEmergency === true };
}

function docsOf(body) {
  return (Array.isArray(body.documents) ? body.documents : []).filter((d) => d && (d.fileKey || d.fileUrl)).slice(0, 100)
    .map((d) => ({ docType: DOC_TYPES[String(d.docType || '').toUpperCase()] ? String(d.docType).toUpperCase() : 'SUPPORTING', fileName: text(d.fileName || 'document', 200), fileKey: d.fileKey || null, fileUrl: d.fileUrl || null, line: Number(d.line) || null }));
}

/** Raise a request from the page: submitted (default) or kept as a draft (submit: false). */
export async function create(req, body = {}) {
  const companyId = await companyFor(req, body.companyId);
  const ccy = text(body.currency || 'TZS', 3).toUpperCase();
  if (!(await currenciesFor(companyId)).some((c) => c.code === ccy)) throw bad(`${ccy} is not one of the company's currencies.`);
  const { type, currency, lines, errors, total, fleetAssets } = await checkLines(companyId, body);
  if (errors.length) throw bad(errors.map((e) => (e.line ? `Line ${e.line}: ${e.message}` : e.message)).join(' '));
  const h = headerOf(body, type);
  const documents = docsOf(body);
  const submit = body.submit !== false;
  if (submit) {
    const missing = missingDocs(type, documents);
    if (missing.length) throw bad(`Attach ${missing.map((d) => DOC_TYPES[d].toLowerCase()).join(' or ')} before submitting.`);
  }
  const departmentId = body.departmentId ? (await prisma.department.findUnique({ where: { id: String(body.departmentId) }, select: { id: true, companyId: true } }).catch(() => null)) : null;
  if (body.departmentId && (!departmentId || (departmentId.companyId && departmentId.companyId !== companyId))) throw bad('Choose one of the company\'s departments.');
  const costCentre = body.costCentreId ? (await prisma.costCentre.findUnique({ where: { id: String(body.costCentreId) }, select: { id: true, companyId: true } }).catch(() => null)) : null;
  if (body.costCentreId && (!costCentre || (costCentre.companyId && costCentre.companyId !== companyId))) throw bad('Choose one of the company\'s cost centres.');
  const r = await createPaymentRequest({
    companyId, category: CATEGORY_OF[type], source: { type: 'PAYMENT_REQUEST_FORM', label: REQUEST_TYPES[type].label, department: h.department },
    description: h.description, justification: h.justification, amount: total, currency, dueDate: h.due, payee: payeeOf(lines),
    isEmergency: h.emergency, documents, actor: req.user, requestType: type, lines, paymentMethod: h.method,
    departmentId: departmentId?.id || null, costCentreId: costCentre?.id || null, priority: h.emergency ? null : h.priority, submit, fleetAssets,
  });
  return detail(req, r.id);
}

async function ownDraft(req, id) {
  const r = await prisma.paymentRequest.findUnique({ where: { id: String(id) } });
  if (!r || r.deletedAt) throw ApiError.notFound('Payment request not found');
  if (![r.requesterId, r.createdById].includes(req.user.id) && req.user.role !== 'SUPER_ADMIN') throw ApiError.forbidden('Only the requester can change a draft');
  if (r.status !== 'DRAFT') throw ApiError.conflict('Only a draft can be changed this way');
  return r;
}

/** Replace a draft's details, lines and documents; optionally submit it. */
export async function updateDraft(req, id, body = {}) {
  const r = await ownDraft(req, id);
  const { type, currency, lines, errors, total, fleetAssets } = await checkLines(r.companyId, { requestType: r.requestType, currency: r.currency, fleetAssets: r.fleetAssets, ...body }, { exceptRequestId: r.id });
  if (errors.length) throw bad(errors.map((e) => (e.line ? `Line ${e.line}: ${e.message}` : e.message)).join(' '));
  const h = headerOf({ description: r.description, department: r.riskFlags?.department, paymentMethod: r.paymentMethod, priority: r.priority === 'CRITICAL' ? 'URGENT' : r.priority, ...body }, type);
  const documents = docsOf(body);
  await prisma.$transaction(async (tx) => {
    await tx.paymentRequestLine.deleteMany({ where: { requestId: r.id } });
    if (Array.isArray(body.documents)) await tx.paymentSupportingDocument.deleteMany({ where: { requestId: r.id } });
    await tx.paymentRequest.update({ where: { id: r.id }, data: {
      requestType: type, description: h.description, businessJustification: h.justification, currency, baseCurrency: currency,
      fleetAssets,
      amountBeforeTax: total, totalAmount: total, baseAmount: total, outstandingAmount: total, paymentMethod: h.method, dueDate: h.due,
      priority: h.emergency ? 'CRITICAL' : h.priority, updatedById: req.user.id,
      riskFlags: { ...(r.riskFlags || {}), department: h.department, payee: payeeOf(lines), emergency: h.emergency },
    } });
    const ids = await saveLines(tx, r, lines);
    for (const d of documents) {
      await tx.paymentSupportingDocument.create({ data: { companyId: r.companyId, requestId: r.id, lineId: d.line ? ids[d.line - 1] || null : null, docType: d.docType, fileName: d.fileName, fileKey: d.fileKey, fileUrl: d.fileUrl, uploadedById: req.user.id } });
    }
  });
  if (body.submit === true) return submitDraft(req, id);
  return detail(req, id);
}

export async function submitDraft(req, id) {
  const r = await ownDraft(req, id);
  const docs = await prisma.paymentSupportingDocument.findMany({ where: { requestId: r.id } });
  const missing = missingDocs(r.requestType, docs);
  if (missing.length) throw bad(`Attach ${missing.map((d) => DOC_TYPES[d].toLowerCase()).join(' or ')} before submitting.`);
  const lines = await prisma.paymentRequestLine.findMany({ where: { requestId: r.id }, select: { charges: true } });
  if (!lines.length) throw bad('Add who is to be paid before submitting.');
  if (lines.some((line) => !line.charges?.length)) throw bad('Edit the draft and select saved charges before submitting.');
  await submitDraftRequest(r.id, req.user);
  return detail(req, r.id);
}

export async function deleteDraft(req, id) {
  const r = await ownDraft(req, id);
  await prisma.paymentRequest.update({ where: { id: r.id }, data: { deletedAt: new Date(), status: 'CANCELLED', updatedById: req.user.id } });
  await logActivity({ userId: req.user.id, action: 'DELETE_DRAFT', entity: 'PaymentRequest', entityId: r.id, metadata: { number: r.number } }).catch(() => null);
  return { id: r.id, deleted: true };
}

/* ── The tabs ─────────────────────────────────────────────────────────── */

async function scopeWhere(req) {
  const scope = await companyScopeWhere(req.user, 'companyId', req.actingCompanyId || null, { includeShared: false });
  return scope.companyId !== undefined ? { companyId: scope.companyId } : {};
}
const mineWhere = (userId) => ({ OR: [{ requesterId: userId }, { createdById: userId }] });
const searchWhere = (q) => {
  const s = text(q, 100);
  return s ? { OR: [{ number: { contains: s, mode: 'insensitive' } }, { description: { contains: s, mode: 'insensitive' } }, { lines: { some: { beneficiaryName: { contains: s, mode: 'insensitive' } } } }] } : null;
};

/** Rows and counts for the page's tabs. Finance sees its companies' requests; others see their own. */
export async function hub(req, { tab = 'mine', q = '', type = '', department = '' } = {}) {
  const key = TABS[tab] ? tab : 'mine';
  const base = { ...(await scopeWhere(req)), deletedAt: null };
  const finance = isFinance(req.user);
  const own = mineWhere(req.user.id);
  const filters = [searchWhere(q), type ? { requestType: String(type).toUpperCase() } : null, department ? { riskFlags: { path: ['department'], equals: String(department).toUpperCase() } } : null].filter(Boolean);
  const whereFor = (k) => {
    if (k === 'mine') return { ...base, AND: [own, { status: { not: 'DRAFT' } }] };
    if (k === 'drafts') return { ...base, AND: [own, { status: 'DRAFT' }] };
    return { ...base, status: { in: TAB_STATUS[k] }, ...(finance ? {} : { AND: [own] }) };
  };
  const inbox = (await paymentInbox(req.user).catch(() => [])).filter((x) => x.canAct);
  let rows;
  if (key === 'approve') {
    const ids = inbox.map((x) => x.id);
    rows = ids.length ? await prisma.paymentRequest.findMany({ where: { id: { in: ids }, AND: filters }, orderBy: { createdAt: 'asc' } }) : [];
  } else {
    const where = whereFor(key);
    where.AND = [...(where.AND || []), ...filters];
    rows = await prisma.paymentRequest.findMany({ where, orderBy: key === 'treasury' || key === 'verify' ? [{ priority: 'desc' }, { dueDate: 'asc' }] : [{ createdAt: 'desc' }], take: 300 });
  }
  const counts = {};
  for (const k of Object.keys(TABS)) counts[k] = k === 'approve' ? inbox.length : await prisma.paymentRequest.count({ where: whereFor(k) }).catch(() => 0);
  const described = await describeRequests(rows, req.user);
  const lineInfo = rows.length ? await prisma.paymentRequestLine.groupBy({ by: ['requestId'], where: { requestId: { in: rows.map((r) => r.id) } }, _count: { _all: true } }).catch(() => []) : [];
  const nLines = new Map(lineInfo.map((g) => [g.requestId, g._count?._all ?? 0]));
  const typeOf = new Map(rows.map((r) => [r.id, r.requestType]));
  return {
    tab: key, tabs: TABS, counts, canVerify: FINANCE_VERIFY_ROLES.includes(req.user.role), isFinance: finance,
    rows: described.map((d) => ({ ...d, requestType: typeOf.get(d.id) || 'PAYMENT', typeLabel: REQUEST_TYPES[typeOf.get(d.id)]?.label || 'Payment', lines: nLines.get(d.id) || 0 })),
  };
}

/* ── One request ──────────────────────────────────────────────────────── */

const STEP_LABEL = {
  CREATE: 'Created', SUBMIT: 'Submitted', APPROVE_STEP: 'Approved', APPROVE_EMERGENCY: 'Approved as an emergency', APPROVED: 'Fully approved',
  RETURN: 'Returned for correction', REJECT: 'Rejected', CANCEL: 'Cancelled', SCHEDULE: 'Verified and scheduled by Finance', PAY: 'Paid',
  RESUBMIT: 'Resubmitted', AMEND: 'Amended', REAPPROVAL: 'Back for approval after a material change',
};

/** Steps with how long the request waited before each one (hours), oldest first (pure). */
export function stepDurations(timeline) {
  const steps = timeline.filter((t) => t.type === 'STEP').sort((a, b) => new Date(a.at) - new Date(b.at));
  return steps.map((s, i) => ({ ...s, label: STEP_LABEL[s.action] || s.action, waitedHours: i ? Math.round(((new Date(s.at) - new Date(steps[i - 1].at)) / 36e5) * 10) / 10 : null }));
}

export async function detail(req, id) {
  const d = await requestDetail(id, req.user);
  const r = await prisma.paymentRequest.findUnique({ where: { id: String(id) }, select: { requestType: true, departmentId: true, costCentreId: true, companyId: true, fleetAssets: true } });
  const { lineTracking } = await import('./requestLinePayment.js');
  const tracking = await lineTracking(String(id)).catch(() => new Map());
  const [lines, dept, cc, company] = await Promise.all([
    prisma.paymentRequestLine.findMany({ where: { requestId: String(id) }, orderBy: { sequence: 'asc' } }),
    r.departmentId ? prisma.department.findUnique({ where: { id: r.departmentId }, select: { name: true } }).catch(() => null) : null,
    r.costCentreId ? prisma.costCentre.findUnique({ where: { id: r.costCentreId }, select: { name: true, code: true } }).catch(() => null) : null,
    prisma.company.findUnique({ where: { id: r.companyId }, select: { id: true, name: true } }),
  ]);
  const shaped = lines.map((l) => {
      const t = tracking.get(l.id) || { treasury: null, payments: [], failures: [] };
      // Failed and not paid or re-queued since: say so until it is paid.
      const failed = !t.treasury && t.failures.length && !['PAID'].includes(l.status) && (!t.payments.length || new Date(t.failures.at(-1).at) > new Date(t.payments.at(-1).paidAt || 0));
      return {
        ...l, amount: Number(l.amount), paidAmount: Number(l.paidAmount), documents: (d.documents || []).filter((doc) => doc.lineId === l.id),
        payments: t.payments, failures: t.failures, treasury: t.treasury,
        state: l.status === 'PAID' ? 'PAID' : t.treasury ? t.treasury.status : failed ? 'FAILED' : l.status === 'PARTIALLY_PAID' ? 'PARTIALLY_PAID' : ['READY_FOR_PAYMENT', 'PARTIALLY_PAID'].includes(d.status) ? 'AWAITING_TREASURY' : 'PENDING',
      };
    });
  const mine = [d.createdBy?.id].includes(req.user.id);
  const { amendRole, amendmentsOf, liveTreasuryLine } = await import('./requestAmend.service.js');
  const full = await prisma.paymentRequest.findUnique({ where: { id: String(id) } });
  const amendments = await amendmentsOf(String(id));
  const role = amendRole(req.user, full);
  const paid = Number(full.paidAmount) > 0.005;
  const activePayment = role && !paid ? await liveTreasuryLine(full.id, lines.map((line) => line.id)) : null;
  return {
    ...d, company, fleetAssets: r.fleetAssets || [], requestType: r.requestType, typeLabel: REQUEST_TYPES[r.requestType]?.label || 'Payment', departmentId: r.departmentId, costCentreId: r.costCentreId,
    orgDepartment: dept?.name || null, costCentre: cc ? [cc.code, cc.name].filter(Boolean).join(' · ') : null,
    lines: shaped,
    lineSummary: shaped.length ? { paid: shaped.filter((l) => l.state === 'PAID').length, failed: shaped.filter((l) => l.state === 'FAILED').length, total: shaped.length } : null,
    requestDocuments: (d.documents || []).filter((doc) => !doc.lineId),
    steps: stepDurations(d.timeline || []),
    missingDocs: missingDocs(r.requestType, d.documents || []).map((k) => DOC_TYPES[k]),
    amendments, category: d.category,
    // How long the current step has been waiting (hours).
    waitingHours: d.waitingSince ? Math.round(((Date.now() - new Date(d.waitingSince)) / 36e5) * 10) / 10 : null,
    me: {
      isRequester: mine, canEditDraft: mine && d.status === 'DRAFT', canResubmit: mine && d.status === 'RETURNED',
      canAmend: !!role, amendAs: role, linesLocked: paid || !!activePayment,
      linesLockedBy: paid ? 'PAID' : activePayment?.batch.number || null,
    },
  };
}

/** Who may open a request through the page: as the existing detail (canSeeRequest), checked by the controller. */
export async function voucherPdf(req, id) {
  const d = await detail(req, id);
  const head = await letterheadFor(d.companyId);
  const approved = ['APPROVED', 'READY_FOR_PAYMENT', 'PARTIALLY_PAID', 'PAID'].includes(d.status);
  const banner = ['REJECTED', 'CANCELLED'].includes(d.status) ? { text: d.status === 'REJECTED' ? 'REJECTED' : 'CANCELLED', color: 'red' }
    : !approved ? { text: 'NOT YET APPROVED: this request is still in its approval chain.', color: 'amber' } : null;
  const total = d.lines.length ? d.lines.reduce((s, l) => s + l.amount, 0) : d.amount;
  const people = await prisma.user.findMany({ where: { id: { in: [d.createdBy?.id].filter(Boolean) } }, select: { id: true, firstName: true, lastName: true, email: true } });
  const buffer = await render(head, { title: 'Payment Request', number: d.number, date: d.createdAt, banner, info: { Subject: d.description } }, (pdf) => {
    pdf.facts([
      ['Company', d.company?.name], ['Type', d.typeLabel], ['Department', DEPARTMENTS[d.department] || d.department], ['Cost centre', d.costCentre || d.orgDepartment || '-'],
      ['Priority', d.isEmergency ? 'Emergency' : PRIORITIES[d.priority] || d.priority], ['Preferred date', d.dueDate ? new Date(d.dueDate).toISOString().slice(0, 10) : '-'],
      ['Method', METHOD_FIELDS[d.paymentMethod]?.label || d.paymentMethod], ['Requested by', people[0] ? nameOf(people[0]) : d.createdBy?.name || '-'],
    ]);
    pdf.gap(4);
    pdf.para(`Purpose: ${d.description}`, { bold: true, after: 4 });
    if (d.fleetAssets.length) pdf.para(`Fleet: ${d.fleetAssets.map((asset) => `${asset.type === 'TRUCK' ? 'Truck' : 'Trailer'} ${asset.registrationNumber}`).join(', ')}`, { size: 8.5, after: 6 });
    if (d.justification) pdf.para(d.justification, { size: 8.5, after: 8 });
    pdf.heading(d.lines.length > 1 ? `${d.lines.length} beneficiaries` : 'Beneficiary');
    const fmt = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const rows = d.lines.length ? d.lines : [{ sequence: 1, beneficiaryName: d.payee || '-', paymentMethod: d.paymentMethod, amount: d.amount, purpose: d.description }];
    pdf.table([
      { label: '#', w: 22 }, { label: 'Beneficiary' }, { label: 'Paid by / account', w: 150 }, { label: 'Purpose' }, { label: `Amount (${d.currency})`, w: 92, align: 'right', bold: true },
    ], rows.map((l) => [String(l.sequence), l.beneficiaryName, [METHOD_FIELDS[l.paymentMethod]?.label || l.paymentMethod, l.bankName, l.accountNumber || l.mobileNumber || l.chequePayee || l.cardReference].filter(Boolean).join(' · '), l.purpose || '', fmt(l.amount)]),
    { total: { label: `Total (${d.currency})`, value: fmt(total) } });
    pdf.para(`Amount in words: ${amountInWords(total, d.currency)}.`, { size: 8.5, after: 10 });
    pdf.heading('Approvals');
    const steps = d.steps.filter((s) => !['CREATE'].includes(s.action));
    if (!steps.length) pdf.para('Not submitted yet.', { size: 8.5 });
    pdf.table([{ label: 'Step' }, { label: 'By', w: 150 }, { label: 'When', w: 110 }, { label: 'Comment' }],
      steps.map((s) => [s.label, [s.by, s.role ? `(${String(s.role).replace(/_/g, ' ').toLowerCase()})` : null].filter(Boolean).join(' '), new Date(s.at).toISOString().slice(0, 16).replace('T', ' '), s.text || '']));
    pdf.gap(10);
    pdf.signatures([{ role: 'Requested by', name: people[0] ? nameOf(people[0]) : '' }, { role: 'Verified by Finance', name: '' }, { role: 'Approved by', name: '' }]);
  });
  return { buffer, name: `${d.number}-request.pdf` };
}

export { canAccessCompany };
