import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LocalizationProvider } from '@mui/x-date-pickers';
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTheme } from '../../theme/theme.js';
import { isModuleEnabled, moduleFlagOn, moduleForPath, pathBlockedByModulePolicy } from '../../utils/moduleAccess.js';
import { canOpenNavItem } from '../../utils/navAccess.js';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const state = vi.hoisted(() => ({ user: null, employee: null, docs: [], toast: { success: () => {}, error: () => {}, info: () => {} } }));

const driver = {
  id: 'e1', employeeNo: 'EMP-0007', firstName: 'Juma', lastName: 'Ali', status: 'ACTIVE', staffType: 'DRIVER',
  company: { name: 'Six Continental' }, user: null,
  fleet: {
    driverProfileId: 'dp1', driverCode: 'DRV-0001', opStatus: 'ASSIGNED', category: 'LONG_HAUL',
    truck: { id: 'v1', registrationNumber: 'T 123 ABC', status: 'IN_TRANSIT' }, trailer: { id: 't1', registrationNumber: 'T 100 TRL' },
    coordinator: { id: 'c1', name: 'Neema Joseph' },
    licence: { number: 'L-77', class: 'E', expiry: '2026-12-20', status: 'EXPIRING' },
  },
};

vi.mock('../../api/client.js', () => ({
  api: {
    get: vi.fn(async (url) => {
      if (url === '/hr/employees/e1') return { data: { data: state.employee } };
      if (url === '/hr/employees/e1/documents') return { data: { data: state.docs } };
      if (url === '/hr/employees/e1/id-papers') return { data: { data: state.idPapers || [] } };
      if (url === '/hr/employees/e1/qualifications') return { data: { data: state.qualifications || [] } };
      if (url === '/hr/employees') return { data: { data: [driver], meta: { total: 1 } } };
      if (url === '/payroll/permissions/me') return { data: { data: { permissions: state.payroll || [] } } };
      if (url === '/payroll/salary-structures') return { data: { data: state.structures || [] } };
      return { data: { data: [] } };
    }),
    post: vi.fn(async (url) => (url.endsWith('/photo') ? { data: { data: { profilePhotoUrl: 'https://cdn.test/p.jpg' } } } : { data: { data: { loginIdentifier: 'T123ABC', tempPassword: 'Temp-123' } } })),
    patch: vi.fn(async () => ({ data: { data: {} } })),
    delete: vi.fn(async () => ({ data: {} })),
  },
  getActingCompany: () => null,
}));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: state.user }) }));
// Stable like the real (memoised) toast, so effects that depend on it don't loop.
vi.mock('../../context/ToastContext.jsx', () => ({ useToast: () => ({ toast: state.toast }) }));

const { default: EmployeeDetail } = await import('./EmployeeDetail.jsx');
const { default: Employees } = await import('./Employees.jsx');
const { api } = await import('../../api/client.js');
const { clearPayrollPermissionCache } = await import('../../utils/payrollPermissions.js');

const HR_MANAGER = { id: 'u1', role: 'HR_MANAGER', hrPermissions: ['hr.employee.view', 'hr.employee.edit', 'hr.employee.create', 'hr.employee.documents.view', 'hr.employee.documents.manage', 'hr.disciplinary.manage'] };
const DEPT_MANAGER = { id: 'u2', role: 'DEPARTMENT_MANAGER', hrPermissions: ['hr.employee.view', 'hr.employee.documents.view'] };

const show = (path, element) => render(
  <ThemeProvider theme={buildTheme('light')}>
    <LocalizationProvider dateAdapter={AdapterDayjs}>
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path="/hr/employees/:id" element={element} /><Route path="/hr/employees" element={element} /></Routes>
      </MemoryRouter>
    </LocalizationProvider>
  </ThemeProvider>,
);

beforeEach(() => {
  vi.clearAllMocks();
  state.user = HR_MANAGER;
  state.employee = driver;
  state.docs = [];
  state.idPapers = [];
  state.qualifications = [];
  state.payroll = [];
  state.structures = [];
  clearPayrollPermissionCache();
});

