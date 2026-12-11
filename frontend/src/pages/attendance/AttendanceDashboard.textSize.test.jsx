import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const state = vi.hoisted(() => ({ role: 'HR_MANAGER', exceptions: [] }));

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => ({ data: { data: url === '/attendance/reports/summary'
      ? { byStatus: [{ status: 'PRESENT', count: 6 }, { status: 'LATE', count: 2 }, { status: 'ABSENT', count: 1 }, { status: 'ON_LEAVE', count: 1 }], openExceptions: 0, overtimeHours: 3.25 }
      : state.exceptions } })),
    post: vi.fn(async () => ({ data: { data: { employees: 10 } } })),
  },
  downloadFile: vi.fn(),
  getActingCompany: () => null,
}));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: state.role, id: 'u1' } }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: () => {}, error: () => {} } }) }));

import { textAtScales, textSizeProblems, unsizedText } from '../../theme/textScaleProbe.jsx';

const { default: AttendanceDashboard } = await import('./AttendanceDashboard.jsx');

it('follows the Text size setting everywhere, with the shared sizes', async () => {
  const ready = async () => { await screen.findAllByText(/Present/); await new Promise((r) => setTimeout(r, 200)); };
  const lists = await textAtScales(<AttendanceDashboard />, ready);
  expect(textSizeProblems(lists)).toEqual([]);
  const [normal] = await textAtScales(<AttendanceDashboard />, ready, [1]);
  expect(unsizedText(normal)).toEqual([]);
});
