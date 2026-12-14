import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// The new Stores & Procurement screens follow the Text size setting, with the shared sizes.
globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const data = vi.hoisted(() => ({ byUrl: {} }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: (url) => ({ data: data.byUrl[url], loading: false, error: '', refresh: vi.fn() }) }));
vi.mock('../../api/client.js', () => ({ api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn() }, getActingCompany: () => null }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../components/ai/AiAssistant.jsx', () => ({ askAi: vi.fn() }));

import { textAtScales, textSizeProblems, unsizedText } from '../../theme/textScaleProbe.jsx';

const { default: StoresDashboard } = await import('./StoresDashboard.jsx');
const { default: StoresAnalytics } = await import('./StoresAnalytics.jsx');
const { SuppliersPanel, QuotationsPanel, RfqDrawer } = await import('./Sourcing.jsx');
const { fireEvent } = await import('@testing-library/react');

data.byUrl = {
  '/stores/dashboard': {
    currency: 'TZS', months: 6, purchaseOrders: { thisMonth: 36, lastMonth: 32, changePct: 12.5 },
    inventory: { value: 485760000, valueThen: 448000000, changePct: 8.4, itemsInStock: 1842, items: 1860 },
    status: { inStock: 1824, atReorder: 14, outOfStock: 4 }, pending: { total: 7, awaitingApproval: 4, toOrder: 3 },
    spend: { total: 196400000, unconvertedOrders: 1, trend: [{ month: '2026-11', value: 150000000 }, { month: '2026-12', value: 196400000 }], byCategory: [{ key: 'PARTS', label: 'Spare parts', value: 82000000, sharePct: 42 }] },
    recentOrders: [{ id: 'o1', number: 'PO-2026-0145', supplier: 'Core Parts Ltd', description: 'Brake pads', total: 24500000, currency: 'TZS', status: 'ISSUED', late: true }],
  },
  '/stores/analytics': {
    currency: 'TZS', period: { from: '2026-06-17', to: '2026-12-14', days: 180 }, rules: { slowDays: 90, deadDays: 180, leadDays: 7, safetyDays: 7, coverDays: 30 },
    stockValue: 5000000, outNow: 1, tiedUp: { slow: 200000, dead: 750000 }, truncated: false,
    usage: { total: 1585000, byMonth: [{ month: '2026-12', value: 685000 }], byTruck: [{ key: 'v1', label: 'T 100 AAA', value: 900000 }], byDepartment: [{ key: 'd', label: 'Workshop jobs', value: 900000 }], byItem: [{ key: 'pad', label: 'Brake pad', sku: 'BP', unit: 'pcs', qty: 4, issues: 1, value: 1000000, class: 'A' }] },
    abc: [{ class: 'A', items: 1, value: 1000000, sharePct: 63.1 }],
    stockOuts: [{ itemId: 'pad', name: 'Brake pad', times: 2, daysOut: 20, outNow: true, class: 'A' }],
    deadStock: [{ itemId: 'old', name: 'Old gasket', quantity: 3, unit: 'pcs', idleDays: null, value: 750000 }],
    slowMoving: [{ itemId: 'belt', name: 'Fan belt', quantity: 2, unit: 'pcs', idleDays: 120, value: 200000 }],
    reorder: [{ itemId: 'oil', name: 'Engine oil', unit: 'L', free: 5, dailyUse: 1, daysOfCover: 5, reorderLevel: 4, suggestedLevel: 14, suggestedOrderQty: 30, verdict: 'RAISE', levelFromStores: false }],
  },
  '/stores/suppliers': {
    canManage: true, statuses: ['ACTIVE', 'ON_HOLD', 'BLOCKED'], categories: [{ value: 'PARTS', label: 'Spare parts' }],
    suppliers: [{ id: 'v1', name: 'Parts Ltd', phone: '0700', status: 'ACTIVE', profile: { categories: ['PARTS'], paymentTerms: '30 days', leadTimeDays: 3 }, performance: { orders: 4, onTimePct: 75, onTimeBasis: 4, fillRatePct: 96, avgLeadDays: 3.5, spend: { TZS: 1200000 }, quotesReceived: 3, quotesWon: 2 } }],
    unregistered: [{ name: 'Corner Shop' }],
  },
  '/stores/rfqs': [{ id: 'rfq1', number: 'RFQ-2026-00001', title: 'Brake service', status: 'OPEN', currency: 'TZS', requisition: { number: 'PRQ-1' }, dueAt: '2026-12-20', comparison: { lines: [], quotes: [{ id: 'q1', supplierName: 'Parts Ltd', status: 'RECEIVED', total: 1800 }], recommendedQuoteId: 'q1', lowest: {} } }],
};

const check = async (el, waitText, opts = {}, after = null) => {
  const ready = async () => { await screen.findAllByText(waitText); if (after) await after(); await new Promise((r) => setTimeout(r, 50)); };
  const lists = await textAtScales(el, ready, undefined, opts);
  const [normal] = await textAtScales(el, ready, [1], opts);
  return [...textSizeProblems(lists), ...unsizedText(normal)];
};

describe('Stores & Procurement text size', () => {
  it('dashboard', async () => { expect(await check(<StoresDashboard can={{ buy: true, request: true, operate: true }} onOpen={() => {}} />, 'Core Parts Ltd')).toEqual([]); }, 30000);
  it('usage and control', async () => { expect(await check(<StoresAnalytics canManage />, 'Old gasket')).toEqual([]); }, 30000);
  it('suppliers', async () => { expect(await check(<SuppliersPanel />, 'Parts Ltd')).toEqual([]); }, 30000);
  it('quotations', async () => { expect(await check(<QuotationsPanel canBuy />, 'RFQ-2026-00001')).toEqual([]); }, 30000);
  it('a request for quotation with scores, documents and a recommendation waiting for approval', async () => {
    const q = (id, supplierName, total, extra) => ({ id, supplierName, status: 'RECEIVED', total, prices: { l1: total / 2 }, pricedLines: 1, complete: true, deliveryDays: 3, paymentTerms: '30 days', warrantyMonths: 12, qualityScore: 4, documents: [{ name: 'pf.pdf', url: '/f/pf.pdf', docType: 'PROFORMA' }], ...extra });
    const rfq = {
      id: 'rfq1', number: 'RFQ-2026-00001', title: 'Brakes', status: 'PENDING_APPROVAL', currency: 'TZS', requisition: { number: 'PRQ-1', estimatedTotal: 2000, categoryLabel: 'Spare parts' },
      comparison: { lines: [{ id: 'l1', description: 'Brake pad', unit: 'pcs', quantity: 2 }], quotes: [q('q1', 'Parts Ltd', 1800), q('q2', 'Spares Co', 2120)], lowest: { l1: 900 }, cheapestPossible: 1800 },
      evaluation: { weights: { price: 50, quality: 20, delivery: 15, warranty: 10, terms: 5 }, bestQuoteId: 'q1', rows: [{ quoteId: 'q1', score: 90, rank: 1, scores: { price: 100, quality: 80, delivery: 100, warranty: 100, terms: 100 } }, { quoteId: 'q2', score: 80, rank: 2, scores: { price: 85, quality: 80, delivery: 100, warranty: 100, terms: 100 } }] },
      criteria: { price: 'Price', quality: 'Quality', delivery: 'Delivery time', warranty: 'Warranty', terms: 'Payment terms' }, documentTypes: { QUOTATION: 'Quotation', PROFORMA: 'Proforma invoice' },
      recommendation: { quoteId: 'q2', justification: 'Delivers faster' },
      approval: { actionPath: '/approvals/award/rfq1', reasonText: ['not the best-scored quote'], done: 0, total: 1, canAct: true, approvals: [], levels: [{ step: 1, label: 'General Manager', done: false }], waitingFor: { step: 1, label: 'General Manager', people: [{ id: 'gm', name: 'Gabriel G' }] }, waitingSince: '2026-12-14' },
    };
    expect(await check(<RfqDrawer rfq={rfq} canBuy onClose={() => {}} />, 'Delivers faster', { portals: true })).toEqual([]);
  }, 30000);

  it('the recommendation form', async () => {
    const rfq = {
      id: 'rfq1', number: 'RFQ-2026-00001', title: 'Brakes', status: 'OPEN', currency: 'TZS', requisition: { number: 'PRQ-1', estimatedTotal: 2000 },
      comparison: { lines: [{ id: 'l1', description: 'Brake pad', unit: 'pcs', quantity: 2 }], quotes: [{ id: 'q1', supplierName: 'Parts Ltd', status: 'RECEIVED', total: 1800, prices: { l1: 900 }, pricedLines: 1, complete: true, deliveryDays: 3, documents: [] }], lowest: { l1: 900 }, cheapestPossible: 1800 },
      evaluation: { weights: { price: 100 }, bestQuoteId: 'q1', rows: [{ quoteId: 'q1', score: 100, rank: 1, scores: { price: 100 } }] }, criteria: { price: 'Price' }, documentTypes: {},
    };
    expect(await check(<RfqDrawer rfq={rfq} canBuy onClose={() => {}} />, 'Brake pad', { portals: true }, async () => {
      if (!screen.queryByText('Recommend Parts Ltd')) fireEvent.click(screen.getByRole('button', { name: 'Recommend' }));
      await screen.findByText('Recommend Parts Ltd');
    })).toEqual([]);
  }, 30000);
});
