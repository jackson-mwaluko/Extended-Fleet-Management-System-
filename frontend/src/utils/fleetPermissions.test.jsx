import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearFleetPermissionCache, useFleetPermissions } from './fleetPermissions.js';

const state = vi.hoisted(() => ({ user: null, company: null, get: vi.fn() }));
vi.mock('../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: state.user }) }));
vi.mock('../api/client.js', () => ({ api: { get: state.get }, getActingCompany: () => state.company }));

beforeEach(() => { clearFleetPermissionCache(); state.company = null; state.user = null; state.get.mockReset(); });

describe('Fleet permission cache isolation', () => {
  it('uses the signed-in user for pages that do not pass an explicit user', async () => {
    state.user = { id: 'a', role: 'GCFO', fleetPermissions: ['fleet.fuel.view'] };
    state.get.mockResolvedValue({ data: { data: ['fleet.fuel.view'] } });
    const { result } = renderHook(() => useFleetPermissions());
    expect(result.current.can('fleet.fuel.view')).toBe(true);
    expect(result.current.can('fleet.fuel.approve')).toBe(false);
    await waitFor(() => expect(state.get).toHaveBeenCalled());
  });

  it('does not carry grants into a different account or company', async () => {
    state.user = { id: 'a', role: 'GCFO' };
    state.get.mockResolvedValueOnce({ data: { data: ['fleet.fuel.view'] } });
    const { result, rerender } = renderHook(() => useFleetPermissions());
    await waitFor(() => expect(result.current.can('fleet.fuel.view')).toBe(true));
    state.user = { id: 'b', role: 'EMPLOYEE' };
    state.get.mockResolvedValue({ data: { data: [] } });
    rerender();
    expect(result.current.can('fleet.fuel.view')).toBe(false);
    await waitFor(() => expect(result.current.loading).toBe(false));
    state.user = { id: 'a', role: 'GCFO', fleetPermissions: ['fleet.fuel.view'] };
    state.company = 'another-company';
    rerender();
    expect(result.current.can('fleet.fuel.view')).toBe(false);
    await waitFor(() => expect(result.current.loading).toBe(false));
  });

  it('does not restore a cleared cache when an older request finishes', async () => {
    let resolve;
    state.user = { id: 'a', role: 'GCFO' };
    state.get.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const first = renderHook(() => useFleetPermissions());
    first.unmount();
    clearFleetPermissionCache();
    await act(async () => resolve({ data: { data: ['fleet.fine.approve'] } }));
    state.get.mockResolvedValue({ data: { data: [] } });
    const second = renderHook(() => useFleetPermissions());
    expect(second.result.current.can('fleet.fine.approve')).toBe(false);
    await waitFor(() => expect(second.result.current.loading).toBe(false));
  });
});
