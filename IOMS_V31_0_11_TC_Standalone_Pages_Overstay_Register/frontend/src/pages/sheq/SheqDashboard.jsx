import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, Chip, Grid, Skeleton, Stack, Typography } from '@mui/material';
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
import { HealthGauge } from '../../components/common/ui.jsx';
import { pretty } from '../fleet/_shared.js';
import {
  SheqShell, SheqKpiCard, SheqMiniCard, SheqSectionLabel, SheqChartPanel, useSheqCharts,
} from './_ui.jsx';

const SEV_COLOR = { MINOR: '#94a3b8', MODERATE: '#38bdf8', SERIOUS: '#f59e0b', CRITICAL: '#dc2626' };

export default function SheqDashboard() {
  const navigate = useNavigate();
  const charts = useSheqCharts();
  const [data, setData] = useState(null);
  const [controls, setControls] = useState({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      api.get('/sheq/dashboard').then((r) => r.data?.data || null).catch(() => null),
      api.get('/sheq/control-summary').then((r) => r.data?.data || {}).catch(() => ({})),
    ]).then(([dashboard, control]) => { setData(dashboard); setControls(control); }).finally(() => setLoading(false));
  }, []);

  if (loading) return (
    <SheqShell icon={HealthAndSafetyIcon} title="SHEQ Dashboard">
      <Grid container spacing={1.75}>{Array.from({ length: 8 }).map((_, i) => <Grid item xs={6} md={3} key={i}><Skeleton variant="rounded" height={96} sx={{ borderRadius: 3 }} /></Grid>)}</Grid>
    </SheqShell>
  );

  const k = data?.kpis || {};
  const cards = [
    { label: 'Open SHEQ Cases', value: k.open, icon: ReportProblemIcon, color: 'primary', onClick: () => navigate('/sheq/desk') },
    { label: 'Unassigned', value: k.unassigned, icon: InboxIcon, color: 'info', status: k.unassigned ? 'warning' : 'healthy', onClick: () => navigate('/sheq/desk') },
    { label: 'Critical Open', value: k.critical, icon: CrisisAlertIcon, color: 'error', status: k.critical ? 'critical' : 'healthy', onClick: () => navigate('/sheq/desk') },
    { label: 'SLA Overdue', value: k.slaOverdue, icon: AccessTimeIcon, color: 'warning', status: k.slaOverdue ? 'warning' : 'healthy', onClick: () => navigate('/sheq/desk') },
    { label: 'High-risk Trips', value: k.highRiskTrips, icon: LocalShippingIcon, color: 'error', status: k.highRiskTrips ? 'warning' : 'healthy', onClick: () => navigate('/sheq/fleet-safety') },
    { label: 'Road Patrol Alerts', value: k.criticalRoadPatrol, icon: ErrorOutlineIcon, color: 'warning', onClick: () => navigate('/sheq/fleet-safety') },
    { label: 'Open CAPA', value: k.correctiveOpen, icon: BuildCircleIcon, color: 'secondary', sub: `${k.correctiveOverdue || 0} overdue`, status: k.correctiveOverdue ? 'warning' : 'healthy', onClick: () => navigate('/sheq/actions') },
    { label: 'Inspections Due', value: k.inspectionsDue, icon: FactCheckIcon, color: 'success', sub: `${k.inspectionsFailed || 0} with findings`, onClick: () => navigate('/sheq/inspections') },
  ];

  const controlCards = [
    { label: 'Safety Observations', value: controls.observations, sub: `${controls.unsafeObservationsOpen || 0} unsafe open`, icon: VisibilityIcon, color: 'info', onClick: () => navigate('/sheq/observations') },
    { label: 'Active Permits', value: controls.activePermits, sub: `${controls.permitsExpiring7Days || 0} expiring ≤7d`, icon: GavelIcon, color: 'success', onClick: () => navigate('/sheq/permits') },
    { label: 'High-risk JSA', value: controls.highRiskJsa, icon: HealthAndSafetyIcon, color: controls.highRiskJsa ? 'warning' : 'success', onClick: () => navigate('/sheq/risk-register') },
    { label: 'Driver Coaching', value: controls.coachingOpen, sub: `${controls.coachingOverdue || 0} overdue`, icon: SchoolIcon, color: controls.coachingOverdue ? 'error' : 'primary', alert: !!controls.coachingOverdue, onClick: () => navigate('/sheq/driver-coaching') },
    { label: 'Contractor Attention', value: controls.contractorAttention, icon: EngineeringIcon, color: controls.contractorAttention ? 'warning' : 'success', onClick: () => navigate('/sheq/governance') },
    { label: 'Governance Overdue', value: controls.meetingActionsOverdue, sub: `${controls.meetingsPlanned || 0} planned`, icon: GroupsIcon, color: controls.meetingActionsOverdue ? 'error' : 'primary', alert: !!controls.meetingActionsOverdue, onClick: () => navigate('/sheq/governance') },
  ];

  const preventionCards = [
    { label: 'Environmental Events', value: k.environmentalOpen, icon: RecyclingIcon, color: 'success', onClick: () => navigate('/sheq/environment') },
    { label: 'Quality NCRs', value: k.qualityNcrOpen, icon: VerifiedIcon, color: 'secondary', onClick: () => navigate('/sheq/quality') },
    { label: 'PPE Low Stock', value: k.ppeLowStock, icon: BuildCircleIcon, color: 'warning', onClick: () => navigate('/sheq/assurance') },
    { label: 'Training Expired', value: k.trainingExpired, icon: SchoolIcon, color: 'error', onClick: () => navigate('/sheq/assurance') },
    { label: 'Emergency Equipment', value: k.emergencyEquipmentAttention, icon: FireExtinguisherIcon, color: 'error', onClick: () => navigate('/sheq/assurance') },
  ];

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
    <SheqShell
      icon={HealthAndSafetyIcon}
      title="SHEQ Dashboard"
      action={(
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <Button size="small" onClick={() => navigate('/sheq/desk')}>My Desk</Button>
          <Button size="small" onClick={() => navigate('/sheq/observe')}>Observation</Button>
          <Button size="small" onClick={() => navigate('/report')}>Report Issue</Button>
        </Stack>
      )}
    >

      <Grid container spacing={1.25}>
        {cards.map((c) => <Grid item xs={6} sm={4} md={3} key={c.label}><SheqKpiCard {...c} /></Grid>)}
      </Grid>

      <SheqSectionLabel>Controls</SheqSectionLabel>
      <Grid container spacing={1.25}>
        {controlCards.map((c) => <Grid item xs={6} sm={4} md={3} key={c.label}><SheqMiniCard {...c} /></Grid>)}
      </Grid>

      <SheqSectionLabel>Prevention</SheqSectionLabel>
      <Grid container spacing={1.25} sx={{ mb: 0.5 }}>
        {preventionCards.map((c) => <Grid item xs={6} sm={4} md={3} key={c.label}><SheqMiniCard {...c} /></Grid>)}
      </Grid>

      <Grid container spacing={2} sx={{ mt: 0.5 }}>
        <Grid item xs={12} lg={8}>
          <SheqChartPanel
            title="Cases by month"
            action={<Chip size="small" label={`${k.nearMiss || 0} near misses`} sx={{ fontWeight: 700, bgcolor: (t) => alpha(t.palette.warning.main, 0.14), color: 'warning.main' }} />}
            height={280}
          >
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data?.trend || []} margin={{ top: 8, right: 12, left: -8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="4 4" stroke={charts.gridStroke} vertical={false} />
                <XAxis dataKey="month" tick={charts.tick} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tick={charts.tick} tickLine={false} axisLine={false} width={32} />
                <Tooltip contentStyle={charts.tooltipStyle} />
                <Line type="monotone" dataKey="incidents" stroke={charts.primary} strokeWidth={2.5} name="Cases" dot={{ r: 2.5, strokeWidth: 0, fill: charts.primary }} activeDot={{ r: 5 }} />
                <Line type="monotone" dataKey="nearMisses" stroke={charts.warning} strokeWidth={2.5} name="Near misses" dot={{ r: 2.5, strokeWidth: 0, fill: charts.warning }} activeDot={{ r: 5 }} />
              </LineChart>
            </ResponsiveContainer>
          </SheqChartPanel>
        </Grid>
        <Grid item xs={12} lg={4}>
          <SheqChartPanel title="CAPA closure" height={280}>
            <Stack alignItems="center" sx={{ py: 0.5 }}>
              {k.closureRate == null ? <Typography color="text.secondary" sx={{ py: 6 }}>No actions yet</Typography> : <HealthGauge value={k.closureRate} label={`${k.closureRate}% closed`} size={110} />}
            </Stack>
            <Stack spacing={0.75} sx={{ mt: 0.5 }}>
              <Stack direction="row" justifyContent="space-between" sx={{ p: 1, borderRadius: 2, bgcolor: (t) => alpha(t.palette.text.primary, t.palette.mode === 'light' ? 0.03 : 0.06) }}>
                <Typography variant="caption" color="text.secondary">Open investigations</Typography>
                <Typography variant="caption" fontWeight={900}>{k.investigationsOpen || 0}</Typography>
              </Stack>
              <Stack direction="row" justifyContent="space-between" sx={{ p: 1, borderRadius: 2, bgcolor: (t) => alpha(t.palette.text.primary, t.palette.mode === 'light' ? 0.03 : 0.06) }}>
                <Typography variant="caption" color="text.secondary">Planned toolbox talks</Typography>
                <Typography variant="caption" fontWeight={900}>{k.toolboxPlanned || 0}</Typography>
              </Stack>
            </Stack>
          </SheqChartPanel>
        </Grid>

        <Grid item xs={12} md={7}>
          <SheqChartPanel title="Cases by area" height={250}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={(data?.byArea || []).map((x) => ({ area: pretty(x.area), count: x.count }))} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="4 4" stroke={charts.gridStroke} vertical={false} />
                <XAxis dataKey="area" tick={charts.tick} interval={0} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tick={charts.tick} tickLine={false} axisLine={false} width={32} />
                <Tooltip contentStyle={charts.tooltipStyle} cursor={{ fill: alpha(charts.barFill, 0.08) }} />
                <Bar dataKey="count" fill={charts.barFill} radius={[6, 6, 0, 0]} maxBarSize={48} />
              </BarChart>
            </ResponsiveContainer>
          </SheqChartPanel>
        </Grid>
        <Grid item xs={12} md={5}>
          <SheqChartPanel title="Severity" height={250}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={(data?.bySeverity || []).map((x) => ({ severity: x.severity, count: x.count }))} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="4 4" stroke={charts.gridStroke} vertical={false} />
                <XAxis dataKey="severity" tick={charts.tick} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tick={charts.tick} tickLine={false} axisLine={false} width={32} />
                <Tooltip contentStyle={charts.tooltipStyle} />
                <Bar dataKey="count" radius={[6, 6, 0, 0]} maxBarSize={48}>
                  {(data?.bySeverity || []).map((x) => <Cell key={x.severity} fill={SEV_COLOR[x.severity] || charts.gridStroke} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </SheqChartPanel>
        </Grid>

        <Grid item xs={12} md={8}>
          <SheqChartPanel title="Recent cases" action={<Button size="small" onClick={() => navigate('/sheq/desk')} endIcon={<PlaylistAddCheckIcon fontSize="small" />}>Desk</Button>} height="auto">
            {(data?.recent || []).length ? (
              <Stack spacing={0.65}>
                {data.recent.map((r) => (
                  <Stack key={r.id} direction="row" spacing={1} alignItems="center" onClick={() => navigate(`/sheq/cases/${r.id}`)}
                    sx={{ p: 1, borderRadius: 2, cursor: 'pointer', border: '1px solid transparent', transition: '.16s ease', '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.06), borderColor: (t) => alpha(t.palette.primary.main, 0.22) } }}>
                    <Chip size="small" label={r.reportNumber} sx={{ fontWeight: 700 }} />
                    <Chip size="small" label={r.severity} sx={{ fontWeight: 700, bgcolor: (t) => alpha(SEV_COLOR[r.severity] || t.palette.text.disabled, 0.16), color: SEV_COLOR[r.severity] || 'text.secondary' }} />
                    <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>{pretty(r.serviceArea)} · {r.categoryLabel || '—'}</Typography>
                    <Chip size="small" variant="outlined" label={pretty(r.status)} />
                    <Typography variant="caption" color="text.secondary" sx={{ display: { xs: 'none', sm: 'block' } }}>{new Date(r.createdAt).toLocaleDateString()}</Typography>
                  </Stack>
                ))}
              </Stack>
            ) : <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>No SHEQ cases yet.</Typography>}
          </SheqChartPanel>
        </Grid>
        <Grid item xs={12} md={4}>
          <SheqChartPanel title="Quick links" height="auto">
            <Stack spacing={0.65}>
              {quickOps.map(([Icon, label, to]) => (
                <Stack key={label} direction="row" alignItems="center" spacing={1} onClick={() => navigate(to)}
                  sx={{ p: 0.95, borderRadius: 2, cursor: 'pointer', border: '1px solid', borderColor: 'divider', bgcolor: (t) => alpha(t.palette.text.primary, t.palette.mode === 'light' ? 0.015 : 0.04), transition: '.16s ease', '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.08), borderColor: 'primary.main' } }}>
                  <Box sx={{ width: 28, height: 28, borderRadius: 1.75, display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12), flexShrink: 0 }}><Icon sx={{ fontSize: 16 }} /></Box>
                  <Typography variant="body2" fontWeight={600} sx={{ lineHeight: 1.25 }}>{label}</Typography>
                </Stack>
              ))}
            </Stack>
          </SheqChartPanel>
        </Grid>
      </Grid>
    </SheqShell>
  );
}
