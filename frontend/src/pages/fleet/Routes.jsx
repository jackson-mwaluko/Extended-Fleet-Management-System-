import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Box, Button, DialogTitle, DialogContent, DialogActions, Grid, TextField,
  IconButton, Stack, Typography, MenuItem, Chip, Tooltip, InputAdornment, Divider,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { DataGrid } from '@mui/x-data-grid';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/EditOutlined';
import TimerIcon from '@mui/icons-material/TimerOutlined';
import TimelineIcon from '@mui/icons-material/TimelineOutlined';
import SearchIcon from '@mui/icons-material/Search';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import PublicIcon from '@mui/icons-material/PublicOutlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { ResponsiveDialog } from '../../components/common/ui.jsx';
import PlaceField, { forgetPlaces } from '../../components/fleet/PlaceField.jsx';
import { pageSx } from './_ui.jsx';
import { Deck, Glass, MiniStat, SlimHeader, StatusPill } from '../../components/dashboard/commandUi.jsx';
import RouteStageDialog from '../../components/fleet/RouteStageDialog.jsx';
import { useAuth } from '../../context/AuthContext.jsx';

const blankPoint = () => ({ locationName: '', stationName: '', expectedLitres: '', distanceFromOriginKm: '', region: '', country: '' });
const blank = { name: '', origin: '', destination: '', distanceKm: '', expectedHours: '', overstayDays: '', warningDays: '', isCrossBorder: false, complianceOperation: 'LOCAL', refuelPoints: [blankPoint()], restStops: [], borders: [] };
const blankBorder = () => ({ borderIn: '', borderOut: '' });
const crosses = (op) => ['CROSS_BORDER', 'TRANSIT'].includes(op);
const OPS = [
  ['LOCAL', 'Local / domestic'],
  ['CROSS_BORDER', 'Cross-border'],
  ['TRANSIT', 'Transit goods (C28 applies)'],
  ['CUSTOMS_CONTROL', 'Customs control — non-transit (C40 applies)'],
];
const OPS_SHORT = { LOCAL: 'Local', CROSS_BORDER: 'Cross-border', TRANSIT: 'Transit', CUSTOMS_CONTROL: 'Customs' };
const opsChipColor = (v) => ({ LOCAL: 'default', CROSS_BORDER: 'info', TRANSIT: 'warning', CUSTOMS_CONTROL: 'secondary' }[v] || 'default');

const gridSx = {
  border: 0,
  '& .MuiDataGrid-columnHeaders': { bgcolor: (t) => alpha(t.palette.text.primary, 0.03) },
  '& .MuiDataGrid-columnHeaderTitle': { fontWeight: 800 },
  '& .MuiDataGrid-row': { cursor: 'pointer' },
  '& .MuiDataGrid-row:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04) },
  '& .MuiDataGrid-cell': {
    display: 'flex', alignItems: 'center', lineHeight: 'normal !important', py: 1.15,
    whiteSpace: 'normal', overflow: 'visible',
    borderColor: (t) => alpha(t.palette.divider, 0.5),
  },
};

