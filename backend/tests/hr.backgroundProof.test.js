import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    employee: { findFirst: vi.fn() },
    employeeQualification: { findMany: vi.fn(), findUnique: vi.fn(), delete: vi.fn() },
    employeeCertification: { findMany: vi.fn(), findUnique: vi.fn() },
    employeeDocument: { create: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
    driverProfile: { findUnique: vi.fn() },
    employeeBankAccount: { findUnique: vi.fn(), update: vi.fn(async ({ data }) => ({ id: 'b1', ...data })) },
  },
}));
vi.mock('../src/utils/hrScope.js', () => ({ canAccessEmployee: vi.fn(async () => true), employeeScopeWhere: vi.fn(async () => ({})) }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn() }));
vi.mock('../src/services/storage.service.js', () => ({
  storePrivateFile: vi.fn(async () => ({ key: 'hr-document/proof.pdf', storage: 'local' })),
  storeFile: vi.fn(async () => ({ url: 'https://files.example/fleet-document/x.jpg', key: 'fleet-document/x.jpg' })),
  readPrivateFile: vi.fn(),
  deleteFile: vi.fn(async () => {}),
}));
vi.mock('../src/services/fleet/driverDocuments.service.js', () => ({ saveDriverDocument: vi.fn(async () => {}) }));
vi.mock('../src/services/fleet/driverDuplicate.service.js', () => ({ assertNoDuplicateDriver: vi.fn(async () => {}) }));

import prisma from '../src/config/prisma.js';
import * as storage from '../src/services/storage.service.js';
import { saveDriverDocument } from '../src/services/fleet/driverDocuments.service.js';
import { qualificationProof, qualifications, listIdPapers, uploadIdPaper, updateBankAccount } from '../src/controllers/employeeSubController.js';

const run = async (handler, req) => {
  const res = { status: vi.fn(() => res), json: vi.fn() };
  const next = vi.fn();
  await handler(req, res, next);
  return { res, error: next.mock.calls[0]?.[0] || null };
};
const user = { id: 'hr1', role: 'HR_MANAGER' };
const pdf = { buffer: Buffer.from('%PDF-1.4 test file'), originalname: 'degree.pdf', mimetype: 'application/pdf', size: 18 };
const inAYear = new Date(Date.now() + 365 * 86_400_000).toISOString();

beforeEach(() => {
  vi.clearAllMocks();
  prisma.employee.findFirst.mockResolvedValue({ id: 'e1', companyId: 'c1', staffType: 'STAFF' });
  prisma.employeeDocument.create.mockImplementation(async ({ data }) => ({ id: 'd1', createdAt: new Date(), ...data }));
});

describe('certificate scans on education records', () => {
  it('stores the scan privately and links it to the record', async () => {
    prisma.employeeQualification.findUnique.mockResolvedValue({ id: 'q1', employeeId: 'e1', qualification: 'BSc Logistics', institution: 'UDSM' });
    const { res, error } = await run(qualificationProof, { user, params: { id: 'e1', itemId: 'q1' }, file: pdf });
    expect(error).toBeNull();
    expect(storage.storePrivateFile).toHaveBeenCalledWith(expect.objectContaining({ bucket: 'hr-document' }));
    expect(prisma.employeeDocument.create.mock.calls[0][0].data).toMatchObject({ type: 'CERTIFICATE', title: 'BSc Logistics – UDSM', description: 'qualifications:q1', storageKey: 'hr-document/proof.pdf' });
    expect(res.json.mock.calls[0][0].data.fileUrl).toBe('/hr/employees/e1/documents/d1/file');
  });

  it('refuses a record of another employee and a file that is not a PDF or photo', async () => {
    prisma.employeeQualification.findUnique.mockResolvedValue({ id: 'q1', employeeId: 'other' });
    expect((await run(qualificationProof, { user, params: { id: 'e1', itemId: 'q1' }, file: pdf })).error.statusCode).toBe(404);
    prisma.employeeQualification.findUnique.mockResolvedValue({ id: 'q1', employeeId: 'e1', qualification: 'BSc' });
    const bad = { ...pdf, buffer: Buffer.from('MZ not a document at all') };
    expect((await run(qualificationProof, { user, params: { id: 'e1', itemId: 'q1' }, file: bad })).error.statusCode).toBe(400);
    expect(prisma.employeeDocument.create).not.toHaveBeenCalled();
  });

  it('lists each record with its newest scan', async () => {
    prisma.employeeQualification.findMany.mockResolvedValue([{ id: 'q1' }, { id: 'q2' }]);
    prisma.employeeDocument.findMany.mockResolvedValue([
      { id: 'new', description: 'qualifications:q1', storageKey: 'k1', fileName: 'b.pdf' },
      { id: 'old', description: 'qualifications:q1', storageKey: 'k0', fileName: 'a.pdf' },
    ]);
    const { res } = await run(qualifications.list, { user, params: { id: 'e1' } });
    const rows = res.json.mock.calls[0][0].data;
    expect(rows[0].document).toMatchObject({ id: 'new', fileUrl: '/hr/employees/e1/documents/new/file' });
    expect(rows[1].document).toBeNull();
  });

  it('takes the scan off the file when the record is removed', async () => {
    prisma.employeeQualification.findUnique.mockResolvedValue({ id: 'q1', employeeId: 'e1' });
    await run(qualifications.remove, { user, params: { id: 'e1', itemId: 'q1' } });
    expect(prisma.employeeDocument.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ description: 'qualifications:q1' }) }));
  });
});

