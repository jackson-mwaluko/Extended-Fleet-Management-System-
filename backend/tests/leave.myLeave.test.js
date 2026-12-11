import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    employee: { findFirst: vi.fn() },
    leaveType: { findFirst: vi.fn() },
    leaveBalance: { findUnique: vi.fn() },
    leaveRequest: { findFirst: vi.fn(), create: vi.fn(), findMany: vi.fn(), update: vi.fn(), findUnique: vi.fn(), count: vi.fn(async () => 44) },
    $transaction: vi.fn(),
  },
}));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn() }));
vi.mock('../src/services/hr/leaveFleetSync.service.js', () => ({ syncDriverLeaveSoon: vi.fn() }));
vi.mock('../src/services/fleet/handover.service.js', () => ({ createLeaveHandoverDraft: vi.fn() }));
vi.mock('../src/services/storage.service.js', () => ({
  storePrivateFile: vi.fn(async () => ({ key: 'hr-document/123-abc.pdf' })),
  readPrivateFile: vi.fn(async () => Buffer.from('%PDF')),
}));
vi.mock('../src/services/leaveCalc.service.js', () => ({
  calculateLeave: vi.fn(async () => ({ totalDays: 4, days: [{ date: '2026-12-25', isHoliday: true, holidayName: 'Christmas' }] })),
}));
vi.mock('../src/services/leavePolicy.service.js', () => ({
  resolvePolicy: vi.fn(async () => ({ id: 'pol', requiresDocument: true, documentRequiredAfterDays: 0, entitledDays: 0 })),
  checkStaticEligibility: vi.fn(() => []),
}));
vi.mock('../src/utils/leaveScope.js', async (orig) => ({ ...(await orig()), leaveRequestScopeWhere: vi.fn(async () => ({})) }));
vi.mock('../src/services/leaveBalance.service.js', () => ({ recomputeBalance: vi.fn(), leaveYearOf: () => 2026 }));

import prisma from '../src/config/prisma.js';
import { applyLeave, uploadAttachment, previewLeave, downloadAttachment, attachmentToken } from '../src/controllers/leaveRequestController.js';

const user = { id: 'u1', role: 'EMPLOYEE' };
const call = (handler, req) => new Promise((resolve) => {
  const res = {
    statusCode: 200, headers: {}, status(c) { this.statusCode = c; return this; }, setHeader(k, v) { this.headers[k] = v; },
    json(b) { resolve({ res: this, body: b }); return this; }, send(b) { resolve({ res: this, sent: b }); return this; },
  };
  handler({ user, params: {}, body: {}, query: {}, ...req }, res, (err) => resolve({ err }));
});
const day = (offset) => new Date(Date.now() + 3 * 3600000 + offset * 86400000).toISOString().slice(0, 10);

beforeEach(() => {
  vi.clearAllMocks();
  prisma.employee.findFirst.mockResolvedValue({ id: 'e1', companyId: 'c1', userId: 'u1' });
  prisma.leaveType.findFirst.mockResolvedValue({ id: 't1', name: 'Sick Leave' });
  prisma.leaveRequest.findMany.mockResolvedValue([]);
});

describe('leave attachments', () => {
  it('stores the file privately and returns a token bound to the uploader', async () => {
    const { res, body } = await call(uploadAttachment, { file: { originalname: 'note.pdf', size: 2000, buffer: Buffer.from('x'), mimetype: 'application/pdf' } });
    expect(res.statusCode).toBe(201);
    expect(body.data).toMatchObject({ key: 'hr-document/123-abc.pdf', name: 'note.pdf' });
    expect(body.data.token).toBe(attachmentToken('u1', 'hr-document/123-abc.pdf'));
    expect(attachmentToken('u2', 'hr-document/123-abc.pdf')).not.toBe(body.data.token);
  });

  it('refuses big or unsupported files', async () => {
    expect((await call(uploadAttachment, { file: { originalname: 'big.pdf', size: 11 * 1024 * 1024, buffer: Buffer.from('') } })).err.message).toMatch(/10 MB/);
    expect((await call(uploadAttachment, { file: { originalname: 'x.exe', size: 10, buffer: Buffer.from('') } })).err.message).toMatch(/PDF, JPG or PNG/);
  });

  it("will not attach a file someone else uploaded", async () => {
    const { err } = await call(applyLeave, { body: { leaveTypeId: 't1', startDate: day(1), endDate: day(2), supportingDocKey: 'hr-document/other.pdf', supportingDocToken: attachmentToken('u2', 'hr-document/other.pdf') } });
    expect(err?.statusCode || err?.status).toBe(400);
    expect(prisma.leaveRequest.create).not.toHaveBeenCalled();
  });

  it('counts a verified upload as the supporting document and links it to the request', async () => {
    prisma.leaveRequest.create.mockResolvedValue({ id: 'r1', leaveTypeId: 't1' });
    prisma.leaveRequest.findUnique.mockResolvedValue({ id: 'r1' });
    const key = 'hr-document/123-abc.pdf';
    const { err } = await call(applyLeave, { body: { leaveTypeId: 't1', startDate: day(1), endDate: day(2), submit: false, supportingDocName: 'note.pdf', supportingDocKey: key, supportingDocToken: attachmentToken('u1', key) } });
    expect(err).toBeUndefined();
    expect(prisma.leaveRequest.create.mock.calls[0][0].data).toMatchObject({ supportingDocKey: key, supportingDocUrl: null });
    expect(prisma.leaveRequest.update).toHaveBeenCalledWith({ where: { id: 'r1' }, data: { supportingDocUrl: '/leave/requests/r1/attachment' } });
  });

  it('still asks for a document when the policy needs one and nothing is attached', async () => {
    const { err } = await call(applyLeave, { body: { leaveTypeId: 't1', startDate: day(1), endDate: day(2) } });
    expect(err.message).toMatch(/supporting document is required/);
  });

  it('serves the attachment to people who can see the request', async () => {
    prisma.leaveRequest.findFirst.mockResolvedValue({ id: 'r1', supportingDocKey: 'hr-document/123-abc.pdf', supportingDocName: 'note.pdf' });
    const { res, sent } = await call(downloadAttachment, { params: { id: 'r1' } });
    expect(res.headers['Content-Type']).toBe('application/pdf');
    expect(sent.toString()).toBe('%PDF');
  });
});

describe('leave preview', () => {
  it('returns the working days, holidays in the range and the balance left', async () => {
    prisma.leaveBalance.findUnique.mockResolvedValue({ available: '14' });
    const { body } = await call(previewLeave, { body: { leaveTypeId: 't1', startDate: '2026-12-22', endDate: '2026-12-26' } });
    expect(body.data).toMatchObject({ totalDays: 4, available: 14, holidays: [{ date: '2026-12-25', name: 'Christmas' }] });
  });
});
