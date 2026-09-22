import { describe, it, expect } from 'vitest';
import { REPORT_BUILDERS } from '../src/services/fleet/cargoReport.service.js';

describe('cargo report builders', () => {
  it('exposes loading, offloading and detention builders', () => {
    expect(Object.keys(REPORT_BUILDERS).sort()).toEqual(['detention', 'loading', 'offloading', 'repeat-trucks']);
  });

  it('loading report defines expected columns', async () => {
    // Empty company scope returns structure even with no rows
    const data = await REPORT_BUILDERS.loading({ companyId: '__none__' });
    expect(data.title).toMatch(/loading/i);
    expect(data.columns.some((c) => c.key === 'shipmentNumber')).toBe(true);
    expect(data.columns.some((c) => c.key === 'actualTonnage')).toBe(true);
    expect(data.columns.some((c) => c.key === 'truckLoadsInMonth')).toBe(true);
    expect(Array.isArray(data.rows)).toBe(true);
  });
});