describe('driving licence and passport on every employee', () => {
  it('lists both papers, optional for staff', async () => {
    prisma.employeeDocument.findMany.mockResolvedValue([{ id: 'p1', type: 'PASSPORT', title: 'Passport', storageKey: 'k', createdAt: new Date() }]);
    const { res } = await run(listIdPapers, { user, params: { id: 'e1' } });
    const [licence, passport] = res.json.mock.calls[0][0].data;
    expect(licence).toMatchObject({ key: 'DRIVING_LICENCE', document: null, requirement: { required: false } });
    expect(passport.document).toMatchObject({ id: 'p1' });
  });

  it('keeps a staff member’s licence in the private HR store', async () => {
    prisma.driverProfile.findUnique.mockResolvedValue(null);
    const { res, error } = await run(uploadIdPaper, { user, params: { id: 'e1', key: 'DRIVING_LICENCE' }, file: pdf, body: { number: 'DL-9', expiryDate: inAYear } });
    expect(error).toBeNull();
    expect(storage.storePrivateFile).toHaveBeenCalled();
    expect(storage.storeFile).not.toHaveBeenCalled();
    expect(saveDriverDocument).not.toHaveBeenCalled();
    expect(prisma.employeeDocument.create.mock.calls[0][0].data).toMatchObject({ type: 'OTHER', title: 'Driving licence', description: 'No. DL-9' });
    expect(res.json.mock.calls[0][0].fleetSynced).toBe(false);
  });

  it('sends a driver’s passport to the fleet profile too', async () => {
    prisma.employee.findFirst.mockResolvedValue({ id: 'e1', companyId: 'c1', staffType: 'DRIVER' });
    prisma.driverProfile.findUnique.mockResolvedValue({ id: 'dp1', companyId: 'c1', passportNumber: null });
    const { res } = await run(uploadIdPaper, { user, params: { id: 'e1', key: 'PASSPORT' }, file: pdf, body: { number: 'P-1', expiryDate: inAYear } });
    expect(storage.storeFile).toHaveBeenCalledWith(expect.objectContaining({ mediaType: 'fleet-document' }));
    expect(saveDriverDocument).toHaveBeenCalled();
    expect(res.json.mock.calls[0][0].fleetSynced).toBe(true);
  });

  it('needs the number and expiry, and refuses other paper kinds', async () => {
    expect((await run(uploadIdPaper, { user, params: { id: 'e1', key: 'PASSPORT' }, file: pdf, body: {} })).error.statusCode).toBe(400);
    expect((await run(uploadIdPaper, { user, params: { id: 'e1', key: 'CONTRACT_UPLOAD' }, file: pdf, body: {} })).error.statusCode).toBe(404);
    expect(prisma.employeeDocument.create).not.toHaveBeenCalled();
  });
});

describe('editing a bank account', () => {
  const acct = { id: 'b1', employeeId: 'e1', bankName: 'NMB Bank', accountName: 'Asha', accountNumber: '0152', verificationStatus: 'VERIFIED' };

  it('sends a changed account number back to payroll to be checked', async () => {
    prisma.employeeBankAccount.findUnique.mockResolvedValue(acct);
    await run(updateBankAccount, { user, params: { id: 'e1', accountId: 'b1' }, body: { accountNumber: '9999' } });
    expect(prisma.employeeBankAccount.update.mock.calls[0][0].data).toMatchObject({ accountNumber: '9999', verificationStatus: 'UNVERIFIED', verifiedAt: null });
  });

  it('keeps the check when only the branch changes, and refuses another employee’s account', async () => {
    prisma.employeeBankAccount.findUnique.mockResolvedValue(acct);
    await run(updateBankAccount, { user, params: { id: 'e1', accountId: 'b1' }, body: { branchName: 'Kariakoo' } });
    expect(prisma.employeeBankAccount.update.mock.calls[0][0].data.verificationStatus).toBeUndefined();
    prisma.employeeBankAccount.findUnique.mockResolvedValue({ ...acct, employeeId: 'other' });
    expect((await run(updateBankAccount, { user, params: { id: 'e1', accountId: 'b1' }, body: { branchName: 'X' } })).error.statusCode).toBe(404);
  });
});
