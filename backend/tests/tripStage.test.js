import { describe, expect, it } from 'vitest';
import { tripStage, stageCounts, TRIP_STAGES } from '../src/services/fleet/tripStage.js';

describe('the stage of a trip, for coordinators', () => {
  it('puts every status in one stage from allocation to completion', () => {
    expect(tripStage('ALLOCATED')).toBe('Allocated');
    expect(tripStage('READY_FOR_LOADING')).toBe('Allocated');
    expect(tripStage('LOADING')).toBe('Loading');
    expect(tripStage('LOADED')).toBe('Loaded');
    expect(tripStage('AT_BORDER')).toBe('In transit');
    expect(tripStage('OFFLOADING')).toBe('Arrived');
    expect(tripStage('DELIVERED')).toBe('Offloaded');
    expect(tripStage('CLOSED')).toBe('Completed');
    expect(tripStage('DECLINED')).toBe('Cancelled');
  });

  it('counts trips at each stage, listing every stage', () => {
    const counts = stageCounts([{ status: 'LOADED' }, { status: 'IN_TRANSIT' }, { stage: 'In transit' }]);
    expect(Object.keys(counts)).toEqual(TRIP_STAGES);
    expect(counts).toMatchObject({ Loaded: 1, 'In transit': 2, Completed: 0 });
  });
});
