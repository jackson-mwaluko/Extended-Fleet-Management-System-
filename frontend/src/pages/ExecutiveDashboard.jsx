import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Avatar, Box, Button, ButtonBase, Chip, IconButton, Stack, Tooltip, Typography, alpha, useTheme,
} from '@mui/material';
import { useNavigate } from 'react-router-dom';
import {
  ResponsiveContainer, PieChart, Pie, Cell, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as RTooltip,
} from 'recharts';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import ApartmentRoundedIcon from '@mui/icons-material/ApartmentRounded';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import BuildRoundedIcon from '@mui/icons-material/BuildRounded';
import VerifiedUserRoundedIcon from '@mui/icons-material/VerifiedUserRounded';
import HealthAndSafetyRoundedIcon from '@mui/icons-material/HealthAndSafetyRounded';
import DnsRoundedIcon from '@mui/icons-material/DnsRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { api, setActingCompany } from '../api/client.js';
import { useApiData } from '../api/useApiData.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useColorMode } from '../context/ColorModeContext.jsx';
import { moduleForPath } from '../utils/moduleAccess.js';
import { prefetchRoute } from '../utils/prefetchRoute.js';
import { useNavigationExperience } from '../utils/navigationExperience.js';

/* ============================================================================
   MS · Executive Dashboard — compact neutral surfaces, data-linked actions.
   ========================================================================== */

const HOLD_ROUTES = {
  Workshop: '/workshop',
  Compliance: '/compliance',
  SHEQ: '/sheq/desk',
  Driver: '/fleet/operations-control-tower',
  ICT: '/ict/issues',
};

const statusTone = (status) => status === 'critical' ? 'error' : status === 'warning' ? 'warning' : status === 'approval' ? 'info' : 'success';
const safeDate = (d) => { try { return new Date(d).toLocaleString(); } catch { return ''; } };
const pad2 = (n) => String(n).padStart(2, '0');

const MODULE_ICONS = { fleet: LocalShippingRoundedIcon, workshop: BuildRoundedIcon, compliance: VerifiedUserRoundedIcon, sheq: HealthAndSafetyRoundedIcon, ict: DnsRoundedIcon };

/* -------------------------- theme-derived tokens -------------------------- */

const usePalette = () => {
  const t = useTheme();
  const navy = t.palette.primary.main;
  const navyDark = t.palette.primary.dark || t.palette.primary.main;
  const gold = t.palette.secondary.main;
  return {
    t, navy, navyDark, gold,
    text: t.palette.text.primary,
    textDim: t.palette.text.secondary,
    textFaint: alpha(t.palette.text.primary, 0.45),
    page: t.palette.mode === 'dark' ? t.palette.background.default : '#F6F7FB',
    border: alpha(t.palette.text.primary, 0.08),
    track: alpha(t.palette.text.primary, 0.07),
    tone: (name) => t.palette[name]?.main || t.palette.info.main,
    radius: t.fleetops?.radius?.md || 12,
    softCard: {
      bgcolor: t.palette.background.paper,
      border: `1px solid ${alpha(t.palette.text.primary, 0.08)}`,
      borderRadius: `${t.fleetops?.radius?.md || 12}px`,
      boxShadow: `0 1px 2px ${alpha(navyDark, 0.04)}`,
    },
    interactive: (accent) => ({
      cursor: 'pointer',
      transition: 'border-color .15s ease, box-shadow .15s ease, transform .15s ease',
      '&:hover': {
        borderColor: alpha(accent || navy, 0.35),
        boxShadow: `0 4px 14px -6px ${alpha(navyDark, 0.18)}`,
        transform: 'translateY(-1px)',
      },
      '&:focus-visible': { outline: `2px solid ${alpha(navy, 0.35)}`, outlineOffset: 2 },
    }),
  };
};

const chipSx = (P, color, active) => ({
  height: 24, fontWeight: 700, fontSize: 11, letterSpacing: '.02em',
  color: active ? '#fff' : color, bgcolor: active ? color : alpha(color, 0.12),
  border: '1px solid', borderColor: active ? color : alpha(color, 0.3),
  '& .MuiChip-icon': { color: active ? '#fff' : color },
});

const rowSx = (P) => ({
  cursor: 'pointer', borderRadius: 2.5, transition: 'background-color .12s ease, transform .12s ease',
  '&:hover': { bgcolor: alpha(P.navy, 0.05) },
  '&:focus-visible': { outline: `3px solid ${alpha(P.navy, 0.28)}`, outlineOffset: 1 },
});

