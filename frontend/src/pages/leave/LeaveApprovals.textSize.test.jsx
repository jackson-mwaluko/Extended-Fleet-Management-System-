import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const pending = {
  id: 'r9', number: 'LV-0009', status: 'PENDING_MANAGER', totalDays: '5', startDate: '2027-01-05', endDate: '2027-01-09',
  reason: 'Wedding', leaveType: { name: 'Annual', colorHex: '#2563eb' }, employee: { firstName: 'Asha', lastName: 'Mussa', employeeNo: 'E-9' },
  actingEmployee: { firstName: 'Juma', lastName: 'Ali' }, approvals: [],
};

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => {
      if (url === '/leave/approvals') return { data: { data: [pending] } };
      if (url === '/leave/approvals/history') return { data: { data: [
        { ...pending, id: 'r1', number: 'LV-0001', employee: { firstName: 'Neema', lastName: 'Joseph' }, myDecision: { status: 'APPROVED', decidedAt: '2026-12-02', comment: 'Enjoy' } },
      ] } };
      return { data: { data: [] } };
    }),
    post: vi.fn(async () => ({ data: { data: {} } })),
  },
  getActingCompany: () => null,
}));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: () => {}, error: () => {} } }) }));

const { textAtScales, textSizeProblems, unsizedText } = await import('../../theme/textScaleProbe.jsx');
const { default: LeaveApprovals } = await import('./LeaveApprovals.jsx');

const ready = async () => { await screen.findByText('Asha Mussa'); await screen.findByRole('tab', { name: 'Approved (1)' }); await new Promise((r) => setTimeout(r, 100)); };

it('follows the Text size setting everywhere, with the shared sizes', async () => {
  const lists = await textAtScales(<LeaveApprovals />, ready);
  expect(textSizeProblems(lists)).toEqual([]);
  const [normal] = await textAtScales(<LeaveApprovals />, ready, [1]);
  expect(unsizedText(normal)).toEqual([]);
});

