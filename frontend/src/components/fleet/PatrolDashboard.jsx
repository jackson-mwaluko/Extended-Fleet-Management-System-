/*
 * The Road Patrol dashboard (My Patrol): the officer's coverage for a chosen
 * period, today's patrol, the coverage trend, where the trucks are, the
 * priority queue, roadside cases, follow-ups, and every truck in coverage.
 *
 * Data comes from GET /fleet/roadpatrol/dashboard (with from/to); the page
 * owns the actions (open, inspect, assist, start/end patrol) and passes them in.
 * Brand colours come from Settings.
 */
import { useMemo, useState } from 'react';
import { Box, Button, ButtonBase, IconButton, Menu, MenuItem, Stack, TextField, Tooltip, Typography, alpha } from '@mui/material';
import ShieldOutlinedIcon from '@mui/icons-material/ShieldOutlined';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import VerifiedUserOutlinedIcon from '@mui/icons-material/VerifiedUserOutlined';
import ReportProblemOutlinedIcon from '@mui/icons-material/ReportProblemOutlined';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import TimerOutlinedIcon from '@mui/icons-material/TimerOutlined';
import PlaceOutlinedIcon from '@mui/icons-material/PlaceOutlined';
import EventNoteOutlinedIcon from '@mui/icons-material/EventNoteOutlined';
import ShowChartRoundedIcon from '@mui/icons-material/ShowChartRounded';
import MapOutlinedIcon from '@mui/icons-material/MapOutlined';
import OpenInFullRoundedIcon from '@mui/icons-material/OpenInFullRounded';
import HeadsetMicOutlinedIcon from '@mui/icons-material/HeadsetMicOutlined';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import AssignmentOutlinedIcon from '@mui/icons-material/AssignmentOutlined';
import PhoneOutlinedIcon from '@mui/icons-material/PhoneOutlined';
import MoreVertRoundedIcon from '@mui/icons-material/MoreVertRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded';
import StopCircleOutlinedIcon from '@mui/icons-material/StopCircleOutlined';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import { useBrand } from '../../theme/brand.js';
import { useElementWidth } from '../../utils/useElementWidth.js';
import { TRACTOR_PICTURE } from '../dashboard/TruckPicture.jsx';
import { DateRange } from '../../pages/workshop/WorkshopDashboard.jsx';
import { CardTitle, Delta, Empty, IconTile, card } from '../../pages/GceoDashboard.jsx';

const GREEN = '#16a34a';
const AMBER = '#d97706';
const RED = '#dc2626';
const BLUE = '#2563eb';
const SLATE = '#94a3b8';
const pretty = (s) => String(s || '').toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
const tel = (v) => (v ? `tel:${String(v).replace(/\s+/g, '')}` : undefined);

