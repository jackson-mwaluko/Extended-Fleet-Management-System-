/*
 * The Group CEO's home: the group's fleet, trips, money and safety for a chosen
 * period, each figure set beside the same-length period just before it.
 *
 * Live figures (fleet now, readiness, holds) come from /dashboard/executive;
 * period figures (trips completed, on time, cost, fuel, turnaround, safety)
 * from /dashboard/executive/period. Brand colours come from Settings.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Box, ButtonBase, IconButton, Skeleton, Stack, Tooltip, Typography, alpha } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import InsightsRoundedIcon from '@mui/icons-material/InsightsRounded';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import PlayArrowOutlinedIcon from '@mui/icons-material/PlayArrowOutlined';
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded';
import ShieldOutlinedIcon from '@mui/icons-material/ShieldOutlined';
import ReportProblemOutlinedIcon from '@mui/icons-material/ReportProblemOutlined';
import PaymentsOutlinedIcon from '@mui/icons-material/PaymentsOutlined';
import TimerOutlinedIcon from '@mui/icons-material/TimerOutlined';
import PlaceRoundedIcon from '@mui/icons-material/PlaceRounded';
import LightbulbOutlinedIcon from '@mui/icons-material/LightbulbOutlined';
import TrendingUpRoundedIcon from '@mui/icons-material/TrendingUpRounded';
import TrendingDownRoundedIcon from '@mui/icons-material/TrendingDownRounded';
import BuildOutlinedIcon from '@mui/icons-material/BuildOutlined';
import LocalGasStationOutlinedIcon from '@mui/icons-material/LocalGasStationOutlined';
import VerifiedUserOutlinedIcon from '@mui/icons-material/VerifiedUserOutlined';
import NotificationsNoneRoundedIcon from '@mui/icons-material/NotificationsNoneRounded';
import SpeedRoundedIcon from '@mui/icons-material/SpeedRounded';
import BoltRoundedIcon from '@mui/icons-material/BoltRounded';
import BarChartRoundedIcon from '@mui/icons-material/BarChartRounded';
import GroupsOutlinedIcon from '@mui/icons-material/GroupsOutlined';
import HealthAndSafetyOutlinedIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import ArrowForwardRoundedIcon from '@mui/icons-material/ArrowForwardRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import { api, setActingCompany } from '../api/client.js';
import { useApiData } from '../api/useApiData.js';
import { useNavigationExperience } from '../utils/navigationExperience.js';
import { useBrand } from '../theme/brand.js';
import { useElementWidth } from '../utils/useElementWidth.js';
import { HOWO_PICTURE } from '../components/dashboard/TruckPicture.jsx';
import { useFleetStatus } from '../components/dashboard/FleetStatusBoard.jsx';
import { DateRange } from './workshop/WorkshopDashboard.jsx';

const GREEN = '#16a34a';
const AMBER = '#d97706';
const RED = '#dc2626';
const BLUE = '#2563eb';
const TEAL = '#0891b2';
const VIOLET = '#7c3aed';
export const card = { borderRadius: '22px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)', minWidth: 0 };

const iso = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const fmt = (n) => (n == null ? '—' : Number(n).toLocaleString());
/** Money in short form: TZS 8.64B. */
export function money(n, currency = 'TZS') {
  if (n == null) return '—';
  const a = Math.abs(n);
  const [v, s] = a >= 1e9 ? [n / 1e9, 'B'] : a >= 1e6 ? [n / 1e6, 'M'] : a >= 1e3 ? [n / 1e3, 'K'] : [n, ''];
  return `${currency} ${Number(v.toFixed(a >= 1e3 ? 2 : 0)).toLocaleString()}${s}`;
}
const pctChange = (now, before) => (now == null || before == null || !before ? null : Math.round(((now - before) / Math.abs(before)) * 1000) / 10);
const ppChange = (now, before) => (now == null || before == null ? null : Math.round((now - before) * 10) / 10);

/**
 * The plain-language lines in Key insights, from the period figures. Only what
 * can be compared is said; nothing is said about a figure with no history.
 * Exported for the tests.
 */
export function insightsFrom(p) {
  if (!p) return [];
  const out = [];
  const moved = (v) => (v > 0 ? 'rose' : 'fell');
  if (p.utilisation?.percent != null && p.utilisation?.previous != null && p.utilisation.percent !== p.utilisation.previous) {
    const d = ppChange(p.utilisation.percent, p.utilisation.previous);
    out.push({ key: 'use', icon: TrendingUpRoundedIcon, good: d > 0, text: `Fleet utilisation ${moved(d)} by ${Math.abs(d)} pp to `, strong: `${p.utilisation.percent}%` });
  }
  if (p.safety?.score != null && p.safety?.previous != null && p.safety.score !== p.safety.previous) {
    const d = ppChange(p.safety.score, p.safety.previous);
    out.push({ key: 'safety', icon: ShieldOutlinedIcon, good: d > 0, text: `Safety score ${d > 0 ? 'improved' : 'dropped'} by ${Math.abs(d)} pp to `, strong: `${p.safety.score}%` });
  }
  if (p.workshop?.turnaroundDays != null && p.workshop?.previous) {
    const d = pctChange(p.workshop.turnaroundDays, p.workshop.previous);
    if (d) out.push({ key: 'tat', icon: BuildOutlinedIcon, good: d < 0, text: `Workshop turnaround ${d < 0 ? 'down' : 'up'} by `, strong: `${Math.abs(d)}%`, after: ` (${p.workshop.turnaroundDays} days)` });
  }
  if (p.cost?.perTrip != null && p.cost?.previousPerTrip) {
    const d = pctChange(p.cost.perTrip, p.cost.previousPerTrip);
    if (d) out.push({ key: 'cpt', icon: PaymentsOutlinedIcon, good: d < 0, text: `Transport cost per trip ${d < 0 ? 'reduced' : 'increased'} by `, strong: `${Math.abs(d)}%` });
  }
  if (p.trips?.onTimeChange) {
    const d = p.trips.onTimeChange;
    out.push({ key: 'ontime', icon: TimerOutlinedIcon, good: d > 0, text: `On-time arrival ${moved(d)} by ${Math.abs(d)} pp to `, strong: `${p.trips.onTimePercent}%` });
  }
  if (p.trips?.change) {
    const d = p.trips.change;
    out.push({ key: 'trips', icon: TaskAltRoundedIcon, good: d > 0, text: `Completed trips ${moved(d)} by `, strong: `${Math.abs(d)}%`, after: ` to ${fmt(p.trips.completed)}` });
  }
  return out.slice(0, 4);
}