describe('HR module switch', () => {
  it('is opt-in: off until the setting is explicitly true', () => {
    expect(moduleForPath('/hr/employees/e1')).toBe('hr');
    expect(moduleFlagOn(undefined, 'hr')).toBe(false);
    expect(moduleFlagOn({}, 'hr')).toBe(false);
    expect(moduleFlagOn({ hr: true }, 'hr')).toBe(true);
    expect(moduleFlagOn({}, 'fleet')).toBe(true); // other modules keep their on-by-default rule
    expect(isModuleEnabled({}, 'hr')).toBe(false);
    expect(pathBlockedByModulePolicy({ path: '/hr', user: { role: 'SUPER_ADMIN' }, moduleVisibility: {} })).toBe(true);
    expect(pathBlockedByModulePolicy({ path: '/hr', user: { role: 'SUPER_ADMIN' }, moduleVisibility: { hr: true } })).toBe(false);
  });

  it('gates HR nav items by the HR permissions sent with the user', () => {
    const ctx = (user) => ({ user, can: () => false, canAny: () => false, canFleet: () => false });
    expect(canOpenNavItem({ hrPerm: 'hr.onboarding.manage' }, ctx(DEPT_MANAGER))).toBe(false);
    expect(canOpenNavItem({ hrPerm: 'hr.employee.view' }, ctx(DEPT_MANAGER))).toBe(true);
    expect(canOpenNavItem({ hrAnyPerm: ['hr.organization.manage', 'hr.employee.view'] }, ctx(DEPT_MANAGER))).toBe(true);
  });
});

