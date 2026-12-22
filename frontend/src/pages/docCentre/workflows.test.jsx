import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const state = vi.hoisted(() => ({ nav: vi.fn(), get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));
vi.mock('../../api/client.js', () => ({ api: { get: state.get, post: state.post, patch: state.patch, put: state.put, delete: vi.fn() } }));
vi.mock('react-router-dom', async (orig) => ({ ...(await orig()), useNavigate: () => state.nav }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: state.toast }) }));

const { default: ActionCentre } = await import('./ActionCentre.jsx');
const { default: Notices } = await import('./Notices.jsx');
const { default: Meetings } = await import('./Meetings.jsx');
const { default: ServiceRequests } = await import('./ServiceRequests.jsx');
const { default: ServiceDesk } = await import('./ServiceDesk.jsx');
const { default: NoticesManage } = await import('./NoticesManage.jsx');

const ok = (data) => ({ data: { data } });
const wrap = (ui, path, route = path.split('?')[0]) => render(
  <ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={ui} /></Routes></MemoryRouter></ThemeProvider>,
);

const NOTICE = {
  id: 'n1', number: 'MWB/CIR/2027/0001', kind: 'CIRCULAR', title: 'New office hours', body: 'From Monday the office opens at 07:30.', requiresAck: true, status: 'PUBLISHED',
  publishedAt: '2027-01-04T08:00:00Z', author: { id: 'gm', name: 'Grace Manager' }, files: [], mine: { readAt: null, acknowledgedAt: null }, audience: { everyone: true },
};
const MEETING = {
  id: 'm1', number: 'MWB/MTG/2027/0001', title: 'Weekly operations', start: '2027-01-05T07:00:00Z', end: '2027-01-05T08:00:00Z', location: 'Boardroom', onlineLink: null,
  status: 'SCHEDULED', minutesStatus: 'NONE', organizer: { id: 'gm', name: 'Grace Manager' }, chair: null, secretary: null, myResponse: 'PENDING', counts: { accepted: 1, declined: 0, pending: 1 },
};
const CATS = {
  departments: [{ key: 'ICT', label: 'ICT', canManage: false, handler: true }, { key: 'HR', label: 'Human Resources', canManage: false, handler: false }],
  categories: [
    { code: 'ICT_ACCOUNT', id: 'ICT_ACCOUNT', department: 'ICT', name: 'Account or password', description: 'A new account or a reset.', responseHours: 4, resolutionHours: 24, approvalRequired: false, routeTo: null, routeLink: null, active: true },
    { code: 'ICT_FAULT', id: 'ICT_FAULT', department: 'ICT', name: 'Fault or breakdown', description: 'Through Report an Issue.', responseHours: 4, resolutionHours: 48, routeTo: 'ISSUE', routeLink: '/report', active: true },
  ],
  priorities: ['LOW', 'NORMAL', 'HIGH', 'URGENT'],
};
const REQUEST = {
  id: 'sr1', number: 'MWB/SR/2027/0001', subject: 'Reset my email password', department: 'ICT', departmentLabel: 'ICT', category: 'ICT_ACCOUNT', categoryName: 'Account or password',
  priority: 'NORMAL', status: 'SUBMITTED', requester: { id: 'u1', name: 'Asha Staff' }, assignee: null, responseDueAt: '2027-01-04T12:00:00Z', resolutionDueAt: '2027-01-05T08:00:00Z',
  overdue: false, createdAt: '2027-01-04T08:00:00Z',
};

