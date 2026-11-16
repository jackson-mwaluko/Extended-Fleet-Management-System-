/*
 * My Truck Overstay (Transport Coordinator).
 *
 * One story per delay. The route clock (a safari past its route's allowed
 * days, the same figure the general Trip Overstay page uses) sits beside what
 * the driver explained and what the TC recorded on the register. The TC can
 * accept or return the driver's explanation here, and record the reason for a
 * delay in one click from the trip it belongs to.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Autocomplete, Box, Button, ButtonBase, CircularProgress, Dialog, DialogActions, DialogContent, IconButton, InputAdornment,
  Skeleton, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import HourglassTopIcon from '@mui/icons-material/HourglassTopOutlined';
import AddIcon from '@mui/icons-material/AddOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import CloseIcon from '@mui/icons-material/Close';
import FlagIcon from '@mui/icons-material/FlagOutlined';
import UploadIcon from '@mui/icons-material/UploadOutlined';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import PauseCircleIcon from '@mui/icons-material/PauseCircleOutline';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import StorefrontIcon from '@mui/icons-material/StorefrontOutlined';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import RateReviewIcon from '@mui/icons-material/RateReviewOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import EventIcon from '@mui/icons-material/EventOutlined';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pageSx } from './_ui.jsx';
import { pretty } from './_shared.js';
import ReasonDialog from '../../components/common/ReasonDialog.jsx';
import { useBrand } from '../../theme/brand.js';

export const TYPES = {
  BORDER: { label: 'Border', icon: FlagIcon, color: '#d97706' },
  LOADING: { label: 'Loading', icon: UploadIcon, color: '#0891b2' },
  DESTINATION: { label: 'Destination', icon: PlaceIcon, color: '#7c3aed' },
  OFFLOADING: { label: 'Offloading', icon: DownloadIcon, color: '#2563eb' },
  WORKSHOP: { label: 'Workshop', icon: BuildIcon, color: '#64748b' },
  IDLE_NO_MOVEMENT: { label: 'No movement', icon: PauseCircleIcon, color: '#dc2626' },
  DOCUMENTS: { label: 'Documents', icon: DescriptionIcon, color: '#0d9488' },
  CUSTOMER_DELAY: { label: 'Customer delay', icon: StorefrontIcon, color: '#db2777' },
  OTHER: { label: 'Other', icon: MoreHorizIcon, color: '#475569' },
};
const REASON_HINTS = ['Waiting for customs clearance', 'Waiting to load', 'Waiting to offload', 'Documents not ready', 'Truck breakdown', 'Driver unavailable'];
/** A delay reason the driver gave, guessed into a register type. Exported for the tests. */
export const typeForReason = (reason) => ({ BORDER_DELAY: 'BORDER', CUSTOMS_DELAY: 'BORDER', OFFLOADING_DELAY: 'OFFLOADING', CLIENT_DELAY: 'CUSTOMER_DELAY', DOCUMENTATION_DELAY: 'DOCUMENTS', MECHANICAL_BREAKDOWN: 'WORKSHOP', TYRE_FAILURE: 'WORKSHOP' })[reason] || 'OTHER';
const nowLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const empty = () => ({ vehicleId: '', tripId: '', category: 'BORDER', location: '', startedAt: nowLocal(), expectedClearAt: '', reason: '', notes: '' });
const fieldSx = { '& .MuiOutlinedInput-root': { borderRadius: '12px' } };

