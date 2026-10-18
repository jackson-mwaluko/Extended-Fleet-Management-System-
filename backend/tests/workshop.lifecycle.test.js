import { describe, it, expect } from 'vitest';
import { canJobTransition, sheqDecisionCheck, requiresSecondApprover, releaseCheck, computeTotals, SECOND_APPROVER_COST_THRESHOLD } from '../src/services/workshop/job.service.js';

describe('job status machine', () => {
  it('runs one straight Workshop path ending in Completed', () => {
    expect(canJobTransition('REPORTED', 'DIAGNOSIS')).toBe(true);
    expect(canJobTransition('DIAGNOSIS', 'UNDER_REPAIR')).toBe(true);
    expect(canJobTransition('UNDER_REPAIR', 'WAITING_FOR_PARTS')).toBe(true);
    expect(canJobTransition('WAITING_FOR_PARTS', 'UNDER_REPAIR')).toBe(true);
    expect(canJobTransition('UNDER_REPAIR', 'COMPLETED')).toBe(true);
  });
  it('has no testing loop and Workshop cannot release', () => {
    expect(canJobTransition('UNDER_REPAIR', 'TESTING')).toBe(false);
    expect(canJobTransition('COMPLETED', 'TESTING')).toBe(false);
    expect(canJobTransition('COMPLETED', 'RELEASED')).toBe(false);
    expect(canJobTransition('REPORTED', 'RELEASED')).toBe(false);
    expect(canJobTransition('RELEASED', 'UNDER_REPAIR')).toBe(false);
  });
});

describe('SHEQ testing decision', () => {
  it('only applies once Workshop has completed the job', () => {
    expect(sheqDecisionCheck({ status: 'UNDER_REPAIR' }, 'RELEASE').reason).toBe('not-awaiting-sheq');
    expect(sheqDecisionCheck({ status: 'COMPLETED' }, 'RELEASE').ok).toBe(true);
    expect(sheqDecisionCheck({ status: 'TESTING' }, 'RELEASE').ok).toBe(true);
  });
  it('sending back needs the reason', () => {
    expect(sheqDecisionCheck({ status: 'COMPLETED' }, 'SEND_BACK', '  ').reason).toBe('reason-required');
    expect(sheqDecisionCheck({ status: 'COMPLETED' }, 'SEND_BACK', 'Brake still pulling left').ok).toBe(true);
  });
  it('rejects unknown decisions', () => {
    expect(sheqDecisionCheck({ status: 'COMPLETED' }, 'MAYBE').reason).toBe('bad-decision');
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
