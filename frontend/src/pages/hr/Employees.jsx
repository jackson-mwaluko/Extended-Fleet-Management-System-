/*
 * Employee Management: directory and organisation chart.
 *
 * Page header with the bulk tools and Add Employee; figure cards (total with
 * the month's change, active, drivers, on leave, inactive) that double as
 * quick filters; filters (search, department, status, staff type, hire date);
 * the directory table; and the step-by-step Add Employee form, which collects
 * a new hire's education, experience and documents.
 *
 * Every text size is a plain number from the shared TYPE scale, so the page
 * follows the person's Text size setting.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Avatar, Box, Button, Card, Chip, IconButton, InputAdornment, LinearProgress, ListItemIcon, Menu, MenuItem, Pagination,
  Skeleton, Stack, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Typography,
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
import { api, getActingCompany } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { hasHrPermission } from '../../utils/hrPermissions.js';
import BulkTools from '../../components/common/BulkTools.jsx';
import EmployeeFormDialog, { STAFF_TYPES, EMPLOYEE_STATUSES, STATUS_COLOR, formFromEmployee } from '../../components/hr/EmployeeFormDialog.jsx';
import {
  Change, Foot, HR, HrPageHeader, Kpi, fit, hrButtonSx, hrCard, hrFieldSx, hrTableSx,
} from '../../components/hr/hrUi.jsx';
import OrgChart from './OrgChart.jsx';
import { TYPE } from '../../theme/typeScale.js';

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

/** A figure card that also filters the directory; a ring shows it is on. */
function FilterKpi({ active, color, ...props }) {
  return (
    <Box sx={{ borderRadius: '16px', outline: active ? `2px solid ${color}` : 'none', outlineOffset: 2, '& > *': { height: '100%' } }} aria-pressed={active}>
      <Kpi color={color} {...props} />
    </Box>
  );
}

export function StatusPill({ status }) {
  const color = STATUS_COLOR[status] || HR.grey;
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, px: 1, py: 0.3, borderRadius: '7px', fontSize: TYPE.small, fontWeight: 800, whiteSpace: 'nowrap', color, bgcolor: alpha(color, 0.12) }}>
      <Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: color, flexShrink: 0 }} />
      {pretty(status)}
    </Box>
  );
}

function DriverLine({ fleet }) {
  if (!fleet) return null;
  const licence = LICENCE_CHIP[fleet.licence?.status];
  return (
    <Stack direction="row" spacing={0.75} alignItems="center" useFlexGap flexWrap="wrap" sx={{ mt: 0.25, rowGap: 0.5 }}>
      <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{fleet.driverCode || 'Driver'}{fleet.truck ? ` · ${fleet.truck.registrationNumber}` : ' · no truck'}</Typography>
      {licence && <Chip size="small" variant="outlined" color={licence.color} label={licence.label} sx={{ height: 20, fontSize: TYPE.tiny, fontWeight: 750 }} />}
    </Stack>
  );
}

const filterSx = { ...hrFieldSx, minWidth: 170, flex: '1 1 170px', '& .MuiInputBase-input': { fontSize: TYPE.body } };

/* ── Page ───────────────────────────────────────────────────────────────── */

