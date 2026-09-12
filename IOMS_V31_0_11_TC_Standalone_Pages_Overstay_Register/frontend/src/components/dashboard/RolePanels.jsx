import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Grid, Card, CardActionArea, CardContent, Typography, Box, Stack, Chip, Skeleton,
  alpha, useTheme,
} from '@mui/material';
import DevicesIcon from '@mui/icons-material/DevicesOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import AccountBalanceWalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import InsightsIcon from '@mui/icons-material/InsightsOutlined';
import VerifiedUserIcon from '@mui/icons-material/VerifiedUserOutlined';
import AssignmentTurnedInIcon from '@mui/icons-material/AssignmentTurnedInOutlined';
import { api } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useNavigationExperience } from '../../utils/navigationExperience.js';
import { moduleForPath } from '../../utils/moduleAccess.js';

function Metric({ label, value, alert = false }) {
  return (
    <Box sx={{ minWidth: 0, flex: 1 }}>
      <Typography variant="h6" fontWeight={850} sx={{ color: alert ? 'error.main' : 'text.primary', lineHeight: 1.05 }}>{value ?? '—'}</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>{label}</Typography>
    </Box>
  );
}

function ModuleCard({ icon: Icon, title, subtitle, metrics, alertText, onOpen, loading, accent = 'primary' }) {
  const theme = useTheme();
  const color = theme.palette[accent]?.main || theme.palette.primary.main;
  return (
    <Grid item xs={12} md={6} xl={4}>
      <Card variant="outlined" sx={{
        height: '100%', position: 'relative', overflow: 'hidden',
        transition: 'transform .18s ease, box-shadow .18s ease, border-color .18s ease',
        '&:hover': { transform: 'translateY(-2px)', boxShadow: theme.ioms?.shadow?.medium, borderColor: alpha(color, 0.3) },
        '&::before': { content: '""', position: 'absolute', inset: '0 auto 0 0', width: 3, bgcolor: color, zIndex: 1 },
      }}>
        <CardActionArea onClick={onOpen} aria-label={`Open ${title}`}>
        <CardContent sx={{ p: 2.25, pl: 2.75, display: 'flex', flexDirection: 'column', minHeight: 190 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={2}>
            <Stack direction="row" spacing={1.35} alignItems="center" sx={{ minWidth: 0 }}>
              <Box sx={{ width: 42, height: 42, borderRadius: 2.3, display: 'grid', placeItems: 'center', bgcolor: alpha(color, 0.09), border: `1px solid ${alpha(color, 0.14)}`, color }}>
                <Icon />
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="subtitle1" fontWeight={850}>{title}</Typography>
                <Typography variant="caption" color="text.secondary">{subtitle}</Typography>
              </Box>
            </Stack>
            {alertText && <Chip size="small" color="error" icon={<WarningAmberIcon />} label={alertText} sx={{ fontWeight: 700 }} />}
          </Stack>

          {loading ? (
            <Stack direction="row" spacing={2.5} sx={{ mt: 2 }}><Skeleton width={70} height={42} /><Skeleton width={70} height={42} /><Skeleton width={70} height={42} /></Stack>
          ) : (
            <Stack direction="row" spacing={{ xs: 2, sm: 3 }} divider={<Box sx={{ width: '1px', bgcolor: 'divider' }} />} sx={{ mt: 2, minHeight: 44, p: 1.4, borderRadius: 2.5, bgcolor: alpha(theme.palette.text.primary, 0.022) }}>
              {(metrics || []).slice(0, 3).map((m) => <Metric key={m.label} {...m} />)}
            </Stack>
          )}

          <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 'auto', pt: 1.75, color, fontWeight: 750 }}>
            <Typography variant="caption" fontWeight={750}>Open workspace</Typography><ArrowForwardIcon sx={{ fontSize: 16 }} />
          </Stack>
        </CardContent>
        </CardActionArea>
      </Card>
    </Grid>
  );
}

const safeGet = async (url, params) => {
  try {
    const r = await api.get(url, { params, _silent: true });
    return r.data?.data ?? null;
  } catch {
    return null;
  }
};