/** A rise or fall beside a figure: green when it went the right way. */
export function Delta({ value, unit = '%', goodWhenUp = true }) {
  if (value == null || value === 0 || Number.isNaN(value)) return null;
  const up = value > 0;
  const c = up === goodWhenUp ? GREEN : RED;
  const Icon = up ? TrendingUpRoundedIcon : TrendingDownRoundedIcon;
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.3, px: 0.75, py: 0.2, borderRadius: '8px', fontSize: 12, fontWeight: 850, whiteSpace: 'nowrap', color: c, bgcolor: alpha(c, 0.1) }}>
      <Icon sx={{ fontSize: 14 }} />{up ? '+' : '−'}{Math.abs(value)}{unit === 'pp' ? ' pp' : unit}
    </Box>
  );
}

export function IconTile({ icon: Icon, color, size = 46, round = '14px' }) {
  return (
    <Box sx={{ width: size, height: size, borderRadius: round, display: 'grid', placeItems: 'center', flexShrink: 0, color, bgcolor: (t) => alpha(color, t.palette.mode === 'dark' ? 0.2 : 0.1) }}>
      <Icon sx={{ fontSize: size * 0.5 }} />
    </Box>
  );
}

export function CardTitle({ icon: Icon, title, action, color }) {
  return (
    <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
      {Icon && <Icon sx={{ fontSize: 20, color: color || 'text.secondary' }} />}
      <Typography sx={{ flex: 1, fontSize: 16, fontWeight: 900, letterSpacing: '-0.01em' }} noWrap>{title}</Typography>
      {action}
    </Stack>
  );
}

