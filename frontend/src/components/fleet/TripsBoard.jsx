/*
 * Journeys → Trips: every trip — what it carries, for whom, on which truck,
 * and how far along it is.
 *
 * Top: five figures (total, active, completed, delayed, planned), a banner to
 * start a trip, trips by status and trips started over the last seven days.
 * Then the trips — tabs, filters, a table — beside the trip picked: its
 * overview, progress and truck, with what can be done about it.
 *
 * Presentational: the page owns loading and the dialogs (new trip, trip
 * detail with its status changes, proof of delivery, cancel) and hands in what
 * to call. The grid button shows the page's by-route view instead of the list.
 */
import { useMemo, useState } from 'react';
import {
  Box, Button, ButtonBase, Chip, IconButton, InputAdornment, LinearProgress, MenuItem, Pagination, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import PlayCircleIcon from '@mui/icons-material/PlayCircleOutline';
import FlagIcon from '@mui/icons-material/FlagOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import EventIcon from '@mui/icons-material/EventOutlined';
import SearchIcon from '@mui/icons-material/SearchRounded';
import ViewListIcon from '@mui/icons-material/ViewListRounded';
import GridViewIcon from '@mui/icons-material/GridViewRounded';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';
import CategoryIcon from '@mui/icons-material/CategoryOutlined';
import ScaleIcon from '@mui/icons-material/ScaleOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import TimerIcon from '@mui/icons-material/TimerOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNewRounded';
import CheckIcon from '@mui/icons-material/CheckRounded';
import TrendingUpIcon from '@mui/icons-material/TrendingUpRounded';
import TrendingDownIcon from '@mui/icons-material/TrendingDownRounded';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import { Glass, useDeck } from '../dashboard/commandUi.jsx';
import { TRACTOR_PICTURE, TRUCK_PICTURE } from '../dashboard/TruckPicture.jsx';

const DAY = 864e5;
const pretty = (s) => String(s || '').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());
const fmtDay = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '—');
const fmtFull = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

/* Every trip status falls into one of five groups, and one of five stages. */
const GROUP_OF = {
  DRAFT: 'PLANNED', AWAITING_APPROVAL: 'PLANNED', OFFERED_TO_DRIVER: 'PLANNED', ACCEPTED: 'PLANNED',
  PRE_TRIP_INSPECTION: 'ACTIVE', READY_FOR_LOADING: 'ACTIVE', LOADING: 'ACTIVE', LOADED: 'ACTIVE', DEPARTED: 'ACTIVE',
  IN_TRANSIT: 'ACTIVE', AT_BORDER: 'ACTIVE', ARRIVED: 'ACTIVE', OFFLOADING: 'ACTIVE', ALLOCATED: 'ACTIVE', OFFLOADED: 'ACTIVE',
  DELAYED: 'DELAYED', SUSPENDED: 'DELAYED',
  COMPLETED: 'COMPLETED', CLOSED: 'COMPLETED',
  CANCELLED: 'CANCELLED', DECLINED: 'CANCELLED',
};
export const tripGroup = (status) => GROUP_OF[status] || 'PLANNED';

export const STAGES = ['Planned', 'Loading', 'In Transit', 'Offloading', 'Completed'];
const STAGE_OF = {
  PRE_TRIP_INSPECTION: 1, READY_FOR_LOADING: 1, LOADING: 1, LOADED: 1, ALLOCATED: 1,
  DEPARTED: 2, IN_TRANSIT: 2, AT_BORDER: 2, DELAYED: 2, SUSPENDED: 2,
  ARRIVED: 3, OFFLOADING: 3, OFFLOADED: 3,
  COMPLETED: 4, CLOSED: 4,
};
/** Which of the five stages a trip has reached (0 = planned, 4 = completed). */
export const tripStage = (status) => STAGE_OF[status] ?? 0;
/** Progress through the journey, by stage. */
export const tripProgress = (status) => (tripGroup(status) === 'CANCELLED' ? 0 : tripStage(status) * 25);

const GROUP_LOOK = {
  ACTIVE: { label: 'Active', color: '#16a34a', icon: PlayCircleIcon },
  COMPLETED: { label: 'Completed', color: '#2563eb', icon: FlagIcon },
  PLANNED: { label: 'Planned', color: '#f59e0b', icon: EventIcon },
  DELAYED: { label: 'Delayed', color: '#dc2626', icon: WarningIcon },
  CANCELLED: { label: 'Cancelled', color: '#94a3b8', icon: WarningIcon },
};

/** The trip's dates: when it started (or was created), and when it ends or is due. */
export const tripDates = (t) => ({ start: t.actualDeparture || t.createdAt, end: t.actualArrival || t.expectedArrival || null });
// A booked truck's shipment is allocated before its route is known: say so.
const routeOf = (t) => (!t.loadingPoint && !t.origin && !t.offloadingPoint && !t.destination && t.status === 'ALLOCATED'
  ? { from: 'Route to be added', to: 'by the TC' }
  : { from: t.loadingPoint || t.origin || '—', to: t.offloadingPoint || t.destination || '—' });
