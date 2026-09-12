import { describe, it, expect } from 'vitest';
import { canJobTransition, requiresSecondApprover, releaseCheck, computeTotals, SECOND_APPROVER_COST_THRESHOLD } from '../src/services/workshop/job.service.js';

describe('job status machine', () => {
  it('permits the normal path and rejects skips', () => {
    expect(canJobTransition('DIAGNOSIS', 'UNDER_REPAIR')).toBe(true);
    expect(canJobTransition('UNDER_REPAIR', 'TESTING')).toBe(true);
    expect(canJobTransition('TESTING', 'COMPLETED')).toBe(true);
    expect(canJobTransition('REPORTED', 'RELEASED')).toBe(false);
    expect(canJobTransition('RELEASED', 'UNDER_REPAIR')).toBe(false);
  });
});

describe('second approver requirement (§24/§38)', () => {
  it('is triggered by the safety-critical flag', () => {
    expect(requiresSecondApprover({ safetyCritical: true, totalCost: 0 })).toBe(true);
  });
  it('is triggered by cost at/above the threshold', () => {
    expect(requiresSecondApprover({ safetyCritical: false, totalCost: SECOND_APPROVER_COST_THRESHOLD })).toBe(true);
    expect(requiresSecondApprover({ safetyCritical: false, totalCost: 500000 })).toBe(false);
  });
});

describe('controlled release', () => {
  it('blocks release before the job is tested/completed', () => {
    expect(releaseCheck({ status: 'UNDER_REPAIR', totalCost: 0 }, 'u1').reason).toBe('not-ready');
  });
  it('a safety-critical job must pass testing first', () => {
    expect(releaseCheck({ status: 'COMPLETED', safetyCritical: true, testPassed: false }, 'mgr').reason).toBe('test-not-passed');
    expect(releaseCheck({ status: 'COMPLETED', safetyCritical: true, testPassed: true, assignedToId: 'mech', completedById: 'mech' }, 'mgr').ok).toBe(true);
  });
  it('the mechanic who did the work cannot release a controlled job', () => {
    const job = { status: 'COMPLETED', safetyCritical: true, testPassed: true, assignedToId: 'mech', completedById: 'mech' };
    expect(releaseCheck(job, 'mech').reason).toBe('second-approver-required');
    expect(releaseCheck(job, 'other').ok).toBe(true);
  });
  it('a low-cost non-critical job can be released by anyone after testing', () => {
    expect(releaseCheck({ status: 'COMPLETED', safetyCritical: false, totalCost: 100000, assignedToId: 'mech' }, 'mech').ok).toBe(true);
  });
});

describe('cost totals', () => {
  it('sums parts + labour', () => {
    const t = computeTotals(50000, [{ totalCost: 20000 }, { unitCost: 5000, quantity: 3 }]);
    expect(t.partsCost).toBe(35000);
    expect(t.labourCost).toBe(50000);
    expect(t.totalCost).toBe(85000);
  });
});
