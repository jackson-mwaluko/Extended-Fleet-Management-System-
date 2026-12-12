import { fireEvent, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const TYPES = [
  { id: 't1', name: 'Annual Leave', code: 'AL', isPaid: true, isActive: true, colorHex: '#2563eb' },
  { id: 't2', name: 'Sick Leave', code: 'SL', isPaid: true, isActive: true, colorHex: '#16a34a', description: 'When unwell' },
  { id: 't3', name: 'Unpaid Leave', code: 'UL', isPaid: false, isActive: false, colorHex: '#475569' },
];

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => {
      if (url === '/leave/types') return { data: { data: TYPES } };
      if (url === '/leave/type-icons') return { data: { data: { t1: 'beach' } } };
      if (url === '/leave/policies') return { data: { data: [{ id: 'p1', name: 'Annual policy', leaveTypeId: 't1', leaveType: { name: 'Annual Leave' }, entitledDays: 28, accrualFrequency: 'MONTHLY', requiresManagerApproval: true, requiresHrApproval: true, isActive: true }] } };
      if (url === '/users') return { data: { data: [{ id: 'u2', name: 'Sample Manager' }] } };
      if (url === '/leave/entitlement-rules') return { data: { data: { t1: { policyId: 'p1', perYear: 28, frequency: 'MONTHLY', monthly: 2.33 } } } };
      return { data: { data: [] } };
    }),
    post: vi.fn(async () => ({ data: { data: {} } })),
    patch: vi.fn(async () => ({ data: { data: {} } })),
    put: vi.fn(async () => ({ data: { data: {} } })),
    delete: vi.fn(async () => ({ data: {} })),
  },
}));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: () => {}, error: () => {} } }) }));

const { textAtScales, textSizeProblems, unsizedText } = await import('../../theme/textScaleProbe.jsx');
const { default: LeaveConfig } = await import('./LeaveConfig.jsx');

const settle = () => new Promise((r) => setTimeout(r, 100));

it('counts leave types in figure cards', async () => {
  const ready = async () => { await screen.findByText('Leave Types (3)'); await settle(); };
  const [normal] = await textAtScales(<LeaveConfig />, ready, [1]);
  expect(normal.map((t) => t.text)).toEqual(expect.arrayContaining(['Leave Categories', 'Active Types', '1 switched off', 'Unpaid Types']));
});

it('follows the Text size setting on the leave types tab', async () => {
  const ready = async () => { await screen.findByText('Leave Types (3)'); await settle(); };
  expect(textSizeProblems(await textAtScales(<LeaveConfig />, ready))).toEqual([]);
  const [normal] = await textAtScales(<LeaveConfig />, ready, [1]);
  expect(unsizedText(normal)).toEqual([]);
});

it('follows the Text size setting on the policies tab', async () => {
  const ready = async () => {
    await screen.findByText('Leave Types (3)');
    fireEvent.click(screen.getByRole('tab', { name: 'Policies' }));
    await screen.findByText('Annual policy');
    await settle();
  };
  expect(textSizeProblems(await textAtScales(<LeaveConfig />, ready))).toEqual([]);
  const [normal] = await textAtScales(<LeaveConfig />, ready, [1]);
  expect(unsizedText(normal)).toEqual([]);
});