/* ------------------------------- primitives -------------------------------- */

function StatusDot({ color, pulse, sx }) {
  return (
    <Box sx={{ position: 'relative', width: 8, height: 8, flexShrink: 0, ...sx }}>
      <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: color }} />
      {pulse && <Box sx={{ position: 'absolute', inset: 0, borderRadius: '50%', bgcolor: color, animation: 'fleetopsPulse 1.8s ease-out infinite' }} />}
    </Box>
  );
}

function LiveClock({ light, fontScale }) {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const id = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(id); }, []);
  return (
    <Typography sx={{ fontVariantNumeric: 'tabular-nums', fontSize: 12 * (fontScale || 1), fontWeight: 700, color: light ? '#fff' : 'inherit', opacity: light ? 0.9 : 1 }}>
      {pad2(now.getHours())}:{pad2(now.getMinutes())}:{pad2(now.getSeconds())}
    </Typography>
  );
}

function StatTile({ icon: Icon, label, value, tone, to, onGo, P, delay = 0, fontScale }) {
  const color = P.tone(tone || 'info');
  const clickable = !!to;
  return (
    <Box
      component={clickable ? 'button' : 'div'}
      type={clickable ? 'button' : undefined}
      onClick={clickable ? () => { prefetchRoute(to); onGo(to); } : undefined}
      onPointerEnter={clickable ? () => prefetchRoute(to) : undefined}
      sx={{
        ...P.softCard,
        ...(clickable ? P.interactive(color) : {}),
        p: 1.5,
        flex: 1,
        minWidth: 0,
        textAlign: 'left',
        color: 'inherit',
        font: 'inherit',
        borderLeft: `3px solid ${color}`,
        animation: 'fleetopsFadeUp .35s ease both',
        animationDelay: `${delay}ms`,
      }}
    >
      <Stack direction="row" spacing={1.1} alignItems="center" justifyContent="space-between">
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 18 * fontScale, fontWeight: 800, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>{value ?? '—'}</Typography>
          <Typography sx={{ fontSize: 10.5 * fontScale, color: 'text.secondary', fontWeight: 600, mt: 0.15, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</Typography>
        </Box>
        <Avatar sx={{ bgcolor: alpha(color, 0.12), color, width: 32, height: 32, flexShrink: 0 }}>
          <Icon sx={{ fontSize: 17 }} />
        </Avatar>
      </Stack>
      {clickable && (
        <Stack direction="row" alignItems="center" spacing={0.3} sx={{ mt: 0.75, color: 'text.secondary', fontSize: 10 * fontScale, fontWeight: 650 }}>
          View detail <ChevronRightRoundedIcon sx={{ fontSize: 14 }} />
        </Stack>
      )}
    </Box>
  );
}

function MiniMetric({ label, value, tone, P, fontScale, onClick }) {
  const color = tone === 'danger' ? P.tone('error') : tone === 'warn' ? P.tone('warning') : 'text.primary';
  const interactive = !!onClick;
  return (
    <Box
      component={interactive ? 'button' : 'div'}
      type={interactive ? 'button' : undefined}
      onClick={onClick}
      sx={{
        flex: 1, minWidth: 0, textAlign: 'left', color: 'inherit', font: 'inherit', bgcolor: 'transparent', border: 0, p: 0.5, m: -0.5, borderRadius: 1.5,
        ...(interactive ? { cursor: 'pointer', '&:hover': { bgcolor: alpha(P.navy, 0.05) } } : {}),
      }}
    >
      <Typography sx={{ fontSize: 9 * fontScale, color: 'text.secondary', fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</Typography>
      <Typography sx={{ fontSize: 13.5 * fontScale, fontWeight: 800, color, mt: 0.1, fontVariantNumeric: 'tabular-nums' }}>{value ?? '—'}</Typography>
    </Box>
  );
}

function ModuleCard({ cfgKey, title, subtitle, health, metrics, to, nav, P, delay = 0, fontScale }) {
  const Icon = MODULE_ICONS[cfgKey] || ApartmentRoundedIcon;
  const toneName = Number.isFinite(health) ? (health >= 90 ? 'success' : health >= 75 ? 'warning' : 'error') : 'info';
  const color = P.tone(toneName);
  const hot = metrics.some((m) => m.tone === 'danger' || m.tone === 'warn');
  return (
    <Box
      component="button"
      type="button"
      onClick={() => { prefetchRoute(to); nav(to); }}
      onPointerEnter={() => prefetchRoute(to)}
      sx={{
        ...P.softCard,
        ...P.interactive(color),
        p: 1.6,
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        width: '100%',
        textAlign: 'left',
        color: 'inherit',
        font: 'inherit',
        animation: 'fleetopsFadeUp .35s ease both',
        animationDelay: `${delay}ms`,
      }}
    >
      <Stack direction="row" spacing={1.1} alignItems="flex-start" justifyContent="space-between">
        <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
          <Avatar sx={{ bgcolor: alpha(color, 0.12), color, width: 34, height: 34 }}><Icon sx={{ fontSize: 17 }} /></Avatar>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: 13 * fontScale, fontWeight: 800, lineHeight: 1.2 }}>{title}</Typography>
            <Typography sx={{ fontSize: 10.5 * fontScale, color: 'text.secondary', mt: 0.1 }} noWrap>{subtitle}</Typography>
          </Box>
        </Stack>
        {Number.isFinite(health) && (
          <Chip size="small" label={`${health}%`} sx={{ ...chipSx(P, color, hot), height: 22, flexShrink: 0 }} />
        )}
      </Stack>

      {Number.isFinite(health) && (
        <Box sx={{ height: 4, bgcolor: P.track, borderRadius: 2, mt: 1.1, overflow: 'hidden' }}>
          <Box sx={{ height: '100%', width: `${Math.max(2, Math.min(100, health))}%`, bgcolor: color, borderRadius: 2, transition: 'width .4s ease' }} />
        </Box>
      )}

      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 0.5, mt: 1.1, p: 1, borderRadius: 1.5, bgcolor: alpha(P.navy, 0.03), border: `1px solid ${P.border}` }}>
        {metrics.map((mtr) => (
          <MiniMetric
            key={mtr.label}
            {...mtr}
            P={P}
            fontScale={fontScale}
            onClick={(e) => { e.stopPropagation(); prefetchRoute(to); nav(to); }}
          />
        ))}
      </Box>
    </Box>
  );
}

