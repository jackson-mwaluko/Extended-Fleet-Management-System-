import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const state = vi.hoisted(() => ({ nav: vi.fn(), get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));
vi.mock('../../api/client.js', () => ({ api: { get: state.get, post: state.post, patch: state.patch, put: state.put, delete: vi.fn() } }));
vi.mock('react-router-dom', async (orig) => ({ ...(await orig()), useNavigate: () => state.nav }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: state.toast }) }));
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,AAAA') } }));

const { default: MyTodo } = await import('./MyTodo.jsx');
const { default: TeamTasks } = await import('./TeamTasks.jsx');
const { default: Appointments } = await import('./Appointments.jsx');
const { default: MyAvailability } = await import('./MyAvailability.jsx');
const { default: MyCalendar } = await import('./MyCalendar.jsx');
const { default: BookAppointment } = await import('../public/BookAppointment.jsx');

const TASK = {
  id: 't1', number: 'MWB/TSK/2027/0001', title: 'Prepare the fuel report', description: 'For Monday', priority: 'HIGH', status: 'TODO', progress: 0,
  dueDate: '2027-01-08T20:59:00.000Z', overdue: false, assignee: { id: 'me', name: 'Asha Staff' }, assignedBy: { id: 'boss', name: 'Ben Boss' }, attachments: [], createdAt: '2027-01-04T08:00:00Z',
};
const APPT = {
  id: 'a1', number: 'MWB/APT/2027/0001', subject: 'Contract talk', mode: 'IN_PERSON', start: '2027-01-05T07:00:00Z', end: '2027-01-05T07:30:00Z', status: 'PENDING',
  external: true, role: 'HOST', host: { id: 'me', name: 'Asha Staff' }, requester: { name: 'Vera Visitor', organisation: 'Acme', email: 'vera@acme.test', external: true },
};
const ok = (data) => ({ data: { data } });

const wrap = (ui, path, route = path.split('?')[0]) => render(
  <ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={ui} /></Routes></MemoryRouter></ThemeProvider>,
);

beforeEach(() => {
  [state.nav, state.get, state.post, state.patch, state.put, ...Object.values(state.toast)].forEach((f) => f.mockReset());
  state.get.mockImplementation(async (url) => {
    if (url === '/doc-centre/tasks') return ok({ rows: [TASK], total: 1, counts: { open: 1, overdue: 0, doneLast30Days: 2 } });
    if (url === '/doc-centre/tasks/t1') return ok({ ...TASK, comments: [{ id: 'c1', kind: 'STATUS', body: 'Assigned to Asha Staff', at: '2027-01-04T08:00:00Z', by: { name: 'Ben Boss' } }], can: { work: true, edit: false, cancel: false, reopen: false, comment: true } });
    if (url === '/doc-centre/tasks/team-load') return ok([{ person: { id: 'me', name: 'Asha Staff', jobTitle: 'Fuel Officer' }, open: 1, overdue: 0, doneLast30Days: 2 }]);
    if (url === '/doc-centre/tasks/options') return ok({ canAssign: true, anyone: false, people: [{ id: 'me', name: 'Asha Staff', team: true }, { id: 'u2', name: 'Omar Officer', team: true }] });
    if (url === '/notes') return ok([{ id: 'n1', title: 'Call the bank', isDone: false }]);
    if (url === '/doc-centre/appointments') return ok({ rows: [APPT], total: 1, counts: { waiting: 1, upcoming: 0 } });
    if (url === '/doc-centre/appointments/a1') return ok({ ...APPT, can: { respond: true, answerProposal: false, cancel: true, close: false } });
    if (url === '/doc-centre/availability') return ok({ saved: true, enabled: true, allowExternal: true, slotMinutes: 30, bufferMinutes: 0, minNoticeHours: 2, maxDaysAhead: 30, weekly: { 1: [{ from: '09:00', to: '16:00' }] }, blocked: [], bookingUrl: 'https://app.test/book/abc123' });
    if (url === '/doc-centre/calendar') return ok({ events: [] });
    if (url === '/public/book/abc123') return ok({ host: { name: 'Asha Staff', jobTitle: 'Fuel Officer' }, company: 'MWB', slotMinutes: 30, location: 'Head office', timezone: 'Africa/Dar_es_Salaam' });
    if (url === '/public/book/abc123/slots') return ok({ days: [{ date: '2027-01-05', slots: [{ start: '2027-01-05T06:00:00.000Z', time: '09:00' }, { start: '2027-01-05T06:30:00.000Z', time: '09:30' }] }] });
    return ok([]);
  });
});

