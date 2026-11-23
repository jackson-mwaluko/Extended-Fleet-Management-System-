/*
 * Cargo → Cargo Dashboard: the loading and offloading of every shipment.
 *
 * Top: seven figures — every shipment ever allocated, the clients, and how
 * many are awaiting load, loaded, in transit, awaiting offload or flagged for
 * review. Then the shipment loading now (the latest allocated or loaded one)
 * beside the trucks waiting to load; the shipments by stage, allocations over
 * the last seven days and cargo by type; and the shipments themselves — all of
 * them, not only the active ones — with a tab per stage.
 *
 * The cargo module records a shipment's stage and its tonnes loaded and
 * delivered, not a live loading clock, so progress here is the shipment's
 * journey (allocated → loaded → in transit → awaiting offload → offloaded).
 */
import { needsRoute } from '../../../components/fleet/tripSteps.js';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Autocomplete, Box, Button, ButtonBase, CircularProgress, IconButton, InputAdornment, LinearProgress, MenuItem, Pagination, Skeleton, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import SearchIcon from '@mui/icons-material/SearchRounded';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import AddIcon from '@mui/icons-material/Add';
import EventIcon from '@mui/icons-material/EventOutlined';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import PendingActionsIcon from '@mui/icons-material/PendingActionsOutlined';
import InventoryIcon from '@mui/icons-material/Inventory2Outlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import HourglassIcon from '@mui/icons-material/HourglassTopOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import CategoryIcon from '@mui/icons-material/CategoryOutlined';
import BusinessIcon from '@mui/icons-material/BusinessOutlined';
import ScaleIcon from '@mui/icons-material/ScaleOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import FlagIcon from '@mui/icons-material/FlagOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeftRounded';
import LoginIcon from '@mui/icons-material/LoginRounded';
import LogoutIcon from '@mui/icons-material/LogoutRounded';
import ChevronRightIcon from '@mui/icons-material/ChevronRightRounded';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import { useNavigate } from 'react-router-dom';
import { api } from '../../../api/client.js';
import { Deck, Glass, StatusPill, useDeck } from '../../../components/dashboard/commandUi.jsx';
import { TRACTOR_PICTURE, TRUCK_PICTURE } from '../../../components/dashboard/TruckPicture.jsx';
import { ColumnPicker } from '../../../components/compliance/TruckComplianceBoard.jsx';
import { useTableColumns } from '../../../utils/tableColumns.js';
import { useRotationMs } from '../../../utils/dashboardRotation.js';
import { prefetchRoute } from '../../../utils/prefetchRoute.js';
import { useShipmentStep } from '../../../components/fleet/useShipmentStep.js';
import CargoStatusChip from './CargoStatusChip.jsx';
import CargoShipmentDetail from './CargoShipmentDetail.jsx';
import { shipmentRef, cargoStatusLabel } from './_shared.js';
import { useCargoMasters, useShipmentPoints } from './useCargoMasters.js';

const DAY = 864e5;
const fmtDay = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const fmtTime = (v) => (v ? new Date(v).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '—');
const tonnes = (v) => (v == null || v === '' ? '—' : `${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })} t`);

/** How far along its journey a shipment is — the module records stages, not a loading clock. */
export const STAGE_PROGRESS = { ALLOCATED: 0, LOADED: 25, IN_TRANSIT: 50, ARRIVED: 75, OFFLOADED: 100, CLOSED: 100, CANCELLED: 0 };
const STAGE_COLOUR = { ALLOCATED: '#6366f1', LOADED: '#f59e0b', IN_TRANSIT: '#2563eb', ARRIVED: '#7c3aed', OFFLOADED: '#16a34a', CLOSED: '#16a34a', CANCELLED: '#94a3b8' };

/** The list's tabs: every shipment first, then one per stage. */
export const TABS = [
  { key: 'ALL', label: 'All Shipments', params: {}, icon: LayersIcon },
  { key: 'ALLOCATED', label: 'Awaiting Load', params: { status: 'ALLOCATED' }, icon: PendingActionsIcon },
  { key: 'LOADED', label: 'Loaded', params: { status: 'LOADED' }, icon: InventoryIcon },
  { key: 'IN_TRANSIT', label: 'In Transit', params: { status: 'IN_TRANSIT' }, icon: RouteIcon },
  { key: 'ARRIVED', label: 'Awaiting Offload', params: { status: 'ARRIVED' }, icon: HourglassIcon },
  { key: 'OFFLOADED', label: 'Offloaded', params: { status: 'OFFLOADED,CLOSED' }, icon: CheckCircleIcon },
  { key: 'REVIEW', label: 'Needs Review', params: { reviewRequired: 'true' }, icon: WarningAmberIcon },
];
const COUNT_QUERIES = Object.fromEntries(TABS.map((t) => [t.key, t.params]));

/** The cargo a shipment carries, in a few words. */
export const cargoOf = (r) => r.cargoType?.name || r.cargoDescription || r.cargoCategory || (r.containerSize === 'LOOSE' ? 'Loose cargo' : r.containerSize ? `Container ${String(r.containerSize).replace(/^C/, '')}ft` : null);

/** Allocations per day over the last `days` days, oldest first. */
export function allocationTrend(rows = [], days = 7, now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
  const buckets = Array.from({ length: days }, (_, i) => ({ day: new Date(start.getTime() + i * DAY), count: 0 }));
  for (const r of rows) {
    if (!r.allocationDate) continue;
    const at = new Date(r.allocationDate);
    const i = Math.floor((new Date(at.getFullYear(), at.getMonth(), at.getDate()) - start) / DAY);
    if (i >= 0 && i < days) buckets[i].count += 1;
  }
  return buckets;
}

/** Shipments by cargo, the biggest few and the rest as "Others". */
export function cargoMix(rows = [], top = 3) {
  const by = new Map();
  for (const r of rows) {
    const k = cargoOf(r) || 'Not recorded';
    by.set(k, (by.get(k) || 0) + 1);
  }
  const sorted = [...by.entries()].sort((a, b) => b[1] - a[1]);
  const head = sorted.slice(0, top).map(([name, count]) => ({ name, count }));
  const rest = sorted.slice(top).reduce((s, [, c]) => s + c, 0);
  if (rest) head.push({ name: 'Others', count: rest });
  const total = rows.length || 1;
  return head.map((x) => ({ ...x, percent: Math.round((x.count / total) * 100) }));
}

