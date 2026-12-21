import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const CENTRE = {
  totals: {
    trips: 3, health: { CRITICAL: 1, AT_RISK: 1, ATTENTION_REQUIRED: 1, HEALTHY: 0 }, blockedDeparture: 1, deliveredNotInvoiced: 2, noRate: 1, fuelNotIssued: 1,
    owed: { TZS: 450000 }, unbilled: { USD: 4200 }, openActions: 3, overdueActions: 2, escalatedActions: 1, pendingExceptions: 1,
  },
  queues: [
    { department: 'FLEET', label: 'Operations', open: 2, overdue: 2, escalated: 1, critical: 1, oldestDays: 9, items: [
      { id: 'a1', title: 'Proof of delivery · TRIP-1', detail: 'Delivered with no proof of delivery uploaded.', priority: 'CRITICAL', dueAt: '2026-12-20T10:00:00Z', overdue: true, escalationLevel: 2, ageDays: 9, link: '/fleet/trips/t1/updates', trip: { id: 't1', number: 'TRIP-1', truck: 'T146EQH', client: 'Acme' } },
      { id: 'a2', title: 'Loaded weight · TRIP-2', detail: 'No loaded weight recorded.', priority: 'MEDIUM', dueAt: '2026-12-20T10:00:00Z', overdue: true, escalationLevel: 0, ageDays: 2, link: '/fleet/trips/t2/updates', trip: { id: 't2', number: 'TRIP-2' } },
    ] },
    { department: 'FINANCE', label: 'Finance', open: 1, overdue: 0, escalated: 0, critical: 0, oldestDays: 1, items: [
      { id: 'a3', title: 'Customer invoice · TRIP-1', detail: 'Delivered 4 days ago and not invoiced.', priority: 'HIGH', dueAt: '2027-01-02T10:00:00Z', overdue: false, escalationLevel: 0, ageDays: 1, link: '/finance/receivables', amount: 4200, currency: 'USD', trip: { id: 't1', number: 'TRIP-1' } },
    ] },
  ],
  trips: [
    { id: 't3', number: 'TRIP-3', status: 'DELIVERED', health: 'ATTENTION_REQUIRED', departments: [], unbilled: true },
    { id: 't1', number: 'TRIP-1', unbilled: true, owed: { TZS: 450000 }, status: 'OFFLOADED', truck: 'T146EQH', driver: 'Ally', client: 'Acme', health: 'CRITICAL', readinessPct: 40, openCount: 3, departments: ['FLEET', 'FINANCE'], billing: 'READY_FOR_BILLING', top: { label: 'Proof of delivery', detail: 'No POD', department: 'FLEET' } },
    { id: 't2', number: 'TRIP-2', blockedDeparture: true, status: 'LOADING', truck: 'T200ABC', health: 'AT_RISK', readinessPct: 70, openCount: 1, departments: ['FLEET'], billing: 'NOT_DUE', top: { label: 'Loaded weight', detail: 'None', department: 'FLEET' } },
  ],
};
const REPORT = {
  checked: 10, withGaps: 1, issueLabels: { RATE: 'No transport rate', INVOICE: 'Delivered, not invoiced' },
  issues: [{ code: 'INVOICE', label: 'Delivered, not invoiced', department: 'FINANCE', trips: 1, amounts: { USD: 3000 } }],
  trips: [{ id: 'old1', number: 'TRIP-OLD', status: 'CLOSED', date: '2026-03-02T00:00:00Z', truck: 'T1', gaps: [{ code: 'INVOICE', label: 'Delivered, not invoiced', severity: 'HIGH', amount: 3000, currency: 'USD' }] }],
};
const get = vi.fn(async (url = '') => ({ data: { data: url.endsWith('/centre') ? CENTRE : url.endsWith('/remediation') ? REPORT : [] } }));
vi.mock('../../api/client.js', () => ({ api: { get: (...a) => get(...a), post: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));

const { default: TripControlCentre, moneyText } = await import('./TripControlCentre.jsx');
const show = (url = '/fleet/trip-control') => render(
  <ThemeProvider theme={buildTheme('light')}>
    <MemoryRouter initialEntries={[url]}><Routes>
      <Route path="/fleet/trip-control" element={<TripControlCentre />} />
      <Route path="/fleet/trips/:id/updates" element={<div>trip page</div>} />
    </Routes></MemoryRouter>
  </ThemeProvider>,
);

beforeEach(() => get.mockClear());

describe('Trip Control Centre', () => {
  it('formats money in several currencies', () => {
    expect(moneyText({ USD: 4200, TZS: 1500000, KES: 0 })).toBe('USD 4,200 · TZS 1,500,000');
    expect(moneyText({})).toBe('—');
  });

  it('shows the totals and the busiest department queue, escalated first', async () => {
    show();
    expect(await screen.findByText('Trips watched')).toBeInTheDocument();
    expect(screen.getByText('Delivered, not invoiced')).toBeInTheDocument();
    expect(screen.getByText('USD 4,200')).toBeInTheDocument();
    expect(screen.getByText('TZS 450,000')).toBeInTheDocument();
    expect(screen.getByText('2 open · 2 overdue · 1 escalated · oldest 9 days')).toBeInTheDocument();
    const rows = screen.getAllByRole('row');
    expect(within(rows[1]).getByText('Proof of delivery')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Escalated to management')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Finance/ }));
    expect(screen.getByText('Delivered 4 days ago and not invoiced.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fix it' })).toBeInTheDocument();
  });

  it('filters the queue to escalated items from the notification link', async () => {
    show('/fleet/trip-control?view=escalated');
    expect(await screen.findByText('Proof of delivery')).toBeInTheDocument();
    expect(screen.queryByText('No loaded weight recorded.')).not.toBeInTheDocument();
  });

  it('switches KPI filters without carrying over the last selection', async () => {
    show();
    await screen.findByText('Trips watched');
    for (const [card, numbers] of [
      ['Delivered, not invoiced', ['TRIP-3', 'TRIP-1']],
      ['Cannot depart', ['TRIP-2']],
      ['Still to pay or approve', ['TRIP-1']],
      ['Critical or at risk', ['TRIP-1', 'TRIP-2']],
      ['Trips watched', ['TRIP-3', 'TRIP-1', 'TRIP-2']],
    ]) {
      fireEvent.click(screen.getAllByText(card)[0]);
      expect(within(screen.getByRole('table')).getAllByText(/^TRIP-/).map((el) => el.textContent)).toEqual(numbers);
    }
  });

  it('opens overdue and escalated records across departments even from an active queue', async () => {
    show();
    fireEvent.click(await screen.findByRole('tab', { name: /Finance/ }));
    fireEvent.click(screen.getByText('Overdue items'));
    expect(screen.getByRole('tab', { name: /All departments/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('No loaded weight recorded.')).toBeInTheDocument();
    expect(screen.queryByText('Delivered 4 days ago and not invoiced.')).toBeNull();
    fireEvent.click(screen.getByText('Escalated'));
    expect(screen.getByText('Proof of delivery')).toBeInTheDocument();
    expect(screen.queryByText('No loaded weight recorded.')).toBeNull();
  });

  it('lists trips by health and opens one', async () => {
    show('/fleet/trip-control?view=trips');
    expect(await screen.findByText('T200ABC')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByLabelText('Health'));
    fireEvent.click(await screen.findByRole('option', { name: 'Critical' }));
    await waitFor(() => expect(screen.queryByText('T200ABC')).not.toBeInTheDocument());
    fireEvent.click(screen.getByText('TRIP-1'));
    expect(await screen.findByText('trip page')).toBeInTheDocument();
  });

  it('builds the remediation report for the last year', async () => {
    show('/fleet/trip-control?view=remediation');
    expect(await screen.findByText('TRIP-OLD')).toBeInTheDocument();
    const call = get.mock.calls.find(([u]) => String(u).endsWith('/remediation'));
    expect(call[1].params.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(screen.getByText('1 trip · Finance')).toBeInTheDocument();
    expect(screen.getByText(/10 finished trips checked/)).toBeInTheDocument();
  });
});
