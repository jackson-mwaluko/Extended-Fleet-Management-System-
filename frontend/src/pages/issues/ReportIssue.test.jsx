import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

vi.mock('@google/model-viewer', () => ({}));
const http = vi.hoisted(() => ({
  get: vi.fn(async (url) => {
    if (url === '/sheq/categories') return { data: { data: [{ code: 'TYRE_DAMAGE', labelEn: 'Tyre damage', serviceArea: 'WORKSHOP' }, { code: 'BRAKE_FAULT', labelEn: 'Brake problem', serviceArea: 'WORKSHOP', responsibleArea: 'WORKSHOP' }] } };
    if (url.endsWith('/components')) return { data: { data: { available: true, states: { STEER_TYRE_LEFT: { status: 'WARNING', openDefects: 1 } } } } };
    return { data: { data: [] } };
  }),
  post: vi.fn(async () => ({ data: { data: { id: 'r1', reportNumber: 'WS-2026-0150' } } })),
}));
vi.mock('../../api/client.js', () => ({ api: http }));
// Stable, as the real context is: a new object each render would re-run the page's effects.
const auth = vi.hoisted(() => ({ user: { role: 'TRANSPORT_COORDINATOR' }, moduleVisibility: {} }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => auth }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../context/I18nContext.jsx', () => ({ useI18n: () => ({ lang: 'en', t: (_key, fallback) => fallback }) }));
const { default: ReportIssue } = await import('./ReportIssue.jsx');

const open = (search) => render(
  <ThemeProvider theme={buildTheme('light')}>
    <MemoryRouter initialEntries={[`/report${search}`]}>
      <Routes>
        <Route path="/report" element={<ReportIssue />} />
        <Route path="/issues/my" element={<div>My issues</div>} />
      </Routes>
    </MemoryRouter>
  </ThemeProvider>,
);

describe('reporting a defect on a part of the truck', () => {
  it('arrives from the truck with the part chosen, and files the report against it', async () => {
    open('?serviceArea=WORKSHOP&vehicleId=v1&component=STEER_TYRE_LEFT');
    fireEvent.click(await screen.findByText('Tyre damage'));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.getByText('Which part of the truck?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Front Left Tyre/ })).toBeInTheDocument(); // the chosen-part chip
    // It already has an open defect on this truck: said so, so it is not reported twice by mistake.
    expect(await screen.findByText(/already has an open defect/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/What happened\?/), { target: { value: 'Sidewall cut on the front left tyre' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit Report' }));

    await waitFor(() => expect(http.post).toHaveBeenCalled());
    const [url, body] = http.post.mock.calls[0];
    expect(url).toBe('/sheq/reports');
    expect(body).toMatchObject({
      serviceArea: 'WORKSHOP', categoryCode: 'TYRE_DAMAGE', relatedVehicleId: 'v1',
      components: [{ code: 'STEER_TYRE_LEFT', name: 'Front Left Tyre', section: 'Tractor' }],
    });
  });

  it('files an ordinary report when no part was chosen', async () => {
    http.post.mockClear();
    open('?serviceArea=WORKSHOP&vehicleId=v1');
    fireEvent.click(await screen.findByText('Tyre damage'));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.change(screen.getByLabelText(/What happened\?/), { target: { value: 'Truck pulls to one side' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit Report' }));
    await waitFor(() => expect(http.post).toHaveBeenCalled());
    expect(http.post.mock.calls[0][1].components).toEqual([]);
  });

  it('sends one report per category ticked, with the same details', async () => {
    http.post.mockClear();
    open('?serviceArea=WORKSHOP&vehicleId=v1');
    fireEvent.click(await screen.findByText('Tyre damage'));
    fireEvent.click(screen.getByText('Brake problem'));
    expect(screen.getByText(/categories chosen — one report goes to each team/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByText(/2 reports will be sent/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/What happened\?/), { target: { value: 'Hit a pothole: tyre cut and brakes pulling' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit Report' }));
    await waitFor(() => expect(http.post.mock.calls.filter(([u]) => u === '/sheq/reports')).toHaveLength(2));
    const sent = http.post.mock.calls.filter(([u]) => u === '/sheq/reports').map(([, b]) => b.categoryCode);
    expect(sent).toEqual(['TYRE_DAMAGE', 'BRAKE_FAULT']);
  });
});
