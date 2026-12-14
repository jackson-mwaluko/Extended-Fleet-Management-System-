import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { buildTheme } from '../../theme/theme.js';

const STATS = { total: 217, current: 213, active: 203, onLeave: 8, inactive: 6, drivers: 128, staff: 85, change: 2.4 };
const ROW = { id: 'e1', employeeNo: 'EMP-0001', firstName: 'Kulwa', middleName: 'H.', lastName: 'Jangile', status: 'ON_LEAVE', staffType: 'STAFF', personalPhone: '+255 754 123 456', employmentStartDate: '2024-01-12', department: { name: 'Fleet Operations' }, position: { title: 'Clerk' } };

const state = vi.hoisted(() => ({ nav: vi.fn(), post: vi.fn(), get: vi.fn() }));
vi.mock('../../api/client.js', () => ({ api: { get: state.get, post: state.post, patch: vi.fn() }, getActingCompany: () => 'c1' }));
vi.mock('../../api/useApiData.js', () => ({ useApiData: (url) => ({ data: url === '/hr/employees/stats' ? STATS : [], loading: false, refresh: vi.fn() }) }));
vi.mock('react-router-dom', async (orig) => ({ ...(await orig()), useNavigate: () => state.nav }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'HR_MANAGER' } }) }));
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }) }));
vi.mock('../../utils/hrPermissions.js', () => ({ hasHrPermission: () => true }));
vi.mock('../../components/common/BulkTools.jsx', () => ({ default: () => null }));

const { default: Employees, hireRange } = await import('./Employees.jsx');
const form = await import('../../components/hr/EmployeeFormDialog.jsx');
const { buildOrgTree } = await import('./OrgChart.jsx');

const show = () => render(<ThemeProvider theme={buildTheme('light')}><MemoryRouter initialEntries={['/hr/employees']}><Employees /></MemoryRouter></ThemeProvider>);

beforeEach(() => {
  state.nav.mockClear(); state.post.mockReset();
  state.get.mockReset();
  state.get.mockImplementation(async (url) => {
    if (url === '/hr/employees') return { data: { data: [ROW], meta: { total: 1 } } };
    if (url === '/companies') return { data: { data: [{ id: 'c1', name: 'Company One' }] } };
    if (url === '/departments') return { data: { data: [{ id: 'd1', name: 'Fleet Operations' }, { id: 'd2', name: 'Finance' }] } };
    if (url === '/hr/positions') return { data: { data: [{ id: 'p1', title: 'Accountant' }] } };
    return { data: { data: [] } };
  });
});

