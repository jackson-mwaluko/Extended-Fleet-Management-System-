import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Button, ButtonBase, IconButton, Stack, Tooltip, Typography, alpha, useTheme,
} from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip as RTooltip } from 'recharts';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import ApartmentRoundedIcon from '@mui/icons-material/ApartmentRounded';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import BuildRoundedIcon from '@mui/icons-material/BuildRounded';
import VerifiedUserRoundedIcon from '@mui/icons-material/VerifiedUserRounded';
import HealthAndSafetyRoundedIcon from '@mui/icons-material/HealthAndSafetyRounded';
import DnsRoundedIcon from '@mui/icons-material/DnsRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import ArrowOutwardRoundedIcon from '@mui/icons-material/ArrowOutwardRounded';
import PanToolRoundedIcon from '@mui/icons-material/PanToolRounded';
import PriorityHighRoundedIcon from '@mui/icons-material/PriorityHighRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import { api, setActingCompany } from '../api/client.js';
import { useApiData } from '../api/useApiData.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useColorMode } from '../context/ColorModeContext.jsx';
import { moduleForPath } from '../utils/moduleAccess.js';
import { prefetchRoute } from '../utils/prefetchRoute.js';
import { useNavigationExperience } from '../utils/navigationExperience.js';

/* ============================================================================
   MS · Executive Dashboard — one header, one KPI row, a module list and a
   right rail for what needs attention. Every figure links to its workspace.
   ========================================================================== */

const HOLD_ROUTES = {
  Workshop: '/workshop',
  Compliance: '/compliance',
  SHEQ: '/sheq/desk',
  Driver: '/fleet/operations-control-tower',
  ICT: '/ict/issues',
};

const statusTone = (status) => status === 'critical' ? 'error' : status === 'warning' ? 'warning' : status === 'approval' ? 'info' : 'success';
const healthTone = (health) => !Number.isFinite(health) ? 'info' : health >= 90 ? 'success' : health >= 75 ? 'warning' : 'error';
const safeTime = (d) => { try { return new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
const pad2 = (n) => String(n).padStart(2, '0');

const MODULE_ICONS = { fleet: LocalShippingRoundedIcon, workshop: BuildRoundedIcon, compliance: VerifiedUserRoundedIcon, sheq: HealthAndSafetyRoundedIcon, ict: DnsRoundedIcon };

/* -------------------------- theme-derived tokens -------------------------- */

const usePalette = () => {
  const t = useTheme();
  const dark = t.palette.mode === 'dark';
  const navy = t.palette.primary.main;
  const navyDark = t.palette.primary.dark || t.palette.primary.main;
  const gold = t.palette.secondary.main;
  const radius = t.fleetops?.radius?.md || 16;
  const border = alpha(t.palette.text.primary, dark ? 0.1 : 0.07);
  return {
    t, dark, navy, navyDark, gold, radius, border,
    textDim: t.palette.text.secondary,
    page: dark ? t.palette.background.default : '#F5F6FA',
    track: alpha(t.palette.text.primary, 0.07),
    subtle: alpha(t.palette.text.primary, dark ? 0.04 : 0.025),
    tone: (name) => t.palette[name]?.main || t.palette.info.main,
    card: {
      bgcolor: t.palette.background.paper,
      border: `1px solid ${border}`,
      borderRadius: `${radius}px`,
      boxShadow: t.fleetops?.shadow?.low || `0 1px 2px ${alpha(navyDark, 0.04)}`,
    },
    focus: { '&:focus-visible': { outline: `2px solid ${alpha(navy, 0.45)}`, outlineOffset: 2 } },
  };
};

const eyebrowSx = (fontScale) => ({
  fontSize: 10.5 * fontScale, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: 'text.secondary',
});

/* ------------------------------- primitives -------------------------------- */

function StatusDot({ color, pulse, size = 8, sx }) {
  return (
    <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0, ...sx }}>
      <Box sx={{ width: size, height: size, borderRadius: '50%', bgcolor: color }} />
      {pulse && <Box sx={{ position: 'absolute', inset: 0, borderRadius: '50%', bgcolor: color, animation: 'fleetopsPulse 1.8s ease-out infinite' }} />}
    </Box>
  );
}

function LiveClock({ fontScale }) {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const id = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(id); }, []);
  return (
    <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums', fontSize: 12 * fontScale, fontWeight: 600, color: 'text.primary' }}>
      {pad2(now.getHours())}:{pad2(now.getMinutes())}:{pad2(now.getSeconds())}
    </Box>
  );
}

function Pill({ color, children, P, fontScale, dot, pulse }) {
  return (
    <Stack direction="row" alignItems="center" spacing={0.75} sx={{
      height: 28, px: 1.25, borderRadius: 999, flexShrink: 0,
      bgcolor: alpha(color, P.dark ? 0.16 : 0.09), color,
      fontSize: 11.5 * fontScale, fontWeight: 700,
    }}>
      {dot && <StatusDot color={color} pulse={pulse} size={7} />}
      <span>{children}</span>
    </Stack>
  );
}

function Card({ P, children, sx }) {
  return <Box sx={{ ...P.card, animation: 'fleetopsFadeUp .35s ease both', ...sx }}>{children}</Box>;
}

function CardHeader({ title, hint, action, P, fontScale }) {
  return (
    <Stack direction="row" alignItems="flex-start" justifyContent="space-between" spacing={1} sx={{ px: 2.25, pt: 2, pb: 1.25 }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 14 * fontScale, fontWeight: 700, letterSpacing: '-.01em' }}>{title}</Typography>
        {hint && <Typography sx={{ fontSize: 12 * fontScale, color: 'text.secondary', mt: 0.25 }}>{hint}</Typography>}
      </Box>
      {action}
    </Stack>
  );
}

