/*
 * The compliance dashboard derives every figure from one payload. These cases
 * check the derivation says the true thing — a trailer is counted as a
 * trailer, an expiring document is still in date, an empty register is not
 * 100% compliant — and that the page renders the result.
 */
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';
import { ComplianceHero, complianceFigures, pickFeaturedAsset, randomOther, rankAssets } from '../../components/dashboard/complianceDeck.jsx';
import Compliance from './Compliance.jsx';

const payload = vi.hoisted(() => ({ dashboard: null }));

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn((url) => Promise.resolve({
      data: { data: url === '/fleet/compliance/dashboard' ? payload.dashboard : url === '/fleet/compliance/settings' ? null : [] },
    })),
  },
  getActingCompany: () => 'c1',
  setActingCompany: vi.fn(),
}));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'SUPER_ADMIN' } }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({
  useFleetPermissions: () => ({ can: () => true, loading: false, error: null, reload: vi.fn() }),
  default: () => ({ can: () => true, loading: false, error: null, reload: vi.fn() }),
}));
vi.mock('../../components/fleet/FleetBulkImport.jsx', () => ({ default: () => null }));
vi.mock('../../components/operations/OperationalThread.jsx', () => ({ default: () => null }));
vi.mock('recharts', () => {
  const Pass = ({ children }) => <div>{children}</div>;
  const Nil = () => null;
  return { ResponsiveContainer: Pass, PieChart: Pass, Pie: Pass, Cell: Nil, Tooltip: Nil };
});

const item = (label, status, over = {}) => ({ kind: label.toUpperCase(), label, status, daysLeft: null, required: true, ...over });
const asset = (ownerType, registrationNumber, overallStatus, items, over = {}) => ({
  id: registrationNumber, ownerType, registrationNumber, overallStatus, blockingCount: 0, nextExpiryDays: null, items, ...over,
});

const dashboard = () => {
  const trucks = [
    asset('VEHICLE', 'T 123 DXX', 'COMPLIANT', [item('Insurance', 'VALID', { daysLeft: 200 }), item('Road Licence', 'VALID', { daysLeft: 90 })], { nextExpiryDays: 90 }),
    asset('VEHICLE', 'T 654 LMN', 'EXPIRED', [item('Insurance', 'EXPIRED', { daysLeft: -5 }), item('Road Licence', 'EXPIRING', { daysLeft: 14 })], { blockingCount: 1 }),
  ];
  const trailers = [
    asset('TRAILER', 'T 900 TRL', 'MISSING', [item('Insurance', 'MISSING'), item('C28', 'NOT_RECORDED')], { blockingCount: 1 }),
  ];
  const drivers = [asset('DRIVER', 'Peter K.', 'COMPLIANT', [item('Driver Licence', 'VALID', { daysLeft: 300 })])];
  return {
    trucks, trailers, drivers,
    policy: { minimumValidityDays: 30, requireVerifiedDocuments: false },
    summary: {
      trucks: 2, trailers: 1, drivers: 1, assets: 4,
      byOwner: {
        trucks: { total: 2, compliant: 1, compliantPercent: 50 },
        trailers: { total: 1, compliant: 0, compliantPercent: 0 },
        drivers: { total: 1, compliant: 1, compliantPercent: 100 },
      },
      compliant: 2, expiring: 0, expired: 1, missing: 1, unverified: 0, rejected: 0, blocked: 2, renewalHold30: 2,
      compliantPercent: 50, due7: 0, due14: 1, due30: 0, due60: 0, due90: 1,
      overdueDocuments: 1, missingDocuments: 1, unverifiedDocuments: 0, rejectedDocuments: 0,
    },
    upcoming: [
      { ownerType: 'VEHICLE', assetId: 'T 654 LMN', registrationNumber: 'T 654 LMN', kind: 'INSURANCE', label: 'Insurance', expiryDate: '2026-11-06', daysLeft: -5, status: 'EXPIRED' },
      { ownerType: 'VEHICLE', assetId: 'T 654 LMN', registrationNumber: 'T 654 LMN', kind: 'ROAD', label: 'Road Licence', expiryDate: '2026-11-25', daysLeft: 14, status: 'EXPIRING' },
      { ownerType: 'VEHICLE', assetId: 'T 123 DXX', registrationNumber: 'T 123 DXX', kind: 'ROAD', label: 'Road Licence', expiryDate: '2027-02-09', daysLeft: 90, status: 'VALID' },
    ],
    missing: [{ ownerType: 'TRAILER', assetId: 'T 900 TRL', registrationNumber: 'T 900 TRL', kind: 'INSURANCE', label: 'Insurance' }],
    unverified: [], rejected: [], operationReadiness: [], topRiskKinds: [],
  };
};