/** What happened lately: allocations, loadings and deliveries, newest first. */
export function recentActivity(rows = [], limit = 5) {
  const events = [];
  for (const r of rows) {
    const truck = r.truckNumber || 'a truck';
    if (r.allocationDate) events.push({ key: `a-${r.id}`, at: r.allocationDate, kind: 'ALLOCATED', title: `Shipment allocated – ${truck}`, detail: [shipmentRef(r), r.clientName].filter(Boolean).join(' · '), id: r.id });
    if (r.loadedTonnesEnteredAt) events.push({ key: `l-${r.id}`, at: r.loadedTonnesEnteredAt, kind: 'LOADED', title: `Loading recorded – ${truck}`, detail: [tonnes(r.loadedTonnes), cargoOf(r)].filter((x) => x && x !== '—').join(' · '), id: r.id });
    if (r.offloadedTonnesEnteredAt) events.push({ key: `o-${r.id}`, at: r.offloadedTonnesEnteredAt, kind: 'OFFLOADED', title: `Cargo delivered – ${truck}`, detail: [tonnes(r.offloadedTonnes), r.offloadingPoint].filter((x) => x && x !== '—').join(' · '), id: r.id });
  }
  return events.sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, limit);
}

function Kpi({ icon: Icon, color, value, label, hint, active, onClick }) {
  const d = useDeck();
  return (
    <Tooltip title={hint || ''} describeChild>
      <ButtonBase
        onClick={onClick} aria-pressed={!!active}
        sx={{
          display: 'block', width: '100%', textAlign: 'left', minWidth: 0,
          px: 1.4, py: 1.2, borderRadius: '16px', bgcolor: alpha(color, d.dark ? 0.16 : 0.07),
          border: '1.5px solid', borderColor: active ? alpha(color, 0.65) : alpha(color, 0.16),
          transition: 'border-color .15s ease, transform .15s ease, box-shadow .15s ease',
          '&:hover': { transform: 'translateY(-1px)', boxShadow: `0 10px 22px -16px ${color}` },
        }}
      >
        {/* Icon and number on one line, the label under them: fits a narrow card. */}
        <Stack direction="row" spacing={1} alignItems="center">
          <Box sx={{ width: 36, height: 36, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color, bgcolor: alpha(color, d.dark ? 0.26 : 0.15) }}>
            <Icon sx={{ fontSize: 20 }} />
          </Box>
          <Typography sx={{ fontSize: 24, fontWeight: 900, lineHeight: 1, letterSpacing: '-0.03em', fontVariantNumeric: 'tabular-nums' }}>{value ?? '—'}</Typography>
        </Stack>
        <Typography sx={{ fontSize: 12.5, fontWeight: 750, color, mt: 0.75 }} noWrap title={label}>{label}</Typography>
      </ButtonBase>
    </Tooltip>
  );
}

/**
 * The loading bay, top right: the fleet's truck in a lit bay with what is
 * waiting, loaded and on the road. A picture of the operation, drawn from the
 * truck the dashboards already use — no stock photo of somebody else's yard.
 */
function LoadingBay({ waiting, loaded, inTransit, today }) {
  return (
    <Box sx={{
      position: 'relative', height: '100%', minHeight: 300, borderRadius: '22px', overflow: 'hidden',
      background: 'linear-gradient(160deg, #1e1b4b 0%, #312e81 45%, #4338ca 100%)', color: '#fff',
      boxShadow: '0 22px 44px -28px rgba(49,46,129,.8)',
    }}
    >
      {/* the bay: roof beams, a lit floor, the truck in the light */}
      <Box aria-hidden sx={{ position: 'absolute', inset: 0, backgroundImage: 'repeating-linear-gradient(90deg, rgba(255,255,255,.06) 0 2px, transparent 2px 64px)', maskImage: 'linear-gradient(180deg, #000 0%, transparent 45%)', WebkitMaskImage: 'linear-gradient(180deg, #000 0%, transparent 45%)' }} />
      <Box aria-hidden sx={{ position: 'absolute', left: '-10%', right: '-10%', bottom: 0, height: '42%', background: 'radial-gradient(60% 70% at 50% 0%, rgba(165,180,252,.45), transparent 70%), linear-gradient(180deg, rgba(255,255,255,.05), rgba(15,23,42,.35))' }} />
      <Box aria-hidden sx={{ position: 'absolute', top: -60, right: -40, width: 260, height: 260, borderRadius: '50%', background: 'radial-gradient(circle, rgba(250,204,21,.32), transparent 65%)' }} />
      <Box sx={{ position: 'relative', p: 2.25 }}>
        <Typography sx={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '0.12em', textTransform: 'uppercase', opacity: 0.8 }}>Loading bay · {today}</Typography>
        <Typography sx={{ fontSize: 22, fontWeight: 900, letterSpacing: '-0.02em', mt: 0.25 }}>{waiting ? `${waiting} truck${waiting === 1 ? '' : 's'} waiting to load` : 'No truck waiting'}</Typography>
        <Stack direction="row" spacing={1} sx={{ mt: 1.25 }} flexWrap="wrap" useFlexGap>
          {[['Loaded', loaded, '#fbbf24'], ['On the road', inTransit, '#93c5fd']].map(([label, n, c]) => (
            <Stack key={label} direction="row" spacing={0.75} alignItems="center" sx={{ px: 1.1, py: 0.4, borderRadius: 999, bgcolor: 'rgba(255,255,255,.12)', backdropFilter: 'blur(6px)' }}>
              <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: c }} />
              <Typography sx={{ fontSize: 12.5, fontWeight: 750 }}>{n ?? 0} {label.toLowerCase()}</Typography>
            </Stack>
          ))}
        </Stack>
      </Box>
      <Box component="img" src={TRUCK_PICTURE} alt="" aria-hidden sx={{ position: 'absolute', left: '50%', bottom: '7%', transform: 'translateX(-50%)', width: '88%', maxWidth: 360, maxHeight: '45%', objectFit: 'contain', filter: 'drop-shadow(0 18px 18px rgba(0,0,0,.45))' }} />
    </Box>
  );
}

function CardTitle({ children, action }) {
  return (
    <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 1.25 }}>
      <Typography sx={{ fontWeight: 850, fontSize: 15 }}>{children}</Typography>
      {action}
    </Stack>
  );
}

function Fact({ icon: Icon, children }) {
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
      <Icon sx={{ fontSize: 18, color: 'text.secondary', flexShrink: 0 }} />
      <Typography sx={{ fontSize: 13.5, minWidth: 0 }} noWrap component="div">{children}</Typography>
    </Stack>
  );
}

const STEP_ICON = { load: InventoryIcon, 'start-transit': RouteIcon, BORDER_IN: LoginIcon, BORDER_OUT: LogoutIcon, arrive: FlagIcon, offload: CheckCircleIcon };

