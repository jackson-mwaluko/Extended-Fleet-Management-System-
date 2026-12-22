import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const state = vi.hoisted(() => ({ nav: vi.fn(), get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));
vi.mock('../../api/client.js', () => ({ api: { get: state.get, post: state.post, patch: state.patch, put: state.put, delete: vi.fn() } }));
vi.mock('react-router-dom', async (orig) => ({ ...(await orig()), useNavigate: () => state.nav }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: state.toast }) }));

const { default: Resources } = await import('./Resources.jsx');
const { default: Reservations } = await import('./Reservations.jsx');
const { default: Knowledge } = await import('./Knowledge.jsx');
const { default: Visitors } = await import('./Visitors.jsx');
const { default: OutOfOffice } = await import('./OutOfOffice.jsx');
const { default: ActionCentre } = await import('./ActionCentre.jsx');
const { default: MyCalendar } = await import('./MyCalendar.jsx');
const { ReviewCard, CommentsCard, VersionsDialog, DecideDialog } = await import('../../components/docCentre/composeReview.jsx');

const ok = (data) => ({ data: { data } });
const wrap = (ui, path, route = path.split('?')[0]) => render(
  <ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={ui} /></Routes></MemoryRouter></ThemeProvider>,
);

const ROOM = { id: 'r1', name: 'Boardroom A', kind: 'MEETING_ROOM', location: 'HQ floor 2', capacity: 12, facilities: ['Screen'], needsApproval: false, openDays: [1, 2, 3, 4, 5], openFrom: '07:00', openTo: '19:00', maxHours: 8, blackouts: [] };
const VAN = { id: 'r2', name: 'Pool van T123', kind: 'VEHICLE', capacity: 7, needsApproval: true, admin: { id: 'gm', name: 'Grace Manager' }, vehicle: { status: 'AVAILABLE' }, openDays: [1, 2, 3, 4, 5], maxHours: 72, blackouts: [] };
const BOOKING = { id: 'b1', number: 'MWB/RES/2027/0001', title: 'Board meeting', status: 'CONFIRMED', startsAt: '2027-01-05T07:00:00Z', endsAt: '2027-01-05T09:00:00Z', resource: { id: 'r1', name: 'Boardroom A', kind: 'MEETING_ROOM' }, by: { id: 'me', name: 'Asha Staff' } };
const KB = { id: 'k1', number: 'MWB/POL/2027/0001', title: 'Leave policy', category: 'POLICY', summary: 'How leave works', publishedVersion: 2, effectiveDate: '2027-01-01', ack: { pending: true } };

