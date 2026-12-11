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
      if (url === '/leave/entitlement-rules') return { data: { data: { t1: { policyId: 'p1', perYear: 28, frequency: 'MONTHLY', monthly: 2.33 } } } };
      return { data: { data: [] } };
    }),
    post: vi.fn(async (url) => (url === '/leave/accruals/run' ? { data: { data: { year: 2026, employees: 12, updated: 9, noStartDate: 2, manual: 0, failed: 0 } } } : { data: { data: { id: 'new1' } } })),
    patch: vi.fn(async () => ({ data: { data: {} } })),
    put: vi.fn(async () => ({ data: { data: {} } })),
    delete: vi.fn(async () => ({ data: {} })),
  },
}));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: () => {}, error: () => {} } }) }));

const { default: LeaveConfig, guessIcon, suggestCode, ruleText, legalSuggestion } = await import('./LeaveConfig.jsx');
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

  it('opens the edit dialog when a row is clicked', async () => {
    show();
    fireEvent.click(await screen.findByText('Annual Leave'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Edit Leave Type')).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Leave name/)).toHaveValue('Annual Leave');
  });

  it('describes days per year and how they are earned', () => {
    expect(ruleText({ perYear: 28, frequency: 'MONTHLY' })).toEqual({ days: '28 days', earned: '2.33 a month from start date' });
    expect(ruleText({ perYear: 84, frequency: 'ANNUAL', genderEligibility: 'FEMALE' })).toEqual({ days: '84 days', earned: 'Full amount each year · women' });
    expect(ruleText(null).earned).toBe('Not set');
    expect(ruleText({ perYear: 126, frequency: 'NONE' })).toEqual({ days: '126 days', earned: 'Full amount each year' });
    expect(legalSuggestion('Annual Leave')).toMatchObject({ entitledDays: 28, accrualFrequency: 'MONTHLY' });
    expect(legalSuggestion('Paternity')).toMatchObject({ entitledDays: 3, genderEligibility: 'MALE' });
    expect(legalSuggestion('Study')).toBeNull();
  });

  it('shows each type\'s days and saves new ones with the legal minimum', async () => {
    show();
    const annual = (await screen.findByText('Annual Leave')).closest('tr');
    expect(within(annual).getByText('28 days')).toBeInTheDocument();
    expect(within(annual).getByText('2.33 a month from start date')).toBeInTheDocument();
    expect(within(screen.getByText('Sick Leave').closest('tr')).getByText('Not set')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Actions for Sick Leave'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use the legal minimum' }));
    expect(within(dialog).getByLabelText('Days per year')).toHaveValue(126);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save Leave Type' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/leave/types/t2/entitlement', { entitledDays: 126, accrualFrequency: 'ANNUAL', genderEligibility: null }, { _silent: true }));
  });

  it('recalculates everyone\'s balances on request', async () => {
    show();
    await screen.findByText('Annual Leave');
    fireEvent.click(screen.getByRole('button', { name: 'Recalculate balances' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/leave/accruals/run', {}, { _silent: true }));
  });
});
