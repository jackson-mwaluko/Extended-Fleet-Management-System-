import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {} }));

import { buildApprovalChain, computeNextStatus, statusForStage, isSelfApproval } from '../src/services/leaveWorkflow.service.js';

describe('buildApprovalChain', () => {
  it('defaults to a single manager stage when no policy is given', () => {
    expect(buildApprovalChain(null)).toEqual([{ stage: 'MANAGER', sequence: 0 }]);
  });

  it('auto-approves (empty chain) when manager approval is explicitly disabled', () => {
    expect(buildApprovalChain({ requiresManagerApproval: false })).toEqual([]);
  });

  it('builds manager → HR → final when all are required', () => {
    const chain = buildApprovalChain({ requiresManagerApproval: true, requiresHrApproval: true, requiresFinalApproval: true });
    expect(chain.map((c) => c.stage)).toEqual(['MANAGER', 'HR', 'FINAL_APPROVAL']);
    expect(chain.map((c) => c.sequence)).toEqual([0, 1, 2]);
  });
});

describe('statusForStage', () => {
  it('maps stages to pending statuses', () => {
    expect(statusForStage('MANAGER')).toBe('PENDING_MANAGER');
    expect(statusForStage('HR')).toBe('PENDING_HR');
    expect(statusForStage('FINAL_APPROVAL')).toBe('PENDING_FINAL_APPROVAL');
  });
});

describe('computeNextStatus', () => {
  it('returns the next pending stage status', () => {
    const approvals = [
      { sequence: 0, stage: 'MANAGER', status: 'APPROVED' },
      { sequence: 1, stage: 'HR', status: 'PENDING' },
    ];
    expect(computeNextStatus(approvals)).toBe('PENDING_HR');
  });

  it('returns APPROVED when nothing is pending', () => {
    const approvals = [
      { sequence: 0, stage: 'MANAGER', status: 'APPROVED' },
      { sequence: 1, stage: 'HR', status: 'APPROVED' },
    ];
    expect(computeNextStatus(approvals)).toBe('APPROVED');
  });

  it('respects sequence order regardless of array order', () => {
    const approvals = [
      { sequence: 2, stage: 'FINAL_APPROVAL', status: 'PENDING' },
      { sequence: 0, stage: 'MANAGER', status: 'APPROVED' },
      { sequence: 1, stage: 'HR', status: 'PENDING' },
    ];
    expect(computeNextStatus(approvals)).toBe('PENDING_HR');
  });
});

describe('isSelfApproval', () => {
  it('flags a manager approving their own request', () => {
    expect(isSelfApproval('u1', 'u1')).toBe(true);
    expect(isSelfApproval('u1', 'u2')).toBe(false);
    expect(isSelfApproval(null, 'u2')).toBe(false);
  });
});
