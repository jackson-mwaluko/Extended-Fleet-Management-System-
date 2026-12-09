import { useEffect, useState, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Box, Card, Button, Stack, TextField, InputAdornment, Dialog, DialogTitle,
  DialogContent, DialogActions, Grid, MenuItem, IconButton, Tooltip, Chip,
  Checkbox, FormControlLabel, Divider, Typography,
  Alert,
} from '@mui/material';
import { DataGrid } from '@mui/x-data-grid';
import AddIcon from '@mui/icons-material/Add';
import SearchIcon from '@mui/icons-material/Search';
import EditIcon from '@mui/icons-material/EditOutlined';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import { api, getActingCompany } from '../../api/client.js';
import { PageHeader, StatusChip } from '../../components/common/ui.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { hasHrPermission } from '../../utils/hrPermissions.js';
import BulkTools from '../../components/common/BulkTools.jsx';

const STAFF_TYPES = ['STAFF', 'DRIVER', 'CONTRACTOR', 'INTERN', 'CASUAL'];
// Full set of roles HR can assign to a new login. SUPER_ADMIN is assigned only
// from the Users & Roles screen, so it's intentionally not offered here.
const ASSIGNABLE_ROLES = [
  'EMPLOYEE', 'DRIVER', 'TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN',
  'HR_MANAGER', 'FINANCE_MANAGER', 'FINANCE_ASSISTANT', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO',
];

const EMPLOYEE_STATUSES = ['DRAFT', 'ONBOARDING', 'PROBATION', 'ACTIVE', 'ON_LEAVE', 'SUSPENDED', 'RESIGNED', 'TERMINATED', 'RETIRED', 'DECEASED'];
// Statuses that restrict a driver in Fleet (backend services/hr/employeeDriverStatus.service.js).
const EXIT_STATUSES = ['RESIGNED', 'TERMINATED', 'RETIRED', 'DECEASED'];
const FLEET_RESTRICTING = new Set(['SUSPENDED', ...EXIT_STATUSES]);

const emptyForm = {
  firstName: '', lastName: '', middleName: '', preferredName: '',
  personalEmail: '', companyEmail: '', personalPhone: '',
  companyId: '', departmentId: '', branchId: '', positionId: '', jobGradeId: '', employmentTypeId: '', managerId: '',
  status: 'DRAFT', employmentStartDate: '', staffType: 'STAFF',
  makeUser: false, userRole: 'EMPLOYEE', username: '', assignedVehicleId: '', assignedCoordinatorId: '', licenceNumber: '', licenceClass: '',
};

