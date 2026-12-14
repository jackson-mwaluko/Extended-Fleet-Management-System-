import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const data = vi.hoisted(() => ({ byUrl: {}, refresh: vi.fn() }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: (url) => ({ data: data.byUrl[url], loading: false, error: '', refresh: data.refresh }) }));
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
const toast = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toast }));
globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const { TrackerDots, RequestDrawer, NewPurchaseRequestDialog, PurchaseProgress, PurchasesForRecord, stageCounts } = await import('./RequestParts.jsx');
const { default: RequestQueue } = await import('./RequestQueue.jsx');
const { default: MyPurchaseRequests } = await import('./MyPurchaseRequests.jsx');
const wrap = (ui) => render(<MemoryRouter><ThemeProvider theme={buildTheme('light')}>{ui}</ThemeProvider></MemoryRouter>);

const lane = (status, label, tone = 'default') => ({ status, label, tone });
const tracker = (over = {}) => ({
  stage: 'DELIVERY', delayed: false, progressPct: 40,
  approval: lane('APPROVED', 'Approved', 'success'), procurement: lane('ORDERED', 'Ordered (PO-1)', 'success'),
  delivery: lane('AWAITING', 'Expected 2026-12-20', 'info'), payment: lane('NOT_DUE', 'Not due yet'), issuance: lane('NOT_YET', 'Not yet'),
  next: { action: 'Receive the goods', who: 'STORES' }, ...over,
});
const request = (over = {}) => ({
  id: 'pr1', number: 'PRQ-2026-00001', status: 'ORDERED', category: 'PPE', categoryLabel: 'PPE & safety', urgency: 'NORMAL', currency: 'TZS', estimatedTotal: 1000,
  createdAt: '2026-12-10', department: 'SHEQ', departmentLabel: 'SHEQ', source: { label: 'Stores requisition MR-7', link: '/stores/requisitions' },
  requestedById: 'u1', requestedByName: 'Asha M', officerId: null, officerName: null, justification: 'Boots for the new loaders',
  lines: [{ id: 'l1', description: 'Safety boots', unit: 'pairs', quantity: 10, estUnitCost: 100, inStock: 12 }],
  orders: [{ id: 'o1', number: 'PO-1', supplierName: 'Safe Ltd', total: 1000, currency: 'TZS', expectedAt: '2026-12-20' }],
  tracker: tracker(), timeline: [], can: { assign: true, comment: true, confirmReceipt: false }, ...over,
});
const meta = {
  departments: [{ value: 'SHEQ', label: 'SHEQ' }, { value: 'FLEET', label: 'Fleet & Transport' }], categories: [{ value: 'PPE', label: 'PPE & safety' }, { value: 'OTHER', label: 'Other' }],
  documentTypes: [{ value: 'QUOTATION', label: 'Quotation' }, { value: 'PROFORMA', label: 'Proforma invoice' }], myDepartment: 'SHEQ',
};

beforeEach(() => { vi.clearAllMocks(); data.byUrl = { '/procurement/meta': meta }; });

