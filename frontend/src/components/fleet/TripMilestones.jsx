/*
 * A trip's dates: allocated, loaded, journey started, border in and out,
 * arrived at the offloading site, offloaded.
 *
 * Between two dates sits the leg they bound, with the days it took against the
 * days the route allows — so "the border took four days of three" is on the
 * same line as the dates that prove it. Whoever may record (the trip's driver,
 * a loading officer, TC, TM, OM — the server decides) records here, in the past
 * if the signal was out. Every number comes from the server.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, DialogContent, InputAdornment, Skeleton, Stack, TextField, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import { Link as RouterLink, useInRouterContext } from 'react-router-dom';
import { alpha } from '@mui/material/styles';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import EditCalendarIcon from '@mui/icons-material/EditCalendarOutlined';
import EventAvailableIcon from '@mui/icons-material/EventAvailableOutlined';
import RouteIcon from '@mui/icons-material/AltRouteRounded';
import AddRoadIcon from '@mui/icons-material/AddRoadRounded';
import TuneIcon from '@mui/icons-material/TuneRounded';
import { api } from '../../api/client.js';
import { useMileagePrompt } from './MileagePaidDialog.jsx';
import { useToast } from '../../context/ToastContext.jsx';

const LEG_LOOK = {
  ON_TIME: ['On time', '#16a34a'], IN_PROGRESS: ['Running', '#0891b2'], APPROACHING: ['Near the limit', '#f59e0b'],
  BREACHED: ['Over the allowance', '#dc2626'], LATE: ['Finished late', '#dc2626'], NO_TARGET: ['No allowance set', '#64748b'], NOT_STARTED: ['Ahead', '#94a3b8'],
};
const STATUS_WORD = { ALLOCATED: 'Allocated', LOADED: 'Loaded', IN_TRANSIT: 'In transit', ARRIVED: 'Awaiting offload', OFFLOADED: 'Offloaded', CLOSED: 'Closed' };
const ROLE_NAME = { DRIVER: 'driver', LOADING_OFFICER: 'loading officer', TRANSPORT_COORDINATOR: 'TC', TRANSPORT_MANAGER: 'TM', OPERATIONS_MANAGER: 'OM', SUPER_ADMIN: 'admin' };
const days = (n) => (n == null ? '—' : `${Number(n).toLocaleString(undefined, { maximumFractionDigits: 1 })} d`);
const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : null);
/** A Date as the value a datetime-local input wants, in the browser's time. */
const localInput = (d) => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };

/** The leg between two dates: its name, days against the allowance, and a bar. */
function Leg({ stage }) {
  if (!stage) return null;
  const [label, hex] = LEG_LOOK[stage.status] || LEG_LOOK.NOT_STARTED;
  const pct = stage.targetDays ? Math.min(100, ((stage.actualDays || 0) / stage.targetDays) * 100) : 0;
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ py: 0.6, pl: 0.25, minWidth: 0 }}>
      <Typography sx={{ fontSize: 12, fontWeight: 750, color: 'text.secondary', minWidth: 0 }} noWrap>{stage.label}</Typography>
      {stage.startedAt && (
        <Typography sx={{ fontSize: 12, fontWeight: 850, color: hex, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
          {days(stage.actualDays)}{stage.targetDays != null ? ` of ${days(stage.targetDays)}` : ''}{stage.overDays > 0 ? ` · +${days(stage.overDays)}` : ''}
        </Typography>
      )}
      {stage.targetDays != null && stage.startedAt && (
        <Box sx={{ flex: 1, minWidth: 40, maxWidth: 120, height: 5, borderRadius: 99, bgcolor: alpha(hex, 0.15), overflow: 'hidden' }}>
          <Box sx={{ width: `${pct}%`, height: '100%', bgcolor: hex, borderRadius: 99 }} />
        </Box>
      )}
      <Box component="span" sx={{ px: 0.75, py: 0.15, borderRadius: 99, fontSize: 10.5, fontWeight: 800, color: hex, bgcolor: alpha(hex, 0.12), whiteSpace: 'nowrap' }}>{label}</Box>
    </Stack>
  );
}

