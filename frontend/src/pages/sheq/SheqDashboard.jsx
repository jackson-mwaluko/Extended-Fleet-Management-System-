import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Box, Button, ButtonBase, Grid, Skeleton, Stack, Typography, useTheme } from '@mui/material';
import { alpha } from '@mui/material/styles';
import ReportProblemIcon from '@mui/icons-material/ReportProblemOutlined';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import CrisisAlertIcon from '@mui/icons-material/CrisisAlertOutlined';
import BuildCircleIcon from '@mui/icons-material/BuildCircleOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import PlaylistAddCheckIcon from '@mui/icons-material/PlaylistAddCheckOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import AccessTimeIcon from '@mui/icons-material/AccessTimeOutlined';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import RecyclingIcon from '@mui/icons-material/RecyclingOutlined';
import VerifiedIcon from '@mui/icons-material/VerifiedOutlined';
import SchoolIcon from '@mui/icons-material/SchoolOutlined';
import FireExtinguisherIcon from '@mui/icons-material/FireExtinguisherOutlined';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import EngineeringIcon from '@mui/icons-material/EngineeringOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Cell } from 'recharts';
import { api } from '../../api/client.js';
import { pretty } from '../fleet/_shared.js';
import { tooltipStyle } from '../fleet/_ui.jsx';
import { Deck, Eyebrow, Glass, Hero, Ring, Stat, StatusPill } from '../../components/dashboard/commandUi.jsx';
import { prefetchRoute } from '../../utils/prefetchRoute.js';

const SEV_COLOR = { MINOR: '#94a3b8', MODERATE: '#38bdf8', SERIOUS: '#f59e0b', CRITICAL: '#dc2626' };

function Hint({ children }) {
  return <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{children}</Typography>;
}

