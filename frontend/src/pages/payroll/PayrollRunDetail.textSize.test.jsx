import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const run = { id: 'r1', reference: 'PR-2026-11-0001', status: 'REVIEW_REQUIRED', employeeCount: 1, employeeIds: [], category: null, departmentId: null, totalGross: '1000000', totalPaye: '93000', totalNssfEmployee: '100000', totalNssfEmployer: '100000', totalSdl: '35000', totalWcf: '5000', totalDeductions: '203000', totalNet: '797000', totalEmployerCost: '1140000' };
const line = { id: 'l1', names: { payrollName: 'Asha Mussa', registeredName: 'Asha Rajab Mussa', registeredSource: 'NIDA', accountName: 'Asha R. Musa', accountSource: 'BANK', same: false, issue: 'Spelling (1 letter)', accepted: false }, employee: { employeeNo: 'EMP-1', firstName: 'Asha', lastName: 'Mussa' }, category: 'NORMAL_STAFF', basicSalary: '1000000', grossPay: '1000000', nssfEmployee: '100000', taxableIncome: '900000', paye: '93000', heslb: '0', loanDeduction: '0', advanceDeduction: '0', otherDeductions: '10000', totalDeductions: '203000', netPay: '797000', employerCost: '1140000', prorationFactor: '1' };

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => {
      if (url.endsWith('/preview')) return { data: { data: { run, lines: [line], exceptions: [{ id: 'x1', severity: 'BLOCKING', status: 'OPEN', message: 'No SDL rule in effect for the period.' }] } } };
      if (url === '/payroll/display-settings') return { data: { data: { names: { payroll: true, registered: true, account: true } } } };
      return { data: { data: [] } };
    }),
    post: vi.fn(async () => ({ data: { data: {} } })),
  },
  fetchBlobUrl: vi.fn(),
  downloadFile: vi.fn(),
  getActingCompany: () => null,
}));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'HR_MANAGER', hrPermissions: [] } }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: () => {}, error: () => {} } }) }));
vi.mock('../../utils/payrollPermissions.js', () => ({ usePayrollPermissions: () => ({ perms: ['payroll.run.review', 'payroll.run.calculate', 'payroll.payslip.view.all'], can: () => true, loading: false }) }));

import { textAtScales, textSizeProblems, unsizedText } from '../../theme/textScaleProbe.jsx';

const { default: PayrollRunDetail } = await import('./PayrollRunDetail.jsx');
const page = <Routes><Route path="*" element={<PayrollRunDetail />} /></Routes>;

it('follows the Text size setting everywhere, with the shared sizes', async () => {
  const ready = async () => { await screen.findByText('Asha Rajab Mussa'); await new Promise((r) => setTimeout(r, 150)); };
  const lists = await textAtScales(page, ready);
  expect(textSizeProblems(lists)).toEqual([]);
  const [normal] = await textAtScales(page, ready, [1]);
  expect(unsizedText(normal)).toEqual([]);
});
