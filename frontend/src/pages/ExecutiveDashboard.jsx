import { useEffect, useMemo, useRef } from 'react';
import { Box, Button, ButtonBase, IconButton, Stack, Tooltip, Typography, alpha } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import BuildRoundedIcon from '@mui/icons-material/BuildRounded';
import VerifiedUserRoundedIcon from '@mui/icons-material/VerifiedUserRounded';
import HealthAndSafetyRoundedIcon from '@mui/icons-material/HealthAndSafetyRounded';
import DnsRoundedIcon from '@mui/icons-material/DnsRounded';
import PanToolRoundedIcon from '@mui/icons-material/PanToolRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import FactCheckRoundedIcon from '@mui/icons-material/FactCheckRounded';
import ArrowOutwardRoundedIcon from '@mui/icons-material/ArrowOutwardRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded';
import RouteRoundedIcon from '@mui/icons-material/RouteRounded';
import NotificationsActiveRoundedIcon from '@mui/icons-material/NotificationsActiveRounded';
import ApartmentRoundedIcon from '@mui/icons-material/ApartmentRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { api, setActingCompany } from '../api/client.js';
import { useApiData } from '../api/useApiData.js';
import { useAuth } from '../context/AuthContext.jsx';
import { moduleForPath } from '../utils/moduleAccess.js';
import { prefetchRoute } from '../utils/prefetchRoute.js';
import { useNavigationExperience } from '../utils/navigationExperience.js';
import {
  Deck, DeckShimmer, Glass, MixBar, Monogram, Ring, SignalButton, healthTone, useDeck,
} from '../components/dashboard/commandUi.jsx';
import { FigureTile, SoftPill } from '../components/dashboard/FigureTile.jsx';
import { useBrand } from '../theme/brand.js';
import FleetStatusBoard, { useFleetStatus } from '../components/dashboard/FleetStatusBoard.jsx';

const MODULE_ICONS = {
  fleet: LocalShippingRoundedIcon,
  workshop: BuildRoundedIcon,
  compliance: VerifiedUserRoundedIcon,
  sheq: HealthAndSafetyRoundedIcon,
  ict: DnsRoundedIcon,
};
// What a module is, not how it is doing: these stay the same whatever the brand colour.
const MODULE_COLORS = { workshop: '#d97706', compliance: '#0891b2', sheq: '#16a34a', ict: '#7c3aed' };
const GREEN = '#16a34a';
const AMBER = '#d97706';
const RED = '#dc2626';
const cardSx = { borderRadius: '22px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)' };

const ROLE_COPY = {
  SUPER_ADMIN: { kicker: 'Super Admin  ·  Platform command', spotlight: 'Platform posture' },
  GCEO: { kicker: 'Group CEO  ·  Business performance & risk', spotlight: 'Group posture' },
  GENERAL_MANAGER: { kicker: 'General Manager  ·  Company operations', spotlight: 'Today on the road' },
};

