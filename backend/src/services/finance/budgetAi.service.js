/*
 * Budget Builder AI proposals.
 *
 * A Finance user asks for a scenario in plain words ("Diesel up 8% from April,
 * reduce May volumes by 10%"). Claude reads the builder's baseline and drivers
 * and proposes structured operations. Claude never writes budget amounts:
 *
 * 1. FleetOps validates every operation (known type, route, account, month and
 *    range) and rejects what does not fit, with the reason.
 * 2. FleetOps applies the valid ones to a copy of the drivers and recalculates
 *    the budget with the same formulas as the builder.
 * 3. The user sees each operation and the per-account difference, chooses
 *    which to keep, and applies them to the builder. Nothing reaches the draft
 *    until they apply the builder as usual, so the Finance permissions, the
 *    draft guard and the approval workflow stay in charge.
 *
 * What is sent: account totals by month, route aggregates (trips, rates, km,
 * litres, per-trip costs), the fuel price, data gaps and the current drivers.
 * No individual trips, people, payroll lines or bank details.
 *
 * Off unless ANTHROPIC_API_KEY is set in the backend environment.
 */
import Anthropic from '@anthropic-ai/sdk';
import ApiError from '../../utils/ApiError.js';
import { round2 } from './money.js';
import { budgetAccounts } from './budgets.service.js';
import { calculateBudget, cleanDrivers } from './budgetBuilder.service.js';

const MODEL = () => process.env.BUDGET_AI_MODEL || 'claude-opus-5-5';
// Opus and Sonnet fall back on a safety decline; Haiku has no server-side fallback.
const fallbackOptions = (model) => (model === 'claude-haiku-5-5' ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const OPERATION_TYPES = ['FUEL_PRICE_CHANGE', 'FUEL_PRICE_SET', 'ROUTE_VOLUME', 'ROUTE_TRIPS', 'ROUTE_RATE', 'ROUTE_COST', 'ROUTE_INCLUDE', 'ACCOUNT_CHANGE', 'EXCLUDE_MONTH', 'SCENARIO'];
export const TARGETS = ['NONE', 'DRIVER', 'BORDER', 'LOADING', 'DOWNSIDE_VOLUME', 'DOWNSIDE_FUEL', 'DOWNSIDE_RATE', 'UPSIDE_VOLUME', 'UPSIDE_FUEL', 'UPSIDE_RATE'];
const COST_FIELD = { DRIVER: 'driverPerTrip', BORDER: 'borderPerTrip', LOADING: 'loadingPerTrip' };
const SCENARIO_FIELD = { VOLUME: 'volumePct', FUEL: 'fuelPct', RATE: 'ratePct' };
const MAX_OPERATIONS = 30;
const MAX_REQUEST = 1000;

export const aiEnabled = () => !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

let client = null;
/** Tests swap the client; null goes back to the real one. */
export function setAiClient(c) { client = c; }
function getClient() {
  if (!client) client = new Anthropic({ timeout: 180_000, maxRetries: 1 });
  return client;
}

// Structured output: every field required, no nulls. "" / 0 mean "not used".
const OPERATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['type', 'routeId', 'account', 'fromMonth', 'toMonth', 'pct', 'value', 'target', 'reason'],
  properties: {
    type: { type: 'string', enum: OPERATION_TYPES },
    routeId: { type: 'string', description: 'A routeId from the data, or "" for every included route' },
    account: { type: 'string', description: 'An account key from the data, or "" when not used' },
    fromMonth: { type: 'integer', description: 'Budget-year month 1-12, or 0 when not used' },
    toMonth: { type: 'integer', description: 'Last month 1-12 (inclusive), or 0 for "through December"' },
    pct: { type: 'number', description: 'Percentage change, e.g. 8 for +8%, -10 for -10%; 0 when not used' },
    value: { type: 'number', description: 'An absolute value (trips per month, price per litre, 1/0 for include); 0 when not used' },
    target: { type: 'string', enum: TARGETS },
    reason: { type: 'string', description: 'One short sentence: why, in the user\'s terms' },
  },
};
export const PROPOSAL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'operations', 'assumptionsNote', 'questions', 'varianceNotes'],
  properties: {
    summary: { type: 'string' },
    operations: { type: 'array', items: OPERATION_SCHEMA },
    assumptionsNote: { type: 'string' },
    questions: { type: 'array', items: { type: 'string' } },
    varianceNotes: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['account', 'note'], properties: { account: { type: 'string' }, note: { type: 'string' } } },
    },
  },
};

