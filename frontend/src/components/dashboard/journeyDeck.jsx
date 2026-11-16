/*
 * The journey half of the fleet dashboard.
 *
 * Counts tell you how big the fleet is; these panels tell you where it is.
 * Everything here is drawn from /fleet/dashboard/journeys, which measures each
 * journey leg by leg with the same engine as the TAT report — so a bar that
 * shows red here is a leg the report will also call late.
 *
 * Nothing in this file invents a number. Where a route has no configured leg
 * allowances there is no planned TAT, and the panels say so rather than
 * drawing a plausible-looking bar.
 */

import { useEffect, useMemo, useState } from 'react';
import { Box, LinearProgress, Stack, Tooltip, Typography, alpha } from '@mui/material';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip as ReTooltip } from 'recharts';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import CalendarIcon from '@mui/icons-material/CalendarTodayOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import HourglassIcon from '@mui/icons-material/HourglassBottomOutlined';
import FlagIcon from '@mui/icons-material/OutlinedFlagRounded';
import { Glass, StatusPill, useDeck } from './commandUi.jsx';
import TruckPicture from './TruckPicture.jsx';
import { useRotationMs } from '../../utils/dashboardRotation.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export const days = (n) => (n == null ? '—' : `${Math.round(n * 10) / 10}d`);
export const dayDate = (value) => (value
  ? new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  : '—');
const shortDate = (date) => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const weekday = (date) => date.toLocaleDateString('en-GB', { weekday: 'short' });

/** One vocabulary for leg health, so every panel colours a leg the same way. */
export function stageTone(stage) {
  if (!stage) return 'info';
  if (stage.status === 'BREACHED' || stage.status === 'LATE') return 'error';
  if (stage.status === 'APPROACHING') return 'warning';
  if (stage.status === 'ON_TIME') return 'success';
  return 'primary';
}

export function SectionTitle({ children, action }) {
  const d = useDeck();
  return (
    <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 1.6 }}>
      <Typography sx={{ fontWeight: 700, fontSize: d.fs(15), letterSpacing: '-0.02em' }}>{children}</Typography>
      {action}
    </Stack>
  );
}

