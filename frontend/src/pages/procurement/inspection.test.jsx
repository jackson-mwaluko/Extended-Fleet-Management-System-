import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
const blob = vi.hoisted(() => ({ fetchBlobUrl: vi.fn(async (url) => `blob:${url}`) }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null, fetchBlobUrl: blob.fetchBlobUrl }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: () => ({ data: undefined, loading: false, error: '', refresh: vi.fn() }) }));
const toast = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => toast }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'k', role: 'STORE_KEEPER' } }) }));

const { PurchaseOrderDrawer, acceptedOf } = await import('../workshop/ProcurementParts.jsx');
const { default: BillMatchDialog } = await import('../finance/BillMatchDialog.jsx');
const wrap = (ui) => render(<MemoryRouter><ThemeProvider theme={buildTheme('light')}>{ui}</ThemeProvider></MemoryRouter>);

const po = (over = {}) => ({
  id: 'po1', number: 'PO-2026-00001', status: 'ISSUED', supplierName: 'Parts Ltd', currency: 'TZS', total: 10000, outstandingValue: 10000, issuedAt: '2026-12-01',
  lines: [{ id: 'ol1', description: 'Brake pad', unit: 'pcs', itemId: 'pad', quantity: 10, receivedQty: 0, due: 10, unitCost: 1000 }],
  receipts: [], ...over,
});

beforeEach(() => { vi.clearAllMocks(); http.post.mockResolvedValue({ data: { data: {} } }); });