const SYSTEM = `You help a finance team at a transport company build next year's budget in FleetOps.
FleetOps calculates the budget from "drivers": per route the trips each month, tonnes, rate, km, litres per km and per-trip costs; a fuel price with changes from a month on; for other accounts last year's months ±% (method BASELINE), amounts by hand (MANUAL), or left out (NONE); and downside/upside scenarios.

You never write budget amounts. You propose operations on the drivers; FleetOps validates them, recalculates and shows the user the difference before anything is applied.

Operations (fields not listed must be "" or 0, target "NONE"):
- FUEL_PRICE_CHANGE: fromMonth, pct. The fuel price changes by pct from that month on (compounds with earlier changes).
- FUEL_PRICE_SET: value. The starting fuel price per litre (reporting currency).
- ROUTE_VOLUME: routeId ("" = every included route), fromMonth, toMonth, pct. Multiplies trips in those months.
- ROUTE_TRIPS: routeId, fromMonth, toMonth, value. Sets trips per month in those months.
- ROUTE_RATE: routeId ("" = every included route), pct. Changes the rate per tonne and revenue per trip for the whole year (rates have no monthly timing).
- ROUTE_COST: routeId ("" = every included route), target DRIVER | BORDER | LOADING, pct. Changes that cost per trip for the whole year.
- ROUTE_INCLUDE: routeId, value 1 to include or 0 to leave the route out.
- ACCOUNT_CHANGE: account, pct. Sets the ±% applied to last year's months for an account using method BASELINE (or NONE, which switches it to BASELINE). Not for route-built accounts: change route drivers instead.
- EXCLUDE_MONTH: account, fromMonth, reason. Treats that calendar month of the baseline as one-off; FleetOps replaces it with the account's typical month.
- SCENARIO: target DOWNSIDE_VOLUME | DOWNSIDE_FUEL | DOWNSIDE_RATE | UPSIDE_VOLUME | UPSIDE_FUEL | UPSIDE_RATE, pct. Sets that scenario setting (replaces it).

Rules:
- Months are months of the budget year, 1 = January. "From April" means fromMonth 4, toMonth 0. "In May" means fromMonth 5, toMonth 5.
- Use only routeIds and account keys that appear in the data. If the user names a route or account you cannot match, propose nothing for it and ask in questions.
- Propose only what the user asked for, plus nothing else. If the request is only a question ("why is fuel higher?"), return no operations and answer in summary and varianceNotes.
- If the data is too thin for what was asked (few trips on a route, no routes, a SHORT_HISTORY gap, only one or two months of history, no fuel price), say so plainly in summary and ask in questions for the volume, price or rate assumptions you need. Do not invent figures the user did not give and the data does not support.
- summary: two or three plain sentences on what you understood and proposed.
- assumptionsNote: a short note for the budget's assumptions (under 120 words, plain English, no markdown) recording the assumptions behind the proposed operations and their source (the user's request or the baseline data). Empty when there are no operations.
- varianceNotes: for accounts where the current draft calculation differs materially (over about 10%) from the baseline year, one short explanation each from the drivers, only when the user asks for explanations or the proposal changes that account. Use the account key.
- Amounts are in the reporting currency given in the data.`;

/** What Claude sees: aggregates and drivers only (pure). */
export function aiContext(baseline, drivers, calc) {
  const methods = drivers.accounts || {};
  const calcBy = new Map((calc?.rows || []).map((r) => [r.key, r]));
  return {
    budgetYear: baseline.year,
    currency: baseline.currency,
    baselineWindow: { from: baseline.window.from.slice(0, 10), to: baseline.window.to.slice(0, 10), note: 'Baseline account months are calendar months (1 = January) of the 12 months in this window.' },
    gaps: baseline.gaps.map((g) => ({ code: g.code, routeId: g.routeId || undefined, message: g.message })),
    fuel: { baselinePrice: baseline.fuelPrice.price, latestFillDaysAgo: baseline.fuelPrice.ageDays, driverPrice: drivers.fuel.price, changes: drivers.fuel.changes, monthlyPrices: calc?.fuelPrices },
    routes: drivers.routes.map((r) => {
      const b = baseline.routes.find((x) => x.routeId === r.routeId);
      return {
        routeId: r.routeId, label: r.label, include: r.include,
        baseline: b ? { trips: b.trips, tripsByMonth: b.months, confidence: b.confidence, avgTripsPerMonth: b.avgTripsPerMonth } : null,
        rateBasis: r.rateBasis, tonnesPerTrip: r.tonnesPerTrip, ratePerTonne: r.ratePerTonne, revenuePerTrip: r.revenuePerTrip,
        loadedKm: r.loadedKm, emptyKm: r.emptyKm, litresPerKmLoaded: r.litresPerKmLoaded, litresPerKmEmpty: r.litresPerKmEmpty,
        driverPerTrip: r.driverPerTrip, borderPerTrip: r.borderPerTrip, loadingPerTrip: r.loadingPerTrip,
        tripsPerMonth: r.tripsPerMonth,
      };
    }),
    accounts: baseline.accounts.map((a) => ({
      key: a.key, label: a.label, type: a.type,
      method: methods[a.key]?.method || 'NONE', pct: methods[a.key]?.pct || 0,
      baselineMonths: a.months, baselineTotal: a.total, monthsWithData: a.monthsWithData, unusualMonths: a.unusual,
      routeShare: a.routeShare,
      draftTotal: calcBy.get(a.key)?.total ?? 0,
    })),
    exclusions: drivers.exclusions,
    scenarios: drivers.scenarios,
    draftTotals: calc?.scenarios ? Object.fromEntries(Object.entries(calc.scenarios).map(([k, v]) => [k, v.total])) : null,
  };
}