/** The shipment's next step (Record loading, Start journey, Mark arrived, Record offloading), if this person may take it. */
function StepButton({ row, steps, fullWidth = false }) {
  const step = steps?.stepFor(row);
  if (!step) return null;
  const busy = steps.busyId === row.id;
  const Icon = STEP_ICON[step.form || step.quick || step.milestone] || ArrowForwardIcon;
  return (
    <Button
      size="small" variant="contained" disableElevation fullWidth={fullWidth} disabled={busy}
      startIcon={busy ? <CircularProgress size={14} color="inherit" /> : <Icon sx={{ fontSize: 17 }} />}
      onClick={(e) => { e.stopPropagation(); steps.takeStep(row, step); }}
      sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px', whiteSpace: 'nowrap', bgcolor: STAGE_COLOUR[row.status], '&:hover': { bgcolor: STAGE_COLOUR[row.status], filter: 'brightness(.92)' } }}
    >
      {step.label}
    </Button>
  );
}

/** One shipment at the bay: the truck, what it carries, where, and how far along. */
function OperationSlide({ row, onOpen, steps }) {
  const progress = STAGE_PROGRESS[row.status] ?? 0;
  const still = { '@media (prefers-reduced-motion: reduce)': { animation: 'none' } };
  return (
    <Box sx={{ display: 'grid', gap: { xs: 1.5, md: 2.25 }, alignItems: 'center', gridTemplateColumns: { xs: '1fr', md: '280px minmax(0, 1fr) 170px' } }}>
      <Stack alignItems="center" spacing={1} sx={{ overflow: 'hidden' }}>
        {/* The truck drives in from the left and settles. */}
        <Box
          component="img" src={TRUCK_PICTURE} alt={`Truck ${row.truckNumber || ''}`}
          sx={{
            width: '100%', maxWidth: 280, objectFit: 'contain',
            '@keyframes opDriveIn': { '0%': { opacity: 0, transform: 'translateX(-60%)' }, '75%': { opacity: 1, transform: 'translateX(4%)' }, '100%': { opacity: 1, transform: 'none' } },
            animation: 'opDriveIn .7s cubic-bezier(.2,.8,.2,1) both', ...still,
          }}
        />
        <Box sx={{
          px: 1.75, py: 0.3, borderRadius: '10px', border: '2px solid', borderColor: 'text.primary', fontSize: 16, fontWeight: 900, letterSpacing: '0.04em',
          '@keyframes opPop': { from: { opacity: 0, transform: 'scale(.85)' }, to: { opacity: 1, transform: 'none' } },
          animation: 'opPop .35s .35s cubic-bezier(.2,.8,.2,1) both', ...still,
        }}
        >
          {row.truckNumber || '—'}
        </Box>
      </Stack>
      <Stack spacing={0.9} sx={{
        minWidth: 0,
        '@keyframes opSlide': { from: { opacity: 0, transform: 'translateX(28px)' }, to: { opacity: 1, transform: 'none' } },
        // The facts slide in one after another, behind the truck.
        '& > *': { animation: 'opSlide .45s cubic-bezier(.2,.8,.2,1) both', ...still },
        ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`& > :nth-of-type(${n})`, { animationDelay: `${0.1 + n * 0.05}s` }])),
      }}
      >
        <Fact icon={LayersIcon}>Shipment: <b>{shipmentRef(row)}</b></Fact>
        {needsRoute(row)
          ? <Fact icon={PlaceIcon}><Box component="span" sx={{ color: '#b45309', fontWeight: 800 }}>Booked truck — route to be added by the TC</Box></Fact>
          : <Fact icon={PlaceIcon}><b>{row.loadingPoint || '—'}</b> → <b>{row.offloadingPoint || '—'}</b></Fact>}
        <Fact icon={CategoryIcon}>Cargo: {cargoOf(row) || 'Not recorded'}</Fact>
        <Fact icon={BusinessIcon}>Client: {row.clientName || '—'}</Fact>
        <Fact icon={ScaleIcon}>Loaded: <b>{tonnes(row.loadedTonnes)}</b>{row.offloadedTonnes != null && <> · Delivered: <b>{tonnes(row.offloadedTonnes)}</b></>}</Fact>
        <Box sx={{ pt: 0.5 }}>
          <Stack direction="row" justifyContent="space-between"><Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Journey progress · {cargoStatusLabel(row.status)}</Typography><Typography sx={{ fontSize: 14, fontWeight: 850 }}>{progress}%</Typography></Stack>
          <LinearProgress variant="determinate" value={progress} sx={{ mt: 0.5, height: 9, borderRadius: 99, bgcolor: (t) => alpha(t.palette.primary.main, 0.12), '& .MuiLinearProgress-bar': { bgcolor: STAGE_COLOUR[row.status] || 'primary.main' } }} />
        </Box>
      </Stack>
      <Stack spacing={1} sx={{
        p: 1.5, borderRadius: '14px', bgcolor: (t) => alpha(t.palette.primary.main, 0.05),
        '@keyframes opRise': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } },
        animation: 'opRise .45s .3s cubic-bezier(.2,.8,.2,1) both', ...still,
      }}
      >
        <Stack direction="row" spacing={1} alignItems="center">
          <ScheduleIcon sx={{ color: 'primary.main' }} />
          <Box><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Allocated</Typography><Typography sx={{ fontSize: 15, fontWeight: 850 }}>{fmtDay(row.allocationDate)}</Typography></Box>
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center">
          <FlagIcon sx={{ color: 'primary.main' }} />
          <Box><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Expected offload</Typography><Typography sx={{ fontSize: 15, fontWeight: 850 }}>{row.expectedOffloadingAt ? fmtDay(row.expectedOffloadingAt) : 'Not set'}</Typography></Box>
        </Stack>
        <StepButton row={row} steps={steps} fullWidth />
        {onOpen && <Button size="small" onClick={() => onOpen(row.id)} sx={{ textTransform: 'none', fontWeight: 750, alignSelf: 'flex-start' }}>Open shipment</Button>}
      </Stack>
    </Box>
  );
}

/**
 * Every truck at the bay (allocated or loaded), one at a time. It moves to the
 * next on the admin's time for the Cargo card (Settings → Dashboard truck
 * rotation), as the other dashboards' truck cards do, and holds while the
 * pointer or focus is on it. The arrows and dots move it by hand.
 */
