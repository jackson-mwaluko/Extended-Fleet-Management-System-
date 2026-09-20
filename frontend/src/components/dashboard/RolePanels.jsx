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
import InsightsIcon from '@mui/icons-material/InsightsOutlined';
import VerifiedUserIcon from '@mui/icons-material/VerifiedUserOutlined';
import AssignmentTurnedInIcon from '@mui/icons-material/AssignmentTurnedInOutlined';
import { api, getActingCompany } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useNavigationExperience } from '../../utils/navigationExperience.js';
import { moduleForPath } from '../../utils/moduleAccess.js';

function Metric({ label, value, alert = false }) {
  return (
    <Box sx={{ minWidth: 0, flex: 1 }}>
      <Typography sx={{ fontSize: '1.4rem', fontWeight: 800, letterSpacing: '-0.02em', color: 'text.primary', lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>{value ?? '—'}</Typography>
      <Stack direction="row" spacing={0.6} alignItems="center" sx={{ mt: 0.6 }}>
        {alert && <Box sx={{ width: 5, height: 5, borderRadius: '50%', bgcolor: 'error.main', flexShrink: 0 }} />}
        <Typography variant="caption" color="text.secondary" noWrap sx={{ fontSize: 11.5 }}>{label}</Typography>
      </Stack>
    </Box>
  );
}

// Small SVG completion ring — a lighter, more contemporary alternative to a
// flat progress bar for the handful of cards with a genuine percentage metric.
function MiniRing({ value, color, size = 52, strokeWidth = 5 }) {
  const theme = useTheme();
  const v = Math.max(0, Math.min(100, value));
  const r = (size - strokeWidth) / 2;
  const c = 2 * Math.PI * r;
  return (
    <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={alpha(theme.palette.text.primary, 0.08)} strokeWidth={strokeWidth} />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={strokeWidth}
          strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} strokeLinecap="round"
          style={{ transition: 'stroke-dashoffset .6s ease' }}
        />
      </svg>
      <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>
        <Typography sx={{ fontSize: 12, fontWeight: 800, letterSpacing: '-0.01em' }}>{Math.round(v)}%</Typography>
      </Box>
    </Box>
  );
}

function ModuleCard({ icon: Icon, title, subtitle, metrics, alertText, onOpen, loading, accent = 'primary', progress }) {
  const theme = useTheme();
  const color = theme.palette[accent]?.main || theme.palette.primary.main;
  const progressColor = progress ? (theme.palette[progress.color]?.main || color) : color;
  return (
    <Grid item xs={12} md={6} xl={4}>
      <Card sx={{
        height: '100%', position: 'relative', overflow: 'hidden',
        '&:hover': { transform: 'translateY(-3px)', boxShadow: theme.fleetops?.shadow?.medium },
      }}>
        <CardActionArea onClick={onOpen} aria-label={`Open ${title}`} sx={{ height: '100%' }}>
        <CardContent sx={{ p: 2.75, display: 'flex', flexDirection: 'column', minHeight: 188, height: '100%' }}>
          <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={2}>
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
              <Box sx={{ width: 44, height: 44, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: alpha(color, 0.12), color, flexShrink: 0 }}>
                <Icon fontSize="small" />
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: '1.02rem', fontWeight: 800, letterSpacing: '-0.01em', lineHeight: 1.3 }}>{title}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.1 }}>{subtitle}</Typography>
              </Box>
            </Stack>
            {alertText && (
              <Stack direction="row" spacing={0.6} alignItems="center" sx={{ flexShrink: 0, mt: 0.3 }}>
                <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: 'error.main' }} />
                <Typography variant="caption" fontWeight={700} sx={{ color: 'error.main', whiteSpace: 'nowrap' }}>{alertText}</Typography>
              </Stack>
            )}
          </Stack>

          <Stack direction="row" alignItems="center" spacing={2} sx={{ mt: 'auto', pt: 2.5 }}>
            {loading ? (
              <Stack direction="row" spacing={3} sx={{ flex: 1 }}><Skeleton width={50} height={34} /><Skeleton width={50} height={34} /><Skeleton width={50} height={34} /></Stack>
            ) : (
              <Stack direction="row" spacing={3} sx={{ flex: 1, minWidth: 0 }}>
                {(metrics || []).slice(0, 3).map((m) => <Metric key={m.label} {...m} />)}
              </Stack>
            )}
            {!loading && progress && (
              <Stack alignItems="center" spacing={0.4} sx={{ flexShrink: 0 }}>
                <MiniRing value={progress.value} color={progressColor} />
                <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10.5, whiteSpace: 'nowrap' }}>{progress.label}</Typography>
              </Stack>
            )}
          </Stack>

          <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 2, pt: 2, borderTop: '1px solid', borderColor: alpha(theme.palette.text.primary, 0.06), color, fontWeight: 750 }}>
            <Typography variant="caption" fontWeight={750}>Open workspace</Typography><ArrowForwardIcon sx={{ fontSize: 16 }} />
          </Stack>
        </CardContent>
        </CardActionArea>
      </Card>
    </Grid>
  );
}