const monthSpan = (from, to) => (from === to ? MONTH_NAMES[from - 1] : `${MONTH_NAMES[from - 1]}–${MONTH_NAMES[to - 1]}`);
const sign = (p) => `${p > 0 ? '+' : ''}${p}%`;

/**
 * Validate operations and apply the valid ones to a copy of the drivers (pure).
 * Returns the new drivers and one result per operation: ok with a plain
 * description, or not ok with the reason.
 */
export function applyOperations(drivers, operations = []) {
  const next = structuredClone(drivers);
  const valid = new Map(budgetAccounts().map((a) => [a.key, a]));
  const results = [];
  (Array.isArray(operations) ? operations : []).slice(0, MAX_OPERATIONS).forEach((raw, index) => {
    const op = {
      type: String(raw?.type || ''), routeId: String(raw?.routeId || ''), account: String(raw?.account || ''),
      fromMonth: Number(raw?.fromMonth) || 0, toMonth: Number(raw?.toMonth) || 0,
      pct: Number(raw?.pct) || 0, value: Number(raw?.value) || 0, target: String(raw?.target || 'NONE'),
      reason: String(raw?.reason || '').slice(0, 300),
    };
    const fail = (error) => results.push({ index, op, ok: false, error });
    const pass = (description) => results.push({ index, op, ok: true, description });
    if (!OPERATION_TYPES.includes(op.type)) return fail(`Unknown change "${op.type}"`);
    if (!Number.isFinite(op.pct) || op.pct < -100 || op.pct > 500) return fail('The percentage must be between -100% and 500%');
    if (!Number.isFinite(op.value) || op.value < 0) return fail('The value must be a number from 0');
    const monthOk = (m) => Number.isInteger(m) && m >= 1 && m <= 12;
    const range = () => {
      if (!monthOk(op.fromMonth)) return null;
      const to = op.toMonth === 0 ? 12 : op.toMonth;
      if (!monthOk(to) || to < op.fromMonth) return null;
      return [op.fromMonth, to];
    };
    const routesFor = (needOne = false) => {
      if (!op.routeId) return needOne ? null : next.routes.filter((r) => r.include);
      const r = next.routes.find((x) => x.routeId === op.routeId);
      return r ? [r] : null;
    };
    const routeName = (rs) => (op.routeId ? rs[0].label : 'every included route');

    switch (op.type) {
      case 'FUEL_PRICE_CHANGE': {
        if (!monthOk(op.fromMonth)) return fail('A fuel price change needs a month from 1 to 12');
        if (!op.pct) return fail('A fuel price change needs a percentage');
        if (next.fuel.changes.length >= 12) return fail('There are already 12 fuel price changes');
        next.fuel.changes.push({ fromMonth: op.fromMonth, pct: op.pct });
        return pass(`Fuel price ${sign(op.pct)} from ${MONTH_NAMES[op.fromMonth - 1]}`);
      }
      case 'FUEL_PRICE_SET': {
        if (!(op.value > 0) || op.value > 1e6) return fail('The fuel price must be above 0');
        const was = next.fuel.price;
        next.fuel.price = round2(op.value);
        return pass(`Starting fuel price ${round2(was)} → ${round2(op.value)} per litre`);
      }
      case 'ROUTE_VOLUME': {
        const rs = routesFor(); const span = range();
        if (!rs) return fail(`Route ${op.routeId} is not in the builder`);
        if (!rs.length) return fail('No route is included');
        if (!span) return fail('A volume change needs months from 1 to 12');
        if (!op.pct) return fail('A volume change needs a percentage');
        for (const r of rs) for (let m = span[0]; m <= span[1]; m++) r.tripsPerMonth[m - 1] = Math.round(r.tripsPerMonth[m - 1] * (1 + op.pct / 100) * 10) / 10;
        return pass(`Trips ${sign(op.pct)} in ${monthSpan(...span)} on ${routeName(rs)}`);
      }
      case 'ROUTE_TRIPS': {
        const rs = routesFor(true); const span = range();
        if (!rs) return fail(op.routeId ? `Route ${op.routeId} is not in the builder` : 'Setting trips needs one route');
        if (!span) return fail('Setting trips needs months from 1 to 12');
        if (op.value > 10000) return fail('Trips per month must be 10,000 or fewer');
        for (let m = span[0]; m <= span[1]; m++) rs[0].tripsPerMonth[m - 1] = op.value;
        return pass(`${rs[0].label}: ${op.value} trips a month in ${monthSpan(...span)}`);
      }
      case 'ROUTE_RATE': {
        const rs = routesFor();
        if (!rs) return fail(`Route ${op.routeId} is not in the builder`);
        if (!rs.length) return fail('No route is included');
        if (!op.pct) return fail('A rate change needs a percentage');
        for (const r of rs) { r.ratePerTonne = round2(r.ratePerTonne * (1 + op.pct / 100)); r.revenuePerTrip = round2(r.revenuePerTrip * (1 + op.pct / 100)); }
        return pass(`Rates ${sign(op.pct)} for the year on ${routeName(rs)}`);
      }
      case 'ROUTE_COST': {
        const rs = routesFor(); const field = COST_FIELD[op.target];
        if (!rs) return fail(`Route ${op.routeId} is not in the builder`);
        if (!rs.length) return fail('No route is included');
        if (!field) return fail('A route cost change needs driver, border or loading');
        if (!op.pct) return fail('A cost change needs a percentage');
        for (const r of rs) r[field] = round2(r[field] * (1 + op.pct / 100));
        return pass(`${op.target[0]}${op.target.slice(1).toLowerCase()} cost per trip ${sign(op.pct)} on ${routeName(rs)}`);
      }
      case 'ROUTE_INCLUDE': {
        const rs = routesFor(true);
        if (!rs) return fail(op.routeId ? `Route ${op.routeId} is not in the builder` : 'Including a route needs one route');
        rs[0].include = op.value >= 1;
        return pass(`${rs[0].label}: ${rs[0].include ? 'included' : 'left out'}`);
      }
      case 'ACCOUNT_CHANGE': {
        const a = valid.get(op.account);
        if (!a) return fail(`Account ${op.account || '(none)'} cannot be budgeted`);
        const cur = next.accounts[op.account] || { method: 'NONE', pct: 0 };
        if (cur.method === 'ROUTES') return fail(`${a.label} is built from routes: change the route drivers instead`);
        if (cur.method === 'MANUAL') return fail(`${a.label} is entered by hand: change it on the Other accounts step`);
        next.accounts[op.account] = { method: 'BASELINE', pct: op.pct };
        return pass(`${a.label}: last 12 months ${sign(op.pct)}${cur.method === 'NONE' ? ' (was left out)' : ''}`);
      }
      case 'EXCLUDE_MONTH': {
        const a = valid.get(op.account);
        if (!a) return fail(`Account ${op.account || '(none)'} cannot be budgeted`);
        if (!monthOk(op.fromMonth)) return fail('Leaving a month out needs a month from 1 to 12');
        if (next.exclusions.some((e) => e.key === op.account && e.month === op.fromMonth)) return fail(`${a.label} ${MONTH_NAMES[op.fromMonth - 1]} is already left out`);
        next.exclusions.push({ key: op.account, month: op.fromMonth, reason: op.reason.slice(0, 200) || null });
        return pass(`${a.label}: ${MONTH_NAMES[op.fromMonth - 1]} of the baseline treated as one-off`);
      }
      case 'SCENARIO': {
        const [which, dim] = op.target.split('_');
        const field = SCENARIO_FIELD[dim];
        if (!['DOWNSIDE', 'UPSIDE'].includes(which) || !field) return fail('A scenario change needs a scenario and a setting');
        next.scenarios[which.toLowerCase()][field] = op.pct;
        return pass(`${which[0]}${which.slice(1).toLowerCase()} ${dim.toLowerCase()} ${sign(op.pct)}`);
      }
      default: return fail(`Unknown change "${op.type}"`);
    }
  });
  return { drivers: cleanDrivers(next), results };
}

