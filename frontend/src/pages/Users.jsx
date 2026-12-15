import { useEffect, useState, useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Box, Card, Button, Stack, TextField, InputAdornment, DialogContent, MenuItem, ListSubheader, Chip, IconButton, Switch, Typography, Alert, Grid, Divider, Tooltip, Table, TableHead, TableBody, TableRow, TableCell, useTheme, Select, OutlinedInput, Checkbox, ListItemText, InputLabel, FormControl, Avatar, CardActionArea, ToggleButton, ToggleButtonGroup, Tabs, Tab, Pagination,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../components/common/ModernDialog.jsx';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import EmergencyIcon from '@mui/icons-material/EmergencyOutlined';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import DirectionsCarIcon from '@mui/icons-material/DirectionsCarFilledOutlined';
import { DataGrid } from '@mui/x-data-grid';
import AddIcon from '@mui/icons-material/PersonAddAlt1';
import ViewModuleIcon from '@mui/icons-material/ViewModuleOutlined';
import ViewListIcon from '@mui/icons-material/ViewListOutlined';
import SearchIcon from '@mui/icons-material/Search';
import EditIcon from '@mui/icons-material/EditOutlined';
import ShieldIcon from '@mui/icons-material/AdminPanelSettingsOutlined';
import CheckIcon from '@mui/icons-material/Check';
import CloseIcon from '@mui/icons-material/Close';
import SendIcon from '@mui/icons-material/SendOutlined';
import MailIcon from '@mui/icons-material/MarkEmailReadOutlined';
import HourglassIcon from '@mui/icons-material/HourglassBottomOutlined';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import LockIcon from '@mui/icons-material/LockOutlined';
import BusinessIcon from '@mui/icons-material/BusinessOutlined';
import { api } from '../api/client.js';
import { ROLE_GROUPS, roleLabel, roleLevel } from '../utils/roleLadder.js';
import ImportExportBar from '../components/common/ImportExportBar.jsx';
import ReservePoolAdmin from '../components/users/ReservePoolAdmin.jsx';
import { Deck, Hero, StatusPill } from '../components/dashboard/commandUi.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { SearchableTruckSelect } from '../components/fleet/SearchableTruckSelect.jsx';
import { SecretField, noAutofill, phoneLooksWrong } from '../components/common/SafeFields.jsx';
import { useBrand } from '../theme/brand.js';
import { alpha } from '@mui/material/styles';
import LockResetIcon from '@mui/icons-material/LockResetOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import BoltIcon from '@mui/icons-material/BoltOutlined';

// Every role, grouped as the picker shows them (utils/roleLadder.js): leadership,
// then each department from Manager to Intern, then everyone else. Colour by level.
const LEVEL_COLOR = { EXECUTIVE: 'error', MANAGER: 'secondary', OFFICER: 'info', ASSISTANT: 'success', INTERN: 'default' };
const ROLES = ROLE_GROUPS.flatMap((g) => g.roles.map((value) => ({
  value, label: roleLabel(value), group: g.label,
  color: value === 'DRIVER' ? 'warning' : LEVEL_COLOR[roleLevel(value).level] || 'default',
})));
const roleMeta = (v) => ROLES.find((r) => r.value === v) || { label: v, color: 'default' };

// What each role can see / do — shown live in the dialog and in the reference.
const ROLE_INFO = {
  EMPLOYEE: {
    sees: 'Dashboard, Report an Issue, My Reports, Knowledge Base, and read-only views of Assets, Printers, Inventory, Subscriptions, Maintenance, Vendors, Projects, and Notifications.',
    adds: 'Submit issues via the consolidated report form and comment on their own reports. No edits to operational records.',
  },
  DRIVER: {
    sees: 'Driver Workspace, assigned truck, current trip, route and refuelling plan, fuel allocation, daily truck checks, reported issues and personal HR information.',
    adds: 'Accept or decline assigned trips, submit daily journey and vehicle-condition updates, request fuel, upload Proof of Delivery and report truck issues.',
  },
  TRANSPORT_COORDINATOR: {
    sees: 'Fleet Dashboard, assigned drivers, trucks, routes, trips, fuel, daily updates and linked Workshop/SHEQ issues.',
    adds: 'Assign trucks and drivers, coordinate trips and routes, submit updates on behalf of drivers and reset driver passwords.',
  },
  TRANSPORT_MANAGER: {
    sees: 'Company Fleet operations, drivers, routes, trip progress, fuel controls, Workshop/SHEQ links and Fleet reporting.',
    adds: 'Approve and manage trip operations, assign coordinators and resources, manage refuelling plans and reset driver access.',
  },
  OPERATIONS_MANAGER: {
    sees: 'Cross-functional Fleet and Transport operations, performance, active trips, drivers, fuel, Workshop and SHEQ operational information.',
    adds: 'Oversee and manage the full transport operation according to explicit Fleet permissions.',
  },
  SHEQ_OFFICER: {
    sees: 'SHEQ Dashboard, My SHEQ Desk, incident and near-miss cases, Fleet Safety, hazards, risk assessments, inspections, CAPA, toolbox talks and SHEQ registers.',
    adds: 'Take and respond to assigned SHEQ cases, investigate incidents, manage corrective actions, conduct inspections and review linked Fleet/driver safety records.',
  },
  SHEQ_MANAGER: {
    sees: 'Full company SHEQ Operational Control Centre including team queues, escalations, Fleet Safety profiles, risk, inspections, CAPA, training/toolbox talks and settings.',
    adds: 'Assign and escalate cases, verify CAPA, manage SHEQ workflows and Fleet-to-SHEQ escalation rules, and oversee company SHEQ performance.',
  },
  COMPLIANCE_OFFICER: {
    sees: 'The Compliance control centre — truck, trailer and driver documents and their expiry dates — plus Fleet trucks, trailers and drivers for context.',
    adds: 'Upload, renew and update compliance documents and follow up expiries. Verifying documents and insurance decisions stay with the Compliance Manager.',
  },
  COMPLIANCE_MANAGER: {
    sees: 'The Compliance control centre — truck/trailer/driver document expiries — plus the Compliance insurance review queue for workshop repairs SHEQ has referred for a cost decision.',
    adds: 'Decide whether a workshop repair is covered by insurance or the company, record the policy/claim reference, and manage compliance documents and renewals.',
  },
  WORKSHOP_MANAGER: {
    sees: 'The Workshop dashboard, issue queue, job cards, maintenance plans, workshop assets and analytics, plus the trucks under repair.',
    adds: 'Open and run job cards (diagnosis, parts, labour), mark repairs done for SHEQ testing, manage maintenance plans and workshop assets.',
  },
  PROCUREMENT_MANAGER: {
    sees: 'Stores & Procurement: the request queue from every department, requests for quotation, purchasing, goods received, suppliers and stock, plus My Purchase Requests.',
    adds: 'Everything a Procurement Officer does, plus assigning requests to the team. Can be put on purchase approval chains by the Super Admin; never approves a supplier they recommended.',
  },
  PROCUREMENT_OFFICER: {
    sees: 'Stores & Procurement: the request queue, requests for quotation, purchasing, goods received, suppliers and stock.',
    adds: 'Take requests, send them out for quotes, record and compare quotes, recommend suppliers, raise purchase orders (and print PO/LPO), receive and inspect goods, and raise restocking requisitions.',
  },
  PROCUREMENT_TRAINEE: {
    sees: 'Stores & Procurement: the request queue, requests for quotation, purchasing and goods received, read-only where money is committed.',
    adds: 'Record what suppliers quoted (prices, terms, warranty) and attach quotations and proformas, and comment on requests. Cannot take or assign requests, recommend a supplier, raise orders or receive goods.',
  },
  FUEL_MANAGER: {
    sees: 'The Fuel module: fuel preparation for booked trucks, loaded trucks with no fuel, on-route refuelling, stations and prices, requests, costs, efficiency, fuel loss cases and settings.',
    adds: 'Everything a Fuel Officer does, plus approving fuel, managing stations and prices, deciding fuel loss cases and changing fuel settings.',
  },
  FUEL_OFFICER: {
    sees: 'The Fuel module: fuel preparation, loaded trucks with no fuel, on-route refuelling, stations, requests and fuel loss cases.',
    adds: 'Allocate and issue fuel, prepare fuel for booked trucks, plan refuelling routes, reconcile fuel transactions and open fuel loss cases.',
  },
  FUEL_ASSISTANT: {
    sees: 'The Fuel module: fuel preparation for booked trucks, requests and the trucks, trips and routes behind them.',
    adds: 'Prepare fuel for booked trucks and record fills. Cannot allocate or approve fuel, change stations or prices, or decide fuel loss cases.',
  },
  DEPARTMENT_MANAGER: {
    sees: 'Everything an Employee sees, plus Risk & Safety, SHEQ dashboards/registers, Workshop, Audit & Compliance, the Activity Log, and team-level Leave / Payroll / Attendance views.',
    adds: 'Approve leave and advances for their team, manage SHEQ reports and investigations, and provide read-only oversight of audit + activity.',
  },
  ICT_TECHNICIAN: {
    sees: 'All operational ICT modules including Device Assignment, plus SHEQ reports routed to ICT.',
    adds: 'Create and manage ICT issues, assets, assignments, printers/toner, inventory, maintenance and knowledge; raise ICT purchase requests and see renewals and spend; run alert checks. Cannot delete records, order purchases or manage users.',
  },
  ICT_ADMIN: {
    sees: 'Full visibility across every module.',
    adds: 'Everything a Technician can, plus delete records, approve, order and receive ICT purchases, request and decline renewals, manage companies and the Organization structure, view the audit trail, and full user management (create users, reset passwords, assign roles — except the Super Admin role and Super Admin accounts).',
  },
  HR_MANAGER: {
    sees: 'The full HR suite — Employees, HR Dashboard, Onboarding/Offboarding, Organization — plus Leave and Attendance oversight.',
    adds: 'Create and manage employee records and organization structure (branches, sites, positions), provision login accounts, and run onboarding/offboarding workflows.',
  },
  FINANCE_OFFICER: { label: 'Finance Officer', summary: 'Records and verifies finance work (bills, expenses, cash, bank reconciliation, manual journals); the Finance Manager approves.', color: 'info' },
  FINANCE_ASSISTANT: { label: 'Finance Assistant', summary: 'Prepares finance entries (bills, expenses, cash, manual journals) for an Officer to verify; no verify or approval authority.', color: 'info' },
  FINANCE_MANAGER: {
    sees: 'Payroll and finance dashboards, salary structures, loans & advances, statutory reports, and company-wide financial reporting.',
    adds: 'Manage payroll runs, salary structures, loans/advances, and approve finance-related requests.',
  },
  GENERAL_MANAGER: {
    sees: 'Company-wide visibility across operations, HR, SHEQ, Fleet and Governance for the companies they oversee.',
    adds: 'Approve escalations, manage SHEQ reports and workshop work, and oversee cross-department activity. No user administration.',
  },
  TREASURY: {
    sees: 'The Treasury workspace — payment queue, payment requests, batches, cash flow, reconciliation, petty cash, beneficiaries and bank accounts (subject to the specific treasury grants held).',
    adds: 'Process and reconcile payments and payroll disbursements according to the treasury permissions assigned to them.',
  },
  GCFO: {
    sees: 'The Executive Dashboard and group-wide financial visibility across every company.',
    adds: 'Group-level financial oversight and approvals. Read-only across most operational modules.',
  },
  GCEO: {
    sees: 'The Executive Dashboard and full group-wide visibility across every company and module.',
    adds: 'Top-level oversight and approvals across the whole group. Read-only across most operational modules.',
  },
  SUPER_ADMIN: {
    sees: 'Full, unrestricted access to every module and setting.',
    adds: 'All capabilities, including managing other administrators.',
  },
};
// Never let an unlisted role crash the page — fall back to a neutral description.
const LEVEL_INFO = {
  OFFICER: (d) => ({ sees: `Everything the ${d} Manager sees.`, adds: `The day-to-day ${d} work. Approving, deciding, deleting and settings stay with the ${d} Manager.` }),
  ASSISTANT: (d) => ({ sees: `The ${d} pages an Officer uses.`, adds: `Helps with the ${d} work: records and updates. Never approves, decides, deletes or changes settings.` }),
  INTERN: (d) => ({ sees: `The ${d} pages, to learn the work.`, adds: 'Adds notes, comments, documents and photos, and their own requests as staff. Changes nothing else.' }),
  MANAGER: (d) => ({ sees: `All of ${d}.`, adds: `Runs ${d}, including its decisions.` }),
};
const roleInfo = (v) => {
  if (ROLE_INFO[v]) return ROLE_INFO[v];
  const { department, level } = roleLevel(v);
  const dept = ROLE_GROUPS.find((g) => g.roles.includes(v))?.label;
  return department && LEVEL_INFO[level] ? LEVEL_INFO[level](dept) : { sees: '—', adds: '—' };
};

// Permissions matrix rows (capability × min role required).
const CAPABILITIES = [
  { label: 'View dashboard & operational data', min: 'EMPLOYEE' },
  { label: 'Report an issue & comment on own reports', min: 'EMPLOYEE' },
  { label: 'Approve team leave & advances', min: 'DEPARTMENT_MANAGER' },
  { label: 'Manage SHEQ reports & investigations', min: 'DEPARTMENT_MANAGER' },
  { label: 'Audit & Compliance, Activity Log', min: 'DEPARTMENT_MANAGER' },
  { label: 'Device assignment (assign/return/transfer)', min: 'ICT_TECHNICIAN' },
  { label: 'Create / edit operational records', min: 'ICT_TECHNICIAN' },
  { label: 'Run alert checks (toner, stock, maintenance)', min: 'ICT_TECHNICIAN' },
  { label: 'Delete records', min: 'ICT_ADMIN' },
  { label: 'Manage organization structure', min: 'ICT_ADMIN' },
  { label: 'User management (create, assign roles)', min: 'ICT_ADMIN' },
];
const RANK = { TRACKING_OFFICER: 1, TRACKING_MANAGER: 2, TRACKING_ASSISTANT: 1, TRACKING_INTERN: 1, TRANSPORT_ASSISTANT: 1, TRANSPORT_INTERN: 1, FUEL_INTERN: 1, WORKSHOP_OFFICER: 2, WORKSHOP_ASSISTANT: 1, WORKSHOP_INTERN: 1, PROCUREMENT_ASSISTANT: 1, SHEQ_ASSISTANT: 1, SHEQ_INTERN: 1, COMPLIANCE_ASSISTANT: 1, COMPLIANCE_INTERN: 1, FINANCE_INTERN: 1, TREASURY_MANAGER: 3, TREASURY_ASSISTANT: 2, TREASURY_INTERN: 1, HR_OFFICER: 2, HR_ASSISTANT: 1, HR_INTERN: 1, ICT_ASSISTANT: 2, ICT_INTERN: 1, WORKSHOP_MANAGER: 4, EMPLOYEE: 1, DRIVER: 1, DEPARTMENT_MANAGER: 2, PROCUREMENT_MANAGER: 2, PROCUREMENT_OFFICER: 2, PROCUREMENT_TRAINEE: 1, FUEL_MANAGER: 2, FUEL_OFFICER: 2, FUEL_ASSISTANT: 1, SHEQ_OFFICER: 2, COMPLIANCE_OFFICER: 2, ICT_TECHNICIAN: 3, TREASURY: 3, TRANSPORT_COORDINATOR: 1, HR_MANAGER: 4, FINANCE_MANAGER: 4, FINANCE_OFFICER: 3, FINANCE_ASSISTANT: 3, GENERAL_MANAGER: 4, SHEQ_MANAGER: 4, COMPLIANCE_MANAGER: 4, ICT_ADMIN: 4, TRANSPORT_MANAGER: 1, OPERATIONS_MANAGER: 1, GCFO: 5, GCEO: 5, SUPER_ADMIN: 6 };

const USER_TABS = [
  { value: 'staff', label: 'Staff', icon: PeopleIcon },
  { value: 'drivers', label: 'Drivers', icon: DirectionsCarIcon },
  { value: 'reserve', label: 'Reserve drivers', icon: EmergencyIcon },
];

export default function Users() {
  const B = useBrand();
  const theme = useTheme();
  const { hasRole, user: me } = useAuth();
  const { toast } = useToast();
  const canManage = hasRole('ICT_ADMIN');

  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [tabCounts, setTabCounts] = useState({ staff: 0, drivers: 0, reserve: 0 });
  const [poolCount, setPoolCount] = useState(null); // admins: every reserve driver, with or without a login
  const [loading, setLoading] = useState(true);
  const [params, setParams] = useSearchParams();
  const [searchInput, setSearchInput] = useState(params.get('q') || '');
  const [search, setSearch] = useState(params.get('q') || '');
  const [roleFilter, setRoleFilter] = useState('');
  const [tab, setTab] = useState(params.get('tab') || 'staff');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const [departments, setDepartments] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [view, setView] = useState(() => localStorage.getItem('fleetops.userView') || 'cards');
  useEffect(() => { localStorage.setItem('fleetops.userView', view); }, [view]);
  useEffect(() => {
    const next = new URLSearchParams(params);
    if (tab === 'staff') next.delete('tab'); else next.set('tab', tab);
    if (search) next.set('q', search); else next.delete('q');
    setParams(next, { replace: true });
  }, [tab, search]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const handle = window.setTimeout(() => setSearch(searchInput), 280);
    return () => window.clearTimeout(handle);
  }, [searchInput]);
  useEffect(() => { setPage(0); }, [tab, search, roleFilter]);

  const [dialog, setDialog] = useState(null); // 'create' | 'edit'
  const [assignDialog, setAssignDialog] = useState(null);
  const [assignForm, setAssignForm] = useState({ vehicleId: '', reason: '' });
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [permsOpen, setPermsOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/users', {
        params: {
          search: search || undefined,
          kind: tab,
          role: tab === 'staff' && roleFilter ? roleFilter : undefined,
          page: page + 1,
          limit: pageSize,
          counts: 1,
        },
      });
      setRows(Array.isArray(data.data) ? data.data : []);
      setTotal(Number(data.meta?.total) || (Array.isArray(data.data) ? data.data.length : 0));
      if (data.meta?.counts) setTabCounts((current) => ({ ...current, ...data.meta.counts }));
    } catch {
      setRows([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [search, tab, roleFilter, page, pageSize]);
  useEffect(() => { load(); }, [load]);
  // The Reserve tab count for admins includes pool drivers without a login.
  useEffect(() => {
    if (!canManage) return;
    api.get('/users/reserve-pool', { _silent: true }).then(({ data }) => setPoolCount(data.data?.length || 0)).catch(() => {});
  }, [canManage]);

  const visibleRows = rows;

  const fleetOperationsDept = useMemo(
    () => departments.find((d) => d.name === 'Fleet Operations' || d.code === 'FLT') || null,
    [departments],
  );

  const loadDepartments = async () => {
    let deptList = departments;
    let companyList = companies;
    if (!deptList.length) {
      try {
        const { data } = await api.get('/departments');
        deptList = data.data || [];
        setDepartments(deptList);
      } catch { deptList = []; }
    }
    if (!companyList.length) {
      try {
        const { data } = await api.get('/companies', { params: { view: 'switcher' } });
        companyList = data.data || [];
        setCompanies(companyList);
      } catch { companyList = []; }
    }
    return { departments: deptList, companies: companyList };
  };

  const fleetDeptId = (deptList = departments) => (
    deptList.find((d) => d.name === 'Fleet Operations' || d.code === 'FLT')?.id || ''
  );

  const loadVehicles = async () => {
    if (vehicles.length) return vehicles;
    try {
      const { data } = await api.get('/fleet/vehicles', { _silent: true });
      const list = data.data || [];
      setVehicles(list);
      return list;
    } catch {
      return [];
    }
  };

  const openCreate = async () => {
    const { departments: deptList } = await loadDepartments();
    setError('');
    const defaultRole = tab === 'reserve' || tab === 'drivers' ? 'DRIVER' : 'EMPLOYEE';
    const defaultPool = tab === 'reserve' ? 'reserve' : 'regular';
    setForm({
      firstName: '', lastName: '', email: '', role: defaultRole, driverPool: defaultPool,
      accountSetup: 'invite', password: '',
      departmentId: defaultRole === 'DRIVER' ? fleetDeptId(deptList) : '',
      companyId: '', companyIds: [], allCompanies: false, jobTitle: '', phone: '',
    });
    setDialog('create');
  };

  // The ICT dashboard's "Create user account" opens the form straight away.
  useEffect(() => {
    if (params.get('new') !== '1' || !canManage) return;
    openCreate();
    const next = new URLSearchParams(params); next.delete('new'); setParams(next, { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const openEdit = async (row) => {
    await loadDepartments();
    setError('');
    const pool = row.driverProfile?.category === 'RESERVE' ? 'reserve' : 'regular';
    setForm({
      id: row.id, firstName: row.firstName, lastName: row.lastName, email: row.email, role: row.role,
      driverPool: row.role === 'DRIVER' ? pool : 'regular',
      departmentId: row.departmentId || '', companyId: row.companyId || row.company?.id || '',
      companyIds: (row.companies || []).map((c) => c.id), allCompanies: !!row.allCompanies,
      jobTitle: row.jobTitle || '', phone: row.phone || '', isActive: row.isActive, password: '',
    });
    setDialog('edit');
  };

  const openAssignTruck = async (row) => {
    await loadVehicles();
    setAssignForm({
      vehicleId: row.driverProfile?.assignedVehicleId || '',
      reason: tab === 'reserve' ? 'Emergency / reserve assignment' : '',
    });
    setAssignDialog(row);
  };

  const submit = async () => {
    setSaving(true); setError('');
    let invitationResult = null;
    try {
      if (dialog === 'create') {
        const { data: created } = await api.post('/auth/register', {
          firstName: form.firstName, lastName: form.lastName, email: form.email,
          sendInvitation: form.accountSetup === 'invite',
          ...(form.accountSetup === 'password' ? { password: form.password } : {}),
          role: form.role, departmentId: form.departmentId || undefined, companyId: form.companyId || undefined,
          companyIds: form.allCompanies ? [] : (form.companyIds || []), allCompanies: !!form.allCompanies,
          jobTitle: form.jobTitle || undefined, phone: form.phone || undefined,
          ...(form.role === 'DRIVER' ? { driverPool: form.driverPool || 'regular' } : {}),
        }, { _silent: true });
        invitationResult = created;
      } else {
        const payload = {
          firstName: form.firstName, lastName: form.lastName, email: form.email, role: form.role,
          departmentId: form.departmentId || null, companyId: form.companyId || null,
          companyIds: form.allCompanies ? [] : (form.companyIds || []), allCompanies: !!form.allCompanies,
          jobTitle: form.jobTitle, phone: form.phone, isActive: form.isActive,
          ...(form.role === 'DRIVER' ? { driverPool: form.driverPool || 'regular' } : {}),
        };
        if (form.password) payload.password = form.password;
        await api.patch(`/users/${form.id}`, payload, { _silent: true });
      }
      setDialog(null); load();
      toast.success(dialog === 'create'
          ? (invitationResult?.invitationSent ? 'User created and invitation sent' : (invitationResult?.invitationError || 'User created'))
          : 'Changes saved');
    } catch (e) {
      setError(e.response?.data?.message || 'Something went wrong');
    } finally {
      setSaving(false);
    }
  };

  const submitAssignTruck = async () => {
    if (!assignDialog?.id || !assignForm.vehicleId) return;
    setSaving(true);
    try {
      await api.post(`/users/${assignDialog.id}/assign-truck`, {
        vehicleId: assignForm.vehicleId,
        reason: assignForm.reason || undefined,
        driverPool: tab === 'reserve' ? 'reserve' : undefined,
      }, { _silent: true });
      toast.success('Truck assigned');
      setAssignDialog(null);
      load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not assign truck');
    } finally {
      setSaving(false);
    }
  };

  const baseColumns = [
    {
      field: 'name', headerName: 'Name', flex: 1, minWidth: 200,
      valueGetter: (_v, row) => `${row.firstName} ${row.lastName}`,
      renderCell: (p) => (
        <Stack>
          <Typography variant="body2" fontWeight={600}>{p.value}{p.row.id === me?.id && ' (you)'}</Typography>
          <Typography variant="caption" color="text.secondary">{p.row.email}</Typography>
        </Stack>
      ),
    },
    { field: 'role', headerName: 'Role', width: 180, renderCell: (p) => <Chip size="small" color={roleMeta(p.value).color} label={roleMeta(p.value).label} /> },
    { field: 'department', headerName: 'Department', width: 150, valueGetter: (v) => v?.name || '—' },
    { field: 'company', headerName: 'Company', width: 130, valueGetter: (v) => v?.shortName || v?.name || '—' },
    { field: 'access', headerName: 'Access', width: 130, sortable: false,
      renderCell: (p) => {
        if (p.row.allCompanies || p.row.role === 'SUPER_ADMIN') return <Chip size="small" color="primary" label="All companies" />;
        const n = (p.row.companies || []).length;
        return <Chip size="small" variant="outlined" label={n > 0 ? `${n} compan${n === 1 ? 'y' : 'ies'}` : 'Primary only'} />;
      },
    },
    {
      field: 'isActive', headerName: 'Status', width: 110,
      renderCell: (p) => <Chip size="small" variant="outlined" color={p.value ? 'success' : 'default'} label={p.value ? 'Active' : 'Inactive'} />,
    },
    { field: 'lastLoginAt', headerName: 'Last login', width: 160, valueFormatter: (v) => (v ? new Date(v).toLocaleString() : 'Never') },
    ...(canManage ? [{
      field: 'actions', headerName: '', width: 70, sortable: false,
      renderCell: (p) => <Tooltip title="Edit"><IconButton size="small" onClick={() => openEdit(p.row)}><EditIcon fontSize="small" /></IconButton></Tooltip>,
    }] : []),
  ];

  const columns = tab === 'staff' ? baseColumns : [
    baseColumns[0],
    {
      field: 'truck', headerName: 'Assigned truck', width: 150, sortable: false,
      renderCell: (p) => {
        const truck = p.row.driverProfile?.assignedVehicle?.registrationNumber;
        return truck
          ? <Chip size="small" icon={<LocalShippingIcon />} label={truck} color="info" variant="outlined" />
          : <Typography variant="caption" color="text.secondary">Unassigned</Typography>;
      },
    },
    {
      field: 'pool', headerName: 'Pool', width: 110,
      renderCell: (p) => (
        <Chip
          size="small"
          color={p.row.driverProfile?.category === 'RESERVE' ? 'warning' : 'default'}
          label={p.row.driverProfile?.category === 'RESERVE' ? 'Reserve' : 'Regular'}
          variant={p.row.driverProfile?.category === 'RESERVE' ? 'filled' : 'outlined'}
        />
      ),
    },
    {
      field: 'isActive', headerName: 'Status', width: 110,
      renderCell: (p) => <Chip size="small" variant="outlined" color={p.row.isActive ? 'success' : 'default'} label={p.row.isActive ? 'Active' : 'Inactive'} />,
    },
    ...(canManage ? [
      {
        field: 'assign', headerName: '', width: 56, sortable: false,
        renderCell: (p) => (
          <Tooltip title="Assign truck">
            <IconButton size="small" onClick={(e) => { e.stopPropagation(); openAssignTruck(p.row); }}>
              <LocalShippingIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        ),
      },
      baseColumns[baseColumns.length - 1],
    ] : []),
  ];

  const importExportConfig = useMemo(() => {
    if (tab === 'reserve') {
      return {
        entity: 'reserve drivers',
        sampleColumns: ['firstName', 'lastName', 'phone'],
        exportUrl: '/users/export.xlsx?kind=reserve',
        templateUrl: '/users/import-template.xlsx?kind=reserve',
        importExtra: { kind: 'reserve' },
        previewUrl: '/users/import/preview',
        columns: [
          { key: 'firstName', label: 'First name', bold: true },
          { key: 'lastName', label: 'Last name' },
          { key: 'email', label: 'Login email' },
        ],
      };
    }
    if (tab === 'drivers') {
      return {
        entity: 'drivers',
        sampleColumns: ['truck', 'trailer', 'firstName', 'lastName', 'phone'],
        exportUrl: '/users/export.xlsx?kind=drivers',
        templateUrl: '/users/import-template.xlsx?kind=drivers',
        importExtra: { kind: 'drivers' },
        previewUrl: '/users/import/preview',
        columns: [
          { key: 'firstName', label: 'First name', bold: true },
          { key: 'lastName', label: 'Last name' },
          { key: 'truck', label: 'Truck' },
          { key: 'email', label: 'Login email' },
        ],
      };
    }
    return {
      entity: 'staff',
      sampleColumns: ['firstName', 'lastName', 'email', 'role', 'jobTitle', 'phone', 'department'],
      exportUrl: '/users/export.xlsx?kind=staff',
      templateUrl: '/users/import-template.xlsx?kind=staff',
      importExtra: { kind: 'staff' },
      previewUrl: '/users/import/preview',
      columns: [
        { key: 'email', label: 'Email', bold: true },
        { key: 'firstName', label: 'First name' },
        { key: 'lastName', label: 'Last name' },
        { key: 'role', label: 'Role' },
      ],
    };
  }, [tab]);

  const info = roleInfo(form.role);
  const pill = { borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32 };

  // Derive invitation status for a user row
  const inviteStatus = (u) => {
    if (!u.invitationSentAt && u.lastLoginAt) return { label: 'Active', color: 'success', icon: <CheckIcon sx={{ fontSize: 14 }} /> };
    if (u.invitationAcceptedAt) return { label: 'Accepted', color: 'success', icon: <CheckIcon sx={{ fontSize: 14 }} /> };
    if (u.invitationClickedAt) return { label: 'Link opened', color: 'warning', icon: <MailIcon sx={{ fontSize: 14 }} /> };
    if (u.invitationSentAt) return { label: 'Invite sent', color: 'info', icon: <HourglassIcon sx={{ fontSize: 14 }} /> };
    return null;
  };

  const resendInvitation = async (u) => {
    try {
      await api.post('/auth/resend-invitation', { userId: u.id }, { _silent: true });
      toast.success(`Invitation resent to ${u.email}`);
      load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not resend invitation');
    }
  };

  return (
    <Box>
      <Deck label="Users & Roles">
      <Hero
        compact
        kicker="Governance"
        title="Users & Roles"
        lede="Create accounts and assign a role that defines exactly what each person can see and do."
        status={!loading && <StatusPill label="Ready" tone="info" />}
        refreshing={loading}
        onRefresh={load}
        refreshLabel="Refresh users"
        actions={(
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button size="small" variant="outlined" startIcon={<ShieldIcon />} onClick={() => setPermsOpen(true)} sx={pill}>Roles & permissions</Button>
            <ImportExportBar
              exportUrl={importExportConfig.exportUrl}
              templateUrl={importExportConfig.templateUrl}
              importUrl={canManage ? '/users/import' : undefined}
              previewUrl={canManage ? importExportConfig.previewUrl : undefined}
              columns={importExportConfig.columns}
              entity={importExportConfig.entity}
              sampleColumns={importExportConfig.sampleColumns}
              importExtra={importExportConfig.importExtra}
              onImported={load}
            />
            {canManage && (
              <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={openCreate} sx={pill}>
                {tab === 'reserve' ? 'Add reserve driver' : tab === 'drivers' ? 'Add driver' : 'Add user'}
              </Button>
            )}
          </Stack>
        )}
      />
      </Deck>

      {!canManage && (
        <Alert severity="info" sx={{ mb: 2 }}>
          You can view the directory, but only ICT Administrators and Super Admins can create users or change roles.
        </Alert>
      )}

      <Card sx={{ p: 0, mb: 2, overflow: 'hidden' }}>
        <Tabs
          value={tab}
          onChange={(_e, v) => { setTab(v); if (v !== 'staff') setRoleFilter(''); }}
          variant="scrollable"
          scrollButtons="auto"
          sx={{ px: 1, borderBottom: 1, borderColor: 'divider', minHeight: 48 }}
        >
          {USER_TABS.map((t) => {
            const Icon = t.icon;
            return (
              <Tab
                key={t.value}
                value={t.value}
                label={(
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Icon sx={{ fontSize: 18 }} />
                    <span>{t.label}</span>
                    <Chip size="small" label={t.value === 'reserve' && poolCount != null ? poolCount : tabCounts[t.value]} sx={{ height: 20, minWidth: 28 }} />
                  </Stack>
                )}
              />
            );
          })}
        </Tabs>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ p: 2 }}>
          <TextField size="small" placeholder="Search by name or email…" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} sx={{ flex: 1 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
          {tab === 'staff' && (
            <TextField select size="small" label="Role" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} sx={{ minWidth: 200 }}>
              <MenuItem value="">All staff roles</MenuItem>
              {ROLES.filter((r) => r.value !== 'DRIVER').flatMap((r, i, list) => [
                ...(i === 0 || list[i - 1].group !== r.group ? [<ListSubheader key={`g-${r.group}`}>{r.group}</ListSubheader>] : []),
                <MenuItem key={r.value} value={r.value} sx={{ pl: 3 }}>{r.label}</MenuItem>,
              ])}
            </TextField>
          )}
          <ToggleButtonGroup size="small" exclusive value={view} onChange={(_e, v) => v && setView(v)}>
            <ToggleButton value="cards"><ViewModuleIcon fontSize="small" /></ToggleButton>
            <ToggleButton value="table"><ViewListIcon fontSize="small" /></ToggleButton>
          </ToggleButtonGroup>
        </Stack>
      </Card>

      {tab === 'reserve' && !canManage && (
        <Alert severity="info" sx={{ mb: 2, borderRadius: 2 }}>
          Reserve drivers stay on standby — import or add them with <b>name and phone only</b>. Assign a truck later when they are deployed.
        </Alert>
      )}

      {/* Admins see every reserve driver, with or without a login. */}
      {tab === 'reserve' && canManage ? (
        <ReservePoolAdmin search={search} view={view} onCount={setPoolCount} />
      ) : view === 'cards' ? (
        <>
          <UserCardGrid
            rows={visibleRows}
            loading={loading}
            tab={tab}
            canManage={canManage}
            onOpen={(u) => (canManage ? openEdit(u) : null)}
            onAssign={canManage ? openAssignTruck : null}
            inviteStatus={inviteStatus}
            onResendInvite={canManage ? resendInvitation : null}
          />
          {total > pageSize && (
            <Stack alignItems="center" sx={{ mt: 2 }}>
              <Pagination
                count={Math.max(1, Math.ceil(total / pageSize))}
                page={page + 1}
                onChange={(_e, next) => setPage(next - 1)}
                color="primary"
              />
            </Stack>
          )}
        </>
      ) : (
        <Card sx={{ height: 560 }}>
          <DataGrid
            rows={visibleRows}
            columns={columns}
            loading={loading}
            disableRowSelectionOnClick
            getRowHeight={() => 56}
            paginationMode="server"
            rowCount={total}
            paginationModel={{ page, pageSize }}
            onPaginationModelChange={(model) => {
              setPage(model.page);
              setPageSize(model.pageSize);
            }}
            pageSizeOptions={[10, 25, 50]}
            sx={{ border: 0 }}
          />
        </Card>
      )}

      {/* Create / Edit dialog */}
      <Dialog open={!!dialog} onClose={() => setDialog(null)} maxWidth="lg" fullWidth
        PaperProps={{ sx: { borderRadius: '24px', overflow: 'hidden', maxWidth: 1080 } }}>
        {/* The person, on the brand colour */}
        <Box sx={{ position: 'relative', overflow: 'hidden', flexShrink: 0, px: 3, py: 2, color: '#fff', background: B.banner }}>
          <Box aria-hidden sx={{ position: 'absolute', top: -70, right: -30, width: 200, height: 200, borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,255,255,.22), transparent 65%)' }} />
          <Stack direction="row" spacing={1.75} alignItems="center" sx={{ position: 'relative' }}>
            <Avatar sx={{ width: 50, height: 50, fontSize: 18, fontWeight: 900, color: B.main, bgcolor: '#fff', border: '3px solid rgba(255,255,255,.6)' }}>
              {dialog === 'create'
                ? <AddIcon />
                : `${(form.firstName || '?')[0] || ''}${(form.lastName || '')[0] || ''}`.toUpperCase()}
            </Avatar>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '.12em', textTransform: 'uppercase', opacity: 0.8 }}>
                {dialog === 'create' ? 'New account' : 'Edit account'}
              </Typography>
              <Typography sx={{ fontSize: 20, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.2 }} noWrap>
                {dialog === 'create' ? 'Add new user' : `${form.firstName} ${form.lastName}`}
              </Typography>
              <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
                {form.role && <Box component="span" sx={{ px: 1.1, py: 0.3, borderRadius: 99, fontSize: 12, fontWeight: 800, bgcolor: 'rgba(255,255,255,.2)', border: '1px solid rgba(255,255,255,.3)' }}>{roleMeta(form.role).label}</Box>}
                {dialog === 'edit' && form.email && <Typography sx={{ fontSize: 12.5, opacity: 0.85 }} noWrap>{form.email}</Typography>}
              </Stack>
            </Box>
            <IconButton onClick={() => setDialog(null)} aria-label="Close" sx={{ color: '#fff', bgcolor: 'rgba(255,255,255,.14)', '&:hover': { bgcolor: 'rgba(255,255,255,.24)' } }}><CloseIcon /></IconButton>
          </Stack>
        </Box>

        {/* autoComplete off on the whole form, so the browser does not treat it as a sign-in */}
        <DialogContent component="form" autoComplete="off" onSubmit={(e) => e.preventDefault()}
          sx={{ p: { xs: 1.75, sm: 2 }, bgcolor: (t) => (t.palette.mode === 'dark' ? 'background.default' : alpha(B.main, 0.025)), '& .MuiOutlinedInput-root': { borderRadius: '12px' } }}>
          {error && <Alert severity="error" sx={{ mb: 2, borderRadius: '14px' }}>{error}</Alert>}

          <Box sx={{ display: 'grid', gap: 1.5, alignItems: 'start', gridTemplateColumns: { xs: '1fr', md: 'minmax(0,1fr) minmax(0,1fr)' } }}>
          <Stack spacing={1.5}>
            {/* Identity */}
            <FormSection B={B} icon={BadgeIcon} title="Identity" sub="Who they are and how to reach them">
              <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
                <TextField label="First name" fullWidth size="small" inputProps={noAutofill('first-name')} value={form.firstName || ''} onChange={(e) => setForm({ ...form, firstName: e.target.value })} required />
                <TextField label="Last name" fullWidth size="small" inputProps={noAutofill('last-name')} value={form.lastName || ''} onChange={(e) => setForm({ ...form, lastName: e.target.value })} required />
                <TextField label="Email address" type="email" fullWidth size="small" value={form.email || ''} inputProps={noAutofill('user-email')}
                  onChange={(e) => setForm({ ...form, email: e.target.value })} required sx={{ gridColumn: '1 / -1' }}
                  helperText={dialog === 'edit' ? 'Changing this updates their sign-in email — they will be notified.' : undefined} />
                <TextField label="Job title" fullWidth size="small" inputProps={noAutofill('job-title')} value={form.jobTitle || ''} onChange={(e) => setForm({ ...form, jobTitle: e.target.value })} />
                <TextField label="Phone" fullWidth size="small" placeholder="+255 7XX XXX XXX" inputProps={{ ...noAutofill('user-phone'), inputMode: 'tel' }}
                  value={form.phone || ''} onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  error={phoneLooksWrong(form.phone)} helperText={phoneLooksWrong(form.phone) ? 'This does not look like a phone number' : undefined} />
              </Box>
            </FormSection>

            {/* Account setup (create) / password reset (edit) */}
            <FormSection B={B} icon={LockIcon} title={dialog === 'create' ? 'Account setup' : 'Password'}
              sub={dialog === 'create' ? 'How they get into their account' : 'Their password stays as it is unless you set a new one'}>
              {dialog === 'create' ? (
                <Stack spacing={1.5}>
                  <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: '1fr 1fr' }}>
                    {[['invite', SendIcon, 'Send invitation', 'Email link to set password'], ['password', LockIcon, 'Set password', 'Admin sets password now']].map(([opt, Icon, title, sub]) => {
                      const on = form.accountSetup === opt;
                      return (
                        <Box key={opt} role="button" tabIndex={0} aria-pressed={on}
                          onClick={() => setForm({ ...form, accountSetup: opt, password: '' })}
                          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setForm({ ...form, accountSetup: opt, password: '' }); } }}
                          sx={{ p: 1.5, borderRadius: '14px', cursor: 'pointer', border: '1.5px solid', borderColor: on ? B.main : 'divider', bgcolor: on ? alpha(B.main, 0.07) : 'background.paper', transition: 'all .15s', '&:hover': { borderColor: alpha(B.main, 0.6) } }}>
                          <Stack direction="row" spacing={1.25} alignItems="center">
                            <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, color: on ? '#fff' : B.main, bgcolor: on ? B.main : alpha(B.main, 0.1) }}><Icon sx={{ fontSize: 18 }} /></Box>
                            <Box sx={{ minWidth: 0 }}>
                              <Typography sx={{ fontSize: 13.5, fontWeight: 850, color: on ? B.main : 'text.primary' }}>{title}</Typography>
                              <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{sub}</Typography>
                            </Box>
                          </Stack>
                        </Box>
                      );
                    })}
                  </Box>
                  {form.accountSetup === 'password' && (
                    <SecretField label="Password" name="new-user-password" size="small" required value={form.password || ''}
                      onChange={(v) => setForm({ ...form, password: v })} helperText="At least 8 characters" />
                  )}
                </Stack>
              ) : form.resetPw ? (
                <Stack spacing={1}>
                  <SecretField label="New password for this user" name="reset-user-password" size="small" value={form.password || ''}
                    onChange={(v) => setForm({ ...form, password: v })}
                    error={Boolean(form.password) && form.password.length < 8}
                    helperText={form.password && form.password.length < 8 ? 'At least 8 characters' : 'At least 8 characters — they will use this to sign in'} />
                  <Button size="small" onClick={() => setForm({ ...form, resetPw: false, password: '' })} sx={{ alignSelf: 'flex-start', textTransform: 'none', fontWeight: 700, borderRadius: '10px' }}>
                    Keep their current password
                  </Button>
                </Stack>
              ) : (
                <Stack direction="row" spacing={1.5} alignItems="center" sx={{ p: 1.25, borderRadius: '14px', bgcolor: 'background.paper', border: '1px dashed', borderColor: 'divider' }}>
                  <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', color: '#16a34a', bgcolor: alpha('#16a34a', 0.1), flexShrink: 0 }}><CheckIcon sx={{ fontSize: 18 }} /></Box>
                  <Typography sx={{ flex: 1, fontSize: 13, fontWeight: 700 }}>Password unchanged</Typography>
                  <Button size="small" variant="outlined" startIcon={<LockResetIcon />} onClick={() => setForm({ ...form, resetPw: true, password: '' })}
                    sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px', color: B.main, borderColor: alpha(B.main, 0.4) }}>
                    Reset password
                  </Button>
                </Stack>
              )}
            </FormSection>

          </Stack>
          <Stack spacing={1.5}>
            {/* Role & department */}
            <FormSection B={B} icon={ShieldIcon} title="Role & department" sub="What they can see and do">
              <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
                <TextField select label="Role" fullWidth size="small" value={form.role || 'EMPLOYEE'}
                  onChange={(e) => {
                    const role = e.target.value;
                    setForm({
                      ...form, role,
                      driverPool: role === 'DRIVER' ? (form.driverPool || (tab === 'reserve' ? 'reserve' : 'regular')) : form.driverPool,
                      departmentId: (role === 'DRIVER' || role === 'TRANSPORT_COORDINATOR') ? fleetDeptId() : form.departmentId,
                    });
                  }}
                  disabled={dialog === 'edit' && form.id === me?.id}
                  helperText={dialog === 'edit' && form.id === me?.id ? 'You cannot change your own role' : undefined}>
                  {ROLES.filter((r) => r.value !== 'SUPER_ADMIN' || me?.role === 'SUPER_ADMIN' || form.role === 'SUPER_ADMIN').flatMap((r, i, list) => [
                    ...(i === 0 || list[i - 1].group !== r.group ? [<ListSubheader key={`g-${r.group}`} sx={{ fontWeight: 900, lineHeight: '32px', bgcolor: 'background.paper' }}>{r.group}</ListSubheader>] : []),
                    <MenuItem key={r.value} value={r.value} disabled={r.value === 'SUPER_ADMIN' && me?.role !== 'SUPER_ADMIN'} sx={{ pl: 3 }}>
                      <Chip size="small" color={r.color} label={r.label} sx={{ height: 22, fontSize: 11.5, fontWeight: 800, borderRadius: '8px' }} />
                    </MenuItem>,
                  ])}
                </TextField>
                {form.role === 'DRIVER' && (
                  <TextField select label="Driver pool" fullWidth size="small" value={form.driverPool || 'regular'}
                    onChange={(e) => setForm({ ...form, driverPool: e.target.value })}
                    helperText={form.driverPool === 'reserve' ? 'Standby — assigned when needed' : 'Regular assigned driver'}>
                    <MenuItem value="regular">Regular driver</MenuItem>
                    <MenuItem value="reserve">Reserve driver</MenuItem>
                  </TextField>
                )}
                {form.role === 'DRIVER' ? (
                  <TextField label="Department" fullWidth size="small" value={fleetOperationsDept?.name || 'Fleet Operations'} disabled helperText="All drivers are under Fleet Operations" sx={{ gridColumn: '1 / -1' }} />
                ) : (
                  <TextField select label="Department" fullWidth size="small" value={form.departmentId || ''} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}>
                    <MenuItem value="">None</MenuItem>
                    {departments.map((d) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
                  </TextField>
                )}
              </Box>
              {form.role && (
                <Box sx={{ display: 'grid', gap: 1, mt: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
                  {[[VisibilityOutlinedIcon, 'Sees', info.sees], [BoltIcon, 'Can do', info.adds]].map(([Icon, label, text]) => (
                    <Stack key={label} direction="row" spacing={1} alignItems="flex-start" sx={{ p: 1.25, borderRadius: '12px', bgcolor: alpha(B.main, 0.05), border: '1px solid', borderColor: alpha(B.main, 0.12) }}>
                      <Icon sx={{ fontSize: 17, color: B.main, mt: 0.15 }} />
                      <Box sx={{ minWidth: 0 }}>
                        <Typography sx={{ fontSize: 11.5, fontWeight: 850, color: B.main, textTransform: 'uppercase', letterSpacing: '.06em' }}>{label}</Typography>
                        <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{text}</Typography>
                      </Box>
                    </Stack>
                  ))}
                </Box>
              )}
            </FormSection>

            {/* Company access */}
            <FormSection B={B} icon={BusinessIcon} title="Company access" sub="Which companies' trucks, assets and people they see">
              <Stack spacing={1.5}>
                <TextField select label="Primary company" fullWidth size="small" value={form.companyId || ''} onChange={(e) => setForm({ ...form, companyId: e.target.value })}>
                  <MenuItem value="">None</MenuItem>
                  {companies.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}{c.shortName ? ` (${c.shortName})` : ''}</MenuItem>)}
                </TextField>
                <ToggleRow B={B} title="Access all companies (group-wide)" sub="Recommended for Super Admins and group executives."
                  checked={!!form.allCompanies} onChange={(v) => setForm({ ...form, allCompanies: v })} />
                {!form.allCompanies && (
                  <FormControl fullWidth size="small">
                    <InputLabel id="co-access-label">Additional companies</InputLabel>
                    <Select
                      labelId="co-access-label" multiple
                      value={form.companyIds || []}
                      onChange={(e) => setForm({ ...form, companyIds: typeof e.target.value === 'string' ? e.target.value.split(',') : e.target.value })}
                      input={<OutlinedInput label="Additional companies" />}
                      renderValue={(selected) => (
                        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                          {selected.length === 0 ? <Typography variant="body2" color="text.secondary">Primary only</Typography>
                            : selected.map((id) => { const c = companies.find((x) => x.id === id); return <Chip key={id} size="small" label={c?.shortName || c?.name || id} sx={{ borderRadius: '8px', fontWeight: 700 }} />; })}
                        </Stack>
                      )}
                    >
                      {companies.map((c) => (
                        <MenuItem key={c.id} value={c.id}>
                          <Checkbox size="small" checked={(form.companyIds || []).indexOf(c.id) > -1} />
                          <ListItemText primary={c.name} secondary={c.shortName} />
                        </MenuItem>
                      ))}
                    </Select>
                    <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5, ml: 1.75 }}>
                      They'll see assets & users for these companies plus their primary.
                    </Typography>
                  </FormControl>
                )}
              </Stack>
            </FormSection>

            {dialog === 'edit' && (
              <ToggleRow B={B} tone={form.isActive ? '#16a34a' : '#dc2626'}
                title={form.isActive ? 'Account active' : 'Account inactive (cannot log in)'}
                sub={form.id === me?.id ? 'You cannot switch off your own account' : form.isActive ? 'They can sign in and use the system' : 'Sign-in is blocked until you switch this back on'}
                checked={!!form.isActive} disabled={form.id === me?.id} onChange={(v) => setForm({ ...form, isActive: v })} />
            )}
          </Stack>
          </Box>
        </DialogContent>

        <DialogActions sx={{ px: 3, py: 1.5, flexShrink: 0, borderTop: 1, borderColor: 'divider', gap: 1 }}>
          {/* Resend invitation — visible in edit mode for users who have never logged in */}
          {dialog === 'edit' && !form.lastLoginAt && !form.invitationAcceptedAt && (
            <Tooltip title="Send a new invitation link to this user's email">
              <Button variant="outlined" startIcon={<SendIcon />}
                sx={{ borderRadius: '12px', mr: 'auto', textTransform: 'none', fontWeight: 800, color: B.main, borderColor: alpha(B.main, 0.4) }}
                onClick={() => { setDialog(null); resendInvitation(form); }}>
                Resend invitation
              </Button>
            </Tooltip>
          )}
          <Button onClick={() => setDialog(null)} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
          <Button variant="contained" disableElevation onClick={submit}
            sx={{ borderRadius: '12px', minWidth: 140, height: 42, textTransform: 'none', fontWeight: 850, bgcolor: B.main, '&:hover': { bgcolor: B.dark } }}
            disabled={saving || !String(form.firstName || '').trim() || !String(form.lastName || '').trim()
              || (dialog === 'create' && (!String(form.email || '').trim() || (form.accountSetup === 'password' && String(form.password || '').length < 8)))
              || (dialog === 'edit' && Boolean(form.password) && String(form.password).length < 8)}>
            {saving ? 'Saving…' : dialog === 'create' ? 'Create user' : 'Save changes'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!assignDialog} onClose={() => setAssignDialog(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ bgcolor: 'grey.100' }}>Assign truck</DialogTitle>
        <DialogContent sx={{ pt: 2 }}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {assignDialog ? `${assignDialog.firstName} ${assignDialog.lastName}` : ''}
            {tab === 'reserve' ? ' — reserve / emergency assignment' : ''}
          </Typography>
          <Stack spacing={2}>
            <SearchableTruckSelect
              vehicles={vehicles}
              value={assignForm.vehicleId}
              onChange={(vehicleId) => setAssignForm({ ...assignForm, vehicleId })}
              label="Truck"
              helperText="Search by registration, make, or model"
            />
            <TextField
              label="Reason (optional)"
              fullWidth
              multiline
              minRows={2}
              value={assignForm.reason}
              onChange={(e) => setAssignForm({ ...assignForm, reason: e.target.value })}
              placeholder={tab === 'reserve' ? 'e.g. Emergency cover, breakdown replacement' : 'e.g. New route assignment'}
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setAssignDialog(null)}>Cancel</Button>
          <Button variant="contained" onClick={submitAssignTruck} disabled={saving || !assignForm.vehicleId}>
            {saving ? 'Assigning…' : 'Assign truck'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Roles & permissions reference */}
      <Dialog open={permsOpen} onClose={() => setPermsOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>Roles & Permissions</DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Access is role-based: each capability requires a minimum role. A higher role inherits everything below it.
          </Typography>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Capability</TableCell>
                {ROLES.map((r) => <TableCell key={r.value} align="center">{r.label}</TableCell>)}
              </TableRow>
            </TableHead>
            <TableBody>
              {CAPABILITIES.map((cap) => (
                <TableRow key={cap.label}>
                  <TableCell>{cap.label}</TableCell>
                  {ROLES.map((r) => (
                    <TableCell key={r.value} align="center">
                      {RANK[r.value] >= RANK[cap.min]
                        ? <CheckIcon fontSize="small" sx={{ color: theme.palette.success.main }} />
                        : <CloseIcon fontSize="small" sx={{ color: theme.palette.text.disabled }} />}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Divider sx={{ my: 2 }} />
          {ROLES.map((r) => (
            <Box key={r.value} sx={{ mb: 1.5 }}>
              <Chip size="small" color={r.color} label={r.label} sx={{ mb: 0.5 }} />
              <Typography variant="body2"><strong>Sees:</strong> {roleInfo(r.value).sees}</Typography>
              <Typography variant="body2"><strong>Adds:</strong> {roleInfo(r.value).adds}</Typography>
            </Box>
          ))}
        </DialogContent>
        <DialogActions><Button onClick={() => setPermsOpen(false)}>Close</Button></DialogActions>
      </Dialog>
    </Box>
  );
}

// Split user card: avatar band on top, name/role/company on the bottom. Click to edit.
/** One titled card inside the user dialog. */
function FormSection({ B, icon: Icon, title, sub, children }) {
  return (
    <Box sx={{ p: { xs: 1.5, sm: 1.75 }, borderRadius: '18px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', boxShadow: '0 10px 24px -22px rgba(15,23,42,.45)' }}>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.5 }}>
        <Box sx={{ width: 32, height: 32, borderRadius: '11px', display: 'grid', placeItems: 'center', color: B.main, bgcolor: alpha(B.main, 0.1), flexShrink: 0 }}><Icon sx={{ fontSize: 19 }} /></Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 15, fontWeight: 900, letterSpacing: '-0.01em' }}>{title}</Typography>
          {sub && <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{sub}</Typography>}
        </Box>
      </Stack>
      {children}
    </Box>
  );
}

/** A whole-row switch with a title and a line of explanation. */
function ToggleRow({ B, title, sub, checked, onChange, disabled, tone }) {
  const c = tone || B.main;
  return (
    <Box component="label" sx={{ display: 'flex', alignItems: 'center', gap: 1.5, p: 1.25, borderRadius: '14px', cursor: disabled ? 'default' : 'pointer', bgcolor: checked ? alpha(c, 0.06) : 'background.paper', border: '1px solid', borderColor: checked ? alpha(c, 0.3) : 'divider', transition: 'all .15s' }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: 13.5, fontWeight: 800 }}>{title}</Typography>
        {sub && <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{sub}</Typography>}
      </Box>
      <Switch checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} inputProps={{ 'aria-label': title }} />
    </Box>
  );
}

