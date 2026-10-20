import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, ButtonBase, Stack, Typography, alpha } from '@mui/material';
import ReportProblemRoundedIcon from '@mui/icons-material/ReportProblemRounded';
import MoveToInboxRoundedIcon from '@mui/icons-material/MoveToInboxRounded';
import CrisisAlertRoundedIcon from '@mui/icons-material/CrisisAlertRounded';
import AccessTimeRoundedIcon from '@mui/icons-material/AccessTimeRounded';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';
import PanToolRoundedIcon from '@mui/icons-material/PanToolRounded';
import BuildCircleRoundedIcon from '@mui/icons-material/BuildCircleRounded';
import FactCheckRoundedIcon from '@mui/icons-material/FactCheckRounded';
import PlaylistAddCheckRoundedIcon from '@mui/icons-material/PlaylistAddCheckRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import RecyclingRoundedIcon from '@mui/icons-material/RecyclingRounded';
import VerifiedRoundedIcon from '@mui/icons-material/VerifiedRounded';
import SchoolRoundedIcon from '@mui/icons-material/SchoolRounded';
import FireExtinguisherRoundedIcon from '@mui/icons-material/FireExtinguisherRounded';
import GavelRoundedIcon from '@mui/icons-material/GavelRounded';
import VisibilityRoundedIcon from '@mui/icons-material/VisibilityRounded';
import EngineeringRoundedIcon from '@mui/icons-material/EngineeringRounded';
import HealthAndSafetyRoundedIcon from '@mui/icons-material/HealthAndSafetyRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded';
import { Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../../api/client.js';
import { pretty } from '../fleet/_shared.js';
import { Deck, DeckShimmer, Eyebrow, Glass, Hero, MixBar, Ring, SignalButton, StatusPill, useDeck } from '../../components/dashboard/commandUi.jsx';
import { prefetchRoute } from '../../utils/prefetchRoute.js';
import { useSheqCharts } from './_ui.jsx';
import { AREA_COLORS, BarList, ChartTip, Kpi, Panel, SEV_COLOR, SectionLabel } from './sheqDeck.jsx';

const n = (v) => Number(v || 0);
const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
const ago = (v) => {
  const days = Math.floor((Date.now() - new Date(v).getTime()) / 864e5);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
};

const QUICK = [
  [MoveToInboxRoundedIcon, 'My SHEQ desk', '/sheq/desk'],
  [LocalShippingRoundedIcon, 'Driver & truck safety', '/sheq/fleet-safety'],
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
    { key: 'unassigned', label: 'Cases nobody owns yet', value: n(k.unassigned), severity: 'warning', to: '/sheq/desk' },
    { key: 'patrol', label: 'Critical road patrol alerts', value: n(k.criticalRoadPatrol), severity: 'critical', to: '/sheq/fleet-safety' },
    { key: 'trips', label: 'High-risk journeys flagged', value: n(k.highRiskTrips), severity: 'warning', to: '/sheq/fleet-safety' },
    { key: 'capa', label: 'Corrective actions overdue', value: n(k.correctiveOverdue), severity: 'warning', to: '/sheq/actions' },
    { key: 'coaching', label: 'Driver coaching overdue', value: n(controls.coachingOverdue), severity: 'warning', to: '/sheq/driver-coaching' },
    { key: 'gov', label: 'Governance actions overdue', value: n(controls.meetingActionsOverdue), severity: 'warning', to: '/sheq/governance' },
    { key: 'training', label: 'People with expired training', value: n(k.trainingExpired), severity: 'warning', to: '/sheq/assurance' },
    { key: 'equipment', label: 'Emergency equipment needing attention', value: n(k.emergencyEquipmentAttention), severity: 'warning', to: '/sheq/assurance' },
    { key: 'ppe', label: 'PPE items below minimum stock', value: n(k.ppeLowStock), severity: 'info', to: '/sheq/assurance' },
  ];
  const open = todo.filter((t) => t.value > 0);
  const calm = Boolean(data) && !open.length;

  // "On track" = open cases that have an owner and are inside their resolve time.
  const openCases = n(k.open);
  const offTrack = Math.min(openCases, n(k.unassigned) + n(k.slaOverdue));
  const onTrackPct = openCases ? Math.round(((openCases - offTrack) / openCases) * 100) : 100;

  const trend = data?.trend || [];
  const severity = useMemo(() => (data?.bySeverity || []).filter((x) => x.count > 0)
    .map((x) => ({ key: x.severity, name: pretty(x.severity), value: x.count, fill: SEV_COLOR[x.severity] || '#94a3b8' })), [data]);
  const sevTotal = severity.reduce((s, x) => s + x.value, 0);
  const areas = (data?.byArea || []).map((x, i) => ({ name: pretty(x.area), value: x.count, color: AREA_COLORS[i % AREA_COLORS.length] }));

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
          {/* Spotlight + to-do */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1.55fr) minmax(0, 1fr)' }, gap: 1.75, mb: 2 }}>
            <Glass sx={{ p: { xs: 2.25, md: 2.75 } }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={3} alignItems={{ sm: 'center' }}>
                <Ring value={onTrackPct} caption="on track" />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Eyebrow>Cases right now</Eyebrow>
                  <Typography sx={{ mt: 0.6, fontSize: d.fs(22), fontWeight: 700, letterSpacing: '-0.03em' }}>
                    {openCases ? `${openCases} open case${openCases === 1 ? '' : 's'} · ${onTrackPct}% on track` : 'No open cases'}
                  </Typography>
                  <Typography sx={{ mt: 0.6, mb: 1.75, fontSize: d.fs(13.5), color: 'text.secondary' }}>
                    On track means the case has an owner and is still inside its resolve time.
                    {n(k.critical) ? ` ${k.critical} critical case${n(k.critical) === 1 ? '' : 's'} still open.` : ' No critical cases open.'}
                  </Typography>
                  <MixBar parts={severity.map((s) => ({ key: s.key, label: s.name, value: s.value, color: s.fill }))} empty="No cases recorded yet" />
                </Box>
              </Stack>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, minmax(0, 1fr))' }, gap: 1.25, mt: 2.25 }}>
                {[['Near misses', n(k.nearMiss)], ['Investigations', n(k.investigationsOpen)], ['CAPA closed', k.closureRate == null ? '—' : `${k.closureRate}%`], ['Toolbox talks planned', n(k.toolboxPlanned)]].map(([label, value]) => (
                  <Box key={label} sx={{ px: 1.4, py: 1.2, borderRadius: '16px', bgcolor: d.subtle }}>
                    <Typography sx={{ fontSize: d.fs(10.5), fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'text.secondary' }} noWrap>{label}</Typography>
                    <Typography sx={{ mt: 0.35, fontSize: d.fs(19), fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
                  </Box>
                ))}
              </Box>
            </Glass>

            <Glass delay={60}>
              <Box sx={{ px: 2.25, pt: 2, pb: 0.5 }}>
                <Typography sx={{ fontSize: d.fs(15), fontWeight: 700 }}>To do now</Typography>
                <Typography sx={{ fontSize: d.fs(12), color: 'text.secondary' }}>{open.length ? 'Most urgent first · tap to open' : 'Nothing is waiting on SHEQ'}</Typography>
              </Box>
              <Box sx={{ px: 1, pb: 1.25 }}>
                {open.length ? open.map((t) => <SignalButton key={t.key} label={t.label} value={t.value} severity={t.severity} onClick={go(t.to)} />) : (
                  <Stack alignItems="center" spacing={1} sx={{ py: 5, color: 'success.main' }}>
                    <TaskAltRoundedIcon sx={{ fontSize: 40 }} />
                    <Typography sx={{ fontWeight: 700 }}>All clear</Typography>
                  </Stack>
                )}
              </Box>
            </Glass>
          </Box>

          <SectionLabel>Cases · reported incidents, hazards and complaints</SectionLabel>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 2 }}>
            <Kpi delay={0} icon={ReportProblemRoundedIcon} label="Open cases" value={n(k.open)} tone="info" hint="Not yet resolved" onClick={go('/sheq/desk')} />
            <Kpi delay={45} icon={MoveToInboxRoundedIcon} label="Without an owner" value={n(k.unassigned)} tone={n(k.unassigned) ? 'warning' : 'success'} hint="Assign someone to handle them" onClick={go('/sheq/desk')} />
            <Kpi delay={90} icon={CrisisAlertRoundedIcon} label="Critical open" value={n(k.critical)} tone={n(k.critical) ? 'error' : 'success'} hint="Highest severity" onClick={go('/sheq/desk')} />
            <Kpi delay={135} icon={AccessTimeRoundedIcon} label="Past resolve time" value={n(k.slaOverdue)} tone={n(k.slaOverdue) ? 'error' : 'success'} hint="SLA breached" onClick={go('/sheq/desk')} />
          </Box>

          <SectionLabel>Road & trucks · what SHEQ controls on the fleet</SectionLabel>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 2 }}>
            <Kpi delay={160} icon={BuildCircleRoundedIcon} label="Waiting for SHEQ test" value={n(k.workshopAwaitingSheq)} tone={n(k.workshopAwaitingSheq) ? 'warning' : 'success'} hint="Repaired by Workshop · release or send back" onClick={go('/sheq/workshop-releases')} />
            <Kpi delay={205} icon={PanToolRoundedIcon} label="Trucks on SHEQ hold" value={n(k.trucksOnHold)} tone={n(k.trucksOnHold) ? 'warning' : 'success'} hint="Blocked from new trips" onClick={go('/sheq/fleet-safety')} />
            <Kpi delay={250} icon={LocalShippingRoundedIcon} label="High-risk journeys" value={n(k.highRiskTrips)} tone={n(k.highRiskTrips) ? 'warning' : 'success'} hint="Flagged trips" onClick={go('/sheq/fleet-safety')} />
            <Kpi delay={295} icon={ErrorOutlineRoundedIcon} label="Road patrol alerts" value={n(k.criticalRoadPatrol)} tone={n(k.criticalRoadPatrol) ? 'error' : 'success'} hint="Critical findings on the road" onClick={go('/sheq/fleet-safety')} />
          </Box>

          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 2fr) minmax(0, 1fr)' }, gap: 1.75, mb: 2 }}>
            <Panel title="Cases by month" subtitle="Cases and near misses · last 6 months" delay={120}
              action={<StatusPill label={`${n(k.nearMiss)} near misses`} tone={n(k.nearMiss) ? 'warning' : 'info'} />}>
              <Box sx={{ height: 250 }}>
                {trend.length ? (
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
                ) : <Typography sx={{ py: 10, textAlign: 'center', color: 'text.secondary', fontWeight: 600 }}>No cases in the last 6 months</Typography>}
              </Box>
            </Panel>

            <Panel title="How serious" subtitle="All recorded cases by severity" delay={160}>
              <Box sx={{ position: 'relative', height: 180 }}>
                {sevTotal ? (
                  <>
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
                        <Typography sx={{ fontSize: d.fs(26), fontWeight: 750, lineHeight: 1 }}>{sevTotal}</Typography>
                        <Typography sx={{ fontSize: d.fs(11), color: 'text.secondary' }}>cases</Typography>
                      </Box>
                    </Box>
                  </>
                ) : <Typography sx={{ py: 8, textAlign: 'center', color: 'text.secondary', fontWeight: 600 }}>No cases recorded</Typography>}
              </Box>
              <Stack spacing={0.6} sx={{ mt: 1 }}>
                {severity.map((s) => (
                  <Stack key={s.key} direction="row" alignItems="center" spacing={1} sx={{ px: 1, py: 0.6, borderRadius: '10px', bgcolor: d.subtle }}>
                    <Box sx={{ width: 9, height: 9, borderRadius: '3px', bgcolor: s.fill }} />
                    <Typography sx={{ flex: 1, fontSize: d.fs(12.5) }}>{s.name}</Typography>
                    <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 700 }}>{s.value}</Typography>
                  </Stack>
                ))}
              </Stack>
            </Panel>
          </Box>

          <SectionLabel>Controls · the work that prevents the next case</SectionLabel>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, minmax(0, 1fr))', xl: 'repeat(6, minmax(0, 1fr))' }, gap: 1.5, mb: 2 }}>
            <Kpi delay={0} icon={VisibilityRoundedIcon} label="Safety observations" value={n(controls.observations)} tone="info" hint={`${n(controls.unsafeObservationsOpen)} unsafe still open`} onClick={go('/sheq/observations')} />
            <Kpi delay={45} icon={GavelRoundedIcon} label="Active permits" value={n(controls.activePermits)} tone="info" hint={`${n(controls.permitsExpiring7Days)} expire within 7 days`} onClick={go('/sheq/permits')} />
            <Kpi delay={90} icon={HealthAndSafetyRoundedIcon} label="High-risk JSA" value={n(controls.highRiskJsa)} tone={n(controls.highRiskJsa) ? 'warning' : 'success'} hint="Job safety analyses" onClick={go('/sheq/risk-register')} />
            <Kpi delay={135} icon={SchoolRoundedIcon} label="Driver coaching" value={n(controls.coachingOpen)} tone={n(controls.coachingOverdue) ? 'error' : 'info'} hint={`${n(controls.coachingOverdue)} overdue`} onClick={go('/sheq/driver-coaching')} />
            <Kpi delay={180} icon={EngineeringRoundedIcon} label="Contractors to follow up" value={n(controls.contractorAttention)} tone={n(controls.contractorAttention) ? 'warning' : 'success'} hint="Documents or reviews" onClick={go('/sheq/governance')} />
            <Kpi delay={225} icon={GroupsRoundedIcon} label="Governance overdue" value={n(controls.meetingActionsOverdue)} tone={n(controls.meetingActionsOverdue) ? 'error' : 'success'} hint={`${n(controls.meetingsPlanned)} meetings planned`} onClick={go('/sheq/governance')} />
          </Box>

          <SectionLabel>Prevention & readiness</SectionLabel>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, minmax(0, 1fr))', xl: 'repeat(6, minmax(0, 1fr))' }, gap: 1.5, mb: 2 }}>
            <Kpi delay={0} icon={PlaylistAddCheckRoundedIcon} label="Corrective actions" value={n(k.correctiveOpen)} tone={n(k.correctiveOverdue) ? 'error' : 'info'} hint={`${n(k.correctiveOverdue)} overdue`} onClick={go('/sheq/actions')} />
            <Kpi delay={45} icon={FactCheckRoundedIcon} label="Inspections due" value={n(k.inspectionsDue)} tone={n(k.inspectionsFailed) ? 'warning' : 'info'} hint={`${n(k.inspectionsFailed)} with findings`} onClick={go('/sheq/inspections')} />
            <Kpi delay={90} icon={RecyclingRoundedIcon} label="Environmental events" value={n(k.environmentalOpen)} tone={n(k.environmentalOpen) ? 'warning' : 'success'} hint="Spills, waste, emissions" onClick={go('/sheq/environment')} />
            <Kpi delay={135} icon={VerifiedRoundedIcon} label="Quality NCRs" value={n(k.qualityNcrOpen)} tone={n(k.qualityNcrOpen) ? 'warning' : 'success'} hint="Open non-conformances" onClick={go('/sheq/quality')} />
            <Kpi delay={180} icon={SchoolRoundedIcon} label="Training expired" value={n(k.trainingExpired)} tone={n(k.trainingExpired) ? 'error' : 'success'} hint="People to retrain" onClick={go('/sheq/assurance')} />
            <Kpi delay={225} icon={FireExtinguisherRoundedIcon} label="Emergency equipment" value={n(k.emergencyEquipmentAttention)} tone={n(k.emergencyEquipmentAttention) ? 'error' : 'success'} hint={n(k.ppeLowStock) ? `${k.ppeLowStock} PPE items low` : 'PPE stock OK'} onClick={go('/sheq/assurance')} />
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
