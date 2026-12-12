import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const chain = { currency: null, bands: [{ upTo: null, levels: [{ roles: ['OPERATIONS_MANAGER'], userIds: [] }, { roles: ['DIRECTOR'], userIds: ['d1'] }] }], emergency: { roles: [], userIds: [] } };
const http = vi.hoisted(() => ({ put: vi.fn(async (_u, body) => ({ data: { data: { expense: body.expense } } })) }));
vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => ({ data: { data: url === '/approvals/people'
      ? [{ id: 'd1', name: 'Grace Director', role: 'EMPLOYEE' }, { id: 'o1', name: 'Peter Ops', role: 'OPERATIONS_MANAGER' }]
      : { companyId: 'cA', expense: chain, roles: { OPERATIONS_MANAGER: 'Operations Manager', DIRECTOR: 'Director' }, companies: [{ id: 'cA', name: 'Alpha' }] } } })),
    put: (...a) => http.put(...a),
  },
  getActingCompany: () => null,
}));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'SUPER_ADMIN', id: 'sa', companyId: 'cA' } }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast }) }));

const { default: ApprovalChains } = await import('./ApprovalChains.jsx');

describe('approval chains (Super Admin)', () => {
  it('shows each band’s path with named people, adds a band and saves', async () => {
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><ApprovalChains /></MemoryRouter></ThemeProvider>);
    expect(await screen.findByText('Path: Operations Manager → Grace Director')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add amount band' }));
    expect(screen.getByText('Up to 100,000')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(http.put).toHaveBeenCalled());
    const body = http.put.mock.calls[0][1];
    expect(body.companyId).toBe('cA');
    expect(body.expense.bands.map((b) => b.upTo)).toEqual([100000, null]);
  });
});
