import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, ButtonBase, Stack, Typography, alpha } from '@mui/material';
import ReportProblemRoundedIcon from '@mui/icons-material/ReportProblemRounded';
import MoveToInboxRoundedIcon from '@mui/icons-material/MoveToInboxRounded';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import FactCheckRoundedIcon from '@mui/icons-material/FactCheckRounded';
import PlaylistAddCheckRoundedIcon from '@mui/icons-material/PlaylistAddCheckRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import RecyclingRoundedIcon from '@mui/icons-material/RecyclingRounded';
import VerifiedRoundedIcon from '@mui/icons-material/VerifiedRounded';
import SchoolRoundedIcon from '@mui/icons-material/SchoolRounded';
import GavelRoundedIcon from '@mui/icons-material/GavelRounded';
import VisibilityRoundedIcon from '@mui/icons-material/VisibilityRounded';
import HealthAndSafetyRoundedIcon from '@mui/icons-material/HealthAndSafetyRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import InsertChartOutlinedRoundedIcon from '@mui/icons-material/InsertChartOutlinedRounded';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import TrackChangesRoundedIcon from '@mui/icons-material/TrackChangesRounded';
import EngineeringRoundedIcon from '@mui/icons-material/EngineeringRounded';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../../api/client.js';
import { pretty } from '../fleet/_shared.js';
import { Deck, DeckShimmer, Glass, SlimHeader, StatusPill, useDeck } from '../../components/dashboard/commandUi.jsx';
import { MetricTile, UtilizationDonut } from '../../components/dashboard/journeyDeck.jsx';
import {
  Chip, DaysSafeCard, PerformanceGauge, Pipeline, RiskMatrix, RowList, SafetySpotlight,
} from '../../components/dashboard/sheqCommandDeck.jsx';
import { PercentBars } from '../../components/dashboard/complianceDeck.jsx';
import { prefetchRoute } from '../../utils/prefetchRoute.js';
import { useSheqCharts } from './_ui.jsx';
import { AREA_COLORS, ChartTip, DomainCard, Panel, SEV_COLOR, SectionLabel } from './sheqDeck.jsx';

const n = (v) => Number(v || 0);
const ago = (v) => {
  const days = Math.floor((Date.now() - new Date(v).getTime()) / 864e5);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
};

/** Placeholder for a chart with no data, instead of a blank set of axes. */
function ChartEmpty({ text }) {
  const d = useDeck();
  return (
    <Stack alignItems="center" justifyContent="center" spacing={1.25} sx={{ height: '100%', minHeight: 150, textAlign: 'center' }}>
      <Box sx={{ width: 42, height: 42, borderRadius: '13px', display: 'grid', placeItems: 'center', bgcolor: d.track, color: 'text.disabled' }}>
        <InsertChartOutlinedRoundedIcon sx={{ fontSize: d.fs(22) }} />
      </Box>
      <Typography sx={{ fontSize: d.fs(13), color: 'text.secondary', fontWeight: 600, maxWidth: 240 }}>{text}</Typography>
    </Stack>
  );
}

const QUICK = [
  [MoveToInboxRoundedIcon, 'My SHEQ desk', '/sheq/desk'],
  [LocalShippingRoundedIcon, 'Driver & truck safety', '/sheq/fleet-safety'],
  [HealthAndSafetyRoundedIcon, 'Post-trip truck reviews', '/sheq/post-trip-reviews'],
  [PlaylistAddCheckRoundedIcon, 'Corrective actions', '/sheq/actions'],
  [FactCheckRoundedIcon, 'Inspections', '/sheq/inspections'],
  [GroupsRoundedIcon, 'Toolbox talks', '/sheq/toolbox-talks'],
  [RecyclingRoundedIcon, 'Environment', '/sheq/environment'],
  [VerifiedRoundedIcon, 'Quality & NCR', '/sheq/quality'],
  [SchoolRoundedIcon, 'Assurance centre', '/sheq/assurance'],
  [GavelRoundedIcon, 'Permit to work', '/sheq/permits'],
  [VisibilityRoundedIcon, 'Safety observations', '/sheq/observations'],
  [GroupsRoundedIcon, 'Governance & readiness', '/sheq/governance'],
];

