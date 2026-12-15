import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * ICT ↔ Finance phase 2: subscription renewals go to Finance as payment requests;
 * paying one moves the subscription on a billing cycle, reversing it moves it back;
 * auto-renewing subscriptions are raised by the daily sweep; ICT spend adds up.
 */
const P = vi.hoisted(() => ({}));
const pay = vi.hoisted(() => ({
  createPaymentRequest: vi.fn(async (input) => ({ id: 'pay1', number: 'PR-2026-00009', status: 'SUBMITTED', ...input })),
  cancelPaymentRequest: vi.fn(async () => ({ status: 'CANCELLED' })),
}));
const sent = vi.hoisted(() => []);
vi.mock('../src/config/prisma.js', () => ({ default: P }));
vi.mock('../src/services/payments/paymentRequest.service.js', () => pay);
vi.mock('../src/services/notification.service.js', () => ({ notify: vi.fn(async (n) => { sent.push(n); }) }));
vi.mock('../src/services/approvals/chain.service.js', () => ({ companyUsers: vi.fn(async (_c, roles) => (roles.includes('ICT_ADMIN') ? [{ id: 'u-ict', role: 'ICT_ADMIN' }] : [])) }));

const svc = await import('../src/services/ict/renewals.service.js');
const ictAdmin = { id: 'u-ict', role: 'ICT_ADMIN' };
const sub = (over = {}) => ({
  id: 's1', companyId: 'c1', name: 'Microsoft 365 Business', type: 'MICROSOFT_365', provider: 'Microsoft', seats: 25, cost: 7500000,
  billingCycle: 'ANNUAL', renewalDate: new Date('2027-01-10T00:00:00Z'), expiryDate: null, reminderDaysBefore: 30, autoRenew: false,
  status: 'EXPIRING_SOON', updatedAt: new Date('2026-12-01'), vendor: { id: 'v1', name: 'Cloud Partners Ltd' }, ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  sent.length = 0;
  for (const k of Object.keys(P)) delete P[k];
  P.subscription = { findUnique: vi.fn(async () => sub()), updateMany: vi.fn(async () => ({ count: 1 })), update: vi.fn(async ({ data }) => ({ ...sub(), ...data })), findMany: vi.fn(async () => []) };
  P.paymentRequest = { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []) };
});

describe('renewal rules', () => {
  it('moves the date on one billing cycle', () => {
    const d = new Date('2027-01-10T00:00:00Z');
    expect(svc.nextRenewalDate(d, 'ANNUAL').toISOString().slice(0, 10)).toBe('2028-01-10');
    expect(svc.nextRenewalDate(d, 'monthly').toISOString().slice(0, 10)).toBe('2027-02-10');
    expect(svc.nextRenewalDate(d, 'Quarterly').toISOString().slice(0, 10)).toBe('2027-04-10');
    expect(svc.nextRenewalDate(d, 'semi-annual').toISOString().slice(0, 10)).toBe('2027-07-10');
    expect(svc.nextRenewalDate(d, null).toISOString().slice(0, 10)).toBe('2028-01-10');
    expect(svc.nextRenewalDate('2027-01-31', 'MONTHLY').toISOString().slice(0, 10)).toBe('2027-02-28');
    expect(svc.nextRenewalDate('2028-02-29', 'ANNUAL').toISOString().slice(0, 10)).toBe('2029-02-28');
  });
  it('internet is communications; software is software', () => {
    expect(['INTERNET', 'WIFI', 'MICROSOFT_365', 'DOMAIN', 'ANTIVIRUS'].map(svc.renewalCategory)).toEqual(['ICT_COMMUNICATIONS', 'ICT_COMMUNICATIONS', 'ICT_SUBSCRIPTION', 'ICT_SUBSCRIPTION', 'ICT_SUBSCRIPTION']);
    expect(svc.keyDate('ict-sub:s1:2027-01-10')).toBe('2027-01-10');
    expect(svc.keyDate('other')).toBeNull();
  });
});

