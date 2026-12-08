import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ post: vi.fn(async () => ({ data: { data: {} } })) }));
vi.mock('../../api/client.js', () => ({
  api: {
    post: (...a) => http.post(...a),
    get: vi.fn(async (url) => ({ data: { data: url.includes('fx-status')
      ? { inUse: [{ currency: 'TZS', records: 9 }, { currency: 'ZMW', records: 3, where: ['Fuel'] }] }
      : { current: [{ currency: 'USD', tzsPerUnit: 2500, effectiveFrom: '2026-11-01' }], history: [] } } })),
  },
}));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'FINANCE_MANAGER' } }) }));

const { CompanyRates } = await import('./CurrencyPreference.jsx');

describe('company exchange rates', () => {
  it('flags a currency in use with no rate and takes its rate quoted in USD', async () => {
    render(<ThemeProvider theme={buildTheme('light')}><CompanyRates /></ThemeProvider>);
    expect(await screen.findByText('1 USD = 2,500 TZS')).toBeInTheDocument();
    fireEvent.click(await screen.findByText('Set ZMW rate'));
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'In' }));
    fireEvent.click(screen.getByRole('option', { name: 'USD' }));
    fireEvent.change(screen.getByLabelText('Rate'), { target: { value: '0.04' } });
    expect(screen.getByText('Saved as 1 ZMW = 100 TZS, through 1 USD = 2,500 TZS.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save ZMW rate' }));
    await waitFor(() => expect(http.post).toHaveBeenCalled());
    expect(http.post.mock.calls[0][1]).toMatchObject({ currency: 'ZMW', quoteCurrency: 'USD', rate: 0.04 });
  });
});