export default function SheqDashboard() {
  const d = useDeck();
  const navigate = useNavigate();
  const charts = useSheqCharts();
  const [data, setData] = useState(null);
  const [controls, setControls] = useState({});
  const [spotlight, setSpotlight] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      api.get('/sheq/dashboard', { _silent: true }).then((r) => r.data?.data || null).catch(() => null),
      api.get('/sheq/control-summary', { _silent: true }).then((r) => r.data?.data || {}).catch(() => ({})),
    ]).then(([dashboard, control]) => {
      // The rotating truck is an extra: it loads on its own so a slow scan of
      // the fleet never holds the dashboard back, and its failure is silent.
      api.get('/sheq/truck-spotlight', { _silent: true }).then((r) => setSpotlight(r.data?.data || null)).catch(() => setSpotlight(null));
      setData(dashboard);
      setControls(control || {});
      setError(!dashboard);
    }).finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  const k = data?.kpis || {};
  const go = (to) => () => navigate(to);

  // Everything that needs a person to act, in plain words, most urgent first.
  const todo = [
    { key: 'critical', label: 'Critical cases waiting for a response', value: n(k.critical), severity: 'critical', to: '/sheq/desk' },
    { key: 'test', label: 'Repaired trucks waiting for your test & release', value: n(k.workshopAwaitingSheq), severity: 'critical', to: '/sheq/workshop-releases' },
    { key: 'sla', label: 'Cases past their resolve time', value: n(k.slaOverdue), severity: 'critical', to: '/sheq/desk' },
    { key: 'ackSla', label: 'Cases past their acknowledgement time', value: n(k.slaAckOverdue), severity: 'critical', to: '/sheq/desk' },
    { key: 'postTripReview', label: 'Post-trip truck reviews waiting for SHEQ', value: n(k.postTripReviewDue), severity: 'warning', to: '/sheq/post-trip-reviews' },
    { key: 'unassigned', label: 'Cases nobody owns yet', value: n(k.unassigned), severity: 'warning', to: '/sheq/desk' },
    { key: 'patrol', label: 'Critical road patrol alerts', value: n(k.criticalRoadPatrol), severity: 'critical', to: '/sheq/fleet-safety' },
    { key: 'trips', label: 'High-risk journeys flagged', value: n(k.highRiskTrips), severity: 'warning', to: '/sheq/fleet-safety' },
    { key: 'capa', label: 'Corrective actions overdue', value: n(k.correctiveOverdue), severity: 'warning', to: '/sheq/actions' },
    { key: 'coaching', label: 'Driver coaching overdue', value: n(controls.coachingOverdue), severity: 'warning', to: '/sheq/driver-coaching' },
    { key: 'gov', label: 'Governance actions overdue', value: n(controls.meetingActionsOverdue), severity: 'warning', to: '/sheq/governance' },
    { key: 'training', label: 'People with expired training', value: n(k.trainingExpired), severity: 'warning', to: '/sheq/assurance' },
    { key: 'trainingOverdue', label: 'Required training past its due date', value: n(k.trainingOverdue), severity: 'warning', to: '/sheq/assurance' },
    { key: 'equipment', label: 'Emergency equipment needing attention', value: n(k.emergencyEquipmentAttention), severity: 'warning', to: '/sheq/assurance' },
    { key: 'ppe', label: 'PPE items below minimum stock', value: n(k.ppeLowStock), severity: 'info', to: '/sheq/assurance' },
  ];
  const open = todo.filter((t) => t.value > 0);
  const calm = Boolean(data) && !open.length;

  // "On track" = open cases that have an owner and are inside their resolve time.
  const openCases = n(k.open);
  const offTrack = Math.min(openCases, n(k.unassigned) + n(k.slaOverdue) + n(k.slaAckOverdue));
  const onTrackPct = openCases ? Math.round(((openCases - offTrack) / openCases) * 100) : 100;

  const trend = data?.trend || [];
  const areas = useMemo(() => (data?.byArea || []).filter((x) => x.count > 0).map((x) => ({ name: pretty(x.area), value: x.count })), [data]);
  const areaTotal = areas.reduce((sum, x) => sum + x.value, 0);

  // The rates behind the gauge. With no open cases there is nothing to be
  // on or off track, so they read as unknown rather than a flattering 100%.
  const share = (bad) => (openCases ? Math.round(((openCases - Math.min(openCases, n(bad))) / openCases) * 100) : null);
  const performance = [
    { label: 'Have an owner', percent: share(k.unassigned), detail: 'Open cases assigned to someone' },
    { label: 'Acknowledged in time', percent: share(k.slaAckOverdue), detail: 'Open cases inside their acknowledgement time' },
    { label: 'Inside resolve time', percent: share(k.slaOverdue), detail: 'Open cases inside their resolve time' },
    { label: 'Actions closed', percent: k.closureRate ?? null, detail: 'Corrective actions closed, of all raised' },
  ];
  const highRisk = n(k.critical) + n(k.highRiskTrips) + n(k.criticalRoadPatrol);
  const count = (value, word) => `${value} ${word}`;
  const safetyChecks = [
    { label: 'Trucks clear', icon: LocalShippingRoundedIcon, ok: !n(k.trucksOnHold), problem: count(n(k.trucksOnHold), 'on hold'), onClick: go('/sheq/fleet-safety') },
    { label: 'Post-trip checks', icon: HealthAndSafetyRoundedIcon, ok: !n(k.postTripWithDefects), problem: count(n(k.postTripWithDefects), 'with defects'), onClick: go('/sheq/post-trip-reviews') },
    { label: 'Training in date', icon: SchoolRoundedIcon, ok: !n(k.trainingExpired), problem: count(n(k.trainingExpired), 'expired'), onClick: go('/sheq/assurance') },
    { label: 'PPE stocked', icon: EngineeringRoundedIcon, ok: !n(k.ppeLowStock), problem: count(n(k.ppeLowStock), 'low'), onClick: go('/sheq/assurance') },
  ];

  // Only the cases series is real; the API returns no per-domain history, so no
  // other card claims a trend it cannot back up.
  const hasTrend = trend.some((m) => n(m.incidents) > 0 || n(m.nearMisses) > 0);
  const caseSeries = hasTrend ? trend.map((m) => n(m.incidents)) : null;

  // The twenty-two metrics that each had their own card, grouped by the part of
  // SHEQ they belong to. Every one of them still appears, as a row.
  const DOMAINS = [
    {
      name: 'Cases', subtitle: 'Incidents, hazards, complaints', identity: '#6366f1',
      icon: ReportProblemRoundedIcon, to: '/sheq/desk',
      lead: { label: 'open cases', value: n(k.open), tone: 'info' },
      series: caseSeries, trendNote: caseSeries ? 'Cases per month · last 6 months' : undefined,
      rows: [
        { label: 'Without an owner', value: n(k.unassigned), tone: 'warning' },
        { label: 'Critical open', value: n(k.critical), tone: 'error' },
        { label: 'Past resolve time', value: n(k.slaOverdue), tone: 'error' },
        { label: 'Past acknowledgement', value: n(k.slaAckOverdue), tone: 'error' },
        { label: 'On track', value: 0, tone: 'info', display: openCases ? `${onTrackPct}%` : '—' },
      ],
    },
    {
      name: 'Fleet safety', subtitle: 'What SHEQ controls on the road', identity: '#0891b2',
      icon: LocalShippingRoundedIcon, to: '/sheq/post-trip-reviews',
      // A truck the driver reported as not in order is the most urgent thing on
      // this card: it is back from a route, blocked from allocation, and cannot
      // be bulk-cleared. It leads.
      lead: { label: 'trucks reported not in order', value: n(k.postTripWithDefects), tone: 'error' },
      rows: [
        { label: 'Post-trip reports to review', value: n(k.postTripAwaitingSheq), tone: 'warning' },
        { label: 'Of those, signed off clean', value: n(k.postTripClearable), tone: 'info' },
        { label: 'Waiting on driver checklist', value: n(k.postTripAwaitingChecklist), tone: 'info' },
        { label: 'High-risk journeys', value: n(k.highRiskTrips), tone: 'warning' },
        { label: 'Waiting for SHEQ test', value: n(k.workshopAwaitingSheq), tone: 'warning' },
        { label: 'Trucks on SHEQ hold', value: n(k.trucksOnHold), tone: 'warning' },
        { label: 'Road patrol alerts', value: n(k.criticalRoadPatrol), tone: 'error' },
      ],
    },
    {
      name: 'Controls', subtitle: 'Work that prevents the next case', identity: '#0f9f6e',
      icon: VisibilityRoundedIcon, to: '/sheq/observations',
      lead: { label: 'safety observations', value: n(controls.observations), tone: 'info' },
      rows: [
        { label: 'Unsafe still open', value: n(controls.unsafeObservationsOpen), tone: 'warning' },
        { label: 'Active permits', value: n(controls.activePermits), tone: 'info' },
        { label: 'Permits expiring in 7d', value: n(controls.permitsExpiring7Days), tone: 'warning' },
        { label: 'High-risk JSA', value: n(controls.highRiskJsa), tone: 'warning' },
        { label: 'Toolbox talks planned', value: n(k.toolboxPlanned), tone: 'info' },
      ],
    },
    {
      name: 'Prevention', subtitle: 'Corrective actions and inspections', identity: '#d97706',
      icon: PlaylistAddCheckRoundedIcon, to: '/sheq/actions',
      lead: { label: 'corrective actions', value: n(k.correctiveOpen), tone: 'info' },
      rows: [
        { label: 'Actions overdue', value: n(k.correctiveOverdue), tone: 'error' },
        { label: 'Inspections due', value: n(k.inspectionsDue), tone: 'info' },
        { label: 'With findings', value: n(k.inspectionsFailed), tone: 'warning' },
        { label: 'CAPA closed', value: 0, tone: 'info', display: k.closureRate == null ? '—' : `${k.closureRate}%` },
      ],
    },
    {
      name: 'Assurance', subtitle: 'People, training, readiness', identity: '#7c3aed',
      icon: SchoolRoundedIcon, to: '/sheq/assurance',
      lead: { label: 'with expired training', value: n(k.trainingExpired), tone: 'error' },
      rows: [
        { label: 'Training overdue', value: n(k.trainingOverdue), tone: 'error' },
        { label: 'Coaching overdue', value: n(controls.coachingOverdue), tone: 'error' },
        { label: 'Emergency equipment', value: n(k.emergencyEquipmentAttention), tone: 'error' },
        { label: 'PPE below minimum', value: n(k.ppeLowStock), tone: 'warning' },
        { label: 'Governance overdue', value: n(controls.meetingActionsOverdue), tone: 'error' },
      ],
    },
    {
      name: 'Environment & Quality', subtitle: 'Spills, waste, non-conformances', identity: '#ec4899',
      icon: RecyclingRoundedIcon, to: '/sheq/environment',
      lead: { label: 'open quality NCRs', value: n(k.qualityNcrOpen), tone: 'warning' },
      rows: [
        { label: 'Environmental events', value: n(k.environmentalOpen), tone: 'warning' },
        { label: 'Contractors to follow up', value: n(controls.contractorAttention), tone: 'warning' },
        { label: 'Investigations open', value: n(k.investigationsOpen), tone: 'info' },
      ],
    },
  ];

  if (loading && !data) return <Deck label="SHEQ dashboard"><DeckShimmer /></Deck>;

  const toneColor = (tone) => d.tone(tone);
  const threeUp = (cols) => ({
    display: 'grid', gap: 2, mb: 2,
    gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
    '& > :last-child': { gridColumn: { md: '1 / -1' } },
    '@media (min-width: 1200px)': { gridTemplateColumns: cols, '& > :last-child': { gridColumn: 'auto' } },
  });

  return (
    <Deck label="SHEQ dashboard">
      <SlimHeader
        icon={HealthAndSafetyRoundedIcon}
        title="SHEQ Command Centre"
        lede={data && !calm
          ? `Safety, Health, Environment and Quality Performance · ${open.length} thing${open.length === 1 ? '' : 's'} need${open.length === 1 ? 's' : ''} action`
          : 'Safety, Health, Environment and Quality Performance'}
        status={data && <StatusPill label={calm ? 'All clear' : `${open.length} to do`} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
        refreshing={loading}
        onRefresh={load}
        refreshLabel="Refresh SHEQ dashboard"
        actions={[
          ['My desk', '/sheq/desk'], ['Log observation', '/sheq/observe'], ['Report issue', '/report'], ['Reports', '/sheq/reports'],
        ].map(([label, to]) => (
          <Button key={label} size="small" onClick={go(to)} onPointerEnter={() => prefetchRoute(to)} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, fontSize: 12.5, px: 1.2, minWidth: 0 }}>
            {label}
          </Button>
        ))}
      />

      {error && !data ? (
        <Glass sx={{ py: 6, textAlign: 'center' }}>
          <Typography sx={{ fontWeight: 700, mb: 1.5 }}>Could not load the SHEQ dashboard.</Typography>
          <Button variant="contained" disableElevation onClick={load} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>Try again</Button>
        </Glass>
      ) : (
        <>
          {/* ── SHEQ in seven numbers ───────────────────────────────────── */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, 1fr)', lg: 'repeat(7, minmax(0, 1fr))' }, gap: 1.25, mb: 2 }}>
            <MetricTile icon={ReportProblemRoundedIcon} tone="primary" label="Incidents" value={openCases} detail={`open · ${n(k.total)} recorded in all`} onClick={go('/sheq/desk')} />
            <MetricTile icon={WarningAmberRoundedIcon} tone={highRisk ? 'error' : 'info'} label="High-Risk Items" value={highRisk} detail={`${n(k.critical)} critical cases`} onClick={go('/sheq/desk')} />
            <MetricTile icon={FactCheckRoundedIcon} tone="info" label="Inspections" value={n(k.inspectionsCompleted)} detail={`completed · ${n(k.inspectionsDue)} due now`} onClick={go('/sheq/inspections')} />
            <MetricTile icon={TrackChangesRoundedIcon} tone={!openCases ? 'info' : onTrackPct >= 90 ? 'success' : 'warning'} label="Cases On Track" value={openCases ? `${onTrackPct}%` : '—'} detail={openCases ? 'owned and inside their time' : 'no open cases'} onClick={go('/sheq/desk')} />
            <MetricTile icon={RecyclingRoundedIcon} tone={n(k.environmentalOpen) ? 'warning' : 'success'} label="Environmental" value={n(k.environmentalOpen)} detail="open events" onClick={go('/sheq/environment')} />
            <MetricTile icon={VerifiedRoundedIcon} tone={n(k.qualityNcrOpen) ? 'warning' : 'info'} label="Quality (NCR)" value={n(k.qualityNcrOpen)} detail="open non-conformances" onClick={go('/sheq/quality')} />
            <MetricTile icon={PlaylistAddCheckRoundedIcon} tone={n(k.correctiveOverdue) ? 'error' : 'info'} label="Actions Open" value={n(k.correctiveOpen)} detail={`${n(k.correctiveOverdue)} overdue`} onClick={go('/sheq/actions')} />
          </Box>

          {/* ── The truck, and how the open cases are being handled ─────── */}
          <Box sx={{ display: 'grid', gap: 2, mb: 2, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1.25fr) minmax(0, 1fr)' } }}>
            <SafetySpotlight spotlight={spotlight} fallbackChecks={safetyChecks} onNavigate={navigate} />
            <PerformanceGauge
              title="SHEQ Performance"
              percent={openCases ? onTrackPct : null}
              caption={openCases ? 'Cases on track' : 'No open cases'}
              rows={performance}
              note="On track = an open case that has an owner and is inside its acknowledgement and resolve times."
            />
          </Box>

          {/* ── People, trucks back from the road, readiness ── */}
          <Box sx={threeUp('minmax(0, 0.9fr) minmax(0, 1.1fr) minmax(0, 1.1fr)')}>
            <DaysSafeCard safety={data?.safety} injuries={n(k.injuries)} nearMisses={n(k.nearMiss)} onOpen={go('/sheq/desk')} />
            <Pipeline
              title="Post-trip Truck Reviews"
              onOpen={go('/sheq/post-trip-reviews')}
              linkLabel="Review"
              steps={[
                { label: 'Waiting on the driver checklist', value: n(k.postTripAwaitingChecklist), tone: 'info', hint: 'Trucks back from a route whose driver has not filled in the checklist yet' },
                { label: 'Waiting for SHEQ review', value: n(k.postTripAwaitingSheq), tone: 'warning', hint: 'Checklists submitted and waiting for SHEQ' },
                { label: 'Reported not in order', value: n(k.postTripWithDefects), tone: 'error', hint: 'Submitted with a defect — blocked from allocation until reviewed' },
                { label: 'Signed off clean, ready to clear', value: n(k.postTripClearable), tone: 'success', hint: 'Submitted with no defects; can be cleared together' },
              ]}
              footnote="A truck reported not in order stays blocked from allocation until SHEQ reviews it."
            />
            <RowList
              title="Training & Readiness"
              onViewAll={go('/sheq/assurance')}
              viewAllLabel="Assurance"
              rows={[
                { key: 'expired', lead: 'People with expired training', value: n(k.trainingExpired), tone: 'error' },
                { key: 'overdue', lead: 'Required training past its due date', value: n(k.trainingOverdue), tone: 'error' },
                { key: 'expiring', lead: 'Training expiring within 45 days', value: n(k.trainingExpiring), tone: 'warning' },
                { key: 'equipment', lead: 'Emergency equipment needing attention', value: n(k.emergencyEquipmentAttention), tone: 'warning' },
                { key: 'ppe', lead: 'PPE items below minimum stock', value: n(k.ppeLowStock), tone: 'warning' },
              ].map((row) => ({
                key: row.key, icon: SchoolRoundedIcon, lead: row.lead,
                chip: <Chip color={toneColor(row.value ? row.tone : 'success')}>{row.value}</Chip>,
                onClick: go('/sheq/assurance'),
              }))}
            />
          </Box>

          {/* ── Trend, categories, risks ────────────────────────────────── */}
          <Box sx={threeUp('minmax(0, 1.15fr) minmax(0, 1fr) minmax(0, 1.25fr)')}>
            <Panel title="Incident Trend" subtitle="Cases and near misses · last 6 months" delay={80}
              action={<StatusPill label={`${n(k.nearMiss)} near misses`} tone={n(k.nearMiss) ? 'warning' : 'info'} />}>
              <Box sx={{ height: 190 }}>
                {hasTrend ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={trend} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
                      <defs>
                        <linearGradient id="sheqDashCases" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={charts.primary} stopOpacity={0.35} />
                          <stop offset="100%" stopColor={charts.primary} stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="sheqDashNear" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={charts.warning} stopOpacity={0.3} />
                          <stop offset="100%" stopColor={charts.warning} stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 6" stroke={charts.gridStroke} vertical={false} />
                      <XAxis dataKey="month" tick={charts.tick} tickLine={false} axisLine={false} />
                      <YAxis allowDecimals={false} tick={charts.tick} tickLine={false} axisLine={false} width={32} />
                      <Tooltip content={<ChartTip />} cursor={{ stroke: alpha(charts.primary, 0.25), strokeWidth: 2 }} />
                      <Area type="monotone" dataKey="incidents" name="Cases" stroke={charts.primary} strokeWidth={2.75} fill="url(#sheqDashCases)" dot={{ r: 3 }} activeDot={{ r: 5, strokeWidth: 2, stroke: '#fff' }} animationDuration={1100} />
                      <Area type="monotone" dataKey="nearMisses" name="Near misses" stroke={charts.warning} strokeWidth={2.75} fill="url(#sheqDashNear)" dot={false} activeDot={{ r: 5, strokeWidth: 2, stroke: '#fff' }} animationDuration={1300} />
                    </AreaChart>
                  </ResponsiveContainer>
                ) : <ChartEmpty text="Cases appear here once the first one is logged" />}
              </Box>
            </Panel>
            <UtilizationDonut
              title="Incidents by Category"
              mix={areas}
              colors={AREA_COLORS}
              centreValue={areaTotal}
              centreCaption="Incidents"
              empty="No cases recorded yet."
            />
            <RiskMatrix matrix={data?.riskMatrix} onViewAll={go('/sheq/risk-register')} />
          </Box>

          {/* ── What happened, what was checked, what is waiting ────────── */}
          <Box sx={threeUp('minmax(0, 1.2fr) minmax(0, 1fr) minmax(0, 1.1fr)')}>
            <RowList
              title="Recent Incidents"
              onViewAll={go('/sheq/desk')}
              empty="No SHEQ cases yet."
              rows={(data?.recent || []).slice(0, 5).map((r) => ({
                key: r.id,
                lead: `${r.reportNumber} · ${r.categoryLabel || pretty(r.serviceArea)}`,
                sub: `${pretty(r.serviceArea)} · ${pretty(r.status)}`,
                aside: ago(r.createdAt),
                chip: <Chip color={SEV_COLOR[r.severity] || '#94a3b8'}>{pretty(r.severity)}</Chip>,
                onClick: go(`/sheq/cases/${r.id}`),
              }))}
            />
            <RowList
              title="Inspections & Audits"
              onViewAll={go('/sheq/inspections')}
              rows={[
                { key: 'done', lead: 'Inspections completed', value: n(k.inspectionsCompleted), tone: 'success', always: true },
                { key: 'findings', lead: 'Inspections with findings', value: n(k.inspectionsFailed), tone: 'warning' },
                { key: 'due', lead: 'Inspections due now', value: n(k.inspectionsDue), tone: 'warning' },
                { key: 'talks', lead: 'Toolbox talks planned', value: n(k.toolboxPlanned), tone: 'info', always: true },
                { key: 'permits', lead: 'Active permits to work', value: n(controls.activePermits), tone: 'info', always: true, to: '/sheq/permits' },
              ].map((row) => ({
                key: row.key, icon: FactCheckRoundedIcon, lead: row.lead,
                chip: <Chip color={toneColor(row.value || row.always ? row.tone : 'success')}>{row.value}</Chip>,
                onClick: go(row.to || '/sheq/inspections'),
              }))}
            />
            <RowList
              title="Actions & Follow-ups"
              note={open.length ? `(${open.length})` : undefined}
              onViewAll={go('/sheq/actions')}
              empty="Nothing is waiting on anyone."
              rows={open.slice(0, 5).map((item) => ({
                key: item.key, lead: item.label,
                icon: item.severity === 'critical' ? WarningAmberRoundedIcon : PlaylistAddCheckRoundedIcon,
                iconColor: toneColor(item.severity === 'critical' ? 'error' : item.severity === 'warning' ? 'warning' : 'info'),
                chip: <Chip color={toneColor(item.severity === 'critical' ? 'error' : item.severity === 'warning' ? 'warning' : 'info')}>{item.value}</Chip>,
                onClick: go(item.to),
              }))}
            />
          </Box>

          {/* ── What kind of case, and how serious ── */}
          <Box sx={{ display: 'grid', gap: 2, mb: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
            <PercentBars
              neutral
              title="Most Common Incident Types"
              rows={(() => {
                const top = data?.topCategories || [];
                const max = Math.max(1, ...top.map((c) => c.count));
                return top.map((c) => ({ label: c.label, percent: Math.round((c.count / max) * 100), valueLabel: c.count, detail: `${c.label} · ${c.count} recorded` }));
              })()}
              empty="No cases recorded yet."
            />
            <PercentBars
              neutral
              title="Cases by Severity"
              rows={(() => {
                const order = ['CRITICAL', 'SERIOUS', 'MODERATE', 'MINOR'];
                const rows = (data?.bySeverity || []).filter((x) => x.count > 0)
                  .sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
                const max = Math.max(1, ...rows.map((x) => x.count));
                return rows.map((x) => ({ label: pretty(x.severity), percent: Math.round((x.count / max) * 100), valueLabel: x.count, detail: `${pretty(x.severity)} · ${x.count} recorded` }));
              })()}
              empty="No cases recorded yet."
            />
          </Box>

          {/* Every SHEQ measure, grouped by the part of SHEQ it belongs to. */}
          <SectionLabel>Every SHEQ measure</SectionLabel>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(3, minmax(0, 1fr))' }, gap: 1.75, mb: 2 }}>
            {DOMAINS.map((dom, i) => (
              <DomainCard key={dom.name} delay={i * 45} identity={dom.identity} icon={dom.icon} name={dom.name}
                subtitle={dom.subtitle} lead={dom.lead} rows={dom.rows} series={dom.series} trendNote={dom.trendNote}
                onOpen={go(dom.to)} />
            ))}
          </Box>

          <Panel title="Go to" subtitle="The rest of SHEQ" delay={120}>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 0.25 }}>
              {QUICK.map(([Icon, label, to]) => (
                <ButtonBase key={label} onClick={go(to)} onPointerEnter={() => prefetchRoute(to)} sx={{
                  ...d.focus, width: '100%', justifyContent: 'flex-start', gap: 1.1, px: 1, py: 0.8, borderRadius: '12px', textAlign: 'left',
                  '&:hover': { bgcolor: d.subtle, '& .chev': { transform: 'translateX(3px)', color: d.navy } },
                }}>
                  <Box sx={{ width: 28, height: 28, borderRadius: '9px', display: 'grid', placeItems: 'center', color: d.navy, bgcolor: alpha(d.navy, 0.1), flexShrink: 0 }}>
                    <Icon sx={{ fontSize: 16 }} />
                  </Box>
                  <Typography sx={{ flex: 1, fontSize: d.fs(13), fontWeight: 600 }}>{label}</Typography>
                  <ChevronRightRoundedIcon className="chev" sx={{ fontSize: 18, color: 'text.disabled', transition: 'transform .18s ease, color .18s ease' }} />
                </ButtonBase>
              ))}
            </Box>
          </Panel>
        </>
      )}
    </Deck>
  );
}