export default function Employees() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();
  const canCreate = hasHrPermission(user, 'hr.employee.create');
  const canEdit = hasHrPermission(user, 'hr.employee.edit');
  const canExport = hasHrPermission(user, 'hr.employee.export');

  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  // ?staffType=DRIVER (the HR dashboard's Drivers links) opens the driver list.
  const [searchParams, setSearchParams] = useSearchParams();
  const staffType = STAFF_TYPES.includes(searchParams.get('staffType')) ? searchParams.get('staffType') : '';
  const setStaffType = (value) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set('staffType', value); else next.delete('staffType');
    setSearchParams(next, { replace: true });
    setPaginationModel((m) => ({ ...m, page: 0 }));
  };
  const [paginationModel, setPaginationModel] = useState({ page: 0, pageSize: 25 });

  const [lookups, setLookups] = useState({ companies: [], departments: [], branches: [], positions: [], jobGrades: [], employmentTypes: [], managers: [], vehicles: [], coordinators: [] });
  const [dialog, setDialog] = useState(null); // 'create' | 'edit'
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/hr/employees', {
        params: {
          search: search || undefined,
          status: status || undefined,
          staffType: staffType || undefined,
          page: paginationModel.page + 1,
          limit: paginationModel.pageSize,
        },
      });
      setRows(data.data);
      setTotal(data.meta?.total ?? data.data.length);
    } finally {
      setLoading(false);
    }
  }, [search, status, staffType, paginationModel]);

  useEffect(() => { load(); }, [load]);

  // Lookups for the create/edit form (staff only). Fetched defensively.
  const loadLookups = useCallback(async () => {
    const safe = async (url) => { try { const { data } = await api.get(url); return data.data || []; } catch { return []; } };
    const [companies, departments, branches, positions, jobGrades, employmentTypes, managers, fleetSetup] = await Promise.all([
      safe('/companies'), safe('/departments'), safe('/hr/branches'), safe('/hr/positions'),
      safe('/hr/job-grades'), safe('/hr/employment-types'), safe('/hr/employees/lookups/managers'),
      safe('/hr/employees/lookups/fleet-setup'),
    ]);
    const fleet = Array.isArray(fleetSetup) ? {} : fleetSetup;
    setLookups({ companies, departments, branches, positions, jobGrades, employmentTypes, managers, vehicles: fleet.vehicles || [], coordinators: fleet.coordinators || [] });
    return { companies };
  }, []);

  const openCreate = async () => {
    let companies = lookups.companies;
    if (!lookups.branches.length) { const res = await loadLookups(); companies = res?.companies || companies; }
    // Pre-select the company: the acting company if it's valid, else the only one.
    const acting = getActingCompany();
    const preset = (acting && acting !== 'ALL' && companies.some((c) => c.id === acting))
      ? acting
      : (companies.length === 1 ? companies[0].id : '');
    setForm({ ...emptyForm, companyId: preset });
    setDialog('create');
  };
  const openEdit = async (row) => {
    setForm({
      id: row.id,
      firstName: row.firstName || '', lastName: row.lastName || '', middleName: row.middleName || '', preferredName: row.preferredName || '',
      personalEmail: row.personalEmail || '', companyEmail: row.companyEmail || '', personalPhone: row.personalPhone || '',
      companyId: row.companyId || '',
      departmentId: row.departmentId || '', branchId: row.branchId || '', positionId: row.positionId || '',
      jobGradeId: row.jobGradeId || '', employmentTypeId: row.employmentTypeId || '', managerId: row.managerId || '',
      status: row.status || 'DRAFT', originalStatus: row.status || 'DRAFT', statusReason: '', staffType: row.staffType || 'STAFF',
      employmentStartDate: row.employmentStartDate ? new Date(row.employmentStartDate).toISOString().slice(0, 10) : '',
      makeUser: false, userRole: row.staffType === 'DRIVER' ? 'DRIVER' : 'EMPLOYEE', username: '',
      assignedVehicleId: '', assignedCoordinatorId: '', licenceNumber: '', licenceClass: '',
    });
    setDialog('edit');
    if (!lookups.branches.length) await loadLookups();
  };

  const buildPayload = () => {
    const p = {};
    const uiOnly = new Set(['id', 'originalStatus', 'makeUser', 'userRole', 'username', 'assignedVehicleId', 'assignedCoordinatorId', 'licenceNumber', 'licenceClass']);
    Object.entries(form).forEach(([k, v]) => {
      if (uiOnly.has(k) || v === '' || v === null || v === undefined) return;
      p[k] = k === 'employmentStartDate' ? new Date(v).toISOString() : v;
    });
    if (form.staffType === 'DRIVER') {
      p.driverSetup = {
        assignedVehicleId: form.assignedVehicleId || undefined,
        assignedCoordinatorId: form.assignedCoordinatorId || undefined,
        licenceNumber: form.licenceNumber || undefined,
        licenceClass: form.licenceClass || undefined,
        username: form.username || undefined,
      };
      p.provisionUser = { enabled: true, role: 'DRIVER', username: form.username || undefined, assignedVehicleId: form.assignedVehicleId || undefined };
    } else if (form.makeUser) {
      p.provisionUser = { enabled: true, role: form.userRole, username: form.username || undefined };
    }
    return p;
  };

  const save = async () => {
    setSaving(true);
    try {
      if (dialog === 'create') {
        const { data } = await api.post('/hr/employees', buildPayload(), { _silent: true });
        toast.success(`Employee ${data.data?.employeeNo || ''} created`);
        if (data.account) toast.info(`Login: ${data.account.loginIdentifier || data.account.user.username || data.account.user.email} · temporary password: ${data.account.tempPassword}`);
      } else {
        const { data } = await api.patch(`/hr/employees/${form.id}`, buildPayload(), { _silent: true });
        toast.success(data.fleetStatus === 'restricted' ? 'Employee updated. Fleet now shows the driver as restricted.' : data.fleetStatus === 'reinstated' ? 'Employee updated. The driver is available in Fleet again.' : 'Employee updated');
        if (data.account) toast.info(`Login: ${data.account.loginIdentifier || data.account.user.username || data.account.user.email} · temporary password: ${data.account.tempPassword}`);
      }
      setDialog(null); load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save employee');
    } finally {
      setSaving(false);
    }
  };

  const exportXlsx = async () => {
    try {
      const res = await api.get('/hr/employees/export.xlsx', { responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url; a.download = `employees-${Date.now()}.xlsx`; a.click();
      URL.revokeObjectURL(url);
    } catch { toast.error('Export failed'); }
  };

  const fullName = (r) => [r.firstName, r.middleName, r.lastName].filter(Boolean).join(' ');
  const columns = [
    { field: 'employeeNo', headerName: 'Employee No', width: 130 },
    { field: 'name', headerName: 'Name', flex: 1, minWidth: 180, valueGetter: (_v, r) => fullName(r) },
    { field: 'companyEmail', headerName: 'Work Email', flex: 1, minWidth: 200, valueGetter: (v) => v || '—' },
    { field: 'department', headerName: 'Department', width: 160, valueGetter: (v) => v?.name || '—' },
    { field: 'position', headerName: 'Position', width: 160, valueGetter: (v) => v?.title || '—' },
    // Read-only Fleet picture for drivers: code, current truck/trailer, licence.
    {
      field: 'fleet', headerName: 'Driver · Truck', width: 230, sortable: false,
      valueGetter: (v) => (v ? [v.driverCode, v.truck?.registrationNumber].filter(Boolean).join(' · ') : ''),
      renderCell: ({ row }) => <DriverCell fleet={row.fleet} />,
    },
    { field: 'status', headerName: 'Status', width: 130, renderCell: (p) => <StatusChip value={p.value} /> },
    {
      field: '__actions', headerName: '', width: 96, sortable: false, filterable: false,
      renderCell: (p) => (
        <Stack direction="row">
          <Tooltip title="View"><IconButton size="small" onClick={() => navigate(`/hr/employees/${p.row.id}`)}><VisibilityIcon fontSize="small" /></IconButton></Tooltip>
          {canEdit && <Tooltip title="Edit"><IconButton size="small" onClick={() => openEdit(p.row)}><EditIcon fontSize="small" /></IconButton></Tooltip>}
        </Stack>
      ),
    },
  ];

  const sel = (label, name, options, getLabel) => (
    <Grid item xs={12} sm={6}>
      <TextField select fullWidth size="small" label={label} value={form[name]}
        onChange={(e) => setForm((f) => ({ ...f, [name]: e.target.value }))}>
        <MenuItem value=""><em>None</em></MenuItem>
        {options.map((o) => <MenuItem key={o.id} value={o.id}>{getLabel(o)}</MenuItem>)}
      </TextField>
    </Grid>
  );

  return (
    <Box>
      <PageHeader
        title="Employees"
        subtitle="Company-scoped employee directory and records"
        action={
          <Stack direction="row" spacing={1}>
            <BulkTools
              label="employees"
              exportUrl={canExport ? '/hr/employees/export.xlsx' : undefined}
              templateUrl="/hr/employees/import-template.xlsx"
              importUrl="/hr/employees/import"
              canExport={canExport}
              canImport={canCreate}
              onDone={load}
            />
            {canCreate && <Button variant="contained" startIcon={<AddIcon />} onClick={openCreate}>New Employee</Button>}
          </Stack>
        }
      />

      <Card sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField
            size="small" placeholder="Search name, number, email…" value={search}
            onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 260 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
          />
          <TextField select size="small" label="Staff type" value={staffType} onChange={(e) => setStaffType(e.target.value)} sx={{ minWidth: 160 }}>
            <MenuItem value="">All staff</MenuItem>
            {STAFF_TYPES.map((t) => <MenuItem key={t} value={t}>{t.charAt(0) + t.slice(1).toLowerCase()}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 180 }}>
            <MenuItem value="">All statuses</MenuItem>
            {EMPLOYEE_STATUSES.map((s) => <MenuItem key={s} value={s}>{s.replace(/_/g, ' ')}</MenuItem>)}
          </TextField>
        </Stack>
      </Card>

      <Card sx={{ height: 620 }}>
        <DataGrid
          rows={rows} columns={columns} loading={loading} getRowId={(r) => r.id}
          paginationMode="server" rowCount={total}
          paginationModel={paginationModel} onPaginationModelChange={setPaginationModel}
          pageSizeOptions={[25, 50, 100]} disableRowSelectionOnClick
          onRowDoubleClick={(p) => navigate(`/hr/employees/${p.row.id}`)}
          sx={{ border: 0 }}
        />
      </Card>

      <Dialog open={!!dialog} onClose={() => setDialog(null)} maxWidth="md" fullWidth>
        <DialogTitle>{dialog === 'create' ? 'New Employee' : 'Edit Employee'}</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2} sx={{ mt: 0 }}>
            {/* ── Personal details ── */}
            <Grid item xs={12}><Divider textAlign="left"><Typography variant="caption" color="text.secondary">Personal details</Typography></Divider></Grid>
            <Grid item xs={12} sm={6}><TextField required fullWidth size="small" label="First name" value={form.firstName} onChange={(e) => setForm((f) => ({ ...f, firstName: e.target.value }))} /></Grid>
            <Grid item xs={12} sm={6}><TextField required fullWidth size="small" label="Last name" value={form.lastName} onChange={(e) => setForm((f) => ({ ...f, lastName: e.target.value }))} /></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Middle name" value={form.middleName} onChange={(e) => setForm((f) => ({ ...f, middleName: e.target.value }))} /></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Preferred name" value={form.preferredName} onChange={(e) => setForm((f) => ({ ...f, preferredName: e.target.value }))} /></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Work email" value={form.companyEmail} onChange={(e) => setForm((f) => ({ ...f, companyEmail: e.target.value }))} /></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Personal email" value={form.personalEmail} onChange={(e) => setForm((f) => ({ ...f, personalEmail: e.target.value }))} /></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Phone" value={form.personalPhone} onChange={(e) => setForm((f) => ({ ...f, personalPhone: e.target.value }))} /></Grid>

            {/* ── Job & placement ── */}
            <Grid item xs={12}><Divider textAlign="left"><Typography variant="caption" color="text.secondary">Job & placement</Typography></Divider></Grid>
            {lookups.companies.length > 1 && (
              <Grid item xs={12} sm={6}>
                <TextField select fullWidth size="small" label="Company" required value={form.companyId}
                  onChange={(e) => setForm((f) => ({ ...f, companyId: e.target.value }))}
                  helperText="Which company this employee belongs to">
                  {lookups.companies.map((c) => <MenuItem key={c.id} value={c.id}>{c.shortName || c.name}</MenuItem>)}
                </TextField>
              </Grid>
            )}
            {sel('Department', 'departmentId', lookups.departments, (o) => o.name)}
            {sel('Branch', 'branchId', lookups.branches, (o) => o.name)}
            {sel('Position', 'positionId', lookups.positions, (o) => o.title)}
            {sel('Job grade', 'jobGradeId', lookups.jobGrades, (o) => o.name)}
            {sel('Employment type', 'employmentTypeId', lookups.employmentTypes, (o) => o.name)}
            {sel('Reports to', 'managerId', lookups.managers, (o) => `${o.firstName} ${o.lastName}`)}
            <Grid item xs={12} sm={6}>
              <TextField select fullWidth size="small" label="Status" value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}>
                {EMPLOYEE_STATUSES.map((s) => <MenuItem key={s} value={s}>{s.replace(/_/g, ' ')}</MenuItem>)}
              </TextField>
            </Grid>
            {dialog === 'edit' && form.staffType === 'DRIVER' && form.status !== form.originalStatus && (FLEET_RESTRICTING.has(form.status) || FLEET_RESTRICTING.has(form.originalStatus)) && (
              <Grid item xs={12}>
                <Alert severity={FLEET_RESTRICTING.has(form.status) ? 'warning' : 'info'} sx={{ mb: 1 }}>
                  {form.status === 'SUSPENDED' && 'Saving suspends this driver in Fleet, Compliance and dispatch at once. Fleet cannot lift it; set the employee back to Active to reinstate them. Their coordinator is told.'}
                  {EXIT_STATUSES.includes(form.status) && 'Saving off-boards this driver in Fleet: they can no longer be assigned, and their truck is released. Their coordinator is told.'}
                  {!FLEET_RESTRICTING.has(form.status) && 'Saving reinstates this driver in Fleet: they can be assigned to trips again.'}
                </Alert>
                <TextField fullWidth size="small" label="Reason (shown in the driver's Fleet status history)" value={form.statusReason || ''} onChange={(e) => setForm((f) => ({ ...f, statusReason: e.target.value }))} />
              </Grid>
            )}
            <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="date" label="Start date" InputLabelProps={{ shrink: true }} value={form.employmentStartDate} onChange={(e) => setForm((f) => ({ ...f, employmentStartDate: e.target.value }))} /></Grid>
            <Grid item xs={12} sm={6}>
              <TextField select fullWidth size="small" label="Staff type" value={form.staffType} onChange={(e) => { const value = e.target.value; setForm((f) => ({ ...f, staffType: value, makeUser: value === 'DRIVER' ? true : f.makeUser, userRole: value === 'DRIVER' ? 'DRIVER' : f.userRole })); }}>
                {STAFF_TYPES.map((s) => <MenuItem key={s} value={s}>{s.charAt(0) + s.slice(1).toLowerCase()}</MenuItem>)}
              </TextField>
            </Grid>

            {form.staffType === 'DRIVER' && (
              <>
                <Grid item xs={12}><Divider textAlign="left"><Typography variant="caption" color="text.secondary">Driver and Fleet setup</Typography></Divider></Grid>
                <Grid item xs={12} sm={6}>
                  <TextField select fullWidth size="small" label="Assigned truck" value={form.assignedVehicleId}
                    onChange={(e) => {
                      const vehicleId = e.target.value;
                      const vehicle = lookups.vehicles.find((v) => v.id === vehicleId);
                      const username = vehicle ? String(vehicle.registrationNumber || '').replace(/\s+/g, '').toUpperCase() : form.username;
                      setForm((f) => ({ ...f, assignedVehicleId: vehicleId, username }));
                    }} helperText="The truck registration becomes the driver's username.">
                    <MenuItem value=""><em>Assign later</em></MenuItem>
                    {lookups.vehicles.filter((v) => !form.companyId || v.companyId === form.companyId).map((v) => <MenuItem key={v.id} value={v.id}>{v.registrationNumber} ({v.status})</MenuItem>)}
                  </TextField>
                </Grid>
                <Grid item xs={12} sm={6}>
                  <TextField select fullWidth size="small" label="Transport coordinator" value={form.assignedCoordinatorId} onChange={(e) => setForm((f) => ({ ...f, assignedCoordinatorId: e.target.value }))}>
                    <MenuItem value=""><em>Assign later</em></MenuItem>
                    {lookups.coordinators.filter((c) => !form.companyId || c.companyId === form.companyId).map((c) => <MenuItem key={c.id} value={c.id}>{c.firstName} {c.lastName} · {(c.user?.role || '').replace(/_/g, ' ')}</MenuItem>)}
                  </TextField>
                </Grid>
                <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Driving licence number" value={form.licenceNumber} onChange={(e) => setForm((f) => ({ ...f, licenceNumber: e.target.value }))} /></Grid>
                <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Licence class" value={form.licenceClass} onChange={(e) => setForm((f) => ({ ...f, licenceClass: e.target.value }))} /></Grid>
                <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Driver username" value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value.toUpperCase().replace(/\s+/g, '') }))} helperText="Defaults to truck registration; HR may set a temporary username before truck assignment." /></Grid>
              </>
            )}

            {dialog === 'create' && (
              <>
                <Grid item xs={12}><Divider textAlign="left"><Typography variant="caption" color="text.secondary">System access</Typography></Divider></Grid>
                <Grid item xs={12} sm={6}>
                  <FormControlLabel
                    control={<Checkbox checked={form.staffType === 'DRIVER' || form.makeUser} disabled={form.staffType === 'DRIVER'} onChange={(e) => setForm((f) => ({ ...f, makeUser: e.target.checked }))} />}
                    label="Create a login account"
                  />
                </Grid>
                {(form.staffType === 'DRIVER' || form.makeUser) && (
                  <Grid item xs={12} sm={6}>
                    <TextField select fullWidth size="small" label="Login role" value={form.staffType === 'DRIVER' ? 'DRIVER' : form.userRole} disabled={form.staffType === 'DRIVER'} onChange={(e) => setForm((f) => ({ ...f, userRole: e.target.value }))} helperText={form.staffType === 'DRIVER' ? 'Driver login uses the truck registration or configured username.' : 'A temporary password is shown after saving.'}>
                      {ASSIGNABLE_ROLES.map((r) => <MenuItem key={r} value={r}>{r.replace(/_/g, ' ')}</MenuItem>)}
                    </TextField>
                  </Grid>
                )}
                {form.makeUser && form.staffType !== 'DRIVER' && !form.companyEmail && (
                  <Grid item xs={12}><Typography variant="caption" color="warning.main">A work email is recommended — the login will be created using it.</Typography></Grid>
                )}
              </>
            )}
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialog(null)}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={saving || !form.firstName || !form.lastName}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

export const LICENCE_CHIP = {
  EXPIRED: { label: 'Licence expired', color: 'error' },
  EXPIRING: { label: 'Licence expiring', color: 'warning' },
  MISSING: { label: 'No licence on file', color: 'default' },
};

function DriverCell({ fleet }) {
  if (!fleet) return <Typography variant="body2" color="text.disabled">—</Typography>;
  const licence = LICENCE_CHIP[fleet.licence?.status];
  return (
    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0, height: '100%' }}>
      <Typography variant="body2" noWrap>
        {fleet.driverCode || 'Driver'}{fleet.truck ? ` · ${fleet.truck.registrationNumber}` : ' · no truck'}
      </Typography>
      {licence && <Chip size="small" variant="outlined" color={licence.color} label={licence.label} />}
    </Stack>
  );
}