function KpiTile({ icon: Icon, label, value, caption, tone, to, onGo, P, delay = 0, fontScale }) {
  const color = P.tone(tone || 'info');
  return (
    <ButtonBase
      onClick={() => { prefetchRoute(to); onGo(to); }}
      onPointerEnter={() => prefetchRoute(to)}
      sx={{
        ...P.card, ...P.focus,
        p: 2.25, display: 'block', textAlign: 'left', minWidth: 0,
        transition: 'border-color .18s ease, box-shadow .18s ease, transform .18s ease',
        animation: 'fleetopsFadeUp .35s ease both', animationDelay: `${delay}ms`,
        '& .kpi-go': { opacity: 0, transform: 'translate(-3px, 3px)', transition: 'all .18s ease' },
        '&:hover': {
          borderColor: alpha(color, 0.35), transform: 'translateY(-2px)',
          boxShadow: P.t.fleetops?.shadow?.medium || `0 12px 28px -16px ${alpha(P.navyDark, 0.35)}`,
          '& .kpi-go': { opacity: 1, transform: 'none' },
        },
      }}
    >
      <Stack direction="row" alignItems="center" justifyContent="space-between">
        <Stack direction="row" alignItems="center" spacing={1} sx={{ minWidth: 0 }}>
          <Box sx={{ width: 30, height: 30, borderRadius: '9px', display: 'grid', placeItems: 'center', bgcolor: alpha(color, P.dark ? 0.18 : 0.1), color, flexShrink: 0 }}>
            <Icon sx={{ fontSize: 16 }} />
          </Box>
          <Typography sx={{ fontSize: 12.5 * fontScale, fontWeight: 600, color: 'text.secondary' }} noWrap>{label}</Typography>
        </Stack>
        <ArrowOutwardRoundedIcon className="kpi-go" sx={{ fontSize: 16, color: 'text.secondary' }} />
      </Stack>
      <Typography sx={{ mt: 1.75, fontSize: 30 * fontScale, fontWeight: 750, lineHeight: 1, letterSpacing: '-.03em', fontVariantNumeric: 'tabular-nums' }}>
        {value ?? '—'}
      </Typography>
      <Stack direction="row" alignItems="center" spacing={0.75} sx={{ mt: 1.25 }}>
        <StatusDot color={color} size={6} />
        <Typography sx={{ fontSize: 11.5 * fontScale, color: 'text.secondary' }} noWrap>{caption}</Typography>
      </Stack>
    </ButtonBase>
  );
}

function ModuleRow({ cfgKey, title, subtitle, health, metrics, to, nav, P, fontScale, delay = 0 }) {
  const Icon = MODULE_ICONS[cfgKey] || ApartmentRoundedIcon;
  const color = P.tone(healthTone(health));
  const go = () => { prefetchRoute(to); nav(to); };
  return (
    <ButtonBase
      onClick={go}
      onPointerEnter={() => prefetchRoute(to)}
      sx={{
        ...P.focus,
        width: '100%', textAlign: 'left', px: 2.25, py: 1.75,
        display: 'grid', alignItems: 'center', columnGap: 3, rowGap: 1.5,
        gridTemplateColumns: { xs: '1fr', md: 'minmax(210px, 1.3fr) 150px minmax(0, 2fr) 20px' },
        transition: 'background-color .15s ease',
        animation: 'fleetopsFadeUp .35s ease both', animationDelay: `${delay}ms`,
        '&:hover': { bgcolor: P.subtle, '& .row-go': { color: 'text.primary', transform: 'translateX(2px)' } },
      }}
    >
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
        <Box sx={{ width: 38, height: 38, borderRadius: '11px', display: 'grid', placeItems: 'center', bgcolor: alpha(color, P.dark ? 0.18 : 0.1), color, flexShrink: 0 }}>
          <Icon sx={{ fontSize: 19 }} />
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 13.5 * fontScale, fontWeight: 700, lineHeight: 1.25 }} noWrap>{title}</Typography>
          <Typography sx={{ fontSize: 11.5 * fontScale, color: 'text.secondary', mt: 0.25 }} noWrap>{subtitle}</Typography>
        </Box>
      </Stack>

      <Box>
        <Stack direction="row" alignItems="baseline" justifyContent="space-between" sx={{ mb: 0.75 }}>
          <Typography sx={{ ...eyebrowSx(fontScale), fontSize: 9.5 * fontScale }}>Health</Typography>
          <Typography sx={{ fontSize: 13 * fontScale, fontWeight: 750, color: Number.isFinite(health) ? color : 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
            {Number.isFinite(health) ? `${health}%` : '…'}
          </Typography>
        </Stack>
        <Box sx={{ height: 6, bgcolor: P.track, borderRadius: 3, overflow: 'hidden' }}>
          <Box sx={{ height: '100%', width: `${Number.isFinite(health) ? Math.max(2, Math.min(100, health)) : 0}%`, bgcolor: color, borderRadius: 3, transition: 'width .5s ease' }} />
        </Box>
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 1.5 }}>
        {metrics.map((mtr) => {
          const mColor = mtr.tone === 'danger' ? P.tone('error') : mtr.tone === 'warn' ? P.tone('warning') : 'text.primary';
          return (
            <Box key={mtr.label} sx={{ minWidth: 0 }}>
              <Typography sx={{ ...eyebrowSx(fontScale), fontSize: 9.5 * fontScale }} noWrap>{mtr.label}</Typography>
              <Typography sx={{ fontSize: 15 * fontScale, fontWeight: 700, color: mColor, mt: 0.25, fontVariantNumeric: 'tabular-nums' }} noWrap>{mtr.value ?? '—'}</Typography>
            </Box>
          );
        })}
      </Box>

      <ChevronRightRoundedIcon className="row-go" sx={{ display: { xs: 'none', md: 'block' }, fontSize: 20, color: 'text.disabled', transition: 'all .15s ease' }} />
    </ButtonBase>
  );
}

