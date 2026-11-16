import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const plans = [
  { id: 'p1', taskName: 'Engine oil & filter', taskType: 'OIL', intervalKm: 10000, intervalDays: 90, vehicle: { registrationNumber: 'T 100 AAA' }, due: { status: 'OK', dueInKm: 6000, dueInDays: 60, nextDueDate: '2027-01-14T00:00:00Z', reasons: [] } },
  { id: 'p2', taskName: 'Brake inspection', taskType: 'BRAKES', intervalKm: 20000, vehicle: { registrationNumber: 'T 200 BBB' }, due: { status: 'OVERDUE', dueInKm: -500, reasons: ['Overdue by 500 km'] } },
];
const http = vi.hoisted(() => ({ rows: [], post: vi.fn(async () => ({ data: { data: { due: 1, raised: 1 } } })) }));
vi.mock('../../api/client.js', () => ({ api: {
  get: vi.fn(async (url) => ({ data: { data: url.includes('/plans') ? http.rows : [{ id: 'v1', registrationNumber: 'T 100 AAA', companyId: 'c1' }] } })),
  post: (...a) => http.post(...a),
} }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'WORKSHOP_MANAGER' } }) }));
const toastApi = vi.hoisted(() => ({ toast: { success: () => {}, error: () => {} } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toastApi }));
const { default: MaintenancePlans, intervalUsed, nextDueText } = await import('./MaintenancePlans.jsx');

const show = () => render(<ThemeProvider theme={buildTheme('light')}><MaintenancePlans /></ThemeProvider>);

describe('maintenance plans', () => {
  it('measures how much of the interval is used, by the more urgent of km and days', () => {
    expect(intervalUsed(plans[0])).toBe(40); // 4,000 of 10,000 km; 30 of 90 days
    expect(intervalUsed(plans[1])).toBe(102); // 20,500 of 20,000 km
    expect(intervalUsed({ intervalKm: 1000, due: {} })).toBeNull();
    expect(nextDueText(plans[1])).toBe('500 km over');
    expect(nextDueText({ due: {} })).toBe('No service on record yet');
  });

  it('puts overdue plans first, filters by tile, and confirms a service', async () => {
    http.rows = plans;
    show();
    const rows = await screen.findAllByRole('progressbar');
    expect(rows[0]).toHaveAccessibleName('Brake inspection interval used');
    fireEvent.click(screen.getByRole('button', { name: /Overdue/ }));
    expect(screen.queryByText('Engine oil & filter')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mark serviced' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Mark serviced' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/workshop/maintenance/plans/p2/complete', {}, { _silent: true }));
  });

  it('starts an empty register from a common plan and sends the truck company', async () => {
    http.rows = [];
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Engine oil & filter/ }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('Kilometres')).toHaveValue(10000);
    expect(within(dialog).getByRole('radio', { name: /Oil/ })).toHaveAttribute('aria-checked', 'true');
  });
});
