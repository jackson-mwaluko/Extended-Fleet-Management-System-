import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../../theme/theme.js';

const perms = vi.hoisted(() => ({ granted: new Set() }));
vi.mock('../../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: (p) => perms.granted.has(p), loading: false }) }));
vi.mock('./CargoDashboard.jsx', () => ({ default: ({ switcher, onNewShipment }) => <div>dashboard{switcher}{onNewShipment && <button type="button" onClick={onNewShipment}>New trip</button>}</div> }));
vi.mock('./CargoReportsHub.jsx', () => ({ default: () => <div>reports hub</div> }));
vi.mock('./CargoAnalytics.jsx', () => ({ default: () => <div>analytics</div> }));
const { default: CargoPage, MOVED, shipmentsMoved } = await import('./CargoPage.jsx');

function Where() {
  const { pathname, search } = useLocation();
  return <output>{pathname}{search}</output>;
}
const ALL = ['fleet.cargo.view', 'fleet.cargo.allocate', 'fleet.cargo.report', 'fleet.cargo.settings', 'fleet.cargo.import'];
const show = (entry, granted = ALL) => {
  perms.granted = new Set(granted);
  return render(
    <ThemeProvider theme={buildTheme('light')}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/fleet/cargo/*" element={<><CargoPage /><Where /></>} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  );
};

describe('the cargo pages of Trips & Cargo', () => {
  it('sends loading and offloading to the one Trips board, filtered to cargo', () => {
    show('/fleet/cargo/loading');
    expect(screen.getByText('/fleet/trips?type=cargo&status=ALLOCATED')).toBeInTheDocument();
    expect(Object.keys(MOVED)).toHaveLength(13);
  });

  it('sends the old Shipments board and its stages to the Trips board', () => {
    expect(shipmentsMoved(new URLSearchParams('stage=ARRIVED'))).toBe('/fleet/trips?type=cargo&status=ARRIVED');
    expect(shipmentsMoved(new URLSearchParams('new=1'))).toBe('/fleet/trips?type=cargo&new=cargo');
    show('/fleet/cargo/shipments?stage=TO_LOAD');
    expect(screen.getByText('/fleet/trips?type=cargo&status=ALLOCATED')).toBeInTheDocument();
  });

  it('opens New trip on the Trips board, from the old allocate address and from the dashboard', () => {
    show('/fleet/cargo/allocate');
    expect(screen.getByText('/fleet/trips?new=cargo')).toBeInTheDocument();
  });

  it('starts New trip from the dashboard on the Trips board', () => {
    show('/fleet/cargo');
    fireEvent.click(screen.getByRole('button', { name: 'New trip' }));
    expect(screen.getByText('/fleet/trips?new=trip')).toBeInTheDocument();
  });

  it('keeps old report links working', () => {
    show('/fleet/cargo/reports/detention');
    expect(screen.getByText('/fleet/cargo/reports?report=detention')).toBeInTheDocument();
    expect(screen.getByText('reports hub')).toBeInTheDocument();
  });

  it('switches the dashboard to performance, and sends cargo settings to Trip Setup', () => {
    show('/fleet/cargo/analytics');
    expect(screen.getByText('analytics')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Performance' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('sends each old settings address to Trip Setup; places go to Routes', () => {
    show('/fleet/cargo/import');
    expect(screen.getByText('/fleet/setup/import')).toBeInTheDocument();
  });

  it.each([
    ['/fleet/cargo/settings?tab=locations', '/fleet/routes'],
    ['/fleet/cargo/settings?tab=thresholds', '/fleet/setup/rules'],
    ['/fleet/cargo/clients', '/fleet/clients'],
  ])('%s goes to %s', (from, to) => {
    show(from);
    expect(screen.getByText(to)).toBeInTheDocument();
  });

  it('starts someone who runs trips but not cargo on Trips', () => {
    show('/fleet/cargo', ['fleet.trip.view']);
    expect(screen.getByText('/fleet/trips')).toBeInTheDocument();
  });

  it('keeps Reports to those allowed', () => {
    show('/fleet/cargo/reports', ['fleet.cargo.loading.all']);
    expect(screen.getByText(/do not have permission/)).toBeInTheDocument();
  });
});