function Panel({ title, hint, action, children, sx }) {
  return (
    <Glass sx={{ p: 2.4, height: '100%', display: 'flex', flexDirection: 'column', ...sx }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>{title}</Typography>
          {hint && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{hint}</Typography>}
        </Box>
        {action}
      </Stack>
      <Box sx={{ flex: 1, minHeight: 0, mt: 1.25 }}>{children}</Box>
    </Glass>
  );
}

export default function SheqDashboard() {
  const theme = useTheme();
  const navigate = useNavigate();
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
  const live = (value, tone) => (Number(value) > 0 ? tone : 'info');
  const pressure = [
    k.critical, k.slaOverdue, k.unassigned, k.highRiskTrips, k.criticalRoadPatrol, k.correctiveOverdue,
    controls.highRiskJsa, controls.coachingOverdue, controls.contractorAttention, controls.meetingActionsOverdue,
    k.ppeLowStock, k.trainingExpired, k.emergencyEquipmentAttention,
  ].reduce((sum, n) => sum + Number(n || 0), 0);
  const calm = Boolean(data) && pressure === 0;
  const tick = { fontSize: 11, fill: theme.palette.text.secondary };
  const grid = alpha(theme.palette.divider, 0.7);

  const quickOps = [
    [InboxIcon, 'Respond on My SHEQ Desk', '/sheq/desk'],
    [LocalShippingIcon, 'Driver & Truck Safety', '/sheq/fleet-safety'],
    [PlaylistAddCheckIcon, 'Corrective Actions', '/sheq/actions'],
    [FactCheckIcon, 'Inspections', '/sheq/inspections'],
    [GroupsIcon, 'Toolbox Talks', '/sheq/toolbox-talks'],
    [RecyclingIcon, 'Environment', '/sheq/environment'],
    [VerifiedIcon, 'Quality & NCR', '/sheq/quality'],
    [SchoolIcon, 'Assurance Centre', '/sheq/assurance'],
    [GavelIcon, 'Permit to Work', '/sheq/permits'],
    [VisibilityIcon, 'Safety Observations', '/sheq/observations'],
    [GroupsIcon, 'Governance & Readiness', '/sheq/governance'],
  ];

  return (
    <Deck label="SHEQ dashboard">
      <Hero
        kicker="SHEQ"
        title="SHEQ"
        lede={data
          ? (calm ? 'Cases, controls and prevention work are quiet.' : 'Critical cases, overdue work and open controls that need a look.')
          : 'Cases, controls and the work that keeps the fleet safe.'}
        status={data && <StatusPill label={calm ? 'All clear' : 'Needs a look'} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
        refreshing={loading}
        onRefresh={load}
        refreshLabel="Refresh SHEQ dashboard"
        links={[
          { label: 'My desk', onClick: () => navigate('/sheq/desk'), onPointerEnter: () => prefetchRoute('/sheq/desk') },
          { label: 'Observation', onClick: () => navigate('/sheq/observe') },
          { label: 'Report issue', onClick: () => navigate('/report'), onPointerEnter: () => prefetchRoute('/report') },
        ]}
      />

      {error && !data ? (
        <Glass sx={{ py: 6, textAlign: 'center' }}>
          <Typography sx={{ fontWeight: 700, mb: 1.5 }}>Could not load the SHEQ dashboard.</Typography>
          <Button variant="contained" disableElevation onClick={load} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>Try again</Button>
        </Glass>
      ) : !data ? (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, 1fr)' }, gap: 1.75 }}>
          {[0, 1, 2, 3, 4, 5, 6, 7].map((key) => <Skeleton key={key} variant="rounded" height={132} sx={{ borderRadius: '22px' }} />)}
        </Box>
      ) : (
        <Stack spacing={2.25}>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.75 }}>
            <Stat icon={ReportProblemIcon} tone="info" label="Open cases" value={k.open || 0} onClick={() => navigate('/sheq/desk')} detail={<Hint>On the desk</Hint>} />
            <Stat icon={InboxIcon} tone={live(k.unassigned, 'warning')} label="Unassigned" value={k.unassigned || 0} onClick={() => navigate('/sheq/desk')} detail={<Hint>Waiting for an owner</Hint>} />
            <Stat icon={CrisisAlertIcon} tone={live(k.critical, 'error')} label="Critical open" value={k.critical || 0} onClick={() => navigate('/sheq/desk')} detail={<Hint>Needs a response</Hint>} />
            <Stat icon={AccessTimeIcon} tone={live(k.slaOverdue, 'warning')} label="SLA overdue" value={k.slaOverdue || 0} onClick={() => navigate('/sheq/desk')} detail={<Hint>Past the resolve time</Hint>} />
            <Stat icon={LocalShippingIcon} tone={live(k.highRiskTrips, 'warning')} label="High-risk trips" value={k.highRiskTrips || 0} onClick={() => navigate('/sheq/fleet-safety')} detail={<Hint>Flagged journeys</Hint>} />
            <Stat icon={ErrorOutlineIcon} tone={live(k.criticalRoadPatrol, 'warning')} label="Road patrol alerts" value={k.criticalRoadPatrol || 0} onClick={() => navigate('/sheq/fleet-safety')} detail={<Hint>Critical alerts</Hint>} />
            <Stat icon={BuildCircleIcon} tone={live(k.correctiveOverdue, 'warning')} label="Open CAPA" value={k.correctiveOpen || 0} onClick={() => navigate('/sheq/actions')} detail={<Hint>{k.correctiveOverdue || 0} overdue</Hint>} />
            <Stat icon={FactCheckIcon} tone={live(k.inspectionsFailed, 'warning')} label="Inspections due" value={k.inspectionsDue || 0} onClick={() => navigate('/sheq/inspections')} detail={<Hint>{k.inspectionsFailed || 0} with findings</Hint>} />
          </Box>
          {(k.workshopAwaitingSheq || 0) > 0 && (
            <Alert severity="warning" icon={<LocalShippingIcon />} sx={{ borderRadius: '18px', alignItems: 'center' }}
              action={<Button color="inherit" size="small" onClick={() => navigate('/sheq/workshop-releases')} sx={{ fontWeight: 800 }}>Test &amp; release</Button>}>
              <strong>{k.workshopAwaitingSheq} repaired truck{k.workshopAwaitingSheq === 1 ? '' : 's'}</strong> waiting for SHEQ testing before {k.workshopAwaitingSheq === 1 ? 'it goes' : 'they go'} back to Fleet.
            </Alert>
          )}

          <Box>
            <Eyebrow>Controls</Eyebrow>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, minmax(0, 1fr))' }, gap: 1.75, mt: 1.25 }}>
              <Stat icon={VisibilityIcon} tone={live(controls.unsafeObservationsOpen, 'warning')} label="Safety observations" value={controls.observations || 0} onClick={() => navigate('/sheq/observations')} detail={<Hint>{controls.unsafeObservationsOpen || 0} unsafe open</Hint>} />
              <Stat icon={GavelIcon} tone={live(controls.permitsExpiring7Days, 'warning')} label="Active permits" value={controls.activePermits || 0} onClick={() => navigate('/sheq/permits')} detail={<Hint>{controls.permitsExpiring7Days || 0} expiring ≤7d</Hint>} />
              <Stat icon={HealthAndSafetyIcon} tone={live(controls.highRiskJsa, 'warning')} label="High-risk JSA" value={controls.highRiskJsa || 0} onClick={() => navigate('/sheq/risk-register')} detail={<Hint>Job safety analysis</Hint>} />
              <Stat icon={SchoolIcon} tone={live(controls.coachingOverdue, 'error')} label="Driver coaching" value={controls.coachingOpen || 0} onClick={() => navigate('/sheq/driver-coaching')} detail={<Hint>{controls.coachingOverdue || 0} overdue</Hint>} />
              <Stat icon={EngineeringIcon} tone={live(controls.contractorAttention, 'warning')} label="Contractor attention" value={controls.contractorAttention || 0} onClick={() => navigate('/sheq/governance')} detail={<Hint>Needs a follow-up</Hint>} />
              <Stat icon={GroupsIcon} tone={live(controls.meetingActionsOverdue, 'error')} label="Governance overdue" value={controls.meetingActionsOverdue || 0} onClick={() => navigate('/sheq/governance')} detail={<Hint>{controls.meetingsPlanned || 0} planned</Hint>} />
            </Box>
          </Box>

          <Box>
            <Eyebrow>Prevention</Eyebrow>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(5, minmax(0, 1fr))' }, gap: 1.75, mt: 1.25 }}>
              <Stat icon={RecyclingIcon} tone={live(k.environmentalOpen, 'warning')} label="Environmental events" value={k.environmentalOpen || 0} onClick={() => navigate('/sheq/environment')} detail={<Hint>Open events</Hint>} />
              <Stat icon={VerifiedIcon} tone={live(k.qualityNcrOpen, 'warning')} label="Quality NCRs" value={k.qualityNcrOpen || 0} onClick={() => navigate('/sheq/quality')} detail={<Hint>Open nonconformances</Hint>} />
              <Stat icon={BuildCircleIcon} tone={live(k.ppeLowStock, 'warning')} label="PPE low stock" value={k.ppeLowStock || 0} onClick={() => navigate('/sheq/assurance')} detail={<Hint>Below the minimum</Hint>} />
              <Stat icon={SchoolIcon} tone={live(k.trainingExpired, 'error')} label="Training expired" value={k.trainingExpired || 0} onClick={() => navigate('/sheq/assurance')} detail={<Hint>Needs renewal</Hint>} />
              <Stat icon={FireExtinguisherIcon} tone={live(k.emergencyEquipmentAttention, 'error')} label="Emergency equipment" value={k.emergencyEquipmentAttention || 0} onClick={() => navigate('/sheq/assurance')} detail={<Hint>Needs attention</Hint>} />
            </Box>
          </Box>

          <Grid container spacing={2}>
            <Grid item xs={12} lg={8}>
              <Panel title="Cases by month" hint="Incidents and near misses over the recent months." action={<StatusPill label={`${k.nearMiss || 0} near misses`} tone={k.nearMiss ? 'warning' : 'info'} />} sx={{ minHeight: 340 }}>
                {(data?.trend || []).length ? (
                  <Box sx={{ height: 250 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={data.trend} margin={{ top: 12, right: 8, left: 0, bottom: 0 }}>
                        <CartesianGrid stroke={grid} vertical={false} />
                        <XAxis dataKey="month" tick={tick} tickLine={false} axisLine={false} />
                        <YAxis allowDecimals={false} tick={tick} tickLine={false} axisLine={false} width={32} />
                        <Tooltip contentStyle={tooltipStyle} />
                        <Line type="monotone" dataKey="incidents" stroke={theme.palette.primary.main} strokeWidth={2.5} name="Cases" dot={{ r: 2.5, strokeWidth: 0, fill: theme.palette.primary.main }} activeDot={{ r: 5 }} />
                        <Line type="monotone" dataKey="nearMisses" stroke={theme.palette.warning.main} strokeWidth={2.5} name="Near misses" dot={{ r: 2.5, strokeWidth: 0, fill: theme.palette.warning.main }} activeDot={{ r: 5 }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </Box>
                ) : <Typography sx={{ color: 'text.secondary', fontWeight: 600, py: 6 }}>No cases this period.</Typography>}
              </Panel>
            </Grid>
            <Grid item xs={12} lg={4}>
              <Panel title="CAPA closure" hint="How corrective actions are closing." sx={{ minHeight: 340 }}>
                <Stack alignItems="center" spacing={2} sx={{ py: 1 }}>
                  {k.closureRate == null
                    ? <Typography sx={{ color: 'text.secondary', fontWeight: 600, py: 4 }}>No actions yet</Typography>
                    : <Ring value={k.closureRate} caption="closed" />}
                </Stack>
                <Stack spacing={0.75}>
                  {[['Open investigations', k.investigationsOpen || 0], ['Planned toolbox talks', k.toolboxPlanned || 0]].map(([label, value]) => (
                    <Stack key={label} direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 1.25, py: 1, borderRadius: '14px', bgcolor: alpha(theme.palette.text.primary, theme.palette.mode === 'light' ? 0.035 : 0.06) }}>
                      <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{label}</Typography>
                      <Typography sx={{ fontSize: 13, fontWeight: 700 }}>{value}</Typography>
                    </Stack>
                  ))}
                </Stack>
              </Panel>
            </Grid>
            <Grid item xs={12} md={7}>
              <Panel title="Cases by area" hint="Where reports are coming from." sx={{ minHeight: 300 }}>
                {(data?.byArea || []).length ? (
                  <Box sx={{ height: 220 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.byArea.map((x) => ({ area: pretty(x.area), count: x.count }))} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                        <CartesianGrid stroke={grid} vertical={false} />
                        <XAxis dataKey="area" tick={tick} interval={0} tickLine={false} axisLine={false} />
                        <YAxis allowDecimals={false} tick={tick} tickLine={false} axisLine={false} width={32} />
                        <Tooltip contentStyle={tooltipStyle} cursor={{ fill: alpha(theme.palette.primary.main, 0.06) }} />
                        <Bar dataKey="count" fill={theme.palette.primary.main} radius={[8, 8, 0, 0]} maxBarSize={48} />
                      </BarChart>
                    </ResponsiveContainer>
                  </Box>
                ) : <Typography sx={{ color: 'text.secondary', fontWeight: 600, py: 4 }}>No cases by area yet.</Typography>}
              </Panel>
            </Grid>
            <Grid item xs={12} md={5}>
              <Panel title="Severity" hint="How serious the open picture is." sx={{ minHeight: 300 }}>
                {(data?.bySeverity || []).length ? (
                  <Box sx={{ height: 220 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.bySeverity.map((x) => ({ severity: x.severity, count: x.count }))} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                        <CartesianGrid stroke={grid} vertical={false} />
                        <XAxis dataKey="severity" tick={tick} tickLine={false} axisLine={false} />
                        <YAxis allowDecimals={false} tick={tick} tickLine={false} axisLine={false} width={32} />
                        <Tooltip contentStyle={tooltipStyle} />
                        <Bar dataKey="count" radius={[8, 8, 0, 0]} maxBarSize={48}>
                          {data.bySeverity.map((x) => <Cell key={x.severity} fill={SEV_COLOR[x.severity] || theme.palette.text.disabled} />)}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </Box>
                ) : <Typography sx={{ color: 'text.secondary', fontWeight: 600, py: 4 }}>No severity mix yet.</Typography>}
              </Panel>
            </Grid>
            <Grid item xs={12} md={8}>
              <Panel
                title="Recent cases"
                hint="Latest reports, newest first."
                action={(
                  <ButtonBase onClick={() => navigate('/sheq/desk')} sx={{ height: 32, px: 1.3, borderRadius: 999, fontSize: 12.5, fontWeight: 700, color: 'text.primary', bgcolor: alpha(theme.palette.primary.main, 0.08) }}>
                    Open desk
                  </ButtonBase>
                )}
              >
                {(data?.recent || []).length ? (
                  <Stack spacing={0.75}>
                    {data.recent.map((r) => (
                      <Stack
                        key={r.id}
                        direction="row"
                        spacing={1}
                        alignItems="center"
                        onClick={() => navigate(`/sheq/cases/${r.id}`)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate(`/sheq/cases/${r.id}`); } }}
                        sx={{ p: 1.1, borderRadius: '14px', cursor: 'pointer', '&:hover': { bgcolor: alpha(theme.palette.primary.main, 0.06) } }}
                      >
                        <Typography sx={{ fontSize: 12.5, fontWeight: 700, color: 'primary.main', flexShrink: 0 }}>{r.reportNumber}</Typography>
                        <Box sx={{ px: 0.9, py: 0.2, borderRadius: 999, fontSize: 11, fontWeight: 700, color: SEV_COLOR[r.severity] || 'text.secondary', bgcolor: alpha(SEV_COLOR[r.severity] || theme.palette.text.primary, 0.12) }}>{r.severity}</Box>
                        <Typography sx={{ flex: 1, minWidth: 0, fontSize: 13.5 }} noWrap>{pretty(r.serviceArea)} · {r.categoryLabel || '—'}</Typography>
                        <Typography sx={{ fontSize: 12, color: 'text.secondary', display: { xs: 'none', sm: 'block' } }}>{pretty(r.status)}</Typography>
                        <Typography sx={{ fontSize: 12, color: 'text.secondary', display: { xs: 'none', md: 'block' } }}>{new Date(r.createdAt).toLocaleDateString()}</Typography>
                      </Stack>
                    ))}
                  </Stack>
                ) : <Typography sx={{ color: 'text.secondary', fontWeight: 600, py: 3 }}>No SHEQ cases yet.</Typography>}
              </Panel>
            </Grid>
            <Grid item xs={12} md={4}>
              <Panel title="Quick links" hint="The rest of the SHEQ desk.">
                <Stack spacing={0.35}>
                  {quickOps.map(([Icon, label, to]) => (
                    <ButtonBase
                      key={label}
                      onClick={() => navigate(to)}
                      onPointerEnter={() => prefetchRoute(to)}
                      sx={{ width: '100%', justifyContent: 'flex-start', gap: 1.1, px: 1, py: 0.85, borderRadius: '14px', textAlign: 'left', '&:hover': { bgcolor: alpha(theme.palette.primary.main, 0.06) } }}
                    >
                      <Box sx={{ width: 28, height: 28, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: alpha(theme.palette.primary.main, 0.1), flexShrink: 0 }}>
                        <Icon sx={{ fontSize: 16 }} />
                      </Box>
                      <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>{label}</Typography>
                    </ButtonBase>
                  ))}
                </Stack>
              </Panel>
            </Grid>
          </Grid>
        </Stack>
      )}
    </Deck>
  );
}
