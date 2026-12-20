import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { startSessionLocation, geoHeaders, resetSessionLocation } from './sessionGeo.js';

describe('session location', () => {
  const original = navigator.geolocation;
  beforeEach(() => resetSessionLocation());
  afterEach(() => { Object.defineProperty(navigator, 'geolocation', { value: original, configurable: true }); resetSessionLocation(); });
  const useGeo = (impl) => Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition: vi.fn(impl) }, configurable: true });

  it('says pending before anything is read', () => {
    expect(geoHeaders()).toEqual({ 'X-Geo-Status': 'pending' });
  });

  it('sends the fix with its age', () => {
    useGeo((ok) => ok({ coords: { latitude: -6.7924, longitude: 39.2083, accuracy: 42.4 }, timestamp: 1_000_000 }));
    startSessionLocation();
    expect(geoHeaders(1_000_000 + 90_000)).toEqual({ 'X-Geo': '-6.792400,39.208300,42,90' });
  });

  it('says denied when the person refuses', () => {
    useGeo((_ok, fail) => fail({ code: 1 }));
    startSessionLocation();
    expect(geoHeaders()).toEqual({ 'X-Geo-Status': 'denied' });
  });

  it('says unsupported without geolocation', () => {
    Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true });
    startSessionLocation();
    expect(geoHeaders()).toEqual({ 'X-Geo-Status': 'unsupported' });
  });
});