function AttentionItem({ item, nav, P, fontScale }) {
  const color = P.tone(statusTone(item.severity));
  return (
    <ButtonBase
      onClick={() => nav(item.to)}
      sx={{
        ...P.focus,
        width: '100%', justifyContent: 'flex-start', gap: 1.25, px: 1.25, py: 1.1, borderRadius: '10px', textAlign: 'left',
        transition: 'background-color .15s ease',
        '&:hover': { bgcolor: P.subtle },
      }}
    >
      <StatusDot color={color} pulse={item.severity === 'critical'} />
      <Typography sx={{ fontSize: 13 * fontScale, fontWeight: 550, flex: 1, minWidth: 0 }} noWrap>{item.label}</Typography>
      {item.value !== undefined && (
        <Box sx={{
          minWidth: 28, px: 0.9, height: 22, borderRadius: 999, display: 'grid', placeItems: 'center',
          fontSize: 11.5 * fontScale, fontWeight: 700, fontVariantNumeric: 'tabular-nums',
          color: item.severity === 'ok' || !item.value ? 'text.secondary' : color,
          bgcolor: item.severity === 'ok' || !item.value ? P.subtle : alpha(color, P.dark ? 0.18 : 0.1),
        }}>
          {item.value}
        </Box>
      )}
    </ButtonBase>
  );
}

function CompanyRow({ row, onFocus, P, fontScale }) {
  const color = P.tone(healthTone(row.healthScore));
  const stat = (label, value, danger) => (
    <Box sx={{ minWidth: 0 }}>
      <Typography sx={{ ...eyebrowSx(fontScale), fontSize: 9.5 * fontScale }}>{label}</Typography>
      <Typography sx={{ fontSize: 13 * fontScale, fontWeight: 700, mt: 0.25, color: danger ? P.tone('error') : 'text.primary', fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
    </Box>
  );
  return (
    <ButtonBase
      onClick={() => onFocus(row.company.id)}
      sx={{
        ...P.focus,
        width: '100%', textAlign: 'left', px: 2.25, py: 1.5,
        display: 'grid', alignItems: 'center', columnGap: 3, rowGap: 1.25,
        gridTemplateColumns: { xs: '1fr', md: 'minmax(200px, 1.3fr) 150px minmax(0, 2fr)' },
        '&:hover': { bgcolor: P.subtle },
      }}
    >
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ minWidth: 0 }}>
        <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, fontSize: 11 * fontScale, fontWeight: 800, bgcolor: alpha(P.gold, 0.16), color: P.dark ? P.gold : '#8a6d00' }}>
          {String(row.company.shortName || row.company.code || row.company.name).slice(0, 3).toUpperCase()}
        </Box>
        <Typography sx={{ fontSize: 13.5 * fontScale, fontWeight: 700 }} noWrap>{row.company.name}</Typography>
      </Stack>
      <Box>
        <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.75 }}>
          <Typography sx={{ ...eyebrowSx(fontScale), fontSize: 9.5 * fontScale }}>Health</Typography>
          <Typography sx={{ fontSize: 13 * fontScale, fontWeight: 750, color }}>{row.healthScore}%</Typography>
        </Stack>
        <Box sx={{ height: 6, bgcolor: P.track, borderRadius: 3, overflow: 'hidden' }}>
          <Box sx={{ height: '100%', width: `${row.healthScore}%`, bgcolor: color, borderRadius: 3 }} />
        </Box>
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 1.5 }}>
        {stat('Ready', `${row.readinessPercent}%`)}
        {stat('Compliance', `${row.compliancePercent}%`)}
        {stat('Holds', row.holds, !!row.holds)}
        {stat('Delayed', row.delayedTrips)}
      </Box>
    </ButtonBase>
  );
}

function ChartTooltip({ active, payload, P, fontScale }) {
  if (!active || !payload?.length) return null;
  return (
    <Box sx={{ bgcolor: P.t.palette.background.paper, border: `1px solid ${P.border}`, borderRadius: '10px', px: 1.25, py: 0.75, boxShadow: P.t.fleetops?.shadow?.medium }}>
      {payload.map((p) => (
        <Stack key={p.name} direction="row" spacing={1} alignItems="center">
          <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: p.payload?.color || p.color }} />
          <Typography sx={{ fontSize: 12 * fontScale, color: 'text.secondary' }}>{p.name}: <Box component="span" sx={{ fontWeight: 700, color: 'text.primary' }}>{p.value}</Box></Typography>
        </Stack>
      ))}
    </Box>
  );
}

function EmptyState({ icon: Icon = CheckCircleRoundedIcon, color, text, P, fontScale, pulse }) {
  return (
    <Stack alignItems="center" justifyContent="center" spacing={1} sx={{ py: 3.5 }}>
      <Box sx={{ width: 40, height: 40, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: alpha(color, P.dark ? 0.18 : 0.1), color, animation: pulse ? 'fleetopsBreathe 1.6s ease-in-out infinite' : 'none' }}>
        <Icon sx={{ fontSize: 20 }} />
      </Box>
      <Typography sx={{ fontSize: 12.5 * fontScale, color: 'text.secondary', fontWeight: 600 }}>{text}</Typography>
    </Stack>
  );
}

