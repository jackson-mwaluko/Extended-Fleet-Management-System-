import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({ default: {}, prisma: {} }));
const { mergeQrApp } = await import('../src/controllers/settingsController.js');

describe('QR colours and the app download setting', () => {
  it('starts with the app colour and the sidebar card for everyone', () => {
    expect(mergeQrApp(null)).toEqual({ fleetQr: { primary: null, secondary: null }, appQr: { primary: null, secondary: null }, appDownload: { sidebar: true, roles: [] } });
  });
  it('keeps good colours and roles, drops bad ones', () => {
    const m = mergeQrApp({ fleetQr: { primary: '#0f766e', secondary: 'red' }, appDownload: { sidebar: false, roles: ['DRIVER', 'TRANSPORT_COORDINATOR', 'bad role'] } });
    expect(m.fleetQr).toEqual({ primary: '#0f766e', secondary: null });
    expect(m.appDownload).toEqual({ sidebar: false, roles: ['DRIVER', 'TRANSPORT_COORDINATOR'] });
  });
});
