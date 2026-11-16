import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const checklist = {
  source: 'TEMPLATE',
  items: [
    { section: 'Brakes', code: 'SERVICE_BRAKES', label: 'Service brakes', critical: true, answerType: 'RATING' },
    { section: 'Readings', code: 'END_ODOMETER', label: 'Odometer at the end of the trip (km)', answerType: 'ODOMETER' },
    { section: 'Readings', code: 'FUEL_ADDED', label: 'Fuel added on the trip', answerType: 'FUEL_LITRES' },
  ],
};
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(async () => ({ data: { data: {} } })) }));
vi.mock('../../api/client.js', () => ({ api: { get: (...a) => http.get(...a), post: (...a) => http.post(...a) } }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toast }));
const { default: PostTripChecklistDialog, POST_TRIP_ITEMS, isReading } = await import('./PostTripChecklistDialog.jsx');

const inspection = { id: 'pti1', trip: { number: 'TRP-1' }, vehicle: { registrationNumber: 'T101ABC' } };
const show = () => render(<ThemeProvider theme={buildTheme('light')}><PostTripChecklistDialog inspection={inspection} onDone={() => {}} /></ThemeProvider>);

describe('post-trip checklist readings', () => {
  it('asks for the odometer even on the offline fallback list', () => {
    expect(POST_TRIP_ITEMS.filter(isReading).map((x) => x.itemCode)).toEqual(['END_ODOMETER']);
  });

  it('asks for the readings as numbers and sends them with the ratings', async () => {
    http.get.mockResolvedValue({ data: { data: checklist } });
    show();
    const odo = await screen.findByLabelText('Odometer at the end of the trip (km)');
    fireEvent.click(screen.getByRole('button', { name: 'Mark all as fine' }));
    // A reading is never "fine": the checklist will not go without it.
    fireEvent.click(screen.getByRole('button', { name: 'Submit truck condition check' }));
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/^Odometer at the end of the trip \(km\): enter the number/));
    fireEvent.change(odo, { target: { value: '121400' } });
    fireEvent.change(screen.getByLabelText('Fuel added on the trip'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit truck condition check' }));
    await waitFor(() => expect(http.post).toHaveBeenCalled());
    const sent = http.post.mock.calls[0][1].items;
    expect(sent.find((x) => x.itemCode === 'END_ODOMETER')).toMatchObject({ answerType: 'ODOMETER', value: '121400' });
    expect(sent.find((x) => x.itemCode === 'SERVICE_BRAKES')).toMatchObject({ rating: 5, works: true });
  });
});
