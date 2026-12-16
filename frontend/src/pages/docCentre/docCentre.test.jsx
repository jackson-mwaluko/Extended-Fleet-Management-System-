import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const state = vi.hoisted(() => ({ nav: vi.fn(), get: vi.fn(), post: vi.fn(), patch: vi.fn(), toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('../../api/client.js', () => ({ api: { get: state.get, post: state.post, patch: state.patch, put: vi.fn(), delete: vi.fn() } }));
vi.mock('react-router-dom', async (orig) => ({ ...(await orig()), useNavigate: () => state.nav }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: state.toast }) }));
// pdf.js does not run in jsdom: draw one plain page with the overlay on top.
vi.mock('../../components/docCentre/docUi.jsx', async (orig) => {
  const real = await orig();
  return {
    ...real,
    AuthImage: ({ alt }) => <span>{alt}</span>,
    PdfPages: ({ overlay, onPageClick }) => (
      <div data-testid="page-1" style={{ position: 'relative' }} onClick={() => onPageClick?.(1, { x: 0.5, y: 0.5 })}>{overlay?.(1, { width: 600, height: 848 })}</div>
    ),
  };
});

const { default: DocCentreHome } = await import('./DocCentreHome.jsx');
const { default: DocumentPage } = await import('./DocumentPage.jsx');

const OPTIONS = { categories: ['LETTER', 'CONTRACT'], priorities: ['NORMAL', 'URGENT'], stampTypes: ['OFFICIAL'], canManageStamps: false, hasSignature: true, hasPin: true };
const ROW = { id: 'd1', number: 'DOC-TC-2026-000001', title: 'Supply agreement', category: 'CONTRACT', priority: 'NORMAL', status: 'AWAITING_SIGNATURE', requester: 'Rita Requester', signed: 0, signers: 2, waitingOn: ['Gabe Manager'], myTurn: true, myAction: 'SIGN' };
const base = {
  ...ROW, company: { id: 'co1', name: 'Test Co' }, pageSizes: [{ width: 595, height: 842 }], version: 1, mode: 'SEQUENTIAL', events: [], recordIntact: true,
  steps: [
    { id: 's1', order: 1, signerId: 'u-gm', signer: 'Gabe Manager', action: 'SIGN', status: 'PENDING', designation: 'General Manager' },
    { id: 's2', order: 2, signerId: 'u-hr', signer: 'Hana HR', action: 'STAMP', status: 'WAITING' },
  ],
  placements: [{ id: 'p1', stepId: 's1', kind: 'SIGNATURE', page: 1, x: 0.1, y: 0.8, width: 0.3, height: 0.1 }],
  me: { isRequester: false, canEdit: false, canCancel: false, canRemind: false, step: { id: 's1', action: 'SIGN', designation: 'General Manager' }, hasSignature: true, stamps: [] },
};

const wrap = (ui, path = '/doc-centre', route = '/doc-centre') => render(
  <ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={ui} /></Routes></MemoryRouter></ThemeProvider>,
);

beforeEach(() => {
  Object.values(state).forEach((f) => f.mockReset?.());
  Object.values(state.toast).forEach((f) => f.mockReset());
  state.get.mockImplementation(async (url) => {
    if (url === '/doc-centre/options') return { data: { data: OPTIONS } };
    if (url === '/doc-centre/dashboard') return { data: { data: { counts: { awaiting: 1, stamping: 0, submitted: 3, partial: 0, completed: 5, returned: 0, overdue: 0, drafts: 1 }, canSeeCompany: false, recent: [] } } };
    if (url === '/doc-centre/documents') return { data: { data: { rows: [ROW], total: 1 } } };
    if (url === '/doc-centre/documents/d1') return { data: { data: base } };
    if (url === '/doc-centre/people') return { data: { data: [{ id: 'u-gm', name: 'Gabe Manager', jobTitle: 'General Manager' }] } };
    return { data: { data: [] } };
  });
});

