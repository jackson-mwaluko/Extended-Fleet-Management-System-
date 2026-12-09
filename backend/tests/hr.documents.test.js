import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    employee: { findFirst: vi.fn() },
    employeeDocument: { create: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() },
  },
}));
vi.mock('../src/utils/hrScope.js', () => ({ canAccessEmployee: vi.fn(async () => true), employeeScopeWhere: vi.fn(async () => ({})) }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn() }));
vi.mock('../src/services/storage.service.js', () => ({
  PRIVATE_BUCKETS: new Set(['hr-document']),
  storePrivateFile: vi.fn(async () => ({ key: 'hr-document/123-abc.pdf', storage: 'local' })),
  readPrivateFile: vi.fn(async () => Buffer.from('%PDF-1.4')),
}));

import prisma from '../src/config/prisma.js';
import { canAccessEmployee } from '../src/utils/hrScope.js';
import { storePrivateFile, readPrivateFile } from '../src/services/storage.service.js';
import { addDocument, listDocuments, downloadDocument } from '../src/controllers/employeeSubController.js';
import { serveLocalFile } from '../src/controllers/filesController.js';

const run = async (handler, req) => {
  const res = { status: vi.fn(() => res), json: vi.fn(), setHeader: vi.fn(), send: vi.fn() };
  const next = vi.fn();
  await handler(req, res, next);
  return { res, next };
};
const user = { id: 'hr1', role: 'HR_MANAGER' };
const file = { buffer: Buffer.from('x'), originalname: 'contract.pdf', mimetype: 'application/pdf', size: 1 };

beforeEach(() => {
  vi.clearAllMocks();
  prisma.employee.findFirst.mockResolvedValue({ id: 'e1', companyId: 'c1' });
});

describe('employee documents', () => {
  it('requires a file', async () => {
    const { next } = await run(addDocument, { user, params: { id: 'e1' }, body: { title: 'Contract' } });
    expect(next.mock.calls[0][0].statusCode).toBe(400);
    expect(storePrivateFile).not.toHaveBeenCalled();
  });

  it('stores the file privately and never returns its storage key', async () => {
    prisma.employeeDocument.create.mockImplementation(async ({ data }) => ({ id: 'd1', ...data }));
    const { res } = await run(addDocument, { user, params: { id: 'e1' }, file, body: { title: 'Contract', type: 'CONTRACT', expiresAt: '2027-01-31' } });
    expect(storePrivateFile).toHaveBeenCalledWith(expect.objectContaining({ bucket: 'hr-document', originalName: 'contract.pdf' }));
    const saved = prisma.employeeDocument.create.mock.calls[0][0].data;
    expect(saved).toMatchObject({ storageKey: 'hr-document/123-abc.pdf', fileUrl: '', fileName: 'contract.pdf', type: 'CONTRACT' });
    expect(saved.expiresAt).toEqual(new Date('2027-01-31'));
    const out = res.json.mock.calls[0][0].data;
    expect(out.storageKey).toBeUndefined();
    expect(out).toMatchObject({ hasFile: true, fileUrl: '/hr/employees/e1/documents/d1/file' });
  });

  it('lists documents with download links only', async () => {
    prisma.employeeDocument.findMany.mockResolvedValue([{ id: 'd1', storageKey: 'hr-document/a.pdf', fileUrl: '' }]);
    const { res } = await run(listDocuments, { user, params: { id: 'e1' } });
    expect(res.json.mock.calls[0][0].data).toEqual([{ id: 'd1', fileUrl: '/hr/employees/e1/documents/d1/file', hasFile: true, storageKey: undefined }]);
  });

  it('streams the file to an allowed viewer, uncached', async () => {
    prisma.employeeDocument.findFirst.mockResolvedValue({ id: 'd1', storageKey: 'hr-document/a.pdf', fileName: 'contract.pdf', mimeType: 'application/pdf' });
    const { res } = await run(downloadDocument, { user, params: { id: 'e1', docId: 'd1' }, query: {} });
    expect(readPrivateFile).toHaveBeenCalledWith('hr-document/a.pdf');
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
    expect(res.send).toHaveBeenCalledWith(Buffer.from('%PDF-1.4'));
  });

  it('hides another scope’s employee files as not found', async () => {
    canAccessEmployee.mockResolvedValueOnce(false);
    const { next, res } = await run(downloadDocument, { user, params: { id: 'e1', docId: 'd1' }, query: {} });
    expect(next.mock.calls[0][0].statusCode).toBe(404);
    expect(res.send).not.toHaveBeenCalled();
    expect(readPrivateFile).not.toHaveBeenCalled();
  });

  it('refuses to serve the private HR bucket through the public file route', async () => {
    const { next, res } = await run(serveLocalFile, { params: { bucket: 'hr-document', filename: 'a.pdf' } });
    expect(next.mock.calls[0][0].statusCode).toBe(404);
    expect(res.send).not.toHaveBeenCalled();
  });
});

describe('expiring documents queue', () => {
  it('scopes by the caller and flags expired rows', async () => {
    const { listExpiringDocuments } = await import('../src/controllers/employeeSubController.js');
    const { employeeScopeWhere } = await import('../src/utils/hrScope.js');
    employeeScopeWhere.mockResolvedValue({ companyId: { in: ['c1'] } });
    prisma.employeeDocument.findMany.mockResolvedValue([
      { id: 'd1', title: 'Work permit', storageKey: 'hr-document/a.pdf', expiresAt: new Date(Date.now() - 86_400_000), employee: { id: 'e1' } },
    ]);
    const { res } = await run(listExpiringDocuments, { user, query: { days: '30' } });
    const where = prisma.employeeDocument.findMany.mock.calls[0][0].where;
    expect(where.employee.AND[0]).toEqual({ companyId: { in: ['c1'] } });
    expect(res.json.mock.calls[0][0].data[0]).toMatchObject({ id: 'd1', expired: true, fileUrl: '/hr/employees/e1/documents/d1/file', storageKey: undefined });
  });
});