beforeEach(() => {
  [state.nav, state.get, state.post, state.patch, state.put, ...Object.values(state.toast)].forEach((f) => f.mockReset());
  state.get.mockImplementation(async (url) => {
    if (url === '/doc-centre/resources') return ok([ROOM, VAN]);
    if (url === '/doc-centre/resources/r1/availability') return ok({ taken: [{ start: '2027-01-05T12:00:00Z', end: '2027-01-05T13:00:00Z', title: 'Interviews', by: 'HR', status: 'CONFIRMED' }] });
    if (url === '/doc-centre/reservations') return ok({ rows: [BOOKING] });
    if (url === '/doc-centre/knowledge') return ok({ rows: [KB], counts: { POLICY: 1 }, pendingAck: 1, tags: [] });
    if (url === '/doc-centre/knowledge/options') return ok({ canAuthor: false, approvers: [] });
    if (url === '/doc-centre/knowledge/k1') return ok({ ...KB, status: 'PUBLISHED', ack: { at: null }, current: { version: 2, body: 'Staff get 28 days.', files: [] }, history: [{ id: 'v2', version: 2, status: 'PUBLISHED' }], related: [], can: { acknowledge: true } });
    if (url === '/doc-centre/visitors') return ok({ rows: [{ id: 'v1', number: 'MWB/VIS/2027/0001', name: 'John Supplier', organization: 'Acme', status: 'EXPECTED', expectedAt: '2027-01-05T08:00:00Z', host: { id: 'me', name: 'Asha Staff' } }], reception: false });
    if (url === '/doc-centre/delegations') return ok({ given: [{ id: 'd1', delegate: 'Tom Deputy', startsAt: '2027-01-04', endsAt: '2027-01-10', state: 'UPCOMING', scopes: ['SIGNING', 'TASKS'], excludeConfidential: true }], received: [] });
    if (url === '/doc-centre/delegations/options') return ok({ scopes: [{ key: 'SIGNING', label: 'Signing' }, { key: 'TASKS', label: 'Tasks' }], maxDays: 60, leave: [] });
    if (url === '/doc-centre/action-centre') return ok({ items: [{ key: 'review:c1', category: 'REVIEW', kind: 'ACTION', title: 'Supplier letter', reference: 'MWB/LTR/2027/0003', what: 'Review before signing', priority: 'HIGH', link: '/doc-centre/compose/c1', forUser: 'Grace Manager', forUserId: 'gm' }], counts: { total: 1, overdue: 0, urgent: 0, REVIEW: 1 } });
    if (url === '/doc-centre/calendar') return ok({ events: [
      { kind: 'RESERVATION', id: 'b1', title: 'Boardroom A: Board meeting', start: new Date().toISOString(), end: new Date().toISOString(), status: 'CONFIRMED' },
      { kind: 'MEETING', id: 'm1', title: 'Weekly operations', start: new Date().toISOString(), end: new Date().toISOString(), status: 'SCHEDULED' },
    ] });
    if (url === '/doc-centre/composed/c1/comments') return ok([{ id: 'cm1', author: 'Grace Manager', body: 'Please add the delivery date.', blockIndex: 0, createdAt: '2027-01-05T08:00:00Z', resolvedAt: null, mine: false }]);
    if (url === '/doc-centre/composed/c1/versions') return ok([{ id: 's1', number: 3, reason: 'REVIEW', savedBy: 'Asha Staff', title: 'Supplier letter', createdAt: '2027-01-05T08:00:00Z' }]);
    return ok([]);
  });
  state.post.mockResolvedValue(ok({}));
});

