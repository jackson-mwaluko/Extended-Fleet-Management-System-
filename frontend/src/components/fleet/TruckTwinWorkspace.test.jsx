import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

vi.mock('@google/model-viewer', () => ({}));
const parts = vi.hoisted(() => ({
  available: true,
  states: { TRAILER_CONTAINER: { status: 'CRITICAL', openDefects: 1 }, CABIN_BODY: { status: 'WARNING', openDefects: 1 } },
  reports: [{ id: 'r2', reportNumber: 'SR-2026-000002', status: 'SUBMITTED', severity: 'CRITICAL', description: 'Road accident reported', createdAt: '2026-11-12T08:00:00Z', photos: 0, componentCode: 'TRAILER_CONTAINER', jobs: [] }],
  checks: [],
}));
const http = vi.hoisted(() => ({ get: vi.fn(async () => ({ data: { data: parts } })), post: vi.fn(), put: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http }));
const { default: TruckTwinWorkspace } = await import('./TruckTwinWorkspace.jsx');

function Where() { const l = useLocation(); return <div data-testid="where">{l.pathname}{l.search}</div>; }
const show = (props) => render(
  <ThemeProvider theme={buildTheme('light')}>
    <MemoryRouter initialEntries={['/sheq/cases/r2']}>
      <Routes>
        <Route path="/sheq/cases/:id" element={<TruckTwinWorkspace vehicleId="v1" truckNumber="T141EQH" {...props} />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  </ThemeProvider>,
);

describe('the reported truck on a SHEQ case', () => {
  it('opens on the part the case is about, with its open defect', async () => {
    show({ initialPart: 'TRAILER_CONTAINER' });
    // The part panel, not just the health list, which names the part too.
    expect(await screen.findByText('Open defects (1)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close part' })).toBeInTheDocument();
    expect(screen.getAllByText('SR-2026-000002').length).toBeGreaterThan(0);
    expect(http.get).toHaveBeenCalledWith('/fleet/vehicles/v1/components', expect.anything());
  });

  it("shows the truck's health when the case is not about one part, and opens a part from it", async () => {
    show({});
    await waitFor(() => expect(screen.getByText('Truck Health')).toBeInTheDocument());
    fireEvent.click(await screen.findByText('Cabin Body'));
    expect(screen.getByRole('button', { name: 'Report a defect' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Report a defect' }));
    expect(screen.getByTestId('where').textContent).toBe('/report?serviceArea=WORKSHOP&vehicleId=v1&component=CABIN_BODY');
  });
});