beforeEach(() => {
  [state.nav, state.get, state.post, state.patch, state.put, ...Object.values(state.toast)].forEach((f) => f.mockReset());
  state.get.mockImplementation(async (url) => {
    if (url === '/doc-centre/action-centre') return ok({
      items: [
        { key: 'sign:d1', category: 'SIGNING', kind: 'ACTION', title: 'Supplier contract', reference: 'MWB/DOC/2027/0004', what: 'Sign', priority: 'URGENT', dueAt: '2020-01-01', overdue: true, link: '/doc-centre/documents/d1' },
        { key: 'notice:n1', category: 'NOTICE', kind: 'ACTION', title: 'New office hours', reference: 'MWB/CIR/2027/0001', what: 'Read and acknowledge', priority: 'NORMAL', dueAt: null, overdue: false, link: '/doc-centre/notices?open=n1' },
      ],
      counts: { total: 2, overdue: 1, urgent: 1, SIGNING: 1, NOTICE: 1 },
    });
    if (url === '/doc-centre/notices') return ok({ rows: [NOTICE], total: 1, counts: { unread: 1, pending: 1 } });
    if (url === '/doc-centre/notices/n1') return ok({ ...NOTICE, can: { acknowledge: true } });
    if (url === '/doc-centre/meetings') return ok({ rows: [MEETING], total: 1, counts: { invitations: 1, minutesToReview: 0 } });
    if (url === '/doc-centre/meetings/m1') return ok({ ...MEETING, agenda: [{ title: 'Fuel use' }], guests: [], files: [], participants: [{ userId: 'gm', name: 'Grace Manager', response: 'ACCEPTED' }, { userId: 'me', name: 'Asha Staff', response: 'PENDING' }], minutes: null, can: { respond: true } });
    if (url === '/doc-centre/service-desk/categories') return ok(CATS);
    if (url === '/doc-centre/service-requests') return ok({ rows: [REQUEST], total: 1, counts: { open: 1, overdue: 0, awaitingMe: 0 }, departments: ['ICT'] });
    if (url === '/doc-centre/service-requests/sr1') return ok({ ...REQUEST, description: 'I forgot it.', files: [], comments: [], handlers: [{ id: 'tech', name: 'Tom Tech' }], can: { assign: true, work: true, comment: true, internal: true } });
    if (url === '/doc-centre/service-desk/workload') return ok({ departments: ['ICT'], open: { SUBMITTED: 1 }, overdue: 0, people: [{ assignee: null, open: 1 }], resolved30: 4, onTime30: 3, averageHours: 6.5 });
    return ok([]);
  });
});

describe('Action Centre', () => {
  it('lists what is waiting, overdue first, and opens it', async () => {
    wrap(<ActionCentre />, '/doc-centre/action-centre');
    const row = await screen.findByText('Supplier contract');
    expect(screen.getByText('New office hours')).toBeInTheDocument();
    expect(screen.getByText(/Overdue ·/)).toBeInTheDocument();
    fireEvent.click(row);
    expect(state.nav).toHaveBeenCalledWith('/doc-centre/documents/d1');
  });
});

