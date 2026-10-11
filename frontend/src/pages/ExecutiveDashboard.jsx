import { useEffect, useMemo, useRef } from 'react';
import { Box, Button, ButtonBase, Stack, Typography, alpha } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import BuildRoundedIcon from '@mui/icons-material/BuildRounded';
import VerifiedUserRoundedIcon from '@mui/icons-material/VerifiedUserRounded';
import HealthAndSafetyRoundedIcon from '@mui/icons-material/HealthAndSafetyRounded';
import DnsRoundedIcon from '@mui/icons-material/DnsRounded';
import PanToolRoundedIcon from '@mui/icons-material/PanToolRounded';
import PriorityHighRoundedIcon from '@mui/icons-material/PriorityHighRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import FactCheckRoundedIcon from '@mui/icons-material/FactCheckRounded';
import ArrowOutwardRoundedIcon from '@mui/icons-material/ArrowOutwardRounded';
import { api, setActingCompany } from '../api/client.js';
import { useApiData } from '../api/useApiData.js';
import { useAuth } from '../context/AuthContext.jsx';
import { moduleForPath } from '../utils/moduleAccess.js';
import { prefetchRoute } from '../utils/prefetchRoute.js';
import { useNavigationExperience } from '../utils/navigationExperience.js';
import {
  Deck, DeckShimmer, Eyebrow, Glass, Hero, MixBar, Monogram, Ring, SignalButton, Stat, StatusPill, healthTone, useDeck,
} from '../components/dashboard/commandUi.jsx';