function greetingFor(date = new Date()) {
  const hour = date.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export default function ExecutiveDashboard() {
  const d = useDeck();
  const B = useBrand();
  const navigate = useNavigate();
  const { user, moduleVisibility: subscriptions } = useAuth();
  const { filteredNav } = useNavigationExperience();
  const accessiblePaths = new Set(filteredNav.flatMap((entry) => {
    const items = entry.group ? entry.children.flatMap((section) => section.items) : entry.items;
    return items.flatMap((item) => [item, ...(item.inside || [])]).map((item) => item.path.split('?')[0]);
  }));
  const canOpen = (path) => accessiblePaths.has(String(path || '').split('?')[0]);
  const preferredPath = (path) => (canOpen(path) ? path : ({ fleet: '/fleet', ict: '/ict', sheq: '/sheq', workshop: '/workshop', compliance: '/compliance' }[moduleForPath(path)] || '/'));
  const nav = (path) => {
    const target = preferredPath(path);
    if (canOpen(target)) navigate(target);
  };
  const moduleVisibility = Object.fromEntries(['fleet', 'workshop', 'compliance', 'sheq', 'ict'].map((key) => [key, subscriptions?.[key] !== false && canOpen(`/${key}`)]));

  const { data, loading, refreshing, error, refresh, merge } = useApiData('/dashboard/executive');
  const fleetStatus = useFleetStatus();
  const ft = fleetStatus.data?.totals;
  const readinessPending = !!data?.readinessPending;
  const load = () => {
    fleetStatus.refresh({ fresh: 1 });
    return refresh({ fresh: 1, includeReadiness: 'true', ...(data?.roleView === 'GROUP_EXECUTIVE' ? { includeCompanyComparison: 'true' } : {}) });
  };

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

  const pending = (value) => (readinessPending ? '…' : value);
  const group = data?.roleView === 'GROUP_EXECUTIVE';
  const h = data?.headline || {};
  const m = data?.modules || {};
  const attention = data?.attention || [];
  const operationalAttention = attention.filter((item) => ['criticalExceptions', 'borderDelays', 'fuelExceptions', 'workshopReleases', 'documents30', 'ictTracking'].includes(item.key)
    && !(readinessPending && item.key === 'documents30')
    && moduleVisibility?.[moduleForPath(item.to)] !== false && canOpen(item.to));
  const holdMix = useMemo(() => [
    moduleVisibility?.workshop !== false && { key: 'workshop', name: 'Workshop', value: Number(h.workshopHold || 0), color: d.tone('warning') },
    moduleVisibility?.compliance !== false && { key: 'compliance', name: 'Compliance', value: Number(h.complianceHold || 0), color: d.tone('error') },
    moduleVisibility?.sheq !== false && { key: 'sheq', name: 'SHEQ', value: Number(h.sheqHold || 0), color: d.gold },
    moduleVisibility?.fleet !== false && { key: 'driver', name: 'Driver', value: Number(h.driverHold || 0), color: d.tone('info') },
    moduleVisibility?.ict !== false && { key: 'ict', name: 'ICT', value: Number(h.ictHold || 0), color: d.navy },
  ].filter((item) => item && item.value > 0), [h, moduleVisibility, d]);
  const holdTotal = holdMix.reduce((sum, item) => sum + item.value, 0);
  const enabledOperationalModules = ['fleet', 'workshop', 'compliance', 'sheq', 'ict'].filter((key) => moduleVisibility?.[key] !== false);
  const holdWorkspace = moduleVisibility?.fleet !== false
    ? { label: 'Fleet tower', to: '/fleet/operations-control-tower' }
    : moduleVisibility?.compliance !== false
      ? { label: 'Compliance', to: '/compliance' }
      : moduleVisibility?.workshop !== false
        ? { label: 'Workshop', to: '/workshop' }
        : moduleVisibility?.sheq !== false
          ? { label: 'SHEQ', to: '/sheq' }
          : { label: 'ICT', to: '/ict' };
  const operationalNeedsAttention = holdMix.some((item) => item.value > 0) || operationalAttention.some((item) => ['critical', 'warning'].includes(item.severity));
  const attentionSorted = useMemo(() => {
    const rank = { critical: 0, warning: 1, info: 2, approval: 2 };
    return operationalAttention.slice().sort((a, b) => (rank[a.severity] ?? 3) - (rank[b.severity] ?? 3));
  }, [operationalAttention]);
  const activeExceptions = operationalAttention.filter((item) => ['critical', 'warning'].includes(item.severity)).length;

  const shell = (children) => <Deck label="Executive command">{children}</Deck>;
  if (loading) return shell(<DeckShimmer />);
  if (error || !data) {
    return shell(
      <Glass sx={{ p: 3 }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={2} flexWrap="wrap" useFlexGap>
          <Typography sx={{ fontWeight: 700 }}>{error || 'No data available.'}</Typography>
          <Button onClick={load} variant="contained" disableElevation sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>Retry</Button>
        </Stack>
      </Glass>,
    );
  }

  const moduleConfigs = [
    moduleVisibility?.fleet !== false && {
      key: 'fleet', title: 'Fleet & transport', health: ft ? ft.readyPercent : null, caption: 'ready',
      subtitle: ft ? `${ft.onTrip} on trip · ${ft.notReady} not ready · ${m.fleet?.delayed || 0} delayed` : `${m.fleet?.onTrip || 0} on trip · ${m.fleet?.delayed || 0} delayed`, to: m.fleet?.to || '/fleet/operations-control-tower',
      metrics: [
        { label: 'Total', value: m.fleet?.total || h.fleet || 0 },
        { label: 'Ready', value: ft ? ft.ready : '…' },
        { label: 'Border', value: m.fleet?.borderDelays || 0, tone: (m.fleet?.borderDelays || 0) > 0 ? 'error' : undefined },
        { label: 'Fuel', value: m.fleet?.fuelExceptions || 0, tone: (m.fleet?.fuelExceptions || 0) > 0 ? 'warning' : undefined },
      ],
    },
    moduleVisibility?.workshop !== false && {
      key: 'workshop', title: 'Workshop', health: Math.max(0, 100 - (m.workshop?.openJobs || 0) * 3 - (m.workshop?.safetyCritical || 0) * 12),
      subtitle: `${m.workshop?.openJobs || 0} open · ${m.workshop?.awaitingRelease || 0} awaiting release`, to: m.workshop?.to || '/workshop/issues',
      metrics: [
        { label: 'Holds', value: pending(h.workshopHold || 0), tone: (h.workshopHold || 0) > 0 ? 'warning' : undefined },
        { label: 'Safety', value: m.workshop?.safetyCritical || 0, tone: (m.workshop?.safetyCritical || 0) > 0 ? 'error' : undefined },
        { label: 'Parts', value: m.workshop?.waitingParts || 0, tone: (m.workshop?.waitingParts || 0) > 0 ? 'warning' : undefined },
        { label: 'Release', value: m.workshop?.awaitingRelease || 0 },
      ],
    },
    moduleVisibility?.compliance !== false && {
      key: 'compliance', title: 'Compliance', health: readinessPending ? null : (m.compliance?.compliantPercent ?? 100),
      subtitle: readinessPending ? 'Checking documents across the fleet…' : `${m.compliance?.documents30 || 0} due within 30 days`, to: m.compliance?.to || '/compliance',
      metrics: [
        { label: 'Holds', value: pending(h.complianceHold || 0), tone: (h.complianceHold || 0) > 0 ? 'error' : undefined },
        { label: 'Compliant', value: pending(`${m.compliance?.compliantPercent ?? 100}%`) },
        { label: '≤ 30 days', value: pending(m.compliance?.documents30 || 0), tone: (m.compliance?.documents30 || 0) > 0 ? 'warning' : undefined },
        { label: 'Unverified', value: pending(m.compliance?.unverified || 0), tone: (m.compliance?.unverified || 0) > 0 ? 'warning' : undefined },
      ],
    },
    moduleVisibility?.sheq !== false && {
      key: 'sheq', title: 'SHEQ', health: Math.max(0, 100 - (m.sheq?.criticalOpen || 0) * 18 - (m.sheq?.overdueCapa || 0) * 5),
      subtitle: `${m.sheq?.openCases || 0} open cases · ${m.sheq?.overdueCapa || 0} overdue CAPA`, to: m.sheq?.to || '/sheq/desk',
      metrics: [
        { label: 'Holds', value: pending(h.sheqHold || 0), tone: (h.sheqHold || 0) > 0 ? 'error' : undefined },
        { label: 'Open', value: m.sheq?.openCases || 0 },
        { label: 'Critical', value: m.sheq?.criticalOpen || 0, tone: (m.sheq?.criticalOpen || 0) > 0 ? 'error' : undefined },
        { label: 'CAPA', value: m.sheq?.overdueCapa || 0, tone: (m.sheq?.overdueCapa || 0) > 0 ? 'warning' : undefined },
      ],
    },
    moduleVisibility?.ict !== false && {
      key: 'ict', title: 'ICT & tracking', health: m.ict?.score ?? 100,
      subtitle: `${m.ict?.openIssues || 0} open · tracking ${m.ict?.trackingHealthy || 0}/${m.ict?.trackingTotal || 0}`, to: m.ict?.to || '/ict/issues',
      metrics: [
        { label: 'Holds', value: pending(h.ictHold || 0), tone: (h.ictHold || 0) > 0 ? 'warning' : undefined },
        { label: 'Critical', value: m.ict?.criticalIssues || 0, tone: (m.ict?.criticalIssues || 0) > 0 ? 'error' : undefined },
        { label: 'Assets', value: m.ict?.assetsAttention || 0, tone: (m.ict?.assetsAttention || 0) > 0 ? 'warning' : undefined },
        { label: 'Licences', value: m.ict?.expiringLicenses || 0, tone: (m.ict?.expiringLicenses || 0) > 0 ? 'warning' : undefined },
      ],
    },
  ].filter(Boolean).map((config) => ({ ...config, to: preferredPath(config.to) }));

  const companyList = (data.companyComparison || []).slice().sort((a, b) => b.healthScore - a.healthScore);
  const firstName = String(user?.firstName || user?.name || '').split(' ')[0];
  const copy = ROLE_COPY[user?.role] || { kicker: 'Executive oversight', spotlight: 'Fleet posture' };
  const statusTone = readinessPending ? 'info' : operationalNeedsAttention ? 'warning' : 'success';
  const statusLabel = readinessPending ? 'Scanning' : operationalNeedsAttention ? 'Needs a look' : 'Running smoothly';
  const lede = readinessPending
    ? 'Checking every truck for readiness, documents and holds.'
    : operationalNeedsAttention
      ? `${activeExceptions || 'Some'} signal${activeExceptions === 1 ? '' : 's'} and ${holdTotal} hold${holdTotal === 1 ? '' : 's'} need a decision.`
      : 'The fleet is clear. Readiness, holds and live signals are all in a calm state.';
  const links = ([
    ['Control tower', '/fleet/operations-control-tower'],
    ['Fleet performance', '/fleet/analytics'],
    ['Deliveries', '/fleet/trips?type=cargo'],
    ['Compliance', '/compliance'],
    ['Safety', '/sheq'],
    ['Workshop', '/workshop/analytics'],
  ]).filter(([, path]) => canOpen(path)).map(([label, path]) => ({ label, onClick: () => nav(path) }));

  const focusCompany = (id) => { setActingCompany(id || 'ALL'); window.location.assign('/'); };

  const fleetOn = moduleVisibility?.fleet !== false;
  const fleetTotal = ft?.total ?? m.fleet?.total ?? h.fleet ?? 0;
  const readyCount = ft?.ready ?? m.fleet?.ready ?? h.ready ?? 0;
  const onTripCount = ft?.onTrip ?? m.fleet?.onTrip ?? 0;
  const readyPercent = Number.isFinite(ft?.readyPercent) ? ft.readyPercent : (fleetTotal ? Math.round((readyCount / fleetTotal) * 100) : null);
  const statusColor = { info: '#bfdbfe', warning: '#fde68a', success: '#bbf7d0' }[statusTone];
  const scopeLabel = group ? data.scope?.label : null;
  const updated = data.generatedAt ? new Date(data.generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  const tiles = [
    fleetOn && { key: 'fleet', icon: LocalShippingRoundedIcon, color: B.main, value: fleetTotal, label: 'Trucks in the fleet', to: '/fleet/operations-control-tower' },
    fleetOn && { key: 'ready', icon: TaskAltRoundedIcon, color: GREEN, value: ft || h.ready != null ? readyCount : '…', label: 'Ready to load', to: '/fleet/operations-control-tower' },
    fleetOn && { key: 'trip', icon: RouteRoundedIcon, color: '#0891b2', value: onTripCount, label: 'On trip now', to: '/fleet/trips' },
    { key: 'holds', icon: PanToolRoundedIcon, color: holdTotal ? RED : GREEN, value: pending(holdTotal), label: 'Active holds', to: holdWorkspace.to },
    { key: 'signals', icon: NotificationsActiveRoundedIcon, color: activeExceptions ? AMBER : GREEN, value: activeExceptions, label: 'Signals to look at', to: attentionSorted[0]?.to || holdWorkspace.to },
    moduleVisibility?.compliance !== false && { key: 'docs', icon: VerifiedUserRoundedIcon, color: '#7c3aed', value: pending(`${m.compliance?.compliantPercent ?? 100}%`), label: 'Documents compliant', to: '/compliance' },
  ].filter(Boolean);

  return shell(
    <Box>
      {/* The greeting, on the brand colour, with the posture at a glance */}
      <Box sx={{ position: 'relative', overflow: 'hidden', mb: 2, borderRadius: '26px', color: '#fff', background: B.banner, boxShadow: `0 24px 48px -32px ${B.deep}`, animation: 'deckFade .4s ease both' }}>
        <Box aria-hidden sx={{ position: 'absolute', top: -90, right: -40, width: 300, height: 300, borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,255,255,.22), transparent 65%)' }} />
        <Box aria-hidden sx={{ position: 'absolute', bottom: -110, left: '30%', width: 280, height: 280, borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,255,255,.1), transparent 65%)' }} />
        <Box sx={{ position: 'relative', display: 'grid', gap: { xs: 2, md: 3 }, alignItems: 'center', p: { xs: 2.25, md: 3 }, gridTemplateColumns: { xs: '1fr', md: 'minmax(0,1fr) auto' } }}>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: 12, fontWeight: 800, letterSpacing: '.12em', textTransform: 'uppercase', opacity: 0.85 }}>{copy.kicker}</Typography>
            <Typography component="h1" sx={{ fontSize: { xs: 26, md: 34 }, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.12, mt: 0.4 }}>
              {firstName ? `${greetingFor()}, ${firstName}` : 'Fleet command'}
            </Typography>
            <Typography sx={{ fontSize: 14.5, opacity: 0.92, mt: 0.6, maxWidth: 620 }}>{lede}</Typography>
            <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
              <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.7, px: 1.2, py: 0.45, borderRadius: 99, fontSize: 12.5, fontWeight: 800, bgcolor: 'rgba(255,255,255,.18)', border: '1px solid rgba(255,255,255,.28)' }}>
                <Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: statusColor }} />{statusLabel}
              </Box>
              {scopeLabel && <Box component="span" sx={{ px: 1.2, py: 0.45, borderRadius: 99, fontSize: 12.5, fontWeight: 700, bgcolor: 'rgba(255,255,255,.12)', border: '1px solid rgba(255,255,255,.2)' }}>{scopeLabel}</Box>}
              {updated && <Typography sx={{ fontSize: 12.5, opacity: 0.8 }}>Updated {updated}</Typography>}
              <Tooltip title="Refresh">
                <IconButton onClick={load} disabled={refreshing} size="small" aria-label="Refresh executive dashboard"
                  sx={{ color: '#fff', bgcolor: 'rgba(255,255,255,.14)', '&:hover': { bgcolor: 'rgba(255,255,255,.26)' }, '& svg': refreshing ? { animation: 'deckSpin 1s linear infinite' } : {} }}>
                  <RefreshRoundedIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            </Stack>
            {links.length > 0 && (
              <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1.75 }}>
                {links.map((link) => (
                  <ButtonBase key={link.label} onClick={link.onClick} sx={{ px: 1.4, py: 0.7, borderRadius: 99, fontSize: 13, fontWeight: 800, color: B.main, bgcolor: '#fff', boxShadow: '0 8px 16px -10px rgba(0,0,0,.45)', transition: 'transform .15s ease', '&:hover': { transform: 'translateY(-1px)' }, '&:focus-visible': { outline: '2px solid #fff', outlineOffset: 2 } }}>
                    {link.label}<ArrowOutwardRoundedIcon sx={{ fontSize: 15, ml: 0.4 }} />
                  </ButtonBase>
                ))}
              </Stack>
            )}
          </Box>

          {/* Spotlight: how ready the fleet is */}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, p: 2, borderRadius: '22px', bgcolor: 'rgba(255,255,255,.14)', border: '1px solid rgba(255,255,255,.24)', backdropFilter: 'blur(6px)', minWidth: { md: 330 } }}>
            <PostureRing value={fleetOn ? readyPercent : null} />
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 15, fontWeight: 900 }}>{copy.spotlight}</Typography>
              <Typography sx={{ fontSize: 12, opacity: 0.85, mb: 1 }}>{fleetOn ? 'Share of the fleet ready to load' : 'Holds and signals across your modules'}</Typography>
              <Stack direction="row" spacing={2}>
                {[['Ready', fleetOn ? readyCount : '—'], ['On trip', fleetOn ? onTripCount : '—'], ['Holds', pending(holdTotal)]].map(([label, value]) => (
                  <Box key={label}>
                    <Typography sx={{ fontSize: 20, fontWeight: 900, lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
                    <Typography sx={{ fontSize: 11, opacity: 0.85, mt: 0.3 }}>{label}</Typography>
                  </Box>
                ))}
              </Stack>
            </Box>
          </Box>
        </Box>
      </Box>

      {!enabledOperationalModules.length ? (
        <Box sx={{ ...cardSx, p: 3 }}>
          <Typography sx={{ color: 'text.secondary', fontWeight: 600 }}>
            No operational modules are switched on for this company, so the command deck stays clear.
          </Typography>
        </Box>
      ) : (
        <>
          {/* The headline figures, one row */}
          <Box sx={{ display: 'grid', gap: 1.25, mb: 2, gridTemplateColumns: { xs: 'repeat(2, minmax(0,1fr))', sm: 'repeat(3, minmax(0,1fr))', lg: `repeat(${tiles.length}, minmax(0,1fr))` } }}>
            {tiles.map(({ key, to, ...tile }) => <FigureTile key={key} {...tile} onClick={canOpen(preferredPath(to)) ? () => nav(to) : undefined} />)}
          </Box>

          {fleetOn && <FleetStatusBoard status={fleetStatus} />}

          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) 340px' }, gap: 1.75, alignItems: 'start', mb: 2 }}>
            <Box>
              <SectionTitle title="How each area is doing" sub="Tap a card to open its workspace" />
              <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0,1fr))' } }}>
                {moduleConfigs.map((cfg, index) => {
                  const { key, ...module } = cfg;
                  return <ModuleCard key={key} moduleKey={key} {...module} delay={index * 40} onOpen={() => { prefetchRoute(module.to); nav(module.to); }} />;
                })}
                {m.people && (user?.role === 'SUPER_ADMIN' || user?.role === 'GENERAL_MANAGER') && (
                  <CrewCard people={m.people} onOpen={canOpen('/fleet/drivers') ? () => nav('/fleet/drivers') : null} />
                )}
              </Box>
            </Box>

            <Stack spacing={1.5}>
              <Box sx={{ ...cardSx, p: 2 }}>
                <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.5 }}>
                  <IconTile icon={PanToolRoundedIcon} color={holdTotal ? RED : GREEN} />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontSize: 15, fontWeight: 900 }}>Active holds</Typography>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Trucks, trailers and drivers held by a module</Typography>
                  </Box>
                  <Typography sx={{ fontSize: 26, fontWeight: 900, letterSpacing: '-0.03em', fontVariantNumeric: 'tabular-nums', color: holdTotal ? RED : GREEN }}>{pending(holdTotal)}</Typography>
                </Stack>
                <MixBar parts={holdMix.map((item) => ({ ...item, label: item.name }))} empty={readinessPending ? 'Checking every truck for holds…' : 'No active holds'} />
              </Box>

              <Box sx={cardSx}>
                <Stack direction="row" spacing={1.25} alignItems="center" sx={{ px: 2, pt: 2, pb: 0.75 }}>
                  <IconTile icon={NotificationsActiveRoundedIcon} color={activeExceptions ? AMBER : GREEN} />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontSize: 15, fontWeight: 900 }}>Needs attention</Typography>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Live operational signals</Typography>
                  </Box>
                  {activeExceptions > 0 && <SoftPill label={`${activeExceptions} active`} color={AMBER} />}
                </Stack>
                <Box sx={{ px: 1, pb: 1.25 }}>
                  {attentionSorted.length
                    ? attentionSorted.map((item) => <SignalButton key={item.key} label={item.label} value={item.value} severity={item.severity} onClick={() => nav(item.to)} />)
                    : (
                      <Stack alignItems="center" spacing={0.5} sx={{ py: 2.5 }}>
                        <TaskAltRoundedIcon sx={{ color: GREEN, fontSize: 30 }} />
                        <Typography sx={{ color: 'text.secondary', fontWeight: 700, fontSize: 13 }}>All clear</Typography>
                      </Stack>
                    )}
                </Box>
              </Box>

              {m.governance && user?.role === 'SUPER_ADMIN' && (
                <Stack direction="row" spacing={1.25} alignItems="center" sx={{ ...cardSx, p: 2 }}>
                  <IconTile icon={FactCheckRoundedIcon} color={B.main} />
                  <Typography sx={{ flex: 1, fontSize: 14, fontWeight: 800 }}>Open governance actions</Typography>
                  <Typography sx={{ fontSize: 26, fontWeight: 900, letterSpacing: '-0.03em', fontVariantNumeric: 'tabular-nums' }}>{m.governance.openActions ?? 0}</Typography>
                </Stack>
              )}

              <ButtonBase onClick={() => nav(holdWorkspace.to)} sx={{ ...d.focus, p: 2, borderRadius: '22px', textAlign: 'left', display: 'flex', gap: 1.25, alignItems: 'center', color: B.main, bgcolor: alpha(B.main, 0.07), border: '1px solid', borderColor: alpha(B.main, 0.2), transition: 'transform .15s ease, border-color .15s ease', '&:hover': { transform: 'translateY(-1px)', borderColor: alpha(B.main, 0.5) } }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontSize: 14, fontWeight: 900 }}>{holdWorkspace.label}</Typography>
                  <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Open the workspace behind these holds</Typography>
                </Box>
                <Box sx={{ width: 34, height: 34, borderRadius: '50%', display: 'grid', placeItems: 'center', color: '#fff', bgcolor: B.main, flexShrink: 0 }}><ArrowOutwardRoundedIcon sx={{ fontSize: 18 }} /></Box>
              </ButtonBase>
            </Stack>
          </Box>
        </>
      )}

      {group && companyList.length > 0 && (
        <Box sx={{ ...cardSx, mb: 2, p: { xs: 2, md: 2.25 } }}>
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.75 }}>
            <IconTile icon={ApartmentRoundedIcon} color={B.main} />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontSize: 16, fontWeight: 900 }}>Companies</Typography>
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Select a company to focus the whole system on it</Typography>
            </Box>
            <SoftPill label={`${companyList.length} active`} color={B.main} />
          </Stack>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0,1fr))', xl: 'repeat(3, minmax(0,1fr))' }, gap: 1.5 }}>
            {companyList.map((row) => (
              <CompanyCard key={row.company.id} row={row} onFocus={() => focusCompany(row.company.id)} />
            ))}
          </Box>
        </Box>
      )}

      <Typography sx={{ fontSize: 11.5, color: 'text.secondary', textAlign: 'center', mt: 0.5 }}>
        Company-scoped visibility. Viewing a record does not grant approval or payment authority.
      </Typography>
    </Box>
  );
}

