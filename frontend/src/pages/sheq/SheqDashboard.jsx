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
import { Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../../api/client.js';
import { pretty } from '../fleet/_shared.js';
import { Deck, DeckShimmer, Glass, Hero, StatusPill, useDeck } from '../../components/dashboard/commandUi.jsx';
import { prefetchRoute } from '../../utils/prefetchRoute.js';
import { useSheqCharts } from './_ui.jsx';
import { AREA_COLORS, BarList, ChartTip, DomainCard, Panel, SEV_COLOR } from './sheqDeck.jsx';

const n = (v) => Number(v || 0);
const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      api.get('/sheq/dashboard', { _silent: true }).then((r) => r.data?.data || null).catch(() => null),
      api.get('/sheq/control-summary', { _silent: true }).then((r) => r.data?.data || {}).catch(() => ({})),
    ]).then(([dashboard, control]) => {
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
  const severity = useMemo(() => (data?.bySeverity || []).filter((x) => x.count > 0)
    .map((x) => ({ key: x.severity, name: pretty(x.severity), value: x.count, fill: SEV_COLOR[x.severity] || '#94a3b8' })), [data]);
  const sevTotal = severity.reduce((s, x) => s + x.value, 0);
  const areas = (data?.byArea || []).map((x, i) => ({ name: pretty(x.area), value: x.count, color: AREA_COLORS[i % AREA_COLORS.length] }));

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
        { label: 'On track', value: 0, tone: 'info', display: `${onTrackPct}%` },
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

  return (
    <Deck label="SHEQ dashboard">
      <Hero
        kicker="SHEQ · Safety, health, environment & quality"
        title="SHEQ command"
        lede={data
          ? (calm ? `${greeting()}. Nothing needs action — cases, controls and prevention are on track.` : `${greeting()}. ${open.length} thing${open.length === 1 ? '' : 's'} need${open.length === 1 ? 's' : ''} action · ${openCases} open case${openCases === 1 ? '' : 's'}.`)
          : 'Cases, controls and the work that keeps the fleet safe.'}
        status={data && <StatusPill label={calm ? 'All clear' : `${open.length} to do`} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
        refreshing={loading}
        onRefresh={load}
        refreshLabel="Refresh SHEQ dashboard"
        links={[
          { label: 'My desk', onClick: go('/sheq/desk'), onPointerEnter: () => prefetchRoute('/sheq/desk') },
          { label: 'Log observation', onClick: go('/sheq/observe') },
          { label: 'Report issue', onClick: go('/report'), onPointerEnter: () => prefetchRoute('/report') },
          { label: 'Reports', onClick: go('/sheq/reports') },
        ]}
      />

      {error && !data ? (
        <Glass sx={{ py: 6, textAlign: 'center' }}>
          <Typography sx={{ fontWeight: 700, mb: 1.5 }}>Could not load the SHEQ dashboard.</Typography>
          <Button variant="contained" disableElevation onClick={load} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>Try again</Button>
        </Glass>
      ) : (
        <>
          {/* Six domains instead of twenty-two separate KPI cards. Every metric
              that had its own card still appears, as a row inside the domain it
              belongs to, so nothing was dropped to make the page quieter. */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(3, minmax(0, 1fr))' }, gap: 1.75, mb: 2 }}>
            {DOMAINS.map((dom, i) => (
              <DomainCard key={dom.name} delay={i * 45} identity={dom.identity} icon={dom.icon} name={dom.name}
                subtitle={dom.subtitle} lead={dom.lead} rows={dom.rows} series={dom.series} trendNote={dom.trendNote}
                onOpen={go(dom.to)} />
            ))}
          </Box>

          {/* Charts only when there is something to draw — a blank axis is worse
              than no chart. */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1.75fr) minmax(0, 1fr)' }, gap: 1.75, mb: 2 }}>
            <Panel title="Cases by month" subtitle="Cases and near misses · last 6 months" delay={120}
              action={<StatusPill label={`${n(k.nearMiss)} near misses`} tone={n(k.nearMiss) ? 'warning' : 'info'} />}>
              <Box sx={{ height: 250 }}>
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
                      <Area type="monotone" dataKey="incidents" name="Cases" stroke={charts.primary} strokeWidth={2.75} fill="url(#sheqDashCases)" dot={false} activeDot={{ r: 5, strokeWidth: 2, stroke: '#fff' }} animationDuration={1100} />
                      <Area type="monotone" dataKey="nearMisses" name="Near misses" stroke={charts.warning} strokeWidth={2.75} fill="url(#sheqDashNear)" dot={false} activeDot={{ r: 5, strokeWidth: 2, stroke: '#fff' }} animationDuration={1300} />
                    </AreaChart>
                  </ResponsiveContainer>
                ) : <ChartEmpty text="Cases appear here once the first one is logged" />}
              </Box>
            </Panel>

            <Panel title="How serious" subtitle="All recorded cases by severity" delay={160}>
              {sevTotal ? (
                <>
                  <Box sx={{ position: 'relative', height: 180 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={severity} dataKey="value" nameKey="name" innerRadius={55} outerRadius={80} paddingAngle={3} cornerRadius={8} stroke="none" animationDuration={1000}>
                          {severity.map((s) => <Cell key={s.key} fill={s.fill} />)}
                        </Pie>
                        <Tooltip content={<ChartTip />} />
                      </PieChart>
                    </ResponsiveContainer>
                    <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none' }}>
                      <Box sx={{ textAlign: 'center' }}>
                        <Typography sx={{ fontSize: d.fs(26), fontWeight: 800, letterSpacing: '-0.04em', lineHeight: 1 }}>{sevTotal}</Typography>
                        <Typography sx={{ fontSize: d.fs(11), color: 'text.secondary' }}>cases</Typography>
                      </Box>
                    </Box>
                  </Box>
                  <Box sx={{ display: 'grid', gap: '1px', bgcolor: d.border, borderRadius: '12px', overflow: 'hidden', border: `1px solid ${d.border}`, mt: 1.5 }}>
                    {severity.map((s) => (
                      <Stack key={s.key} direction="row" alignItems="center" spacing={1} sx={{ bgcolor: 'background.paper', px: 1.3, py: 0.7 }}>
                        <Box sx={{ width: 8, height: 8, borderRadius: '3px', bgcolor: s.fill, flexShrink: 0 }} />
                        <Typography sx={{ flex: 1, fontSize: d.fs(12.5), color: 'text.secondary' }} noWrap>{s.name}</Typography>
                        <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                          {s.value}
                          <Box component="span" sx={{ color: 'text.disabled', fontWeight: 600 }}> · {Math.round((s.value / sevTotal) * 100)}%</Box>
                        </Typography>
                      </Stack>
                    ))}
                  </Box>
                </>
              ) : <ChartEmpty text="No cases recorded yet" />}
            </Panel>
          </Box>

          {/* Each card keeps its own height instead of stretching to the tallest one. */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) minmax(0, 1.4fr) minmax(0, 1fr)' }, gap: 1.75, alignItems: 'start' }}>
            <Panel title="Where cases come from" subtitle="By SHEQ area" delay={100}>
              <BarList rows={areas} emptyText="No cases by area yet" />
            </Panel>

            <Panel title="Recent cases" subtitle="Newest first" delay={140}
              action={<ButtonBase onClick={go('/sheq/desk')} sx={{ ...d.focus, height: 30, px: 1.3, borderRadius: 999, fontSize: d.fs(12.5), fontWeight: 700, color: d.navy, bgcolor: alpha(d.navy, 0.08) }}>Open desk</ButtonBase>}>
              {(data?.recent || []).length ? (
                <Stack spacing={0.5}>
                  {data.recent.map((r, i) => {
                    const c = SEV_COLOR[r.severity] || '#94a3b8';
                    return (
                      <ButtonBase key={r.id} onClick={go(`/sheq/cases/${r.id}`)} sx={{
                        ...d.focus, width: '100%', justifyContent: 'flex-start', gap: 1.25, px: 1.1, py: 1, borderRadius: '14px', textAlign: 'left',
                        animation: 'deckFade .4s ease both', animationDelay: `${180 + i * 40}ms`, '&:hover': { bgcolor: d.subtle },
                      }}>
                        <Box sx={{ width: 4, alignSelf: 'stretch', borderRadius: 99, bgcolor: c, flexShrink: 0 }} />
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Stack direction="row" spacing={0.75} alignItems="center">
                            <Typography sx={{ fontSize: d.fs(13), fontWeight: 750 }} noWrap>{r.reportNumber}</Typography>
                            <Box sx={{ px: 0.8, height: 20, display: 'inline-flex', alignItems: 'center', borderRadius: 999, fontSize: d.fs(10.5), fontWeight: 700, color: c, bgcolor: alpha(c, 0.12) }}>{pretty(r.severity)}</Box>
                          </Stack>
                          <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }} noWrap>{pretty(r.serviceArea)} · {r.categoryLabel || '—'} · {pretty(r.status)}</Typography>
                        </Box>
                        <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary', flexShrink: 0 }}>{ago(r.createdAt)}</Typography>
                      </ButtonBase>
                    );
                  })}
                </Stack>
              ) : <Typography sx={{ py: 4, textAlign: 'center', color: 'text.secondary', fontWeight: 600 }}>No SHEQ cases yet</Typography>}
            </Panel>

            <Panel title="Go to" subtitle="The rest of SHEQ" delay={180}>
              <Box sx={{ display: 'grid', gridTemplateColumns: '1fr', gap: 0.25 }}>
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
          </Box>
        </>
      )}
    </Deck>
  );
}
