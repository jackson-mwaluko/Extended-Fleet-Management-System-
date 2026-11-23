import { describe, expect, it, vi } from 'vitest';
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
const { matchRequirement } = await import('./Compliance.jsx');

const reqs = [
  { id: 'r1', typeCode: 'INSURANCE', label: 'Insurance Expiry' },
  { id: 'r2', typeCode: 'LATRA', label: 'LATRA Expiry' },
  { id: 'r3', typeCode: 'C40', label: 'C40 Expiry' },
  { id: 'r4', typeCode: 'SAFETY_STICKER', label: 'Safety Sticker' },
];

describe('Add / Renew on a requirement card', () => {
  it('opens the form on the type that was clicked', () => {
    expect(matchRequirement(reqs, 'C40')?.id).toBe('r3');
    expect(matchRequirement(reqs, 'C40_EXPIRY')?.id).toBe('r3');
    expect(matchRequirement(reqs, 'OTHER', 'C40 Expiry')?.id).toBe('r3');
    expect(matchRequirement(reqs, 'ROAD_LICENCE')?.id).toBe('r2');
    expect(matchRequirement(reqs, 'INSPECTION')?.id).toBe('r4');
    expect(matchRequirement(reqs, 'NOTHING_LIKE_IT')).toBeNull();
  });
});
