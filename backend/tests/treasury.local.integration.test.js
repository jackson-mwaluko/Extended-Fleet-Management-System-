import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import dotenv from 'dotenv';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const enabled = process.env.RUN_LOCAL_TREASURY_INTEGRATION === '1';
const fixture = `qa-treasury-${randomUUID()}`;
const companyId = `${fixture}-company`;
const otherCompanyId = `${fixture}-other`;
const actors = {
  officer: 'TREASURY', manager: 'TREASURY_MANAGER', cfo: 'GCFO',
  finance: 'FINANCE_MANAGER', requester: 'FINANCE_OFFICER', applicant: 'OPERATIONS_MANAGER', other: 'TREASURY',
};
const userId = (actor) => `${fixture}-${actor}`;
const today = new Date().toISOString().slice(0, 10);
const testNames = ['MWB Test', 'MWB%20Test'];

let prisma;
let app;
let signAccessToken;
let fleetTruck;
let fleetTrailer;

async function api(method, path, actor, { body, status = 200, query } = {}) {
  let req = request(app)[method](`/api${path}`).set('Authorization', `Bearer ${signAccessToken({ sub: userId(actor) })}`);
  if (query) req = req.query(query);
  if (body) req = req.send(body);
  const result = await req;
  expect(result.status, `${method} ${path}: ${result.body?.message || result.status}`).toBe(status);
  return result;
}

const get = async (path, actor = 'officer', options) => (await api('get', path, actor, options)).body.data;
const post = async (path, body, actor = 'officer', status) => (await api('post', path, actor, { body, status })).body.data;

const requestsPath = '/payment-requests/hub';
const approvalsPath = (id) => `/approvals/payment/${id}`;
const schedulePath = (id) => `/finance/payment-requests/${id}/schedule`;
const requestDetail = (id) => get(`${requestsPath}/${id}`, 'applicant');
const queueFor = async (id) => (await get('/treasury/queue')).rows.filter((row) => row.requestId === id || row.sourceId === id);
const bankLine = (beneficiaryName, accountNumber, chargeCodes = ['HANDLING']) => ({
  beneficiaryName, paymentMethod: 'BANK_TRANSFER', bankName: 'Fixture bank', accountName: beneficiaryName, accountNumber, chargeCodes,
});
const newRequest = (fields, status = 201) => post(requestsPath, {
  currency: 'TZS', requestType: 'PAYMENT', description: 'Fixture payment application',
  lines: [bankLine('Fixture applicant payee', '001701')], ...fields,
}, 'applicant', status);
async function approveAndSchedule(id) {
  expect((await post(`${approvalsPath(id)}/approve`, {}, 'finance')).status).toBe('SUBMITTED');
  expect((await post(`${approvalsPath(id)}/approve`, {}, 'cfo')).status).toBe('APPROVED');
  expect(await queueFor(id)).toEqual([]);
  expect((await post(schedulePath(id), { payOn: today }, 'finance')).status).toBe('READY_FOR_PAYMENT');
}
const prepareRequestLines = (accountId, lines, method = 'BANK_TRANSFER', status = 201) =>
  post('/treasury/payments', { accountId, method, payOn: today, lines: lines.map(({ sourceId, ...details }) => ({ ...details, sourceType: 'PAYMENT_REQUEST_LINE', sourceId })) }, 'officer', status);
async function release(payment) {
  const path = `/treasury/payments/${payment.id}`;
  expect((await post(`${path}/submit`, {})).status).toBe('PENDING_APPROVAL');
  await post(`${path}/release/approve`, {}, 'manager');
  expect((await post(`${path}/release/approve`, {}, 'cfo')).status).toBe('APPROVED');
  return path;
}

