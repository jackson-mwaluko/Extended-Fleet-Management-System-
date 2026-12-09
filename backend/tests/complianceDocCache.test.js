import { beforeEach, describe, expect, it, vi } from 'vitest';

const findMany = vi.fn();
vi.mock('../src/config/prisma.js', () => ({ default: { complianceDocument: { findMany: (...a) => findMany(...a) } } }));
const invalidate = vi.fn();
vi.mock('../src/utils/ttlCache.js', () => ({
  cached: (_key, _ttl, fn) => fn(),
  invalidate: (...a) => invalidate(...a),
  TTL: { COMPLIANCE_DOCS: 120_000, COMPLIANCE_REQS: 300_000 },
}));

const { currentAssetDocs, installComplianceDocCache } = await import('../src/services/fleet/compliance.service.js');

describe('the shared copy of current compliance documents', () => {
  beforeEach(() => { findMany.mockReset(); invalidate.mockReset(); });

  it('reads the company once and groups documents by truck and trailer', async () => {
    findMany.mockResolvedValue([
      { id: 'd1', ownerType: 'VEHICLE', vehicleId: 'v1', trailerId: null },
      { id: 'd2', ownerType: 'VEHICLE', vehicleId: 'v1', trailerId: null },
      { id: 'd3', ownerType: 'TRAILER', vehicleId: null, trailerId: 't1' },
    ]);
    const byAsset = await currentAssetDocs('c1');
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].where).toEqual({ companyId: 'c1', isCurrent: true, ownerType: { in: ['VEHICLE', 'TRAILER'] } });
    expect(byAsset.get('VEHICLE:v1').map((d) => d.id)).toEqual(['d1', 'd2']);
    expect(byAsset.get('TRAILER:t1').map((d) => d.id)).toEqual(['d3']);
    expect(byAsset.get('VEHICLE:t1')).toBeUndefined();
  });

  it('is cleared by every document write, and not by reads or other tables', async () => {
    let hook;
    const client = { $use: (fn) => { hook = fn; } };
    expect(installComplianceDocCache(client)).toBe(true);
    expect(installComplianceDocCache(client)).toBe(false); // only once
    const next = vi.fn(async () => ({ id: 'x' }));
    for (const action of ['create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany']) {
      await expect(hook({ model: 'ComplianceDocument', action }, next)).resolves.toEqual({ id: 'x' });
    }
    expect(invalidate).toHaveBeenCalledTimes(7);
    invalidate.mockReset();
    await hook({ model: 'ComplianceDocument', action: 'findMany' }, next);
    await hook({ model: 'Vehicle', action: 'update' }, next);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('does not clear the copy when the write fails', async () => {
    let hook;
    installComplianceDocCache({ $use: (fn) => { hook = fn; } });
    await expect(hook({ model: 'ComplianceDocument', action: 'update' }, async () => { throw new Error('conflict'); })).rejects.toThrow('conflict');
    expect(invalidate).not.toHaveBeenCalled();
  });
});
