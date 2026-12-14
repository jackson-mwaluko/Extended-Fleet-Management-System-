import { beforeEach, describe, expect, it, vi } from 'vitest';

// AI switches and daily limits set by the Super Admin, by company and module.
const db = vi.hoisted(() => ({
  setting: { findUnique: vi.fn(async () => null), upsert: vi.fn(async () => ({})) },
  activityLog: { count: vi.fn(async () => 0), findMany: vi.fn(async () => []) },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));

const S = await import('../src/services/ai/aiSettings.service.js');
const stored = (value) => db.setting.findUnique.mockResolvedValue({ key: S.AI_SETTINGS_KEY, value: JSON.stringify(value) });
const req = (companyId = 'c1') => ({ user: { id: 'u1', companyId }, actingCompanyId: null });

beforeEach(() => {
  vi.clearAllMocks();
  db.setting.findUnique.mockResolvedValue(null);
  db.activityLog.count.mockResolvedValue(0);
  S.invalidateAiSettingsCache();
  delete process.env.AI_DAILY_LIMIT;
  delete process.env.FINANCE_AI_DAILY_LIMIT;
  delete process.env.AI_MODEL;
  delete process.env.FINANCE_AI_MODEL;
});

describe('which Claude answers', () => {
  const settings = { model: 'claude-sonnet-5-5', modules: { overview: { model: 'claude-haiku-5-5' } }, companies: { c2: { modules: { finance: { model: 'claude-opus-5-5' } } } } };
  it('follows the same levels as the limit, starting from Opus 5.5', () => {
    expect(S.resolveAiPolicy({}, null, 'finance').model).toBe('claude-opus-5-5');
    expect(S.resolveAiPolicy(settings, 'c1', 'finance').model).toBe('claude-sonnet-5-5');
    expect(S.resolveAiPolicy(settings, 'c1', 'overview').model).toBe('claude-haiku-5-5');
    expect(S.resolveAiPolicy(settings, 'c2', 'finance').model).toBe('claude-opus-5-5');
  });
  it('starts from AI_MODEL when it names a listed model', () => {
    process.env.AI_MODEL = 'claude-sonnet-5-5';
    expect(S.envModel()).toBe('claude-sonnet-5-5');
    process.env.AI_MODEL = 'some-other-model';
    expect(S.envModel()).toBe('claude-opus-5-5');
  });
  it('sends the safety fallback for Opus and Sonnet, not for Haiku, which has none', () => {
    expect(S.fallbackOptions('claude-opus-5-5')).toEqual({ betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
    expect(S.fallbackOptions('claude-sonnet-5-5')).toEqual({ betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
    expect(S.fallbackOptions('claude-haiku-5-5')).toEqual({});
  });
  it('saves only listed models', () => {
    expect(S.cleanAiSettings({ model: 'claude-haiku-5-5', modules: { finance: { model: 'claude-opus-5-5' } } })).toEqual({ model: 'claude-haiku-5-5', modules: { finance: { model: 'claude-opus-5-5' } } });
    expect(() => S.cleanAiSettings({ model: 'gpt-4' })).toThrow(/choose one of the listed models/);
  });
});

describe('which level wins', () => {
  const settings = {
    dailyLimit: 20,
    modules: { finance: { dailyLimit: 10 }, compliance: { dailyLimit: 5 }, fuel: { enabled: false } },
    companies: { c2: { dailyLimit: 8, modules: { finance: { dailyLimit: 3 } } }, c3: { enabled: false }, c4: { modules: { fleet: { enabled: false } } } },
  };
  it('takes the most specific limit: company module, company, module, everyone', () => {
    expect(S.resolveAiPolicy(settings, 'c1', 'finance')).toMatchObject({ enabled: true, dailyLimit: 10 });
    expect(S.resolveAiPolicy(settings, 'c1', 'compliance')).toMatchObject({ dailyLimit: 5 });
    expect(S.resolveAiPolicy(settings, 'c1', 'stores')).toMatchObject({ dailyLimit: 20 });
    expect(S.resolveAiPolicy(settings, 'c2', 'finance')).toMatchObject({ dailyLimit: 3 });
    expect(S.resolveAiPolicy(settings, 'c2', 'stores')).toMatchObject({ dailyLimit: 8 });
    expect(S.resolveAiPolicy({}, null, 'finance', 12)).toMatchObject({ enabled: true, dailyLimit: 12 });
  });
  it('is off when any level turns it off, and says which', () => {
    expect(S.resolveAiPolicy(settings, 'c1', 'fuel')).toMatchObject({ enabled: false, offAt: 'module' });
    expect(S.resolveAiPolicy(settings, 'c3', 'finance')).toMatchObject({ enabled: false, offAt: 'company' });
    expect(S.resolveAiPolicy(settings, 'c4', 'fleet')).toMatchObject({ enabled: false, offAt: 'companyModule' });
    expect(S.resolveAiPolicy(settings, 'c4', 'finance')).toMatchObject({ enabled: true });
    expect(S.resolveAiPolicy({ ...settings, enabled: false }, 'c1', 'finance')).toMatchObject({ enabled: false, offAt: 'all' });
  });
});

describe('before a question is answered', () => {
  it('uses AI_DAILY_LIMIT until the Super Admin sets a limit', async () => {
    process.env.AI_DAILY_LIMIT = '7';
    db.activityLog.count.mockResolvedValue(7);
    await expect(S.assertAiAllowed(req(), 'finance')).rejects.toMatchObject({ statusCode: 429, message: expect.stringContaining('7 AI questions') });
  });
  it('counts this person\u2019s questions in the module only, with Budget Builder proposals in Finance', async () => {
    stored({ modules: { finance: { dailyLimit: 10 } } });
    db.activityLog.count.mockResolvedValue(9);
    await expect(S.assertAiAllowed(req(), 'finance')).resolves.toMatchObject({ dailyLimit: 10, used: 9 });
    const where = db.activityLog.count.mock.calls[0][0].where;
    expect(where.userId).toBe('u1');
    expect(where.OR).toEqual([
      { action: 'AI_ASSISTANT_ASK', metadata: { path: ['module'], equals: 'finance' } },
      { action: 'BUDGET_AI_PROPOSE' },
    ]);
  });
  it('refuses when AI is off for the company, before counting', async () => {
    stored({ companies: { c1: { enabled: false } } });
    await expect(S.assertAiAllowed(req(), 'fleet')).rejects.toMatchObject({ statusCode: 403, message: 'The AI assistant is turned off for your company.' });
    expect(db.activityLog.count).not.toHaveBeenCalled();
  });
});

describe('saving', () => {
  const names = new Map([['c1', 'Acme']]);
  it('keeps what was set and drops empty entries', () => {
    expect(S.cleanAiSettings({
      enabled: true, dailyLimit: '15',
      modules: { finance: { dailyLimit: 10 }, fleet: { enabled: false, dailyLimit: '' }, fuel: {} },
      companies: { c1: { modules: { compliance: { dailyLimit: 5 } } } },
    }, names)).toEqual({
      enabled: true, dailyLimit: 15,
      modules: { finance: { dailyLimit: 10 }, fleet: { enabled: false } },
      companies: { c1: { modules: { compliance: { dailyLimit: 5 } } } },
    });
  });
  it('refuses bad limits, unknown modules and missing companies', () => {
    expect(() => S.cleanAiSettings({ dailyLimit: 0 }, names)).toThrow(/whole number from 1 to 500/);
    expect(() => S.cleanAiSettings({ modules: { finance: { dailyLimit: 2.5 } } }, names)).toThrow(/Everyone, Finance/);
    expect(() => S.cleanAiSettings({ modules: { payroll: {} } }, names)).toThrow(/unknown module/);
    expect(() => S.cleanAiSettings({ companies: { gone: {} } }, names)).toThrow(/no longer exists/);
    expect(() => S.cleanAiSettings({ enabled: 'no' }, names)).toThrow(/true or false/);
  });
  it('adds up this month\u2019s questions and tokens by company and module', async () => {
    db.activityLog.findMany.mockResolvedValue([
      { action: 'AI_ASSISTANT_ASK', metadata: { companyId: 'c1', module: 'fleet', model: 'claude-opus-5-5', usage: { input: 1000000, output: 100000 } } },
      { action: 'AI_ASSISTANT_ASK', metadata: { companyId: 'c1', module: 'fleet', usage: { input: 50, output: 5 } } },
      { action: 'BUDGET_AI_PROPOSE', metadata: { companyId: 'c1', usage: { input: 10, output: 1 } } },
    ]);
    const out = await S.aiUsageThisMonth(new Date(2026, 11, 15));
    expect(out.byCompany.c1).toEqual({
      fleet: { questions: 2, inputTokens: 1000050, outputTokens: 100005, costUsd: 6, costUnknown: 1 },
      finance: { questions: 1, inputTokens: 10, outputTokens: 1, costUsd: 0, costUnknown: 1 },
    });
  });
});
