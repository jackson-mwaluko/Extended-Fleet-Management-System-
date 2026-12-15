import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({
  aiConversation: { findFirst: vi.fn(), create: vi.fn(async () => ({ id: 'new' })), update: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
  aiChatMessage: { createMany: vi.fn() },
  aiAnswerCache: { findUnique: vi.fn(), update: vi.fn(async () => ({})), upsert: vi.fn(), deleteMany: vi.fn() },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db }));

const M = await import('../src/services/ai/chatMemory.service.js');
beforeEach(() => vi.clearAllMocks());

describe('the assistant\'s memory', () => {
  it('compares questions ignoring case, spaces and the question mark', () => {
    expect(M.normalizeQuestion('  What is the  PROFIT this month?? ')).toBe('what is the profit this month');
    const base = { user: { id: 'u1', role: 'FINANCE_MANAGER' }, companyId: 'c1', module: 'finance', tools: ['b', 'a'] };
    expect(M.reuseKey({ ...base, question: 'Profit?' })).toBe(M.reuseKey({ ...base, tools: ['a', 'b'], question: 'profit' }));
  });

  it('shares answers only between people with the same company, role and reports; never for own-records roles', () => {
    const q = { companyId: 'c1', module: 'finance', tools: ['a'], question: 'profit' };
    expect(M.reuseKey({ ...q, user: { id: 'u1', role: 'FINANCE_MANAGER' } })).toBe(M.reuseKey({ ...q, user: { id: 'u2', role: 'FINANCE_MANAGER' } }));
    expect(M.reuseKey({ ...q, user: { id: 'u1', role: 'FINANCE_MANAGER' } })).not.toBe(M.reuseKey({ ...q, companyId: 'c2', user: { id: 'u1', role: 'FINANCE_MANAGER' } }));
    expect(M.reuseKey({ ...q, user: { id: 'u1', role: 'FINANCE_MANAGER' } })).not.toBe(M.reuseKey({ ...q, tools: ['a', 'b'], user: { id: 'u1', role: 'FINANCE_MANAGER' } }));
    expect(M.reuseKey({ ...q, user: { id: 'u1', role: 'TRANSPORT_COORDINATOR' } })).not.toBe(M.reuseKey({ ...q, user: { id: 'u2', role: 'TRANSPORT_COORDINATOR' } }));
  });

  it('reuses first questions only, without files', () => {
    expect(M.reusable({ question: 'profit' })).toBe(true);
    expect(M.reusable({ question: 'and last month?', history: [{ role: 'user', content: 'x' }] })).toBe(false);
    expect(M.reusable({ question: 'what is this?', attachments: [{ name: 'a.jpg' }] })).toBe(false);
  });

  it('keeps an answer for 6 hours, but never past midnight in Tanzania', () => {
    expect(M.reuseUntil(new Date('2026-12-16T05:00:00Z')).toISOString()).toBe('2026-12-16T11:00:00.000Z'); // 08:00 EAT + 6 h
    expect(M.reuseUntil(new Date('2026-12-16T19:00:00Z')).toISOString()).toBe('2026-12-16T21:00:00.000Z'); // 22:00 EAT → midnight
  });

  it('does not reuse an answer past its time', async () => {
    db.aiAnswerCache.findUnique.mockResolvedValue({ answer: 'x', expiresAt: new Date('2026-01-01T00:00:00Z'), createdAt: new Date() });
    expect(await M.findReusable('k', new Date('2026-01-02T00:00:00Z'))).toBeNull();
  });

  it('saves turns in the person\'s own conversation, or starts a new one', async () => {
    db.aiConversation.findFirst.mockResolvedValue(null); // someone else's id
    const id = await M.saveTurn({ userId: 'u1', module: 'finance', conversationId: 'not-mine', question: 'What is the profit this month?', answer: { answer: 'A', source: 'QUICK' } });
    expect(id).toBe('new');
    expect(db.aiConversation.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'u1', module: 'finance', title: 'What is the profit this month?' }) });
    const [q, a] = db.aiChatMessage.createMany.mock.calls[0][0].data;
    expect([q.role, a.role, a.source]).toEqual(['user', 'assistant', 'QUICK']);
    expect(a.createdAt > q.createdAt).toBe(true);
  });

  it('opens and deletes only the person\'s own conversations', async () => {
    db.aiConversation.findFirst.mockResolvedValue(null);
    await expect(M.getConversation('u1', 'c-other')).rejects.toMatchObject({ statusCode: 404 });
    db.aiConversation.deleteMany.mockResolvedValue({ count: 0 });
    await expect(M.deleteConversation('u1', 'c-other')).rejects.toMatchObject({ statusCode: 404 });
    expect(db.aiConversation.deleteMany).toHaveBeenCalledWith({ where: { id: 'c-other', userId: 'u1' } });
  });
});
