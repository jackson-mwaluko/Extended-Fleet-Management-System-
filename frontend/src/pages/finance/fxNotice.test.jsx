import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const payload = vi.hoisted(() => ({ value: null }));
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async () => ({ data: { data: payload.value } })) } }));

const show = async (data) => {
  payload.value = data;
  vi.resetModules(); // a fresh rate cache for each case
  const { FxNotice } = await import('./modernUi.jsx');
  return render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><FxNotice /></MemoryRouter></ThemeProvider>);
};

describe('exchange rates on the Finance pages', () => {
  it('warns when a currency in use has no rate, and where it is used', async () => {
    await show({
      reportingCurrency: 'TZS', rates: [{ currency: 'USD', tzsPerUnit: 2560 }],
      inUse: [{ currency: 'TZS', records: 40, where: ['Fuel'] }, { currency: 'ZMW', records: 3, where: ['Trip expenses', 'Fuel'], convertible: false }, { currency: 'USD', records: 2, where: ['Trip expenses'], convertible: true }],
      missing: ['ZMW'],
    });
    expect(await screen.findByText('No exchange rate for ZMW to TZS: those amounts are left out of the totals.')).toBeInTheDocument();
    expect(screen.getByText(/ZMW: 3 records \(Trip expenses, Fuel\)/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Set exchange rates' })).toHaveAttribute('href', '/settings');
  });

  it('says which rates convert the other currencies when all have one', async () => {
    await show({
      reportingCurrency: 'TZS', rates: [{ currency: 'USD', tzsPerUnit: 2560 }, { currency: 'ZMW', tzsPerUnit: 96.5 }],
      inUse: [{ currency: 'TZS', records: 40, where: ['Fuel'] }, { currency: 'USD', records: 2, where: ['Trip expenses'] }, { currency: 'ZMW', records: 3, where: ['Fuel'] }],
      missing: [],
    });
    expect(await screen.findByText("Amounts in USD, ZMW are converted to TZS at Finance's rate on each amount's date. Latest: 1 USD = 2,560.00 TZS · 1 ZMW = 96.50 TZS.")).toBeInTheDocument();
  });

  it('shows the viewing currency rate when TZS is converted into USD, never TZS against itself', async () => {
    await show({
      reportingCurrency: 'USD', rates: [{ currency: 'TZS', tzsPerUnit: 1 }, { currency: 'USD', tzsPerUnit: 2700 }],
      inUse: [{ currency: 'TZS', records: 40, where: ['Fuel'] }, { currency: 'USD', records: 2, where: ['Fuel'] }],
      missing: [],
    });
    expect(await screen.findByText("Amounts in TZS are converted to USD at Finance's rate on each amount's date. Latest: 1 USD = 2,700.00 TZS.")).toBeInTheDocument();
  });

  it('stays out of the way when everything is in one currency', async () => {
    const { container } = await show({ reportingCurrency: 'TZS', rates: [], inUse: [{ currency: 'TZS', records: 5, where: ['Fuel'] }], missing: [] });
    await new Promise((r) => setTimeout(r, 20));
    expect(container).toBeEmptyDOMElement();
  });
});
