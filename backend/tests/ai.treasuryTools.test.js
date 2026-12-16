import { beforeEach, describe, expect, it, vi } from 'vitest';

// The assistant's Treasury reports: guards, what they hide, and the quick answers.
vi.mock('../src/config/prisma.js', () => ({ default: {}, prisma: {} }));
const access = vi.hoisted(() => ({ modules: new Set(['treasury']) }));
const deny = () => Object.assign(new Error('denied'), { statusCode: 403 });
vi.mock('../src/middleware/moduleSubscription.js', () => ({ requireSubscribedModule: (m) => (_req, _res, next) => (access.modules.has(m) ? next() : next(deny())) }));

const QUEUE = [
  { sourceType: 'SUPPLIER_BILL', sourceId: 'b1', number: 'BILL-7', beneficiary: 'Puma Energy', company: 'Haulage Co', department: 'PROCUREMENT', outstanding: 12500000, currency: 'TZS', dueDate: '2026-12-01', overdue: true, priority: 'URGENT', status: 'AWAITING_TREASURY', instruction: null, bankName: 'NBC', accountNumber: '0011' },
  { sourceType: 'SALARY_ADVANCE', sourceId: 'a1', number: 'ADV-3', beneficiary: 'Asha Juma', company: 'Haulage Co', department: 'HR', outstanding: 490000, currency: 'TZS', dueDate: '2026-12-10', overdue: true, priority: 'NORMAL', status: 'AWAITING_TREASURY', instruction: null, accountNumber: '2011' },
  { sourceType: 'PAYMENT_REQUEST', sourceId: 'p1', number: 'PR-9', beneficiary: 'LATRA', company: 'Haulage Co', department: 'COMPLIANCE', outstanding: 3600000, currency: 'TZS', dueDate: null, overdue: false, priority: 'NORMAL', status: 'SCHEDULED', instruction: { id: 'tp1', number: 'TP-2026-00021' } },
];
vi.mock('../src/services/treasury/treasury.service.js', () => ({
  queue: vi.fn(async () => ({ rows: QUEUE })),
  list: vi.fn(async () => [{ number: 'TP-2026-00021', company: 'Haulage Co', status: 'PENDING_APPROVAL', total: 3600000, currency: 'TZS', payOn: '2026-12-18', priority: 'NORMAL', count: 1, release: { done: 1, total: 2 } }]),
  dashboard: vi.fn(async () => ({ enabled: true, companies: [{ id: 'co1', name: 'Haulage Co' }], cash: { TZS: 10000000 }, available: { TZS: 6000000 }, committed: { TZS: 3600000 }, overview: { byCurrency: { TZS: { inflows: 900, outflows: 400, net: 500, trend: [] } }, pending: {} } })),
  treasuryCompanies: vi.fn(async () => [{ id: 'co1', name: 'Haulage Co' }]),
}));
vi.mock('../src/services/treasury/liquidity.service.js', () => ({
  position: vi.fn(async () => ({ totals: { TZS: { available: 6000000 } }, accounts: [{ id: 'a', name: 'CRDB Main', bankName: 'CRDB', accountNumber: '0150-4789-6201', company: 'Haulage Co', kind: 'BANK', currency: 'TZS', balance: 10000000, minimum: 1000000, restricted: 0, committed: 3000000, available: 6000000, holds: [] }], restrictions: [] })),
  alerts: vi.fn(async () => [{ severity: 'CRITICAL', title: 'Repayment overdue: Truck loan', message: '1 instalment past due.', company: 'Haulage Co', link: '/x', id: 'a1' }]),
  forecast: vi.fn(async () => null),
}));
vi.mock('../src/services/treasury/financing.service.js', () => ({ listFacilities: vi.fn(async () => []), listGuarantees: vi.fn(async () => []) }));
vi.mock('../src/services/treasury/transfers.service.js', () => ({ list: vi.fn(async () => []), intercompanyBalances: vi.fn(async () => []) }));
vi.mock('../src/services/treasury/reports.service.js', () => ({ report: vi.fn(async () => ({})) }));

const { TREASURY_TOOLS, payeeFor } = await import('../src/services/ai/treasuryTools.js');
const A = await import('../src/services/ai/assistant.service.js');
const Q = await import('../src/services/ai/quickAnswers.js');
const reqOf = (role, actualRole = role) => ({ user: { id: 'u1', role, actualRole, companyId: 'co1' }, actingCompanyId: null });

beforeEach(() => { access.modules = new Set(['treasury']); });

describe('who gets the Treasury reports', () => {
  it('Treasury roles and Finance management, only where the module is on', async () => {
    expect(await A.allowedTools(reqOf('TREASURY', 'TREASURY_MANAGER'), 'treasury')).toEqual(Object.keys(TREASURY_TOOLS));
    expect(await A.allowedTools(reqOf('GCFO'), 'treasury')).toHaveLength(8);
    expect(await A.allowedTools(reqOf('DRIVER'), 'treasury')).toEqual([]);
    expect(await A.allowedTools(reqOf('FINANCE_OFFICER'), 'treasury')).toEqual([]);
    access.modules = new Set();
    expect(await A.allowedTools(reqOf('TREASURY'), 'treasury')).toEqual([]);
    expect(A.moduleScope('treasury')).toBe('treasury');
  });
});

describe('what the reports keep back', () => {
  it('names suppliers but never staff paid through Treasury, and gives no account numbers', async () => {
    const q = await TREASURY_TOOLS.treasury_queue.run(reqOf('TREASURY'));
    const payees = Object.fromEntries(q.data.largest.map((r) => [r.number, r.payee]));
    expect(payees).toEqual({ 'BILL-7': 'Puma Energy', 'PR-9': 'LATRA', 'ADV-3': 'A staff member' });
    expect(q.data).toMatchObject({ count: 3, waitingCount: 2, inPaymentCount: 1, overdueCount: 2, urgentCount: 1 });
    expect(JSON.stringify(q)).not.toMatch(/Asha|2011|0011/);
    const l = await TREASURY_TOOLS.treasury_liquidity.run(reqOf('TREASURY'));
    expect(l.data.accounts[0]).toMatchObject({ name: 'CRDB Main', bank: 'CRDB', available: 6000000 });
    expect(JSON.stringify(l)).not.toMatch(/0150-4789-6201/);
    expect(payeeFor('PAYROLL_NET_PAY', 'Employees (40)')).toBe('Employees (salaries)');
  });
});

describe('quick answers', () => {
  it('answers what is waiting and what is overdue straight from the queue', async () => {
    const qs = await Q.quickQuestionsFor(reqOf('TREASURY'), 'treasury');
    expect(qs.map((x) => x.id)).toEqual(['tr-cash', 'tr-queue', 'tr-release', 'tr-alerts', 'tr-loans']);
    const out = await Q.quickAnswer(reqOf('TREASURY'), 'tr-queue', { module: 'treasury' });
    expect(out.answer).toMatch(/^2 payments waiting for Treasury, 1 already in a prepared payment; 2 overdue, 1 urgent\./);
    expect(out.answer).toMatch(/BILL-7 \(Supplier bill, Puma Energy\): TZS 12,500,000 due 2026-12-01/);
    expect(out.answer).not.toMatch(/Asha/);
    expect(out.sources[0]).toMatchObject({ page: 'Treasury payment queue', link: '/treasury/queue' });
    const rel = await Q.quickAnswer(reqOf('TREASURY'), 'tr-release', { module: 'treasury' });
    expect(rel.answer).toMatch(/TP-2026-00021: TZS 3,600,000, 1 line, 1 of 2 steps done, pay on 2026-12-18/);
  });
});
