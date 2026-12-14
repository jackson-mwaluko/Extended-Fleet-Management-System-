import { describe, expect, it, vi } from 'vitest';

// ICT staff may change the status of ICT issues only (routes: reportTransitioners).
vi.mock('../src/config/prisma.js', () => ({ default: { serviceReport: { findUnique: vi.fn() } } }));
vi.mock('../src/utils/companyScope.js', () => ({ canAccessCompany: vi.fn(async () => true), accessibleCompanyIds: vi.fn() }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn() }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));

const prisma = (await import('../src/config/prisma.js')).default;
const { transitionReport } = await import('../src/controllers/sheq/reportController.js');

const run = async (user, report, toStatus = 'IN_PROGRESS') => {
  prisma.serviceReport.findUnique.mockResolvedValue({ id: 'r1', companyId: 'c1', status: 'ASSIGNED', severity: 'MODERATE', ...report });
  let error = null;
  await transitionReport({ params: { id: 'r1' }, body: { toStatus }, user }, { json: vi.fn() }, (e) => { error = e; });
  return error;
};

describe('changing an issue\'s status', () => {
  it('an ICT technician cannot move a SHEQ case', async () => {
    const err = await run({ id: 't', role: 'ICT_TECHNICIAN' }, { serviceArea: 'SAFETY', responsibleArea: 'SAFETY' });
    expect(err?.statusCode).toBe(403);
    expect(err?.message).toMatch(/only change the status of ICT issues/);
  });
  it('an ICT technician gets past the area check on an ICT issue', async () => {
    // An illegal move proves the area check passed: the status rule answers instead.
    const err = await run({ id: 't', role: 'ICT_TECHNICIAN' }, { serviceArea: 'ICT', responsibleArea: 'ICT' }, 'CLOSED');
    expect(err?.message).toMatch(/Cannot move ASSIGNED → CLOSED/);
  });
  it('SHEQ staff are not limited by area', async () => {
    const err = await run({ id: 's', role: 'SHEQ_OFFICER' }, { serviceArea: 'SAFETY', responsibleArea: 'SAFETY' }, 'CLOSED');
    expect(err?.message).toMatch(/Cannot move ASSIGNED → CLOSED/);
  });
});
