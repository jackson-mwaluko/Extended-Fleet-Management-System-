import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const tc = (id, name, assigned, max, status = 'AVAILABLE') => ({
  id, name, employeeNo: `EMP-${id}`, assigned, max, remaining: max - assigned, percentage: Math.round((assigned / max) * 100), capacityStatus: status,
  handoverReserved: 0, handoverMax: 40, handoverRemaining: 40, handoverPercentage: 0, handoverCapacityStatus: 'AVAILABLE', assignedVehicles: [],
});
const capacity = [tc('1', 'EDWIN-ROMAN (SONGEA)', 295, 500), tc('2', 'ZAHARA ZAHARA', 470, 500, 'NEAR_LIMIT')];
vi.mock('../../api/client.js', () => ({
  api: { get: vi.fn(async (url) => (url === '/fleet/handovers' ? { data: { data: [], meta: { canManageAll: true } } } : { data: { data: capacity } })), post: vi.fn() },
}));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'SUPER_ADMIN' } }) }));
const { default: FleetHandovers, fillColour } = await import('./FleetHandovers.jsx');

describe('TC capacity and handovers', () => {
  it('turns a bar amber near the limit and red when full', () => {
    expect(fillColour(50, '#4f46e5')).toBe('#4f46e5');
    expect(fillColour(90, '#4f46e5')).toBe('#f59e0b');
    expect(fillColour(100, '#4f46e5')).toBe('#dc2626');
  });

  it('shows each coordinator with both limits, and narrows to those near capacity', async () => {
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><FleetHandovers /></MemoryRouter></ThemeProvider>);
    expect(await screen.findByText('EDWIN-ROMAN (SONGEA)')).toBeInTheDocument();
    expect(screen.getByText('59%')).toBeInTheDocument();
    expect(screen.getAllByText('Permanent')).toHaveLength(2);
    expect(screen.getByText('No handovers yet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Near or at capacity/ }));
    expect(screen.queryByText('EDWIN-ROMAN (SONGEA)')).not.toBeInTheDocument();
    expect(screen.getByText('ZAHARA ZAHARA')).toBeInTheDocument();
  });
});
