/*
 * The 3D engine itself needs WebGL, which a test browser does not have, so it
 * is stubbed; what is tested is everything around it — the record beside the
 * truck says the true thing, and "loading" is never read as "none".
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

vi.mock('@google/model-viewer', () => ({}));
const parts = vi.hoisted(() => ({
  available: true,
  states: { STEER_TYRE_RIGHT: { status: 'CRITICAL', openDefects: 1, worstSeverity: 'SERIOUS' } },
  reports: [{ id: 'r1', reportNumber: 'WS-2026-0142', status: 'ACKNOWLEDGED', severity: 'SERIOUS', description: 'Sidewall bulge', createdAt: '2026-11-10T00:00:00Z', photos: 2, componentCode: 'STEER_TYRE_RIGHT', jobs: [] }],
  checks: [],
}));
const http = vi.hoisted(() => ({ get: vi.fn(async () => ({ data: { data: parts } })), post: vi.fn(async () => ({ data: { data: {} } })) }));
vi.mock('../../api/client.js', () => ({ api: http }));
const {
  default: TruckShowcase, documentStatus, VIEWS, TRUCK_MODEL, nextService, costThisYear, utilizationThisMonth, compactMoney, reportDefectLink,
} = await import('./TruckShowcase.jsx');

function Where() { const l = useLocation(); return <div data-testid="where">{l.pathname}{l.search}</div>; }

const vehicle = {
  id: 'v1', registrationNumber: 'T102EPN', make: 'Shacman', model: 'X3000', year: 2024, chassisNumber: 'LZZ5C3NB8RA123456',
  engineNumber: '430HP-2024-098765', ownerName: 'SSN LIMITED', status: 'AVAILABLE', currentOdometer: '128540.4', payloadCapacity: '30', tankCapacity: '400',
};
const ops = {
  trailer: { registrationNumber: 'T793EPU' },
  driver: { displayName: 'ABDALLAH MOHAMED ZINGILI' },
  activeTrip: null,
  compliance: { vehicle: { items: [
    { label: 'LATRA Expiry', typeCode: 'LATRA', status: 'VALID', document: { expiryDate: '2027-08-20T00:00:00Z' } },
    { label: 'Insurance Expiry', typeCode: 'INSURANCE', status: 'EXPIRED', document: { expiryDate: '2026-10-01T00:00:00Z' } },
  ] } },
  history: { trips: [{ createdAt: '2026-11-01T00:00:00Z' }], fuel: { litres: 812.6, rows: [{}, {}] } },
};
const NOW = new Date(2026, 10, 15, 12);
const maintenance = {
  summary: { totalJobs: 3, currency: 'TZS' },
  plans: [{ taskName: 'Engine service', intervalDays: 90, lastServiceDate: new Date(2026, 9, 1, 12).toISOString() }],
  duePlans: [],
  jobs: [{ totalCost: 24800000, createdAt: '2026-03-01T00:00:00Z' }, { totalCost: 999, createdAt: '2025-12-30T00:00:00Z' }],
};
const paint = (props) => render(
  <ThemeProvider theme={buildTheme('light')}>
    <MemoryRouter initialEntries={['/fleet/vehicles/v1']}>
      <Routes>
        <Route path="/fleet/vehicles/:id" element={<TruckShowcase vehicle={vehicle} maintenance={maintenance} now={NOW} {...props} />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  </ThemeProvider>,
);

describe('the truck showcase', () => {
  it('shows the 3D truck with its record, trailer and driver beside it', () => {
    paint({ ops });
    expect(document.querySelector(`model-viewer[src="${TRUCK_MODEL}"]`)).toBeTruthy();
    for (const text of ['T102EPN', 'Shacman X3000', 'Tractor Head + Trailer', 'LZZ5C3NB8RA123456', 'SSN LIMITED', 'ABDALLAH MOHAMED ZINGILI', 'T793EPU', 'TZS 24.8M', 'Not on a trip']) {
      expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    }
    expect(screen.getByText('Valid (exp: 20 Aug 2027)')).toBeInTheDocument();
    expect(screen.getByText('Expired (exp: 1 Oct 2026)')).toBeInTheDocument();
    // Next service: 1 Oct + 90 days = 30 Dec, 45 days from 15 Nov.
    expect(screen.getByText('30 Dec 2026 (45 days)')).toBeInTheDocument();
    // The overview's cards, as in the design.
    for (const title of ['3D View', 'Vehicle Information', 'Truck Health', 'Trailer Information', 'Driver Information', 'Quick Actions', 'Live Location', 'Recent Activity']) {
      expect(screen.getAllByText(title).length).toBeGreaterThan(0);
    }
    expect(screen.getByText('No service overdue')).toBeInTheDocument();
    // No GPS feed: the map's place says so rather than inventing a position.
    expect(screen.getByText('The map appears here once a GPS feed is connected.')).toBeInTheDocument();
    expect(screen.getByText('No tracker')).toBeInTheDocument();
  });

  it('says "Loading…" while it waits, never "not hooked"', () => {
    paint({ ops: null, opsState: 'loading' });
    expect(screen.getAllByText('Loading…').length).toBeGreaterThanOrEqual(3);
    expect(screen.queryByText('Not Hooked')).toBeNull();
    expect(screen.queryByText('Not Assigned')).toBeNull();
  });

  it('says what is genuinely missing once it has heard back', () => {
    paint({ ops: { trailer: null, driver: null, compliance: { vehicle: { items: [] } }, history: { trips: [], fuel: { litres: 0, rows: [] } } } });
    expect(screen.getByText('Not Hooked')).toBeInTheDocument();
    expect(screen.getByText('Not Assigned')).toBeInTheDocument();
    expect(screen.getByText('Tractor Head')).toBeInTheDocument();
    expect(screen.getAllByText('Not on record').length).toBe(2);
  });

  it('moves the camera when a view is picked', () => {
    paint({ ops });
    const viewer = document.querySelector('model-viewer');
    fireEvent.click(screen.getByRole('button', { name: 'Rear' }));
    expect(viewer.cameraOrbit).toBe(VIEWS.find((v) => v.key === 'REAR').orbit);
    expect(screen.getByRole('button', { name: 'Rear' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('a document in a few words', () => {
  it('finds the requirement by whatever the company calls it', () => {
    const items = ops.compliance.vehicle.items;
    expect(documentStatus(items, /ROAD|LATRA|LICEN/i)).toMatchObject({ tone: 'success', text: 'Valid (exp: 20 Aug 2027)' });
    expect(documentStatus(items, /INSUR/i)).toMatchObject({ tone: 'error' });
    expect(documentStatus(items, /C28/i)).toBeNull();
  });
});

describe('the figures under the truck', () => {
  const now = new Date(2026, 10, 15, 12);

  it('finds the soonest service, by date or by distance', () => {
    expect(nextService([], 1000, now)).toBeNull();
    const byDate = nextService([{ taskName: 'Oil', intervalDays: 30, lastServiceDate: new Date(2026, 9, 1, 12).toISOString() }], null, now);
    expect(byDate).toMatchObject({ overdue: true, text: 'Overdue by 15 days', tone: 'error' });
    const byKm = nextService([{ taskName: 'Tyres', intervalKm: 10000, lastServiceKm: 120000 }], 128000, now);
    expect(byKm).toMatchObject({ task: 'Tyres', text: 'In 2,000 km', tone: 'warning' });
    // 2,000 km (~5 days) comes before a date 45 days away.
    expect(nextService([
      { taskName: 'Engine', intervalDays: 90, lastServiceDate: new Date(2026, 9, 1, 12).toISOString() },
      { taskName: 'Tyres', intervalKm: 10000, lastServiceKm: 120000 },
    ], 128000, now).task).toBe('Tyres');
    expect(nextService([{ taskName: 'Off', isActive: false, intervalDays: 1, lastServiceDate: '2020-01-01' }], 0, now)).toBeNull();
  });

  it('counts only this year in the maintenance cost', () => {
    expect(costThisYear([{ totalCost: '100', createdAt: '2026-01-02' }, { totalCost: 50, completedAt: '2026-05-01', createdAt: '2025-12-01' }, { totalCost: 7, createdAt: '2025-06-01' }], now)).toBe(150);
  });

  it('measures the share of this month spent on a trip, counting overlaps once', () => {
    const day = (d) => new Date(2026, 10, d, 12).toISOString();
    // 14.5 days elapsed (1 Nov 00:00 → 15 Nov 12:00); 1 Nov noon → 8 Nov noon is 7 of them.
    expect(utilizationThisMonth([], now)).toBe(0);
    expect(utilizationThisMonth([{ status: 'COMPLETED', actualDeparture: day(1), actualArrival: day(8) }], now)).toBe(48);
    expect(utilizationThisMonth([
      { status: 'COMPLETED', actualDeparture: day(1), actualArrival: day(8) },
      { status: 'COMPLETED', actualDeparture: day(5), actualArrival: day(8) },
      { status: 'CANCELLED', actualDeparture: day(9), actualArrival: day(14) },
    ], now)).toBe(48);
    // A trip still running counts up to now; one that began last month counts from the 1st.
    expect(utilizationThisMonth([{ status: 'IN_TRANSIT', actualDeparture: '2026-10-20T00:00:00' }], now)).toBe(100);
  });

  it('says money the way it is said in a meeting', () => {
    expect(compactMoney(24800000)).toBe('TZS 24.8M');
    expect(compactMoney(950, 'USD')).toBe('USD 950');
    expect(compactMoney(1240000000)).toBe('TZS 1.2B');
  });
});

describe('the parts of this truck', () => {
  it('lists the parts in trouble, opens one, and reports a defect against it through Report an Issue', async () => {
    paint({ ops });
    await waitFor(() => expect(screen.getByText('Front Right Tyre')).toBeInTheDocument());
    expect(http.get).toHaveBeenCalledWith('/fleet/vehicles/v1/components', expect.anything());
    fireEvent.click(screen.getByText('Front Right Tyre'));
    expect(screen.getByText('Open defects (1)')).toBeInTheDocument();
    expect(screen.getAllByText('WS-2026-0142').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Report a defect' }));
    expect(screen.getByTestId('where').textContent).toBe('/report?serviceArea=WORKSHOP&vehicleId=v1&component=STEER_TYRE_RIGHT');
  });

  it('records an inspection of a part and reloads its history', async () => {
    paint({ ops });
    await waitFor(() => expect(screen.getByText('Front Right Tyre')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Front Right Tyre'));
    fireEvent.click(screen.getByRole('button', { name: 'Record inspection' }));
    fireEvent.click(screen.getByRole('button', { name: 'Needs attention' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save inspection' }));
    expect(screen.getByText('Say what is wrong with it.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('What is wrong with it?'), { target: { value: 'Tread worn to 3 mm' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save inspection' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/fleet/vehicles/v1/components/STEER_TYRE_RIGHT/checks', {
      status: 'WARNING', notes: 'Tread worn to 3 mm', name: 'Front Right Tyre', section: 'Tractor',
    }));
  });

  it('links a defect report to the truck and the part', () => {
    expect(reportDefectLink('v 1', { code: 'ENGINE' })).toBe('/report?serviceArea=WORKSHOP&vehicleId=v+1&component=ENGINE');
  });
});