describe('Resource booking', () => {
  it('lists rooms and vehicles, filters by kind and shows what is already taken when booking', async () => {
    wrap(<Resources />, '/doc-centre/resources?kind=MEETING_ROOM');
    fireEvent.click(await screen.findByText('Boardroom A'));
    expect(screen.queryByText('Pool van T123')).not.toBeInTheDocument();
    expect(await screen.findByText(/Interviews \(HR\)/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Book' })).toBeDisabled();
  });

  it('books a free slot and opens the booking', async () => {
    state.post.mockResolvedValueOnce(ok({ status: 'CONFIRMED', reservations: [{ id: 'b9' }] }));
    wrap(<Resources />, '/doc-centre/resources');
    fireEvent.click(await screen.findByText('Boardroom A'));
    await screen.findByText(/Interviews/);
    fireEvent.change(screen.getByLabelText(/What it is for/), { target: { value: 'Team meeting' } });
    fireEvent.click(screen.getByRole('button', { name: 'Book' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/doc-centre/reservations', expect.objectContaining({ resourceId: 'r1', title: 'Team meeting', repeat: 'NONE' }), expect.anything()));
    expect(state.nav).toHaveBeenCalledWith('/doc-centre/reservations?open=b9');
  });

  it('shows my reservations', async () => {
    wrap(<Reservations />, '/doc-centre/reservations');
    expect(await screen.findByText('Boardroom A')).toBeInTheDocument();
    expect(state.get).toHaveBeenCalledWith('/doc-centre/reservations', expect.objectContaining({ params: { box: 'upcoming' } }));
  });
});

describe('Knowledge centre', () => {
  it('lists policies to acknowledge and records the acknowledgement', async () => {
    wrap(<Knowledge />, '/doc-centre/knowledge?category=POLICY');
    fireEvent.click(await screen.findByText('Leave policy'));
    expect(await screen.findByText('Staff get 28 days.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /I have read and understood it/ }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/doc-centre/knowledge/k1/acknowledge', {}, expect.anything()));
    expect(state.get).toHaveBeenCalledWith('/doc-centre/knowledge', expect.objectContaining({ params: expect.objectContaining({ category: 'POLICY' }) }));
  });
});

describe('Visitors', () => {
  it('shows my visitors to staff who are not at reception (no desk tab)', async () => {
    wrap(<Visitors />, '/doc-centre/visitors');
    expect(await screen.findByText('John Supplier')).toBeInTheDocument();
    expect(screen.queryByText('Reception desk')).not.toBeInTheDocument();
  });
});

describe('Out of office', () => {
  it('lists what each delegate may do', async () => {
    wrap(<OutOfOffice />, '/doc-centre/out-of-office');
    expect(await screen.findByText('Tom Deputy')).toBeInTheDocument();
    expect(await screen.findByText(/Signing · Tasks/)).toBeInTheDocument();
  });
});

describe('Action Centre and calendar', () => {
  it('says when an item is waiting for someone I act for', async () => {
    wrap(<ActionCentre />, '/doc-centre/action-centre');
    expect(await screen.findByText('Supplier letter')).toBeInTheDocument();
    expect(screen.getByText(/For Grace Manager/)).toBeInTheDocument();
  });

  it('shows bookings and meetings and opens a booking', async () => {
    wrap(<MyCalendar />, '/doc-centre/calendar');
    const b = await screen.findByText(/Board meeting/);
    expect(screen.getByText(/Weekly operations/)).toBeInTheDocument();
    fireEvent.click(b);
    expect(state.nav).toHaveBeenCalledWith('/doc-centre/reservations?open=b1');
  });
});

describe('Document review', () => {
  const doc = { reviewRound: 1, reviews: [{ id: 'rv1', round: 1, reviewer: 'Grace Manager', status: 'APPROVED', decidedAt: '2027-01-05T09:00:00Z', actedBy: 'Tom Deputy', note: 'Fine' }, { id: 'rv2', round: 1, reviewer: 'Ivy Finance', status: 'PENDING' }] };
  const theme = (ui) => render(<ThemeProvider theme={buildTheme('light')}>{ui}</ThemeProvider>);

  it('shows who reviews it and who acted for whom', () => {
    theme(<ReviewCard doc={doc} />);
    expect(screen.getByText('Grace Manager')).toBeInTheDocument();
    expect(screen.getByText(/by Tom Deputy for them/)).toBeInTheDocument();
    expect(screen.getByText('Reviewing')).toBeInTheDocument();
  });

  it('lists comments on a part and adds one', async () => {
    theme(<CommentsCard id="c1" blocks={[{ type: 'heading', text: 'Delivery' }]} canComment isOwner tick={0} />);
    expect(await screen.findByText('Please add the delivery date.')).toBeInTheDocument();
    expect(screen.getByText(/on 1\. Heading: Delivery/)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Write a comment'), { target: { value: 'Done' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/doc-centre/composed/c1/comments', { body: 'Done', blockIndex: undefined }, expect.anything()));
    fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/doc-centre/composed/c1/comments/cm1/resolve', {}, expect.anything()));
  });

  it('puts back an earlier version', async () => {
    const restored = vi.fn();
    theme(<VersionsDialog id="c1" canRestore onClose={() => {}} onRestored={restored} />);
    expect(await screen.findByText(/Version 3/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Put back' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/doc-centre/composed/c1/versions/3/restore', {}, expect.anything()));
    expect(restored).toHaveBeenCalled();
  });

  it('needs a note to ask for changes', () => {
    const send = vi.fn();
    theme(<DecideDialog approve={false} onClose={() => {}} onSend={send} />);
    expect(screen.getByRole('button', { name: 'Send back' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/What needs to change/), { target: { value: 'Fix the date' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send back' }));
    expect(send).toHaveBeenCalledWith('Fix the date');
  });
});
