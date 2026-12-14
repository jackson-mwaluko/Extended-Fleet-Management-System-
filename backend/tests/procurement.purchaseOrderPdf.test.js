import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

// The purchase order (PO) and Local Purchase Order (LPO) on the company letterhead.
vi.mock('../src/config/prisma.js', () => ({ default: {}, prisma: {} }));
const P = await import('../src/services/procurement/purchaseOrderPdf.service.js');

const data = (lines = 3) => ({
  po: {
    number: 'PO-2026-00012', status: 'ISSUED', supplierName: 'Mwanza Spares & Tyres Ltd', currency: 'TZS', total: 0, issuedAt: new Date('2026-12-14'), expectedAt: new Date('2026-12-21'),
    notes: 'Deliver to the main gate between 08:00 and 16:00. Call the store keeper on arrival.',
    paymentPlan: { type: 'INSTALMENTS', milestones: [{ label: 'Deposit', pct: 30, trigger: 'ON_ORDER' }, { label: 'On delivery', pct: 40, trigger: 'ON_DELIVERY' }, { label: 'Balance', pct: 30, trigger: 'AFTER_DELIVERY', days: 30 }] },
    lines: Array.from({ length: lines }, (_, i) => ({ description: i % 7 === 3 ? 'Heavy-duty brake chamber assembly, type 30/30, with long-stroke push rod and mounting hardware' : `Item ${i + 1}: brake pad set, front axle`, quantity: (i % 4) + 1, unit: 'pcs', unitCost: 45000 + i * 1000 })),
  },
  brand: { company: { name: 'Northern Corridor Logistics & Haulage Company Limited', telephone: '+255 22 211 0000', email: 'procurement@example.com', website: 'example.com' }, brand: { primary: '0A3AA9' }, addressLines: ['Plot 12, Nyerere Road', 'P.O. Box 1234', 'Dar es Salaam, Tanzania'] },
  settings: { invoiceTin: '123-456-789' }, logo: null, stamp: null,
  warehouse: { name: 'Main Store', location: 'Kurasini yard' }, pr: { number: 'PRQ-2026-00031', department: 'Workshop' },
  supplier: { name: 'Mwanza Spares & Tyres Ltd', address: 'Nyakato Industrial Area, Mwanza', tin: '987-654-321', phone: '+255 28 250 0000', email: 'sales@example.com' },
  preparedBy: { name: 'Ben Kimaro', title: 'Procurement Officer', at: new Date('2026-12-14') },
  approvedBy: [{ name: 'Fatma Ali', title: 'Finance Manager', at: new Date('2026-12-13'), what: 'Purchase approved' }],
});
const withTotal = (d) => { d.po.total = d.po.lines.reduce((t, l) => t + l.quantity * l.unitCost, 0); return d; };

describe('purchase order PDF', () => {
  it('numbers an LPO under the order’s own sequence', () => {
    expect(P.documentNumber('PO-2026-00012', 'LPO')).toBe('LPO-2026-00012');
    expect(P.documentNumber('PO-2026-00012', 'PO')).toBe('PO-2026-00012');
  });

  it('prints the standard conditions, or the company’s own, with the LPO’s validity from settings', () => {
    expect(P.conditionsFor('LPO').at(-1)).toBe('This Local Purchase Order is valid for 30 days from the date of issue.');
    expect(P.conditionsFor('LPO')[0]).toMatch(/Quote this LPO number/);
    expect(P.conditionsFor('PO')[0]).toMatch(/Quote this order number/);
    expect(P.conditionsFor('PO').some((c) => /valid for/.test(c))).toBe(false);
    const own = ['Deliver to the main gate only.', 'Quote this order number on the invoice.'];
    expect(P.conditionsFor('PO', { conditions: own })).toEqual(own);
    expect(P.conditionsFor('LPO', { conditions: own, validDays: 14 })).toEqual(['Deliver to the main gate only.', 'Quote this LPO number on the invoice.', 'This Local Purchase Order is valid for 14 days from the date of issue.']);
    expect(P.conditionsFor('LPO', { conditions: [], validDays: 1 }).at(-1)).toBe('This Local Purchase Order is valid for 1 day from the date of issue.');
  });

  it('renders a PO and an LPO, running long orders onto more pages', async () => {
    const po = await P.renderPurchaseOrderPdf(withTotal(data(3)), { kind: 'PO', compress: false });
    expect(po.subarray(0, 5).toString()).toBe('%PDF-');
    const lpo = await P.renderPurchaseOrderPdf(withTotal(data(40)), { kind: 'LPO', compress: false });
    expect((lpo.toString('latin1').match(/\/Type \/Page\b/g) || []).length).toBeGreaterThan(1);
    if (process.env.PO_PDF_OUT) { fs.writeFileSync(`${process.env.PO_PDF_OUT}/sample-PO.pdf`, po); fs.writeFileSync(`${process.env.PO_PDF_OUT}/sample-LPO.pdf`, lpo); }
  });
});
