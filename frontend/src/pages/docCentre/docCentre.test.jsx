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
const { default: MySignature } = await import('./MySignature.jsx');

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
    if (url === '/doc-centre/people') return { data: { data: [{ id: 'u-gm', name: 'Gabe Manager', jobTitle: 'General Manager' }, { id: 'u-hr', name: 'Hana HR', jobTitle: 'HR Manager' }] } };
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

    // Who signs, and who is kept informed.
    fireEvent.mouseDown(within(dialog).getByLabelText('Add someone to sign'));
    fireEvent.click(await screen.findByRole('option', { name: /Gabe Manager/ }));
    expect(within(dialog).getByText('Gabe Manager')).toBeInTheDocument();
    fireEvent.mouseDown(within(dialog).getByLabelText('Add someone to keep informed'));
    // Someone already on the request is not offered again.
    await screen.findByRole('option', { name: /Hana HR/ });
    expect(screen.queryByRole('option', { name: /Gabe Manager/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: /Hana HR/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Someone outside' }));
    fireEvent.change(within(dialog).getByLabelText('Their name'), { target: { value: 'Omar Owner' } });
    fireEvent.change(within(dialog).getByLabelText('Their email'), { target: { value: 'Omar@Example.com' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload and continue' }));
    await waitFor(() => expect(state.nav).toHaveBeenCalledWith('/doc-centre/documents/d9'));
    expect(state.post.mock.calls[0][0]).toBe('/doc-centre/documents');
    const sent = state.post.mock.calls[0][1];
    expect(sent).toBeInstanceOf(FormData);
    expect(JSON.parse(sent.get('steps'))).toEqual([{ signerId: 'u-gm', action: 'SIGN' }, { external: { name: 'Omar Owner', email: 'omar@example.com' }, action: 'SIGN' }]);
    expect(JSON.parse(sent.get('watchers'))).toEqual(['u-hr']);
    expect(sent.get('mode')).toBe('SEQUENTIAL');
  });

  it('shows the empty signing list and expands recent activity without leaving the dashboard', async () => {
    const recent = Array.from({ length: 5 }, (_, i) => ({
      id: `event-${i}`, at: '2026-12-15T08:00:00Z', by: 'Rita Requester', action: 'UPLOADED',
      document: { id: `d${i}`, title: `Recent document ${i + 1}` },
    }));
    const get = state.get.getMockImplementation();
    state.get.mockImplementation((url, ...args) => {
      if (url === '/doc-centre/dashboard') return Promise.resolve({ data: { data: { recent, counts: { awaiting: 0 } } } });
      if (url === '/doc-centre/documents') return Promise.resolve({ data: { data: { rows: [], total: 0 } } });
      return get(url, ...args);
    });
    wrap(<DocCentreHome />);
    expect(await screen.findByRole('heading', { name: 'No documents here' })).toBeInTheDocument();
    expect(screen.queryByText(/Recent document 5/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View all' }));
    fireEvent.click(screen.getByText(/Recent document 5/));
    expect(state.nav).toHaveBeenCalledWith('/doc-centre/documents/d4');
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

describe('My signature', () => {
  it('keeps the drawing when switching tabs and clears it after saving', async () => {
    const get = state.get.getMockImplementation();
    state.get.mockImplementation((url, ...args) => {
      if (url === '/doc-centre/signature') return Promise.resolve({ data: { data: { hasPin: false } } });
      if (url === '/doc-centre/delegations') return Promise.resolve({ data: { data: { given: [], received: [] } } });
      return get(url, ...args);
    });
    state.post.mockResolvedValue({ data: { data: {} } });
    const drawing = { beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn() };
    const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(drawing);
    const png = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,example');
    try {
      wrap(<MySignature />, '/doc-centre/signature', '/doc-centre/signature');
      const pad = await screen.findByLabelText('Signature drawing area');
      vi.spyOn(pad, 'getBoundingClientRect').mockReturnValue({ left: 6, top: 12, width: 600, height: 232 });
      const pointer = (type, x, y) => {
        const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        fireEvent(pad, event);
      };
      pointer('pointerdown', 20, 30);
      pointer('pointermove', 110, 140);
      pointer('pointerup', 110, 140);
      expect(drawing.stroke).toHaveBeenCalledOnce();
      fireEvent.click(screen.getByRole('tab', { name: 'Upload a photo or scan' }));
      expect(pad).not.toBeVisible();
      fireEvent.click(screen.getByRole('tab', { name: 'Draw' }));
      expect(pad).toBeVisible();
      expect(screen.getByRole('button', { name: 'Save signature' })).toBeDisabled();
      fireEvent.change(screen.getByLabelText('Your app password'), { target: { value: 'fixture-password' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save signature' }));
      await waitFor(() => expect(state.post).toHaveBeenCalledWith('/doc-centre/signature', { dataUrl: 'data:image/png;base64,example', password: 'fixture-password' }, expect.anything()));
      await waitFor(() => expect(screen.getByLabelText('Signature drawing area')).not.toBe(pad));
      expect(screen.getByRole('button', { name: 'Save signature' })).toBeDisabled();
    } finally {
      context.mockRestore();
      png.mockRestore();
    }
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