describe('asking Finance to pay a renewal', () => {
  it('raises an ICT payment request for the renewal date, once', async () => {
    const out = await svc.requestRenewal('s1', ictAdmin);
    expect(out.created).toBe(true);
    expect(pay.createPaymentRequest).toHaveBeenCalledWith(expect.objectContaining({
      companyId: 'c1', category: 'ICT_SUBSCRIPTION', amount: 7500000, payee: 'Cloud Partners Ltd', idempotencyKey: 'ict-sub:s1:2027-01-10',
      source: { type: 'ICT_SUBSCRIPTION', id: 's1', label: 'Microsoft 365 Business', department: 'ICT', expiryBeforeRenewal: null },
    }));
    expect(pay.createPaymentRequest.mock.calls[0][0].description).toMatch(/Renewal: Microsoft 365 Business \(25 seats\) · annual · due 2027-01-10/);
    // Asked again for the same renewal: the request already raised.
    P.paymentRequest.findFirst = vi.fn(async () => ({ id: 'pay1', number: 'PR-2026-00009', status: 'SUBMITTED' }));
    expect(await svc.requestRenewal('s1', ictAdmin)).toMatchObject({ created: false, request: { number: 'PR-2026-00009' } });
    expect(pay.createPaymentRequest).toHaveBeenCalledTimes(1);
  });

  it('needs a date, an amount and (for a shared subscription) the paying company', async () => {
    P.subscription.findUnique = vi.fn(async () => sub({ renewalDate: null }));
    await expect(svc.requestRenewal('s1', ictAdmin)).rejects.toThrow(/renewal or expiry date/);
    P.subscription.findUnique = vi.fn(async () => sub({ cost: null }));
    await expect(svc.requestRenewal('s1', ictAdmin)).rejects.toThrow(/renewal amount/);
    P.subscription.findUnique = vi.fn(async () => sub({ companyId: null, allCompanies: true }));
    await expect(svc.requestRenewal('s1', ictAdmin)).rejects.toThrow(/choose the company/);
    await svc.requestRenewal('s1', ictAdmin, { companyId: 'c2', amount: 500000 });
    expect(pay.createPaymentRequest).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'c2', amount: 500000 }));
  });
});

describe('paid and reversed', () => {
  const request = { id: 'pay1', number: 'PR-2026-00009', companyId: 'c1', sourceRecordType: 'ICT_SUBSCRIPTION', sourceRecordId: 's1', idempotencyKey: 'ict-sub:s1:2027-01-10' };

  it('paying moves the subscription on a year and tells ICT', async () => {
    const out = await svc.onRenewalPaid(request);
    expect(out.renewalDate.toISOString().slice(0, 10)).toBe('2028-01-10');
    expect(P.subscription.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ renewalDate: out.renewalDate, status: 'ACTIVE' }) }));
    expect(sent[0]).toMatchObject({ userId: 'u-ict', title: 'Renewed: Microsoft 365 Business', link: '/ict/renewals' });
  });

  it('a payment for a date already moved past does nothing', async () => {
    P.subscription.findUnique = vi.fn(async () => sub({ renewalDate: new Date('2028-01-10T00:00:00Z') }));
    expect(await svc.onRenewalPaid(request)).toBeNull();
    expect(P.subscription.updateMany).not.toHaveBeenCalled();
  });

  it('reversing the payment moves it back', async () => {
    P.subscription.findUnique = vi.fn(async () => sub({ renewalDate: new Date('2028-01-10T00:00:00Z') }));
    const out = await svc.onRenewalPaymentReversed(request);
    expect(out.renewalDate.toISOString().slice(0, 10)).toBe('2027-01-10');
  });

  it('restores the separate original expiry after reversing a month-end renewal', async () => {
    P.subscription.findUnique.mockResolvedValue(sub({ billingCycle: 'MONTHLY', renewalDate: new Date('2027-02-28Z'), expiryDate: new Date('2027-03-15Z') }));
    await svc.onRenewalPaymentReversed({ ...request, idempotencyKey: 'ict-sub:s1:2027-01-31', riskFlags: { ictExpiryBeforeRenewal: '2027-02-15T00:00:00.000Z' } });
    expect(P.subscription.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      renewalDate: new Date('2027-01-31Z'), expiryDate: new Date('2027-02-15Z'),
    }) }));
  });

  it('other requests are ignored', async () => {
    expect(await svc.onRenewalPaid({ ...request, sourceRecordType: 'COMPLIANCE_DOCUMENT' })).toBeNull();
  });
});

