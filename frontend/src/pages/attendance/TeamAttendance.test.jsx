import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';

const { api, toast } = vi.hoisted(() => ({ api: { get: vi.fn(), post: vi.fn() }, toast: { success: vi.fn(), error: vi.fn() } }));
let user;
vi.mock('../../api/client.js', () => ({ api }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast }) }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user }) }));
import TeamAttendance from './TeamAttendance.jsx';

const overtime = {
  id: 'ot-1', reference: 'OT-1', hours: '2', multiplier: '1.50', type: 'NORMAL',
  employee: { firstName: 'Test', lastName: 'Worker' },
};
const response = (data) => ({ data: { data } });

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockResolvedValue(response([]));
});

function openOvertime() {
  render(<ThemeProvider theme={createTheme()}><MemoryRouter><TeamAttendance /></MemoryRouter></ThemeProvider>);
  fireEvent.click(screen.getByRole('tab', { name: 'Overtime' }));
}

it('lets HR switch to its queue and enter the rate for final approval', async () => {
  user = { role: 'HR_MANAGER' };
  api.get.mockImplementation(async (path) => response(path.endsWith('stage=HR') ? [{
    ...overtime, approvals: [{ stage: 'MANAGER', decision: 'APPROVED' }, { stage: 'HR', decision: 'PENDING' }],
  }] : []));
  api.post.mockResolvedValue(response({ status: 'APPROVED' }));
  openOvertime();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Approval stage' }));
  fireEvent.click(screen.getByRole('option', { name: 'HR review' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByRole('button', { name: 'Approve' })).toBeDisabled();
  fireEvent.change(dialog.getByRole('spinbutton', { name: 'Base hourly rate' }), { target: { value: '10000' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Approve' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/attendance/overtime/ot-1/decide', {
    stage: 'HR', decision: 'APPROVED', hourlyRate: 10000,
  }));
});

it('sends manager approval to HR without collecting a payroll rate', async () => {
  user = { role: 'DEPARTMENT_MANAGER' };
  api.get.mockImplementation(async (path) => response(path.endsWith('stage=MANAGER') ? [{
    ...overtime, approvals: [{ stage: 'MANAGER', decision: 'PENDING' }, { stage: 'HR', decision: 'PENDING' }],
  }] : []));
  api.post.mockResolvedValue(response({ status: 'PENDING_HR' }));
  openOvertime();
  expect(screen.queryByRole('combobox', { name: 'Approval stage' })).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.queryByRole('spinbutton')).toBeNull();
  fireEvent.click(dialog.getByRole('button', { name: 'Approve' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/attendance/overtime/ot-1/decide', {
    stage: 'MANAGER', decision: 'APPROVED',
  }));
});
