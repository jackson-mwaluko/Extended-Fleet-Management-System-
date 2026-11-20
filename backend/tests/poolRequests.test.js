import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {}, prisma: {} }));
const { poolAction } = await import('../src/controllers/fleet/poolRequestController.js');

describe('the reserve-pool button', () => {
  it('a TC picks or requests, as the admin set it', () => {
    expect(poolAction({ isTc: true, canApprove: false, mode: 'PICK' })).toBe('PICK');
    expect(poolAction({ isTc: true, canApprove: false, mode: 'REQUEST' })).toBe('REQUEST');
  });
  it('managers allocate directly; a TC with the Driver Pool duty still follows the setting', () => {
    expect(poolAction({ isTc: false, canApprove: true, mode: 'REQUEST' })).toBe('ALLOCATE');
    expect(poolAction({ isTc: true, canApprove: true, mode: 'REQUEST' })).toBe('REQUEST');
    expect(poolAction({ isTc: true, canApprove: true, mode: 'PICK' })).toBe('PICK');
  });
  it('others allocate only with the assign right', () => {
    expect(poolAction({ isTc: false, canApprove: false, mode: 'PICK', canAssign: true })).toBe('ALLOCATE');
    expect(poolAction({ isTc: false, canApprove: false, mode: 'PICK', canAssign: false })).toBe('NONE');
  });
});
