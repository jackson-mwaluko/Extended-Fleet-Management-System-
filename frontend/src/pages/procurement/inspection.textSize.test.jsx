import { screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// Receiving with inspection and verifying a bill follow the Text size setting.
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: () => ({ data: undefined, loading: false, error: '', refresh: vi.fn() }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'k', role: 'STORE_KEEPER' } }) }));

import { textAtScales, textSizeProblems, unsizedText } from '../../theme/textScaleProbe.jsx';

const { PurchaseOrderDrawer } = await import('../workshop/ProcurementParts.jsx');
const { default: BillMatchDialog } = await import('../finance/BillMatchDialog.jsx');

http.get.mockResolvedValue({ data: { data: { status: 'VARIANCE', tolerancePct: 2, canOverride: true, checks: [
  { key: 'ORDER', ok: true, text: 'Within the order (TZS 8,000 of TZS 10,000)' }, { key: 'RECEIPT', ok: false, text: 'TZS 2,000 more than the goods accepted (TZS 8,000)' },
] } } });
const po = {
  id: 'po1', number: 'PO-2026-00001', status: 'PARTIALLY_RECEIVED', supplierName: 'Parts Ltd', currency: 'TZS', total: 10000, outstandingValue: 2000, issuedAt: '2026-12-01',
  lines: [{ id: 'ol1', description: 'Brake pad', unit: 'pcs', itemId: 'pad', quantity: 10, receivedQty: 8, due: 2, unitCost: 1000 }],
  receipts: [{ id: 'g1', number: 'GRN-2026-00001', receivedAt: '2026-12-10', value: 8000, currency: 'TZS', inspectionStatus: 'PARTIAL', inspectionNotes: 'Two boxes crushed',
    lines: [{ id: 'gl1', orderLineId: 'ol1', quantity: 8, rejectedQty: 2, rejectReason: 'Damaged', returnStatus: 'TO_RETURN' }] }],
};

const check = async (el, waitText, opts = {}, after = null) => {
  const ready = async () => { await screen.findAllByText(waitText); if (after) await after(); await new Promise((r) => setTimeout(r, 50)); };
  const lists = await textAtScales(el, ready, undefined, opts);
  const [normal] = await textAtScales(el, ready, [1], opts);
  return [...textSizeProblems(lists), ...unsizedText(normal)];
};

describe('Inspection and matching text size', () => {
  it('verifying a bill', async () => {
    expect(await check(<BillMatchDialog bill={{ id: 'b1', number: 'BILL-1', supplierName: 'Parts Ltd', amount: 10000, currency: 'TZS', purchaseOrderRef: 'PO-1' }} onClose={() => {}} />, /more than the goods accepted/, { portals: true })).toEqual([]);
  }, 30000);
  it('receiving with inspection', async () => {
    expect(await check(<PurchaseOrderDrawer po={po} can={{ receive: true }} onClose={() => {}} onChanged={() => {}} />, 'Part rejected', { portals: true }, async () => {
      if (!screen.queryByLabelText('Inspection notes')) fireEvent.click(screen.getByRole('button', { name: 'Receive goods' }));
      fireEvent.change(screen.getByLabelText('Rejected'), { target: { value: '1' } });
      await screen.findByLabelText('Why rejected');
    })).toEqual([]);
  }, 30000);
});
