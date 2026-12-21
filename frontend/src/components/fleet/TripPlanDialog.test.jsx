import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http, default: http }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../utils/downloadBlob.js', () => ({ downloadBlob: vi.fn(), blobErrorMessage: vi.fn(async () => 'x') }));

const { default: TripPlanDialog, formFromPlan } = await import('./TripPlanDialog.jsx');

const plan = {
  trip: { id: 't1', number: 'TR-1', truck: 'T100AAA', driver: 'Juma', origin: 'Dar', destination: 'Lusaka', currency: 'TZS' },
  route: { name: 'Dar–Lusaka', distanceKm: 1900 },
  plan: {
    saved: false, distanceKm: 1900, overstayDays: 10, warningDays: 8, notes: '',
    stages: [{ stage: 'LOADING', label: 'Loading', description: 'Allocation to loaded', targetDays: 1, actualDays: 0.5, status: 'ON_TIME' }, { stage: 'BORDER', label: 'At border', description: 'Border in to out', targetDays: 3, actualDays: null, status: 'NOT_STARTED' }],
    stops: [{ kind: 'OVERNIGHT', locationName: 'Mikumi', nights: 1 }],
    fuelPoints: [{ locationName: 'Mbeya', stationName: 'Puma', expectedLitres: 300 }],
    charges: [{ category: 'WEIGHBRIDGE', location: 'Vigwaza', plannedAmount: 50000, currency: 'TZS' }],
  },
  actual: { overstay: { status: 'ON_TRACK' }, fuelIssuedLitres: 120, expenses: [], fines: [] },
  totals: { plannedFuelLitres: 300, plannedCharges: 50000, spent: 0, fines: 0, plannedNights: 1, chargeCompare: [{ category: 'WEIGHBRIDGE', planned: 50000, spent: 0 }] },
};
const view = (props = {}) => render(<ThemeProvider theme={buildTheme()}><TripPlanDialog tripId="t1" open onClose={vi.fn()} {...props} /></ThemeProvider>);

beforeEach(() => { http.get.mockReset(); http.put.mockReset(); http.get.mockResolvedValue({ data: { data: plan } }); http.put.mockResolvedValue({ data: { data: { ...plan, plan: { ...plan.plan, saved: true } } } }); });

describe('the trip plan window', () => {
  it('shows the plan from the route, with each stage beside what it took', async () => {
    view();
    expect(await screen.findByText(/Trip Plan · TR-1/)).toBeInTheDocument();
    expect(screen.getByText(/This plan comes from the route/)).toBeInTheDocument();
    expect(screen.getByText('At border')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Mikumi')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Vigwaza')).toBeInTheDocument();
  });

  it('keeps a route charge out of the manual list and opens the exclusion request', async () => {
    const charge = { id: 'p1', templateId: 'standard', source: 'ROUTE_TEMPLATE', category: 'TOLL', description: 'Gate toll', currency: 'TZS', plannedAmount: 5000 };
    const fixture = { ...plan, plan: { ...plan.plan, canExcludeCharges: true, charges: [charge] } };
    expect(formFromPlan(fixture).charges).toEqual([]);
    http.get.mockResolvedValueOnce({ data: { data: fixture } });
    view();
    fireEvent.click(await screen.findByRole('button', { name: 'Request exclusion' }));
    expect(await screen.findByRole('textbox', { name: /Why does this charge not apply/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send for approval' })).toBeDisabled();
  });

  it('adds a stop and saves the whole plan', async () => {
    view();
    await screen.findByDisplayValue('Mikumi');
    fireEvent.click(screen.getAllByRole('button', { name: 'Add stop' })[1]);
    const places = screen.getAllByLabelText('Place');
    fireEvent.change(places[places.length - 1], { target: { value: 'Tunduma' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));
    await waitFor(() => expect(http.put).toHaveBeenCalled());
    const [url, body] = http.put.mock.calls[0];
    expect(url).toBe('/fleet/trips/t1/plan');
    expect(body.stops.map((s) => s.locationName)).toEqual(['Mikumi', 'Tunduma']);
    expect(body.overstayDays).toBe(10);
  });

  it('is read-only for someone who may not change it', async () => {
    view({ canEdit: false });
    await screen.findByDisplayValue('Mikumi');
    expect(screen.queryByRole('button', { name: 'Save plan' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add charge' })).not.toBeInTheDocument();
  });

  it('turns the server plan into the form', () => {
    expect(formFromPlan(plan).stages).toEqual([{ stage: 'LOADING', targetDays: 1 }, { stage: 'BORDER', targetDays: 3 }]);
  });
});
