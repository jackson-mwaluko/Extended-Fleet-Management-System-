/*
 * General Manager dashboard — operations and money on one page.
 *
 * It answers, in order: how big and how busy is the fleet (tiles), what is
 * happening on the road right now (the truck, journey details), how the month
 * is going and what it has cost (utilization, performance, cost overview),
 * what needs a decision (alerts), and where things are heading (trend, routes).
 *
 * Everything comes from /dashboard/gm, which is authorised by role, so the
 * GM's home never goes blank because a fleet permission was adjusted. Truck
 * positions are not recorded yet, so the map holds its place as "Coming soon".
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, Skeleton, Stack, Typography, alpha } from '@mui/material';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import InsightsIcon from '@mui/icons-material/InsightsOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import EventBusyIcon from '@mui/icons-material/EventBusyOutlined';
import BarChartIcon from '@mui/icons-material/BarChartOutlined';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts';
import { useApiData } from '../api/useApiData.js';
import { ResponsiveDialog } from '../components/common/ui.jsx';
import DelayedJourneysPanel from '../components/fleet/DelayedJourneysPanel.jsx';
import TripTimeline from '../components/fleet/TripTimeline.jsx';
import { Deck, Glass, SlimHeader, StatusPill, useDeck } from '../components/dashboard/commandUi.jsx';
import {
  FleetSpotlight, JourneyOverview, LiveTrackingSoon, MetricTile, MonthPerformance, MoreLink, QuickActions,
  SectionTitle, TopRoutes, UtilizationDonut,
} from '../components/dashboard/journeyDeck.jsx';
import { Chip, RowList } from '../components/dashboard/sheqCommandDeck.jsx';

/** TZS 1.24B, TZS 620M, TZS 48K — the way a figure is said in a meeting. */
export function compactMoney(amount, currency = 'TZS') {
  const n = Number(amount || 0);
  const abs = Math.abs(n);
  const unit = abs >= 1e9 ? [1e9, 'B'] : abs >= 1e6 ? [1e6, 'M'] : abs >= 1e3 ? [1e3, 'K'] : [1, ''];
  const value = n / unit[0];
  const text = unit[1] && Math.abs(value) < 100 ? value.toFixed(value % 1 && Math.abs(value) < 10 ? 2 : 1).replace(/\.?0+$/, '') : Math.round(value).toLocaleString();
  return `${currency} ${text}${unit[1]}`;
}