const MODULE_ICONS = {
  fleet: LocalShippingRoundedIcon,
  workshop: BuildRoundedIcon,
  compliance: VerifiedUserRoundedIcon,
  sheq: HealthAndSafetyRoundedIcon,
  ict: DnsRoundedIcon,
};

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
  const readinessPending = !!data?.readinessPending;
  const load = () => refresh({ fresh: 1, includeReadiness: 'true', ...(data?.roleView === 'GROUP_EXECUTIVE' ? { includeCompanyComparison: 'true' } : {}) });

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
      key: 'fleet', title: 'Fleet & transport', health: readinessPending ? null : (m.fleet?.readinessPercent ?? 100),
      subtitle: `${m.fleet?.onTrip || 0} on trip · ${m.fleet?.delayed || 0} delayed`, to: m.fleet?.to || '/fleet/operations-control-tower',
      metrics: [
        { label: 'Total', value: m.fleet?.total || h.fleet || 0 },
        { label: 'Ready', value: pending(m.fleet?.ready || h.ready || 0) },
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
  const readiness = m.fleet?.readinessPercent;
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
    ['Deliveries', '/fleet/cargo/shipments'],
    ['Compliance', '/compliance'],
    ['Safety', '/sheq'],
    ['Workshop', '/workshop/analytics'],
  ]).filter(([, path]) => canOpen(path)).map(([label, path]) => ({ label, onClick: () => nav(path) }));

  const facts = user?.role === 'GENERAL_MANAGER'
    ? [
      ['On trip', m.fleet?.onTrip || 0],
      ['Delayed', m.fleet?.delayed || 0],
      ['Due today', m.fleet?.deliveriesToday || 0],
      ['At border', m.fleet?.borderDelays || 0],
    ]
    : user?.role === 'SUPER_ADMIN'
      ? [
        ['Companies', data.scope?.companyCount ?? companyList.length ?? '—'],
        ['People', m.people?.active ?? '—'],
        ['Open actions', m.governance?.openActions ?? '—'],
        ['Tracking', m.ict ? `${m.ict.trackingHealthy || 0}/${m.ict.trackingTotal || 0}` : '—'],
      ]
      : [
        ['In service', h.fleet ?? '—'],
        ['On trip', m.fleet?.onTrip || 0],
        ['Holds', pending(holdTotal)],
        ['Signals', activeExceptions],
      ];

  const focusCompany = (id) => { setActingCompany(id || 'ALL'); window.location.assign('/'); };

  return shell(
    <Box>
      <Hero
        kicker={copy.kicker}
        title={firstName ? `${greetingFor()}, ${firstName}` : 'Fleet command'}
        lede={lede}
        status={<StatusPill label={statusLabel} tone={statusTone} pulse={readinessPending || operationalNeedsAttention} />}
        meta={group && data.scope?.label && data.scope.label !== 'All companies' ? data.scope.label : (group ? data.scope?.label : null)}
        generatedAt={data.generatedAt}
        refreshing={refreshing}
        onRefresh={load}
        refreshLabel="Refresh executive dashboard"
        links={links}
      />

      {!enabledOperationalModules.length ? (
        <Glass sx={{ p: 3 }}>
          <Typography sx={{ color: 'text.secondary', fontWeight: 600 }}>
            No operational modules are switched on for this company, so the command deck stays clear.
          </Typography>
        </Glass>
      ) : (
        <>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.75, mb: 2 }}>
            <Stat delay={0} icon={LocalShippingRoundedIcon} tone="info" label="Fleet in service" value={h.fleet ?? '—'} onClick={() => nav('/fleet/operations-control-tower')} detail={<Caption>{m.fleet?.onTrip || 0} on trip · {m.fleet?.delayed || 0} delayed</Caption>} />
            <Stat delay={40} icon={VerifiedUserRoundedIcon} tone={readinessPending ? 'info' : Number(readiness) >= 75 ? 'success' : 'warning'} label="Readiness" value={readinessPending ? '…' : (readiness != null ? `${readiness}%` : '—')} onClick={() => nav('/fleet/operations-control-tower')} detail={<Caption>{readinessPending ? 'Calculating…' : `${m.fleet?.ready || h.ready || 0} trucks ready to dispatch`}</Caption>} />
            <Stat delay={80} icon={PanToolRoundedIcon} tone={readinessPending ? 'info' : holdTotal ? 'error' : 'success'} label="Active holds" value={pending(holdTotal)} onClick={() => nav(holdWorkspace.to)} detail={<Caption>{readinessPending ? 'Calculating…' : holdTotal ? `Across ${holdMix.length} area${holdMix.length === 1 ? '' : 's'}` : 'No trucks on hold'}</Caption>} />
            <Stat delay={120} icon={PriorityHighRoundedIcon} tone={activeExceptions ? 'warning' : 'success'} label="Priority signals" value={activeExceptions} onClick={() => nav(attentionSorted[0]?.to || holdWorkspace.to)} detail={<Caption>{activeExceptions ? `${operationalAttention.length} signals watched` : 'All signals clear'}</Caption>} />
          </Box>

          <Glass sx={{ mb: 2, p: { xs: 2.25, md: 2.75 } }}>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={3} alignItems={{ md: 'center' }}>
              <Ring value={readinessPending ? null : readiness} pending={readinessPending} caption={readinessPending ? 'scanning' : 'ready'} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Eyebrow>{copy.spotlight}</Eyebrow>
                <Typography sx={{ mt: 0.6, fontSize: d.fs(22), fontWeight: 700, letterSpacing: '-0.03em' }}>
                  {readinessPending ? 'Reading the fleet' : operationalNeedsAttention ? 'A few things need you' : 'Clear to keep moving'}
                </Typography>
                <Typography sx={{ mt: 0.6, mb: 1.75, fontSize: d.fs(13.5), color: 'text.secondary', maxWidth: 560 }}>
                  {readinessPending ? 'Readiness and holds are still being calculated.' : `${m.fleet?.ready || h.ready || 0} trucks can be dispatched right now.`}
                </Typography>
                <MixBar
                  parts={holdMix.map((item) => ({ ...item, label: item.name }))}
                  empty={readinessPending ? 'Checking every truck for holds…' : 'No active holds'}
                />
              </Box>
              <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.25, minWidth: { md: 240 } }}>
                {facts.map(([label, value]) => (
                  <Box key={label} sx={{ px: 1.4, py: 1.2, borderRadius: '16px', bgcolor: d.subtle }}>
                    <Typography sx={{ fontSize: d.fs(11), fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'text.secondary' }}>{label}</Typography>
                    <Typography sx={{ mt: 0.35, fontSize: d.fs(20), fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
                  </Box>
                ))}
              </Box>
            </Stack>
          </Glass>

          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) 340px' }, gap: 1.75, alignItems: 'start', mb: 2 }}>
            <Stack spacing={1.5}>
              {moduleConfigs.map((cfg, index) => {
                const { key, ...module } = cfg;
                return <ModuleCard key={key} {...module} delay={index * 40} onOpen={() => { prefetchRoute(module.to); nav(module.to); }} />;
              })}
              {m.people && (user?.role === 'SUPER_ADMIN' || user?.role === 'GENERAL_MANAGER') && (
                <CrewCard people={m.people} onOpen={canOpen('/fleet/drivers') ? () => nav('/fleet/drivers') : null} />
              )}
            </Stack>
            <Stack spacing={1.75}>
              <Glass>
                <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ px: 2.25, pt: 2, pb: 0.5 }}>
                  <Box>
                    <Typography sx={{ fontSize: d.fs(15), fontWeight: 700 }}>Needs attention</Typography>
                    <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>{activeExceptions ? `${activeExceptions} active` : 'Live operational signals'}</Typography>
                  </Box>
                </Stack>
                <Box sx={{ px: 1, pb: 1.25 }}>
                  {attentionSorted.length
                    ? attentionSorted.map((item) => <SignalButton key={item.key} label={item.label} value={item.value} severity={item.severity} onClick={() => nav(item.to)} />)
                    : <Typography sx={{ px: 1.5, py: 3, textAlign: 'center', color: 'text.secondary', fontWeight: 600, fontSize: d.fs(13) }}>All clear</Typography>}
                </Box>
              </Glass>
              {m.governance && user?.role === 'SUPER_ADMIN' && (
                <Glass sx={{ p: 2.25 }}>
                  <Stack direction="row" spacing={1.5} alignItems="center">
                    <Box sx={{ width: 40, height: 40, borderRadius: '14px', display: 'grid', placeItems: 'center', bgcolor: alpha(d.navy, 0.12), color: d.navy }}>
                      <FactCheckRoundedIcon />
                    </Box>
                    <Box>
                      <Typography sx={{ fontSize: d.fs(13), fontWeight: 700 }}>Open governance actions</Typography>
                      <Typography sx={{ fontSize: d.fs(22), fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{m.governance.openActions ?? 0}</Typography>
                    </Box>
                  </Stack>
                </Glass>
              )}
              <ButtonBase onClick={() => nav(holdWorkspace.to)} sx={{ ...d.focus, ...d.card, p: 2, textAlign: 'left', display: 'flex', justifyContent: 'space-between', alignItems: 'center', '&:hover': { borderColor: alpha(d.navy, 0.35) } }}>
                <Box>
                  <Typography sx={{ fontSize: d.fs(13), fontWeight: 700 }}>{holdWorkspace.label}</Typography>
                  <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>Open the workspace behind these holds</Typography>
                </Box>
                <ArrowOutwardRoundedIcon sx={{ color: 'text.secondary' }} />
              </ButtonBase>
            </Stack>
          </Box>
        </>
      )}

      {group && companyList.length > 0 && (
        <Glass sx={{ mb: 2, p: { xs: 2, md: 2.25 } }}>
          <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 1.75, px: 0.5 }}>
            <Box>
              <Typography sx={{ fontSize: d.fs(16), fontWeight: 700 }}>Companies</Typography>
              <Typography sx={{ fontSize: d.fs(12.5), color: 'text.secondary' }}>Select a company to focus the whole system on it</Typography>
            </Box>
            <StatusPill label={`${companyList.length} active`} tone="info" />
          </Stack>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', xl: '1fr 1fr 1fr' }, gap: 1.5 }}>
            {companyList.map((row) => (
              <CompanyCard key={row.company.id} row={row} onFocus={() => focusCompany(row.company.id)} />
            ))}
          </Box>
        </Glass>
      )}

      <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary', textAlign: 'center', mt: 0.5 }}>
        Company-scoped visibility. Viewing a record does not grant approval or payment authority.
      </Typography>
    </Box>
  );
}

