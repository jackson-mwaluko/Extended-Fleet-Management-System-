import { describe, it, expect, vi, beforeEach } from 'vitest';

const prisma = vi.hoisted(() => ({
  employee: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  employmentHistory: { create: vi.fn(async () => ({})) },
  employeeDocument: { findMany: vi.fn(async () => []), create: vi.fn() },
  driverProfile: { findUnique: vi.fn(async () => null) },
  onboardingTask: { findUnique: vi.fn(), findMany: vi.fn(async () => []), update: vi.fn(), createMany: vi.fn() },
  onboardingWorkflow: { findFirst: vi.fn(), create: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  offboardingWorkflow: { findFirst: vi.fn(), create: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock('../src/config/prisma.js', () => ({ default: prisma }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));
vi.mock('../src/utils/hrScope.js', () => ({ canAccessEmployee: vi.fn(async () => true), hrCompanyScopeWhere: vi.fn(async () => ({})) }));
vi.mock('../src/utils/companyScope.js', () => ({ canAccessCompany: vi.fn(async () => true) }));
const storage = vi.hoisted(() => ({
  storeFile: vi.fn(async () => ({ url: 'https://files.example/fleet-document/x.jpg', key: 'fleet-document/x.jpg' })),
  storePrivateFile: vi.fn(async () => ({ key: 'hr-document/y.pdf' })),
  deleteFile: vi.fn(),
}));
vi.mock('../src/services/storage.service.js', () => storage);
const fleet = vi.hoisted(() => ({ saveDriverDocument: vi.fn(), assertNoDuplicateDriver: vi.fn() }));
vi.mock('../src/services/fleet/driverDocuments.service.js', () => ({ saveDriverDocument: fleet.saveDriverDocument }));
vi.mock('../src/services/fleet/driverDuplicate.service.js', () => ({ assertNoDuplicateDriver: fleet.assertNoDuplicateDriver }));
const driverSync = vi.hoisted(() => vi.fn(async () => null));
vi.mock('../src/services/hr/employeeDriverStatus.service.js', () => ({ syncEmployeeDriverStatus: driverSync }));

import {
  isOverdue, checklistSeed, createOnboarding, createOffboarding, listOnboarding, onboardingTemplate, ONBOARDING_TARGET_DAYS,
  onboardingSeed, uploadOnboardingDocument, updateOnboardingTask, statusAfterOnboarding,
} from '../src/controllers/workflowController.js';
import { documentFileType, documentsByTask, canSkip, requirementFor } from '../src/services/hr/onboardingDocs.service.js';
import { ONBOARDING_TASKS } from '../src/services/hr.service.js';
import { createOnboardingSchema } from '../src/validators/hrSchemas.js';

const run = async (handler, req) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  let error = null;
  await handler({ user: { id: 'u1' }, query: {}, params: {}, body: {}, ...req }, res, (e) => { error = e; });
  return { res, error };
};

beforeEach(() => {
  vi.clearAllMocks();
  prisma.employee.findFirst.mockResolvedValue({ id: 'e1', companyId: 'c1', status: 'DRAFT' });
  prisma.onboardingWorkflow.findFirst.mockResolvedValue(null);
  prisma.offboardingWorkflow.findFirst.mockResolvedValue(null);
  prisma.onboardingWorkflow.create.mockImplementation(async ({ data }) => ({ id: 'w1', ...data }));
  prisma.offboardingWorkflow.create.mockImplementation(async ({ data }) => ({ id: 'w2', ...data }));
  prisma.$transaction.mockImplementation(async (fn) => fn(prisma));
});

describe('overdue', () => {
  const now = new Date('2026-12-10T08:00:00Z');
  it('is an open workflow past its due day', () => {
    expect(isOverdue({ status: 'IN_PROGRESS', targetCompletionDate: '2026-12-01' }, now)).toBe(true);
    expect(isOverdue({ status: 'IN_PROGRESS', targetCompletionDate: '2026-12-20' }, now)).toBe(false);
    expect(isOverdue({ status: 'COMPLETED', targetCompletionDate: '2026-12-01' }, now)).toBe(false);
    expect(isOverdue({ status: 'CANCELLED', lastWorkingDay: '2026-12-01' }, now)).toBe(false);
    expect(isOverdue({ status: 'IN_PROGRESS', lastWorkingDay: '2026-12-01' }, now)).toBe(true);
    expect(isOverdue({ status: 'IN_PROGRESS' }, now)).toBe(false);
  });
});

describe('checklist', () => {
  it('uses the defaults when nothing is picked', () => {
    const seed = checklistSeed(undefined, ONBOARDING_TASKS);
    expect(seed).toHaveLength(ONBOARDING_TASKS.length);
    expect(seed[0]).toMatchObject({ key: 'INFO_COLLECTION', sequence: 0, status: 'PENDING' });
  });

  it('keeps known keys, numbers custom items, drops blanks', () => {
    const seed = checklistSeed([{ key: 'BANK_DETAILS', title: 'Payroll & bank details' }, { title: '  ' }, { title: 'Safety induction' }, { key: 'HACK', title: 'Other' }], ONBOARDING_TASKS);
    expect(seed.map((t) => t.key)).toEqual(['BANK_DETAILS', 'CUSTOM_3', 'CUSTOM_4']);
    expect(seed.map((t) => t.sequence)).toEqual([0, 1, 2]);
  });

  it('refuses an oversized checklist', () => {
    const tasks = Array.from({ length: 41 }, (_, i) => ({ title: `Task ${i}` }));
    expect(createOnboardingSchema.body.safeParse({ employeeId: 'e1', tasks }).success).toBe(false);
    expect(createOnboardingSchema.body.safeParse({ employeeId: 'e1', tasks: tasks.slice(0, 3) }).success).toBe(true);
  });
});

describe('starting an onboarding', () => {
  it('gives two weeks by default, seeds the picked checklist and moves a draft employee on', async () => {
    const { res, error } = await run(createOnboarding, { body: { employeeId: 'e1', startDate: '2026-12-01T00:00:00.000Z', tasks: [{ title: 'Safety induction' }] } });
    expect(error).toBeNull();
    expect(res.statusCode).toBe(201);
    const { data } = prisma.onboardingWorkflow.create.mock.calls[0][0];
    expect(data.targetCompletionDate.toISOString()).toBe(new Date(Date.UTC(2026, 11, 1 + ONBOARDING_TARGET_DAYS)).toISOString());
    expect(data.tasks.create).toEqual([{ key: 'CUSTOM_1', title: 'Safety induction', sequence: 0, status: 'PENDING' }]);
    expect(prisma.employee.update).toHaveBeenCalledWith({ where: { id: 'e1' }, data: { status: 'ONBOARDING' } });
    expect(res.body.data).toHaveProperty('overdue');
  });

  it('refuses a second open onboarding for the same person', async () => {
    prisma.onboardingWorkflow.findFirst.mockResolvedValue({ id: 'old' });
    const { error } = await run(createOnboarding, { body: { employeeId: 'e1' } });
    expect(error?.statusCode).toBe(409);
    expect(prisma.onboardingWorkflow.create).not.toHaveBeenCalled();
  });

  it('refuses a new onboarding for someone already onboarded, but allows one after a cancelled run', async () => {
    prisma.onboardingWorkflow.findFirst.mockResolvedValue({ id: 'done', status: 'COMPLETED' });
    const { error } = await run(createOnboarding, { body: { employeeId: 'e1' } });
    expect(error?.statusCode).toBe(409);
    expect(error.message).toMatch(/already completed onboarding/);
    const { where } = prisma.onboardingWorkflow.findFirst.mock.calls[0][0];
    expect(where.status.in).toEqual(expect.arrayContaining(['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED']));
    expect(where.status.in).not.toContain('CANCELLED');
    expect(prisma.onboardingWorkflow.create).not.toHaveBeenCalled();
  });

  it('keeps the default checklist short', () => {
    expect(ONBOARDING_TASKS).toHaveLength(6);
    expect(new Set(ONBOARDING_TASKS.map((t) => t.key)).size).toBe(6);
  });

  it('refuses a target before the start', async () => {
    const { error } = await run(createOnboarding, { body: { employeeId: 'e1', startDate: '2026-12-10', targetCompletionDate: '2026-12-01' } });
    expect(error?.statusCode).toBe(400);
  });
});

describe('starting an offboarding', () => {
  it('refuses a last day before the notice', async () => {
    const { error } = await run(createOffboarding, { body: { employeeId: 'e1', noticeDate: '2026-12-10', lastWorkingDay: '2026-12-01' } });
    expect(error?.statusCode).toBe(400);
  });

  it('defaults the reason and the checklist', async () => {
    const { res } = await run(createOffboarding, { body: { employeeId: 'e1' } });
    expect(res.statusCode).toBe(201);
    const { data } = prisma.offboardingWorkflow.create.mock.calls[0][0];
    expect(data.reason).toBe('RESIGNATION');
    expect(data.tasks.create.length).toBeGreaterThan(5);
  });
});

describe('list and template', () => {
  it('flags overdue rows', async () => {
    prisma.onboardingWorkflow.findMany.mockResolvedValue([
      { id: 'a', status: 'IN_PROGRESS', targetCompletionDate: new Date('2020-01-01') },
      { id: 'b', status: 'COMPLETED', targetCompletionDate: new Date('2020-01-01') },
    ]);
    const { res } = await run(listOnboarding, {});
    expect(res.body.data.map((w) => w.overdue)).toEqual([true, false]);
  });

  it('serves the default checklist', async () => {
    const { res } = await run(onboardingTemplate, {});
    expect(res.body.data).toHaveLength(ONBOARDING_TASKS.length + 2);
    expect(res.body.data[0]).toMatchObject({ key: 'INFO_COLLECTION', title: 'Personal details & ID', driverOnly: false, document: { title: 'National ID' } });
    expect(res.body.data.filter((t) => t.driverOnly).map((t) => t.key)).toEqual(['DRIVING_LICENCE', 'PASSPORT']);
  });
});

const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(200)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200)]);

describe('documents a step asks for', () => {
  it('knows real PDFs and photos by their bytes', () => {
    expect(documentFileType(PDF)).toMatchObject({ ext: 'pdf' });
    expect(documentFileType(JPG)).toMatchObject({ ext: 'jpg' });
    expect(documentFileType(Buffer.from('MZ this is an exe file....'))).toBeNull();
  });

  it('matches a document to its step, newest first, and the licence by its title', () => {
    const tasks = [{ id: 't1', key: 'CONTRACT_UPLOAD' }, { id: 't2', key: 'DRIVING_LICENCE' }, { id: 't3', key: 'ORIENTATION' }];
    const docs = [
      { id: 'old', type: 'CONTRACT', title: 'Contract 2025', createdAt: '2025-01-01' },
      { id: 'new', type: 'CONTRACT', title: 'Contract', createdAt: '2026-12-01' },
      { id: 'cert', type: 'OTHER', title: 'Forklift certificate', createdAt: '2026-12-01' },
    ];
    expect(Object.fromEntries(Object.entries(documentsByTask(tasks, docs)).map(([k, v]) => [k, v.id]))).toEqual({ t1: 'new' });
    docs.push({ id: 'lic', type: 'OTHER', title: 'Driving licence', createdAt: '2026-12-02' });
    expect(documentsByTask(tasks, docs).t2.id).toBe('lic');
  });

  it('always gives drivers the licence and passport steps, and nobody else', () => {
    expect(onboardingSeed(undefined, 'DRIVER').slice(-2).map((t) => t.key)).toEqual(['DRIVING_LICENCE', 'PASSPORT']);
    expect(onboardingSeed([{ title: 'Induction' }], 'DRIVER').map((t) => t.key)).toEqual(['CUSTOM_1', 'DRIVING_LICENCE', 'PASSPORT']);
    expect(onboardingSeed(undefined, 'STAFF').some((t) => t.key === 'PASSPORT')).toBe(false);
    expect(onboardingSeed(undefined, 'STAFF')).toHaveLength(ONBOARDING_TASKS.length);
  });

  it('lets other staff hand in a licence or passport as optional steps', () => {
    const seed = onboardingSeed([{ key: 'CONTRACT_UPLOAD', title: 'Signed contract' }, { key: 'PASSPORT', title: 'Passport upload' }], 'STAFF');
    expect(seed.map((t) => t.key)).toEqual(['CONTRACT_UPLOAD', 'PASSPORT']);
    expect(canSkip('PASSPORT', 'STAFF')).toBe(true);
    expect(canSkip('PASSPORT', 'DRIVER')).toBe(false);
    expect(requirementFor('DRIVING_LICENCE', 'STAFF')).toMatchObject({ required: false, numberRequired: true, expiryRequired: true });
    expect(requirementFor('DRIVING_LICENCE', 'DRIVER').required).toBe(true);
  });
});

describe('uploading a step document', () => {
  const step = (key, extra = {}) => ({
    id: 't1', key, title: key, workflowId: 'w1',
    workflow: { id: 'w1', status: 'IN_PROGRESS', employeeId: 'e1', employee: { id: 'e1', companyId: 'c1', staffType: 'DRIVER' } },
    ...extra,
  });
  const upload = (body, file = { buffer: JPG, size: JPG.length, originalname: 'scan.jpg' }) =>
    run(uploadOnboardingDocument, { params: { id: 'w1', taskId: 't1' }, body, file });

  beforeEach(() => {
    prisma.employeeDocument.create.mockImplementation(async ({ data }) => ({ id: 'd1', createdAt: new Date(), ...data }));
    prisma.onboardingWorkflow.update.mockResolvedValue({ id: 'w1', employeeId: 'e1', status: 'IN_PROGRESS', tasks: [] });
  });

  it('saves a contract privately and ticks the step off', async () => {
    prisma.onboardingTask.findUnique.mockResolvedValue(step('CONTRACT_UPLOAD'));
    const { res, error } = await upload({}, { buffer: PDF, size: PDF.length, originalname: 'contract.pdf' });
    expect(error).toBeNull();
    expect(res.statusCode).toBe(201);
    expect(storage.storePrivateFile).toHaveBeenCalledWith(expect.objectContaining({ bucket: 'hr-document', mimeType: 'application/pdf' }));
    expect(prisma.employeeDocument.create.mock.calls[0][0].data).toMatchObject({ type: 'CONTRACT', storageKey: 'hr-document/y.pdf', fileUrl: '' });
    expect(prisma.onboardingTask.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'COMPLETED' }) }));
    expect(fleet.saveDriverDocument).not.toHaveBeenCalled();
  });

  it('sends a driver licence to the fleet profile and Compliance too', async () => {
    prisma.onboardingTask.findUnique.mockResolvedValue(step('DRIVING_LICENCE'));
    prisma.driverProfile.findUnique.mockResolvedValue({ id: 'dp1', companyId: 'c1', licenceNumber: null });
    const { res, error } = await upload({ number: 'DL-12345', expiryDate: '2030-01-01' });
    expect(error).toBeNull();
    expect(res.body.fleetSynced).toBe(true);
    expect(storage.storeFile).toHaveBeenCalledWith(expect.objectContaining({ mediaType: 'fleet-document' }));
    expect(fleet.assertNoDuplicateDriver).toHaveBeenCalledWith('c1', { licenceNumber: 'DL-12345' }, 'dp1');
    expect(fleet.saveDriverDocument).toHaveBeenCalledWith(expect.objectContaining({ id: 'dp1' }), 'DRIVING_LICENCE',
      expect.objectContaining({ number: 'DL-12345', fileKey: 'fleet-document/x.jpg' }), 'u1');
    expect(prisma.employeeDocument.create.mock.calls[0][0].data).toMatchObject({ title: 'Driving licence', description: 'No. DL-12345' });
  });

  it('needs the number and an expiry that has not passed', async () => {
    prisma.onboardingTask.findUnique.mockResolvedValue(step('PASSPORT'));
    expect((await upload({ expiryDate: '2030-01-01' })).error?.message).toMatch(/number/);
    expect((await upload({ number: 'P1' })).error?.message).toMatch(/expiry/);
    expect((await upload({ number: 'P1', expiryDate: '2020-01-01' })).error?.message).toMatch(/expired/);
    expect(storage.storeFile).not.toHaveBeenCalled();
  });

  it('refuses a file that is not a PDF or photo', async () => {
    prisma.onboardingTask.findUnique.mockResolvedValue(step('CONTRACT_UPLOAD'));
    const bad = Buffer.from('MZ............................');
    expect((await upload({}, { buffer: bad, size: bad.length, originalname: 'contract.pdf' })).error?.message).toMatch(/PDF or a photo/);
  });

  it('removes the stored file when saving fails', async () => {
    prisma.onboardingTask.findUnique.mockResolvedValue(step('DRIVING_LICENCE'));
    prisma.driverProfile.findUnique.mockResolvedValue({ id: 'dp1', companyId: 'c1', licenceNumber: 'DL-1' });
    fleet.saveDriverDocument.mockRejectedValueOnce(new Error('db down'));
    const { error } = await upload({ number: 'DL-1', expiryDate: '2030-01-01' });
    expect(error?.message).toBe('db down');
    expect(storage.deleteFile).toHaveBeenCalledWith('fleet-document/x.jpg');
  });

  it('will not tick a paper step without its document, nor skip a driver licence', async () => {
    prisma.onboardingTask.findUnique.mockResolvedValue(step('CONTRACT_UPLOAD'));
    const ticked = await run(updateOnboardingTask, { params: { id: 'w1', taskId: 't1' }, body: { status: 'COMPLETED' } });
    expect(ticked.error?.message).toMatch(/Upload the employment contract first/);
    prisma.onboardingTask.findUnique.mockResolvedValue(step('DRIVING_LICENCE'));
    const skipped = await run(updateOnboardingTask, { params: { id: 'w1', taskId: 't1' }, body: { status: 'SKIPPED' } });
    expect(skipped.error?.message).toMatch(/cannot be skipped/);
    expect(prisma.onboardingTask.update).not.toHaveBeenCalled();
  });
});