export default function GmDashboard() {
  const navigate = useNavigate();
  const { data, loading, refreshing, error, refresh } = useApiData('/dashboard/gm');
  const [spot, setSpot] = useState(null);
  const [openJourney, setOpenJourney] = useState(null);
  const [showDelayed, setShowDelayed] = useState(false);
  const go = (path) => () => navigate(path);

  const counts = data?.counts || {};
  const alerts = data?.alerts || {};
  const costs = data?.costs || { parts: [] };
  const month = data?.month || null;
  const attention = Number(alerts.delayedJourneys || 0) + Number(alerts.awaitingApproval || 0) + Number(alerts.safetyBlocked || 0)
    + Number(alerts.emergencies || 0) + Number(alerts.finesToApprove || 0);
  const calm = Boolean(data) && attention === 0;
  const utilization = data?.fleetStatus?.total ? data.fleetStatus.parts?.[0]?.percent ?? 0 : null;

  const keyActions = [
    { label: 'Approve Dispatch', icon: FactCheckIcon, onClick: go('/fleet/trips?status=AWAITING_APPROVAL') },
    { label: 'Review Delays', icon: EventBusyIcon, tone: 'warning', onClick: go('/fleet/turnaround') },
    { label: 'View Reports', icon: BarChartIcon, tone: 'info', onClick: go('/fleet/reports') },
    { label: 'Team Performance', icon: GroupsIcon, tone: 'success', onClick: go('/fleet/analytics') },
  ];
  const threeUp = (cols) => ({
    display: 'grid', gap: 2,
    gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
    '& > :first-of-type': { gridColumn: { md: '1 / -1' } },
    '@media (min-width: 1200px)': { gridTemplateColumns: cols, '& > :first-of-type': { gridColumn: 'auto' } },
  });

  return (
    <Deck label="GM dashboard">
      <SlimHeader
        icon={InsightsIcon}
        title="GM Dashboard"
        lede="Operational performance, fleet health and business impact"
        status={data && <StatusPill label={calm ? 'Running smoothly' : `${attention} need a decision`} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
        refreshing={refreshing}
        onRefresh={() => refresh({ fresh: 1 })}
        refreshLabel="Refresh the GM dashboard"
        actions={(
          <Button size="small" onClick={go('/?view=executive')} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, fontSize: 12.5 }}>
            Group overview
          </Button>
        )}
      />

      {error && !data && (
        <Glass sx={{ p: 2.2, mb: 2 }}>
          <Typography sx={{ fontWeight: 700 }}>The GM dashboard could not be loaded.</Typography>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{error}</Typography>
        </Glass>
      )}

      {loading && !data ? (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(6, 1fr)' }, gap: 1.25 }}>
          {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} variant="rounded" height={88} sx={{ borderRadius: '14px' }} />)}
        </Box>
      ) : data && (
        <Stack spacing={2}>
          {/* ── The business in six numbers ─────────────────────────────── */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, 1fr)', lg: 'repeat(6, minmax(0, 1fr))' }, gap: 1.25 }}>
            <MetricTile icon={LocalShippingIcon} tone="primary" label="Total Fleet" value={counts.trucks ?? 0} detail="trucks" onClick={go('/fleet/vehicles')} />
            <MetricTile icon={RouteIcon} tone="info" label="Active Journeys" value={counts.journeys ?? 0} detail={`${counts.inTransit ?? 0} on the road · ${counts.atBorder ?? 0} at a border`} onClick={go('/fleet/trips')} />
            <MetricTile
              icon={TaskAltIcon} tone={month?.onTimeRate == null ? 'info' : month.onTimeRate >= 85 ? 'success' : 'warning'} label="On-Time Delivery"
              value={month?.onTimeRate == null ? '—' : `${month.onTimeRate}%`}
              chip={month?.change?.onTimeRate ? `${month.change.onTimeRate > 0 ? '+' : ''}${month.change.onTimeRate} pp` : null}
              detail={month?.onTimeRate == null ? 'no measured journeys this month' : 'this month'} onClick={go('/fleet/turnaround')}
            />
            <MetricTile
              icon={WarningIcon} tone={counts.delayed ? 'error' : 'info'} label="Delayed" value={counts.delayed ?? 0}
              chip={counts.delayedPct == null ? null : `${counts.delayedPct}%`} detail={counts.delayedPct == null ? 'no open journeys' : 'of open journeys'} onClick={() => setShowDelayed(true)}
            />
            <MetricTile
              icon={BuildIcon} tone={counts.underMaintenance ? 'warning' : 'info'} label="Under Maintenance" value={counts.underMaintenance ?? 0}
              chip={counts.trucks ? `${Math.round(((counts.underMaintenance || 0) / counts.trucks) * 100)}%` : null} detail="of the fleet" onClick={go('/workshop')}
            />
            <MetricTile
              icon={PaymentsIcon} tone="primary" label="Operating Cost" value={compactMoney(costs.total, costs.currency)}
              chip={costs.changePct == null ? null : `${costs.changePct > 0 ? '+' : ''}${costs.changePct}%`}
              detail={costs.changePct == null ? 'this month' : 'vs last month'} onClick={go('/fleet/finance')}
            />
          </Box>

          {/* ── On the road right now ───────────────────────────────────── */}
          <Box sx={threeUp('minmax(0, 1.55fr) minmax(0, 1fr) minmax(0, 1fr)')}>
            <Box sx={{ minWidth: 0 }}>
              <FleetSpotlight
                journeys={data.journeys || []}
                readyRows={data.idle || []}
                loading={loading}
                onChange={setSpot}
                onOpen={(item) => (item.journey ? setOpenJourney(item.journey) : navigate(`/fleet/vehicles/${item.vehicleId}`))}
              />
            </Box>
            <JourneyOverview journey={spot?.journey || null} onOpen={setOpenJourney} />
            <LiveTrackingSoon />
          </Box>

          {/* ── The month: fleet, performance, money, decisions ─────────── */}
          <Box sx={{
            display: 'grid', gap: 2,
            gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
            '@media (min-width: 1200px)': { gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.2fr) minmax(0, 1.05fr) minmax(0, 1.1fr)' },
          }}
          >
            <UtilizationDonut
              title="Fleet Utilization"
              mix={(data.fleetStatus?.parts || []).filter((part) => part.value > 0)}
              colors={['#6366f1', '#a5b4fc', '#f59e0b']}
              centreValue={utilization == null ? '—' : `${utilization}%`}
              centreCaption="Utilization"
              empty="No trucks are registered yet."
              onSlice={go('/fleet/vehicles')}
            />
            <MonthPerformance month={month} onOpen={go('/fleet/turnaround')} />
            <CostOverview costs={costs} label={month?.label} onOpen={go('/fleet/finance')} />
            <RowList
              title="Alerts & Actions"
              note={attention ? `(${attention})` : undefined}
              onViewAll={go('/fleet/operations-control-tower')}
              rows={[
                { key: 'delayed', lead: 'Delayed journeys', value: alerts.delayedJourneys, tone: 'error', open: () => setShowDelayed(true) },
                { key: 'approve', lead: 'Trips awaiting approval', value: alerts.awaitingApproval, tone: 'warning', to: '/fleet/trips?status=AWAITING_APPROVAL' },
                { key: 'safety', lead: 'Safety inspections blocked', value: alerts.safetyBlocked, tone: 'error', to: '/compliance' },
                { key: 'emergency', lead: 'New emergency reports', value: alerts.emergencies, tone: 'error', to: '/fleet/emergencies' },
                { key: 'fines', lead: 'Fines waiting for approval', value: alerts.finesToApprove, tone: 'warning', to: '/fleet/fines' },
                { key: 'licences', lead: 'Licences expiring within 30 days', value: alerts.expiringLicences, tone: 'warning', to: '/compliance' },
              ].map((row) => ({
                key: row.key, lead: row.lead, icon: WarningIcon,
                iconColor: Number(row.value) > 0 ? `${row.tone}.main` : 'text.disabled',
                chip: <AlertCount value={row.value} tone={row.tone} />,
                onClick: row.open || go(row.to),
              }))}
            />
          </Box>

          {/* ── Where it is heading ─────────────────────────────────────── */}
          <Box sx={{
            display: 'grid', gap: 2,
            gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
            '& > :last-child': { gridColumn: { md: '1 / -1' } },
            '@media (min-width: 1200px)': {
              gridTemplateColumns: 'minmax(0, 1.3fr) minmax(0, 1fr) minmax(0, 1.1fr)',
              '& > :last-child': { gridColumn: 'auto' },
            },
          }}
          >
            <JourneyTrend months={data.trend || []} />
            <TopRoutes routes={month?.topRoutes || []} onOpen={go('/fleet/routes')} />
            <QuickActions title="Key Actions" actions={keyActions} />
          </Box>
        </Stack>
      )}

      <DelayedJourneysPanel
        open={showDelayed}
        journeys={(data?.journeys || [])}
        onClose={() => setShowDelayed(false)}
        onOpenJourney={(journey) => setOpenJourney(journey)}
        onOverstayBoard={() => navigate('/fleet/overstay')}
      />
      {openJourney && (
        <ResponsiveDialog open onClose={() => setOpenJourney(null)} maxWidth="sm" fullWidth>
          <Box sx={{ p: 2.5 }}>
            <Typography variant="h6" fontWeight={800} sx={{ mb: 1.5 }}>{openJourney.truck || 'Trip'} · {openJourney.number}</Typography>
            <TripTimeline tripId={openJourney.id} highlightStage={openJourney.worstStage} />
            <Button size="small" onClick={() => setOpenJourney(null)} sx={{ mt: 2, borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>Close</Button>
          </Box>
        </ResponsiveDialog>
      )}
    </Deck>
  );
}