/** A clickable word that looks like a link without carrying a button's weight. */
export function MoreLink({ label, onClick }) {
  const d = useDeck();
  return (
    <Box
      component="button"
      type="button"
      onClick={onClick}
      sx={{
        all: 'unset', cursor: 'pointer', fontSize: d.fs(12), fontWeight: 700, color: 'primary.main',
        borderRadius: 1, '&:hover': { textDecoration: 'underline' }, ...d.focus,
      }}
    >
      {label} →
    </Box>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/* The tile row                                                                */
/* ────────────────────────────────────────────────────────────────────────── */

/**
 * One compact figure.
 *
 * Deliberately smaller than the `Stat` tile the other dashboards use: seven of
 * these have to sit on one line, and a fleet controller reads this row as a
 * single sentence about the fleet rather than as seven separate cards.
 */
export function MetricTile({ icon: Icon, label, value, detail, chip, tone = 'info', onClick, loading }) {
  const d = useDeck();
  const color = d.tone(tone);
  const strong = tone === 'error' || tone === 'success';

  return (
    <Box
      component={onClick ? 'button' : 'div'}
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      sx={{
        all: onClick ? 'unset' : undefined, boxSizing: 'border-box', display: 'block',
        width: '100%', minWidth: 0, textAlign: 'left',
        ...d.card, borderRadius: '14px', px: 1.3, py: 1.05,
        cursor: onClick ? 'pointer' : 'default', ...(onClick ? d.focus : {}),
        transition: 'transform .15s ease, border-color .15s ease',
        '&:hover': onClick ? { transform: 'translateY(-2px)', borderColor: alpha(color, 0.4) } : undefined,
      }}
    >
      <Stack direction="row" alignItems="center" spacing={0.85} sx={{ minWidth: 0 }}>
        {Icon && (
          <Box sx={{
            width: 26, height: 26, borderRadius: '8px', flexShrink: 0, display: 'grid', placeItems: 'center',
            color, bgcolor: alpha(color, d.dark ? 0.2 : 0.1),
          }}
          >
            <Icon sx={{ fontSize: 15 }} />
          </Box>
        )}
        <Tooltip title={label}>
          <Typography sx={{ fontSize: d.fs(11.5), fontWeight: 700, color: 'text.secondary', minWidth: 0 }} noWrap>
            {label}
          </Typography>
        </Tooltip>
      </Stack>
      <Stack direction="row" alignItems="baseline" spacing={0.7} sx={{ mt: 0.55, minWidth: 0 }}>
        <Typography sx={{
          fontSize: d.fs(23), fontWeight: 800, letterSpacing: '-0.04em', lineHeight: 1.1,
          fontVariantNumeric: 'tabular-nums', color: strong ? `${tone}.main` : 'text.primary',
        }}
        >
          {loading ? '·' : value ?? '—'}
        </Typography>
        {chip && (
          <Box sx={{
            px: 0.6, py: 0.1, borderRadius: 999, flexShrink: 0,
            fontSize: d.fs(10), fontWeight: 800, color, bgcolor: alpha(color, d.dark ? 0.22 : 0.12),
          }}
          >
            {chip}
          </Box>
        )}
      </Stack>
      {detail && (
        <Typography sx={{ mt: 0.3, fontSize: d.fs(10.5), color: 'text.secondary', minWidth: 0 }} noWrap>
          {detail}
        </Typography>
      )}
    </Box>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/* The spotlight: one truck at a time, picked at random                        */
/* ────────────────────────────────────────────────────────────────────────── */

/** A random position other than the current one, so a change is always a change. */
export function randomOther(current, length) {
  if (length < 2) return 0;
  return (current + 1 + Math.floor(Math.random() * (length - 1))) % length;
}

export const SPOT_CATEGORIES = [
  { key: 'DELAYED', label: 'Delayed', tone: 'error' },
  { key: 'BORDER', label: 'At border', tone: 'warning' },
  { key: 'LOADED', label: 'Loaded', tone: 'info' },
  { key: 'JOURNEY', label: 'In journey', tone: 'primary' },
  { key: 'AVAILABLE', label: 'Available', tone: 'success' },
];

/**
 * Everything the spotlight can land on: trucks that are delayed, at a border,
 * loaded or on the road, and trucks free for allocation.
 *
 * A journey appears once, under the thing about it that matters most — a
 * delayed truck at a border is "Delayed" — so the counts on the filter chips
 * add up to the number of trucks, not to more.
 */
export function spotlightItems(journeys = [], readyRows = []) {
  const items = [];
  for (const journey of journeys) {
    const category = journey.late ? 'DELAYED'
      : journey.phase === 'BORDER' ? 'BORDER'
        : String(journey.status).toUpperCase() === 'LOADED' ? 'LOADED'
          : journey.phase === 'TRANSIT' ? 'JOURNEY'
            : null;
    if (!category) continue;
    const leg = (journey.stages || []).find((stage) => stage.running);
    items.push({
      key: `J-${journey.id}`,
      category,
      truck: journey.truck || journey.number,
      trailer: journey.trailer || null,
      driver: journey.driver || null,
      route: [journey.origin, journey.destination].filter(Boolean).join(' → ') || journey.route || null,
      detail: leg
        ? `${leg.label} · ${days(leg.actualDays)}${leg.targetDays != null ? ` of ${days(leg.targetDays)} allowed` : ''}`
        : `Trip ${journey.number}`,
      journey,
    });
  }
  for (const row of readyRows) {
    items.push({
      key: `V-${row.id}`,
      category: 'AVAILABLE',
      truck: row.registrationNumber,
      trailer: row.trailer?.registrationNumber || null,
      driver: row.driver?.name || null,
      route: null,
      // The caller may know less than "ready" (the GM page only knows a truck
      // is off-trip), so it can say its own thing here.
      detail: row.detail || 'Free, with driver, trailer and documents in order',
      vehicleId: row.id,
    });
  }
  return items;
}

/**
 * The truck card. It lands on a random truck from the list and moves to
 * another every `rotateMs`; the chips narrow the list to one kind. Whatever it
 * is showing is reported through `onChange`, so the panel beside it can follow.
 */
export function FleetSpotlight({ journeys = [], readyRows = [], loading, onOpen, onChange, rotateMs: rotateOverride }) {
  const d = useDeck();
  // The admin's time for the Fleet card (Settings → Dashboard truck rotation).
  const configuredMs = useRotationMs('fleet');
  const rotateMs = rotateOverride ?? configuredMs;
  const [filter, setFilter] = useState('ALL');
  const [step, setStep] = useState(() => Math.floor(Math.random() * 100000));
  const all = useMemo(() => spotlightItems(journeys, readyRows), [journeys, readyRows]);
  const list = useMemo(() => (filter === 'ALL' ? all : all.filter((item) => item.category === filter)), [all, filter]);
  const item = list.length ? list[step % list.length] : null;
  const category = SPOT_CATEGORIES.find((c) => c.key === item?.category);
  const advance = () => setStep((n) => randomOther(n % Math.max(1, list.length), list.length));

  // Restarted on every change, so a truck picked by hand gets its full time.
  useEffect(() => {
    if (!rotateMs || list.length < 2) return undefined;
    const id = window.setInterval(advance, rotateMs);
    return () => window.clearInterval(id);
  }, [rotateMs, list.length, filter, step]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { onChange?.(item); }, [item?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const chips = [{ key: 'ALL', label: 'All', tone: 'primary', count: all.length },
    ...SPOT_CATEGORIES.map((c) => ({ ...c, count: all.filter((i) => i.category === c.key).length })).filter((c) => c.count > 0)];

  return (
    <Glass sx={{ p: 0, height: '100%', display: 'flex', flexDirection: 'column' }}>
      <Stack direction="row" spacing={0.6} alignItems="center" flexWrap="wrap" useFlexGap sx={{ px: { xs: 1.8, md: 2.2 }, pt: 1.4 }}>
        {chips.map((chip) => {
          const active = filter === chip.key;
          const color = d.tone(chip.tone);
          return (
            <Box
              key={chip.key}
              component="button"
              type="button"
              aria-pressed={active}
              onClick={() => setFilter(chip.key)}
              sx={{
                all: 'unset', cursor: 'pointer', px: 1.1, py: 0.35, borderRadius: 999,
                fontSize: d.fs(11), fontWeight: 700,
                color: active ? color : 'text.secondary',
                bgcolor: active ? alpha(color, 0.16) : alpha(d.t.palette.text.primary, 0.05),
                ...d.focus,
              }}
            >
              {chip.label} {chip.count}
            </Box>
          );
        })}
        <Box sx={{ flex: 1 }} />
        {list.length > 1 && (
          <Box
            component="button"
            type="button"
            aria-label="Show another truck"
            onClick={advance}
            sx={{
              all: 'unset', cursor: 'pointer', px: 1.1, py: 0.35, borderRadius: 999,
              fontSize: d.fs(11), fontWeight: 700, color: 'primary.main',
              bgcolor: alpha(d.navy, 0.08), '&:hover': { bgcolor: alpha(d.navy, 0.16) }, ...d.focus,
            }}
          >
            Another →
          </Box>
        )}
      </Stack>

      <Box
        component={item && onOpen ? 'button' : 'div'}
        type={item && onOpen ? 'button' : undefined}
        onClick={item && onOpen ? () => onOpen(item) : undefined}
        sx={{ all: item && onOpen ? 'unset' : undefined, display: 'block', width: '100%', my: 'auto', cursor: item && onOpen ? 'pointer' : 'default', ...d.focus }}
      >
        {/* Painted on the container's side. Keyed on the truck, so each
            change remounts the panel and replays the entrance. */}
        <TruckPicture dark={d.dark}>
          <Box sx={{ width: '100%', height: '100%', p: '2.5% 3%', boxSizing: 'border-box' }}>
            <Box
              key={item?.key || 'none'}
              sx={{
                width: '100%', height: '100%', display: 'flex', flexDirection: 'column', gap: '5px', minWidth: 0,
                '@keyframes spotSwap': { from: { opacity: 0, transform: 'translateX(28px)' }, to: { opacity: 1, transform: 'none' } },
                animation: 'spotSwap .45s cubic-bezier(.2,.8,.2,1) both',
                '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
              }}
            >
              {/* Sizes are for the picture's fixed 520 × 112 layout box (TruckPicture),
                  which is then scaled onto the container — not screen pixels. */}
              <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: 24, fontWeight: 900, letterSpacing: '-0.02em', color: '#0f172a', lineHeight: 1.1 }} noWrap>
                  {item ? item.truck : loading ? 'Loading…' : 'No trucks to show right now'}
                </Typography>
                {category && <StatusPill label={category.label} tone={category.tone} pulse={category.key === 'DELAYED'} />}
              </Stack>

              {item && (
                <>
                  {/* The truck number is the heading; the boxes say what goes with it. */}
                  <Box sx={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 0.8fr) minmax(0, 1.2fr)', gap: '2.5%' }}>
                    {[['Trailer', item.trailer || 'None hooked'], ['Driver', item.driver || 'Unassigned']].map(([label, value]) => (
                      <Box key={label} sx={{
                        borderRadius: '10px', bgcolor: '#fff', border: `1px solid ${alpha('#0f172a', 0.1)}`,
                        display: 'flex', flexDirection: 'column', justifyContent: 'center', px: 1.2, minWidth: 0,
                      }}
                      >
                        <Typography sx={{ fontSize: 12, fontWeight: 700, color: '#64748b', lineHeight: 1.15 }}>{label}</Typography>
                        <Typography sx={{ fontSize: 17, fontWeight: 800, color: '#0f172a', lineHeight: 1.2 }} noWrap title={value}>{value}</Typography>
                      </Box>
                    ))}
                  </Box>
                </>
              )}
            </Box>
          </Box>
        </TruckPicture>
      </Box>

      <Typography sx={{ px: { xs: 1.8, md: 2.2 }, pb: 1.6, fontSize: d.fs(11.5), color: 'text.secondary' }}>
        {/* What this truck is doing — under the picture, where it has room to be read. */}
        {item && (
          <Box component="span" sx={{ display: 'block', fontWeight: 700, color: 'text.primary', mb: 0.25 }}>
            {[item.route, item.detail].filter(Boolean).join(' · ')}
          </Box>
        )}
        {item
          ? `${list.length > 1 && rotateMs ? `Shows another truck, picked at random, every ${Math.round(rotateMs / 1000)} seconds. ` : ''}Click the truck to open it.`
          : 'Trucks on a journey and trucks free for allocation appear here.'}
      </Typography>
    </Glass>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Journey overview — the planned / elapsed / remaining arithmetic             */
/* ────────────────────────────────────────────────────────────────────────── */

export function JourneyOverview({ journey, onOpen }) {
  const d = useDeck();
  const planned = journey?.plannedTatDays;
  const elapsed = journey?.elapsedDays;
  const remaining = journey?.remainingDays;
  const pct = journey?.progressPct ?? 0;
  const over = remaining != null && remaining < 0;

  /* The rows keep their places when there is nothing to measure. An em dash
   * says "not known" without the card changing shape under someone. */
  const rows = [
    {
      label: 'Planned TAT',
      icon: CalendarIcon,
      value: !journey ? '—' : planned == null ? 'Not set' : days(planned),
      muted: !journey || planned == null,
    },
    { label: 'Elapsed', icon: ScheduleIcon, value: journey ? days(elapsed) : '—', muted: !journey },
    {
      label: 'Remaining',
      icon: HourglassIcon,
      value: !journey || remaining == null ? '—' : over ? `${days(Math.abs(remaining))} over` : days(remaining),
      tone: over ? 'error' : undefined,
      muted: !journey,
    },
    {
      label: journey?.late ? 'Was due' : 'ETA (offloading)',
      icon: FlagIcon,
      value: journey ? dayDate(journey.etaAt) : '—',
      muted: !journey,
    },
  ];

  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%', display: 'flex', flexDirection: 'column' }}>
      <SectionTitle action={journey && onOpen ? <MoreLink label="Legs" onClick={() => onOpen(journey)} /> : null}>
        Journey overview
      </SectionTitle>
      <Stack spacing={0.2} sx={{ flex: 1 }}>
        {rows.map((row) => (
          <Stack
            key={row.label}
            direction="row"
            alignItems="center"
            justifyContent="space-between"
            spacing={1}
            sx={{ py: 0.85, borderBottom: `1px dashed ${alpha(d.t.palette.text.primary, 0.08)}`, '&:last-of-type': { borderBottom: 0 } }}
          >
            <Stack direction="row" alignItems="center" spacing={0.9} sx={{ minWidth: 0 }}>
              <Box sx={{
                width: 26, height: 26, borderRadius: '9px', flexShrink: 0, display: 'grid', placeItems: 'center',
                bgcolor: alpha(d.navy, d.dark ? 0.2 : 0.09), color: 'primary.main',
              }}
              >
                <row.icon sx={{ fontSize: 15 }} />
              </Box>
              <Typography sx={{ fontSize: d.fs(12.5), color: 'text.secondary' }} noWrap>{row.label}</Typography>
            </Stack>
            <Typography sx={{ fontSize: d.fs(13), fontWeight: 700, color: row.tone ? `${row.tone}.main` : row.muted ? 'text.disabled' : 'text.primary' }} noWrap>
              {row.value}
            </Typography>
          </Stack>
        ))}
      </Stack>
      <Box sx={{ mt: 1.4 }}>
        <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.6 }}>
          <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }}>
            {!journey ? 'No journey to measure yet' : planned == null ? 'No allowance to measure against' : 'Through its allowance'}
          </Typography>
          <Typography sx={{ fontSize: d.fs(11.5), fontWeight: 700, color: over ? 'error.main' : 'primary.main' }}>
            {!journey || planned == null ? '—' : `${pct}%`}
          </Typography>
        </Stack>
        <LinearProgress
          variant="determinate"
          value={journey ? Math.min(100, pct) : 0}
          color={over ? 'error' : 'primary'}
          sx={{ height: 8, borderRadius: 99, bgcolor: alpha(d.t.palette.text.primary, 0.08) }}
        />
      </Box>
    </Glass>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Where the fleet is standing right now                                       */
/* ────────────────────────────────────────────────────────────────────────── */

export function FleetPosition({ counts, onPhase }) {
  const d = useDeck();
  const total = Math.max(1, Number(counts?.journeys || 0));
  const rows = [
    { key: 'LOADING', label: 'Loading & waiting to leave', value: Number(counts?.loading || 0), tone: 'info' },
    { key: 'TRANSIT', label: 'On the road', value: Number(counts?.inTransit || 0), tone: 'primary' },
    { key: 'BORDER', label: 'At a border', value: Number(counts?.atBorder || 0), tone: 'warning' },
    { key: 'OFFLOADING', label: 'Offloading on site', value: Number(counts?.offloading || 0), tone: 'success' },
  ];

  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%', display: 'flex', flexDirection: 'column' }}>
      <SectionTitle>Where the fleet is now</SectionTitle>
      <Stack spacing={1.35} sx={{ flex: 1, justifyContent: 'center' }}>
          {rows.map((row) => {
            const pct = Math.round((row.value / total) * 100);
            const color = d.tone(row.tone);
            return (
              <Box
                key={row.key}
                component={onPhase ? 'button' : 'div'}
                type={onPhase ? 'button' : undefined}
                onClick={onPhase ? () => onPhase(row.key) : undefined}
                sx={{
                  all: onPhase ? 'unset' : undefined, display: 'block', width: '100%',
                  cursor: onPhase ? 'pointer' : 'default', borderRadius: '10px', ...d.focus,
                }}
              >
                <Stack direction="row" justifyContent="space-between" spacing={1} sx={{ mb: 0.5 }}>
                  <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }} noWrap>{row.label}</Typography>
                  <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 700, color }}>{row.value}</Typography>
                </Stack>
                <Box sx={{ height: 7, borderRadius: 99, bgcolor: alpha(d.t.palette.text.primary, 0.07), overflow: 'hidden' }}>
                  <Box sx={{ width: `${pct}%`, height: '100%', borderRadius: 99, bgcolor: color, transition: 'width .4s ease' }} />
                </Box>
              </Box>
            );
          })}
      </Stack>
      <Typography sx={{ mt: 1.4, fontSize: d.fs(11.5), color: 'text.secondary' }}>
        {Number(counts?.journeys || 0)} open journeys · {Number(counts?.delayed || 0)} losing days
      </Typography>
    </Glass>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Active journeys timeline                                                    */