describe('My To-Do', () => {
  it('lists tasks given to me and lets me mark one done', async () => {
    state.post.mockResolvedValue(ok({ ...TASK, status: 'DONE', progress: 100, comments: [], can: {} }));
    wrap(<MyTodo />, '/doc-centre/tasks?open=t1', '/doc-centre/tasks');
    expect(await screen.findByText('Prepare the fuel report', { selector: 'p.MuiTypography-noWrap' })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Mark done' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/doc-centre/tasks/t1/status', expect.objectContaining({ status: 'DONE' }), expect.anything()));
  });

  it('shows my own to-dos from Notes', async () => {
    wrap(<MyTodo />, '/doc-centre/tasks?tab=own', '/doc-centre/tasks');
    expect(await screen.findByText('Call the bank')).toBeInTheDocument();
  });
});

describe('Team Tasks', () => {
  it('gives a task to the whole team', async () => {
    state.post.mockResolvedValue(ok({ count: 2, ids: ['t1', 't2'] }));
    wrap(<TeamTasks />, '/doc-centre/team-tasks');
    expect(await screen.findByText('Fuel Officer')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Give a task' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(await within(dialog).findByLabelText(/Whole team/));
    fireEvent.change(within(dialog).getByLabelText(/^Task/), { target: { value: 'Stock count' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Give to 2 people' }));
    await waitFor(() => expect(state.post).toHaveBeenCalled());
    const body = state.post.mock.calls[0][1];
    expect(JSON.parse(body.get('assigneeIds'))).toEqual(['me', 'u2']);
    expect(body.get('title')).toBe('Stock count');
  });
});

describe('Book Appointment', () => {
  it('shows a visitor request and lets the host accept it', async () => {
    state.post.mockResolvedValue(ok({ ...APPT, status: 'ACCEPTED', can: {} }));
    wrap(<Appointments />, '/doc-centre/appointments?open=a1', '/doc-centre/appointments');
    expect(await screen.findByText('Vera Visitor (Acme)')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/doc-centre/appointments/a1/respond', expect.objectContaining({ decision: 'ACCEPT' }), expect.anything()));
  });

  it('My Availability shows the booking link and QR code', async () => {
    wrap(<MyAvailability />, '/doc-centre/availability');
    expect(await screen.findByDisplayValue('https://app.test/book/abc123')).toBeInTheDocument();
    expect(await screen.findByAltText('Booking QR code')).toBeInTheDocument();
  });

  it('My Calendar loads the month', async () => {
    wrap(<MyCalendar />, '/doc-centre/calendar');
    await waitFor(() => expect(state.get).toHaveBeenCalledWith('/doc-centre/calendar', expect.objectContaining({ params: expect.objectContaining({ from: expect.any(String), to: expect.any(String) }) })));
  });

  it('a visitor picks a free time and books from the public link', async () => {
    state.post.mockResolvedValue(ok({ number: 'X', manageToken: 'tok' }));
    wrap(<BookAppointment />, '/book/abc123', '/book/:code');
    expect(await screen.findByText('Book a time with Asha Staff')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: '09:30' }));
    fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: 'Vera' } });
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'vera@acme.test' } });
    fireEvent.change(screen.getByLabelText(/What is the visit about/), { target: { value: 'Contract' } });
    fireEvent.click(screen.getByRole('button', { name: 'Request appointment' }));
    await waitFor(() => expect(state.post).toHaveBeenCalledWith('/public/book/abc123', expect.objectContaining({ start: '2027-01-05T06:30:00.000Z', name: 'Vera', email: 'vera@acme.test' }), expect.anything()));
    expect(state.nav).toHaveBeenCalledWith('/appointment/tok', expect.anything());
  });
});