function ExceptionRow({ item, nav, P, fontScale }) {
  const color = P.tone(statusTone(item.severity));
  return (
    <Stack
      component="button" type="button"
      direction="row" alignItems="center" spacing={1.4} onClick={() => nav(item.to)}
      sx={{ ...rowSx(P), px: 1.4, py: 1.1, width: '100%', border: 0, color: 'inherit', font: 'inherit', textAlign: 'left', bgcolor: 'transparent' }}
    >
      <StatusDot color={color} pulse={item.severity === 'critical'} />
      <Typography sx={{ fontSize: 13.5 * (fontScale || 1), flex: 1, minWidth: 0, fontWeight: 500 }} noWrap>{item.label}</Typography>
      <Chip size="small" label={item.value} sx={chipSx(P, color, false)} />
      <ChevronRightRoundedIcon sx={{ fontSize: 18 * (fontScale || 1), color: 'text.disabled' }} />
    </Stack>
  );
}

function CompanyRow({ row, onFocus, P, fontScale }) {
  const toneName = row.healthScore >= 90 ? 'success' : row.healthScore >= 75 ? 'warning' : 'error';
  const color = P.tone(toneName);
  return (
    <Box component="button" type="button" onClick={() => onFocus(row.company.id)} sx={{ ...rowSx(P), px: 1.4, py: 1.2, width: '100%', border: 0, color: 'inherit', font: 'inherit', textAlign: 'left', bgcolor: 'transparent' }}>
      <Stack direction="row" alignItems="center" spacing={1.4}>
        <Avatar sx={{ width: 30, height: 30, fontSize: 11.5 * (fontScale || 1), fontWeight: 800, bgcolor: alpha(P.gold, 0.16), color: '#8a6d00' }}>
          {String(row.company.shortName || row.company.code || row.company.name).slice(0, 3).toUpperCase()}
        </Avatar>
        <Typography sx={{ fontSize: 13.5 * (fontScale || 1), fontWeight: 700, flex: 1, minWidth: 0 }} noWrap>{row.company.name}</Typography>
        <Typography sx={{ fontSize: 15.5 * (fontScale || 1), fontWeight: 800, color, width: 46, textAlign: 'right' }}>{row.healthScore}%</Typography>
      </Stack>
      <Box sx={{ height: 5, bgcolor: P.track, borderRadius: 3, mt: .9, mb: 1, overflow: 'hidden' }}>
        <Box sx={{ height: '100%', width: `${row.healthScore}%`, bgcolor: color, borderRadius: 3 }} />
      </Box>
      <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap sx={{ pl: '44px' }}>
        <Typography sx={{ fontSize: 11 * (fontScale || 1), color: 'text.secondary' }}>Ready <Box component="span" sx={{ fontWeight: 700, color: 'text.primary' }}>{row.readinessPercent}%</Box></Typography>
        <Typography sx={{ fontSize: 11 * (fontScale || 1), color: 'text.secondary' }}>Compliance <Box component="span" sx={{ fontWeight: 700, color: 'text.primary' }}>{row.compliancePercent}%</Box></Typography>
        <Typography sx={{ fontSize: 11 * (fontScale || 1), color: 'text.secondary' }}>Holds <Box component="span" sx={{ fontWeight: 700, color: row.holds ? P.tone('error') : 'text.primary' }}>{row.holds}</Box></Typography>
        <Typography sx={{ fontSize: 11 * (fontScale || 1), color: 'text.secondary' }}>Delayed <Box component="span" sx={{ fontWeight: 700, color: 'text.primary' }}>{row.delayedTrips}</Box></Typography>
      </Stack>
    </Box>
  );
}