/* ────────────────────────────────────────────────────────────────────────── */

/**
 * Turn a journey's legs into dated bars.
 *
 * Finished legs use their recorded timestamps, the running leg runs to now,
 * and legs still to come are projected forward from their allowance. A leg
 * with neither a timestamp nor an allowance is left out — there is nothing
 * truthful to draw for it.
 */
/**
 * Where the truck is now, in words and a colour, from the trip's own status.
 * The legs measure allocation → departure as one "Loading" leg, so a truck
 * still waiting to load and one already loaded would otherwise look the same.
 */
export const LIVE_STATUS = {
  ACCEPTED: ['Waiting to load', '#6366f1'], PRE_TRIP_INSPECTION: ['Inspection', '#6366f1'], READY_FOR_LOADING: ['Waiting to load', '#6366f1'],
  ALLOCATED: ['Waiting to load', '#6366f1'], LOADING: ['Loading', '#f59e0b'], LOADED: ['Loaded', '#16a34a'],
  DEPARTED: ['On the road', '#2563eb'], IN_TRANSIT: ['On the road', '#2563eb'], DELAYED: ['Delayed', '#dc2626'], AT_BORDER: ['At the border', '#0891b2'],
  ARRIVED: ['Awaiting offload', '#7c3aed'], OFFLOADING: ['Offloading', '#7c3aed'], OFFLOADED: ['Offloaded', '#16a34a'], DELIVERED: ['Delivered', '#16a34a'],
  RETURN_JOURNEY: ['Returning', '#64748b'],
};
export const liveStatus = (status) => LIVE_STATUS[String(status || '').toUpperCase()] || [String(status || 'Open').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()), '#64748b'];

