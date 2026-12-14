import { useCallback, useEffect, useMemo, useState } from 'react';
import { ColumnPicker } from '../../components/compliance/TruckComplianceBoard.jsx';
import { useTableColumns } from '../../utils/tableColumns.js';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Box, Button, ButtonBase, DialogContent, Grid, TextField, Stack, Typography, InputAdornment, IconButton, Tooltip, MenuItem,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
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
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import ClearIcon from '@mui/icons-material/Clear';
import LinkIcon from '@mui/icons-material/LinkRounded';
import ReportGmailerrorredIcon from '@mui/icons-material/ReportGmailerrorredOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import FleetBulkImport from '../../components/fleet/FleetBulkImport.jsx';
import FleetQrLabelDialog from '../../components/fleet/FleetQrLabelDialog.jsx';
import AssetCardPanel from '../../components/fleet/AssetCardPanel.jsx';
import CreditCardIcon from '@mui/icons-material/CreditCardOutlined';
import { pretty } from './_shared.js';
import { pageSx } from './_ui.jsx';
import { Deck, Glass, StatusPill } from '../../components/dashboard/commandUi.jsx';
import { FigureTile, PageTitle, SoftPill } from '../../components/dashboard/FigureTile.jsx';
import { TRAILER_PICTURE } from '../../components/dashboard/TruckPicture.jsx';

const STATUSES = ['AVAILABLE', 'ASSIGNED', 'IN_USE', 'UNDER_MAINTENANCE', 'OUT_OF_SERVICE', 'RETIRED'];
const OWNERSHIP_TYPES = ['OWNED', 'LEASED', 'RENTED', 'CONTRACTED'];
const empty = { registrationNumber: '', trailerType: 'FLATBED', make: '', model: '', year: '', chassisNumber: '', ownerName: '', ownershipType: 'OWNED', axles: '', payloadCapacity: '' };
const compactRegistration = (v) => String(v || '').replace(/\s+/g, '').toUpperCase();
const asNumber = (v) => (v === '' || v == null ? undefined : Number(v));
const STATUS_COLOUR = { AVAILABLE: '#16a34a', ASSIGNED: '#0891b2', IN_USE: '#4f46e5', UNDER_MAINTENANCE: '#f59e0b', OUT_OF_SERVICE: '#dc2626', RETIRED: '#64748b' };
/** The figure tiles' filters: which trailers each one shows. */
export const TRAILER_FILTERS = {
  ALL: () => true,
  AVAILABLE: (r) => r.status === 'AVAILABLE',
  WORKING: (r) => ['ASSIGNED', 'IN_USE'].includes(r.status),
  MAINTENANCE: (r) => ['UNDER_MAINTENANCE', 'OUT_OF_SERVICE'].includes(r.status),
  NO_CHASSIS: (r) => !String(r.chassisNumber || '').trim(),
};