function AttentionStrip({ items, nav, P, fontScale }) {
  const clear = !items.length;
  return (
    <Box sx={{ ...P.softCard, mb: 1.5, p: 1, overflow: 'hidden' }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={0.75} alignItems={{ sm: 'center' }}>
        <Stack direction="row" spacing={0.6} alignItems="center" sx={{ px: 0.5, minWidth: 118, flexShrink: 0 }}>
          <StatusDot color={clear ? P.tone('success') : P.tone('warning')} pulse={items.some((item) => item.severity === 'critical')} />
          <Typography sx={{ fontSize: 10 * fontScale, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: 'text.secondary' }}>
            Signals
          </Typography>
        </Stack>
        <Stack direction="row" spacing={0.6} sx={{ minWidth: 0, overflowX: 'auto', pb: 0.15, flex: 1 }}>
          {clear ? (
            <Typography sx={{ px: 0.5, py: 0.5, fontSize: 11.5 * fontScale, color: 'text.secondary', fontWeight: 600 }}>No priority exceptions right now.</Typography>
          ) : items.slice(0, 6).map((item) => {
            const color = P.tone(statusTone(item.severity));
            return (
              <ButtonBase
                key={item.key}
                onClick={() => nav(item.to)}
                sx={{
                  flexShrink: 0, borderRadius: 1.5, px: 1, py: 0.55, gap: 0.5, textAlign: 'left',
                  border: `1px solid ${P.border}`, bgcolor: alpha(color, 0.06),
                  transition: 'border-color .12s ease, bgcolor .12s ease',
                  '&:hover': { borderColor: alpha(color, 0.4), bgcolor: alpha(color, 0.12) },
                }}
              >
                <StatusDot color={color} />
                <Typography sx={{ maxWidth: 220, fontSize: 11 * fontScale, fontWeight: 650 }} noWrap>{item.label}</Typography>
                {item.value !== undefined && <Chip size="small" label={item.value} sx={{ ...chipSx(P, color, false), height: 20 }} />}
              </ButtonBase>
            );
          })}
        </Stack>
      </Stack>
    </Box>
  );
}

function PanelHeader({ title, hint, actionLabel, onAction, P, fontScale }) {
  return (
    <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 1 }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 12.5 * fontScale, fontWeight: 800, color: 'text.primary' }}>{title}</Typography>
        {hint && <Typography sx={{ fontSize: 10.5 * fontScale, color: 'text.secondary', mt: 0.1 }}>{hint}</Typography>}
      </Box>
      {actionLabel && onAction && (
        <Button size="small" onClick={onAction} sx={{ textTransform: 'none', fontWeight: 700, fontSize: 11 * fontScale, minWidth: 0, px: 1 }}>
          {actionLabel}
        </Button>
      )}
    </Stack>
  );
}

function ChartTooltip({ active, payload, label, P, fontScale }) {
  if (!active || !payload?.length) return null;
  return (
    <Box sx={{ bgcolor: P.t.palette.background.paper, border: `1px solid ${P.border}`, borderRadius: 2, px: 1.4, py: 1, boxShadow: `0 8px 24px -8px ${alpha(P.navyDark, 0.4)}` }}>
      {label && <Typography sx={{ fontSize: 11.5 * (fontScale || 1), fontWeight: 700, mb: .3 }}>{label}</Typography>}
      {payload.map((p) => (
        <Stack key={p.dataKey || p.name} direction="row" spacing={1} alignItems="center">
          <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: p.color || p.fill }} />
          <Typography sx={{ fontSize: 12 * (fontScale || 1), color: 'text.secondary' }}>{p.name}: <Box component="span" sx={{ fontWeight: 700, color: 'text.primary' }}>{p.value}</Box></Typography>
        </Stack>
      ))}
    </Box>
  );
}

