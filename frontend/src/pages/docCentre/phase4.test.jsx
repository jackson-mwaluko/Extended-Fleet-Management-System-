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
  ...(await orig()),
  PdfPages: ({ overlay }) => <div data-testid="page">{overlay?.(1, {})}</div>,
  SignaturePad: ({ onChange }) => <button type="button" onClick={() => onChange('data:image/png;base64,AAAA')}>draw</button>,
  AuthImage: () => null,
}));

const { default: DocCentreHome } = await import('./DocCentreHome.jsx');
const { default: ExternalSign } = await import('../public/ExternalSign.jsx');
const { default: SendForSignature } = await import('../../components/docCentre/SendForSignature.jsx');

const wrap = (ui, path, route) => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={ui} /></Routes></MemoryRouter></ThemeProvider>);
const row = (id, title, extra = {}) => ({ id, number: `DOC-${id}`, title, category: 'CONTRACT', priority: 'NORMAL', status: 'AWAITING_SIGNATURE', requester: 'Rita', signed: 0, signers: 1, waitingOn: [], myTurn: true, myAction: 'SIGN', ...extra });

beforeEach(() => {
  Object.values(state).forEach((f) => f.mockReset?.());
  state.get.mockImplementation(async (url) => {
    if (url === '/doc-centre/options') return { data: { data: { categories: [], priorities: [], hasSignature: true, hasPin: true } } };
    if (url === '/doc-centre/dashboard') return { data: { data: { counts: {}, recent: [] } } };
    if (url === '/doc-centre/documents') return { data: { data: { rows: [row('a', 'Lease'), row('b', 'Supply deal', { myTurnFor: 'Gabe Manager' }), row('c', 'Stamped one', { myAction: 'STAMP' })], total: 3 } } };
    if (url === '/doc-centre/correspondence/options') return { data: { data: { counts: { routed: 0 } } } };
    if (url === '/public/sign/tok123') return { data: { data: { title: 'Supply contract', number: 'DOC-1', company: 'Test Co', from: 'Rita', signer: 'Juma', email: 'j•••@s.co', boxes: [{ page: 1, x: 0.1, y: 0.8, width: 0.3, height: 0.1, kind: 'SIGNATURE' }], codeSent: false } } };
    if (url.startsWith('/doc-centre/for/')) return { data: { data: [] } };
    return { data: { data: [] } };
  });
});

describe('bulk signing', () => {
  it('signs the chosen documents with one PIN; stamping ones are left out', async () => {
    state.post.mockResolvedValue({ data: { data: { signed: 2, results: [{ id: 'a', ok: true, number: 'DOC-a' }, { id: 'b', ok: true, number: 'DOC-b' }] } } });
    wrap(<DocCentreHome />, '/doc-centre', '/doc-centre');
    expect(await screen.findByText('Your turn: sign for Gabe Manager')).toBeInTheDocument();
    expect(screen.queryByLabelText('Choose Stamped one')).toBeNull();
    fireEvent.click(screen.getByLabelText('Choose all I can sign'));
    fireEvent.click(screen.getByRole('button', { name: 'Sign chosen' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Sign 2 documents')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Your PIN'), { target: { value: '1357' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign all' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/doc-centre/bulk-sign', { ids: ['a', 'b'], pin: '1357' }, expect.anything()));
  });
});

describe('signing from outside the company', () => {
  it('draws, asks for the code, and signs', async () => {
    state.post.mockImplementation(async (url) => (url.endsWith('/code') ? { data: { data: { sent: true, email: 'j•••@s.co' } } } : { data: { data: { status: 'SIGNED' } } }));
    wrap(<ExternalSign />, '/sign/tok123', '/sign/:token');
    expect(await screen.findByText('Supply contract')).toBeInTheDocument();
    expect(screen.getByText('You sign here')).toBeInTheDocument();
    const sign = screen.getByRole('button', { name: 'Sign the document' });
    fireEvent.click(screen.getByRole('button', { name: 'draw' }));
    fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
    expect(await screen.findByText('A code was sent to j•••@s.co.')).toBeInTheDocument();
    expect(sign).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Code from the email'), { target: { value: '12a3456' } });
    expect(screen.getByLabelText('Code from the email')).toHaveValue('123456');
    fireEvent.click(sign);
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/public/sign/tok123', { code: '123456', dataUrl: 'data:image/png;base64,AAAA' }, expect.anything()));
    expect(await screen.findByText('Thank you, it is signed')).toBeInTheDocument();
  });

  it('declines with a reason', async () => {
    state.post.mockResolvedValue({ data: { data: { status: 'DECLINED' } } });
    wrap(<ExternalSign />, '/sign/tok123', '/sign/:token');
    fireEvent.click(await screen.findByRole('button', { name: 'I do not want to sign this' }));
    fireEvent.change(screen.getByPlaceholderText(/price on page 2/), { target: { value: 'Wrong price' } });
    fireEvent.change(screen.getByLabelText('Code from the email'), { target: { value: '654321' } });
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/public/sign/tok123', { code: '654321', decline: true, comment: 'Wrong price' }, expect.anything()));
    expect(await screen.findByText('You declined to sign')).toBeInTheDocument();
  });
});

describe('send for signature from a module', () => {
  it('starts the request and opens it; a live one shows instead of the button', async () => {
    state.post.mockResolvedValue({ data: { data: { id: 'sd1', existing: false } } });
    const { unmount } = render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><SendForSignature source="INVOICE" id="inv1" /></MemoryRouter></ThemeProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Send for signature' }));
    await waitFor(() => expect(state.nav).toHaveBeenCalledWith('/doc-centre/documents/sd1'));
    expect(state.post).toHaveBeenCalledWith('/doc-centre/from/INVOICE/inv1', {}, expect.anything());
    unmount();

    state.get.mockImplementation(async () => ({ data: { data: [{ id: 'sd1', number: 'DOC-1', status: 'PARTIALLY_SIGNED' }] } }));
    render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><SendForSignature source="INVOICE" id="inv1" /></MemoryRouter></ThemeProvider>);
    expect(await screen.findByText('Partially signed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send for signature' })).toBeNull();
  });
});
