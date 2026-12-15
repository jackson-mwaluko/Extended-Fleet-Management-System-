import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { MemoryRouter } from 'react-router-dom';
import { buildTheme } from '../../theme/theme.js';

const state = vi.hoisted(() => ({ role: 'FINANCE_MANAGER', post: vi.fn(), patch: vi.fn(), refresh: vi.fn() }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: state.role } }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../api/client.js', () => ({ api: { post: state.post, patch: state.patch } }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: () => ({
  data: { companyId: 'c1', accounts: [{ id: 'a1', key: 'CUSTOM:a1', code: '100', label: 'Equipment deposit', type: 'ASSET', group: 'Other assets', origin: 'Company', isActive: true }] },
  refresh: state.refresh,
}) }));

const { default: ChartOfAccounts } = await import('./ChartOfAccounts.jsx');
const show = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><ChartOfAccounts /></MemoryRouter></ThemeProvider>);

describe('Chart of Accounts', () => {
  beforeEach(() => { state.role = 'FINANCE_MANAGER'; vi.clearAllMocks(); });

  it('lets a manager search and deactivate a company account', async () => {
    show();
    fireEvent.change(screen.getByRole('textbox', { name: 'Search accounts' }), { target: { value: 'missing' } });
    expect(screen.queryByText('Equipment deposit')).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: 'Search accounts' }), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Edit Equipment deposit' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Available for new journals' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(state.patch).toHaveBeenCalledWith('/finance/chart-of-accounts/a1', {
      companyId: 'c1', name: 'Equipment deposit', isActive: false,
    }, { _silent: true }));
    await waitFor(() => expect(state.refresh).toHaveBeenCalled());
  });

  it('provides a read-only chart to a Finance Officer', () => {
    state.role = 'FINANCE_OFFICER';
    show();
    expect(screen.getByText('Equipment deposit')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New account' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit Equipment deposit' })).toBeNull();
  });
});
