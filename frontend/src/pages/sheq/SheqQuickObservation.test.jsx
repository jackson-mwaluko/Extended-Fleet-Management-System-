import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ post: null }));
vi.mock('../../api/client.js', () => ({ api: { post: (...a) => http.post(...a) } }));
const toastApi = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
vi.mock('../../context/I18nContext.jsx', () => ({ useI18n: () => ({ lang: 'en' }) }));
const { default: SheqQuickObservation } = await import('./SheqQuickObservation.jsx');
const show = () => render(<ThemeProvider theme={buildTheme('light')}><SheqQuickObservation /></ThemeProvider>);

describe('the safety observation form', () => {
  it('rates a hazard, sends it, and thanks the reporter', async () => {
    http.post = vi.fn(async () => ({ data: { data: { observationNumber: 'OBS-7' } } }));
    show();
    fireEvent.click(screen.getByRole('radio', { name: /near miss/i }));
    fireEvent.click(screen.getByRole('radio', { name: /serious/i }));
    fireEvent.change(screen.getByLabelText('Short title'), { target: { value: 'Reversing without a banksman' } });
    fireEvent.change(screen.getByLabelText('What did you observe?'), { target: { value: 'Truck reversed in the yard with nobody guiding.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit observation' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/sheq/observations', expect.objectContaining({ type: 'NEAR_MISS', severity: 'SERIOUS' }), expect.anything()));
    expect(await screen.findByText(/observation OBS-7 is with SHEQ/)).toBeInTheDocument();
  });

  it('asks no severity for good practice', () => {
    show();
    fireEvent.click(screen.getByRole('radio', { name: /^safe act/i }));
    expect(screen.queryByRole('radiogroup', { name: 'Severity' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit observation' })).toBeDisabled();
  });
});
