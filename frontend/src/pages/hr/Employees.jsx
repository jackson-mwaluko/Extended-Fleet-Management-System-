/*
 * Employee Management: directory and organisation chart.
 *
 * Banner; summary cards (total with the month's change, active, drivers,
 * on leave, inactive); filters (search, department, status, staff type,
 * hire date); the directory table; and the step-by-step Add Employee form,
 * which collects a new hire's education, experience and documents.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Avatar, Box, Button, ButtonBase, Card, Chip, IconButton, InputAdornment, LinearProgress, ListItemIcon, Menu, MenuItem, Pagination,
  Skeleton, Stack, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/AddRounded';
import SearchIcon from '@mui/icons-material/Search';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import DirectoryIcon from '@mui/icons-material/BadgeOutlined';
import OrgIcon from '@mui/icons-material/AccountTreeOutlined';
import ActiveIcon from '@mui/icons-material/HowToRegOutlined';
import DriverIcon from '@mui/icons-material/LocalShippingOutlined';
import LeaveIcon from '@mui/icons-material/BeachAccessOutlined';
import InactiveIcon from '@mui/icons-material/PersonOffOutlined';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import MoreIcon from '@mui/icons-material/MoreHorizRounded';
import ViewIcon from '@mui/icons-material/VisibilityOutlined';
import EditIcon from '@mui/icons-material/EditOutlined';
import DocIcon from '@mui/icons-material/DescriptionOutlined';
import UpIcon from '@mui/icons-material/ArrowUpwardRounded';
import DownIcon from '@mui/icons-material/ArrowDownwardRounded';
import { api, getActingCompany } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { HOWO_PICTURE, TRACTOR_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { hasHrPermission } from '../../utils/hrPermissions.js';
import BulkTools from '../../components/common/BulkTools.jsx';
import EmployeeFormDialog, { STAFF_TYPES, EMPLOYEE_STATUSES, STATUS_COLOR, formFromEmployee } from '../../components/hr/EmployeeFormDialog.jsx';
import OrgChart from './OrgChart.jsx';
import { TYPE } from '../../theme/typeScale.js';

const card = {
  borderRadius: '18px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.07), backgroundImage: 'none',
  boxShadow: (t) => (t.palette.mode === 'light' ? '0 1px 2px rgba(16,24,40,.04), 0 8px 24px rgba(16,24,40,.05)' : 'none'),
};
const pretty = (v) => String(v || '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const fullName = (r) => [r.firstName, r.middleName, r.lastName].filter(Boolean).join(' ');
const initials = (r) => `${r.firstName?.[0] || ''}${r.lastName?.[0] || ''}`.toUpperCase();
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const ymd = (d) => d.toISOString().slice(0, 10);

/** Hire-date windows for the filter: [value, label, from()]. */
export const HIRE_WINDOWS = [
  ['', 'Any hire date'],
  ['30d', 'Last 30 days', () => new Date(Date.now() - 30 * 86400000)],
  ['90d', 'Last 3 months', () => new Date(Date.now() - 90 * 86400000)],
  ['year', 'This year', () => new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1))],
  ['1y', 'Over a year ago', null, () => new Date(Date.now() - 365 * 86400000)],
];
export function hireRange(key) {
  const w = HIRE_WINDOWS.find((x) => x[0] === key);
  if (!w || !key) return {};
  return { ...(w[2] ? { hiredFrom: ymd(w[2]()) } : {}), ...(w[3] ? { hiredTo: ymd(w[3]()) } : {}) };
}

export const LICENCE_CHIP = {
  EXPIRED: { label: 'Licence expired', color: 'error' },
  EXPIRING: { label: 'Licence expiring', color: 'warning' },
  MISSING: { label: 'No licence on file', color: 'default' },
};

/* ── Pieces ─────────────────────────────────────────────────────────────── */