/** The leg on the line between two dots (horizontal view): days and its state, full text on hover. */
function LegChip({ stage }) {
  if (!stage) return null;
  const [label, hex] = LEG_LOOK[stage.status] || LEG_LOOK.NOT_STARTED;
  const text = stage.startedAt ? `${days(stage.actualDays)}${stage.targetDays != null ? ` / ${days(stage.targetDays)}` : ''}` : label;
  const full = `${stage.label}: ${stage.startedAt ? `${days(stage.actualDays)}${stage.targetDays != null ? ` of ${days(stage.targetDays)}` : ''} · ` : ''}${label}`;
  return (
    <Tooltip title={full}>
      <Stack alignItems="center" sx={{ minWidth: 0, maxWidth: '100%' }}>
        <Typography sx={{ fontSize: 10.5, fontWeight: 750, color: 'text.secondary', maxWidth: '100%' }} noWrap>{stage.label}</Typography>
        <Box component="span" sx={{ mt: 0.25, px: 0.75, py: 0.1, borderRadius: 99, fontSize: 10.5, fontWeight: 850, color: hex, bgcolor: alpha(hex, 0.12), whiteSpace: 'nowrap' }}>{text}</Box>
      </Stack>
    </Tooltip>
  );
}

/** A link to the Routes page that works inside or outside a router. */
function RoutesLink({ to, children, ...rest }) {
  const inRouter = useInRouterContext();
  return inRouter ? <Button component={RouterLink} to={to} {...rest}>{children}</Button> : <Button href={to} {...rest}>{children}</Button>;
}

const same = (a, b) => Boolean(a && b) && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

/**
 * A trip with no route: nothing on it (leg allowances, charges, fuel plan,
 * costing) can apply. Say so, and let whoever may fix it pick a route (the
 * ones running the trip's own origin and destination first) or create one.
 */
function NoRoute({ data, onAssigned }) {
  const { toast } = useToast();
  const [routes, setRoutes] = useState(null);
  const [pick, setPick] = useState(null);
  const [saving, setSaving] = useState(false);
  const trip = data.trip || {};
  const from = trip.loadingPoint || trip.origin;
  const to = trip.offloadingPoint || trip.destination;

  useEffect(() => {
    if (!data.canAssignRoute) return undefined;
    let live = true;
    api.get('/fleet/routes', { _silent: true }).then(({ data: r }) => {
      if (!live) return;
      const list = (r.data || []).filter((x) => !trip.companyId || !x.companyId || x.companyId === trip.companyId);
      const fits = (x) => (same(x.origin, from) ? 1 : 0) + (same(x.destination, to) ? 1 : 0);
      setRoutes(list.map((x) => ({ ...x, fit: fits(x) })).sort((a, b) => b.fit - a.fit || String(a.name).localeCompare(String(b.name))));
    }).catch(() => { if (live) setRoutes([]); });
    return () => { live = false; };
  }, [data.canAssignRoute, trip.companyId, from, to]);
  // A route running exactly the trip's origin and destination is the obvious choice.
  useEffect(() => {
    if (routes && !pick) {
      const best = routes.find((x) => x.fit === 2);
      if (best) setPick(best);
    }
  }, [routes, pick]);

  const assign = async () => {
    if (!pick) return;
    setSaving(true);
    try {
      await api.patch(`/fleet/trips/${trip.id}`, { routeId: pick.id }, { _silent: true });
      toast.success(`Route ${pick.name} set on the trip`);
      onAssigned?.();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not set the route'); } finally { setSaving(false); }
  };
  const query = Object.fromEntries(Object.entries({ configure: '1', companyId: trip.companyId, origin: from, destination: to }).filter(([, v]) => v));
  const createUrl = `/fleet/routes?${new URLSearchParams(query)}`;
  const canFix = data.canAssignRoute || data.canManageRoutes;

  return (
    <Alert severity="warning" icon={<RouteIcon />} sx={{ mb: 1.25, borderRadius: '12px', '& .MuiAlert-message': { width: '100%' } }}>
      <Typography sx={{ fontWeight: 850, fontSize: 14 }}>This trip has no route</Typography>
      <Typography variant="body2" sx={{ mb: canFix ? 1.25 : 0 }}>
        Without a route, no leg allowances, road charges, fuel plan or planned days apply, so the trip cannot be late and is not costed{from && to ? ` (${from} → ${to})` : ''}.
        {canFix ? '' : ' Ask the transport coordinator or manager to set one.'}
      </Typography>
      {canFix && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
          {data.canAssignRoute && (
            <>
              <Autocomplete
                size="small"
                options={routes || []}
                loading={routes == null}
                value={pick}
                onChange={(_, v) => setPick(v)}
                getOptionLabel={(o) => o?.name || ''}
                isOptionEqualToValue={(o, v) => o.id === v.id}
                groupBy={(o) => (o.fit === 2 ? 'Same origin and destination' : o.fit === 1 ? 'Same origin or destination' : 'Other routes')}
                noOptionsText="No routes yet: create one"
                renderOption={(props, o) => (
                  <li {...props} key={o.id}>
                    <Stack>
                      <Typography variant="body2" fontWeight={700}>{o.name}</Typography>
                      {(o.origin || o.destination) && (
                        <Typography variant="caption" color="text.secondary">
                          {[o.origin, o.destination].filter(Boolean).join(' → ')}{o.distanceKm ? ` · ${Number(o.distanceKm).toLocaleString()} km` : ''}
                        </Typography>
                      )}
                    </Stack>
                  </li>
                )}
                renderInput={(params) => <TextField {...params} label="Route" placeholder="Search routes" sx={{ bgcolor: 'background.paper', borderRadius: '10px' }} />}
                sx={{ minWidth: { sm: 300 }, flex: { sm: '0 1 360px' } }}
              />
              <Button variant="contained" color="warning" disableElevation disabled={!pick || saving} onClick={assign} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, whiteSpace: 'nowrap' }}>
                {saving ? 'Saving…' : 'Set route'}
              </Button>
            </>
          )}
          {data.canManageRoutes && (
            <RoutesLink to={createUrl} startIcon={<AddRoadIcon />} color="warning" sx={{ textTransform: 'none', fontWeight: 800, whiteSpace: 'nowrap' }}>
              Create a new route
            </RoutesLink>
          )}
        </Stack>
      )}
    </Alert>
  );
}

