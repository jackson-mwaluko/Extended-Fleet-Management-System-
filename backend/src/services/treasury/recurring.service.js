/*
 * Recurring payments: rent, utilities, subscriptions, retainers… A template
 * (who, how much, how often) raises an ordinary payment request a few days
 * before each due date. The request follows its approval chain, Finance
 * checks it, and Treasury pays it from the queue: a template never pays
 * anything by itself, and never skips an approval.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import { notify } from '../notification.service.js';
import { logActivity } from '../../utils/activity.js';
import { canAccessCompany } from '../../utils/companyScope.js';
import { moduleEnabledResolver } from '../moduleVisibility.service.js';
import { createPaymentRequest } from '../payments/paymentRequest.service.js';
import { categoryOf, PAYMENT_CATEGORIES } from '../payments/categories.js';
import { ownRole, canViewTreasury } from './access.js';
import { treasuryCompanies } from './treasury.service.js';

export const FREQUENCIES = ['WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY'];
export const RECURRING_MANAGERS = ['SUPER_ADMIN', 'TREASURY_MANAGER', 'TREASURY', 'FINANCE_MANAGER', 'GCFO'];
const bad = (m) => ApiError.badRequest(m);
export const canManageRecurring = (user) => RECURRING_MANAGERS.includes(ownRole(user));

/** The next due date after `d` (pure). Months keep their day, or the month's last day. */
export function advance(d, frequency) {
  const x = new Date(d);
  if (frequency === 'WEEKLY') { x.setUTCDate(x.getUTCDate() + 7); return x; }
  const months = { MONTHLY: 1, QUARTERLY: 3, YEARLY: 12 }[frequency] || 1;
  const day = x.getUTCDate();
  x.setUTCDate(1);
  x.setUTCMonth(x.getUTCMonth() + months);
  const last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
  x.setUTCDate(Math.min(day, last));
  return x;
}

function fields(body, current = {}) {
  const pick = (k) => (body[k] !== undefined ? body[k] : current[k]);
  const name = String(pick('name') || '').trim();
  if (!name) throw bad('Give it a name (e.g. Office rent, Dar es Salaam).');
  const category = String(pick('category') || 'GENERAL').toUpperCase();
  categoryOf(category);
  const frequency = String(pick('frequency') || 'MONTHLY').toUpperCase();
  if (!FREQUENCIES.includes(frequency)) throw bad('Choose how often: weekly, monthly, quarterly or yearly.');
  const due = pick('nextDueDate');
  const nextDueDate = new Date(due);
  if (!due || Number.isNaN(nextDueDate.getTime())) throw bad('Choose the next due date.');
  const leadDays = Math.max(0, Math.min(60, Math.trunc(Number(pick('leadDays') ?? 7))));
  const endRaw = pick('endDate');
  const endDate = endRaw ? new Date(endRaw) : null;
  if (endDate && Number.isNaN(endDate.getTime())) throw bad('The end date is not valid.');
  if (endDate && endDate < nextDueDate) throw bad('The end date must be on or after the next due date.');
  return {
    name: name.slice(0, 120), category, frequency, nextDueDate, leadDays, endDate,
    payee: String(pick('payee') || '').trim().slice(0, 200) || null,
    description: String(pick('description') || '').trim().slice(0, 500) || null,
    department: pick('department') ? String(pick('department')).toUpperCase().slice(0, 40) : null,
  };
}

const sourceTypes = {
  PAYMENT_REQUEST: {
    model: 'paymentRequest',
    where: { status: { in: ['APPROVED', 'READY_FOR_PAYMENT', 'PARTIALLY_PAID', 'PAID'] }, deletedAt: null, totalAmount: { gt: 0 } },
    select: { id: true, companyId: true, number: true, description: true, totalAmount: true, currency: true, dueDate: true, paymentDate: true, createdAt: true, riskFlags: true, category: { select: { code: true } } },
    search: ['number', 'description'],
    shape: (r) => ({ title: r.description || r.number, amount: Number(r.totalAmount), payee: r.riskFlags?.payee || null, dueDate: r.dueDate || r.paymentDate || r.createdAt, category: r.category?.code, department: r.riskFlags?.department }),
  },
  SUPPLIER_BILL: {
    model: 'finSupplierBill',
    where: { status: { in: ['APPROVED', 'PARTIALLY_PAID', 'PAID'] }, amount: { gt: 0 } },
    select: { id: true, companyId: true, number: true, description: true, supplierName: true, amount: true, currency: true, dueDate: true },
    search: ['number', 'description', 'supplierName'],
    shape: (r) => ({ title: r.description || r.supplierName, amount: Number(r.amount), payee: r.supplierName, dueDate: r.dueDate }),
  },
};