/** "Today, 10:24", "Yesterday, 16:40", or a date; "Never" when there is none. Exported for the tests. */
export function whenText(at, now = new Date()) {
  if (!at) return 'Never';
  const d = new Date(at);
  const hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return `Today, ${hm}`;
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday, ${hm}`;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

/** Why a truck is in the priority queue, and how urgent. Exported for the tests. */
export function priorityReason(r) {
  if (r.openAssistance) return { text: `Roadside assistance open${r.openAssistance > 1 ? ` (${r.openAssistance})` : ''}`, level: 'High' };
  const hold = r.holds?.[0];
  if (hold) return { text: `${pretty(hold.source)} hold — ${hold.reason || pretty(hold.type)}`, level: ['CRITICAL', 'HIGH'].includes(String(hold.severity).toUpperCase()) ? 'High' : 'Medium' };
  if (r.trip?.status === 'DELAYED') return { text: 'Delayed on route', level: 'Medium' };
  return { text: 'Needs a look', level: 'Medium' };
}

export default function PatrolDashboard({
  data, range, onRange, loading, onRefresh, offlineBadge,
  assignment, assignments = [], selectedAssignmentId, onSelectAssignment, shiftBusy, onStart, onEnd,
  onOpen, onInspect, onAssist, go,
}) {
  const B = useBrand();
  const p = data.period;
  const n = p?.now || {};
  const c = p?.change || {};
  const shift = data.shift;
  const days = Math.round((new Date(range.to.toDateString()) - new Date(range.from.toDateString())) / 864e5) + 1;

  const kpis = [
    { key: 'trucks', icon: LocalShippingOutlinedIcon, color: B.main, label: 'Trucks Under Patrol', value: n.trucksUnderPatrol ?? data.summary?.inMyArea ?? 0 },
    { key: 'patrols', icon: VerifiedUserOutlinedIcon, color: GREEN, label: 'Patrols Completed', value: n.patrols ?? 0, delta: <Delta value={c.patrols} />, to: '/fleet/roadpatrol/inspections' },
    { key: 'incidents', icon: ReportProblemOutlinedIcon, color: RED, label: 'Road Incidents', value: n.incidents ?? 0, delta: <Delta value={c.incidents} goodWhenUp={false} />, to: '/fleet/roadpatrol/assistance' },
    { key: 'compliance', icon: WarningAmberRoundedIcon, color: AMBER, label: 'Compliance Issues', value: n.complianceIssues ?? 0, delta: <Delta value={c.complianceIssues} goodWhenUp={false} />, to: '/fleet/roadpatrol/inspections' },
    { key: 'response', icon: TimerOutlinedIcon, color: BLUE, label: 'Avg. Response Time', value: n.responseMinutes == null ? '—' : `${n.responseMinutes} min`, delta: <Delta value={c.responseMinutes} goodWhenUp={false} />, hint: 'From a roadside case being opened to patrol reaching the truck' },
    { key: 'coverage', icon: PlaceOutlinedIcon, color: '#7c3aed', label: 'Coverage', value: n.coveragePercent == null ? '—' : `${n.coveragePercent}%`, delta: <Delta value={c.coveragePercent} unit="pp" />, hint: 'Share of the trucks in your coverage patrolled in the period' },
  ];

  return (
    <Box sx={{ '@keyframes rpFade': { from: { opacity: 0, transform: 'translateY(8px)' }, to: { opacity: 1, transform: 'none' } }, '@keyframes rpSpin': { to: { transform: 'rotate(360deg)' } }, animation: 'rpFade .35s ease both' }}>
      {/* Banner */}
      <Box sx={{ position: 'relative', overflow: 'hidden', mb: 2, borderRadius: '26px', color: '#fff', background: B.banner, boxShadow: `0 24px 48px -32px ${B.deep}` }}>
        <Box aria-hidden sx={{ position: 'absolute', top: -100, right: '20%', width: 320, height: 320, borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,214,170,.32), transparent 62%)' }} />
        <Box sx={{ position: 'relative', display: 'grid', alignItems: 'center', gap: 2, p: { xs: 2.25, md: 2.75 }, gridTemplateColumns: { xs: '1fr', md: 'minmax(0,1fr) auto', lg: 'minmax(0,1fr) 260px auto' } }}>
          <Stack direction="row" spacing={2} alignItems="center" sx={{ minWidth: 0 }}>
            <Box sx={{ width: { xs: 54, md: 66 }, height: { xs: 54, md: 66 }, borderRadius: '18px', display: 'grid', placeItems: 'center', flexShrink: 0, bgcolor: 'rgba(255,255,255,.18)', border: '1px solid rgba(255,255,255,.28)' }}>
              <ShieldOutlinedIcon sx={{ fontSize: { xs: 30, md: 38 } }} />
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography component="h1" sx={{ fontSize: { xs: 24, md: 32 }, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.1 }}>Road Patrol Dashboard</Typography>
              <Typography sx={{ fontSize: { xs: 13, md: 15 }, opacity: 0.9, mt: 0.4 }}>Real-time patrol operation, road safety and fleet coverage.</Typography>
              <Stack direction="row" spacing={0.75} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
                <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.6, px: 1.1, py: 0.35, borderRadius: 99, fontSize: 12, fontWeight: 800, bgcolor: 'rgba(255,255,255,.18)', border: '1px solid rgba(255,255,255,.28)' }}>
                  <Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: shift ? '#86efac' : '#e2e8f0' }} />{shift ? 'On duty' : 'Not started'}
                </Box>
                {shift?.reference && <Box component="span" sx={{ px: 1.1, py: 0.35, borderRadius: 99, fontSize: 12, fontWeight: 700, bgcolor: 'rgba(255,255,255,.12)' }}>{shift.reference}</Box>}
                {p?.scope && <Box component="span" sx={{ px: 1.1, py: 0.35, borderRadius: 99, fontSize: 12, fontWeight: 700, bgcolor: 'rgba(255,255,255,.12)' }}>{p.scope === 'TEAM' ? 'Whole patrol team' : 'My patrols'}</Box>}
                {offlineBadge}
              </Stack>
            </Box>
          </Stack>
          <Box component="img" src={TRACTOR_PICTURE} alt="" aria-hidden sx={{ display: { xs: 'none', lg: 'block' }, height: 104, maxWidth: '100%', objectFit: 'contain', justifySelf: 'center', my: -1, filter: 'drop-shadow(0 16px 16px rgba(20,16,60,.5))' }} />
          <Stack direction="row" spacing={1} alignItems="center" sx={{ justifySelf: { md: 'end' }, '& [aria-label="Date range"]': { color: 'text.primary' } }}>
            <DateRange value={range} onChange={onRange} />
            <Tooltip title="Refresh">
              <IconButton onClick={onRefresh} disabled={loading} aria-label="Refresh road patrol"
                sx={{ width: 46, height: 46, borderRadius: '14px', color: '#fff', bgcolor: 'rgba(255,255,255,.16)', '&:hover': { bgcolor: 'rgba(255,255,255,.28)' }, '& svg': loading ? { animation: 'rpSpin 1s linear infinite' } : {} }}>
                <RefreshRoundedIcon />
              </IconButton>
            </Tooltip>
          </Stack>
        </Box>
      </Box>

      {!assignment && (
        <Stack direction="row" spacing={1.25} alignItems="center" sx={{ ...card, p: 1.5, mb: 2, borderColor: alpha(AMBER, 0.45), bgcolor: alpha(AMBER, 0.06) }}>
          <WarningAmberRoundedIcon sx={{ color: AMBER }} />
          <Typography sx={{ fontSize: 13.5 }}><b>No patrol coverage is assigned to you yet.</b> Ask TM, OM or the Road Patrol supervisor to assign a route or corridor. Until then this desk shows every active trip; QR scan and Search Fleet still work for roadside checks.</Typography>
        </Stack>
      )}

      {/* KPI row */}
      <Box sx={{ display: 'grid', gap: 1.25, mb: 2, gridTemplateColumns: { xs: 'repeat(2, minmax(0,1fr))', sm: 'repeat(3, minmax(0,1fr))', md: 'repeat(6, minmax(0,1fr))' } }}>
        {kpis.map((k) => (
          <Tooltip key={k.key} title={k.hint || ''} describeChild>
            <ButtonBase onClick={k.to ? () => go(k.to) : undefined} disabled={!k.to} aria-label={`${k.label} ${k.value}`}
              sx={{ ...card, p: { xs: 1.4, md: 1.2, xl: 1.5 }, display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: { xs: 1.2, md: 1, xl: 1.3 }, textAlign: 'left', transition: 'transform .15s ease, border-color .15s ease', '&:hover': { transform: 'translateY(-2px)', borderColor: alpha(k.color, 0.45) }, '&.Mui-disabled': { opacity: 1 } }}>
              <IconTile icon={k.icon} color={k.color} size={42} />
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: 12.5, fontWeight: 700, color: 'text.secondary' }} noWrap>{k.label}</Typography>
                <Stack direction="row" spacing={0.6} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Typography sx={{ fontSize: { xs: 21, md: 20, xl: 24 }, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.15, fontVariantNumeric: 'tabular-nums' }} noWrap>{k.value}</Typography>
                  {k.delta}
                </Stack>
              </Box>
            </ButtonBase>
          </Tooltip>
        ))}
      </Box>

      {/* Row 2: today, coverage trend, positions */}
      <Box sx={{ display: 'grid', gap: 1.75, mb: 1.75, gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0,1fr))', lg: 'minmax(0,1fr) minmax(0,1.3fr) minmax(0,1fr)' } }}>
        <TodaysPatrol data={data} assignment={assignment} assignments={assignments} selectedAssignmentId={selectedAssignmentId} onSelectAssignment={onSelectAssignment} shiftBusy={shiftBusy} onStart={onStart} onEnd={onEnd} />
        <CoverageTrend p={p} days={days} />
        <PositionsMap rows={data.coverage || []} onOpen={onOpen} onExpand={() => go('/fleet/roadpatrol/map')} />
      </Box>

      {/* Row 3: priority, assistance, follow-ups */}
      <Box sx={{ display: 'grid', gap: 1.75, mb: 1.75, gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0,1fr))', lg: 'minmax(0,1.25fr) minmax(0,1fr) minmax(0,1fr)' } }}>
        <PriorityQueue rows={data.priority || []} onOpen={onOpen} go={go} />
        <Assistance data={data} go={go} />
        <FollowUps split={p?.followUps || { open: data.summary?.followUps || 0, pendingVerification: data.summary?.followUps || 0, overdue: 0 }} go={go} />
      </Box>

      <CoverageTable rows={data.coverage || []} onOpen={onOpen} onInspect={onInspect} onAssist={onAssist} go={go} />
    </Box>
  );
}

function TodaysPatrol({ data, assignment, assignments, selectedAssignmentId, onSelectAssignment, shiftBusy, onStart, onEnd }) {
  const B = useBrand();
  const t = data.period?.today || { total: data.summary?.inMyArea || 0, notYet: data.summary?.inMyArea || 0, clear: 0, findings: 0, escalated: 0 };
  const parts = [
    { key: 'notYet', label: 'Not yet patrolled', value: t.notYet, color: SLATE },
    { key: 'clear', label: 'Patrolled — clear', value: t.clear, color: GREEN },
    { key: 'findings', label: 'With findings', value: t.findings, color: AMBER },
    { key: 'escalated', label: 'Escalated', value: t.escalated, color: RED },
  ];
  const sum = parts.reduce((s, x) => s + x.value, 0) || 1;
  const size = 132;
  const stroke = 18;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  let offset = 0;
  const shift = data.shift;
  return (
    <Box sx={{ ...card, p: 2 }}>
      <CardTitle icon={EventNoteOutlinedIcon} title="Today's Patrol" color={B.main} action={
        <Box component="span" sx={{ px: 1.1, py: 0.3, borderRadius: 99, fontSize: 12, fontWeight: 800, color: shift ? GREEN : '#64748b', bgcolor: alpha(shift ? GREEN : '#64748b', 0.1) }}>{shift ? 'In progress' : 'Not started'}</Box>
      } />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center">
        <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
          <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }} aria-hidden>
            <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(148,163,184,.18)" strokeWidth={stroke} />
            {parts.filter((x) => x.value > 0).map((x) => {
              const len = (x.value / sum) * circ;
              const el = <circle key={x.key} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={x.color} strokeWidth={stroke} strokeDasharray={`${Math.max(0, len - 2)} ${circ}`} strokeDashoffset={-offset} />;
              offset += len;
              return el;
            })}
          </svg>
          <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>
            <Box><Typography sx={{ fontSize: 28, fontWeight: 900, lineHeight: 1 }}>{t.total}</Typography><Typography sx={{ fontSize: 12, fontWeight: 700, color: 'text.secondary' }}>Trucks</Typography></Box>
          </Box>
        </Box>
        <Stack spacing={0.9} sx={{ flex: 1, width: '100%', minWidth: 0 }}>
          {parts.map((x) => (
            <Stack key={x.key} direction="row" spacing={1} alignItems="center">
              <Box sx={{ width: 11, height: 11, borderRadius: '50%', bgcolor: x.color, flexShrink: 0 }} />
              <Typography sx={{ flex: 1, fontSize: 13.5, fontWeight: 650 }} noWrap>{x.label}</Typography>
              <Typography sx={{ fontSize: 14, fontWeight: 900, fontVariantNumeric: 'tabular-nums' }}>{x.value}</Typography>
            </Stack>
          ))}
        </Stack>
      </Stack>
      <Box sx={{ mt: 1.75, pt: 1.5, borderTop: '1px solid', borderColor: 'divider' }}>
        {assignment && (
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mb: 1 }} noWrap title={assignment.title}>
            <b>{assignment.title}</b>{assignment.route?.name || assignment.corridorStart ? ` · ${assignment.route?.name || [assignment.corridorStart, assignment.corridorEnd].filter(Boolean).join(' → ')}` : ''}{shift ? ` · started ${whenText(shift.startedAt)}` : ''}
          </Typography>
        )}
        <Stack direction="row" spacing={1} alignItems="center">
          {!shift && assignments.length > 1 && (
            <TextField select size="small" label="Today's coverage" value={selectedAssignmentId || assignments[0]?.id || ''} onChange={(e) => onSelectAssignment(e.target.value)} sx={{ flex: 1, '& .MuiOutlinedInput-root': { borderRadius: '12px' } }}>
              {assignments.map((a) => <MenuItem key={a.id} value={a.id}>{a.title}</MenuItem>)}
            </TextField>
          )}
          {!shift
            ? <Button fullWidth={assignments.length <= 1} variant="contained" disableElevation startIcon={<PlayArrowRoundedIcon />} disabled={shiftBusy || !assignments.length} onClick={onStart} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 40, bgcolor: GREEN, '&:hover': { bgcolor: '#15803d' } }}>Start patrol</Button>
            : <Button fullWidth variant="outlined" color="error" startIcon={<StopCircleOutlinedIcon />} disabled={shiftBusy} onClick={onEnd} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 40 }}>End patrol</Button>}
        </Stack>
        {shift?.metrics && <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.75 }}>{shift.metrics.inspections || 0} inspections · {shift.metrics.assistance || 0} assistance cases this shift</Typography>}
      </Box>
    </Box>
  );
}

function CoverageTrend({ p, days }) {
  const B = useBrand();
  const [box, W] = useElementWidth(380);
  const series = p?.coverageTrend || [];
  const H = 170;
  const PL = 38;
  const PR = 8;
  const PT = 10;
  const PB = 22;
  const vals = series.map((s) => s.percent);
  const lo = vals.length ? Math.max(0, Math.floor((Math.min(...vals) - 5) / 10) * 10) : 0;
  const hi = 100;
  const x = (i) => PL + (series.length > 1 ? (i / (series.length - 1)) * (W - PL - PR) : (W - PL - PR) / 2);
  const y = (v) => PT + (1 - (v - lo) / (hi - lo || 1)) * (H - PT - PB);
  const line = series.map((s, i) => `${i ? 'L' : 'M'}${x(i)},${y(s.percent)}`).join(' ');
  const ticks = [lo, lo + (hi - lo) / 2, hi].map((v) => Math.round(v));
  const label = (d) => new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
  const now = p?.now?.coveragePercent;
  return (
    <Box sx={{ ...card, p: 2 }}>
      <CardTitle icon={ShowChartRoundedIcon} title={`Patrol Coverage (Last ${days} Days)`} color={B.main} />
      {!series.length ? <Empty text="Coverage shows once trucks are in your coverage." /> : (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
          <Box ref={box} sx={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
            <svg width={W} height={H} role="img" aria-label="Coverage built up across the period">
              <defs><linearGradient id="rpCov" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={B.main} stopOpacity="0.3" /><stop offset="100%" stopColor={B.main} stopOpacity="0.02" /></linearGradient></defs>
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={PL} x2={W - PR} y1={y(t)} y2={y(t)} stroke="rgba(148,163,184,.25)" strokeDasharray="3 4" />
                  <text x={PL - 6} y={y(t) + 4} fontSize="10.5" textAnchor="end" fill="currentColor" opacity="0.6">{t}%</text>
                </g>
              ))}
              <path d={`${line} L${x(series.length - 1)},${y(lo)} L${x(0)},${y(lo)} Z`} fill="url(#rpCov)" />
              <path d={line} fill="none" stroke={B.main} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
              {series.map((s, i) => (
                <g key={s.date}>
                  <title>{`${label(s.date)}: ${s.percent}%`}</title>
                  <circle cx={x(i)} cy={y(s.percent)} r="3.5" fill="#fff" stroke={B.main} strokeWidth="2" />
                  {(series.length <= 7 || i % 2 === 0 || i === series.length - 1) && <text x={x(i)} y={H - 5} fontSize="10" textAnchor="middle" fill="currentColor" opacity="0.65">{label(s.date)}</text>}
                </g>
              ))}
            </svg>
          </Box>
          <Box sx={{ width: { sm: 128 }, flexShrink: 0, p: 1.5, borderRadius: '16px', textAlign: 'center', bgcolor: alpha(B.main, 0.06) }}>
            <Typography sx={{ fontSize: 26, fontWeight: 900, letterSpacing: '-0.03em', color: B.main }}>{now == null ? '—' : `${now}%`}</Typography>
            <Delta value={p?.change?.coveragePercent} unit="pp" />
            <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 0.5 }}>trucks patrolled · vs. previous period</Typography>
          </Box>
        </Stack>
      )}
    </Box>
  );
}

/** Each truck's last reported position, plotted (no street map: positions only). */
function PositionsMap({ rows, onOpen, onExpand }) {
  const B = useBrand();
  const [box, W] = useElementWidth(340);
  const pts = rows.filter((r) => r.lastLocation?.lat != null && r.lastLocation?.lng != null);
  const H = 190;
  const pad = 22;
  const lats = pts.map((r) => r.lastLocation.lat);
  const lngs = pts.map((r) => r.lastLocation.lng);
  const [a, b] = [Math.min(...lats), Math.max(...lats)];
  const [c2, d2] = [Math.min(...lngs), Math.max(...lngs)];
  const spanLat = Math.max(0.5, b - a);
  const spanLng = Math.max(0.5, d2 - c2);
  const px = (lng) => pad + ((lng - c2 + (spanLng - (d2 - c2)) / 2) / spanLng) * (W - pad * 2);
  const py = (lat) => pad + (1 - (lat - a + (spanLat - (b - a)) / 2) / spanLat) * (H - pad * 2);
  const fresh = (at) => at && Date.now() - new Date(at).getTime() < 3 * 3600e3;
  return (
    <Box sx={{ ...card, p: 2 }}>
      <CardTitle icon={MapOutlinedIcon} title="Live Patrol Map" color={B.main} action={
        <Stack direction="row" spacing={0.75} alignItems="center">
          <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.25, borderRadius: 99, fontSize: 12, fontWeight: 800, color: GREEN, bgcolor: alpha(GREEN, 0.1) }}><Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: GREEN }} />Live</Box>
          <Tooltip title="Open the full map"><IconButton size="small" onClick={onExpand} aria-label="Open the full map" sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '10px' }}><OpenInFullRoundedIcon sx={{ fontSize: 16 }} /></IconButton></Tooltip>
        </Stack>
      } />
      <Box ref={box} sx={{ position: 'relative', borderRadius: '16px', overflow: 'hidden', height: H, background: `linear-gradient(160deg, ${alpha(B.main, 0.05)}, ${alpha('#0891b2', 0.08)})`, backgroundImage: `linear-gradient(${alpha(B.main, 0.06)} 1px, transparent 1px), linear-gradient(90deg, ${alpha(B.main, 0.06)} 1px, transparent 1px)`, backgroundSize: '24px 24px' }}>
        {!pts.length ? (
          <Stack alignItems="center" justifyContent="center" sx={{ height: '100%', px: 2, textAlign: 'center' }}>
            <PlaceOutlinedIcon sx={{ color: 'text.secondary', fontSize: 30 }} />
            <Typography sx={{ fontSize: 13, color: 'text.secondary', fontWeight: 600 }}>No truck in your coverage has reported a position yet.</Typography>
          </Stack>
        ) : (
          <svg width={W} height={H} role="img" aria-label="Last known truck positions">
            {pts.map((r) => {
              const cx = px(r.lastLocation.lng);
              const cy = py(r.lastLocation.lat);
              const tone = r.openAssistance || r.holds?.length ? RED : fresh(r.lastLocation.at) ? B.main : SLATE;
              return (
                <g key={r.id} style={{ cursor: 'pointer' }} onClick={() => onOpen(r.id)}>
                  <title>{`${r.registrationNumber} · ${whenText(r.lastLocation.at)}`}</title>
                  <circle cx={cx} cy={cy} r="11" fill={alpha(tone, 0.18)} />
                  <circle cx={cx} cy={cy} r="5.5" fill={tone} stroke="#fff" strokeWidth="2" />
                  <text x={cx + 9} y={cy - 8} fontSize="10.5" fontWeight="800" fill="currentColor" opacity="0.8">{r.registrationNumber}</text>
                </g>
              );
            })}
          </svg>
        )}
      </Box>
      <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 0.75 }}>
        {pts.length} of {rows.length} trucks with a position · grey = no update in 3 hours, red = needs attention
      </Typography>
    </Box>
  );
}

function PriorityQueue({ rows, onOpen, go }) {
  const B = useBrand();
  const look = { High: RED, Medium: AMBER };
  return (
    <Box sx={{ ...card, p: 2 }}>
      <CardTitle icon={ReportProblemOutlinedIcon} title="Priority Queue" color={RED} action={
        <ButtonBase onClick={() => go('/fleet/roadpatrol/assistance')} sx={{ fontSize: 13, fontWeight: 800, color: B.main, px: 0.75, py: 0.4, borderRadius: '8px' }}>View All ({rows.length})</ButtonBase>
      } />
      {!rows.length ? (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ p: 1.5, borderRadius: '14px', bgcolor: alpha(GREEN, 0.07) }}>
          <CheckCircleRoundedIcon sx={{ color: GREEN }} />
          <Typography sx={{ fontSize: 13.5, fontWeight: 650 }}>No priority truck in your assigned coverage right now.</Typography>
        </Stack>
      ) : (
        <Stack divider={<Box sx={{ borderTop: '1px solid', borderColor: 'divider' }} />}>
          {rows.slice(0, 4).map((r) => {
            const why = priorityReason(r);
            const color = look[why.level];
            return (
              <ButtonBase key={r.id} onClick={() => onOpen(r.id)} sx={{ py: 0.9, px: 0.5, gap: 1.1, justifyContent: 'flex-start', textAlign: 'left', borderRadius: '10px', '&:hover': { bgcolor: alpha(color, 0.05) } }}>
                <WarningAmberRoundedIcon sx={{ fontSize: 20, color, flexShrink: 0 }} />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontSize: 13.5, fontWeight: 750 }} noWrap title={why.text}><b>{r.registrationNumber}</b> – {why.text}</Typography>
                  <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{r.trip ? `${r.trip.number} · ${r.trip.origin || '—'} → ${r.trip.destination || '—'}` : 'No active journey'}</Typography>
                </Box>
                <Box component="span" sx={{ px: 1.1, py: 0.3, borderRadius: '8px', fontSize: 12, fontWeight: 800, color, bgcolor: alpha(color, 0.12), flexShrink: 0 }}>{why.level}</Box>
              </ButtonBase>
            );
          })}
        </Stack>
      )}
    </Box>
  );
}

function Assistance({ data, go }) {
  const B = useBrand();
  const open = (data.emergencies?.length || 0) + (data.assistance?.length || 0);
  return (
    <Box sx={{ ...card, p: 2, display: 'flex', flexDirection: 'column' }}>
      <CardTitle icon={HeadsetMicOutlinedIcon} title="Assistance & Emergencies" color={B.main} action={
        <Box component="span" sx={{ px: 1.1, py: 0.3, borderRadius: 99, fontSize: 12, fontWeight: 800, color: open ? RED : GREEN, bgcolor: alpha(open ? RED : GREEN, 0.1) }}>{open} Active</Box>
      } />
      <Box sx={{ flex: 1 }}>
        {!open ? (
          <Stack direction="row" spacing={1} alignItems="center" sx={{ py: 1.5 }}>
            <HeadsetMicOutlinedIcon sx={{ fontSize: 19, color: 'text.secondary' }} />
            <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>No active emergency or assistance requests.</Typography>
          </Stack>
        ) : (
          <Stack spacing={0.75}>
            {data.emergencies?.slice(0, 2).map((e) => (
              <Box key={`e-${e.id}`} sx={{ p: 1, borderRadius: '12px', bgcolor: alpha(RED, 0.06) }}>
                <Typography sx={{ fontSize: 13, fontWeight: 850, color: RED }}>Emergency · {pretty(e.category || 'Roadside')}</Typography>
                <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{e.description || 'Immediate review required'} · {whenText(e.createdAt)}</Typography>
              </Box>
            ))}
            {data.assistance?.slice(0, 3).map((x) => (
              <Stack key={x.id} direction="row" spacing={1} alignItems="center" sx={{ p: 1, borderRadius: '12px', bgcolor: alpha(AMBER, 0.06) }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontSize: 13, fontWeight: 850 }} noWrap>{x.reference} · {pretty(x.assistanceType)}</Typography>
                  <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{x.description || 'Roadside support required'} · {whenText(x.createdAt)}</Typography>
                </Box>
                <Box component="span" sx={{ px: 0.9, py: 0.2, borderRadius: '7px', fontSize: 11.5, fontWeight: 800, color: AMBER, bgcolor: alpha(AMBER, 0.12) }}>{pretty(x.status)}</Box>
              </Stack>
            ))}
          </Stack>
        )}
      </Box>
      <Button variant="outlined" onClick={() => go('/fleet/roadpatrol/assistance')} aria-label="Open assistance centre"
        sx={{ mt: 1.25, alignSelf: 'center', borderRadius: '12px', textTransform: 'none', fontWeight: 800, px: 3, color: B.main, borderColor: alpha(B.main, 0.45) }}>
        Open Assistance Centre
      </Button>
    </Box>
  );
}

function FollowUps({ split, go }) {
  const B = useBrand();
  const rows = [
    { key: 'open', label: 'Open Findings', value: split.open, color: RED },
    { key: 'pending', label: 'Pending Verifications', value: split.pendingVerification, color: AMBER },
    { key: 'overdue', label: 'Overdue Actions', value: split.overdue, color: split.overdue ? RED : GREEN },
  ];
  return (
    <Box sx={{ ...card, p: 2 }}>
      <CardTitle icon={FactCheckOutlinedIcon} title="My Follow-ups" color={B.main} />
      <Stack spacing={0.5}>
        {rows.map((r) => (
          <ButtonBase key={r.key} onClick={() => go('/fleet/roadpatrol/inspections')} sx={{ py: 1, px: 0.75, gap: 1.2, justifyContent: 'flex-start', borderRadius: '12px', '&:hover': { bgcolor: alpha(r.color, 0.06) } }}>
            <Box sx={{ width: 22, height: 22, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: alpha(r.color, 0.18) }}><Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: r.color }} /></Box>
            <Typography sx={{ fontSize: 15, fontWeight: 900, minWidth: 18 }}>{r.value}</Typography>
            <Typography sx={{ flex: 1, fontSize: 13.5, fontWeight: 650, textAlign: 'left' }}>{r.label}</Typography>
            <ChevronRightRoundedIcon sx={{ color: 'text.secondary' }} />
          </ButtonBase>
        ))}
      </Stack>
    </Box>
  );
}

function CoverageTable({ rows, onOpen, onInspect, onAssist, go }) {
  const B = useBrand();
  const [search, setSearch] = useState('');
  const [menu, setMenu] = useState(null);
  const shown = useMemo(() => {
    const s = search.trim().toLowerCase();
    if (!s) return rows;
    return rows.filter((r) => [r.registrationNumber, r.trailer?.registrationNumber, r.driver?.name, r.trip?.number, r.trip?.origin, r.trip?.destination, r.trip?.route?.name, r.trip?.status]
      .filter(Boolean).join(' ').toLowerCase().includes(s));
  }, [rows, search]);
  const statusLook = (r) => (r.openAssistance || r.holds?.length ? [AMBER, 'Needs attention'] : r.trip?.status === 'DELAYED' ? [RED, 'Delayed'] : ['IN_TRANSIT', 'DEPARTED'].includes(r.trip?.status) ? [B.main, pretty(r.trip.status)] : [GREEN, pretty(r.trip?.status || 'On route')]);
  return (
    <Box sx={{ ...card, overflow: 'hidden', mb: 1 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }} sx={{ p: 2, pb: 1.5 }}>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ flex: 1 }}>
          <IconTile icon={LocalShippingOutlinedIcon} color={B.main} size={38} round="12px" />
          <Typography sx={{ fontSize: 16, fontWeight: 900 }}>Trucks in My Coverage ({rows.length})</Typography>
        </Stack>
        <TextField size="small" placeholder="Search truck, driver, route or status…" value={search} onChange={(e) => setSearch(e.target.value)}
          InputProps={{ startAdornment: <SearchRoundedIcon fontSize="small" sx={{ mr: 1, color: 'text.secondary' }} />, sx: { borderRadius: '12px' } }} sx={{ minWidth: { md: 320 } }} />
        <Button variant="outlined" onClick={() => go('/fleet/roadpatrol/fleet')} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, color: B.main, borderColor: alpha(B.main, 0.4) }}>Search Fleet</Button>
      </Stack>
      <Box sx={{ overflowX: 'auto' }}>
        <Box component="table" sx={{
          width: '100%', minWidth: 980, borderCollapse: 'collapse',
          '& th': { textAlign: 'left', fontSize: 11.5, fontWeight: 850, letterSpacing: '.04em', textTransform: 'uppercase', color: 'text.secondary', px: 1.5, py: 1.1, whiteSpace: 'nowrap', borderTop: '1px solid', borderBottom: '1px solid', borderColor: 'divider', bgcolor: (t) => (t.palette.mode === 'light' ? '#f8f9fc' : t.palette.background.paper) },
          '& td': { px: 1.5, py: 1.1, borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6), verticalAlign: 'middle' },
          '& tbody tr:hover': { bgcolor: alpha(B.main, 0.035) },
        }}>
          <thead><tr><th>Truck</th><th>Driver</th><th>Route / Corridor</th><th>Status</th><th>Last Patrol</th><th style={{ textAlign: 'center' }}>Findings</th><th style={{ textAlign: 'right' }}>Actions</th></tr></thead>
          <tbody>
            {shown.map((r) => {
              const [tone, label] = statusLook(r);
              return (
                <tr key={r.id}>
                  <td>
                    <Stack direction="row" spacing={1.25} alignItems="center">
                      <Box component="img" src={TRACTOR_PICTURE} alt="" aria-hidden sx={{ width: 52, height: 32, objectFit: 'contain', flexShrink: 0 }} />
                      <Box sx={{ minWidth: 0 }}>
                        <Typography sx={{ fontSize: 14, fontWeight: 900 }}>{r.registrationNumber}</Typography>
                        <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>Trailer {r.trailer?.registrationNumber || '—'}</Typography>
                      </Box>
                    </Stack>
                  </td>
                  <td>
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ maxWidth: 240 }}>
                      <Box sx={{ width: 32, height: 32, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 900, color: B.main, bgcolor: alpha(B.main, 0.1), backgroundImage: r.driver?.photoUrl ? `url(${r.driver.photoUrl})` : 'none', backgroundSize: 'cover' }}>
                        {!r.driver?.photoUrl && String(r.driver?.name || '?').split(' ').map((w) => w[0]).slice(0, 2).join('')}
                      </Box>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography sx={{ fontSize: 13, fontWeight: 800 }} noWrap title={r.driver?.name}>{r.driver?.name || 'No driver'}</Typography>
                        {r.driver?.phone && <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{r.driver.phone}</Typography>}
                      </Box>
                    </Stack>
                  </td>
                  <td>
                    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ maxWidth: 280 }}>
                      <PlaceOutlinedIcon sx={{ fontSize: 18, color: 'text.secondary', flexShrink: 0 }} />
                      <Box sx={{ minWidth: 0 }}>
                        <Typography sx={{ fontSize: 13, fontWeight: 650 }} noWrap>{r.trip ? `${r.trip.origin || '—'} → ${r.trip.destination || '—'}` : '—'}</Typography>
                        {(r.trip?.route?.name || r.trip?.number) && <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{r.trip.route?.name || r.trip.number}</Typography>}
                      </Box>
                    </Stack>
                  </td>
                  <td><Box component="span" sx={{ px: 1.1, py: 0.4, borderRadius: '9px', fontSize: 12.5, fontWeight: 800, whiteSpace: 'nowrap', color: tone, bgcolor: alpha(tone, 0.1) }}>{label}</Box></td>
                  <td><Typography sx={{ fontSize: 13, fontWeight: 650, whiteSpace: 'nowrap', color: r.lastPatrolAt ? 'text.primary' : 'text.secondary' }}>{whenText(r.lastPatrolAt)}</Typography></td>
                  <td style={{ textAlign: 'center' }}>
                    <Box component="span" sx={{ display: 'inline-grid', placeItems: 'center', minWidth: 28, height: 24, px: 0.75, borderRadius: '8px', fontSize: 12.5, fontWeight: 900, color: r.findings ? RED : 'text.secondary', bgcolor: r.findings ? alpha(RED, 0.1) : 'transparent' }}>{r.findings || 0}</Box>
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <Stack direction="row" spacing={0.6} justifyContent="flex-end">
                      <Tooltip title="Details"><IconButton size="small" aria-label={`Details for ${r.registrationNumber}`} onClick={() => onOpen(r.id)} sx={{ border: '1px solid', borderColor: 'divider', color: B.main }}><VisibilityOutlinedIcon fontSize="small" /></IconButton></Tooltip>
                      <Tooltip title="Inspect"><IconButton size="small" aria-label={`Inspect ${r.registrationNumber}`} onClick={() => onInspect(r)} sx={{ border: '1px solid', borderColor: 'divider', color: B.main }}><AssignmentOutlinedIcon fontSize="small" /></IconButton></Tooltip>
                      {r.driver?.phone && <Tooltip title={`Call ${r.driver.name || 'driver'}`}><IconButton size="small" component="a" href={tel(r.driver.phone)} aria-label={`Call the driver of ${r.registrationNumber}`} sx={{ border: '1px solid', borderColor: 'divider', color: B.main }}><PhoneOutlinedIcon fontSize="small" /></IconButton></Tooltip>}
                      <IconButton size="small" aria-label={`More for ${r.registrationNumber}`} onClick={(e) => setMenu({ anchor: e.currentTarget, row: r })} sx={{ border: '1px solid', borderColor: 'divider' }}><MoreVertRoundedIcon fontSize="small" /></IconButton>
                    </Stack>
                  </td>
                </tr>
              );
            })}
            {!shown.length && <tr><td colSpan={7}><Empty text={rows.length ? 'No truck matches that search.' : 'No active trucks in your patrol coverage.'} /></td></tr>}
          </tbody>
        </Box>
      </Box>
      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={() => setMenu(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        <MenuItem onClick={() => { const r = menu.row; setMenu(null); onAssist(r); }}>Open roadside assistance</MenuItem>
        {menu?.row?.lastLocation && <MenuItem component="a" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${menu.row.lastLocation.lat},${menu.row.lastLocation.lng}`} onClick={() => setMenu(null)}>Show on Google Maps</MenuItem>}
      </Menu>
    </Box>
  );
}

