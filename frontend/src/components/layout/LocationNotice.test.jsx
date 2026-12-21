import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetSessionLocation, startSessionLocation } from '../../utils/sessionGeo.js';
import LocationNotice, { locationMessage } from './LocationNotice.jsx';

describe('asking for the location openly', () => {
  const original = navigator.geolocation;
  const useGeo = (impl) => Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition: vi.fn(impl) }, configurable: true });
  beforeEach(() => { resetSessionLocation(); sessionStorage.clear(); });
  afterEach(() => { Object.defineProperty(navigator, 'geolocation', { value: original, configurable: true }); resetSessionLocation(); vi.useRealTimers(); });

  it('says what to do in each case', () => {
    expect(locationMessage({ hasFix: true, secure: true })).toBeNull();
    expect(locationMessage({ status: 'pending', secure: false }).text).toMatch(/not secure \(http\)/);
    expect(locationMessage({ status: 'denied', secure: true }).text).toMatch(/set Location to Allow/);
    expect(locationMessage({ status: 'pending', permission: 'denied', secure: true }).button).toBe('Try again');
    expect(locationMessage({ status: 'unavailable', secure: true }).text).toMatch(/Privacy & security → Location/);
    expect(locationMessage({ status: 'pending', permission: 'prompt', secure: true }).button).toBe('Allow location');
  });

  it('shows a refusal at once and asks again from the button', () => {
    let answer = (_ok, fail) => fail({ code: 1 });
    useGeo((ok, fail) => answer(ok, fail));
    startSessionLocation();
    render(<LocationNotice />);
    expect(screen.getByText(/Location is blocked for FleetOps/)).toBeInTheDocument();
    answer = (ok) => ok({ coords: { latitude: -6.8, longitude: 39.28, accuracy: 20 }, timestamp: Date.now() });
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); });
    expect(screen.queryByText(/Location is blocked/)).not.toBeInTheDocument();
    expect(navigator.geolocation.getCurrentPosition).toHaveBeenCalledTimes(2);
  });

  it('waits a moment before asking, and "Not now" hides it for the tab', () => {
    vi.useFakeTimers();
    useGeo(() => {}); // the browser never answers
    startSessionLocation();
    render(<LocationNotice />);
    expect(screen.queryByText(/records your location/)).not.toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(4100); });
    expect(screen.getByText(/records your location/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByText(/records your location/)).not.toBeInTheDocument();
    expect(sessionStorage.getItem('fleetops.locationNotice.hidden')).toBe('1');
  });
});