// Mirrors the final layout, preventing visual jumps while the dashboard's
// operational aggregates are being prepared.
function DashboardShimmer({ P, fontScale }) {
  const shimmer = {
    '@keyframes dashboardShimmer': { '0%': { backgroundPosition: '200% 0' }, '100%': { backgroundPosition: '-200% 0' } },
    background: `linear-gradient(90deg, ${alpha(P.t.palette.text.primary, 0.035)} 25%, ${alpha(P.t.palette.text.primary, 0.08)} 45%, ${alpha(P.t.palette.text.primary, 0.035)} 65%)`,
    backgroundSize: '200% 100%', animation: 'dashboardShimmer 1.45s ease-in-out infinite',
  };
  const Line = ({ width = '100%', height = 12, r = 6 }) => <Box sx={{ ...shimmer, width, height, borderRadius: `${r}px` }} />;
  return (
    <Box aria-label="Loading executive dashboard" aria-busy="true">
      <Box sx={{ ...P.card, p: 2.5, mb: 2 }}>
        <Line width={90} height={10} />
        <Box sx={{ mt: 1 }}><Line width={260} height={24} /></Box>
        <Stack direction="row" spacing={1} sx={{ mt: 2.5 }}>{[150, 140, 130, 140, 120].map((w, k) => <Line key={k} width={w} height={32} r={999} />)}</Stack>
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 2, mb: 2 }}>
        {[0, 1, 2, 3].map((k) => <Box key={k} sx={{ ...P.card, p: 2.25, minHeight: 128 }}><Line width="55%" height={14} /><Box sx={{ mt: 2 }}><Line width="40%" height={30} /></Box><Box sx={{ mt: 1.5 }}><Line width="65%" height={10} /></Box></Box>)}
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) 360px' }, gap: 2 }}>
        <Box sx={{ ...P.card, p: 2.25 }}>
          <Line width={120} height={14} />
          <Stack spacing={2.5} sx={{ mt: 3 }}>{[0, 1, 2, 3, 4].map((k) => <Stack key={k} direction="row" spacing={2} alignItems="center"><Line width={38} height={38} r={11} /><Box sx={{ flex: 1 }}><Line width="40%" height={12} /><Box sx={{ mt: 0.75 }}><Line width="60%" height={9} /></Box></Box></Stack>)}</Stack>
        </Box>
        <Box sx={{ ...P.card, p: 2.25 }}>
          <Line width={110} height={14} />
          <Stack spacing={1.5} sx={{ mt: 3 }}>{[0, 1, 2, 3, 4].map((k) => <Line key={k} height={24} />)}</Stack>
        </Box>
      </Box>
      <Typography sx={{ mt: 1.5, color: 'text.secondary', fontSize: 11.5 * fontScale, fontWeight: 600 }}>Preparing your operational overview…</Typography>
    </Box>
  );
}

/* ------------------------------------ page ------------------------------------- */

