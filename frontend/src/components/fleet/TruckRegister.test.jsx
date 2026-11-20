import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { buildTheme } from '../../theme/theme.js';
import { TruckRegister } from './TruckRegister.jsx';

const rows = [{ id: 'v1', registrationNumber: 'T101EPN', status: 'AVAILABLE', ownershipType: 'OWNED' }];

describe('the truck list menu', () => {
  it('offers the registration card next to the permanent QR', () => {
    const card = vi.fn();
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><TruckRegister rows={rows} loading={false} actions={{ open: vi.fn(), qr: vi.fn(), card }} /></MemoryRouter></ThemeProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'More for T101EPN' }));
    expect(screen.getByRole('menuitem', { name: /Permanent QR/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: /Registration card/ }));
    expect(card).toHaveBeenCalledWith(expect.objectContaining({ id: 'v1' }));
  });
});
