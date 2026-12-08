import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { buildTheme } from '../../theme/theme.js';

const data = {
  entries: [{ id: 'm1', module: 'compliance', companyId: 'cA', enabled: true, message: '', startsAt: null, endsAt: null, active: true, upcoming: false }],
  companies: [{ id: 'cA', name: 'SSN (T) Limited' }, { id: 'cB', name: 'Six Continental' }],
  modules: [{ key: 'fleet', label: 'Fleet & Transport' }, { key: 'compliance', label: 'Compliance' }, { key: 'sheq', label: 'SHEQ' }],
};
const put = vi.fn(async (_url, body) => ({ data: { data: { ...data, entries: body.entries } } }));
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(async () => ({ data: { data } })), put: (...a) => put(...a) } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../context/MaintenanceContext.jsx', async (orig) => ({ ...(await orig()), useMaintenance: () => ({ refresh: vi.fn() }) }));
const { default: ScopedMaintenanceSettings } = await import('./ScopedMaintenanceSettings.jsx');
const { moduleMaintenanceFor } = await import('../../context/MaintenanceContext.jsx');

const pick = (label, option) => {
  fireEvent.mouseDown(screen.getByLabelText(label));
  fireEvent.click(within(screen.getByRole('listbox')).getByText(option));
};

it('lists what is under maintenance and adds a module for one company', async () => {
  render(<ThemeProvider theme={buildTheme('light')}><ScopedMaintenanceSettings /></ThemeProvider>);
  expect(await screen.findByText('Compliance · SSN (T) Limited')).toBeInTheDocument();
  expect(screen.getByText(/On now · until you end it/)).toBeInTheDocument();

  pick('Module', 'SHEQ');
  pick('Company', 'Six Continental');
  fireEvent.click(screen.getByRole('button', { name: 'Turn on maintenance' }));
  await waitFor(() => expect(put).toHaveBeenCalled());
  const [, body] = put.mock.calls.at(-1);
  expect(body.entries).toHaveLength(2);
  expect(body.entries[1]).toMatchObject({ module: 'sheq', companyId: 'cB', enabled: true });
  expect(body.entries[0]).not.toHaveProperty('active');
});

it('ends a window', async () => {
  put.mockClear();
  render(<ThemeProvider theme={buildTheme('light')}><ScopedMaintenanceSettings /></ThemeProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'End now' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/settings/maintenance/scoped', { entries: [] }));
});

it('finds the active window for the module a page belongs to', () => {
  const status = { scoped: [{ module: 'compliance', active: true }, { module: 'sheq', active: false, upcoming: true }] };
  expect(moduleMaintenanceFor(status, 'compliance')).toMatchObject({ module: 'compliance' });
  expect(moduleMaintenanceFor(status, 'sheq')).toBeNull();
  expect(moduleMaintenanceFor(status, 'fleet')).toBeNull();
});
