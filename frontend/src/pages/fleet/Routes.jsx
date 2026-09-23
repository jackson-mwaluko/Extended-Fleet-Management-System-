import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Box, Card, CardContent, Button, DialogTitle, DialogContent, DialogActions, Grid, TextField,
  IconButton, Stack, Typography, MenuItem, Chip, Tooltip, InputAdornment, Divider,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { DataGrid } from '@mui/x-data-grid';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/EditOutlined';
import TimerIcon from '@mui/icons-material/TimerOutlined';
import SearchIcon from '@mui/icons-material/Search';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import PublicIcon from '@mui/icons-material/PublicOutlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { ResponsiveDialog } from '../../components/common/ui.jsx';
import { pageSx, PageHero } from './_ui.jsx';

const blankPoint = () => ({ locationName: '', stationName: '', expectedLitres: '', distanceFromOriginKm: '', region: '', country: '' });
const blank = { name: '', origin: '', destination: '', distanceKm: '', expectedHours: '', overstayDays: '', warningDays: '', isCrossBorder: false, complianceOperation: 'LOCAL', refuelPoints: [blankPoint()], restStops: [] };
const OPS = [
  ['LOCAL', 'Local / domestic'],
  ['CROSS_BORDER', 'Cross-border'],
  ['TRANSIT', 'Transit goods (C28 applies)'],
  ['CUSTOMS_CONTROL', 'Customs control — non-transit (C40 applies)'],
];
const OPS_SHORT = { LOCAL: 'Local', CROSS_BORDER: 'Cross-border', TRANSIT: 'Transit', CUSTOMS_CONTROL: 'Customs' };
const opsChipColor = (v) => ({ LOCAL: 'default', CROSS_BORDER: 'info', TRANSIT: 'warning', CUSTOMS_CONTROL: 'secondary' }[v] || 'default');

const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};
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

