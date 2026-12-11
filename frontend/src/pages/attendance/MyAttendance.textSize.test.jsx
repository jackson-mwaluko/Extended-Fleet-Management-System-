import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const state = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() }, today: null }));

const past = {
  id: 'a9', workDate: '2026-12-09T00:00:00.000Z', status: 'PRESENT', clockIn: '2026-12-09T08:00:00', breakStart: '2026-12-09T12:30:00',
  breakEnd: '2026-12-09T13:30:00', clockOut: '2026-12-09T17:05:00', workedHours: '8.58', overtimeHours: '0.58', weekendOvertimeHours: '0', holidayOvertimeHours: '0',
};

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url, cfg) => {
      if (url === '/attendance/mine') {
        if (cfg?.params?.from === cfg?.params?.to) return { data: { data: state.today ? [state.today] : [] } };
        return { data: { data: state.today ? [state.today, past] : [past] } };
      }
      if (url === '/attendance/mine/summary') return { data: { data: { month: '2026-12', workingDays: 23 } } };
      if (url === '/attendance/overtime/mine') return { data: { data: [{ id: 'o1', reference: 'OT-0001', workDate: '2026-12-05', type: 'WEEKEND', hours: '3', status: 'PENDING_MANAGER' }] } };
      if (url === '/attendance/corrections/mine') return { data: { data: [] } };
      if (url === '/attendance/permissions/me') return { data: { data: { 'attendance.self.correct': true } } };
      return { data: { data: [] } };
    }),
    post: vi.fn(async () => ({ data: { data: {} } })),
  },
  getActingCompany: () => null,
}));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'u1', firstName: 'Sam', lastName: 'Ally' } }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: state.toast }) }));
// The selfie and location window has its own test.
vi.mock('../../components/attendance/ClockDialog.jsx', () => ({
  default: ({ open, type, onDone }) => (open ? <div role="dialog" aria-label="clock window">{type}<button type="button" onClick={() => onDone({ location: { name: 'Head Office' } })}>Finish</button></div> : null),
}));

import { textAtScales, textSizeProblems, unsizedText } from '../../theme/textScaleProbe.jsx';

const { default: MyAttendance } = await import('./MyAttendance.jsx');

it('follows the Text size setting everywhere, with the shared sizes', async () => {
  const ready = async () => { await screen.findAllByText(/Overtime/); await new Promise((r) => setTimeout(r, 200)); };
  const lists = await textAtScales(<MyAttendance />, ready);
  expect(textSizeProblems(lists)).toEqual([]);
  const [normal] = await textAtScales(<MyAttendance />, ready, [1]);
  expect(unsizedText(normal)).toEqual([]);
});