describe.skipIf(!enabled)('Treasury on local PostgreSQL', () => {
  beforeAll(async () => {
    const config = dotenv.parse(readFileSync(new URL('../.env', import.meta.url)));
    for (const key of ['DATABASE_URL', 'DIRECT_URL']) {
      const url = new URL(process.env[key] || config[key]);
      if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !testNames.includes(decodeURIComponent(url.pathname.slice(1)))) {
        throw new Error('Treasury integration requires the local MWB Test database');
      }
    }
    const [db, treasury, finance, approvals, scope, errors, jwt, paymentRequests] = await Promise.all([
      import('../src/config/prisma.js'), import('../src/routes/treasury.js'), import('../src/routes/finance.js'),
      import('../src/routes/approvals.js'), import('../src/middleware/actingCompany.js'),
      import('../src/middleware/errorHandler.js'), import('../src/utils/jwt.js'), import('../src/routes/paymentRequests.js'),
    ]);
    const [database] = await db.default.$queryRaw`SELECT current_database() AS name`;
    expect(testNames).toContain(database.name);
    prisma = db.default;
    signAccessToken = jwt.signAccessToken;
    app = express();
    app.use(express.json(), scope.actingCompany);
    app.use('/api/treasury', treasury.default);
    app.use('/api/finance', finance.default);
    app.use('/api/approvals', approvals.default);
    app.use('/api/payment-requests', paymentRequests.default);
    app.use(errors.errorHandler);

    await prisma.company.createMany({ data: [companyId, otherCompanyId].map((id) => ({ id, name: id })) });
    await prisma.setting.createMany({ data: [companyId, otherCompanyId].map((id) => ({ key: `company.${id}.module.treasury.enabled`, value: 'true' })) });
    await prisma.user.createMany({ data: Object.entries(actors).map(([actor, role]) => ({
      id: userId(actor), role, companyId: actor === 'other' ? otherCompanyId : companyId,
      firstName: 'Treasury', lastName: actor, email: `${userId(actor)}@example.invalid`,
      passwordHash: 'automated-test-only', notifyEmail: false,
    })) });
    fleetTruck = await prisma.vehicle.create({ data: { companyId, registrationNumber: `${fixture}-T` } });
    fleetTrailer = await prisma.trailer.create({ data: { companyId, registrationNumber: `${fixture}-R` } });
    await api('put', '/finance/settings', 'finance', { body: { paymentRequestCharges: [
      { code: 'PERMIT', label: 'Truck permit', amount: 75, currency: 'TZS', basis: 'PER_TRUCK' },
      { code: 'TOLL', label: 'Trailer toll', amount: 30, currency: 'TZS', basis: 'PER_TRAILER' },
      { code: 'HANDLING', label: 'Handling', amount: 10, currency: 'TZS', basis: 'ONCE' },
    ] } });
  }, 30_000);

  afterAll(async () => {
    if (!prisma) return;
    try {
      const where = { companyId: { in: [companyId, otherCompanyId] } };
      const users = { in: Object.keys(actors).map(userId) };
      await prisma.$transaction(async (tx) => {
        await tx.treasuryTransfer.deleteMany({ where: { fromCompanyId: where.companyId } });
        for (const model of ['paymentBatchItem', 'paymentBatch', 'paymentExecution', 'paymentRequest', 'beneficiaryBankAccount', 'beneficiary', 'finSupplierPayment', 'finSupplierBill', 'finExpense', 'treasuryRecurringPayment', 'treasuryRestriction', 'finCashTransaction', 'finAccount', 'vehicle', 'trailer']) {
          await tx[model].deleteMany({ where });
        }
        await tx.setting.deleteMany({ where: { key: { in: [companyId, otherCompanyId].flatMap((id) => [`company.${id}.module.treasury.enabled`, `finance.settings.${id}`]) } } });
        await tx.notification.deleteMany({ where: { userId: users } });
        await tx.activityLog.deleteMany({ where: { userId: users } });
        await tx.user.deleteMany({ where: { id: users } });
        await tx.company.deleteMany({ where: { id: where.companyId } });
      });
    } finally {
      await prisma.$disconnect();
    }
  }, 30_000);

  it('uses Finance rates and saves fleet registrations and extra charges on a payment request', async () => {
    const truck = fleetTruck;
    const trailer = fleetTrailer;
    const path = '/payment-requests/hub';
    const options = await get(`${path}/options`, 'requester');
    expect(options.fleetAssets).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: truck.id, type: 'TRUCK' }),
      expect.objectContaining({ id: trailer.id, type: 'TRAILER' }),
    ]));
    expect((await get(`${path}/options`, 'other')).charges).toEqual([]);
    const draft = await post(path, {
      requestType: 'PAYMENT', description: 'Test fleet permit and extras', currency: 'TZS', submit: false,
      fleetAssets: [{ id: truck.id, type: 'TRUCK' }, { id: trailer.id, type: 'TRAILER' }],
      lines: [{ beneficiaryName: 'Test Fleet Office', paymentMethod: 'CASH', amount: 1, chargeCodes: ['PERMIT', 'TOLL', 'HANDLING'] }],
    }, 'requester', 201);
    const stored = await get(`${path}/${draft.id}`, 'requester');
    expect(stored.amount).toBe(115);
    expect(stored.fleetAssets.map((asset) => asset.registrationNumber)).toEqual([truck.registrationNumber, trailer.registrationNumber]);
    expect(stored.lines[0].charges.map((charge) => charge.amount)).toEqual([75, 30, 10]);
  }, 30_000);

  it('copies a recurring amount and currency from an approved record in the same company', async () => {
    const dueDate = new Date(today);
    const future = new Date(dueDate.getTime() + 30 * 864e5).toISOString().slice(0, 10);
    const bill = await prisma.finSupplierBill.create({ data: {
      companyId: otherCompanyId, number: `${fixture}-rent`, supplierName: 'Fixture landlord', category: 'ADMINISTRATION',
      amount: 245, status: 'APPROVED', currency: 'USD', dueDate, billDate: dueDate,
    } });
    const sources = '/treasury/recurring/amount-sources';
    expect(await get(sources, 'other', { query: { q: 'fixture LANDLORD' } })).toEqual([
      expect.objectContaining({ id: bill.id, type: 'SUPPLIER_BILL', amount: 245, currency: 'USD' }),
    ]);
    expect(await get(sources, 'officer', { query: { q: bill.number } })).toEqual([]);
    const body = { name: 'Fixture rent', amountSourceType: 'SUPPLIER_BILL', amountSourceId: bill.id, nextDueDate: future };
    await post('/treasury/recurring', body, 'officer', 400);
    await post('/treasury/recurring', { ...body, amount: 1 }, 'other', 400);
    await post('/treasury/recurring', { ...body, nextDueDate: today }, 'other', 400);
    const schedule = await post('/treasury/recurring', body, 'other', 201);
    expect(schedule).toMatchObject({ amount: '245', currency: 'USD', payee: 'Fixture landlord', amountSourceNumber: bill.number });
    await api('patch', `/treasury/recurring/${schedule.id}`, 'other', { body: { amount: 1 }, status: 400 });
    const edited = await api('patch', `/treasury/recurring/${schedule.id}`, 'other', { body: { leadDays: 10 } });
    expect(edited.body.data).toMatchObject({ amount: '245', currency: 'USD', leadDays: 10 });
  }, 30_000);

  it('takes a scheduled request and supplier bill through payment and reversal', async () => {
    const account = await prisma.finAccount.create({ data: { companyId, name: 'Fixture bank', openingBalance: 1000 } });
    const payable = await prisma.paymentRequest.create({ data: {
      companyId, number: fixture, description: 'Fixture payment request', requesterId: userId('requester'),
      status: 'APPROVED', totalAmount: 250, baseAmount: 250, outstandingAmount: 250, dueDate: new Date(today),
    } });
    const requestPath = `/finance/payment-requests/${payable.id}`;
    expect((await get(requestPath, 'finance')).treasury).toBeNull();
    await post(`${requestPath}/schedule`, { payOn: today }, 'finance');
    const bill = await post('/finance/bills', {
      supplierName: 'Fixture supplier', description: 'Fixture supplier invoice', category: 'ADMINISTRATION', amount: 150, goodsReceived: true, billDate: today,
    }, 'requester', 201);
    await post(`/finance/bills/${bill.id}/verify`, {}, 'requester');
    await post(`/finance/bills/${bill.id}/approve`, {}, 'finance');
    await post(`/finance/bills/${bill.id}/payments`, { amount: 150, accountId: account.id }, 'finance', 409);
    await post(`${requestPath}/pay`, { amount: 250, accountId: account.id }, 'finance', 409);

    const queue = await get('/treasury/queue');
    expect(queue.rows.map((row) => row.sourceId).sort()).toEqual([payable.id, bill.id].sort());
    const statusPath = `/treasury/status/PAYMENT_REQUEST/${payable.id}`;
    expect(await get(statusPath)).toMatchObject({ status: 'AWAITING_TREASURY' });
    expect(await get(statusPath, 'other')).toBeNull();
    await api('get', statusPath, 'requester', { status: 403 });
    expect(await prisma.notification.count({ where: { userId: userId('officer'), link: '/treasury/queue' } })).toBe(2);

    const payment = await post('/treasury/payments', {
      accountId: account.id, payOn: today, lines: queue.rows.map((row) => ({
        sourceType: row.sourceType, sourceId: row.sourceId, beneficiaryName: row.description, bankName: 'Fixture bank', accountNumber: '0000001',
      })),
    }, 'officer', 201);
    const path = `/treasury/payments/${payment.id}`;
    expect((await post(`${path}/submit`, {})).status).toBe('PENDING_APPROVAL');
    expect((await get('/approvals/inbox', 'manager')).mine).toEqual(expect.arrayContaining([expect.objectContaining({ id: payment.id, kind: 'PAYMENT_RELEASE' })]));
    await post(`${path}/release/approve`, {}, 'officer', 403);
    await post(`${path}/release/approve`, {}, 'manager');
    expect((await post(`${path}/release/approve`, {}, 'cfo')).status).toBe('APPROVED');
    const file = await api('get', `${path}/bank-file.csv`, 'officer');
    expect(file.headers['content-type']).toContain('text/csv');
    expect((await post(`${path}/processing`, {})).status).toBe('SUBMITTED');
    const confirmed = await post(`${path}/confirm`, { reference: 'FIXTURE-ONLY', paidAt: today });
    expect(confirmed).toMatchObject({ status: 'COMPLETED', results: [{ ok: true }, { ok: true }] });
    await post(`${path}/confirm`, { reference: 'FIXTURE-ONLY' }, 'officer', 409);
    expect((await get(requestPath, 'finance')).treasury).toMatchObject({ status: 'PAID' });
    expect(await prisma.finSupplierBill.findUnique({ where: { id: bill.id } })).toMatchObject({ status: 'PAID' });
    expect((await get('/treasury/queue')).rows).toEqual([]);
    expect(await get('/treasury/accounts')).toEqual([expect.objectContaining({ id: account.id, balance: 600, committed: 0 })]);
    expect(await prisma.finCashTransaction.count({ where: { companyId, accountId: account.id, direction: 'OUT' } })).toBe(2);
    const journal = await get('/finance/journal', 'finance', { query: { from: today, to: today } });
    expect(journal.lines.length).toBeGreaterThan(0);
    expect(journal.totals.debit).toBe(journal.totals.credit);

    const reportQuery = { from: today, to: today };
    expect((await get('/treasury/reports', 'officer', { query: reportQuery })).payments.count).toBe(2);
    const execution = await prisma.paymentExecution.findFirstOrThrow({ where: { requestId: payable.id } });
    const supplierPayment = await prisma.finSupplierPayment.findFirstOrThrow({ where: { billId: bill.id } });
    const requestReverse = `/finance/payment-requests/executions/${execution.id}/reverse`;
    await post(requestReverse, { reason: 'Fixture bank returned the payment' }, 'finance');
    const afterRequest = await get(path);
    expect(afterRequest.lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceId: payable.id, status: 'REVERSED', reversalReason: 'Fixture bank returned the payment' }),
      expect.objectContaining({ sourceId: bill.id, status: 'PAID' }),
    ]));
    expect((await get('/treasury/reports', 'officer', { query: reportQuery })).payments.totals).toEqual([{ currency: 'TZS', count: 1, amount: 150 }]);
    const partFile = await api('get', `${path}/bank-file.csv`, 'officer');
    expect(partFile.text).toContain(bill.number);
    expect(partFile.text).not.toContain(payable.number);

    await post(`/finance/payments/${supplierPayment.id}/reverse`, { reason: 'Fixture supplier refund' }, 'finance');
    await post(requestReverse, { reason: 'Fixture duplicate reversal' }, 'finance', 409);
    expect((await get(path)).lines.every((line) => line.status === 'REVERSED' && line.reversedAt)).toBe(true);
    await api('get', `${path}/bank-file.csv`, 'officer', { status: 409 });
    expect((await api('get', `${path}/voucher.pdf`, 'officer')).headers['content-type']).toContain('application/pdf');
    expect((await get('/treasury/reports', 'officer', { query: reportQuery })).payments.totals).toEqual([]);
    expect((await api('get', '/treasury/reports/payments.csv', 'officer', { query: reportQuery })).text).not.toContain(bill.number);
    expect((await get('/treasury/queue')).rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceId: payable.id, outstanding: 250 }),
      expect.objectContaining({ sourceId: bill.id, outstanding: 150 }),
    ]));
    expect(await get('/treasury/accounts')).toEqual([expect.objectContaining({ id: account.id, balance: 1000 })]);
  }, 30_000);

  it('reverses a Treasury-paid expense into the account that funded it and offsets both journal entries', async () => {
    const proposed = await prisma.finAccount.create({ data: { companyId, name: 'Proposed account' } });
    const funded = await prisma.finAccount.create({ data: { companyId, name: 'Actual funding account', openingBalance: 500 } });
    const expense = await post('/finance/expenses', {
      description: 'Fixture Treasury expense', category: 'ADMINISTRATION', amount: 90, expenseDate: today, accountId: proposed.id,
    }, 'requester', 201);
    const expensePath = `/finance/expenses/${expense.id}`;
    await post(`${expensePath}/verify`, {}, 'finance');
    expect((await post(`${expensePath}/approve`, {}, 'finance')).accountId).toBeNull();
    const payment = await post('/treasury/payments', {
      accountId: funded.id, payOn: today, lines: [{ sourceType: 'FINANCE_EXPENSE', sourceId: expense.id, beneficiaryName: 'Fixture payee', accountNumber: '0000001' }],
    }, 'officer', 201);
    const path = `/treasury/payments/${payment.id}`;
    await post(`${path}/submit`, {});
    await post(`${path}/release/approve`, {}, 'manager');
    await post(`${path}/release/approve`, {}, 'cfo');
    expect((await post(`${path}/confirm`, { reference: 'EXPENSE-FIXTURE', paidAt: today })).status).toBe('COMPLETED');
    await post(`${expensePath}/reverse`, { reason: 'Fixture expense refunded' }, 'finance');
    await post(`${expensePath}/reverse`, { reason: 'Fixture duplicate reversal' }, 'finance', 409);

    const line = payment.lines[0];
    expect((await get(path)).lines).toEqual([expect.objectContaining({ id: line.id, status: 'REVERSED', reversalReason: 'Fixture expense refunded' })]);
    expect(await get(`/treasury/status/FINANCE_EXPENSE/${expense.id}`)).toMatchObject({ status: 'REVERSED' });
    const movements = await prisma.finCashTransaction.findMany({ where: { companyId, accountId: { in: [funded.id, proposed.id] } } });
    expect(movements.map((m) => [m.accountId, m.direction, Number(m.amount)]).sort()).toEqual([[funded.id, 'IN', 90], [funded.id, 'OUT', 90]]);
    expect(movements.find((m) => m.direction === 'IN').sourceId).toBe(movements.find((m) => m.direction === 'OUT').id);

    const entries = await get('/finance/journal', 'finance', { query: { from: today, to: today, includeExported: 'true' } });
    expect(entries.lines.filter((row) => row.key === `CASH:${funded.id}`)).toEqual(expect.arrayContaining([
      expect.objectContaining({ doc: `TREASURY:${line.id}`, debit: 0, credit: 90 }),
      expect.objectContaining({ doc: `TREASURY:REVERSAL:${line.id}`, debit: 90, credit: 0 }),
    ]));
    expect(entries.unbalanced).toEqual([]);
  }, 30_000);

  it('prefills a verified destination and records the correct details for mobile money and cash', async () => {
    const funding = await prisma.finAccount.create({ data: { companyId, name: 'Payment details fixture account', openingBalance: 500 } });
    const beneficiary = await prisma.beneficiary.create({ data: { companyId, name: 'Fixture beneficiary' } });
    const destination = await prisma.beneficiaryBankAccount.create({ data: {
      companyId, beneficiaryId: beneficiary.id, verificationStatus: 'VERIFIED',
      accountName: beneficiary.name, bankName: 'Fixture bank', accountNumber: '00123456', mobileNumber: '0712345678',
    } });
    const createPayable = (suffix, paymentMethod) => prisma.paymentRequest.create({ data: {
      companyId, number: `${fixture}-${suffix}`, description: 'Fixture recipient payment', beneficiaryId: beneficiary.id, beneficiaryBankAccountId: destination.id,
      paymentMethod, status: 'READY_FOR_PAYMENT', totalAmount: 50, baseAmount: 50, outstandingAmount: 50, riskFlags: { payee: beneficiary.name },
    } });
    const mobile = await createPayable('mobile', 'MOBILE_MONEY');
    const cash = await createPayable('cash', 'CASH');
    const queue = await get('/treasury/queue', 'officer', { query: { source: 'PAYMENT_REQUEST' } });
    expect(queue.rows.find((row) => row.sourceId === mobile.id)).toMatchObject({
      paymentMethod: 'MOBILE_MONEY', bankName: 'Fixture bank', accountNumber: '00123456', mobileMoneyNumber: '0712345678',
    });

    const prepare = (method, sourceId, destinationDetails, status = 201) => post('/treasury/payments', {
      method, accountId: funding.id, lines: [{ sourceType: 'PAYMENT_REQUEST', sourceId, ...destinationDetails }],
    }, 'officer', status);
    const mobilePayment = await prepare('MOBILE_MONEY', mobile.id, { bankName: 'Fixture network' });
    expect(mobilePayment.lines).toEqual([expect.objectContaining({ bankName: 'Fixture network', accountNumber: '0712345678' })]);
    await prepare('CASH', cash.id, {}, 400);
    const cashPayment = await prepare('CASH', cash.id, { cashRecipientName: 'Fixture cash collector' });
    const path = `/treasury/payments/${cashPayment.id}`;
    await post(`${path}/submit`, {});
    await post(`${path}/release/approve`, {}, 'manager');
    await post(`${path}/release/approve`, {}, 'cfo');
    await api('get', `${path}/bank-file.csv`, 'officer', { status: 409 });
    expect((await api('get', `${path}/voucher.pdf`, 'officer')).headers['content-type']).toContain('application/pdf');
    const confirmed = await post(`${path}/confirm`, { reference: 'CASH-FIXTURE', paidAt: today });
    expect(confirmed).toMatchObject({ status: 'COMPLETED', lines: [{ cashRecipientName: 'Fixture cash collector', accountNumber: null, bankName: null }] });
  }, 30_000);

  it('holds restricted cash and posts both sides of an approved internal transfer', async () => {
    const from = await prisma.finAccount.create({ data: { companyId, name: 'Transfer fixture source', openingBalance: 500 } });
    const to = await prisma.finAccount.create({ data: { companyId, name: 'Transfer fixture destination' } });
    const restriction = await post('/treasury/restrictions', { accountId: from.id, amount: 200, kind: 'LIEN', reason: 'Fixture hold' }, 'officer', 201);
    const position = () => get('/treasury/liquidity/position');
    expect((await position()).accounts).toEqual(expect.arrayContaining([expect.objectContaining({ id: from.id, available: 300 })]));
    const transferInput = { fromAccountId: from.id, toAccountId: to.id, valueDate: today, purpose: 'FUNDING' };
    await post('/treasury/transfers', { ...transferInput, amount: 350 }, 'officer', 400);
    const transfer = await post('/treasury/transfers', { ...transferInput, amount: 250 }, 'officer', 201);
    expect(transfer).toMatchObject({ status: 'PENDING_APPROVAL', kind: 'INTERNAL' });
    expect((await position()).accounts).toEqual(expect.arrayContaining([expect.objectContaining({ id: from.id, available: 50, committed: 250 })]));
    const path = `/treasury/transfers/${transfer.id}`;
    await post(`${path}/release/approve`, {}, 'manager');
    await post(`${path}/release/approve`, {}, 'cfo');
    expect((await api('get', `${path}/instruction.pdf`, 'officer')).headers['content-type']).toContain('application/pdf');
    expect((await post(`${path}/complete`, { reference: 'TRANSFER-FIXTURE' })).status).toBe('COMPLETED');
    await post(`/treasury/restrictions/${restriction.id}/release`, { note: 'Fixture settled' });
    expect((await position()).accounts).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: from.id, balance: 250, available: 250, restricted: 0 }),
      expect.objectContaining({ id: to.id, balance: 250 }),
    ]));
    const movements = await prisma.finCashTransaction.findMany({ where: { companyId, accountId: { in: [from.id, to.id] } } });
    expect(movements.map((row) => [row.direction, Number(row.amount)]).sort()).toEqual([['IN', 250], ['OUT', 250]]);
  }, 30_000);

  it('takes a new fleet payment from draft through approval, Treasury release, proof and paid', async () => {
    const account = await prisma.finAccount.create({ data: { companyId, name: 'New request fixture bank', openingBalance: 1000 } });
    const draft = await newRequest({
      submit: false, fleetAssets: [{ id: fleetTruck.id, type: 'TRUCK' }],
      lines: [bankLine('Fixture fleet payee', '001710', ['PERMIT', 'HANDLING'])],
    });
    expect(draft).toMatchObject({ status: 'DRAFT', amount: 85 });
    expect(await queueFor(draft.id)).toEqual([]);
    const sent = await post(`${requestsPath}/${draft.id}/submit`, {}, 'applicant');
    expect(sent).toMatchObject({ status: 'SUBMITTED', amount: 85 });
    expect((await get('/approvals/inbox', 'finance')).mine).toEqual(expect.arrayContaining([expect.objectContaining({ id: draft.id })]));
    await post(`${approvalsPath(draft.id)}/approve`, {}, 'applicant', 403);
    await post(`${approvalsPath(draft.id)}/approve`, {}, 'cfo', 403);
    await post(schedulePath(draft.id), { payOn: today }, 'finance', 409);
    await approveAndSchedule(draft.id);
    const line = sent.lines[0];
    expect(await queueFor(draft.id)).toEqual([expect.objectContaining({
      sourceId: line.id, beneficiary: 'Fixture fleet payee', bankName: 'Fixture bank', accountNumber: '001710', outstanding: 85,
    })]);
    await prepareRequestLines(account.id, [{ sourceId: line.id, amount: 80 }], 'BANK_TRANSFER', 400);
    const payment = await prepareRequestLines(account.id, [{ sourceId: line.id }]);
    await prepareRequestLines(account.id, [{ sourceId: line.id }], 'BANK_TRANSFER', 409);
    const path = await release(payment);
    expect((await api('get', `${path}/bank-file.csv`, 'officer')).text).toContain('001710');
    await post(`${path}/confirm`, { paidAt: today }, 'officer', 400);
    expect(await post(`${path}/confirm`, { paidAt: today, reference: 'NEW-REQUEST-TEST', receiptKey: `${fixture}-proof`, receiptName: 'Test proof.pdf' }))
      .toMatchObject({ status: 'COMPLETED', results: [{ ok: true }] });
    await post(`${path}/confirm`, { reference: 'DUPLICATE-TEST' }, 'officer', 409);
    expect(await requestDetail(draft.id)).toMatchObject({
      status: 'PAID', paidAmount: 85, outstandingAmount: 0,
      lines: [{ status: 'PAID', paidAmount: 85, paymentReference: 'NEW-REQUEST-TEST', documents: [expect.objectContaining({ docType: 'PROOF_OF_PAYMENT' })] }],
    });
    expect(await queueFor(draft.id)).toEqual([]);
    expect(await prisma.finCashTransaction.count({ where: { companyId, accountId: account.id, direction: 'OUT' } })).toBe(1);
    const journal = await get('/finance/journal', 'finance', { query: { from: today, to: today } });
    expect(journal.totals.debit).toBe(journal.totals.credit);
    const execution = await prisma.paymentExecution.findFirstOrThrow({ where: { requestId: draft.id } });
    await post(`/finance/payment-requests/executions/${execution.id}/reverse`, { reason: 'Fixture bank payment reversed' }, 'finance');
    expect(await requestDetail(draft.id)).toMatchObject({ status: 'READY_FOR_PAYMENT', paidAmount: 0, outstandingAmount: 85 });
    expect(await queueFor(draft.id)).toEqual([expect.objectContaining({ sourceId: line.id, outstanding: 85 })]);
  }, 30_000);

  it('rejects a submitted request with a reason and keeps it out of payment and cash', async () => {
    const counts = () => prisma.finCashTransaction.count({ where: { companyId } });
    const before = await counts();
    const created = await newRequest({ description: 'Fixture rejection case' });
    await post(`${approvalsPath(created.id)}/reject`, {}, 'finance', 400);
    expect((await post(`${approvalsPath(created.id)}/reject`, { reason: 'Fixture approval denied' }, 'finance')).status).toBe('REJECTED');
    expect(await requestDetail(created.id)).toMatchObject({ status: 'REJECTED', paidAmount: 0, me: { canResubmit: false } });
    await post(schedulePath(created.id), { payOn: today }, 'finance', 409);
    await post(`/payment-requests/${created.id}/resubmit`, {}, 'applicant', 409);
    expect(await queueFor(created.id)).toEqual([]);
    expect(await prisma.paymentExecution.count({ where: { requestId: created.id } })).toBe(0);
    expect(await counts()).toBe(before);
    expect(await prisma.notification.findFirst({ where: { userId: userId('applicant'), title: { contains: `rejected: ${created.number}` } } })).toBeTruthy();
  }, 30_000);

  it('returns and corrects a bulk request, pays one line, retries a failed line and reaches paid', async () => {
    const account = await prisma.finAccount.create({ data: { companyId, name: 'Bulk request fixture bank', openingBalance: 1000 } });
    const input = {
      requestType: 'BULK_PAYMENT', description: 'Fixture bulk request',
      lines: [bankLine('Fixture bulk first payee', '001721'), bankLine('Fixture bulk second payee', '001722', ['HANDLING', 'PERMIT'])],
      fleetAssets: [{ id: fleetTruck.id, type: 'TRUCK' }],
    };
    await newRequest(input, 400);
    const created = await newRequest({ ...input, documents: [{ docType: 'PAYMENT_SCHEDULE', fileName: 'Fixture schedule.csv', fileKey: `${fixture}-schedule` }] });
    expect((await post(`${approvalsPath(created.id)}/return`, { reason: 'Clarify the trip purpose' }, 'finance')).status).toBe('RETURNED');
    expect(await queueFor(created.id)).toEqual([]);
    const amended = await post(`${requestsPath}/${created.id}/amend`, { description: 'Fixture bulk request for fleet permit' }, 'applicant');
    expect(amended).toMatchObject({ status: 'RETURNED', amount: 95, description: 'Fixture bulk request for fleet permit' });
    await post(`/payment-requests/${created.id}/resubmit`, {}, 'applicant');
    await approveAndSchedule(created.id);
    const [first, second] = created.lines;
    const lines = created.lines.map(({ id }) => ({ sourceId: id }));
    const rejected = await prepareRequestLines(account.id, lines);
    const rejectedPath = `/treasury/payments/${rejected.id}`;
    await post(`${rejectedPath}/submit`, {});
    await post(`${rejectedPath}/release/reject`, { reason: 'Fixture release refused' }, 'manager');
    expect((await queueFor(created.id)).map((row) => row.sourceId).sort()).toEqual([first.id, second.id].sort());
    const payment = await prepareRequestLines(account.id, lines);
    const path = await release(payment);
    const firstItem = payment.lines.find((line) => line.sourceId === first.id);
    const secondItem = payment.lines.find((line) => line.sourceId === second.id);
    expect(await post(`${path}/confirm`, { itemIds: [firstItem.id], reference: 'BULK-FIRST-TEST' })).toMatchObject({ results: [{ ok: true }] });
    expect(await requestDetail(created.id)).toMatchObject({ status: 'PARTIALLY_PAID', paidAmount: 10, outstandingAmount: 85 });
    await post(`${path}/lines/${secondItem.id}/fail`, { reason: 'Fixture bank rejected the destination' });
    expect(await queueFor(created.id)).toEqual([expect.objectContaining({ sourceId: second.id, outstanding: 85 })]);
    const retry = await prepareRequestLines(account.id, [{ sourceId: second.id }]);
    const retryPath = await release(retry);
    expect(await post(`${retryPath}/confirm`, { reference: 'BULK-RETRY-TEST' })).toMatchObject({ status: 'COMPLETED', results: [{ ok: true }] });
    expect(await requestDetail(created.id)).toMatchObject({ status: 'PAID', paidAmount: 95, outstandingAmount: 0, lines: [{ status: 'PAID' }, { status: 'PAID' }] });
    expect(await prisma.finCashTransaction.count({ where: { companyId, accountId: account.id, direction: 'OUT' } })).toBe(2);
    expect(await queueFor(created.id)).toEqual([]);
  }, 30_000);

  it.each([
    { type: 'SUPPLIER_PAYMENT', method: 'BANK_TRANSFER', docType: 'INVOICE', line: bankLine('Fixture supplier', '001731') },
    { type: 'REIMBURSEMENT', method: 'MOBILE_MONEY', docType: 'RECEIPT', line: { beneficiaryName: 'Fixture employee', mobileNetwork: 'Fixture network', mobileNumber: '0712345691' } },
    { type: 'ADVANCE', method: 'CASH', line: { beneficiaryName: 'Fixture advance recipient' }, destination: { cashRecipientName: 'Fixture advance recipient' } },
    { type: 'PAYMENT', method: 'CHEQUE', line: { beneficiaryName: 'Fixture cheque recipient', chequePayee: 'Fixture cheque recipient' } },
    { type: 'PAYMENT', method: 'CORPORATE_CARD', treasuryMethod: 'OTHER', line: { beneficiaryName: 'Fixture card merchant', cardReference: 'Test card 0101' } },
    { type: 'PAYMENT', method: 'INTERNATIONAL_TRANSFER', treasuryMethod: 'BANK_TRANSFER', line: { ...bankLine('Fixture offshore supplier', '001732'), swiftCode: 'TESTTZTZ', country: 'Kenya' } },
  ])('pays $type by $method from a new application', async ({ type, method, treasuryMethod = method, docType, line, destination }) => {
    const account = await prisma.finAccount.create({ data: { companyId, name: `Fixture ${type} ${method} funding`, openingBalance: 100 } });
    const input = {
      requestType: type, description: `Fixture ${type} by ${method}`, paymentMethod: method,
      lines: [{ chargeCodes: ['HANDLING'], ...line, paymentMethod: method }],
    };
    if (docType) await newRequest(input, 400);
    const created = await newRequest({
      ...input, documents: docType ? [{ docType, fileName: 'Fixture evidence.pdf', fileKey: `${fixture}-${type}` }] : [],
    });
    await approveAndSchedule(created.id);
    expect(await queueFor(created.id)).toEqual([expect.objectContaining({ paymentMethod: treasuryMethod, lineMethod: method, outstanding: 10 })]);
    if (method === 'CASH') await prepareRequestLines(account.id, [{ sourceId: created.lines[0].id }], 'CASH', 400);
    const payment = await prepareRequestLines(account.id, [{ sourceId: created.lines[0].id, ...destination }], treasuryMethod);
    const path = await release(payment);
    expect(await post(`${path}/confirm`, { reference: `FIXTURE-${method}` })).toMatchObject({ status: 'COMPLETED', results: [{ ok: true }] });
    expect(await requestDetail(created.id)).toMatchObject({ status: 'PAID', amount: 10, paidAmount: 10, outstandingAmount: 0 });
    expect(await queueFor(created.id)).toEqual([]);
  }, 30_000);

  it.each([['ACCOUNT_FUNDING', 1], ['BULK_FUNDING', 2]])('pays %s into %i own account(s)', async (requestType, count) => {
    const from = await prisma.finAccount.create({ data: { companyId, name: `Fixture ${requestType} source`, openingBalance: 100 } });
    const targets = await Promise.all(Array.from({ length: count }, (_, index) => prisma.finAccount.create({
      data: { companyId, name: `Fixture ${requestType} target ${index + 1}` },
    })));
    const created = await newRequest({
      requestType, description: `Fixture ${requestType}`,
      lines: targets.map((target) => ({ fundAccountId: target.id, chargeCodes: ['HANDLING'] })),
    });
    await approveAndSchedule(created.id);
    expect(await queueFor(created.id)).toEqual(expect.arrayContaining(targets.map((target) => expect.objectContaining({ toAccountId: target.id, outstanding: 10 }))));
    const payment = await prepareRequestLines(from.id, created.lines.map((line) => ({ sourceId: line.id })), 'INTERNAL_TRANSFER');
    const path = await release(payment);
    expect(await post(`${path}/confirm`, { reference: `FIXTURE-${requestType}` }))
      .toMatchObject({ status: 'COMPLETED', results: targets.map(() => ({ ok: true })) });
    expect(await requestDetail(created.id)).toMatchObject({ status: 'PAID', paidAmount: 10 * count, outstandingAmount: 0 });
    const movements = await prisma.finCashTransaction.findMany({ where: { companyId, accountId: { in: [from.id, ...targets.map((target) => target.id)] } } });
    expect(movements).toHaveLength(2 * count);
    expect(movements.every((movement) => movement.sourceType === 'TRANSFER' && Number(movement.amount) === 10)).toBe(true);
  }, 30_000);

  it('withdraws an unpaid request and removes it from approvals and Treasury', async () => {
    const created = await newRequest({ description: 'Fixture withdrawn request' });
    await post(`/payment-requests/${created.id}/cancel`, {}, 'applicant', 400);
    expect((await post(`/payment-requests/${created.id}/cancel`, { reason: 'Fixture request is no longer necessary' }, 'applicant')).status).toBe('CANCELLED');
    expect(await requestDetail(created.id)).toMatchObject({ status: 'CANCELLED', paidAmount: 0, outstandingAmount: 0 });
    expect((await get('/approvals/inbox', 'finance')).mine).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: created.id })]));
    expect(await queueFor(created.id)).toEqual([]);
  }, 30_000);

  it('blocks editing a beneficiary line while its Treasury payment is awaiting release', async () => {
    const account = await prisma.finAccount.create({ data: { companyId, name: 'Pending release fixture bank', openingBalance: 100 } });
    const created = await newRequest({ description: 'Fixture amendment during release' });
    await approveAndSchedule(created.id);
    const [line] = created.lines;
    const payment = await prepareRequestLines(account.id, [{ sourceId: line.id }]);
    expect((await post(`/treasury/payments/${payment.id}/submit`, {})).status).toBe('PENDING_APPROVAL');
    const detailPath = `${requestsPath}/${created.id}`;
    const amendment = {
      reason: 'Fixture bank details changed',
      lines: [{ id: line.id, ...bankLine(line.beneficiaryName, '001799') }],
    };
    expect(await get(detailPath, 'finance')).toMatchObject({ me: { linesLocked: true, linesLockedBy: payment.number } });
    await post(`${detailPath}/amend`, amendment, 'finance', 409);
    expect(await requestDetail(created.id)).toMatchObject({ status: 'READY_FOR_PAYMENT', lines: [{ accountNumber: line.accountNumber }] });
    await post(`/treasury/payments/${payment.id}/cancel`, { reason: 'Fixture destination needs correction' });
    expect(await get(detailPath, 'finance')).toMatchObject({ me: { linesLocked: false } });
    expect(await post(`${detailPath}/amend`, amendment, 'finance')).toMatchObject({
      status: 'SUBMITTED', lines: [{ accountNumber: '001799' }],
    });
  }, 30_000);
});
