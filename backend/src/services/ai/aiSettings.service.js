/*
 * AI on/off switches, daily question limits and the Claude model, set by the Super Admin
 * (Settings > AI Assistant). Stored as one JSON value in Setting 'ai.settings':
 *
 *   {
 *     enabled: true,              // AI for every company
 *     dailyLimit: 20,             // questions per person per day, in each module
 *     model: 'claude-sonnet-5-5', // which Claude answers (cost against quality)
 *     modules:   { finance: { enabled: true, dailyLimit: 10 }, ... },
 *     companies: { <companyId>: { enabled: false, dailyLimit: 5, modules: { ... } } },
 *   }
 *
 * A limit or model left out follows the next level: the company's module,
 * then the company, then the module, then everyone. The model defaults to
 * AI_MODEL, then Claude Opus 5.5. AI is on only when no level turns it off. Before the
 * Super Admin saves anything, the default limit comes from AI_DAILY_LIMIT
 * (then 20), so existing installs keep working.
 */
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';

export const AI_SETTINGS_KEY = 'ai.settings';
export const BUDGET_AI_ACTION = 'BUDGET_AI_PROPOSE';
export const ASSISTANT_ACTION = 'AI_ASSISTANT_ASK';
export const MAX_DAILY_LIMIT = 500;
const FALLBACK_LIMIT = 20;
export const DEFAULT_MODEL = 'claude-opus-5-5';

/** The models the Super Admin can choose, most capable first. */
export const AI_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', note: 'Most capable: best for why-questions and advice' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', note: 'About half the cost of Opus; good for most questions' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', note: 'Lowest cost: quick lookups and simple summaries' },
];
const MODEL_IDS = new Set(AI_MODELS.map((m) => m.id));

/**
 * Request options that depend on the model: Opus and Sonnet fall back to an
 * earlier model when a safety classifier declines; Haiku has no server-side
 * fallback, so the option is left out for it.
 */
export const fallbackOptions = (model) => (model === 'claude-haiku-5-5' ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });

/** Every part of FleetOps a limit can be set for; `assistant` marks those where the AI already answers. */
export const AI_MODULES = [
  { key: 'overview', label: 'Home dashboard', assistant: true },
  { key: 'finance', label: 'Finance', assistant: true, note: 'Includes the Budget Builder’s AI.' },
  { key: 'fleet', label: 'Fleet and Transport', assistant: true },
  { key: 'fuel', label: 'Fuel', assistant: true },
  { key: 'stores', label: 'Stores & Procurement', assistant: true },
  { key: 'compliance', label: 'Compliance', assistant: true },
  { key: 'workshop', label: 'Workshop and Maintenance', assistant: true },
  { key: 'sheq', label: 'SHEQ', assistant: true },
  { key: 'ict', label: 'ICT Operations', assistant: true },
  { key: 'hr', label: 'HR & Payroll', assistant: true },
  { key: 'treasury', label: 'Treasury', assistant: true },
  { key: 'documents', label: 'E-Office', assistant: true, note: 'Includes Draft with AI for letters, memos and minutes.' },
];
const MODULE_KEYS = new Set(AI_MODULES.map((m) => m.key));

export const envModel = () => {
  const m = process.env.AI_MODEL || process.env.FINANCE_AI_MODEL;
  return m && MODEL_IDS.has(m) ? m : DEFAULT_MODEL;
};

export const envDailyLimit = () => {
  const n = Number(process.env.AI_DAILY_LIMIT || process.env.FINANCE_AI_DAILY_LIMIT);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, MAX_DAILY_LIMIT) : FALLBACK_LIMIT;
};

const CACHE_TTL_MS = 15_000;
let cache = null;
export function invalidateAiSettingsCache() { cache = null; }

/** The stored settings (cached briefly); {} before anything is saved. */
export async function readAiSettings() {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;
  const row = await prisma.setting.findUnique({ where: { key: AI_SETTINGS_KEY } });
  let value = {};
  try { value = row?.value ? JSON.parse(row.value) : {}; } catch { value = {}; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) value = {};
  cache = { at: Date.now(), value };
  return value;
}

/**
 * Whether AI is on for a company and module, and the daily limit (pure).
 * Returns { enabled, dailyLimit, model, offAt } where offAt names the level that
 * turned it off: 'all', 'company', 'module' or 'companyModule'.
 */
export function resolveAiPolicy(settings = {}, companyId = null, module = 'overview', defaultLimit = FALLBACK_LIMIT, defaultModel = DEFAULT_MODEL) {
  const s = settings || {};
  const company = (companyId && s.companies?.[companyId]) || {};
  const mod = s.modules?.[module] || {};
  const companyMod = company.modules?.[module] || {};
  let offAt = null;
  if (s.enabled === false) offAt = 'all';
  else if (company.enabled === false) offAt = 'company';
  else if (mod.enabled === false) offAt = 'module';
  else if (companyMod.enabled === false) offAt = 'companyModule';
  const dailyLimit = companyMod.dailyLimit ?? company.dailyLimit ?? mod.dailyLimit ?? s.dailyLimit ?? defaultLimit;
  const model = companyMod.model ?? company.model ?? mod.model ?? s.model ?? defaultModel;
  return { enabled: !offAt, dailyLimit, model, offAt };
}

export const OFF_MESSAGE = {
  all: 'The AI assistant is turned off.',
  company: 'The AI assistant is turned off for your company.',
  module: 'The AI assistant is turned off in this module.',
  companyModule: 'The AI assistant is turned off in this module for your company.',
};

/** The company whose settings apply to this request (the focused company for a Super Admin). */
export const requestCompanyId = (req) => req.actingCompanyId || req.user?.companyId || null;