/** The white ring on the banner: a share out of 100. */
function PostureRing({ value, size = 96 }) {
  const known = Number.isFinite(value);
  const v = known ? Math.max(0, Math.min(100, value)) : 0;
  const stroke = 9;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <Box sx={{ width: size, height: size, position: 'relative', flexShrink: 0 }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,.22)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#fff" strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} style={{ transition: 'stroke-dashoffset .6s ease' }} />
      </svg>
      <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>
        <Typography sx={{ fontSize: 24, fontWeight: 900, letterSpacing: '-0.04em', fontVariantNumeric: 'tabular-nums' }}>{known ? `${v}%` : '…'}</Typography>
      </Box>
    </Box>
  );
}

function IconTile({ icon: Icon, color, size = 42 }) {
  return (
    <Box sx={{ width: size, height: size, borderRadius: '14px', display: 'grid', placeItems: 'center', flexShrink: 0, color, bgcolor: (t) => alpha(color, t.palette.mode === 'dark' ? 0.2 : 0.11) }}>
      <Icon fontSize="small" />
    </Box>
  );
}

function SectionTitle({ title, sub }) {
  return (
    <Stack direction="row" spacing={1} alignItems="baseline" sx={{ mb: 1.25, px: 0.5 }}>
      <Typography sx={{ fontSize: 16, fontWeight: 900, letterSpacing: '-0.01em' }}>{title}</Typography>
      {sub && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{sub}</Typography>}
    </Stack>
  );
}

