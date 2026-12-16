import crypto from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const enabled = process.env.RUN_LOCAL_FINANCE_INTEGRATION === '1';
const prefix = `qa-finance-${crypto.randomUUID()}`;
const companyId = `${prefix}-company`;
const otherCompanyId = `${prefix}-other`;
const actors = { manager: `${prefix}-manager`, officer: `${prefix}-officer`, other: `${prefix}-other-manager` };
const today = new Date();
const iso = (d) => d.toISOString().slice(0, 10);
const monthStart = iso(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)));
const lastMonth = iso(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1) - 864e5));
const earlier = `${lastMonth.slice(0, 7)}-01`;
const todayText = iso(today);
const thisMonth = { from: monthStart, to: todayText };
const precedingMonth = { from: earlier, to: lastMonth };
const bothMonths = { from: earlier, to: todayText };

let prisma;
let http;
let signAccessToken;

async function api(method, path, role = 'officer', { data, params, status = 200 } = {}) {
  let req = http[method](`/api/finance${path}`).set('Authorization', `Bearer ${signAccessToken({ sub: actors[role] })}`);
  if (params) req = req.query(params);
  if (data) req = req.send(data);
  if (params?.format === 'pdf') req = req.buffer(true).parse((stream, done) => {
    const chunks = [];
    stream.on('data', (chunk) => chunks.push(chunk));
    stream.on('end', () => done(null, Buffer.concat(chunks)));
  });
  const response = await req;
  expect(response.status, `${method} ${path}: ${response.body?.message || response.status}`).toBe(status);
  return Buffer.isBuffer(response.body) ? response : response.body.data ?? response.body;
}

const get = (path, params, role) => api('get', path, role, { params });
const post = (path, data, status = 201, role = 'officer') => api('post', path, role, { data, status });
const put = (path, data) => api('put', path, 'manager', { data });
const customer = (name, params) => get(`/ledgers/customers/${encodeURIComponent(`name:${name.toLowerCase()}`)}`, params).then((res) => res.books[0]);
const vendor = (name, params) => get(`/ledgers/vendors/${encodeURIComponent(`name:${name.toLowerCase()}`)}`, params).then((res) => res.books[0]);
const trial = (params) => get('/statements/trial-balance', params);
const balanceOn = (report, account) => {
  const row = report.rows.find((entry) => entry.key === account);
  return Number(row?.debit || 0) - Number(row?.credit || 0);
};

