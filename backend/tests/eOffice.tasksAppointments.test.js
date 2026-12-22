import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = {
  officeAppointment: { findMany: vi.fn(), count: vi.fn() },
  officeMeeting: { findMany: vi.fn(() => Promise.resolve([])) },
  officeReservation: { findMany: vi.fn(() => Promise.resolve([])) },
  signDelegation: { findMany: vi.fn(() => Promise.resolve([])) },
  officeTask: { findUnique: vi.fn(), update: vi.fn() },
  officeTaskComment: { create: vi.fn() },
  employee: { findUnique: vi.fn(), findMany: vi.fn() },
  department: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
  $transaction: vi.fn(),
};
vi.mock('../src/config/prisma.js', () => ({ default: db }));
const notify = vi.fn(() => Promise.resolve(null));
vi.mock('../src/services/notification.service.js', () => ({ notify: (...a) => notify(...a) }));
vi.mock('../src/services/queue.js', () => ({ enqueueEmail: vi.fn(() => Promise.resolve()) }));
vi.mock('../src/utils/companyScope.js', () => ({ accessibleCompanyIds: vi.fn(async () => ['c1']), canAccessCompany: vi.fn(async () => true) }));

const { zonedInstant, zonedDay, dueFrom } = await import('../src/services/docCentre/office.shared.js');
const appts = await import('../src/services/docCentre/appointments.service.js');
const tasks = await import('../src/services/docCentre/tasks.service.js');

const settings = (over = {}) => ({
  userId: 'host', enabled: true, allowExternal: true, slotMinutes: 30, bufferMinutes: 0, minNoticeHours: 0, maxDaysAhead: 30,
  timezone: 'Africa/Dar_es_Salaam', weekly: { 1: [{ from: '09:00', to: '10:30' }] }, blocked: [], ...over,
});
// Monday 2027-01-04, 06:00 in Dar es Salaam (03:00 UTC).
const NOW = new Date('2027-01-04T03:00:00Z');

describe('office time', () => {
  it('turns office wall-clock time into the right instant (UTC+3)', () => {
    expect(zonedInstant('2027-01-04', '09:00').toISOString()).toBe('2027-01-04T06:00:00.000Z');
    expect(zonedDay(new Date('2027-01-04T21:30:00Z'))).toEqual({ date: '2027-01-05', weekday: 2, time: '00:30' });
  });
  it('reads a bare due date as the end of that office day', () => {
    expect(dueFrom('2027-01-04').toISOString()).toBe('2027-01-04T20:59:00.000Z');
    expect(dueFrom('')).toBeNull();
    expect(dueFrom(undefined)).toBeUndefined();
  });
});

describe('free slots', () => {
  beforeEach(() => { db.officeAppointment.findMany.mockReset().mockResolvedValue([]); });

  it('splits the weekly hours into slots, only on working days', async () => {
    const days = await appts.freeSlots(settings(), { from: '2027-01-04', days: 7, now: NOW });
    expect(days).toHaveLength(1);
    expect(days[0].date).toBe('2027-01-04');
    expect(days[0].slots.map((s) => s.time)).toEqual(['09:00', '09:30', '10:00']);
  });

  it('leaves out booked times (with the gap around them), days off and short notice', async () => {
    db.officeAppointment.findMany.mockResolvedValue([{ start: new Date('2027-01-04T06:30:00Z'), end: new Date('2027-01-04T07:00:00Z'), status: 'ACCEPTED' }]);
    let days = await appts.freeSlots(settings(), { from: '2027-01-04', days: 1, now: NOW });
    expect(days[0].slots.map((s) => s.time)).toEqual(['09:00', '10:00']);
    days = await appts.freeSlots(settings({ bufferMinutes: 15 }), { from: '2027-01-04', days: 1, now: NOW });
    expect(days).toEqual([]);
    db.officeAppointment.findMany.mockResolvedValue([]);
    expect(await appts.freeSlots(settings({ blocked: [{ from: '2027-01-04', to: '2027-01-04' }] }), { from: '2027-01-04', days: 1, now: NOW })).toEqual([]);
    days = await appts.freeSlots(settings({ minNoticeHours: 3.5 }), { from: '2027-01-04', days: 1, now: NOW });
    expect(days[0].slots.map((s) => s.time)).toEqual(['09:30', '10:00']);
  });

  it('a suggested new time holds its slot until it is answered', async () => {
    db.officeAppointment.findMany.mockResolvedValue([{ start: new Date('2027-01-05T06:00:00Z'), end: new Date('2027-01-05T06:30:00Z'), status: 'PROPOSED', proposedStart: new Date('2027-01-04T07:00:00Z'), proposedEnd: new Date('2027-01-04T07:30:00Z') }]);
    const days = await appts.freeSlots(settings(), { from: '2027-01-04', days: 1, now: NOW });
    expect(days[0].slots.map((s) => s.time)).toEqual(['09:00', '09:30']);
  });

  it('gives nothing when the person is not taking appointments', async () => {
    expect(await appts.freeSlots(settings({ enabled: false }), { from: '2027-01-04', now: NOW })).toEqual([]);
  });
});

