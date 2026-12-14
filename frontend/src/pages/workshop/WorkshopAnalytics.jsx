/*
 * Workshop → Analytics: what the workshop costs and how well it repairs.
 *
 * The date range at the top drives every figure; each is compared with the
 * same-length period before it. Charts show six months of jobs and spend, where
 * the open jobs sit, and how hard they hit operations. The cost register ranks
 * trucks by spend, for the period or all time, and opens a truck's workshop
 * history in one click.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Button, ButtonBase, DialogContent, IconButton, InputAdornment, Skeleton, Stack, TextField, Tooltip, Typography, useTheme,
} from '@mui/material';
import { Dialog } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import QueryStatsIcon from '@mui/icons-material/QueryStatsOutlined';
import HandymanIcon from '@mui/icons-material/HandymanOutlined';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import SettingsIcon from '@mui/icons-material/SettingsOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import SearchIcon from '@mui/icons-material/Search';
import CloseIcon from '@mui/icons-material/CloseRounded';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import { api } from '../../api/client.js';
import { useElementWidth } from '../../utils/useElementWidth.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { Deck, Glass } from '../../components/dashboard/commandUi.jsx';
import { PageTitle, SoftPill } from '../../components/dashboard/FigureTile.jsx';
import { HOWO_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import { Change, DateRange, STATUS_LOOK, pctChange, rangePresets } from './WorkshopDashboard.jsx';
import { DUE_LOOK } from './MaintenancePlans.jsx';
import { useBrand } from '../../theme/brand.js';

const compact = (n) => { const v = Number(n || 0); if (v >= 1e9) return `${(v / 1e9).toFixed(1)}B`; if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`; if (v >= 1e3) return `${(v / 1e3).toFixed(0)}K`; return v.toLocaleString(); };
const IMPACT_COLOUR = { GROUNDED: '#dc2626', TRIP_BLOCKER: '#ea580c', RESTRICTED: '#d97706', MONITOR: '#0ea5e9', INFORMATIONAL: '#64748b' };
const card = { p: 2, height: '100%', boxSizing: 'border-box' };

/** The cost register for the chosen scope, ranked. Exported for the tests. */
export function rankTrucks(rows = [], { scope = 'period', sort = 'cost', query = '', withJobsOnly = true } = {}) {
  const q = query.trim().toLowerCase();
  const pick = (v) => (scope === 'period'
    ? { jobs: v.periodJobs || 0, cost: v.periodCost || 0, downtimeDays: v.periodDowntimeDays || 0 }
    : { jobs: v.jobs || 0, cost: v.cost || 0, downtimeDays: v.downtimeDays || 0 });
  return rows
    .map((v) => ({ ...v, ...pick(v) }))
    .filter((v) => !withJobsOnly || v.jobs > 0)
    .filter((v) => !q || [v.registrationNumber, v.make, v.model].some((x) => String(x || '').toLowerCase().includes(q)))
    .sort((a, b) => (b[sort] - a[sort]) || String(a.registrationNumber).localeCompare(String(b.registrationNumber)));
}

function Title({ children, action }) {
  return (
    <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 1.5 }}>
      <Typography sx={{ fontWeight: 850, fontSize: 16 }}>{children}</Typography>
      {action}
    </Stack>
  );
}

function Segmented({ value, onChange, options, label }) {
  return (
    <Stack direction="row" role="group" aria-label={label} sx={{ p: 0.35, borderRadius: '11px', border: '1px solid', borderColor: 'divider', bgcolor: (t) => alpha(t.palette.text.primary, 0.025), flexShrink: 0 }}>
      {options.map(([v, text]) => {
        const on = value === v;
        return (
          <ButtonBase key={v} aria-pressed={on} onClick={() => onChange(v)} sx={{ px: 1.1, height: 30, borderRadius: '8px', fontSize: 12.5, fontWeight: on ? 800 : 650, color: on ? 'primary.main' : 'text.secondary', bgcolor: on ? 'background.paper' : 'transparent', boxShadow: on ? '0 1px 3px rgba(0,0,0,.12)' : 'none' }}>{text}</ButtonBase>
        );
      })}
    </Stack>
  );
}

/** "Grounded", "Trip blocker": sentence case for the stored codes. */
const nice = (code) => { const t = String(code || '').replace(/_/g, ' ').toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };

