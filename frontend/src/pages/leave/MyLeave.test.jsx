import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const state = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const annual = { id: 't1', name: 'Annual Leave', colorHex: '#4f46e5' };
const sick = { id: 't2', name: 'Sick Leave', colorHex: '#16a34a' };
const me = { userId: 'u1', firstName: 'Test', lastName: 'Person' };
const requests = [
  { id: 'r1', number: 'LV-0001', status: 'APPROVED', startDate: '2026-12-15', endDate: '2026-12-19', totalDays: '5', createdAt: '2026-11-20T09:00:00Z', leaveType: annual, employee: me },
  { id: 'r2', number: 'LV-0002', status: 'PENDING_MANAGER', startDate: '2026-12-29', endDate: '2026-12-30', totalDays: '2', createdAt: '2026-12-01T09:00:00Z', leaveType: sick, employee: me },
  { id: 'r3', number: 'LV-0003', status: 'REJECTED', startDate: '2026-10-05', endDate: '2026-10-06', totalDays: '2', createdAt: '2026-09-20T09:00:00Z', leaveType: sick, employee: me },
  { id: 'x9', number: 'LV-0099', status: 'APPROVED', startDate: '2026-12-01', endDate: '2026-12-02', totalDays: '2', leaveType: annual, employee: { userId: 'someone-else' } },
];

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => {
      if (url === '/leave/balances/me') return { data: { data: [{ id: 'b1', leaveTypeId: 't1', leaveType: annual, openingBalance: '0', accrued: '21', adjustments: '0', carriedForward: '0', available: '14' }] } };
      if (url === '/leave/requests') return { data: { data: requests } };
      if (url === '/leave/types') return { data: { data: [annual, sick] } };
      if (url === '/leave/holidays') return { data: { data: [{ id: 'h1', name: 'Christmas Day', date: '2020-12-25', isRecurring: true }] } };
      if (url === '/leave/calendar') return { data: { data: [{ id: 'c1', startDate: '2026-12-08', endDate: '2026-12-08', employee: { firstName: 'Other', lastName: 'Colleague' }, leaveType: annual }] } };
      return { data: { data: [] } };
    }),
    post: vi.fn(async (url) => {
      if (url === '/leave/requests/preview') return { data: { data: { totalDays: 5, available: 14, pastStart: false, holidays: [] } } };
      if (url === '/leave/attachments') return { data: { data: { key: 'k1', name: 'note.pdf', size: 2048, token: 'tok' } } };
      return { data: { data: {} } };
    }),
  },
  getActingCompany: () => null,
}));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'STAFF' } }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: state.toast }) }));

const { default: MyLeave } = await import('./MyLeave.jsx');
const { api } = await import('../../api/client.js');

const show = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><MyLeave /></MemoryRouter></ThemeProvider>);

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-10T08:00:00Z')); });
afterAll(() => vi.useRealTimers());
beforeEach(() => vi.clearAllMocks());

describe('My Leave', () => {
  it('shows balances with a ring, upcoming leave and the calendar', async () => {
    show();
    expect(await screen.findByText('Upcoming Leave (2)')).toBeInTheDocument();
    expect(screen.getByText('of 21')).toBeInTheDocument();
    expect(screen.getByText('67%')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/leave/balances/me', { params: { year: 2026 } });
    expect(api.get).toHaveBeenCalledWith('/leave/calendar', { params: { from: '2026-12-01', to: '2026-12-31' } });
    // Someone else's request is not mine.
    expect(screen.queryByText('LV-0099')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('day-2026-12-25')).toHaveAttribute('data-kind', 'holiday'));
    expect(screen.getByTestId('day-2026-12-16')).toHaveAttribute('data-kind', 'mine');
    expect(screen.getByTestId('day-2026-12-08')).toHaveAttribute('data-kind', 'other');
  });

  it('filters the history by status', async () => {
    show();
    await screen.findByText('LV-0003');
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Status filter' }));
    fireEvent.click(within(screen.getByRole('listbox')).getByText('Rejected'));
    await waitFor(() => expect(screen.queryByText('LV-0001')).not.toBeInTheDocument());
    expect(screen.getByText('LV-0003')).toBeInTheDocument();
  });

  it('requests leave with the server day count and a private attachment', async () => {
    const { container } = show();
    fireEvent.click(await screen.findByRole('button', { name: 'Request Leave' }));
    const panel = await screen.findByText('Submit a new leave request for approval.');
    expect(panel).toBeInTheDocument();

    fireEvent.mouseDown(screen.getByRole('combobox', { name: /Leave Type/ }));
    fireEvent.click(within(screen.getByRole('listbox')).getByText('Annual Leave'));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-15' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-19' } });
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/leave/requests/preview', expect.objectContaining({ leaveTypeId: 't1', startDate: '2026-12-15', endDate: '2026-12-19' }), expect.anything()));
    expect(await screen.findByText('14 days available for this leave type.')).toBeInTheDocument();
    expect(screen.getByText('Tue, 15 Dec 2026 — Sat, 19 Dec 2026')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Family visit' } });
    expect(screen.getByText('12 / 500')).toBeInTheDocument();

    const file = new File(['%PDF'], 'note.pdf', { type: 'application/pdf' });
    fireEvent.change(container.ownerDocument.querySelector('[data-testid="attachment-input"]'), { target: { files: [file] } });
    expect(await screen.findByText('note.pdf')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Submit Request' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/leave/requests', expect.objectContaining({
      leaveTypeId: 't1', startDate: '2026-12-15', endDate: '2026-12-19', reason: 'Family visit', submit: true,
      supportingDocName: 'note.pdf', supportingDocKey: 'k1', supportingDocToken: 'tok',
    }), expect.anything()));
  });

  it('on a wide screen puts the form beside the page, not over it', async () => {
    const original = window.matchMedia;
    window.matchMedia = (query) => ({ matches: /min-width/.test(query), media: query, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, onchange: null, dispatchEvent: () => false });
    try {
      show();
      fireEvent.click(await screen.findByRole('button', { name: 'Request Leave' }));
      expect(await screen.findByText('Submit a new leave request for approval.')).toBeInTheDocument();
      // No overlay: the page stays usable and the hero button gives way to the open form.
      expect(screen.queryByRole('presentation')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Request Leave' })).not.toBeInTheDocument();
      expect(screen.getByText('LV-0001')).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(await screen.findByRole('button', { name: 'Request Leave' })).toBeInTheDocument();
    } finally {
      window.matchMedia = original;
    }
  });

  it('says why there are no balances', async () => {
    const original = api.get.getMockImplementation();
    api.get.mockImplementation(async (url, opts) => (url === '/leave/balances/me' ? { data: { data: [], meta: { year: 2026, reason: 'NO_START_DATE' } } } : original(url, opts)));
    try {
      show();
      expect(await screen.findByText(/your employee record has no start date/)).toBeInTheDocument();
    } finally {
      api.get.mockImplementation(original);
    }
  });

  it('will not take a start date that has passed', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Request Leave' }));
    fireEvent.change(await screen.findByLabelText('From'), { target: { value: '2026-12-01' } });
    expect(await screen.findByText(/already passed/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit Request' })).toBeDisabled();
  });
});
