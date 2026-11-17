import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const inDays = (n) => new Date(Date.now() + n * 864e5).toISOString();
const scan = vi.hoisted(() => ({ data: null }));
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async () => ({ data: { data: scan.data } })) } }));
const { default: FleetQrDetails, documentState } = await import('./FleetQrDetails.jsx');

const show = () => render(
  <ThemeProvider theme={buildTheme('light')}>
    <MemoryRouter initialEntries={['/fleet/qr-details/tok']}><Routes><Route path="/fleet/qr-details/:token" element={<FleetQrDetails />} /></Routes></MemoryRouter>
  </ThemeProvider>,
);

describe('truck QR details', () => {
  it('names a document state from its expiry', () => {
    const now = new Date(2026, 10, 16);
    expect(documentState(new Date(2026, 10, 10), now).label).toBe('Expired 6d ago');
    expect(documentState(new Date(2026, 10, 26), now).label).toBe('10d left');
    expect(documentState(new Date(2027, 5, 1), now).label).toBe('Valid');
    expect(documentState(null).label).toBe('No expiry');
  });

  it('shows the truck, its crew with a call button, and each document with its state', async () => {
    scan.data = {
      entityType: 'VEHICLE',
      vehicle: { id: 'v1', registrationNumber: 'T101EPN', status: 'AVAILABLE', ownerName: 'SSN LIMITED', ownershipType: 'OWNED' },
      driver: { displayName: 'SIJA HASHIM', licenceNumber: '4000795478', employee: { personalPhone: '+255768887487' } },
      coordinator: { firstName: 'SCOTT', lastName: 'SCOTT' },
      trailer: { registrationNumber: 'T795EPU', status: 'AVAILABLE' },
      qr: { scanCount: 4 },
      compliance: [{ id: 'd1', kind: 'ROAD_LICENCE', expiryDate: inDays(-3) }, { id: 'd2', kind: 'INSURANCE', expiryDate: inDays(200) }],
      fuelTotals: { _count: { _all: 2 }, _sum: { litres: 410, totalAmount: 1200000 } },
    };
    show();
    expect(await screen.findByRole('heading', { name: 'T101EPN' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Open truck/ })).toBeInTheDocument();
    expect(screen.getByText('SIJA HASHIM')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Call SIJA HASHIM' })).toHaveAttribute('href', 'tel:+255768887487');
    expect(screen.getByText('T795EPU')).toBeInTheDocument();
    expect(screen.getByText('1 expired')).toBeInTheDocument();
    expect(screen.getByText(/^Expired \dd ago$/)).toBeInTheDocument();
    expect(screen.getByText('Valid')).toBeInTheDocument();
    expect(screen.getByText('TZS 1,200,000')).toBeInTheDocument();
  });
});
