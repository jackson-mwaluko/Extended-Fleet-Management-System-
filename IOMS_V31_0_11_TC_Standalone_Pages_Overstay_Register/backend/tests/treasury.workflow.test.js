import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/prisma.js', () => ({
  default: {
    treasuryApprovalRule: { findMany: vi.fn() },
    treasuryConfiguration: { findUnique: vi.fn() },
  },
}));
// payment.service imports approval.service + notify; stub notify so it never touches queues.
vi.mock('../src/services/treasury/notify.js', () => ({
  default: { notifyPayment: vi.fn(), notifyStage: vi.fn(), notifyPermissionHolders: vi.fn() },
  notifyPayment: vi.fn(), notifyStage: vi.fn(), notifyPermissionHolders: vi.fn(),
}));

import prisma from '../src/config/prisma.js';
import { resolveChain } from '../src/services/treasury/approval.service.js';
import paymentSvc from '../src/services/treasury/payment.service.js';

beforeEach(() => {
  prisma.treasuryApprovalRule.findMany.mockReset();
  prisma.treasuryConfiguration.findUnique.mockReset();
});

describe('Approval chain resolution (thresholds are configurable, not hard-coded)', () => {
  it('falls back to the default FM → GM → FINAL_APPROVAL / ANY_ONE when no rule/config', async () => {
    prisma.treasuryApprovalRule.findMany.mockResolvedValue([]);
    prisma.treasuryConfiguration.findUnique.mockResolvedValue(null);
    const chain = await resolveChain({ companyId: 'c1', totalAmount: '1000000' });
    expect(chain.stages).toEqual(['FINANCE_MANAGER', 'GENERAL_MANAGER', 'FINAL_APPROVAL']);
    expect(chain.finalMode).toBe('ANY_ONE');
  });

  it('honours config toggles (FM only)', async () => {
    prisma.treasuryApprovalRule.findMany.mockResolvedValue([]);
    prisma.treasuryConfiguration.findUnique.mockResolvedValue({ requireFinanceManager: true, requireGeneralManager: false, finalApprovalMode: 'GCEO_ONLY' });
    const chain = await resolveChain({ companyId: 'c1', totalAmount: '1000000' });
    expect(chain.stages).toEqual(['FINANCE_MANAGER', 'FINAL_APPROVAL']);
    expect(chain.finalMode).toBe('GCEO_ONLY');
  });

  it('selects the highest-priority amount rule (high-value → dual final approval)', async () => {
    prisma.treasuryApprovalRule.findMany.mockResolvedValue([
      { priority: 10, minAmount: '50000000', maxAmount: null, stages: ['FINANCE_MANAGER', 'GENERAL_MANAGER', 'FINAL_APPROVAL'], finalMode: 'GCFO_THEN_GCEO' },
      { priority: 5, minAmount: null, maxAmount: '5000000', stages: ['FINANCE_MANAGER', 'GENERAL_MANAGER'], finalMode: 'ANY_ONE' },
    ]);
    const high = await resolveChain({ companyId: 'c1', totalAmount: '80000000' });
    expect(high.finalMode).toBe('GCFO_THEN_GCEO');
    expect(high.stages).toContain('FINAL_APPROVAL');
  });

  it('selects the low-value fast-track rule under its ceiling', async () => {
    prisma.treasuryApprovalRule.findMany.mockResolvedValue([
      { priority: 10, minAmount: '50000000', maxAmount: null, stages: ['FINANCE_MANAGER', 'GENERAL_MANAGER', 'FINAL_APPROVAL'], finalMode: 'GCFO_THEN_GCEO' },
      { priority: 5, minAmount: null, maxAmount: '5000000', stages: ['FINANCE_MANAGER', 'GENERAL_MANAGER'], finalMode: 'ANY_ONE' },
    ]);
    const low = await resolveChain({ companyId: 'c1', totalAmount: '2000000' });
    expect(low.stages).toEqual(['FINANCE_MANAGER', 'GENERAL_MANAGER']);
  });
});

describe('Payment totals use safe decimal math', () => {
  it('total = before + tax; base = total × rate', () => {
    const t = paymentSvc.computeTotals({ amountBeforeTax: 42372881.36, taxAmount: 7627118.64, exchangeRate: 1 });
    expect(t.totalAmount).toBe('50000000.00');
    expect(t.outstandingAmount).toBe('50000000.00');
    expect(t.baseAmount).toBe('50000000.00');
  });

  it('applies exchange rate to the base amount', () => {
    const t = paymentSvc.computeTotals({ amountBeforeTax: 1000, taxAmount: 0, exchangeRate: 2500 });
    expect(t.totalAmount).toBe('1000.00');
    expect(t.baseAmount).toBe('2500000.00');
  });

  it('never loses cents (0.1 + 0.2 problem)', () => {
    const t = paymentSvc.computeTotals({ amountBeforeTax: 0.1, taxAmount: 0.2 });
    expect(t.totalAmount).toBe('0.30');
  });
});
