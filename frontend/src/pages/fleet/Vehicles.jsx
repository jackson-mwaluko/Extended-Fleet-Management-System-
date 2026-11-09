import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Card, CardContent, Button, Stack, TextField, MenuItem, Dialog, DialogTitle, DialogContent,
  DialogActions, Grid, IconButton, Tooltip, Chip, Typography, InputAdornment, LinearProgress, Divider, Paper,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { DataGrid } from '@mui/x-data-grid';
import AddIcon from '@mui/icons-material/Add';
import SearchIcon from '@mui/icons-material/Search';
import QrCode2Icon from '@mui/icons-material/QrCode2';
import ManageAccountsIcon from '@mui/icons-material/ManageAccountsOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import EditIcon from '@mui/icons-material/EditOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import LinkOffIcon from '@mui/icons-material/LinkOffOutlined';
import UploadFileIcon from '@mui/icons-material/UploadFileOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import FleetBulkImport from '../../components/fleet/FleetBulkImport.jsx';
import FleetOpsImport from '../../components/fleet/FleetOpsImport.jsx';
import FleetQrLabelDialog from '../../components/fleet/FleetQrLabelDialog.jsx';
import { SearchableCoordinatorSelect } from '../../components/fleet/SearchableCoordinatorSelect.jsx';
import { FilterBar, ResponsiveDialog } from '../../components/common/ui.jsx';
import { pretty, vehicleStatusColor } from './_shared.js';
import { pageSx } from './_ui.jsx';
import { Deck, Glass, Hero, Stat, StatusPill } from '../../components/dashboard/commandUi.jsx';

const VEHICLE_STATUSES = ['AVAILABLE', 'ASSIGNED', 'LOADING', 'LOADED', 'IN_TRANSIT', 'OFFLOADING', 'UNDER_MAINTENANCE', 'BREAKDOWN', 'ACCIDENT', 'SUSPENDED', 'OUT_OF_SERVICE', 'RETIRED'];
const OWNERSHIP_TYPES = ['OWNED', 'LEASED', 'RENTED', 'CONTRACTED'];
const emptyForm = {
  registrationNumber: '', make: '', model: '', year: '', colour: '', chassisNumber: '', engineNumber: '',
  ownerName: '', ownershipType: 'OWNED', fuelType: 'DIESEL', tankCapacity: '', kmPerLitre: '',
  currentOdometer: '', payloadCapacity: '', photoUrl: '',
};

const asNumber = (v) => (v === '' || v == null ? undefined : Number(v));
const compactRegistration = (v) => String(v || '').replace(/\s+/g, '').toUpperCase();

const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};
// Auto row height + centered cells so multi-line truck/owner cells never clip or overlap.
const gridSx = {
  border: 0,
  '& .MuiDataGrid-columnHeaders': { bgcolor: (t) => alpha(t.palette.text.primary, 0.03) },
  '& .MuiDataGrid-columnHeaderTitle': { fontWeight: 800 },
  '& .MuiDataGrid-row': { cursor: 'pointer' },
  '& .MuiDataGrid-row:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04) },
  '& .MuiDataGrid-cell': {
    display: 'flex', alignItems: 'center', lineHeight: 'normal !important', py: 1.25,
    whiteSpace: 'normal', overflow: 'visible',
    borderColor: (t) => alpha(t.palette.divider, 0.5),
  },
};

