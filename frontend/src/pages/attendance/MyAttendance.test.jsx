import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const state = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() }, today: null }));

const past = {
  id: 'a9', workDate: '2026-12-09T00:00:00.000Z', status: 'PRESENT', clockIn: '2026-12-09T08:00:00', breakStart: '2026-12-09T12:30:00',
  breakEnd: '2026-12-09T13:30:00', clockOut: '2026-12-09T17:05:00', workedHours: '8.58', overtimeHours: '0.58', weekendOvertimeHours: '0', holidayOvertimeHours: '0',
};

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url, cfg) => {
      if (url === '/attendance/mine') {
        if (cfg?.params?.from === cfg?.params?.to) return { data: { data: state.today ? [state.today] : [] } };
        return { data: { data: state.today ? [state.today, past] : [past] } };
      }
      if (url === '/attendance/mine/summary') return { data: { data: { month: '2026-12', workingDays: 23 } } };
      if (url === '/attendance/overtime/mine') return { data: { data: [{ id: 'o1', reference: 'OT-0001', workDate: '2026-12-05', type: 'WEEKEND', hours: '3', status: 'PENDING_MANAGER' }] } };
      if (url === '/attendance/corrections/mine') return { data: { data: [] } };
      if (url === '/attendance/permissions/me') return { data: { data: { 'attendance.self.correct': true } } };
      return { data: { data: [] } };
    }),
    post: vi.fn(async () => ({ data: { data: {} } })),
  },
  getActingCompany: () => null,
}));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'u1', firstName: 'Sam', lastName: 'Ally' } }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: state.toast }) }));
// The selfie and location window has its own test.
vi.mock('../../components/attendance/ClockDialog.jsx', () => ({
  default: ({ open, type, onDone }) => (open ? <div role="dialog" aria-label="clock window">{type}<button type="button" onClick={() => onDone({ location: { name: 'Head Office' } })}>Finish</button></div> : null),
}));

const { default: MyAttendance } = await import('./MyAttendance.jsx');
const { api } = await import('../../api/client.js');

const show = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><MyAttendance /></MemoryRouter></ThemeProvider>);

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-10T06:00:00Z')); });
afterAll(() => vi.useRealTimers());
beforeEach(() => { vi.clearAllMocks(); state.today = null; });

describe('My Attendance', () => {
  it('shows today, the month figures and the days', async () => {
    show();
    expect(await screen.findByTestId('today-state')).toHaveTextContent('Not Clocked In');
    expect(screen.getByText('of 23 working days')).toBeInTheDocument();
    expect(screen.getByText('4%')).toBeInTheDocument(); // 1 of 23
    expect(screen.getByText('Wed, 09 Dec')).toBeInTheDocument();
    expect(screen.getByText('8h 35m')).toBeInTheDocument();
    expect(screen.getByText('Thu, 10 Dec')).toBeInTheDocument(); // today, not clocked in yet
    expect(screen.getByRole('button', { name: 'Clock In' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Clock Out' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Resume' })).toBeDisabled();
    expect(api.get).toHaveBeenCalledWith('/attendance/mine', { params: { from: '2026-12-01', to: '2026-12-31' } });
  });

  it('clocks in through the selfie and location window, never straight away', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Clock In' }));
    const win = await screen.findByRole('dialog', { name: 'clock window' });
    expect(win).toHaveTextContent('CLOCK_IN');
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(within(win).getByRole('button', { name: 'Finish' }));
    await waitFor(() => expect(state.toast.success).toHaveBeenCalledWith('Clocked in at Head Office'));
  });

  it('records a break straight away', async () => {
    state.today = { id: 'a10', workDate: '2026-12-10T00:00:00.000Z', status: 'PRESENT', clockIn: '2026-12-10T08:00:00' };
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Break' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/attendance/punch', { type: 'BREAK_START', source: 'WEB' }, expect.anything()));
  });

  it('offers break and clock out while working, and only resume on a break', async () => {
    state.today = { id: 'a10', workDate: '2026-12-10T00:00:00.000Z', status: 'PRESENT', clockIn: '2026-12-10T08:00:00', breakStart: '2026-12-10T08:30:00' };
    show();
    expect(await screen.findByTestId('today-state')).toHaveTextContent('On Break');
    expect(screen.getByRole('button', { name: 'Resume' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Break' })).toBeDisabled();
    expect(screen.getByText('Since 08:30')).toBeInTheDocument();
  });

  it('sends a correction for a day', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Correct Wed, 09 Dec' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Clock out'), { target: { value: '18:00' } });
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Stayed late for a delivery' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/attendance/a9/corrections', {
      clockIn: '2026-12-09T08:00:00+03:00', clockOut: '2026-12-09T18:00:00+03:00', reason: 'Stayed late for a delivery',
    }, expect.anything()));
  });

  it('lists overtime requests in their tab', async () => {
    show();
    fireEvent.click(await screen.findByRole('tab', { name: /Overtime/ }));
    expect(await screen.findByText('OT-0001')).toBeInTheDocument();
    expect(screen.getByText('Weekend')).toBeInTheDocument();
  });
});
