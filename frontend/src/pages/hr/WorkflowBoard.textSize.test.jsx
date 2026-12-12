import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const task = (id, title, status = 'PENDING') => ({ id, key: id.toUpperCase(), title, status });
const person = (id, firstName, lastName, title, dept) => ({ id, firstName, lastName, employeeNo: `EMP-${id}`, position: { title }, department: { name: dept } });
const ROWS = [
  { id: 'w1', status: 'IN_PROGRESS', overdue: true, startDate: '2026-11-02', targetCompletionDate: '2026-11-16', employee: person('e1', 'Ada', 'Tester', 'Accountant', 'Finance'),
    tasks: [task('t1', 'Payroll setup', 'COMPLETED'), task('t2', 'Laptop request'), task('t3', 'ID card request')] },
  { id: 'w2', status: 'COMPLETED', overdue: false, startDate: '2026-10-01', employee: person('e2', 'Ben', 'Sample', 'Mechanic', 'Workshop'),
    tasks: [task('t4', 'Payroll setup', 'COMPLETED'), task('t5', 'Safety induction', 'SKIPPED')] },
];

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => ({ data: { data: url === '/hr/onboarding' ? ROWS : [] } })),
    post: vi.fn(async () => ({ data: { data: {} } })),
    patch: vi.fn(async () => ({ data: { data: {} } })),
  },
}));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: () => {}, error: () => {}, info: () => {} } }) }));

import { textAtScales, textSizeProblems, unsizedText } from '../../theme/textScaleProbe.jsx';

const { default: Onboarding } = await import('./Onboarding.jsx');

it('follows the Text size setting everywhere, with the shared sizes', async () => {
  const ready = async () => { await screen.findByText('Ada Tester'); await new Promise((r) => setTimeout(r, 150)); };
  const lists = await textAtScales(<Onboarding />, ready);
  expect(textSizeProblems(lists)).toEqual([]);
  const [normal] = await textAtScales(<Onboarding />, ready, [1]);
  expect(unsizedText(normal)).toEqual([]);
});