export default function GceoDashboard() {
  const B = useBrand();
  const navigate = useNavigate();
  const { filteredNav } = useNavigationExperience();
  const paths = useMemo(() => new Set(filteredNav.flatMap((entry) => {
    const items = entry.group ? entry.children.flatMap((section) => section.items) : entry.items;
    return items.flatMap((item) => [item, ...(item.inside || [])]).map((item) => item.path.split('?')[0]);
  })), [filteredNav]);
  const canOpen = (path) => paths.has(String(path || '').split('?')[0]);
  const go = (path) => { if (canOpen(path)) navigate(path); };

  const [range, setRange] = useState(() => { const to = new Date(); return { from: new Date(to.getFullYear(), to.getMonth(), to.getDate() - 29), to }; });
  const live = useApiData('/dashboard/executive');
  const fleetStatus = useFleetStatus();
  const [period, setPeriod] = useState(null);
  const [periodLoading, setPeriodLoading] = useState(true);
  const [periodError, setPeriodError] = useState('');

  const loadPeriod = (fresh = false) => {
    setPeriodLoading(true);
    setPeriodError('');
    return api.get('/dashboard/executive/period', { params: { from: iso(range.from), to: iso(range.to), ...(fresh ? { fresh: 1 } : {}) }, _silent: true })
      .then((r) => setPeriod(r.data?.data || null))
      .catch((e) => setPeriodError(e.response?.data?.message || 'Could not load the period figures'))
      .finally(() => setPeriodLoading(false));
  };
  useEffect(() => { loadPeriod(); }, [range.from.getTime(), range.to.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps

  // Readiness and the company comparison arrive in a second, slower pass.
  const data = live.data;
  const wants = data && (data.readinessPending || (data.roleView === 'GROUP_EXECUTIVE' && !data.companyComparison?.length));
  const asked = useRef('');
  useEffect(() => {
    if (!wants) return undefined;
    const key = `${data.roleView}|${data.readinessPending}`;
    if (asked.current === key) return undefined;
    asked.current = key;
    const controller = new AbortController();
    api.get('/dashboard/executive', { params: { includeReadiness: 'true', includeCompanyComparison: 'true' }, signal: controller.signal, _silent: true })
      .then((r) => { if (r.data?.data) live.merge(r.data.data); })
      .catch(() => {});
    return () => controller.abort();
  }, [wants]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => {
    fleetStatus.refresh({ fresh: 1 });
    live.refresh({ fresh: 1, includeReadiness: 'true', includeCompanyComparison: 'true' });
    loadPeriod(true);
  };

  const ft = fleetStatus.data?.totals;
  const h = data?.headline || {};
  const m = data?.modules || {};
  const p = period;
  const currency = p?.currency || 'TZS';
  const fleetTotal = ft?.total ?? p?.fleet?.total ?? h.fleet;
  const readyPct = Number.isFinite(ft?.readyPercent) ? ft.readyPercent : m.fleet?.readinessPercent;
  const insights = insightsFrom(p);
  const days = Math.round((new Date(iso(range.to)) - new Date(iso(range.from))) / 864e5) + 1;
  const refreshing = live.refreshing || periodLoading;

  const kpis = [
    { key: 'fleet', icon: LocalShippingOutlinedIcon, color: B.main, label: 'Total Fleet', value: fmt(fleetTotal), delta: p?.fleet?.addedInPeriod && p.fleet.addedInPeriod < p.fleet.total ? <Box component="span" sx={{ fontSize: 12, fontWeight: 850, color: GREEN, bgcolor: alpha(GREEN, 0.1), px: 0.75, py: 0.2, borderRadius: '8px' }}>+{p.fleet.addedInPeriod} new</Box> : null, to: '/fleet/vehicles' },
    { key: 'active', icon: PlayArrowOutlinedIcon, color: GREEN, label: 'Active Trips', value: fmt(p?.fleet?.activeTrips ?? h.onTrip), hint: p?.fleet?.delayedTrips ? `${p.fleet.delayedTrips} delayed` : null, to: '/fleet/trips' },
    { key: 'done', icon: TaskAltRoundedIcon, color: GREEN, label: 'Completed Trips', value: fmt(p?.trips?.completed), delta: <Delta value={p?.trips?.change} />, to: '/fleet/trips' },
    { key: 'avail', icon: ShieldOutlinedIcon, color: BLUE, label: 'Fleet Availability', value: readyPct == null ? '…' : `${readyPct}%`, hint: 'ready right now', to: '/fleet/operations-control-tower' },
    { key: 'safety', icon: ReportProblemOutlinedIcon, color: RED, label: 'Safety Score', value: p?.safety?.score == null ? '—' : `${p.safety.score}%`, delta: <Delta value={ppChange(p?.safety?.score, p?.safety?.previous)} unit="pp" />, to: '/sheq', hidden: p && !p.safety },
    { key: 'cost', icon: PaymentsOutlinedIcon, color: VIOLET, label: 'Total Transport Cost', value: money(p?.cost?.total, currency), delta: <Delta value={p?.cost?.change} goodWhenUp={false} />, to: '/fleet/finance', hidden: p && !p.cost },
  ].filter((k) => !k.hidden);

  return (
    <Box sx={{ '@keyframes gceoFade': { from: { opacity: 0, transform: 'translateY(8px)' }, to: { opacity: 1, transform: 'none' } }, '@keyframes gceoSpin': { to: { transform: 'rotate(360deg)' } }, animation: 'gceoFade .4s ease both' }}>
      {/* Banner */}
      <Box sx={{ position: 'relative', overflow: 'hidden', mb: 2, borderRadius: '26px', color: '#fff', background: B.banner, boxShadow: `0 24px 48px -32px ${B.deep}` }}>
        <Box aria-hidden sx={{ position: 'absolute', top: -100, right: '18%', width: 320, height: 320, borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,214,170,.35), transparent 62%)' }} />
        <Box aria-hidden sx={{ position: 'absolute', bottom: -120, left: '28%', width: 300, height: 300, borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,255,255,.12), transparent 65%)' }} />
        <Box sx={{ position: 'relative', display: 'grid', alignItems: 'center', gap: 2, p: { xs: 2.25, md: 2.75 }, gridTemplateColumns: { xs: '1fr', md: 'minmax(0,1fr) auto', lg: 'minmax(0,1fr) 300px auto' } }}>
          <Stack direction="row" spacing={2} alignItems="center" sx={{ minWidth: 0 }}>
            <Box sx={{ width: { xs: 54, md: 66 }, height: { xs: 54, md: 66 }, borderRadius: '18px', display: 'grid', placeItems: 'center', flexShrink: 0, bgcolor: 'rgba(255,255,255,.18)', border: '1px solid rgba(255,255,255,.28)' }}>
              <BarChartRoundedIcon sx={{ fontSize: { xs: 30, md: 38 } }} />
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography component="h1" sx={{ fontSize: { xs: 24, md: 32 }, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.1 }}>GCEO Dashboard</Typography>
              <Typography sx={{ fontSize: { xs: 13, md: 15 }, opacity: 0.9, mt: 0.4 }}>Group fleet performance, operations, safety, costs and business insights.</Typography>
              {data?.scope?.label && <Typography sx={{ fontSize: 12.5, opacity: 0.8, mt: 0.4 }}>{data.scope.label}</Typography>}
            </Box>
          </Stack>
          <Box component="img" src={HOWO_PICTURE} alt="" aria-hidden sx={{ display: { xs: 'none', lg: 'block' }, height: 118, maxWidth: '100%', objectFit: 'contain', justifySelf: 'center', my: -1.5, filter: 'drop-shadow(0 16px 16px rgba(20,16,60,.5))' }} />
          <Stack direction="row" spacing={1} alignItems="center" sx={{ justifySelf: { md: 'end' }, '& [aria-label="Date range"]': { color: 'text.primary' } }}>
            <DateRange value={range} onChange={setRange} />
            <Tooltip title="Refresh">
              <IconButton onClick={refresh} disabled={refreshing} aria-label="Refresh dashboard"
                sx={{ width: 46, height: 46, borderRadius: '14px', color: '#fff', bgcolor: 'rgba(255,255,255,.16)', '&:hover': { bgcolor: 'rgba(255,255,255,.28)' }, '& svg': refreshing ? { animation: 'gceoSpin 1s linear infinite' } : {} }}>
                <RefreshRoundedIcon />
              </IconButton>
            </Tooltip>
          </Stack>
        </Box>
      </Box>

      {periodError && (
        <Box sx={{ ...card, p: 1.5, mb: 2, display: 'flex', alignItems: 'center', gap: 1, borderColor: alpha(RED, 0.4) }}>
          <WarningAmberRoundedIcon sx={{ color: RED }} />
          <Typography sx={{ flex: 1, fontSize: 13.5, fontWeight: 700 }}>{periodError}</Typography>
          <ButtonBase onClick={() => loadPeriod(true)} sx={{ px: 1.5, py: 0.75, borderRadius: '10px', fontWeight: 800, color: B.main }}>Retry</ButtonBase>
        </Box>
      )}

      {/* KPI row */}
      <Box sx={{ display: 'grid', gap: 1.25, mb: 2, gridTemplateColumns: { xs: 'repeat(2, minmax(0,1fr))', sm: 'repeat(3, minmax(0,1fr))', md: `repeat(${kpis.length}, minmax(0,1fr))` } }}>
        {kpis.map((k) => (
          <ButtonBase key={k.key} onClick={canOpen(k.to) ? () => go(k.to) : undefined} disabled={!canOpen(k.to)} aria-label={`${k.label} ${k.value}`}
            sx={{ ...card, p: { xs: 1.4, md: 1.25, xl: 1.6 }, display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: { xs: 1.2, md: 1, xl: 1.4 }, textAlign: 'left', transition: 'transform .15s ease, border-color .15s ease, box-shadow .15s ease', '&:hover': { transform: 'translateY(-2px)', borderColor: alpha(k.color, 0.45), boxShadow: `0 18px 30px -24px ${k.color}` }, '&.Mui-disabled': { opacity: 1 } }}>
            <Box sx={{ display: { xs: 'block', md: 'none', xl: 'block' } }}><IconTile icon={k.icon} color={k.color} size={46} /></Box>
            <Box sx={{ display: { xs: 'none', md: 'block', xl: 'none' } }}><IconTile icon={k.icon} color={k.color} size={38} round="12px" /></Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 12.5, fontWeight: 700, color: 'text.secondary' }} noWrap>{k.label}</Typography>
              <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                {periodLoading && !p && ['done', 'safety', 'cost'].includes(k.key)
                  ? <Skeleton width={70} height={34} />
                  : <Typography sx={{ fontSize: { xs: 22, md: 21, xl: 25 }, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.15, fontVariantNumeric: 'tabular-nums' }} noWrap>{k.value}</Typography>}
                {k.delta}
              </Stack>
              {k.hint && <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{k.hint}</Typography>}
            </Box>
          </ButtonBase>
        ))}
      </Box>

      {/* Row 2: fleet status, trips, where the trucks are */}
      <Box sx={{ display: 'grid', gap: 1.75, mb: 1.75, gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0,1fr))', lg: 'minmax(0,1fr) minmax(0,1.5fr) minmax(0,1fr)' } }}>
        <FleetStatusCard ft={ft} h={h} loading={fleetStatus.loading && !ft} onOpen={() => go('/fleet/operations-control-tower')} />
        <TripPerformance p={p} days={days} loading={periodLoading && !p} />
        <WhereTrucksAre regions={p?.regions || []} onTrip={ft?.onTrip ?? p?.fleet?.activeTrips} loading={periodLoading && !p} onOpen={canOpen('/fleet/operations-control-tower') ? () => go('/fleet/operations-control-tower') : null} />
      </Box>

      {/* Row 3: insights, cost trend, safety & compliance */}
      <Box sx={{ display: 'grid', gap: 1.75, mb: 1.75, gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0,1fr))', lg: 'minmax(0,1.15fr) minmax(0,1fr) minmax(0,1.1fr)' } }}>
        <Box sx={{ ...card, p: 2 }}>
          <CardTitle icon={LightbulbOutlinedIcon} title="Key Insights" color={B.main} />
          {periodLoading && !p ? <Skeleton variant="rounded" height={140} sx={{ borderRadius: '14px' }} /> : insights.length ? (
            <Stack divider={<Box sx={{ borderTop: '1px solid', borderColor: 'divider' }} />}>
              {insights.map((i) => (
                <Stack key={i.key} direction="row" spacing={1.25} alignItems="center" sx={{ py: 1 }}>
                  <i.icon sx={{ fontSize: 20, color: i.good ? GREEN : RED, flexShrink: 0 }} />
                  <Typography sx={{ fontSize: 13.5 }}>{i.text}<Box component="b" sx={{ color: B.main, fontWeight: 900 }}>{i.strong}</Box>{i.after || ''}.</Typography>
                </Stack>
              ))}
            </Stack>
          ) : <Empty text="Not enough history yet to compare with the period before." />}
        </Box>
        {p?.cost !== null && <CostTrend cost={p?.cost} currency={currency} loading={periodLoading && !p} />}
        <SafetyCompliance p={p} m={m} loading={periodLoading && !p} go={go} canOpen={canOpen} />
      </Box>

      {/* Row 4: alerts, operational performance, quick actions */}
      <Box sx={{ display: 'grid', gap: 1.75, mb: 2, gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0,1fr))', lg: 'minmax(0,1.1fr) minmax(0,1.35fr) minmax(0,1fr)' } }}>
        <Alerts p={p} attention={data?.attention || []} loading={periodLoading && !p} go={go} canOpen={canOpen} />
        <OperationalPerformance p={p} days={days} loading={periodLoading && !p} />
        <QuickActions go={go} canOpen={canOpen} />
      </Box>

      {data?.roleView === 'GROUP_EXECUTIVE' && (data.companyComparison || []).length > 0 && (
        <Companies rows={data.companyComparison} />
      )}

      <Typography sx={{ fontSize: 11.5, color: 'text.secondary', textAlign: 'center', mt: 0.5 }}>
        {p ? `Compared with ${new Date(p.previous.from).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} – ${new Date(new Date(p.previous.to).getTime() - 1).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}. ` : ''}
        Company-scoped visibility. Viewing a record does not grant approval or payment authority.
      </Typography>
    </Box>
  );
}

export function Empty({ text }) {
  return <Typography sx={{ py: 3, textAlign: 'center', fontSize: 13, fontWeight: 600, color: 'text.secondary' }}>{text}</Typography>;
}

/** The fleet right now, as a ring: ready, on trip, in the workshop, held for something else. */
function FleetStatusCard({ ft, h, loading, onOpen }) {
  const workshop = Math.min(Number(h.workshopHold || 0), Number(ft?.notReady || 0));
  const parts = [
    { key: 'ready', label: 'Available / Ready', value: Number(ft?.ready || 0), color: GREEN },
    { key: 'trip', label: 'On Safari', value: Number(ft?.onTrip || 0), color: BLUE },
    { key: 'workshop', label: 'In Workshop', value: workshop, color: '#f59e0b' },
    { key: 'off', label: 'Off the Road', value: Math.max(0, Number(ft?.notReady || 0) - workshop), color: RED },
  ];
  const total = parts.reduce((s, x) => s + x.value, 0);
  const sum = total || 1;
  const size = 150;
  const stroke = 22;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <ButtonBase onClick={onOpen} sx={{ ...card, p: 2, display: 'block', textAlign: 'left', '&:hover': { borderColor: 'primary.light' } }}>
      <CardTitle title="Fleet Status" />
      {loading ? <Skeleton variant="rounded" height={160} sx={{ borderRadius: '14px' }} /> : (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center">
          <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
            <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }} aria-hidden>
              <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(148,163,184,.18)" strokeWidth={stroke} />
              {parts.filter((x) => x.value > 0).map((x) => {
                const len = (x.value / sum) * c;
                const el = <circle key={x.key} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={x.color} strokeWidth={stroke} strokeDasharray={`${Math.max(0, len - 2)} ${c}`} strokeDashoffset={-offset} />;
                offset += len;
                return el;
              })}
            </svg>
            <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>
              <Box>
                <Typography sx={{ fontSize: 30, fontWeight: 900, letterSpacing: '-0.04em', lineHeight: 1 }}>{fmt(total)}</Typography>
                <Typography sx={{ fontSize: 13, fontWeight: 700, color: 'text.secondary' }}>Trucks</Typography>
              </Box>
            </Box>
          </Box>
          <Stack spacing={1.1} sx={{ flex: 1, width: '100%', minWidth: 0 }}>
            {parts.map((x) => (
              <Stack key={x.key} direction="row" spacing={1} alignItems="center">
                <Box sx={{ width: 11, height: 11, borderRadius: '50%', bgcolor: x.color, flexShrink: 0 }} />
                <Typography sx={{ flex: 1, fontSize: 13.5, fontWeight: 650 }} noWrap>{x.label}</Typography>
                <Typography sx={{ fontSize: 13.5, fontWeight: 850, fontVariantNumeric: 'tabular-nums' }}>{x.value}</Typography>
                <Typography sx={{ fontSize: 12, color: 'text.secondary', width: 48, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>({total ? ((x.value / total) * 100).toFixed(1) : 0}%)</Typography>
              </Stack>
            ))}
          </Stack>
        </Stack>
      )}
    </ButtonBase>
  );
}