export default function Employees() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();
  const canCreate = hasHrPermission(user, 'hr.employee.create');
  const canEdit = hasHrPermission(user, 'hr.employee.edit');
  const canExport = hasHrPermission(user, 'hr.employee.export');
  const canDocs = hasHrPermission(user, 'hr.employee.documents.manage');
  const canBank = hasHrPermission(user, 'hr.employee.bank.manage');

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
    const safe = async (url, config) => { try { const { data } = await (config ? api.get(url, config) : api.get(url)); return data.data || []; } catch { return []; } };
    const [companies, departments, branches, positions, jobGrades, employmentTypes, managers, fleetSetup] = await Promise.all([
      safe('/companies', { params: { view: 'switcher' } }), safe('/departments'), safe('/hr/branches'), safe('/hr/positions'),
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

  const kpiValue = (v) => (v ?? <Skeleton width={48} />);

  return (
    <Box>
      <HrPageHeader
        icon={PeopleIcon}
        title="Employee Management"
        subtitle="Maintain employee records, profiles, and employment details"
        actions={(<>
          <BulkTools label="employees" exportUrl={canExport ? '/hr/employees/export.xlsx' : undefined} templateUrl="/hr/employees/import-template.xlsx" importUrl="/hr/employees/import" canExport={canExport} canImport={canCreate} onDone={() => { load(); stats.refresh?.(); }} />
          {canCreate && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={openCreate} sx={hrButtonSx}>Add Employee</Button>}
        </>)}
      />

      <Tabs value={view} onChange={(_e, v) => setParam('view', v === 'org' ? 'org' : '')} variant="scrollable" allowScrollButtonsMobile
        sx={{ mb: 2, borderBottom: 1, borderColor: 'divider', '& .MuiTab-root': { textTransform: 'none', fontWeight: 750, fontSize: TYPE.body, minHeight: 48 }, '& .MuiTabs-indicator': { height: 3, borderRadius: '3px 3px 0 0' } }}>
        <Tab value="directory" icon={<DirectoryIcon fontSize="small" />} iconPosition="start" label="Employee Directory" />
        <Tab value="org" icon={<OrgIcon fontSize="small" />} iconPosition="start" label="Organisation Chart" />
      </Tabs>

      {view === 'org' ? <Card sx={{ ...hrCard, p: 2.25 }}><OrgChart /></Card> : (<>
        <Box sx={fit(200)}>
          <FilterKpi icon={PeopleIcon} color={HR.blue} label="Total Employees" value={kpiValue(s?.total)} onClick={reset} ariaLabel="Show all employees" active={false}>
            <Change value={s?.change} suffix="this month" />
          </FilterKpi>
          <FilterKpi icon={ActiveIcon} color={HR.green} label="Active" value={kpiValue(s?.active)} onClick={statusCard('ACTIVE')} ariaLabel="Show active employees" active={status === 'ACTIVE'}>
            {s && s.total ? <Foot>{`${Math.round((s.active / s.total) * 100)}% of everyone`}</Foot> : null}
          </FilterKpi>
          <FilterKpi icon={DriverIcon} color={HR.primary} label="Drivers" value={kpiValue(s?.drivers)} onClick={() => setParam('staffType', staffType === 'DRIVER' ? '' : 'DRIVER')} ariaLabel="Show drivers" active={staffType === 'DRIVER'}>
            {s ? <Foot>{`Staff: ${s.staff}`}</Foot> : null}
          </FilterKpi>
          <FilterKpi icon={LeaveIcon} color={HR.orange} label="On Leave" value={kpiValue(s?.onLeave)} onClick={statusCard('ON_LEAVE')} ariaLabel="Show employees on leave" active={status === 'ON_LEAVE'} />
          <FilterKpi icon={InactiveIcon} color={HR.red} label="Inactive" value={kpiValue(s?.inactive)} onClick={statusCard('SUSPENDED')} ariaLabel="Show suspended employees" active={status === 'SUSPENDED'} />
        </Box>

        <Card sx={{ ...hrCard, overflow: 'hidden' }}>
          <Stack direction="row" spacing={1.25} useFlexGap flexWrap="wrap" alignItems="center" sx={{ p: 2, rowGap: 1.25 }}>
            <TextField size="small" placeholder="Search by name, employee ID, email, phone…" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ ...filterSx, flex: '3 1 260px' }}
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
            {filtered && <Button onClick={reset} sx={{ ...hrButtonSx, px: 1.5 }}>Reset</Button>}
          </Stack>
          {loading && <LinearProgress sx={{ height: 2 }} />}

          <Box sx={{ overflowX: 'auto', px: 1.5 }}>
            <Table size="small" sx={{ ...hrTableSx, minWidth: 900 }}>
              <TableHead>
                <TableRow>
                  <TableCell>Employee ID</TableCell><TableCell>Name</TableCell><TableCell>Department</TableCell><TableCell>Job Title</TableCell>
                  <TableCell>Phone</TableCell><TableCell>Hire Date</TableCell><TableCell>Status</TableCell><TableCell align="right">Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/hr/employees/${r.id}`)}>
                    <TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{r.employeeNo}</TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={1.25} alignItems="center">
                        <Avatar src={r.profilePhotoUrl || undefined} sx={{ width: 34, height: 34, fontSize: TYPE.small, fontWeight: 800, bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: 'primary.main' }}>{initials(r)}</Avatar>
                        <Box sx={{ minWidth: 0 }}>
                          <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{fullName(r)}</Typography>
                          {r.fleet ? <DriverLine fleet={r.fleet} /> : r.companyEmail && <Typography color="text.secondary" sx={{ fontSize: TYPE.small, wordBreak: 'break-word' }}>{r.companyEmail}</Typography>}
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
                    <Typography color="text.secondary" sx={{ fontSize: TYPE.body }}>{filtered ? 'No employees match these filters.' : 'No employees yet.'}</Typography>
                    {filtered && <Button onClick={reset} sx={{ ...hrButtonSx, mt: 1 }}>Clear filters</Button>}
                  </TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </Box>

          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems="center" spacing={1} sx={{ px: 2, py: 1.5, borderTop: '1px solid', borderColor: 'divider' }}>
            <Typography variant="body2" color="text.secondary" sx={{ fontSize: TYPE.small }}>Showing <b>{from} – {to}</b> of <b>{total}</b> employees</Typography>
            <Pagination count={pages} page={page} onChange={(_e, p) => setPage(p)} color="primary" shape="rounded" />
          </Stack>
        </Card>
      </>)}

      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={() => setMenu(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        PaperProps={{ sx: { borderRadius: '12px', minWidth: 190 } }}>
        <MenuItem sx={{ fontSize: TYPE.body }} onClick={() => { navigate(`/hr/employees/${menu.row.id}`); setMenu(null); }}><ListItemIcon><ViewIcon fontSize="small" /></ListItemIcon>View profile</MenuItem>
        {canEdit && <MenuItem sx={{ fontSize: TYPE.body }} onClick={() => { const r = menu.row; setMenu(null); openEdit(r); }}><ListItemIcon><EditIcon fontSize="small" /></ListItemIcon>Edit</MenuItem>}
        <MenuItem sx={{ fontSize: TYPE.body }} onClick={() => { navigate(`/hr/employees/${menu.row.id}?tab=documents`); setMenu(null); }}><ListItemIcon><DocIcon fontSize="small" /></ListItemIcon>Documents</MenuItem>
      </Menu>

      <EmployeeFormDialog open={!!dialog} mode={dialog?.mode} initial={dialog?.initial} lookups={lookups} canDocs={canDocs} canBank={canBank} toast={toast} onClose={() => setDialog(null)} onSaved={onSaved} />
    </Box>
  );
}