export function CurrentOperation({ rows = [], onOpen, steps, rotateMs: rotateOverride }) {
  const configuredMs = useRotationMs('cargo');
  const rotateMs = rotateOverride ?? configuredMs;
  const [at, setAt] = useState(0);
  const [held, setHeld] = useState(false);
  const count = rows.length;
  const i = count ? at % count : 0;
  const row = rows[i];
  const go = (n) => setAt(((n % count) + count) % count);

  // Restarted on every move, so a truck picked by hand gets its full time.
  useEffect(() => {
    if (!rotateMs || count < 2 || held) return undefined;
    const id = window.setInterval(() => setAt((n) => (n + 1) % count), rotateMs);
    return () => window.clearInterval(id);
  }, [rotateMs, count, held, at]);

  if (!row) {
    return (
      <Glass sx={{ p: 2, height: '100%' }}>
        <CardTitle>Current Loading Operation</CardTitle>
        <Stack alignItems="center" justifyContent="center" spacing={1} sx={{ py: 3, color: 'text.secondary', textAlign: 'center' }}>
          <Box component="img" src={TRUCK_PICTURE} alt="" aria-hidden sx={{ width: 220, opacity: 0.55 }} />
          <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>No truck is loading right now.</Typography>
          <Typography sx={{ fontSize: 12.5 }}>A shipment appears here as soon as it is allocated to a truck.</Typography>
        </Stack>
      </Glass>
    );
  }
  const arrow = { width: 30, height: 30, border: '1px solid', borderColor: 'divider', borderRadius: '10px' };
  const timed = !!rotateMs && !held;
  return (
    <Glass
      sx={{ p: 2, height: '100%', display: 'flex', flexDirection: 'column' }}
      onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}
    >
      <CardTitle action={(
        <Stack direction="row" spacing={0.75} alignItems="center">
          <CargoStatusChip status={row.status} />
          {count > 1 && (
            <>
              <Typography sx={{ fontSize: 12.5, fontWeight: 750, color: 'text.secondary', fontVariantNumeric: 'tabular-nums', px: 0.5, whiteSpace: 'nowrap' }}>{i + 1} of {count}</Typography>
              <IconButton size="small" aria-label="Previous truck" onClick={() => go(i - 1)} sx={arrow}><ChevronLeftIcon fontSize="small" /></IconButton>
              <IconButton size="small" aria-label="Next truck" onClick={() => go(i + 1)} sx={arrow}><ChevronRightIcon fontSize="small" /></IconButton>
            </>
          )}
        </Stack>
      )}
      >
        Current Loading Operation
      </CardTitle>
      {/* Keyed on the shipment, so each change remounts the slide and replays its entrance. */}
      <Box key={row.id} sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
        <OperationSlide row={row} onOpen={onOpen} steps={steps} />
      </Box>
      {count > 1 && (
        <Stack direction="row" spacing={0.6} justifyContent="center" alignItems="center" sx={{ mt: 1 }}>
          {rows.map((r, n) => (
            <Box
              key={r.id} component="button" type="button" onClick={() => go(n)}
              aria-label={`Show ${r.truckNumber || shipmentRef(r)}`} aria-current={n === i ? 'true' : undefined}
              sx={{
                all: 'unset', cursor: 'pointer', height: 6, borderRadius: 99, position: 'relative', overflow: 'hidden',
                width: n === i ? 28 : 6, transition: 'width .3s ease',
                bgcolor: (t) => alpha(t.palette.primary.main, n === i ? 0.18 : 0.25),
                '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
              }}
            >
              {/* The current dot fills over the time this truck is shown. */}
              {n === i && (
                <Box
                  key={`${r.id}-${at}-${timed}`}
                  sx={{
                    position: 'absolute', inset: 0, bgcolor: 'primary.main', borderRadius: 99, transformOrigin: 'left',
                    '@keyframes opTimer': { from: { transform: 'scaleX(0)' }, to: { transform: 'scaleX(1)' } },
                    animation: timed ? `opTimer ${rotateMs}ms linear both` : 'none',
                  }}
                />
              )}
            </Box>
          ))}
        </Stack>
      )}
    </Glass>
  );
}

/** Shipments by stage, as a ring. */
function StageRing({ stats }) {
  const parts = [
    ['ALLOCATED', 'Awaiting load', stats.ALLOCATED], ['LOADED', 'Loaded', stats.LOADED], ['IN_TRANSIT', 'In transit', stats.IN_TRANSIT],
    ['ARRIVED', 'Awaiting offload', stats.ARRIVED], ['OFFLOADED', 'Offloaded', stats.OFFLOADED],
  ].map(([key, label, value]) => ({ key, label, value: value || 0, color: STAGE_COLOUR[key] }));
  const total = parts.reduce((s, p) => s + p.value, 0);
  let at = 0;
  const ring = total ? `conic-gradient(${parts.map((p) => { const from = at; at += (p.value / total) * 360; return `${p.color} ${from}deg ${at}deg`; }).join(', ')})` : '#e5e7eb';
  return (
    <Glass sx={{ p: 2, height: '100%' }}>
      <CardTitle>Shipments by Stage</CardTitle>
      <Stack direction="row" spacing={2} alignItems="center">
        <Box sx={{ position: 'relative', width: 112, height: 112, flexShrink: 0, borderRadius: '50%', background: ring }}>
          <Box sx={{ position: 'absolute', inset: 14, borderRadius: '50%', bgcolor: 'background.paper', display: 'grid', placeItems: 'center', textAlign: 'center' }}>
            <Box><Typography sx={{ fontSize: 22, fontWeight: 900, lineHeight: 1 }}>{total}</Typography><Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>Shipments</Typography></Box>
          </Box>
        </Box>
        <Stack spacing={0.55} sx={{ flex: 1, minWidth: 0 }}>
          {parts.map((p) => (
            <Stack key={p.key} direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
              <Stack direction="row" spacing={0.9} alignItems="center" sx={{ minWidth: 0 }}><Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: p.color, flexShrink: 0 }} /><Typography sx={{ fontSize: 12.5 }} noWrap>{p.label}</Typography></Stack>
              <Typography sx={{ fontSize: 12.5, fontWeight: 800 }}>{p.value} <Box component="span" sx={{ color: 'text.secondary', fontWeight: 600 }}>({total ? Math.round((p.value / total) * 100) : 0}%)</Box></Typography>
            </Stack>
          ))}
        </Stack>
      </Stack>
    </Glass>
  );
}

