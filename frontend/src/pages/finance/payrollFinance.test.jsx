import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const state = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() }, notes: [] }));

const insights = {
  currency: 'TZS', months: ['2026-11', '2026-12'], salariesVisible: false,
  trend: [
    { month: '2026-11', runs: 1, payslips: 14, employerCost: 20000000, gross: 17000000, net: 13000000, statutory: 5000000 },
    { month: '2026-12', runs: 1, payslips: 15, employerCost: 22000000, gross: 18500000, net: 14000000, statutory: 5600000 },
  ],
  latest: { month: '2026-12', runs: 1, payslips: 15, employerCost: 22000000, gross: 18500000, net: 14000000, statutory: 5600000 },
  changes: { employerCost: 10, gross: 8.82, net: 7.69, statutory: 12 },
  averageEmployerCost: 21000000, yearToDate: 42000000,
  departments: [{ department: 'Fleet Operations', headcount: 12, gross: 15000000, employerCost: 18000000 }, { department: 'Smaller teams', headcount: 3, gross: 3500000, employerCost: 4000000 }],
};

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => {
      if (url.startsWith('/finance/payroll/insights')) return { data: { data: insights } };
      if (url === '/payroll/runs/run1/notes') return { data: { data: state.notes } };
      return { data: { data: [] } };
    }),
    post: vi.fn(async (_url, body) => ({ data: { data: { id: 'n2', body: body.body, createdAt: '2026-12-11T08:00:00Z', stage: 'FINANCE_REVIEW', user: { id: 'me', firstName: 'Fatma', lastName: 'Finance' } } } })),
  },
  getActingCompany: () => null,
}));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: state.toast }) }));

const { default: PayrollInsights } = await import('./PayrollInsights.jsx');
const { default: RunNotes } = await import('../payroll/RunNotes.jsx');
const { api } = await import('../../api/client.js');
const show = (el) => render(<ThemeProvider theme={buildTheme('light')}>{el}</ThemeProvider>);

beforeEach(() => { vi.clearAllMocks(); state.notes = []; });

describe('Finance payroll cost', () => {
  it('shows totals, the monthly trend and departments, with small teams grouped', async () => {
    show(<PayrollInsights />);
    expect(await screen.findByText('TZS 22,000,000')).toBeInTheDocument();
    expect(screen.getByText('▲ 10% vs last month')).toBeInTheDocument();
    expect(screen.getByText('TZS 42,000,000')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText('Smaller teams')).toBeInTheDocument();
    expect(screen.getByText('Teams under 3 people are grouped')).toBeInTheDocument();
  });
});

describe('HR and Finance notes on a run', () => {
  it('lists notes and sends a new one', async () => {
    state.notes = [{ id: 'n1', body: 'Why is NSSF up?', createdAt: '2026-12-10T09:00:00Z', stage: 'FINANCE_REVIEW', user: { id: 'hr', firstName: 'Asha', lastName: 'HR', role: 'HR_MANAGER' } }];
    show(<RunNotes runId="run1" meId="me" />);
    expect(await screen.findByText('Why is NSSF up?')).toBeInTheDocument();
    expect(screen.getByText('Asha HR')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'Three new drivers joined in December.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run1/notes', { body: 'Three new drivers joined in December.' }, { _silent: true }));
    expect(await screen.findByText('Three new drivers joined in December.')).toBeInTheDocument();
    expect(screen.getByText('You')).toBeInTheDocument();
  });
});