export default function ExecutiveDashboard() {
  const P = usePalette();
  const navigate = useNavigate();
  const { user, moduleVisibility: subscriptions } = useAuth();
  const { filteredNav } = useNavigationExperience();
  const accessiblePaths = new Set(filteredNav.flatMap((entry) => entry.group ? entry.children.flatMap((section) => section.items.map((item) => item.path.split('?')[0])) : entry.items.map((item) => item.path.split('?')[0])));
  const canOpen = (path) => accessiblePaths.has(String(path || '').split('?')[0]);
  const preferredPath = (path) => canOpen(path) ? path : ({ fleet: '/fleet', ict: '/ict', sheq: '/sheq', workshop: '/workshop', compliance: '/compliance' }[moduleForPath(path)] || '/');
  const nav = (path) => { const target = preferredPath(path); if (canOpen(target)) navigate(target); };
  const moduleVisibility = Object.fromEntries(['fleet', 'workshop', 'compliance', 'sheq', 'ict'].map((key) => [key, subscriptions?.[key] !== false && canOpen(`/${key}`)]));
  const executiveLinks = (user?.role === 'GCFO'
    ? [['Fuel & consumption', '/fleet/fuel'], ['Mileage & expenses', '/fleet/finance'], ['Fines', '/fleet/fines'], ['Insurance review', '/compliance/insurance-review'], ['Cargo reports', '/fleet/cargo/reports/loading'], ['Workshop costs', '/workshop/analytics']]
    : [['Operations control tower', '/fleet/operations-control-tower'], ['Fleet performance', '/fleet/analytics'], ['Delivery progress', '/fleet/cargo/shipments'], ['Compliance risks', '/compliance'], ['Safety oversight', '/sheq'], ['Workshop downtime', '/workshop/analytics']]).filter(([, path]) => canOpen(path));
  const { prefs } = useColorMode();
  const fontScale = prefs?.fontScale ?? 1;
  // Reads through the shared GET cache, so returning to the dashboard paints
  // the last known figures immediately and refreshes them behind the page
  // instead of starting from an empty screen every time.
  const { data, loading, refreshing, error, refresh, merge } = useApiData('/dashboard/executive');
  // The server answers first paint without the fleet readiness/compliance scan
  // (~8 queries per vehicle) and starts it behind the response. Until it lands,
  // every figure derived from it is unknown rather than zero.
  const readinessPending = !!data?.readinessPending;
  const load = () => refresh({ fresh: 1, includeReadiness: 'true', ...(data?.roleView === 'GROUP_EXECUTIVE' ? { includeCompanyComparison: 'true' } : {}) });

  // One follow-up carries everything first paint deliberately skipped: the
  // fleet scan and, for group executives, the per-company drill-down. The ref
  // guard is what stops the merged result from triggering another round.
  //
  // It depends on the decision inputs rather than on `data` itself: the routine
  // background refresh replaces `data` with an equivalent object, and depending
  // on that identity would abort this request and then decline to retry it.
  const roleView = data?.roleView || '';
  const wantsComparison = roleView === 'GROUP_EXECUTIVE' && !data?.companyComparison?.length;
  const hydratedRef = useRef(null);
  useEffect(() => {
    if (!roleView || (!readinessPending && !wantsComparison)) return undefined;
    const requestKey = `${roleView}|${readinessPending}|${wantsComparison}`;
    if (hydratedRef.current === requestKey) return undefined;
    hydratedRef.current = requestKey;
    const controller = new AbortController();
    const params = { includeReadiness: 'true', ...(wantsComparison ? { includeCompanyComparison: 'true' } : {}) };
    api.get('/dashboard/executive', { params, signal: controller.signal, _silent: true })
      .then((r) => { if (r.data?.data) merge(r.data.data); })
      .catch(() => {});
    return () => controller.abort();
  }, [roleView, readinessPending, wantsComparison, merge]);

  // Keeps a still-unknown figure visually distinct from a real zero.
  const pending = (value) => (readinessPending ? '…' : value);

  const group = data?.roleView === 'GROUP_EXECUTIVE';
  const h = data?.headline || {};
  const m = data?.modules || {};
  const attention = data?.attention || [];
  // documents30 is derived from the fleet compliance scan, so it is withheld
  // rather than reported as "healthy" before that scan has produced a figure.
  const operationalAttention = attention.filter((item) => ['criticalExceptions', 'borderDelays', 'fuelExceptions', 'workshopReleases', 'documents30', 'ictTracking'].includes(item.key)
    && !(readinessPending && item.key === 'documents30')
    && moduleVisibility?.[moduleForPath(item.to)] !== false && canOpen(item.to));
  const holdMix = useMemo(() => [
    moduleVisibility?.workshop !== false && { name: 'Workshop', value: Number(h.workshopHold || 0), color: P.tone('warning') },
    moduleVisibility?.compliance !== false && { name: 'Compliance', value: Number(h.complianceHold || 0), color: P.tone('error') },
    moduleVisibility?.sheq !== false && { name: 'SHEQ', value: Number(h.sheqHold || 0), color: P.gold },
    moduleVisibility?.fleet !== false && { name: 'Driver', value: Number(h.driverHold || 0), color: P.tone('info') },
    moduleVisibility?.ict !== false && { name: 'ICT', value: Number(h.ictHold || 0), color: P.navy },
  ].filter((x) => x && x.value > 0), [h, moduleVisibility, P]);
  const holdTotal = holdMix.reduce((s, x) => s + x.value, 0);
  const enabledOperationalModules = ['fleet', 'workshop', 'compliance', 'sheq', 'ict'].filter((key) => moduleVisibility?.[key] !== false);
  const holdWorkspace = moduleVisibility?.fleet !== false
    ? { label: 'Open Fleet', to: '/fleet/operations-control-tower' }
    : moduleVisibility?.compliance !== false
      ? { label: 'Open Compliance', to: '/compliance' }
      : moduleVisibility?.workshop !== false
        ? { label: 'Open Workshop', to: '/workshop' }
        : moduleVisibility?.sheq !== false
          ? { label: 'Open SHEQ', to: '/sheq' }
          : { label: 'Open ICT', to: '/ict' };
  const operationalNeedsAttention = holdMix.some((item) => item.value > 0) || operationalAttention.some((item) => ['critical', 'warning'].includes(item.severity));
  // Items that actually carry a problem lead; quiet signals follow.
  const attentionSorted = useMemo(() => {
    const rank = { critical: 0, warning: 1, approval: 2 };
    return operationalAttention.slice().sort((a, b) => (rank[a.severity] ?? 3) - (rank[b.severity] ?? 3));
  }, [operationalAttention]);
  const activeExceptions = operationalAttention.filter((a) => ['critical', 'warning'].includes(a.severity)).length;

  const focusCompany = (id) => { setActingCompany(id || 'ALL'); window.location.assign('/'); };

  const shell = (children) => (
    <Box sx={{
      bgcolor: P.page,
      minHeight: '100%',
      mx: { xs: -2, md: -3 },
      mt: { xs: -2, md: -3 },
      p: { xs: 2, md: 3 },
      '@keyframes fleetopsPulse': { '0%': { transform: 'scale(1)', opacity: .6 }, '100%': { transform: 'scale(2.6)', opacity: 0 } },
      '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(6px)' }, to: { opacity: 1, transform: 'translateY(0)' } },
      '@keyframes fleetopsSpin': { to: { transform: 'rotate(360deg)' } },
      '@keyframes fleetopsBreathe': { '0%, 100%': { opacity: 1 }, '50%': { opacity: 0.55 } },
    }}>
      <Box sx={{ maxWidth: 1600, mx: 'auto' }}>{children}</Box>
    </Box>
  );

  if (loading) return shell(<DashboardShimmer P={P} fontScale={fontScale} />);

  if (error || !data) return shell(
    <Card P={P} sx={{ p: 3 }}>
      <Stack direction="row" alignItems="center" spacing={1.5} justifyContent="space-between" flexWrap="wrap" useFlexGap>
        <Stack direction="row" alignItems="center" spacing={1.25}>
          <StatusDot color={P.tone('error')} />
          <Typography sx={{ fontWeight: 600, fontSize: 14 * fontScale }}>{error || 'No data available.'}</Typography>
        </Stack>
        <Button onClick={load} variant="contained" disableElevation sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 999, px: 2.5, fontSize: 13 * fontScale }}>Retry</Button>
      </Stack>
    </Card>
  );

  const moduleConfigs = [
    moduleVisibility?.fleet !== false && {
      key: 'fleet', title: 'Fleet & Transport', health: readinessPending ? null : (m.fleet?.readinessPercent ?? 100),
      subtitle: `${m.fleet?.onTrip || 0} on trip · ${m.fleet?.delayed || 0} delayed`, to: m.fleet?.to || '/fleet/operations-control-tower',
      metrics: [
        { label: 'Total', value: m.fleet?.total || h.fleet || 0 },
        { label: 'Ready', value: pending(m.fleet?.ready || h.ready || 0) },
        { label: 'Border', value: m.fleet?.borderDelays || 0, tone: (m.fleet?.borderDelays || 0) > 0 ? 'danger' : undefined },
        { label: 'Fuel', value: m.fleet?.fuelExceptions || 0, tone: (m.fleet?.fuelExceptions || 0) > 0 ? 'warn' : undefined },
      ],
    },
    moduleVisibility?.workshop !== false && {
      key: 'workshop', title: 'Workshop & Maintenance', health: Math.max(0, 100 - (m.workshop?.openJobs || 0) * 3 - (m.workshop?.safetyCritical || 0) * 12),
      subtitle: `${m.workshop?.openJobs || 0} open job(s) · ${m.workshop?.awaitingRelease || 0} awaiting release`, to: m.workshop?.to || '/workshop/issues',
      metrics: [
        { label: 'Holds', value: pending(h.workshopHold || 0), tone: (h.workshopHold || 0) > 0 ? 'warn' : undefined },
        { label: 'Safety', value: m.workshop?.safetyCritical || 0, tone: (m.workshop?.safetyCritical || 0) > 0 ? 'danger' : undefined },
        { label: 'Parts', value: m.workshop?.waitingParts || 0, tone: (m.workshop?.waitingParts || 0) > 0 ? 'warn' : undefined },
        { label: 'Release', value: m.workshop?.awaitingRelease || 0 },
      ],
    },
    moduleVisibility?.compliance !== false && {
      key: 'compliance', title: 'Fleet Compliance', health: readinessPending ? null : (m.compliance?.compliantPercent ?? 100),
      subtitle: readinessPending ? 'Checking documents across the fleet…' : `${m.compliance?.documents30 || 0} document(s) ≤30 days · ${m.compliance?.unverified || 0} awaiting verification`, to: m.compliance?.to || '/compliance',
      metrics: [
        { label: 'Holds', value: pending(h.complianceHold || 0), tone: (h.complianceHold || 0) > 0 ? 'danger' : undefined },
        { label: 'Compliant', value: pending(`${m.compliance?.compliantPercent ?? 100}%`) },
        { label: 'Exp ≤30d', value: pending(m.compliance?.documents30 || 0), tone: (m.compliance?.documents30 || 0) > 0 ? 'warn' : undefined },
        { label: 'Unverified', value: pending(m.compliance?.unverified || 0), tone: (m.compliance?.unverified || 0) > 0 ? 'warn' : undefined },
      ],
    },
    moduleVisibility?.sheq !== false && {
      key: 'sheq', title: 'SHEQ', health: Math.max(0, 100 - (m.sheq?.criticalOpen || 0) * 18 - (m.sheq?.overdueCapa || 0) * 5),
      subtitle: `${m.sheq?.openCases || 0} open case(s) · ${m.sheq?.overdueCapa || 0} overdue CAPA`, to: m.sheq?.to || '/sheq/desk',
      metrics: [
        { label: 'Holds', value: pending(h.sheqHold || 0), tone: (h.sheqHold || 0) > 0 ? 'danger' : undefined },
        { label: 'Open', value: m.sheq?.openCases || 0 },
        { label: 'Critical', value: m.sheq?.criticalOpen || 0, tone: (m.sheq?.criticalOpen || 0) > 0 ? 'danger' : undefined },
        { label: 'CAPA', value: m.sheq?.overdueCapa || 0, tone: (m.sheq?.overdueCapa || 0) > 0 ? 'warn' : undefined },
      ],
    },
    moduleVisibility?.ict !== false && {
      key: 'ict', title: 'ICT & Tracking', health: m.ict?.score ?? 100,
      subtitle: `${m.ict?.openIssues || 0} open issue(s) · tracking ${m.ict?.trackingHealthy || 0}/${m.ict?.trackingTotal || 0}`, to: m.ict?.to || '/ict/issues',
      metrics: [
        { label: 'Holds', value: pending(h.ictHold || 0), tone: (h.ictHold || 0) > 0 ? 'warn' : undefined },
        { label: 'Critical', value: m.ict?.criticalIssues || 0, tone: (m.ict?.criticalIssues || 0) > 0 ? 'danger' : undefined },
        { label: 'Assets', value: m.ict?.assetsAttention || 0, tone: (m.ict?.assetsAttention || 0) > 0 ? 'warn' : undefined },
        { label: 'Licence', value: m.ict?.expiringLicenses || 0, tone: (m.ict?.expiringLicenses || 0) > 0 ? 'warn' : undefined },
      ],
    },
  ].filter(Boolean).map((config) => ({ ...config, to: preferredPath(config.to) }));

  const companyList = (data.companyComparison || []).slice().sort((a, b) => b.healthScore - a.healthScore);
  const firstExceptionTo = attentionSorted[0]?.to || holdWorkspace.to;
  const statusColor = readinessPending ? P.tone('info') : operationalNeedsAttention ? P.tone('warning') : P.tone('success');
  const readiness = m.fleet?.readinessPercent;
  const firstName = String(user?.firstName || user?.name || '').split(' ')[0];
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return shell(
    <Box>
      {/* Header — title, live status and quick links in one surface */}
      <Card P={P} sx={{ mb: 2, overflow: 'hidden' }}>
        <Stack direction={{ xs: 'column', md: 'row' }} alignItems={{ md: 'center' }} justifyContent="space-between" spacing={2} sx={{ px: { xs: 2, md: 2.75 }, pt: { xs: 2, md: 2.5 }, pb: 2 }}>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={eyebrowSx(fontScale)}>
              {user?.role === 'GCFO' ? 'Costs & financial exposure' : user?.role === 'GENERAL_MANAGER' ? 'Company operations' : 'Executive oversight'}
            </Typography>
            <Typography sx={{ mt: 0.5, fontSize: 22 * fontScale, fontWeight: 750, letterSpacing: '-.02em', lineHeight: 1.2 }}>
              {firstName ? `${greeting}, ${firstName}` : (user?.role === 'GCFO' ? 'Financial oversight' : user?.role === 'GCEO' ? 'Business performance & risk' : user?.role === 'GENERAL_MANAGER' ? 'Company operations & performance' : 'Dashboard overview')}
            </Typography>
            <Typography sx={{ mt: 0.5, fontSize: 12.5 * fontScale, color: 'text.secondary' }}>
              {readinessPending
                ? 'Checking every truck for readiness and holds…'
                : operationalNeedsAttention
                  ? `${activeExceptions || 'Some'} signal${activeExceptions === 1 ? '' : 's'} and ${holdTotal} hold${holdTotal === 1 ? '' : 's'} need your attention.`
                  : 'Everything is running normally.'}
            </Typography>
          </Box>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ flexShrink: 0 }}>
            {/* "Nominal" would be a claim about holds we cannot make until the
                fleet scan has reported, so it stays neutral until then. */}
            <Pill P={P} fontScale={fontScale} color={statusColor} dot pulse={readinessPending || operationalNeedsAttention}>
              {readinessPending ? 'Checking' : operationalNeedsAttention ? 'Needs attention' : 'All nominal'}
            </Pill>
            {group && data?.scope?.label && data.scope.label !== 'All companies' && (
              <Pill P={P} fontScale={fontScale} color={P.navy}>{data.scope.label}</Pill>
            )}
            <Stack direction="row" alignItems="center" spacing={1} sx={{ height: 28, pl: 1.25, pr: 0.5, borderRadius: 999, border: `1px solid ${P.border}` }}>
              <Typography sx={{ fontSize: 11.5 * fontScale, color: 'text.secondary' }}>
                Synced {safeTime(data.generatedAt)} · <LiveClock fontScale={fontScale} />
              </Typography>
              <Tooltip title="Refresh">
                <span>
                  <IconButton size="small" aria-label="Refresh executive dashboard" onClick={load} disabled={refreshing} sx={{ width: 22, height: 22 }}>
                    <RefreshRoundedIcon sx={{ fontSize: 15, animation: refreshing ? 'fleetopsSpin 0.9s linear infinite' : 'none' }} />
                  </IconButton>
                </span>
              </Tooltip>
            </Stack>
          </Stack>
        </Stack>

        {!!executiveLinks.length && (
          <Stack direction="row" spacing={1} sx={{
            px: { xs: 2, md: 2.75 }, py: 1.5, borderTop: `1px solid ${P.border}`, bgcolor: P.subtle,
            overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' },
          }}>
            {executiveLinks.map(([label, path]) => (
              <ButtonBase
                key={path}
                onClick={() => nav(path)}
                onPointerEnter={() => prefetchRoute(path)}
                sx={{
                  ...P.focus,
                  flexShrink: 0, height: 32, px: 1.5, gap: 0.5, borderRadius: 999,
                  bgcolor: P.t.palette.background.paper, border: `1px solid ${P.border}`,
                  fontSize: 12.5 * fontScale, fontWeight: 600, color: 'text.primary',
                  transition: 'all .15s ease',
                  '& svg': { fontSize: 14, color: 'text.secondary', transition: 'transform .15s ease' },
                  '&:hover': { borderColor: alpha(P.navy, 0.4), color: P.navy, '& svg': { color: P.navy, transform: 'translate(1px, -1px)' } },
                }}
              >
                {label}
                <ArrowOutwardRoundedIcon />
              </ButtonBase>
            ))}
          </Stack>
        )}
      </Card>

      {!enabledOperationalModules.length ? (
        <Card P={P} sx={{ p: 3 }}>
          <Typography sx={{ color: 'text.secondary', fontWeight: 600, fontSize: 14 * fontScale }}>
            No operational modules subscribed — this dashboard is intentionally left clear rather than showing irrelevant Fleet / Workshop / SHEQ data.
          </Typography>
        </Card>
      ) : (
        <>
          {/* Headline KPIs — each opens the relevant workspace */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 2, mb: 2 }}>
            <KpiTile P={P} fontScale={fontScale} delay={0} icon={LocalShippingRoundedIcon} tone="info"
              label="Fleet in service" value={h.fleet ?? '—'}
              caption={`${m.fleet?.onTrip || 0} on trip · ${m.fleet?.delayed || 0} delayed`}
              to="/fleet/operations-control-tower" onGo={nav} />
            <KpiTile P={P} fontScale={fontScale} delay={40} icon={VerifiedUserRoundedIcon}
              tone={readinessPending ? 'info' : Number(readiness) >= 75 ? 'success' : 'warning'}
              label="Overall readiness" value={readinessPending ? '…' : (readiness != null ? `${readiness}%` : '—')}
              caption={readinessPending ? 'Calculating…' : `${m.fleet?.ready || h.ready || 0} trucks ready to dispatch`}
              to="/fleet/operations-control-tower" onGo={nav} />
            <KpiTile P={P} fontScale={fontScale} delay={80} icon={PanToolRoundedIcon}
              tone={readinessPending ? 'info' : holdTotal ? 'error' : 'success'}
              label="Active holds" value={pending(holdTotal)}
              caption={readinessPending ? 'Calculating…' : holdTotal ? `Across ${holdMix.length} area${holdMix.length === 1 ? '' : 's'}` : 'No trucks on hold'}
              to={holdWorkspace.to} onGo={nav} />
            <KpiTile P={P} fontScale={fontScale} delay={120} icon={PriorityHighRoundedIcon}
              tone={activeExceptions ? 'warning' : 'success'}
              label="Priority exceptions" value={activeExceptions}
              caption={activeExceptions ? `${operationalAttention.length} signals monitored` : 'All signals clear'}
              to={firstExceptionTo} onGo={nav} />
          </Box>

          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) 360px' }, gap: 2, alignItems: 'start', mb: 2 }}>
            {/* Modules — one scannable list instead of a card per module */}
            <Card P={P} sx={{ overflow: 'hidden' }}>
              <CardHeader P={P} fontScale={fontScale} title="Modules" hint="Health and live counts per workspace — select a row to open it" />
              <Stack divider={<Box sx={{ borderTop: `1px solid ${P.border}` }} />} sx={{ borderTop: `1px solid ${P.border}` }}>
                {moduleConfigs.map((cfg, i) => <ModuleRow key={cfg.key} cfgKey={cfg.key} {...cfg} nav={nav} P={P} fontScale={fontScale} delay={i * 30} />)}
              </Stack>
            </Card>

            {/* Right rail */}
            <Stack spacing={2}>
              <Card P={P}>
                <CardHeader P={P} fontScale={fontScale} title="Needs attention"
                  hint={activeExceptions ? `${activeExceptions} active signal${activeExceptions === 1 ? '' : 's'}` : 'Operational signals'} />
                <Box sx={{ px: 1, pb: 1 }}>
                  {attentionSorted.length
                    ? attentionSorted.map((a) => <AttentionItem key={a.key} item={a} nav={nav} P={P} fontScale={fontScale} />)
                    : <EmptyState P={P} fontScale={fontScale} color={P.tone('success')} text="All clear" />}
                </Box>
              </Card>

              <Card P={P}>
                <CardHeader P={P} fontScale={fontScale} title="Hold mix" hint="Where pressure is coming from"
                  action={
                    <Button size="small" onClick={() => nav(holdWorkspace.to)} endIcon={<ChevronRightRoundedIcon sx={{ fontSize: 16 }} />}
                      sx={{ textTransform: 'none', fontWeight: 700, fontSize: 12 * fontScale, borderRadius: 999, px: 1.25, minWidth: 0, flexShrink: 0 }}>
                      {holdWorkspace.label}
                    </Button>
                  } />
                {holdMix.length ? (
                  <Stack direction="row" alignItems="center" spacing={2} sx={{ px: 2.25, pb: 2 }}>
                    <Box sx={{ width: 116, height: 116, position: 'relative', flexShrink: 0 }}>
                      <ResponsiveContainer>
                        <PieChart>
                          <Pie data={holdMix} dataKey="value" nameKey="name" innerRadius={40} outerRadius={56} paddingAngle={holdMix.length > 1 ? 3 : 0} cornerRadius={4} strokeWidth={0}>
                            {holdMix.map((x) => <Cell key={x.name} fill={x.color} />)}
                          </Pie>
                          <RTooltip content={<ChartTooltip P={P} fontScale={fontScale} />} />
                        </PieChart>
                      </ResponsiveContainer>
                      <Box sx={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
                        <Typography sx={{ fontSize: 22 * fontScale, fontWeight: 750, lineHeight: 1, letterSpacing: '-.02em' }}>{holdTotal}</Typography>
                        <Typography sx={{ fontSize: 10.5 * fontScale, color: 'text.secondary', mt: 0.25 }}>holds</Typography>
                      </Box>
                    </Box>
                    <Stack spacing={0.25} sx={{ flex: 1, minWidth: 0 }}>
                      {holdMix.map((x) => (
                        <ButtonBase
                          key={x.name}
                          onClick={() => nav(HOLD_ROUTES[x.name] || holdWorkspace.to)}
                          sx={{ ...P.focus, borderRadius: '8px', px: 1, py: 0.75, justifyContent: 'flex-start', gap: 1, width: '100%', '&:hover': { bgcolor: P.subtle } }}
                        >
                          <Box sx={{ width: 8, height: 8, borderRadius: '3px', bgcolor: x.color, flexShrink: 0 }} />
                          <Typography sx={{ fontSize: 12.5 * fontScale, color: 'text.secondary', flex: 1, textAlign: 'left' }} noWrap>{x.name}</Typography>
                          <Typography sx={{ fontSize: 13 * fontScale, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{x.value}</Typography>
                        </ButtonBase>
                      ))}
                    </Stack>
                  </Stack>
                ) : (
                  <EmptyState P={P} fontScale={fontScale}
                    color={readinessPending ? P.tone('info') : P.tone('success')} pulse={readinessPending}
                    icon={readinessPending ? RefreshRoundedIcon : CheckCircleRoundedIcon}
                    text={readinessPending ? 'Checking every truck for holds…' : 'No active holds'} />
                )}
              </Card>
            </Stack>
          </Box>
        </>
      )}

      {group && companyList.length > 0 && (
        <Card P={P} sx={{ overflow: 'hidden', mb: 2 }}>
          <CardHeader P={P} fontScale={fontScale} title="Company comparison" hint="Select a company to focus the dashboard on it"
            action={<Pill P={P} fontScale={fontScale} color={P.navy}>{companyList.length} active</Pill>} />
          <Stack divider={<Box sx={{ borderTop: `1px solid ${P.border}` }} />} sx={{ borderTop: `1px solid ${P.border}` }}>
            {companyList.map((row) => <CompanyRow key={row.company.id} row={row} onFocus={focusCompany} P={P} fontScale={fontScale} />)}
          </Stack>
        </Card>
      )}

      <Typography sx={{ fontSize: 11 * fontScale, color: 'text.secondary', textAlign: 'center', mt: 1, opacity: 0.8 }}>
        Company-scoped visibility. Viewing a record does not grant approval or payment authority.
      </Typography>
    </Box>
  );
}