describe('finishing onboarding', () => {
  it('makes the new hire Active, or Probation while probation runs', () => {
    const now = new Date('2026-12-11');
    expect(statusAfterOnboarding({ status: 'ONBOARDING' }, now)).toBe('ACTIVE');
    expect(statusAfterOnboarding({ status: 'ONBOARDING', probationEndDate: '2027-03-01' }, now)).toBe('PROBATION');
    expect(statusAfterOnboarding({ status: 'ONBOARDING', probationEndDate: '2026-01-01' }, now)).toBe('ACTIVE');
    expect(statusAfterOnboarding({ status: 'SUSPENDED' }, now)).toBeNull();
  });

  it('catches up an onboarding finished earlier: status and start date', async () => {
    const start = new Date('2026-12-10');
    prisma.onboardingWorkflow.findMany.mockResolvedValue([
      { id: 'w9', employeeId: 'e9', status: 'COMPLETED', startDate: start, tasks: [], employee: { id: 'e9', status: 'ONBOARDING', employmentStartDate: null } },
    ]);
    prisma.employee.findUnique.mockResolvedValue({ id: 'e9', status: 'ONBOARDING', probationEndDate: null, employmentStartDate: null });
    const { res } = await run(listOnboarding, {});
    expect(prisma.employee.update).toHaveBeenCalledWith({ where: { id: 'e9' }, data: { status: 'ACTIVE', employmentStartDate: start } });
    expect(driverSync).toHaveBeenCalledWith('e9', expect.objectContaining({ reason: 'Onboarding completed' }));
    expect(res.body.data[0].employee.status).toBe('ACTIVE');
  });

  it('leaves someone alone while they have another onboarding open', async () => {
    prisma.onboardingWorkflow.findMany.mockResolvedValue([
      { id: 'w1', employeeId: 'e9', status: 'IN_PROGRESS', tasks: [], employee: { id: 'e9', status: 'ONBOARDING' } },
      { id: 'w0', employeeId: 'e9', status: 'COMPLETED', tasks: [], employee: { id: 'e9', status: 'ONBOARDING' } },
    ]);
    await run(listOnboarding, {});
    expect(prisma.employee.update).not.toHaveBeenCalled();
  });
});