describe('the five statuses', () => {
  it('names each status for screen readers', () => {
    wrap(<TrackerDots tracker={tracker()} />);
    expect(screen.getByRole('img', { name: 'Approval: Approved' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Delivery: Expected 2026-12-20' })).toBeInTheDocument();
    expect(screen.getAllByRole('img')).toHaveLength(5);
  });

  it('counts requests by stage, open and late', () => {
    expect(stageCounts([{ tracker: tracker() }, { tracker: tracker({ stage: 'DELIVERY', delayed: true }) }, { tracker: tracker({ stage: 'DONE' }) }]))
      .toMatchObject({ DELIVERY: 2, DONE: 1, late: 1, open: 2 });
  });
});

describe('Procurement’s request queue', () => {
  it('lists every department’s requests and filters by stage', () => {
    data.byUrl['/procurement/queue'] = [
      request(),
      request({ id: 'pr2', number: 'PRQ-2026-00002', department: 'FLEET', departmentLabel: 'Fleet & Transport', source: {}, tracker: tracker({ stage: 'APPROVAL', next: { action: 'Approve the request', who: 'APPROVER', people: ['Fatma'] } }) }),
    ];
    wrap(<RequestQueue />);
    expect(screen.getByText('PRQ-2026-00001')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Stores requisition MR-7' })).toHaveAttribute('href', '/stores/requisitions');
    expect(screen.getByText('Approver: Fatma')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open Awaiting approval' }));
    expect(screen.queryByText('PRQ-2026-00001')).not.toBeInTheDocument();
    expect(screen.getByText('PRQ-2026-00002')).toBeInTheDocument();
  });
});

describe('one request', () => {
  it('shows the statuses, stock already in the store, and lets a buyer take it', async () => {
    http.get.mockResolvedValue({ data: { data: request() } });
    http.post.mockResolvedValue({ data: { data: request({ officerId: 'me', officerName: 'Ben K' }) } });
    wrap(<RequestDrawer id="pr1" onClose={() => {}} onChanged={data.refresh} documentTypes={meta.documentTypes} />);
    expect(await screen.findByText('PRQ-2026-00001')).toBeInTheDocument();
    expect(screen.getByText('Next: Receive the goods')).toBeInTheDocument();
    expect(screen.getByText('Ordered (PO-1)')).toBeInTheDocument();
    expect(screen.getByText(/already in the store/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Take it' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/procurement/requests/pr1/assign', {}, { _silent: true }));
    expect(await screen.findByText('Ben K')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take it' })).not.toBeInTheDocument();
    expect(data.refresh).toHaveBeenCalled();
  });

  it('lets the requester confirm receipt with a note, and comment', async () => {
    http.get.mockResolvedValue({ data: { data: request({ officerId: 'b', officerName: 'Ben K', can: { assign: false, comment: true, confirmReceipt: true } }) } });
    http.post.mockResolvedValue({ data: { data: request({ tracker: tracker({ stage: 'DONE', next: null }), can: { comment: true } }) } });
    wrap(<RequestDrawer id="pr1" onClose={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm receipt' }));
    fireEvent.change(screen.getByLabelText('Note (optional)'), { target: { value: 'All 10 pairs' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/procurement/requests/pr1/confirm-receipt', { note: 'All 10 pairs' }, { _silent: true }));
    expect(toast.toast.success).toHaveBeenCalledWith('Receipt confirmed');
  });

  it('shows the shared timeline with documents', async () => {
    http.get.mockResolvedValue({ data: { data: request({ timeline: [
      { id: 'e1', kind: 'EVENT', action: 'ASSIGNED', at: '2026-12-11', by: 'Ben K', text: 'Ben K' },
      { id: 'c1', kind: 'DOCUMENT', at: '2026-12-12', by: 'Ben K', text: 'Proforma invoice: pf.pdf', attachments: [{ name: 'pf.pdf', url: '/files/pf.pdf' }] },
    ] }) } });
    wrap(<RequestDrawer id="pr1" onClose={() => {}} />);
    expect(await screen.findByText('Officer assigned')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'pf.pdf' })).toHaveAttribute('href', '/files/pf.pdf');
  });
});

describe('a department asks Procurement to buy', () => {
  it('sends the lines, department and category for approval', async () => {
    http.post.mockResolvedValue({ data: { data: request({ number: 'PRQ-2026-00009' }) } });
    const onDone = vi.fn();
    wrap(<NewPurchaseRequestDialog meta={meta} onClose={() => {}} onDone={onDone} />);
    const send = screen.getByRole('button', { name: 'Send for approval' });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText('What is needed'), { target: { value: 'Reflective vests' } });
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '20' } });
    fireEvent.change(screen.getByLabelText('Est. unit cost'), { target: { value: '15' } });
    fireEvent.change(screen.getByLabelText(/Why it is needed/), { target: { value: 'New loaders start Monday' } });
    expect(screen.getByText(/Estimated total: .*300/)).toBeInTheDocument();
    fireEvent.click(send);
    await waitFor(() => expect(http.post).toHaveBeenCalled());
    expect(http.post.mock.calls[0][0]).toBe('/procurement/requests');
    expect(http.post.mock.calls[0][1]).toMatchObject({ requestingDepartment: 'SHEQ', category: 'OTHER', lines: [{ description: 'Reflective vests', unit: null, quantity: 20, estUnitCost: 15 }] });
    expect(onDone).toHaveBeenCalled();
    expect(toast.toast.success).toHaveBeenCalledWith('PRQ-2026-00009 sent for approval');
  });

  it('shows the requester what needs them', () => {
    data.byUrl['/procurement/requests/mine'] = [
      request(),
      request({ id: 'pr3', number: 'PRQ-2026-00003', tracker: tracker({ stage: 'HANDOVER', next: { action: 'Confirm receipt', who: 'REQUESTER' } }) }),
    ];
    wrap(<MyPurchaseRequests />);
    const needs = screen.getByRole('button', { name: 'Open Needs you' });
    expect(within(needs).getByText('1')).toBeInTheDocument();
    fireEvent.click(needs);
    expect(screen.queryByText('PRQ-2026-00001')).not.toBeInTheDocument();
    expect(screen.getByText('PRQ-2026-00003')).toBeInTheDocument();
  });
});

describe('a module shows its own purchases', () => {
  it('lists the requests behind a job card with their next step, and nothing when there are none', () => {
    const { container, unmount } = wrap(<PurchaseProgress params={{ jobId: 'j1' }} />);
    expect(container.textContent).toBe('');
    unmount();
    data.byUrl['/procurement/requests/linked'] = [request({ tracker: tracker({ delayed: true, next: { action: 'Chase the late delivery', who: 'STORES' } }) })];
    wrap(<PurchaseProgress params={{ jobId: 'j1' }} title="Being bought for this job" />);
    expect(screen.getByText('Being bought for this job')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open PRQ-2026-00001' })).toBeInTheDocument();
    expect(screen.getByText('Chase the late delivery')).toBeInTheDocument();
  });
});

describe('purchases on a record in another module', () => {
  it('asks Procurement for something for the record, with the record attached', async () => {
    data.byUrl['/procurement/requests/linked'] = [];
    http.post.mockResolvedValue({ data: { data: request({ number: 'PRQ-2026-00011' }) } });
    wrap(<PurchasesForRecord source={{ type: 'SHEQ_REPORT', id: 'sr1', label: 'SHEQ case SR-2026-000007', department: 'SHEQ' }} title="Purchases for this case" />);
    expect(screen.getByText('Nothing bought for this yet.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Request a purchase' }));
    expect(await screen.findByText(/For SHEQ case SR-2026-000007/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('What is needed'), { target: { value: 'Warning signs' } });
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Est. unit cost'), { target: { value: '25000' } });
    fireEvent.change(screen.getByLabelText(/Why it is needed/), { target: { value: 'Mark the hazard at the yard gate' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(http.post).toHaveBeenCalled());
    expect(http.post.mock.calls[0][1]).toMatchObject({ requestingDepartment: 'SHEQ', sourceRecordType: 'SHEQ_REPORT', sourceRecordId: 'sr1' });
  });

  it('shows a colleague’s purchase without letting them open it', () => {
    data.byUrl['/procurement/requests/linked'] = [request({ limited: true, estimatedTotal: null })];
    wrap(<PurchaseProgress params={{ sourceRecordType: 'VEHICLE', sourceRecordId: 'v1' }} title="Purchases" />);
    expect(screen.getByText('PRQ-2026-00001')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open PRQ-2026-00001' })).not.toBeInTheDocument();
  });
});
