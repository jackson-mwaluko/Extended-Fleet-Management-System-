import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => {
  const fn = () => vi.fn();
  return {
    default: {
      employee: { groupBy: fn(), count: fn(), findMany: fn(), findFirst: fn(), create: fn() },
      employmentHistory: { create: fn() },
      employeeQualification: { findMany: fn(), create: fn(), findUnique: fn(), delete: fn() },
    },
  };
});
vi.mock('../src/utils/hrScope.js', () => ({
  employeeScopeWhere: vi.fn(async () => ({ companyId: 'c1' })),
  canAccessEmployee: vi.fn(async () => true),
  hrCompanyScopeWhere: vi.fn(async () => ({})),
}));
vi.mock('../src/utils/companyScope.js', () => ({ canAccessCompany: vi.fn(async () => true), resolveWriteCompanyId: vi.fn(async () => 'c1') }));
vi.mock('../src/services/hr.service.js', () => ({ nextEmployeeNo: vi.fn(async () => 'EMP-00218') }));
vi.mock('../src/utils/activity.js', () => ({ logActivity: vi.fn() }));
vi.mock('../src/services/hr/employeeFleet.service.js', () => ({ fleetSummaries: vi.fn(async () => new Map()), fleetSummary: vi.fn(async () => null) }));
vi.mock('../src/services/fleet/driverIdentity.service.js', () => ({ ensureDriverProfile: vi.fn(async () => ({ id: 'dp1' })) }));
vi.mock('../src/services/hr/userProvisioning.service.js', () => ({ provisionEmployeeUser: vi.fn(async () => null) }));
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn() }));

import prisma from '../src/config/prisma.js';
import { createEmployee, listEmployees, employeeStats, hiringBackground } from '../src/controllers/employeeController.js';
import { qualifications } from '../src/controllers/employeeSubController.js';
import { createEmployeeSchema, qualificationSchema } from '../src/validators/hrSchemas.js';

const call = (handler, req) => new Promise((resolve) => {
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { resolve({ res: this, body: b }); return this; } };
  handler({ user: { id: 'u1', role: 'HR_MANAGER' }, params: {}, query: {}, body: {}, ...req }, res, (err) => resolve({ err }));
});

beforeEach(() => vi.clearAllMocks());

describe('hiring background', () => {
  it('validates education, experience and certificates sent with a new hire', () => {
    const ok = createEmployeeSchema.body.safeParse({
      firstName: 'Test', lastName: 'Person',
      qualifications: [{ institution: 'Sample University', qualification: 'BSc Logistics', level: 'BACHELOR', endYear: '2019' }],
      experiences: [{ company: 'Sample Haulage', jobTitle: 'Driver', startDate: '2018-01-01' }],
      certifications: [{ name: 'Defensive driving', expiresAt: '2027-06-30' }],
      driverSetup: { licenceNumber: 'L-1', licenceClass: 'E', licenceExpiry: '2028-01-01' },
    });
    expect(ok.success).toBe(true);
    expect(ok.data.qualifications[0].endYear).toBe(2019);
    expect(qualificationSchema.body.safeParse({ institution: '', qualification: 'X' }).success).toBe(false);
  });

  it('turns the lists into nested creates with dates and the author', () => {
    const data = hiringBackground({
      qualifications: [{ institution: 'School', qualification: 'CSEE', level: 'OTHER', grade: '' }],
      experiences: [{ company: 'Co', jobTitle: 'Clerk', startDate: '2020-02-01', endDate: '' }],
    }, 'u1');
    expect(data.qualifications.create[0]).toMatchObject({ institution: 'School', grade: null, createdById: 'u1' });
    expect(data.experiences.create[0].startDate).toEqual(new Date('2020-02-01'));
    expect(data.experiences.create[0].endDate).toBeNull();
    expect(data.certifications).toBeUndefined();
  });

  it('saves the background with the employee in one create', async () => {
    prisma.employee.create.mockResolvedValue({ id: 'e1', staffType: 'STAFF', employeeNo: 'EMP-00218' });
    const { res, err } = await call(createEmployee, { body: {
      firstName: 'Test', lastName: 'Person', staffType: 'STAFF',
      qualifications: [{ institution: 'School', qualification: 'Diploma' }],
      certifications: [{ name: 'First aid' }],
    } });
    expect(err).toBeUndefined();
    expect(res.statusCode).toBe(201);
    const data = prisma.employee.create.mock.calls[0][0].data;
    expect(data.qualifications.create).toHaveLength(1);
    expect(data.certifications.create[0].name).toBe('First aid');
    expect(data).not.toHaveProperty('experiences');
    expect(data.employeeNo).toBe('EMP-00218');
  });
});

describe('directory', () => {
  it('filters by hire date and searches phone numbers', async () => {
    prisma.employee.findMany.mockResolvedValue([]);
    prisma.employee.count.mockResolvedValue(0);
    await call(listEmployees, { query: { search: '0754', hiredFrom: '2026-01-01', hiredTo: '2026-03-31' } });
    const and = prisma.employee.findMany.mock.calls[0][0].where.AND;
    expect(and[1].employmentStartDate).toEqual({ gte: new Date('2026-01-01'), lte: new Date('2026-03-31T23:59:59.999Z') });
    expect(and[2].OR).toContainEqual({ personalPhone: { contains: '0754', mode: 'insensitive' } });
  });

  it('summarises headcount for the cards', async () => {
    prisma.employee.groupBy
      .mockResolvedValueOnce([
        { status: 'ACTIVE', _count: { _all: 200 } }, { status: 'PROBATION', _count: { _all: 3 } }, { status: 'ON_LEAVE', _count: { _all: 8 } },
        { status: 'SUSPENDED', _count: { _all: 2 } }, { status: 'RESIGNED', _count: { _all: 4 } },
      ])
      .mockResolvedValueOnce([{ staffType: 'DRIVER', _count: { _all: 128 } }, { staffType: 'STAFF', _count: { _all: 85 } }]);
    prisma.employee.count.mockResolvedValueOnce(5).mockResolvedValueOnce(208);
    const { body } = await call(employeeStats, {});
    expect(body.data).toMatchObject({ total: 217, current: 213, active: 203, onLeave: 8, inactive: 6, drivers: 128, staff: 85, joinedThisMonth: 5 });
    expect(body.data.change).toBe(2.4);
  });
});

describe('background on the profile', () => {
  it('adds and removes an education record for the employee', async () => {
    prisma.employee.findFirst.mockResolvedValue({ id: 'e1', companyId: 'c1' });
    prisma.employeeQualification.create.mockResolvedValue({ id: 'q1' });
    const { res } = await call(qualifications.add, { params: { id: 'e1' }, body: { institution: 'School', qualification: 'CSEE', grade: '' } });
    expect(res.statusCode).toBe(201);
    expect(prisma.employeeQualification.create.mock.calls[0][0].data).toMatchObject({ employeeId: 'e1', grade: null, createdById: 'u1' });

    prisma.employeeQualification.findUnique.mockResolvedValue({ id: 'q2', employeeId: 'other' });
    const { err } = await call(qualifications.remove, { params: { id: 'e1', itemId: 'q2' } });
    expect(err?.statusCode || err?.status).toBe(404);
    expect(prisma.employeeQualification.delete).not.toHaveBeenCalled();
  });
});