/** Allocations over the last seven days, as a small area chart (SVG, no chart library). */
function Trend({ buckets }) {
  const max = Math.max(4, ...buckets.map((b) => b.count));
  const W = 300; const H = 120; const pad = 8;
  const x = (i) => pad + (i * (W - 2 * pad)) / Math.max(1, buckets.length - 1);
  const y = (v) => H - pad - (v / max) * (H - 2 * pad);
  const line = buckets.map((b, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(b.count).toFixed(1)}`).join(' ');
  const area = `${line} L${x(buckets.length - 1).toFixed(1)},${H - pad} L${x(0).toFixed(1)},${H - pad} Z`;
  const total = buckets.reduce((s, b) => s + b.count, 0);
  return (
    <Glass sx={{ p: 2, height: '100%' }}>
      <CardTitle action={<Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{total} allocated</Typography>}>Allocation Trend <Box component="span" sx={{ fontWeight: 600, color: 'text.secondary', fontSize: 13 }}>(Last 7 Days)</Box></CardTitle>
      <Box component="svg" viewBox={`0 0 ${W} ${H}`} sx={{ width: '100%', height: 120, display: 'block', color: 'primary.main' }} role="img" aria-label={`${total} shipments allocated in the last 7 days`}>
        <defs><linearGradient id="cargoTrend" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="currentColor" stopOpacity="0.28" /><stop offset="100%" stopColor="currentColor" stopOpacity="0" /></linearGradient></defs>
        <path d={area} fill="url(#cargoTrend)" />
        <path d={line} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" />
        {buckets.map((b, i) => <circle key={i} cx={x(i)} cy={y(b.count)} r="3.5" fill="#fff" stroke="currentColor" strokeWidth="2" />)}
      </Box>
      <Stack direction="row" justifyContent="space-between" sx={{ mt: 0.5 }}>
        {buckets.map((b) => <Typography key={b.day.toISOString()} sx={{ fontSize: 11, color: 'text.secondary' }}>{b.day.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}</Typography>)}
      </Stack>
    </Glass>
  );
}

function CargoTypes({ mix }) {
  return (
    <Glass sx={{ p: 2, height: '100%' }}>
      <CardTitle>Cargo by Type <Box component="span" sx={{ fontWeight: 600, color: 'text.secondary', fontSize: 13 }}>(Last 7 Days)</Box></CardTitle>
      {!mix.length ? <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No cargo allocated in the last seven days.</Typography> : (
        <Stack spacing={1.3}>
          {mix.map((m) => (
            <Stack key={m.name} direction="row" spacing={1.25} alignItems="center">
              <Typography sx={{ fontSize: 13, width: '34%', flexShrink: 0 }} noWrap title={m.name}>{m.name}</Typography>
              <LinearProgress variant="determinate" value={m.percent} sx={{ flex: 1, height: 9, borderRadius: 99, bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }} />
              <Typography sx={{ fontSize: 13, fontWeight: 850, width: 40, textAlign: 'right' }}>{m.percent}%</Typography>
            </Stack>
          ))}
        </Stack>
      )}
    </Glass>
  );
}

/** Trucks allocated and waiting to load, oldest allocation first. */
function Waiting({ rows, onOpen, onAll, steps }) {
  return (
    <Glass sx={{ p: 2 }}>
      <CardTitle action={onAll && <Button size="small" endIcon={<ArrowForwardIcon />} onClick={onAll} sx={{ textTransform: 'none', fontWeight: 750 }}>View All</Button>}>Waiting to Load</CardTitle>
      {!rows.length ? <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No truck is waiting to load.</Typography> : (
        <Stack spacing={0.75}>
          {rows.map((r) => (
            <Stack key={r.id} direction="row" alignItems="center" spacing={0.75} sx={{ borderRadius: '12px', '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.05) } }}>
              <ButtonBase onClick={() => onOpen(r.id)} sx={{ flex: 1, minWidth: 0, justifyContent: 'flex-start', gap: 1.25, px: 1, py: 0.9, borderRadius: '12px', textAlign: 'left' }}>
                <Box component="img" src={TRACTOR_PICTURE} alt="" aria-hidden sx={{ width: 40, height: 28, objectFit: 'contain', flexShrink: 0 }} />
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Typography sx={{ fontSize: 13.5, fontWeight: 800 }} noWrap>{r.truckNumber || '—'} – {cargoOf(r) || shipmentRef(r)}</Typography>
                  <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{[r.clientName, `allocated ${fmtDay(r.allocationDate)}`].filter(Boolean).join(' · ')}</Typography>
                </Box>
              </ButtonBase>
              <Box sx={{ flexShrink: 0, pr: 0.75 }}>{steps?.stepFor(r) ? <StepButton row={r} steps={steps} /> : <CargoStatusChip status={r.status} />}</Box>
            </Stack>
          ))}
        </Stack>
      )}
    </Glass>
  );
}

const ACTIVITY_LOOK = { ALLOCATED: [ScheduleIcon, '#6366f1'], LOADED: [InventoryIcon, '#f59e0b'], OFFLOADED: [CheckCircleIcon, '#16a34a'] };

function Activity({ events, onOpen, onAll }) {
  return (
    <Glass sx={{ p: 2 }}>
      <CardTitle action={onAll && <Button size="small" endIcon={<ArrowForwardIcon />} onClick={onAll} sx={{ textTransform: 'none', fontWeight: 750 }}>View All</Button>}>Recent Activities</CardTitle>
      {!events.length ? <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Nothing has happened in the last seven days.</Typography> : (
        <Stack spacing={0.5}>
          {events.map((e) => {
            const [Icon, color] = ACTIVITY_LOOK[e.kind];
            return (
              <ButtonBase key={e.key} onClick={() => onOpen(e.id)} sx={{ justifyContent: 'flex-start', alignItems: 'flex-start', gap: 1.25, px: 0.75, py: 0.9, borderRadius: '12px', textAlign: 'left', '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.05) } }}>
                <Box sx={{ width: 36, height: 36, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color, bgcolor: alpha(color, 0.12) }}><Icon sx={{ fontSize: 19 }} /></Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontSize: 13.5, fontWeight: 800 }} noWrap>{e.title}</Typography>
                  <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{[`${fmtDay(e.at)} · ${fmtTime(e.at)}`, e.detail].filter(Boolean).join(' · ')}</Typography>
                </Box>
              </ButtonBase>
            );
          })}
        </Stack>
      )}
    </Glass>
  );
}

const COLUMNS = [
  { key: 'identity', label: 'Truck', group: 'Details', locked: true },
  { key: 'shipment', label: 'Shipment No.', group: 'Details' },
  { key: 'client', label: 'Client', group: 'Details' },
  { key: 'cargo', label: 'Cargo', group: 'Details' },
  { key: 'route', label: 'Route', group: 'Details' },
  { key: 'tonnes', label: 'Tonnes (loaded → delivered)', group: 'Status' },
  { key: 'progress', label: 'Progress', group: 'Status' },
  { key: 'allocated', label: 'Allocated', group: 'Status' },
  { key: 'status', label: 'Status', group: 'Status' },
  { key: 'step', label: 'Next step', group: 'Status' },
];

/** switcher: the Operations / Performance switch; onNewShipment: opens the New shipment panel. */
export default function CargoDashboard({ switcher = null, onNewShipment }) {
  const navigate = useNavigate();
  const newShipment = () => (onNewShipment ? onNewShipment() : navigate('/fleet/trips?new=trip'));
  const { locations, clients } = useCargoMasters();
  const { offloadingPoints: destinations, clients: clientOptions } = useShipmentPoints();
  const [stats, setStats] = useState({});
  const [statsLoading, setStatsLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [recent, setRecent] = useState([]);
  const [waiting, setWaiting] = useState([]);
  const [atBay, setAtBay] = useState([]);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [queueLoading, setQueueLoading] = useState(true);
  const [tab, setTab] = useState('ALL');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [client, setClient] = useState(null);
  const [destination, setDestination] = useState(null);
  const [detailId, setDetailId] = useState(null);
  const { hidden, setHidden, status: columnsStatus } = useTableColumns('cargo.shipments');
  // The next step for each truck — loading, journey, arrival, offloading — right here on the dashboard.
  const steps = useShipmentStep({ onDone: () => refresh() });
  const on = (key) => !hidden.has(key);

  useEffect(() => {
    const id = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(id);
  }, [searchInput]);
  useEffect(() => { setPage(1); }, [search, client, destination, tab]);

  // Figures, the week's shipments and what is loading — each count is a query's meta.total, so exact.
  const load = useCallback(async () => {
    setStatsLoading(true);
    const since = new Date(Date.now() - 6 * DAY); since.setHours(0, 0, 0, 0);
    try {
      const counts = await Promise.all(Object.values(COUNT_QUERIES).map((params) => api.get('/fleet/cargo/shipments', { params: { ...params, limit: 1 }, _silent: true })));
      setStats(Object.fromEntries(Object.keys(COUNT_QUERIES).map((k, i) => [k, counts[i].data.meta?.total ?? 0])));
      setFailed(false);
    } catch {
      setStats({}); setFailed(true);
    } finally {
      setStatsLoading(false);
    }
    const [week, waitingRes, loadingRes] = await Promise.all([
      api.get('/fleet/cargo/shipments', { params: { dateFrom: since.toISOString(), limit: 200 }, _silent: true }).catch(() => null),
      api.get('/fleet/cargo/shipments', { params: { status: 'ALLOCATED', limit: 4 }, _silent: true }).catch(() => null),
      api.get('/fleet/cargo/shipments', { params: { status: 'ALLOCATED,LOADED', limit: 30 }, _silent: true }).catch(() => null),
    ]);
    setRecent(week?.data?.data || []);
    setWaiting(waitingRes?.data?.data || []);
    setAtBay(loadingRes?.data?.data || []);
  }, []);

  const loadQueue = useCallback(async () => {
    setQueueLoading(true);
    try {
      const { data } = await api.get('/fleet/cargo/shipments', {
        params: {
          ...(TABS.find((t) => t.key === tab)?.params || {}),
          ...(search ? { search } : {}),
          ...(client?.id ? { clientId: client.id } : {}),
          ...(destination?.name ? { offloadingPoint: destination.name } : {}),
          page, limit: perPage,
        },
        _silent: true,
      });
      setRows(data.data || []); setTotal(data.meta?.total ?? 0);
    } catch {
      setRows([]); setTotal(0);
    } finally {
      setQueueLoading(false);
    }
  }, [tab, search, client, destination, page, perPage]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadQueue(); }, [loadQueue]);
  const refresh = () => { load(); loadQueue(); };

  const trend = useMemo(() => allocationTrend(recent), [recent]);
  const mix = useMemo(() => cargoMix(recent), [recent]);
  const events = useMemo(() => recentActivity(recent), [recent]);
  const calm = !failed && !stats.REVIEW;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const today = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const showTab = (key) => () => setTab((t) => (t === key ? 'ALL' : key));
  const shownCols = COLUMNS.filter((c) => on(c.key)).length;

  return (
    <Deck label="Cargo dashboard">
      {/* ── Title ── */}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ mb: 1.75 }}>
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
          <Box sx={{ width: 46, height: 46, borderRadius: '14px', display: 'grid', placeItems: 'center', flexShrink: 0, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><InventoryIcon /></Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography component="h1" sx={{ fontSize: 24, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.15 }}>Cargo Loading</Typography>
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Allocate, load and deliver cargo across the fleet.</Typography>
          </Box>
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          {switcher}
          {!statsLoading && !failed && <StatusPill label={calm ? 'All clear' : `${stats.REVIEW} need${stats.REVIEW === 1 ? 's' : ''} review`} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ px: 1.5, height: 38, borderRadius: '12px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
            <EventIcon sx={{ fontSize: 18, color: 'primary.main' }} /><Typography sx={{ fontSize: 13.5, fontWeight: 750 }}>Today, {today}</Typography>
          </Stack>
          <Tooltip title="Refresh"><span><IconButton aria-label="Refresh cargo dashboard" onClick={refresh} disabled={statsLoading} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '12px', width: 38, height: 38 }}><RefreshIcon sx={{ fontSize: 18 }} /></IconButton></span></Tooltip>
          <Button variant="outlined" onClick={() => navigate('/fleet/trips?type=cargo')} onPointerEnter={() => prefetchRoute('/fleet/trips')} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 750, height: 38 }}>All shipments</Button>
          <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={newShipment} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 38 }}>New trip</Button>
        </Stack>
      </Stack>

      {failed && (
        <Glass sx={{ p: 2, mb: 1.75 }}>
          <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
            <Typography sx={{ fontWeight: 700 }}>Could not load the cargo figures.</Typography>
            <Button variant="contained" disableElevation onClick={refresh} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>Try again</Button>
          </Stack>
        </Glass>
      )}

      {/* Left: figures, the operation, the charts, the shipments. Right, level with each: the bay, waiting to load, recent activity. */}
      <Box sx={{ display: 'grid', gap: 1.75, alignItems: 'start', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) 320px', xl: 'minmax(0, 1fr) 360px' } }}>
        {/* ── Seven figures ── */}
        <Box sx={{ gridColumn: { lg: 1 }, gridRow: { lg: 1 }, minWidth: 0 }}>
          {statsLoading && stats.ALL == null ? (
            <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, 1fr)', md: 'repeat(6, 1fr)' } }}>{[0, 1, 2, 3, 4, 5].map((k) => <Skeleton key={k} variant="rounded" height={76} sx={{ borderRadius: '16px' }} />)}</Box>
          ) : (
            <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0, 1fr))', md: 'repeat(6, minmax(0, 1fr))' } }}>
              <Kpi icon={LayersIcon} color="#4f46e5" value={stats.ALL} label="Total Allocated" hint="Every shipment ever allocated" active={tab === 'ALL'} onClick={() => setTab('ALL')} />
              <Kpi icon={GroupsIcon} color="#0891b2" value={clients.length} label="Clients" hint={`${clientOptions.length} with shipments`} onClick={() => navigate('/fleet/cargo/clients')} />
              <Kpi icon={PendingActionsIcon} color={STAGE_COLOUR.ALLOCATED} value={stats.ALLOCATED} label="Awaiting Load" hint="Allocated, not loaded" active={tab === 'ALLOCATED'} onClick={showTab('ALLOCATED')} />
              <Kpi icon={InventoryIcon} color="#16a34a" value={stats.LOADED} label="Loaded" hint="Loaded, not yet departed" active={tab === 'LOADED'} onClick={showTab('LOADED')} />
              <Kpi icon={RouteIcon} color={STAGE_COLOUR.IN_TRANSIT} value={stats.IN_TRANSIT} label="In Transit" hint="On the road" active={tab === 'IN_TRANSIT'} onClick={showTab('IN_TRANSIT')} />
              <Kpi icon={HourglassIcon} color="#f59e0b" value={stats.ARRIVED} label="Awaiting Offload" hint="At destination" active={tab === 'ARRIVED'} onClick={showTab('ARRIVED')} />
            </Box>
          )}
        </Box>

        {/* ── The bay, level with the figures and the operation ── */}
        <Box sx={{ gridColumn: { lg: 2 }, gridRow: { lg: '1 / span 2' }, alignSelf: 'stretch', display: { xs: 'none', lg: 'block' } }}>
          <LoadingBay waiting={stats.ALLOCATED} loaded={stats.LOADED} inTransit={stats.IN_TRANSIT} today={today} />
        </Box>

        <Box sx={{ gridColumn: { lg: 1 }, gridRow: { lg: 2 }, minWidth: 0 }}>
          <CurrentOperation rows={atBay} onOpen={setDetailId} steps={steps} />
        </Box>

        <Box sx={{ gridColumn: { lg: 1 }, gridRow: { lg: 3 }, alignSelf: 'stretch', minWidth: 0, display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', md: 'repeat(3, minmax(0, 1fr))', lg: 'repeat(2, minmax(0, 1fr))', xl: 'repeat(3, minmax(0, 1fr))' }, '& > :nth-of-type(3)': { gridColumn: { lg: '1 / -1', xl: 'auto' } } }}>
          <StageRing stats={stats} />
          <Trend buckets={trend} />
          <CargoTypes mix={mix} />
        </Box>
        <Box sx={{ gridColumn: { lg: 2 }, gridRow: { lg: 3 }, alignSelf: 'stretch', minWidth: 0, '& > *': { height: '100%' } }}>
          <Waiting rows={waiting} onOpen={setDetailId} onAll={() => setTab('ALLOCATED')} steps={steps} />
        </Box>

        <Box sx={{ gridColumn: { lg: 1 }, gridRow: { lg: 4 }, minWidth: 0 }}>
          {/* ── The shipments: all of them, with a tab per stage ── */}
          <Glass sx={{ overflow: 'hidden' }}>
            <Stack direction="row" spacing={0.75} sx={{ px: 1.5, pt: 1.5, overflowX: 'auto' }}>
              {TABS.map((t) => {
                const active = tab === t.key;
                return (
                  <ButtonBase
                    key={t.key} onClick={() => setTab(t.key)} aria-pressed={active}
                    sx={{ flexShrink: 0, gap: 0.75, px: 1.5, py: 0.75, borderRadius: '10px', fontSize: 13, fontWeight: 750, border: '1px solid', borderColor: active ? 'primary.main' : 'divider', color: active ? '#fff' : 'text.primary', bgcolor: active ? 'primary.main' : 'background.paper', boxShadow: active ? (th) => `0 8px 18px -10px ${th.palette.primary.main}` : 'none' }}
                  >
                    <t.icon sx={{ fontSize: 17 }} />{t.label} ({stats[t.key] ?? '…'})
                  </ButtonBase>
                );
              })}
            </Stack>
            <Box sx={{ display: 'grid', gap: 1, px: 1.5, py: 1.5, alignItems: 'center', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: '2fr 1fr 1fr auto' } }}>
              <TextField size="small" placeholder="Search truck, client, shipment, driver or container" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px' } }} />
              <Autocomplete size="small" options={clientOptions} value={client} onChange={(_e, v) => setClient(v)} getOptionLabel={(o) => o?.name || ''} isOptionEqualToValue={(a, b) => a.id === b.id} renderInput={(params) => <TextField {...params} placeholder="All clients" />} />
              <Autocomplete size="small" options={destinations} value={destination} onChange={(_e, v) => setDestination(v)} getOptionLabel={(o) => o?.name || ''} isOptionEqualToValue={(a, b) => a.name === b.name} renderInput={(params) => <TextField {...params} placeholder="All destinations" />} />
              <ColumnPicker columns={COLUMNS} hidden={hidden} onChange={setHidden} status={columnsStatus} />
            </Box>
            <Box sx={{ overflow: 'auto', maxHeight: { xs: 560, md: 'max(420px, calc(100vh - 300px))' } }}>
              <Box component="table" sx={{
                width: '100%', minWidth: 120 + shownCols * 96, borderCollapse: 'collapse',
                '& th': { textAlign: 'left', fontSize: 12.5, fontWeight: 800, color: 'text.secondary', px: 0.85, py: 1.1, whiteSpace: 'nowrap', borderTop: '1px solid', borderBottom: '1px solid', borderColor: 'divider', position: 'sticky', top: 0, zIndex: 1, bgcolor: (t) => (t.palette.mode === 'light' ? '#f8f9fc' : t.palette.background.paper) },
                '& td': { px: 0.85, py: 0.9, borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), verticalAlign: 'middle', fontSize: 13.5 },
                '& tbody tr': { cursor: 'pointer' }, '& tbody tr:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04) },
              }}
              >
                <thead>
                  <tr>
                    <th style={{ width: 40 }}>#</th>
                    <th>Truck</th>
                    {on('shipment') && <th>Shipment No.</th>}
                    {on('client') && <th>Client</th>}
                    {on('cargo') && <th>Cargo</th>}
                    {on('route') && <th>Route</th>}
                    {on('tonnes') && <th>Tonnes</th>}
                    {on('progress') && <th>Progress</th>}
                    {on('allocated') && <th>Allocated</th>}
                    {on('status') && <th>Status</th>}
                    {on('step') && <th>Next step</th>}
                    <th style={{ width: 36 }} aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => {
                    const progress = STAGE_PROGRESS[r.status] ?? 0;
                    return (
                      <tr key={r.id} onClick={() => setDetailId(r.id)}>
                        <td><Typography sx={{ fontSize: 13, color: 'text.secondary', fontWeight: 700 }}>{(page - 1) * perPage + i + 1}</Typography></td>
                        <td>
                          <Stack direction="row" spacing={1} alignItems="center">
                            <Box component="img" src={TRACTOR_PICTURE} alt="" aria-hidden sx={{ width: 34, height: 24, objectFit: 'contain', flexShrink: 0 }} />
                            <Typography sx={{ fontWeight: 850, fontSize: 14 }} noWrap>{r.truckNumber || '—'}</Typography>
                          </Stack>
                        </td>
                        {on('shipment') && <td><Typography sx={{ fontSize: 13.5, fontWeight: 700, color: 'primary.main' }} noWrap>{shipmentRef(r)}</Typography></td>}
                        {on('client') && <td><Typography sx={{ fontSize: 13.5, maxWidth: 125 }} noWrap title={r.clientName || ''}>{r.clientName || '—'}</Typography></td>}
                        {on('cargo') && <td><Typography sx={{ fontSize: 13.5, maxWidth: 120 }} noWrap title={cargoOf(r) || ''}>{cargoOf(r) || '—'}</Typography></td>}
                        {on('route') && <td><Typography sx={{ fontSize: 13.5, maxWidth: 140 }} noWrap title={[r.loadingPoint, r.offloadingPoint].filter(Boolean).join(' → ')}>{[r.loadingPoint, r.offloadingPoint].filter(Boolean).join(' → ') || '—'}</Typography></td>}
                        {on('tonnes') && (
                          <td style={{ whiteSpace: 'nowrap' }} title="Loaded → delivered">
                            {r.loadedTonnes == null ? '—' : <>{tonnes(r.loadedTonnes)}{r.offloadedTonnes != null && <Box component="span" sx={{ color: 'text.secondary' }}> → {tonnes(r.offloadedTonnes)}</Box>}</>}
                          </td>
                        )}
                        {on('progress') && (
                          <td>
                            <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 92 }}>
                              <LinearProgress variant="determinate" value={progress} sx={{ flex: 1, height: 7, borderRadius: 99, bgcolor: (t) => alpha(t.palette.text.primary, 0.08), '& .MuiLinearProgress-bar': { bgcolor: STAGE_COLOUR[r.status] || 'primary.main', borderRadius: 99 } }} />
                              <Typography sx={{ fontSize: 12.5, fontWeight: 800, width: 34, textAlign: 'right' }}>{progress}%</Typography>
                            </Stack>
                          </td>
                        )}
                        {on('allocated') && <td style={{ whiteSpace: 'nowrap' }} title={fmtDay(r.allocationDate)}>{r.allocationDate ? new Date(r.allocationDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '—'}</td>}
                        {on('status') && <td><CargoStatusChip status={r.status} /></td>}
                        {on('step') && <td onClick={(e) => e.stopPropagation()}><StepButton row={r} steps={steps} /></td>}
                        <td style={{ width: 36, padding: '0 4px' }} onClick={(e) => e.stopPropagation()}>
                          <Tooltip title="Open shipment"><IconButton size="small" aria-label={`Open ${shipmentRef(r)}`} onClick={() => setDetailId(r.id)} sx={{ color: 'primary.main' }}><VisibilityIcon fontSize="small" /></IconButton></Tooltip>
                        </td>
                      </tr>
                    );
                  })}
                  {!rows.length && (
                    <tr><td colSpan={20}>
                      <Stack alignItems="center" spacing={0.75} sx={{ py: 5, color: 'text.secondary', textAlign: 'center' }}>
                        <InventoryIcon sx={{ fontSize: 34, opacity: 0.5 }} />
                        <Typography sx={{ fontWeight: 700 }}>{queueLoading ? 'Loading shipments…' : search || client || destination ? 'No shipments match these filters.' : tab === 'ALL' ? 'No shipments yet.' : `Nothing under "${TABS.find((t) => t.key === tab)?.label}" right now.`}</Typography>
                        {!queueLoading && tab === 'ALL' && !search && !client && !destination && <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={newShipment} sx={{ textTransform: 'none', fontWeight: 750, borderRadius: '10px', mt: 0.5 }}>Allocate the first shipment</Button>}
                      </Stack>
                    </td></tr>
                  )}
                </tbody>
              </Box>
            </Box>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems="center" justifyContent="space-between" sx={{ px: 2, py: 1.5 }}>
              <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Showing {total ? (page - 1) * perPage + 1 : 0} – {Math.min(page * perPage, total)} of {total} shipments</Typography>
              <Stack direction="row" spacing={1.5} alignItems="center">
                <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Rows per page:</Typography>
                <TextField select size="small" value={perPage} onChange={(e) => { setPerPage(Number(e.target.value)); setPage(1); }} sx={{ width: 84 }}>
                  {[10, 25, 50, 100].map((n) => <MenuItem key={n} value={n}>{n}</MenuItem>)}
                </TextField>
                <Pagination count={pages} page={Math.min(page, pages)} onChange={(_e, p) => setPage(p)} color="primary" shape="rounded" size="small" />
              </Stack>
            </Stack>
          </Glass>
        </Box>
        <Box sx={{ gridColumn: { lg: 2 }, gridRow: { lg: 4 }, minWidth: 0 }}>
          <Activity events={events} onOpen={setDetailId} onAll={() => navigate('/fleet/trips?type=cargo')} />
        </Box>
      </Box>

      <CargoShipmentDetail
        open={!!(steps.form || detailId)} shipmentId={steps.form?.id || detailId} defaultAction={steps.form?.action || null}
        onClose={() => { setDetailId(null); steps.setForm(null); }} onUpdated={refresh} locations={locations} clients={clients}
      />
    </Deck>
  );
}
