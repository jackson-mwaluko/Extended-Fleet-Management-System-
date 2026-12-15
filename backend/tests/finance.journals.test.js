import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ journals: new Map(), cash: [], accounts: new Map() }));

vi.mock('../src/config/prisma.js', () => {
  const journal = {
    findFirst: vi.fn(async () => null),
    findUnique: vi.fn(async ({ where }) => db.journals.get(where.id) || null),
    create: vi.fn(async ({ data }) => { const row = { id: `j${db.journals.size + 1}`, createdAt: new Date(), ...data }; db.journals.set(row.id, row); return row; }),
    update: vi.fn(async ({ where, data }) => { const row = { ...db.journals.get(where.id), ...data }; db.journals.set(where.id, row); return row; }),
    updateMany: vi.fn(async ({ where, data }) => {
      const row = db.journals.get(where.id);
      if (!row || row.status !== where.status) return { count: 0 };
      db.journals.set(where.id, { ...row, ...data });
      return { count: 1 };
    }),
  };
  const client = {
    $queryRaw: vi.fn(),
    finPeriod: { findUnique: vi.fn(async () => null) },
    finJournalEntry: journal,
    finGlAccount: {
      findMany: vi.fn(async ({ where }) => [...db.accounts.values()].filter((account) => (
        account.companyId === where.companyId && (where.isActive === undefined || account.isActive === where.isActive)
      ))),
      create: vi.fn(async ({ data }) => {
        if ([...db.accounts.values()].some((account) => account.companyId === data.companyId && account.code === data.code)) throw Object.assign(new Error('Duplicate'), { code: 'P2002' });
        const account = { id: `a${db.accounts.size + 1}`, isActive: true, ...data };
        db.accounts.set(account.id, account);
        return account;
      }),
      update: vi.fn(async ({ where, data }) => {
        const account = db.accounts.get(where.id);
        if (account?.companyId !== where.companyId) throw Object.assign(new Error('Missing'), { code: 'P2025' });
        Object.assign(account, data);
        return account;
      }),
    },
    finAccount: {
      findMany: vi.fn(async () => [{ id: 'bank1', name: 'CRDB', currency: 'TZS', kind: 'BANK' }]),
      findUnique: vi.fn(async () => ({ id: 'bank1', companyId: 'c1', isActive: true, currency: 'TZS', name: 'CRDB' })),
    },
    finCashTransaction: { create: vi.fn(async ({ data }) => { db.cash.push(data); return data; }) },
  };
  client.$transaction = vi.fn(async (fn) => fn(client));
  return { default: client };
});
vi.mock('../src/services/finance/guards.js', async (orig) => ({
  ...(await orig()),
  writeCompany: vi.fn(async (req) => req.user.companyId),
  loadOwned: vi.fn(async (_req, _d, id) => db.journals.get(id)),
  assertPeriodOpen: vi.fn(async () => {}),
  assertApprovalAuthority: vi.fn(async () => {}),
  audit: vi.fn(async () => {}),
}));
vi.mock('../src/services/finance/ledger.service.js', async (orig) => ({ ...(await orig()), getFinanceSettings: vi.fn(async () => ({ reportingCurrency: 'TZS' })) }));

const jv = await import('../src/controllers/finance/journalsController.js');
const chart = await import('../src/controllers/finance/glAccountsController.js');
const { buildJournal, unbalanced } = await import('../src/services/finance/journal.service.js');
const { classify, convertLines, balanceSheet } = await import('../src/services/finance/statements.service.js');

const run = (handler, req) => new Promise((resolve) => {
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(body) { resolve({ status: this.statusCode, body }); } };
  handler({ params: {}, query: {}, body: {}, ip: '::1', ...req }, res, (err) => resolve({ error: err }));
});
const officer = { id: 'off', role: 'FINANCE_OFFICER', companyId: 'c1' };
const manager = { id: 'mgr', role: 'FINANCE_MANAGER', companyId: 'c1' };

beforeEach(() => { db.journals.clear(); db.accounts.clear(); db.cash.length = 0; });

