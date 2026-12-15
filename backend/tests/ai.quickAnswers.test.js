import { describe, it, expect, vi, beforeEach } from 'vitest';

const tools = vi.hoisted(() => ({
  profit_and_loss: { page: 'Financial statements · Profit and loss', link: '/finance/statements', run: vi.fn() },
  receivables: { page: 'Receivables', link: '/finance/receivables', run: vi.fn() },
  compliance_overview: { page: 'Compliance dashboard', link: '/compliance', run: vi.fn() },
  stock_items: { page: 'Stores · Stock', link: '/stores/stock', run: vi.fn() },
  saved_routes: { page: 'Fleet · Routes', link: '/fleet/routes', run: vi.fn() },
  fuel_stop_advice: { page: 'Fuel · Route fuel advice', link: '/fuel?tab=routes', run: vi.fn() },
  cash_forecast: { page: 'Cash forecast', link: '/finance/cash-forecast', run: vi.fn() },
}));
const allowed = vi.hoisted(() => ({ list: [] }));
vi.mock('../src/services/ai/assistant.service.js', () => ({
  TOOLS: tools,
  allowedTools: vi.fn(async () => allowed.list),
  moduleScope: (m) => (['overview', 'finance', 'fleet', 'fuel', 'stores', 'compliance', 'sheq', 'workshop', 'ict', 'hr'].includes(m || 'overview') ? (m || 'overview') : null),
}));

const { QUICK_QUESTIONS, quickAnswer, quickQuestionsFor, numberLines } = await import('../src/services/ai/quickAnswers.js');
const { TOOLS: REAL } = await vi.importActual('../src/services/ai/assistant.service.js');

const req = { user: { id: 'u1' } };
const NOW = new Date('2026-12-16T07:00:00Z');
beforeEach(() => { vi.clearAllMocks(); allowed.list = Object.keys(tools); });

