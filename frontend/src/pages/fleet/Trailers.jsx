import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Card, CardContent, Button, Dialog, DialogTitle, DialogContent, DialogActions, Grid, TextField,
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
import { pageSx, PageHero } from './_ui.jsx';

const STATUSES = ['AVAILABLE', 'ASSIGNED', 'IN_USE', 'UNDER_MAINTENANCE', 'OUT_OF_SERVICE', 'RETIRED'];
const OWNERSHIP_TYPES = ['OWNED', 'LEASED', 'RENTED', 'CONTRACTED'];
const empty = { registrationNumber: '', trailerType: 'FLATBED', make: '', model: '', year: '', chassisNumber: '', ownerName: '', ownershipType: 'OWNED', axles: '', payloadCapacity: '' };
const compactRegistration = (v) => String(v || '').replace(/\s+/g, '').toUpperCase();
const asNumber = (v) => (v === '' || v == null ? undefined : Number(v));

const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};

function StatTile({ label, value, icon: Icon, color = 'primary', onClick }) {
  return (
    <Card onClick={onClick} sx={{
      ...softCard, height: '100%', cursor: onClick ? 'pointer' : 'default', position: 'relative', overflow: 'hidden',
      animation: 'iomsFadeUp .5s ease both', transition: '.22s ease',
      ...(onClick && { '&:hover': { transform: 'translateY(-4px)', boxShadow: (t) => `0 22px 40px -22px ${alpha(t.palette[color].main, 0.6)}`, borderColor: (t) => alpha(t.palette[color].main, 0.4) } }),
    }}>
      <Box sx={{ position: 'absolute', top: -28, right: -28, width: 80, height: 80, borderRadius: '50%', bgcolor: (t) => alpha(t.palette[color].main, 0.1) }} />
      <CardContent sx={{ position: 'relative', p: 2.25 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="caption" color="text.secondary" fontWeight={800}>{label}</Typography>
            <Typography variant="h4" fontWeight={950} letterSpacing="-0.03em" sx={{ mt: 0.5, lineHeight: 1 }}>{value ?? 0}</Typography>
          </Box>
          <Box sx={{ width: 44, height: 44, borderRadius: 2.75, display: 'grid', placeItems: 'center', color: `${color}.main`, bgcolor: (t) => alpha(t.palette[color].main, 0.14), flexShrink: 0 }}><Icon fontSize="small" /></Box>
        </Stack>
      </CardContent>
    </Card>
  );
}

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

  return <Box sx={pageSx}>
    <PageHero title="Trailer Registry" subtitle="Registration number is the main identifier. Track ownership, chassis details, specifications and live operational status."
      action={<Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        {can('fleet.data.import') && <FleetBulkImport buttonLabel="Bulk add trailers" title="Bulk add trailers" description="Import trailers using registration number as the primary key." templateUrl="/fleet/import/trailers/template" sampleUrl="/fleet/import/sample.xlsx" importUrl="/fleet/import/trailers" helpLines={['Re-importing the same registration updates it.', 'Include owner and chassis number for complete records.']} onDone={load} />}
        {can('fleet.trailer.create') && <Button variant="contained" startIcon={<AddIcon />} onClick={openCreate}>Add Trailer</Button>}
      </Stack>} />

    <Grid container spacing={2} sx={{ mb: 2.5 }}>
      <Grid item xs={6} md={3}><StatTile label="Registered trailers" value={summary.total} icon={RvHookupIcon} onClick={() => setStatus('')} /></Grid>
      <Grid item xs={6} md={3}><StatTile label="Available" value={summary.available} icon={CheckCircleIcon} color="success" onClick={() => setStatus('AVAILABLE')} /></Grid>
      <Grid item xs={6} md={3}><StatTile label="Maintenance" value={summary.maintenance} icon={BuildIcon} color={summary.maintenance ? 'warning' : 'success'} onClick={() => setStatus('UNDER_MAINTENANCE')} /></Grid>
      <Grid item xs={6} md={3}><StatTile label="Recorded owners" value={summary.owners} icon={BusinessIcon} color="info" /></Grid>
    </Grid>

    <Card sx={{ ...softCard, mb: 2, overflow: 'hidden' }}><CardContent sx={{ py: 1.75 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.4} alignItems={{ md: 'center' }}>
        <Box sx={{ minWidth: { md: 190 } }}><Typography fontWeight={900}>Find a trailer</Typography><Typography variant="caption" color="text.secondary">Search the live registry</Typography></Box>
        <TextField fullWidth size="small" placeholder="Registration, chassis, owner, make or type…" value={search} onChange={(e) => setSearch(e.target.value)} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: 2.5 } }} />
        <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 210 }} InputProps={{ sx: { borderRadius: 2.5 } }}><MenuItem value="">All statuses</MenuItem>{STATUSES.map((s) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}</TextField>
        <Chip size="small" variant="outlined" label={`${filtered.length} visible`} sx={{ borderRadius: 1.5, fontWeight: 700 }} />
      </Stack>
    </CardContent></Card>

    <Card sx={{ ...softCard, overflow: 'hidden' }}>
      <CardContent sx={{ py: 1.75 }}><Stack direction="row" justifyContent="space-between" alignItems="center"><Box><Typography fontWeight={950}>Trailer asset list</Typography><Typography variant="caption" color="text.secondary">Ownership, chassis and operational state in one register.</Typography></Box><Chip size="small" label={`${filtered.length} trailers`} sx={{ borderRadius: 2, fontWeight: 700, bgcolor: (t) => alpha(t.palette.secondary.main, 0.15), color: 'secondary.main' }} /></Stack></CardContent>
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
    </Card>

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