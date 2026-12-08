import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const FUEL = {
  totalLitres: 450,
  transactions: [
    { id: 'f1', litres: 300, pricePerLitre: 3100, totalAmount: 930000, currency: 'TZS', filledAt: '2026-11-28T08:00:00Z', stationName: 'Puma Chalinze', odometer: 120400 },
    { id: 'f2', litres: 150, pricePerLitre: 3200, totalAmount: 480000, currency: 'TZS', filledAt: '2026-11-29T07:00:00Z', stationName: 'Lake Oil Mbeya' },
  ],
  requests: [
    { id: 'r1', status: 'APPROVED', approvedLitres: 120, stationName: 'Tunduma', createdAt: '2026-11-29T05:00:00Z' },
    { id: 'r2', status: 'RECONCILED', approvedLitres: 300, createdAt: '2026-11-28T06:00:00Z' },
  ],
};
const POINTS = [
  { id: 'p1', sequence: 1, locationName: 'Chalinze', stationName: 'Puma Chalinze', expectedLitres: 300, pricePerLitre: 3100, currency: 'TZS' },
  { id: 'p2', sequence: 2, locationName: 'Tunduma', stationName: null, expectedLitres: 100, pricePerLitre: 3300, currency: 'TZS' },
];
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async (url) => ({ data: { data: url.includes('refuel-points') ? POINTS : { fuel: FUEL } } })) } }));
vi.mock('./IssueFuelDialog.jsx', () => ({ pointPlace: (p) => p?.stationName || p?.locationName || '', default: ({ open, request, trip, presetPoint }) => (open ? <div>{request ? `issuing request ${request.id}` : presetPoint ? `issuing at ${presetPoint.id}` : `issuing for ${trip?.id}`}</div> : null) }));

const { default: TripFuelCard } = await import('./TripFuelCard.jsx');
const show = (props) => render(<ThemeProvider theme={buildTheme('light')}><TripFuelCard trip={{ id: 't1', fuelAllocationLitres: 400, vehicle: { registrationNumber: 'T146EQH' } }} {...props} /></ThemeProvider>);

describe("a trip's fuel", () => {
  it('shows allocation against what was issued, the cost and every fill', async () => {
    show();
    expect(await screen.findByText('450 L')).toBeInTheDocument(); // issued
    expect(screen.getByText('400 L')).toBeInTheDocument(); // allocated
    expect(screen.getByText('Over the allocation')).toBeInTheDocument();
    expect(screen.getByText('50 L')).toBeInTheDocument();
    expect(screen.getByText('TZS 1,410,000')).toBeInTheDocument();
    expect(screen.getByText('Puma Chalinze')).toBeInTheDocument();
    expect(screen.getByText('120,400 km')).toBeInTheDocument();
  });

  it('lists requests still to be issued, and issues them from here', async () => {
    show({ canIssue: true });
    expect(await screen.findByText('Fuel request · 120 L')).toBeInTheDocument();
    expect(screen.queryByText('Fuel request · 300 L')).not.toBeInTheDocument(); // already fuelled
    fireEvent.click(screen.getByRole('button', { name: 'Issue' }));
    expect(screen.getByText('issuing request r1')).toBeInTheDocument();
  });

  it('does not offer issuing without the permission', async () => {
    show({ canIssue: false });
    await screen.findByText('450 L');
    expect(screen.queryByRole('button', { name: /Issue/ })).not.toBeInTheDocument();
  });

  it("lists the route's planned refuelling, marks the stops already filled and issues at a stop", async () => {
    show({ canIssue: true, trip: { id: 't1', routeId: 'r1', fuelAllocationLitres: 400 } });
    expect(await screen.findByText('Planned refuelling on the route')).toBeInTheDocument();
    expect(screen.getByText('300 L planned · TZS 3,100/L · ≈ TZS 930,000')).toBeInTheDocument();
    expect(screen.getByText('300 L filled')).toBeInTheDocument(); // Puma Chalinze has a fill
    fireEvent.click(screen.getByRole('button', { name: 'Issue here' })); // Tunduma, not filled yet
    expect(screen.getByText('issuing at p2')).toBeInTheDocument();
  });
});
