import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const state = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const task = (id, title, status = 'PENDING') => ({ id, key: id.toUpperCase(), title, status });
const person = (id, firstName, lastName, title, dept) => ({ id, firstName, lastName, employeeNo: `EMP-${id}`, position: { title }, department: { name: dept } });
const licence = { title: 'Driving licence', hint: 'Both sides', number: true, numberRequired: true, expiry: true, expiryRequired: true, required: true, fleet: true };
const contract = { title: 'Employment contract', hint: 'Signed', number: false, expiry: false, required: false };
const driverWf = {
  id: 'w3', status: 'IN_PROGRESS', overdue: false, startDate: '2026-12-10', employee: { ...person('e3', 'Dan', 'Wheels', 'Driver', 'Fleet Operations'), staffType: 'DRIVER' },
  tasks: [
    { ...task('t6', 'Contract upload', 'COMPLETED'), requirement: contract, canSkip: true, document: { id: 'd1', title: 'Employment contract', fileName: 'contract.pdf', fileUrl: '/hr/employees/e3/documents/d1/file' } },
    { ...task('t7', 'Driving licence upload'), requirement: licence, canSkip: false, document: null },
  ],
};
const rows = [
  { id: 'w1', status: 'IN_PROGRESS', overdue: true, startDate: '2026-11-02', targetCompletionDate: '2026-11-16', employee: person('e1', 'Ada', 'Tester', 'Accountant', 'Finance'),
    tasks: [task('t1', 'Payroll setup', 'COMPLETED'), task('t2', 'Laptop request'), task('t3', 'ID card request')] },
  { id: 'w2', status: 'COMPLETED', overdue: false, startDate: '2026-10-01', employee: person('e2', 'Ben', 'Sample', 'Mechanic', 'Workshop'),
    tasks: [task('t4', 'Payroll setup', 'COMPLETED'), task('t5', 'Safety induction', 'SKIPPED')] },
  driverWf,
];

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => {
      if (url === '/hr/onboarding') return { data: { data: rows } };
      if (url === '/hr/onboarding/w1') return { data: { data: rows[0] } };
      if (url === '/hr/onboarding/w3') return { data: { data: driverWf } };
      if (url === '/hr/onboarding/template') {
        return { data: { data: [
          { key: 'PAYROLL_SETUP', title: 'Payroll setup' }, { key: 'ID_CARD', title: 'ID card request' },
          { key: 'DRIVING_LICENCE', title: 'Driving licence upload', driverOnly: true, document: licence },
        ] } };
      }
      if (url === '/hr/employees') {
        return { data: { data: [
          { id: 'e9', firstName: 'Cleo', lastName: 'Newhire', employeeNo: 'EMP-9', staffType: 'STAFF' },
          { id: 'e8', firstName: 'Dan', lastName: 'Wheels', employeeNo: 'EMP-8', staffType: 'DRIVER' },
        ] } };
      }
      return { data: { data: [] } };
    }),
    post: vi.fn(async () => ({ data: { data: {} } })),
    patch: vi.fn(async () => ({ data: { data: { ...rows[0], tasks: rows[0].tasks.map((t) => (t.id === 't2' ? { ...t, status: 'COMPLETED' } : t)) } } })),
  },
}));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: state.toast }) }));

import { api } from '../../api/client.js';
import Onboarding from './Onboarding.jsx';
import { inPeriod, progressOf } from './WorkflowBoard.jsx';

const renderPage = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><Onboarding /></MemoryRouter></ThemeProvider>);

beforeEach(() => { vi.clearAllMocks(); });

describe('helpers', () => {
  it('counts skipped steps as done', () => {
    expect(progressOf(rows[1])).toEqual({ done: 2, total: 2, pct: 100 });
    expect(progressOf(rows[0])).toEqual({ done: 1, total: 3, pct: 33 });
  });
  it('knows the periods', () => {
    const now = new Date('2026-12-10T10:00:00');
    expect(inPeriod('2026-12-02', 'month', now)).toBe(true);
    expect(inPeriod('2026-11-30', 'month', now)).toBe(false);
    expect(inPeriod('2026-11-30', '30', now)).toBe(true);
    expect(inPeriod(null, 'year', now)).toBe(false);
    expect(inPeriod(null, 'all', now)).toBe(true);
  });
});

