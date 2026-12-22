import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const state = vi.hoisted(() => ({ nav: vi.fn(), get: vi.fn(), post: vi.fn(), put: vi.fn(), toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));
vi.mock('../../api/client.js', () => ({ api: { get: state.get, post: state.post, patch: vi.fn(), put: state.put, delete: vi.fn() } }));
vi.mock('react-router-dom', async (orig) => ({ ...(await orig()), useNavigate: () => state.nav }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: state.toast }) }));
vi.mock('recharts', async (orig) => {
  const real = await orig();
  return { ...real, ResponsiveContainer: ({ children }) => <div style={{ width: 600, height: 280 }}>{children}</div> };
});

const { default: Workspace } = await import('./Workspace.jsx');
const { default: ExecutiveDashboard } = await import('./ExecutiveDashboard.jsx');
const { default: Search } = await import('./Search.jsx');
const { default: OfficeSettings } = await import('./OfficeSettings.jsx');
const { default: AuditLog } = await import('./AuditLog.jsx');
const { AiDraftDialog, withParagraphs, minutesItems, matchPerson, draftText } = await import('../../components/docCentre/aiDraft.jsx');

const ok = (data) => ({ data: { data } });
const wrap = (ui, path, route = path.split('?')[0]) => render(
  <ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={ui} /></Routes></MemoryRouter></ThemeProvider>,
);

const WORKSPACE = {
  greeting: 'Good morning, Asha', date: '2027-01-05', features: { tasks: true, appointments: true, notices: true, serviceDesk: false, resources: true },
  counts: { total: 2, overdue: 1 },
  actions: [{ key: 'task:t1', category: 'TASK', title: 'Quarterly report', what: 'Task due', link: '/doc-centre/tasks?open=t1', overdue: true, dueAt: '2027-01-04T08:00:00Z' }],
  today: [{ kind: 'MEETING', id: 'm1', title: 'Weekly operations', start: '2027-01-05T07:00:00Z', location: 'Boardroom' }],
  deadlines: [], signing: { rows: [{ id: 'd1', number: 'MWB/DOC/1', title: 'Supply contract', requester: 'Grace Manager', deadline: null }], total: 1 },
  tasks: { rows: [{ id: 't1', number: 'TSK-1', title: 'Quarterly report', dueDate: '2027-01-04', overdue: true, assignedBy: { name: 'Grace Manager' } }], counts: {} },
  appointments: [], upcoming: [], notices: { rows: [{ id: 'n1', title: 'Office closing early', kind: 'CIRCULAR', publishedAt: '2027-01-04', requiresAck: true, mine: { readAt: null, acknowledgedAt: null } }], counts: {} },
  requests: null, recent: [],
};
const LABELS = {
  awaitingApproval: 'Documents awaiting approval', awaitingSignature: 'Documents awaiting signature', processingHours: 'Average document processing time',
  openCorrespondence: 'Outstanding correspondence', overdueCorrespondence: 'Overdue correspondence responses', activeTasks: 'Active tasks', overdueTasks: 'Overdue tasks',
  completionRate: 'Task completion rate', actionPoints: 'Outstanding meeting action points', openRequests: 'Open service requests', slaCompliance: 'Service-level compliance',
  upcomingMeetings: 'Upcoming meetings', ackRate: 'Policy acknowledgement rate',
};
const EXEC = {
  period: { from: '2026-12-06', to: '2027-01-05' }, scope: { exec: true, departments: null },
  kpis: { awaitingApproval: 2, awaitingSignature: 5, processingHours: 30, openCorrespondence: 4, overdueCorrespondence: 1, activeTasks: 9, overdueTasks: 3, completionRate: 75, actionPoints: 2, openRequests: 6, slaCompliance: 90, upcomingMeetings: 1, ackRate: null },
  detail: { processed: 4, tasksDue: 4, tasksDone: 3, resolved: 10, resolvedOnTime: 9, acknowledged: 0, ackNeeded: 0 }, labels: LABELS,
  departments: [{ departmentId: 'dep1', name: 'Operations', open: 12, overdue: 3, tasks: 9, signatures: 2, correspondence: 1, requests: 0, people: 4 }],
  workload: { busiest: [{ userId: 'u1', name: 'Tom Officer', open: 7, overdue: 2, tasks: 5, overdueTasks: 2, signatures: 1, correspondence: 1, overdueCorrespondence: 0, requests: 0, overdueRequests: 0 }], overdue: [] },
  trend: { weeks: ['2026-12-06', '2026-12-13'], documentsSigned: [1, 2], tasksDone: [3, 4], requestsResolved: [0, 1], correspondenceRegistered: [2, 0] },
  bottlenecks: [{ userId: 'u2', kind: 'SIGNATURE', name: 'Grace Manager', department: 'Finance', waiting: 3, averageHours: 50, oldestHours: 120 }],
};
const SETTINGS = {
  companyId: 'c1', canEdit: true,
  settings: {
    features: { correspondence: true, notices: true, meetings: true, tasks: true, appointments: true, serviceDesk: true, resources: true, knowledge: true, visitors: true, ai: true },
    escalation: {
      TASK: { enabled: false, afterHours: 0, to: ['MANAGER'], roles: [], repeatHours: 0, maxTimes: 1 },
      SERVICE: { enabled: true, afterHours: 0, to: ['DEPARTMENT_HEAD'], roles: [], repeatHours: 0, maxTimes: 1 },
    },
    dailySummary: { enabled: false, hour: 7, email: false },
  },
  labels: {
    features: { correspondence: 'Correspondence', notices: 'Memos and notices', meetings: 'Meetings', tasks: 'Tasks', appointments: 'Appointments', serviceDesk: 'Service desk', resources: 'Resources', knowledge: 'Knowledge centre', visitors: 'Visitors', ai: 'AI drafting' },
    escalation: { TASK: 'Overdue tasks', SERVICE: 'Service requests past their resolution time' },
    targets: { MANAGER: "The person's managers", DEPARTMENT_HEAD: 'The department head (service requests)', OWNER: 'Who raised it', ROLES: 'Chosen roles' },
  },
};

