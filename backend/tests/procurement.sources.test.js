import { describe, expect, it, vi } from 'vitest';

// Retest gap 3: a purchase request's source record is checked, and its link built, on the server.
const db = vi.hoisted(() => ({
  serviceReport: { findUnique: vi.fn(async ({ where }) => ({
    sr1: { id: 'sr1', companyId: 'c1', reportNumber: 'SR-2026-000007', serviceArea: 'SHEQ' },
    sr9: { id: 'sr9', companyId: 'c1', reportNumber: 'SR-2026-000009', serviceArea: 'ICT', responsibleArea: 'ICT' },
  }[where.id] || null)) },
  complianceDocument: { findUnique: vi.fn(async ({ where }) => ({
    d1: { id: 'd1', companyId: 'c1', number: 'TRA-123', typeCode: 'ROAD_LICENCE', vehicleId: 'v9', trailerId: null, driverId: null },
    d2: { id: 'd2', companyId: 'c1', number: null, typeCode: 'DRIVING_LICENCE', vehicleId: null, trailerId: null, driverId: 'dr1' },
  }[where.id] || null)) },
  vehicle: { findUnique: vi.fn(async () => ({ id: 'v1', companyId: 'c2', registrationNumber: 'T 100 AAA' })) },
  employee: { findUnique: vi.fn(async () => ({ id: 'e1', companyId: 'c1', employeeNo: 'EMP-9', firstName: 'Asha', lastName: 'M' })) },
  workshopJob: { findUnique: vi.fn(async () => ({ id: 'j1', companyId: 'c1', jobNumber: 'WJ-2026-000012' })) },
  ticket: { findUnique: vi.fn(async ({ where }) => (where.id === 't1' ? { id: 't1', ticketNo: 'FO-000123', requester: { companyId: 'c1' } } : null)) },
}));
vi.mock('../src/config/prisma.js', () => ({ default: db, prisma: db }));
const { resolveSource } = await import('../src/services/procurement/sources.service.js');

describe('purchase request sources', () => {
  it('names and links the record, and gives its department', async () => {
    expect(await resolveSource({ type: 'sheq_report', id: 'sr1' }, 'c1')).toEqual({ type: 'SHEQ_REPORT', id: 'sr1', label: 'SHEQ case SR-2026-000007', link: '/sheq/cases/sr1', module: 'SHEQ', department: 'SHEQ' });
    expect(await resolveSource({ type: 'EMPLOYEE', id: 'e1' }, 'c1')).toMatchObject({ label: 'Employee Asha M (EMP-9)', link: '/hr/employees/e1', department: 'HR' });
    expect(await resolveSource({ type: 'WORKSHOP_JOB', id: 'j1' }, 'c1')).toMatchObject({ link: '/workshop/issues?job=j1', department: 'WORKSHOP' });
    expect(await resolveSource({ type: 'ICT_TICKET', id: 't1' }, 'c1')).toMatchObject({ label: 'ICT issue FO-000123', link: '/ict/issues/t1' });
    expect(await resolveSource({}, 'c1')).toBeNull();
  });

  it('links a new ICT issue (a unified issue), and an older ticket', async () => {
    expect(await resolveSource({ type: 'ICT_TICKET', id: 'sr9' }, 'c1')).toMatchObject({ label: 'ICT issue SR-2026-000009', link: '/ict/issues/sr9', department: 'ICT' });
    expect(await resolveSource({ type: 'ICT_TICKET', id: 't1' }, 'c1')).toMatchObject({ label: 'ICT issue FO-000123' });
    // A SHEQ case is not an ICT issue.
    await expect(resolveSource({ type: 'ICT_TICKET', id: 'sr1' }, 'c1')).rejects.toThrow(/not found/);
  });

  it('links a compliance document to its own truck or driver page, with the document highlighted', async () => {
    expect(await resolveSource({ type: 'COMPLIANCE_DOC', id: 'd1' }, 'c1')).toMatchObject({ label: 'Road licence TRA-123', link: '/compliance/trucks/v9?doc=d1&type=ROAD_LICENCE', department: 'COMPLIANCE' });
    expect((await resolveSource({ type: 'COMPLIANCE_DOC', id: 'd2' }, 'c1')).link).toBe('/compliance/drivers/dr1?doc=d2&type=DRIVING_LICENCE');
  });

  it('refuses an unknown kind, a missing record, or one from another company', async () => {
    await expect(resolveSource({ type: 'WHATEVER', id: 'x' }, 'c1')).rejects.toMatchObject({ statusCode: 400 });
    await expect(resolveSource({ type: 'SHEQ_REPORT', id: 'nope' }, 'c1')).rejects.toThrow(/not found/);
    await expect(resolveSource({ type: 'VEHICLE', id: 'v1' }, 'c1')).rejects.toThrow(/another company/);
    await expect(resolveSource({ type: 'VEHICLE' }, 'c1')).rejects.toMatchObject({ statusCode: 400 });
  });
});