function ModuleCard({ moduleKey, title, subtitle, health, caption = 'health', metrics, to, onOpen, delay = 0 }) {
  const d = useDeck();
  const B = useBrand();
  const Icon = MODULE_ICONS[moduleKey] || LocalShippingRoundedIcon;
  const color = MODULE_COLORS[moduleKey] || B.main;
  const known = Number.isFinite(health);
  const healthColor = d.tone(known ? healthTone(health) : 'info');
  const toneHex = { error: RED, warning: AMBER };
  return (
    <ButtonBase
      onClick={onOpen}
      onPointerEnter={() => prefetchRoute(to)}
      sx={{
        ...cardSx, ...d.focus, p: 2, width: '100%', display: 'block', textAlign: 'left', position: 'relative', overflow: 'hidden',
        animation: 'deckFade .4s ease both', animationDelay: `${delay}ms`,
        transition: 'transform .18s ease, border-color .18s ease, box-shadow .18s ease',
        '&:hover': { transform: 'translateY(-2px)', borderColor: alpha(color, 0.45), boxShadow: `0 22px 40px -28px ${color}` },
        '&:hover .module-go': { opacity: 1, transform: 'none' },
      }}
    >
      <Box aria-hidden sx={{ position: 'absolute', top: 0, left: 0, right: 0, height: 4, bgcolor: alpha(color, 0.75) }} />
      <Stack direction="row" spacing={1.5} alignItems="center">
        <IconTile icon={Icon} color={color} size={46} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" alignItems="center" spacing={0.25}>
            <Typography sx={{ fontSize: 15.5, fontWeight: 900, letterSpacing: '-0.01em' }} noWrap>{title}</Typography>
            <ChevronRightRoundedIcon className="module-go" sx={{ fontSize: 18, color, opacity: 0, transform: 'translateX(-4px)', transition: 'all .18s ease' }} />
          </Stack>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }} noWrap title={subtitle}>{subtitle}</Typography>
        </Box>
        <Ring value={known ? health : null} pending={!known} size={62} caption={caption} />
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 0.75, mt: 1.75 }}>
        {metrics.map((metric) => {
          const c = toneHex[metric.tone];
          return (
            <Box key={metric.label} sx={{ minWidth: 0, px: 1, py: 0.9, borderRadius: '13px', bgcolor: c ? alpha(c, 0.08) : d.subtle, border: '1px solid', borderColor: c ? alpha(c, 0.2) : 'transparent' }}>
              <Typography sx={{ fontSize: 17, fontWeight: 900, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums', color: c || 'text.primary' }} noWrap>{metric.value ?? '—'}</Typography>
              <Typography sx={{ fontSize: 11, fontWeight: 700, color: c || 'text.secondary', mt: 0.2 }} noWrap>{metric.label}</Typography>
            </Box>
          );
        })}
      </Box>
      <Box sx={{ mt: 1.5, height: 5, borderRadius: 99, bgcolor: d.track, overflow: 'hidden' }}>
        <Box sx={{ height: '100%', width: `${known ? Math.max(0, Math.min(100, health)) : 0}%`, borderRadius: 99, bgcolor: healthColor, transition: 'width .6s ease' }} />
      </Box>
    </ButtonBase>
  );
}

