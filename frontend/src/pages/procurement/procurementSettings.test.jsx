import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ put: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
const toast = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toast }));

import { textAtScales, textSizeProblems, unsizedText } from '../../theme/textScaleProbe.jsx';

const { default: ProcurementSettingsDialog, settingsError } = await import('./ProcurementSettingsDialog.jsx');
const wrap = (ui) => render(<ThemeProvider theme={buildTheme('light')}>{ui}</ThemeProvider>);
const standard = ['Quote this order number on every delivery note and invoice.', 'Prices are fixed as shown.'];
const settings = { lpoValidDays: 30, poConditions: null, priceTolerancePct: 10, evaluationWeights: { price: 50, quality: 20, delivery: 15, warranty: 10, terms: 5 } };

beforeEach(() => { vi.clearAllMocks(); http.put.mockResolvedValue({ data: { data: {} } }); });

describe('procurement settings', () => {
  it('checks the form like the server does', () => {
    const ok = { lpoValidDays: '30', conditions: standard, custom: false, priceTolerancePct: '10', weights: { price: 50 } };
    expect(settingsError(ok)).toBe('');
    expect(settingsError({ ...ok, lpoValidDays: '0' })).toBe('An LPO is valid for 1 to 365 days');
    expect(settingsError({ ...ok, custom: true, conditions: ['  '] })).toBe('Add at least one condition, or use the standard wording');
    expect(settingsError({ ...ok, weights: { price: 0, quality: 0 } })).toBe('Give at least one scoring criterion a weight');
  });

  it('keeps the standard wording until the company writes its own, and saves the LPO validity', async () => {
    const onSaved = vi.fn();
    wrap(<ProcurementSettingsDialog settings={settings} standardConditions={standard} onClose={() => {}} onSaved={onSaved} />);
    expect(screen.getByText('1. Quote this order number on every delivery note and invoice.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('An LPO is valid for'), { target: { value: '14' } });
    expect(screen.getByText(/valid for 14 days from the date of issue/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(http.put).toHaveBeenCalledWith('/stores/procurement/settings', {
      lpoValidDays: 14, poConditions: null, priceTolerancePct: 10, evaluationWeights: { price: 50, quality: 20, delivery: 15, warranty: 10, terms: 5 },
    }, { _silent: true }));
    expect(onSaved).toHaveBeenCalled();
  });

  it('edits, reorders and removes the company’s own conditions', async () => {
    wrap(<ProcurementSettingsDialog settings={settings} standardConditions={standard} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Write our own' }));
    fireEvent.change(screen.getByLabelText('Condition 2'), { target: { value: 'Prices include delivery to site.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add a condition' }));
    fireEvent.change(screen.getByLabelText('Condition 3'), { target: { value: 'Deliver to the main gate only.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move condition 3 up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove condition 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(http.put).toHaveBeenCalled());
    expect(http.put.mock.calls[0][1].poConditions).toEqual(['Deliver to the main gate only.', 'Prices include delivery to site.']);
  });

  it('follows the Text size setting', async () => {
    const el = <ProcurementSettingsDialog settings={{ ...settings, poConditions: ['Deliver to the main gate only.'] }} standardConditions={standard} onClose={() => {}} />;
    const ready = async () => { await screen.findAllByText('Procurement settings'); await new Promise((r) => setTimeout(r, 50)); };
    const lists = await textAtScales(el, ready, undefined, { portals: true });
    const [normal] = await textAtScales(el, ready, [1], { portals: true });
    expect([...textSizeProblems(lists), ...unsizedText(normal)]).toEqual([]);
  }, 30000);
});
