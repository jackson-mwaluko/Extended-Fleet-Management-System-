import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

vi.mock('../../api/client.js', () => ({
  api: { get: vi.fn(async () => ({ data: { data: { reportingCurrency: 'TZS', rates: [{ currency: 'USD', tzsPerUnit: 2560 }, { currency: 'ZMW', tzsPerUnit: 96.5 }, { currency: 'KES', tzsPerUnit: 19.8 }], inUse: [], missing: [] } } })) },
}));

const { ViewCurrencySelect } = await import('./fxRates.jsx');

describe('showing Finance figures in any currency with a rate', () => {
  it('offers TZS, USD and every currency Finance has a rate for', async () => {
    const onChange = vi.fn();
    render(<ThemeProvider theme={buildTheme('light')}><ViewCurrencySelect label="Currency" value="" onChange={onChange} SelectProps={{ displayEmpty: true }} /></ThemeProvider>);
    fireEvent.mouseDown(screen.getByRole('combobox', { name: /Currency/ }));
    expect(await screen.findByRole('option', { name: 'ZMW' })).toBeInTheDocument();
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Company', 'TZS', 'USD', 'KES', 'ZMW']);
    fireEvent.click(screen.getByRole('option', { name: 'ZMW' }));
    expect(onChange).toHaveBeenCalled();
  });
});
