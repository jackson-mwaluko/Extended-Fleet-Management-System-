import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { assertPostingPeriodOpen, audit, nextNumber, withNumberRetry, writeCompany } from '../../services/finance/guards.js';
import { getFinanceSettings } from '../../services/finance/ledger.service.js';
import { ledgerWindow } from '../../services/finance/glRegister.service.js';
import { quoteAmounts, quoteStatus } from '../../services/finance/customerQuotes.service.js';
import { liveInvoiceLine, lockTrips } from '../../services/finance/billing.service.js';
import { REVENUE_TRIP_STATUSES } from '../../services/finance/constants.js';

const shape = (quote) => ({ ...quote, status: quoteStatus(quote), total: Number(quote.total), subtotal: Number(quote.subtotal), taxRate: Number(quote.taxRate), taxAmount: Number(quote.taxAmount) });
const endDate = (value) => {
  const date = new Date(`${value}T23:59:59.999Z`);
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw ApiError.badRequest('Choose a valid expiry date');
  if (date < new Date()) throw ApiError.badRequest('The expiry date must be today or later');
  return date;
};

async function fields(companyId, body) {
  const clientId = typeof body.clientId === 'string' && body.clientId ? body.clientId : null;
  const client = clientId ? await prisma.client.findFirst({ where: { id: clientId, companyId, deletedAt: null }, select: { name: true } }) : null;
  if (clientId && !client) throw ApiError.badRequest('Choose a customer from this company');
  const customerName = client?.name || (typeof body.customerName === 'string' ? body.customerName.trim() : '');
  if (!customerName || customerName.length > 200) throw ApiError.badRequest('Enter a customer name');
  const currency = typeof body.currency === 'string' ? body.currency.trim().toUpperCase() : '';
  if (!/^[A-Z]{3}$/.test(currency)) throw ApiError.badRequest('Choose a currency');
  return { clientId, customerName, currency, validUntil: endDate(body.validUntil), notes: String(body.notes || '').trim().slice(0, 2000) || null, ...quoteAmounts(body.lines, body.taxRate) };
}

export const list = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.query.companyId);
  const { from, to } = ledgerWindow(req.query);
  const rows = await prisma.finCustomerQuote.findMany({ where: { companyId, createdAt: { gte: from, lte: to } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  res.json({ success: true, data: { companyId, quotes: rows.map(shape) } });
});

export const create = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.body?.companyId);
  const data = await fields(companyId, req.body || {});
  const quote = await withNumberRetry(async () => prisma.finCustomerQuote.create({ data: {
    ...data, companyId, number: await nextNumber(prisma, 'finCustomerQuote', companyId, 'QT'), createdById: req.user.id,
  } }));
  await audit(req, 'CREATE', 'FinCustomerQuote', quote.id, { companyId, number: quote.number });
  res.status(201).json({ success: true, data: shape(quote) });
});

export const edit = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.body?.companyId);
  const data = await fields(companyId, req.body || {});
  const result = await prisma.finCustomerQuote.updateMany({ where: { id: req.params.id, companyId, status: 'DRAFT' }, data });
  if (!result.count) throw ApiError.conflict('Only a draft quotation can be edited');
  await audit(req, 'UPDATE', 'FinCustomerQuote', req.params.id, { companyId });
  res.json({ success: true });
});

const transitions = { send: ['DRAFT', 'SENT'], accept: ['SENT', 'ACCEPTED'], reject: ['SENT', 'REJECTED'] };

export const changeStatus = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.body?.companyId);
  const action = req.params.action;
  if (!Object.hasOwn(transitions, action)) throw ApiError.badRequest('Unknown quotation action');
  const [current, status] = transitions[action];
  const now = new Date();
  const result = await prisma.finCustomerQuote.updateMany({ where: { id: req.params.id, companyId, status: current, validUntil: { gte: now } }, data: { status } });
  if (!result.count) throw ApiError.conflict('This quotation expired or its status changed. Refresh the list.');
  await audit(req, 'UPDATE', 'FinCustomerQuote', req.params.id, { companyId, status });
  res.json({ success: true });
});

export const convert = asyncHandler(async (req, res) => {
  const companyId = await writeCompany(req, req.body?.companyId);
  const tripId = req.body?.tripId;
  const settings = await getFinanceSettings(companyId);
  const issueDate = new Date();
  const terms = Number(settings.defaultPaymentTermsDays ?? 30);
  const invoice = await withNumberRetry(() => prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "FinCustomerQuote" WHERE id = ${req.params.id} AND "companyId" = ${companyId} FOR UPDATE`;
    const quote = await tx.finCustomerQuote.findUnique({ where: { id: req.params.id, companyId } });
    if (!quote) throw ApiError.notFound('Quotation not found');
    if (quote.invoiceId) return tx.finInvoice.findUniqueOrThrow({ where: { id: quote.invoiceId, companyId }, select: { id: true, number: true } });
    if (quote.status !== 'ACCEPTED') throw ApiError.conflict('Accept the quotation before creating its invoice');
    await assertPostingPeriodOpen(tx, companyId, issueDate);
    let trip = null;
    if (tripId != null && tripId !== '') {
      if (typeof tripId !== 'string' || !quote.clientId) throw ApiError.badRequest('Choose a delivered trip for the quotation customer');
      await lockTrips(tx, [tripId]);
      trip = await tx.trip.findFirst({
        where: { id: tripId, companyId, clientId: quote.clientId, deletedAt: null, status: { in: REVENUE_TRIP_STATUSES } },
        select: { id: true, vehicleId: true },
      });
      if (!trip) throw ApiError.badRequest('Choose a delivered trip for the quotation customer');
      const existing = await liveInvoiceLine(tx, [trip.id]);
      if (existing) throw ApiError.conflict(`This trip is already linked to invoice ${existing.invoice.number}`);
    }
    const draft = await tx.finInvoice.create({
      data: {
        companyId, clientId: quote.clientId, customerName: quote.customerName, currency: quote.currency, issueDate,
        number: await nextNumber(tx, 'finInvoice', companyId, settings.invoicePrefix || 'INV', issueDate),
        dueDate: new Date(issueDate.getTime() + terms * 864e5), paymentTermsDays: terms, createdById: req.user.id,
        subtotal: quote.subtotal, taxAmount: quote.taxAmount, total: quote.total, notes: [quote.number, quote.notes].filter(Boolean).join('\n'),
        lines: { create: quote.lines.map((line) => ({ ...line, grossAmount: line.amount, ...(trip && { tripId: trip.id, vehicleId: trip.vehicleId }) })) },
      },
      select: { id: true, number: true },
    });
    await tx.finCustomerQuote.update({ where: { id: quote.id }, data: { status: 'CONVERTED', invoiceId: draft.id } });
    return draft;
  }));
  await audit(req, 'CONVERT', 'FinCustomerQuote', req.params.id, { companyId, invoiceId: invoice.id });
  res.json({ success: true, data: invoice });
});