export default function Vehicles() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const canViewVehicles = can('fleet.vehicle.view');
  const [rows, setRows] = useState([]);
  const [registryMeta, setRegistryMeta] = useState({ isTransportCoordinator: false, groups: [] });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [hookFilter, setHookFilter] = useState('');
  const [tcFilter, setTcFilter] = useState(() => searchParams.get('coordinatorId') || '');
  const [dialog, setDialog] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [qr, setQr] = useState(null);
  const [hook, setHook] = useState(null);
  const [trailers, setTrailers] = useState([]);
  const [tcDialog, setTcDialog] = useState(null);
  const [capacities, setCapacities] = useState([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = {};
      if (status) params.status = status;
      if (search) params.search = search;
      if (tcFilter) params.coordinatorId = tcFilter;
      const { data } = await api.get('/fleet/vehicles', { params });
      setRows(data.data || []);
      setRegistryMeta(data.meta || { isTransportCoordinator: false, groups: [] });
    } catch { setRows([]); setRegistryMeta({ isTransportCoordinator: false, groups: [] }); } finally { setLoading(false); }
  }, [status, search, tcFilter]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!canViewVehicles) return;
    api.get('/fleet/coordinators/capacity')
      .then(({ data }) => setCapacities(data.data || []))
      .catch(() => setCapacities([]));
  }, [canViewVehicles]);

  const summary = useMemo(() => ({
    total: rows.length,
    available: rows.filter((r) => r.status === 'AVAILABLE').length,
    attention: rows.filter((r) => ['UNDER_MAINTENANCE', 'BREAKDOWN', 'ACCIDENT', 'OUT_OF_SERVICE'].includes(r.status)).length,
    notHooked: rows.filter((r) => !r.hookedTrailer).length,
    unassignedTc: rows.filter((r) => !r.assignedCoordinatorId).length,
  }), [rows]);

  const filteredRows = useMemo(() => {
    if (!hookFilter) return rows;
    return rows.filter((r) => (hookFilter === 'NOT_HOOKED' ? !r.hookedTrailer : !!r.hookedTrailer));
  }, [rows, hookFilter]);

  const myTrucks = useMemo(() => filteredRows.filter((r) => r.responsibility?.type !== 'TEMPORARY_HANDOVER'), [filteredRows]);
  const handoverGroups = useMemo(() => {
    const groups = new Map();
    filteredRows.filter((r) => r.responsibility?.type === 'TEMPORARY_HANDOVER').forEach((row) => {
      const key = row.responsibility.sourceCoordinatorId || 'unknown';
      if (!groups.has(key)) groups.set(key, {
        sourceCoordinatorId: key,
        sourceCoordinatorName: row.responsibility.sourceCoordinatorName || 'Transport Coordinator',
        rows: [],
      });
      groups.get(key).rows.push(row);
    });
    return [...groups.values()].sort((a, b) => a.sourceCoordinatorName.localeCompare(b.sourceCoordinatorName));
  }, [rows]);

  const openCreate = () => { setEditingId(null); setForm(emptyForm); setDialog(true); };
  const openEdit = (row) => {
    setEditingId(row.id);
    setForm({
      registrationNumber: row.registrationNumber || '', make: row.make || '', model: row.model || '', year: row.year || '',
      colour: row.colour || '', chassisNumber: row.chassisNumber || '', engineNumber: row.engineNumber || '', ownerName: row.ownerName || '',
      ownershipType: row.ownershipType || 'OWNED', fuelType: row.fuelType || 'DIESEL', tankCapacity: row.tankCapacity || '',
      kmPerLitre: row.kmPerLitre || '', currentOdometer: row.currentOdometer || '', payloadCapacity: row.payloadCapacity || '',
      photoUrl: Array.isArray(row.photos) ? (typeof row.photos[0] === 'string' ? row.photos[0] : row.photos[0]?.url || '') : '',
    });
    setDialog(true);
  };

  const save = async () => {
    setSaving(true);
    const payload = {
      ...form,
      registrationNumber: compactRegistration(form.registrationNumber),
      year: asNumber(form.year), tankCapacity: asNumber(form.tankCapacity), kmPerLitre: asNumber(form.kmPerLitre),
      currentOdometer: asNumber(form.currentOdometer), payloadCapacity: asNumber(form.payloadCapacity),
      photos: form.photoUrl ? [form.photoUrl] : [],
    };
    try {
      if (editingId) await api.patch(`/fleet/vehicles/${editingId}`, payload, { _silent: true });
      else await api.post('/fleet/vehicles', payload, { _silent: true });
      toast.success(`${payload.registrationNumber} ${editingId ? 'updated' : 'added'}`);
      setDialog(false); setEditingId(null); setForm(emptyForm); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save truck'); } finally { setSaving(false); }
  };

  const showQr = async (row) => {
    try {
      const { data } = await api.get(`/fleet/qr/vehicle/${row.id}`);
      setQr({ ...data.data, registrationNumber: row.registrationNumber });
    } catch { toast.error('Could not load QR'); }
  };

  const uploadTruckPhoto = async (file) => {
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const body = new FormData(); body.append('file', file);
      const { data } = await api.post('/fleet/uploads/vehicle-photo', body, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      setForm((current) => ({ ...current, photoUrl: data.data.url }));
      toast.success('Truck photo uploaded');
    } catch (e) { toast.error(e.response?.data?.message || 'Photo upload failed'); }
    finally { setUploadingPhoto(false); }
  };

  const openHook = async (row) => {
    setHook({ vehicle: row, trailerId: '' });
    try { const { data } = await api.get('/fleet/trailers'); setTrailers(data.data || []); } catch { setTrailers([]); }
  };
  const saveHook = async () => {
    setSaving(true);
    try {
      const { data } = await api.post(`/fleet/vehicles/${hook.vehicle.id}/assign-trailer`, { trailerId: hook.trailerId || null }, { _silent: true });
      const hrSync = data.data?.hrSync;
      if (hrSync && !hrSync.success) toast.error(`Trailer saved in Fleet, but HR sync failed: ${hrSync.error || 'Unknown HR error'}`);
      else toast.success(hook.trailerId ? 'Trailer hooked to truck and synced to HR' : 'Trailer unhooked and synced to HR');
      setHook(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update trailer'); } finally { setSaving(false); }
  };

  const openTc = async (row) => {
    setTcDialog({ vehicle: row, coordinatorId: row.assignedCoordinatorId || '' });
    try { const { data } = await api.get('/fleet/coordinators/capacity'); setCapacities(data.data || []); }
    catch { setCapacities([]); }
  };
  const saveTc = async () => {
    setSaving(true);
    try {
      const { data } = await api.post(`/fleet/vehicles/${tcDialog.vehicle.id}/assign-coordinator`, { coordinatorId: tcDialog.coordinatorId || null }, { _silent: true });
      const hrSync = data.data?.hrSync;
      if (hrSync && !hrSync.success) toast.error(`TC saved in Fleet, but HR sync failed: ${hrSync.error || 'Unknown HR error'}`);
      else toast.success(tcDialog.coordinatorId ? 'Transport Coordinator assigned and synced to HR' : 'Transport Coordinator removed and synced to HR');
      setTcDialog(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not assign Transport Coordinator'); } finally { setSaving(false); }
  };

  const columns = [
    {
      field: 'registrationNumber', headerName: 'Truck', minWidth: 205, flex: 1,
      renderCell: ({ row }) => {
        const photo = Array.isArray(row.photos) ? (typeof row.photos[0] === 'string' ? row.photos[0] : row.photos[0]?.url) : null;
        return <Stack direction="row" spacing={1.2} alignItems="center" sx={{ minWidth: 0, py: 0.5 }}>
          <Box sx={{ width: 42, height: 42, borderRadius: 2.6, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.14), display: 'grid', placeItems: 'center', flexShrink: 0, overflow: 'hidden' }}>
            {photo ? <Box component="img" src={photo} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <LocalShippingIcon fontSize="small" />}
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography fontWeight={900} color="primary.main" noWrap lineHeight={1.3}>{row.registrationNumber}</Typography>
            <Typography variant="caption" color="text.secondary" noWrap lineHeight={1.3} display="block">{[row.make, row.model, row.year].filter(Boolean).join(' · ') || 'Vehicle details pending'}</Typography>
            {row.responsibility?.type === 'TEMPORARY_HANDOVER' && <Typography variant="caption" color="info.main" fontWeight={800} display="block" noWrap lineHeight={1.3}>Temporary cover · from {row.responsibility.sourceCoordinatorName}</Typography>}
            {row.outgoingHandover && <Typography variant="caption" color="warning.main" fontWeight={800} display="block" noWrap lineHeight={1.3}>Temporarily handed to {row.outgoingHandover.temporaryCoordinatorName}</Typography>}
          </Box>
        </Stack>;
      },
    },
    {
      field: 'hookedTrailer', headerName: 'Trailer', minWidth: 170, flex: 1,
      renderCell: ({ row }) => (row.hookedTrailer
        ? <Chip size="small" color="secondary" variant="outlined" icon={<RvHookupIcon fontSize="small" />} label={row.hookedTrailer.registrationNumber} sx={{ borderRadius: 1.5, fontWeight: 700 }} />
        : <Chip size="small" color="error" variant="outlined" label="Not hooked" sx={{ borderRadius: 1.5, fontWeight: 700 }} />),
    },
    {
      field: 'assignedDriver', headerName: 'Driver', minWidth: 190, flex: 1,
      renderCell: ({ row }) => (row.assignedDriver?.name
        ? <Stack direction="row" spacing={0.8} alignItems="center" sx={{ minWidth: 0 }}>
            <PersonIcon fontSize="small" color="action" />
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" fontWeight={750} lineHeight={1.3} noWrap>{row.assignedDriver.name}</Typography>
              <Typography variant="caption" color="text.secondary" lineHeight={1.3} display="block" noWrap>{row.assignedDriver.employeeNo || pretty(row.assignedDriver.status)}</Typography>
            </Box>
          </Stack>
        : <Chip size="small" variant="outlined" color="warning" label="No driver" sx={{ borderRadius: 1.5, fontWeight: 700 }} />),
    },
    {
      field: 'ownerName', headerName: 'Owner', minWidth: 190, flex: 1,
      renderCell: ({ row }) => <Box><Typography variant="body2" fontWeight={700} lineHeight={1.3} noWrap>{row.ownerName || 'Not recorded'}</Typography><Typography variant="caption" color="text.secondary" lineHeight={1.3} display="block">{pretty(row.ownershipType)}</Typography></Box>,
    },
    ...(!registryMeta.isTransportCoordinator ? [{
      field: 'coordinator', headerName: 'Transport Coordinator', minWidth: 190, flex: 1,
      renderCell: ({ row }) => (row.coordinator?.name
        ? <Box sx={{ minWidth: 0 }}>
            <Typography variant="body2" fontWeight={700} lineHeight={1.3} noWrap>{row.coordinator.name}</Typography>
            <Typography variant="caption" color="text.secondary" lineHeight={1.3} display="block" noWrap>{row.coordinator.employeeNo || row.coordinator.personalPhone || 'Linked employee'}</Typography>
          </Box>
        : <Chip size="small" variant="filled" color="warning" label="No TC assigned" sx={{ borderRadius: 1.5, fontWeight: 800 }} />),
    }] : []),
    { field: 'currentOdometer', headerName: 'Odometer', width: 130, valueFormatter: (v) => (v == null ? '—' : `${Number(v).toLocaleString()} km`) },
    { field: 'status', headerName: 'Status', width: 165, renderCell: (p) => <Chip size="small" color={vehicleStatusColor(p.value)} label={pretty(p.value)} sx={{ borderRadius: 1.5, fontWeight: 700 }} /> },
    { field: 'actions', headerName: '', width: 205, sortable: false, filterable: false, align: 'right', renderCell: (p) => (
      <Stack direction="row" onClick={(e) => e.stopPropagation()}>
        {can('fleet.vehicle.update') && p.row.responsibility?.type !== 'TEMPORARY_HANDOVER' && !p.row.outgoingHandover && <Tooltip title="Edit truck"><IconButton size="small" onClick={() => openEdit(p.row)}><EditIcon fontSize="small" /></IconButton></Tooltip>}
        {can('fleet.coordinator.assign') && p.row.responsibility?.type !== 'TEMPORARY_HANDOVER' && !p.row.outgoingHandover && <Tooltip title="Assign permanent Transport Coordinator"><IconButton size="small" onClick={() => openTc(p.row)}><ManageAccountsIcon fontSize="small" /></IconButton></Tooltip>}
        {can('fleet.trailer.assign') && p.row.responsibility?.type !== 'TEMPORARY_HANDOVER' && !p.row.outgoingHandover && <Tooltip title="Hook or swap trailer"><IconButton size="small" onClick={() => openHook(p.row)}><RvHookupIcon fontSize="small" /></IconButton></Tooltip>}
        {(can('fleet.myfleet.view') || can('fleet.report.view')) && <Tooltip title="Truck history"><IconButton size="small" onClick={() => navigate(`/fleet/truck-history?truck=${p.row.id}`)}><HistoryIcon fontSize="small" /></IconButton></Tooltip>}
        <Tooltip title="Permanent QR"><IconButton size="small" onClick={() => showQr(p.row)}><QrCode2Icon fontSize="small" /></IconButton></Tooltip>
      </Stack>
    ) },
  ];

  const RegistrySection = ({ title, subtitle, sectionRows, temporary = false }) => <Card sx={{
    ...softCard,
    overflow: 'hidden',
    ...(temporary && {
      borderColor: (t) => alpha(t.palette.secondary.main, 0.55),
      bgcolor: (t) => alpha(t.palette.secondary.main, t.palette.mode === 'light' ? 0.075 : 0.13),
      boxShadow: (t) => `0 16px 36px -22px ${alpha(t.palette.secondary.main, 0.7)}`,
    }),
  }}>
    <CardContent sx={{ pb: 1.5 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1} alignItems={{ sm: 'center' }}>
        <Box><Typography variant="subtitle1" fontWeight={900}>{title}</Typography><Typography variant="body2" color="text.secondary">{subtitle}</Typography></Box>
        <Chip size="small" label={`${sectionRows.length} truck${sectionRows.length === 1 ? '' : 's'}`} sx={{ borderRadius: 2, fontWeight: 700, bgcolor: (t) => alpha(t.palette[temporary ? 'info' : 'primary'].main, 0.15), color: temporary ? 'info.main' : 'primary.main' }} />
      </Stack>
    </CardContent>
    <Divider />
    <DataGrid
      autoHeight rows={sectionRows} columns={columns} loading={loading} getRowId={(r) => r.id} disableRowSelectionOnClick
      getRowHeight={() => 'auto'} getEstimatedRowHeight={() => 76} onRowClick={(p) => navigate(`/fleet/vehicles/${p.row.id}`)} columnHeaderHeight={50}
      hideFooter={sectionRows.length <= 25} pageSizeOptions={[25, 50, 100]} initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
      sx={gridSx}
    />
  </Card>;

  const selectedCapacity = capacities.find((c) => c.id === tcDialog?.coordinatorId);

  const truckTitle = registryMeta.isTransportCoordinator ? 'My Fleet Trucks' : 'Trucks';
  const quiet = summary.attention === 0 && (registryMeta.isTransportCoordinator || summary.unassignedTc === 0);
  const pillBtn = { borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32 };

  return <Box sx={pageSx}>
    <Deck label={truckTitle}>
    <Hero
      compact
      kicker="Fleet"
      title={truckTitle}
      lede={registryMeta.isTransportCoordinator ? 'Your permanent trucks stay under My Trucks. Accepted handovers are grouped by the original coordinator.' : (quiet ? 'Every truck has a coordinator, and none need attention.' : 'Registration and chassis numbers identify each truck. Open a row for its full record.')}
      status={<StatusPill label={quiet ? 'All clear' : 'Needs a look'} tone={quiet ? 'success' : 'warning'} pulse={!quiet} />}
      refreshing={loading}
      onRefresh={load}
      refreshLabel="Refresh trucks"
      actions={<Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap">
        {can('fleet.data.import') && <FleetBulkImport buttonLabel="Bulk add trucks" title="Bulk add trucks" description="Import trucks with duplicate protection across truck/trailer registration and chassis numbers." templateUrl="/fleet/import/vehicles/template" previewUrl="/fleet/import/vehicles/preview" importUrl="/fleet/import/vehicles" helpLines={['Registration and chassis numbers are normalized before duplicate checks.', 'Review any changes to existing truck details before confirming the import.']} onDone={load} />}
        {can('fleet.data.import') && (
          <FleetOpsImport
            variant="button"
            buttonLabel="OPS import"
            helpLines={[
              'OPS follows Complete sets: one row provisions or updates the truck, trailer and driver, plus a required TC Name.',
              'TC phone/email are optional. Download the template to see all columns and preview the rows before importing.',
              'Existing registrations are matched and missing information is filled; trailer/driver links are updated.',
              'Select a company in the switcher before importing.',
            ]}
            onDone={load}
          />
        )}
        {can('fleet.coordinator.assign') && <FleetOpsImport variant="button" buttonLabel="Bulk assign TCs" title="Bulk assign trucks to Transport Coordinators" templateUrl="/fleet/import/tc-assignments/template" previewUrl="/fleet/import/tc-assignments/preview" importUrl="/fleet/import/tc-assignments" columns={[{ key: 'truckRegistration', label: 'Truck', bold: true }, { key: 'coordinatorEmployeeNo', label: 'Employment ID', bold: true }, { key: 'coordinatorName', label: 'TC Name' }, { key: 'coordinatorPhone', label: 'Registered Phone' }]} helpLines={['Required: Truck ID + TC Employment ID*. Name and phone are optional.', 'Review the matched name and Employment ID before confirming assignments.', 'Use an existing coordinator. No accounts are created from the import.']} onDone={load} />}
        {can('fleet.vehicle.create') && <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={openCreate} sx={pillBtn}>Add truck</Button>}
      </Stack>}
    />

    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: registryMeta.isTransportCoordinator ? 'repeat(4, minmax(0, 1fr))' : 'repeat(5, minmax(0, 1fr))' }, gap: 1.5, mb: 1.5 }}>
      <Stat icon={LocalShippingIcon} label="Registered trucks" value={summary.total} tone="info" selected={!status && !hookFilter && !tcFilter} onClick={() => { setStatus(''); setHookFilter(''); setTcFilter(''); }} />
      <Stat icon={CheckCircleIcon} label="Available" value={summary.available} tone="info" selected={status === 'AVAILABLE'} onClick={() => setStatus('AVAILABLE')} />
      <Stat icon={BuildIcon} label="Need attention" value={summary.attention} tone={summary.attention ? 'warning' : 'info'} selected={status === 'UNDER_MAINTENANCE'} onClick={() => setStatus('UNDER_MAINTENANCE')} />
      <Stat icon={LinkOffIcon} label="Not hooked" value={summary.notHooked} tone={summary.notHooked ? 'warning' : 'info'} selected={hookFilter === 'NOT_HOOKED'} onClick={() => setHookFilter('NOT_HOOKED')} />
      {!registryMeta.isTransportCoordinator && <Stat icon={ManageAccountsIcon} label="No TC assigned" value={summary.unassignedTc} tone={summary.unassignedTc ? 'warning' : 'info'} selected={tcFilter === 'UNASSIGNED'} onClick={() => setTcFilter('UNASSIGNED')} />}
    </Box>

    {registryMeta.isTransportCoordinator ? <Stack spacing={2}>
      <FilterBar title="Find a truck" subtitle="Search the live registry" actions={<Chip size="small" variant="outlined" label={`${filteredRows.length} visible`} sx={{ fontWeight: 700 }} />}>
        <TextField fullWidth size="small" placeholder="Registration, chassis, owner, make or model…" value={search} onChange={(e) => setSearch(e.target.value)} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: 2.5 } }} />
        <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 210 }} InputProps={{ sx: { borderRadius: 2.5 } }}><MenuItem value="">All statuses</MenuItem>{VEHICLE_STATUSES.map((s) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}</TextField>
        <TextField select size="small" label="Trailer" value={hookFilter} onChange={(e) => setHookFilter(e.target.value)} sx={{ minWidth: 170 }} InputProps={{ sx: { borderRadius: 2.5 } }}><MenuItem value="">All trucks</MenuItem><MenuItem value="NOT_HOOKED">Not hooked</MenuItem><MenuItem value="HOOKED">Hooked</MenuItem></TextField>
      </FilterBar>
      <Stack direction="row" spacing={1.25} alignItems="flex-start" sx={{ p: 1.75, borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.info.main, 0.3), bgcolor: (t) => alpha(t.palette.info.main, 0.07) }}>
        <Typography variant="body2" color="text.secondary"><strong>Permanent ownership stays unchanged during handover.</strong> A handed-out truck remains visible under My Trucks with its temporary recipient, while trucks you accept are grouped below by source TC.</Typography>
      </Stack>
      <RegistrySection title="My Trucks" subtitle={`${registryMeta.permanentCount ?? myTrucks.length} permanently assigned to you — including trucks currently handed out for temporary cover.`} sectionRows={myTrucks} />
      {handoverGroups.map((group) => <RegistrySection key={group.sourceCoordinatorId} temporary title={`Handover Trucks — From ${group.sourceCoordinatorName}`} subtitle={`Temporary operational cover accepted from ${group.sourceCoordinatorName}. These trucks remain permanently owned by their original TC.`} sectionRows={group.rows} />)}
      {!handoverGroups.length && !loading && <Card sx={{ ...softCard }}><CardContent><Typography variant="body2" color="text.secondary">No active handover trucks assigned to you.</Typography></CardContent></Card>}
    </Stack> : <Glass sx={{ overflow: 'hidden' }}>
      <Box sx={{ py: 1.75, px: 2 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.75 }}>
          <Box>
            <Typography fontWeight={950}>Fleet asset list</Typography>
            <Typography variant="caption" color="text.secondary">{filteredRows.length} truck{filteredRows.length === 1 ? '' : 's'}</Typography>
          </Box>
          <Chip size="small" label={`${filteredRows.length} visible`} sx={{ borderRadius: 2, fontWeight: 700, bgcolor: (t) => alpha(t.palette.primary.main, 0.15), color: 'primary.main' }} />
        </Stack>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
          <TextField fullWidth size="small" placeholder="Registration, chassis, owner, make, model or TC name…" value={search} onChange={(e) => setSearch(e.target.value)} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: 2.5 } }} />
          <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 210 }} InputProps={{ sx: { borderRadius: 2.5 } }}><MenuItem value="">All statuses</MenuItem>{VEHICLE_STATUSES.map((s) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}</TextField>
          <TextField select size="small" label="Trailer" value={hookFilter} onChange={(e) => setHookFilter(e.target.value)} sx={{ minWidth: 170 }} InputProps={{ sx: { borderRadius: 2.5 } }}><MenuItem value="">All trucks</MenuItem><MenuItem value="NOT_HOOKED">Not hooked</MenuItem><MenuItem value="HOOKED">Hooked</MenuItem></TextField>
          {!registryMeta.isTransportCoordinator && (
            <TextField select size="small" label="Transport Coordinator" value={tcFilter} onChange={(e) => setTcFilter(e.target.value)} sx={{ minWidth: 220 }} InputProps={{ sx: { borderRadius: 2.5 } }}>
              <MenuItem value="">All TCs</MenuItem>
              <MenuItem value="UNASSIGNED">Unassigned trucks</MenuItem>
              {capacities.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
            </TextField>
          )}
        </Stack>
      </Box>
      <Divider />
      <DataGrid
        autoHeight
        rows={filteredRows}
        columns={columns}
        loading={loading}
        getRowId={(r) => r.id}
        disableRowSelectionOnClick
        getRowHeight={() => 'auto'}
        getEstimatedRowHeight={() => 76}
        onRowClick={(p) => navigate(`/fleet/vehicles/${p.row.id}`)}
        columnHeaderHeight={50}
        hideFooter={filteredRows.length <= 25}
        pageSizeOptions={[25, 50, 100]}
        initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
        sx={{ ...gridSx, px: 0.5, pb: 0.5 }}
      />
    </Glass>}
    </Deck>

    <ResponsiveDialog open={dialog} onClose={() => setDialog(false)} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: 4 } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>{editingId ? `Edit ${form.registrationNumber}` : 'Add Truck'}</DialogTitle>
      <DialogContent dividers><Stack spacing={2.2}>
        <Box><Typography variant="subtitle2" fontWeight={800}>Identity and ownership</Typography><Typography variant="caption" color="text.secondary">Registration and chassis are normalized and checked across both trucks and trailers. Duplicates are blocked before save.</Typography></Box>
        <Grid container spacing={2}>
          <Grid item xs={12} sm={4}><TextField required fullWidth size="small" label="Registration number" value={form.registrationNumber} onChange={(e) => setForm((f) => ({ ...f, registrationNumber: compactRegistration(e.target.value) }))} /></Grid>
          <Grid item xs={12} sm={8}><TextField fullWidth size="small" label="Chassis number / VIN" value={form.chassisNumber} onChange={(e) => setForm((f) => ({ ...f, chassisNumber: e.target.value }))} /></Grid>
          <Grid item xs={12} sm={8}><TextField fullWidth size="small" label="Registered owner" value={form.ownerName} onChange={(e) => setForm((f) => ({ ...f, ownerName: e.target.value }))} placeholder="SSN Group, Six Continental, leasing company…" /></Grid>
          <Grid item xs={12} sm={4}><TextField select fullWidth size="small" label="Ownership type" value={form.ownershipType} onChange={(e) => setForm((f) => ({ ...f, ownershipType: e.target.value }))}>{OWNERSHIP_TYPES.map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField></Grid>
        </Grid>
        <Divider />
        <Typography variant="subtitle2" fontWeight={800}>Vehicle specifications</Typography>
        <Grid container spacing={2}>
          <Grid item xs={12} sm={4}><TextField fullWidth size="small" label="Make" value={form.make} onChange={(e) => setForm((f) => ({ ...f, make: e.target.value }))} /></Grid>
          <Grid item xs={12} sm={4}><TextField fullWidth size="small" label="Model" value={form.model} onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))} /></Grid>
          <Grid item xs={6} sm={2}><TextField fullWidth size="small" label="Year" type="number" value={form.year} onChange={(e) => setForm((f) => ({ ...f, year: e.target.value }))} /></Grid>
          <Grid item xs={6} sm={2}><TextField fullWidth size="small" label="Colour" value={form.colour} onChange={(e) => setForm((f) => ({ ...f, colour: e.target.value }))} /></Grid>
          <Grid item xs={12} sm={4}><TextField fullWidth size="small" label="Engine number" value={form.engineNumber} onChange={(e) => setForm((f) => ({ ...f, engineNumber: e.target.value }))} /></Grid>
          <Grid item xs={12} sm={4}><TextField select fullWidth size="small" label="Fuel" value={form.fuelType} onChange={(e) => setForm((f) => ({ ...f, fuelType: e.target.value }))}>{['DIESEL', 'PETROL', 'ELECTRIC', 'HYBRID', 'GAS'].map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField></Grid>
          <Grid item xs={6} sm={2}><TextField fullWidth size="small" label="Tank (L)" type="number" value={form.tankCapacity} onChange={(e) => setForm((f) => ({ ...f, tankCapacity: e.target.value }))} /></Grid>
          <Grid item xs={6} sm={2}><TextField fullWidth size="small" label="Km / litre" type="number" value={form.kmPerLitre} onChange={(e) => setForm((f) => ({ ...f, kmPerLitre: e.target.value }))} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Current odometer (km)" type="number" value={form.currentOdometer} onChange={(e) => setForm((f) => ({ ...f, currentOdometer: e.target.value }))} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Payload capacity (kg)" type="number" value={form.payloadCapacity} onChange={(e) => setForm((f) => ({ ...f, payloadCapacity: e.target.value }))} /></Grid>
          <Grid item xs={12}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
              {form.photoUrl && <Box component="img" src={form.photoUrl} alt="Truck" sx={{ width: 120, height: 78, objectFit: 'cover', borderRadius: 2.5, border: '1px solid', borderColor: 'divider' }} />}
              <Button component="label" variant="outlined" startIcon={<UploadFileIcon />} disabled={uploadingPhoto} sx={{ borderRadius: 2.5, textTransform: 'none' }}>
                {uploadingPhoto ? 'Uploading…' : form.photoUrl ? 'Replace truck photo' : 'Upload truck photo (optional)'}
                <input hidden type="file" accept="image/*" onChange={(e) => uploadTruckPhoto(e.target.files?.[0])} />
              </Button>
              {form.photoUrl && <Button color="inherit" onClick={() => setForm((f) => ({ ...f, photoUrl: '' }))} sx={{ borderRadius: 2, textTransform: 'none' }}>Remove photo</Button>}
            </Stack>
          </Grid>
        </Grid>
      </Stack></DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={() => setDialog(false)} sx={{ borderRadius: 2, textTransform: 'none' }}>Cancel</Button><Button variant="contained" disableElevation disabled={saving || !form.registrationNumber} onClick={save} sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none' }}>{saving ? 'Saving…' : editingId ? 'Save changes' : 'Add truck'}</Button></DialogActions>
    </ResponsiveDialog>

    <ResponsiveDialog open={!!tcDialog} onClose={() => setTcDialog(null)} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: 4 } }}>
      <DialogTitle><Stack direction="row" spacing={1.2} alignItems="center"><Box sx={{ width: 40, height: 40, borderRadius: 2.5, display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.14) }}><ManageAccountsIcon fontSize="small" /></Box><Box><Typography fontWeight={900}>Assign Transport Coordinator</Typography><Typography variant="caption" color="text.secondary">Truck {tcDialog?.vehicle?.registrationNumber}{tcDialog?.vehicle?.coordinator?.name ? ` · current TC: ${tcDialog.vehicle.coordinator.name}` : ' · currently unassigned'}</Typography></Box></Stack></DialogTitle>
      <DialogContent dividers>
        <Alert severity="info" sx={{ mb: 2, borderRadius: 2.5 }}>Search and pick the TC below, or use <strong>Bulk assign TCs</strong> on this page to import 500+ truck assignments from Excel. Capacity comes from Super Admin Fleet settings — full coordinators cannot receive another truck.</Alert>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 1.5 }}>
          <SearchableCoordinatorSelect
            coordinators={capacities}
            value={tcDialog?.coordinatorId || ''}
            onChange={(coordinatorId) => setTcDialog((d) => ({ ...d, coordinatorId }))}
            currentCoordinatorId={tcDialog?.vehicle?.assignedCoordinatorId || null}
            label="Transport Coordinator"
            helperText="Search by name, employee number, or phone"
          />
          <Chip variant="outlined" label={`${capacities.length} TC${capacities.length === 1 ? '' : 's'} in scope`} sx={{ borderRadius: 1.5, fontWeight: 700 }} />
        </Stack>
        <Typography variant="subtitle2" fontWeight={900} sx={{ mb: 1 }}>TC capacity snapshot</Typography>
        <Box sx={{ maxHeight: 330, overflowY: 'auto', pr: .5 }}>
          <Grid container spacing={1.2}>
            {capacities.map((c) => {
              const selected = tcDialog?.coordinatorId === c.id;
              const current = tcDialog?.vehicle?.assignedCoordinatorId === c.id;
              const full = c.remaining <= 0 && !current;
              const tone = full ? 'error' : c.percentage >= 85 ? 'warning' : 'success';
              const source = c.truckLimitSource === 'COORDINATOR' ? 'Individual override' : c.truckLimitSource === 'COMPANY' ? 'Company limit' : 'Global limit';
              return <Grid item xs={12} sm={6} key={c.id}>
                <Box onClick={() => !full && setTcDialog((d) => ({ ...d, coordinatorId: c.id }))} sx={{ p: 1.6, borderRadius: 3, cursor: full ? 'not-allowed' : 'pointer', opacity: full ? .62 : 1, border: '1px solid', borderColor: (t) => selected ? t.palette.primary.main : alpha(t.palette.divider, 0.7), bgcolor: (t) => selected ? alpha(t.palette.primary.main, 0.06) : alpha(t.palette.text.primary, 0.015), transition: '.16s ease', '&:hover': full ? {} : { borderColor: 'primary.main', transform: 'translateY(-2px)' } }}>
                  <Stack direction="row" justifyContent="space-between" spacing={1} alignItems="flex-start"><Box sx={{ minWidth: 0 }}><Typography fontWeight={850} noWrap>{c.name}</Typography><Typography variant="caption" color="text.secondary">{source}{current ? ' · Current TC' : ''}</Typography></Box><Chip size="small" label={full ? 'Full' : `${c.remaining} left`} sx={{ borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette[tone].main, 0.15), color: `${tone}.main` }} /></Stack>
                  <Stack direction="row" justifyContent="space-between" sx={{ mt: 1 }}><Typography variant="caption" color="text.secondary">{c.assigned} assigned / {c.max} max</Typography><Typography variant="caption" fontWeight={850}>{c.percentage}% used</Typography></Stack>
                  <LinearProgress variant="determinate" value={Math.min(100, c.percentage)} color={tone} sx={{ mt: .7, height: 7, borderRadius: 5, bgcolor: (t) => alpha(t.palette[tone].main, 0.12) }} />
                </Box>
              </Grid>;
            })}
            {!capacities.length && <Grid item xs={12}><Alert severity="warning" sx={{ borderRadius: 2.5 }}>No Transport Coordinator capacity data is available for this company.</Alert></Grid>}
          </Grid>
        </Box>
        {selectedCapacity && <Box sx={{ mt: 2, p: 1.8, borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), bgcolor: (t) => alpha(t.palette.primary.main, 0.05) }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1} alignItems={{ sm: 'center' }}>
            <Box><Typography variant="caption" color="text.secondary">After this assignment</Typography><Typography variant="h6" fontWeight={950}>{tcDialog?.vehicle?.assignedCoordinatorId === selectedCapacity.id ? selectedCapacity.remaining : Math.max(0, selectedCapacity.remaining - 1)} truck slot(s) will remain</Typography></Box>
            <Chip label={`Limit ${selectedCapacity.max}`} sx={{ borderRadius: 2, fontWeight: 700, bgcolor: (t) => alpha(t.palette[selectedCapacity.remaining <= 0 && tcDialog?.vehicle?.assignedCoordinatorId !== selectedCapacity.id ? 'error' : 'primary'].main, 0.15), color: selectedCapacity.remaining <= 0 && tcDialog?.vehicle?.assignedCoordinatorId !== selectedCapacity.id ? 'error.main' : 'primary.main' }} />
          </Stack>
        </Box>}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={() => setTcDialog(null)} sx={{ borderRadius: 2, textTransform: 'none' }}>Cancel</Button><Button variant="contained" disableElevation disabled={saving || (!!selectedCapacity && selectedCapacity.remaining <= 0 && tcDialog?.vehicle?.assignedCoordinatorId !== selectedCapacity.id)} onClick={saveTc} sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none' }}>{saving ? 'Saving…' : tcDialog?.coordinatorId ? 'Assign truck' : 'Remove assignment'}</Button></DialogActions>
    </ResponsiveDialog>

    <FleetQrLabelDialog open={!!qr} onClose={() => setQr(null)} qr={qr} />

    <Dialog open={!!hook} onClose={() => setHook(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 4 } }}><DialogTitle sx={{ fontWeight: 900 }}>Hook trailer — {hook?.vehicle?.registrationNumber}</DialogTitle><DialogContent dividers><Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>A trailer can be linked to only one truck at a time.</Typography><TextField select fullWidth size="small" label="Trailer" value={hook?.trailerId || ''} onChange={(e) => setHook((h) => ({ ...h, trailerId: e.target.value }))} InputProps={{ sx: { borderRadius: 2.5 } }}><MenuItem value="">No trailer (unhook)</MenuItem>{trailers.map((t) => <MenuItem key={t.id} value={t.id} disabled={t.assignedVehicleId && t.assignedVehicleId !== hook?.vehicle?.id}>{t.registrationNumber}{t.assignedVehicleId && t.assignedVehicleId !== hook?.vehicle?.id ? ' · hooked elsewhere' : ''}</MenuItem>)}</TextField></DialogContent><DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={() => setHook(null)} sx={{ borderRadius: 2, textTransform: 'none' }}>Cancel</Button><Button variant="contained" disableElevation disabled={saving} onClick={saveHook} sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none' }}>{saving ? 'Saving…' : 'Save'}</Button></DialogActions></Dialog>
  </Box>;
}
