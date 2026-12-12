import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const STATS = { total: 217, current: 213, active: 203, onLeave: 8, inactive: 6, drivers: 128, staff: 85, change: 2.4 };
const ROWS = [
  { id: 'e1', employeeNo: 'EMP-0001', firstName: 'Kulwa', middleName: 'H.', lastName: 'Jangile', status: 'ON_LEAVE', staffType: 'STAFF', companyEmail: 'kulwa@x.co.tz', personalPhone: '+255 754 123 456', employmentStartDate: '2024-01-12', department: { name: 'Fleet Operations' }, position: { title: 'Clerk' } },
  { id: 'e2', employeeNo: 'EMP-0002', firstName: 'Juma', lastName: 'Ali', status: 'ACTIVE', staffType: 'DRIVER', employmentStartDate: '2023-05-01', department: { name: 'Fleet Operations' },
    fleet: { driverCode: 'DRV-0001', truck: { registrationNumber: 'T 123 ABC' }, licence: { status: 'EXPIRING' } } },
];

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => {
      if (url === '/hr/employees') return { data: { data: ROWS, meta: { total: ROWS.length } } };
      if (url === '/departments') return { data: { data: [{ id: 'd1', name: 'Fleet Operations' }] } };
      return { data: { data: [] } };
    }),
    post: vi.fn(),
    patch: vi.fn(),
  },
  getActingCompany: () => null,
}));
vi.mock('../../api/useApiData.js', () => ({ useApiData: (url) => ({ data: url === '/hr/employees/stats' ? STATS : [], loading: false, refresh: vi.fn() }) }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'HR_MANAGER' } }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: () => {}, error: () => {}, info: () => {} } }) }));
vi.mock('../../utils/hrPermissions.js', () => ({ hasHrPermission: () => true }));
vi.mock('../../components/common/BulkTools.jsx', () => ({ default: () => null }));

import { textAtScales, textSizeProblems, unsizedText } from '../../theme/textScaleProbe.jsx';

const { default: Employees } = await import('./Employees.jsx');

it('follows the Text size setting everywhere, with the shared sizes', async () => {
  const ready = async () => { await screen.findByText('Kulwa H. Jangile'); await new Promise((r) => setTimeout(r, 150)); };
  const lists = await textAtScales(<Employees />, ready);
  expect(textSizeProblems(lists)).toEqual([]);
  const [normal] = await textAtScales(<Employees />, ready, [1]);
  expect(unsizedText(normal)).toEqual([]);
});