// Shared colour rule for every completion ring — a low percentage should always
// read as a warning/error regardless of which module it belongs to, not just
// default to green because that happened to be the accent colour on hand.
const ringTone = (value) => (value >= 80 ? 'success' : value >= 50 ? 'warning' : 'error');

const safeGet = async (url, params) => {
  try {
    const r = await api.get(url, { params, _silent: true });
    return r.data?.data ?? null;
  } catch {
    return null;
  }
};

/*
 * This panel fans ~10 module snapshots out in one go, and it sits on the landing
 * page for nearly every user. Starting from an empty object on each mount meant
 * every return to the dashboard redrew skeleton metrics and waited on the
 * network again, so the assembled snapshot is kept here between mounts and used
 * as the initial state — the cards render their last known figures immediately
 * while the same fan-out runs quietly behind them.
 *
 * Memory-only, never persisted, and keyed by the user, the acting company and
 * the exact module set the effect depends on, so one user's (or company's)
 * figures can never surface under another.
 */
const snapshotCache = new Map();
const MAX_SNAPSHOTS = 8;
const rememberSnapshot = (key, value) => {
  snapshotCache.set(key, value);
  if (snapshotCache.size > MAX_SNAPSHOTS) snapshotCache.delete(snapshotCache.keys().next().value);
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
  // A plain string, so it can never restart the effect the way a fresh object
  // or array literal would.
  const cacheKey = [
    user?.id || 'anon', getActingCompany() || 'ALL', user?.role || '-',
    moduleCount, showManagementPulse ? 'mp' : '-', fleetSelfRole ? 'self' : '-',
    [...moduleNames].join('|'),
  ].join('~');
  const [state, setState] = useState(() => snapshotCache.get(cacheKey) || {});
  const [loading, setLoading] = useState(() => !snapshotCache.has(cacheKey));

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
      const cached = snapshotCache.get(cacheKey);
      if (cached) { setState(cached); setLoading(false); } else { setLoading(true); }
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
      const next = Object.fromEntries(entries);
      rememberSnapshot(cacheKey, next);
      if (alive) {
        setState(next);
        setLoading(false);
      }
    })();
    return () => { alive = false; };
  // cacheKey already folds in the role, module set and acting company, so a
  // company/permission change refreshes the snapshots without request loops.
  }, [cacheKey]); // eslint-disable-line react-hooks/exhaustive-deps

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
    const onTrackPct = ((focusedDeskItems.length - criticalDesk) / focusedDeskItems.length) * 100;
    cards.push({
      key: 'my-desk', icon: AssignmentTurnedInIcon, title: 'My Desk', subtitle: 'One queue for actions across the modules you work with', accent: 'primary',
      metrics: [
        { label: 'Action items', value: actionDesk, alert: actionDesk > 0 },
        { label: 'Critical', value: criticalDesk, alert: criticalDesk > 0 },
        { label: 'Total surfaced', value: focusedDeskItems.length },
      ],
      alertText: criticalDesk ? `${criticalDesk} critical` : actionDesk ? `${actionDesk} action` : null,
      progress: { label: 'On track', value: onTrackPct, color: ringTone(onTrackPct) },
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
      progress: k.closureRate == null ? null : { label: 'CAPA closed', value: k.closureRate, color: ringTone(k.closureRate) },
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
        { label: 'Fleet', value: state.tower.totals?.fleet ?? 0 },
        { label: 'On trip', value: state.tower.totals?.onTrip ?? 0 },
        { label: 'Unavailable', value: state.tower.totals?.unavailable ?? 0, alert: Number(state.tower.totals?.unavailable || 0) > 0 },
      ] : [
        { label: 'Active trips', value: f.trips?.active },
        { label: 'Delayed', value: f.trips?.delayed, alert: Number(f.trips?.delayed || 0) > 0 },
        { label: 'Emergencies', value: f.alerts?.emergenciesNew, alert: Number(f.alerts?.emergenciesNew || 0) > 0 },
      ],
      alertText: !driver && !tc && state.tower && Number(state.tower.totals?.unavailable || 0) > 0 ? `${state.tower.totals.unavailable} held` : !driver && !tc && Number(f.alerts?.emergenciesNew || 0) > 0 ? `${f.alerts.emergenciesNew} emergency` : null,
      progress: !driver && !tc && state.tower && state.tower.totals?.fleet ? (() => { const readyPct = (state.tower.totals.ready / state.tower.totals.fleet) * 100; return { label: 'Ready', value: readyPct, color: ringTone(readyPct) }; })() : null,
      to: driver ? '/fleet/driver' : tc ? '/fleet/my-fleet' : state.tower ? '/fleet/operations-control-tower' : '/fleet/control-centre',
    });
  }

  if (has('Compliance')) {
    const c = state.compliance?.summary || {};
    cards.push({
      key: 'compliance', icon: VerifiedUserIcon, title: 'Fleet Compliance', subtitle: 'Truck/trailer statutory documents and expiries', accent: 'info',
      metrics: [
        { label: 'Expiring ≤30d', value: `${c.expiringPercent ?? 0}%`, alert: Number(c.expiring || 0) > 0 },
        { label: 'Dispatch hold', value: c.renewalHold30 ?? c.blocked ?? 0, alert: Number(c.renewalHold30 ?? c.blocked ?? 0) > 0 },
      ],
      alertText: Number(c.renewalHold30 ?? c.blocked ?? 0) > 0 ? `${c.renewalHold30 ?? c.blocked} on hold` : Number(c.expiring || 0) > 0 ? `${c.expiringPercent ?? 0}% expiring` : null,
      progress: { label: 'Compliant', value: c.compliantPercent ?? 100, color: ringTone(c.compliantPercent ?? 100) },
      to: '/compliance',
    });
  }

  if (has('Workshop and Maintenance')) {
    const w = state.workshop || { issues: [], jobs: [] };
    const openIssues = (w.issues || []).filter((x) => !['CLOSED', 'RESOLVED', 'CONVERTED_TO_JOB'].includes(x.status)).length;
    const activeJobs = (w.jobs || []).filter((x) => !['COMPLETED', 'RELEASED', 'CANCELLED'].includes(x.status)).length;
    const approval = (w.jobs || []).filter((x) => x.status === 'AWAITING_APPROVAL' || x.approvalStatus === 'PENDING').length;
    const completedJobs = (w.jobs || []).filter((x) => ['COMPLETED', 'RELEASED'].includes(x.status)).length;
    const completedPct = (w.jobs || []).length ? (completedJobs / w.jobs.length) * 100 : null;
    cards.push({
      key: 'workshop', icon: BuildIcon, title: 'Workshop & Maintenance', subtitle: 'Defects, jobs and repair approvals', accent: 'secondary',
      metrics: [
        { label: 'Open defects', value: openIssues },
        { label: 'Active jobs', value: activeJobs },
        { label: 'Awaiting approval', value: approval, alert: approval > 0 },
      ],
      alertText: approval > 0 ? `${approval} approval` : null,
      progress: completedPct == null ? null : { label: 'Completed', value: completedPct, color: ringTone(completedPct) },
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
        {cards.map(({ key, ...card }) => (
          <ModuleCard key={key} {...card} loading={loading} onOpen={() => nav(card.to)} />
        ))}
      </Grid>
    </Box>
  );
}
