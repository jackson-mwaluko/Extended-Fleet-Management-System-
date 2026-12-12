import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const rows = vi.hoisted(() => [
  { id: 'r1', employee: { firstName: 'Asha', lastName: 'Mussa' }, status: 'PRESENT', clockIn: '2026-12-10T08:00:00', clockOut: '2026-12-10T17:00:00', workedHours: '8', lateMinutes: 0, overtimeHours: '0', weekendOvertimeHours: '0', holidayOvertimeHours: '0' },
  { id: 'r2', employee: { firstName: 'Juma', lastName: 'Ali' }, status: 'LATE', clockIn: '2026-12-10T08:40:00', workedHours: '7', lateMinutes: 30, overtimeHours: '0', weekendOvertimeHours: '0', holidayOvertimeHours: '0' },
  { id: 'r3', employee: { firstName: 'Neema', lastName: 'Said' }, status: 'ABSENT', workedHours: '0', overtimeHours: '0', weekendOvertimeHours: '0', holidayOvertimeHours: '0' },
  { id: 'r4', employee: { firstName: 'Omari', lastName: 'Kassim' }, status: 'ON_LEAVE', workedHours: '0', overtimeHours: '0', weekendOvertimeHours: '0', holidayOvertimeHours: '0' },
]);

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => ({ data: { data: String(url).startsWith('/attendance/day') ? rows : [] } })),
    post: vi.fn(async () => ({ data: { data: {} } })),
  },
  getActingCompany: () => null,
}));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'HR_MANAGER', id: 'u1' } }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: () => {}, error: () => {} } }) }));

import { textAtScales, textSizeProblems, unsizedText } from '../../theme/textScaleProbe.jsx';

const { default: TeamAttendance, daySummary } = await import('./TeamAttendance.jsx');

it('works out the day figures from the board', () => {
  expect(daySummary(rows)).toEqual({ total: 4, present: 2, late: 1, absent: 1, leave: 1 });
});

it('shows the day figures, the board with status pills', async () => {
  render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><TeamAttendance /></MemoryRouter></ThemeProvider>);
  expect(await screen.findByText('Asha Mussa')).toBeInTheDocument();
  expect(screen.getByText('50% of 4 recorded')).toBeInTheDocument(); // present
  expect(screen.getAllByText('Late').length).toBeGreaterThan(1); // the figure card and the pill
  expect(screen.getByText('On leave')).toBeInTheDocument(); // pill
});

it('follows the Text size setting everywhere, with the shared sizes', async () => {
  const ready = async () => { await screen.findAllByText('Asha Mussa'); await new Promise((r) => setTimeout(r, 200)); };
  const lists = await textAtScales(<TeamAttendance />, ready);
  expect(textSizeProblems(lists)).toEqual([]);
  const [normal] = await textAtScales(<TeamAttendance />, ready, [1]);
  expect(unsizedText(normal)).toEqual([]);
});
