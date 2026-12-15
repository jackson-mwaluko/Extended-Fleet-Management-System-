/*
 * The assistant's memory:
 *
 *  - Chat history: each person's conversations, per module, saved so they can
 *    be opened again (only the person who had the conversation sees it).
 *  - Answer reuse: an AI answer is kept for a few hours (never past midnight
 *    in Tanzania), and the same question from someone with the same access is
 *    answered with it instead of calling the AI again: no cost, not counted
 *    towards the daily limit. Only first questions without files are reused
 *    (a follow-up depends on the conversation). People whose reports show only
 *    their own records get only their own answers back.
 */
import crypto from 'node:crypto';
import prisma from '../../config/prisma.js';
import ApiError from '../../utils/ApiError.js';

export const REUSE_HOURS = 6;
// Roles whose reports are limited to their own trucks, team or records: their answers are not shared.
const OWN_RECORDS_ROLES = new Set(['TRANSPORT_COORDINATOR', 'DRIVER', 'DEPARTMENT_MANAGER', 'EMPLOYEE']);
const MAX_TITLE = 80;

/* ── Answer reuse ────────────────────────────────────────────────────────── */

/** A question as compared for reuse: lower case, single spaces, no trailing punctuation (pure). */
export function normalizeQuestion(q) {
  return String(q || '').toLowerCase().normalize('NFKC').replace(/[“”"']/g, '').replace(/\s+/g, ' ').replace(/[\s?!.,;:]+$/g, '').trim();
}

/** May this question's answer be reused (pure)? First questions only, without files. */
export const reusable = ({ question, history = [], attachments = null }) => !!normalizeQuestion(question) && !(history?.length) && !(attachments?.length);

/** The key two people share an answer under: same company, module, role, reports and question (pure). */
export function reuseKey({ user, companyId, module, tools = [], question }) {
  const who = OWN_RECORDS_ROLES.has(user?.role) ? `user:${user.id}` : `role:${user?.role}`;
  const raw = [companyId || '-', module, who, [...tools].sort().join(','), normalizeQuestion(question)].join('|');
  return crypto.createHash('sha256').update(raw).digest('hex');
}

/** When a kept answer stops being used: in REUSE_HOURS, or at midnight in Tanzania if sooner (pure). */
export function reuseUntil(now = new Date()) {
  const eat = new Date(now.getTime() + 3 * 3600_000);
  const midnight = new Date(Date.UTC(eat.getUTCFullYear(), eat.getUTCMonth(), eat.getUTCDate() + 1) - 3 * 3600_000);
  return new Date(Math.min(now.getTime() + REUSE_HOURS * 3600_000, midnight.getTime()));
}

/** The kept answer for this key, or null. Counts the reuse. */
export async function findReusable(key, now = new Date()) {
  const row = await prisma.aiAnswerCache.findUnique({ where: { key } }).catch(() => null);
  if (!row || row.expiresAt <= now) return null;
  await prisma.aiAnswerCache.update({ where: { key }, data: { hits: { increment: 1 } } }).catch(() => {});
  return { answer: row.answer, sources: row.sources || [], caveats: row.caveats || [], answeredAt: row.createdAt };
}

/** Keep an AI answer to reuse (replacing an older one). */
export async function keepAnswer(key, { module, question, answer, sources, caveats, model }, now = new Date()) {
  const data = { module, question: String(question).slice(0, 1500), answer, sources: sources || [], caveats: caveats || [], model: model || null, hits: 0, createdAt: now, expiresAt: reuseUntil(now) };
  await prisma.aiAnswerCache.upsert({ where: { key }, create: { key, ...data }, update: data }).catch(() => {});
  // Tidy up: answers past their time are no longer used.
  if (Math.random() < 0.05) await prisma.aiAnswerCache.deleteMany({ where: { expiresAt: { lt: now } } }).catch(() => {});
}

/* ── Chat history ────────────────────────────────────────────────────────── */

const title = (q) => { const t = String(q || '').replace(/\s+/g, ' ').trim(); return t.length > MAX_TITLE ? `${t.slice(0, MAX_TITLE - 1)}…` : t || 'Conversation'; };

/**
 * Save a question and its answer in the person's conversation (a new one when
 * none is given or it is not theirs). Returns the conversation id.
 */
export async function saveTurn({ userId, companyId, module, conversationId, question, files = [], answer }) {
  let id = conversationId ? String(conversationId) : null;
  if (id) {
    const own = await prisma.aiConversation.findFirst({ where: { id, userId, module }, select: { id: true } });
    if (!own) id = null;
  }
  if (!id) id = (await prisma.aiConversation.create({ data: { userId, companyId: companyId || null, module, title: title(question) } })).id;
  const at = Date.now();
  await prisma.aiChatMessage.createMany({ data: [
    { conversationId: id, role: 'user', content: String(question || ''), files: files.length ? files : undefined, createdAt: new Date(at) },
    // A millisecond later, so the answer always reads after its question.
    { conversationId: id, role: 'assistant', content: answer.answer, sources: answer.sources || [], caveats: answer.caveats || [], source: answer.source || 'AI', createdAt: new Date(at + 1) },
  ] });
  await prisma.aiConversation.update({ where: { id }, data: { updatedAt: new Date() } });
  return id;
}

/** The person's recent conversations in a module, newest first. */
export async function listConversations(userId, module, { limit = 30 } = {}) {
  const rows = await prisma.aiConversation.findMany({
    where: { userId, module }, orderBy: { updatedAt: 'desc' }, take: Math.min(Number(limit) || 30, 100),
    select: { id: true, title: true, createdAt: true, updatedAt: true, _count: { select: { messages: true } } },
  });
  return rows.map((r) => ({ id: r.id, title: r.title, createdAt: r.createdAt, updatedAt: r.updatedAt, questions: Math.ceil(r._count.messages / 2) }));
}

/** One of the person's conversations with its messages. */
export async function getConversation(userId, id) {
  const c = await prisma.aiConversation.findFirst({ where: { id, userId }, include: { messages: { orderBy: { createdAt: 'asc' } } } });
  if (!c) throw ApiError.notFound('Conversation not found');
  return {
    id: c.id, module: c.module, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt,
    messages: c.messages.map((m) => ({ role: m.role, content: m.content, sources: m.sources || [], caveats: m.caveats || [], files: m.files || [], source: m.source || null, at: m.createdAt })),
  };
}

/** Delete one of the person's conversations. */
export async function deleteConversation(userId, id) {
  const { count } = await prisma.aiConversation.deleteMany({ where: { id, userId } });
  if (!count) throw ApiError.notFound('Conversation not found');
}
