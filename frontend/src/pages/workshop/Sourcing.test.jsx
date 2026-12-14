import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const data = vi.hoisted(() => ({ byUrl: {}, refresh: vi.fn() }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: (url) => ({ data: data.byUrl[url], loading: false, error: '', refresh: data.refresh }) }));
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
const toast = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toast }));

// The dashboard's cards are reused here; jsdom has no ResizeObserver for its charts.
globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
const { SuppliersPanel, RfqDrawer, NewRfqDialog, supplierGrowth } = await import('./Sourcing.jsx');
const wrap = (ui) => render(<ThemeProvider theme={buildTheme('light')}>{ui}</ThemeProvider>);

const suppliers = {
  canManage: true, statuses: ['ACTIVE', 'ON_HOLD', 'BLOCKED'], categories: [{ value: 'PARTS', label: 'Spare parts' }, { value: 'TYRES', label: 'Tyres' }],
  suppliers: [
    { id: 'v1', name: 'Parts Ltd', phone: '0700', status: 'ACTIVE', profile: { categories: ['PARTS'], paymentTerms: '30 days', leadTimeDays: 3 }, performance: { orders: 4, onTimePct: 75, onTimeBasis: 4, fillRatePct: 96, avgLeadDays: 3.5, spend: { TZS: 1200000 }, quotesReceived: 3, quotesWon: 2 } },
    { id: 'v2', name: 'Bad Spares', status: 'BLOCKED', profile: { statusReason: 'Fake parts', categories: [] }, performance: null },
  ],
  unregistered: [{ name: 'Corner Shop' }],
};
const quote = (id, supplierName, status, prices, total, extra = {}) => ({ id, supplierName, vendorId: null, status, prices, total, pricedLines: Object.keys(prices).length, complete: Object.keys(prices).length === 2, deliveryDays: null, paymentTerms: null, ...extra });
const rfq = (over = {}) => ({
  id: 'rfq1', number: 'RFQ-2026-00001', title: 'Brake service', status: 'OPEN', currency: 'TZS', requisition: { id: 'pr1', number: 'PRQ-2026-00001', categoryLabel: 'Spare parts', estimatedTotal: 2000 },
  comparison: {
    lines: [{ id: 'l1', description: 'Brake pad', unit: 'pcs', quantity: 8 }, { id: 'l2', description: 'Disc skimming', unit: 'job', quantity: 2 }],
    quotes: [
      quote('q1', 'Parts Ltd', 'RECEIVED', { l1: 100, l2: 500 }, 1800, { deliveryDays: 5 }),
      quote('q2', 'Spares Co', 'RECEIVED', { l1: 90, l2: 700 }, 2120, { deliveryDays: 2 }),
      quote('q3', 'Corner Shop', 'INVITED', {}, 0),
    ],
    lowest: { l1: 90, l2: 500 }, recommendedQuoteId: 'q1', savingVsHighest: 320, cheapestPossible: 1720,
  },
  // Phase 2: scores (Parts Ltd best value), criteria and document types.
  evaluation: { weights: { price: 50, quality: 20, delivery: 15, warranty: 10, terms: 5 }, bestQuoteId: 'q1', rows: [
    { quoteId: 'q1', score: 82.5, rank: 1, scores: { price: 100, quality: 60, delivery: 40, warranty: 100, terms: 50 } },
    { quoteId: 'q2', score: 78.1, rank: 2, scores: { price: 84.9, quality: 60, delivery: 100, warranty: 100, terms: 50 } },
  ] },
  criteria: { price: 'Price', quality: 'Quality', delivery: 'Delivery time', warranty: 'Warranty', terms: 'Payment terms' },
  documentTypes: { QUOTATION: 'Quotation', PROFORMA: 'Proforma invoice' },
  ...over,
});

beforeEach(() => { vi.clearAllMocks(); data.byUrl = { '/stores/suppliers': suppliers }; });