describe('Onboarding board', () => {
  it('shows figures, tabs, progress and filters', async () => {
    renderPage();
    expect(await screen.findByText('Ada Tester')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Onboarding' })).toBeInTheDocument();
    expect(screen.getByText('1/3')).toBeInTheDocument();
    expect(screen.getByText('Showing 1 – 3 of 3 records')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Overdue\s*1/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Overdue/ }));
    expect(screen.queryByText('Ben Sample')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /All Onboardings/ }));

    // Search reaches into the checklist.
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'safety' } });
    expect(screen.queryByText('Ada Tester')).not.toBeInTheDocument();
    expect(screen.getByText('Ben Sample')).toBeInTheDocument();
  });

  it('ticks a step off in the details panel', async () => {
    renderPage();
    fireEvent.click(await screen.findByLabelText('View Ada Tester'));
    const panel = await screen.findByRole('presentation');
    fireEvent.click(within(panel).getByRole('checkbox', { name: 'Laptop request' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/hr/onboarding/w1/tasks/t2', { status: 'COMPLETED' }, { _silent: true }));
  });

  it('starts an onboarding in three steps with the picked checklist', async () => {
    renderPage();
    await screen.findByText('Ada Tester');
    fireEvent.click(screen.getByRole('button', { name: 'Start Onboarding' }));
    const panel = await screen.findByRole('presentation');
    const next = within(panel).getByRole('button', { name: 'Next' });
    expect(next).toBeDisabled();

    const picker = within(panel).getByLabelText('Employee *');
    fireEvent.change(picker, { target: { value: 'Cleo' } });
    fireEvent.click(await screen.findByText('Cleo Newhire · EMP-9'));
    fireEvent.change(within(panel).getByLabelText('Notes (Optional)'), { target: { value: 'Joins the finance team' } });
    expect(within(panel).getByText('22/500')).toBeInTheDocument();
    fireEvent.click(next);

    // Checklist: drop one default, add a custom step.
    fireEvent.click(await within(panel).findByRole('checkbox', { name: 'ID card request' }));
    fireEvent.change(within(panel).getByLabelText('Add a step'), { target: { value: 'Site safety induction' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Add' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Next' }));

    expect(within(panel).getByText('2 steps')).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: 'Start Onboarding' }));
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    const [url, body] = api.post.mock.calls[0];
    expect(url).toBe('/hr/onboarding');
    expect(body).toMatchObject({
      employeeId: 'e9', notes: 'Joins the finance team',
      tasks: [{ key: 'PAYROLL_SETUP', title: 'Payroll setup' }, { title: 'Site safety induction' }],
    });
    expect(body.startDate).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // The picker only offers people who have not been onboarded already.
    const searches = api.get.mock.calls.filter(([u]) => u === '/hr/employees');
    expect(searches.length).toBeGreaterThan(0);
    expect(searches.every(([, cfg]) => cfg.params.withoutOnboarding === '1')).toBe(true);
  });

  it('locks the licence step on for a driver', async () => {
    renderPage();
    await screen.findByText('Ada Tester');
    fireEvent.click(screen.getByRole('button', { name: 'Start Onboarding' }));
    const panel = await screen.findByRole('presentation');
    fireEvent.change(within(panel).getByLabelText('Employee *'), { target: { value: 'Dan' } });
    fireEvent.click(await screen.findByText('Dan Wheels · EMP-8'));
    fireEvent.click(within(panel).getByRole('button', { name: 'Next' }));
    const box = await within(panel).findByRole('checkbox', { name: 'Driving licence upload' });
    expect(box).toBeChecked();
    expect(box).toBeDisabled();
    expect(within(panel).getByText(/Required for drivers/)).toBeInTheDocument();
  });

  it('offers the licence step to other staff as an optional, unticked step', async () => {
    renderPage();
    await screen.findByText('Ada Tester');
    fireEvent.click(screen.getByRole('button', { name: 'Start Onboarding' }));
    const panel = await screen.findByRole('presentation');
    fireEvent.change(within(panel).getByLabelText('Employee *'), { target: { value: 'Cleo' } });
    fireEvent.click(await screen.findByText('Cleo Newhire · EMP-9'));
    fireEvent.click(within(panel).getByRole('button', { name: 'Next' }));
    const box = await within(panel).findByRole('checkbox', { name: 'Driving licence upload' });
    expect(box).not.toBeChecked();
    expect(box).toBeEnabled();
    expect(within(panel).getByText(/Optional/)).toBeInTheDocument();
    fireEvent.click(box);
    expect(box).toBeChecked();
  });

  it('uploads a driver licence with its number and expiry', async () => {
    renderPage();
    fireEvent.click(await screen.findByLabelText('View Dan Wheels'));
    const panel = await screen.findByRole('presentation');
    expect(within(panel).getByRole('checkbox', { name: 'Driving licence upload' })).toBeDisabled();
    expect(within(panel).queryByLabelText('Skip Driving licence upload')).not.toBeInTheDocument();
    expect(within(panel).getByText(/contract\.pdf/)).toBeInTheDocument();

    fireEvent.click(within(panel).getByLabelText('Upload Driving licence'));
    const dialog = await screen.findByRole('dialog', { name: 'Upload driving licence' });
    const upload = within(dialog).getByRole('button', { name: 'Upload' });
    expect(upload).toBeDisabled();
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0, 1, 2])], 'licence.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByTestId('step-file'), { target: { files: [file] } });
    fireEvent.change(within(dialog).getByLabelText('Driving licence number *'), { target: { value: 'DL-777' } });
    fireEvent.change(within(dialog).getByLabelText('Expiry date *'), { target: { value: '2031-05-01' } });
    expect(within(dialog).getByText(/fleet profile/)).toBeInTheDocument();
    fireEvent.click(upload);

    await waitFor(() => expect(api.post).toHaveBeenCalled());
    const [url, form] = api.post.mock.calls[0];
    expect(url).toBe('/hr/onboarding/w3/tasks/t7/document');
    expect(form.get('file').name).toBe('licence.jpg');
    expect(form.get('number')).toBe('DL-777');
    expect(form.get('expiryDate')).toMatch(/^2031-05-01T/);
  });
});