function Caption({ children }) {
  const { fs } = useDeck();
  return <Typography sx={{ fontSize: fs(12), color: 'text.secondary' }} noWrap>{children}</Typography>;
}

function ModuleCard({ title, subtitle, health, metrics, to, onOpen, delay = 0 }) {
  const d = useDeck();
  const Icon = MODULE_ICONS[String(title).split(' ')[0].toLowerCase()] || LocalShippingRoundedIcon;
  const known = Number.isFinite(health);
  const color = d.tone(known ? healthTone(health) : 'info');
  return (
    <ButtonBase
      onClick={onOpen}
      onPointerEnter={() => prefetchRoute(to)}
      sx={{
        ...d.card, ...d.focus, p: 2, width: '100%', display: 'block', textAlign: 'left',
        animation: 'deckFade .4s ease both', animationDelay: `${delay}ms`,
        transition: 'transform .18s ease, border-color .18s ease, box-shadow .18s ease',
        '&:hover': { transform: 'translateY(-2px)', borderColor: alpha(color, 0.4), boxShadow: d.t.fleetops?.shadow?.medium },
      }}
    >
      <Stack direction="row" spacing={2} alignItems="center">
        <Box sx={{ width: 44, height: 44, borderRadius: '16px', display: 'grid', placeItems: 'center', flexShrink: 0, color, bgcolor: alpha(color, d.dark ? 0.18 : 0.1) }}>
          <Icon />
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: d.fs(15), fontWeight: 700 }} noWrap>{title}</Typography>
          <Typography sx={{ fontSize: d.fs(12.5), color: 'text.secondary' }} noWrap>{subtitle}</Typography>
        </Box>
        <Ring value={Number.isFinite(health) ? health : null} pending={!Number.isFinite(health)} size={68} caption="wait" />
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 1, mt: 1.75 }}>
        {metrics.map((metric) => (
          <Box key={metric.label} sx={{ minWidth: 0, px: 1.1, py: 0.9, borderRadius: '12px', bgcolor: d.subtle }}>
            <Typography sx={{ fontSize: d.fs(10), fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'text.secondary' }} noWrap>{metric.label}</Typography>
            <Typography sx={{ fontSize: d.fs(16), fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: metric.tone ? `${metric.tone}.main` : 'text.primary' }} noWrap>{metric.value ?? '—'}</Typography>
          </Box>
        ))}
      </Box>
    </ButtonBase>
  );
}