describe('Employee page', () => {
  it('shows a driver’s truck, trailer, coordinator and licence from Fleet', async () => {
    show('/hr/employees/e1?tab=fleet', <EmployeeDetail />);
    expect(await screen.findByText('T 123 ABC (IN TRANSIT)')).toBeInTheDocument();
    expect(screen.getByText('T 100 TRL')).toBeInTheDocument();
    expect(screen.getByText('Neema Joseph')).toBeInTheDocument();
    expect(screen.getByText('Licence expiring')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open in Fleet' })).toBeInTheDocument();
  });

  it('addresses tabs by name, so a hidden tab never opens the wrong panel', async () => {
    state.user = DEPT_MANAGER; // no bank or disciplinary access
    state.employee = { ...driver, fleet: null };
    show('/hr/employees/e1?tab=bank', <EmployeeDetail />);
    expect(await screen.findByRole('tab', { name: 'Overview', selected: true })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Bank' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Fleet' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Documents' }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/hr/employees/e1/documents'));
    expect(screen.queryByRole('button', { name: 'Upload document' })).not.toBeInTheDocument(); // view only
  });

  it('uploads a document file with its expiry date', async () => {
    show('/hr/employees/e1?tab=documents', <EmployeeDetail />);
    fireEvent.click(await screen.findByRole('button', { name: 'Upload document' }));
    const file = new File(['%PDF'], 'contract-2026.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText('Document file'), { target: { files: [file] } });
    fireEvent.change(screen.getByLabelText('Expires'), { target: { value: '2027-01-31' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    const [url, body] = api.post.mock.calls[0];
    expect(url).toBe('/hr/employees/e1/documents');
    expect(body.get('file')).toBe(file);
    expect(body.get('title')).toBe('contract-2026');
    expect(body.get('expiresAt')).toBe('2027-01-31');
  });

  it('flags expired documents', async () => {
    state.docs = [{ id: 'd1', title: 'Work permit', type: 'OTHER', expiresAt: '2020-01-01', hasFile: true, fileUrl: '/hr/employees/e1/documents/d1/file' }];
    show('/hr/employees/e1?tab=documents', <EmployeeDetail />);
    expect(await screen.findByText(/^Expired /)).toBeInTheDocument();
  });

  it('adds education with its certificate scan', async () => {
    api.post.mockImplementationOnce(async () => ({ data: { data: { id: 'q1' } } }));
    show('/hr/employees/e1?tab=background', <EmployeeDetail />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add education' }));
    fireEvent.change(screen.getByLabelText(/School \/ institution/), { target: { value: 'University of Dar es Salaam' } });
    fireEvent.change(screen.getByLabelText(/^Qualification/), { target: { value: 'BSc Logistics' } });
    const file = new File(['%PDF'], 'degree.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByTestId('proof-file'), { target: { files: [file] } });
    expect(screen.getByText('degree.pdf')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    const [url, body] = api.post.mock.calls[0];
    expect(url).toBe('/hr/employees/e1/qualifications');
    expect(body).toMatchObject({ institution: 'University of Dar es Salaam', qualification: 'BSc Logistics' });
    expect(body).not.toHaveProperty('file');
    const [proofUrl, proof] = api.post.mock.calls[1];
    expect(proofUrl).toBe('/hr/employees/e1/qualifications/q1/document');
    expect(proof.get('file')).toBe(file);
  });

  it('shows the driving licence and passport for every employee, with upload', async () => {
    state.employee = { ...driver, staffType: 'STAFF', fleet: null };
    state.idPapers = [
      { key: 'DRIVING_LICENCE', title: 'Driving licence', requirement: { title: 'Driving licence', hint: 'Both sides', number: true, numberRequired: true, expiry: true, expiryRequired: true, required: false, fleet: true },
        document: { id: 'd9', description: 'No. DL-1', expiresAt: '2030-01-01', fileName: 'dl.jpg', fileUrl: '/hr/employees/e1/documents/d9/file' } },
      { key: 'PASSPORT', title: 'Passport', requirement: { title: 'Passport', hint: 'Photo page', number: true, numberRequired: true, expiry: true, expiryRequired: true, required: false, fleet: true }, document: null },
    ];
    state.qualifications = [{ id: 'q1', qualification: 'BSc Logistics', institution: 'UDSM', level: 'BACHELOR', document: { id: 'd2', fileUrl: '/hr/employees/e1/documents/d2/file' } }];
    show('/hr/employees/e1?tab=background', <EmployeeDetail />);
    expect(await screen.findByText('Driving licence & passport')).toBeInTheDocument();
    expect(await screen.findByText('On file')).toBeInTheDocument();
    expect(screen.getByText('Optional. Not uploaded yet.')).toBeInTheDocument();
    expect(await screen.findByText('Certificate attached')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    expect(await screen.findByText('Upload passport')).toBeInTheDocument();
  });

  it('creates a login for an employee without one and shows the temporary password once', async () => {
    show('/hr/employees/e1', <EmployeeDetail />);
    fireEvent.click(await screen.findByRole('button', { name: 'Create login' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr/employees/e1/provision-user', { role: 'DRIVER', username: undefined }, { _silent: true }));
    expect(await screen.findByText('Temp-123')).toBeInTheDocument();
  });
});

describe('Employee page actions', () => {
  it('shows the employee’s own login photo, and lets HR upload one', async () => {
    state.employee = { ...driver, user: { id: 'u9', username: 'juma', role: 'DRIVER', avatarUrl: 'https://cdn.test/own.jpg' } };
    show('/hr/employees/e1', <EmployeeDetail />);
    expect(await screen.findByRole('img', { name: 'Juma Ali' })).toHaveAttribute('src', 'https://cdn.test/own.jpg');
    const file = new File(['x'], 'face.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText('Photo file'), { target: { files: [file] } });
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr/employees/e1/photo', expect.any(FormData), { _silent: true }));
    await waitFor(() => expect(screen.getByRole('img', { name: 'Juma Ali' })).toHaveAttribute('src', 'https://cdn.test/p.jpg'));
  });

  it('changes the status from the Actions menu', async () => {
    show('/hr/employees/e1', <EmployeeDetail />);
    fireEvent.click(await screen.findByRole('button', { name: 'More actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Change status' }));
    fireEvent.mouseDown(screen.getByLabelText('New status'));
    fireEvent.click(await screen.findByRole('option', { name: 'Suspended' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/hr/employees/e1', { status: 'SUSPENDED' }, { _silent: true }));
  });

  it('sets the salary from the Pay tab when payroll allows it', async () => {
    state.payroll = ['payroll.salary.view', 'payroll.salary.manage'];
    show('/hr/employees/e1?tab=pay', <EmployeeDetail />);
    expect(await screen.findByText('No salary set')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Set salary' }));
    expect(await screen.findByText('Set salary: Juma Ali')).toBeInTheDocument();
    const basic = screen.getByLabelText('Basic salary (monthly)');
    fireEvent.change(basic, { target: { value: '1000000' } });
    expect(basic).toHaveValue('1,000,000');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled(); // effective date defaults to the 1st of this month
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/salary-structures', expect.objectContaining({ employeeId: 'e1', basicSalary: 1000000, effectiveFrom: expect.stringMatching(/^\d{4}-\d{2}-01$/) })));
  });

  it('formats amounts with commas', async () => {
    const { withCommas } = await import('../payroll/SalaryStructures.jsx');
    expect(withCommas('1000000')).toBe('1,000,000');
    expect(withCommas('1,234,567.891')).toBe('1,234,567.89');
    expect(withCommas('2500.')).toBe('2,500.');
    expect(withCommas('')).toBe('');
  });
});

describe('Employee list', () => {
  it('opens on drivers from ?staffType=DRIVER and shows code, truck and licence', async () => {
    show('/hr/employees?staffType=DRIVER', <Employees />);
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/hr/employees', expect.objectContaining({ params: expect.objectContaining({ staffType: 'DRIVER' }) })));
    expect(await screen.findByText('DRV-0001 · T 123 ABC')).toBeInTheDocument();
    expect(screen.getByText('Licence expiring')).toBeInTheDocument();
  });
});