const weightOf = (t) => (t.cargoWeight != null ? `${Number(t.cargoWeight).toLocaleString()} kg` : t.loadedTonnes != null ? `${Number(t.loadedTonnes).toLocaleString()} t` : '—');

/** The headline figures, with this week's starts against last week's. */
export function tripFigures(trips = [], now = Date.now()) {
  const count = (g) => trips.filter((t) => tripGroup(t.status) === g).length;
  const since = (from, to) => trips.filter((t) => { const at = new Date(t.createdAt).getTime(); return at >= from && at < to; }).length;
  const thisWeek = since(now - 7 * DAY, now + 1);
  const lastWeek = since(now - 14 * DAY, now - 7 * DAY);
  return {
    total: trips.length, active: count('ACTIVE'), completed: count('COMPLETED'), delayed: count('DELAYED'), planned: count('PLANNED'), cancelled: count('CANCELLED'),
    weekChange: lastWeek ? Math.round(((thisWeek - lastWeek) / lastWeek) * 100) : null,
  };
}

/** Trips started per day over the last `days` days, oldest first. */
export function tripTrend(trips = [], days = 7, now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
  const buckets = Array.from({ length: days }, (_, i) => ({ day: new Date(start.getTime() + i * DAY), count: 0 }));
  for (const t of trips) {
    const at = new Date(tripDates(t).start);
    const i = Math.floor((new Date(at.getFullYear(), at.getMonth(), at.getDate()) - start) / DAY);
    if (i >= 0 && i < days) buckets[i].count += 1;
  }
  return buckets;
}

export const TABS = [
  { key: 'ALL', label: 'All Trips', icon: LocalShippingIcon },
  { key: 'ACTIVE', label: 'Active', icon: PlayCircleIcon },
  { key: 'COMPLETED', label: 'Completed', icon: FlagIcon },
  { key: 'PLANNED', label: 'Planned', icon: EventIcon },
  { key: 'DELAYED', label: 'Delayed', icon: WarningIcon },
];
const PERIODS = [
  { key: '', label: 'All time' },
  { key: '7', label: 'Last 7 days' },
  { key: '30', label: 'Last 30 days' },
  { key: 'MONTH', label: 'This month' },
];

/** Narrow the trips to a tab and the filters. */
export function filterTrips(trips = [], { tab = 'ALL', search = '', client = '', route = '', period = '', type = '', status = '' } = {}, now = new Date()) {
  const q = search.trim().toLowerCase();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  return trips.filter((t) => {
    if (tab !== 'ALL' && tripGroup(t.status) !== tab) return false;
    if (type && (t.tripKind === 'CARGO_MOVEMENT' ? 'CARGO' : 'DISPATCH') !== type) return false;
    if (status && t.status !== status) return false;
    if (client && (t.clientName || '') !== client) return false;
    const r = routeOf(t);
    if (route && `${r.from} → ${r.to}` !== route) return false;
    if (period) {
      const at = new Date(tripDates(t).start).getTime();
      const from = period === 'MONTH' ? monthStart : now.getTime() - Number(period) * DAY;
      if (at < from) return false;
    }
    if (q && ![t.number, t.clientName, t.truckNumber, r.from, r.to, t.cargoDescription].some((v) => String(v || '').toLowerCase().includes(q))) return false;
    return true;
  });
}

function Kpi({ icon: Icon, color, value, label, change, active, onClick }) {
  const d = useDeck();
  return (
    <ButtonBase
      onClick={onClick} aria-pressed={!!active}
      sx={{
        display: 'block', width: '100%', textAlign: 'left', px: 1.6, py: 1.35, borderRadius: '16px', bgcolor: alpha(color, d.dark ? 0.16 : 0.07),
        border: '1.5px solid', borderColor: active ? alpha(color, 0.65) : alpha(color, 0.16), transition: 'border-color .15s ease, transform .15s ease',
        '&:hover': { transform: 'translateY(-1px)' },
      }}
    >
      <Stack direction="row" spacing={1.25} alignItems="center">
        <Box sx={{ width: 42, height: 42, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color, bgcolor: alpha(color, d.dark ? 0.26 : 0.15) }}><Icon sx={{ fontSize: 23 }} /></Box>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Stack direction="row" spacing={0.75} alignItems="center">
            <Typography sx={{ fontSize: 25, fontWeight: 900, lineHeight: 1.05, letterSpacing: '-0.03em', color: color === '#dc2626' ? color : 'text.primary' }}>{value}</Typography>
            {change != null && (
              <Stack direction="row" spacing={0.25} alignItems="center" sx={{ fontSize: 12, fontWeight: 800, color: change >= 0 ? '#16a34a' : '#dc2626' }}>
                {change >= 0 ? <TrendingUpIcon sx={{ fontSize: 15 }} /> : <TrendingDownIcon sx={{ fontSize: 15 }} />}<span>{change >= 0 ? '+' : ''}{change}%</span>
              </Stack>
            )}
          </Stack>
          <Typography sx={{ fontSize: 13, fontWeight: 650, color: 'text.secondary' }} noWrap>{label}</Typography>
        </Box>
      </Stack>
    </ButtonBase>
  );
}