export default function Routes() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(false);
  const [form, setForm] = useState(blank);
  const [saving, setSaving] = useState(false);
  const [overstay, setOverstay] = useState(null);
  // Per-leg time frames — the finer-grained sibling of the overstay rule.
  const [stageRoute, setStageRoute] = useState(null);
  const [search, setSearch] = useState('');
  const [focus, setFocus] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [legFilter, setLegFilter] = useState('');
  const canOverstay = can('fleet.route.overstay.manage') || can('fleet.route.manage');
  const canManage = can('fleet.route.manage');
  const { user } = useAuth();
  // Routes are shared: a coordinator adds routes, and changes only the ones they created.
  const isTc = user?.role === 'TRANSPORT_COORDINATOR';
  const canEditRoute = (route) => canManage && (!isTc || route?.createdById === user?.id);

  const saveOverstay = async () => {
    setSaving(true);
    try {
      await api.patch(`/fleet/routes/${overstay.id}/overstay`, {
        overstayDays: overstay.overstayDays === '' ? null : Number(overstay.overstayDays),
        warningDays: overstay.warningDays === '' ? null : Number(overstay.warningDays),
      }, { _silent: true });
      toast.success('Overstay rule saved'); setOverstay(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save overstay rule'); } finally { setSaving(false); }
  };

  const load = useCallback(async () => { setLoading(true); try { const { data } = await api.get('/fleet/routes'); setRows(data.data || []); } finally { setLoading(false); } }, []);
  useEffect(() => { load(); }, [load]);

  const open = (row = null) => {
    setForm(row ? { ...row, distanceKm: row.distanceKm || '', expectedHours: row.expectedHours || '', overstayDays: row.overstayDays ?? '', warningDays: row.warningDays ?? '', borders: Array.isArray(row.borders) && row.borders.length ? row.borders.map((b) => ({ borderIn: b.borderIn || '', borderOut: b.borderOut || '' })) : (crosses(row.complianceOperation) || row.isCrossBorder ? [blankBorder()] : []), refuelPoints: row.refuelPoints?.length ? row.refuelPoints.map((p) => ({ ...p, expectedLitres: p.expectedLitres || '', distanceFromOriginKm: p.distanceFromOriginKm || '' })) : [blankPoint()] } : { ...blank, refuelPoints: [blankPoint()] });
    setDialog(true);
  };
  const setPoint = (index, key, value) => setForm((current) => ({ ...current, refuelPoints: current.refuelPoints.map((p, i) => (i === index ? { ...p, [key]: value } : p)) }));
  useEffect(() => {
    if (!canManage || loading) return;
    const editId = searchParams.get('edit');
    if (editId) {
      const route = rows.find((r) => r.id === editId);
      if (!route || !canEditRoute(route)) return;
      open(route);
    } else if (searchParams.get('configure') === '1') {
      setForm({ ...blank, refuelPoints: [blankPoint()], restStops: [],
        companyId: searchParams.get('companyId') || undefined,
        name: searchParams.get('name') || '', origin: searchParams.get('origin') || '', destination: searchParams.get('destination') || '' });
      setDialog(true);
    } else return;
    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams, canManage, loading, rows]);
  const save = async () => {
    // A route with both ends needs no other name: "DAR ES SALAAM → NDOLA".
    const name = form.name || (form.origin && form.destination ? `${form.origin.trim().toUpperCase()} → ${form.destination.trim().toUpperCase()}` : '');
    if (!name) return toast.error('Route name is required');
    setSaving(true);
    try {
      const crossing = crosses(form.complianceOperation) || form.isCrossBorder;
      const payload = { ...form, name, restStops: form.restStops || [], borders: crossing ? (form.borders || []).filter((b) => b.borderIn.trim() || b.borderOut.trim()).map((b) => ({ borderIn: b.borderIn.trim(), borderOut: b.borderOut.trim() })) : [], distanceKm: form.distanceKm ? Number(form.distanceKm) : undefined, expectedHours: form.expectedHours ? Number(form.expectedHours) : undefined, overstayDays: form.overstayDays === '' ? null : Number(form.overstayDays), warningDays: form.warningDays === '' ? null : Number(form.warningDays), refuelPoints: form.refuelPoints.filter((p) => p.locationName).map((p, i) => ({ ...p, sequence: i + 1, expectedLitres: p.expectedLitres ? Number(p.expectedLitres) : undefined, distanceFromOriginKm: p.distanceFromOriginKm ? Number(p.distanceFromOriginKm) : undefined })) };
      if (form.id) await api.patch(`/fleet/routes/${form.id}`, payload, { _silent: true }); else await api.post('/fleet/routes', payload, { _silent: true });
      toast.success('Route saved'); setDialog(false); forgetPlaces(); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save route'); } finally { setSaving(false); }
  };

  const summary = useMemo(() => ({
    total: rows.length,
    crossBorder: rows.filter((r) => r.complianceOperation === 'CROSS_BORDER' || r.complianceOperation === 'TRANSIT' || r.isCrossBorder).length,
    withFuel: rows.filter((r) => (r.refuelPoints?.length || 0) > 0).length,
    overstay: rows.filter((r) => r.overstayDays != null).length,
  }), [rows]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (focus === 'cross' && !(r.complianceOperation === 'CROSS_BORDER' || r.complianceOperation === 'TRANSIT' || r.isCrossBorder)) return false;
      if (focus === 'fuel' && !(r.refuelPoints?.length > 0)) return false;
      if (focus === 'overstay' && r.overstayDays == null) return false;
      if (classFilter && (r.complianceOperation || 'LOCAL') !== classFilter) return false;
      if (legFilter === 'return' && !r.hasReturn) return false;
      if (legFilter === 'oneway' && r.hasReturn) return false;
      if (legFilter === 'cargo' && !r.shipmentCount) return false;
      if (!q) return true;
      const hay = [r.name, r.origin, r.destination, r.complianceOperation, OPS_SHORT[r.complianceOperation], ...(Array.isArray(r.borders) ? r.borders.flatMap((b) => [b.borderIn, b.borderOut]) : []), ...(r.refuelPoints || []).map((p) => `${p.locationName} ${p.stationName}`)].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [rows, search, focus, classFilter, legFilter]);

  const columns = [
    { field: 'name', headerName: 'Route', flex: 1, minWidth: 180, renderCell: ({ row }) => <Typography fontWeight={800}>{row.name}</Typography> },
    { field: 'journey', headerName: 'Journey', flex: 1.2, minWidth: 230, valueGetter: (_v, r) => `${r.origin || '—'} → ${r.destination || '—'}` },
    {
      field: 'legs',
      headerName: 'Legs',
      width: 150,
      sortable: false,
      renderCell: ({ row }) => (
        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
          {(row.directions || []).map((d) => <Chip key={d} size="small" variant="outlined" label={d === 'NB' ? 'North' : 'South'} sx={{ fontWeight: 700 }} />)}
          <Chip size="small" color={row.hasReturn ? 'success' : 'default'} variant="outlined" label={row.hasReturn ? '⇄ Return' : 'One-way'} sx={{ fontWeight: 700 }} />
        </Stack>
      ),
    },
    { field: 'shipmentCount', headerName: 'Shipments', width: 110, type: 'number', valueGetter: (v) => v || 0 },
    { field: 'distanceKm', headerName: 'Distance', width: 120, valueGetter: (v) => (v ? `${Number(v).toLocaleString()} km` : '—') },
    { field: 'complianceOperation', headerName: 'Class', width: 140, renderCell: (p) => <Chip size="small" color={opsChipColor(p.value)} variant={p.value && p.value !== 'LOCAL' ? 'filled' : 'outlined'} label={OPS_SHORT[p.value] || p.value || 'Local'} sx={{ fontWeight: 700 }} /> },
    { field: 'borders', headerName: 'Borders', minWidth: 190, flex: 1, sortable: false, renderCell: (p) => (Array.isArray(p.value) && p.value.length ? <Typography sx={{ fontSize: 13 }} noWrap title={p.value.map((b) => [b.borderIn, b.borderOut].filter(Boolean).join(' → ')).join(' · ')}>{p.value.map((b) => [b.borderIn, b.borderOut].filter(Boolean).join(' → ')).join(' · ')}</Typography> : <Typography sx={{ fontSize: 13, color: 'text.disabled' }}>—</Typography>) },
    { field: 'points', headerName: 'Refuel', width: 100, valueGetter: (_v, r) => r.refuelPoints?.length || 0 },
    { field: 'overstayDays', headerName: 'Overstay', width: 170, sortable: false, renderCell: (p) => (
      <Stack direction="row" spacing={0.5} alignItems="center" onClick={(e) => e.stopPropagation()}>
        <Chip size="small" color={p.row.overstayDays != null ? 'warning' : 'default'} variant={p.row.overstayDays != null ? 'filled' : 'outlined'}
          label={p.row.overstayDays != null ? `${p.row.overstayDays} day${p.row.overstayDays === 1 ? '' : 's'}` : 'Not set'} sx={{ fontWeight: 700 }} />
        {canOverstay && (!isTc || p.row.createdById === user?.id) && (
          <Tooltip title="Overstay rule">
            <IconButton size="small" onClick={() => setOverstay({ id: p.row.id, name: p.row.name, overstayDays: p.row.overstayDays ?? '', warningDays: p.row.warningDays ?? '' })}><TimerIcon fontSize="small" /></IconButton>
          </Tooltip>
        )}
        <Tooltip title="Stage time frames — per leg of the journey">
          <IconButton size="small" onClick={() => setStageRoute({ id: p.row.id, name: p.row.name, createdById: p.row.createdById })}><TimelineIcon fontSize="small" /></IconButton>
        </Tooltip>
      </Stack>
    ) },
    { field: '__actions', headerName: '', width: 64, sortable: false, renderCell: (p) => canEditRoute(p.row) ? <IconButton size="small" onClick={(e) => { e.stopPropagation(); open(p.row); }}><EditIcon fontSize="small" /></IconButton> : null },
  ];

  const quiet = !loading && summary.total === 0;

  return (
    <Box sx={pageSx}>
      <Deck label="Routes">
      <SlimHeader
        icon={RouteIcon}
        title="Routes"
        lede={quiet ? 'No routes are recorded yet.' : 'Every route, including those from cargo shipments and imports.'}
        status={<StatusPill label={quiet ? 'All clear' : 'In use'} tone={quiet ? 'success' : 'info'} />}
        refreshing={loading}
        onRefresh={load}
        refreshLabel="Refresh routes"
        actions={canManage ? <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => open()} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700, height: 32 }}>New route</Button> : undefined}
      />

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 1.25, mb: 1.25 }}>
        <MiniStat icon={RouteIcon} label="Routes" hint="All active routes" value={summary.total} selected={!focus} onClick={() => setFocus('')} />
        <MiniStat icon={PublicIcon} label="Cross-border" hint="Cross-border & transit" value={summary.crossBorder} selected={focus === 'cross'} onClick={() => setFocus((f) => (f === 'cross' ? '' : 'cross'))} />
        <MiniStat icon={LocalGasStationIcon} tone={summary.withFuel ? 'info' : 'warning'} label="With fuel points" hint="Refuelling planned" value={summary.withFuel} selected={focus === 'fuel'} onClick={() => setFocus((f) => (f === 'fuel' ? '' : 'fuel'))} />
        <MiniStat icon={TimerIcon} tone={summary.overstay ? 'info' : 'warning'} label="Overstay set" hint="Overstay rule in place" value={summary.overstay} selected={focus === 'overstay'} onClick={() => setFocus((f) => (f === 'overstay' ? '' : 'overstay'))} />
      </Box>

      <Glass sx={{ overflow: 'hidden', borderRadius: '14px' }}>
        <Box sx={{ py: 1.75, px: 2 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
            <TextField
              fullWidth size="small"
              placeholder="Search route, origin, destination or class…"
              value={search} onChange={(e) => setSearch(e.target.value)}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: 2.5 } }}
            />
            <TextField select size="small" value={classFilter} onChange={(e) => setClassFilter(e.target.value)} SelectProps={{ displayEmpty: true }} sx={{ minWidth: 150 }}>
              <MenuItem value="">All classes</MenuItem>
              {Object.entries(OPS_SHORT).map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
            </TextField>
            <TextField select size="small" value={legFilter} onChange={(e) => setLegFilter(e.target.value)} SelectProps={{ displayEmpty: true }} sx={{ minWidth: 160 }}>
              <MenuItem value="">All routes</MenuItem>
              <MenuItem value="return">Has return leg</MenuItem>
              <MenuItem value="oneway">One-way</MenuItem>
              <MenuItem value="cargo">Used by cargo</MenuItem>
            </TextField>
            <Chip size="small" label={`${visible.length} visible`} sx={{ fontWeight: 700, borderRadius: 2, bgcolor: (t) => alpha(t.palette.primary.main, 0.15), color: 'primary.main' }} />
            {focus && <Chip size="small" color="info" label={focus === 'cross' ? 'Cross-border' : focus === 'fuel' ? 'Fuel points' : 'Overstay'} onDelete={() => setFocus('')} />}
          </Stack>
        </Box>
        <Divider />
        <DataGrid
          autoHeight
          rows={visible}
          columns={columns}
          loading={loading}
          getRowId={(r) => r.id}
          disableRowSelectionOnClick
          getRowHeight={() => 'auto'}
          getEstimatedRowHeight={() => 64}
          columnHeaderHeight={50}
          hideFooter={visible.length <= 25}
          pageSizeOptions={[25, 50, 100]}
          initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
          onRowClick={(p) => { if (canEditRoute(p.row)) open(p.row); }}
          sx={{ ...gridSx, px: 0.5, pb: 0.5 }}
        />
      </Glass>
      {stageRoute && (
        <RouteStageDialog
          routeId={stageRoute.id}
          routeName={stageRoute.name}
          readOnly={!canOverstay || (isTc && stageRoute.createdById !== user?.id)}
          onClose={() => setStageRoute(null)}
          onSaved={load}
        />
      )}

      </Deck>

      <ResponsiveDialog open={dialog} onClose={() => setDialog(false)} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: 4 } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>{form.id ? 'Edit route' : 'New route'}</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2}>
            <Grid item xs={12}><TextField fullWidth size="small" label="Route name" helperText="Leave empty to name it Origin → Destination" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></Grid>
            {/* Picked from the places list; a new town typed here becomes a place when the route is saved. */}
            <Grid item xs={12} sm={6}><PlaceField label="Origin" value={form.origin} onChange={(v) => setForm((f) => ({ ...f, origin: v }))} helperText="Pick a place or type a new one" /></Grid>
            <Grid item xs={12} sm={6}><PlaceField label="Destination" value={form.destination} onChange={(v) => setForm((f) => ({ ...f, destination: v }))} /></Grid>
            <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="number" label="Distance (km)" value={form.distanceKm} onChange={(e) => setForm((f) => ({ ...f, distanceKm: e.target.value }))} /></Grid>
            <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="number" label="Expected hours" value={form.expectedHours} onChange={(e) => setForm((f) => ({ ...f, expectedHours: e.target.value }))} /></Grid>
            <Grid item xs={12} sm={6}><TextField select fullWidth size="small" label="Compliance class" value={form.complianceOperation || (form.isCrossBorder ? 'CROSS_BORDER' : 'LOCAL')} onChange={(e) => setForm((f) => ({ ...f, complianceOperation: e.target.value, isCrossBorder: crosses(e.target.value), borders: crosses(e.target.value) && !(f.borders || []).length ? [blankBorder()] : f.borders }))}>{OPS.map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}</TextField></Grid>
            <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="number" label="Overstay after (days)" value={form.overstayDays} onChange={(e) => setForm((f) => ({ ...f, overstayDays: e.target.value }))} inputProps={{ min: 0, max: 365 }} /></Grid>
            <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="number" label="Warn after (days)" value={form.warningDays} onChange={(e) => setForm((f) => ({ ...f, warningDays: e.target.value }))} inputProps={{ min: 0, max: 365 }} /></Grid>
            {/* Always on the form: adding a border to a local route makes it cross-border. */}
            {(
              <Grid item xs={12}>
                <Box sx={{ p: 1.5, borderRadius: 2.5, border: '1px solid', borderColor: (t) => alpha(t.palette.warning.main, 0.35), bgcolor: (t) => alpha(t.palette.warning.main, 0.04) }}>
                  <Typography variant="subtitle2" fontWeight={800}>Border crossings</Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 1.25 }}>
                    In the order the truck crosses them — e.g. Dar → Ndola: border in Tunduma, border out Nakonde. Each one shows on the trip as its own Border in / Border out dates.
                    {!(crosses(form.complianceOperation) || form.isCrossBorder) && ' Adding one makes this a cross-border route.'}
                  </Typography>
                  <Stack spacing={1}>
                    {(form.borders || []).map((b, index) => {
                      const change = (field, value) => setForm((f) => ({ ...f, borders: f.borders.map((x, i) => (i === index ? { ...x, [field]: value } : x)) }));
                      return (
                        <Stack key={index} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                          <Chip size="small" label={`Border ${index + 1}`} sx={{ fontWeight: 800, alignSelf: { xs: 'flex-start', sm: 'center' } }} />
                          <TextField fullWidth size="small" label="Border in (post)" placeholder="e.g. Tunduma" value={b.borderIn} onChange={(e) => change('borderIn', e.target.value)} />
                          <TextField fullWidth size="small" label="Border out (post)" placeholder="e.g. Nakonde" value={b.borderOut} onChange={(e) => change('borderOut', e.target.value)} />
                          <IconButton aria-label={`Remove border ${index + 1}`} onClick={() => setForm((f) => ({ ...f, borders: f.borders.filter((_x, i) => i !== index) }))}><DeleteIcon /></IconButton>
                        </Stack>
                      );
                    })}
                  </Stack>
                  <Button startIcon={<AddIcon />} sx={{ mt: 1 }} disabled={(form.borders || []).length >= 6} onClick={() => setForm((f) => ({ ...f, borders: [...(f.borders || []), blankBorder()], ...(crosses(f.complianceOperation) ? {} : { complianceOperation: 'CROSS_BORDER', isCrossBorder: true }) }))}>Add border crossing</Button>
                </Box>
              </Grid>
            )}
            <Grid item xs={12}><Typography variant="subtitle2" fontWeight={800}>Refuelling points</Typography></Grid>
            {form.refuelPoints.map((point, index) => (
              <Grid item xs={12} key={point.id || index}>
                <Box sx={{ p: 1.5, borderRadius: 2.5, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7) }}>
                  <Grid container spacing={1.5} alignItems="center">
                    <Grid item xs={12} sm={3}><TextField fullWidth size="small" label={`Point ${index + 1}`} value={point.locationName} onChange={(e) => setPoint(index, 'locationName', e.target.value)} /></Grid>
                    <Grid item xs={12} sm={3}><TextField fullWidth size="small" label="Fuel station" value={point.stationName || ''} onChange={(e) => setPoint(index, 'stationName', e.target.value)} /></Grid>
                    <Grid item xs={6} sm={2}><TextField fullWidth size="small" type="number" label="Litres" value={point.expectedLitres} onChange={(e) => setPoint(index, 'expectedLitres', e.target.value)} /></Grid>
                    <Grid item xs={6} sm={2}><TextField fullWidth size="small" type="number" label="Distance km" value={point.distanceFromOriginKm} onChange={(e) => setPoint(index, 'distanceFromOriginKm', e.target.value)} /></Grid>
                    <Grid item xs={10} sm={1}><TextField fullWidth size="small" label="Country" value={point.country || ''} onChange={(e) => setPoint(index, 'country', e.target.value)} /></Grid>
                    <Grid item xs={2} sm={1}><IconButton disabled={form.refuelPoints.length === 1} onClick={() => setForm((f) => ({ ...f, refuelPoints: f.refuelPoints.filter((_p, i) => i !== index) }))}><DeleteIcon /></IconButton></Grid>
                  </Grid>
                </Box>
              </Grid>
            ))}
            <Grid item xs={12}><Button startIcon={<AddIcon />} onClick={() => setForm((f) => ({ ...f, refuelPoints: [...f.refuelPoints, blankPoint()] }))}>Add point</Button></Grid>
            <Grid item xs={12}><Divider sx={{ my: 1 }} /><Typography fontWeight={800}>Rest & parking stops</Typography><Typography variant="body2" color="text.secondary">Add approved places where drivers can park, rest or stay overnight along this route.</Typography></Grid>
            {(form.restStops || []).map((stop, index) => {
              const change = (field, value) => setForm((f) => ({ ...f, restStops: f.restStops.map((s, i) => i === index ? { ...s, [field]: value } : s) }));
              return <Grid item xs={12} key={index}><Box sx={{ p: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}><Grid container spacing={1}>
                <Grid item xs={12} sm={4}><TextField fullWidth size="small" required label="Rest / parking location" value={stop.locationName} onChange={(e) => change('locationName', e.target.value)} /></Grid>
                <Grid item xs={6} sm={3}><TextField select fullWidth size="small" label="Stop type" value={stop.type} onChange={(e) => change('type', e.target.value)}><MenuItem value="REST">Rest stop</MenuItem><MenuItem value="PARKING">Parking</MenuItem><MenuItem value="OVERNIGHT">Overnight rest</MenuItem></TextField></Grid>
                <Grid item xs={3} sm={2}><TextField fullWidth size="small" type="number" label="Journey day" value={stop.dayNumber ?? ''} onChange={(e) => change('dayNumber', e.target.value)} inputProps={{ min: 1 }} /></Grid>
                <Grid item xs={3} sm={2}><TextField fullWidth size="small" type="number" label="Km from start" value={stop.distanceFromOriginKm ?? ''} onChange={(e) => change('distanceFromOriginKm', e.target.value)} inputProps={{ min: 0 }} /></Grid>
                <Grid item xs={12} sm={1}><IconButton aria-label="Remove rest stop" onClick={() => setForm((f) => ({ ...f, restStops: f.restStops.filter((_, i) => i !== index) }))}><DeleteIcon /></IconButton></Grid>
                <Grid item xs={12} sm={3}><TextField fullWidth size="small" label="Country" value={stop.country || ''} onChange={(e) => change('country', e.target.value)} /></Grid>
                <Grid item xs={12} sm={9}><TextField fullWidth size="small" label="Access, parking & rest instructions" value={stop.notes || ''} onChange={(e) => change('notes', e.target.value)} /></Grid>
              </Grid></Box></Grid>;
            })}
            <Grid item xs={12}><Button startIcon={<AddIcon />} onClick={() => setForm((f) => ({ ...f, restStops: [...(f.restStops || []), { locationName: '', type: 'OVERNIGHT', dayNumber: '', distanceFromOriginKm: '', country: '', notes: '' }] }))}>Add rest / parking stop</Button></Grid>
          </Grid>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={() => setDialog(false)}>Cancel</Button><Button variant="contained" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save route'}</Button></DialogActions>
      </ResponsiveDialog>

      <ResponsiveDialog open={!!overstay} onClose={() => setOverstay(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 4 } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>Overstay{overstay?.name ? ` · ${overstay.name}` : ''}</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2}>
            <Grid item xs={6}><TextField fullWidth size="small" type="number" label="Overstay after (days)" value={overstay?.overstayDays ?? ''} onChange={(e) => setOverstay((o) => ({ ...o, overstayDays: e.target.value }))} inputProps={{ min: 0, max: 365 }} autoFocus /></Grid>
            <Grid item xs={6}><TextField fullWidth size="small" type="number" label="Warn after (days)" value={overstay?.warningDays ?? ''} onChange={(e) => setOverstay((o) => ({ ...o, warningDays: e.target.value }))} inputProps={{ min: 0, max: 365 }} /></Grid>
          </Grid>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setOverstay(null)}>Cancel</Button>
          <Button variant="contained" disabled={saving} onClick={saveOverstay}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogActions>
      </ResponsiveDialog>
    </Box>
  );
}