/** Completed trips over the period, running total, with the on-time share beside it. */
function TripPerformance({ p, days, loading }) {
  const B = useBrand();
  const [box, W] = useElementWidth(420);
  const [hover, setHover] = useState(null);
  const series = p?.trips?.series || [];
  const H = 170;
  const PL = 38;
  const PR = 8;
  const PT = 10;
  const PB = 24;
  const max = Math.max(1, ...series.map((s) => s.completed));
  const step = Math.pow(10, Math.floor(Math.log10(max)));
  const top = Math.ceil(max / step) * step || 1;
  const x = (i) => PL + (series.length > 1 ? (i / (series.length - 1)) * (W - PL - PR) : (W - PL - PR) / 2);
  const y = (v) => PT + (1 - v / top) * (H - PT - PB);
  const line = series.map((s, i) => `${i ? 'L' : 'M'}${x(i)},${y(s.completed)}`).join(' ');
  const area = series.length ? `${line} L${x(series.length - 1)},${y(0)} L${x(0)},${y(0)} Z` : '';
  const ticks = [...new Set([0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(top * f)))];
  const label = (d) => new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
  return (
    <Box sx={{ ...card, p: 2 }}>
      <CardTitle title={`Trip Performance (Last ${days} Days)`} />
      {loading ? <Skeleton variant="rounded" height={180} sx={{ borderRadius: '14px' }} /> : !p?.trips ? <Empty text="Trip figures are not shared with you." /> : (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
          <Box ref={box} sx={{ position: 'relative', flex: 1, minWidth: 0, width: '100%', overflow: 'hidden' }} onMouseLeave={() => setHover(null)}>
            <svg width={W} height={H} role="img" aria-label="Completed trips over the period">
              <defs>
                <linearGradient id="gceoTrips" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={B.main} stopOpacity="0.32" />
                  <stop offset="100%" stopColor={B.main} stopOpacity="0.02" />
                </linearGradient>
              </defs>
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={PL} x2={W - PR} y1={y(t)} y2={y(t)} stroke="rgba(148,163,184,.25)" strokeDasharray="3 4" />
                  <text x={PL - 6} y={y(t) + 4} fontSize="11" textAnchor="end" fill="currentColor" opacity="0.6">{t.toLocaleString()}</text>
                </g>
              ))}
              {area && <path d={area} fill="url(#gceoTrips)" />}
              {line && <path d={line} fill="none" stroke={B.main} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />}
              {series.map((s, i) => (
                <g key={s.date} onMouseEnter={() => setHover(i)}>
                  <rect x={x(i) - 12} y={PT} width={24} height={H - PT - PB} fill="transparent" />
                  <circle cx={x(i)} cy={y(s.completed)} r={hover === i ? 5.5 : 4} fill="#fff" stroke={B.main} strokeWidth="2.5" />
                  {(series.length <= 8 || i % 2 === 0 || i === series.length - 1) && (
                    <text x={x(i)} y={H - 6} fontSize="10.5" textAnchor="middle" fill="currentColor" opacity="0.65">{label(s.date)}</text>
                  )}
                </g>
              ))}
            </svg>
            {hover != null && series[hover] && (
              <Box sx={{ position: 'absolute', left: Math.min(Math.max(0, x(hover) - 60), W - 120), top: Math.max(0, y(series[hover].completed) - 52), width: 120, px: 1, py: 0.6, borderRadius: '10px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', boxShadow: '0 10px 24px -14px rgba(15,23,42,.5)', pointerEvents: 'none' }}>
                <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>By {label(series[hover].date)}</Typography>
                <Typography sx={{ fontSize: 13.5, fontWeight: 900 }}>{fmt(series[hover].completed)} trips</Typography>
              </Box>
            )}
          </Box>
          <Stack spacing={1.25} sx={{ width: { sm: 180 }, flexShrink: 0 }}>
            {[
              [LocalShippingOutlinedIcon, fmt(p.trips.completed), 'Completed Trips', <Delta key="d" value={p.trips.change} />],
              [TimerOutlinedIcon, p.trips.onTimePercent == null ? '—' : `${p.trips.onTimePercent}%`, 'On-time Completion', <Delta key="d" value={p.trips.onTimeChange} unit="pp" />],
            ].map(([Icon, v, l, delta]) => (
              <Stack key={l} direction="row" spacing={1.1} alignItems="center" sx={{ p: 1.1, borderRadius: '14px', bgcolor: alpha(B.main, 0.05) }}>
                <IconTile icon={Icon} color={B.main} size={38} round="11px" />
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontSize: 19, fontWeight: 900, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>{v}</Typography>
                  <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{l}</Typography>
                  {delta}
                </Box>
              </Stack>
            ))}
          </Stack>
        </Stack>
      )}
    </Box>
  );
}