/** "3 days 4 h" since a moment. Exported for the tests. */
export function durationSince(from, now = new Date()) {
  const ms = Math.max(0, now - new Date(from));
  const d = Math.floor(ms / 864e5);
  const h = Math.floor((ms % 864e5) / 36e5);
  if (d) return `${d} day${d === 1 ? '' : 's'}${h ? ` ${h} h` : ''}`;
  return h ? `${h} h` : 'under an hour';
}
/** BORDER_DELAY → "Border delay". */
const niceReason = (r) => { const t = String(r || 'Other').replace(/_/g, ' ').toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
const fmt = (v) => (v ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const REVIEW = { PENDING_REVIEW: ['Waiting for your review', '#d97706'], ACCEPTED: ['Accepted', '#16a34a'], RETURNED: ['Returned to driver', '#dc2626'] };

function Pill({ label, color }) {
  return <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.35, borderRadius: 99, fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap', color, bgcolor: alpha(color, 0.11) }}>{label}</Box>;
}

export default function TcOverstay() {
  const B = useBrand();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('NOW');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(empty);
  const [saving, setSaving] = useState(false);
  const [resolveRow, setResolveRow] = useState(null);
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [returning, setReturning] = useState(null);
  const [busyTrip, setBusyTrip] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try { const r = await api.get('/fleet/my-fleet/overstay-records'); setData(r.data?.data || null); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not load overstay register'); }
    finally { setLoading(false); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  const trucks = data?.trucks || [];
  const detected = useMemo(() => [...(data?.detected || [])].sort((a, b) => (b.overstay.status === 'OVERSTAY') - (a.overstay.status === 'OVERSTAY') || b.overstay.daysOverstay - a.overstay.daysOverstay), [data]);
  const records = data?.records || [];
  const openRows = records.filter((r) => r.status === 'OPEN');
  const closedRows = records.filter((r) => r.status !== 'OPEN');
  const summary = data?.summary || {};
  const selectedTruck = trucks.find((x) => x.id === form.vehicleId);
  const activeTrip = detected.find((x) => x.vehicleId === form.vehicleId) || null;
  useEffect(() => { if (form.vehicleId && !form.tripId && activeTrip?.tripId) setForm((f) => ({ ...f, tripId: activeTrip.tripId })); }, [form.vehicleId, form.tripId, activeTrip]);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const openAdd = (preset = {}) => { setForm({ ...empty(), ...preset }); setOpen(true); };
  const submit = async () => {
    if (!form.vehicleId) return toast.error('Pick a truck');
    if (!form.reason.trim()) return toast.error('Say why the truck is held up');
    setSaving(true);
    try {
      await api.post('/fleet/my-fleet/overstay-records', { ...form, tripId: form.tripId || undefined, startedAt: form.startedAt || undefined, expectedClearAt: form.expectedClearAt || undefined }, { _silent: true });
      toast.success('Overstay recorded'); setOpen(false); setForm(empty()); await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not add overstay record'); } finally { setSaving(false); }
  };
  const resolve = async () => {
    if (!resolveRow) return;
    setSaving(true);
    try { await api.post(`/fleet/my-fleet/overstay-records/${resolveRow.id}/resolve`, { resolutionNotes }, { _silent: true }); toast.success(`${resolveRow.truck} cleared`); setResolveRow(null); setResolutionNotes(''); await load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not resolve overstay'); } finally { setSaving(false); }
  };
  // The driver's explanation of a route overstay: the same review as on the general Trip Overstay page.
  const review = async (row, action, note) => {
    setBusyTrip(row.tripId);
    try { await api.post(`/fleet/trips/${row.tripId}/overstay-review`, { action, note }, { _silent: true }); toast.success(action === 'ACCEPT' ? 'Explanation accepted' : 'Returned to the driver'); await load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not save the review'); } finally { setBusyTrip(null); }
  };

  const pill = { borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 42, px: 1.75, whiteSpace: 'nowrap', bgcolor: 'background.paper', color: 'text.primary', boxShadow: '0 8px 18px -12px rgba(30,27,75,.6)', '&:hover': { bgcolor: B.mist } };
  const overNow = summary.detected || 0;
  const tiles = [
    ['NOW', 'Over route time', overNow, HourglassTopIcon, '#dc2626'],
    ['NOW', 'Approaching', summary.approaching || 0, WarningIcon, '#d97706'],
    ['NOW', 'To review', summary.awaitingReview || 0, RateReviewIcon, B.mid],
    ['OPEN', 'Open records', openRows.length, FlagIcon, B.main],
    ['RESOLVED', 'Resolved', closedRows.length, CheckCircleIcon, '#16a34a'],
  ];
  const tabs = [['NOW', `Route overstay (${detected.length})`, RouteIcon], ['OPEN', `Open register (${openRows.length})`, FlagIcon], ['RESOLVED', `Resolved (${closedRows.length})`, CheckCircleIcon]];

  const detectedCard = (r) => {
    const os = r.overstay;
    const over = os.status === 'OVERSTAY';
    const c = over ? '#dc2626' : '#d97706';
    const pct = os.overstayDays ? Math.min(100, Math.round((os.daysElapsed / os.overstayDays) * 100)) : 0;
    const rv = REVIEW[os.reviewStatus];
    const rec = (r.records || [])[0];
    return (
      <Box key={r.tripId} sx={{ p: 2, borderRadius: '20px', bgcolor: 'background.paper', border: '1.5px solid', borderColor: alpha(c, 0.35), boxShadow: `0 16px 32px -28px ${c}`, display: 'flex', flexDirection: 'column', gap: 1.4 }}>
        <Stack direction="row" spacing={1.25} alignItems="center">
          <Box sx={{ width: 44, height: 44, borderRadius: '13px', display: 'grid', placeItems: 'center', color: c, bgcolor: alpha(c, 0.1), flexShrink: 0 }}><LocalShippingIcon /></Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: 18, fontWeight: 900 }} noWrap>{r.truck}</Typography>
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }} noWrap>{r.tripNumber} · {r.route}</Typography>
          </Box>
          <Pill label={over ? `${os.daysOverstay || 0} day${os.daysOverstay === 1 ? '' : 's'} over` : `${os.daysRemaining} day${os.daysRemaining === 1 ? '' : 's'} left`} color={c} />
        </Stack>
        <Box>
          <Stack direction="row" justifyContent="space-between"><Typography sx={{ fontSize: 12.5, fontWeight: 700 }}>Day {os.daysElapsed} of {os.overstayDays} allowed</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Limit {fmt(os.overstayDeadline)}</Typography></Stack>
          <Box sx={{ mt: 0.5, height: 8, borderRadius: 99, bgcolor: alpha(c, 0.12), overflow: 'hidden' }}><Box sx={{ width: `${pct}%`, height: '100%', borderRadius: 99, bgcolor: c }} /></Box>
        </Box>

        {/* What the driver said */}
        <Box sx={{ p: 1.25, borderRadius: '14px', bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
            <Typography sx={{ fontSize: 12, fontWeight: 800, color: 'text.secondary' }}>Driver{r.driverName ? ` · ${r.driverName}` : ''}</Typography>
            {rv && <Pill label={rv[0]} color={rv[1]} />}
          </Stack>
          {os.explanation ? (
            <>
              <Typography sx={{ fontSize: 13, fontWeight: 800, mt: 0.4 }}>{niceReason(os.reason)}</Typography>
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }} title={os.explanation}>{os.explanation}</Typography>
            </>
          ) : <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.4 }}>The driver has not explained the delay yet.</Typography>}
          {os.reviewStatus === 'PENDING_REVIEW' && (
            <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
              <Button size="small" variant="contained" color="success" disableElevation disabled={busyTrip === r.tripId} onClick={() => review(r, 'ACCEPT')} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>Accept</Button>
              <Button size="small" variant="outlined" color="error" disabled={busyTrip === r.tripId} onClick={() => setReturning(r)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>Return</Button>
            </Stack>
          )}
        </Box>

        {/* What I recorded */}
        {rec ? (
          <Stack direction="row" spacing={1} alignItems="center" sx={{ p: 1.1, borderRadius: '14px', bgcolor: alpha(B.main, 0.06) }}>
            {(() => { const T = TYPES[rec.category] || TYPES.OTHER; return <T.icon sx={{ color: T.color }} />; })()}
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 12, fontWeight: 800, color: B.main }}>On your register · {(TYPES[rec.category] || TYPES.OTHER).label}</Typography>
              <Typography sx={{ fontSize: 12.5 }} noWrap title={rec.reason}>{rec.reason}{rec.location ? ` · ${rec.location}` : ''}</Typography>
            </Box>
          </Stack>
        ) : (
          <Button variant="outlined" startIcon={<AddIcon />} onClick={() => openAdd({ vehicleId: r.vehicleId, tripId: r.tripId, category: typeForReason(os.reason), reason: os.explanation || '' })}
            sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, borderStyle: 'dashed', color: B.main, borderColor: alpha(B.main, 0.4) }}>
            Record the reason on my register
          </Button>
        )}
        <Button size="small" onClick={() => navigate(`/fleet/trips/${r.tripId}/timeline`)} sx={{ alignSelf: 'flex-start', textTransform: 'none', fontWeight: 750 }}>See the trip's dates</Button>
      </Box>
    );
  };

  const recordCard = (r, resolved) => {
    const T = TYPES[r.category] || TYPES.OTHER;
    const late = !resolved && r.expectedClearAt && new Date(r.expectedClearAt) < new Date();
    return (
      <Box key={r.id} sx={{ p: 2, borderRadius: '20px', bgcolor: 'background.paper', border: '1.5px solid', borderColor: late ? alpha('#dc2626', 0.4) : 'divider', display: 'flex', flexDirection: 'column', gap: 1.2, opacity: resolved ? 0.92 : 1 }}>
        <Stack direction="row" spacing={1.25} alignItems="center">
          <Box sx={{ width: 44, height: 44, borderRadius: '13px', display: 'grid', placeItems: 'center', color: T.color, bgcolor: alpha(T.color, 0.1), flexShrink: 0 }}><T.icon /></Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: 18, fontWeight: 900 }} noWrap>{r.truck}{r.trailer && r.trailer !== '—' ? <Box component="span" sx={{ fontSize: 13, fontWeight: 650, color: 'text.secondary' }}> · {r.trailer}</Box> : null}</Typography>
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }} noWrap>{T.label}{r.location ? ` · ${r.location}` : ''}</Typography>
          </Box>
          <Pill label={resolved ? 'Resolved' : late ? 'Past expected clear' : `Held ${durationSince(r.startedAt)}`} color={resolved ? '#16a34a' : late ? '#dc2626' : '#d97706'} />
        </Stack>
        <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>{r.reason}</Typography>
        {r.notes && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{r.notes}</Typography>}
        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
          <Box sx={{ p: 1, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }}><Typography sx={{ fontSize: 11, color: 'text.secondary' }}>Started</Typography><Typography sx={{ fontSize: 13, fontWeight: 800 }}>{fmt(r.startedAt)}</Typography></Box>
          <Box sx={{ p: 1, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }}><Typography sx={{ fontSize: 11, color: 'text.secondary' }}>{resolved ? 'Resolved' : 'Expected clear'}</Typography><Typography sx={{ fontSize: 13, fontWeight: 800, color: late ? 'error.main' : 'text.primary' }}>{fmt(resolved ? r.resolvedAt : r.expectedClearAt)}</Typography></Box>
        </Box>
        {resolved && r.resolutionNotes && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Cleared: {r.resolutionNotes}</Typography>}
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 'auto' }}>
          {r.trip && <Box component="span" sx={{ px: 1, py: 0.35, borderRadius: 99, fontSize: 12, fontWeight: 800, color: B.main, bgcolor: alpha(B.main, 0.08) }}>Safari {r.trip.number}</Box>}
          {!resolved && <Button size="small" variant="contained" color="success" disableElevation startIcon={<CheckCircleIcon />} onClick={() => { setResolveRow(r); setResolutionNotes(''); }} sx={{ ml: 'auto', borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>Mark cleared</Button>}
        </Stack>
      </Box>
    );
  };

  const grid = { display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', xl: 'repeat(3, minmax(0,1fr))' } };
  const emptyBox = (title, text) => (
    <Stack alignItems="center" spacing={1} sx={{ py: 6, px: 2, textAlign: 'center', borderRadius: '22px', bgcolor: 'background.paper', border: '1px dashed', borderColor: 'divider' }}>
      <Box sx={{ width: 62, height: 62, borderRadius: '20px', display: 'grid', placeItems: 'center', color: '#16a34a', bgcolor: alpha('#16a34a', 0.1) }}><CheckCircleIcon sx={{ fontSize: 32 }} /></Box>
      <Typography sx={{ fontWeight: 900, fontSize: 17 }}>{title}</Typography>
      <Typography sx={{ fontSize: 13.5, color: 'text.secondary', maxWidth: 460 }}>{text}</Typography>
    </Stack>
  );

  return (
    <Box sx={pageSx}>
      {/* ── Banner ── */}
      <Box sx={{ position: 'relative', overflow: 'hidden', mb: 1.75, px: { xs: 2, md: 2.5 }, py: { xs: 2, md: 2.25 }, borderRadius: '24px', color: '#fff', background: `linear-gradient(110deg, ${B.deep} 0%, ${B.main} 38%, ${B.mid} 62%, ${B.light} 100%)`, boxShadow: '0 22px 44px -30px rgba(76,29,149,.8)' }}>
        <HourglassTopIcon aria-hidden sx={{ display: { xs: 'none', md: 'block' }, position: 'absolute', right: { md: 300 }, top: -16, fontSize: 160, opacity: 0.1, transform: 'rotate(14deg)' }} />
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ position: 'relative' }}>
          <Stack direction="row" spacing={2} alignItems="center" sx={{ minWidth: 0 }}>
            <Box sx={{ width: 62, height: 62, borderRadius: '18px', display: 'grid', placeItems: 'center', bgcolor: 'rgba(255,255,255,.18)', border: '1px solid rgba(255,255,255,.25)', flexShrink: 0 }}><HourglassTopIcon sx={{ fontSize: 32 }} /></Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography component="h1" sx={{ fontSize: { xs: 24, md: 30 }, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.1 }}>My Truck Overstay</Typography>
              <Typography sx={{ fontSize: 14.5, opacity: 0.88, mt: 0.25 }}>
                {loading && !data ? 'Loading…' : overNow || openRows.length ? `${overNow} over route time · ${openRows.length} open on your register` : 'None of your trucks is held up.'}
              </Typography>
            </Box>
          </Stack>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Tooltip title="Refresh"><IconButton aria-label="Refresh overstay" onClick={load} disabled={loading} sx={{ ...pill, px: 0, width: 42 }}><RefreshIcon fontSize="small" /></IconButton></Tooltip>
            <Button startIcon={<AddIcon />} onClick={() => openAdd()} sx={{ ...pill, color: '#fff', bgcolor: B.main, border: '2px solid rgba(255,255,255,.85)', '&:hover': { bgcolor: B.dark } }}>Add Overstay Record</Button>
          </Stack>
        </Stack>
      </Box>

      {/* ── Five figures ── */}
      <Box sx={{ display: 'grid', gap: 1.25, mb: 1.75, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0,1fr))', lg: 'repeat(5, minmax(0,1fr))' } }}>
        {tiles.map(([key, label, value, Icon, color]) => (
          <ButtonBase key={label} onClick={() => setTab(key)} sx={{ justifyContent: 'flex-start', gap: 1.5, p: 1.5, borderRadius: '18px', textAlign: 'left', minWidth: 0, background: `linear-gradient(135deg, ${alpha(color, 0.09)}, ${alpha(color, 0.02)})`, border: '1.5px solid', borderColor: tab === key && value ? alpha(color, 0.6) : alpha(color, 0.15), transition: 'transform .15s', '&:hover': { transform: 'translateY(-2px)' } }}>
            <Box sx={{ width: 50, height: 50, borderRadius: '15px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.13), flexShrink: 0 }}><Icon sx={{ fontSize: 27 }} /></Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 26, fontWeight: 900, lineHeight: 1.05 }}>{loading && !data ? '—' : value}</Typography>
              <Typography sx={{ fontSize: 13, fontWeight: 800 }} noWrap>{label}</Typography>
            </Box>
          </ButtonBase>
        ))}
      </Box>

      {/* ── Tabs ── */}
      <Stack direction="row" spacing={1} sx={{ overflowX: 'auto', pb: 0.5, mb: 1.5 }}>
        {tabs.map(([k, label, Icon]) => {
          const on = tab === k;
          return <ButtonBase key={k} onClick={() => setTab(k)} aria-pressed={on} sx={{ flexShrink: 0, gap: 0.9, px: 1.75, height: 42, borderRadius: 99, fontSize: 14, fontWeight: 800, border: '1px solid', borderColor: on ? B.main : 'divider', bgcolor: on ? B.main : 'background.paper', color: on ? '#fff' : 'text.primary', boxShadow: on ? `0 10px 20px -12px ${B.main}` : 'none' }}><Icon sx={{ fontSize: 19 }} />{label}</ButtonBase>;
        })}
      </Stack>

      {loading && !data ? (
        <Box sx={grid}>{[0, 1, 2].map((k) => <Skeleton key={k} variant="rounded" height={280} animation="wave" sx={{ borderRadius: '20px' }} />)}</Box>
      ) : tab === 'NOW' ? (
        detected.length ? <Box sx={grid}>{detected.map(detectedCard)}</Box>
          : emptyBox('No truck is over its route time', 'When a safari passes the days its route allows (or is about to), it shows here with the driver\'s explanation, so you can review it and record the reason.')
      ) : tab === 'OPEN' ? (
        openRows.length ? <Box sx={grid}>{openRows.map((r) => recordCard(r, false))}</Box>
          : emptyBox('Nothing open on your register', 'Record a delay when one of your trucks is held at a border, loading point, destination, offloading point, workshop or anywhere else.')
      ) : (
        closedRows.length ? <Box sx={grid}>{closedRows.map((r) => recordCard(r, true))}</Box>
          : emptyBox('No resolved records yet', 'Records you mark as cleared are kept here.')
      )}

      {/* ── Add a record ── */}
      <Dialog open={open} onClose={() => !saving && setOpen(false)} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: '24px', overflow: 'hidden' } }}>
        <Box sx={{ position: 'relative', px: 3, py: 2.25, color: '#fff', background: `linear-gradient(110deg, ${B.deep}, ${B.mid})` }}>
          <IconButton aria-label="Close" onClick={() => setOpen(false)} disabled={saving} sx={{ position: 'absolute', top: 12, right: 12, color: '#fff' }}><CloseIcon /></IconButton>
          <Stack direction="row" spacing={1.5} alignItems="center">
            <Box sx={{ width: 50, height: 50, borderRadius: '15px', display: 'grid', placeItems: 'center', bgcolor: 'rgba(255,255,255,.18)' }}><HourglassTopIcon /></Box>
            <Box><Typography sx={{ fontSize: 21, fontWeight: 900 }}>Add overstay record</Typography><Typography sx={{ fontSize: 13.5, opacity: 0.85 }}>Only your trucks can be picked. If the truck is on a safari, it is linked automatically.</Typography></Box>
          </Stack>
        </Box>
        <DialogContent sx={{ p: { xs: 2, md: 3 } }}>
          <Stack spacing={2.25}>
            <Autocomplete
              options={trucks} value={selectedTruck || null}
              onChange={(_e, t) => setForm((f) => ({ ...f, vehicleId: t?.id || '', tripId: '' }))}
              getOptionLabel={(t) => t?.registrationNumber || ''} isOptionEqualToValue={(a, b) => a.id === b.id}
              filterOptions={(opts, { inputValue }) => { const q = inputValue.toLowerCase().replace(/\s+/g, ''); if (!q) return opts; return opts.filter((t) => [t.registrationNumber, t.trailer, t.driverName].some((v) => String(v || '').toLowerCase().replace(/\s+/g, '').includes(q))); }}
              renderOption={(props, t) => <li {...props} key={t.id}><Stack><Typography sx={{ fontWeight: 800, fontSize: 14 }}>{t.registrationNumber}{t.trailer ? ` · ${t.trailer}` : ''}</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{t.driverName || 'No driver assigned'}</Typography></Stack></li>}
              noOptionsText="No truck, trailer or driver matches"
              renderInput={(params) => <TextField {...params} label="Truck" placeholder="Search truck, trailer or driver…" sx={fieldSx} InputProps={{ ...params.InputProps, startAdornment: (<><LocalShippingIcon fontSize="small" sx={{ ml: 0.5, mr: 0.5, color: B.main }} />{params.InputProps.startAdornment}</>) }} />}
            />
            {selectedTruck && activeTrip && (
              <Stack direction="row" spacing={1} alignItems="center" sx={{ p: 1.1, borderRadius: '12px', bgcolor: alpha('#16a34a', 0.08) }}>
                <RouteIcon sx={{ color: '#16a34a' }} /><Typography sx={{ fontSize: 13, fontWeight: 700 }}>Linked to safari {activeTrip.tripNumber} · {activeTrip.route}</Typography>
              </Stack>
            )}
            <Box>
              <Typography sx={{ fontSize: 13, fontWeight: 800, mb: 1 }}>Where is it held up?</Typography>
              <Box sx={{ display: 'grid', gap: 0.9, gridTemplateColumns: { xs: 'repeat(3, minmax(0,1fr))', sm: 'repeat(5, minmax(0,1fr))' } }} role="radiogroup" aria-label="Overstay type">
                {Object.entries(TYPES).map(([k, T]) => {
                  const on = form.category === k;
                  return <ButtonBase key={k} role="radio" aria-checked={on} onClick={() => set({ category: k })} sx={{ flexDirection: 'column', gap: 0.4, py: 1.1, borderRadius: '14px', fontSize: 12, fontWeight: 800, border: '1.5px solid', borderColor: on ? T.color : 'divider', color: on ? T.color : 'text.primary', bgcolor: on ? alpha(T.color, 0.07) : 'transparent' }}><T.icon sx={{ fontSize: 22, color: T.color }} />{T.label}</ButtonBase>;
                })}
              </Box>
            </Box>
            <TextField label="Location" value={form.location} onChange={(e) => set({ location: e.target.value })} placeholder="e.g. Tunduma border" sx={fieldSx} InputProps={{ startAdornment: <InputAdornment position="start"><PlaceIcon fontSize="small" /></InputAdornment> }} />
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              <TextField type="datetime-local" label="Held since" InputLabelProps={{ shrink: true }} value={form.startedAt} onChange={(e) => set({ startedAt: e.target.value })} sx={fieldSx} InputProps={{ startAdornment: <InputAdornment position="start"><EventIcon fontSize="small" /></InputAdornment> }} />
              <TextField type="datetime-local" label="Expected to clear" InputLabelProps={{ shrink: true }} value={form.expectedClearAt} onChange={(e) => set({ expectedClearAt: e.target.value })} inputProps={{ min: form.startedAt || undefined }} sx={fieldSx} />
            </Box>
            <Box>
              <TextField fullWidth required label="Why is it held up?" value={form.reason} onChange={(e) => set({ reason: e.target.value })} sx={fieldSx} />
              <Stack direction="row" spacing={0.6} flexWrap="wrap" useFlexGap sx={{ mt: 0.9 }}>
                {REASON_HINTS.map((h) => <ButtonBase key={h} onClick={() => set({ reason: h })} sx={{ px: 1.1, py: 0.45, borderRadius: 99, fontSize: 12, fontWeight: 750, border: '1px solid', borderColor: form.reason === h ? B.main : 'divider', color: form.reason === h ? B.main : 'text.secondary' }}>{h}</ButtonBase>)}
              </Stack>
            </Box>
            <TextField multiline minRows={2} label="Follow-up notes (optional)" value={form.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Who you spoke to, what is being done" sx={fieldSx} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 1.75, borderTop: '1px solid', borderColor: 'divider' }}>
          <Button onClick={() => setOpen(false)} disabled={saving} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
          <Button variant="contained" disableElevation disabled={saving || !form.vehicleId || !form.reason.trim()} onClick={submit} startIcon={saving ? <CircularProgress size={14} color="inherit" /> : <AddIcon />} sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 800, bgcolor: B.main, '&:hover': { bgcolor: B.dark } }}>{saving ? 'Saving…' : 'Add record'}</Button>
        </DialogActions>
      </Dialog>

      {/* ── Mark cleared ── */}
      <Dialog open={!!resolveRow} onClose={() => !saving && setResolveRow(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '22px' } }}>
        <DialogContent sx={{ pt: 3 }}>
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.5 }}>
            <Box sx={{ width: 44, height: 44, borderRadius: '13px', display: 'grid', placeItems: 'center', color: '#16a34a', bgcolor: alpha('#16a34a', 0.1) }}><CheckCircleIcon /></Box>
            <Box><Typography sx={{ fontSize: 18, fontWeight: 900 }}>Truck cleared</Typography><Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{resolveRow?.truck} · {pretty(resolveRow?.category)}</Typography></Box>
          </Stack>
          <TextField autoFocus fullWidth multiline minRows={3} label="What cleared the delay?" value={resolutionNotes} onChange={(e) => setResolutionNotes(e.target.value)} sx={fieldSx} />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setResolveRow(null)} disabled={saving} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
          <Button variant="contained" color="success" disableElevation disabled={saving} onClick={resolve} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>{saving ? 'Saving…' : 'Mark cleared'}</Button>
        </DialogActions>
      </Dialog>

      <ReasonDialog
        open={!!returning}
        title="Return the explanation"
        description={returning ? `${returning.truck} · ${returning.tripNumber}. Tell the driver what to clarify; they are notified.` : undefined}
        label="What should the driver clarify?"
        confirmLabel="Return to driver"
        loading={busyTrip === returning?.tripId}
        onCancel={() => setReturning(null)}
        onConfirm={async (note) => { const r = returning; setReturning(null); await review(r, 'RETURN', note); }}
      />
    </Box>
  );
}
