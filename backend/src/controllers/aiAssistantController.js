/*
 * FleetOps AI assistant: read-only questions across Finance, Fleet and Fuel
 * (see services/ai/assistant.service.js). Every question is audited.
 */
import asyncHandler from '../utils/asyncHandler.js';
import ApiError from '../utils/ApiError.js';
import { logActivity } from '../utils/activity.js';
import { aiEnabled } from '../services/finance/budgetAi.service.js';
import { AUDIT_ACTION, MODULE_LABEL, TOOLS, allowedTools, askAssistant, moduleScope } from '../services/ai/assistant.service.js';
import { OFF_MESSAGE, aiPolicyFor, aiUsedToday } from '../services/ai/aiSettings.service.js';
import { quickAnswer, quickQuestionsFor } from '../services/ai/quickAnswers.js';
import { deleteConversation, findReusable, getConversation, keepAnswer, listConversations, reusable, reuseKey, saveTurn } from '../services/ai/chatMemory.service.js';

// Quick and reused answers are logged under their own actions, so they never count towards the daily AI limit.
export const QUICK_ACTION = 'AI_QUICK_ANSWER';
export const REUSED_ACTION = 'AI_REUSED_ANSWER';


/**
 * GET /ai/assistant?module= — whether it is on in this module (key set, not
 * turned off by the Super Admin, and the user can read a report here), today's
 * limit and use, the reports this user can use there, and example questions.
 */
export const assistantStatus = asyncHandler(async (req, res) => {
  const scope = moduleScope(req.query.module);
  const policy = scope ? await aiPolicyFor(req, scope) : null;
  // The suggested questions are answered by FleetOps itself (quick questions), so
  // the assistant works without an AI key too, with those questions only.
  const quick = scope && policy.enabled ? await quickQuestionsFor(req, scope, { limit: scope === 'overview' ? 8 : 6 }) : [];
  const enabled = !!scope && policy.enabled && (aiEnabled() || quick.length > 0);
  const names = enabled ? await allowedTools(req, scope) : [];
  const on = enabled && (aiEnabled() ? names.length > 0 : quick.length > 0);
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
      // Tapping one of these is answered instantly, without the AI.
      quickQuestions: on ? quick : [],
      suggestions: on ? quick.map((q) => q.question) : [],
      quickOnly: on && !aiEnabled(),
    },
  });
});

/** POST /ai/assistant/ask { question, history, module, attachments: [{ name, type, data (base64) }] } */
export const assistantAsk = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const scope = moduleScope(body.module);
  const companyId = req.actingCompanyId || req.user.companyId || null;
  const question = String(body.question || '');
  // Every answer is saved in the person's conversation, so they can open it again later.
  const reply = async (answer) => {
    const files = (Array.isArray(body.attachments) ? body.attachments : []).map((f) => ({ name: String(f?.name || 'file').slice(0, 120), type: f?.type || null }));
    const conversationId = scope ? await saveTurn({ userId: req.user.id, companyId, module: scope, conversationId: body.conversationId, question, files, answer }).catch(() => null) : null;
    const { source, ...data } = answer;
    res.json({ success: true, data: { ...data, conversationId } });
  };

  // A suggested (quick) question is answered from its report: no Claude, no cost.
  if (body.quickId && !body.forceAi) {
    const quick = await quickAnswer(req, String(body.quickId), { module: body.module });
    if (quick) {
      await logActivity({
        userId: req.user.id, action: QUICK_ACTION, entity: 'AiAssistant', entityId: null, ipAddress: req.ip,
        metadata: { companyId, module: quick.module, rule: quick.rule, question: question.slice(0, 500) },
      });
      return reply({ answer: quick.answer, sources: quick.sources, caveats: quick.caveats, quick: true, source: 'QUICK' });
    }
  }

  // The same first question, asked recently by someone with the same access: the answer
  // already given, without calling Claude again. "Ask AI again" (forceAi) gets a fresh one.
  let key = null;
  if (scope && reusable({ question, history: body.history, attachments: body.attachments })) {
    key = reuseKey({ user: req.user, companyId, module: scope, tools: await allowedTools(req, scope), question });
    if (!body.forceAi) {
      const kept = await findReusable(key);
      if (kept) {
        await logActivity({
          userId: req.user.id, action: REUSED_ACTION, entity: 'AiAssistant', entityId: null, ipAddress: req.ip,
          metadata: { companyId, module: scope, question: question.slice(0, 500) },
        });
        return reply({ ...kept, cached: true, source: 'CACHED' });
      }
    }
  }

  if (!aiEnabled()) {
    throw new ApiError(503, 'The AI is not set up, so only the suggested questions can be answered here. Tap one of them.');
  }
  const out = await askAssistant(req, body.question, body.history, { module: body.module, attachments: body.attachments });
  await logActivity({
    userId: req.user.id, action: AUDIT_ACTION, entity: 'AiAssistant', entityId: null, ipAddress: req.ip,
    metadata: {
      companyId,
      module: out.module,
      question: question.slice(0, 1500),
      // The files themselves are not kept: only what was attached.
      attachments: out.attachments,
      toolCalls: out.toolCalls, sources: out.sources.map((s) => ({ n: s.n, tool: s.tool, period: s.period, link: s.link })),
      caveats: out.caveats, model: out.model, usage: out.usage,
    },
  });
  if (key) await keepAnswer(key, { module: scope, question, answer: out.answer, sources: out.sources, caveats: out.caveats, model: out.model });
  return reply({ answer: out.answer, sources: out.sources, caveats: out.caveats, source: 'AI' });
});

/* ── Chat history: the person's own conversations ───────────────────────── */

// GET /ai/assistant/conversations?module=
export const conversations = asyncHandler(async (req, res) => {
  const scope = moduleScope(req.query.module);
  if (!scope) return res.json({ success: true, data: [] });
  res.json({ success: true, data: await listConversations(req.user.id, scope) });
});

// GET /ai/assistant/conversations/:id
export const conversation = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await getConversation(req.user.id, String(req.params.id)) });
});

// DELETE /ai/assistant/conversations/:id
export const removeConversation = asyncHandler(async (req, res) => {
  await deleteConversation(req.user.id, String(req.params.id));
  res.json({ success: true, data: { deleted: true } });
});