/** Trucks on the road by region, from each trip's latest daily update. */
function WhereTrucksAre({ regions, onTrip, loading, onOpen }) {
  const B = useBrand();
  const max = Math.max(1, ...regions.map((r) => r.trucks));
  const placed = regions.reduce((s, r) => s + r.trucks, 0);
  return (
    <Box sx={{ ...card, p: 2, position: 'relative', overflow: 'hidden' }}>
      <Box aria-hidden sx={{ position: 'absolute', inset: 0, opacity: 0.5, pointerEvents: 'none', backgroundImage: `radial-gradient(${alpha(B.main, 0.12)} 1px, transparent 1px)`, backgroundSize: '14px 14px' }} />
      <Box sx={{ position: 'relative' }}>
        <CardTitle title="Where the Trucks Are" action={onOpen && (
          <Tooltip title="Open the control tower"><IconButton size="small" onClick={onOpen} aria-label="Open the control tower" sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '10px' }}><ArrowForwardRoundedIcon fontSize="small" /></IconButton></Tooltip>
        )} />
        {loading ? <Skeleton variant="rounded" height={160} sx={{ borderRadius: '14px' }} /> : regions.length ? (
          <Stack spacing={1}>
            {regions.slice(0, 6).map((r) => (
              <Stack key={r.name} direction="row" spacing={1} alignItems="center">
                <PlaceRoundedIcon sx={{ fontSize: 20, color: B.main }} />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" justifyContent="space-between">
                    <Typography sx={{ fontSize: 13, fontWeight: 750 }} noWrap>{r.name}</Typography>
                    <Typography sx={{ fontSize: 13, fontWeight: 900, fontVariantNumeric: 'tabular-nums' }}>{r.trucks}</Typography>
                  </Stack>
                  <Box sx={{ mt: 0.4, height: 6, borderRadius: 99, bgcolor: alpha(B.main, 0.1), overflow: 'hidden' }}>
                    <Box sx={{ width: `${(r.trucks / max) * 100}%`, height: '100%', borderRadius: 99, bgcolor: B.main }} />
                  </Box>
                </Box>
              </Stack>
            ))}
            <Typography sx={{ fontSize: 11.5, color: 'text.secondary', pt: 0.5 }}>
              From drivers' daily updates · {placed} of {onTrip ?? placed} trucks on trip placed
            </Typography>
          </Stack>
        ) : <Empty text="No daily updates with a location in the last 14 days." />}
      </Box>
    </Box>
  );
}

