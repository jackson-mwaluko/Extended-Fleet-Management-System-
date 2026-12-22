import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('../api/client.js', () => ({ api: { get: vi.fn() } }));
import { api } from '../api/client.js';
import MobileDevices, { ago } from './MobileDevices.jsx';
import ActivityLog, { clientOf } from './ActivityLog.jsx';

const now = Date.now();
const device = {
  id: 'd1', installId: 'abc-12345678', platform: 'android', manufacturer: 'samsung', model: 'SM-A515F',
  osVersion: 'Android 14 (SDK 34)', appVersion: '0.1.3', appBuild: '4', opens: 7, pushEnabled: true,
  firstSeenAt: new Date(now - 3 * 86400000).toISOString(), lastSeenAt: new Date(now - 5 * 60000).toISOString(),
  lastOpenedAt: new Date(now - 5 * 60000).toISOString(), lastIp: '10.0.0.1',
  lastLatitude: -6.7924, lastLongitude: 39.2083, lastLocationAccuracy: 20, lastLocationAt: new Date(now - 5 * 60000).toISOString(), locationStatus: null,
  user: { firstName: 'Asha', lastName: 'Driver', email: 'asha@example.com' },
};

describe('mobile devices register', () => {
  beforeEach(() => api.get.mockReset());

  it('shows the totals and each phone, and opens its details', async () => {
    api.get.mockResolvedValue({ data: { data: [device], summary: { total: 1, active24h: 1, active7d: 1, active30d: 1, newLast7d: 1, users: 1, byPlatform: { android: 1 }, byAppVersion: { '0.1.3': 1 } } } });
    render(<MobileDevices />);
    expect(await screen.findByText('samsung SM-A515F')).toBeInTheDocument();
    expect(screen.getByText('Phones with the app')).toBeInTheDocument();
    expect(screen.getByText('Asha Driver')).toBeInTheDocument();
    expect(screen.getAllByText('5 min ago').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText('samsung SM-A515F'));
    expect(await screen.findByText('abc-12345678')).toBeInTheDocument();
  });

  it('says when no phone has checked in yet', async () => {
    api.get.mockResolvedValue({ data: { data: [], summary: { total: 0, active24h: 0, active7d: 0, active30d: 0, newLast7d: 0, users: 0, byPlatform: {}, byAppVersion: {} } } });
    render(<MobileDevices />);
    expect(await screen.findByText('No phones yet')).toBeInTheDocument();
  });

  it('words elapsed time', () => {
    expect(ago(new Date(now - 10000), now)).toBe('just now');
    expect(ago(new Date(now - 2 * 3600000), now)).toBe('2 h ago');
    expect(ago(new Date(now - 86400000), now)).toBe('1 day ago');
  });
});

describe('activity log app source', () => {
  it('names the phone for mobile actions and Web otherwise', () => {
    expect(clientOf({ metadata: { client: { channel: 'mobile', model: 'Pixel 8' } } }).label).toBe('Mobile · Pixel 8');
    expect(clientOf({ metadata: { client: { channel: 'web' } } }).label).toBe('Web');
    expect(clientOf({ metadata: null })).toBeNull();
  });

  it('marks a mobile sign-in in the timeline', async () => {
    api.get.mockResolvedValue({ data: { data: [{ id: 'a1', action: 'LOGIN', entity: 'Auth', createdAt: new Date().toISOString(), user: { firstName: 'Asha', lastName: 'Driver' }, metadata: { client: { channel: 'mobile', model: 'samsung SM-A515F' } } }], meta: { total: 1 } } });
    render(<ActivityLog />);
    expect(await screen.findByText('Mobile · samsung SM-A515F')).toBeInTheDocument();
    expect(screen.queryByText('Auth')).not.toBeInTheDocument();
  });
});

describe('ICT mobile devices page', () => {
  it('shows the register under its own heading', async () => {
    api.get.mockResolvedValue({ data: { data: [device], summary: { total: 1, active24h: 1, active7d: 1, active30d: 1, newLast7d: 1, users: 1, byPlatform: { android: 1 }, byAppVersion: { '0.1.3': 1 } } } });
    const { default: IctMobileDevices } = await import('./ict/IctMobileDevices.jsx');
    render(<IctMobileDevices />);
    expect(screen.getByText('Mobile Devices')).toBeInTheDocument();
    expect(await screen.findByText('samsung SM-A515F')).toBeInTheDocument();
  });
});

