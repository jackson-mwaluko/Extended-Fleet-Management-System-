import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const TYPES = [
  { id: 't1', name: 'Annual Leave', code: 'AL', isPaid: true, isActive: true, colorHex: '#2563eb' },
  { id: 't2', name: 'Sick Leave', code: 'SL', isPaid: true, isActive: true, colorHex: '#16a34a', description: 'When unwell' },
  { id: 't3', name: 'Unpaid Leave', code: 'UL', isPaid: false, isActive: false, colorHex: '#475569' },
];

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => {
      if (url === '/leave/types') return { data: { data: TYPES } };
      if (url === '/leave/type-icons') return { data: { data: { t1: 'beach' } } };
      if (url === '/leave/work-calendars') return { data: { data: [{ id: 'c1', name: 'Head office', workingDays: [1, 2, 3, 4, 5], isDefault: true, isActive: true }] } };
      if (url === '/users') return { data: { data: [{ id: 'u2', name: 'Sample Manager' }] } };
      return { data: { data: [] } };
    }),
    post: vi.fn(async () => ({ data: { data: { id: 'new1' } } })),
    patch: vi.fn(async () => ({ data: { data: {} } })),
    put: vi.fn(async () => ({ data: { data: {} } })),
    delete: vi.fn(async () => ({ data: {} })),
  },
}));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: () => {}, error: () => {} } }) }));

const { default: LeaveConfig, guessIcon, suggestCode } = await import('./LeaveConfig.jsx');
const { api } = await import('../../api/client.js');

const show = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><LeaveConfig /></MemoryRouter></ThemeProvider>);

describe('Leave configuration', () => {
  beforeEach(() => { api.post.mockClear(); api.put.mockClear(); api.patch.mockClear(); });

  it('suggests codes and icons from the name', () => {
    expect(suggestCode('Compassionate leave')).toBe('CL');
    expect(guessIcon('Sick Leave')).toBe('medical');
    expect(guessIcon('Maternity')).toBe('mother');
    expect(guessIcon('Annual')).toBe('calendar');
  });

  it('lists leave types with code, paid and status', async () => {
    show();
    expect(await screen.findByText('Leave Types (3)')).toBeInTheDocument();
    expect(screen.getByText('Leave Configuration')).toBeInTheDocument();
    const row = screen.getByText('Unpaid Leave').closest('tr');
    expect(within(row).getByText('UL')).toBeInTheDocument();
    expect(within(row).getByText('No')).toBeInTheDocument();
    expect(within(row).getByText('Inactive')).toBeInTheDocument();
    expect(screen.getByText('Showing 1 – 3 of 3 leave types')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search leave types'), { target: { value: 'unwell' } });
    expect(screen.getByText('Sick Leave')).toBeInTheDocument();
    expect(screen.queryByText('Annual Leave')).not.toBeInTheDocument();
  });

  it('creates a leave type with its icon, colour and paid setting', async () => {
    show();
    await screen.findByText('Leave Types (3)');
    fireEvent.click(screen.getByRole('button', { name: 'New Leave Type' }));
    expect(await screen.findByText('Create New Leave Type')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Leave name/), { target: { value: 'Compassionate Leave' } });
    expect(screen.getByLabelText(/Code/)).toHaveValue('CL');
    fireEvent.click(screen.getByRole('radio', { name: 'Compassion' }));
    fireEvent.click(screen.getByLabelText('Paid leave'));
    fireEvent.click(screen.getByRole('button', { name: 'Save Leave Type' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/leave/type-icons', { leaveTypeId: 'new1', icon: 'heart' }, expect.anything()));
    expect(api.post).toHaveBeenCalledWith('/leave/types', { name: 'Compassionate Leave', code: 'CL', colorHex: '#7c3aed', isPaid: false, description: null }, expect.anything());
  });

  it('deactivates a leave type from its menu', async () => {
    show();
    await screen.findByText('Leave Types (3)');
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Annual Leave' }));
    fireEvent.click(await screen.findByText('Deactivate'));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/leave/types/t1', { isActive: false }, expect.anything()));
  });

  it('shows work calendars with their working days', async () => {
    show();
    await screen.findByText('Leave Types (3)');
    fireEvent.click(screen.getByRole('tab', { name: 'Work Calendars' }));
    expect(await screen.findByText('Work Calendars (1)')).toBeInTheDocument();
    expect(screen.getByText('Head office')).toBeInTheDocument();
    expect(screen.getByText('Sat')).toBeInTheDocument();
  });
});