/** Direct operating cost by month, the latest month in full colour. */
function CostTrend({ cost, currency, loading }) {
  const B = useBrand();
  const [box, W] = useElementWidth(360);
  const rows = cost?.trend || [];
  const H = 170;
  const PL = 50;
  const PB = 24;
  const PT = 8;
  const max = Math.max(1, ...rows.map((r) => r.cost));
  const bw = Math.min(42, ((W - PL) / Math.max(1, rows.length)) * 0.55);
  const slot = (W - PL) / Math.max(1, rows.length);
  const y = (v) => PT + (1 - v / max) * (H - PT - PB);
  return (
    <Box sx={{ ...card, p: 2 }}>
      <CardTitle title="Transport Cost Trend" action={cost && (
        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ px: 1, py: 0.4, borderRadius: '10px', border: '1px solid', borderColor: 'divider' }}>
          <Typography sx={{ fontSize: 12.5, fontWeight: 900, color: B.main }}>{money(cost.total, currency)}</Typography>
          <Delta value={cost.change} goodWhenUp={false} />
        </Stack>
      )} />
      {loading ? <Skeleton variant="rounded" height={170} sx={{ borderRadius: '14px' }} /> : !rows.length ? <Empty text="No cost recorded yet." /> : (
        <Box ref={box}>
          <svg width={W} height={H} role="img" aria-label="Transport cost by month">
            {[0, 0.5, 1].map((f) => (
              <g key={f}>
                <line x1={PL} x2={W} y1={y(max * f)} y2={y(max * f)} stroke="rgba(148,163,184,.25)" strokeDasharray="3 4" />
                <text x={PL - 6} y={y(max * f) + 4} fontSize="10.5" textAnchor="end" fill="currentColor" opacity="0.6">{money(max * f, '').trim()}</text>
              </g>
            ))}
            {rows.map((r, i) => {
              const last = i === rows.length - 1;
              const cx = PL + slot * i + slot / 2;
              return (
                <g key={r.key}>
                  <title>{`${r.month}: ${money(r.cost, currency)}`}</title>
                  <rect x={cx - bw / 2} y={y(r.cost)} width={bw} height={Math.max(2, y(0) - y(r.cost))} rx="6" fill={last ? B.main : alpha(B.main, 0.38)} />
                  <text x={cx} y={H - 6} fontSize="11" textAnchor="middle" fill="currentColor" opacity={last ? 0.95 : 0.65} fontWeight={last ? 800 : 500}>{r.month}</text>
                </g>
              );
            })}
          </svg>
          {cost.perTrip != null && (
            <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.5 }}>
              {money(cost.perTrip, currency)} per completed trip in the period
            </Typography>
          )}
        </Box>
      )}
    </Box>
  );
}

