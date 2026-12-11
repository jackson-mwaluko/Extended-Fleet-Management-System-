import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const state = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => {
      if (url === '/attendance/locations') return { data: { data: [{ id: 'loc1', name: 'Head Office', gpsLat: '-6.8', gpsLng: '39.28', radiusMeters: 200, isActive: true }] } };
      if (url === '/attendance/shifts') return { data: { data: [{ id: 's1', name: 'Day shift', startTime: '08:00', endTime: '17:00', breakMinutes: 60, graceInMinutes: 10 }] } };
      if (url === '/attendance/schedules') return { data: { data: [{ id: 'w1', name: 'Monday to Friday', dailyHours: '8', workDays: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, isWorking: true })) }] } };
      if (url === '/attendance/network/mine') return { data: { data: { ip: '41.59.10.20' } } };
      if (url === '/hr/employees') return { data: { data: [{ id: 'e1', firstName: 'Asha', lastName: 'Mussa', employeeNo: 'EMP-1' }] } };
      return { data: { data: [] } };
    }),
    post: vi.fn(async () => ({ data: { data: {} } })),
    patch: vi.fn(async () => ({ data: { data: {} } })),
    delete: vi.fn(async () => ({ data: { data: {} } })),
  },
}));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: state.toast }) }));

const { default: ShiftConfig } = await import('./ShiftConfig.jsx');
const { api } = await import('../../api/client.js');

const show = (path = '/attendance/config') => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={[path]}><ShiftConfig /></MemoryRouter></ThemeProvider>);

beforeEach(() => vi.clearAllMocks());

describe('Attendance Setup', () => {
  it('opens on the clock-in locations and adds one', async () => {
    show();
    expect(await screen.findByText('Head Office')).toBeInTheDocument();
    expect(screen.getByText('200 m')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add Location' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Name/), { target: { value: 'Depot' } });
    fireEvent.change(within(dialog).getByLabelText(/Latitude/), { target: { value: '-6.9' } });
    fireEvent.change(within(dialog).getByLabelText(/Longitude/), { target: { value: '39.3' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/attendance/locations', expect.objectContaining({ name: 'Depot', gpsLat: '-6.9', gpsLng: '39.3', radiusMeters: 200 }), expect.anything()));
  });

  it('fills both coordinates from a Google Maps paste, adds the office network, and refuses a rough position', async () => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { watchPosition: (ok) => { setTimeout(() => ok({ coords: { latitude: -6.5, longitude: 39.1, accuracy: 50000 } }), 0); return 1; }, clearWatch: () => {} },
    });
    show();
    await screen.findByText('Head Office');
    fireEvent.click(screen.getByRole('button', { name: 'Add Location' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Name/), { target: { value: 'Depot' } });
    fireEvent.change(within(dialog).getByLabelText(/Latitude/), { target: { value: '-6.80012, 39.28045' } });
    expect(within(dialog).getByLabelText(/Longitude/)).toHaveValue('39.28045');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Use my current location' }));
    await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith(expect.stringMatching(/too rough/)), { timeout: 4000 });
    expect(within(dialog).getByLabelText(/Latitude/)).toHaveValue('-6.80012');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Add this network' }));
    expect(await within(dialog).findByText('41.59.10.20')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/attendance/locations', expect.objectContaining({ gpsLat: '-6.80012', gpsLng: '39.28045', networks: ['41.59.10.20'] }), expect.anything()));
  });

  it('sets a work week with its days', async () => {
    show('/attendance/config?tab=week');
    expect(await screen.findByText('Monday to Friday')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add Work Week' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Name/), { target: { value: 'Six days' } });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Sat is a working day' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    const body = api.post.mock.calls[0][1];
    expect(body.name).toBe('Six days');
    expect(body.workDays.filter((d) => d.isWorking).map((d) => d.weekday)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('puts employees on working hours from a date', async () => {
    show('/attendance/config?tab=people');
    fireEvent.click(await screen.findByRole('button', { name: 'Assign Employees' }));
    const dialog = await screen.findByRole('dialog');
    const search = within(dialog).getByLabelText('Employees');
    fireEvent.mouseDown(search);
    fireEvent.click(await screen.findByText('Asha Mussa · EMP-1'));
    fireEvent.mouseDown(within(dialog).getByRole('combobox', { name: /Working hours/ }));
    fireEvent.click(await screen.findByText('Day shift (08:00 – 17:00)'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/attendance/assignments', expect.objectContaining({ employeeId: 'e1', shiftId: 's1' }), expect.anything()));
  });
});