function shapeSource(type, row) {
  return { type, id: row.id, number: row.number, companyId: row.companyId, currency: row.currency, ...sourceTypes[type].shape(row) };
}

export async function listAmountSources(req) {
  if (!canManageRecurring(req.user)) throw ApiError.forbidden('Only Treasury or Finance management can set up recurring payments.');
  const companies = await treasuryCompanies(req.user, req.actingCompanyId);
  const names = new Map(companies.map((c) => [c.id, c.name]));
  const companyId = req.query?.companyId;
  const ids = companyId ? [...names.keys()].filter((id) => id === companyId) : [...names.keys()];
  if (!ids.length) return [];
  const q = String(req.query?.q || '').trim().slice(0, 100);
  const groups = await Promise.all(Object.entries(sourceTypes).map(async ([type, source]) => {
    const rows = await prisma[source.model].findMany({
      where: { ...source.where, companyId: { in: ids }, ...(q ? { OR: source.search.map((key) => ({ [key]: { contains: q, mode: 'insensitive' } })) } : {}) },
      select: source.select, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 25,
    });
    return rows.map((row) => ({ ...shapeSource(type, row), company: names.get(row.companyId) }));
  }));
  return groups.flat().sort((a, b) => new Date(b.dueDate || 0) - new Date(a.dueDate || 0));
}

async function amountSource(req, body, companyId) {
  const type = body.amountSourceType;
  const source = Object.hasOwn(sourceTypes, type) ? sourceTypes[type] : null;
  if (!source || !body.amountSourceId) throw bad('Choose an approved payment request or supplier bill for the recurring amount.');
  const companies = await treasuryCompanies(req.user, req.actingCompanyId);
  const ids = companies.filter((c) => !companyId || c.id === companyId).map((c) => c.id);
  const record = await prisma[source.model].findFirst({
    where: { ...source.where, companyId: { in: ids }, id: String(body.amountSourceId) }, select: source.select,
  });
  if (!record) throw bad('Choose an approved record from the same Treasury company.');
  return shapeSource(type, record);
}

function pricedFields(body, current, source) {
  if (body.amount !== undefined || body.currency !== undefined) throw bad('The amount and currency come from the saved payment record.');
  const details = fields(body, source ? { ...source, ...current } : current);
  if (!source) return details;
  if (source.dueDate && details.nextDueDate.toISOString().slice(0, 10) <= new Date(source.dueDate).toISOString().slice(0, 10)) {
    throw bad('Set the next due date after the selected payment’s due date.');
  }
  return { ...details, amount: source.amount, currency: source.currency, amountSourceType: source.type, amountSourceId: source.id, amountSourceNumber: source.number };
}

async function load(user, id) {
  const t = await prisma.treasuryRecurringPayment.findUnique({ where: { id } });
  if (!t || !(await canAccessCompany(user, t.companyId))) throw ApiError.notFound('Recurring payment not found');
  return t;
}

export async function list(user) {
  if (!canViewTreasury(user) && !canManageRecurring(user)) throw ApiError.forbidden('Treasury only');
  const rows = await prisma.treasuryRecurringPayment.findMany({ orderBy: [{ isActive: 'desc' }, { nextDueDate: 'asc' }], take: 500 });
  const out = [];
  for (const r of rows) if (await canAccessCompany(user, r.companyId)) out.push({ ...r, amount: Number(r.amount) });
  const companies = await prisma.company.findMany({ where: { id: { in: [...new Set(out.map((r) => r.companyId))] } }, select: { id: true, name: true } });
  const name = Object.fromEntries(companies.map((c) => [c.id, c.name]));
  return { rows: out.map((r) => ({ ...r, company: name[r.companyId] })), categories: PAYMENT_CATEGORIES.filter((c) => !c.postingOnly && !c.transfer).map((c) => ({ code: c.code, label: c.label })), canManage: canManageRecurring(user) };
}

