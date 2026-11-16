import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const truck = (id, reg, status, trip) => ({ vehicle: { id, registrationNumber: reg, status }, trip, alerts: { expiredDocuments: [], openIssues: 0, workshopJobs: 0 }, fuel: {} });
const centre = {
  summary: { vehicles: 3, available: 1, activeTrips: 1, delayed: 0, breakdowns: 1, maintenance: 0, complianceBlocked: 0 },
  cards: [
    truck('a', 'T101EPN', 'AVAILABLE', null),
    truck('b', 'T145EQH', 'ASSIGNED', { id: 't1', number: 'TRP-1', status: 'LOADED', priority: 'NORMAL', safetyCleared: true }),
    truck('c', 'T200XYZ', 'BREAKDOWN', null),
  ],
  unassignedTrips: [],
};
const brief = {
  generatedAt: new Date().toISOString(),
  headline: { fleet: 10, onTrip: 2, ready: 6, workshopHold: 1, complianceHold: 1, sheqHold: 0, driverHold: 0 },
  criticalExceptions: [{ id: 'x', number: 'TRP-9', detail: 'Brakes' }],
  readiness: [
    { vehicle: { id: 'a', registrationNumber: 'T101EPN' }, status: 'READY', score: 100, blockers: [], warnings: [] },
    { vehicle: { id: 'c', registrationNumber: 'T200XYZ' }, status: 'BLOCKED', score: 40, blockers: [{ code: 'k', owner: 'WORKSHOP', reason: 'Open brake job' }], warnings: [] },
  ],
};
const stable = vi.hoisted(() => ({ refresh: () => {} }));
vi.mock('../../api/useApiData.js', () => ({
  useApiData: (url) => ({ data: url.includes('control-centre') ? centre : brief, loading: false, refreshing: false, error: null, refresh: stable.refresh }),
}));
const { default: FleetControlCentre, cardGroup } = await import('./FleetControlCentre.jsx');
const { default: OperationsControlTower, holdReasons } = await import('./OperationsControlTower.jsx');
const show = (ui) => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter>{ui}</MemoryRouter></ThemeProvider>);

describe('the operations control centre', () => {
  it('puts each truck in its stage', () => {
    expect(centre.cards.map(cardGroup)).toEqual(['AVAILABLE', 'PREPARING', 'EXCEPTION']);
  });

  it('shows the fleet as a flow and opens a stage with its trucks', () => {
    show(<FleetControlCentre />);
    expect(screen.getByText('Where the fleet is')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Preparing: 1 trucks' }));
    expect(screen.getByText('Preparing / Loading')).toBeInTheDocument();
    expect(screen.getAllByText('T145EQH').length).toBeGreaterThan(0);
  });
});

describe('the operations control tower', () => {
  it('shows the live position, the holds, and narrows readiness', () => {
    show(<OperationsControlTower />);
    expect(screen.getByText('Why trucks are held')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Critical Exceptions/ })).toBeInTheDocument();
    expect(screen.getByText('Clear for dispatch')).toBeInTheDocument();
    expect(screen.getByText('What is holding the fleet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Blocked/ }));
    expect(screen.queryByText('Clear for dispatch')).not.toBeInTheDocument();
    expect(screen.getAllByText('Open brake job').length).toBeGreaterThan(0);
  });
});

describe('what holds the fleet', () => {
  it('counts each reason across trucks, most common first', () => {
    const issue = (reason, owner) => ({ code: reason, reason, owner });
    const rows = [
      { blockers: [issue('No licence expiry', 'HR/Fleet'), issue('Insurance short', 'Compliance')], warnings: [] },
      { blockers: [issue('No licence expiry', 'HR/Fleet')], warnings: [] },
    ];
    expect(holdReasons(rows)).toEqual([
      { reason: 'No licence expiry', owner: 'HR/Fleet', count: 2 },
      { reason: 'Insurance short', owner: 'Compliance', count: 1 },
    ]);
  });
});
