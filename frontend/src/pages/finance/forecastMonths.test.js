import { describe, expect, it, vi } from 'vitest';

vi.mock('../../api/useApiData.js', () => ({ useApiData: () => ({ data: null, loading: false, error: '', refresh: vi.fn() }) }));
vi.mock('../../api/client.js', () => ({ api: {}, getActingCompany: () => null }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: {} }) }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'f1', role: 'FINANCE_MANAGER' } }) }));

const { forecastMonths } = await import('./PaymentRequests.jsx');

describe('forecast month cards', () => {
  it('gives a month with only approved unpaid requests its own card', () => {
    const out = forecastMonths({ months: [], committed: [{ month: '2027-02', outstanding: { TZS: 120000 }, requests: 1 }] });
    expect(out).toEqual([{ month: '2027-02', documents: 0, estimated: {}, unpriced: 0, committed: { TZS: 120000 }, committedCount: 1 }]);
  });

  it('merges renewals and commitments in the same month and sorts by month', () => {
    const out = forecastMonths({
      months: [{ month: '2027-03', documents: 2, estimated: { TZS: 500000 }, unpriced: 0 }, { month: '2027-01', documents: 1, estimated: {}, unpriced: 1 }],
      committed: [{ month: '2027-03', outstanding: { TZS: 90000 }, requests: 2 }],
    });
    expect(out.map((m) => m.month)).toEqual(['2027-01', '2027-03']);
    expect(out[1]).toMatchObject({ documents: 2, committed: { TZS: 90000 }, committedCount: 2 });
    expect(out[0].committed).toBeUndefined();
  });
});
