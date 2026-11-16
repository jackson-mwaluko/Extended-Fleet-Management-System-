import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {} }));
vi.mock('../src/services/fleet/capacity.service.js', () => ({
  coordinatorCapacityRows: vi.fn(), setCoordinatorCapacity: vi.fn(),
  getCoordinatorCapacity: vi.fn(async (_c, id) => ({ effectiveHandoverMax: id === 'none' ? null : 8, handoverLimitSource: 'COMPANY' })),
  coordinatorHandoverCount: vi.fn(async ({ coordinatorId }) => (coordinatorId === 'busy' ? 9 : 5)),
}));
const { withHandoverRoom } = await import('../src/controllers/fleet/handoverController.js');

describe('handover room per coordinator', () => {
  it('gives each coordinator their limit, what they hold or have waiting, and what is left', async () => {
    const rows = await withHandoverRoom([{ id: 'a', companyId: 'c' }, { id: 'busy', companyId: 'c' }, { id: 'none', companyId: 'c' }, { id: 'x' }]);
    expect(rows[0].handover).toEqual({ limit: 8, reserved: 5, remaining: 3, source: 'COMPANY' });
    expect(rows[1].handover.remaining).toBe(0);
    expect(rows[2].handover).toMatchObject({ limit: null, remaining: null });
    expect(rows[3].handover).toBeNull();
  });
});
