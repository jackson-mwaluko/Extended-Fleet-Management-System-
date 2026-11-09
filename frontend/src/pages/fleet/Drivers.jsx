import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Divider, Grid, IconButton, InputAdornment, MenuItem, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import DriverLoginsDialog from '../../components/fleet/DriverLoginsDialog.jsx';
import { DataGrid } from '@mui/x-data-grid';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import SearchIcon from '@mui/icons-material/Search';
import ClearIcon from '@mui/icons-material/Clear';
import ManageAccountsIcon from '@mui/icons-material/ManageAccountsOutlined';
import LockResetIcon from '@mui/icons-material/LockResetOutlined';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import ContentCopyIcon from '@mui/icons-material/ContentCopyOutlined';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNewOutlined';
import BlockIcon from '@mui/icons-material/BlockOutlined';
import UpdateIcon from '@mui/icons-material/UpdateOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import LockIcon from '@mui/icons-material/LockOutlined';
import InventoryIcon from '@mui/icons-material/Inventory2Outlined';
import SyncIcon from '@mui/icons-material/SyncOutlined';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import DirectionsCarIcon from '@mui/icons-material/DirectionsCarFilledOutlined';
import { api } from '../../api/client.js';
import { SearchableTruckSelect } from '../../components/fleet/SearchableTruckSelect.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { pretty, driverStatusColor } from './_shared.js';
import { pageSx } from './_ui.jsx';
import { Deck, Glass, Hero, Stat, StatusPill } from '../../components/dashboard/commandUi.jsx';

const CATEGORIES = ['GENERAL', 'LOCAL', 'LONG_HAUL', 'CROSS_BORDER', 'DANGEROUS_GOODS', 'HEAVY_MACHINERY', 'RESERVE'];
const RESTRICTED_STATUSES = ['SUSPENDED', 'MEDICAL_RESTRICTION', 'LICENCE_EXPIRED', 'INACTIVE', 'TERMINATED'];
const STATUS_MANAGERS = ['SUPER_ADMIN', 'HR_MANAGER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'];
const emptyCreate = { employeeId: '', externalName: '', licenceNumber: '', licenceClass: '', licenceExpiry: '', category: 'GENERAL', coordinatorId: '', vehicleId: '', assignmentReason: '' };