// Mirrors the final layout, preventing visual jumps while the dashboard's
// operational aggregates are being prepared.
function DashboardShimmer({ P, fontScale }) {
  const shimmer = {
    '@keyframes dashboardShimmer': { '0%': { backgroundPosition: '200% 0' }, '100%': { backgroundPosition: '-200% 0' } },
    background: `linear-gradient(90deg, ${alpha(P.t.palette.text.primary, 0.035)} 25%, ${alpha(P.t.palette.text.primary, 0.09)} 45%, ${alpha(P.t.palette.text.primary, 0.035)} 65%)`,
    backgroundSize: '200% 100%', animation: 'dashboardShimmer 1.45s ease-in-out infinite',
  };
  const Line = ({ width = '100%', height = 12 }) => <Box sx={{ ...shimmer, width, height, borderRadius: 1 }} />;
  const Surface = ({ children, sx = {} }) => <Box sx={{ ...P.softCard, ...sx }}>{children}</Box>;
  return <Box aria-label="Loading executive dashboard" aria-busy="true">
    <Surface sx={{ px: { xs: 1.5, md: 2 }, py: 1.1, mb: 1.5, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><Line width={150} height={18} /><Stack direction="row" spacing={0.75}><Line width={70} height={20} /><Line width={30} height={30} /></Stack></Surface>
    <Surface sx={{ p: 1, mb: 1.5, display: 'flex', gap: 1, alignItems: 'center' }}><Line width={70} height={18} /><Line width={180} height={28} /><Line width={140} height={28} /></Surface>
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1, mb: 1.5 }}>{[0, 1, 2, 3].map((key) => <Surface key={key} sx={{ p: 1.5, minHeight: 88 }}><Line width="40%" height={10} /><Box sx={{ mt: 1 }}><Line width="62%" height={26} /></Box><Box sx={{ mt: 1 }}><Line width="78%" height={10} /></Box></Surface>)}</Box>
    <Line width={68} height={10} />
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: 'repeat(3, 1fr)' }, gap: 1, mt: 0.75, mb: 1.5 }}>{[0, 1, 2, 3, 4, 5].map((key) => <Surface key={key} sx={{ p: 1.6, minHeight: 152 }}><Stack direction="row" justifyContent="space-between" alignItems="center"><Stack direction="row" spacing={1}><Box sx={{ ...shimmer, width: 34, height: 34, borderRadius: '50%' }} /><Box><Line width={110} height={12} /><Box sx={{ mt: 0.6 }}><Line width={150} height={9} /></Box></Box></Stack><Line width={36} height={22} /></Stack><Box sx={{ mt: 1.4 }}><Line height={5} /></Box><Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1, mt: 1.25 }}><Line height={26} /><Line height={26} /><Line height={26} /><Line height={26} /></Box></Surface>)}</Box>
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1.3fr 1fr' }, gap: 1 }}><Surface sx={{ p: 1.6, height: 220 }}><Line width={120} height={13} /><Box sx={{ display: 'flex', alignItems: 'end', gap: 1, height: 155, mt: 1 }}>{[38, 74, 52, 94, 66, 84].map((height, key) => <Box key={key} sx={{ ...shimmer, flex: 1, height: `${height}%`, borderRadius: '5px 5px 0 0' }} />)}</Box></Surface><Surface sx={{ p: 1.6, height: 220 }}><Line width={100} height={13} /><Stack spacing={1.2} sx={{ mt: 2 }}>{[0, 1, 2, 3].map((key) => <Line key={key} height={22} />)}</Stack></Surface></Box>
    <Typography sx={{ mt: 1.2, color: 'text.secondary', fontSize: 11 * fontScale, fontWeight: 650 }}>Preparing your operational overview...</Typography>
  </Box>;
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
    }}>
      {children}
    </Box>
  );

  if (loading) return shell(<DashboardShimmer P={P} fontScale={fontScale} />);

  if (error || !data) return shell(
    <Box sx={{ ...P.softCard, p: 2.5, borderLeft: `4px solid ${P.tone('error')}` }}>
      <Stack direction="row" alignItems="center" spacing={1.2} justifyContent="space-between" flexWrap="wrap" useFlexGap>
        <Typography sx={{ fontWeight: 700, color: P.tone('error'), fontSize: 14 * fontScale }}>{error || 'No data available.'}</Typography>
        <Button onClick={load} variant="outlined" sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 2.5, fontSize: 13 * fontScale }}>Retry</Button>
      </Stack>
    </Box>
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
        { label: 'Unverif', value: pending(m.compliance?.unverified || 0), tone: (m.compliance?.unverified || 0) > 0 ? 'warn' : undefined },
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

  const healthChartData = moduleConfigs.filter((c) => Number.isFinite(c.health)).map((c) => ({
    name: c.title.split(' ')[0],
    health: c.health,
    fill: c.health >= 90 ? P.tone('success') : c.health >= 75 ? P.tone('warning') : P.tone('error'),
    to: c.to,
  }));
  const companyList = (data.companyComparison || []).slice().sort((a, b) => b.healthScore - a.healthScore);
  const firstExceptionTo = operationalAttention[0]?.to || holdWorkspace.to;

  return shell(
    <Box>
      {/* Compact command bar — neutral surface, no gradient hero */}
      <Box sx={{
        ...P.softCard,
        px: { xs: 1.5, md: 2 },
        py: { xs: 1, md: 1.1 },
        mb: 1.5,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 1.5,
        flexWrap: 'wrap',
      }}>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography sx={{ fontSize: 15 * fontScale, fontWeight: 800, letterSpacing: '-.01em', lineHeight: 1.2, color: 'text.primary' }}>
            {user?.role === 'GCFO' ? 'Financial oversight' : user?.role === 'GCEO' ? 'Business performance & risk' : user?.role === 'GENERAL_MANAGER' ? 'Company operations & performance' : 'Dashboard overview'}
          </Typography>
        </Box>
        <Stack direction="row" spacing={0.75} alignItems="center" flexShrink={0} flexWrap="wrap" useFlexGap>
          <Typography sx={{ fontSize: 10 * fontScale, color: 'text.secondary', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
            Synced {safeDate(data.generatedAt)}
          </Typography>
          <LiveClock fontScale={fontScale * 0.92} />
          {/* "Nominal" would be a claim about holds we cannot make until the
              fleet scan has reported, so it stays neutral until then. */}
          <Chip
            size="small"
            icon={<StatusDot color={readinessPending ? P.tone('info') : operationalNeedsAttention ? P.tone('warning') : P.tone('success')} pulse={readinessPending || operationalNeedsAttention} sx={{ ml: 0.5 }} />}
            label={readinessPending ? 'Checking' : operationalNeedsAttention ? 'Attention' : 'Nominal'}
            sx={chipSx(P, readinessPending ? P.tone('info') : operationalNeedsAttention ? P.tone('warning') : P.tone('success'), false)}
          />
          {group && data?.scope?.label && data.scope.label !== 'All companies' && (
            <Chip size="small" label={data.scope.label} variant="outlined" sx={{ height: 26, fontWeight: 700, fontSize: 11 * fontScale }} />
          )}
          <Tooltip title="Refresh">
            <IconButton size="small" aria-label="Refresh executive dashboard" onClick={load} disabled={refreshing} sx={{ border: `1px solid ${P.border}`, width: 30, height: 30 }}>
              <RefreshRoundedIcon sx={{ fontSize: 16, animation: refreshing ? 'fleetopsSpin 0.9s linear infinite' : 'none' }} />
            </IconButton>
          </Tooltip>
        </Stack>
      </Box>

      {!!executiveLinks.length && <Box sx={{ ...P.softCard, p: 1.5, mb: 1.5 }}>
        <Typography variant="caption" fontWeight={800} color="text.secondary">{user?.role === 'GCFO' ? 'COSTS & FINANCIAL EXPOSURE' : user?.role === 'GENERAL_MANAGER' ? 'COMPANY OPERATIONS' : 'EXECUTIVE OVERSIGHT'}</Typography>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
          {executiveLinks.map(([label, path]) => <Button key={path} size="small" variant="outlined" onClick={() => nav(path)} sx={{ textTransform: 'none' }}>{label}</Button>)}
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>Company-scoped visibility. Viewing a record does not grant approval or payment authority.</Typography>
      </Box>}
      {/* Scannable, keyboard-accessible links to the current operational exceptions. */}
      <AttentionStrip items={operationalAttention.map((a) => ({ ...a, key: a.key }))} nav={nav} P={P} fontScale={fontScale} />

      {!enabledOperationalModules.length ? (
        <Box sx={{ ...P.softCard, p: 3, borderLeft: `4px solid ${P.tone('info')}` }}>
          <Typography sx={{ color: 'text.secondary', fontWeight: 600, fontSize: 14 * fontScale }}>
            No operational modules subscribed — this dashboard is intentionally left clear rather than showing irrelevant Fleet / Workshop / SHEQ data.
          </Typography>
        </Box>
      ) : (
        <>
          {/* Headline KPIs — each opens the relevant workspace */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1, mb: 1.5 }}>
            <StatTile P={P} icon={LocalShippingRoundedIcon} label="Fleet in service" value={h.fleet ?? '—'} tone="info" to="/fleet/operations-control-tower" onGo={nav} delay={0} fontScale={fontScale} />
            <StatTile P={P} icon={VerifiedUserRoundedIcon} label={readinessPending ? 'Overall readiness · calculating' : 'Overall readiness'} value={readinessPending ? '…' : (m.fleet?.readinessPercent != null ? `${m.fleet.readinessPercent}%` : '—')} tone={readinessPending ? 'info' : Number(m.fleet?.readinessPercent) >= 75 ? 'success' : 'warning'} to="/fleet/operations-control-tower" onGo={nav} delay={40} fontScale={fontScale} />
            <StatTile P={P} icon={HealthAndSafetyRoundedIcon} label={readinessPending ? 'Active holds · calculating' : 'Active holds'} value={pending(holdTotal)} tone={readinessPending ? 'info' : holdTotal ? 'error' : 'success'} to={holdWorkspace.to} onGo={nav} delay={80} fontScale={fontScale} />
            <StatTile P={P} icon={BuildRoundedIcon} label="Priority exceptions" value={operationalAttention.length} tone={operationalAttention.length ? 'warning' : 'success'} to={firstExceptionTo} onGo={nav} delay={120} fontScale={fontScale} />
          </Box>

          <Typography sx={{ fontSize: 11 * fontScale, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: 'text.secondary', mb: 0.75 }}>Modules</Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2,1fr)', lg: 'repeat(3,1fr)' }, gap: 1, mb: 1.5 }}>
            {moduleConfigs.map((cfg, i) => <ModuleCard key={cfg.key} cfgKey={cfg.key} {...cfg} nav={nav} P={P} delay={i * 30} fontScale={fontScale} />)}
          </Box>

          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1.3fr 1fr' }, gap: 1, mb: 1.5 }}>
            <Box sx={{ ...P.softCard, p: 1.6 }}>
              <PanelHeader title="Module health" hint="Tap a bar to open that module" P={P} fontScale={fontScale} />
              {healthChartData.length ? (
                <Box sx={{ width: '100%', height: 180 }}>
                  <ResponsiveContainer>
                    <BarChart data={healthChartData} margin={{ top: 4, right: 8, left: -18, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke={P.border} />
                      <XAxis dataKey="name" tick={{ fontSize: 11 * fontScale, fill: P.textDim }} axisLine={{ stroke: P.border }} tickLine={false} />
                      <YAxis domain={[0, 100]} tick={{ fontSize: 10 * fontScale, fill: P.textDim }} axisLine={false} tickLine={false} width={28} />
                      <RTooltip content={<ChartTooltip P={P} fontScale={fontScale} />} cursor={{ fill: alpha(P.navy, 0.05) }} />
                      <Bar
                        dataKey="health"
                        name="Health %"
                        radius={[6, 6, 0, 0]}
                        maxBarSize={36}
                        cursor="pointer"
                        onClick={(entry) => entry?.to && nav(entry.to)}
                      >
                        {healthChartData.map((d) => <Cell key={d.name} fill={d.fill} />)}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </Box>
              ) : <Typography sx={{ fontSize: 11.5 * fontScale, color: 'text.secondary', py: 3, textAlign: 'center' }}>No module health data yet.</Typography>}
            </Box>

            <Box sx={{ ...P.softCard, p: 1.6 }}>
              <PanelHeader title="Hold mix" hint="Where pressure is coming from" actionLabel={`${holdWorkspace.label} →`} onAction={() => nav(holdWorkspace.to)} P={P} fontScale={fontScale} />
              {holdMix.length ? (
                <Stack direction="row" alignItems="center" spacing={1.2}>
                  <Box sx={{ width: 120, height: 120, position: 'relative', flexShrink: 0 }}>
                    <ResponsiveContainer>
                      <PieChart>
                        <Pie data={holdMix} dataKey="value" nameKey="name" innerRadius={36} outerRadius={54} paddingAngle={3} strokeWidth={0}>
                          {holdMix.map((x) => <Cell key={x.name} fill={x.color} />)}
                        </Pie>
                        <RTooltip content={<ChartTooltip P={P} fontScale={fontScale} />} />
                      </PieChart>
                    </ResponsiveContainer>
                    <Box sx={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
                      <Typography sx={{ fontSize: 18 * fontScale, fontWeight: 900, lineHeight: 1 }}>{holdTotal}</Typography>
                      <Typography sx={{ fontSize: 9 * fontScale, color: 'text.secondary', fontWeight: 700 }}>holds</Typography>
                    </Box>
                  </Box>
                  <Stack spacing={0.5} sx={{ flex: 1, minWidth: 0 }}>
                    {holdMix.map((x) => (
                      <ButtonBase
                        key={x.name}
                        onClick={() => nav(HOLD_ROUTES[x.name] || holdWorkspace.to)}
                        sx={{ borderRadius: 1.5, px: 0.75, py: 0.45, justifyContent: 'flex-start', gap: 0.75, width: '100%', '&:hover': { bgcolor: alpha(x.color, 0.08) } }}
                      >
                        <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: x.color, flexShrink: 0 }} />
                        <Typography sx={{ fontSize: 11.5 * fontScale, color: 'text.secondary', flex: 1, textAlign: 'left' }} noWrap>{x.name}</Typography>
                        <Typography sx={{ fontSize: 12 * fontScale, fontWeight: 800 }}>{x.value}</Typography>
                        <ChevronRightRoundedIcon sx={{ fontSize: 14, color: 'text.disabled' }} />
                      </ButtonBase>
                    ))}
                  </Stack>
                </Stack>
              ) : (
                <Stack alignItems="center" justifyContent="center" sx={{ py: 2.5 }}>
                  <StatusDot color={readinessPending ? P.tone('info') : P.tone('success')} pulse={readinessPending} />
                  <Typography sx={{ fontSize: 11.5 * fontScale, color: 'text.secondary', mt: 0.8, fontWeight: 600 }}>
                    {readinessPending ? 'Checking every truck for holds…' : 'No active holds'}
                  </Typography>
                </Stack>
              )}
            </Box>
          </Box>

          <Box sx={{ ...P.softCard, mb: 1.5, overflow: 'hidden' }}>
            <Box sx={{ px: 1.6, py: 1.2, borderBottom: `1px solid ${P.border}` }}>
              <Typography sx={{ fontSize: 12.5 * fontScale, fontWeight: 800 }}>Priority exceptions</Typography>
              <Typography sx={{ fontSize: 10.5 * fontScale, color: 'text.secondary', mt: 0.1 }}>Click any row to investigate</Typography>
            </Box>
            <Stack sx={{ p: 0.75 }} divider={<Box sx={{ borderBottom: `1px solid ${P.border}`, mx: 1 }} />}>
              {operationalAttention.length
                ? operationalAttention.map((a) => <ExceptionRow key={a.key} item={a} nav={nav} P={P} fontScale={fontScale} />)
                : <Stack alignItems="center" justifyContent="center" sx={{ py: 2.5 }}>
                    <StatusDot color={P.tone('success')} />
                    <Typography sx={{ fontSize: 11.5 * fontScale, color: 'text.secondary', mt: 0.8, fontWeight: 600 }}>All clear</Typography>
                  </Stack>}
            </Stack>
          </Box>
        </>
      )}

      {group && companyList.length > 0 && (
        <Box sx={{ ...P.softCard, overflow: 'hidden' }}>
          <Box sx={{ px: 1.6, py: 1.2, borderBottom: `1px solid ${P.border}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <Typography sx={{ fontSize: 12.5 * fontScale, fontWeight: 800 }}>Company comparison</Typography>
            <Chip size="small" label={`${companyList.length} active`} sx={{ ...chipSx(P, P.navy, false), height: 22 }} />
          </Box>
          <Stack divider={<Box sx={{ borderBottom: `1px solid ${P.border}`, mx: 1 }} />}>
            {companyList.map((row) => <CompanyRow key={row.company.id} row={row} onFocus={focusCompany} P={P} fontScale={fontScale} />)}
          </Stack>
        </Box>
      )}
    </Box>
  );
}
