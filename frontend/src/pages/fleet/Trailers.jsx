import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Dialog, DialogTitle, DialogContent, DialogActions, Grid, TextField,
  Chip, Stack, Typography, InputAdornment, IconButton, Tooltip, MenuItem, Divider,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { DataGrid } from '@mui/x-data-grid';
import AddIcon from '@mui/icons-material/Add';
import SearchIcon from '@mui/icons-material/Search';
import EditIcon from '@mui/icons-material/EditOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import BusinessIcon from '@mui/icons-material/BusinessOutlined';
import QrCode2Icon from '@mui/icons-material/QrCode2';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import FleetBulkImport from '../../components/fleet/FleetBulkImport.jsx';
import FleetQrLabelDialog from '../../components/fleet/FleetQrLabelDialog.jsx';
import { pretty, vehicleStatusColor } from './_shared.js';
import { pageSx } from './_ui.jsx';
import { Deck, Glass, Hero, Stat, StatusPill } from '../../components/dashboard/commandUi.jsx';

const STATUSES = ['AVAILABLE', 'ASSIGNED', 'IN_USE', 'UNDER_MAINTENANCE', 'OUT_OF_SERVICE', 'RETIRED'];
const OWNERSHIP_TYPES = ['OWNED', 'LEASED', 'RENTED', 'CONTRACTED'];
const empty = { registrationNumber: '', trailerType: 'FLATBED', make: '', model: '', year: '', chassisNumber: '', ownerName: '', ownershipType: 'OWNED', axles: '', payloadCapacity: '' };
const compactRegistration = (v) => String(v || '').replace(/\s+/g, '').toUpperCase();
const asNumber = (v) => (v === '' || v == null ? undefined : Number(v));

