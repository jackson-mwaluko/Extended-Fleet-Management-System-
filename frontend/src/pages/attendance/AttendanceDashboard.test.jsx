import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const state = vi.hoisted(() => ({ role: 'HR_MANAGER', exceptions: [] }));

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => ({ data: { data: url === '/attendance/reports/summary'
      ? { byStatus: [{ status: 'PRESENT', count: 6 }, { status: 'LATE', count: 2 }, { status: 'ABSENT', count: 1 }, { status: 'ON_LEAVE', count: 1 }], openExceptions: 0, overtimeHours: 3.25 }
      : state.exceptions } })),
    post: vi.fn(async () => ({ data: { data: { employees: 10 } } })),
  },
  downloadFile: vi.fn(),
  getActingCompany: () => null,
}));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: state.role, id: 'u1' } }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: () => {}, error: () => {} } }) }));

const { default: AttendanceDashboard, breakdown } = await import('./AttendanceDashboard.jsx');
const { api } = await import('../../api/client.js');

const show = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><AttendanceDashboard /></MemoryRouter></ThemeProvider>);

describe('Attendance dashboard', () => {
  it('groups late and early departures as present', () => {
    expect(breakdown([{ status: 'PRESENT', count: 3 }, { status: 'LATE', count: 1 }, { status: 'EARLY_DEPARTURE', count: 1 }, { status: 'HOLIDAY', count: 2 }]))
      .toEqual({ present: 5, absent: 0, leave: 0, other: 2, total: 7 });
  });

  it('shows the day cards, the breakdown with percentages and no exceptions', async () => {
    show();
    expect(await screen.findByText('8 (80%)')).toBeInTheDocument();
    expect(screen.getAllByText('1 (10%)')).toHaveLength(2); // absent and on leave
    expect(screen.getByText('0 (0%)')).toBeInTheDocument(); // other
    expect(screen.getByText('10')).toBeInTheDocument(); // donut centre
    expect(screen.getByText('3.3')).toBeInTheDocument(); // overtime
    expect(screen.getByText('No open exceptions.')).toBeInTheDocument();
  });

  it('lets HR approve and sync a period to payroll', async () => {
    state.role = 'HR_MANAGER';
    show();
    const period = await screen.findByLabelText('Period');
    fireEvent.change(period, { target: { value: '2026-11' } });
    fireEvent.click(screen.getByRole('button', { name: 'Approve and sync' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/attendance/payroll-sync', { period: '2026-11', approve: true }));
  });

  it('hides the HR tools from others', async () => {
    state.role = 'EMPLOYEE';
    show();
    await screen.findByText('No open exceptions.');
    expect(screen.queryByText('HR tools')).not.toBeInTheDocument();
  });
});
