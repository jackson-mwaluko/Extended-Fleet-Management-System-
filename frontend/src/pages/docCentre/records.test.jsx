import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const state = vi.hoisted(() => ({ nav: vi.fn(), get: vi.fn(), post: vi.fn(), patch: vi.fn(), toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('../../api/client.js', () => ({ api: { get: state.get, post: state.post, patch: state.patch, put: vi.fn(), delete: vi.fn() } }));
vi.mock('react-router-dom', async (orig) => ({ ...(await orig()), useNavigate: () => state.nav }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: state.toast }) }));
vi.mock('../../components/docCentre/docUi.jsx', async (orig) => ({
  ...(await orig()), PdfPages: ({ path }) => <div data-testid="pdf">{path}</div>, AuthImage: ({ alt }) => <span>{alt}</span>,
}));

const { default: Correspondence } = await import('./Correspondence.jsx');
const { default: CorrespondenceDetail } = await import('./CorrespondenceDetail.jsx');
const { default: Archive } = await import('./Archive.jsx');

const ROW = { id: 'c1', number: 'TC/IN/2026/0001', direction: 'INCOMING', subject: 'Audit queries', partyName: 'NAO', status: 'IN_PROGRESS', registeredAt: '2026-12-10', owner: 'Gabe Manager', files: 1, waitingFor: ['ACTION'], overdue: false };
const DETAIL = {
  ...ROW, company: { id: 'co1', name: 'Test Co' }, category: 'LETTER', partyReference: 'NAO/7', registeredBy: 'Rehema Clerk', owner: { id: 'u-gm', name: 'Gabe Manager' },
  files: [{ index: 0, name: 'scan.pdf', type: 'application/pdf' }], replies: [], events: [{ id: 'e1', at: '2026-12-10', action: 'REGISTERED', by: 'Rehema Clerk' }], recordIntact: true,
  circulation: [{ id: 'r1', user: 'Fatma Finance', purpose: 'ACTION', sentBy: 'Rehema Clerk', sentAt: '2026-12-10', readAt: '2026-12-11' }],
  me: { canManage: false, canAcknowledge: false, canComplete: true, waitingFor: [{ purpose: 'ACTION', instructions: 'Answer by Friday' }] },
};
const wrap = (ui, path, route) => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={ui} /></Routes></MemoryRouter></ThemeProvider>);

beforeEach(() => {
  Object.values(state).forEach((f) => f.mockReset?.());
  state.get.mockImplementation(async (url, cfg) => {
    if (url === '/doc-centre/correspondence/options') return { data: { data: { isRegistry: false, counts: { routed: 3, owned: 0 } } } };
    if (url === '/doc-centre/correspondence') return { data: { data: { rows: cfg?.params?.box === 'routed' ? [ROW] : [], total: 1 } } };
    if (url === '/doc-centre/correspondence/c1') return { data: { data: DETAIL } };
    if (url === '/doc-centre/options') return { data: { data: { categories: ['LETTER', 'HR'], hasPin: true } } };
    if (url === '/doc-centre/documents') return { data: { data: { rows: [] } } };
    if (url === '/doc-centre/archive') return { data: { data: { canManage: true, total: 1, rows: [{ id: 's1', kind: 'SIGNED', number: 'DOC-TC-2014-000001', title: 'Old lease', category: 'CONTRACT', date: '2014-01-01', keepUntil: '2024-01-01', dueForDisposal: true, legalHold: false }] } } };
    return { data: { data: [] } };
  });
});

describe('the register', () => {
  it('opens on what is waiting for me, with the count', async () => {
    wrap(<Correspondence />, '/doc-centre/correspondence', '/doc-centre/correspondence');
    expect(await screen.findByText('Audit queries')).toBeInTheDocument();
    expect(screen.getByText('For action')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Whole register' })).toBeNull();
  });

  it('registers a letter received with its scan', async () => {
    state.post.mockResolvedValue({ data: { data: { id: 'c9', number: 'TC/IN/2026/0009' } } });
    wrap(<Correspondence />, '/doc-centre/correspondence', '/doc-centre/correspondence');
    fireEvent.click(screen.getByRole('button', { name: 'Register' }));
    const dialog = await screen.findByRole('dialog');
    const go = within(dialog).getByRole('button', { name: 'Register' });
    fireEvent.change(within(dialog).getByLabelText('Subject'), { target: { value: 'Tax assessment' } });
    expect(go).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('From (person or organisation)'), { target: { value: 'TRA' } });
    fireEvent.change(dialog.querySelector('input[type="file"]'), { target: { files: [new File(['%PDF'], 'tra.pdf', { type: 'application/pdf' })] } });
    fireEvent.click(go);
    await waitFor(() => expect(state.nav).toHaveBeenCalledWith('/doc-centre/correspondence/c9'));
    const body = state.post.mock.calls[0][1];
    expect(body.get('direction')).toBe('INCOMING');
    expect(body.get('partyName')).toBe('TRA');
    expect(body.get('files').name).toBe('tra.pdf');
  });
});

describe('an item waiting for me', () => {
  it('shows the instructions and marks my action done with a note', async () => {
    state.post.mockResolvedValue({ data: { data: { ...DETAIL, me: { ...DETAIL.me, canComplete: false, waitingFor: [] } } } });
    wrap(<CorrespondenceDetail />, '/doc-centre/correspondence/c1', '/doc-centre/correspondence/:id');
    expect(await screen.findByText(/Answer by Friday/)).toBeInTheDocument();
    expect(screen.getByTestId('pdf')).toHaveTextContent('/doc-centre/correspondence/c1/files/0');
    expect(screen.queryByRole('button', { name: 'Circulate' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mark done' }));
    const dialog = await screen.findByRole('dialog');
    const save = within(dialog).getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('What was done?'), { target: { value: 'Schedules sent' } });
    fireEvent.click(save);
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/doc-centre/correspondence/c1/complete', { note: 'Schedules sent' }, expect.anything()));
  });
});

describe('the archive', () => {
  it('disposes of a due item only with a reason and the PIN', async () => {
    state.post.mockResolvedValue({ data: { data: { disposed: true } } });
    wrap(<Archive />, '/doc-centre/archive', '/doc-centre/archive');
    expect(await screen.findByText('Old lease')).toBeInTheDocument();
    expect(screen.getByText('Due')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dispose' }));
    const dialog = await screen.findByRole('dialog');
    const go = within(dialog).getByRole('button', { name: 'Dispose' });
    fireEvent.change(within(dialog).getByLabelText('Reason for disposal'), { target: { value: 'Past 10 years' } });
    expect(go).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Your PIN'), { target: { value: '1357' } });
    fireEvent.click(go);
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/doc-centre/archive/SIGNED/s1/dispose', { reason: 'Past 10 years', pin: '1357' }, expect.anything()));
  });
});