export default function Trailers() {
  const navigate = useNavigate();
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
  const [show, setShow] = useState('ALL');
  const pick = (key) => () => setShow((v) => (v === key ? 'ALL' : key));
  const [qr, setQr] = useState(null);
  const [cardFor, setCardFor] = useState(null); // the trailer whose registration card is open
  const [onlyMine, setOnlyMine] = useState(false); // a TC: only trailers on their trucks

  const load = useCallback(async () => {
    setLoading(true);
    try { const { data } = await api.get('/fleet/trailers'); setRows(data.data || []); setOnlyMine(Boolean(data.meta?.onlyMine)); } catch { setRows([]); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => TRAILER_FILTERS[show](r) && (!status || r.status === status) && (!q || [r.registrationNumber, r.chassisNumber, r.ownerName, r.make, r.model, r.trailerType].some((x) => String(x || '').toLowerCase().includes(q))));
  }, [rows, search, status, show]);

  const summary = useMemo(() => ({
    total: rows.length,
    available: rows.filter((r) => r.status === 'AVAILABLE').length,
    maintenance: rows.filter(TRAILER_FILTERS.MAINTENANCE).length,
    working: rows.filter(TRAILER_FILTERS.WORKING).length,
    noChassis: rows.filter(TRAILER_FILTERS.NO_CHASSIS).length,
    owners: new Set(rows.map((r) => r.ownerName).filter(Boolean)).size,
  }), [rows]);

  const openCreate = () => { setEditingId(null); setForm(empty); setDialog(true); };
  // The Fleet Register's "Add trailer" lands here with ?new=1.
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get('new') !== '1') return;
    if (can('fleet.trailer.create')) openCreate();
    const next = new URLSearchParams(searchParams); next.delete('new'); setSearchParams(next, { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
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

  const { hidden, setHidden, status: columnsStatus } = useTableColumns('fleet.trailers');
  const pickable = [
    { key: 'registrationNumber', label: 'Trailer', group: 'Details', locked: true },
    { key: 'chassisNumber', label: 'Chassis number', group: 'Details' },
    { key: 'ownerName', label: 'Owner', group: 'Details' },
    { key: 'axles', label: 'Axles', group: 'Details' },
    { key: 'payloadCapacity', label: 'Payload', group: 'Details' },
    { key: 'status', label: 'Status', group: 'Status' },
  ];
  const columnVisibilityModel = Object.fromEntries(pickable.map((c) => [c.key, c.locked || !hidden.has(c.key)]));

  const columns = [
    {
      field: 'registrationNumber', headerName: 'Trailer', minWidth: 205, flex: 1,
      renderCell: ({ row }) => <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
        <Box component="img" src={TRAILER_PICTURE} alt="" aria-hidden sx={{ width: 58, height: 26, objectFit: 'contain', flexShrink: 0 }} />
        <Box sx={{ minWidth: 0 }}><Typography sx={{ fontSize: 14, fontWeight: 850, lineHeight: 1.3 }} noWrap>{row.registrationNumber}</Typography><Typography sx={{ fontSize: 11.5, color: 'text.secondary', lineHeight: 1.3 }} noWrap>{[pretty(row.trailerType), row.make, row.model].filter(Boolean).join(' · ') || 'Details pending'}</Typography></Box>
      </Stack>,
    },
    {
      field: 'chassisNumber', headerName: 'Chassis number', minWidth: 190, flex: 1,
      renderCell: ({ value }) => (value ? <Typography sx={{ fontSize: 13, fontFamily: 'ui-monospace, monospace', letterSpacing: '0.02em' }} noWrap>{value}</Typography> : <Typography sx={{ fontSize: 12.5, color: '#b45309', fontWeight: 700 }}>Not recorded</Typography>),
    },
    {
      field: 'ownerName', headerName: 'Owner', minWidth: 190, flex: 1,
      renderCell: ({ row }) => <Box sx={{ minWidth: 0 }}><Typography sx={{ fontSize: 13.5, fontWeight: 750, lineHeight: 1.3 }} noWrap>{row.ownerName || 'Not recorded'}</Typography><Typography sx={{ fontSize: 11.5, color: 'text.secondary', lineHeight: 1.3 }}>{pretty(row.ownershipType)}</Typography></Box>,
    },
    { field: 'axles', headerName: 'Axles', width: 90, valueGetter: (v) => v ?? '—' },
    { field: 'payloadCapacity', headerName: 'Payload', width: 130, valueFormatter: (v) => (v == null ? '—' : `${Number(v).toLocaleString()} kg`) },
    { field: 'status', headerName: 'Status', width: 170, renderCell: (p) => <SoftPill label={pretty(p.value)} color={STATUS_COLOUR[p.value] || '#64748b'} /> },
    { field: 'actions', headerName: '', width: 105, sortable: false, filterable: false, renderCell: ({ row }) => <Stack direction="row" onClick={(e) => e.stopPropagation()}>
      {can('fleet.trailer.update') && <Tooltip title="Edit trailer"><IconButton size="small" aria-label={`Edit ${row.registrationNumber}`} onClick={() => openEdit(row)} sx={{ color: 'primary.main' }}><EditIcon fontSize="small" /></IconButton></Tooltip>}
      <Tooltip title="Registration card: view, download or upload"><IconButton size="small" aria-label={`Card of ${row.registrationNumber}`} onClick={() => setCardFor(row)} sx={{ color: '#0891b2' }}><CreditCardIcon fontSize="small" /></IconButton></Tooltip>
      <Tooltip title="Permanent QR"><IconButton size="small" aria-label={`QR for ${row.registrationNumber}`} onClick={() => showQr(row)}><QrCode2Icon fontSize="small" /></IconButton></Tooltip>
    </Stack> },
  ];

  const quiet = summary.maintenance === 0;
  return <Box sx={pageSx}>
    <Deck label="Trailers">
    <PageTitle icon={RvHookupIcon} title={onlyMine ? 'My trailers' : 'Trailers'} lede={onlyMine ? 'The trailers hooked to your trucks and the trucks you are covering.' : quiet ? 'No trailers are in maintenance or out of service.' : 'Every trailer by registration, with its chassis, owner and state.'}>
      {!loading && <StatusPill label={quiet ? 'All clear' : `${summary.maintenance} in maintenance`} tone={quiet ? 'success' : 'warning'} pulse={!quiet} />}
      <Tooltip title="Refresh"><span><IconButton aria-label="Refresh trailers" onClick={load} disabled={loading} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '12px', width: 38, height: 38 }}><RefreshIcon sx={{ fontSize: 18 }} /></IconButton></span></Tooltip>
      {(can('fleet.data.import') || can('fleet.asset.import')) && <FleetBulkImport buttonLabel="Bulk add trailers" buttonSx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 750, height: 38 }} title="Bulk add trailers" description="Import trailers using registration number as the primary key." templateUrl="/fleet/import/trailers/template" previewUrl="/fleet/import/trailers/preview" importUrl="/fleet/import/trailers" helpLines={['Re-importing the same registration updates it.', 'Review any changes to existing trailer details before confirming the import.']} onDone={load} />}
      {can('fleet.trailer.create') && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={openCreate} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 38 }}>Add trailer</Button>}
    </PageTitle>

    {/* ── Figures: each narrows the list ── */}
    <Box sx={{ display: 'grid', gap: 1.25, mb: 1.75, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0, 1fr))', lg: 'repeat(6, minmax(0, 1fr))' } }}>
      <FigureTile icon={RvHookupIcon} color="#4f46e5" value={loading ? null : summary.total} label={onlyMine ? 'My trailers' : 'Registered trailers'} hint={onlyMine ? 'Hooked to your trucks' : 'Every trailer on the fleet'} active={show === 'ALL' && !status} onClick={() => { setShow('ALL'); setStatus(''); }} />
      <FigureTile icon={CheckCircleIcon} color="#16a34a" value={loading ? null : summary.available} label="Available" hint="Free to hook" active={show === 'AVAILABLE'} onClick={pick('AVAILABLE')} />
      <FigureTile icon={LinkIcon} color="#0891b2" value={loading ? null : summary.working} label="Hooked or in use" hint="Assigned to a truck or on a trip" active={show === 'WORKING'} onClick={pick('WORKING')} />
      <FigureTile icon={BuildIcon} color="#f59e0b" value={loading ? null : summary.maintenance} label="Maintenance" hint="Under maintenance or out of service" active={show === 'MAINTENANCE'} onClick={pick('MAINTENANCE')} />
      <FigureTile icon={ReportGmailerrorredIcon} color="#dc2626" value={loading ? null : summary.noChassis} label="No chassis number" hint="Records to complete" active={show === 'NO_CHASSIS'} onClick={pick('NO_CHASSIS')} />
      <FigureTile icon={BusinessIcon} color="#7c3aed" value={loading ? null : summary.owners} label="Owners" hint="Distinct registered owners" />
    </Box>

    <Glass sx={{ overflow: 'hidden' }}>
      {/* ── Toolbar: search and status ── */}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }} sx={{ px: 1.75, pt: 1.75, pb: 1.25 }}>
        <TextField
          size="small" placeholder="Search registration, chassis, owner, make or type…" value={search} onChange={(e) => setSearch(e.target.value)}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>,
            endAdornment: search ? <InputAdornment position="end"><IconButton size="small" aria-label="Clear search" onClick={() => setSearch('')}><ClearIcon fontSize="small" /></IconButton></InputAdornment> : null,
            sx: { borderRadius: '12px' } }}
          sx={{ flex: '1 1 320px', minWidth: 220 }}
        />
        <Stack direction="row" spacing={0.5} sx={{ overflowX: 'auto', flexShrink: 0 }} role="group" aria-label="Status">
          {['', ...STATUSES].map((key) => {
            const active = status === key;
            return (
              <ButtonBase key={key || 'all'} onClick={() => setStatus(key)} aria-pressed={active}
                sx={{ flexShrink: 0, px: 1.2, py: 0.7, borderRadius: '10px', fontSize: 12.5, fontWeight: 750, border: '1px solid', borderColor: active ? 'primary.main' : 'divider', color: active ? '#fff' : 'text.primary', bgcolor: active ? 'primary.main' : 'background.paper' }}>
                {key ? pretty(key) : 'All'}
              </ButtonBase>
            );
          })}
        </Stack>
      </Stack>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ px: 1.75, pb: 1 }}>
        <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Showing {filtered.length} of {rows.length} trailers</Typography>
        {(search || status || show !== 'ALL') && <Button size="small" onClick={() => { setSearch(''); setStatus(''); setShow('ALL'); }} sx={{ textTransform: 'none', fontWeight: 750 }}>Show all</Button>}
        <Box sx={{ flex: 1 }} />
        <ColumnPicker columns={pickable} hidden={hidden} onChange={setHidden} status={columnsStatus} />
      </Stack>
      <Box sx={{ height: 640 }}><DataGrid rows={filtered} columns={columns} columnVisibilityModel={columnVisibilityModel}
        onColumnVisibilityModelChange={(m) => setHidden(pickable.filter((c) => !c.locked && m[c.key] === false).map((c) => c.key))} loading={loading} getRowId={(r) => r.id} disableRowSelectionOnClick
        onCellClick={(p, e) => { if (p.field === 'actions' || p.field === '__actions' || e.target.closest?.('button, a, input')) return; navigate(`/fleet/trailers/${p.row.id}`); }} rowHeight={62} columnHeaderHeight={46} pageSizeOptions={[25, 50, 100]} initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
        sx={{
          border: 0, borderTop: '1px solid', borderColor: 'divider', borderRadius: 0,
          '& .MuiDataGrid-columnHeaders, & .MuiDataGrid-columnHeader, & .MuiDataGrid-filler': { bgcolor: (t) => (t.palette.mode === 'light' ? '#f8f9fc' : t.palette.background.paper) },
          '& .MuiDataGrid-columnHeaderTitle': { fontSize: 12.5, fontWeight: 800, color: 'text.secondary', textTransform: 'none', letterSpacing: 0 },
          '& .MuiDataGrid-row:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04) },
          '& .MuiDataGrid-row': { cursor: 'pointer' },
          // The grid sets each cell's line height to the row height; reset it so two-line cells and pills keep their size.
          '& .MuiDataGrid-cell': { fontSize: 13.5, borderColor: (t) => alpha(t.palette.divider, 0.5), display: 'flex', alignItems: 'center', lineHeight: 'normal !important' },
        }} /></Box>
    </Glass>
    </Deck>

    <Dialog open={dialog} onClose={() => setDialog(false)} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: '20px' } }}>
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
      <DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={() => setDialog(false)} sx={{ borderRadius: '10px', textTransform: 'none' }}>Cancel</Button><Button variant="contained" disableElevation disabled={saving || !form.registrationNumber} onClick={save} sx={{ borderRadius: '10px', fontWeight: 700, textTransform: 'none' }}>{saving ? 'Saving…' : editingId ? 'Save changes' : 'Add trailer'}</Button></DialogActions>
    </Dialog>

    <FleetQrLabelDialog open={!!qr} onClose={() => setQr(null)} qr={qr} />
    <Dialog open={!!cardFor} onClose={() => setCardFor(null)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '20px' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>Trailer {cardFor?.registrationNumber}</DialogTitle>
      <DialogContent dividers>{cardFor && <AssetCardPanel ownerType="TRAILER" assetId={cardFor.id} registration={cardFor.registrationNumber} flat />}</DialogContent>
      <DialogActions><Button onClick={() => setCardFor(null)} sx={{ textTransform: 'none', fontWeight: 800 }}>Close</Button></DialogActions>
    </Dialog>
  </Box>;
}