// V18 single-dashboard module snapshots. This component deliberately summarizes
// every operational module the caller can actually see in the sidebar. Module
// dashboards are no longer required for managers to know what needs attention.
export default function RolePanels() {
  const nav = useNavigate();
  const { user } = useAuth();
  const { moduleGroups, moduleCount } = useNavigationExperience();
  const moduleNames = useMemo(() => new Set(moduleGroups.map((g) => g.group)), [moduleGroups]);
  const showManagementPulse = ['GCEO', 'GCFO', 'GENERAL_MANAGER'].includes(user?.role);
  const fleetSelfRole = ['TRANSPORT_COORDINATOR', 'DRIVER'].includes(user?.role);
  const effectiveModuleCount = moduleCount + (fleetSelfRole && !moduleNames.has('Fleet and Transport') ? 1 : 0);
  const [state, setState] = useState({});
  const [loading, setLoading] = useState(true);

  const has = (name) => moduleNames.has(name);
  const focusedDeskModules = new Set([
    has('ICT Operations') && 'ict', has('SHEQ') && 'sheq', has('Fleet and Transport') && 'fleet',
    has('Compliance') && 'compliance', has('Workshop and Maintenance') && 'workshop',
    has('People and Payroll') && 'peoplePayroll', has('Treasury') && 'treasury',
  ].filter(Boolean));
  const peopleGroup = moduleGroups.find((g) => g.group === 'People and Payroll');
  const hasPayrollNav = !!peopleGroup?.children?.some((section) => (section.items || []).some((item) => item.path?.startsWith('/payroll/')));
  const firstPath = (name, fallback) => {
    const group = moduleGroups.find((g) => g.group === name);
    return group?.children?.flatMap((s) => s.items || [])?.find((x) => x.path && x.path !== '/')?.path || fallback;
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      const jobs = [safeGet('/dashboard/my-desk').then((v) => ['desk', v])];
      if (showManagementPulse) jobs.push(safeGet('/dashboard/executive').then((v) => ['executive', v]));
      if (has('ICT Operations')) jobs.push(safeGet('/dashboard/stats').then((v) => ['ict', v]));
      if (has('SHEQ')) jobs.push(safeGet('/sheq/dashboard').then((v) => ['sheq', v]));
      if (has('Fleet and Transport') || fleetSelfRole) jobs.push(safeGet(user?.role === 'DRIVER' ? '/fleet/me/my-truck' : user?.role === 'TRANSPORT_COORDINATOR' ? '/fleet/my-fleet' : '/fleet/dashboard').then((v) => ['fleet', v]));
      if (has('Fleet and Transport') && !fleetSelfRole) jobs.push(safeGet('/fleet/connected/control-tower').then((v) => ['tower', v]));
      if (has('Compliance')) jobs.push(safeGet('/fleet/compliance/dashboard').then((v) => ['compliance', v]));
      if (has('Treasury')) jobs.push(safeGet('/treasury/sidebar-badges').then((v) => ['treasury', v]));
      if (has('People and Payroll')) {
        jobs.push(safeGet('/hr/dashboard').then((v) => ['hr', v]));
        jobs.push(safeGet('/attendance/reports/summary').then((v) => ['attendance', v]));
      }
      if (has('Workshop and Maintenance')) {
        jobs.push(Promise.all([
          safeGet('/fleet/workshop/issues'),
          safeGet('/fleet/workshop/jobs'),
        ]).then(([issues, workshopJobs]) => ['workshop', { issues: issues || [], jobs: workshopJobs || [] }]));
      }
      const entries = await Promise.all(jobs);
      if (alive) {
        setState(Object.fromEntries(entries));
        setLoading(false);
      }
    })();
    return () => { alive = false; };
  // moduleNames is intentionally represented by moduleCount/group names so a
  // company/permission change refreshes the snapshots without request loops.
  }, [moduleCount, user?.role, showManagementPulse, fleetSelfRole, [...moduleNames].join('|')]);

  if (effectiveModuleCount === 0 && !showManagementPulse) return null;

  const cards = [];
  const desk = state.desk || {};
  const focusedDeskItems = (desk.items || []).filter((item) => {
    if (fleetSelfRole) return String(item.module || '').toLowerCase() === 'fleet' || moduleForPath(item.link) === 'fleet';
    if (!focusedDeskModules.size) return true;
    const moduleKey = moduleForPath(item.link) || String(item.module || '').toLowerCase();
    return !moduleKey || focusedDeskModules.has(moduleKey);
  });
  if (focusedDeskItems.length) {
    const criticalDesk = focusedDeskItems.filter((x) => x.severity === 'CRITICAL').length;
    const actionDesk = focusedDeskItems.filter((x) => x.severity !== 'INFO').length;
    cards.push({
      key: 'my-desk', icon: AssignmentTurnedInIcon, title: 'My Desk', subtitle: 'One queue for actions across the modules you work with', accent: criticalDesk ? 'error' : 'primary',
      metrics: [
        { label: 'Action items', value: actionDesk, alert: actionDesk > 0 },
        { label: 'Critical', value: criticalDesk, alert: criticalDesk > 0 },
        { label: 'Total surfaced', value: focusedDeskItems.length },
      ],
      alertText: criticalDesk ? `${criticalDesk} critical` : actionDesk ? `${actionDesk} action` : null,
      to: '/my-desk',
    });
  }
  if (showManagementPulse) {
    const e = state.executive || {};
    const k = e.kpis || {};
    cards.push({
      key: 'management', icon: InsightsIcon, title: 'Management Pulse', subtitle: 'Cross-functional items requiring executive attention', accent: 'secondary',
      metrics: [
        { label: 'Open ICT issues', value: k.openTickets?.value },
        { label: 'Payroll awaiting', value: k.payrollAwaiting?.value, alert: Number(k.payrollAwaiting?.value || 0) > 0 },
        { label: 'Treasury pending', value: k.treasuryPending?.value, alert: Number(k.treasuryPending?.value || 0) > 0 },
      ],
      alertText: e.overall === 'attention' ? 'Attention' : null,
      to: Number(k.treasuryPending?.value || 0) > 0 ? '/treasury/queue' : Number(k.payrollAwaiting?.value || 0) > 0 ? '/payroll/runs' : '/hr/employees',
    });
  }
  if (has('ICT Operations')) {
    const c = state.ict?.cards || {};
    cards.push({
      key: 'ict', icon: DevicesIcon, title: 'ICT Operations', subtitle: 'Issues, assets and service health', accent: 'primary',
      metrics: [
        { label: 'Open issues', value: c.openTickets },
        { label: 'SLA breaches', value: c.slaBreached, alert: Number(c.slaBreached || 0) > 0 },
        { label: 'Low stock', value: c.lowStock, alert: Number(c.lowStock || 0) > 0 },
      ],
      alertText: Number(c.slaBreached || 0) > 0 ? `${c.slaBreached} SLA` : null,
      to: firstPath('ICT Operations', '/ict/issues'),
    });
  }
  if (has('SHEQ')) {
    const k = state.sheq?.kpis || {};
    cards.push({
      key: 'sheq', icon: HealthAndSafetyIcon, title: 'SHEQ', subtitle: 'Cases, CAPA and safety assurance', accent: 'success',
      metrics: [
        { label: 'Open cases', value: k.open },
        { label: 'Critical', value: k.critical, alert: Number(k.critical || 0) > 0 },
        { label: 'Overdue CAPA', value: k.correctiveOverdue, alert: Number(k.correctiveOverdue || 0) > 0 },
      ],
      alertText: Number(k.critical || 0) > 0 ? `${k.critical} critical` : null,
      to: '/sheq/desk',
    });
  }
  if (has('Fleet and Transport') || fleetSelfRole) {
    const f = state.fleet || {};
    const driver = user?.role === 'DRIVER';
    const tc = user?.role === 'TRANSPORT_COORDINATOR';
    cards.push({
      key: 'fleet', icon: LocalShippingIcon, title: driver ? 'My Truck' : tc ? 'My Fleet' : 'Fleet & Transport', subtitle: driver ? 'Truck, trip, fuel and maintenance' : tc ? 'Your permanent and handover trucks' : 'Trips, drivers and fleet alerts', accent: 'warning',
      metrics: driver ? [
        { label: 'Truck', value: f.vehicle?.registrationNumber || '—' },
        { label: 'Mileage', value: f.vehicle?.currentOdometer != null ? `${Number(f.vehicle.currentOdometer).toLocaleString()} km` : '—' },
        { label: 'Route km', value: f.activeTrip?.standardDistanceKm || f.activeTrip?.route?.distanceKm ? `${Number(f.activeTrip?.standardDistanceKm || f.activeTrip?.route?.distanceKm).toLocaleString()} km` : '—' },
      ] : tc ? [
        { label: 'Active trips', value: f.summary?.activeTrips ?? 0 },
        { label: 'Mileage', value: f.summary?.dashboardMileageKm != null ? `${Number(f.summary.dashboardMileageKm).toLocaleString()} km` : '—' },
        { label: 'Route km', value: f.summary?.activeRouteDistanceKm != null ? `${Number(f.summary.activeRouteDistanceKm).toLocaleString()} km` : '—' },
      ] : state.tower ? [
        { label: 'Ready', value: `${state.tower.totals?.ready ?? 0}/${state.tower.totals?.fleet ?? 0}` },
        { label: 'On trip', value: state.tower.totals?.onTrip ?? 0 },
        { label: 'Unavailable', value: state.tower.totals?.unavailable ?? 0, alert: Number(state.tower.totals?.unavailable || 0) > 0 },
      ] : [
        { label: 'Active trips', value: f.trips?.active },
        { label: 'Delayed', value: f.trips?.delayed, alert: Number(f.trips?.delayed || 0) > 0 },
        { label: 'Emergencies', value: f.alerts?.emergenciesNew, alert: Number(f.alerts?.emergenciesNew || 0) > 0 },
      ],
      alertText: !driver && !tc && state.tower && Number(state.tower.totals?.unavailable || 0) > 0 ? `${state.tower.totals.unavailable} held` : !driver && !tc && Number(f.alerts?.emergenciesNew || 0) > 0 ? `${f.alerts.emergenciesNew} emergency` : null,
      to: driver ? '/fleet/driver' : tc ? '/fleet/my-fleet' : state.tower ? '/fleet/operations-control-tower' : '/fleet/control-centre',
    });
  }

  if (has('Compliance')) {
    const c = state.compliance?.summary || {};
    cards.push({
      key: 'compliance', icon: VerifiedUserIcon, title: 'Fleet Compliance', subtitle: 'Truck/trailer statutory documents and expiries', accent: 'info',
      metrics: [
        { label: 'Compliant', value: `${c.compliantPercent ?? 100}%` },
        { label: 'Expiring ≤30d', value: `${c.expiringPercent ?? 0}%`, alert: Number(c.expiring || 0) > 0 },
        { label: 'Dispatch hold', value: c.renewalHold30 ?? c.blocked ?? 0, alert: Number(c.renewalHold30 ?? c.blocked ?? 0) > 0 },
      ],
      alertText: Number(c.renewalHold30 ?? c.blocked ?? 0) > 0 ? `${c.renewalHold30 ?? c.blocked} on hold` : Number(c.expiring || 0) > 0 ? `${c.expiringPercent ?? 0}% expiring` : null,
      to: '/compliance',
    });
  }

  if (has('Workshop and Maintenance')) {
    const w = state.workshop || { issues: [], jobs: [] };
    const openIssues = (w.issues || []).filter((x) => !['CLOSED', 'RESOLVED', 'CONVERTED_TO_JOB'].includes(x.status)).length;
    const activeJobs = (w.jobs || []).filter((x) => !['COMPLETED', 'RELEASED', 'CANCELLED'].includes(x.status)).length;
    const approval = (w.jobs || []).filter((x) => x.status === 'AWAITING_APPROVAL' || x.approvalStatus === 'PENDING').length;
    cards.push({
      key: 'workshop', icon: BuildIcon, title: 'Workshop & Maintenance', subtitle: 'Defects, jobs and repair approvals', accent: 'secondary',
      metrics: [
        { label: 'Open defects', value: openIssues },
        { label: 'Active jobs', value: activeJobs },
        { label: 'Awaiting approval', value: approval, alert: approval > 0 },
      ],
      alertText: approval > 0 ? `${approval} approval` : null,
      to: '/workshop/issues',
    });
  }
  if (has('People and Payroll')) {
    const h = state.hr || {};
    const a = state.attendance || {};
    const attendanceExceptions = a.openExceptions ?? a.exceptions ?? a.exceptionCount ?? a.missingPunches ?? '—';
    cards.push({
      key: 'people', icon: GroupsIcon, title: hasPayrollNav ? 'People & Payroll' : 'People & HR', subtitle: hasPayrollNav ? 'HR, leave, attendance and payroll' : 'HR, leave and attendance', accent: 'info',
      metrics: [
        { label: 'Employees', value: h.total },
        { label: 'Onboarding', value: h.openOnboarding ?? h.onboarding },
        { label: 'Attendance alerts', value: attendanceExceptions, alert: Number(attendanceExceptions || 0) > 0 },
      ],
      to: firstPath('People and Payroll', '/hr/employees'),
    });
  }
  if (has('Treasury')) {
    const t = state.treasury || {};
    cards.push({
      key: 'treasury', icon: AccountBalanceWalletIcon, title: 'Treasury', subtitle: 'Payments, verification and cash operations', accent: 'primary',
      metrics: [
        { label: 'Awaiting treasury', value: t.pendingTreasury },
        { label: 'To verify', value: t.pendingVerification },
        { label: 'Failed', value: t.failed, alert: Number(t.failed || 0) > 0 },
      ],
      alertText: Number(t.failed || 0) > 0 ? `${t.failed} failed` : null,
      to: '/treasury/queue',
    });
  }

  return (
    <Box sx={{ mb: 3 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ mb: 1.25 }}>
        <Box>
          <Typography variant="overline" color="text.secondary" fontWeight={800}>Operational workspace</Typography>
          <Typography variant="body2" color="text.secondary">One dashboard for the {effectiveModuleCount} module{effectiveModuleCount === 1 ? '' : 's'} assigned to you.</Typography>
        </Box>
        <Chip size="small" label={`${effectiveModuleCount} module${effectiveModuleCount === 1 ? '' : 's'}`} variant="outlined" />
      </Stack>
      <Grid container spacing={2}>
        {cards.map((card) => (
          <ModuleCard key={card.key} {...card} loading={loading} onOpen={() => nav(card.to)} />
        ))}
      </Grid>
    </Box>
  );
}