describe('Suppliers', () => {
  it('works out how many suppliers were added this month against those before', () => {
    const now = new Date('2026-12-14T10:00:00');
    expect(supplierGrowth([{ addedAt: '2026-12-02' }, { addedAt: '2026-11-20' }, { addedAt: '2026-06-01' }, { addedAt: null }], now)).toEqual({ added: 1, before: 3, changePct: 33.3 });
    expect(supplierGrowth([{ addedAt: '2026-12-02' }], now).changePct).toBeNull();
  });

  it('shows total, active, on hold and blocked, and filters the list by the card clicked', () => {
    data.byUrl['/stores/suppliers'] = { ...suppliers, suppliers: suppliers.suppliers.map((x, i) => ({ ...x, addedAt: i ? '2026-01-01' : new Date().toISOString() })) };
    wrap(<SuppliersPanel />);
    expect(screen.getByRole('button', { name: 'Open Total suppliers' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('1 added this month')).toBeInTheDocument();
    expect(screen.getByText('+100%')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open Blocked' }));
    expect(screen.queryByText('Parts Ltd')).not.toBeInTheDocument();
    expect(screen.getByText('Bad Spares')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open Blocked' })); // again: all suppliers
    expect(screen.getByText('Parts Ltd')).toBeInTheDocument();
  });

  it('lists suppliers with their status and performance, and those ordered from but not registered', () => {
    wrap(<SuppliersPanel />);
    expect(screen.getByText('Parts Ltd')).toBeInTheDocument();
    expect(screen.getByText('75%')).toBeInTheDocument();
    expect(screen.getByText('96%')).toBeInTheDocument();
    expect(screen.getByText('2/3')).toBeInTheDocument();
    expect(screen.getByText('30 days')).toBeInTheDocument();
    expect(screen.getByText('3.5 days')).toBeInTheDocument();
    expect(screen.getByText('TZS 1,200,000')).toBeInTheDocument();
    expect(screen.getByText('PL')).toBeInTheDocument(); // the supplier's initials badge
    expect(screen.getAllByText('Blocked').length).toBeGreaterThan(1); // the filter pill and the supplier's status
    expect(screen.getByText(/Ordered from but not in the register: Corner Shop/)).toBeInTheDocument();
  });

  it('blocks a supplier from the More menu, only with a reason', async () => {
    http.patch.mockResolvedValue({ data: { data: {} } });
    wrap(<SuppliersPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'More for Parts Ltd' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Block…' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Save supplier' })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Why'), { target: { value: 'Late twice' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save supplier' }));
    await waitFor(() => expect(http.patch).toHaveBeenCalledWith('/stores/suppliers/v1', expect.objectContaining({ status: 'BLOCKED', statusReason: 'Late twice' }), { _silent: true }));
  });

  it('adds a supplier from the sectioned form, with suggested payment terms', async () => {
    http.post.mockResolvedValue({ data: { data: {} } });
    wrap(<SuppliersPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Add supplier' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Supplier information')).toBeInTheDocument();
    expect(within(dialog).getByText('Business details')).toBeInTheDocument();
    const save = within(dialog).getByRole('button', { name: 'Save supplier' });
    expect(save).toBeDisabled(); // the name is required
    fireEvent.change(within(dialog).getByLabelText('Supplier name'), { target: { value: 'Mwanza Spares' } });
    fireEvent.change(within(dialog).getByLabelText('Phone'), { target: { value: '+255 700 000 000' } });
    fireEvent.change(within(dialog).getByLabelText('Payment terms'), { target: { value: 'Net 3' } });
    fireEvent.click(await screen.findByRole('option', { name: 'Net 30 days' }));
    fireEvent.change(within(dialog).getByLabelText('Lead time (days)'), { target: { value: '5' } });
    fireEvent.click(save);
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/stores/suppliers', expect.objectContaining({ name: 'Mwanza Spares', phone: '+255 700 000 000', paymentTerms: 'Net 30 days', leadTimeDays: '5', status: 'ACTIVE' }), { _silent: true }));
  });

  it('searches, pages and opens a supplier with their recent orders', async () => {
    const many = Array.from({ length: 23 }, (_, i) => ({ id: `s${i}`, name: `Supplier ${String(i + 1).padStart(2, '0')}`, status: 'ACTIVE', profile: { categories: [] }, performance: null }));
    data.byUrl['/stores/suppliers'] = { ...suppliers, suppliers: [...many, ...suppliers.suppliers] };
    data.byUrl['/stores/purchase-orders'] = [{ id: 'o1', number: 'PO-2026-00001', vendorId: 'v1', supplierName: 'Parts Ltd', status: 'RECEIVED', total: 4000, currency: 'TZS', issuedAt: '2026-12-01' }];
    wrap(<SuppliersPanel />);
    expect(screen.getByText('Showing 1–10 of 25 suppliers')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Page 3' }));
    expect(screen.getByText('Showing 21–25 of 25 suppliers')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search suppliers'), { target: { value: 'spare parts' } });
    expect(screen.getByText('Showing 1–1 of 1 supplier')).toBeInTheDocument(); // Parts Ltd supplies Spare parts
    fireEvent.click(screen.getByRole('button', { name: 'View Parts Ltd' }));
    expect(await screen.findByText('PO-2026-00001')).toBeInTheDocument();
    expect(screen.getByText('2 of 3')).toBeInTheDocument();
  });
});

describe('Requests for quotation', () => {
  it('compares quotes side by side with their scores, marking the best value', () => {
    wrap(<RfqDrawer rfq={rfq()} canBuy onClose={vi.fn()} />);
    expect(screen.getByText('TZS 1,800')).toBeInTheDocument();
    expect(screen.getByText(/Best value: Parts Ltd, scoring 82.5 at TZS 1,800/)).toBeInTheDocument();
    expect(screen.getByText(/at its lowest price from different suppliers would cost TZS 1,720/)).toBeInTheDocument();
    expect(screen.getByText(/Scored on price 50%, quality 20%/)).toBeInTheDocument();
    expect(screen.getByText('78.1')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Recommend' })).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Declined' })).toBeInTheDocument(); // Corner Shop has not answered
  });

  it('lets the Procurement Trainee record quotes and attach documents, but not recommend or cancel', () => {
    wrap(<RfqDrawer rfq={rfq()} canBuy={false} canQuote onClose={vi.fn()} />);
    expect(screen.getAllByRole('button', { name: /Edit quote|Record quote/ }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Attach' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Recommend' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel request' })).not.toBeInTheDocument();
  });

  it('orders at once when the best-value quote within the approved amount is recommended', async () => {
    http.post.mockResolvedValue({ data: { data: { rfq: rfq({ status: 'AWARDED', awardedQuoteId: 'q1', order: { number: 'PO-2026-00001' }, awardReason: 'Cheapest and good' }), order: { id: 'po1', number: 'PO-2026-00001' }, approvalNeeded: false } } });
    wrap(<RfqDrawer rfq={rfq()} canBuy onClose={vi.fn()} onChanged={vi.fn()} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Recommend' })[0]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/the purchase order is raised now/)).toBeInTheDocument();
    const go = within(dialog).getByRole('button', { name: 'Recommend and order' });
    expect(go).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/Why this supplier/), { target: { value: 'Cheapest and good' } });
    fireEvent.click(go);
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/stores/rfqs/rfq1/recommend', { quoteId: 'q1', justification: 'Cheapest and good', expectedAt: null }, { _silent: true }));
    expect(toast.toast.success).toHaveBeenCalledWith('Ordered from Parts Ltd: PO-2026-00001 raised');
    expect(await screen.findByText(/Awarded to Parts Ltd: PO-2026-00001. Why: Cheapest and good/)).toBeInTheDocument();
  });

  it('sends any other choice for approval, and shows approvers the recommendation with their buttons', async () => {
    const pending = rfq({
      status: 'PENDING_APPROVAL', recommendation: { quoteId: 'q2', justification: 'Delivers in 2 days; trucks are off the road' },
      approval: { actionPath: '/approvals/award/rfq1', reasonText: ['not the best-scored quote'], done: 0, total: 1, canAct: true, yourTurn: true, approvals: [],
        levels: [{ step: 1, label: 'General Manager', done: false }], waitingFor: { step: 1, label: 'General Manager', people: [{ id: 'gm', name: 'Gabriel G' }] } },
    });
    http.post.mockResolvedValue({ data: { data: { rfq: pending, order: null, approvalNeeded: true, reasons: ['NOT_BEST'] } } });
    wrap(<RfqDrawer rfq={rfq()} canBuy onClose={vi.fn()} onChanged={vi.fn()} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Recommend' })[1]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/goes to management for approval first: it is not the best-scored quote and it costs more than the approved TZS 2,000/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/Why this supplier/), { target: { value: 'Delivers in 2 days; trucks are off the road' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(toast.toast.success).toHaveBeenCalledWith('Spares Co recommended: sent for approval'));
    expect(await screen.findByText('Recommended: Spares Co, TZS 2,120')).toBeInTheDocument();
    expect(screen.getByText(/Needs management approval: not the best-scored quote/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Recommend' })).not.toBeInTheDocument();
  });

  it('attaches a proforma to a supplier\'s quote', async () => {
    http.post.mockResolvedValue({ data: { data: rfq() } });
    wrap(<RfqDrawer rfq={rfq()} canBuy onClose={vi.fn()} onChanged={vi.fn()} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Attach' })[1]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Proforma invoice' }));
    fireEvent.change(screen.getByLabelText('Attach a supplier document'), { target: { files: [new File(['x'], 'pf.pdf', { type: 'application/pdf' })] } });
    await waitFor(() => expect(http.post).toHaveBeenCalled());
    expect(http.post.mock.calls[0][0]).toBe('/stores/rfqs/rfq1/quotes/q2/documents');
    expect(http.post.mock.calls[0][1].get('docType')).toBe('PROFORMA');
  });

  it('records a supplier\'s prices, with lines they cannot supply', async () => {
    http.put.mockResolvedValue({ data: { data: rfq() } });
    wrap(<RfqDrawer rfq={rfq()} canBuy onClose={vi.fn()} onChanged={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Record quote' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Brake pad unit price'), { target: { value: '85' } });
    fireEvent.click(within(dialog).getAllByLabelText("Can't supply")[1]);
    fireEvent.change(within(dialog).getByLabelText('Delivery (days)'), { target: { value: '1' } });
    expect(within(dialog).getByText('Quote total: TZS 680')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save quote' }));
    await waitFor(() => expect(http.put).toHaveBeenCalledWith('/stores/rfqs/rfq1/quotes/q3', expect.objectContaining({
      deliveryDays: '1', lines: [{ rfqLineId: 'l1', available: true, unitCost: 85 }, { rfqLineId: 'l2', available: false, unitCost: null }],
    }), { _silent: true }));
  });

  it('records the supplier\'s payment terms as structured terms', async () => {
    http.put.mockResolvedValue({ data: { data: rfq() } });
    wrap(<RfqDrawer rfq={rfq()} canBuy onClose={vi.fn()} onChanged={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Record quote' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Brake pad unit price'), { target: { value: '85' } });
    fireEvent.mouseDown(within(dialog).getByLabelText('Payment terms'));
    fireEvent.click(await screen.findByRole('option', { name: 'Credit after delivery' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '60 days' }));
    expect(within(dialog).getByText('60 days credit after delivery')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save quote' }));
    await waitFor(() => expect(http.put).toHaveBeenCalledWith('/stores/rfqs/rfq1/quotes/q3', expect.objectContaining({ paymentPlan: { type: 'CREDIT', creditDays: 60 } }), { _silent: true }));
  });

  it('sends an approved requisition out to suppliers from the register (never blocked ones) and others typed in', async () => {
    http.post.mockResolvedValue({ data: { data: { number: 'RFQ-2026-00002' } } });
    const onDone = vi.fn();
    wrap(<NewRfqDialog pr={{ id: 'pr1', number: 'PRQ-2026-00001', lines: [{ id: 'pl1', description: 'Brake pad', unit: 'pcs', remaining: 8 }] }} onClose={vi.fn()} onDone={onDone} />);
    expect(screen.getByText(/still to order: 8 pcs Brake pad/)).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByLabelText('Suppliers from the register'));
    expect(screen.queryByRole('option', { name: /Bad Spares/ })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('option', { name: /Parts Ltd/ }));
    fireEvent.change(screen.getByLabelText('Or a supplier not in the register'), { target: { value: 'Corner Shop' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create request' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/stores/rfqs', { requisitionId: 'pr1', dueAt: null, notes: null, suppliers: [{ vendorId: 'v1' }, { supplierName: 'Corner Shop' }] }, { _silent: true }));
    expect(onDone).toHaveBeenCalled();
  });
});