function Hero() {
  const convoy = [[TRACTOR_PICTURE, 46, 0.6], [HOWO_PICTURE, 56, 0.75], [HOWO_PICTURE, 70, 0.9], [TRACTOR_PICTURE, 86, 1]];
  return (
    <Box sx={{
      ...card, position: 'relative', overflow: 'hidden', px: { xs: 2, md: 3 }, py: 2.25,
      background: (t) => (t.palette.mode === 'light' ? `linear-gradient(100deg, ${t.palette.background.paper} 0%, ${t.palette.background.paper} 45%, ${alpha('#dbeafe', 0.9)} 100%)` : t.palette.background.paper),
    }}>
      <Box component="svg" viewBox="0 0 600 100" preserveAspectRatio="none" aria-hidden sx={{ position: 'absolute', right: 0, bottom: 0, width: { xs: '100%', md: '55%' }, height: '80%', pointerEvents: 'none' }}>
        <path d="M0 100 C 140 88, 240 34, 380 44 S 540 22, 600 14 L 600 100 Z" fill={alpha('#3b82f6', 0.1)} />
        <path d="M120 100 C 250 92, 340 62, 460 68 S 570 52, 600 46 L 600 100 Z" fill={alpha('#6366f1', 0.1)} />
      </Box>
      <Stack aria-hidden direction="row" alignItems="flex-end" spacing={-1.5} sx={{ position: 'absolute', right: 20, bottom: 4, display: { xs: 'none', md: 'flex' }, pointerEvents: 'none' }}>
        {convoy.map(([src, h, o], i) => <Box key={i} component="img" src={src} alt="" sx={{ height: h, opacity: o, filter: 'drop-shadow(0 6px 10px rgba(15,23,42,.2))' }} />)}
      </Stack>
      <Stack direction="row" spacing={2} alignItems="center" sx={{ position: 'relative', maxWidth: { md: '60%' } }}>
        <Box sx={{ width: 58, height: 58, borderRadius: '16px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), flexShrink: 0 }}>
          <PeopleIcon sx={{ fontSize: 30 }} />
        </Box>
        <Box>
          <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.02em' }}>Employee Management</Typography>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.lede }}>Maintain employee records, profiles, and employment details</Typography>
        </Box>
      </Stack>
    </Box>
  );
}

function Stat({ icon: Icon, label, value, color, extra, onClick, active }) {
  return (
    <ButtonBase onClick={onClick} aria-pressed={active} sx={{ ...card, p: 2, gap: 1.75, justifyContent: 'flex-start', textAlign: 'left', width: '100%', outline: active ? '2px solid' : 'none', outlineColor: color }}>
      <Box sx={{ width: 50, height: 50, borderRadius: '14px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.12), flexShrink: 0 }}><Icon /></Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: TYPE.lede, fontWeight: 600 }} color="text.secondary">{label}</Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography sx={{ fontSize: TYPE.figure, fontWeight: 900, lineHeight: 1.2 }}>{value ?? <Skeleton width={40} />}</Typography>
          {extra}
        </Stack>
      </Box>
    </ButtonBase>
  );
}

function Change({ value }) {
  if (value == null) return null;
  const up = value >= 0;
  return (
    <Tooltip title="Change in headcount since the 1st of this month">
      <Chip size="small" icon={up ? <UpIcon /> : <DownIcon />} label={`${up ? '+' : ''}${value}%`}
        sx={{ height: 22, fontWeight: 700, color: up ? 'success.dark' : 'error.dark', bgcolor: (t) => alpha(up ? t.palette.success.main : t.palette.error.main, 0.12), '& .MuiChip-icon': { color: 'inherit', fontSize: TYPE.body } }} />
    </Tooltip>
  );
}

export function StatusPill({ status }) {
  const color = STATUS_COLOR[status] || '#94a3b8';
  return (
    <Chip size="small" label={pretty(status)} icon={<Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: color, ml: '8px !important' }} />}
      sx={{ fontWeight: 700, color, bgcolor: alpha(color, 0.12), height: 24 }} />
  );
}

function DriverLine({ fleet }) {
  if (!fleet) return null;
  const licence = LICENCE_CHIP[fleet.licence?.status];
  return (
    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 0.25 }}>
      <Typography variant="caption" color="text.secondary" noWrap>{fleet.driverCode || 'Driver'}{fleet.truck ? ` · ${fleet.truck.registrationNumber}` : ' · no truck'}</Typography>
      {licence && <Chip size="small" variant="outlined" color={licence.color} label={licence.label} sx={{ height: 18, fontSize: TYPE.tiny }} />}
    </Stack>
  );
}

const filterSx = { minWidth: 150, '& .MuiOutlinedInput-root': { borderRadius: '10px', bgcolor: 'background.paper' } };

/* ── Page ───────────────────────────────────────────────────────────────── */