function UserCardGrid({ rows, loading, tab, canManage, onOpen, onAssign, inviteStatus, onResendInvite }) {
  if (loading) {
    return <Grid container spacing={2}>{[...Array(8)].map((_, i) => <Grid item xs={12} sm={6} md={4} lg={3} key={i}><Card sx={{ height: 210 }} /></Grid>)}</Grid>;
  }
  if (!rows.length) {
    const emptyLabel = tab === 'staff' ? 'No staff match your filters.' : tab === 'reserve' ? 'No reserve drivers yet. Add one with the Reserve driver pool.' : 'No drivers match your filters.';
    return <Card sx={{ p: 6, textAlign: 'center' }}><Typography color="text.secondary">{emptyLabel}</Typography></Card>;
  }
  return (
    <Grid container spacing={2}>
      {rows.map((u) => {
        const meta = roleMeta(u.role);
        const initials = `${u.firstName?.[0] || ''}${u.lastName?.[0] || ''}`.toUpperCase();
        const access = u.allCompanies || u.role === 'SUPER_ADMIN' ? 'All companies' : (u.companies?.length ? `${u.companies.length} companies` : (u.company?.shortName || u.company?.name || 'Primary only'));
        const truck = u.driverProfile?.assignedVehicle?.registrationNumber;
        const isDriverTab = tab === 'drivers' || tab === 'reserve';
        return (
          <Grid item xs={12} sm={6} md={4} lg={3} key={u.id}>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75, height: '100%' }}>
              <Card sx={{ opacity: u.isActive === false ? 0.6 : 1, '&:hover': { transform: 'translateY(-2px)', boxShadow: 6 }, transition: 'transform .18s ease, box-shadow .18s ease' }}>
                <CardActionArea onClick={() => onOpen(u)} sx={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch' }}>
                  <Box sx={{
                    pt: 2, pb: 1.5, display: 'grid', placeItems: 'center',
                    background: (t) => tab === 'reserve'
                      ? `linear-gradient(135deg, ${t.palette.warning.light}22, ${t.palette.warning.dark}18)`
                      : `linear-gradient(135deg, ${t.palette.primary.light}1f, ${t.palette.primary.dark}1f)`,
                  }}>
                    <Avatar src={u.avatarUrl || undefined} sx={{ width: 56, height: 56, fontSize: 20, fontWeight: 700, bgcolor: tab === 'reserve' ? 'warning.main' : 'primary.main' }}>
                      {initials || '?'}
                    </Avatar>
                  </Box>
                  <Divider />
                  <Box sx={{ px: 2, pt: 1.25, pb: 1.5, width: '100%', textAlign: 'center' }}>
                    <Typography fontWeight={700} noWrap>{u.firstName} {u.lastName}</Typography>
                    <Typography variant="caption" color="text.secondary" noWrap display="block">{u.jobTitle || u.email}</Typography>
                    <Stack direction="row" spacing={0.5} justifyContent="center" sx={{ mt: 0.75 }} flexWrap="wrap" useFlexGap>
                      {isDriverTab ? (
                        <>
                          <Chip size="small" color={u.driverProfile?.category === 'RESERVE' ? 'warning' : meta.color} label={u.driverProfile?.category === 'RESERVE' ? 'Reserve' : meta.label} />
                          {truck && <Chip size="small" icon={<LocalShippingIcon />} label={truck} color="info" variant="outlined" />}
                          {!truck && isDriverTab && <Chip size="small" variant="outlined" label="No truck" />}
                        </>
                      ) : (
                        <Chip size="small" color={meta.color} label={meta.label} />
                      )}
                    </Stack>
                    <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>{access}</Typography>
                    {inviteStatus && (() => {
                      const s = inviteStatus(u);
                      return s && !u.lastLoginAt ? (
                        <Chip size="small" icon={s.icon} label={s.label} color={s.color} variant="outlined" sx={{ mt: 0.5, height: 20, fontSize: 11 }} />
                      ) : null;
                    })()}
                  </Box>
                </CardActionArea>
              </Card>
              {isDriverTab && onAssign && (
                <Button fullWidth size="small" variant="outlined" startIcon={<LocalShippingIcon />} sx={{ borderRadius: 2 }} onClick={() => onAssign(u)}>Assign truck</Button>
              )}
              {onResendInvite && !isDriverTab && !u.invitationAcceptedAt && (
                <Button fullWidth size="small" variant="outlined" color="info" startIcon={<SendIcon />} sx={{ borderRadius: 2, fontWeight: 600 }} onClick={() => onResendInvite(u)}>
                  {u.invitationSentAt ? 'Resend invitation' : 'Send invitation'}
                </Button>
              )}
            </Box>
          </Grid>
        );
      })}
    </Grid>
  );
}