describe('quick questions (answered without Claude)', () => {
  it('every quick question reads a real report and has its own id', () => {
    const ids = QUICK_QUESTIONS.map((q) => q.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const q of QUICK_QUESTIONS) expect(REAL[q.tool], q.id).toBeTruthy();
    // Every module offers some.
    for (const m of ['finance', 'fuel', 'fleet', 'stores', 'compliance', 'sheq', 'workshop', 'ict', 'hr']) expect(QUICK_QUESTIONS.some((q) => q.modules.includes(m)), m).toBe(true);
  });

  it('offers only the questions whose report the user can read', async () => {
    allowed.list = ['receivables'];
    expect(await quickQuestionsFor(req, 'finance')).toEqual([{ id: 'fin-overdue-customers', question: 'Which customers are most overdue?' }]);
  });

  it('answers the profit from the profit and loss report, for this month', async () => {
    tools.profit_and_loss.run.mockResolvedValue({ period: '2026-12-01 to 2026-12-16', data: { currency: 'TZS', totals: { revenue: 120000000, direct: 70000000, grossProfit: 50000000, overheads: 20000000, netProfit: 30000000 }, margins: { gross: 41.7, net: 25 }, previous: { totals: { netProfit: 24000000 } } }, caveats: [] });
    const out = await quickAnswer(req, 'fin-profit', { module: 'finance', now: NOW });
    expect(tools.profit_and_loss.run).toHaveBeenCalledWith(req, { from: '2026-12-01', to: '2026-12-16' });
    expect(out).toMatchObject({ quick: true, question: 'What is our profit this month?' });
    expect(out.answer).toContain('Net profit this month: TZS 30,000,000 (up 25% on the previous period).');
    expect(out.sources).toEqual([{ n: 1, tool: 'profit_and_loss', page: 'Financial statements · Profit and loss', period: '2026-12-01 to 2026-12-16', link: '/finance/statements' }]);
  });

  it('lists the most overdue customers and the low stock', async () => {
    tools.receivables.run.mockResolvedValue({ period: 'as of today', data: { currency: 'TZS', ageing: { current: 3800000, d1_30: 1200000, total: 5000000 }, totals: { overdueInvoices: 2 }, customers: [{ customer: 'A', outstanding: 1000000, overdue: 0 }, { customer: 'TEKACCESS', outstanding: 3000000, overdue: 1200000 }] } });
    const ar = (await quickAnswer(req, 'fin-overdue-customers', { module: 'finance' })).answer;
    expect(ar).toContain('Customers owe TZS 5,000,000; overdue TZS 1,200,000 (2 invoices).');
    expect(ar).toContain('- TEKACCESS: TZS 1,200,000 overdue of TZS 3,000,000');
    expect(ar).not.toContain('- A:');
    tools.stock_items.run.mockResolvedValue({ period: 'current', data: { itemCount: 1, totalItems: 40, items: [{ name: 'Brake pad', sku: 'BP-1', onHand: 2, unit: 'pcs', reorderLevel: 10 }] } });
    expect((await quickAnswer(req, 'stores-low', { module: 'stores' })).answer).toContain('- Brake pad (BP-1): 2 pcs on hand, reorder at 10');
  });

  it('finds the busiest route, then its cheapest fuel plan', async () => {
    tools.saved_routes.run.mockResolvedValue({ data: { routes: [{ name: 'DAR-MBEYA', trips: 3 }, { name: 'DAR-LUBUMBASHI', trips: 12 }] } });
    tools.fuel_stop_advice.run.mockResolvedValue({ period: 'current', data: { stops: [{ name: 'Morogoro', litres: 300, price: 3100 }, { name: 'Iringa', litres: 0, price: 3200 }], savingPerLitre: 40, warnings: [] } });
    const out = await quickAnswer(req, 'fuel-advice', { module: 'fuel' });
    expect(tools.fuel_stop_advice.run).toHaveBeenCalledWith(req, { route: 'DAR-LUBUMBASHI' });
    expect(out.answer).toContain('Busiest route: DAR-LUBUMBASHI (12 trips)');
    expect(out.answer).toContain('- Morogoro: buy 300 L at 3,100 a litre');
    expect(out.answer).not.toContain('Iringa');
  });

  it('says plainly when cash runs short', async () => {
    tools.cash_forecast.run.mockResolvedValue({ period: '13 weeks', data: { currency: 'TZS', opening: { total: 9000000 }, closing: { expected: -2000000, downside: -5000000 }, firstShortfall: { expected: { week: 7, from: '2027-01-25', closing: -300000 } }, weeks: [{ week: 7, closingExpected: -300000 }, { week: 13, closingExpected: -2000000 }] } });
    const out = (await quickAnswer(req, 'fin-cash', { module: 'finance' })).answer;
    expect(out).toContain('Yes: on the expected forecast cash goes below zero in week 7 (from 2027-01-25), at TZS -300,000.');
    expect(out).toContain('- Lowest point: TZS -2,000,000 in week 13');
  });

  it('does not answer an unknown id, another module\'s question, a report the user cannot read, or a failed report', async () => {
    expect(await quickAnswer(req, 'nope', { module: 'finance' })).toBeNull();
    expect(await quickAnswer(req, 'stores-low', { module: 'finance' })).toBeNull();
    allowed.list = ['receivables'];
    expect(await quickAnswer(req, 'fin-profit', { module: 'finance' })).toBeNull();
    allowed.list = Object.keys(tools);
    tools.compliance_overview.run.mockRejectedValue(new Error('down'));
    expect(await quickAnswer(req, 'comp-blocked', { module: 'compliance' })).toBeNull();
  });

  it('lists the numbers of a summary, as an object or a list', () => {
    expect(numberLines({ trucksBlocked: 3, expiredDocuments: 5, label: 'x' })).toEqual(['- Trucks blocked: 3', '- Expired documents: 5']);
    expect(numberLines([{ status: 'IN_STOCK', count: 4 }])).toEqual(['- In stock: 4']);
  });
});

describe('what we owe', () => {
  it('reads the amount owed from the ageing buckets, and leaves out suppliers owed nothing', async () => {
    const { QUICK_QUESTIONS: Q } = await import('../src/services/ai/quickAnswers.js');
    const payables = Q.find((q) => q.id === 'fin-payables');
    const text = payables.answer({ currency: 'TZS', ageing: { current: 100000, d1_30: 44000, total: 144000 }, totals: { overdueBills: 1, dueNext7Days: 72000 }, suppliers: [{ supplier: 'QA8 Supplier', outstanding: 72000 }, { supplier: 'QA Phase 2 Supplier', outstanding: 0 }] });
    expect(text).toContain('We owe suppliers TZS 144,000; overdue TZS 44,000 (1 bill).');
    expect(text).toContain('- Due in the next 7 days: TZS 72,000');
    expect(text).not.toContain('QA Phase 2');
  });
});