beforeEach(() => {
  [state.nav, state.get, state.post, state.put, ...Object.values(state.toast)].forEach((f) => f.mockReset());
  state.get.mockImplementation(async (url) => {
    if (url === '/doc-centre/workspace') return ok(WORKSPACE);
    if (url === '/doc-centre/executive') return ok(EXEC);
    if (url === '/doc-centre/executive/options') return ok({ companies: [{ id: 'c1', name: 'MWB' }], departments: [{ id: 'dep1', name: 'Operations' }], people: [] });
    if (url === '/doc-centre/executive/records') return ok({ kpi: 'overdueTasks', label: 'Overdue tasks', rows: [{ id: 't9', kind: 'Task', ref: 'TSK-9', title: 'Fix the gate', person: 'Tom Officer', status: 'TODO', due: '2027-01-01', link: '/doc-centre/team-tasks?open=t9' }] });
    if (url === '/doc-centre/search') return ok({ q: 'supply', types: { documents: 'Documents for signing', tasks: 'Tasks' }, groups: [{ type: 'documents', label: 'Documents for signing', total: 1, rows: [{ id: 'd1', ref: 'MWB/DOC/1', title: 'Supply contract', status: 'COMPLETED', link: '/doc-centre/documents/d1', type: 'documents' }] }, { type: 'tasks', label: 'Tasks', total: 0, rows: [] }], total: 1, page: 1, pageSize: 5 });
    if (url === '/doc-centre/office-settings') return ok(SETTINGS);
    if (url === '/doc-centre/audit') return ok({ total: 1, page: 1, pageSize: 50, areas: ['Signing', 'Tasks'], from: '2026-12-06', to: '2027-01-05', rows: [{ id: 'a1', at: '2027-01-05T08:00:00Z', action: 'EOFFICE_SETTINGS_SAVED', area: 'E-Office Settings', entity: 'OfficeSettings', entityId: 'c1', by: { id: 'gm', name: 'Grace Manager', role: 'GENERAL_MANAGER' }, ipAddress: '1.1.1.1', detail: { after: { features: { ai: false } } } }] });
    if (url === '/doc-centre/ai/status') return ok({ enabled: true, kinds: { LETTER: 'An official letter', IMPROVE: 'Better wording for my text', MINUTES: 'Minutes from my meeting notes' } });
    return ok([]);
  });
});

describe('My Workspace', () => {
  it('shows the day, leaves out switched-off parts, and quick actions open real pages', async () => {
    wrap(<Workspace />, '/doc-centre/workspace');
    expect(await screen.findByText('Good morning, Asha')).toBeInTheDocument();
    expect(screen.getByText('Weekly operations')).toBeInTheDocument();
    expect(screen.getByText('Supply contract')).toBeInTheDocument();
    expect(screen.getByText('Acknowledge')).toBeInTheDocument();
    expect(screen.queryByText('My service requests')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Raise a service request' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Give a task' }));
    expect(state.nav).toHaveBeenCalledWith('/doc-centre/team-tasks?new=1');
    fireEvent.click(screen.getByText('Weekly operations'));
    expect(state.nav).toHaveBeenCalledWith('/doc-centre/meetings?open=m1');
  });
});