function CrewCard({ people, onOpen }) {
  const d = useDeck();
  const body = (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ p: 2, width: '100%' }}>
      <Box sx={{ width: 44, height: 44, borderRadius: '16px', display: 'grid', placeItems: 'center', bgcolor: alpha(d.tone('info'), 0.12), color: 'info.main', flexShrink: 0 }}>
        <GroupsRoundedIcon />
      </Box>
      <Box sx={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
        <Typography sx={{ fontWeight: 700 }}>People on the fleet</Typography>
        <Typography sx={{ fontSize: d.fs(12.5), color: 'text.secondary' }}>{people.activeDrivers || 0} active drivers · {people.onLeave || 0} on leave</Typography>
      </Box>
      <Stack direction="row" spacing={2}>
        <Mini label="Active" value={people.active ?? '—'} />
        <Mini label="On trip" value={people.driversOnTrip ?? '—'} />
        <Mini label="Utilised" value={people.driverUtilizationPercent != null ? `${people.driverUtilizationPercent}%` : '—'} />
      </Stack>
    </Stack>
  );
  return onOpen
    ? <ButtonBase onClick={onOpen} sx={{ ...d.card, ...d.focus, width: '100%', '&:hover': { borderColor: alpha(d.navy, 0.35) } }}>{body}</ButtonBase>
    : <Box sx={d.card}>{body}</Box>;
}

function Mini({ label, value }) {
  const { fs } = useDeck();
  return (
    <Box>
      <Typography sx={{ fontSize: fs(10), fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'text.secondary' }}>{label}</Typography>
      <Typography sx={{ fontSize: fs(16), fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
    </Box>
  );
}

function CompanyCard({ row, onFocus }) {
  const d = useDeck();
  const color = d.tone(healthTone(row.healthScore));
  const name = row.company.shortName || row.company.code || row.company.name;
  return (
    <ButtonBase onClick={onFocus} sx={{ ...d.focus, p: 1.6, borderRadius: '18px', textAlign: 'left', border: `1px solid ${d.border}`, bgcolor: d.subtle, '&:hover': { bgcolor: alpha(d.navy, 0.06) } }}>
      <Stack direction="row" spacing={1.25} alignItems="center">
        <Monogram text={name} color={row.company.brandPrimary || d.navy} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 700, fontSize: d.fs(14) }} noWrap>{row.company.name}</Typography>
          <Typography sx={{ fontSize: d.fs(12), color, fontWeight: 700 }}>{row.healthScore}% health</Typography>
        </Box>
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 0.75, mt: 1.4 }}>
        {[['Ready', `${row.readinessPercent}%`], ['Docs', `${row.compliancePercent}%`], ['Holds', row.holds], ['Late', row.delayedTrips]].map(([label, value]) => (
          <Box key={label}>
            <Typography sx={{ fontSize: d.fs(10), color: 'text.secondary', fontWeight: 700, textTransform: 'uppercase' }}>{label}</Typography>
            <Typography sx={{ fontSize: d.fs(13), fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
          </Box>
        ))}
      </Box>
    </ButtonBase>
  );
}