describe('declining and the automatic sweep', () => {
  it('declining cancels the subscription and its request still in approval', async () => {
    P.paymentRequest.findFirst = vi.fn(async () => ({ id: 'pay1', number: 'PR-2026-00009', status: 'SUBMITTED', requesterId: 'u-ict' }));
    await expect(svc.declineRenewal('s1', ictAdmin, { reason: '' })).rejects.toThrow(/why/);
    const out = await svc.declineRenewal('s1', ictAdmin, { reason: 'Moving to Google Workspace' });
    expect(pay.cancelPaymentRequest).toHaveBeenCalledWith('pay1', ictAdmin, { reason: 'Not renewing: Moving to Google Workspace' });
    expect(out).toMatchObject({ status: 'CANCELLED', autoRenew: false });
  });

  it('declining is refused once Finance has approved the payment', async () => {
    P.paymentRequest.findFirst = vi.fn(async () => ({ id: 'pay1', number: 'PR-2026-00009', status: 'APPROVED', requesterId: 'u-ict' }));
    await expect(svc.declineRenewal('s1', ictAdmin, { reason: 'Not needed' })).rejects.toThrow(/already approved: ask Finance/);
  });

  it('raises auto-renewals whose reminder window is open, in an ICT Admin\'s name', async () => {
    const now = new Date('2026-12-20T00:00:00Z');
    P.subscription.findMany = vi.fn(async () => [sub({ autoRenew: true }), sub({ id: 's2', autoRenew: true, renewalDate: new Date('2027-06-01T00:00:00Z') })]);
    P.subscription.findUnique = vi.fn(async ({ where }) => sub({ id: where.id, autoRenew: true }));
    const out = await svc.runIctRenewalSweep({ now });
    expect(out).toEqual({ raised: 1 });
    expect(pay.createPaymentRequest).toHaveBeenCalledWith(expect.objectContaining({ actor: { id: 'u-ict', role: 'ICT_ADMIN' }, justification: expect.stringMatching(/Raised automatically/) }));
  });
});

describe('ICT spend', () => {
  it('adds up equipment and services received, renewals paid, and what is committed', async () => {
    P.goodsReceipt = { findMany: vi.fn(async () => [{ receivedAt: new Date('2026-11-05'), currency: 'TZS', lines: [{ postingKey: 'IT_EQUIPMENT', totalCost: 3500000 }, { postingKey: 'IT_SOFTWARE_EXPENSE', totalCost: 600000 }] }]) };
    P.paymentRequest.findMany = vi.fn(async ({ where }) => (where.status?.in?.includes('PAID')
      ? [{ paidAmount: 900000, currency: 'TZS', paymentDate: new Date('2026-12-02'), riskFlags: { category: 'ICT_COMMUNICATIONS' } }]
      : where.status?.in ? [{ status: 'SUBMITTED', outstandingAmount: 7500000 }, { status: 'APPROVED', outstandingAmount: 200000 }] : []));
    P.purchaseOrder = { findMany: vi.fn(async () => [{ lines: [{ quantity: 4, receivedQty: 1, unitCost: 100000 }] }]) };
    P.purchaseRequisition = { findMany: vi.fn(async () => [{ estimatedTotal: 1200000 }]) };
    P.setting = { findUnique: vi.fn(async () => ({ value: JSON.stringify({ currency: 'TZS', monthly: 2000000 }) })) };
    const out = await svc.ictSpend('c1', { from: '2026-11-01', to: '2026-12-31T23:59:59Z', now: new Date('2026-12-14') });
    expect(out.summary).toMatchObject({ spent: 5000000, capitalised: 3500000, expensed: 1500000, onOrder: 300000, renewalsToPay: 200000, inApproval: 8700000 });
    expect(out.byAccount.map((a) => [a.key, a.amount])).toEqual([['IT_EQUIPMENT', 3500000], ['IT_COMMUNICATIONS_EXPENSE', 900000], ['IT_SOFTWARE_EXPENSE', 600000]]);
    expect(out.budget.rows.map((r) => [r.month, r.budget, r.actual])).toEqual([['2026-11', 2000000, 4100000], ['2026-12', 2000000, 900000]]);
  });
});