/** Before/after per account and scenario totals for applied operations (pure). */
export function previewOperations(baseline, drivers, operations) {
  const before = calculateBudget(baseline, drivers);
  const { drivers: nextDrivers, results } = applyOperations(drivers, operations);
  const after = calculateBudget(baseline, nextDrivers);
  const beforeBy = new Map(before.rows.map((r) => [r.key, r]));
  const keys = [...new Set([...before.rows.map((r) => r.key), ...after.rows.map((r) => r.key)])];
  const afterBy = new Map(after.rows.map((r) => [r.key, r]));
  const accounts = keys.map((key) => {
    const b = beforeBy.get(key); const a = afterBy.get(key);
    const bm = b?.months || Array(12).fill(0); const am = a?.months || Array(12).fill(0);
    return {
      key, label: (a || b).label, type: (a || b).type,
      before: bm, after: am, beforeTotal: b?.total || 0, afterTotal: a?.total || 0,
      change: round2((a?.total || 0) - (b?.total || 0)),
    };
  }).filter((r) => r.before.some((v, i) => Math.abs(v - r.after[i]) >= 0.01));
  const scenarios = Object.fromEntries(['base', 'downside', 'upside'].map((k) => [k, { before: before.scenarios[k].total, after: after.scenarios[k].total }]));
  return { drivers: nextDrivers, results, accounts, scenarios, warnings: after.warnings };
}