describe('employee directory', () => {
  it('shows the summary cards and the directory table', async () => {
    show();
    expect(screen.getByRole('heading', { name: 'Employee Management' })).toBeInTheDocument();
    expect(screen.getByText('217')).toBeInTheDocument();
    expect(screen.getByText('+2.4%')).toBeInTheDocument();
    expect(screen.getByText('203')).toBeInTheDocument();
    expect(await screen.findByText('Kulwa H. Jangile')).toBeInTheDocument();
    expect(screen.getByText('On leave')).toBeInTheDocument();
    expect(screen.getByText('12 Jan 2024')).toBeInTheDocument();
    expect(screen.getByText((_c, el) => el?.tagName === 'P' && /^Showing 1 – 1 of 1 employees$/.test(el.textContent))).toBeInTheDocument();
  });

  it('filters by department and hire date', async () => {
    show();
    await screen.findByText('Kulwa H. Jangile');
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Department' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Finance' }));
    await waitFor(() => expect(state.get).toHaveBeenLastCalledWith('/hr/employees', expect.objectContaining({ params: expect.objectContaining({ departmentId: 'd2', page: 1 }) })));
    expect(hireRange('year').hiredFrom).toMatch(/^\d{4}-01-01$/);
    expect(hireRange('1y')).toHaveProperty('hiredTo');
    expect(hireRange('')).toEqual({});
  });

  it('opens the step-by-step form and will not save a new hire without background and documents', async () => {
    show();
    await screen.findByText('Kulwa H. Jangile');
    fireEvent.click(screen.getByRole('button', { name: 'Add Employee' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('tab', { name: /Basic Information/ })).toBeInTheDocument();
    expect(within(dialog).getByRole('tab', { name: /Qualifications/ })).toBeInTheDocument();
    expect(within(dialog).getByRole('tab', { name: /Bank Details/ })).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Full name'), { target: { value: 'John Alfred Mnyonge' } });
    expect(within(dialog).getByLabelText('Account name')).toHaveValue('j.mnyonge');
    fireEvent.click(within(dialog).getByRole('tab', { name: /Documents/ }));
    expect(within(dialog).getByText('Academic certificates')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save Employee' }));
    expect(await within(dialog).findByText('Enter a phone number.')).toBeInTheDocument();
    expect(state.post).not.toHaveBeenCalled();
  });
});

describe('hiring rules', () => {
  const base = { ...form.formFromEmployee({}), fullName: 'Asha M. Mwinyi', personalPhone: '0754', companyEmail: 'a@x.co.tz', departmentId: 'd1', positionId: 'p1', employmentStartDate: '2026-12-09', accountName: 'a.mwinyi' };
  const file = (key) => ({ id: key, checklistKey: key, file: { name: `${key}.pdf` }, type: 'CV', title: key });

  it('needs education, a CV and academic certificates for staff', () => {
    const errs = form.validateEmployee({ ...base, makeUser: true }, { creating: true, positions: [{ id: 'p1' }] });
    expect(errs.background).toEqual(['Add at least one education record.']);
    expect(errs.documents).toEqual(['Attach: CV / résumé.', 'Attach: Academic certificates.']);
    const ok = form.validateEmployee({ ...base, makeUser: true, qualifications: [{ institution: 'UDSM', qualification: 'BCom' }], files: [file('cv'), file('academic')] }, { creating: true, positions: [{ id: 'p1' }] });
    expect(ok).toEqual({});
  });

  it('needs a licence (number, expiry and copy) and a CV for drivers, not a work email or department', () => {
    const driver = { ...base, staffType: 'DRIVER', companyEmail: '', departmentId: '', qualifications: [{ institution: 'School', qualification: 'CSEE' }] };
    const errs = form.validateEmployee(driver, { creating: true });
    expect(errs.basic).toBeUndefined();
    expect(errs.employment).toBeUndefined();
    expect(errs.driver).toEqual(['Enter the driving licence number.', 'Enter the licence expiry date.']);
    expect(errs.documents).toEqual(['Attach: CV / résumé.', 'Attach: Driving licence (copy).']);
    expect(form.hiringChecklist('DRIVER').filter((c) => c.required).map((c) => c.key)).toEqual(['cv', 'licence']);
  });

  it('bank details are optional, but complete once started, and only changes are sent', () => {
    const bank = (b) => ({ ...base, bank: { ...base.bank, ...b } });
    expect(form.validateEmployee(base, { canBank: true }).bank).toBeUndefined();
    expect(form.validateEmployee(bank({ bankName: 'CRDB Bank' }), { canBank: true }).bank).toEqual(['Enter the account number.']);
    expect(form.validateEmployee(bank({ accountNumber: '12' }), { canBank: true }).bank).toEqual(['Enter the bank name.', 'The account number should be 5 to 40 digits or letters.']);
    expect(form.validateEmployee(bank({ bankName: 'NMB Bank', accountNumber: '0152 1234 5678' }), { canBank: true }).bank).toBeUndefined();
    // New account: the account name falls back to the full name.
    expect(form.bankChanges(bank({ bankName: 'NMB Bank', accountNumber: '01521234' }))).toMatchObject({ bankName: 'NMB Bank', accountNumber: '01521234', accountName: 'Asha M. Mwinyi', currency: 'TZS' });
    // Existing account: only what changed.
    const saved = { bankName: 'NMB Bank', branchName: '', accountName: 'Asha Mwinyi', accountNumber: '01521234', swiftCode: '', currency: 'TZS' };
    expect(form.bankChanges({ ...base, bankId: 'b1', bankSaved: saved, bank: { ...saved, accountNumber: '09998888' } })).toEqual({ accountNumber: '09998888' });
  });

  it('builds the payload: names split, background mapped, login and licence for drivers', () => {
    const p = form.buildEmployeePayload({
      ...base, staffType: 'DRIVER', accountName: 'T123ABC', licenceNumber: 'L-1', licenceExpiry: '2028-01-01',
      qualifications: [{ id: 'q', levelKey: 'O_LEVEL', institution: 'School', qualification: 'CSEE', startYear: '2010', endYear: '2013', grade: '' }],
    }, { creating: true });
    expect(p).toMatchObject({ firstName: 'Asha', middleName: 'M.', lastName: 'Mwinyi', staffType: 'DRIVER' });
    expect(p.qualifications[0]).toEqual({ level: 'OTHER', institution: 'School', qualification: 'CSEE', startYear: 2010, endYear: 2013 });
    expect(p.driverSetup).toMatchObject({ licenceNumber: 'L-1', licenceExpiry: '2028-01-01', username: 'T123ABC' });
    expect(p.provisionUser).toMatchObject({ enabled: true, role: 'DRIVER', username: 'T123ABC' });
    expect(form.splitName('Juma')).toEqual({ firstName: 'Juma', middleName: '', lastName: '' });
    expect(form.suggestAccountName('Zainab A. Said')).toBe('z.said');
  });
});

describe('organisation chart', () => {
  it('builds the reporting tree and lists people without a manager by department', () => {
    const people = [
      { id: 'gm', firstName: 'G', lastName: 'M', managerId: null, department: { name: 'Admin' } },
      { id: 'tc', firstName: 'T', lastName: 'C', managerId: 'gm', department: { name: 'Fleet' } },
      { id: 'd1', firstName: 'D', lastName: 'One', managerId: 'tc', department: { name: 'Fleet' } },
      { id: 'x', firstName: 'X', lastName: 'Y', managerId: null, department: { name: 'Finance' } },
      { id: 'z', firstName: 'Z', lastName: 'Q', managerId: 'gone', department: { name: 'Finance' } },
    ];
    const tree = buildOrgTree(people);
    expect(tree.roots.map((p) => p.id)).toEqual(['gm']);
    expect(tree.children.get('tc').map((p) => p.id)).toEqual(['d1']);
    expect(tree.unplaced).toEqual([['Finance', [people[3], people[4]]]]);
  });
});