const fmtT = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const diffText = (t, pct) => `${t > 0 ? '+' : t < 0 ? '−' : ''}${fmtT(Math.abs(t))} t${pct != null ? ` (${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct).toFixed(1)}%)` : ''}`;

/** Offloaded tonnes, with the difference from what was loaded as it is typed. */
export function OffloadTonnes({ loaded, value, onChange }) {
  const t = Number(String(value).replace(/,/g, ''));
  const has = t > 0 && loaded > 0;
  const diff = has ? Math.round((t - loaded) * 100) / 100 : null;
  const pct = has ? (diff / loaded) * 100 : null;
  const tone = !has ? 'text.secondary' : Math.abs(pct) < 0.5 ? 'success.main' : diff < 0 ? 'error.main' : 'warning.main';
  return (
    <Box>
      <TextField
        fullWidth required type="number" label="Tonnes offloaded" value={value} onChange={(e) => onChange(e.target.value)}
        inputProps={{ min: 0, step: '0.01' }}
        InputProps={{ endAdornment: <InputAdornment position="end">t</InputAdornment> }}
        helperText="Billed to the customer at the agreed rate"
      />
      <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
        <Box sx={{ flex: 1, p: 1, borderRadius: '10px', border: '1px solid', borderColor: 'divider' }}>
          <Typography variant="caption" color="text.secondary" fontWeight={700} display="block">Loaded</Typography>
          <Typography fontWeight={850}>{loaded > 0 ? `${fmtT(loaded)} t` : 'not recorded'}</Typography>
        </Box>
        <Box sx={{ flex: 1, p: 1, borderRadius: '10px', border: '1px solid', borderColor: has ? tone : 'divider' }}>
          <Typography variant="caption" color="text.secondary" fontWeight={700} display="block">Difference</Typography>
          <Typography fontWeight={850} color={tone}>{has ? (diff === 0 ? 'None' : diffText(diff, pct)) : '—'}</Typography>
        </Box>
      </Stack>
      {has && diff < 0 && <Typography variant="caption" color="error.main" display="block" sx={{ mt: 0.5 }}>{fmtT(Math.abs(diff))} t short of what was loaded.</Typography>}
    </Box>
  );
}

