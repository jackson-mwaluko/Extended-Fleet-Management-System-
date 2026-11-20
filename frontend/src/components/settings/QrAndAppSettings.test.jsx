import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const api = { get: vi.fn(async () => ({ data: { data: { fleetQr: { primary: null, secondary: null }, appQr: { primary: null, secondary: null }, appDownload: { sidebar: true, roles: [] } } } })), patch: vi.fn(async (_u, body) => ({ data: { data: body } })) };
vi.mock('../../api/client.js', () => ({ api }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
const { default: QrAndAppSettings } = await import('./QrAndAppSettings.jsx');

describe('Settings: QR codes and mobile app', () => {
  it('sets the truck QR colours and shows the app card only to drivers', async () => {
    render(<QrAndAppSettings />);
    expect(await screen.findByText('Truck and trailer QR labels')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Truck and trailer QR labels preview' })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Main colour #0d9488' })[0]);
    fireEvent.click(screen.getByText('Driver'));
    expect(screen.getByText('Show it to 1 role')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save for everyone' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/settings/qr-and-app', expect.objectContaining({
      fleetQr: { primary: '#0d9488', secondary: null },
      appDownload: { sidebar: true, roles: ['DRIVER'] },
    })));
  });
});