describe('Executive Dashboard', () => {
  it('shows the figures, and a figure opens the records behind it', async () => {
    wrap(<ExecutiveDashboard />, '/doc-centre/executive');
    expect(await screen.findByText('Overdue tasks')).toBeInTheDocument();
    expect(screen.getByText('75%')).toBeInTheDocument();
    expect(screen.getByText('30 h')).toBeInTheDocument();
    expect(screen.getByText('3 of 4 tasks due were done')).toBeInTheDocument();
    expect(screen.getByText('Operations')).toBeInTheDocument();
    expect(screen.getByText('Grace Manager')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Overdue tasks'));
    expect(await screen.findByText('Fix the gate')).toBeInTheDocument();
    expect(state.get).toHaveBeenCalledWith('/doc-centre/executive/records', expect.objectContaining({ params: expect.objectContaining({ kpi: 'overdueTasks' }) }));
    fireEvent.click(screen.getByText('Fix the gate'));
    expect(state.nav).toHaveBeenCalledWith('/doc-centre/team-tasks?open=t9');
  });
});

describe('Document Search', () => {
  it('asks for two letters, then groups what matches', async () => {
    wrap(<Search />, '/doc-centre/search');
    expect(screen.getByText(/Type at least two letters/)).toBeInTheDocument();
    wrap(<Search />, '/doc-centre/search?q=supply');
    expect(await screen.findByText('Supply contract')).toBeInTheDocument();
    expect(state.get).toHaveBeenCalledWith('/doc-centre/search', expect.objectContaining({ params: expect.objectContaining({ q: 'supply' }) }));
    fireEvent.click(screen.getByText('Supply contract'));
    expect(state.nav).toHaveBeenCalledWith('/doc-centre/documents/d1');
  });
});

describe('E-Office Settings', () => {
  it('switches a feature off and saves', async () => {
    state.put.mockImplementation(async (_url, body) => ok({ companyId: 'c1', settings: body }));
    wrap(<OfficeSettings />, '/doc-centre/settings');
    const visitors = await screen.findByLabelText('Visitors');
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    fireEvent.click(visitors);
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(state.put).toHaveBeenCalled());
    expect(state.put.mock.calls[0][1].features.visitors).toBe(false);
    expect(state.toast.success).toHaveBeenCalled();
  });

  it('edits an escalation rule on the workflow tab', async () => {
    state.put.mockImplementation(async (_url, body) => ok({ companyId: 'c1', settings: body }));
    wrap(<OfficeSettings />, '/doc-centre/settings?tab=escalation');
    fireEvent.click(await screen.findByLabelText('Overdue tasks'));
    const hours = screen.getAllByLabelText('Raise it after (hours overdue)')[0];
    fireEvent.change(hours, { target: { value: '48' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(state.put).toHaveBeenCalled());
    expect(state.put.mock.calls[0][1].escalation.TASK).toMatchObject({ enabled: true, afterHours: 48, to: ['MANAGER'] });
  });
});

describe('Audit Logs', () => {
  it('lists entries and opens the detail', async () => {
    wrap(<AuditLog />, '/doc-centre/audit');
    fireEvent.click(await screen.findByText('Eoffice settings saved'));
    const panel = await screen.findByText('IP address');
    expect(within(panel.parentElement).getByText('1.1.1.1')).toBeInTheDocument();
  });
});

describe('Draft with AI', () => {
  it('drafts, shows what to check, and only uses it when asked', async () => {
    const onUse = vi.fn();
    state.post.mockResolvedValue(ok({ kind: 'LETTER', draft: true, title: 'Office move', paragraphs: ['We move on [date].'], notes: ['Add the date'] }));
    render(<ThemeProvider theme={buildTheme('light')}><AiDraftDialog open onClose={() => {}} kinds={['LETTER', 'IMPROVE']} onUse={onUse} /></ThemeProvider>);
    expect(screen.getByRole('button', { name: 'Draft it' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('What it is about'), { target: { value: 'Tell the bank we moved' } });
    fireEvent.click(screen.getByRole('button', { name: 'Draft it' }));
    expect(await screen.findByText('Add the date', { exact: false })).toBeInTheDocument();
    expect(onUse).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Use this draft' }));
    expect(onUse).toHaveBeenCalledWith(expect.objectContaining({ paragraphs: ['We move on [date].'] }), 'LETTER');
  });

  it('places paragraphs before the signature block, or in place of the old ones', () => {
    const blocks = [{ type: 'heading', text: 'H' }, { type: 'paragraph', text: 'old' }, { type: 'signatures', signatories: [] }];
    expect(withParagraphs(blocks, ['new']).map((b) => b.text || b.type)).toEqual(['H', 'old', 'new', 'signatures']);
    expect(withParagraphs(blocks, ['a', 'b'], true).map((b) => b.text || b.type)).toEqual(['H', 'a', 'b', 'signatures']);
  });

  it('maps drafted minutes to agenda items and participants', () => {
    const meeting = { agenda: [{ title: 'Budget' }], participants: [{ userId: 'u1', name: 'Asha Staff' }, { userId: 'u2', name: 'Tom Officer' }] };
    let n = 0;
    const items = minutesItems({ items: [{ title: 'budget', discussion: 'Talked', decisions: ['Approve'], actions: [{ title: 'Send figures', owner: 'Tom', dueDate: '2027-01-10' }, { title: 'X', owner: 'Nobody', dueDate: 'soon' }] }] }, meeting, () => `k${(n += 1)}`);
    expect(items[0]).toMatchObject({ agendaIndex: 0, decisionsText: 'Approve' });
    expect(items[0].actions[0]).toMatchObject({ assigneeId: 'u2', dueDate: '2027-01-10' });
    expect(items[0].actions[1]).toMatchObject({ assigneeId: '', dueDate: '' });
    expect(matchPerson('asha staff', meeting.participants)).toBe('u1');
    expect(draftText({ title: 'T', paragraphs: ['p'] })).toBe('T\n\np');
  });
});