describe('receiving with inspection', () => {
  it('works out what is accepted from what was delivered and rejected', () => {
    expect(acceptedOf({ qty: { a: '10' }, rej: { a: { qty: '3' } } }, 'a')).toBe(7);
    expect(acceptedOf({ qty: { a: '2' }, rej: { a: { qty: '5' } } }, 'a')).toBe(0);
  });

  it('records what was delivered, what was rejected and why, and says the rejected stay due', async () => {
    wrap(<PurchaseOrderDrawer po={po()} can={{ receive: true, buy: true }} onClose={() => {}} onChanged={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Receive goods' }));
    fireEvent.change(screen.getByLabelText('Rejected'), { target: { value: '2' } });
    expect(screen.getByText('Accepted 8 pcs')).toBeInTheDocument();
    const record = screen.getByRole('button', { name: 'Record goods received' });
    expect(record).toBeDisabled(); // a reason is needed
    fireEvent.mouseDown(screen.getByLabelText('Why rejected'));
    fireEvent.click(await screen.findByRole('option', { name: 'Damaged' }));
    fireEvent.change(screen.getByLabelText('Details (optional)'), { target: { value: 'crushed boxes' } });
    fireEvent.change(screen.getByLabelText('Inspection notes'), { target: { value: 'Counted and checked' } });
    expect(screen.getByText(/Rejected goods stay due on the order/)).toBeInTheDocument();
    fireEvent.click(record);
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/stores/purchase-orders/po1/receive', {
      lines: [{ orderLineId: 'ol1', quantity: 10, rejectedQty: 2, rejectReason: 'DAMAGED', rejectNote: 'crushed boxes' }],
      supplierRef: null, notes: null, inspectionNotes: 'Counted and checked',
    }));
  });

  it('will not accept more than is due, even when more was delivered', () => {
    wrap(<PurchaseOrderDrawer po={po({ lines: [{ ...po().lines[0], receivedQty: 8, due: 2 }] })} can={{ receive: true }} onClose={() => {}} onChanged={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Receive goods' }));
    fireEvent.change(screen.getByLabelText('Delivered'), { target: { value: '4' } });
    expect(screen.getByText('Accepted 4 pcs: only 2 is due')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Record goods received' })).toBeDisabled();
  });

  it('shows the inspection on each receipt and records rejected goods as returned', async () => {
    const receipts = [{ id: 'g1', number: 'GRN-2026-00001', receivedAt: '2026-12-10', value: 8000, currency: 'TZS', inspectionStatus: 'PARTIAL', inspectionNotes: 'Two boxes crushed',
      lines: [{ id: 'gl1', orderLineId: 'ol1', quantity: 8, rejectedQty: 2, rejectReason: 'Damaged: crushed boxes', returnStatus: 'TO_RETURN' }] }];
    wrap(<PurchaseOrderDrawer po={po({ status: 'PARTIALLY_RECEIVED', receipts })} can={{ receive: true }} onClose={() => {}} onChanged={() => {}} />);
    expect(screen.getByText('Part rejected')).toBeInTheDocument();
    expect(screen.getByText('2 Brake pad rejected: Damaged: crushed boxes · to return to the supplier')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Returned to supplier' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Return note or collection reference'), { target: { value: 'RN-55' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Record return' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/stores/goods-receipts/g1/returned', { reference: 'RN-55' }));
  });
});

describe('printing the order', () => {
  it('opens the order as a PO or an LPO PDF in a new tab', async () => {
    const tab = { location: { href: '' }, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(tab);
    wrap(<PurchaseOrderDrawer po={po()} can={{ receive: true }} onClose={() => {}} onChanged={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Print LPO' }));
    await waitFor(() => expect(tab.location.href).toBe('blob:/stores/purchase-orders/po1/pdf?kind=LPO'));
    fireEvent.click(screen.getByRole('button', { name: 'Print PO' }));
    await waitFor(() => expect(blob.fetchBlobUrl).toHaveBeenLastCalledWith('/stores/purchase-orders/po1/pdf?kind=PO'));
    expect(open).toHaveBeenCalledWith('', '_blank');
    open.mockRestore();
  });
});

describe('verifying a supplier bill', () => {
  const bill = { id: 'b1', number: 'BILL-1', supplierName: 'Parts Ltd', supplierInvoiceNo: 'INV-9', amount: 10000, currency: 'TZS', purchaseOrderRef: 'PO-2026-00001' };

  it('verifies a bill that matches the order and the goods accepted', async () => {
    http.get.mockResolvedValue({ data: { data: { status: 'MATCHED', tolerancePct: 2, canOverride: false, checks: [
      { key: 'ORDER', ok: true, text: 'Within the order (TZS 8,000 of TZS 10,000)' }, { key: 'RECEIPT', ok: true, text: 'Matches the goods accepted (TZS 8,000)' },
    ] } } });
    const onDone = vi.fn();
    wrap(<BillMatchDialog bill={{ ...bill, amount: 8000 }} onClose={() => {}} onDone={onDone} />);
    expect(await screen.findByText(/Three-way match: the bill agrees/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Verify bill' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/finance/bills/b1/verify', { goodsReceived: true }, { _silent: true }));
    expect(onDone).toHaveBeenCalled();
  });

  it('needs a Finance Manager’s reason to verify a bill that does not match', async () => {
    const result = { status: 'VARIANCE', tolerancePct: 2, checks: [{ key: 'ORDER', ok: true, text: 'Within the order' }, { key: 'RECEIPT', ok: false, text: 'TZS 2,000 more than the goods accepted (TZS 8,000)' }] };
    http.get.mockResolvedValueOnce({ data: { data: { ...result, canOverride: false } } });
    const { unmount } = wrap(<BillMatchDialog bill={bill} onClose={() => {}} />);
    expect(await screen.findByText('TZS 2,000 more than the goods accepted (TZS 8,000)')).toBeInTheDocument();
    expect(screen.getByText(/a Finance Manager can verify it with a reason/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Verify anyway' })).toBeDisabled();
    unmount();
    http.get.mockResolvedValueOnce({ data: { data: { ...result, canOverride: true } } });
    wrap(<BillMatchDialog bill={bill} onClose={() => {}} />);
    fireEvent.change(await screen.findByLabelText(/Why verify it anyway/), { target: { value: 'Freight agreed with Procurement' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify anyway' }));
    await waitFor(() => expect(http.post).toHaveBeenCalledWith('/finance/bills/b1/verify', { goodsReceived: true, matchOverrideReason: 'Freight agreed with Procurement' }, { _silent: true }));
  });
});