export async function aiPolicyFor(req, module) {
  return resolveAiPolicy(await readAiSettings(), requestCompanyId(req), module, envDailyLimit(), envModel());
}

/** AI uses by this person today in a module: assistant questions there, plus Budget Builder proposals in Finance. */
export async function aiUsedToday(userId, module, now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const OR = [{ action: ASSISTANT_ACTION, metadata: { path: ['module'], equals: module } }];
  if (module === 'finance') OR.push({ action: BUDGET_AI_ACTION });
  return prisma.activityLog.count({ where: { userId, createdAt: { gte: start }, OR } });
}

/** Throws when AI is off for this request's company and module, or the person has used today's questions. */
export async function assertAiAllowed(req, module, now = new Date()) {
  const policy = await aiPolicyFor(req, module);
  if (!policy.enabled) throw ApiError.forbidden(OFF_MESSAGE[policy.offAt]);
  const used = await aiUsedToday(req.user.id, module, now);
  if (used >= policy.dailyLimit) {
    throw new ApiError(429, `You have used today's ${policy.dailyLimit} AI ${policy.dailyLimit === 1 ? 'question' : 'questions'} here. The limit resets tomorrow.`);
  }
  return { ...policy, used };
}

// ── Saving (Super Admin) ────────────────────────────────────────────────────

function cleanLimit(value, where) {
  if (value === undefined || value === null || value === '') return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > MAX_DAILY_LIMIT) throw ApiError.badRequest(`${where}: the daily limit must be a whole number from 1 to ${MAX_DAILY_LIMIT}`);
  return n;
}
function cleanSwitch(value, where) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') throw ApiError.badRequest(`${where}: on or off must be true or false`);
  return value;
}
function cleanModel(value, where) {
  if (value === undefined || value === null || value === '') return undefined;
  if (!MODEL_IDS.has(value)) throw ApiError.badRequest(`${where}: choose one of the listed models`);
  return value;
}
const compact = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

function cleanModules(raw, where) {
  if (raw == null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw ApiError.badRequest(`${where}: modules must be a list by module`);
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!MODULE_KEYS.has(key)) throw ApiError.badRequest(`${where}: unknown module "${key}"`);
    const label = `${where}, ${AI_MODULES.find((m) => m.key === key).label}`;
    const entry = compact({ enabled: cleanSwitch(value?.enabled, label), dailyLimit: cleanLimit(value?.dailyLimit, label), model: cleanModel(value?.model, label) });
    if (Object.keys(entry).length) out[key] = entry;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Checks and tidies settings from the Settings page; drops empty entries (pure apart from the company list). */
export function cleanAiSettings(input, companyNames = new Map()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw ApiError.badRequest('Send the AI settings');
  const out = compact({
    enabled: cleanSwitch(input.enabled, 'Everyone'),
    dailyLimit: cleanLimit(input.dailyLimit, 'Everyone'),
    model: cleanModel(input.model, 'Everyone'),
    modules: cleanModules(input.modules, 'Everyone'),
  });
  const companies = {};
  for (const [id, raw] of Object.entries(input.companies || {})) {
    if (!companyNames.has(id)) throw ApiError.badRequest('One of the companies no longer exists: reload the page');
    const name = companyNames.get(id);
    const entry = compact({
      enabled: cleanSwitch(raw?.enabled, name),
      dailyLimit: cleanLimit(raw?.dailyLimit, name),
      model: cleanModel(raw?.model, name),
      modules: cleanModules(raw?.modules, name),
    });
    if (Object.keys(entry).length) companies[id] = entry;
  }
  if (Object.keys(companies).length) out.companies = companies;
  return out;
}

export async function saveAiSettings(value) {
  const text = JSON.stringify(value);
  await prisma.setting.upsert({ where: { key: AI_SETTINGS_KEY }, update: { value: text }, create: { key: AI_SETTINGS_KEY, value: text } });
  invalidateAiSettingsCache();
}

/** Claude list prices, US dollars per million input and output tokens, for the cost estimate on the Settings page. */
export const MODEL_PRICES = {
  'claude-fable-5-2': [8, 40],
  'claude-opus-5-5': [4, 20],
  'claude-opus-5': [5, 25],
  'claude-opus-4-8': [5, 25],
  'claude-sonnet-5-5': [2, 10],
  'claude-sonnet-5': [2, 10],
  'claude-haiku-5-5': [0.1, 0.5],
};
const priceOf = (model) => MODEL_PRICES[String(model || '').replace(/-\d{8}$/, '')] || null;

/**
 * This month's AI use by company and module: questions, tokens and an
 * estimated cost at list prices (costUnknown counts questions on a model
 * with no price here), for the Settings page.
 */
export async function aiUsageThisMonth(now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const rows = await prisma.activityLog.findMany({
    where: { action: { in: [ASSISTANT_ACTION, BUDGET_AI_ACTION] }, createdAt: { gte: start } },
    select: { action: true, metadata: true },
  });
  const byCompany = {};
  for (const r of rows) {
    const m = r.metadata || {};
    const company = m.companyId || 'none';
    const module = r.action === BUDGET_AI_ACTION ? 'finance' : (m.module || 'overview');
    const slot = ((byCompany[company] ||= {})[module] ||= { questions: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, costUnknown: 0 });
    slot.questions += 1;
    slot.inputTokens += Number(m.usage?.input) || 0;
    slot.outputTokens += Number(m.usage?.output) || 0;
    const price = priceOf(m.model);
    if (price) slot.costUsd += ((Number(m.usage?.input) || 0) * price[0] + (Number(m.usage?.output) || 0) * price[1]) / 1e6;
    else slot.costUnknown += 1;
  }
  return { since: start.toISOString(), byCompany };
}