describe('manual journals', () => {
  it('uses company accounts in journals and keeps historical balances after deactivation', async () => {
    const body = { code: ' fx-100 ', name: 'Equipment deposit', type: 'ASSET' };
    const created = await run(chart.createAccount, { user: manager, body });
    expect(created.status).toBe(201);
    const { id, key } = created.body.data;
    expect(created.body.data).toMatchObject({ code: 'FX-100', isActive: true });
    const duplicate = await run(chart.createAccount, { user: manager, body });
    expect(duplicate.error.statusCode).toBe(409);
    const foreignEdit = await run(chart.updateAccount, { user: { ...manager, companyId: 'c2' }, params: { id }, body: { name: 'Changed', isActive: false } });
    expect(foreignEdit.error.statusCode).toBe(404);

    const journal = { memo: 'Supplier deposit', lines: [{ key, debit: 100 }, { key: 'CASH:bank1', credit: 100 }] };
    const made = await run(jv.createJournal, { user: officer, body: journal });
    expect(made.status).toBe(201);
    const posted = await run(jv.postJournal, { user: manager, params: { id: made.body.data.id } });
    expect(posted.body.data.status).toBe('POSTED');

    const edited = await run(chart.updateAccount, { user: manager, params: { id }, body: { ...body, type: 'EXPENSE', isActive: false } });
    expect(edited.body.data).toMatchObject({ type: 'ASSET', isActive: false });
    const inactive = await run(jv.createJournal, { user: officer, body: journal });
    expect(inactive.error.message).toMatch(/choose an account/);
    const entries = buildJournal({ manualJournals: [posted.body.data] });
    const { lines } = convertLines(entries, (amount) => amount);
    const report = balanceSheet(lines, new Map([[key, db.accounts.get(id)]]), { to: new Date() });
    expect(report.assets.groups).toContainEqual(expect.objectContaining({ group: 'Other assets', total: 100 }));
    expect(report.balanced).toBe(true);
  });
  it('refuses unbalanced or one-sided lines', async () => {
    const bad = await run(jv.createJournal, { user: officer, body: { memo: 'x', lines: [{ key: 'DEPRECIATION', debit: 100 }, { key: 'ACCUM_DEPRECIATION', credit: 90 }] } });
    expect(bad.error.message).toMatch(/must be equal/);
    const both = await run(jv.createJournal, { user: officer, body: { memo: 'x', lines: [{ key: 'DEPRECIATION', debit: 100, credit: 100 }, { key: 'ACCUM_DEPRECIATION', credit: 100 }] } });
    expect(both.error.message).toMatch(/not both/);
    const unknown = await run(jv.createJournal, { user: officer, body: { memo: 'x', lines: [{ key: 'NOPE', debit: 1 }, { key: 'AR', credit: 1 }] } });
    expect(unknown.error.message).toMatch(/choose an account/);
  });

  it('is prepared by one person, posted by another, and only then moves the bank', async () => {
    const made = await run(jv.createJournal, { user: officer, body: { memo: 'Bank loan received', entryDate: '2026-12-01', lines: [{ key: 'CASH:bank1', debit: 5000000 }, { key: 'LOANS_PAYABLE', credit: 5000000 }] } });
    expect(made.status).toBe(201);
    expect(made.body.data).toMatchObject({ status: 'SUBMITTED', total: 5000000, number: expect.stringMatching(/^JV-2026-/) });
    expect(db.cash).toEqual([]);

    const self = await run(jv.postJournal, { user: { ...manager, id: 'off' }, params: { id: made.body.data.id } });
    expect(self.error.statusCode).toBe(403);

    const posted = await run(jv.postJournal, { user: manager, params: { id: made.body.data.id } });
    expect(posted.body.data).toMatchObject({ status: 'POSTED', approvedById: 'mgr' });
    expect(db.cash).toEqual([expect.objectContaining({ accountId: 'bank1', direction: 'IN', amount: 5000000, sourceType: 'JOURNAL' })]);

    const rev = await run(jv.reverseJournal, { user: manager, params: { id: made.body.data.id }, body: { reason: 'Entered twice' } });
    expect(rev.body.success).toBe(true);
    expect(db.cash.at(-1)).toMatchObject({ direction: 'OUT', sourceType: 'REVERSAL' });
  });

  it('posts balanced ledger lines, mirrors a reversal, and places new accounts in the statements', () => {
    const j = { id: 'j1', number: 'JV-2026-0001', memo: 'Depreciation Dec', currency: 'TZS', entryDate: new Date('2026-12-31'), status: 'REVERSED', reversedAt: new Date('2027-01-05'), lines: [{ key: 'DEPRECIATION', debit: 800, credit: 0 }, { key: 'ACCUM_DEPRECIATION', debit: 0, credit: 800 }] };
    const lines = buildJournal({ manualJournals: [j] });
    expect(lines.map((l) => [l.doc, l.key, l.debit, l.credit])).toEqual([
      ['MANUAL:j1', 'DEPRECIATION', 800, 0], ['MANUAL:j1', 'ACCUM_DEPRECIATION', 0, 800],
      ['MANUAL_REVERSAL:j1', 'DEPRECIATION', 0, 800], ['MANUAL_REVERSAL:j1', 'ACCUM_DEPRECIATION', 800, 0],
    ]);
    expect(unbalanced(lines)).toEqual([]);
    expect(classify('FIXED_ASSETS')).toMatchObject({ type: 'ASSET', group: 'Fixed assets' });
    expect(classify('LOANS_PAYABLE')).toMatchObject({ type: 'LIABILITY', group: 'Borrowings' });
    expect(classify('SHARE_CAPITAL')).toMatchObject({ type: 'EQUITY' });
    expect(classify('DEPRECIATION')).toMatchObject({ type: 'EXPENSE', overhead: true });
  });
});
