import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const defaults = { maxSpeedKph: 80, maxContinuousHours: 10, maxDailyHours: 24, nightStartHour: 22, nightEndHour: 5, allowedNightMinutes: 0, maxIdleMinutes: 30, scoreBase: 100, weights: { OVERSPEEDING: 8, HARSH_BRAKING: 5 } };
const http = vi.hoisted(() => ({
  get: vi.fn(async (url) => (url === '/companies' ? { data: { data: [] } } : { data: { data: { rules: [], effective: { source: 'DEFAULT' }, defaults } } })),
  put: vi.fn(async () => ({ data: {} })),
}));
vi.mock('../../api/client.js', () => ({ api: http }));
const toastApi = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ hasRole: () => true }) }));
const { default: FleetSafetyRules, rulesPayload } = await import('./FleetSafetyRules.jsx');

describe('safety rules', () => {
  it('saves numbers and weights only', () => {
    expect(rulesPayload({ ...defaults, maxSpeedKph: '90', id: 'x' }, 'GLOBAL')).toMatchObject({ companyId: null, maxSpeedKph: 90, weights: defaults.weights });
    expect(rulesPayload(defaults, 'GLOBAL')).not.toHaveProperty('id');
  });

  it('shows the night window, saves only once something changed', async () => {
    render(<ThemeProvider theme={buildTheme('light')}><FleetSafetyRules /></ThemeProvider>);
    expect(await screen.findByText('22:00 → 05:00')).toBeInTheDocument();
    const saveButton = screen.getByRole('button', { name: 'Save global' });
    expect(saveButton).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Max speed'), { target: { value: '90' } });
    expect(screen.getByText('You have unsaved changes to Global default.')).toBeInTheDocument();
    fireEvent.click(saveButton);
    await waitFor(() => expect(http.put).toHaveBeenCalledWith('/fleet/safety-rules', expect.objectContaining({ maxSpeedKph: 90 }), expect.anything()));
  });
});