function AlertCount({ value, tone }) {
  const d = useDeck();
  return <Chip color={d.tone(Number(value) > 0 ? tone : 'success')}>{value ?? 0}</Chip>;
}

/* What the fleet cost this month, by where the money went. Stated in one
 * currency; spend in another is listed beside it rather than added in. */
function CostOverview({ costs, label, onOpen }) {
  const d = useDeck();
  const shades = [d.navy, alpha(d.navy, 0.7), alpha(d.navy, 0.5), alpha(d.navy, 0.35), alpha(d.navy, 0.22)];
  const up = costs.changePct > 0;
  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%' }}>
      <SectionTitle action={onOpen ? <MoreLink label="Finance" onClick={onOpen} /> : null}>
        Cost Overview
        <Box component="span" sx={{ color: 'text.secondary', fontWeight: 600, ml: 0.6, fontSize: d.fs(12.5) }}>({label || 'this month'})</Box>
      </SectionTitle>
      <Stack direction="row" alignItems="baseline" spacing={1} flexWrap="wrap" useFlexGap>
        <Typography sx={{ fontSize: d.fs(22), fontWeight: 800, letterSpacing: '-0.04em' }}>{compactMoney(costs.total, costs.currency)}</Typography>
        {costs.changePct != null && (
          // Spending less than last month is the good direction.
          <Typography sx={{ fontSize: d.fs(11.5), fontWeight: 700, color: up ? 'error.main' : 'success.main' }}>
            {up ? '▲' : '▼'} {Math.abs(costs.changePct)}% vs prior month
          </Typography>
        )}
      </Stack>
      {!costs.parts?.length ? (
        <Typography sx={{ mt: 1.5, color: 'text.secondary', fontWeight: 600, fontSize: d.fs(12.5) }}>No costs have been recorded this month.</Typography>
      ) : (
        <>
          <Stack direction="row" sx={{ height: 9, borderRadius: 99, overflow: 'hidden', my: 1.3, gap: '2px' }}>
            {costs.parts.map((part, i) => <Box key={part.key} sx={{ width: `${part.percent}%`, minWidth: 3, bgcolor: shades[i % shades.length] }} />)}
          </Stack>
          <Stack spacing={0.7}>
            {costs.parts.map((part, i) => (
              <Stack key={part.key} direction="row" alignItems="center" spacing={1}>
                <Box sx={{ width: 8, height: 8, borderRadius: '3px', bgcolor: shades[i % shades.length], flexShrink: 0 }} />
                <Typography sx={{ flex: 1, fontSize: d.fs(12) }} noWrap>{part.label}</Typography>
                <Typography sx={{ fontSize: d.fs(12), fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{compactMoney(part.amount, costs.currency)}</Typography>
                <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary', width: 34, textAlign: 'right' }}>{part.percent}%</Typography>
              </Stack>
            ))}
          </Stack>
        </>
      )}
      {!!costs.otherCurrencies?.length && (
        <Typography sx={{ mt: 1.1, fontSize: d.fs(11), color: 'text.secondary' }}>
          Also spent, not included above: {costs.otherCurrencies.map((c) => compactMoney(c.total, c.currency)).join(', ')}.
        </Typography>
      )}
    </Glass>
  );
}

/* Journeys started and finished per month. The trips carry their own dates,
 * so this is a real six-month trend rather than a placeholder. */
function JourneyTrend({ months }) {
  const d = useDeck();
  const total = months.reduce((sum, m) => sum + m.journeys + m.completed, 0);
  const tick = { fill: d.t.palette.text.secondary, fontSize: 11 };
  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%' }}>
      <SectionTitle action={<Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }}>last 6 months</Typography>}>Journey Trend</SectionTitle>
      {!total ? (
        <Typography sx={{ color: 'text.secondary', fontWeight: 600, fontSize: d.fs(13), py: 4 }}>
          No journeys in the last six months. The trend fills in as trips are run.
        </Typography>
      ) : (
        <Box sx={{ height: 190 }}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={months} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
              <defs>
                <linearGradient id="gmJourneys" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={d.navy} stopOpacity={0.35} />
                  <stop offset="100%" stopColor={d.navy} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 6" stroke={alpha(d.t.palette.text.primary, 0.1)} vertical={false} />
              <XAxis dataKey="month" tick={tick} tickLine={false} axisLine={false} />
              <YAxis allowDecimals={false} tick={tick} tickLine={false} axisLine={false} width={40} />
              <ChartTooltip contentStyle={{ borderRadius: 12, border: 'none', boxShadow: '0 8px 24px -8px rgba(0,0,0,.25)' }} />
              <Area type="monotone" dataKey="journeys" name="Journeys started" stroke={d.navy} strokeWidth={2.5} fill="url(#gmJourneys)" dot={{ r: 3 }} />
              <Area type="monotone" dataKey="completed" name="Journeys completed" stroke={d.tone('success')} strokeWidth={2.5} fill="none" dot={false} />
            </AreaChart>
          </ResponsiveContainer>
        </Box>
      )}
    </Glass>
  );
}