describe('the figures behind the compliance dashboard', () => {
  const figures = complianceFigures(dashboard());

  it('counts trailers on their own, not folded into vehicles', () => {
    expect(figures.trucks).toEqual({ total: 2, compliant: 1, percent: 50 });
    expect(figures.trailers).toEqual({ total: 1, compliant: 0, percent: 0 });
    expect(figures.drivers).toEqual({ total: 1, compliant: 1, percent: 100 });
  });

  it('treats an expiring document as still in date, and ignores ones that are not required', () => {
    // Insurance: valid + expired + missing = 1 of 3. Road licence: valid + expiring = 2 of 2.
    const byLabel = Object.fromEntries(figures.categories.map((c) => [c.label, c]));
    expect(byLabel.Insurance).toMatchObject({ total: 3, inDate: 1, percent: 33 });
    expect(byLabel['Road Licence']).toMatchObject({ total: 2, inDate: 2, percent: 100 });
    expect(byLabel.C28).toBeUndefined();
    expect(figures.documentsValid).toBe(4);
  });

  it('lists what expires within 30 days apart from what is already overdue or missing', () => {
    expect(figures.expiries.map((r) => r.label)).toEqual(['Road Licence']);
    expect(figures.overdue.map((r) => [r.registrationNumber, r.state, r.daysOverdue])).toEqual([
      ['T 654 LMN', 'Overdue', 5],
      ['T 900 TRL', 'Missing', null],
    ]);
    expect(figures.expiring30).toBe(1);
    expect(figures.nonCompliantAssets).toBe(2);
  });

  it('has no percentage at all for an empty fleet, rather than 100%', () => {
    const empty = complianceFigures({ trucks: [], trailers: [], drivers: [], summary: { compliantPercent: 100 } });
    expect(empty.overallPercent).toBeNull();
    expect(empty.trailers.percent).toBeNull();
    expect(empty.mix).toEqual([]);
  });

  it('opens the hero on the asset that is blocked, not the first in the list', () => {
    expect(pickFeaturedAsset(dashboard().trucks).registrationNumber).toBe('T 654 LMN');
    expect(pickFeaturedAsset([])).toBeNull();
  });
});

describe('the truck card', () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
  const hero = (props) => render(
    <ThemeProvider theme={buildTheme('light')}><ComplianceHero trucks={dashboard().trucks} trailers={dashboard().trailers} {...props} /></ThemeProvider>,
  );

  it('ranks the trucks that need attention ahead of the clean ones', () => {
    expect(rankAssets(dashboard().trucks).map((t) => t.registrationNumber)).toEqual(['T 654 LMN', 'T 123 DXX']);
  });

  it('never lands on the truck it is already showing when it picks the next at random', () => {
    for (let i = 0; i < 200; i++) {
      const next = randomOther(3, 10);
      expect(next).not.toBe(3);
      expect(next).toBeGreaterThanOrEqual(0);
      expect(next).toBeLessThan(10);
    }
    expect(randomOther(0, 1)).toBe(0);
  });

  it('moves to another truck every 5 seconds by default', () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    hero();
    expect(screen.getByText('Compliance Status – T 654 LMN')).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(5000); });
    expect(screen.getByText('Compliance Status – T 123 DXX')).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(5000); });
    expect(screen.getByText('Compliance Status – T 654 LMN')).toBeInTheDocument();
  });

  it('opens on a different truck from one visit to the next', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.00001); // floor(0.00001 * 100000) = 1
    hero();
    expect(screen.getByText('Compliance Status – T 123 DXX')).toBeInTheDocument();
  });
});

describe('the compliance dashboard page', () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it('renders the board with a trailer tile and the truck in focus', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    payload.dashboard = dashboard();
    render(
      <ThemeProvider theme={buildTheme('light')}>
        <MemoryRouter><Compliance view="dashboard" /></MemoryRouter>
      </ThemeProvider>,
    );
    await waitFor(() => expect(screen.getByText('Trailers Compliant')).toBeInTheDocument());
    for (const label of ['Overall Compliance', 'Vehicles Compliant', 'Drivers Compliant', 'Documents Valid', 'Overdue / Non-Compliant',
      'Fleet Compliance', 'Compliance by Category', 'Upcoming Expiries', 'Compliance Trend', 'Compliance by Fleet', 'Quick Actions']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    expect(screen.getByText('0 / 1')).toBeInTheDocument();
    expect(screen.getByText('Compliance Status – T 654 LMN')).toBeInTheDocument();
    expect(document.querySelector('img[src="/images/fleet-truck-howo-side.webp"]')).toBeTruthy();
    // No history is stored, so the trend says so instead of drawing one.
    expect(screen.getByText('COMING SOON')).toBeInTheDocument();
  });
});
