import { screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// The payment terms editor and Finance's supplier obligations follow the Text size setting.
const data = vi.hoisted(() => ({ byUrl: {} }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: (url) => ({ data: data.byUrl[url], loading: false, error: '', refresh: vi.fn() }) }));
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(), post: vi.fn() }, getActingCompany: () => null }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));

import { textAtScales, textSizeProblems, unsizedText } from '../../theme/textScaleProbe.jsx';

const { PaymentPlanEditor } = await import('./PaymentPlanParts.jsx');
const { default: SupplierObligations } = await import('../finance/SupplierObligations.jsx');

const rows = [{
  orderId: 'po1', number: 'PO-2026-00001', supplierName: 'Parts Ltd', status: 'RECEIVED', currency: 'TZS', terms: '30% advance, balance 30 days after delivery',
  total: 1000, paid: 300, outstanding: 700, overdue: 100, advancePaid: 300, advanceApplied: 0, toRecover: 0, bills: [{ id: 'b1', number: 'BILL-1', amount: 1000, amountPaid: 300 }],
  rows: [
    { label: '30% advance', kind: 'ADVANCE', amount: 300, paid: 300, outstanding: 0, status: 'PAID', dueDate: '2026-12-01', request: { id: 'r1', number: 'PMT-1', status: 'PAID' } },
    { label: 'Balance 30 days after delivery', kind: 'BILL', amount: 700, paid: 0, outstanding: 700, status: 'BILLED', dueDate: '2027-01-04' },
  ],
  nextDue: { label: 'Balance 30 days after delivery', status: 'BILLED', dueDate: '2027-01-04' }, requisition: { id: 'pr1', number: 'PRQ-1', department: 'SHEQ' },
}];
data.byUrl['/finance/payables/supplier-obligations'] = { rows, totals: { TZS: { outstanding: 700, overdue: 100, advancePaid: 300, toRecover: 0, orders: 1 } } };

const check = async (el, waitText, opts = {}, after = null) => {
  const ready = async () => { await screen.findAllByText(waitText); if (after) await after(); await new Promise((r) => setTimeout(r, 50)); };
  const lists = await textAtScales(el, ready, undefined, opts);
  const [normal] = await textAtScales(el, ready, [1], opts);
  return [...textSizeProblems(lists), ...unsizedText(normal)];
};
const plan = { type: 'INSTALMENTS', milestones: [{ label: 'Deposit', pct: 30, trigger: 'ON_ORDER' }, { pct: 40, trigger: 'ON_DATE', date: '2027-01-10' }, { pct: 30, trigger: 'AFTER_DELIVERY', days: 30 }] };

describe('Payment terms text size', () => {
  it('the terms editor', async () => {
    expect(await check(<PaymentPlanEditor value={plan} onChange={() => {}} total={1000} currency="TZS" />, /Instalments:/)).toEqual([]);
  }, 30000);
  it('supplier obligations', async () => {
    expect(await check(<SupplierObligations />, 'PO-2026-00001')).toEqual([]);
  }, 30000);
  it('an order’s obligations panel', async () => {
    expect(await check(<SupplierObligations />, 'PO-2026-00001', { portals: true }, async () => {
      if (!screen.queryByText('Schedule')) fireEvent.click(screen.getByText('PO-2026-00001'));
      await screen.findByText('Schedule');
    })).toEqual([]);
  }, 30000);
});