function journeyBars(journey, now) {
  const bars = [];
  let cursor = journey.startedAt ? new Date(journey.startedAt).getTime() : null;

  for (const stage of journey.stages || []) {
    const start = stage.startedAt ? new Date(stage.startedAt).getTime() : cursor;
    if (start == null) continue;
    let end = null;
    if (stage.endedAt) end = new Date(stage.endedAt).getTime();
    else if (stage.running) end = now;
    else if (stage.targetDays != null) end = start + stage.targetDays * DAY_MS;
    if (end == null || end < start) { cursor = start; continue; }
    bars.push({
      key: `${journey.id}-${stage.stage}`,
      label: stage.label,
      start,
      end,
      stage,
      projected: !stage.startedAt,
      running: Boolean(stage.running),
    });
    cursor = end;
  }
  return bars;
}

/**
 * Where each bar of a row sits, in percent of the timeline. Bars are drawn in
 * order and never overlap: a leg that lasted minutes still gets a visible
 * sliver, and the live bar room for its label, and whatever follows starts
 * after them rather than underneath. A small gap keeps neighbours apart.
 */
const MIN_BAR = 1.2;
const MIN_LIVE_BAR = 12;
const BAR_GAP = 0.35;
/** A finished leg narrower than this (minutes, at the board's scale) is not drawn: it would only be a dot. */
const HIDE_BELOW = 1.5;
export function layoutBars(bars, x) {
  let cursor = -Infinity;
  const shown = bars.filter((bar) => bar.running || bar.projected || x(bar.end) - x(bar.start) >= HIDE_BELOW);
  return shown.map((bar) => {
    const start = x(bar.start);
    const end = x(bar.end);
    const left = Math.max(start, cursor);
    const width = Math.max(bar.running ? MIN_LIVE_BAR : MIN_BAR, end - left);
    cursor = left + width + BAR_GAP;
    return { bar, left, width };
  });
}