function StatusBadge({ status }) {
  const g = GROUP_LOOK[tripGroup(status)];
  const Icon = g.icon;
  return (
    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ display: 'inline-flex', px: 1, py: 0.35, borderRadius: '8px', fontSize: 12.5, fontWeight: 800, whiteSpace: 'nowrap', color: g.color, bgcolor: alpha(g.color, 0.1) }}>
      <Icon sx={{ fontSize: 15 }} /><span>{pretty(status)}</span>
    </Stack>
  );
}

function Title({ children, action }) {
  return (
    <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 1.25 }}>
      <Typography sx={{ fontWeight: 850, fontSize: 15 }}>{children}</Typography>
      {action}
    </Stack>
  );
}

/** Trip progress, as the design draws it: five stops, the current one ringed. */
function Stepper({ status }) {
  const at = tripStage(status);
  const cancelled = tripGroup(status) === 'CANCELLED';
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', position: 'relative' }}>
      <Box aria-hidden sx={{ position: 'absolute', top: 11, left: '10%', right: '10%', height: 3, borderRadius: 3, bgcolor: (t) => alpha(t.palette.text.primary, 0.1) }} />
      <Box aria-hidden sx={{ position: 'absolute', top: 11, left: '10%', width: `${cancelled ? 0 : at * 20}%`, height: 3, borderRadius: 3, bgcolor: '#16a34a' }} />
      {STAGES.map((label, i) => {
        const done = !cancelled && i < at;
        const current = !cancelled && i === at;
        return (
          <Stack key={label} alignItems="center" spacing={0.5} sx={{ position: 'relative' }}>
            <Box sx={{
              width: 24, height: 24, borderRadius: '50%', display: 'grid', placeItems: 'center', color: '#fff',
              bgcolor: done ? '#16a34a' : current ? 'primary.main' : 'background.paper', border: '2px solid',
              borderColor: done ? '#16a34a' : current ? 'primary.main' : (t) => alpha(t.palette.text.primary, 0.2),
              boxShadow: current ? (t) => `0 0 0 4px ${alpha(t.palette.primary.main, 0.18)}` : 'none',
            }}
            >
              {done && <CheckIcon sx={{ fontSize: 15 }} />}
            </Box>
            <Typography sx={{ fontSize: 11.5, fontWeight: current ? 800 : 600, color: current ? 'primary.main' : 'text.secondary', textAlign: 'center' }}>{label}</Typography>
          </Stack>
        );
      })}
    </Box>
  );
}

