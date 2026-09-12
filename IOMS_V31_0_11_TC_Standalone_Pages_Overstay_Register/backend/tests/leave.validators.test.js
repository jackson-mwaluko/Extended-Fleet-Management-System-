import { describe, it, expect } from 'vitest';
import { applyLeaveSchema, adjustmentSchema } from '../src/validators/leaveSchemas.js';

describe('applyLeaveSchema', () => {
  it('accepts a valid application', () => {
    const parsed = applyLeaveSchema.body.parse({
      leaveTypeId: 'lt1', startDate: '2026-03-02', endDate: '2026-03-04',
      startPeriod: 'FIRST_HALF', reason: 'Family', submit: true,
    });
    expect(parsed.leaveTypeId).toBe('lt1');
    expect(parsed.startPeriod).toBe('FIRST_HALF');
  });

  it('requires a leave type', () => {
    expect(() => applyLeaveSchema.body.parse({ startDate: '2026-03-02', endDate: '2026-03-04' })).toThrow();
  });

  it('rejects an invalid half-day period', () => {
    expect(() => applyLeaveSchema.body.parse({ leaveTypeId: 'lt1', startDate: '2026-03-02', endDate: '2026-03-02', startPeriod: 'QUARTER' })).toThrow();
  });
});

describe('adjustmentSchema', () => {
  it('accepts a CREDIT adjustment', () => {
    const parsed = adjustmentSchema.body.parse({ employeeId: 'e1', leaveTypeId: 'lt1', type: 'CREDIT', days: 2, reason: 'Correction' });
    expect(parsed.type).toBe('CREDIT');
    expect(parsed.days).toBe(2);
  });

  it('rejects a non-positive day count', () => {
    expect(() => adjustmentSchema.body.parse({ employeeId: 'e1', leaveTypeId: 'lt1', type: 'DEBIT', days: 0, reason: 'x' })).toThrow();
  });

  it('rejects an invalid adjustment type', () => {
    expect(() => adjustmentSchema.body.parse({ employeeId: 'e1', leaveTypeId: 'lt1', type: 'BONUS', days: 1, reason: 'x' })).toThrow();
  });
});
