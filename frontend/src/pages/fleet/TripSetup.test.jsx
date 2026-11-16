import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const perms = vi.hoisted(() => ({ granted: new Set() }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: (p) => perms.granted.has(p), loading: false }) }));
vi.mock('./cargo/_shared.js', async (orig) => ({ ...(await orig()), requireCompanyId: () => 'c1' }));
vi.mock('./cargo/masters/CargoTypes.jsx', () => ({ default: () => <div>cargo types list</div> }));
vi.mock('../../components/common/BulkTools.jsx', () => ({ default: ({ label }) => <button type="button">Import {label}</button> }));
vi.mock('./cargo/masters/CargoRates.jsx', () => ({ default: () => <div>rates list</div> }));
vi.mock('./cargo/masters/CargoClients.jsx', () => ({ default: () => <div>client aliases</div> }));
vi.mock('./cargo/CargoThresholds.jsx', () => ({ default: () => <div>thresholds</div> }));
vi.mock('./cargo/CargoImport.jsx', () => ({ default: () => <div>historical import</div> }));
const { default: TripSetup } = await import('./TripSetup.jsx');

function Where() { return <output>{useLocation().pathname}</output>; }
const show = (path, granted = ['fleet.cargo.settings', 'fleet.cargo.import']) => {
  perms.granted = new Set(granted);
  return render(
    <ThemeProvider theme={buildTheme('light')}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/fleet/setup/:tab" element={<TripSetup />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  );
};

describe('trip setup', () => {
  it('names each page and shows what it holds', () => {
    show('/fleet/setup/cargo-types');
    expect(screen.getByRole('heading', { name: 'Cargo Types' })).toBeInTheDocument();
    expect(screen.getByText('cargo types list')).toBeInTheDocument();
  });

  it('has no Places page: places are the ends of routes', () => {
    show('/fleet/setup/places');
    expect(screen.getByText('/fleet/routes')).toBeInTheDocument();
  });

  it('keeps the cargo thresholds under Rules, and points to Routes for overstay and leg targets', () => {
    show('/fleet/setup/rules');
    expect(screen.getByText('thresholds')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Routes' })).toHaveAttribute('href', '/fleet/routes');
  });

  it('shows the import and the client spellings only to those allowed each', () => {
    show('/fleet/setup/import', ['fleet.cargo.import']);
    expect(screen.getByText('historical import')).toBeInTheDocument();
    expect(screen.queryByText('client aliases')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Import places' })).not.toBeInTheDocument();
    show('/fleet/setup/import', ['fleet.cargo.master']);
    expect(screen.getByRole('button', { name: 'Import places' })).toBeInTheDocument();
  });

  it('refuses a page without its permission, and sends an unknown one to Clients', () => {
    show('/fleet/setup/rates', ['fleet.trip.view']);
    expect(screen.getByText(/do not have permission/)).toBeInTheDocument();
    show('/fleet/setup/nothing');
    expect(screen.getByText('/fleet/clients')).toBeInTheDocument();
  });
});
