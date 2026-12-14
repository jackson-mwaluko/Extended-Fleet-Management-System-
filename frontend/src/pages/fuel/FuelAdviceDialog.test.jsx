import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http }));
const toast = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toast }));
const ai = vi.hoisted(() => ({ askAi: vi.fn() }));
vi.mock('../../components/ai/AiAssistant.jsx', () => ai);

const { default: FuelAdviceDialog, planWithAdvice } = await import('./FuelAdviceDialog.jsx');

const route = {
  id: 'r1', name: 'Dar – Mbeya', plannedFuelLitres: 400, currency: 'TZS',
  refuelPoints: [
    { id: 'p1', locationName: 'Chalinze', stationName: 'Dear', stationId: 's1', distanceFromOriginKm: 100, expectedLitres: 200, notes: 'x' },
    { id: 'p2', locationName: 'Iringa', stationName: 'Cheap', stationId: 's2', distanceFromOriginKm: 400, expectedLitres: 130 },
  ],
};
const advice = (warnings = []) => ({
  route: { id: 'r1', name: 'Dar – Mbeya', distanceKm: 1000, kmPerL: 2.5, currency: 'TZS' },
  assumptions: { tripLitres: 400, tankLitres: 300, tankSource: 'usual fleet tank (4 trucks)', reservePct: 10, reserveLitres: 30, startLitres: 100, startSource: 'reserve plus litres issued before the first stop' },
  plan: { stops: [{ key: 'p1', name: 'Dear', km: 100, price: 3300, currentLitres: 200, litres: 90, cost: 297000, arriveLitres: 60, departLitres: 150 }, { key: 'p2', name: 'Cheap', km: 400, price: 3000, currentLitres: 130, litres: 240, cost: 720000, arriveLitres: 30, departLitres: 270 }], litres: 330, cost: 1017000, arriveEndLitres: 30, warnings },
  current: { litres: 330, cost: 1050000, pricePerLitre: 3181.82 }, advised: { litres: 330, cost: 1017000, pricePerLitre: 3081.82 }, savingPerLitre: 100, caveats: [],
});
const show = (props = {}) => render(<ThemeProvider theme={buildTheme('light')}><FuelAdviceDialog route={route} canEdit onClose={vi.fn()} onSaved={vi.fn()} {...props} /></ThemeProvider>);

beforeEach(() => { vi.clearAllMocks(); http.get.mockResolvedValue({ data: { data: advice() } }); http.put.mockResolvedValue({ data: {} }); });

describe('Fuel stop advice', () => {
  it('builds a plan that saves the advised litres and keeps each stop', () => {
    const body = planWithAdvice(route, advice());
    expect(body.plannedFuelLitres).toBe(400);
    expect(body.refuelPoints.map((p) => [p.id, p.expectedLitres, p.stationId, p.notes])).toEqual([['p1', 90, 's1', 'x'], ['p2', 240, 's2', null]]);
    expect(planWithAdvice({ ...route, plannedFuelLitres: 300 }, advice()).plannedFuelLitres).toBe(330);
    expect(planWithAdvice({ ...route, plannedFuelLitres: null }, advice()).plannedFuelLitres).toBeNull();
  });

  it('shows litres per stop against the plan and the saving, and saves them', async () => {
    const onSaved = vi.fn();
    show({ onSaved });
    expect(await screen.findByText('Dear')).toBeInTheDocument();
    expect(http.get).toHaveBeenCalledWith('/fleet/fuel-module/routes/r1/advice', { params: {}, _silent: true });
    expect(screen.getByText(/About 100 TZS less per litre than the current plan/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use these litres' }));
    await waitFor(() => expect(http.put).toHaveBeenCalledWith('/fleet/fuel-module/routes/r1', expect.objectContaining({ plannedFuelLitres: 400 }), { _silent: true }));
    expect(onSaved).toHaveBeenCalled();
  });

  it('recalculates for the fuel the truck leaves with, and asks the AI to explain', async () => {
    show();
    await screen.findByText('Dear');
    fireEvent.change(screen.getByLabelText('Leaves with (L)'), { target: { value: '150' } });
    await waitFor(() => expect(http.get).toHaveBeenLastCalledWith('/fleet/fuel-module/routes/r1/advice', { params: { startLitres: '150' }, _silent: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Explain with AI' }));
    expect(ai.askAi).toHaveBeenCalledWith(expect.stringMatching(/^Explain the fuel stop advice for route Dar – Mbeya/));
  });

  it('will not save a plan a tank cannot cover, or without the permission', async () => {
    http.get.mockResolvedValue({ data: { data: advice(['Arrives with 0 L, below the 30 L reserve']) } });
    const { unmount } = show();
    expect(await screen.findByText('Arrives with 0 L, below the 30 L reserve')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use these litres' })).toBeDisabled();
    unmount();
    show({ canEdit: false });
    await screen.findByText('Dear');
    expect(screen.queryByRole('button', { name: 'Use these litres' })).not.toBeInTheDocument();
  });
});