/** The trip picked in the list: what it is, where it is, what to do. */
function TripPanel({ trip, onOpen, onUpdates, onOpenTruck, stepFor, onStep, busyId }) {
  if (!trip) {
    return (
      <Glass sx={{ p: 2.25 }}>
        <Stack alignItems="center" spacing={1} sx={{ py: 4, color: 'text.secondary', textAlign: 'center' }}>
          <RouteIcon sx={{ fontSize: 40, opacity: 0.5 }} />
          <Typography sx={{ fontWeight: 700 }}>Pick a trip to see it here.</Typography>
        </Stack>
      </Glass>
    );
  }
  const r = routeOf(trip);
  const dates = tripDates(trip);
  const days = dates.end ? Math.max(1, Math.round((new Date(dates.end) - new Date(dates.start)) / DAY)) : null;
  const g = GROUP_LOOK[tripGroup(trip.status)];
  const facts = [
    [CategoryIcon, 'Cargo', trip.cargoDescription || '—'],
    [ScaleIcon, 'Planned Weight', weightOf(trip)],
    [LocalShippingIcon, 'Truck', trip.truckNumber || 'Not assigned'],
    [ScheduleIcon, 'Dates', `${fmtDay(dates.start)} – ${dates.end ? fmtFull(dates.end) : 'open'}`],
    [TimerIcon, 'Est. Duration', days ? `${days} day${days === 1 ? '' : 's'}` : '—'],
  ];
  return (
    <Glass sx={{ p: 2.25 }}>
      <Stack direction="row" spacing={1.25} alignItems="center" justifyContent="space-between">
        <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
          <Box sx={{ width: 44, height: 44, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color: '#fff', bgcolor: 'primary.main' }}><RouteIcon /></Box>
          <Typography sx={{ fontSize: 21, fontWeight: 900, letterSpacing: '-0.02em' }} noWrap>{trip.number}</Typography>
        </Stack>
        <Box sx={{ px: 1.1, py: 0.35, borderRadius: 999, fontSize: 12.5, fontWeight: 800, color: g.color, bgcolor: alpha(g.color, 0.12), flexShrink: 0 }}>● {g.label}</Box>
      </Stack>
      <Typography sx={{ mt: 1.25, fontSize: 15, fontWeight: 800 }} noWrap>{trip.clientName || 'No client'}</Typography>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1.25, p: 1.25, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.primary.main, 0.05) }}>
        <PlaceIcon sx={{ color: 'primary.main' }} />
        <Box sx={{ minWidth: 0, flex: 1 }}><Typography sx={{ fontSize: 13.5, fontWeight: 800 }} noWrap>{r.from}</Typography><Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>Loading</Typography></Box>
        <ArrowForwardIcon sx={{ color: 'text.secondary' }} />
        <Box sx={{ minWidth: 0, flex: 1, textAlign: 'right' }}><Typography sx={{ fontSize: 13.5, fontWeight: 800 }} noWrap>{r.to}</Typography><Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>Offloading</Typography></Box>
      </Stack>

      <Typography sx={{ fontWeight: 850, fontSize: 15, mt: 2, mb: 0.75 }}>Trip Overview</Typography>
      <Stack spacing={0.25}>
        {facts.map(([Icon, label, value]) => (
          <Stack key={label} direction="row" spacing={1} alignItems="center" sx={{ py: 0.6 }}>
            <Icon sx={{ fontSize: 18, color: 'text.secondary' }} />
            <Typography sx={{ fontSize: 13, color: 'text.secondary', width: 110, flexShrink: 0 }}>{label}</Typography>
            <Typography sx={{ fontSize: 13.5, fontWeight: 750, textAlign: 'right', flex: 1, minWidth: 0 }} noWrap title={value}>{value}</Typography>
          </Stack>
        ))}
      </Stack>

      <Typography sx={{ fontWeight: 850, fontSize: 15, mt: 2, mb: 1.25 }}>Trip Progress</Typography>
      <Stepper status={trip.status} />
      {(() => {
        const step = stepFor?.(trip);
        return step ? (
          <Button fullWidth variant="contained" disableElevation disabled={busyId === trip.id} onClick={() => onStep?.(trip, step)} sx={{ mt: 1.75, borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 40 }}>{step.label}</Button>
        ) : null;
      })()}

      <Typography sx={{ fontWeight: 850, fontSize: 15, mt: 2, mb: 0.75 }}>Assigned Truck</Typography>
      {trip.truckNumber ? (
        <ButtonBase onClick={() => onOpenTruck?.(trip.vehicleId)} disabled={!onOpenTruck} sx={{ width: '100%', justifyContent: 'flex-start', gap: 1.25, p: 1, borderRadius: '12px', border: '1px solid', borderColor: 'divider', textAlign: 'left' }}>
          <Box component="img" src={TRACTOR_PICTURE} alt="" aria-hidden sx={{ width: 52, height: 34, objectFit: 'contain' }} />
          <Box sx={{ minWidth: 0, flex: 1 }}><Typography sx={{ fontSize: 14.5, fontWeight: 900 }}>{trip.truckNumber}</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{trip.truckModel || 'Truck'}</Typography></Box>
          <StatusBadge status={trip.status} />
        </ButtonBase>
      ) : <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No truck assigned yet.</Typography>}

      <Box sx={{ display: 'grid', gap: 1, mt: 2, gridTemplateColumns: '1fr 1fr' }}>
        {[
          ['Open Trip', OpenInNewIcon, () => onOpen?.(trip)],
          ['Trip Updates', HistoryIcon, onUpdates ? () => onUpdates(trip) : null],
        ].filter(([, , run]) => run).map(([label, Icon, run]) => (
          <ButtonBase key={label} onClick={run} sx={{ flexDirection: 'column', gap: 0.5, py: 1.25, borderRadius: '12px', border: '1px solid', borderColor: 'divider', '&:hover': { borderColor: 'primary.main' } }}>
            <Icon sx={{ color: 'primary.main' }} /><Typography sx={{ fontSize: 13, fontWeight: 750 }}>{label}</Typography>
          </ButtonBase>
        ))}
      </Box>
      <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 1 }}>{trip.tripKind === 'CARGO_MOVEMENT' ? 'Loading, offloading, detention and proof of delivery are in Open Trip.' : 'Status changes, the driver offer and proof of delivery are in Open Trip.'}</Typography>
    </Glass>
  );
}

/**
 * @param trips       GET /fleet/trips rows (number, status, client, truck, route, cargo, dates)
 * @param onOpen      (trip) → the trip's detail dialog
 * @param onNew       () → new trip (missing when not allowed)
 * @param onUpdates   (trip) → its updates page
 * @param onOpenTruck (vehicleId) → the truck's page
 * @param onExport    (rows) → export what is shown
 * @param routeView   the by-route view, shown by the grid button
 */