export function JourneyTimeline({ journeys = [], loading, onOpen, onViewAll, filter = 'ALL', onFilter }) {
  const d = useDeck();
  const now = Date.now();
  const rows = journeys
    .map((journey) => ({ journey, bars: journeyBars(journey, now) }))
    .filter((row) => row.bars.length);

  const shown = rows.filter((row) => (
    filter === 'LATE' ? row.journey.late : filter === 'ONTIME' ? !row.journey.late : true
  )).slice(0, 8);

  // The window is the journeys' own span, clamped so one very old trip cannot
  // squash the rest into a sliver.
  const spans = shown.flatMap((row) => row.bars.flatMap((bar) => [bar.start, bar.end]));
  // With nothing to draw, the calendar still stands: a week either side of today.
  const from = spans.length ? Math.max(Math.min(now, ...spans), now - 35 * DAY_MS) : now - 7 * DAY_MS;
  const to = spans.length ? Math.min(Math.max(now + 2 * DAY_MS, ...spans), now + 45 * DAY_MS) : now + 7 * DAY_MS;
  const span = Math.max(DAY_MS, to - from);
  const x = (time) => ((Math.min(to, Math.max(from, time)) - from) / span) * 100;

  const spanDays = Math.ceil(span / DAY_MS);
  const step = Math.max(1, Math.ceil(spanDays / 8));
  const ticks = [];
  for (let day = 0; day <= spanDays; day += step) ticks.push(new Date(from + day * DAY_MS));

  const counts = {
    ALL: rows.length,
    ONTIME: rows.filter((r) => !r.journey.late).length,
    LATE: rows.filter((r) => r.journey.late).length,
  };

  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%' }}>
      <SectionTitle action={onViewAll ? <MoreLink label="View All Journeys" onClick={onViewAll} /> : null}>
        Active Journeys Timeline (Gantt)
      </SectionTitle>

      <Stack direction="row" spacing={0.8} sx={{ mb: 1.6 }} flexWrap="wrap" useFlexGap>
        {[
          { key: 'ALL', label: `All (${counts.ALL})`, tone: 'primary' },
          { key: 'ONTIME', label: `On Time (${counts.ONTIME})`, tone: 'success' },
          { key: 'LATE', label: `Delayed (${counts.LATE})`, tone: 'error' },
        ].map((tab) => {
          const active = filter === tab.key;
          const color = d.tone(tab.tone);
          return (
            <Box
              key={tab.key}
              component="button"
              type="button"
              onClick={() => onFilter?.(tab.key)}
              sx={{
                all: 'unset', cursor: 'pointer', px: 1.5, py: 0.6, borderRadius: 999,
                fontSize: d.fs(12), fontWeight: 700,
                color: active ? (tab.key === 'ALL' ? d.t.palette.primary.contrastText : color) : 'text.secondary',
                bgcolor: active ? (tab.key === 'ALL' ? color : alpha(color, 0.14)) : alpha(d.t.palette.text.primary, 0.04),
                ...d.focus,
              }}
            >
              {tab.label}
            </Box>
          );
        })}
      </Stack>

      {(
        <Box sx={{ display: 'flex', gap: 1.5, overflowX: 'auto' }}>
          {/* Left rail: who the row is */}
          <Box sx={{ width: 196, flexShrink: 0 }}>
            <Box sx={{ height: 30, display: 'flex', alignItems: 'center' }}>
              <Typography sx={{ fontSize: d.fs(11.5), fontWeight: 700 }}>Truck / Route</Typography>
            </Box>
            {shown.map(({ journey }) => (
              <Box key={journey.id} sx={{ height: 50, display: 'flex', flexDirection: 'column', justifyContent: 'center', minWidth: 0 }}>
                <Stack direction="row" spacing={0.6} alignItems="center" sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 700 }} noWrap>{journey.truck || journey.number}</Typography>
                  <Box component="span" sx={{ flexShrink: 0, px: 0.7, py: 0.1, borderRadius: 999, fontSize: d.fs(9.5), fontWeight: 800, lineHeight: 1.5, color: liveStatus(journey.status)[1], bgcolor: alpha(liveStatus(journey.status)[1], 0.13) }}>{liveStatus(journey.status)[0]}</Box>
                </Stack>
                <Typography sx={{ fontSize: d.fs(11), color: 'text.secondary' }} noWrap>
                  {[journey.origin, journey.destination].filter(Boolean).join(' → ') || journey.route || '—'}
                </Typography>
              </Box>
            ))}
          </Box>

          {/* The dated area */}
          <Box sx={{ position: 'relative', flex: 1, minWidth: 420 }}>
            <Stack direction="row" sx={{ height: 30, position: 'relative' }}>
              {ticks.map((tick) => (
                <Box key={tick.toISOString()} sx={{ position: 'absolute', left: `${x(tick.getTime())}%`, transform: 'translateX(-50%)', textAlign: 'center' }}>
                  <Typography sx={{ fontSize: d.fs(10.5), fontWeight: 700, lineHeight: 1.1 }}>{shortDate(tick)}</Typography>
                  <Typography sx={{ fontSize: d.fs(9.5), color: 'text.secondary', lineHeight: 1.1 }}>{weekday(tick)}</Typography>
                </Box>
              ))}
            </Stack>

            {/* Faint day lines behind the rows, so a bar can be read against the calendar. */}
            {ticks.map((tick) => (
              <Box key={`g-${tick.toISOString()}`} aria-hidden sx={{ position: 'absolute', left: `${x(tick.getTime())}%`, top: 32, bottom: 0, width: '1px', bgcolor: alpha(d.t.palette.text.primary, 0.06), pointerEvents: 'none' }} />
            ))}

            {/* Now, drawn once across every row */}
            <Box sx={{ position: 'absolute', left: `${x(now)}%`, top: 24, bottom: 0, width: 0, zIndex: 3, pointerEvents: 'none' }}>
              <Box sx={{ position: 'absolute', top: 6, bottom: 0, left: -1, width: 2, borderRadius: 2, background: `linear-gradient(180deg, ${d.tone('error')}, ${alpha(d.tone('error'), 0.15)})` }} />
              <Box sx={{
                position: 'absolute', top: -10, left: 0, transform: 'translateX(-50%)', whiteSpace: 'nowrap',
                px: 0.9, py: 0.15, borderRadius: 999, bgcolor: 'error.main', color: '#fff', boxShadow: `0 4px 10px -4px ${d.tone('error')}`,
                fontSize: d.fs(9.5), fontWeight: 800, letterSpacing: '0.02em',
              }}
              >
                Now · {new Date(now).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
              </Box>
            </Box>

            {!shown.length && (
              <Box sx={{ height: 138, display: 'grid', placeItems: 'center', px: 2, textAlign: 'center' }}>
                <Typography sx={{ color: 'text.secondary', fontWeight: 600, fontSize: d.fs(12.5) }}>
                  {loading ? 'Reading the journey board…'
                    : rows.length ? 'No journeys in this view.'
                      : 'No trips are open right now. Each open trip appears here as a row as soon as it is created.'}
                </Typography>
              </Box>
            )}

            {shown.map(({ journey, bars }) => {
              const placed = layoutBars(bars, x);
              const [liveLabel, liveColour] = liveStatus(journey.status);
              const railFrom = placed.length ? placed[0].left : 0;
              const railTo = placed.length ? placed[placed.length - 1].left + placed[placed.length - 1].width : 0;
              return (
                <Box
                  key={journey.id}
                  component="button"
                  type="button"
                  onClick={() => onOpen?.(journey)}
                  aria-label={`${journey.truck || journey.number}: ${liveLabel}`}
                  sx={{
                    all: 'unset', display: 'block', width: '100%', position: 'relative', height: 50, boxSizing: 'border-box',
                    cursor: 'pointer', borderRadius: '12px', ...d.focus,
                    transition: 'background-color .15s ease',
                    '&:hover': { bgcolor: alpha(d.t.palette.primary.main, 0.04) },
                    '&:hover .bar': { filter: 'brightness(1.05)' },
                  }}
                >
                  {/* The journey's rail: from its first day to its last planned one. */}
                  <Box aria-hidden sx={{ position: 'absolute', left: `${railFrom}%`, width: `${Math.max(0, railTo - railFrom)}%`, top: '50%', height: '4px', mt: '-2px', borderRadius: 99, bgcolor: alpha(d.t.palette.text.primary, 0.06) }} />
                  {placed.map(({ bar, left, width }) => {
                    // The running leg says where the truck is now (waiting, loaded, on the road…); a late one stays red.
                    const late = ['BREACHED', 'LATE', 'APPROACHING'].includes(bar.stage.status);
                    const tone = bar.running && !late ? liveColour : d.tone(stageTone(bar.stage));
                    const label = bar.running ? liveLabel : bar.label;
                    const roomy = width >= 7;
                    const sliver = !bar.running && width < 3;
                    return (
                      <Tooltip
                        key={bar.key}
                        title={`${bar.running ? `${liveLabel} · ` : ''}${bar.label} · ${days(bar.stage.actualDays)}${bar.stage.targetDays != null ? ` of ${days(bar.stage.targetDays)}` : ' (no allowance)'}${bar.projected ? ' · planned' : ''}`}
                      >
                        <Box
                          className="bar"
                          sx={{
                            position: 'absolute', left: `${left}%`, width: `${width}%`, top: '50%', boxSizing: 'border-box',
                            zIndex: bar.running ? 2 : 1,
                            transform: 'translateY(-50%)', height: bar.projected ? 18 : sliver ? 14 : 26, borderRadius: 999,
                            display: 'flex', alignItems: 'center', justifyContent: sliver ? 'center' : 'flex-start', gap: 0.5, px: sliver ? 0 : 1, overflow: 'hidden',
                            transition: 'filter .15s ease',
                            ...(bar.projected
                              ? { bgcolor: 'background.paper', backgroundImage: `linear-gradient(${alpha(tone, 0.06)}, ${alpha(tone, 0.06)})`, border: `1.5px dashed ${alpha(tone, 0.35)}`, color: alpha(tone, 0.9) }
                              : bar.running
                                ? {
                                  bgcolor: 'background.paper', backgroundImage: `linear-gradient(90deg, ${alpha(tone, 0.16)}, ${alpha(tone, 0.28)})`, border: `1.5px solid ${alpha(tone, 0.75)}`, color: tone,
                                  boxShadow: `0 6px 16px -8px ${tone}`,
                                }
                                : { background: `linear-gradient(90deg, ${alpha(tone, 0.78)}, ${tone})`, color: d.t.palette.getContrastText(tone), boxShadow: `0 4px 10px -6px ${tone}` }),
                          }}
                        >
                          {!sliver && !bar.projected && bar.stage.endedAt && width >= 3 && <CheckRoundedIcon sx={{ fontSize: 13, flexShrink: 0 }} />}
                          {bar.running && (
                            <Box component="span" sx={{
                              width: 8, height: 8, borderRadius: '50%', bgcolor: tone, flexShrink: 0, boxShadow: `0 0 0 0 ${alpha(tone, 0.6)}`,
                              '@keyframes ganttPing': { '0%': { boxShadow: `0 0 0 0 ${alpha(tone, 0.55)}` }, '100%': { boxShadow: `0 0 0 7px ${alpha(tone, 0)}` } },
                              animation: 'ganttPing 1.6s ease-out infinite', '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
                            }} />
                          )}
                          {(roomy || bar.running) && <Typography sx={{ fontSize: d.fs(10.5), fontWeight: 800, lineHeight: 1 }} noWrap>{label}</Typography>}
                        </Box>
                      </Tooltip>
                    );
                  })}
                </Box>
              );
            })}
          </Box>

          {/* Right rail: the verdict */}
          <Box sx={{ width: 96, flexShrink: 0 }}>
            <Box sx={{ height: 30 }} />
            {shown.map(({ journey }) => (
              <Box key={journey.id} sx={{ height: 50, display: 'flex', alignItems: 'center' }}>
                <Box sx={{
                  display: 'inline-flex', alignItems: 'center', gap: 0.6, px: 1, py: 0.4, borderRadius: 999, fontSize: d.fs(10.5), fontWeight: 800, whiteSpace: 'nowrap',
                  color: journey.late ? 'error.main' : 'success.main',
                  bgcolor: alpha(d.tone(journey.late ? 'error' : 'success'), 0.12),
                }}
                >
                  <Box component="span" sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: journey.late ? 'error.main' : 'success.main' }} />
                  {journey.late ? 'Delayed' : 'On track'}
                </Box>
              </Box>
            ))}
          </Box>
        </Box>
      )}
    </Glass>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Bottom row: utilization, performance, routes, actions                       */