export default function Employees() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();
  const canCreate = hasHrPermission(user, 'hr.employee.create');
  const canEdit = hasHrPermission(user, 'hr.employee.edit');
  const canExport = hasHrPermission(user, 'hr.employee.export');
  const canDocs = hasHrPermission(user, 'hr.employee.documents.manage');

  const [searchParams, setSearchParams] = useSearchParams();
  const view = searchParams.get('view') === 'org' ? 'org' : 'directory';
  const staffType = STAFF_TYPES.includes(searchParams.get('staffType')) ? searchParams.get('staffType') : '';
  const setParam = (key, value) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value); else next.delete(key);
    setSearchParams(next, { replace: true });
  };

  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [status, setStatus] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [hired, setHired] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const stats = useApiData('/hr/employees/stats');
  const s = stats.data;
  const [lookups, setLookups] = useState({ companies: [], departments: [], branches: [], positions: [], jobGrades: [], employmentTypes: [], managers: [], vehicles: [], coordinators: [] });
  const [lookupsLoaded, setLookupsLoaded] = useState(false);
  const [dialog, setDialog] = useState(null); // { mode, initial }
  const [menu, setMenu] = useState(null); // { anchor, row }

  useEffect(() => { const t = setTimeout(() => setDebounced(search.trim()), 300); return () => clearTimeout(t); }, [search]);
  useEffect(() => { setPage(1); }, [debounced, status, departmentId, hired, staffType]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/hr/employees', {
        params: { search: debounced || undefined, status: status || undefined, staffType: staffType || undefined, departmentId: departmentId || undefined, ...hireRange(hired), page, limit: pageSize },
      });
      setRows(data.data || []);
      setTotal(data.meta?.total ?? (data.data || []).length);
    } catch { setRows([]); setTotal(0); } finally { setLoading(false); }
  }, [debounced, status, staffType, departmentId, hired, page]);
  useEffect(() => { if (view === 'directory') load(); }, [load, view]);

  const loadLookups = useCallback(async () => {
    const safe = async (url) => { try { const { data } = await api.get(url); return data.data || []; } catch { return []; } };
    const [companies, departments, branches, positions, jobGrades, employmentTypes, managers, fleetSetup] = await Promise.all([
      safe('/companies'), safe('/departments'), safe('/hr/branches'), safe('/hr/positions'),
      safe('/hr/job-grades'), safe('/hr/employment-types'), safe('/hr/employees/lookups/managers'), safe('/hr/employees/lookups/fleet-setup'),
    ]);
    const fleet = Array.isArray(fleetSetup) ? {} : fleetSetup;
    const next = { companies, departments, branches, positions, jobGrades, employmentTypes, managers, vehicles: fleet.vehicles || [], coordinators: fleet.coordinators || [] };
    setLookups(next); setLookupsLoaded(true);
    return next;
  }, []);
  // Departments feed the filter, so load lookups up front.
  useEffect(() => { loadLookups(); }, [loadLookups]);

  const openCreate = async () => {
    const lk = lookupsLoaded ? lookups : await loadLookups();
    const acting = getActingCompany();
    const companyId = (acting && acting !== 'ALL' && lk.companies.some((c) => c.id === acting)) ? acting : (lk.companies.length === 1 ? lk.companies[0].id : '');
    setDialog({ mode: 'create', initial: { companyId, staffType: staffType === 'DRIVER' ? 'DRIVER' : 'STAFF', userRole: staffType === 'DRIVER' ? 'DRIVER' : 'EMPLOYEE' } });
  };
  const openEdit = async (row) => {
    if (!lookupsLoaded) await loadLookups();
    setDialog({ mode: 'edit', initial: formFromEmployee(row) });
  };

  // ?new=1 (the HR dashboard's Add Employee) opens the form once.
  useEffect(() => {
    if (searchParams.get('new') !== '1') return;
    setParam('new', '');
    if (canCreate) openCreate();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const onSaved = ({ employee, account, fleetStatus, failedUploads = [] }) => {
    if (dialog?.mode === 'create') toast.success(`Employee ${employee?.employeeNo || ''} created`);
    else toast.success(fleetStatus === 'restricted' ? 'Employee updated. Fleet now shows the driver as restricted.' : fleetStatus === 'reinstated' ? 'Employee updated. The driver is available in Fleet again.' : 'Employee updated');
    if (account) toast.info(`Login: ${account.loginIdentifier || account.user?.username || account.user?.email} · temporary password: ${account.tempPassword}`);
    if (failedUploads.length) toast.error(`Saved, but these documents did not upload: ${failedUploads.join(', ')}. Add them on the profile.`);
    setDialog(null);
    load(); stats.refresh?.();
  };

  const reset = () => { setSearch(''); setStatus(''); setDepartmentId(''); setHired(''); setParam('staffType', ''); };
  const filtered = !!(search || status || departmentId || hired || staffType);
  const from = total ? (page - 1) * pageSize + 1 : 0;
  const to = Math.min(page * pageSize, total);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const statusCard = (value) => () => setStatus((cur) => (cur === value ? '' : value));
  const deptOptions = useMemo(() => [...lookups.departments].sort((a, b) => a.name.localeCompare(b.name)), [lookups.departments]);

  return (
    <Box sx={{ display: 'grid', gap: 2 }}>
      <Hero />

      <Tabs value={view} onChange={(_e, v) => setParam('view', v === 'org' ? 'org' : '')} sx={{ '& .MuiTab-root': { textTransform: 'none', fontWeight: 700, fontSize: TYPE.body, minHeight: 48 } }}>
        <Tab value="directory" icon={<DirectoryIcon fontSize="small" />} iconPosition="start" label="Employee Directory" />
        <Tab value="org" icon={<OrgIcon fontSize="small" />} iconPosition="start" label="Organisation Chart" />
      </Tabs>

      {view === 'org' ? <Card sx={{ ...card, p: 2.5 }}><OrgChart /></Card> : (<>
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(5, 1fr)' } }}>
          <Stat icon={PeopleIcon} label="Total Employees" value={s?.total} color="#2563eb" extra={<Change value={s?.change} />} onClick={reset} active={false} />
          <Stat icon={ActiveIcon} label="Active" value={s?.active} color="#16a34a" onClick={statusCard('ACTIVE')} active={status === 'ACTIVE'} />
          <Stat icon={DriverIcon} label="Drivers" value={s?.drivers} color="#6d28d9" extra={s ? <Typography variant="caption" color="text.secondary">Staff: {s.staff}</Typography> : null} onClick={() => setParam('staffType', staffType === 'DRIVER' ? '' : 'DRIVER')} active={staffType === 'DRIVER'} />
          <Stat icon={LeaveIcon} label="On Leave" value={s?.onLeave} color="#f59e0b" onClick={statusCard('ON_LEAVE')} active={status === 'ON_LEAVE'} />
          <Stat icon={InactiveIcon} label="Inactive" value={s?.inactive} color="#ef4444" onClick={statusCard('SUSPENDED')} active={status === 'SUSPENDED'} />
        </Box>

        <Card sx={{ ...card, overflow: 'hidden' }}>
          <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1.25} sx={{ p: 2 }} alignItems={{ lg: 'center' }}>
            <TextField size="small" placeholder="Search by name, employee ID, email, phone…" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ ...filterSx, flex: 1, minWidth: 240 }}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} inputProps={{ 'aria-label': 'Search employees' }} />
            <TextField select size="small" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} sx={filterSx} SelectProps={{ displayEmpty: true }} inputProps={{ 'aria-label': 'Department' }}>
              <MenuItem value="">All departments</MenuItem>
              {deptOptions.map((d) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
            </TextField>
            <TextField select size="small" value={status} onChange={(e) => setStatus(e.target.value)} sx={filterSx} SelectProps={{ displayEmpty: true }} inputProps={{ 'aria-label': 'Status' }}>
              <MenuItem value="">All statuses</MenuItem>
              {EMPLOYEE_STATUSES.map((v) => <MenuItem key={v} value={v}>{pretty(v)}</MenuItem>)}
            </TextField>
            <TextField select size="small" value={staffType} onChange={(e) => setParam('staffType', e.target.value)} sx={filterSx} SelectProps={{ displayEmpty: true }} inputProps={{ 'aria-label': 'Staff type' }}>
              <MenuItem value="">All staff types</MenuItem>
              {STAFF_TYPES.map((v) => <MenuItem key={v} value={v}>{pretty(v)}</MenuItem>)}
            </TextField>
            <TextField select size="small" value={hired} onChange={(e) => setHired(e.target.value)} sx={filterSx} SelectProps={{ displayEmpty: true }} inputProps={{ 'aria-label': 'Hire date' }}
              InputProps={{ startAdornment: <InputAdornment position="start"><CalendarIcon fontSize="small" /></InputAdornment> }}>
              {HIRE_WINDOWS.map(([v, label]) => <MenuItem key={v} value={v}>{v ? label : 'Hire Date'}</MenuItem>)}
            </TextField>
            {filtered && <Button onClick={reset} sx={{ fontWeight: 700 }}>Reset</Button>}
            <Stack direction="row" spacing={1} sx={{ ml: { lg: 'auto' } }}>
              <BulkTools label="employees" exportUrl={canExport ? '/hr/employees/export.xlsx' : undefined} templateUrl="/hr/employees/import-template.xlsx" importUrl="/hr/employees/import" canExport={canExport} canImport={canCreate} onDone={() => { load(); stats.refresh?.(); }} />
              {canCreate && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={openCreate} sx={{ borderRadius: '10px', fontWeight: 700, whiteSpace: 'nowrap', px: 2.5 }}>Add Employee</Button>}
            </Stack>
          </Stack>
          {loading && <LinearProgress sx={{ height: 2 }} />}

          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small" sx={{ minWidth: 900, '& th': { fontWeight: 700, color: 'text.secondary', bgcolor: (t) => alpha(t.palette.text.primary, 0.025), borderBottom: 0, py: 1.5 }, '& td': { py: 1.25 } }}>
              <TableHead>
                <TableRow>
                  <TableCell>Employee ID</TableCell><TableCell>Name</TableCell><TableCell>Department</TableCell><TableCell>Job Title</TableCell>
                  <TableCell>Phone</TableCell><TableCell>Hire Date</TableCell><TableCell>Status</TableCell><TableCell align="right">Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/hr/employees/${r.id}`)}>
                    <TableCell sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{r.employeeNo}</TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={1.25} alignItems="center">
                        <Avatar src={r.profilePhotoUrl || undefined} sx={{ width: 34, height: 34, fontSize: TYPE.lede, fontWeight: 700, bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: 'primary.main' }}>{initials(r)}</Avatar>
                        <Box sx={{ minWidth: 0 }}>
                          <Typography sx={{ fontSize: TYPE.body, fontWeight: 600 }} noWrap>{fullName(r)}</Typography>
                          {r.fleet ? <DriverLine fleet={r.fleet} /> : r.companyEmail && <Typography variant="caption" color="text.secondary" noWrap display="block">{r.companyEmail}</Typography>}
                        </Box>
                      </Stack>
                    </TableCell>
                    <TableCell>{r.department?.name || '—'}</TableCell>
                    <TableCell>{r.position?.title || (r.staffType === 'DRIVER' ? 'Driver' : '—')}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.personalPhone || '—'}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(r.employmentStartDate)}</TableCell>
                    <TableCell><StatusPill status={r.status} /></TableCell>
                    <TableCell align="right" onClick={(e) => e.stopPropagation()}>
                      <IconButton size="small" aria-label={`Actions for ${fullName(r)}`} onClick={(e) => setMenu({ anchor: e.currentTarget, row: r })}><MoreIcon /></IconButton>
                    </TableCell>
                  </TableRow>
                ))}
                {!loading && !rows.length && (
                  <TableRow><TableCell colSpan={8} sx={{ py: 6, textAlign: 'center' }}>
                    <Typography color="text.secondary">{filtered ? 'No employees match these filters.' : 'No employees yet.'}</Typography>
                    {filtered && <Button onClick={reset} sx={{ mt: 1 }}>Clear filters</Button>}
                  </TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </Box>

          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems="center" spacing={1} sx={{ px: 2, py: 1.5 }}>
            <Typography variant="body2" color="text.secondary">Showing <b>{from} – {to}</b> of <b>{total}</b> employees</Typography>
            <Pagination count={pages} page={page} onChange={(_e, p) => setPage(p)} color="primary" shape="rounded" />
          </Stack>
        </Card>
      </>)}

      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={() => setMenu(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        <MenuItem onClick={() => { navigate(`/hr/employees/${menu.row.id}`); setMenu(null); }}><ListItemIcon><ViewIcon fontSize="small" /></ListItemIcon>View profile</MenuItem>
        {canEdit && <MenuItem onClick={() => { const r = menu.row; setMenu(null); openEdit(r); }}><ListItemIcon><EditIcon fontSize="small" /></ListItemIcon>Edit</MenuItem>}
        <MenuItem onClick={() => { navigate(`/hr/employees/${menu.row.id}?tab=documents`); setMenu(null); }}><ListItemIcon><DocIcon fontSize="small" /></ListItemIcon>Documents</MenuItem>
      </Menu>

      <EmployeeFormDialog open={!!dialog} mode={dialog?.mode} initial={dialog?.initial} lookups={lookups} canDocs={canDocs} toast={toast} onClose={() => setDialog(null)} onSaved={onSaved} />
    </Box>
  );
}