function CrewCard({ people, onOpen }) {
  const d = useDeck();
  const color = '#0284c7';
  const body = (
    <Box sx={{ p: 2, width: '100%', textAlign: 'left' }}>
      <Stack direction="row" spacing={1.5} alignItems="center">
        <IconTile icon={GroupsRoundedIcon} color={color} size={46} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: 15.5, fontWeight: 900 }}>People on the fleet</Typography>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }} noWrap>{people.activeDrivers || 0} active drivers · {people.onLeave || 0} on leave</Typography>
        </Box>
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 0.75, mt: 1.75 }}>
        <Mini label="Active" value={people.active ?? '—'} />
        <Mini label="On trip" value={people.driversOnTrip ?? '—'} />
        <Mini label="Utilised" value={people.driverUtilizationPercent != null ? `${people.driverUtilizationPercent}%` : '—'} />
      </Box>
    </Box>
  );
  const frame = { ...cardSx, position: 'relative', overflow: 'hidden', '&::before': { content: '""', position: 'absolute', top: 0, left: 0, right: 0, height: 4, bgcolor: alpha(color, 0.75) } };
  return onOpen
    ? <ButtonBase onClick={onOpen} sx={{ ...frame, ...d.focus, width: '100%', display: 'block', transition: 'transform .18s ease, border-color .18s ease', '&:hover': { transform: 'translateY(-2px)', borderColor: alpha(color, 0.45) } }}>{body}</ButtonBase>
    : <Box sx={frame}>{body}</Box>;
}

