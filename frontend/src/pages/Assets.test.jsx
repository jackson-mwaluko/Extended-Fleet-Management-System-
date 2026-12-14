import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../theme/theme.js';

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('../api/client.js', () => ({ api: http, getActingCompany: () => null }));
vi.mock('../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../context/AuthContext.jsx', () => ({ useAuth: () => ({ hasRole: () => true, user: { role: 'ICT_ADMIN' } }) }));
vi.mock('../utils/permissions.js', () => ({ usePermissions: () => ({ can: () => true }) }));
vi.mock('@mui/x-data-grid', () => ({ DataGrid: ({ rows }) => <div data-testid="grid">{rows.map((r) => <div key={r.id}>{r.name}</div>)}</div> }));
vi.mock('../components/common/ImportExportBar.jsx', () => ({ default: () => null }));
vi.mock('../components/common/DatePickers.jsx', () => ({ AppDatePicker: ({ label }) => <span>{label}</span> }));

const { default: Assets } = await import('./Assets.jsx');
const show = (url = '/assets') => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={[url]}><Assets /></MemoryRouter></ThemeProvider>);

const assetCalls = () => http.get.mock.calls.filter(([u]) => u === '/assets').map(([, o]) => o.params);

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.setItem('fleetops.assetView', 'table');
  http.get.mockImplementation((url) => {
    if (url === '/assets') return Promise.resolve({ data: { data: [{ id: 'a1', name: 'Dell Latitude', assetCode: 'HQ-LAP-001', status: 'ASSIGNED' }], meta: { byStatus: { IN_STOCK: 4, ASSIGNED: 7, IN_REPAIR: 1, RETIRED: 2, LOST: 1 } } } });
    return Promise.resolve({ data: { data: [] } });
  });
});

describe('Asset Management', () => {
  it('shows the ICT banner and asset counts by status', async () => {
    show();
    expect(await screen.findByText('Dell Latitude')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Asset Management' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open All assets' })).toHaveTextContent('15');
    expect(screen.getByRole('button', { name: 'Open Assigned' })).toHaveTextContent('7');
    expect(screen.getByRole('button', { name: 'Open Retired' })).toHaveTextContent('3');
  });

  it('a status tile filters the list, and clicking it again clears the filter', async () => {
    show();
    await screen.findByText('Dell Latitude');
    fireEvent.click(screen.getByRole('button', { name: 'Open In repair' }));
    await waitFor(() => expect(assetCalls().at(-1)).toMatchObject({ status: 'IN_REPAIR' }));
    expect(screen.getByRole('button', { name: 'Open In repair' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Open In repair' }));
    await waitFor(() => expect(assetCalls().at(-1).status).toBeUndefined());
  });

  it('opens filtered by the dashboard\'s asset type, and ?new=1 opens the new asset form', async () => {
    show('/assets?type=ROUTER,SWITCH&new=1');
    await waitFor(() => expect(assetCalls()[0]).toMatchObject({ type: 'ROUTER,SWITCH' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('New Asset');
    expect(screen.getAllByText('Routers & Switches').length).toBeGreaterThan(0);
  });
});