/** Tonnes under Loaded and Offloaded, with the difference once both are known. */
function TonnesLine({ trip, m }) {
  if (!m.at || !trip) return null;
  const loaded = Number(trip.loadedTonnes || 0);
  const off = Number(trip.offloadedTonnes || 0);
  if (m.key === 'LOADED' && loaded > 0) return <Typography sx={{ fontSize: 11, fontWeight: 800, color: 'text.secondary', lineHeight: 1.3 }}>{fmtT(loaded)} t loaded</Typography>;
  if (m.key !== 'OFFLOADED' || !(off > 0)) return null;
  const diff = loaded > 0 ? Math.round((off - loaded) * 100) / 100 : null;
  const pct = diff != null ? (diff / loaded) * 100 : null;
  const color = diff == null || Math.abs(pct) < 0.5 ? 'success.main' : diff < 0 ? 'error.main' : 'warning.main';
  return (
    <Typography sx={{ fontSize: 11, fontWeight: 800, lineHeight: 1.3 }}>
      {fmtT(off)} t offloaded{diff != null && <Box component="span" sx={{ color }}> · {diff === 0 ? 'no difference' : diffText(diff, pct)}</Box>}
    </Typography>
  );
}

export default function TripMilestones({ tripId, compact = false, onChanged, vertical = false }) {
  // Left to right on a wide screen; a top-to-bottom list on a phone.
  const narrow = useMediaQuery((t) => t.breakpoints.down('sm'));
  const across = !vertical && !narrow;
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null); // the milestone being recorded
  const [at, setAt] = useState('');
  const [note, setNote] = useState('');
  const [tonnes, setTonnes] = useState(''); // offloaded tonnes, when recording Offloaded offloads the shipment
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try { const { data: r } = await api.get(`/fleet/trips/${tripId}/timeline`, { _silent: true }); setData(r.data); setError(''); }
    catch (e) { setError(e.response?.data?.message || 'Could not load the trip dates'); }
  }, [tripId]);
  useEffect(() => { if (tripId) load(); }, [tripId, load]);

  const open = (m) => { setEditing(m); setAt(localInput(m.at || new Date())); setNote(''); setTonnes(''); };
  // Put a date and the shipment's status back in step: move it on from that date, or clear the date.
  const [fixing, setFixing] = useState(null);
  // The journey just started (shipment moved to in transit): ask about the driver's mileage.
  const mileage = useMileagePrompt();
  const fixMismatch = async (mm, clear) => {
    setFixing(mm.key);
    try {
      const { data: r } = await api.patch(`/fleet/trips/${tripId}/milestones`, { milestone: mm.key, at: clear ? null : mm.at, note: clear ? 'Recorded ahead of the shipment status' : 'Status brought in line with the recorded date' }, { _silent: true });
      toast.success(clear ? `${mm.label} cleared` : r.data?.movedTo ? `Shipment is now ${STATUS_WORD[r.data.movedTo] || r.data.movedTo}` : `${mm.label} kept`);
      if (r.data?.movedTo === 'IN_TRANSIT') mileage.ask(tripId);
      await load();
      onChanged?.();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not fix the date'); } finally { setFixing(null); }
  };
  const save = async (clear = false) => {
    setSaving(true);
    try {
      const offloadTonnes = !clear && editing.needsTonnes ? Number(String(tonnes).replace(/,/g, '')) : undefined;
      const { data: r } = await api.patch(`/fleet/trips/${tripId}/milestones`, { milestone: editing.key, at: clear ? null : new Date(at).toISOString(), note, offloadedTonnes: offloadTonnes }, { _silent: true });
      const off = r.data?.offload;
      toast.success(clear ? `${editing.label} cleared` : off
        ? `Offloaded ${fmtT(off.offloadedTonnes)} t${off.differenceTonnes != null ? ` · ${diffText(off.differenceTonnes, off.differencePct)} against loading` : ''}${off.revenue != null ? ` · revenue ${off.currency} ${Number(off.revenue).toLocaleString()}` : ''}`
        : `${editing.label} recorded`);
      if (off?.reviewRequired && off.reviewReason) toast.warning(off.reviewReason);
      if (r.data?.alerted) toast.warning(`That leg ran over its allowance — ${r.data.alerted} people notified`);
      if (r.data?.movedTo && !off) toast.success(`Shipment is now ${r.data.movedTo === 'IN_TRANSIT' ? 'in transit' : 'awaiting offload'}`);
      if (r.data?.movedTo === 'IN_TRANSIT') mileage.ask(tripId);
      setEditing(null);
      await load();
      onChanged?.();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not record the date'); }
    finally { setSaving(false); }
  };

  if (error) return <Alert severity="error" sx={{ borderRadius: '14px' }}>{error}</Alert>;
  if (!data) return <Skeleton variant="rounded" animation="wave" height={compact ? 260 : 340} sx={{ borderRadius: '18px' }} />;

  const milestones = data.milestones || [];
  const stageOf = (key) => (data.stages || []).find((s) => s.stage === key);
  const nextKey = milestones.find((m) => !m.at)?.key;

  return (
    <Box>
      {!compact && (
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1.25 }}>
          {[['Planned', data.plannedTatDays, '#4f46e5'], ['So far', data.actualTatDays, '#0891b2']].map(([label, v, hex]) => (
            <Box key={label} component="span" sx={{ px: 1, py: 0.35, borderRadius: 99, fontSize: 12, fontWeight: 800, color: hex, bgcolor: alpha(hex, 0.1) }}>{label} {days(v)}</Box>
          ))}
          {data.varianceDays != null && (
            <Box component="span" sx={{ px: 1, py: 0.35, borderRadius: 99, fontSize: 12, fontWeight: 800, color: data.varianceDays > 0 ? '#dc2626' : '#16a34a', bgcolor: alpha(data.varianceDays > 0 ? '#dc2626' : '#16a34a', 0.1) }}>
              {data.varianceDays > 0 ? `${days(data.varianceDays)} over plan` : 'Within plan'}
            </Box>
          )}
        </Stack>
      )}
      {!data.route && <NoRoute data={data} onAssigned={() => { load(); onChanged?.(); }} />}
      {(data.mismatches || []).map((mm) => (
        <Alert
          key={mm.key}
          severity="warning"
          sx={{ mb: 1.25, borderRadius: '12px', alignItems: 'center' }}
          action={(
            <Stack direction="row" spacing={0.75}>
              {mm.fix === 'MOVE' && data.canCorrect && (
                <Button size="small" variant="contained" color="warning" disableElevation disabled={fixing === mm.key} onClick={() => fixMismatch(mm, false)} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '8px', whiteSpace: 'nowrap' }}>
                  {mm.key === 'DEPARTED' ? 'Start the journey from that date' : 'Move it on from that date'}
                </Button>
              )}
              {data.canClear && (
                <Button size="small" color="warning" disabled={fixing === mm.key} onClick={() => fixMismatch(mm, true)} sx={{ textTransform: 'none', fontWeight: 800, whiteSpace: 'nowrap' }}>
                  Clear the date
                </Button>
              )}
            </Stack>
          )}
        >
          <b>{mm.label}</b> is recorded ({when(mm.at)}) but the shipment is still <b>{STATUS_WORD[mm.status] || mm.status}</b>.
          {mm.fix === 'MOVE' ? ' If it really happened, move the shipment on from that date; if not, clear the date.' : ' Clear the date, or record the steps before it first.'}
          {!data.canCorrect && !data.canClear ? ' Ask the transport coordinator or manager to fix it.' : ''}
        </Alert>
      ))}
      {data.route && !data.configured && (
        <Alert
          severity="info"
          sx={{ mb: 1.25, borderRadius: '12px', py: 0.25, alignItems: 'center' }}
          action={data.canManageRoutes ? (
            <RoutesLink to={`/fleet/routes?edit=${encodeURIComponent(data.route.id)}`} size="small" startIcon={<TuneIcon />} sx={{ textTransform: 'none', fontWeight: 800, whiteSpace: 'nowrap' }}>
              Set leg allowances
            </RoutesLink>
          ) : undefined}
        >
          No leg allowances are set for {data.route.name || 'this route'}, so no leg can be late yet.{data.canManageRoutes ? '' : ' Ask the transport manager to set them on the route.'}
        </Alert>
      )}

      {across && (
        <Box sx={{ overflowX: 'auto', pb: 0.5 }}>
          <Box sx={{ display: 'grid', gridTemplateColumns: `repeat(${milestones.length}, minmax(118px, 1fr))`, minWidth: milestones.length * 118 }}>
            {milestones.map((m, i) => {
              const done = Boolean(m.at);
              const isNext = m.key === nextKey;
              const leg = m.closes ? stageOf(m.closes) : null;
              const canEdit = data.canRecord && (!done || data.canCorrect);
              const line = (on) => ({ flex: 1, height: 2, bgcolor: on ? alpha('#16a34a', 0.55) : 'divider' });
              return (
                <Box key={m.key} sx={{ position: 'relative', minWidth: 0, px: 0.5 }}>
                  {/* the leg that ends here sits on the line, between this dot and the one before */}
                  <Box sx={{ height: 38, position: 'relative' }}>
                    {i > 0 && (
                      <Box sx={{ position: 'absolute', left: 0, top: 0, width: '100%', transform: 'translateX(-50%)', display: 'flex', justifyContent: 'center', px: 0.5 }}>
                        <LegChip stage={leg} />
                      </Box>
                    )}
                  </Box>
                  <Stack direction="row" alignItems="center" sx={{ mx: -0.5 }}>
                    <Box sx={i > 0 ? line(done) : { flex: 1 }} />
                    <Box sx={{
                      width: 28, height: 28, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center',
                      bgcolor: done ? '#16a34a' : isNext ? alpha('#4f46e5', 0.12) : 'background.paper',
                      border: '2px solid', borderColor: done ? '#16a34a' : isNext ? '#4f46e5' : 'divider', color: '#fff',
                      boxShadow: isNext ? `0 0 0 4px ${alpha('#4f46e5', 0.12)}` : 'none',
                    }}>
                      {done ? <CheckRoundedIcon sx={{ fontSize: 16 }} /> : <Typography sx={{ fontSize: 11, fontWeight: 900, color: isNext ? '#4f46e5' : 'text.disabled' }}>{i + 1}</Typography>}
                    </Box>
                    <Box sx={i < milestones.length - 1 ? line(Boolean(milestones[i + 1].at)) : { flex: 1 }} />
                  </Stack>
                  <Stack alignItems="center" sx={{ textAlign: 'center', mt: 0.75, minWidth: 0 }}>
                    <Typography sx={{ fontSize: 12.5, fontWeight: 850, lineHeight: 1.25, color: done || isNext ? 'text.primary' : 'text.secondary' }}>{m.label}</Typography>
                    <Typography sx={{ fontSize: 11, mt: 0.25, color: done ? 'text.primary' : 'text.disabled', fontWeight: done ? 650 : 500, lineHeight: 1.3 }}>
                      {done ? when(m.at) : 'Not recorded'}
                    </Typography>
                    {m.recorded?.by && (
                      <Typography sx={{ fontSize: 10.5, color: 'text.secondary', lineHeight: 1.3 }}>
                        by {m.recorded.by}{m.recorded.as ? ` (${ROLE_NAME[m.recorded.as] || m.recorded.as})` : ''}
                      </Typography>
                    )}
                    <TonnesLine trip={data.trip} m={m} />
                    {canEdit && m.blocked && (
                      <Tooltip title={m.blocked}>
                        <span>
                          <Button size="small" disabled startIcon={<EventAvailableIcon sx={{ fontSize: '16px !important' }} />} sx={{ mt: 0.6, borderRadius: '9px', textTransform: 'none', fontWeight: 800, fontSize: 12, py: 0.25, px: 1, minWidth: 0 }}>
                            Not yet
                          </Button>
                        </span>
                      </Tooltip>
                    )}
                    {canEdit && !m.blocked && (
                      <Button size="small" variant={isNext ? 'contained' : 'text'} disableElevation onClick={() => open(m)}
                        aria-label={done ? 'Correct this date' : 'Record this date'}
                        startIcon={done ? <EditCalendarIcon sx={{ fontSize: '16px !important' }} /> : <EventAvailableIcon sx={{ fontSize: '16px !important' }} />}
                        sx={{ mt: 0.6, borderRadius: '9px', textTransform: 'none', fontWeight: 800, fontSize: 12, py: 0.25, px: 1, minWidth: 0 }}>
                        {done ? 'Change' : 'Record'}
                      </Button>
                    )}
                  </Stack>
                </Box>
              );
            })}
          </Box>
        </Box>
      )}

      {!across && <Box>
        {milestones.map((m, i) => {
          const done = Boolean(m.at);
          const isNext = m.key === nextKey;
          const leg = m.closes ? stageOf(m.closes) : null;
          const canEdit = data.canRecord && (!done || data.canCorrect);
          return (
            <Box key={m.key}>
              {i > 0 && (
                <Box sx={{ display: 'flex', gap: 1.5 }}>
                  <Box sx={{ width: 26, display: 'flex', justifyContent: 'center' }}><Box sx={{ width: 2, bgcolor: done ? alpha('#16a34a', 0.5) : 'divider' }} /></Box>
                  <Box sx={{ flex: 1, minWidth: 0 }}><Leg stage={leg} /></Box>
                </Box>
              )}
              <Stack direction="row" spacing={1.5} alignItems="center" sx={{ py: 0.4 }}>
                <Box sx={{
                  width: 26, height: 26, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center',
                  bgcolor: done ? '#16a34a' : isNext ? alpha('#4f46e5', 0.12) : 'background.paper',
                  border: '2px solid', borderColor: done ? '#16a34a' : isNext ? '#4f46e5' : 'divider', color: '#fff',
                  boxShadow: isNext ? `0 0 0 4px ${alpha('#4f46e5', 0.12)}` : 'none',
                }}>
                  {done ? <CheckRoundedIcon sx={{ fontSize: 16 }} /> : <Typography sx={{ fontSize: 11, fontWeight: 900, color: isNext ? '#4f46e5' : 'text.disabled' }}>{i + 1}</Typography>}
                </Box>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontSize: 13.5, fontWeight: 850, color: done || isNext ? 'text.primary' : 'text.secondary' }}>{m.label}</Typography>
                  <Typography sx={{ fontSize: 12, color: done ? 'text.primary' : 'text.disabled', fontWeight: done ? 650 : 500 }} noWrap>
                    {done ? when(m.at) : 'Not recorded'}
                    {m.recorded?.by && <Box component="span" sx={{ color: 'text.secondary', fontWeight: 500 }}> · by {m.recorded.by}{m.recorded.as ? ` (${ROLE_NAME[m.recorded.as] || m.recorded.as})` : ''}</Box>}
                  </Typography>
                  <TonnesLine trip={data.trip} m={m} />
                </Box>
                {canEdit && m.blocked && (
                  <Tooltip title={m.blocked}>
                    <span><Button size="small" disabled startIcon={<EventAvailableIcon />} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, flexShrink: 0 }}>Not yet</Button></span>
                  </Tooltip>
                )}
                {canEdit && !m.blocked && (
                  <Tooltip title={done ? 'Correct this date' : 'Record this date'}>
                    <Button size="small" variant={isNext ? 'contained' : 'text'} disableElevation onClick={() => open(m)}
                      startIcon={done ? <EditCalendarIcon /> : <EventAvailableIcon />}
                      sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, flexShrink: 0 }}>
                      {done ? 'Change' : isNext ? 'Record' : 'Record'}
                    </Button>
                  </Tooltip>
                )}
              </Stack>
            </Box>
          );
        })}
      </Box>}

      <Dialog open={Boolean(editing)} onClose={() => !saving && setEditing(null)} fullWidth maxWidth="xs" PaperProps={{ sx: { borderRadius: '20px' } }}>
        {editing && (
          <>
            <DialogTitle sx={{ fontWeight: 900 }}>{editing.at ? 'Correct' : 'Record'}: {editing.label}</DialogTitle>
            <DialogContent dividers>
              <Stack spacing={2}>
                <TextField type="datetime-local" label="When" value={at} onChange={(e) => setAt(e.target.value)} InputLabelProps={{ shrink: true }}
                  inputProps={{ max: localInput(new Date()) }} helperText="Use the real time it happened — earlier today or days ago is fine." />
                {editing.needsTonnes && (
                  <OffloadTonnes loaded={data.trip?.loadedTonnes} value={tonnes} onChange={setTonnes} />
                )}
                <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} placeholder="e.g. no network at the border; recorded on return" />
              </Stack>
            </DialogContent>
            <DialogActions sx={{ px: 2.5, py: 1.5 }}>
              {editing.at && data.canClear && <Button color="error" onClick={() => save(true)} disabled={saving} sx={{ mr: 'auto', textTransform: 'none', fontWeight: 750 }}>Clear date</Button>}
              <Button onClick={() => setEditing(null)} disabled={saving} sx={{ textTransform: 'none' }}>Cancel</Button>
              <Button variant="contained" disableElevation onClick={() => save(false)} disabled={saving || !at || (editing.needsTonnes && !(Number(String(tonnes).replace(/,/g, '')) > 0))} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>{saving ? 'Saving…' : editing.needsTonnes ? 'Record offloading' : 'Save'}</Button>
            </DialogActions>
          </>
        )}
      </Dialog>
      {mileage.prompt}
    </Box>
  );
}
