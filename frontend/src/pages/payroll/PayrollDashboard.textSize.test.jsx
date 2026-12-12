import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const names = (registeredName, accountName, issue) => ({ payrollName: registeredName, registeredName, registeredSource: 'LICENCE', accountName, accountSource: 'BANK', same: !issue, issue, accepted: false });
const display = { names: { payroll: true, registered: true, account: true }, cards: { personnel: true, gross: true, net: true, review: true }, sections: { trend: true, personnel: true, movement: true, runs: true, discrepancies: true, actions: true }, population: 'ALL', months: 6 };
const dashboard = {
  currency: 'TZS', population: 'ALL', period: '2026-12', previousPeriod: '2026-11', final: false, display,
  personnel: { total: 217, drivers: 128, staff: 89 },
  current: { headcount: 216, gross: 1248500000, net: 1034200000 },
  previous: { headcount: 215, gross: 1192000000, net: 983600000 },
  movement: { joinedCount: 0, leftCount: 0, continuingCount: 214, changedCount: 0, increased: 0, decreased: 0, bridge: { previousGross: 1, joinedGross: 0, leftGross: 0, changeGross: 0, currentGross: 1 }, joined: [], left: [], changed: [] },
  trend: [{ period: '2026-11', gross: 1192000000, driversGross: 800000000, staffGross: 392000000, hasData: true }, { period: '2026-12', gross: 1248500000, driversGross: 812300000, staffGross: 436200000, hasData: true }],
  recentRuns: [
    { id: 'r1', reference: 'PR-0261', period: '2026-12', category: null, status: 'PENDING_HR_REVIEW', gross: 1248500000, net: 1034200000 },
    { id: 'r0', reference: 'PR-ODD', period: 'Special bonus', category: 'DRIVER', status: 'COMPLETED', gross: 812300000, net: 673400000 },
  ],
  review: { runs: 7, names: 1 },
  discrepancies: [{ employeeId: 'e7', employeeNo: 'DR-0456', name: 'John Mnyonge', type: 'DRIVER', ...names('John A. Mnyonge', 'John A. Mnyongee', 'Spelling (extra "e")') }],
};

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async () => ({ data: { data: dashboard } })),
    post: vi.fn(async () => ({ data: { data: {} } })),
    put: vi.fn(async () => ({ data: { data: {} } })),
  },
  downloadFile: vi.fn(),
  getActingCompany: () => null,
}));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'HR_MANAGER', hrPermissions: [] } }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: () => {}, error: () => {} } }) }));
vi.mock('../../utils/payrollPermissions.js', () => ({ usePayrollPermissions: () => ({ perms: ['payroll.run.review', 'payroll.configure'], can: () => true, loading: false }) }));

import { textAtScales, textSizeProblems, unsizedText } from '../../theme/textScaleProbe.jsx';

const { default: PayrollDashboard } = await import('./PayrollDashboard.jsx');

it('follows the Text size setting everywhere, with the shared sizes', async () => {
  const ready = async () => { await screen.findByText('PR-0261'); await new Promise((r) => setTimeout(r, 200)); };
  const lists = await textAtScales(<PayrollDashboard />, ready);
  expect(textSizeProblems(lists)).toEqual([]);
  const [normal] = await textAtScales(<PayrollDashboard />, ready, [1]);
  expect(unsizedText(normal)).toEqual([]);
  expect(normal.map((t) => t.text).join(' ')).not.toMatch(/Invalid Date/);
});