export default function Trailers() {
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(empty);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [qr, setQr] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try { const { data } = await api.get('/fleet/trailers'); setRows(data.data || []); } catch { setRows([]); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => (!status || r.status === status) && (!q || [r.registrationNumber, r.chassisNumber, r.ownerName, r.make, r.model, r.trailerType].some((x) => String(x || '').toLowerCase().includes(q))));
  }, [rows, search, status]);

  const summary = useMemo(() => ({
    total: rows.length,
    available: rows.filter((r) => r.status === 'AVAILABLE').length,
    maintenance: rows.filter((r) => ['UNDER_MAINTENANCE', 'OUT_OF_SERVICE'].includes(r.status)).length,
    owners: new Set(rows.map((r) => r.ownerName).filter(Boolean)).size,
  }), [rows]);

  const openCreate = () => { setEditingId(null); setForm(empty); setDialog(true); };
  const openEdit = (row) => {
    setEditingId(row.id);
    setForm({
      registrationNumber: row.registrationNumber || '', trailerType: row.trailerType || '', make: row.make || '', model: row.model || '',
      year: row.year || '', chassisNumber: row.chassisNumber || '', ownerName: row.ownerName || '', ownershipType: row.ownershipType || 'OWNED',
      axles: row.axles || '', payloadCapacity: row.payloadCapacity || '',
    });
    setDialog(true);
  };

  const save = async () => {
    setSaving(true);
    const payload = { ...form, registrationNumber: compactRegistration(form.registrationNumber), year: asNumber(form.year), axles: asNumber(form.axles), payloadCapacity: asNumber(form.payloadCapacity) };
    try {
      if (editingId) await api.patch(`/fleet/trailers/${editingId}`, payload, { _silent: true });
      else await api.post('/fleet/trailers', payload, { _silent: true });
      toast.success(`${payload.registrationNumber} ${editingId ? 'updated' : 'added'}`);
      setDialog(false); setEditingId(null); setForm(empty); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save trailer'); } finally { setSaving(false); }
  };

  const showQr = async (row) => {
    try {
      const { data } = await api.get(`/fleet/qr/trailer/${row.id}`);
      setQr({ ...data.data, registrationNumber: row.registrationNumber });
    } catch { toast.error('Could not load trailer QR'); }
  };

  const columns = [
    {
      field: 'registrationNumber', headerName: 'Trailer', minWidth: 205, flex: 1,
      renderCell: ({ row }) => <Stack direction="row" spacing={1.2} alignItems="center" sx={{ minWidth: 0 }}>
        <Box sx={{ width: 42, height: 42, borderRadius: 2.6, color: 'secondary.main', display: 'grid', placeItems: 'center', flexShrink: 0, bgcolor: (t) => alpha(t.palette.secondary.main, 0.14) }}><RvHookupIcon fontSize="small" /></Box>
        <Box sx={{ minWidth: 0 }}><Typography fontWeight={850} color="primary.main" noWrap lineHeight={1.3}>{row.registrationNumber}</Typography><Typography variant="caption" color="text.secondary" noWrap lineHeight={1.3} display="block">{[pretty(row.trailerType), row.make, row.model].filter(Boolean).join(' · ') || 'Trailer details pending'}</Typography></Box>
      </Stack>,
    },
    { field: 'chassisNumber', headerName: 'Chassis number', minWidth: 190, flex: 1, valueGetter: (v) => v || '—' },
    {
      field: 'ownerName', headerName: 'Owner', minWidth: 190, flex: 1,
      renderCell: ({ row }) => <Box><Typography variant="body2" fontWeight={700} lineHeight={1.3} noWrap>{row.ownerName || 'Not recorded'}</Typography><Typography variant="caption" color="text.secondary" lineHeight={1.3} display="block">{pretty(row.ownershipType)}</Typography></Box>,
    },
    { field: 'axles', headerName: 'Axles', width: 90, valueGetter: (v) => v ?? '—' },
    { field: 'payloadCapacity', headerName: 'Payload', width: 130, valueFormatter: (v) => (v == null ? '—' : `${Number(v).toLocaleString()} kg`) },
    { field: 'status', headerName: 'Status', width: 165, renderCell: (p) => <Chip size="small" color={vehicleStatusColor(p.value)} label={pretty(p.value)} sx={{ borderRadius: 1.5, fontWeight: 700 }} /> },
    { field: 'actions', headerName: '', width: 105, sortable: false, filterable: false, renderCell: ({ row }) => <Stack direction="row" onClick={(e) => e.stopPropagation()}>
      {can('fleet.trailer.update') && <Tooltip title="Edit trailer"><IconButton size="small" onClick={() => openEdit(row)}><EditIcon fontSize="small" /></IconButton></Tooltip>}
      <Tooltip title="Permanent QR"><IconButton size="small" onClick={() => showQr(row)}><QrCode2Icon fontSize="small" /></IconButton></Tooltip>
    </Stack> },
  ];

  const quiet = summary.maintenance === 0;
  return <Box sx={pageSx}>
    <Deck label="Trailers">
    <Hero
      compact
      kicker="Fleet"
      title="Trailers"
      lede={quiet ? 'No trailers are in maintenance or out of service.' : 'Registration number is the main identifier. Open a row for ownership, chassis and status.'}
      status={<StatusPill label={quiet ? 'All clear' : 'Needs a look'} tone={quiet ? 'success' : 'warning'} pulse={!quiet} />}
      refreshing={loading}
      onRefresh={load}
      refreshLabel="Refresh trailers"
      actions={<Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap">
        {can('fleet.data.import') && <FleetBulkImport buttonLabel="Bulk add trailers" title="Bulk add trailers" description="Import trailers using registration number as the primary key." templateUrl="/fleet/import/trailers/template" previewUrl="/fleet/import/trailers/preview" importUrl="/fleet/import/trailers" helpLines={['Re-importing the same registration updates it.', 'Review any changes to existing trailer details before confirming the import.']} onDone={load} />}
        {can('fleet.trailer.create') && <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={openCreate} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32 }}>Add trailer</Button>}
      </Stack>}
    />

    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 1.5 }}>
      <Stat icon={RvHookupIcon} label="Registered trailers" value={summary.total} tone="info" selected={!status} onClick={() => setStatus('')} />
      <Stat icon={CheckCircleIcon} label="Available" value={summary.available} tone="info" selected={status === 'AVAILABLE'} onClick={() => setStatus('AVAILABLE')} />
      <Stat icon={BuildIcon} label="Maintenance" value={summary.maintenance} tone={summary.maintenance ? 'warning' : 'info'} selected={status === 'UNDER_MAINTENANCE'} onClick={() => setStatus('UNDER_MAINTENANCE')} />
      <Stat icon={BusinessIcon} label="Recorded owners" value={summary.owners} tone="info" />
    </Box>

    <Glass sx={{ mb: 1.5, px: { xs: 1.5, sm: 2 }, py: 1.6 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }}>
        <TextField fullWidth size="small" placeholder="Registration, chassis, owner, make or type…" value={search} onChange={(e) => setSearch(e.target.value)} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} sx={{ '& .MuiOutlinedInput-root': { borderRadius: 999 } }} />
        <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 210, '& .MuiOutlinedInput-root': { borderRadius: 999 } }}><MenuItem value="">All statuses</MenuItem>{STATUSES.map((s) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}</TextField>
        <Chip size="small" variant="outlined" label={`${filtered.length} visible`} sx={{ borderRadius: 999, fontWeight: 700 }} />
      </Stack>
    </Glass>

    <Glass sx={{ overflow: 'hidden' }}>
      <Box sx={{ px: 2, py: 1.75 }}><Stack direction="row" justifyContent="space-between" alignItems="center"><Box><Typography fontWeight={700}>Trailer asset list</Typography><Typography variant="caption" color="text.secondary">Ownership, chassis and operational state in one register.</Typography></Box><Chip size="small" label={`${filtered.length} trailers`} sx={{ borderRadius: 999, fontWeight: 700 }} /></Stack></Box>
      <Divider />
      <Box sx={{ height: 610 }}><DataGrid rows={filtered} columns={columns} loading={loading} getRowId={(r) => r.id} disableRowSelectionOnClick rowHeight={70} columnHeaderHeight={52} pageSizeOptions={[25, 50, 100]} initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
        sx={{
          border: 0,
          '& .MuiDataGrid-columnHeaders': { bgcolor: (t) => alpha(t.palette.text.primary, 0.03) },
          '& .MuiDataGrid-columnHeaderTitle': { fontWeight: 800 },
          '& .MuiDataGrid-row:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04) },
          // Multi-line cells were clipping because DataGrid sets cell line-height
          // to the full row height. Flex-center the content and reset line-height.
          '& .MuiDataGrid-cell': {
            borderColor: (t) => alpha(t.palette.divider, 0.5),
            display: 'flex',
            alignItems: 'center',
            lineHeight: 'normal !important',
            py: 0.75,
          },
        }} /></Box>
    </Glass>
    </Deck>

    <Dialog open={dialog} onClose={() => setDialog(false)} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: 4 } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>{editingId ? `Edit ${form.registrationNumber}` : 'Add Trailer'}</DialogTitle>
      <DialogContent dividers><Grid container spacing={2} sx={{ mt: 0 }}>
        <Grid item xs={12} sm={4}><TextField required fullWidth size="small" label="Registration number" value={form.registrationNumber} onChange={(e) => setForm((f) => ({ ...f, registrationNumber: compactRegistration(e.target.value) }))} /></Grid>
        <Grid item xs={12} sm={8}><TextField fullWidth size="small" label="Chassis number" value={form.chassisNumber} onChange={(e) => setForm((f) => ({ ...f, chassisNumber: e.target.value }))} /></Grid>
        <Grid item xs={12} sm={8}><TextField fullWidth size="small" label="Registered owner" value={form.ownerName} onChange={(e) => setForm((f) => ({ ...f, ownerName: e.target.value }))} /></Grid>
        <Grid item xs={12} sm={4}><TextField select fullWidth size="small" label="Ownership type" value={form.ownershipType} onChange={(e) => setForm((f) => ({ ...f, ownershipType: e.target.value }))}>{OWNERSHIP_TYPES.map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField></Grid>
        <Grid item xs={12} sm={4}><TextField fullWidth size="small" label="Trailer type" value={form.trailerType} onChange={(e) => setForm((f) => ({ ...f, trailerType: e.target.value }))} /></Grid>
        <Grid item xs={12} sm={4}><TextField fullWidth size="small" label="Make" value={form.make} onChange={(e) => setForm((f) => ({ ...f, make: e.target.value }))} /></Grid>
        <Grid item xs={12} sm={4}><TextField fullWidth size="small" label="Model" value={form.model} onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))} /></Grid>
        <Grid item xs={4}><TextField fullWidth size="small" type="number" label="Year" value={form.year} onChange={(e) => setForm((f) => ({ ...f, year: e.target.value }))} /></Grid>
        <Grid item xs={4}><TextField fullWidth size="small" type="number" label="Axles" value={form.axles} onChange={(e) => setForm((f) => ({ ...f, axles: e.target.value }))} /></Grid>
        <Grid item xs={4}><TextField fullWidth size="small" type="number" label="Payload (kg)" value={form.payloadCapacity} onChange={(e) => setForm((f) => ({ ...f, payloadCapacity: e.target.value }))} /></Grid>
      </Grid></DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={() => setDialog(false)} sx={{ borderRadius: 2, textTransform: 'none' }}>Cancel</Button><Button variant="contained" disableElevation disabled={saving || !form.registrationNumber} onClick={save} sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none' }}>{saving ? 'Saving…' : editingId ? 'Save changes' : 'Add trailer'}</Button></DialogActions>
    </Dialog>

    <FleetQrLabelDialog open={!!qr} onClose={() => setQr(null)} qr={qr} />
  </Box>;
}