function SafetyCompliance({ p, m, loading, go, canOpen }) {
  const B = useBrand();
  const c = m.compliance;
  const breaches = c ? Number(c.expired || 0) + Number(c.missing || 0) + Number(c.rejected || 0) : null;
  const rows = [
    c && { key: 'breach', ok: !breaches, text: breaches ? `${breaches} critical compliance breach${breaches === 1 ? '' : 'es'} (expired or missing documents).` : 'No critical compliance breaches.', to: '/compliance' },
    p?.safety && { key: 'fines', ok: !p.safety.fines, warn: true, text: p.safety.fines ? `${p.safety.fines} driver violation${p.safety.fines === 1 ? '' : 's'} recorded in the period.` : 'No driver violations recorded in the period.', to: '/fleet/fines' },
    c && { key: 'docs', icon: DescriptionOutlinedIcon, text: <>Key documents valid (trucks &amp; trailers): <Box component="b" sx={{ color: B.main }}>{c.compliantPercent ?? 100}%</Box>.</>, to: '/compliance' },
    m.sheq && { key: 'sheq', icon: HealthAndSafetyOutlinedIcon, text: <>SHEQ cases open: <Box component="b" sx={{ color: B.main }}>{m.sheq.openCases || 0}</Box>{m.sheq.overdueCapa ? `, ${m.sheq.overdueCapa} corrective action${m.sheq.overdueCapa === 1 ? '' : 's'} overdue` : ''}.</>, to: '/sheq/desk' },
    p?.safety && { key: 'cases', icon: VerifiedUserOutlinedIcon, text: <>Safety cases on trips this period: <Box component="b" sx={{ color: B.main }}>{p.safety.cases}</Box>.</>, to: '/sheq/desk' },
  ].filter(Boolean);
  return (
    <Box sx={{ ...card, p: 2 }}>
      <CardTitle icon={VerifiedUserOutlinedIcon} title="Safety & Compliance" color={B.main} />
      {loading && !rows.length ? <Skeleton variant="rounded" height={140} sx={{ borderRadius: '14px' }} /> : rows.length ? (
        <Stack divider={<Box sx={{ borderTop: '1px solid', borderColor: 'divider' }} />}>
          {rows.map((r) => {
            const Icon = r.icon || (r.ok ? CheckCircleRoundedIcon : WarningAmberRoundedIcon);
            const color = r.icon ? B.main : r.ok ? GREEN : r.warn ? AMBER : RED;
            return (
              <ButtonBase key={r.key} onClick={canOpen(r.to) ? () => go(r.to) : undefined} disabled={!canOpen(r.to)}
                sx={{ py: 1, px: 0.5, gap: 1.25, justifyContent: 'flex-start', textAlign: 'left', borderRadius: '10px', '&:hover': { bgcolor: alpha(B.main, 0.04) }, '&.Mui-disabled': { opacity: 1 } }}>
                <Icon sx={{ fontSize: 20, color, flexShrink: 0 }} />
                <Typography sx={{ fontSize: 13.5 }}>{r.text}</Typography>
              </ButtonBase>
            );
          })}
        </Stack>
      ) : <Empty text="Safety and compliance figures are not shared with you." />}
    </Box>
  );
}

function Alerts({ p, attention, loading, go, canOpen }) {
  const B = useBrand();
  const rows = [
    ...(p?.alerts || []),
    ...attention.filter((a) => ['critical', 'warning'].includes(a.severity)).map((a) => ({ key: a.key, severity: a.severity, title: `${a.label} – ${a.value}`, to: a.to })),
  ].slice(0, 5);
  const look = { critical: [ReportProblemOutlinedIcon, RED], warning: [WarningAmberRoundedIcon, AMBER], info: [InfoOutlinedIcon, BLUE] };
  const when = (at) => {
    if (!at) return 'Now';
    const d = new Date(at);
    const today = new Date();
    const y = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    const hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === today.toDateString()) return `Today, ${hm}`;
    if (d.toDateString() === y.toDateString()) return `Yesterday, ${hm}`;
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
  };
  return (
    <Box sx={{ ...card, p: 2 }}>
      <CardTitle icon={NotificationsNoneRoundedIcon} title="Recent Alerts & Actions" action={canOpen('/fleet/operations-control-tower') && (
        <ButtonBase onClick={() => go('/fleet/operations-control-tower')} sx={{ fontSize: 13, fontWeight: 800, color: B.main, gap: 0.4, px: 0.75, py: 0.4, borderRadius: '8px' }}>View All <ArrowForwardRoundedIcon sx={{ fontSize: 16 }} /></ButtonBase>
      )} />
      {loading && !rows.length ? <Skeleton variant="rounded" height={140} sx={{ borderRadius: '14px' }} /> : rows.length ? (
        <Stack divider={<Box sx={{ borderTop: '1px solid', borderColor: 'divider' }} />}>
          {rows.map((r) => {
            const [Icon, color] = look[r.severity] || look.info;
            return (
              <ButtonBase key={r.key} onClick={canOpen(r.to) ? () => go(r.to) : undefined} disabled={!canOpen(r.to)}
                sx={{ py: 1, px: 0.5, gap: 1.25, justifyContent: 'flex-start', textAlign: 'left', borderRadius: '10px', '&:hover': { bgcolor: alpha(color, 0.05) }, '&.Mui-disabled': { opacity: 1 } }}>
                <Icon sx={{ fontSize: 20, color, flexShrink: 0 }} />
                <Typography sx={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 650 }} noWrap title={r.title}>{r.title}</Typography>
                <Typography sx={{ fontSize: 12, color: 'text.secondary', flexShrink: 0 }}>{when(r.at)}</Typography>
              </ButtonBase>
            );
          })}
        </Stack>
      ) : (
        <Stack alignItems="center" spacing={0.5} sx={{ py: 3 }}>
          <CheckCircleRoundedIcon sx={{ color: GREEN, fontSize: 32 }} />
          <Typography sx={{ fontSize: 13, fontWeight: 700, color: 'text.secondary' }}>Nothing needs you right now</Typography>
        </Stack>
      )}
    </Box>
  );
}

