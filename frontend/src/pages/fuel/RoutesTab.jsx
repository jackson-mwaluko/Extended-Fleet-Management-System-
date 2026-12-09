/*
 * Route fuel plans: the total fuel a trip on each route needs and where it
 * refuels. A new trip on the route is allocated this total, and its refuelling
 * stops are copied from here; saving also updates trips that have not left and
 * have no fuel yet, so Fleet, the fuel boards and the driver see the same plan.
 */
import { useMemo, useState } from 'react';
import {
  Alert, Box, Button, Card, Dialog, DialogActions, DialogContent, DialogTitle, Grid, IconButton, LinearProgress, MenuItem,
  Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/AddRounded';
import DeleteIcon from '@mui/icons-material/DeleteOutlineRounded';
import UpIcon from '@mui/icons-material/ArrowUpwardRounded';
import DownIcon from '@mui/icons-material/ArrowDownwardRounded';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { ModernTable, cardSx } from '../finance/modernUi.jsx';
import { Tag, btnSx, errorText, fmt, litres, money } from './_fuelUi.jsx';

const blankPoint = { locationName: '', stationId: '', distanceFromOriginKm: '', expectedLitres: '', notes: '' };
const toNum = (v) => (v === '' || v == null ? null : Number(v));

export function RoutePlanDialog({ route, stations, onClose, onSaved }) {
  const { toast } = useToast();
  const [total, setTotal] = useState(route.plannedFuelLitres ?? '');
  const [points, setPoints] = useState(() => (route.refuelPoints || []).map((p) => ({
    id: p.id, locationName: p.locationName || '', stationId: p.stationId || '', distanceFromOriginKm: p.distanceFromOriginKm ?? '', expectedLitres: p.expectedLitres ?? '', notes: p.notes || '',
  })));
  const [saving, setSaving] = useState(false);
  const pointsLitres = points.reduce((t, p) => t + (Number(p.expectedLitres) || 0), 0);
  const totalNum = toNum(total);
  const over = totalNum != null && pointsLitres > totalNum + 0.01;
  const setPoint = (i, k, v) => setPoints((list) => list.map((p, j) => {
    if (j !== i) return p;
    const next = { ...p, [k]: v };
    // Picking a station fills the place when it is empty.
    if (k === 'stationId' && !p.locationName) {
      const s = stations.find((x) => x.id === v);
      if (s) next.locationName = [s.town || s.region || s.name, s.country].filter(Boolean)[0] || s.name;
    }
    return next;
  }));
  const move = (i, d) => setPoints((list) => {
    const j = i + d;
    if (j < 0 || j >= list.length) return list;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });

  const save = async () => {
    setSaving(true);
    try {
      const body = {
        plannedFuelLitres: totalNum,
        refuelPoints: points.map((p) => ({ id: p.id, locationName: p.locationName, stationId: p.stationId || null, distanceFromOriginKm: toNum(p.distanceFromOriginKm), expectedLitres: toNum(p.expectedLitres), notes: p.notes || null })),
      };
      const r = await api.put(`/fleet/fuel-module/routes/${route.id}`, body, { _silent: true });
      const n = r.data?.updatedTrips || 0;
      toast.success(n ? `Route fuel plan saved. ${n} upcoming trip${n > 1 ? 's' : ''} updated.` : 'Route fuel plan saved');
      onSaved();
      onClose();
    } catch (e) { toast.error(errorText(e, 'Could not save the route fuel plan')); } finally { setSaving(false); }
  };

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="md">
      <DialogTitle sx={{ fontWeight: 850 }}>Fuel plan: {route.name}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            {[route.origin, route.destination].filter(Boolean).join(' → ')}{route.distanceKm ? ` · ${fmt(route.distanceKm)} km` : ''}
            {route.expectedFromDistanceLitres ? ` · about ${fmt(route.expectedFromDistanceLitres)} L at the route's ${fmt(route.fuelStandardKmPerL, 2)} km/L` : ''}
          </Typography>
          <Grid container spacing={2} alignItems="center">
            <Grid item xs={12} sm={5}>
              <TextField fullWidth size="small" type="number" label="Total fuel for the trip (litres)" value={total} onChange={(e) => setTotal(e.target.value)} inputProps={{ min: 0 }}
                helperText="What every new trip on this route is allocated. Empty = the sum of the refuel points." />
            </Grid>
            <Grid item xs={12} sm={7}>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                <Tag tone="info">At refuel points: {fmt(pointsLitres)} L</Tag>
                {totalNum != null && !over && <Tag tone={totalNum - pointsLitres > 0 ? 'warning' : 'success'}>Not placed at a point: {fmt(totalNum - pointsLitres)} L</Tag>}
                {route.upcomingTrips > 0 && <Tag tone="secondary">{route.upcomingTrips} upcoming trip{route.upcomingTrips > 1 ? 's' : ''} will follow</Tag>}
              </Stack>
            </Grid>
          </Grid>
          {over && <Alert severity="error">The refuel points add up to {fmt(pointsLitres)} L, more than the total of {fmt(totalNum)} L.</Alert>}

          <Typography fontWeight={850}>Refuelling points, in order along the route</Typography>
          {points.length === 0 && <Typography variant="body2" color="text.secondary">No refuel points yet. Add where trucks fill on this route.</Typography>}
          {points.map((p, i) => (
            <Card key={p.id || `new-${i}`} variant="outlined" sx={{ p: 1.5, borderRadius: '12px' }}>
              <Grid container spacing={1.5} alignItems="center">
                <Grid item xs={12} sm={1}><Typography fontWeight={850} color="text.secondary">{i + 1}</Typography></Grid>
                <Grid item xs={12} sm={3}>
                  <TextField select fullWidth size="small" label="Station" value={p.stationId} onChange={(e) => setPoint(i, 'stationId', e.target.value)}>
                    <MenuItem value="">No station (place only)</MenuItem>
                    {stations.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}{s.town || s.region ? ` · ${s.town || s.region}` : ''}</MenuItem>)}
                  </TextField>
                </Grid>
                <Grid item xs={12} sm={2}><TextField fullWidth size="small" label="Place" required value={p.locationName} onChange={(e) => setPoint(i, 'locationName', e.target.value)} /></Grid>
                <Grid item xs={6} sm={2}><TextField fullWidth size="small" type="number" label="Km from start" value={p.distanceFromOriginKm} onChange={(e) => setPoint(i, 'distanceFromOriginKm', e.target.value)} inputProps={{ min: 0 }} /></Grid>
                <Grid item xs={6} sm={2}><TextField fullWidth size="small" type="number" label="Litres" value={p.expectedLitres} onChange={(e) => setPoint(i, 'expectedLitres', e.target.value)} inputProps={{ min: 0 }} /></Grid>
                <Grid item xs={12} sm={2}>
                  <Stack direction="row" justifyContent="flex-end">
                    <Tooltip title="Earlier"><span><IconButton size="small" aria-label={`Move point ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}><UpIcon fontSize="small" /></IconButton></span></Tooltip>
                    <Tooltip title="Later"><span><IconButton size="small" aria-label={`Move point ${i + 1} down`} disabled={i === points.length - 1} onClick={() => move(i, 1)}><DownIcon fontSize="small" /></IconButton></span></Tooltip>
                    <Tooltip title="Remove"><IconButton size="small" aria-label={`Remove point ${i + 1}`} onClick={() => setPoints((list) => list.filter((_, j) => j !== i))}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
                  </Stack>
                </Grid>
                <Grid item xs={12}><TextField fullWidth size="small" label="Note for drivers and the fuel team (optional)" value={p.notes} onChange={(e) => setPoint(i, 'notes', e.target.value)} /></Grid>
              </Grid>
            </Card>
          ))}
          <Box><Button startIcon={<AddIcon />} onClick={() => setPoints((list) => [...list, { ...blankPoint }])} sx={btnSx}>Add refuel point</Button></Box>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} disabled={saving} sx={btnSx}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving || over || points.some((p) => !p.locationName.trim())} sx={btnSx}>{saving ? 'Saving…' : 'Save fuel plan'}</Button>
      </DialogActions>
    </Dialog>
  );
}

export default function RoutesTab({ access }) {
  const { data, loading, error, refresh } = useApiData('/fleet/fuel-module/routes');
  const stationsRes = useApiData('/fleet/fuel-module/stations');
  const [editing, setEditing] = useState(null);
  const [q, setQ] = useState('');
  const canEdit = access?.has?.('fleet.fuel.route.manage');
  const routes = data || [];
  const stations = (Array.isArray(stationsRes.data) ? stationsRes.data : stationsRes.data?.rows || []).filter((s) => s.isActive !== false);
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    return n ? routes.filter((r) => `${r.name} ${r.origin || ''} ${r.destination || ''}`.toLowerCase().includes(n)) : routes;
  }, [routes, q]);

  if (error) return <Alert severity="error">{error}</Alert>;
  if (loading && !data) return <LinearProgress sx={{ borderRadius: 1 }} />;
  const noPlan = routes.filter((r) => r.allocationLitres == null).length;

  return (
    <Stack spacing={2}>
      <Card sx={{ ...cardSx, p: { xs: 2, sm: 2.5 } }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ sm: 'center' }} sx={{ mb: 1.5 }}>
          <Box>
            <Typography fontWeight={850}>Route fuel plans</Typography>
            <Typography variant="body2" color="text.secondary">Total fuel per route and where trucks refuel. New trips on a route are allocated its total and get its refuel points.</Typography>
          </Box>
          <TextField size="small" placeholder="Find a route" value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 220 }} />
        </Stack>
        {noPlan > 0 && <Alert severity="warning" sx={{ mb: 1.5 }}>{noPlan} route{noPlan > 1 ? 's have' : ' has'} no fuel plan: trips on {noPlan > 1 ? 'them' : 'it'} start with no fuel allocated.</Alert>}
        {!canEdit && <Alert severity="info" sx={{ mb: 1.5 }}>You can see the plans. Changing them needs the “Manage route fuel plans” permission.</Alert>}
        <ModernTable
          rows={shown}
          noun="routes"
          onRowClick={canEdit ? (r) => setEditing(r) : undefined}
          empty="No active routes. Routes are created in Fleet → Trip Setup."
          columns={[
            { key: 'name', label: 'Route', render: (r) => <Stack><Typography fontWeight={800} fontSize="inherit">{r.name}</Typography><Typography variant="caption" color="text.secondary">{[r.origin, r.destination].filter(Boolean).join(' → ')}{r.distanceKm ? ` · ${fmt(r.distanceKm)} km` : ''}</Typography></Stack> },
            { key: 'total', label: 'Trip allocation', align: 'right', render: (r) => (r.allocationLitres == null ? <Tag tone="warning">Not set</Tag> : <Stack alignItems="flex-end"><span>{litres(r.allocationLitres)}</span>{r.plannedFuelLitres == null && <Typography variant="caption" color="text.secondary">sum of points</Typography>}</Stack>) },
            { key: 'points', label: 'Refuel points', render: (r) => (r.refuelPoints.length ? <Typography fontSize="inherit" sx={{ whiteSpace: 'normal', maxWidth: 380 }}>{r.refuelPoints.map((p) => `${p.stationName || p.locationName}${p.expectedLitres ? ` (${fmt(p.expectedLitres)} L)` : ''}`).join(' → ')}</Typography> : '—') },
            { key: 'gap', label: 'Not at a point', align: 'right', render: (r) => (r.unassignedLitres == null ? '—' : r.unassignedLitres > 0 ? <Tag tone="warning">{litres(r.unassignedLitres)}</Tag> : litres(0)) },
            { key: 'cost', label: 'Fuel cost', align: 'right', render: (r) => { const c = r.refuelPoints.reduce((t, p) => t + (Number(p.expectedLitres) || 0) * (Number(p.pricePerLitre) || 0), 0); return c > 0 ? money(Math.round(c), r.refuelPoints.find((p) => p.currency)?.currency || r.currency) : '—'; } },
            { key: 'upcoming', label: 'Upcoming trips', align: 'right', render: (r) => r.upcomingTrips || '—' },
            ...(canEdit ? [{ key: 'edit', label: '', align: 'right', render: (r) => <Button size="small" onClick={(e) => { e.stopPropagation(); setEditing(r); }} sx={btnSx}>Edit plan</Button> }] : []),
          ]}
        />
      </Card>
      {editing && <RoutePlanDialog route={editing} stations={stations} onClose={() => setEditing(null)} onSaved={refresh} />}
    </Stack>
  );
}