function StatTile({ label, value, icon: Icon, color = 'primary', onClick }) {
  return (
    <Card onClick={onClick} sx={{
      ...softCard, height: '100%', cursor: onClick ? 'pointer' : 'default', position: 'relative', overflow: 'hidden',
      animation: 'fleetopsFadeUp .5s ease both', transition: '.22s ease',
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
  const [search, setSearch] = useState('');
  const [focus, setFocus] = useState('');
  const canOverstay = can('fleet.route.overstay.manage') || can('fleet.route.manage');
  const canManage = can('fleet.route.manage');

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
    setForm(row ? { ...row, distanceKm: row.distanceKm || '', expectedHours: row.expectedHours || '', overstayDays: row.overstayDays ?? '', warningDays: row.warningDays ?? '', refuelPoints: row.refuelPoints?.length ? row.refuelPoints.map((p) => ({ ...p, expectedLitres: p.expectedLitres || '', distanceFromOriginKm: p.distanceFromOriginKm || '' })) : [blankPoint()] } : { ...blank, refuelPoints: [blankPoint()] });
    setDialog(true);
  };
  const setPoint = (index, key, value) => setForm((current) => ({ ...current, refuelPoints: current.refuelPoints.map((p, i) => (i === index ? { ...p, [key]: value } : p)) }));
  useEffect(() => {
    if (!canManage || loading) return;
    const editId = searchParams.get('edit');
    if (editId) {
      const route = rows.find((r) => r.id === editId);
      if (!route) return;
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
    if (!form.name) return toast.error('Route name is required');
    setSaving(true);
    try {
      const payload = { ...form, restStops: form.restStops || [], distanceKm: form.distanceKm ? Number(form.distanceKm) : undefined, expectedHours: form.expectedHours ? Number(form.expectedHours) : undefined, overstayDays: form.overstayDays === '' ? null : Number(form.overstayDays), warningDays: form.warningDays === '' ? null : Number(form.warningDays), refuelPoints: form.refuelPoints.filter((p) => p.locationName).map((p, i) => ({ ...p, sequence: i + 1, expectedLitres: p.expectedLitres ? Number(p.expectedLitres) : undefined, distanceFromOriginKm: p.distanceFromOriginKm ? Number(p.distanceFromOriginKm) : undefined })) };
      if (form.id) await api.patch(`/fleet/routes/${form.id}`, payload, { _silent: true }); else await api.post('/fleet/routes', payload, { _silent: true });
      toast.success('Route saved'); setDialog(false); load();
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
      if (!q) return true;
      const hay = [r.name, r.origin, r.destination, r.complianceOperation, OPS_SHORT[r.complianceOperation], ...(r.refuelPoints || []).map((p) => `${p.locationName} ${p.stationName}`)].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [rows, search, focus]);

  const columns = [
    { field: 'name', headerName: 'Route', flex: 1, minWidth: 180, renderCell: ({ row }) => <Typography fontWeight={800}>{row.name}</Typography> },
    { field: 'journey', headerName: 'Journey', flex: 1.2, minWidth: 230, valueGetter: (_v, r) => `${r.origin || '—'} → ${r.destination || '—'}` },
    { field: 'distanceKm', headerName: 'Distance', width: 120, valueGetter: (v) => (v ? `${Number(v).toLocaleString()} km` : '—') },
    { field: 'complianceOperation', headerName: 'Class', width: 140, renderCell: (p) => <Chip size="small" color={opsChipColor(p.value)} variant={p.value && p.value !== 'LOCAL' ? 'filled' : 'outlined'} label={OPS_SHORT[p.value] || p.value || 'Local'} sx={{ fontWeight: 700 }} /> },
    { field: 'points', headerName: 'Refuel', width: 100, valueGetter: (_v, r) => r.refuelPoints?.length || 0 },
    { field: 'overstayDays', headerName: 'Overstay', width: 170, sortable: false, renderCell: (p) => (
      <Stack direction="row" spacing={0.5} alignItems="center" onClick={(e) => e.stopPropagation()}>
        <Chip size="small" color={p.row.overstayDays != null ? 'warning' : 'default'} variant={p.row.overstayDays != null ? 'filled' : 'outlined'}
          label={p.row.overstayDays != null ? `${p.row.overstayDays} day${p.row.overstayDays === 1 ? '' : 's'}` : 'Not set'} sx={{ fontWeight: 700 }} />
        {canOverstay && (
          <Tooltip title="Overstay rule">
            <IconButton size="small" onClick={() => setOverstay({ id: p.row.id, name: p.row.name, overstayDays: p.row.overstayDays ?? '', warningDays: p.row.warningDays ?? '' })}><TimerIcon fontSize="small" /></IconButton>
          </Tooltip>
        )}
      </Stack>
    ) },
    { field: '__actions', headerName: '', width: 64, sortable: false, renderCell: (p) => canManage ? <IconButton size="small" onClick={(e) => { e.stopPropagation(); open(p.row); }}><EditIcon fontSize="small" /></IconButton> : null },
  ];

  return (
    <Box sx={pageSx}>
      <PageHero
        title="Routes and Refuelling Points"
        icon={RouteIcon}
        action={canManage && <Button variant="contained" startIcon={<AddIcon />} onClick={() => open()}>New route</Button>}
      />

      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        <Grid item xs={6} md={3}><StatTile label="Routes" value={summary.total} icon={RouteIcon} onClick={() => setFocus('')} /></Grid>
        <Grid item xs={6} md={3}><StatTile label="Cross-border" value={summary.crossBorder} icon={PublicIcon} color="info" onClick={() => setFocus((f) => (f === 'cross' ? '' : 'cross'))} /></Grid>
        <Grid item xs={6} md={3}><StatTile label="With fuel points" value={summary.withFuel} icon={LocalGasStationIcon} color="success" onClick={() => setFocus((f) => (f === 'fuel' ? '' : 'fuel'))} /></Grid>
        <Grid item xs={6} md={3}><StatTile label="Overstay set" value={summary.overstay} icon={TimerIcon} color={summary.overstay ? 'warning' : 'success'} onClick={() => setFocus((f) => (f === 'overstay' ? '' : 'overstay'))} /></Grid>
      </Grid>

      <Card sx={softCard}>
        <CardContent sx={{ py: 1.75 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
            <TextField
              fullWidth size="small"
              placeholder="Search route, origin, destination or class…"
              value={search} onChange={(e) => setSearch(e.target.value)}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: 2.5 } }}
            />
            <Chip size="small" label={`${visible.length} visible`} sx={{ fontWeight: 700, borderRadius: 2, bgcolor: (t) => alpha(t.palette.primary.main, 0.15), color: 'primary.main' }} />
            {focus && <Chip size="small" color="info" label={focus === 'cross' ? 'Cross-border' : focus === 'fuel' ? 'Fuel points' : 'Overstay'} onDelete={() => setFocus('')} />}
          </Stack>
        </CardContent>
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
          onRowClick={(p) => { if (canManage) open(p.row); }}
          sx={{ ...gridSx, px: 0.5, pb: 0.5 }}
        />
      </Card>

      <ResponsiveDialog open={dialog} onClose={() => setDialog(false)} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: 4 } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>{form.id ? 'Edit route' : 'New route'}</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2}>
            <Grid item xs={12}><TextField required fullWidth size="small" label="Route name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Origin" value={form.origin || ''} onChange={(e) => setForm((f) => ({ ...f, origin: e.target.value }))} /></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Destination" value={form.destination || ''} onChange={(e) => setForm((f) => ({ ...f, destination: e.target.value }))} /></Grid>
            <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="number" label="Distance (km)" value={form.distanceKm} onChange={(e) => setForm((f) => ({ ...f, distanceKm: e.target.value }))} /></Grid>
            <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="number" label="Expected hours" value={form.expectedHours} onChange={(e) => setForm((f) => ({ ...f, expectedHours: e.target.value }))} /></Grid>
            <Grid item xs={12} sm={6}><TextField select fullWidth size="small" label="Compliance class" value={form.complianceOperation || (form.isCrossBorder ? 'CROSS_BORDER' : 'LOCAL')} onChange={(e) => setForm((f) => ({ ...f, complianceOperation: e.target.value, isCrossBorder: ['CROSS_BORDER', 'TRANSIT'].includes(e.target.value) }))}>{OPS.map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}</TextField></Grid>
            <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="number" label="Overstay after (days)" value={form.overstayDays} onChange={(e) => setForm((f) => ({ ...f, overstayDays: e.target.value }))} inputProps={{ min: 0, max: 365 }} /></Grid>
            <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="number" label="Warn after (days)" value={form.warningDays} onChange={(e) => setForm((f) => ({ ...f, warningDays: e.target.value }))} inputProps={{ min: 0, max: 365 }} /></Grid>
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