export async function create(req, body = {}) {
  if (!canManageRecurring(req.user)) throw ApiError.forbidden('Only Treasury or Finance management can set up recurring payments.');
  const source = await amountSource(req, body, body.companyId);
  const t = await prisma.treasuryRecurringPayment.create({ data: { ...pricedFields(body, {}, source), companyId: source.companyId, createdById: req.user.id } });
  await logActivity({ userId: req.user.id, action: 'TREASURY_RECURRING_CREATE', entity: 'TreasuryRecurringPayment', entityId: t.id, metadata: { name: t.name, amount: Number(t.amount), frequency: t.frequency } }).catch(() => null);
  return t;
}

export async function update(req, id, body = {}) {
  if (!canManageRecurring(req.user)) throw ApiError.forbidden('Only Treasury or Finance management can change recurring payments.');
  const t = await load(req.user, id);
  const source = body.amountSourceType !== undefined || body.amountSourceId !== undefined ? await amountSource(req, body, t.companyId) : null;
  const data = { ...pricedFields(body, t, source), updatedById: req.user.id };
  if (body.isActive !== undefined) data.isActive = !!body.isActive;
  const out = await prisma.treasuryRecurringPayment.update({ where: { id: t.id }, data });
  await logActivity({ userId: req.user.id, action: 'TREASURY_RECURRING_UPDATE', entity: 'TreasuryRecurringPayment', entityId: t.id, metadata: { isActive: out.isActive, amount: Number(out.amount) } }).catch(() => null);
  return out;
}

/**
 * Daily: raises a payment request for each template due within its lead days
 * (once per due date), then moves the template on to its next due date.
 */
export async function runRecurring(now = new Date()) {
  const { isEnabled, any } = await moduleEnabledResolver('treasury');
  if (!any) return { raised: 0 };
  const due = await prisma.treasuryRecurringPayment.findMany({ where: { isActive: true }, take: 2000 });
  let raised = 0;
  for (const t of due) {
    if (!isEnabled(t.companyId)) continue;
    const raiseFrom = new Date(t.nextDueDate.getTime() - t.leadDays * 86400000);
    if (raiseFrom > now) continue;
    if (t.endDate && t.nextDueDate > t.endDate) { await prisma.treasuryRecurringPayment.update({ where: { id: t.id }, data: { isActive: false } }); continue; }
    if (t.lastRaisedFor && t.lastRaisedFor.getTime() === t.nextDueDate.getTime()) continue;
    // Claim this due date first, so two servers cannot raise it twice.
    const next = advance(t.nextDueDate, t.frequency);
    const claimed = await prisma.treasuryRecurringPayment.updateMany({ where: { id: t.id, nextDueDate: t.nextDueDate }, data: { lastRaisedFor: t.nextDueDate, nextDueDate: next, ...(t.endDate && next > t.endDate ? { isActive: false } : {}) } });
    if (!claimed.count) continue;
    try {
      const actor = await prisma.user.findUnique({ where: { id: t.createdById }, select: { id: true, role: true } });
      if (!actor) throw new Error('The person who set it up no longer exists');
      const r = await createPaymentRequest({
        companyId: t.companyId, category: t.category, amount: Number(t.amount), currency: t.currency, dueDate: t.nextDueDate,
        description: `${t.name} · ${t.nextDueDate.toISOString().slice(0, 10)}`, payee: t.payee,
        source: { type: 'RECURRING_PAYMENT', id: t.id, label: `Recurring: ${t.name}`, department: t.department || undefined },
        justification: t.description, actor, idempotencyKey: `recurring:${t.id}:${t.nextDueDate.toISOString().slice(0, 10)}`,
      });
      await prisma.treasuryRecurringPayment.update({ where: { id: t.id }, data: { lastRequestId: r.id } });
      await notify({ userId: t.createdById, type: 'SYSTEM', link: `/finance/payment-requests?id=${r.id}`, title: `Recurring payment raised: ${t.name}`, message: `${r.number} for ${t.currency} ${Number(t.amount).toLocaleString('en-US')} due ${t.nextDueDate.toISOString().slice(0, 10)} is now waiting for approval.` }).catch(() => null);
      raised += 1;
    } catch (e) {
      // Put the due date back so tomorrow tries again, and say why.
      await prisma.treasuryRecurringPayment.update({ where: { id: t.id }, data: { nextDueDate: t.nextDueDate, lastRaisedFor: t.lastRaisedFor } }).catch(() => null);
      await notify({ userId: t.createdById, type: 'SYSTEM', severity: 'WARNING', link: '/treasury/recurring', title: `Recurring payment not raised: ${t.name}`, message: e.message }).catch(() => null);
    }
  }
  return { raised };
}
