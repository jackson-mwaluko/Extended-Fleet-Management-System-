import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { buildTheme } from '../../theme/theme.js';

const test1 = {
  id: 't1', number: 'DT-0001', driverId: 'd1', testDate: '2026-11-22T08:00:00Z', overallScore: 86.5, result: 'PASS', grade: 'B', nextTestDue: '2027-11-22T08:00:00Z',
  driverSnapshot: { name: 'HUSEIN KINERO', licenceNumber: '4000295901', truck: 'T620ERA', tcName: 'Scotty Kyobe' },
  modules: [
    { code: 'DRIVING', label: 'Driving', score: 88, passed: true, passMark: 0, detail: { minor: 6, serious: 0, dangerous: 0, maxMinor: 15, faulted: ['Use of mirrors'] } },
    { code: 'REVERSING', label: 'Reversing', score: 94, passed: true, passMark: 0, detail: { minor: 3, serious: 0, dangerous: 0, maxMinor: 5, faulted: ['Slow, controlled speed'] } },
    { code: 'PARKING', label: 'Parking', score: 100, passed: true, passMark: 0, detail: { minor: 0, serious: 0, dangerous: 0, maxMinor: 5, faulted: [] } },
    { code: 'MANOEUVRING', label: 'Manoeuvring', score: 96, passed: true, passMark: 0, detail: { minor: 2, serious: 0, dangerous: 0, maxMinor: 5, faulted: ['Allowing for trailer cut-in (off-tracking)'] } },
  ],
  recommendations: ['Driving coaching: Use of mirrors'],
};
const http = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: http, getActingCompany: () => null }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { role: 'SHEQ_OFFICER' } }) }));
http.get.mockResolvedValue({ data: { data: { rows: [test1], figures: { tests: 1, drivers: 1, passRate: 100, average: 86.5, failed: 0, dueRetest: 0 } } } });
const { default: DriverTests, skillFigures, latestPerDriver } = await import('./DriverTests.jsx');
const { moduleProblem } = await import('../../components/sheq/DriverTestWizard.jsx');

const show = (mode) => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter><DriverTests mode={mode} /></MemoryRouter></ThemeProvider>);

describe('driver tests', () => {
  it('lists tests with the score, result and modules, and opens the result sheet', async () => {
    show('sheq');
    expect((await screen.findAllByText('HUSEIN KINERO')).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Test a driver' })).toBeInTheDocument();
    expect(screen.getByText('Grade B')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Grade B'));
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByText('Driver Test Result')).toBeInTheDocument();
    expect(within(sheet).getByText(/6 driving faults \(max 15\)/)).toBeInTheDocument();
    expect(within(sheet).getByText(/3 driving faults \(max 5\)/)).toBeInTheDocument();
    expect(within(sheet).getByText('Parking')).toBeInTheDocument();
    expect(within(sheet).getByText('• Driving coaching: Use of mirrors')).toBeInTheDocument();
  });

  it('shows TCs and Compliance the scores without the test button', async () => {
    show('fleet');
    expect(await screen.findByText('How your drivers scored')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Test a driver' })).not.toBeInTheDocument();
    expect(http.get).toHaveBeenCalledWith('/fleet/driver-tests', expect.anything());
  });

  it('averages each skill and keeps the latest test per driver', () => {
    const skills = skillFigures([test1]);
    expect(skills.map((x) => [x.code, x.average, x.passRate])).toEqual([['DRIVING', 88, 100], ['REVERSING', 94, 100], ['PARKING', 100, 100], ['MANOEUVRING', 96, 100]]);
    expect(latestPerDriver([test1, { ...test1, id: 't0', testDate: '2025-01-01' }]).map((x) => x.id)).toEqual(['t1']);
    expect(moduleProblem({ kind: 'FAULTS' }, {})).toBeNull();
  });
});
