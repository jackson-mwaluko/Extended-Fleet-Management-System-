import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {
  sheqInvestigation: { findFirst: vi.fn(), findMany: vi.fn() },
  correctiveAction: { findFirst: vi.fn(), findMany: vi.fn() },
} }));
import { sequenceRaw, thisYear } from './helpers/sheqSequence.js';

import prisma from '../src/config/prisma.js';
import { nextInvestigationNumber, nextActionNumber, canActionTransition, canInvestigationTransition, canVerifyAction } from '../src/services/sheq/investigation.service.js';

beforeEach(() => vi.clearAllMocks());

describe('numbering', () => {
  it('investigation number starts at 000001', async () => {
    prisma.$queryRaw = sequenceRaw();
    prisma.sheqInvestigation.findMany.mockResolvedValue([]);
    expect(await nextInvestigationNumber()).toBe(`INV-${thisYear()}-000001`);
  });
  it('action number increments from the last', async () => {
    prisma.$queryRaw = sequenceRaw();
    prisma.correctiveAction.findMany.mockResolvedValue([{ actionNumber: `CA-${thisYear()}-000007` }]);
    expect(await nextActionNumber()).toBe(`CA-${thisYear()}-000008`);
  });
});

describe('CAPA state machine (§16)', () => {
  it('permits the normal path and blocks skips', () => {
    expect(canActionTransition('PROPOSED', 'APPROVED')).toBe(true);
    expect(canActionTransition('IN_PROGRESS', 'PENDING_VERIFICATION')).toBe(true);
    expect(canActionTransition('PENDING_VERIFICATION', 'VERIFIED')).toBe(true);
    expect(canActionTransition('VERIFIED', 'CLOSED')).toBe(true);
    expect(canActionTransition('PROPOSED', 'VERIFIED')).toBe(false);
    expect(canActionTransition('CLOSED', 'IN_PROGRESS')).toBe(false);
  });
});

describe('investigation state machine (§14)', () => {
  it('allows direct step selection without an approval gate', () => {
    expect(canInvestigationTransition('DRAFT', 'IN_PROGRESS')).toBe(true);
    expect(canInvestigationTransition('DRAFT', 'CLOSED')).toBe(true);
    expect(canInvestigationTransition('IN_PROGRESS', 'CLOSED')).toBe(true);
    expect(canInvestigationTransition('IN_PROGRESS', 'DRAFT')).toBe(true);
    expect(canInvestigationTransition('CLOSED', 'IN_PROGRESS')).toBe(true);
    expect(canInvestigationTransition('PENDING_APPROVAL', 'IN_PROGRESS')).toBe(true);
    expect(canInvestigationTransition('PENDING_APPROVAL', 'APPROVED')).toBe(false);
  });
});

describe('separation of duties on verification (§16)', () => {
  const base = { verificationRequired: true, status: 'PENDING_VERIFICATION', createdById: 'u_creator', completedById: 'u_doer', responsibleUserId: 'u_owner' };
  it('lets an independent verifier pass', () => {
    expect(canVerifyAction(base, 'u_manager').ok).toBe(true);
  });
  it('blocks the creator, completer and responsible owner', () => {
    expect(canVerifyAction(base, 'u_creator').reason).toBe('separation-of-duties');
    expect(canVerifyAction(base, 'u_doer').reason).toBe('separation-of-duties');
    expect(canVerifyAction(base, 'u_owner').reason).toBe('separation-of-duties');
  });
  it('requires the action to be pending verification', () => {
    expect(canVerifyAction({ ...base, status: 'IN_PROGRESS' }, 'u_manager').ok).toBe(false);
  });
  it('respects verificationRequired = false', () => {
    expect(canVerifyAction({ ...base, verificationRequired: false }, 'u_manager').ok).toBe(false);
  });
});