export default function TripsBoard({
  trips = [], loading, onOpen, onNew, onUpdates, onOpenTruck, onExport, routeView, initialClient = '',
  initialType = '', initialStatus = '', stepFor, onStep, busyId,
}) {
  const [tab, setTab] = useState('ALL');
  const [type, setType] = useState(initialType);
  const [status, setStatus] = useState(initialStatus);
  const hasCargo = trips.some((t) => t.tripKind === 'CARGO_MOVEMENT');
  const hasDispatch = trips.some((t) => t.tripKind !== 'CARGO_MOVEMENT');
  const [search, setSearch] = useState('');
  const [client, setClient] = useState(initialClient || '');
  const [route, setRoute] = useState('');
  const [period, setPeriod] = useState('');
  const [view, setView] = useState('list');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const [pickedId, setPickedId] = useState(null);

  const figures = useMemo(() => tripFigures(trips), [trips]);
  const trend = useMemo(() => tripTrend(trips), [trips]);
  const clients = useMemo(() => [...new Set([...trips.map((t) => t.clientName), client].filter(Boolean))].sort(), [trips, client]);
  const routes = useMemo(() => [...new Set(trips.map((t) => { const r = routeOf(t); return `${r.from} → ${r.to}`; }))].sort(), [trips]);
  const visible = useMemo(() => filterTrips(trips, { tab, search, client, route, period, type, status }), [trips, tab, search, client, route, period, type, status]);
  const pages = Math.max(1, Math.ceil(visible.length / perPage));
  const current = Math.min(page, pages);
  const shown = visible.slice((current - 1) * perPage, current * perPage);
  const picked = trips.find((t) => t.id === pickedId) || visible[0] || null;
  const pick = (setter) => (e) => { setter(e.target.value); setPage(1); };
  const filtered = search || client || route || period || type || status;
  const count = (key) => (key === 'ALL' ? trips.length : trips.filter((t) => tripGroup(t.status) === key).length);

  // Trips by status, as a ring.
  const parts = ['ACTIVE', 'COMPLETED', 'PLANNED', 'DELAYED'].map((k) => ({ key: k, ...GROUP_LOOK[k], value: figures[k.toLowerCase()] }));
  const ringTotal = parts.reduce((s, p) => s + p.value, 0);
  let at = 0;
  const ring = ringTotal ? `conic-gradient(${parts.map((p) => { const from = at; at += (p.value / ringTotal) * 360; return `${p.color} ${from}deg ${at}deg`; }).join(', ')})` : '#e5e7eb';
  // The trend line.
  const max = Math.max(4, ...trend.map((b) => b.count));
  const W = 300; const H = 120; const pad = 8;
  const x = (i) => pad + (i * (W - 2 * pad)) / (trend.length - 1);
  const y = (v) => H - pad - (v / max) * (H - 2 * pad);
  const line = trend.map((b, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(b.count).toFixed(1)}`).join(' ');

  return (
    <Box sx={{ containerType: 'inline-size' }}>
    <Box sx={{
      display: 'grid', gap: 1.75, alignItems: 'start', gridTemplateColumns: 'minmax(0, 1fr)',
      // The side panel only when the board itself has room for it.
      '@container (min-width: 1180px)': { gridTemplateColumns: 'minmax(0, 1fr) 340px' },
      '@container (min-width: 1400px)': { gridTemplateColumns: 'minmax(0, 1fr) 380px' },
    }}
    >
      <Stack spacing={1.75} sx={{ minWidth: 0, containerType: 'inline-size' }}>
        {/* ── Five figures ── */}
        <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', '@container (min-width: 560px)': { gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }, '@container (min-width: 760px)': { gridTemplateColumns: 'repeat(5, minmax(0, 1fr))' } }}>
          <Kpi icon={LocalShippingIcon} color="#4f46e5" value={figures.total} label="Total Trips" change={figures.weekChange} active={tab === 'ALL'} onClick={() => setTab('ALL')} />
          <Kpi icon={PlayCircleIcon} color="#16a34a" value={figures.active} label="Active Trips" active={tab === 'ACTIVE'} onClick={() => setTab('ACTIVE')} />
          <Kpi icon={FlagIcon} color="#2563eb" value={figures.completed} label="Completed" active={tab === 'COMPLETED'} onClick={() => setTab('COMPLETED')} />
          <Kpi icon={WarningIcon} color="#dc2626" value={figures.delayed} label="Delayed" active={tab === 'DELAYED'} onClick={() => setTab('DELAYED')} />
          <Kpi icon={EventIcon} color="#7c3aed" value={figures.planned} label="Planned" active={tab === 'PLANNED'} onClick={() => setTab('PLANNED')} />
        </Box>

        {/* ── Banner, status, trend ── */}
        <Box sx={{
          display: 'grid', gap: 1.75, gridTemplateColumns: 'minmax(0, 1fr)',
          '@container (min-width: 640px)': { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', '& > :first-of-type': { gridColumn: '1 / -1' } },
          '@container (min-width: 1000px)': { gridTemplateColumns: 'minmax(0, 1.25fr) minmax(0, 1fr) minmax(0, 1fr)', '& > :first-of-type': { gridColumn: 'auto' } },
        }}
        >
          <Box sx={{ position: 'relative', minHeight: 196, borderRadius: '22px', overflow: 'hidden', color: '#fff', p: 2.25, background: 'linear-gradient(135deg, #1e1b4b 0%, #3730a3 55%, #6366f1 100%)', boxShadow: '0 20px 40px -28px rgba(49,46,129,.8)' }}>
            <Box aria-hidden sx={{ position: 'absolute', right: -50, top: -60, width: 240, height: 240, borderRadius: '50%', background: 'radial-gradient(circle, rgba(251,191,36,.35), transparent 65%)' }} />
            <Box sx={{ position: 'relative', maxWidth: '58%' }}>
              <Box sx={{ display: 'inline-block', px: 1.1, py: 0.3, borderRadius: 999, fontSize: 11.5, fontWeight: 800, bgcolor: 'rgba(255,255,255,.16)' }}>Trip Operations</Box>
              <Typography sx={{ fontSize: 23, fontWeight: 900, mt: 1, lineHeight: 1.15, letterSpacing: '-0.02em' }}>Manage Fleet Trips</Typography>
              <Typography sx={{ fontSize: 12.5, opacity: 0.85, mt: 0.5 }}>Create trips, assign trucks, clients and cargo, and follow each one to delivery.</Typography>
              {onNew && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={onNew} sx={{ mt: 1.5, borderRadius: 999, textTransform: 'none', fontWeight: 800, bgcolor: '#fff', color: '#3730a3', '&:hover': { bgcolor: '#eef2ff' } }}>Create New Trip</Button>}
            </Box>
            <Box component="img" src={TRUCK_PICTURE} alt="" aria-hidden sx={{ position: 'absolute', right: -24, bottom: 12, width: '58%', maxWidth: 320, objectFit: 'contain', filter: 'drop-shadow(0 16px 16px rgba(0,0,0,.4))' }} />
          </Box>
          <Glass sx={{ p: 2 }}>
            <Title>Trips by Status</Title>
            <Stack direction="row" spacing={2} alignItems="center">
              <Box sx={{ position: 'relative', width: 112, height: 112, flexShrink: 0, borderRadius: '50%', background: ring }}>
                <Box sx={{ position: 'absolute', inset: 14, borderRadius: '50%', bgcolor: 'background.paper', display: 'grid', placeItems: 'center', textAlign: 'center' }}>
                  <Box><Typography sx={{ fontSize: 22, fontWeight: 900, lineHeight: 1 }}>{figures.total}</Typography><Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>Trips</Typography></Box>
                </Box>
              </Box>
              <Stack spacing={0.7} sx={{ flex: 1, minWidth: 0 }}>
                {parts.map((p) => (
                  <ButtonBase key={p.key} onClick={() => setTab(p.key)} sx={{ justifyContent: 'space-between', borderRadius: '6px', px: 0.5 }}>
                    <Stack direction="row" spacing={0.9} alignItems="center"><Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: p.color }} /><Typography sx={{ fontSize: 13 }}>{p.label}</Typography></Stack>
                    <Typography sx={{ fontSize: 13, fontWeight: 800 }}>{p.value} <Box component="span" sx={{ color: 'text.secondary', fontWeight: 600 }}>({ringTotal ? ((p.value / ringTotal) * 100).toFixed(1) : 0}%)</Box></Typography>
                  </ButtonBase>
                ))}
              </Stack>
            </Stack>
          </Glass>
          <Glass sx={{ p: 2 }}>
            <Title action={<Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{trend.reduce((s, b) => s + b.count, 0)} started</Typography>}>Trips Trend <Box component="span" sx={{ fontWeight: 600, color: 'text.secondary', fontSize: 13 }}>(Last 7 Days)</Box></Title>
            <Box component="svg" viewBox={`0 0 ${W} ${H}`} sx={{ width: '100%', height: 110, display: 'block', color: 'primary.main' }} role="img" aria-label="Trips started in the last 7 days">
              <defs><linearGradient id="tripTrend" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="currentColor" stopOpacity="0.28" /><stop offset="100%" stopColor="currentColor" stopOpacity="0" /></linearGradient></defs>
              <path d={`${line} L${x(trend.length - 1)},${H - pad} L${x(0)},${H - pad} Z`} fill="url(#tripTrend)" />
              <path d={line} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" />
              {trend.map((b, i) => <circle key={i} cx={x(i)} cy={y(b.count)} r="3.5" fill="#fff" stroke="currentColor" strokeWidth="2" />)}
            </Box>
            <Stack direction="row" justifyContent="space-between" sx={{ mt: 0.5 }}>{trend.map((b) => <Typography key={b.day.toISOString()} sx={{ fontSize: 10.5, color: 'text.secondary' }}>{fmtDay(b.day)}</Typography>)}</Stack>
          </Glass>
        </Box>

        {/* ── Tabs ── */}
        <Stack direction="row" spacing={0.5} sx={{ overflowX: 'auto', borderBottom: '1px solid', borderColor: 'divider' }}>
          {TABS.map((t) => {
            const on = tab === t.key;
            return (
              <ButtonBase key={t.key} onClick={() => { setTab(t.key); setPage(1); }} aria-pressed={on} sx={{ flexShrink: 0, gap: 0.8, px: 1.75, py: 1.25, fontSize: 14, fontWeight: on ? 800 : 650, color: on ? 'primary.main' : 'text.secondary', position: 'relative', '&::after': { content: '""', position: 'absolute', left: 8, right: 8, bottom: -1, height: 3, borderRadius: '3px 3px 0 0', bgcolor: on ? 'primary.main' : 'transparent' } }}>
                <t.icon sx={{ fontSize: 19, color: on ? 'primary.main' : GROUP_LOOK[t.key]?.color }} />{t.label} ({count(t.key)})
              </ButtonBase>
            );
          })}
        </Stack>

        {view === 'route' ? (
          <Box>
            <Stack direction="row" justifyContent="flex-end" sx={{ mb: 1 }}>
              <Button size="small" startIcon={<ViewListIcon />} onClick={() => setView('list')} sx={{ textTransform: 'none', fontWeight: 750 }}>Back to the trip list</Button>
            </Stack>
            {routeView}
          </Box>
        ) : (
          <Glass sx={{ overflow: 'hidden' }}>
            {/* ── Filters ── */}
            <Box sx={{ display: 'grid', gap: 1, p: 1.5, alignItems: 'center', gridTemplateColumns: 'minmax(0, 1fr)', '@container (min-width: 560px)': { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }, '@container (min-width: 760px)': { gridTemplateColumns: 'minmax(0, 1.4fr) repeat(4, minmax(0, 1fr)) auto' } }}>
              <TextField size="small" placeholder="Search trip no., client, route, truck…" value={search} onChange={pick(setSearch)} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px' } }} />
              <TextField select size="small" label="Client" value={client} onChange={pick(setClient)} InputProps={{ sx: { borderRadius: '12px' } }}><MenuItem value="">All clients</MenuItem>{clients.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}</TextField>
              <TextField select size="small" label="Route" value={route} onChange={pick(setRoute)} InputProps={{ sx: { borderRadius: '12px' } }}><MenuItem value="">All routes</MenuItem>{routes.map((r) => <MenuItem key={r} value={r}>{r}</MenuItem>)}</TextField>
              <TextField select size="small" label="Period" value={period} onChange={pick(setPeriod)} InputProps={{ sx: { borderRadius: '12px' } }}>{PERIODS.map((p) => <MenuItem key={p.key} value={p.key}>{p.label}</MenuItem>)}</TextField>
              <TextField select size="small" label="Type" value={type} onChange={pick(setType)} InputProps={{ sx: { borderRadius: '12px' } }}>
                <MenuItem value="">All trips</MenuItem>
                <MenuItem value="CARGO" disabled={!hasCargo && type !== 'CARGO'}>Cargo shipments</MenuItem>
                <MenuItem value="DISPATCH" disabled={!hasDispatch && type !== 'DISPATCH'}>Dispatch trips</MenuItem>
              </TextField>
              <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                {status && <Chip size="small" label={`Status: ${pretty(status)}`} onDelete={() => { setStatus(''); setPage(1); }} sx={{ alignSelf: 'center', fontWeight: 700 }} />}
                {filtered && <Tooltip title="Reset filters"><IconButton onClick={() => { setSearch(''); setClient(''); setRoute(''); setPeriod(''); setType(''); setStatus(''); setPage(1); }}><RestartAltIcon /></IconButton></Tooltip>}
                <Tooltip title="Trip list"><IconButton aria-pressed onClick={() => setView('list')} sx={{ borderRadius: '10px', color: '#fff', bgcolor: 'primary.main', '&:hover': { bgcolor: 'primary.dark' } }}><ViewListIcon /></IconButton></Tooltip>
                {routeView && <Tooltip title="By route"><IconButton aria-label="By route" onClick={() => setView('route')} sx={{ borderRadius: '10px', border: '1px solid', borderColor: 'divider' }}><GridViewIcon /></IconButton></Tooltip>}
              </Stack>
            </Box>

            {/* ── The trips ── */}
            <Box sx={{ overflow: 'auto', maxHeight: { xs: 560, md: 'max(440px, calc(100vh - 300px))' } }}>
              <Box component="table" sx={{
                width: '100%', minWidth: 1140, borderCollapse: 'collapse',
                '& th': { textAlign: 'left', fontSize: 12.5, fontWeight: 800, color: 'text.secondary', px: 1, py: 1.1, whiteSpace: 'nowrap', borderTop: '1px solid', borderBottom: '1px solid', borderColor: 'divider', position: 'sticky', top: 0, zIndex: 1, bgcolor: (t) => (t.palette.mode === 'light' ? '#f8f9fc' : t.palette.background.paper) },
                '& td': { px: 1, py: 0.95, borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), verticalAlign: 'middle', fontSize: 13.5 },
                '& tbody tr': { cursor: 'pointer' }, '& tbody tr:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04) },
              }}
              >
                <thead>
                  <tr><th style={{ width: 36 }}>#</th><th>Trip No.</th><th>Client</th><th>Route (From → To)</th><th>Cargo</th><th>Truck</th><th>Plan. Wt.</th><th>Status</th><th>Progress</th><th>Dates</th><th style={{ width: 170 }}>Next step</th><th style={{ width: 40 }} aria-label="Actions" /></tr>
                </thead>
                <tbody>
                  {shown.map((t, i) => {
                    const r = routeOf(t);
                    const d = tripDates(t);
                    const prog = tripProgress(t.status);
                    const on = picked?.id === t.id;
                    return (
                      <Box component="tr" key={t.id} onClick={() => setPickedId(t.id)} aria-selected={on} sx={{ bgcolor: on ? (th) => `${alpha(th.palette.primary.main, 0.07)} !important` : undefined }}>
                        <td><Typography sx={{ fontSize: 13, color: 'text.secondary', fontWeight: 700 }}>{(current - 1) * perPage + i + 1}</Typography></td>
                        <td>
                          <Typography sx={{ fontSize: 13.5, fontWeight: 800, color: 'primary.main' }} noWrap>{t.number}</Typography>
                          {t.tripKind === 'CARGO_MOVEMENT' && <Box component="span" sx={{ display: 'inline-block', mt: 0.25, px: 0.6, borderRadius: '6px', fontSize: 10.5, fontWeight: 800, color: '#2563eb', bgcolor: alpha('#2563eb', 0.1) }}>Cargo</Box>}
                        </td>
                        <td><Typography sx={{ fontSize: 13.5, maxWidth: 150 }} noWrap title={t.clientName || ''}>{t.clientName || '—'}</Typography></td>
                        <td><Typography sx={{ fontSize: 13.5, maxWidth: 190 }} noWrap title={`${r.from} → ${r.to}`}>{r.from} → {r.to}</Typography></td>
                        <td><Typography sx={{ fontSize: 13, maxWidth: 120, px: 0.9, py: 0.2, borderRadius: '8px', display: 'inline-block', bgcolor: (th) => alpha(th.palette.text.primary, 0.05) }} noWrap title={t.cargoDescription || ''}>{t.cargoDescription || '—'}</Typography></td>
                        <td>{t.truckNumber ? <Stack direction="row" spacing={0.6} alignItems="center"><LocalShippingIcon sx={{ fontSize: 17, color: 'text.secondary' }} /><Typography sx={{ fontSize: 13.5, fontWeight: 750 }} noWrap>{t.truckNumber}</Typography></Stack> : '—'}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>{weightOf(t)}</td>
                        <td><StatusBadge status={t.status} /></td>
                        <td>
                          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 100 }}>
                            <LinearProgress variant="determinate" value={prog} sx={{ flex: 1, height: 7, borderRadius: 99, bgcolor: (th) => alpha(th.palette.text.primary, 0.08), '& .MuiLinearProgress-bar': { borderRadius: 99, bgcolor: prog === 100 ? '#16a34a' : GROUP_LOOK[tripGroup(t.status)].color } }} />
                            <Typography sx={{ fontSize: 12.5, fontWeight: 800, width: 34, textAlign: 'right' }}>{prog}%</Typography>
                          </Stack>
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>{fmtDay(d.start)} – {d.end ? fmtDay(d.end) : '…'}</td>
                        <td onClick={(e) => e.stopPropagation()}>
                          {(() => {
                            const step = stepFor?.(t);
                            return step ? (
                              <Button size="small" variant={step.form ? 'contained' : 'outlined'} disableElevation disabled={busyId === t.id} onClick={() => onStep?.(t, step)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 750, whiteSpace: 'nowrap' }}>{step.label}</Button>
                            ) : <Typography sx={{ fontSize: 12.5, color: 'text.disabled' }}>—</Typography>;
                          })()}
                        </td>
                        <td onClick={(e) => e.stopPropagation()}><Tooltip title="Open trip"><IconButton size="small" aria-label={`Open ${t.number}`} onClick={() => onOpen?.(t)} sx={{ color: 'primary.main' }}><VisibilityIcon fontSize="small" /></IconButton></Tooltip></td>
                      </Box>
                    );
                  })}
                  {!shown.length && (
                    <tr><td colSpan={20}>
                      <Stack alignItems="center" spacing={0.75} sx={{ py: 5, color: 'text.secondary', textAlign: 'center' }}>
                        <RouteIcon sx={{ fontSize: 34, opacity: 0.5 }} />
                        <Typography sx={{ fontWeight: 700 }}>{loading ? 'Loading trips…' : filtered || tab !== 'ALL' ? 'No trips match these filters.' : 'No trips yet.'}</Typography>
                        {!loading && !filtered && tab === 'ALL' && onNew && <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={onNew} sx={{ textTransform: 'none', fontWeight: 750, borderRadius: '10px', mt: 0.5 }}>Create the first trip</Button>}
                      </Stack>
                    </td></tr>
                  )}
                </tbody>
              </Box>
            </Box>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems="center" justifyContent="space-between" sx={{ px: 2, py: 1.5 }}>
              <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Showing {visible.length ? (current - 1) * perPage + 1 : 0} – {Math.min(current * perPage, visible.length)} of {visible.length} trips</Typography>
              <Stack direction="row" spacing={1.5} alignItems="center">
                {onExport && <Button size="small" onClick={() => onExport(visible)} disabled={!visible.length} sx={{ textTransform: 'none', fontWeight: 750 }}>Export these</Button>}
                <TextField select size="small" value={perPage} onChange={(e) => { setPerPage(Number(e.target.value)); setPage(1); }} sx={{ width: 84 }}>{[10, 25, 50, 100].map((n) => <MenuItem key={n} value={n}>{n}</MenuItem>)}</TextField>
                <Pagination count={pages} page={current} onChange={(_e, p) => setPage(p)} color="primary" shape="rounded" size="small" />
              </Stack>
            </Stack>
          </Glass>
        )}
      </Stack>

      {/* ── The trip picked ── */}
      <Box sx={{ minWidth: 0, '@container (min-width: 1180px)': { position: 'sticky', top: 16 } }}>
        <TripPanel trip={picked} onOpen={onOpen} onUpdates={onUpdates && picked?.tripKind !== 'CARGO_MOVEMENT' ? onUpdates : undefined} onOpenTruck={onOpenTruck} stepFor={stepFor} onStep={onStep} busyId={busyId} />
      </Box>
    </Box>
    </Box>
  );
}