function Mini({ label, value }) {
  const d = useDeck();
  return (
    <Box sx={{ minWidth: 0, px: 1, py: 0.9, borderRadius: '13px', bgcolor: d.subtle }}>
      <Typography sx={{ fontSize: 17, fontWeight: 900, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }} noWrap>{value}</Typography>
      <Typography sx={{ fontSize: 11, fontWeight: 700, color: 'text.secondary', mt: 0.2 }} noWrap>{label}</Typography>
    </Box>
  );
}

function CompanyCard({ row, onFocus }) {
  const d = useDeck();
  const color = d.tone(healthTone(row.healthScore));
  const name = row.company.shortName || row.company.code || row.company.name;
  return (
    <ButtonBase onClick={onFocus} sx={{ ...d.focus, display: 'block', p: 1.6, borderRadius: '18px', textAlign: 'left', border: '1px solid', borderColor: 'divider', bgcolor: d.subtle, transition: 'transform .15s ease, border-color .15s ease, background-color .15s ease', '&:hover': { transform: 'translateY(-1px)', bgcolor: 'background.paper', borderColor: alpha(color, 0.5) } }}>
      <Stack direction="row" spacing={1.25} alignItems="center">
        <Monogram text={name} color={row.company.brandPrimary || d.navy} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 900, fontSize: 14.5 }} noWrap>{row.company.name}</Typography>
          <Box sx={{ mt: 0.6, height: 5, borderRadius: 99, bgcolor: d.track, overflow: 'hidden' }}>
            <Box sx={{ height: '100%', width: `${Math.max(0, Math.min(100, row.healthScore))}%`, borderRadius: 99, bgcolor: color }} />
          </Box>
        </Box>
        <SoftPill label={`${row.healthScore}% health`} color={color} />
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0,1fr))', gap: 0.75, mt: 1.4 }}>
        {[['Ready', `${row.readinessPercent}%`], ['Docs', `${row.compliancePercent}%`], ['Holds', row.holds, row.holds > 0 && RED], ['Late', row.delayedTrips, row.delayedTrips > 0 && AMBER]].map(([label, value, c]) => (
          <Box key={label} sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: 15, fontWeight: 900, fontVariantNumeric: 'tabular-nums', color: c || 'text.primary' }}>{value}</Typography>
            <Typography sx={{ fontSize: 11, color: 'text.secondary', fontWeight: 700 }}>{label}</Typography>
          </Box>
        ))}
      </Box>
    </ButtonBase>
  );
}