describe('task rules', () => {
  const tx = { officeTask: { update: vi.fn(async ({ data }) => ({ id: 't1', title: 'Report', number: 'X/TSK/2027/0001', ...data })) }, officeTaskComment: { create: vi.fn() } };
  beforeEach(() => {
    notify.mockClear();
    db.$transaction.mockImplementation(async (fn) => fn(tx));
    db.employee.findUnique.mockResolvedValue(null);
    db.employee.findMany.mockResolvedValue([]);
    db.department.findMany.mockResolvedValue([]);
    db.user.findMany.mockResolvedValue([]);
    db.officeTask.findUnique.mockResolvedValue({ id: 't1', title: 'Report', status: 'TODO', progress: 0, assigneeId: 'staff', assignedById: 'boss', companyId: 'c1' });
  });

  it('only the assignee updates progress, and the giver is told when it is done', async () => {
    await expect(tasks.setStatus({ user: { id: 'boss', role: 'DEPARTMENT_MANAGER' } }, 't1', { status: 'DONE' })).rejects.toThrow(/person the task is for/);
    const out = await tasks.setStatus({ user: { id: 'staff', role: 'EMPLOYEE', firstName: 'Asha' } }, 't1', { status: 'DONE', note: 'Sent' });
    expect(out.status).toBe('DONE');
    expect(out.progress).toBe(100);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'boss', title: 'Task done' }));
  });

  it('only the giver cancels', async () => {
    await expect(tasks.setStatus({ user: { id: 'staff', role: 'EMPLOYEE' } }, 't1', { status: 'CANCELLED' })).rejects.toThrow(/who gave this task/);
    const out = await tasks.setStatus({ user: { id: 'boss', role: 'DEPARTMENT_MANAGER' } }, 't1', { status: 'CANCELLED' });
    expect(out.status).toBe('CANCELLED');
  });

  it('a manager team includes direct reports, their departments and their ladder roles', async () => {
    db.employee.findUnique.mockResolvedValue({ id: 'e-boss' });
    db.employee.findMany.mockImplementation(async ({ where }) => (where.managerId ? [{ userId: 'u1' }] : [{ userId: 'u2' }]));
    db.department.findMany.mockResolvedValue([{ id: 'd1' }]);
    db.user.findMany.mockImplementation(async ({ where }) => {
      if (where.role) return [{ id: 'u3' }];
      if (where.departmentId) return [{ id: 'u4' }, { id: 'boss' }];
      return where.id.in.map((id) => ({ id }));
    });
    const ids = await tasks.teamIds({ id: 'boss', role: 'FUEL_MANAGER' });
    expect(ids.sort()).toEqual(['u1', 'u2', 'u3', 'u4']);
  });
});

describe('sending for signing from the phone', () => {
  it('lays out a box for every signer, inside the page, on the last page by default', async () => {
    const { autoBoxes } = await import('../src/services/docCentre/signing.service.js');
    const steps = Array.from({ length: 7 }, (_x, i) => ({ action: ['SIGN', 'STAMP', 'SIGN_AND_STAMP'][i % 3] }));
    const boxes = autoBoxes(steps, 4);
    expect(boxes.every((b) => b.page === 4)).toBe(true);
    expect(boxes.filter((b) => b.kind === 'SIGNATURE').map((b) => b.i)).toEqual([0, 2, 3, 5, 6]);
    expect(boxes.filter((b) => b.kind === 'STAMP').map((b) => b.i)).toEqual([1, 2, 4, 5]);
    for (const b of boxes) {
      expect(b.x).toBeGreaterThanOrEqual(0); expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(1); expect(b.y + b.height).toBeLessThanOrEqual(1);
    }
    expect(autoBoxes([{ action: 'SIGN' }], 4, 'FIRST')[0].page).toBe(1);
  });

  it('turns a photo into a one-page PDF', async () => {
    const { asPdf } = await import('../src/services/docCentre/convert.js');
    const sharp = (await import('sharp')).default;
    const jpg = await sharp({ create: { width: 60, height: 90, channels: 3, background: '#ffffff' } }).jpeg().toBuffer();
    const pdf = await asPdf({ buffer: jpg, originalname: 'scan.jpg', mimetype: 'image/jpeg' });
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const { PDFDocument } = await import('pdf-lib');
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
  });
});
