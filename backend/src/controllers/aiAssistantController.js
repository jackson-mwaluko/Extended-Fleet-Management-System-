/*
 * FleetOps AI assistant: read-only questions across Finance, Fleet and Fuel
 * (see services/ai/assistant.service.js). Every question is audited.
 */
import asyncHandler from '../utils/asyncHandler.js';
import { logActivity } from '../utils/activity.js';
import { aiEnabled } from '../services/finance/budgetAi.service.js';
import { AUDIT_ACTION, MODULE_LABEL, TOOLS, allowedTools, askAssistant, moduleScope } from '../services/ai/assistant.service.js';
import { OFF_MESSAGE, aiPolicyFor, aiUsedToday } from '../services/ai/aiSettings.service.js';

// Example questions, shown when the user can read the report behind them.
const SUGGESTIONS = [
  ['stores_overview', 'What needs attention in the stores today?'],
  ['stock_items', 'Which items are at or below reorder level?'],
  ['item_usage', 'What did the workshop use this month, and on which trucks?'],
  ['stock_control', 'Which items run out most often, and is any stock dead?'],
  ['purchasing', 'Which purchase orders are still waiting for delivery?'],
  ['suppliers', 'Which suppliers deliver on time, and which are unreliable?'],
  ['quotations', 'Which quotes are we still waiting for?'],
  ['business_overview', 'How did this year compare with last year, and why?'],
  ['receivables', 'Which customers are most overdue?'],
  ['cash_forecast', 'Will cash run short in the next 13 weeks?'],
  ['route_profitability', 'Which routes lost margin this year, and what should we review?'],
  ['budget_vs_actual', 'Where are we over budget?'],
  ['truck_profitability', 'Which trucks are losing money?'],
  ['fuel_losses', 'Summarise the open fuel losses and what evidence is missing'],
  ['fuel_efficiency', 'Which trucks use the most fuel per 100 km this year?'],
  ['fuel_stop_advice', 'On our busiest route, where should trucks buy fuel to pay least?'],
  ['route_fuel_plans', 'Which routes have refuel stops without a fuel price?'],
  ['fuel_prices', 'Where is diesel cheapest right now?'],
  ['saved_routes', 'Which routes have no fuel plan?'],
  ['compliance_overview', 'Which trucks cannot be dispatched because of documents?'],
  ['compliance_renewals', 'Which renewals are overdue, and who owns them?'],
  ['sheq_open_cases', 'Which SHEQ cases are critical or overdue?'],
  ['sheq_overview', 'How is safety trending this month?'],
  ['sheq_actions', 'Which corrective actions are overdue?'],
  ['workshop_open_jobs', 'Which trucks are grounded in the workshop, and why?'],
  ['workshop_services_due', 'Which services are overdue?'],
  ['workshop_overview', 'How did the workshop perform this month against last month?'],
  ['workshop_costs', 'Which trucks cost most to maintain this year?'],
  ['ict_overview', 'How many ICT issues are open, and are any past SLA?'],
  ['ict_renewals', 'Which subscriptions renew in the next 30 days?'],
  ['ict_spend', 'How is ICT spend tracking against budget?'],
  ['ict_assets', 'How many assets are in stock or in repair?'],
  ['hr_overview', 'How has headcount changed this month?'],
  ['leave_overview', 'Who is on leave today, by department?'],
  ['attendance_day', 'How was attendance today?'],
  ['payroll_runs', 'How did the last payroll compare with the one before?'],
  ['advances_loans', 'How much is outstanding on advances and loans?'],
];

/**
 * GET /ai/assistant?module= — whether it is on in this module (key set, not
 * turned off by the Super Admin, and the user can read a report here), today's
 * limit and use, the reports this user can use there, and example questions.
 */
export const assistantStatus = asyncHandler(async (req, res) => {
  const scope = moduleScope(req.query.module);
  const policy = scope ? await aiPolicyFor(req, scope) : null;
  const enabled = aiEnabled() && !!scope && policy.enabled;
  const names = enabled ? await allowedTools(req, scope) : [];
  const on = enabled && names.length > 0;
  const used = on ? await aiUsedToday(req.user.id, scope) : 0;
  res.json({
    success: true,
    data: {
      enabled: on,
      offReason: policy && !policy.enabled ? OFF_MESSAGE[policy.offAt] : null,
      dailyLimit: on ? policy.dailyLimit : null,
      usedToday: used,
      module: scope, moduleLabel: scope ? MODULE_LABEL[scope] : null,
      reports: names.map((n) => TOOLS[n].page),
      suggestions: SUGGESTIONS.filter(([n]) => names.includes(n)).map(([, q]) => q).slice(0, 6),
    },
  });
});

/** POST /ai/assistant/ask { question, history, module, attachments: [{ name, type, data (base64) }] } */
export const assistantAsk = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const out = await askAssistant(req, body.question, body.history, { module: body.module, attachments: body.attachments });
  await logActivity({
    userId: req.user.id, action: AUDIT_ACTION, entity: 'AiAssistant', entityId: null, ipAddress: req.ip,
    metadata: {
      companyId: req.actingCompanyId || req.user.companyId || null,
      module: out.module,
      question: String(body.question).slice(0, 1500),
      // The files themselves are not kept: only what was attached.
      attachments: out.attachments,
      toolCalls: out.toolCalls, sources: out.sources.map((s) => ({ n: s.n, tool: s.tool, period: s.period, link: s.link })),
      caveats: out.caveats, model: out.model, usage: out.usage,
    },
  });
  res.json({ success: true, data: { answer: out.answer, sources: out.sources, caveats: out.caveats } });
});