/**
 * A figure for the period: tinted icon tile, the number, how it moved, and
 * what it was in the period before, so the change has something to stand on.
 */
function Kpi({ icon: Icon, color, label, value, change, goodWhenUp = true, unit = '%', before, hint }) {
  return (
    <Tooltip title={hint || ''} describeChild>
      <Box sx={{
        position: 'relative', overflow: 'hidden', p: 1.75, borderRadius: '20px', minWidth: 0, bgcolor: 'background.paper',
        border: '1px solid', borderColor: alpha(color, 0.22), boxShadow: `0 16px 30px -26px ${color}`,
        transition: 'transform .15s ease, box-shadow .15s ease', '&:hover': { transform: 'translateY(-2px)', boxShadow: `0 20px 34px -24px ${color}` },
      }}>
        {/* a soft wash of the figure's colour in the corner */}
        <Box aria-hidden sx={{ position: 'absolute', top: -34, right: -34, width: 110, height: 110, borderRadius: '50%', background: `radial-gradient(circle, ${alpha(color, 0.16)}, transparent 70%)` }} />
        <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
          <Box sx={{ width: 42, height: 42, borderRadius: '13px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.12), flexShrink: 0 }}><Icon sx={{ fontSize: 23 }} /></Box>
          <Change value={change} goodWhenUp={goodWhenUp} unit={unit} />
        </Stack>
        <Typography sx={{ fontSize: { xs: 24, xl: 28 }, fontWeight: 900, lineHeight: 1.1, letterSpacing: '-0.03em', fontVariantNumeric: 'tabular-nums', mt: 1.25 }}>{value}</Typography>
        <Typography sx={{ fontSize: 13, fontWeight: 750, color, mt: 0.25 }} noWrap>{label}</Typography>
        <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 0.15 }} noWrap>{before}</Typography>
      </Box>
    </Tooltip>
  );
}

