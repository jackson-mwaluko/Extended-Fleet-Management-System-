import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {}, prisma: {} }));
const { tcTrailerFilter } = await import('../src/controllers/fleet/registryController.js');

describe('trailers a Transport Coordinator sees', () => {
  it('only those on their own or covered trucks', () => {
    expect(tcTrailerFilter({ isTc: true, wholeRegister: false, truckIds: ['v1', 'v2'], forHook: false }))
      .toEqual({ OR: [{ assignedVehicleId: { in: ['v1', 'v2'] } }] });
  });
  it('plus every free trailer when hooking one to a truck', () => {
    expect(tcTrailerFilter({ isTc: true, wholeRegister: false, truckIds: ['v1'], forHook: true }))
      .toEqual({ OR: [{ assignedVehicleId: { in: ['v1'] } }, { assignedVehicleId: null }] });
  });
  it('nothing when they have no trucks yet', () => {
    expect(tcTrailerFilter({ isTc: true, wholeRegister: false, truckIds: [], forHook: false })).toEqual({ id: { in: [] } });
  });
  it('the whole list for a TC with the Fleet Asset Officer duty, and for everyone else', () => {
    expect(tcTrailerFilter({ isTc: true, wholeRegister: true, truckIds: [], forHook: false })).toBeNull();
    expect(tcTrailerFilter({ isTc: false, wholeRegister: false, truckIds: [], forHook: false })).toBeNull();
  });
});