export default function Drivers() {
  const { toast } = useToast();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { can } = useFleetPermissions();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(null);
  const [selected, setSelected] = useState(null);
  const [employees, setEmployees] = useState([]);
  const [coordinators, setCoordinators] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [form, setForm] = useState(emptyCreate);
  const [statusForm, setStatusForm] = useState({ status: 'SUSPENDED', reason: '', progressNote: '', effectiveFrom: '', effectiveTo: '' });
  const [credentials, setCredentials] = useState(null);
  const [saving, setSaving] = useState(false);
  const [assignmentCheck, setAssignmentCheck] = useState(null);
  const [search, setSearch] = useState('');
  const [selection, setSelection] = useState([]);
  const [loginsOpen, setLoginsOpen] = useState(false);
  const canCreateLogins = can('fleet.driver.manage') || can('fleet.driver.password.reset');
  const [searchBy, setSearchBy] = useState('ALL');
  const canManageStatus = STATUS_MANAGERS.includes(user?.role);

  const summary = useMemo(() => {
    const available = rows.filter((r) => r.opStatus === 'AVAILABLE').length;
    const onTrip = rows.filter((r) => ['ON_TRIP', 'ASSIGNED'].includes(r.opStatus)).length;
    const restricted = rows.filter((r) => RESTRICTED_STATUSES.includes(r.opStatus)).length;
    return { total: rows.length, available, onTrip, restricted };
  }, [rows]);

  // Search by truck, hooked trailer, driver name or Transport Coordinator.
  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/\s+/g, '');
    if (!q) return rows;
    const norm = (v) => String(v || '').toLowerCase().replace(/\s+/g, '');
    const fields = (r) => ({
      TRUCK: [r.assignedVehicle?.registrationNumber],
      TRAILER: [r.hookedTrailer?.registrationNumber],
      DRIVER: [r.displayName, r.externalName, r.operationalName, r.employee?.employeeNo, r.licenceNumber, r.employee?.user?.username],
      TC: [r.coordinator && `${r.coordinator.firstName} ${r.coordinator.lastName}`, r.coordinator?.employeeNo],
    });
    return rows.filter((r) => {
      const f = fields(r);
      const values = searchBy === 'ALL' ? Object.values(f).flat() : f[searchBy];
      return values.some((v) => norm(v).includes(q));
    });
  }, [rows, search, searchBy]);

  const load = useCallback(async () => {
    setLoading(true);
    try { const { data } = await api.get('/fleet/drivers'); setRows(data.data || []); }
    catch (e) { setRows([]); toast.error(e.response?.data?.message || 'Could not load drivers'); }
    finally { setLoading(false); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  const loadLookups = async (withEmployees = false) => {
    const safe = (url) => api.get(url).then((r) => r.data.data || []).catch(() => []);
    const calls = [safe('/fleet/staff/coordinators'), safe('/fleet/vehicles')];
    if (withEmployees) calls.push(safe('/fleet/staff/driver-candidates'));
    const [coordinatorRows, vehicleRows, employeeRows = []] = await Promise.all(calls);
    setCoordinators(coordinatorRows);
    setVehicles(vehicleRows);
    if (withEmployees) setEmployees(employeeRows);
    return { coordinatorRows, vehicleRows };
  };

  const openCreate = async () => {
    setForm(emptyCreate);
    setDialog('create');
    await loadLookups(true);
  };

  const openManage = async (row) => {
    setSelected(row);
    setAssignmentCheck(null);
    const lookups = await loadLookups(false);
    setForm((f) => ({
      ...f,
      coordinatorId: lookups.coordinatorRows.some((c) => c.id === row.assignedCoordinatorId) ? row.assignedCoordinatorId : '',
      vehicleId: lookups.vehicleRows.some((v) => v.id === row.assignedVehicleId) ? row.assignedVehicleId : '',
      assignmentReason: '',
    }));
    setDialog('manage');
    api.get(`/operations/prechecks/driver/${row.id}`, { _silent: true }).then(r => setAssignmentCheck(r.data?.data || null)).catch(() => setAssignmentCheck(null));
  };

  const openDetails = async (row) => {
    setSelected(row);
    setDialog('details');
    try {
      const { data } = await api.get(`/fleet/drivers/${row.id}`, { _silent: true });
      if (data?.data) setSelected(data.data);
    } catch { /* keep the list row until the detail payload arrives */ }
  };
  const openStatus = (row, status = 'SUSPENDED') => {
    setSelected(row);
    setStatusForm({ status, reason: '', progressNote: '', effectiveFrom: new Date().toISOString().slice(0, 10), effectiveTo: '' });
    setDialog('status');
  };
  const openProgress = (row) => { setSelected(row); setStatusForm((f) => ({ ...f, progressNote: '' })); setDialog('progress'); };

  const createDriver = async () => {
    setSaving(true);
    try {
      const payload = { ...form };
      if (!payload.employeeId) delete payload.employeeId;
      if (!payload.externalName) delete payload.externalName;
      await api.post('/fleet/drivers', payload, { _silent: true });
      toast.success('Driver profile created'); setDialog(null); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not create driver'); }
    finally { setSaving(false); }
  };

  const saveAssignments = async () => {
    setSaving(true);
    try {
      const { data: pre } = await api.get(`/operations/prechecks/driver/${selected.id}`, { _silent: true });
      setAssignmentCheck(pre.data);
      if (!pre.data?.eligible) throw new Error(`Driver eligibility ${pre.data?.blockingPassed || pre.data?.score || ''}: resolve the blocking checks before assignment.`);
      if (selected.activeRestriction || RESTRICTED_STATUSES.includes(selected.opStatus)) {
        throw new Error(`Driver cannot be assigned while ${pretty(selected.opStatus)}${selected.activeRestriction?.reason ? `: ${selected.activeRestriction.reason}` : ''}`);
      }
      const previousCoordinatorId = selected.assignedCoordinatorId || '';
      const previousVehicleId = selected.assignedVehicleId || '';
      const nextCoordinatorId = form.coordinatorId || '';
      const nextVehicleId = form.vehicleId || '';
      const coordinatorChanged = nextCoordinatorId !== previousCoordinatorId;
      const vehicleChanged = nextVehicleId !== previousVehicleId;

      if (vehicleChanged && !String(form.assignmentReason || '').trim()) {
        setSaving(false);
        return toast.error('Enter a reason for the truck change before saving.');
      }

      // A coordinator may change while the driver is ON_TRIP. The truck/driver
      // pairing may not. Validate before the first API write so we never create
      // the old partial-success case where the TC changed and the truck save then
      // failed with "Driver cannot be assigned while ON_TRIP".
      if (vehicleChanged && selected.opStatus === 'ON_TRIP') {
        throw new Error('Driver is on an active trip. You may change the Transport Coordinator, but end or cancel the trip before changing the assigned truck.');
      }

      const syncResults = [];
      if (coordinatorChanged) {
        const { data } = await api.post(`/fleet/drivers/${selected.id}/assign-coordinator`, { coordinatorId: nextCoordinatorId || null }, { _silent: true });
        if (data.data?.hrSync) syncResults.push(data.data.hrSync);
      }
      if (vehicleChanged) {
        const reason = String(form.assignmentReason || '').trim();
        if (previousVehicleId) {
          const { data } = await api.post(`/fleet/vehicles/${previousVehicleId}/assign-driver`, { driverId: null, reason }, { _silent: true });
          syncResults.push(...(data.data?.hrSync || []));
        }
        if (nextVehicleId) {
          const { data } = await api.post(`/fleet/vehicles/${nextVehicleId}/assign-driver`, { driverId: selected.id, reason }, { _silent: true });
          syncResults.push(...(data.data?.hrSync || []));
        }
      }
      if (coordinatorChanged || vehicleChanged) {
        const syncFailure = syncResults.find((result) => !result.success);
        if (syncFailure) toast.success('Assignment saved. HR sync will catch up on next sync run.');
        else toast.success(syncResults.length ? 'Fleet assignment updated and synced to HR' : 'Driver assignment updated');
      } else toast.success('No assignment changes were required');
      setDialog(null); await load();
    } catch (e) { toast.error(e.response?.data?.message || e.message || 'Could not update assignment'); }
    finally { setSaving(false); }
  };

  const saveStatus = async () => {
    if (String(statusForm.reason || '').trim().length < 5) return toast.error('Enter a clear reason for this status');
    setSaving(true);
    try {
      await api.post(`/fleet/drivers/${selected.id}/status`, {
        status: statusForm.status,
        reason: statusForm.reason,
        progressNote: statusForm.progressNote || undefined,
        effectiveFrom: statusForm.effectiveFrom || undefined,
        effectiveTo: statusForm.effectiveTo || undefined,
      }, { _silent: true });
      toast.success(statusForm.status === 'AVAILABLE' ? 'Driver reinstated' : 'Driver status updated');
      setDialog(null); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update driver status'); }
    finally { setSaving(false); }
  };

  const saveProgress = async () => {
    if (String(statusForm.progressNote || '').trim().length < 3) return toast.error('Enter a progress update');
    setSaving(true);
    try {
      await api.post(`/fleet/drivers/${selected.id}/status-progress`, { progressNote: statusForm.progressNote }, { _silent: true });
      toast.success('Restriction progress updated'); setDialog(null); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not add progress update'); }
    finally { setSaving(false); }
  };

  const resetPassword = async (row) => {
    if (!window.confirm(`Reset login password for ${row.displayName}?`)) return;
    try {
      const { data } = await api.post(`/fleet/drivers/${row.id}/reset-password`, {}, { _silent: true });
      setCredentials(data.data); setSelected(row); setDialog('credentials');
    } catch (e) { toast.error(e.response?.data?.message || 'Could not reset driver password'); }
  };

  // "External" drivers (bulk-imported or added with no matching employee) have
  // no login and so don't appear under Users & Roles. This gives them one —
  // it creates the employee + account behind the scenes and links it back to
  // this same driver profile.
  const createLogin = async (row) => {
    if (!window.confirm(`Create a login account for ${row.displayName || row.externalName || 'this driver'}? This also adds them under Users & Roles.`)) return;
    try {
      const { data } = await api.post(`/fleet/drivers/${row.id}/create-login`, {}, { _silent: true });
      setCredentials({ username: data.data.loginIdentifier, temporaryPassword: data.data.temporaryPassword });
      setSelected(row); setDialog('credentials'); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not create a login for this driver'); }
  };
  const copy = async (value) => { await navigator.clipboard.writeText(value || ''); toast.success('Copied'); };

  const [syncing, setSyncing] = useState(false);
  const syncWithHr = async () => {
    setSyncing(true);
    try {
      const { data } = await api.post('/fleet/drivers/sync-to-hr', {}, { _silent: true });
      const parts = [];
      if (data.pushed) parts.push(`${data.pushed} new`);
      if (data.updated) parts.push(`${data.updated} truck/trailer/TC updated`);
      if (data.skipped) parts.push(`${data.skipped} skipped`);
      if (data.ignored) parts.push(`${data.ignored} placeholder profiles ignored`);
      if (data.failed || data.errors?.length) {
        const firstError = data.errors?.[0]?.error;
        toast.error(`HR sync: ${parts.length ? parts.join(', ') : 'no updates'}; ${data.failed || data.errors.length} failed.${firstError ? ` ${firstError}` : ''}`);
      } else {
        toast.success(`HR sync: ${parts.length ? parts.join(', ') : 'no linked or new drivers to sync'}`);
      }
      await load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'HR sync failed');
    } finally {
      setSyncing(false);
    }
  };

  const columns = useMemo(() => [
    {
      field: 'displayName', headerName: 'Driver', minWidth: 200, flex: 1.1,
      valueGetter: (_v, r) => r.displayName || r.externalName || '—',
      renderCell: (p) => <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.1, width: '100%', height: '100%', overflow: 'hidden' }}>
        <Box sx={{ width: 30, height: 30, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, bgcolor: (t) => alpha(t.palette.info.main, t.palette.mode === 'light' ? 0.12 : 0.2), color: 'info.main' }}>
          <PersonIcon sx={{ fontSize: 16 }} />
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography fontWeight={800} noWrap sx={{ fontSize: 13, lineHeight: 1.25, margin: 0 }}>{p.row.displayName || p.row.externalName || '—'}</Typography>
          <Typography noWrap sx={{ fontFamily: 'monospace', fontSize: 10.5, lineHeight: 1.25, margin: 0, color: 'text.secondary' }}>{p.row.employee?.user?.username || 'No login'}</Typography>
        </Box>
      </Box>,
    },
    { field: 'truck', headerName: 'Truck', width: 110, valueGetter: (_v, r) => r.assignedVehicle?.registrationNumber || '—' },
    { field: 'trailer', headerName: 'Trailer', width: 110, valueGetter: (_v, r) => r.hookedTrailer?.registrationNumber || '—' },
    { field: 'coordinator', headerName: 'Coordinator', width: 150, valueGetter: (_v, r) => r.coordinator ? `${r.coordinator.firstName} ${r.coordinator.lastName}` : '—' },
    {
      field: 'opStatus', headerName: 'Status', width: 130,
      renderCell: (p) => <Tooltip title={p.row.activeRestriction?.reason || pretty(p.value)}><Chip size="small" color={driverStatusColor(p.value)} label={pretty(p.value)} /></Tooltip>,
    },
    { field: 'issuedItems', headerName: 'Items', width: 78, align: 'center', headerAlign: 'center', valueGetter: (_v, r) => r.workshopAssignments?.reduce((sum, x) => sum + Number(x.quantityIssued || 0), 0) || 0 },
    {
      field: '__actions', headerName: '', width: 190, sortable: false, filterable: false, pinnable: false,
      renderCell: (p) => <Stack direction="row" spacing={0.15} alignItems="center" divider={<Divider orientation="vertical" flexItem sx={{ my: 0.9, mx: 0.15 }} />}>
        <Stack direction="row">
          <Tooltip title="Open full driver profile"><IconButton size="small" color="primary" onClick={() => navigate(`/fleet/drivers/${p.row.id}`)}><OpenInNewIcon fontSize="small" /></IconButton></Tooltip>
          <Tooltip title="Quick view"><IconButton size="small" onClick={() => openDetails(p.row)}><VisibilityIcon fontSize="small" /></IconButton></Tooltip>
        </Stack>
        <Stack direction="row">
          {(can('fleet.coordinator.assign') || can('fleet.driver.assign')) && <Tooltip title={p.row.activeRestriction ? `Assignment blocked: ${p.row.activeRestriction.reason}` : 'Assign coordinator/truck'}><span><IconButton size="small" disabled={!!p.row.activeRestriction || RESTRICTED_STATUSES.includes(p.row.opStatus)} onClick={() => openManage(p.row)}><ManageAccountsIcon fontSize="small" /></IconButton></span></Tooltip>}
          {canManageStatus && (p.row.activeRestriction || RESTRICTED_STATUSES.includes(p.row.opStatus)
            ? <>
                <Tooltip title="Update restriction progress"><IconButton size="small" color="warning" onClick={() => openProgress(p.row)}><UpdateIcon fontSize="small" /></IconButton></Tooltip>
                <Tooltip title={p.row.activeRestriction?.hrLocked
                  ? `Set by HR${p.row.activeRestriction.reason ? ` — ${p.row.activeRestriction.reason}` : ''}. Only HR/Payroll can lift this.`
                  : `Lift restriction — return this ${pretty(p.row.opStatus)} driver to Available`}>
                  <span><IconButton size="small" color={p.row.activeRestriction?.hrLocked ? 'default' : 'success'} disabled={!!p.row.activeRestriction?.hrLocked} onClick={() => openStatus(p.row, 'AVAILABLE')}>{p.row.activeRestriction?.hrLocked ? <LockIcon fontSize="small" /> : <CheckCircleIcon fontSize="small" />}</IconButton></span>
                </Tooltip>
              </>
            : <Tooltip title="Suspend or restrict driver"><IconButton size="small" onClick={() => openStatus(p.row)}><BlockIcon fontSize="small" /></IconButton></Tooltip>)}
          {!p.row.employee?.user
            ? (canCreateLogins && <Tooltip title="Create a login account for this driver (adds them to Users & Roles)"><IconButton size="small" color="primary" onClick={() => createLogin(p.row)}><PersonAddIcon fontSize="small" /></IconButton></Tooltip>)
            : (can('fleet.driver.password.reset') && <Tooltip title="Reset driver password"><IconButton size="small" onClick={() => resetPassword(p.row)}><LockResetIcon fontSize="small" /></IconButton></Tooltip>)}
        </Stack>
      </Stack>,
    },
  ], [can, canManageStatus]);

  const quiet = summary.restricted === 0;
  return <Box sx={pageSx}>
    <Deck label="Drivers">
    <Hero
      compact
      kicker="Fleet"
      title="Drivers"
      lede={quiet ? 'No drivers are restricted or suspended.' : 'Assign trucks and coordinators, and keep a record of every restriction.'}
      status={<StatusPill label={quiet ? 'All clear' : 'Needs a look'} tone={quiet ? 'success' : 'warning'} pulse={!quiet} />}
      refreshing={loading}
      onRefresh={load}
      refreshLabel="Refresh drivers"
      actions={<Stack direction="row" spacing={1}>
        {can('fleet.driver.manage') && <Tooltip title="Push all unlinked drivers to HR Payroll"><Button size="small" variant="outlined" disableElevation startIcon={<SyncIcon sx={{ animation: syncing ? 'spin 1s linear infinite' : 'none', '@keyframes spin': { from: { transform: 'rotate(0deg)' }, to: { transform: 'rotate(360deg)' } } }} />} onClick={syncWithHr} disabled={syncing} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32 }}>{syncing ? 'Syncing…' : 'Sync with HR'}</Button></Tooltip>}
        {can('fleet.driver.manage') && <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={openCreate} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32 }}>Add driver</Button>}
      </Stack>}
    />
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 1.5 }}>
      <Stat icon={PeopleIcon} label="Total drivers" value={summary.total} tone="info" />
      <Stat icon={CheckCircleIcon} label="Available" value={summary.available} tone="info" />
      <Stat icon={DirectionsCarIcon} label="On a trip" value={summary.onTrip} tone="info" />
      <Stat icon={BlockIcon} label="Restricted" value={summary.restricted} tone={summary.restricted ? 'warning' : 'info'} />
    </Box>

    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
      <TextField
        size="small" value={search} onChange={(e) => setSearch(e.target.value)}
        placeholder={{ ALL: 'Search truck, trailer, driver or TC…', TRUCK: 'Truck registration…', TRAILER: 'Trailer registration…', DRIVER: 'Driver name, licence or employee no…', TC: 'Transport Coordinator name…' }[searchBy]}
        InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>,
          endAdornment: search ? <InputAdornment position="end"><IconButton size="small" onClick={() => setSearch('')}><ClearIcon fontSize="small" /></IconButton></InputAdornment> : null }}
        sx={{ flex: '1 1 320px', minWidth: 240, '& .MuiOutlinedInput-root': { borderRadius: 999, bgcolor: 'background.paper' } }}
      />
      <TextField select size="small" label="Search by" value={searchBy} onChange={(e) => setSearchBy(e.target.value)} sx={{ minWidth: 150, '& .MuiOutlinedInput-root': { borderRadius: 999, bgcolor: 'background.paper' } }}>
        <MenuItem value="ALL">Everything</MenuItem>
        <MenuItem value="TRUCK">Truck</MenuItem>
        <MenuItem value="TRAILER">Trailer</MenuItem>
        <MenuItem value="DRIVER">Driver</MenuItem>
        <MenuItem value="TC">Transport Coordinator</MenuItem>
      </TextField>
      {search && <Typography variant="body2" color="text.secondary">{filteredRows.length} of {rows.length} drivers</Typography>}
      <Box sx={{ flex: 1 }} />
      {canCreateLogins && (
        <Button variant={selection.length ? 'contained' : 'outlined'} disableElevation startIcon={<PersonAddIcon />} onClick={() => setLoginsOpen(true)}
          sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 800 }}>
          {selection.length ? `Create logins (${selection.length})` : 'Create logins'}
        </Button>
      )}
    </Stack>

    <Glass sx={{ height: 650, overflow: 'hidden' }}><DataGrid
      rows={filteredRows} columns={columns} loading={loading} getRowId={(r) => r.id} disableRowSelectionOnClick
      checkboxSelection={canCreateLogins} keepNonExistentRowsSelected
      isRowSelectable={(p) => !p.row.employee?.user}
      rowSelectionModel={selection} onRowSelectionModelChange={(m) => setSelection(m)}
      rowHeight={60} pageSizeOptions={[25, 50]}
      getRowClassName={(p) => (p.row.activeRestriction || RESTRICTED_STATUSES.includes(p.row.opStatus) ? 'driver-restricted' : '')}
      initialState={{ pagination: { paginationModel: { pageSize: 25 } }, pinnedColumns: { right: ['__actions'] } }}
      sx={{
        border: 0,
        // A restricted driver reads as unavailable at a glance: greyed and muted,
        // but still legible and still clickable so HR/TM can act on them.
        '& .driver-restricted': { opacity: 0.55, bgcolor: 'action.hover' },
        '& .driver-restricted:hover': { opacity: 0.85 },
        '& .driver-restricted .MuiDataGrid-cell': { color: 'text.secondary' },
      }}
    /></Glass>
    </Deck>

    <DriverLoginsDialog open={loginsOpen} onClose={() => setLoginsOpen(false)} drivers={rows} preselected={selection}
      onDone={() => { setSelection([]); load(); }} />

    <Dialog open={dialog === 'create'} onClose={() => setDialog(null)} maxWidth="sm" fullWidth>
      <DialogTitle>Add Driver Profile</DialogTitle><DialogContent dividers><Alert severity="info" sx={{ mb: 2 }}>Link an existing driver employee record or register an authorised external driver.</Alert><Grid container spacing={2}>
        <Grid item xs={12}><TextField select fullWidth size="small" label="Link to employee" value={employees.some((e) => e.id === form.employeeId) ? form.employeeId : ''} onChange={(e) => setForm((f) => ({ ...f, employeeId: e.target.value }))}><MenuItem value="">— external driver —</MenuItem>{employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.firstName} {e.lastName} ({e.employeeNo})</MenuItem>)}</TextField></Grid>
        {!form.employeeId && <Grid item xs={12}><TextField fullWidth size="small" label="External driver name" value={form.externalName} onChange={(e) => setForm((f) => ({ ...f, externalName: e.target.value }))} /></Grid>}
        <Grid item xs={6}><TextField fullWidth size="small" label="Licence number" value={form.licenceNumber} onChange={(e) => setForm((f) => ({ ...f, licenceNumber: e.target.value }))} /></Grid>
        <Grid item xs={6}><TextField fullWidth size="small" label="Licence class" value={form.licenceClass} onChange={(e) => setForm((f) => ({ ...f, licenceClass: e.target.value }))} /></Grid>
        <Grid item xs={6}><TextField fullWidth size="small" type="date" label="Licence expiry" InputLabelProps={{ shrink: true }} value={form.licenceExpiry} onChange={(e) => setForm((f) => ({ ...f, licenceExpiry: e.target.value }))} /></Grid>
        <Grid item xs={6}><TextField select fullWidth size="small" label="Category" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}>{CATEGORIES.map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}</TextField></Grid>
      </Grid></DialogContent><DialogActions><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" disabled={saving} onClick={createDriver}>{saving ? 'Saving…' : 'Save'}</Button></DialogActions>
    </Dialog>

    <Dialog open={dialog === 'manage'} onClose={() => { setDialog(null); setAssignmentCheck(null); }} maxWidth="sm" fullWidth>
      <DialogTitle>Manage {selected?.displayName}</DialogTitle><DialogContent dividers>
        {selected?.activeRestriction && <Alert severity="warning" sx={{ mb: 2 }}><strong>{pretty(selected.opStatus)}:</strong> {selected.activeRestriction.reason || 'No reason recorded'}{selected.activeRestriction.progressNote ? ` — ${selected.activeRestriction.progressNote}` : ''} · You may still reassign the truck below.</Alert>}
        {assignmentCheck && <Alert severity={assignmentCheck.eligible ? 'success' : 'warning'} sx={{ mb: 2 }}>
          <Typography variant="body2" fontWeight={800}>Driver Eligibility · {assignmentCheck.blockingPassed || assignmentCheck.score}</Typography>
          {(assignmentCheck.checks || []).map(c => <Typography key={c.label} variant="caption" display="block">{c.passed ? '✓' : (c.blocking ? '✕' : '⚠')} {c.label} — {c.reason}</Typography>)}
        </Alert>}
        <Grid container spacing={2}>
          <Grid item xs={12}><TextField select fullWidth label="Transport coordinator" value={coordinators.some((c) => c.id === form.coordinatorId) ? form.coordinatorId : ''} onChange={(e) => setForm((f) => ({ ...f, coordinatorId: e.target.value }))}><MenuItem value="">Unassigned</MenuItem>{coordinators.map((c) => <MenuItem key={c.id} value={c.id}>{c.firstName} {c.lastName} · {pretty(c.user?.role)}</MenuItem>)}</TextField></Grid>
          <Grid item xs={12}><SearchableTruckSelect vehicles={vehicles} value={vehicles.some((v) => v.id === form.vehicleId) ? form.vehicleId : ''} onChange={(id) => setForm((f) => ({ ...f, vehicleId: id, assignmentReason: '' }))} allowAll allLabel="Assign later" label="Assigned truck" getSecondaryText={(v) => v.assignedDriver ? `Driver: ${v.assignedDriver.name || 'Assigned'}` : pretty(v.status)} /></Grid>
          {(form.vehicleId !== (selected?.assignedVehicleId || '')) && <Grid item xs={12}><TextField fullWidth label="Reason for truck change *" multiline minRows={2} value={form.assignmentReason || ''} onChange={(e) => setForm((f) => ({ ...f, assignmentReason: e.target.value }))} helperText="Required — will appear in HR payroll history" /></Grid>}
          <Grid item xs={12}><Alert severity="info" icon={<LocalShippingIcon />}>The driver and new TC receive assignment notifications. The truck registration becomes the driver login username.</Alert></Grid>
        </Grid>
      </DialogContent><DialogActions><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" disabled={saving} onClick={saveAssignments}>Save assignment</Button></DialogActions>
    </Dialog>

    <Dialog open={dialog === 'details'} onClose={() => setDialog(null)} maxWidth="md" fullWidth>
      <DialogTitle>{selected?.displayName} · Driver information</DialogTitle><DialogContent dividers>
        <Grid container spacing={2}>
          <Grid item xs={12} md={4}><Card variant="outlined" sx={{ p: 2 }}><Typography variant="caption" color="text.secondary">Operational status</Typography><Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}><Chip color={driverStatusColor(selected?.opStatus)} label={pretty(selected?.opStatus)} />{selected?.licenceClass && <Chip variant="outlined" label={`Licence ${selected.licenceClass}`} />}</Stack></Card></Grid>
          <Grid item xs={12} md={4}><Card variant="outlined" sx={{ p: 2 }}><Typography variant="caption" color="text.secondary">Current truck</Typography><Typography variant="h6" fontWeight={800}>{selected?.assignedVehicle?.registrationNumber || 'Not assigned'}</Typography></Card></Grid>
          <Grid item xs={12} md={4}><Card variant="outlined" sx={{ p: 2 }}><Typography variant="caption" color="text.secondary">Transport Coordinator</Typography><Typography variant="h6" fontWeight={800}>{selected?.coordinator ? `${selected.coordinator.firstName} ${selected.coordinator.lastName}` : 'Not assigned'}</Typography></Card></Grid>
          {selected?.activeRestriction && <Grid item xs={12}><Alert severity="error"><strong>{pretty(selected.activeRestriction.newStatus)}:</strong> {selected.activeRestriction.reason}{selected.activeRestriction.progressNote ? ` — ${selected.activeRestriction.progressNote}` : ''}</Alert></Grid>}
          <Grid item xs={12} md={6}><Typography variant="subtitle1" fontWeight={800}>Status and suspension history</Typography><Stack spacing={1.1} sx={{ mt: 1 }}>{(selected?.statusHistory || []).map((h) => <Box key={h.id} sx={{ p: 1.2, borderRadius: 2, bgcolor: 'action.hover' }}><Stack direction="row" justifyContent="space-between"><Typography fontWeight={700}>{pretty(h.actionType)} · {pretty(h.newStatus)}</Typography><Typography variant="caption" color="text.secondary">{new Date(h.createdAt).toLocaleString()}</Typography></Stack><Typography variant="body2">{h.progressNote || h.reason}</Typography>{h.resolvedAt && <Typography variant="caption" color="success.main">Resolved {new Date(h.resolvedAt).toLocaleDateString()}</Typography>}</Box>)}{!selected?.statusHistory?.length && <Typography color="text.secondary">No status history.</Typography>}</Stack></Grid>
          <Grid item xs={12} md={6}><Stack direction="row" spacing={1} alignItems="center"><InventoryIcon color="primary" /><Typography variant="subtitle1" fontWeight={800}>Workshop items assigned</Typography></Stack><Stack spacing={1.1} sx={{ mt: 1 }}>{(selected?.workshopAssignments || []).map((r) => <Box key={r.id} sx={{ p: 1.2, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}><Stack direction="row" justifyContent="space-between"><Typography fontWeight={700}>{r.item?.name}</Typography><Chip size="small" label={pretty(r.status)} /></Stack><Typography variant="body2" color="text.secondary">{r.quantityIssued} {r.item?.unit || 'pcs'} issued{r.returnRequired ? ' · Return required' : ''}</Typography>{r.workshopNote && <Typography variant="caption">{r.workshopNote}</Typography>}</Box>)}{!selected?.workshopAssignments?.length && <Typography color="text.secondary">No Workshop item assigned.</Typography>}</Stack></Grid>
        </Grid>
      </DialogContent><DialogActions><Button startIcon={<OpenInNewIcon />} onClick={() => { const sid = selected?.id; setDialog(null); if (sid) navigate(`/fleet/drivers/${sid}`); }}>Open full profile</Button><Box sx={{ flex: 1 }} />{canManageStatus && selected?.activeRestriction && (selected.activeRestriction.hrLocked
        ? <Chip icon={<LockIcon />} variant="outlined" label="Set by HR — only HR can lift it" />
        : <Button startIcon={<CheckCircleIcon />} onClick={() => openStatus(selected, 'AVAILABLE')}>Reinstate</Button>)}<Button variant="contained" onClick={() => setDialog(null)}>Close</Button></DialogActions>
    </Dialog>

    <Dialog open={dialog === 'status'} onClose={() => setDialog(null)} maxWidth="sm" fullWidth>
      <DialogTitle>Change driver operational status</DialogTitle><DialogContent dividers><Stack spacing={2}>
        <Alert severity={statusForm.status === 'AVAILABLE' ? 'success' : 'warning'}>{statusForm.status === 'AVAILABLE' ? 'Reinstating resolves open restrictions and allows assignment again.' : 'The reason will be visible to HR, TM, OM and authorised Fleet users before assignment.'}</Alert>
        <TextField select fullWidth label="New status" value={statusForm.status} onChange={(e) => setStatusForm((f) => ({ ...f, status: e.target.value }))}>{['SUSPENDED', 'MEDICAL_RESTRICTION', 'ON_LEAVE', 'LICENCE_EXPIRED', 'INACTIVE', 'TERMINATED', 'AVAILABLE'].map((s) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}</TextField>
        <TextField multiline minRows={3} fullWidth label={statusForm.status === 'AVAILABLE' ? 'Reinstatement reason / resolution' : 'Reason'} value={statusForm.reason} onChange={(e) => setStatusForm((f) => ({ ...f, reason: e.target.value }))} />
        <TextField fullWidth label="Initial progress note (optional)" value={statusForm.progressNote} onChange={(e) => setStatusForm((f) => ({ ...f, progressNote: e.target.value }))} />
        <Grid container spacing={2}><Grid item xs={6}><TextField fullWidth type="date" label="Effective from" InputLabelProps={{ shrink: true }} value={statusForm.effectiveFrom} onChange={(e) => setStatusForm((f) => ({ ...f, effectiveFrom: e.target.value }))} /></Grid><Grid item xs={6}><TextField fullWidth type="date" label="Expected end (optional)" InputLabelProps={{ shrink: true }} value={statusForm.effectiveTo} onChange={(e) => setStatusForm((f) => ({ ...f, effectiveTo: e.target.value }))} /></Grid></Grid>
      </Stack></DialogContent><DialogActions><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" color={statusForm.status === 'AVAILABLE' ? 'success' : 'warning'} disabled={saving} onClick={saveStatus}>{saving ? 'Saving…' : 'Save status'}</Button></DialogActions>
    </Dialog>

    <Dialog open={dialog === 'progress'} onClose={() => setDialog(null)} maxWidth="sm" fullWidth>
      <DialogTitle>Update restriction progress</DialogTitle><DialogContent dividers><Alert severity="info" sx={{ mb: 2 }}>Current reason: {selected?.activeRestriction?.reason}</Alert><TextField autoFocus multiline minRows={4} fullWidth label="Progress / action taken so far" value={statusForm.progressNote} onChange={(e) => setStatusForm((f) => ({ ...f, progressNote: e.target.value }))} /></DialogContent><DialogActions>{canManageStatus && !selected?.activeRestriction?.hrLocked && <Button color="success" startIcon={<CheckCircleIcon />} onClick={() => openStatus(selected, 'AVAILABLE')}>Lift restriction</Button>}<Box sx={{ flex: 1 }} /><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" disabled={saving} onClick={saveProgress}>Save progress</Button></DialogActions>
    </Dialog>

    <Dialog open={dialog === 'credentials'} onClose={() => setDialog(null)} maxWidth="xs" fullWidth>
      <DialogTitle>Temporary driver login</DialogTitle><DialogContent dividers><Alert severity="warning" sx={{ mb: 2 }}>Show this once to the driver. They must change the password after signing in.</Alert><Typography variant="caption" color="text.secondary">Username</Typography><Stack direction="row" alignItems="center" justifyContent="space-between"><Typography variant="h6">{credentials?.username}</Typography><IconButton onClick={() => copy(credentials?.username)}><ContentCopyIcon /></IconButton></Stack><Divider sx={{ my: 1.5 }} /><Typography variant="caption" color="text.secondary">Temporary password</Typography><Stack direction="row" alignItems="center" justifyContent="space-between"><Typography variant="h6">{credentials?.temporaryPassword}</Typography><IconButton onClick={() => copy(credentials?.temporaryPassword)}><ContentCopyIcon /></IconButton></Stack></DialogContent><DialogActions><Button variant="contained" onClick={() => setDialog(null)}>Done</Button></DialogActions>
    </Dialog>
  </Box>;
}