describe('Notices', () => {
  it('shows a circular and lets me acknowledge it', async () => {
    state.post.mockResolvedValue(ok({ ...NOTICE, mine: { readAt: '2027-01-04T09:00:00Z', acknowledgedAt: '2027-01-04T09:00:00Z' }, can: {} }));
    wrap(<Notices />, '/doc-centre/notices?open=n1', '/doc-centre/notices');
    fireEvent.click(await screen.findByRole('button', { name: 'I have read and understood' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/doc-centre/notices/n1/acknowledge', null, expect.anything()));
  });
});

describe('Meetings', () => {
  it('shows an invitation and sends my reply', async () => {
    state.post.mockResolvedValue(ok({ ...MEETING, myResponse: 'ACCEPTED', agenda: [], guests: [], files: [], participants: [], minutes: null, can: {} }));
    wrap(<Meetings />, '/doc-centre/meetings?open=m1', '/doc-centre/meetings');
    expect(await screen.findByText('Invitations to answer')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Attend' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/doc-centre/meetings/m1/respond', { response: 'ACCEPTED' }, expect.anything()));
  });
});

describe('Memos and circulars', () => {
  it('writes a memo for everyone and saves the draft', async () => {
    state.get.mockImplementation(async (url) => {
      if (url === '/doc-centre/notices/options') return ok({ kinds: [], isPublisher: false, departments: [{ id: 'd1', name: 'Finance' }], approvers: [] });
      if (url === '/doc-centre/notices/manage') return ok({ rows: [], total: 0 });
      return ok([]);
    });
    state.post.mockResolvedValue(ok({ id: 'n9' }));
    wrap(<NoticesManage />, '/doc-centre/notices/manage');
    fireEvent.click(await screen.findByRole('button', { name: 'Write' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Title/), { target: { value: 'Fuel card rules' } });
    fireEvent.change(within(dialog).getByLabelText(/^Text/), { target: { value: 'Keep receipts.' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/doc-centre/notices', expect.any(FormData), expect.anything()));
    const body = state.post.mock.calls[0][1];
    expect(body.get('title')).toBe('Fuel card rules');
    expect(JSON.parse(body.get('audience'))).toMatchObject({ everyone: true });
  });
});

describe('Minutes', () => {
  it('the secretary writes minutes with an action point and sends them for review', async () => {
    const held = { ...MEETING, start: '2026-01-05T07:00:00Z', end: '2026-01-05T08:00:00Z', agenda: [{ title: 'Fuel use' }], guests: [], files: [], minutes: null,
      participants: [{ userId: 'gm', name: 'Grace Manager', response: 'ACCEPTED' }, { userId: 'me', name: 'Asha Staff', response: 'ACCEPTED' }], can: { writeMinutes: true } };
    state.get.mockImplementation(async (url) => {
      if (url === '/doc-centre/meetings/m1') return ok(held);
      if (url === '/doc-centre/meetings') return ok({ rows: [held], total: 1, counts: {} });
      return ok([]);
    });
    state.put.mockResolvedValue(ok({ ...held, minutesStatus: 'DRAFT' }));
    state.post.mockResolvedValue(ok({ ...held, minutesStatus: 'IN_REVIEW', can: {} }));
    wrap(<Meetings />, '/doc-centre/meetings?open=m1', '/doc-centre/meetings');
    fireEvent.click(await screen.findByRole('button', { name: 'Write minutes' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Discussion'), { target: { value: 'Use is up 8%.' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add action point' }));
    fireEvent.change(within(dialog).getByPlaceholderText('What must be done'), { target: { value: 'Check the fuel cards' } });
    fireEvent.mouseDown(within(dialog).getByLabelText('By'));
    fireEvent.click(await screen.findByRole('option', { name: 'Asha Staff' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save and send for review' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/doc-centre/meetings/m1/minutes/submit', null, expect.anything()));
    const sent = state.put.mock.calls[0][1];
    expect(sent.minutes.items[0]).toMatchObject({ title: 'Fuel use', discussion: 'Use is up 8%.', actions: [expect.objectContaining({ title: 'Check the fuel cards', assigneeId: 'me' })] });
    expect(sent.attendance).toEqual({ gm: 'PRESENT', me: 'PRESENT' });
  });
});

describe('Service requests', () => {
  it('sends a fault to Report an Issue instead of making a request', async () => {
    wrap(<ServiceRequests />, '/doc-centre/service-requests');
    fireEvent.click(await screen.findByRole('button', { name: 'New request' }));
    fireEvent.click(await screen.findByText('Fault or breakdown'));
    expect(state.nav).toHaveBeenCalledWith('/report');
    expect(state.post).not.toHaveBeenCalled();
  });

  it('asks ICT for a password reset', async () => {
    state.post.mockResolvedValue(ok({ ...REQUEST, can: {}, comments: [], files: [] }));
    wrap(<ServiceRequests />, '/doc-centre/service-requests');
    fireEvent.click(await screen.findByRole('button', { name: 'New request' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(await within(dialog).findByText('Account or password'));
    fireEvent.change(await within(dialog).findByLabelText(/Subject/), { target: { value: 'Reset my email password' } });
    fireEvent.change(screen.getByLabelText(/Details/), { target: { value: 'I forgot it.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/doc-centre/service-requests', expect.any(FormData), expect.anything()));
    const body = state.post.mock.calls[0][1];
    expect(body.get('categoryId')).toBe('ICT_ACCOUNT');
    expect(body.get('subject')).toBe('Reset my email password');
  });

  it('the department takes a request from its queue', async () => {
    state.post.mockResolvedValue(ok({ ...REQUEST, assignee: { id: 'me', name: 'Me' }, status: 'ASSIGNED', description: '', files: [], comments: [], handlers: [], can: {} }));
    wrap(<ServiceDesk />, '/doc-centre/service-desk?open=sr1', '/doc-centre/service-desk');
    expect(await screen.findByText('Average time to resolve')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Take it' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/doc-centre/service-requests/sr1/assign', {}, expect.anything()));
  });
});
