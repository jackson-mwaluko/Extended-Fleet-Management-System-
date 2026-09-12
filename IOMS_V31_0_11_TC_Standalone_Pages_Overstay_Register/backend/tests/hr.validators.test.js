import { describe, it, expect } from 'vitest';
import {
  createEmployeeSchema, updateEmployeeSchema, bankAccountSchema,
  employeeDocumentSchema, createOnboardingSchema, createBranchSchema,
} from '../src/validators/hrSchemas.js';

describe('createEmployeeSchema', () => {
  it('accepts a minimal valid employee', () => {
    const r = createEmployeeSchema.body.safeParse({ firstName: 'Asha', lastName: 'Mrisho' });
    expect(r.success).toBe(true);
  });

  it('requires first and last name', () => {
    expect(createEmployeeSchema.body.safeParse({ firstName: 'Asha' }).success).toBe(false);
    expect(createEmployeeSchema.body.safeParse({ lastName: 'Mrisho' }).success).toBe(false);
  });

  it('rejects an invalid personal email', () => {
    const r = createEmployeeSchema.body.safeParse({ firstName: 'A', lastName: 'B', personalEmail: 'not-an-email' });
    expect(r.success).toBe(false);
  });

  it('rejects an unknown status', () => {
    const r = createEmployeeSchema.body.safeParse({ firstName: 'A', lastName: 'B', status: 'VACATIONING' });
    expect(r.success).toBe(false);
  });

  it('accepts organizational assignment ids', () => {
    const r = createEmployeeSchema.body.safeParse({
      firstName: 'A', lastName: 'B',
      companyId: 'c1', branchId: 'b1', departmentId: 'd1', positionId: 'p1', jobGradeId: 'g1',
      status: 'ONBOARDING',
    });
    expect(r.success).toBe(true);
  });
});

describe('updateEmployeeSchema (partial)', () => {
  it('accepts a status-only update', () => {
    expect(updateEmployeeSchema.body.safeParse({ status: 'ACTIVE' }).success).toBe(true);
  });
  it('accepts an empty patch', () => {
    expect(updateEmployeeSchema.body.safeParse({}).success).toBe(true);
  });
  it('still rejects a bad email in a patch', () => {
    expect(updateEmployeeSchema.body.safeParse({ companyEmail: 'nope' }).success).toBe(false);
  });
});

describe('sub-resource + workflow schemas', () => {
  it('bank account requires an account number', () => {
    expect(bankAccountSchema.body.safeParse({ bankName: 'CRDB', accountName: 'A B' }).success).toBe(false);
    expect(bankAccountSchema.body.safeParse({ bankName: 'CRDB', accountName: 'A B', accountNumber: '0150' }).success).toBe(true);
  });

  it('document requires a title', () => {
    expect(employeeDocumentSchema.body.safeParse({ type: 'CONTRACT' }).success).toBe(false);
    expect(employeeDocumentSchema.body.safeParse({ title: 'Signed contract', type: 'CONTRACT' }).success).toBe(true);
  });

  it('onboarding requires an employeeId', () => {
    expect(createOnboardingSchema.body.safeParse({}).success).toBe(false);
    expect(createOnboardingSchema.body.safeParse({ employeeId: 'e1' }).success).toBe(true);
  });

  it('branch requires a name', () => {
    expect(createBranchSchema.body.safeParse({ code: 'HQ' }).success).toBe(false);
    expect(createBranchSchema.body.safeParse({ name: 'Head Office', code: 'HQ' }).success).toBe(true);
  });
});
