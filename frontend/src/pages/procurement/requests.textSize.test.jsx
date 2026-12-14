import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// The purchase request pages follow the Text size setting, with the shared sizes.
globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const data = vi.hoisted(() => ({ byUrl: {} }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: (url) => ({ data: data.byUrl[url], loading: false, error: '', refresh: vi.fn() }) }));
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));

import { textAtScales, textSizeProblems, unsizedText } from '../../theme/textScaleProbe.jsx';

const { NewPurchaseRequestDialog, RequestDrawer } = await import('./RequestParts.jsx');
const { default: RequestQueue } = await import('./RequestQueue.jsx');
const { default: MyPurchaseRequests } = await import('./MyPurchaseRequests.jsx');

const lane = (status, label, tone = 'default') => ({ status, label, tone });
const request = {
  id: 'pr1', number: 'PRQ-2026-00001', status: 'ORDERED', category: 'PPE', categoryLabel: 'PPE & safety', urgency: 'URGENT', currency: 'TZS', estimatedTotal: 1000,
  createdAt: '2026-12-10', neededBy: '2026-12-20', department: 'SHEQ', departmentLabel: 'SHEQ', source: { label: 'Stores requisition MR-7', link: '/stores/requisitions' },
  requestedByName: 'Asha M', officerId: 'b', officerName: 'Ben K', justification: 'Boots for the new loaders',
  lines: [{ id: 'l1', description: 'Safety boots', unit: 'pairs', quantity: 10, estUnitCost: 100, inStock: 12 }, { id: 'l2', description: 'Gloves', unit: 'pairs', quantity: 10, estUnitCost: 10, inStock: null }],
  orders: [{ id: 'o1', number: 'PO-1', supplierName: 'Safe Ltd', total: 1000, currency: 'TZS', expectedAt: '2026-12-12' }],
  tracker: {
    stage: 'DELIVERY', delayed: true, progressPct: 40, approval: lane('APPROVED', 'Approved', 'success'), procurement: lane('ORDERED', 'Ordered (PO-1)', 'success'),
    delivery: lane('AWAITING', 'Expected 2026-12-12', 'error'), payment: lane('NOT_DUE', 'Not due yet'), issuance: lane('NOT_YET', 'Not yet'), next: { action: 'Chase the late delivery', who: 'STORES' },
  },
  timeline: [
    { id: 'e1', kind: 'EVENT', action: 'ASSIGNED', at: '2026-12-11', by: 'Ben K', text: 'Ben K' },
    { id: 'c1', kind: 'DOCUMENT', at: '2026-12-12', by: 'Ben K', text: 'Proforma invoice: pf.pdf', attachments: [{ name: 'pf.pdf', url: '/files/pf.pdf' }] },
  ],
  can: { assign: true, comment: true, confirmReceipt: true },
};
data.byUrl = {
  '/procurement/meta': { departments: [{ value: 'SHEQ', label: 'SHEQ' }], categories: [{ value: 'OTHER', label: 'Other' }], documentTypes: [{ value: 'QUOTATION', label: 'Quotation' }], myDepartment: 'SHEQ' },
  '/procurement/queue': [request],
  '/procurement/requests/mine': [request],
};
http.get.mockResolvedValue({ data: { data: request } });

const check = async (el, waitText, opts = {}) => {
  const ready = async () => { await screen.findAllByText(waitText); await new Promise((r) => setTimeout(r, 50)); };
  const lists = await textAtScales(el, ready, undefined, opts);
  const [normal] = await textAtScales(el, ready, [1], opts);
  return [...textSizeProblems(lists), ...unsizedText(normal)];
};

describe('Purchase request text size', () => {
  it('request queue', async () => { expect(await check(<RequestQueue />, 'PRQ-2026-00001')).toEqual([]); }, 30000);
  it('my purchase requests', async () => { expect(await check(<MyPurchaseRequests />, 'PRQ-2026-00001')).toEqual([]); }, 30000);
  it('one request', async () => { expect(await check(<RequestDrawer id="pr1" onClose={() => {}} />, 'Officer assigned', { portals: true })).toEqual([]); }, 30000);
  it('new request form', async () => { expect(await check(<NewPurchaseRequestDialog meta={data.byUrl['/procurement/meta']} onClose={() => {}} onDone={() => {}} />, 'New purchase request', { portals: true })).toEqual([]); }, 30000);
});