/* ────────────────────────────────────────────────────────────────────────── */

export function UtilizationDonut({ title = 'Fleet utilization', mix, centreValue, centreCaption, colors, onSlice, empty }) {
  const d = useDeck();
  const total = (mix || []).reduce((sum, part) => sum + Number(part.value || 0), 0);

  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%' }}>
      <SectionTitle>{title}</SectionTitle>
      {!total ? (
        <Typography sx={{ color: 'text.secondary', fontWeight: 600, fontSize: d.fs(13) }}>{empty || 'Nothing to show yet.'}</Typography>
      ) : (
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Box sx={{ position: 'relative', width: 132, height: 132, flexShrink: 0 }}>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={mix}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={44}
                  outerRadius={64}
                  paddingAngle={3}
                  cornerRadius={6}
                  stroke="none"
                  onClick={(entry, index) => onSlice?.(mix[index])}
                >
                  {mix.map((part, i) => <Cell key={part.name} fill={colors[i % colors.length]} cursor={onSlice ? 'pointer' : 'default'} />)}
                </Pie>
                <ReTooltip contentStyle={{ borderRadius: 12, border: 'none', boxShadow: '0 8px 24px -8px rgba(0,0,0,.25)' }} />
              </PieChart>
            </ResponsiveContainer>
            <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none' }}>
              <Box sx={{ textAlign: 'center' }}>
                <Typography sx={{ fontSize: d.fs(22), fontWeight: 800, letterSpacing: '-0.04em', lineHeight: 1 }}>{centreValue}</Typography>
                <Typography sx={{ fontSize: d.fs(10), color: 'text.secondary' }}>{centreCaption}</Typography>
              </Box>
            </Box>
          </Box>
          <Stack spacing={0.55} sx={{ flex: 1, minWidth: 0 }}>
            {mix.map((part, i) => (
              <Stack
                key={part.name}
                direction="row"
                alignItems="center"
                justifyContent="space-between"
                spacing={0.7}
                onClick={onSlice ? () => onSlice(part) : undefined}
                sx={{ cursor: onSlice ? 'pointer' : 'default', minWidth: 0 }}
              >
                <Stack direction="row" alignItems="center" spacing={0.7} sx={{ minWidth: 0 }}>
                  <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: colors[i % colors.length], flexShrink: 0 }} />
                  <Typography sx={{ fontSize: d.fs(11.5) }} noWrap>{part.name}</Typography>
                </Stack>
                <Typography sx={{ fontSize: d.fs(11.5), fontWeight: 700, flexShrink: 0 }}>
                  {part.value}
                  <Box component="span" sx={{ color: 'text.secondary', fontWeight: 600, ml: 0.5 }}>
                    {Math.round((part.value / total) * 100)}%
                  </Box>
                </Typography>
              </Stack>
            ))}
          </Stack>
        </Stack>
      )}
    </Glass>
  );
}

