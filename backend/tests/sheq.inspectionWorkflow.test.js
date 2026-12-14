import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => {
  const db = {
    inspection: { findUnique: vi.fn(), update: vi.fn() },
    inspectionFinding: { findUnique: vi.fn(), update: vi.fn() },
    serviceReport: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    correctiveAction: { findFirst: vi.fn(), create: vi.fn() },
    // The action's owner must be an active user of the company (referenceValidation.service).
    user: { findFirst: vi.fn(async ({ where }) => (where.id === 'outsider' ? null : { id: where.id })) },
    // Row locks and interactive transactions run against the same mock.
    $executeRaw: vi.fn(async () => 1),
    $transaction: vi.fn(async (work) => work(db)),
  };
  return { default: db };
});
vi.mock('../src/utils/companyScope.js', () => ({ canAccessCompany: vi.fn(), accessibleCompanyIds: vi.fn() }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async () => {}) }));
vi.mock('../src/services/sheq/report.service.js', () => ({ nextReportNumber: vi.fn(async () => 'SR-2026-000001') }));
vi.mock('../src/services/sheq/investigation.service.js', () => ({ nextActionNumber: vi.fn(async () => 'CA-2026-000001') }));

import prisma from '../src/config/prisma.js';
import { canAccessCompany } from '../src/utils/companyScope.js';
import { normaliseFindings, priorityForSeverity } from '../src/services/sheq/risk.service.js';
import { completeInspection, raiseFindingAction } from '../src/controllers/sheq/riskController.js';

// asyncHandler resolves to undefined and hands any thrown error to next().
async function call(handler, req) {
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  let error = null;
  await handler({ user: { id: 'u1', role: 'SHEQ_OFFICER' }, body: {}, ip: '::1', ...req }, res, (e) => { error = e; });
  return { res, error };
}

beforeEach(() => {
  vi.clearAllMocks();
  canAccessCompany.mockResolvedValue(true);
});

describe('normaliseFindings', () => {
  it('maps checklist rows and treats unknown results as N/A', () => {
    const [a, b] = normaliseFindings([
      { itemText: ' Fire extinguisher charged ', result: 'FAIL', severity: 'SERIOUS', photoKey: 'k1', dueDate: '2026-11-01' },
      { itemText: 'Exits clear', result: 'MAYBE', severity: 'HUGE' },
    ]);
    expect(a).toMatchObject({ itemText: 'Fire extinguisher charged', result: 'FAIL', severity: 'SERIOUS', photoKey: 'k1' });
    expect(a.dueDate).toBeInstanceOf(Date);
    expect(b).toMatchObject({ result: 'NOT_APPLICABLE', severity: null, photoKey: null, dueDate: null });
  });
  it('tolerates a missing list', () => {
    expect(normaliseFindings(undefined)).toEqual([]);
  });
});

describe('priorityForSeverity', () => {
  it('maps severity to CAPA priority', () => {
    expect(priorityForSeverity('CRITICAL')).toBe('CRITICAL');
    expect(priorityForSeverity('SERIOUS')).toBe('HIGH');
    expect(priorityForSeverity('MINOR')).toBe('LOW');
    expect(priorityForSeverity(undefined)).toBe('MEDIUM');
  });
});

describe('PATCH /sheq/inspections/:id/complete', () => {
  it('scores the checklist and completes a scheduled inspection', async () => {
    prisma.inspection.findUnique.mockResolvedValue({ id: 'i1', companyId: 'c1', status: 'SCHEDULED', inspectorId: null, location: 'Yard', notes: null });
    prisma.inspection.update.mockImplementation(async ({ data }) => ({ id: 'i1', ...data }));
    const { res, error } = await call(completeInspection, { params: { id: 'i1' }, body: { findings: [
      { itemText: 'A', result: 'PASS' }, { itemText: 'B', result: 'FAIL' }, { itemText: 'C', result: 'NOT_APPLICABLE' }, { itemText: '', result: 'PASS' },
    ] } });
    expect(error).toBeNull();
    const { data } = prisma.inspection.update.mock.calls[0][0];
    expect(data).toMatchObject({ status: 'COMPLETED', inspectorId: 'u1', score: 50, passCount: 1, failCount: 1, naCount: 1 });
    expect(data.findings.create).toHaveLength(3); // the blank row is dropped
    expect(res.body.success).toBe(true);
  });
  it('refuses an already completed inspection', async () => {
    prisma.inspection.findUnique.mockResolvedValue({ id: 'i1', companyId: 'c1', status: 'COMPLETED' });
    const { error } = await call(completeInspection, { params: { id: 'i1' }, body: { findings: [{ itemText: 'A', result: 'PASS' }] } });
    expect(error?.statusCode).toBe(400);
    expect(prisma.inspection.update).not.toHaveBeenCalled();
  });
  it('requires at least one checklist item', async () => {
    prisma.inspection.findUnique.mockResolvedValue({ id: 'i1', companyId: 'c1', status: 'SCHEDULED' });
    const { error } = await call(completeInspection, { params: { id: 'i1' }, body: { findings: [] } });
    expect(error?.statusCode).toBe(400);
  });
  it('enforces company access', async () => {
    canAccessCompany.mockResolvedValue(false);
    prisma.inspection.findUnique.mockResolvedValue({ id: 'i1', companyId: 'c2', status: 'SCHEDULED' });
    const { error } = await call(completeInspection, { params: { id: 'i1' }, body: { findings: [{ itemText: 'A', result: 'PASS' }] } });
    expect(error?.statusCode).toBe(403);
  });
});