function OperationalPerformance({ p, days, loading }) {
  const B = useBrand();
  const tiles = [
    p?.utilisation && { key: 'use', icon: LocalShippingOutlinedIcon, value: p.utilisation.percent == null ? '—' : `${p.utilisation.percent}%`, label: 'Fleet Utilisation', delta: <Delta value={ppChange(p.utilisation.percent, p.utilisation.previous)} unit="pp" /> },
    p?.workshop && { key: 'tat', icon: TimerOutlinedIcon, value: p.workshop.turnaroundDays == null ? '—' : `${p.workshop.turnaroundDays} days`, label: 'Workshop TAT', delta: <Delta value={pctChange(p.workshop.turnaroundDays, p.workshop.previous)} goodWhenUp={false} /> },
    p?.trips && { key: 'trips', icon: SpeedRoundedIcon, value: fmt(p.trips.completed), label: 'Trips Completed', delta: <Delta value={p.trips.change} /> },
    p?.fuel && { key: 'fuel', icon: LocalGasStationOutlinedIcon, value: p.fuel.litresPer100Km == null ? '—' : `${p.fuel.litresPer100Km} L/100km`, label: 'Fuel Consumption', delta: <Delta value={pctChange(p.fuel.litresPer100Km, p.fuel.previous)} goodWhenUp={false} /> },
  ].filter(Boolean);
  return (
    <Box sx={{ ...card, p: 2 }}>
      <CardTitle icon={InsightsRoundedIcon} title={`Operational Performance (Last ${days} Days)`} color={B.main} />
      {loading ? <Skeleton variant="rounded" height={130} sx={{ borderRadius: '14px' }} /> : tiles.length ? (
        <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: 'repeat(2, minmax(0,1fr))', sm: `repeat(${tiles.length}, minmax(0,1fr))` } }}>
          {tiles.map((t) => (
            <Stack key={t.key} alignItems="center" spacing={0.5} sx={{ p: 1.25, borderRadius: '16px', textAlign: 'center', bgcolor: alpha(B.main, 0.04), border: '1px solid', borderColor: alpha(B.main, 0.1), minWidth: 0 }}>
              <IconTile icon={t.icon} color={B.main} size={38} round="12px" />
              <Typography sx={{ fontSize: 18, fontWeight: 900, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }} noWrap>{t.value}</Typography>
              <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontWeight: 650 }} noWrap>{t.label}</Typography>
              {t.delta || <Box sx={{ height: 20 }} />}
            </Stack>
          ))}
        </Box>
      ) : <Empty text="Operational figures are not shared with you." />}
    </Box>
  );
}

function QuickActions({ go, canOpen }) {
  const B = useBrand();
  const actions = [
    { label: 'View Reports', icon: BarChartRoundedIcon, to: '/fleet/reports' },
    { label: 'Operations Review', icon: GroupsOutlinedIcon, to: '/fleet/operations-control-tower' },
    { label: 'Fleet Performance', icon: InsightsRoundedIcon, to: '/fleet/analytics' },
    { label: 'Workshop Review', icon: BuildOutlinedIcon, to: '/workshop/analytics' },
    { label: 'Compliance', icon: VerifiedUserOutlinedIcon, to: '/compliance' },
    { label: 'Safety Desk', icon: HealthAndSafetyOutlinedIcon, to: '/sheq' },
  ].filter((a) => canOpen(a.to)).slice(0, 4);
  return (
    <Box sx={{ ...card, p: 2 }}>
      <CardTitle icon={BoltRoundedIcon} title="Quick Actions" color={B.main} />
      {actions.length ? (
        <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(2, minmax(0,1fr))' }}>
          {actions.map((a) => (
            <ButtonBase key={a.label} onClick={() => go(a.to)}
              sx={{ gap: 1, p: 1.4, justifyContent: 'flex-start', borderRadius: '14px', border: '1px solid', borderColor: 'divider', fontSize: 13.5, fontWeight: 800, textAlign: 'left', transition: 'all .15s ease', '&:hover': { borderColor: alpha(B.main, 0.5), bgcolor: alpha(B.main, 0.05), transform: 'translateY(-1px)' } }}>
              <a.icon sx={{ color: B.main, fontSize: 22, flexShrink: 0 }} />
              <Box component="span" sx={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.label}</Box>
            </ButtonBase>
          ))}
        </Box>
      ) : <Empty text="No workspaces open to you yet." />}
    </Box>
  );
}

function Companies({ rows }) {
  const B = useBrand();
  const list = rows.slice().sort((a, b) => b.healthScore - a.healthScore);
  const focus = (id) => { setActingCompany(id || 'ALL'); window.location.assign('/'); };
  const tone = (v) => (v >= 90 ? GREEN : v >= 75 ? AMBER : RED);
  return (
    <Box sx={{ ...card, p: 2, mb: 2 }}>
      <CardTitle title="Companies" action={<Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Tap one to focus the whole system on it</Typography>} />
      <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0,1fr))', xl: 'repeat(4, minmax(0,1fr))' } }}>
        {list.map((r) => {
          const c = tone(r.healthScore);
          const brand = r.company.brandPrimary || B.main;
          return (
            <ButtonBase key={r.company.id} onClick={() => focus(r.company.id)}
              sx={{ display: 'block', p: 1.5, borderRadius: '16px', textAlign: 'left', border: '1px solid', borderColor: 'divider', transition: 'all .15s ease', '&:hover': { borderColor: alpha(c, 0.5), transform: 'translateY(-1px)' } }}>
              <Stack direction="row" spacing={1.1} alignItems="center">
                <Box sx={{ width: 38, height: 38, borderRadius: '12px', display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 900, color: brand, bgcolor: alpha(brand, 0.12), flexShrink: 0 }}>{String(r.company.shortName || r.company.name).slice(0, 3).toUpperCase()}</Box>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontSize: 14, fontWeight: 900 }} noWrap>{r.company.name}</Typography>
                  <Box sx={{ mt: 0.5, height: 5, borderRadius: 99, bgcolor: alpha(c, 0.15), overflow: 'hidden' }}><Box sx={{ width: `${Math.max(0, Math.min(100, r.healthScore))}%`, height: '100%', bgcolor: c }} /></Box>
                </Box>
                <Typography sx={{ fontSize: 15, fontWeight: 900, color: c }}>{r.healthScore}%</Typography>
              </Stack>
              <Stack direction="row" justifyContent="space-between" sx={{ mt: 1.1 }}>
                {[['Ready', `${r.readinessPercent}%`], ['Docs', `${r.compliancePercent}%`], ['Holds', r.holds], ['Late', r.delayedTrips]].map(([l, v]) => (
                  <Box key={l}><Typography sx={{ fontSize: 14, fontWeight: 900 }}>{v}</Typography><Typography sx={{ fontSize: 11, color: 'text.secondary' }}>{l}</Typography></Box>
                ))}
              </Stack>
            </ButtonBase>
          );
        })}
      </Box>
    </Box>
  );
}