function Delta({ value, unit = 'pp', goodWhenUp = true, digits = 0 }) {
  const d = useDeck();
  if (value == null || value === 0) {
    return <Typography sx={{ fontSize: d.fs(11), color: 'text.secondary' }}>No change on last month</Typography>;
  }
  const up = value > 0;
  const good = up === goodWhenUp;
  const Icon = up ? ArrowUpwardRoundedIcon : ArrowDownwardRoundedIcon;
  return (
    <Stack direction="row" alignItems="center" spacing={0.3} sx={{ color: good ? 'success.main' : 'error.main' }}>
      <Icon sx={{ fontSize: 13 }} />
      <Typography sx={{ fontSize: d.fs(11), fontWeight: 700 }}>
        {Math.abs(value).toFixed(digits)} {unit}
      </Typography>
      <Typography sx={{ fontSize: d.fs(11), color: 'text.secondary' }}>vs last month</Typography>
    </Stack>
  );
}

export function MonthPerformance({ month, onOpen }) {
  const d = useDeck();
  const change = month?.change || {};
  const figures = [
    {
      label: 'On-Time Delivery',
      value: month?.onTimeRate == null ? '—' : `${month.onTimeRate}%`,
      delta: <Delta value={change.onTimeRate} unit="pp" goodWhenUp />,
    },
    {
      label: 'Avg. TAT',
      value: month?.avgTatDays == null ? '—' : days(month.avgTatDays),
      delta: <Delta value={change.avgTatDays} unit="days" goodWhenUp={false} digits={1} />,
    },
    {
      label: 'Route Compliance',
      value: month?.routeCompliance == null ? '—' : `${month.routeCompliance}%`,
      delta: <Delta value={change.routeCompliance} unit="pp" goodWhenUp />,
    },
  ];

  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%' }}>
      <SectionTitle action={onOpen ? <MoreLink label="Turnaround" onClick={onOpen} /> : null}>
        Journey Performance
        <Box component="span" sx={{ color: 'text.secondary', fontWeight: 600, ml: 0.6, fontSize: d.fs(12.5) }}>
          ({month?.label || 'this month'})
        </Box>
      </SectionTitle>
      {!month?.trips ? (
        <Typography sx={{ color: 'text.secondary', fontWeight: 600, fontSize: d.fs(13) }}>No journeys started this month.</Typography>
      ) : (
        <>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 1 }}>
            {figures.map((figure) => (
              <Box key={figure.label} sx={{ p: 1.2, borderRadius: '14px', bgcolor: alpha(d.t.palette.text.primary, 0.035) }}>
                <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }} noWrap>{figure.label}</Typography>
                <Typography sx={{ fontSize: d.fs(22), fontWeight: 800, letterSpacing: '-0.04em', mt: 0.4, lineHeight: 1.1 }}>
                  {figure.value}
                </Typography>
                <Box sx={{ mt: 0.6 }}>{figure.delta}</Box>
              </Box>
            ))}
          </Box>
          <Typography sx={{ mt: 1.2, fontSize: d.fs(11.5), color: 'text.secondary' }}>
            {month.trips} journeys started · {month.measuredTrips} measured against leg allowances
            {month.measuredTrips < month.trips ? ' · the rest have no allowances set' : ''}
          </Typography>
        </>
      )}
    </Glass>
  );
}

