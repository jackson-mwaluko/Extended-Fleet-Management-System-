import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const settings = { appDownload: { sidebar: true, roles: [] } };
vi.mock('../../api/client.js', () => ({ baseURL: '/api', api: { get: vi.fn(async (url) => (url === '/settings/qr-and-app'
  ? { data: { data: settings } }
  : { data: { data: { available: true, version: '0.1.0', sizeBytes: 25869858, builtAt: '2026-11-10T10:00:00Z', downloadUrl: '/api/public/app/android/apk' } } })) } }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'TRANSPORT_COORDINATOR' } }) }));
const { default: GetMobileApp, apkUrl } = await import('./GetMobileApp.jsx');
const { showsAppCard } = await import('../../utils/qrAndApp.js');

describe('Get the mobile app', () => {
  it('builds an address a phone can open', () => {
    expect(apkUrl('/api', 'https://fleet.example.com')).toBe('https://fleet.example.com/api/public/app/android/apk');
    expect(apkUrl('https://api.example.com/api/', 'https://x')).toBe('https://api.example.com/api/public/app/android/apk');
  });

  it('shows the card with version and size, a download link and the QR', async () => {
    localStorage.removeItem('fleetops.sidebar.appCardFolded');
    render(<GetMobileApp />);
    expect(await screen.findByText('FleetOps mobile')).toBeInTheDocument();
    expect(screen.getByText(/v0.1.0 · 25 MB/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Download APK/ })).toHaveAttribute('href', expect.stringContaining('/api/public/app/android/apk'));
    fireEvent.click(screen.getByRole('button', { name: 'Show the QR code' }));
    expect(await screen.findByRole('img', { name: 'QR code to download the FleetOps app' })).toBeInTheDocument();
    expect(screen.getByText('Scan to download')).toBeInTheDocument();
  });

  it('folds into a slim row, remembered', async () => {
    render(<GetMobileApp />);
    fireEvent.click(await screen.findByRole('button', { name: 'Fold the app card' }));
    expect(screen.getByText('FleetOps for Android')).toBeInTheDocument();
    expect(localStorage.getItem('fleetops.sidebar.appCardFolded')).toBe('1');
    // The folded bar still has the QR.
    fireEvent.click(screen.getByRole('button', { name: 'Show the QR code' }));
    expect(await screen.findByText('Scan to download')).toBeInTheDocument();
    localStorage.removeItem('fleetops.sidebar.appCardFolded');
  });

  it('follows the admin: off, or only for the roles picked', () => {
    expect(showsAppCard({ appDownload: { sidebar: true, roles: [] } }, 'DRIVER')).toBe(true);
    expect(showsAppCard({ appDownload: { sidebar: false, roles: [] } }, 'DRIVER')).toBe(false);
    expect(showsAppCard({ appDownload: { sidebar: true, roles: ['DRIVER'] } }, 'DRIVER')).toBe(true);
    expect(showsAppCard({ appDownload: { sidebar: true, roles: ['DRIVER'] } }, 'TRANSPORT_COORDINATOR')).toBe(false);
  });
});
