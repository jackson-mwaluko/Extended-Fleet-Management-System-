import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const verdict = (eligible, blockers = []) => ({ eligible, passed: eligible ? 6 : 5, total: 6, blockers });
const row = (n, status, over = {}) => ({
  id: `v${n}`, truck: { id: `v${n}`, registrationNumber: `T${n}EPN`, status: 'COMPLIANT' },
  trailer: { id: `t${n}`, registrationNumber: `T${n}TRL`, status: 'COMPLIANT' }, driver: { id: `d${n}`, name: `DRIVER ${n}`, status: 'COMPLIANT' },
  coordinatorName: n % 2 ? 'FRANK OLUOCH' : 'EDWIN ROMAN', local: verdict(true), transit: verdict(true), operation: 'TRANSIT',
  status, readiness: 100, issues: [], nextExpiryDate: '2027-01-10', nextExpiryDays: 59, ...over,
});
const rows = [
  row(1, 'COMPLIANT'),
  row(2, 'EXPIRING', { readiness: 92, issues: [{ status: 'EXPIRING', text: 'Driver PDP (14 days)' }], nextExpiryDays: 14 }),
  row(3, 'NOT_COMPLIANT', { readiness: 67, operation: 'LOCAL', transit: verdict(false, ['TRAILER C28 is missing']), issues: [{ status: 'EXPIRED', text: 'Trailer Insurance (Expired)' }, { status: 'MISSING', text: 'Trailer C28 (Missing)' }] }),
  row(4, 'INCOMPLETE', { trailer: null, operation: 'LOCAL', transit: verdict(false, ['x']) }),
];
const summary = {
  total: 4, COMPLIANT: 1, EXPIRING: 1, NOT_COMPLIANT: 1, INCOMPLETE: 1,
  percent: { COMPLIANT: 25, EXPIRING: 25, NOT_COMPLIANT: 25, INCOMPLETE: 25 }, readinessPercent: 25,
  local: { ready: 4, percent: 100 }, transit: { ready: 2, percent: 50 },
  nonCompliantBy: { trucks: { count: 0, percent: 0 }, trailers: { count: 1, percent: 25 }, drivers: { count: 0, percent: 0 } },
};
const http = vi.hoisted(() => ({
  get: vi.fn(async (url) => (url.startsWith('/preferences') ? { data: { data: { hidden: [] } } } : { data: { data: { rows: globalThis.__rows, summary: globalThis.__summary } } })),
  put: vi.fn(async () => ({ data: {} })),
}));
vi.mock('../../api/client.js', () => ({ api: http }));
const { default: FullComplianceBoard, combinationsCsv, filterCombinations } = await import('./FullComplianceBoard.jsx');
globalThis.__rows = rows; globalThis.__summary = summary;

const show = (props = {}) => render(<ThemeProvider theme={buildTheme('light')}><FullComplianceBoard {...props} /></ThemeProvider>);

describe('full compliance', () => {
  it('filters by operation, status, coordinator and search', () => {
    expect(filterCombinations(rows, { operation: 'TRANSIT' }).map((r) => r.id)).toEqual(['v1', 'v2']);
    expect(filterCombinations(rows, { status: 'INCOMPLETE' }).map((r) => r.id)).toEqual(['v4']);
    expect(filterCombinations(rows, { coordinator: 'EDWIN ROMAN' }).map((r) => r.id)).toEqual(['v2', 'v4']);
    expect(filterCombinations(rows, { search: 't3trl' }).map((r) => r.id)).toEqual(['v3']);
  });

  it('exports what is shown as CSV', () => {
    const csv = combinationsCsv([rows[2]]).split('\n');
    expect(csv[0]).toContain('"Truck","Trailer","Driver"');
    expect(csv[1]).toContain('"T3EPN","T3TRL","DRIVER 3","FRANK OLUOCH","Not Compliant","67","Yes","No","Trailer Insurance (Expired); Trailer C28 (Missing)"');
  });

  it('shows the figures, the readiness and each combination with its trailer, driver and issues', async () => {
    show();
    expect((await screen.findAllByText('Total Combinations')).length).toBe(2);
    expect(screen.getByText('Readiness by Operation')).toBeInTheDocument();
    expect(screen.getByText('Non-Compliance by Asset')).toBeInTheDocument();
    expect(screen.getByText('T3EPN')).toBeInTheDocument();
    expect(screen.getByText('Trailer Insurance (Expired) +1')).toBeInTheDocument();
    expect(screen.getByText('No trailer hooked')).toBeInTheDocument();
    expect(screen.getByText('Hook a trailer')).toBeInTheDocument();
    expect(screen.getByText('Showing 1 – 4 of 4 combinations')).toBeInTheDocument();
  });

  it('lists what blocks each combination on the transit tab, blocked ones first', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Transit Readiness/ }));
    expect(screen.getByText('Transit Readiness', { selector: 'th' })).toBeInTheDocument();
    expect(screen.getByText('TRAILER C28 is missing')).toBeInTheDocument();
    expect(screen.getAllByText('Blocked')).toHaveLength(2);
  });

  it('opens the truck, trailer or driver', async () => {
    const onOpenTruck = vi.fn(); const onOpenTrailer = vi.fn(); const onOpenDriver = vi.fn();
    show({ onOpenTruck, onOpenTrailer, onOpenDriver });
    fireEvent.click(await screen.findByText('T1EPN'));
    fireEvent.click(screen.getByText('T1TRL'));
    fireEvent.click(screen.getByText('DRIVER 1'));
    expect(onOpenTruck).toHaveBeenCalledWith('v1');
    expect(onOpenTrailer).toHaveBeenCalledWith('t1');
    expect(onOpenDriver).toHaveBeenCalledWith('d1');
  });
});