describe('POST /sheq/inspections/:id/findings/:findingId/action', () => {
  const inspection = { id: 'i1', companyId: 'c1', inspectionNumber: 'INSP-1', inspectionType: 'Workshop', location: 'Bay 2' };

  it('opens a case and a corrective action for a failed item, then links both', async () => {
    prisma.inspectionFinding.findUnique.mockResolvedValue({ id: 'f1', inspectionId: 'i1', result: 'FAIL', itemText: 'Guard missing', severity: 'SERIOUS', inspection });
    prisma.serviceReport.create.mockResolvedValue({ id: 'r1' });
    prisma.serviceReport.update.mockResolvedValue({});
    prisma.correctiveAction.create.mockImplementation(async ({ data }) => ({ id: 'a1', ...data }));
    const { res, error } = await call(raiseFindingAction, { params: { id: 'i1', findingId: 'f1' }, body: { responsibleUserId: 'u2' } });
    expect(error).toBeNull();
    expect(res.statusCode).toBe(201);
    expect(prisma.serviceReport.create.mock.calls[0][0].data).toMatchObject({ companyId: 'c1', relatedIncidentId: 'f1', relatedIncidentType: 'SHEQ_INSPECTION_FINDING', urgency: 'HIGH' });
    expect(prisma.correctiveAction.create.mock.calls[0][0].data).toMatchObject({ reportId: 'r1', priority: 'HIGH', responsibleUserId: 'u2', description: 'Rectify: Guard missing' });
    expect(prisma.inspectionFinding.update.mock.calls[0][0].data).toMatchObject({ serviceReportId: 'r1', correctiveActionId: 'a1' });
  });
  it('refuses an owner who is not an active user of the company', async () => {
    prisma.inspectionFinding.findUnique.mockResolvedValue({ id: 'f1', inspectionId: 'i1', result: 'FAIL', itemText: 'Guard missing', severity: 'SERIOUS', inspection });
    const { error } = await call(raiseFindingAction, { params: { id: 'i1', findingId: 'f1' }, body: { responsibleUserId: 'outsider' } });
    expect(error?.statusCode).toBe(400);
    expect(prisma.correctiveAction.create).not.toHaveBeenCalled();
  });
  it('refuses passed items and duplicates', async () => {
    prisma.inspectionFinding.findUnique.mockResolvedValue({ id: 'f1', inspectionId: 'i1', result: 'PASS', inspection });
    expect((await call(raiseFindingAction, { params: { id: 'i1', findingId: 'f1' } })).error?.statusCode).toBe(400);
    prisma.inspectionFinding.findUnique.mockResolvedValue({ id: 'f1', inspectionId: 'i1', result: 'FAIL', correctiveActionId: 'a0', inspection });
    expect((await call(raiseFindingAction, { params: { id: 'i1', findingId: 'f1' } })).error?.statusCode).toBe(400);
    expect(prisma.correctiveAction.create).not.toHaveBeenCalled();
  });
  it('rejects a finding from another inspection', async () => {
    prisma.inspectionFinding.findUnique.mockResolvedValue({ id: 'f1', inspectionId: 'other', result: 'FAIL', inspection });
    expect((await call(raiseFindingAction, { params: { id: 'i1', findingId: 'f1' } })).error?.statusCode).toBe(404);
  });
});