export function TopRoutes({ routes = [], onOpen }) {
  const d = useDeck();
  const max = Math.max(1, ...routes.map((r) => Number(r.trips || 0)));

  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%' }}>
      <SectionTitle action={onOpen ? <MoreLink label="Routes" onClick={onOpen} /> : null}>
        Top Routes
        <Box component="span" sx={{ color: 'text.secondary', fontWeight: 600, ml: 0.6, fontSize: d.fs(12.5) }}>(By Trips)</Box>
      </SectionTitle>
      {!routes.length ? (
        <Typography sx={{ color: 'text.secondary', fontWeight: 600, fontSize: d.fs(13) }}>No journeys to rank yet.</Typography>
      ) : (
        <Stack spacing={1.1}>
          {routes.map((route) => (
            <Box key={route.id || route.name}>
              <Stack direction="row" justifyContent="space-between" spacing={1} sx={{ mb: 0.4 }}>
                <Typography sx={{ fontSize: d.fs(12) }} noWrap>{route.name}</Typography>
                <Typography sx={{ fontSize: d.fs(12), fontWeight: 700, flexShrink: 0 }}>{route.trips}</Typography>
              </Stack>
              <Box sx={{ height: 7, borderRadius: 99, bgcolor: alpha(d.t.palette.text.primary, 0.07), overflow: 'hidden' }}>
                <Box sx={{ width: `${(route.trips / max) * 100}%`, height: '100%', borderRadius: 99, bgcolor: d.navy }} />
              </Box>
            </Box>
          ))}
        </Stack>
      )}
    </Glass>
  );
}

export function QuickActions({ actions = [], title = 'Quick Actions' }) {
  const d = useDeck();
  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%' }}>
      <SectionTitle>{title}</SectionTitle>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(72px, 1fr))', gap: 1 }}>
        {actions.map(({ label, icon: Icon, onClick, tone = 'primary' }) => {
          const color = d.tone(tone);
          return (
            <Box
              key={label}
              component="button"
              type="button"
              onClick={onClick}
              sx={{
                all: 'unset', cursor: 'pointer', display: 'flex', flexDirection: 'column',
                alignItems: 'center', gap: 0.7, p: 1, borderRadius: '14px', textAlign: 'center',
                transition: 'background-color .16s ease, transform .16s ease',
                '&:hover': { bgcolor: alpha(color, 0.08), transform: 'translateY(-2px)' },
                ...d.focus,
              }}
            >
              <Box sx={{
                width: 42, height: 42, borderRadius: '50%', display: 'grid', placeItems: 'center',
                bgcolor: alpha(color, d.dark ? 0.2 : 0.12), color,
              }}
              >
                <Icon sx={{ fontSize: 20 }} />
              </Box>
              <Typography sx={{ fontSize: d.fs(11), fontWeight: 700, lineHeight: 1.2 }}>{label}</Typography>
            </Box>
          );
        })}
      </Box>
    </Glass>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Live fleet tracking — a placeholder, and labelled as one                    */
/* ────────────────────────────────────────────────────────────────────────── */

/**
 * The fleet has no GPS feed yet, so there are no positions to plot. The panel
 * holds its place on the dashboard with an illustration of the main corridor
 * and says "Coming soon" across it, so nobody reads the drawing as a live map.
 */
export function LiveTrackingSoon({ title = 'Live Fleet Tracking' }) {
  const d = useDeck();
  const stops = [
    { x: 22, y: 30, label: 'Tunduma', anchor: 'start', dx: 9, dy: -6 },
    { x: 66, y: 86, label: 'Mbeya', anchor: 'start', dx: 2, dy: -12 },
    { x: 148, y: 122, label: 'Iringa', anchor: 'middle', dx: 0, dy: -12 },
    { x: 232, y: 118, label: 'Morogoro', anchor: 'middle', dx: 0, dy: -12 },
    { x: 318, y: 132, label: 'Dar es Salaam', anchor: 'end', dx: -4, dy: 20 },
  ];
  const path = 'M22 30 C 30 60, 44 78, 66 86 S 110 104, 148 122 S 196 136, 232 118 S 290 108, 318 132';
  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%', display: 'flex', flexDirection: 'column' }}>
      <SectionTitle action={(
        <Typography sx={{ fontSize: d.fs(12), fontWeight: 700, color: 'text.disabled' }}>View Map →</Typography>
      )}
      >
        {title}
      </SectionTitle>
      <Box sx={{
        position: 'relative', flex: 1, minHeight: 170, borderRadius: '14px', overflow: 'hidden',
        bgcolor: alpha(d.navy, d.dark ? 0.12 : 0.05), border: `1px solid ${d.border}`,
      }}
      >
        <Box component="svg" viewBox="0 0 340 170" preserveAspectRatio="xMidYMid slice" aria-hidden sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0.55 }}>
          <text x="170" y="62" textAnchor="middle" fontSize="15" fontWeight="800" letterSpacing="3" fill={alpha(d.t.palette.text.primary, 0.28)}>TANZANIA</text>
          <path d={path} fill="none" stroke={d.navy} strokeWidth="2.5" strokeLinecap="round" />
          {stops.map((stop, i) => (
            <g key={stop.label}>
              <circle cx={stop.x} cy={stop.y} r={i === 0 || i === stops.length - 1 ? 5 : 3.5} fill={d.t.palette.background.paper} stroke={i === 0 ? d.tone('error') : i === stops.length - 1 ? d.tone('success') : d.navy} strokeWidth="2.5" />
              <text x={stop.x + stop.dx} y={stop.y + stop.dy} textAnchor={stop.anchor} fontSize="10" fontWeight="700" fill={d.t.palette.text.primary}>{stop.label}</text>
            </g>
          ))}
        </Box>
        <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center', p: 1.5, bgcolor: alpha(d.t.palette.background.paper, 0.45) }}>
          <Box>
            <Box sx={{
              display: 'inline-block', px: 1.6, py: 0.55, borderRadius: 999, bgcolor: d.navy,
              color: d.t.palette.primary.contrastText, fontSize: d.fs(12), fontWeight: 800, letterSpacing: '0.06em',
            }}
            >
              COMING SOON
            </Box>
            <Typography sx={{ mt: 0.8, fontSize: d.fs(11.5), fontWeight: 600, color: 'text.secondary' }}>
              Live truck positions will appear here once GPS tracking is connected.
            </Typography>
          </Box>
        </Box>
      </Box>
    </Glass>
  );
}