function parseProposal(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new ApiError(502, 'The AI answer could not be read: try again'); }
  return {
    summary: String(data?.summary || '').slice(0, 2000),
    operations: Array.isArray(data?.operations) ? data.operations.slice(0, MAX_OPERATIONS) : [],
    assumptionsNote: String(data?.assumptionsNote || '').slice(0, 2000),
    questions: (Array.isArray(data?.questions) ? data.questions : []).map((q) => String(q).slice(0, 500)).slice(0, 10),
    varianceNotes: (Array.isArray(data?.varianceNotes) ? data.varianceNotes : [])
      .filter((v) => v && typeof v.account === 'string')
      .map((v) => ({ account: v.account, note: String(v.note || '').slice(0, 500) })).slice(0, 20),
  };
}

/**
 * Ask Claude for a proposal, then validate and preview it.
 * Returns the proposal, a result per operation, the new drivers (valid
 * operations applied) and the per-account difference.
 */
/** `model`: the Finance model from the Super Admin's AI settings; BUDGET_AI_MODEL, then Opus 5.5, when none is given. */
export async function proposeChanges(baseline, drivers, request, { model = MODEL() } = {}) {
  if (!aiEnabled()) throw new ApiError(503, 'AI proposals are not set up: add ANTHROPIC_API_KEY to the backend settings');
  const text = String(request || '').trim();
  if (!text) throw ApiError.badRequest('Say what to change or ask a question');
  if (text.length > MAX_REQUEST) throw ApiError.badRequest(`Keep the request under ${MAX_REQUEST} characters`);
  const clean = cleanDrivers(drivers);
  const calc = calculateBudget(baseline, clean);
  const context = aiContext(baseline, clean, calc);

  let response;
  try {
    response = await getClient().beta.messages.create({
      model,
      max_tokens: 16000,
      ...fallbackOptions(model),
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: PROPOSAL_SCHEMA } },
      system: SYSTEM,
      messages: [{
        role: 'user',
        content: `<budget_data>\n${JSON.stringify(context)}\n</budget_data>\n\n<request>\n${text}\n</request>`,
      }],
    });
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) throw new ApiError(429, 'The AI service is busy: try again in a minute');
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) throw new ApiError(503, 'The AI key was refused: check ANTHROPIC_API_KEY');
    if (err instanceof Anthropic.APIConnectionError) throw new ApiError(503, 'Could not reach the AI service: try again');
    if (err instanceof Anthropic.APIError) throw new ApiError(502, 'The AI service returned an error: try again');
    throw err;
  }
  if (response.stop_reason === 'refusal') throw new ApiError(422, 'The AI declined this request: rephrase it as a budget change or question');
  if (response.stop_reason === 'max_tokens') throw new ApiError(502, 'The AI answer was cut short: ask for fewer changes at once');
  const out = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const proposal = parseProposal(out);
  const preview = previewOperations(baseline, clean, proposal.operations);
  const accountLabels = new Map(budgetAccounts().map((a) => [a.key, a.label]));
  return {
    ...proposal,
    varianceNotes: proposal.varianceNotes.filter((v) => accountLabels.has(v.account)).map((v) => ({ ...v, label: accountLabels.get(v.account) })),
    ...preview,
    model: response.model,
    usage: { input: response.usage?.input_tokens || 0, output: response.usage?.output_tokens || 0 },
  };
}

