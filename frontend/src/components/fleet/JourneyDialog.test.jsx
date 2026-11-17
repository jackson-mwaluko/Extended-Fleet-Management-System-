import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

// The timeline is slow to arrive: it never answers in this test.
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(() => new Promise(() => {})), post: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../utils/fleetPermissions.js', () => ({ useFleetPermissions: () => ({ can: () => true }) }));
const { default: JourneyDialog } = await import('./JourneyDialog.jsx');

describe('the journey window', () => {
  it('can move the trip at once, before its timeline has loaded', () => {
    render(<ThemeProvider theme={buildTheme('light')}><JourneyDialog journey={{ id: 't1', number: 'TRIP-1', truck: 'T102EQE', status: 'IN_TRANSIT', origin: 'MBAGALA', destination: 'NDOLA' }} onClose={vi.fn()} onMoved={vi.fn()} navigate={vi.fn()} /></ThemeProvider>);
    expect(screen.getByText('T102EQE · TRIP-1')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    for (const name of [/Delayed/, /At border/, /Arrived/]) expect(screen.getByRole('button', { name })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Trip updates' })).toBeInTheDocument();
  });
});
