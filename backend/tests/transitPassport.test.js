import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {} }));
const { transitPassportProblem } = await import('../src/controllers/fleet/registryController.js');

const now = new Date('2026-11-20T00:00:00Z');

describe('transitPassportProblem', () => {
  it('lets Local drivers through without a passport', () => {
    expect(transitPassportProblem({ category: 'LOCAL' }, now)).toBeNull();
  });
  it('needs a passport number and a future expiry for Transit', () => {
    expect(transitPassportProblem({ category: 'CROSS_BORDER' }, now)).toMatch(/passport number/);
    expect(transitPassportProblem({ category: 'CROSS_BORDER', passportNumber: 'TAE1' }, now)).toMatch(/expiry/);
    expect(transitPassportProblem({ category: 'CROSS_BORDER', passportNumber: 'TAE1', passportExpiry: '2026-01-01' }, now)).toMatch(/expired/);
    expect(transitPassportProblem({ category: 'CROSS_BORDER', passportNumber: 'TAE1', passportExpiry: '2028-01-01' }, now)).toBeNull();
  });
});

describe('tcChangeNeedsReason', () => {
  it('asks for a reason only when a truck already has a different TC', async () => {
    const { tcChangeNeedsReason } = await import('../src/controllers/fleet/registryController.js');
    expect(tcChangeNeedsReason(null, 'c1')).toBe(false);
    expect(tcChangeNeedsReason('c1', 'c1')).toBe(false);
    expect(tcChangeNeedsReason('c1', 'c2')).toBe(true);
    expect(tcChangeNeedsReason('c1', null)).toBe(true);
  });
});

describe('followingDriverCode', () => {
  it('counts up from the last Driver ID', async () => {
    const { followingDriverCode } = await import('../src/controllers/fleet/registryController.js');
    expect(followingDriverCode(null)).toBe('DRV-0001');
    expect(followingDriverCode('DRV-0041')).toBe('DRV-0042');
    expect(followingDriverCode('DRV-9999')).toBe('DRV-10000');
  });
});
