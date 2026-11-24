import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { buildTheme } from '../../theme/theme.js';

vi.mock('../../api/client.js', () => ({
  api: { get: vi.fn() }, baseURL: '', getAccessToken: () => 'x', getActingCompany: () => 'c1', requestRefresh: vi.fn(), setAccessToken: vi.fn(),
}));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }) }));
const { default: FleetOpsImport } = await import('./FleetOpsImport.jsx');

const row = {
  row: 2, truck: 'T123ABC', trailer: 'T611EOH', driver: 'IDDI RASHID MAHONDI', status: 'ready', include: true, message: 'Will update',
  suggestions: [
    { field: 'trailerRegistration', label: 'Trailer', typed: 'T611EOH', options: ['T611EQH'], current: 'T500OLD', typedNote: 'Not on your fleet', optionNotes: { T611EQH: 'Not hooked to any truck' } },
    { field: 'driverName', label: 'Driver', typed: 'IDDI RASHID MAHONDI', options: ['IDDI RASHID MAHONDE'], current: 'Paul Mruma', typedNote: 'No driver with this exact name', optionNotes: { 'IDDI RASHID MAHONDE': 'Drives T777XYZ · licence 4007' } },
  ],
};
const reply = (data) => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ success: true, data }) });
const sent = [];
afterEach(() => { sent.length = 0; vi.unstubAllGlobals(); });

it('asks about each near-miss one by one, then checks the preview again with the answers', async () => {
  const fetchMock = vi.fn(async (_url, init) => {
    sent.push(Object.fromEntries(init.body.entries()));
    return sent.length === 1
      ? reply({ preview: [row], summary: { total: 1, ready: 1, excluded: 0, release: { count: 2, trucks: [{ id: 'v8', registration: 'T888OLD', tc: 'Grace Kimaro' }, { id: 'v9', registration: 'T999OLD', tc: 'Grace Kimaro' }] } } })
      : reply({ preview: [{ ...row, trailer: 'T611EQH', suggestions: [] }], summary: { total: 1, ready: 1, excluded: 0 } });
  });
  vi.stubGlobal('fetch', fetchMock);
  const { container } = render(<ThemeProvider theme={buildTheme('light')}><FleetOpsImport title="TC assignments" templateUrl="" /></ThemeProvider>);
  fireEvent.click(screen.getByText('TC assignments'));
  fireEvent.change(container.ownerDocument.querySelector('input[type="file"]'), { target: { files: [new File(['x'], 'tc.xlsx')] } });

  expect(await screen.findByText('Check 1 of 2')).toBeInTheDocument();
  // What the truck has today, and where the suggested trailer is now.
  expect(screen.getByText('Trailer on T123ABC now')).toBeInTheDocument();
  expect(screen.getByText('T500OLD')).toBeInTheDocument();
  expect(screen.getByText('Not hooked to any truck')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^Use T611EQH/ }));
  expect(await screen.findByText('Check 2 of 2')).toBeInTheDocument();
  expect(screen.getByText('Driver on T123ABC now')).toBeInTheDocument();
  expect(screen.getByText('Drives T777XYZ · licence 4007')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Keep the name as typed/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Check preview again' }));

  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  expect(JSON.parse(sent[1].corrections)).toEqual({ 2: { trailerRegistration: 'T611EQH' } });
});

it('can keep the existing driver but change the name to the sheet\'s spelling', async () => {
  const fetchMock = vi.fn(async (_url, init) => {
    sent.push(Object.fromEntries(init.body.entries()));
    return reply({ preview: [sent.length === 1 ? { ...row, suggestions: [row.suggestions[1]] } : { ...row, suggestions: [] }], summary: { total: 1, ready: 1, excluded: 0 } });
  });
  vi.stubGlobal('fetch', fetchMock);
  const { container } = render(<ThemeProvider theme={buildTheme('light')}><FleetOpsImport title="TC assignments" templateUrl="" /></ThemeProvider>);
  fireEvent.click(screen.getByText('TC assignments'));
  fireEvent.change(container.ownerDocument.querySelector('input[type="file"]'), { target: { files: [new File(['x'], 'tc.xlsx')] } });
  fireEvent.click(await screen.findByRole('button', { name: /Same person — change the name to IDDI RASHID MAHONDI/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Check preview again' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  expect(JSON.parse(sent[1].corrections)).toEqual({ 2: { driverName: 'IDDI RASHID MAHONDE', driverRename: 'IDDI RASHID MAHONDI' } });
});

it('lists the trucks leaving the TC, ticked to be taken off by default', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => reply({ preview: [{ ...row, suggestions: [] }], summary: { total: 1, ready: 1, excluded: 0, release: { count: 1, trucks: [{ id: 'v8', registration: 'T888OLD', tc: 'Grace Kimaro' }] } } })));
  const { container } = render(<ThemeProvider theme={buildTheme('light')}><FleetOpsImport title="TC assignments" templateUrl="" /></ThemeProvider>);
  fireEvent.click(screen.getByText('TC assignments'));
  fireEvent.change(container.ownerDocument.querySelector('input[type="file"]'), { target: { files: [new File(['x'], 'tc.xlsx')] } });
  expect(await screen.findByText(/1 truck\(s\) the TC has today are not on this sheet/)).toBeInTheDocument();
  expect(screen.getByText(/T888OLD \(Grace Kimaro\)/)).toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: 'Take trucks not on this sheet off the TC' })).toBeChecked();
});
