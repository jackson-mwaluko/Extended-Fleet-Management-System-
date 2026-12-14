import { describe, expect, it, vi } from 'vitest';

/*
 * Prepaid insurance: spreading a premium over the cover, catch-up when a policy
 * goes live late, cancellation, and the journal entries it makes.
 */
const db = vi.hoisted(() => ({ policies: [], requests: [], settings: new Map() }));
vi.mock('../src/config/prisma.js', () => ({
  default: {
    setting: { findUnique: vi.fn(async ({ where }) => (db.settings.has(where.key) ? { key: where.key, value: db.settings.get(where.key) } : null)) },
    insurancePolicy: { findMany: vi.fn(async () => db.policies) },
    paymentRequest: { findMany: vi.fn(async ({ where }) => db.requests.filter((r) => where.id.in.includes(r.id))) },
  },
}));

const { spread, recognitionEntries, policyLayers, prepaidSummary } = await import('../src/services/insurance/prepaid.js');
const { loadInsuranceDocs, unrequestedPremium } = await import('../src/services/insurance/accounting.js');
const { buildJournal, unbalanced } = await import('../src/services/finance/journal.service.js');
const { instalmentPlan } = await import('../src/services/insurance/insurance.service.js');

const d = (s) => new Date(`${s}T00:00:00Z`);
const sum = (rows) => Math.round(rows.reduce((s, r) => s + r.amount, 0) * 100) / 100;

describe('spreading a premium', () => {
  it('gives each month its share of the days, adding up to the premium', () => {
    const rows = spread(36500, d('2027-01-01'), d('2028-01-01'));
    expect(rows).toHaveLength(12);
    expect(rows[0]).toMatchObject({ month: '2027-01', amount: 3100 });
    expect(rows[1]).toMatchObject({ month: '2027-02', amount: 2800 });
    expect(sum(rows)).toBe(36500);
    expect(rows[0].date.toISOString().slice(0, 10)).toBe('2027-01-31');
  });

  it('handles cover starting mid-month, and rounding', () => {
    const rows = spread(1000, d('2027-01-15'), d('2027-04-15'));
    expect(rows.map((r) => r.month)).toEqual(['2027-01', '2027-02', '2027-03', '2027-04']);
    expect(sum(rows)).toBe(1000);
  });

  it('catches up months already past when the policy goes live late, and stops at today', () => {
    const e = recognitionEntries({ amount: 36500, from: d('2027-01-01'), to: d('2028-01-01'), postedAt: d('2027-03-10'), until: d('2027-04-30') });
    expect(e[0]).toMatchObject({ key: 'CATCHUP', amount: 5900 });
    expect(e.map((x) => x.key)).toEqual(['CATCHUP', '2027-03', '2027-04']);
  });

  it('recognises the rest when the policy is cancelled', () => {
    const e = recognitionEntries({ amount: 36500, from: d('2027-01-01'), to: d('2028-01-01'), postedAt: d('2027-01-01'), stopAt: d('2027-03-15'), until: d('2027-12-31') });
    expect(e.map((x) => x.key)).toEqual(['2027-01', '2027-02', 'CANCEL']);
    expect(sum(e)).toBe(36500);
  });

  it('splits instalments equally, the last taking the rounding', () => {
    const plan = instalmentPlan({ premium: 1000, count: 3, firstDue: d('2027-01-10'), everyMonths: 3 });
    expect(plan.map((p) => p.amount)).toEqual([333.33, 333.33, 333.34]);
    expect(plan.map((p) => p.dueDate.toISOString().slice(0, 10))).toEqual(['2027-01-10', '2027-04-10', '2027-07-10']);
  });
});

const policy = (over = {}) => ({
  id: 'pol1', companyId: 'cA', reference: 'INS-2027-00001', policyNumber: 'MC-77', status: 'ACTIVE', currency: 'TZS',
  premium: 36500, startDate: d('2027-01-01'), endDate: d('2028-01-01'), activatedAt: d('2027-01-01'), cancelledAt: null,
  provider: { name: 'Jubilee' }, endorsements: [], instalments: [{ id: 'i1', amount: 18250, paymentRequestId: 'pr1' }, { id: 'i2', amount: 18250, paymentRequestId: null }],
  ...over,
});

describe('insurance in the books', () => {
  it('books the premium as prepaid and spreads it monthly, balanced', async () => {
    db.policies = [policy()];
    const docs = await loadInsuranceDocs({ companyId: 'cA' }, { gte: d('2027-01-01'), lte: d('2027-03-31') }, d('2027-06-01'));
    const lines = buildJournal(docs);
    expect(unbalanced(lines)).toEqual([]);
    const of = (doc) => lines.filter((l) => l.doc === doc).map((l) => [l.key, l.debit, l.credit]);
    expect(of('INSPOLICY:pol1')).toEqual([['PREPAID_INSURANCE', 36500, 0], ['INSURANCE_PAYABLE', 0, 36500]]);
    expect(of('INSRECOG:pol1:2027-02')).toEqual([['INSURANCE_EXPENSE', 2800, 0], ['PREPAID_INSURANCE', 0, 2800]]);
    expect(lines.filter((l) => l.doc.startsWith('INSRECOG')).map((l) => l.doc).filter((x, i, a) => a.indexOf(x) === i)).toHaveLength(3);
  });

  it('a premium cut by endorsement reverses its share; cancellation expenses the rest and drops unrequested instalments', async () => {
    db.policies = [policy({
      status: 'CANCELLED', cancelledAt: d('2027-03-15'),
      endorsements: [{ id: 'e1', premiumChange: -3650, effectiveDate: d('2027-02-01'), recordedAt: d('2027-02-01') }],
    })];
    db.requests = [{ id: 'pr1', status: 'PAID' }];
    const docs = await loadInsuranceDocs({ companyId: 'cA' }, {}, d('2027-12-31'));
    const lines = buildJournal(docs);
    expect(unbalanced(lines)).toEqual([]);
    expect(lines.filter((l) => l.doc === 'INSENDORSE:e1').map((l) => [l.key, l.debit, l.credit])).toEqual([['PREPAID_INSURANCE', 0, 3650], ['INSURANCE_PAYABLE', 3650, 0]]);
    // Everything prepaid is expensed by the cancellation.
    const prepaid = lines.filter((l) => l.key === 'PREPAID_INSURANCE').reduce((s, l) => s + l.debit - l.credit, 0);
    expect(Math.round(prepaid * 100) / 100).toBe(0);
    expect(lines.filter((l) => l.doc === 'INSCANCEL:pol1').map((l) => [l.key, l.debit, l.credit])).toEqual([['INSURANCE_PAYABLE', 18250, 0], ['INSURANCE_EXPENSE', 0, 18250]]);
  });

  it('counts as unrequested an instalment with no request or a dead one', () => {
    expect(unrequestedPremium([{ amount: 10, paymentRequestId: null }, { amount: 5, paymentRequestId: 'a' }, { amount: 7, paymentRequestId: 'b' }], new Map([['a', 'REJECTED'], ['b', 'APPROVED']]))).toBe(15);
  });

  it('summarises prepaid for the policy page', () => {
    const s = prepaidSummary(policy(), new Date('2027-02-28T13:00:00Z'));
    expect(s).toMatchObject({ total: 36500, recognised: 5900, remaining: 30600 });
    expect(s.months).toHaveLength(12);
    expect(policyLayers({ ...policy(), activatedAt: null })).toEqual([]);
  });
});
