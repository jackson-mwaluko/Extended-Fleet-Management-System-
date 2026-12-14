import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Fixes from the coverage-gap QA run (13 Dec 2026):
 *  1. tickets raised through the legacy ICT API (stored as unified issues) open, move and
 *     take comments on the legacy routes; ICT staff may move ICT issues, and only those;
 *  3. an asset handed to an employee is a personal notice they can see and open;
 *  4. a payroll period is built from its own fields (bad input is a 400, not a database
 *     error), and an asset's recipient may be given as a login or an HR employee record.
 * (2, the leave HR-stage permission, is covered in leave.permissions.test.js.)
 */
const P = vi.hoisted(() => ({}));
const unified = vi.hoisted(() => ({
  getReport: vi.fn(async (req, res) => res.json({ via: 'unified', id: req.params.id })),
  transitionReport: vi.fn(async (req, res) => res.json({ via: 'unified', body: req.body })),
  addComment: vi.fn(async (req, res) => res.status(201).json({ via: 'unified', body: req.body })),
}));
vi.mock('../src/config/prisma.js', () => ({ default: P }));
vi.mock('../src/controllers/sheq/reportController.js', () => unified);
vi.mock('../src/utils/companyScope.js', async (orig) => ({ ...(await orig()), ticketScopeWhere: vi.fn(async () => ({})), canAccessCompany: vi.fn(async () => true) }));

const legacy = await import('../src/controllers/legacyIctController.js');
const { notificationModule } = await import('../src/services/notificationVisibility.service.js');
const { periodInput } = await import('../src/controllers/payroll/runController.js');
const { resolveAssignee } = await import('../src/controllers/assignmentController.js');

const res = () => { const r = { statusCode: 200, body: null }; r.status = (c) => { r.statusCode = c; return r; }; r.json = (b) => { r.body = b; return r; }; return r; };
const run = async (handler, req) => { const r = res(); let error = null; await handler({ user: { id: 'tech', role: 'ICT_TECHNICIAN' }, body: {}, ...req }, r, (e) => { error = e; }); return { r, error }; };

beforeEach(() => {
  vi.clearAllMocks();
  for (const k of Object.keys(P)) delete P[k];
  P.ticket = { findFirst: vi.fn(async () => null) };
  P.serviceReport = { findUnique: vi.fn(async ({ where }) => (where.id === 'sr-ict' ? { id: 'sr-ict', serviceArea: 'ICT', responsibleArea: 'ICT' } : where.id === 'sr-sheq' ? { id: 'sr-sheq', serviceArea: 'SAFETY', responsibleArea: 'SAFETY' } : null)) };
});

describe('legacy ICT ticket routes on a ticket created as a unified issue', () => {
  it('detail, status and comments hand over to the unified issue', async () => {
    expect((await run(legacy.getTicket, { params: { id: 'sr-ict' } })).r.body).toEqual({ via: 'unified', id: 'sr-ict' });
    const moved = await run(legacy.updateTicket, { params: { id: 'sr-ict' }, body: { status: 'IN_PROGRESS' } });
    expect(moved.r.body).toEqual({ via: 'unified', body: { toStatus: 'IN_PROGRESS', reason: null } });
    const held = await run(legacy.updateTicket, { params: { id: 'sr-ict' }, body: { status: 'ON_HOLD', comment: 'Waiting for the vendor' } });
    expect(held.r.body.body).toEqual({ toStatus: 'WAITING_EXTERNAL', reason: 'Waiting for the vendor' });
    const c = await run(legacy.addComment, { params: { id: 'sr-ict' }, body: { body: 'Replaced the charger' } });
    expect(c.r).toMatchObject({ statusCode: 201, body: { via: 'unified', body: { body: 'Replaced the charger' } } });
  });

  it('other edits on a unified issue point to Issues; unknown and non-ICT ids stay 404', async () => {
    expect((await run(legacy.updateTicket, { params: { id: 'sr-ict' }, body: { priority: 'HIGH' } })).error?.message).toMatch(/managed in Issues/);
    expect((await run(legacy.getTicket, { params: { id: 'nope' } })).error?.statusCode).toBe(404);
    expect((await run(legacy.getTicket, { params: { id: 'sr-sheq' } })).error?.statusCode).toBe(404);
    expect(unified.getReport).not.toHaveBeenCalled();
  });
});

describe('notices about an employee\'s own assets', () => {
  it('My Assets is a personal page; the ICT pages stay ICT', () => {
    expect(notificationModule({ type: 'ASSET', link: '/assets' })).toBeNull();
    expect(notificationModule({ type: 'ASSET', link: '/assets?tab=mine' })).toBeNull();
    expect(notificationModule({ type: 'ASSET', link: '/assets/abc' })).toBe('ict');
    expect(notificationModule({ type: 'ASSET', link: '/assignments' })).toBe('ict');
  });
});

describe('payroll period input', () => {
  it('fills the code, name and dates from a year and month, ignoring unknown fields', () => {
    const p = periodInput({ year: 2027, month: 1, unexpected: 'x' });
    expect(p).toMatchObject({ name: 'Payroll 2027-01', frequency: 'MONTHLY', periodCode: '2027-01' });
    expect(p.startDate.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(p.endDate.toISOString().slice(0, 10)).toBe('2027-01-31');
    expect(Object.keys(p).sort()).toEqual(['endDate', 'frequency', 'name', 'payDate', 'periodCode', 'startDate']);
  });

  it('refuses bad input with a clear message instead of a database error', () => {
    expect(() => periodInput({})).toThrow(/period code/);
    expect(() => periodInput({ periodCode: '2027-01' })).toThrow(/start and end dates/);
    expect(() => periodInput({ periodCode: '2027-01', startDate: '2027-01-31', endDate: '2027-01-01' })).toThrow(/before the start/);
    expect(() => periodInput({ periodCode: '2027-01', startDate: 'soon', endDate: '2027-01-31' })).toThrow(/not a valid date/);
    expect(() => periodInput({ year: 2027, month: 13 })).toThrow(/not valid/);
    expect(() => periodInput({ periodCode: 'X', startDate: '2027-01-01', endDate: '2027-01-31', frequency: 'HOURLY' })).toThrow(/Frequency/);
  });
});

describe('who receives an asset', () => {
  beforeEach(() => {
    P.user = { findUnique: vi.fn(async ({ where }) => (where.id === 'user-1' ? { id: 'user-1' } : null)) };
    P.employee = { findUnique: vi.fn(async ({ where }) => ({ 'emp-1': { userId: 'user-1' }, 'emp-2': { userId: null } }[where.id] || null)) };
  });
  it('takes a login, or an HR employee record mapped to its login', async () => {
    expect(await resolveAssignee('user-1')).toBe('user-1');
    expect(await resolveAssignee('emp-1')).toBe('user-1');
  });
  it('explains an employee without a login and an unknown person', async () => {
    await expect(resolveAssignee('emp-2')).rejects.toThrow(/no login account/);
    await expect(resolveAssignee('ghost')).rejects.toThrow(/Person not found/);
    await expect(resolveAssignee('')).rejects.toThrow(/Choose who receives/);
  });
});
