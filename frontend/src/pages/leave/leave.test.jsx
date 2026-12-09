import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';
import { pathBlockedByModulePolicy } from '../../utils/moduleAccess.js';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const state = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {}, info: () => {} } }));

const pending = {
  id: 'r9', number: 'LV-0009', status: 'PENDING_MANAGER', totalDays: '5', startDate: '2027-01-05', endDate: '2027-01-09',
  reason: 'Wedding', leaveType: { name: 'Annual' }, employee: { firstName: 'Asha', lastName: 'Mussa' }, approvals: [],
};

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => {
      if (url === '/leave/balances/me') return { data: { data: [{ id: 'b1', available: '14.5', takenDays: '4', approvedDays: '2', leaveType: { name: 'Annual' } }] } };
      if (url === '/leave/approvals') return { data: { data: [pending] } };
      return { data: { data: [] } };
    }),
    post: vi.fn(async () => ({ data: { data: {} } })),
  },
  getActingCompany: () => null,
}));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'DEPARTMENT_MANAGER', hrPermissions: ['leave.self.view', 'leave.self.apply', 'leave.team.approve'] } }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: state.toast }) }));

const { default: MyLeave } = await import('./MyLeave.jsx');
const { default: LeaveApprovals } = await import('./LeaveApprovals.jsx');
const { api } = await import('../../api/client.js');

const show = (el) => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter>{el}</MemoryRouter></ThemeProvider>);

beforeEach(() => vi.clearAllMocks());

describe('leave pages', () => {
  it('My Leave asks only for the signed-in person’s requests, even for a manager', async () => {
    show(<MyLeave />);
    expect(await screen.findByText('Annual')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/leave/requests', { params: { limit: 100, mine: 1 } });
  });

  it('approvers approve from the queue', async () => {
    show(<LeaveApprovals />);
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/leave/requests/r9/approve', expect.anything(), expect.anything()));
  });
});

describe('leave and attendance routing', () => {
  const tm = { role: 'TRANSPORT_MANAGER' }; // sidebar focused on fleet, workshop and finance

  it('lets every role reach its own leave and approvals while HR is on', () => {
    for (const path of ['/leave/my', '/leave/approvals', '/leave/calendar', '/attendance']) {
      expect(pathBlockedByModulePolicy({ path, user: tm, moduleVisibility: { hr: true } })).toBe(false);
    }
    // HR admin pages stay within HR's own focus.
    expect(pathBlockedByModulePolicy({ path: '/leave/config', user: tm, moduleVisibility: { hr: true } })).toBe(true);
  });

  it('closes every leave page while HR is off', () => {
    for (const path of ['/leave/my', '/leave/approvals', '/attendance']) {
      expect(pathBlockedByModulePolicy({ path, user: tm, moduleVisibility: {} })).toBe(true);
    }
  });
});