/** A smooth line through the points (Catmull-Rom as cubic Béziers), clamped so it never dips under the axis. */
function smoothPath(points, floor) {
  if (points.length < 2) return points.length ? `M${points[0][0]},${points[0][1]}` : '';
  let d = `M${points[0][0].toFixed(1)},${points[0][1].toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i - 1] || points[i]; const p1 = points[i]; const p2 = points[i + 1]; const p3 = points[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, Math.min(floor, p1[1] + (p2[1] - p0[1]) / 6)];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, Math.min(floor, p2[1] - (p3[1] - p1[1]) / 6)];
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

/** Six months: jobs as a filled, smooth line; spend as bars behind it. */
function SixMonths({ months }) {
  const theme = useTheme();
  const [box, W] = useElementWidth();
  const [hover, setHover] = useState(null);
  const total = months.reduce((sum, m) => sum + (m.cost || 0), 0);
  const jobs = months.reduce((sum, m) => sum + (m.jobs || 0), 0);
  const hasSpend = total > 0;
  // Drawn in real pixels at a fixed height: text stays 11px however wide the card is.
  const H = 230; const L = 30; const R = hasSpend ? 48 : 14; const T = 26; const B = 28;
  const maxJobs = Math.max(4, Math.ceil(Math.max(0, ...months.map((m) => m.jobs || 0)) / 4) * 4);
  const maxCost = Math.max(1, ...months.map((m) => m.cost || 0));
  const step = (W - L - R) / Math.max(1, months.length);
  const x = (i) => L + step * i + step / 2;
  const yJobs = (v) => T + (1 - v / maxJobs) * (H - T - B);
  const floor = H - B;
  const pts = months.map((m, i) => [x(i), yJobs(m.jobs || 0)]);
  const line = smoothPath(pts, floor);
  const area = pts.length ? `${line} L${pts[pts.length - 1][0].toFixed(1)},${floor} L${pts[0][0].toFixed(1)},${floor} Z` : '';
  const barW = Math.min(44, step * 0.5);
  const c = theme.palette.primary.main;
  const shown = hover ?? (months.length - 1);
  return (
    <Glass sx={card}>
      <Title action={(
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Stack direction="row" spacing={0.6} alignItems="center"><Box sx={{ width: 14, height: 3, borderRadius: 2, bgcolor: 'primary.main' }} /><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Jobs</Typography></Stack>
          {hasSpend && <Stack direction="row" spacing={0.6} alignItems="center"><Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: alpha(theme.palette.warning.main, 0.45) }} /><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Spend (TZS)</Typography></Stack>}
        </Stack>
      )}>Jobs and spend <Box component="span" sx={{ fontWeight: 600, color: 'text.secondary', fontSize: 13 }}>· last 6 months</Box></Title>
      <Stack direction="row" spacing={3} sx={{ mb: 0.5 }}>
        <Box><Typography sx={{ fontSize: 22, fontWeight: 900, lineHeight: 1.1 }}>{jobs}</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>job cards opened</Typography></Box>
        <Box><Typography sx={{ fontSize: 22, fontWeight: 900, lineHeight: 1.1 }}>{hasSpend ? `TZS ${compact(total)}` : '—'}</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{hasSpend ? 'spent' : 'no spend recorded yet'}</Typography></Box>
      </Stack>
      <Box ref={box} sx={{ width: '100%' }}>
        <svg width={W} height={H} style={{ display: 'block' }} role="img" aria-label="Six months of workshop jobs and spend" onMouseLeave={() => setHover(null)}>
          <defs>
            <linearGradient id="waJobs" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={c} stopOpacity="0.26" /><stop offset="100%" stopColor={c} stopOpacity="0" /></linearGradient>
          </defs>
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <g key={f}>
              <line x1={L} x2={W - R} y1={T + f * (H - T - B)} y2={T + f * (H - T - B)} stroke={alpha(theme.palette.text.primary, f === 1 ? 0.14 : 0.055)} strokeDasharray={f === 1 ? undefined : '3 5'} />
              <text x={L - 8} y={T + f * (H - T - B) + 4} textAnchor="end" fontSize="11" fill={theme.palette.text.secondary}>{Math.round(maxJobs * (1 - f))}</text>
              {hasSpend && <text x={W - R + 8} y={T + f * (H - T - B) + 4} fontSize="11" fill={theme.palette.text.secondary}>{compact(maxCost * (1 - f))}</text>}
            </g>
          ))}
          {hasSpend && months.map((m, i) => {
            const h = ((m.cost || 0) / maxCost) * (H - T - B);
            return <rect key={m.month} x={x(i) - barW / 2} y={floor - h} width={barW} height={h} rx="6" fill={alpha(theme.palette.warning.main, i === shown ? 0.5 : 0.28)} />;
          })}
          <path d={area} fill="url(#waJobs)" />
          <path d={line} fill="none" stroke={c} strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round" />
          {months.map((m, i) => (
            <g key={m.month}>
              {i === shown && <line x1={x(i)} x2={x(i)} y1={T} y2={floor} stroke={alpha(c, 0.25)} strokeDasharray="3 4" />}
              <circle cx={x(i)} cy={yJobs(m.jobs || 0)} r={i === shown ? 6 : 4} fill="#fff" stroke={c} strokeWidth="2.4" />
              <text x={x(i)} y={H - 8} textAnchor="middle" fontSize="11.5" fontWeight={i === shown ? 800 : 650} fill={i === shown ? c : theme.palette.text.secondary}>{m.month}</text>
              {/* the whole column is the hover target */}
              <rect x={x(i) - step / 2} y={0} width={step} height={H} fill="transparent" onMouseEnter={() => setHover(i)}><title>{`${m.month}: ${m.jobs} job${m.jobs === 1 ? '' : 's'}${hasSpend ? ` · TZS ${Number(m.cost || 0).toLocaleString()}` : ''}`}</title></rect>
            </g>
          ))}
          {months[shown] && (() => {
            const m = months[shown];
            const text = `${m.jobs} job${m.jobs === 1 ? '' : 's'}${hasSpend ? ` · ${compact(m.cost)}` : ''}`;
            const w = text.length * 6.4 + 16;
            const bx = Math.max(L, Math.min(W - R - w, x(shown) - w / 2));
            const by = Math.max(2, yJobs(m.jobs || 0) - 32);
            return (
              <g pointerEvents="none">
                <rect x={bx} y={by} width={w} height={22} rx="7" fill={theme.palette.mode === 'dark' ? '#f8fafc' : '#0f172a'} />
                <text x={bx + w / 2} y={by + 15} textAnchor="middle" fontSize="11.5" fontWeight="700" fill={theme.palette.mode === 'dark' ? '#0f172a' : '#fff'}>{text}</text>
              </g>
            );
          })()}
        </svg>
      </Box>
    </Glass>
  );
}

/** Three things worth knowing, read off the figures: a dark panel beside the chart. */
export function insightsFrom(data = {}) {
  const now = data.period || {};
  const before = data.previous || {};
  const out = [];
  const grounded = (data.operationalImpact || []).find((r) => r.impact === 'GROUNDED')?.count || 0;
  if (grounded) out.push({ tone: '#fca5a5', title: `${grounded} truck${grounded === 1 ? '' : 's'} grounded`, text: 'Held off the road by an open job card.' });
  const top = [...(data.vehicleCosts || [])].sort((a, b) => (b.periodCost || 0) - (a.periodCost || 0))[0];
  if (top?.periodCost) out.push({ tone: '#fcd34d', title: `${top.registrationNumber} cost the most`, text: `TZS ${Number(top.periodCost).toLocaleString()} across ${top.periodJobs} job${top.periodJobs === 1 ? '' : 's'} this period.` });
  if (now.turnaroundDays != null && before.turnaroundDays != null && now.turnaroundDays !== before.turnaroundDays) {
    const faster = now.turnaroundDays < before.turnaroundDays;
    out.push({ tone: faster ? '#86efac' : '#fca5a5', title: `Repairs are ${faster ? 'faster' : 'slower'}`, text: `${now.turnaroundDays} days on average, from ${before.turnaroundDays} the period before.` });
  }
  if (now.workOrders != null && now.completed != null && now.workOrders > now.completed) {
    const gap = now.workOrders - now.completed;
    out.push({ tone: '#93c5fd', title: 'The queue is growing', text: `${gap} more job${gap === 1 ? '' : 's'} opened than completed this period.` });
  } else if (now.completed) {
    out.push({ tone: '#86efac', title: 'Keeping up with the work', text: `${now.completed} completed against ${now.workOrders} opened this period.` });
  }
  if (now.firstFixRate != null && now.firstFixRate < 85) out.push({ tone: '#fcd34d', title: `First fix rate is ${now.firstFixRate}%`, text: 'More repairs than usual are coming back for rework.' });
  if (!out.length) out.push({ tone: '#86efac', title: 'A quiet period', text: 'Nothing in the workshop figures needs attention.' });
  return out.slice(0, 3);
}

function Insights({ data }) {
  const items = insightsFrom(data);
  return (
    <Box sx={{ position: 'relative', overflow: 'hidden', height: '100%', boxSizing: 'border-box', p: 2.25, borderRadius: '22px', color: '#fff', background: 'linear-gradient(160deg, #1e1b4b 0%, #312e81 50%, #4338ca 100%)', boxShadow: '0 22px 44px -28px rgba(49,46,129,.8)' }}>
      <Box aria-hidden sx={{ position: 'absolute', top: -70, right: -50, width: 240, height: 240, borderRadius: '50%', background: 'radial-gradient(circle, rgba(165,180,252,.35), transparent 65%)' }} />
      <Typography sx={{ position: 'relative', fontSize: 11.5, fontWeight: 800, letterSpacing: '.12em', textTransform: 'uppercase', opacity: 0.75 }}>Worth knowing</Typography>
      <Typography sx={{ position: 'relative', fontSize: 19, fontWeight: 900, letterSpacing: '-0.02em', mt: 0.25, mb: 1.5 }}>This period at a glance</Typography>
      <Stack spacing={1} sx={{ position: 'relative' }}>
        {items.map((it) => (
          <Stack key={it.title} direction="row" spacing={1.25} sx={{ p: 1.25, borderRadius: '14px', bgcolor: 'rgba(255,255,255,.1)', border: '1px solid rgba(255,255,255,.14)', backdropFilter: 'blur(6px)' }}>
            <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: it.tone, mt: 0.6, flexShrink: 0, boxShadow: `0 0 0 4px ${alpha(it.tone, 0.2)}` }} />
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 13.5, fontWeight: 800 }}>{it.title}</Typography>
              <Typography sx={{ fontSize: 12.5, opacity: 0.8, lineHeight: 1.45 }}>{it.text}</Typography>
            </Box>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}

function StatusRing({ byStatus }) {
  const parts = byStatus.filter((x) => x.status !== 'RELEASED').map((x) => ({ key: x.status, label: (STATUS_LOOK[x.status] || [pretty(x.status)])[0], value: x.count, color: (STATUS_LOOK[x.status] || [null, '#94a3b8'])[1] })).sort((a, b) => b.value - a.value);
  const total = parts.reduce((s, p) => s + p.value, 0);
  let at = 0;
  const ring = total ? `conic-gradient(${parts.map((p) => { const from = at; at += (p.value / total) * 360; return `${p.color} ${from}deg ${at}deg`; }).join(', ')})` : '#e5e7eb';
  return (
    <Glass sx={card}>
      <Title>Open jobs by stage</Title>
      <Stack direction="row" spacing={2} alignItems="center">
        <Box sx={{ position: 'relative', width: 124, height: 124, flexShrink: 0, borderRadius: '50%', background: ring }}>
          <Box sx={{ position: 'absolute', inset: 15, borderRadius: '50%', bgcolor: 'background.paper', display: 'grid', placeItems: 'center', textAlign: 'center' }}>
            <Box><Typography sx={{ fontSize: 24, fontWeight: 900, lineHeight: 1 }}>{total}</Typography><Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>Open</Typography></Box>
          </Box>
        </Box>
        <Stack spacing={0.7} sx={{ flex: 1, minWidth: 0 }}>
          {parts.map((p) => (
            <Stack key={p.key} direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
              <Stack direction="row" spacing={0.9} alignItems="center" sx={{ minWidth: 0 }}><Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: p.color, flexShrink: 0 }} /><Typography sx={{ fontSize: 13 }} noWrap>{p.label}</Typography></Stack>
              <Typography sx={{ fontSize: 13, fontWeight: 800 }}>{p.value}</Typography>
            </Stack>
          ))}
          {!parts.length && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No open jobs.</Typography>}
        </Stack>
      </Stack>
    </Glass>
  );
}

function Impact({ rows }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <Glass sx={card}>
      <Title>How open jobs hit operations</Title>
      <Stack spacing={1.2}>
        {[...rows].sort((a, b) => b.count - a.count).map((r) => {
          const c = IMPACT_COLOUR[r.impact] || '#6366f1';
          return (
            <Box key={r.impact}>
              <Stack direction="row" justifyContent="space-between"><Typography sx={{ fontSize: 13, fontWeight: 700 }}>{nice(r.impact)}</Typography><Typography sx={{ fontSize: 13, fontWeight: 850 }}>{r.count}</Typography></Stack>
              <Box sx={{ mt: 0.4, height: 9, borderRadius: 99, bgcolor: alpha(c, 0.12), overflow: 'hidden' }}><Box sx={{ width: `${(r.count / max) * 100}%`, height: '100%', borderRadius: 99, bgcolor: c }} /></Box>
            </Box>
          );
        })}
        {!rows.length && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Nothing open is holding a truck back.</Typography>}
      </Stack>
    </Glass>
  );
}

function CostRegister({ rows, onOpen, range }) {
  const [scope, setScope] = useState('period');
  const [sort, setSort] = useState('cost');
  const [query, setQuery] = useState('');
  const [withJobsOnly, setWithJobsOnly] = useState(true);
  const ranked = useMemo(() => rankTrucks(rows, { scope, sort, query, withJobsOnly }), [rows, scope, sort, query, withJobsOnly]);
  const max = Math.max(1, ...ranked.map((r) => r.cost));
  const idle = rows.length - rankTrucks(rows, { scope, withJobsOnly: true }).length;
  return (
    <Glass sx={{ p: 2 }}>
      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1} alignItems={{ lg: 'center' }} justifyContent="space-between" sx={{ mb: 1.5 }}>
        <Box>
          <Typography sx={{ fontWeight: 850, fontSize: 16 }}>Cost by truck</Typography>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{scope === 'period' ? `Jobs opened ${new Date(range.from).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} – ${new Date(range.to).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}` : 'Every job on record'} · click a truck for its history</Typography>
        </Box>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <TextField size="small" placeholder="Search a truck…" value={query} onChange={(e) => setQuery(e.target.value)} inputProps={{ 'aria-label': 'Search a truck' }} sx={{ width: { xs: '100%', sm: 200 } }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '11px', height: 38 } }} />
          <Segmented label="Period" value={scope} onChange={setScope} options={[['period', 'This period'], ['all', 'All time']]} />
          <Segmented label="Sort by" value={sort} onChange={setSort} options={[['cost', 'Cost'], ['jobs', 'Jobs'], ['downtimeDays', 'Downtime']]} />
        </Stack>
      </Stack>

      <Box sx={{ display: { xs: 'none', md: 'grid' }, gridTemplateColumns: '36px minmax(0,1.3fr) 80px minmax(0,2fr) 100px', gap: 1.5, px: 1.25, pb: 0.75, fontSize: 11.5, fontWeight: 800, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '.05em' }}>
        <span>#</span><span>Truck</span><span>Jobs</span><span>Cost (TZS)</span><span style={{ textAlign: 'right' }}>Downtime</span>
      </Box>
      <Stack spacing={0.75} sx={{ maxHeight: 520, overflowY: 'auto', '& > *': { flexShrink: 0 } }}>
        {ranked.map((v, i) => (
          <ButtonBase key={v.vehicleId} onClick={() => onOpen(v.vehicleId)} aria-label={`Open ${v.registrationNumber}`}
            sx={{ display: 'grid', gridTemplateColumns: { xs: '28px 1fr auto', md: '36px minmax(0,1.3fr) 80px minmax(0,2fr) 100px' }, gap: 1.5, alignItems: 'center', textAlign: 'left', px: 1.25, py: 1, borderRadius: '14px', border: '1px solid', borderColor: 'divider', '&:hover': { borderColor: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.03) } }}>
            <Typography sx={{ fontSize: 13, fontWeight: 850, color: i < 3 && v.cost ? 'primary.main' : 'text.disabled' }}>{i + 1}</Typography>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 14, fontWeight: 850 }} noWrap>{v.registrationNumber}</Typography>
              <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{[v.make, v.model].filter(Boolean).join(' ') || pretty(v.status || '')}</Typography>
            </Box>
            <Typography sx={{ fontSize: 13.5, fontWeight: 750, display: { xs: 'none', md: 'block' } }}>{v.jobs}</Typography>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 13.5, fontWeight: 850, textAlign: { xs: 'right', md: 'left' } }}>{v.cost ? Number(v.cost).toLocaleString() : '—'}</Typography>
              <Box sx={{ display: { xs: 'none', md: 'block' }, mt: 0.4, height: 6, borderRadius: 99, bgcolor: (t) => alpha(t.palette.primary.main, 0.08) }}>
                <Box sx={{ width: `${(v.cost / max) * 100}%`, height: '100%', borderRadius: 99, bgcolor: 'primary.main' }} />
              </Box>
            </Box>
            <Typography sx={{ fontSize: 13, fontWeight: 700, textAlign: 'right', display: { xs: 'none', md: 'block' }, color: v.downtimeDays ? 'text.primary' : 'text.disabled' }}>{v.downtimeDays ? `${v.downtimeDays} d` : '—'}</Typography>
          </ButtonBase>
        ))}
        {!ranked.length && <Typography sx={{ py: 5, textAlign: 'center', fontSize: 13, color: 'text.secondary' }}>{query ? 'No truck matches.' : scope === 'period' ? 'No truck had a workshop job in this period.' : 'No workshop jobs on record yet.'}</Typography>}
      </Stack>
      {idle > 0 && (
        <Button size="small" onClick={() => setWithJobsOnly((v) => !v)} sx={{ mt: 1, textTransform: 'none', fontWeight: 750 }}>
          {withJobsOnly ? `Show the ${idle} truck${idle === 1 ? '' : 's'} with no jobs` : 'Hide trucks with no jobs'}
        </Button>
      )}
    </Glass>
  );
}

/** One truck's workshop history. */
function Truck360({ data, onClose }) {
  const B = useBrand();
  const s = data?.summary || {};
  const tiles = [['Job cards', s.totalJobs ?? 0], ['Open now', s.openJobs ?? 0], ['Total spend', `TZS ${compact(s.totalSpend)}`], ['Avg. downtime', s.avgDowntimeDays == null ? '—' : `${s.avgDowntimeDays} d`]];
  return (
    <Dialog open={Boolean(data)} onClose={onClose} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: '24px', overflow: 'hidden' } }}>
      {data && (
        <>
          <Box sx={{ position: 'relative', px: 3, pt: 2.5, pb: 2, background: (t) => `linear-gradient(135deg, ${alpha(t.palette.primary.main, 0.08)}, transparent 70%)` }}>
            <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', top: 12, right: 12 }}><CloseIcon /></IconButton>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
              <Box component="img" src={HOWO_PICTURE} alt="" sx={{ width: { xs: '100%', sm: 230 }, maxHeight: 110, objectFit: 'contain' }} />
              <Box>
                <Typography sx={{ fontSize: 24, fontWeight: 900, letterSpacing: '-0.02em' }}>{data.vehicle.registrationNumber}</Typography>
                <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}>
                  <SoftPill label={pretty(data.vehicle.status)} color={B.main} />
                  {data.vehicle.currentOdometer != null && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{Math.round(Number(data.vehicle.currentOdometer)).toLocaleString()} km</Typography>}
                </Stack>
              </Box>
            </Stack>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, 1fr)' }, gap: 1, mt: 2 }}>
              {tiles.map(([label, v]) => (
                <Box key={label} sx={{ p: 1.25, borderRadius: '14px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider' }}>
                  <Typography sx={{ fontSize: 11.5, fontWeight: 750, color: 'text.secondary' }}>{label}</Typography>
                  <Typography sx={{ fontSize: 18, fontWeight: 900 }}>{v}</Typography>
                </Box>
              ))}
            </Box>
          </Box>
          <DialogContent sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
            <Box>
              <Typography sx={{ fontSize: 12, fontWeight: 850, letterSpacing: '.06em', textTransform: 'uppercase', color: 'text.secondary', mb: 1 }}>Recent job cards</Typography>
              <Stack spacing={0.75}>
                {(data.recentJobs || []).slice(0, 8).map((j) => {
                  const [label, c] = STATUS_LOOK[j.status] || [pretty(j.status), '#64748b'];
                  return (
                    <Stack key={j.id} direction="row" spacing={1} alignItems="center" sx={{ p: 1, borderRadius: '12px', border: '1px solid', borderColor: 'divider' }}>
                      <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Typography sx={{ fontSize: 13, fontWeight: 750 }} noWrap>{j.description || j.jobNumber}</Typography>
                        <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{j.jobNumber} · {new Date(j.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}{Number(j.totalCost) ? ` · TZS ${Number(j.totalCost).toLocaleString()}` : ''}</Typography>
                      </Box>
                      <SoftPill label={label} color={c} />
                    </Stack>
                  );
                })}
                {!(data.recentJobs || []).length && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No job cards for this truck.</Typography>}
              </Stack>
            </Box>
            <Box>
              <Typography sx={{ fontSize: 12, fontWeight: 850, letterSpacing: '.06em', textTransform: 'uppercase', color: 'text.secondary', mb: 1 }}>Maintenance plans</Typography>
              <Stack spacing={0.75}>
                {(data.maintenance || []).map((p) => {
                  const look = DUE_LOOK[p.due?.status] || DUE_LOOK.OK;
                  return (
                    <Stack key={p.id} direction="row" spacing={1} alignItems="center" sx={{ p: 1, borderRadius: '12px', border: '1px solid', borderColor: 'divider' }}>
                      <CalendarIcon sx={{ fontSize: 18, color: look.color }} />
                      <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Typography sx={{ fontSize: 13, fontWeight: 750 }} noWrap>{p.taskName}</Typography>
                        <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{(p.due?.reasons || []).join('; ') || 'On track'}</Typography>
                      </Box>
                      <SoftPill label={look.label} color={look.color} />
                    </Stack>
                  );
                })}
                {!(data.maintenance || []).length && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No maintenance plans for this truck.</Typography>}
              </Stack>
            </Box>
          </DialogContent>
        </>
      )}
    </Dialog>
  );
}

export default function WorkshopAnalytics() {
  const B = useBrand();
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [range, setRange] = useState(() => { const r = rangePresets()[0]; return { from: r.from, to: r.to }; });
  const [v360, setV360] = useState(null);

  const load = useCallback(() => {
    setFailed(false);
    api.get('/workshop/analytics', { params: { from: range.from, to: range.to }, _silent: true })
      .then((r) => setData(r.data?.data || null))
      .catch(() => setFailed(true));
  }, [range]);
  useEffect(() => { load(); }, [load]);

  const open360 = async (vehicleId) => {
    try { const { data: res } = await api.get(`/workshop/vehicles/${vehicleId}/360`, { _silent: true }); setV360(res.data); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not load the truck'); }
  };

  const now = data?.period || {};
  const before = data?.previous || {};
  const diff = (a, b, places = 1) => (a != null && b != null ? Math.round((a - b) * 10 ** places) / 10 ** places : null);
  // "24 the period before": what each change is measured against.
  const was = (v, unit = '') => (v == null ? 'Nothing to compare yet' : v === 0 ? 'None the period before' : `${v}${unit} the period before`);

  return (
    <Deck label="Workshop analytics">
      <PageTitle icon={QueryStatsIcon} title="Workshop Analytics" lede="What the workshop costs, and how well and how fast it repairs.">
        <DateRange value={range} onChange={setRange} />
      </PageTitle>

      {failed ? (
        <Glass sx={{ py: 6, textAlign: 'center' }}>
          <Typography sx={{ fontWeight: 700, mb: 1.5 }}>Could not load the workshop analytics.</Typography>
          <Button variant="contained" disableElevation onClick={load} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 700 }}>Try again</Button>
        </Glass>
      ) : !data ? (
        <Stack spacing={1.75}>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(5, 1fr)' } }}>{[0, 1, 2, 3, 4].map((k) => <Skeleton key={k} variant="rounded" height={86} animation="wave" sx={{ borderRadius: '18px' }} />)}</Box>
          <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', lg: '1.4fr 1fr 1fr' } }}>{[0, 1, 2].map((k) => <Skeleton key={k} variant="rounded" height={280} animation="wave" sx={{ borderRadius: '22px' }} />)}</Box>
          <Skeleton variant="rounded" height={360} animation="wave" sx={{ borderRadius: '22px' }} />
        </Stack>
      ) : (
        <Stack spacing={1.75}>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0,1fr))', lg: 'repeat(5, minmax(0,1fr))' } }}>
            <Kpi icon={HandymanIcon} color={B.main} label="Work orders" value={now.workOrders ?? 0} change={before.workOrders ? pctChange(now.workOrders, before.workOrders) : null} goodWhenUp={false} before={was(before.workOrders)} hint="Job cards opened in the period" />
            <Kpi icon={TaskAltIcon} color="#16a34a" label="Completed" value={now.completed ?? 0} change={before.completed ? pctChange(now.completed, before.completed) : null} before={was(before.completed)} hint="Trucks released back to the fleet" />
            <Kpi icon={ScheduleIcon} color="#0891b2" label="Avg. turnaround" value={now.turnaroundDays == null ? '—' : `${now.turnaroundDays} d`} change={diff(now.turnaroundDays, before.turnaroundDays)} goodWhenUp={false} unit="" before={now.turnaroundDays == null ? 'No truck released yet' : was(before.turnaroundDays, ' d')} hint="Opened to released, for jobs released in the period" />
            <Kpi icon={SettingsIcon} color={B.mid} label="First fix rate" value={now.firstFixRate == null ? '—' : `${now.firstFixRate}%`} change={diff(now.firstFixRate, before.firstFixRate, 0)} unit="pp" before={now.firstFixRate == null ? 'No truck released yet' : was(before.firstFixRate, '%')} hint="Released without being sent back for rework" />
            <Kpi icon={PaidIcon} color="#d97706" label="Workshop spend" value={`TZS ${compact(now.cost)}`} change={before.cost ? pctChange(now.cost, before.cost) : null} goodWhenUp={false} before={before.cost ? `TZS ${compact(before.cost)} the period before` : 'Nothing the period before'} hint={`TZS ${Number(now.cost || 0).toLocaleString()} on jobs opened in the period`} />
          </Box>

          {/* The trend, with what it means beside it */}
          <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) 340px' } }}>
            <SixMonths months={data.monthTrend || []} />
            <Insights data={data} />
          </Box>

          <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
            <StatusRing byStatus={data.byStatus || []} />
            <Impact rows={data.operationalImpact || []} />
          </Box>

          <CostRegister rows={data.vehicleCosts || []} onOpen={open360} range={range} />
        </Stack>
      )}

      <Truck360 data={v360} onClose={() => setV360(null)} />
    </Deck>
  );
}