describe.skipIf(!enabled)('local Finance integration', () => {
  beforeAll(async () => {
    const [{ default: dotenv }, { default: fs }] = await Promise.all([import('dotenv'), import('node:fs')]);
    const config = dotenv.parse(fs.readFileSync(new URL('../.env', import.meta.url)));
    for (const key of ['DATABASE_URL', 'DIRECT_URL']) {
      const url = new URL(process.env[key] || config[key]);
      const name = decodeURIComponent(url.pathname.slice(1));
      if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !['MWB Test', 'MWB%20Test'].includes(name)) {
        throw new Error('Finance integration requires the local MWB Test database');
      }
    }
    const modules = await Promise.all([
      import('../src/config/prisma.js'), import('../src/routes/finance.js'), import('../src/middleware/actingCompany.js'),
      import('../src/middleware/errorHandler.js'), import('../src/utils/jwt.js'), import('../src/services/cacheWatch.js'),
    ]);
    const db = modules[0].default;
    const [database] = await db.$queryRaw`SELECT current_database() AS name`;
    expect(['MWB Test', 'MWB%20Test']).toContain(database.name);
    prisma = db;
    modules[5].installCacheWatch(prisma);
    signAccessToken = modules[4].signAccessToken;
    const app = express();
    app.use(express.json());
    app.use(modules[2].actingCompany);
    app.use('/api/finance', modules[1].default);
    app.use(modules[3].errorHandler);
    http = request(app);
    await prisma.company.createMany({ data: [{ id: companyId, name: `${prefix} Company` }, { id: otherCompanyId, name: `${prefix} Other Company` }] });
    // This suite exercises Finance's direct payment path, independently of the product default.
    await prisma.setting.createMany({ data: [companyId, otherCompanyId].map((id) => ({
      key: `company.${id}.module.treasury.enabled`, value: 'false',
    })) });
    await prisma.user.createMany({ data: [
      { id: actors.manager, role: 'FINANCE_MANAGER', companyId },
      { id: actors.officer, role: 'FINANCE_OFFICER', companyId },
      { id: actors.other, role: 'FINANCE_MANAGER', companyId: otherCompanyId },
    ].map((actor) => ({ ...actor, firstName: 'Finance', lastName: 'QA', email: `${actor.id}@example.invalid`, passwordHash: 'automated-test-only' })) });
  }, 30_000);

  afterAll(async () => {
    if (!prisma) return;
    try {
      const companies = [companyId, otherCompanyId];
      const where = { companyId: { in: companies } };
      const userIds = Object.values(actors);
      await prisma.$transaction(async (tx) => {
        const accounts = await tx.finAccount.findMany({ where, select: { id: true } });
        await tx.finGlLine.deleteMany({ where: { document: where } });
        await tx.finGlDocument.deleteMany({ where });
        await tx.finBudgetLine.deleteMany({ where: { budget: where } });
        for (const model of ['finGlRegister', 'finExportBatch', 'finCustomerQuote', 'finReceipt', 'finSupplierPayment', 'finSupplierBill', 'finExpense', 'finJournalEntry', 'finCashTransaction', 'finAccount', 'finInvoice', 'finGlMapping', 'finGlAccount', 'finPeriod', 'finBudget', 'cashFlowEntry', 'cashFlowForecast', 'paymentRequest', 'goodsReceipt', 'purchaseOrder', 'companyFxRate', 'workshopJob', 'tripBilling', 'trip', 'client']) {
          await tx[model].deleteMany({ where });
        }
        await tx.setting.deleteMany({ where: { OR: [
          { key: { contains: companyId } }, { key: { contains: otherCompanyId } }, { key: { in: accounts.map((account) => `finance.bankrec:${account.id}`) } },
        ] } });
        await tx.activityLog.deleteMany({ where: { userId: { in: userIds } } });
        await tx.user.deleteMany({ where: { id: { in: userIds } } });
        await tx.company.deleteMany({ where: { id: { in: companies } } });
      });
    } finally {
      await prisma.$disconnect();
    }
  }, 30_000);

  it('connects the quote, invoice, receivables, cash, posted G/L and statements', async () => {
    const customerName = 'Fixture quotation customer';
    const client = await prisma.client.create({ data: { companyId, name: customerName } });
    const trip = await prisma.trip.create({ data: { companyId, number: `${prefix}-quote-trip`, clientId: client.id, status: 'COMPLETED', offloadedAt: today } });
    const wrongCustomerTrip = await prisma.trip.create({ data: { companyId, number: `${prefix}-quote-wrong`, status: 'COMPLETED', offloadedAt: today } });
    const draft = { clientId: client.id, currency: 'TZS', validUntil: todayText, taxRate: 18, lines: [
      { description: 'Transport', quantity: 1, unitPrice: 80 },
      { description: 'Handling', quantity: 1, unitPrice: 20 },
    ] };
    const quote = await post('/customer-quotes', draft);
    expect(quote.total).toBe(118);
    await post(`/customer-quotes/${quote.id}/send`, {}, 200);
    await post(`/customer-quotes/${quote.id}/accept`, {}, 200);
    const billable = () => get('/receivables/billable-trips', { clientId: client.id });
    expect((await billable()).map((row) => row.tripId)).toEqual([trip.id]);
    await post(`/customer-quotes/${quote.id}/convert`, { tripId: wrongCustomerTrip.id }, 400);
    const convert = () => post(`/customer-quotes/${quote.id}/convert`, { tripId: trip.id }, 200);
    const [invoice, retry] = await Promise.all([convert(), convert()]);
    expect(retry.id).toBe(invoice.id);
    expect(await billable()).toEqual([]);
    await post('/invoices', { clientId: client.id, currency: 'TZS', tripIds: [trip.id] }, 409);
    await post(`/invoices/${invoice.id}/approve`, {}, 200, 'manager');
    await post(`/invoices/${invoice.id}/issue`, {}, 200);
    const billing = await prisma.tripBilling.findUniqueOrThrow({ where: { tripId: trip.id } });
    expect(Number(billing.revenue)).toBe(100);
    expect((await get('/job-ledger', thisMonth)).find((row) => row.jobId === trip.id).revenue).toBe(100);
    const bank = await post('/accounts', { name: 'Fixture bank', kind: 'BANK', currency: 'TZS', openingBalance: 1000, openingDate: lastMonth });
    const receipt = await post(`/invoices/${invoice.id}/receipts`, { amount: 60, method: 'BANK', accountId: bank.id });
    const statement = () => get(`/ledgers/customers/${client.id}`, thisMonth).then((res) => res.books[0]);
    expect((await statement()).closing).toBe(58);
    const report = await trial(thisMonth);
    expect(report.balanced).toBe(true);
    expect(balanceOn(report, 'AR')).toBe(58);
    expect(balanceOn(report, `CASH:${bank.id}`)).toBe(1060);
    expect((await trial({ ...thisMonth, source: 'gl' })).documentCount).toBe(0);
    const preview = await get('/gl-registers/preview', bothMonths, 'manager');
    expect(preview.documents).toBe(3);
    const register = await post('/gl-registers', { ...bothMonths, token: preview.token }, 201, 'manager');
    await api('get', `/gl-registers/${register.id}`, 'other', { status: 404 });
    const ledger = await get('/gl-entries', { ...thisMonth, account: 'AR', currency: 'TZS' });
    expect(ledger.closing).toBe(58);
    const postedTrial = await trial({ ...thisMonth, source: 'gl' });
    expect(postedTrial.rows).toEqual(report.rows);
    expect((await get('/statements/balance-sheet', { ...thisMonth, source: 'gl' })).balanced).toBe(true);
    const pdf = await get('/statements/trial-balance', { ...thisMonth, source: 'gl', format: 'pdf' });
    expect(pdf.headers['content-disposition']).toContain('trial-balance-posted-gl');
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
    expect((await get('/overview', thisMonth)).quotationPipeline.stages.find((row) => row.status === 'CONVERTED').count).toBe(1);
    await post(`/receipts/${receipt.id}/reverse`, { reason: 'Fixture receipt reversal' }, 200, 'manager');
    expect((await statement()).received).toBe(0);
    expect(balanceOn(await trial({ ...thisMonth, source: 'gl' }), 'AR')).toBe(58);
    const reversal = await get('/gl-registers/preview', thisMonth, 'manager');
    await post('/gl-registers', { ...thisMonth, token: reversal.token }, 201, 'manager');
    expect(balanceOn(await trial({ ...thisMonth, source: 'gl' }), 'AR')).toBe(118);
  }, 30_000);

  it('keeps past statements and customer balances intact when an issued invoice is cancelled later', async () => {
    const name = 'Fixture historical customer';
    const invoice = await post('/invoices', { customerName: name, currency: 'TZS', issueDate: lastMonth, lines: [{ description: 'Transport', quantity: 1, unitPrice: 125 }] });
    await post(`/invoices/${invoice.id}/approve`, {}, 200, 'manager');
    await post(`/invoices/${invoice.id}/issue`, {}, 200);
    expect(balanceOn(await trial(precedingMonth), 'AR')).toBe(125);
    await post(`/invoices/${invoice.id}/cancel`, { reason: 'Fixture credit adjustment' }, 200, 'manager');
    expect(balanceOn(await trial(precedingMonth), 'AR')).toBe(125);
    expect(await trial({ to: lastMonth })).toEqual(await trial(precedingMonth));
    expect((await customer(name, precedingMonth)).closing).toBe(125);
    const cancelled = await customer(name, thisMonth);
    expect(cancelled).toMatchObject({ opening: 125, closing: 0, openInvoices: [] });
    expect(cancelled.lines.some((line) => line.type === 'INVOICE_CANCEL')).toBe(true);
  }, 30_000);

  it('uses the statement date for supplier and customer open items', async () => {
    const invoice = await post('/invoices', { customerName: 'Fixture open item customer', issueDate: lastMonth, currency: 'TZS', lines: [{ description: 'Transport', quantity: 1, unitPrice: 100 }] });
    await post(`/invoices/${invoice.id}/approve`, {}, 200, 'manager');
    await post(`/invoices/${invoice.id}/issue`, {}, 200);
    await post(`/invoices/${invoice.id}/receipts`, { amount: 40, receivedAt: todayText });
    const pastCustomer = await customer('Fixture open item customer', precedingMonth);
    expect(pastCustomer).toMatchObject({ closing: 100, openInvoices: [{ open: 100 }] });

    const bill = await post('/bills', { supplierName: 'Fixture open item supplier', category: 'ADMINISTRATION', goodsReceived: true, currency: 'TZS', amount: 70, billDate: lastMonth });
    await post(`/bills/${bill.id}/verify`, {}, 200, 'manager');
    await post(`/bills/${bill.id}/approve`, {}, 200, 'manager');
    await post(`/bills/${bill.id}/payments`, { amount: 20, paidAt: todayText });
    const pastSupplier = await vendor('Fixture open item supplier', precedingMonth);
    expect(pastSupplier).toMatchObject({ closing: 70, openBills: [{ open: 70 }] });
  }, 30_000);

  it('prevents concurrent supplier payments from oversettling an approved bill', async () => {
    const bill = await post('/bills', { supplierName: 'Fixture concurrent supplier', category: 'ADMINISTRATION', goodsReceived: true, currency: 'TZS', amount: 100 });
    await post(`/bills/${bill.id}/verify`, {}, 200, 'manager');
    await post(`/bills/${bill.id}/approve`, {}, 200, 'manager');
    const pay = () => http.post(`/api/finance/bills/${bill.id}/payments`).set('Authorization', `Bearer ${signAccessToken({ sub: actors.officer })}`).send({ amount: 75 });
    const responses = await Promise.all([pay(), pay()]);
    expect(responses.filter((response) => response.status === 201)).toHaveLength(1);
    expect([400, 409]).toContain(responses.find((response) => response.status !== 201).status);
    const payment = responses.find((response) => response.status === 201).body.data;
    expect((await vendor('Fixture concurrent supplier', thisMonth)).closing).toBe(25);
    await post(`/payments/${payment.id}/reverse`, { reason: 'Fixture supplier reversal' }, 200, 'manager');
    expect((await vendor('Fixture concurrent supplier', thisMonth)).paid).toBe(0);
  }, 30_000);

  it('carries a manual cash reversal through the statements, register and reconciliation worksheet', async () => {
    const bank = await post('/accounts', { name: 'Fixture reversal account', kind: 'BANK', currency: 'TZS', openingBalance: 175 });
    const move = await post('/cash', { accountId: bank.id, direction: 'IN', amount: 55, description: 'Fixture manual cash deposit' });
    expect(balanceOn(await trial(thisMonth), `CASH:${bank.id}`)).toBe(230);
    await post(`/cash/${move.id}/reverse`, { reason: 'Fixture duplicate movement' }, 200, 'manager');
    const worksheet = await get(`/bank-rec/${bank.id}`, { statementDate: todayText });
    expect(worksheet.book).toBe(175);
    expect(balanceOn(await trial(thisMonth), `CASH:${bank.id}`)).toBe(175);
    const reconcile = () => http.post(`/api/finance/bank-rec/${bank.id}`).set('Authorization', `Bearer ${signAccessToken({ sub: actors.officer })}`).send({ statementDate: todayText, statementBalance: 175, ids: worksheet.items.map((row) => row.id) });
    const responses = await Promise.all([reconcile(), reconcile()]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 400]);
    const [finished] = (await get(`/bank-rec/${bank.id}`, { statementDate: todayText })).history;
    await post('/cash/reconcile', { ids: [move.id], reconciled: false }, 409);
    const retry = await post(`/bank-rec/${bank.id}`, { statementDate: todayText, statementBalance: 175, ids: [] });
    expect(retry.id).toBe(finished.id);
    const protectedSheet = await get(`/bank-rec/${bank.id}`, { statementDate: todayText });
    expect(protectedSheet.history).toHaveLength(1);
    expect(protectedSheet.items).toHaveLength(0);
    await post(`/bank-rec/${bank.id}/undo`, {}, 200, 'manager');
    expect((await get(`/bank-rec/${bank.id}`, { statementDate: todayText })).items).toHaveLength(2);
    const snapshot = await get('/gl-registers/preview', bothMonths, 'manager');
    await post('/gl-registers', { ...bothMonths, token: snapshot.token }, 201, 'manager');
    expect((await get('/gl-entries', { ...thisMonth, account: `CASH:${bank.id}`, currency: 'TZS' })).closing).toBe(175);
  }, 30_000);

  it('posts and reverses an approved expense once when requests arrive concurrently', async () => {
    const bank = await post('/accounts', { name: 'Fixture expense account', currency: 'TZS', openingBalance: 200 });
    const expense = await post('/expenses', { description: 'Fixture cash expense', category: 'ADMINISTRATION', currency: 'TZS', accountId: bank.id, amount: 20 });
    await post(`/expenses/${expense.id}/verify`, {}, 200, 'manager');
    const action = (name) => http.post(`/api/finance/expenses/${expense.id}/${name}`).set('Authorization', `Bearer ${signAccessToken({ sub: actors.manager })}`).send({ reason: 'Fixture concurrent request' });
    expect((await Promise.all([action('approve'), action('approve')])).map((res) => res.status).sort()).toEqual([200, 409]);
    expect(balanceOn(await trial(thisMonth), `CASH:${bank.id}`)).toBe(180);
    expect((await Promise.all([action('reverse'), action('reverse')])).map((res) => res.status).sort()).toEqual([200, 409]);
    expect(balanceOn(await trial(thisMonth), `CASH:${bank.id}`)).toBe(200);
    expect((await get(`/bank-rec/${bank.id}`, { statementDate: todayText })).items).toHaveLength(2);
  }, 30_000);

  it('matches trip billing to the customer and shows the invoiced value and reversal in Job Ledger', async () => {
    const customerName = 'Fixture transport customer';
    const [client, wrong] = await Promise.all([
      prisma.client.create({ data: { companyId, name: customerName } }),
      prisma.client.create({ data: { companyId, name: 'Fixture wrong customer' } }),
    ]);
    const trip = await prisma.trip.create({ data: { companyId, number: `${prefix}-TR`, clientId: client.id, status: 'OFFLOADED', offloadedAt: today, offloadedTonnes: 20, rate: 10, rateBasis: 'PER_TON' } });
    const workshop = await prisma.workshopJob.create({ data: { companyId, sourceTripId: trip.id, jobNumber: `${prefix}-JOB`, vehicleId: `${prefix}-vehicle`, labourCost: 20, partsCost: 15, totalCost: 35 } });
    await post('/invoices', { currency: 'TZS', clientId: wrong.id, tripIds: [trip.id] }, 400);
    const invoice = await post('/invoices', { currency: 'TZS', tripIds: [trip.id], customerName: 'Fixture incorrect substitute name', discountType: 'PERCENT', discountValue: 10, discountReason: 'Fixture customer agreement' });
    expect(invoice.customerName).toBe(customerName);
    expect(Number(invoice.total)).toBe(180);
    await post(`/invoices/${invoice.id}/approve`, {}, 200, 'manager');
    const beforeIssue = await get('/job-ledger', thisMonth);
    expect(beforeIssue.find((row) => row.jobId === trip.id).revenue).toBe(0);
    await post(`/invoices/${invoice.id}/issue`, {}, 200);
    const issued = await get('/job-ledger', thisMonth);
    expect(issued.find((row) => row.jobId === trip.id)).toMatchObject({ revenue: 180, cost: 35, margin: 145 });
    expect(issued.find((row) => row.jobId === workshop.id).entries.map((line) => line.amount).sort((a, b) => a - b)).toEqual([15, 20]);
    await post(`/invoices/${invoice.id}/cancel`, { reason: 'Fixture trip cancellation' }, 200, 'manager');
    const cancelled = (await get('/job-ledger', thisMonth)).find((row) => row.jobId === trip.id);
    expect(cancelled.revenue).toBe(0);
    expect(cancelled.entries.filter((row) => row.side === 'revenue').map((row) => row.amount)).toEqual([180, -180]);
    expect((await prisma.tripBilling.findUnique({ where: { tripId: trip.id } })).invoiceNumber).toBeNull();
  }, 30_000);

  it('exposes configured books, workflow queues and trip reports through Finance access', async () => {
    await put('/gl-mappings', { mappings: [{ key: 'AR', glCode: '1200', glName: 'Fixture receivables' }] });
    expect((await get('/gl-mappings')).find((row) => row.key === 'AR').glCode).toBe('1200');
    await put('/payment-posting', { posting: { GENERAL: { debit: 'COST:ADMINISTRATION', credit: 'AP' } } });
    expect((await get('/payment-posting')).posting.GENERAL.debit).toBe('COST:ADMINISTRATION');
    await Promise.all(['/cash-forecast', '/budgets', '/payroll/payables', '/payroll/insights', '/payment-requests', '/job-ledger', '/trips', '/reconciliation', '/dashboard', '/transactions'].map((path) => get(path, thisMonth)));
  }, 30_000);

  it('keeps a split USD journal balanced in TZS on both statement sources', async () => {
    await prisma.companyFxRate.create({ data: { companyId, baseCurrency: 'USD', quoteCurrency: 'TZS', rate: 1.01, effectiveFrom: new Date(lastMonth), createdById: actors.manager } });
    const asset = await post('/chart-of-accounts', { code: 'QA-FX', name: 'Fixture USD clearing', type: 'ASSET' }, 201, 'manager');
    const journal = await post('/journals', { currency: 'USD', memo: 'Fixture rate rounding', lines: [
      { key: asset.key, debit: 1 }, { key: 'SHARE_CAPITAL', credit: 0.5 }, { key: 'OTHER_INCOME', credit: 0.5 },
    ] });
    await post(`/journals/${journal.id}/post`, {}, 200, 'manager');
    const source = await trial(thisMonth);
    expect(source.balanced).toBe(true);
    expect(balanceOn(source, asset.key)).toBe(1.01);
    const preview = await get('/gl-registers/preview', bothMonths, 'manager');
    await post('/gl-registers', { ...bothMonths, token: preview.token }, 201, 'manager');
    const posted = await trial({ ...thisMonth, source: 'gl' });
    expect(posted.balanced).toBe(true);
    expect(balanceOn(posted, asset.key)).toBe(1.01);
  }, 30_000);

  it('uses the company chart for budget approval and actuals in the profit and loss statement', async () => {
    const name = 'Fixture budget income';
    const account = await post('/chart-of-accounts', { code: 'QA-PLAN', name, type: 'INCOME' }, 201, 'manager');
    const journal = await post('/journals', { currency: 'TZS', memo: 'Fixture budget actual', lines: [
      { key: 'OTHER_RECEIVABLE', debit: 43 }, { key: account.key, credit: 43 },
    ] });
    await post(`/journals/${journal.id}/post`, {}, 200, 'manager');
    const budget = await post('/budgets', { fiscalYear: today.getUTCFullYear(), name: 'Fixture annual budget' });
    const path = `/budgets/${budget.id}`;
    await api('put', path, 'officer', { data: { lines: [{ accountKey: account.key, month: today.getUTCMonth() + 1, amount: 75 }] } });
    await post(`${path}/submit`, {}, 200);
    await post(`${path}/approve`, {}, 403);
    await post(`${path}/approve`, {}, 200, 'manager');
    await api('get', path, 'other', { status: 404 });
    const { budget: approved, report } = await get(path);
    expect(approved.status).toBe('APPROVED');
    expect(report.rows.find((row) => row.key === account.key)).toMatchObject({ budget: 75, actualToDate: 43 });
    const pnl = await get('/statements/profit-and-loss', thisMonth);
    expect([...pnl.revenue, ...pnl.otherIncome]).toContainEqual({ label: name, amount: 43 });
  }, 30_000);

  it('ties bank transfers and the cash forecast to dated account balances', async () => {
    const tomorrow = iso(new Date(today.getTime() + 864e5));
    const from = await post('/accounts', { name: 'Fixture transfer from', currency: 'TZS', openingBalance: 100, openingDate: todayText });
    const to = await post('/accounts', { name: 'Fixture transfer to', currency: 'TZS', openingBalance: 0, openingDate: todayText });
    const future = await post('/accounts', { name: 'Fixture future account', currency: 'TZS', openingBalance: 80, openingDate: tomorrow });
    await post('/cash/transfer', { fromAccountId: from.id, toAccountId: to.id, amount: 30, txnDate: todayText });
    await api('patch', `/accounts/${from.id}`, 'manager', { data: { isActive: false } });
    const [source, destination, all, past, movements, forecast] = await Promise.all([
      get('/cash/summary', { ...thisMonth, accountId: from.id }), get('/cash/summary', { ...thisMonth, accountId: to.id }),
      get('/cash/summary', thisMonth), get('/cash/summary', { ...precedingMonth, accountId: from.id }),
      get('/cash', { ...thisMonth, accountId: from.id }), get('/cash-forecast'),
    ]);
    expect(source.totals).toMatchObject({ balance: 70, openingBalance: 0, closingBalance: 70, outflow: 30 });
    expect(source.series.points.at(-1).balance).toBe(70);
    expect(destination.totals).toMatchObject({ balance: 30, closingBalance: 30, inflow: 30 });
    expect(past.totals.closingBalance).toBe(0);
    expect(movements[0].sourceType).toBe('TRANSFER');
    expect(forecast.opening.total).toBe(all.totals.balance);
    expect(forecast.opening.accounts.find((row) => row.id === from.id).balance).toBe(70);
    expect(forecast.opening.accounts.some((row) => row.id === future.id)).toBe(false);
    expect(balanceOn(await trial(thisMonth), `CASH:${from.id}`)).toBe(70);
    expect(balanceOn(await trial(thisMonth), `CASH:${to.id}`)).toBe(30);
    const forecastEntry = await post('/cash-forecast/entries', { direction: 'OUT', amount: 10, description: 'Fixture forecast scenario', entryDate: tomorrow, certainty: 'SCENARIO' });
    expect(forecastEntry.created).toBe(1);
    const withScenario = await get('/cash-forecast');
    expect(withScenario.lines.find((row) => row.label === 'Fixture forecast scenario')).toMatchObject({ direction: 'OUT', amount: 10, certainty: 'SCENARIO' });
    expect(withScenario.totals.outScenario).toBe(10);
    expect(withScenario.opening.total).toBe(all.totals.balance);
  }, 30_000);

  async function approvedRequest(category, amount, purchaseOrderNumber = null) {
    return prisma.paymentRequest.create({ data: {
      companyId, number: `${prefix}-${category}`, currency: 'TZS', status: 'APPROVED', description: `Fixture ${category} payment`,
      totalAmount: amount, outstandingAmount: amount, purchaseOrderNumber, riskFlags: { category },
      statusHistory: { create: { companyId, action: 'APPROVED', newStatus: 'APPROVED', userId: actors.manager } },
    } });
  }

  it('keeps payment request totals and bank charges aligned when two payments are reversed at once', async () => {
    const bank = await post('/accounts', { name: 'Fixture payment request account', currency: 'TZS', openingBalance: 200 });
    const request = await approvedRequest('GENERAL', 90);
    const path = `/payment-requests/${request.id}`;
    const scheduled = iso(new Date(today.getTime() + 864e5));
    await post(`${path}/schedule`, { payOn: scheduled }, 200);
    const first = await post(`${path}/pay`, { amount: 30, bankCharges: 2, accountId: bank.id });
    expect((await get('/cash-forecast')).lines.find((row) => row.ref === request.number)).toMatchObject({ amount: 60, date: scheduled });
    const second = await post(`${path}/pay`, { amount: 60, bankCharges: 1, accountId: bank.id });
    expect(second.request.status).toBe('PAID');
    expect(balanceOn(await trial(thisMonth), `CASH:${bank.id}`)).toBe(107);
    await Promise.all([first, second].map(({ execution }) => post(`/payment-requests/executions/${execution.id}/reverse`, { reason: 'Fixture transfer reversed' }, 200, 'manager')));
    const settled = await prisma.paymentRequest.findUnique({ where: { id: request.id } });
    expect([Number(settled.paidAmount), Number(settled.outstandingAmount)]).toEqual([0, 90]);
    expect(balanceOn(await trial(thisMonth), `CASH:${bank.id}`)).toBe(200);
  }, 30_000);

  it('records one live supplier bill when the same goods receipt is submitted concurrently', async () => {
    const supplierName = 'Fixture concurrent receipt supplier';
    const receiptNo = `GRN-${prefix}-concurrent`;
    await prisma.purchaseOrder.create({ data: {
      companyId, number: `${prefix}-concurrent-PO`, supplierName, status: 'RECEIVED', total: 100,
      receipts: { create: { companyId, number: receiptNo, inspectionStatus: 'ACCEPTED', value: 100 } },
    } });
    const submit = (supplierInvoiceNo) => http.post('/api/finance/bills')
      .set('Authorization', `Bearer ${signAccessToken({ sub: actors.officer })}`)
      .send({ supplierName, stockReceiptNo: receiptNo, supplierInvoiceNo, category: 'PROCUREMENT', currency: 'TZS', amount: 100 });
    const responses = await Promise.all([submit('RECEIPT-A'), submit('RECEIPT-B'), submit('RECEIPT-B')]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409, 409]);
    expect(await prisma.finSupplierBill.count({ where: { companyId, stockReceiptNo: receiptNo } })).toBe(1);
    const bill = responses.find((response) => response.status === 201).body.data;
    await post(`/bills/${bill.id}/reject`, { reason: 'Fixture invoice needs correction' }, 200, 'manager');
    expect((await submit('RECEIPT-C')).status).toBe(201);
  }, 30_000);

  it('keeps rejected deliveries out of billing and matches accepted receipts to their own PO and currency', async () => {
    const supplierName = 'Fixture acceptance supplier';
    const po = `${prefix}-matched-PO`;
    const rejected = `GRN-${prefix}-rejected`;
    const accepted = `GRN-${prefix}-accepted`;
    await prisma.purchaseOrder.create({ data: {
      companyId, number: po, supplierName, currency: 'USD', total: 100, status: 'RECEIVED',
      receipts: { create: [{ companyId, number: rejected, inspectionStatus: 'REJECTED', currency: 'USD', value: 0 }, { companyId, number: accepted, currency: 'USD', value: 100 }] },
    } });
    const options = await get('/payables/stock-receipts');
    expect(options.some((row) => row.receiptNo === rejected)).toBe(false);
    expect(options.some((row) => row.receiptNo === accepted)).toBe(true);
    const bill = { companyId, supplierName, category: 'PROCUREMENT', amount: 100, stockReceiptNo: accepted };
    await post('/bills', { ...bill, stockReceiptNo: rejected }, 400);
    await post('/bills', { ...bill, purchaseOrderRef: 'PO-OTHER' }, 400);
    await post('/bills', { ...bill, currency: 'TZS' }, 400);
    expect(await post('/bills', bill)).toMatchObject({ purchaseOrderRef: po, stockReceiptNo: accepted, currency: 'USD' });
  }, 30_000);

  it('applies a procurement advance to the bill once and keeps cash, payables, and G/L in balance', async () => {
    const supplierName = 'Fixture procurement supplier';
    const order = await prisma.purchaseOrder.create({ data: {
      companyId, number: `${prefix}-PO`, supplierName, status: 'RECEIVED', total: 100,
      paymentPlan: { type: 'PART_ADVANCE', advancePct: 30, creditDays: 15 },
      receipts: { create: { companyId, number: `GRN-${prefix}`, inspectionStatus: 'ACCEPTED', value: 100 } },
    } });
    const otherOrder = await prisma.purchaseOrder.create({ data: {
      companyId: otherCompanyId, number: order.number, supplierName: 'Fixture other company supplier', total: 100, expectedAt: today,
    } });
    const request = await approvedRequest('SUPPLIER_ADVANCE', 30, order.number);
    const bank = await post('/accounts', { name: 'Fixture purchase account', currency: 'TZS', openingBalance: 200 });
    const { execution } = await post(`/payment-requests/${request.id}/pay`, { amount: 30, accountId: bank.id });
    expect(balanceOn(await trial(thisMonth), 'SUPPLIER_ADVANCES')).toBe(30);
    const billDetails = { supplierName, purchaseOrderRef: order.number, category: 'ADMINISTRATION', goodsReceived: true, currency: 'TZS', amount: 100 };
    const rejected = await post('/bills', { ...billDetails, amount: 150 });
    await post(`/bills/${rejected.id}/reject`, { reason: 'Fixture bill above the order total' }, 200, 'manager');
    const bill = await post('/bills', billDetails);
    await post(`/bills/${bill.id}/verify`, {}, 200, 'manager');
    const approved = await post(`/bills/${bill.id}/approve`, {}, 200, 'manager');
    expect([approved.advanceApplied, Number(approved.amountPaid)]).toEqual([30, 30]);
    expect(balanceOn(await trial(thisMonth), 'SUPPLIER_ADVANCES')).toBe(0);
    expect((await vendor(supplierName, thisMonth)).closing).toBe(70);
    await post(`/payment-requests/executions/${execution.id}/reverse`, { reason: 'Fixture allocated advance reversal' }, 409, 'manager');
    await post(`/bills/${bill.id}/payments`, { amount: 70, accountId: bank.id });
    expect((await vendor(supplierName, thisMonth)).closing).toBe(0);
    expect(balanceOn(await trial(thisMonth), `CASH:${bank.id}`)).toBe(100);
    expect((await get('/payables/supplier-obligations')).rows.some((row) => row.orderId === order.id)).toBe(false);
    const [{ supplierObligations }, { cashForecast }] = await Promise.all([
      import('../src/services/procurement/paymentTerms.service.js'), import('../src/services/finance/cashForecast.service.js'),
    ]);
    const scope = { companyId: { in: [companyId, otherCompanyId] } };
    const [obligations, forecast] = await Promise.all([supplierObligations(scope), cashForecast(scope, { reportingCompanyId: companyId })]);
    expect(obligations.find((row) => row.orderId === otherOrder.id)).toMatchObject({ outstanding: 100, billed: 0, advanceApplied: 0 });
    expect(forecast.lines.find((row) => row.source === 'PURCHASE_ORDER' && row.ref === order.number)).toMatchObject({ amount: 100, label: 'Fixture other company supplier' });
  }, 30_000);

  it('blocks backdated cash and G/L postings after a period is closed', async () => {
    const period = lastMonth.slice(0, 7);
    const bank = await post('/accounts', { name: 'Fixture period account', currency: 'TZS', openingBalance: 100, openingDate: lastMonth });
    await post('/journals', { memo: 'Fixture journal still awaiting approval', entryDate: lastMonth, currency: 'TZS', lines: [
      { key: 'DEPRECIATION', debit: 10 }, { key: 'ACCUM_DEPRECIATION', credit: 10 },
    ] });
    const blocked = await post(`/periods/${period}/close`, { force: 'false' }, 409, 'manager');
    expect(blocked.details.blockers.pendingJournals).toBe(1);
    expect(blocked.details.blockers.unpostedGlDocuments).toBeGreaterThanOrEqual(1);
    await post(`/periods/${period}/close`, { force: true }, 200, 'manager');
    await post('/cash', { accountId: bank.id, direction: 'IN', amount: 10, txnDate: lastMonth, description: 'Fixture blocked deposit' }, 409);
    await post('/accounts', { name: 'Fixture blocked opening', currency: 'TZS', openingBalance: 10, openingDate: lastMonth }, 409);
    const preview = await get('/gl-registers/preview', precedingMonth, 'manager');
    await post('/gl-registers', { ...precedingMonth, token: preview.token }, 409, 'manager');
    expect((await get('/periods')).some((row) => row.period === period && row.status === 'CLOSED')).toBe(true);
  }, 30_000);

  it('serializes month close with a cash write dated in that month', async () => {
    const date = iso(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 4, 1)));
    const period = date.slice(0, 7);
    const bank = await post('/accounts', { name: 'Fixture concurrent close bank', currency: 'TZS' });
    const [close, deposit] = await Promise.all([
      http.post(`/api/finance/periods/${period}/close`).set('Authorization', `Bearer ${signAccessToken({ sub: actors.manager })}`).send({}),
      http.post('/api/finance/cash').set('Authorization', `Bearer ${signAccessToken({ sub: actors.officer })}`).send({ accountId: bank.id, direction: 'IN', amount: 10, txnDate: date, description: 'Fixture concurrent movement' }),
    ]);
    if (close.status === 200) {
      expect(deposit.status).toBe(409);
      expect(await prisma.finCashTransaction.count({ where: { accountId: bank.id } })).toBe(0);
    } else {
      expect(deposit.status).toBe(201);
      expect(close.status).toBe(409);
      expect(close.body.details.blockers.unpostedGlDocuments).toBe(1);
    }
  }, 30_000);
});