describe('location in the log and register', () => {
  beforeEach(() => api.get.mockReset());

  it('links each phone to a map of its last place', async () => {
    api.get.mockResolvedValue({ data: { data: [device], summary: { total: 1, active24h: 1, active7d: 1, active30d: 1, newLast7d: 1, users: 1, byPlatform: { android: 1 }, byAppVersion: { '0.1.3': 1 } } } });
    render(<MobileDevices />);
    const link = await screen.findByRole('link', { name: 'Map' });
    expect(link).toHaveAttribute('href', expect.stringContaining('-6.7924,39.2083'));
  });

  it('shows where an action happened, or that there was no location', async () => {
    api.get.mockResolvedValue({ data: { data: [
      { id: 'a1', action: 'LOGIN', entity: 'Auth', createdAt: new Date().toISOString(), user: { firstName: 'A', lastName: 'B' }, metadata: { client: { channel: 'web', location: { lat: -6.8, lng: 39.2, accuracy: 30 } } } },
      { id: 'a2', action: 'LOGIN', entity: 'Auth', createdAt: new Date().toISOString(), user: { firstName: 'C', lastName: 'D' }, metadata: { client: { channel: 'mobile', locationStatus: 'denied' } } },
    ], meta: { total: 2 } } });
    render(<ActivityLog />);
    expect(await screen.findByRole('link', { name: 'Map' })).toHaveAttribute('href', expect.stringContaining('-6.8,39.2'));
    expect(screen.getByText('No location')).toBeInTheDocument();
  });
});

describe('activity details', () => {
  beforeEach(() => api.get.mockReset());

  it('opens a row to show the person, browser, IP and place', async () => {
    api.get.mockResolvedValue({ data: { data: [{
      id: 'a1', action: 'LOGIN', entity: 'Auth', ipAddress: '41.59.1.2', createdAt: '2026-12-20T07:29:00.000Z',
      user: { firstName: 'Admin', lastName: 'Admin', email: 'admin@example.com', role: 'SUPER_ADMIN' },
      metadata: { client: { channel: 'web', browser: 'Chrome 131', os: 'Windows 10/11', deviceType: 'computer', userAgent: 'Mozilla/5.0 test', location: { lat: -6.8, lng: 39.2, accuracy: 30, at: '2026-12-20T07:28:00.000Z' } } },
    }], meta: { total: 1 } } });
    render(<ActivityLog />);
    expect(await screen.findByText('Web · Chrome 131')).toBeInTheDocument();
    expect(screen.queryByText('41.59.1.2')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }));
    expect(await screen.findByText('41.59.1.2')).toBeInTheDocument();
    expect(screen.getByText('Windows 10/11')).toBeInTheDocument();
    expect(screen.getByText('Computer')).toBeInTheDocument();
    expect(screen.getByText('admin@example.com')).toBeInTheDocument();
    expect(screen.getByText('-6.800000, 39.200000')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open in Google Maps' })).toHaveAttribute('href', expect.stringContaining('-6.8,39.2'));
  });

  it('shows the phone for a mobile action, and says when nothing was recorded', async () => {
    api.get.mockResolvedValue({ data: { data: [
      { id: 'm1', action: 'APP_OPEN', entity: 'MobileDevice', createdAt: new Date().toISOString(), user: { firstName: 'A', lastName: 'B' }, metadata: { name: 'Pixel 8', client: { channel: 'mobile', model: 'Google Pixel 8', osVersion: 'Android 15', appVersion: '0.1.3', deviceId: 'abc-12345678', locationStatus: 'denied' } } },
      { id: 'o1', action: 'LOGIN', entity: 'Auth', createdAt: new Date().toISOString(), user: { firstName: 'C', lastName: 'D' }, metadata: null },
    ], meta: { total: 2 } } });
    render(<ActivityLog />);
    const rows = await screen.findAllByRole('button', { name: 'Show details' });
    fireEvent.click(rows[0]);
    expect(await screen.findByText('Google Pixel 8')).toBeInTheDocument();
    expect(screen.getByText('abc-12345678')).toBeInTheDocument();
    expect(screen.getByText('Location permission was refused')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Show details' })[0]);
    expect(await screen.findByText(/were not recorded for this entry/)).toBeInTheDocument();
  });
});

describe('activity log areas', () => {
  beforeEach(() => api.get.mockReset());

  it('narrows to E-Office records, also when opened from the old E-Office audit link', async () => {
    window.history.pushState({}, '', '/activity?area=office');
    api.get.mockResolvedValue({ data: { data: [{ id: 'o1', action: 'DOC_CENTRE_COMPOSE', entity: 'ComposedDocument', createdAt: new Date().toISOString(), user: { firstName: 'Test', lastName: 'Test' } }], meta: { total: 1 } } });
    render(<ActivityLog />);
    expect(await screen.findByText('ComposedDocument')).toBeInTheDocument();
    expect(api.get).toHaveBeenLastCalledWith('/activity', { params: expect.objectContaining({ area: 'office' }) });
    window.history.pushState({}, '', '/');
  });
});