describe('Document Centre home', () => {
  it('shows the counts and what needs me', async () => {
    wrap(<DocCentreHome />);
    expect(screen.getByRole('heading', { name: 'Document Centre' })).toBeInTheDocument();
    expect(await screen.findByText('Supply agreement')).toBeInTheDocument();
    expect(screen.getByText('Your turn: sign')).toBeInTheDocument();
    expect(screen.getByText('Awaiting my signature')).toBeInTheDocument();
    expect(state.get).toHaveBeenCalledWith('/doc-centre/documents', expect.objectContaining({ params: expect.objectContaining({ box: 'awaiting' }) }));
    fireEvent.click(screen.getByText('Supply agreement'));
    expect(state.nav).toHaveBeenCalledWith('/doc-centre/documents/d1');
  });

  it('uploads a new request and opens it', async () => {
    state.post.mockResolvedValue({ data: { data: { id: 'd9' } } });
    wrap(<DocCentreHome />);
    fireEvent.click(screen.getByRole('button', { name: /New signing request/ }));
    const dialog = await screen.findByRole('dialog');
    const input = dialog.querySelector('input[type="file"]');
    fireEvent.change(input, { target: { files: [new File(['%PDF-1.4'], 'Lease.pdf', { type: 'application/pdf' })] } });
    expect(within(dialog).getByLabelText('Title')).toHaveValue('Lease');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload and continue' }));
    await waitFor(() => expect(state.nav).toHaveBeenCalledWith('/doc-centre/documents/d9'));
    expect(state.post.mock.calls[0][0]).toBe('/doc-centre/documents');
    expect(state.post.mock.calls[0][1]).toBeInstanceOf(FormData);
  });
});

describe('a document waiting for me', () => {
  it('signs with my PIN', async () => {
    state.post.mockResolvedValue({ data: { data: { ...base, status: 'PARTIALLY_SIGNED', me: { ...base.me, step: null } } } });
    wrap(<DocumentPage />, '/doc-centre/documents/d1', '/doc-centre/documents/:id');
    expect(await screen.findByText('Your signature is needed.')).toBeInTheDocument();
    expect(screen.getByText('Your signature')).toBeInTheDocument(); // my box on the page
    fireEvent.click(screen.getByRole('button', { name: 'Sign' }));
    const dialog = await screen.findByRole('dialog');
    const go = within(dialog).getByRole('button', { name: 'Sign' });
    expect(go).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Your PIN'), { target: { value: '1357' } });
    fireEvent.click(go);
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/doc-centre/documents/d1/act', expect.objectContaining({ decision: 'COMPLETE', pin: '1357', designation: 'General Manager' }), expect.anything()));
    await waitFor(() => expect(state.toast.success).toHaveBeenCalled());
  });

  it('needs a reason to return it', async () => {
    state.post.mockResolvedValue({ data: { data: { ...base, status: 'RETURNED', me: { ...base.me, step: null } } } });
    wrap(<DocumentPage />, '/doc-centre/documents/d1', '/doc-centre/documents/:id');
    fireEvent.click(await screen.findByRole('button', { name: 'Return' }));
    const dialog = await screen.findByRole('dialog');
    const go = within(dialog).getByRole('button', { name: 'Return' });
    expect(go).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('What needs to change?'), { target: { value: 'Wrong date' } });
    fireEvent.click(go);
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/doc-centre/documents/d1/act', expect.objectContaining({ decision: 'RETURN', comment: 'Wrong date' }), expect.anything()));
  });
});

describe('setting up a draft', () => {
  it('adds a signer, places their box and sends it', async () => {
    const draft = { ...base, status: 'DRAFT', steps: [], placements: [], me: { isRequester: true, canEdit: true, canCancel: true, step: null, stamps: [] } };
    state.get.mockImplementation(async (url) => {
      if (url === '/doc-centre/documents/d1') return { data: { data: draft } };
      if (url === '/doc-centre/options') return { data: { data: OPTIONS } };
      if (url === '/doc-centre/people') return { data: { data: [{ id: 'u-gm', name: 'Gabe Manager', jobTitle: 'General Manager' }] } };
      return { data: { data: [] } };
    });
    state.patch.mockResolvedValue({ data: { data: draft } });
    state.post.mockResolvedValue({ data: { data: { ...draft, status: 'AWAITING_SIGNATURE', me: { ...draft.me, canEdit: false } } } });
    wrap(<DocumentPage />, '/doc-centre/documents/d1', '/doc-centre/documents/:id');

    const send = await screen.findByRole('button', { name: /Send for signing/ });
    expect(send).toBeDisabled();
    const picker = screen.getByLabelText('Add a person');
    fireEvent.mouseDown(picker);
    fireEvent.click(await screen.findByText('Gabe Manager', { selector: 'p, span, div, li *' }));
    expect(await screen.findByText(/Still to place: Gabe Manager/)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('page-1'));
    expect(screen.getByText('Gabe Manager · signature')).toBeInTheDocument();
    expect(send).toBeEnabled();
    fireEvent.click(send);
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/doc-centre/documents/d1/submit', {}, expect.anything()));
    const body = state.patch.mock.calls[0][1];
    expect(body.steps).toEqual([{ signerId: 'u-gm', action: 'SIGN', designation: 'General Manager' }]);
    expect(body.placements).toHaveLength(1);
    expect(body.placements[0]).toMatchObject({ step: 0, kind: 'SIGNATURE', page: 1 });
    expect(body.placements[0].x + body.placements[0].width / 2).toBeCloseTo(0.5);
  });
});
