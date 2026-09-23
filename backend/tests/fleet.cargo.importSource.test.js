import { describe, expect, it } from 'vitest';
import { findLoadingSource, matchesLegacyLoadingSource } from '../src/services/fleet/cargoImportSource.service.js';

const trip = {
  id: 'trip', companyId: 'company', shipmentNumber: 'GENERATED', createdAt: '2026-09-22T20:55:00Z',
  loadingPoint: 'DAR', offloadingPoint: 'KABWE', direction: 'NB',
  loadingRecords: [{ loadedAt: '2026-09-21T00:00:00Z', actualTonnage: 1 }],
};
const row = {
  tripId: null, errors: null,
  batch: { companyId: 'company', createdAt: '2026-09-22T20:51:00Z', committedAt: '2026-09-22T21:05:00Z' },
  sourceData: { truckRegistration: 'T 970 EMR', client: 'BENZECO', loadingPoint: 'DAR',
    destination: 'KABWE', direction: 'NB', actualTonnage: '1', loadingDate: '2026-09-21T00:00:00Z' },
};
describe('historical loading source recovery', () => {
  it('recovers the original client when both tripId and shipment number were omitted', () => {
    expect(findLoadingSource(trip, 'T970EMR', [row]).client).toBe('BENZECO');
  });
  it('does not use a different company, movement, failed row or later upload', () => {
    for (const change of [
      { companyId: 'other' }, { offloadingPoint: 'LUSAKA' },
      { createdAt: '2026-09-22T20:30:00Z' },
      { loadingRecords: [{ loadedAt: '2026-09-20', actualTonnage: 1 }] },
    ]) expect(matchesLegacyLoadingSource({ ...trip, ...change }, 'T970EMR', row)).toBe(false);
    expect(findLoadingSource(trip, 'T970EMR', [{ ...row, errors: [{ message: 'Skipped' }] }])).toEqual({});
    expect(findLoadingSource(trip, 'T970EMR', [{ ...row, batch: { ...row.batch, committedAt: null } }])).toEqual({});
  });
  it('does not guess between conflicting source rows', () => {
    expect(findLoadingSource(trip, 'T970EMR', [row, { ...row, sourceData: { ...row.sourceData, client: 'OTHER' } }])).toEqual({});
  });
  it('prefers a saved exact link even if operational details have since changed', () => {
    expect(findLoadingSource({ ...trip, offloadingPoint: 'NEW' }, 'T970EMR', [row, {
      ...row, tripId: 'trip', sourceData: { client: 'LINKED' },
    }]).client).toBe('LINKED');
  });
});
