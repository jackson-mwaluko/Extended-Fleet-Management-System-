/*
 * Route fuel plans: the total fuel a trip on each route needs and where it
 * refuels. A new trip on the route is allocated this total, and its refuelling
 * stops are copied from here; saving also updates trips that have not left and
 * have no fuel yet, so Fleet, the fuel boards and the driver see the same plan.
 */
import StationPicker, { stationPrice } from '../../components/fleet/StationPicker.jsx';
import { MoneyField } from '../../components/common/MoneyField.jsx';
import { useMemo, useState } from 'react';
import {
  Alert, Box, Button, Card, DialogContent, Grid, IconButton, MenuItem, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import AddIcon from '@mui/icons-material/AddRounded';
import DeleteIcon from '@mui/icons-material/DeleteOutlineRounded';
import UpIcon from '@mui/icons-material/ArrowUpwardRounded';
import DownIcon from '@mui/icons-material/ArrowDownwardRounded';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { ModernTable, cardSx } from '../finance/modernUi.jsx';
import { Tag, btnSx, errorText, fmt, litres, money } from './_fuelUi.jsx';
import { RouteCardsShimmer } from '../../components/common/Shimmer.jsx';
import { fuelCurrencies, sumIn, useFuelRates } from '../../components/fleet/fuelFx.js';
import { useSearchParams } from 'react-router-dom';
import FuelAdviceDialog from './FuelAdviceDialog.jsx';

/** A route's fuel cost in its own currency; points priced in another one convert at Finance's rate. */
const pointsCost = (points, ccy, rates) => sumIn(points.map((p) => ({ amount: (Number(p.expectedLitres) || 0) * (Number(p.pricePerLitre) || 0), currency: p.currency || ccy })), ccy, rates);

const blankPoint = { locationName: '', stationId: '', stationName: '', distanceFromOriginKm: '', expectedLitres: '', pricePerLitre: '', currency: 'TZS', notes: '' };
const toNum = (v) => (v === '' || v == null ? null : Number(v));

export function RoutePlanDialog({ route, stations, onClose, onSaved }) {
  const { toast } = useToast();
  const [total, setTotal] = useState(route.plannedFuelLitres ?? '');
  const [points, setPoints] = useState(() => (route.refuelPoints || []).map((p) => ({
    id: p.id, locationName: p.locationName || '', stationId: p.stationId || '', stationName: p.stationName || '', distanceFromOriginKm: p.distanceFromOriginKm ?? '', expectedLitres: p.expectedLitres ?? '',
    pricePerLitre: p.pricePerLitre != null ? String(p.pricePerLitre) : '', currency: p.currency || route.currency || 'TZS', notes: p.notes || '',
  })));
  const rates = useFuelRates();
  const routeCcy = route.currency || 'TZS';
  const { total: cost, missing } = pointsCost(points, routeCcy, rates);
  const [saving, setSaving] = useState(false);
  const pointsLitres = points.reduce((t, p) => t + (Number(p.expectedLitres) || 0), 0);
  const totalNum = toNum(total);
  const over = totalNum != null && pointsLitres > totalNum + 0.01;
  const setPoint = (i, k, v) => setPoints((list) => list.map((p, j) => (j === i ? { ...p, [k]: v } : p)));
  // Picking a station (from the list, or one typed on another route) fills its place and price; a typed name stays as typed.
  const pickStation = (i, st, name) => setPoints((list) => list.map((p, j) => {
    if (j !== i) return p;
    if (!st) return { ...p, stationId: '', stationName: name };
    const price = stationPrice(st);
    return {
      ...p, stationId: st.id || '', stationName: st.name,
      locationName: p.locationName || st.town || st.region || st.name,
      pricePerLitre: price ? String(price.pricePerLitre) : p.pricePerLitre, currency: price?.currency || st.currency || p.currency,
    };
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
        refuelPoints: points.map((p) => ({
          id: p.id, locationName: p.locationName || p.stationName, stationId: p.stationId || null, stationName: p.stationName || null,
          distanceFromOriginKm: toNum(p.distanceFromOriginKm), expectedLitres: toNum(p.expectedLitres), pricePerLitre: toNum(p.pricePerLitre), currency: p.currency, notes: p.notes || null,
        })),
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
                <Grid item xs={12} sm={4}>
                  <StationPicker label="Station" value={p.stationName} stationId={p.stationId || null} onChange={(st, name) => pickStation(i, st, name)} />
                </Grid>
                <Grid item xs={12} sm={3}><TextField fullWidth size="small" label="Place" value={p.locationName} placeholder={p.stationName || 'e.g. Chalinze'} onChange={(e) => setPoint(i, 'locationName', e.target.value)} /></Grid>
                <Grid item xs={6} sm={2}><TextField fullWidth size="small" type="number" label="Km from start" value={p.distanceFromOriginKm} onChange={(e) => setPoint(i, 'distanceFromOriginKm', e.target.value)} inputProps={{ min: 0 }} /></Grid>
                <Grid item xs={6} sm={2}><TextField fullWidth size="small" type="number" label="Litres" value={p.expectedLitres} onChange={(e) => setPoint(i, 'expectedLitres', e.target.value)} inputProps={{ min: 0 }} /></Grid>
                <Grid item xs={6} sm={2}>
                  <MoneyField fullWidth size="small" label="Price per litre" currency="" value={p.pricePerLitre} onChange={(v) => setPoint(i, 'pricePerLitre', v)} />
                </Grid>
                <Grid item xs={6} sm={2}>
                  <TextField select fullWidth size="small" label="Currency" value={p.currency || routeCcy} onChange={(e) => setPoint(i, 'currency', e.target.value)} SelectProps={{ inputProps: { 'aria-label': `Currency for point ${i + 1}` } }}>
                    {fuelCurrencies(rates).map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
                  </TextField>
                </Grid>
                <Grid item xs={6} sm={2}>
                  <Typography variant="caption" color="text.secondary" display="block">Cost here</Typography>
                  <Typography fontWeight={800}>{Number(p.expectedLitres) && Number(p.pricePerLitre) ? `${p.currency} ${fmt(Number(p.expectedLitres) * Number(p.pricePerLitre))}` : '—'}</Typography>
                </Grid>
                <Grid item xs={12} sm={6}>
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
          <Stack direction="row" alignItems="center">
            <Button startIcon={<AddIcon />} onClick={() => setPoints((list) => [...list, { ...blankPoint, currency: route.currency || 'TZS' }])} sx={btnSx}>Add refuel point</Button>
            <Box sx={{ flex: 1 }} />
            {(cost > 0 || missing.length > 0) && (
              <Stack alignItems="flex-end">
                <Typography fontWeight={850}>Fuel cost for the route: {routeCcy} {fmt(Math.round(cost))}</Typography>
                {points.some((p) => (p.currency || routeCcy) !== routeCcy) && !missing.length && <Typography variant="caption" color="text.secondary">Points in other currencies converted at Finance&apos;s rate</Typography>}
                {missing.length > 0 && <Typography variant="caption" color="error.main">No exchange rate for {missing.join(', ')}: those points are left out</Typography>}
              </Stack>
            )}
          </Stack>
          <Typography variant="caption" color="text.secondary">The same refuelling points show in Fleet → Routes. A station not in the list can be typed with its price; it is kept as typed and offered to the fuel team.</Typography>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} disabled={saving} sx={btnSx}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving || over || points.some((p) => !p.locationName.trim() && !String(p.stationName || '').trim())} sx={btnSx}>{saving ? 'Saving…' : 'Save fuel plan'}</Button>
      </DialogActions>
    </Dialog>
  );
}

export default function RoutesTab({ access }) {
  const { data, loading, error, refresh } = useApiData('/fleet/fuel-module/routes');
  const stationsRes = useApiData('/fleet/fuel-module/stations');
  const rates = useFuelRates();
  const [editing, setEditing] = useState(null);
  const [q, setQ] = useState('');
  // Fuel stop advice opens from the button, or from a link (?advice=routeId) such as an AI answer's source.
  const [searchParams, setSearchParams] = useSearchParams();
  const adviceId = searchParams.get('advice');
  const setAdviceId = (id) => { const next = new URLSearchParams(searchParams); if (id) next.set('advice', id); else next.delete('advice'); setSearchParams(next, { replace: true }); };
  const canEdit = access?.has?.('fleet.fuel.route.manage');
  const routes = data || [];
  const stations = (Array.isArray(stationsRes.data) ? stationsRes.data : stationsRes.data?.rows || []).filter((s) => s.isActive !== false);
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    return n ? routes.filter((r) => `${r.name} ${r.origin || ''} ${r.destination || ''}`.toLowerCase().includes(n)) : routes;
  }, [routes, q]);

  if (error) return <Alert severity="error">{error}</Alert>;
  if (loading && !data) return <RouteCardsShimmer />;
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
            { key: 'cost', label: 'Fuel cost', align: 'right', render: (r) => { const { total: c, missing: m } = pointsCost(r.refuelPoints, r.currency || 'TZS', rates); return c > 0 ? <Tooltip title={m.length ? `No exchange rate for ${m.join(', ')}: left out` : ''}><span>{money(Math.round(c), r.currency || 'TZS')}{m.length ? ' *' : ''}</span></Tooltip> : '—'; } },
            { key: 'upcoming', label: 'Upcoming trips', align: 'right', render: (r) => r.upcomingTrips || '—' },
            { key: 'advice', label: '', align: 'right', render: (r) => (r.refuelPoints.length ? <Button size="small" onClick={(e) => { e.stopPropagation(); setAdviceId(r.id); }} sx={btnSx}>Fuel advice</Button> : null) },
            ...(canEdit ? [{ key: 'edit', label: '', align: 'right', render: (r) => <Button size="small" onClick={(e) => { e.stopPropagation(); setEditing(r); }} sx={btnSx}>Edit plan</Button> }] : []),
          ]}
        />
      </Card>
      {editing && <RoutePlanDialog route={editing} stations={stations} onClose={() => setEditing(null)} onSaved={refresh} />}
      {adviceId && routes.find((r) => r.id === adviceId) && <FuelAdviceDialog route={routes.find((r) => r.id === adviceId)} canEdit={canEdit} onClose={() => setAdviceId(null)} onSaved={refresh} />}
    </Stack>
  );
}
