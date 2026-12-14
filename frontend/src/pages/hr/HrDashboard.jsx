/*
 * HR dashboard: one view across people, attendance, leave and payroll.
 *
 * Greeting banner; figure cards (headcount with drivers / staff, on duty today,
 * on leave, absent, this payroll); then attendance today, leave this month by
 * type, the payroll with its stage; headcount by type and department,
 * upcoming events, alerts; and quick actions. Payroll figures only show for
 * people with payroll access (the server leaves them out for everyone else).
 *
 * Every text size comes from the shared TYPE scale as a plain number, so the
 * whole page follows the person's Text size setting. Cards sit in auto-fitting
 * grids, so labels never get cut short with the sidebar open or closed.
 */
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, ButtonBase, Card, Skeleton, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import DutyIcon from '@mui/icons-material/EventAvailableOutlined';
import LeaveIcon from '@mui/icons-material/BeachAccessOutlined';
import AbsentIcon from '@mui/icons-material/PersonOffOutlined';
import PayrollIcon from '@mui/icons-material/PaymentsOutlined';
import AttendanceIcon from '@mui/icons-material/CalendarMonthOutlined';
import EventIcon from '@mui/icons-material/EventNoteOutlined';
import AlertIcon from '@mui/icons-material/WarningAmberRounded';
import BoltIcon from '@mui/icons-material/BoltRounded';
import ChevronIcon from '@mui/icons-material/ChevronRightRounded';
import CheckIcon from '@mui/icons-material/CheckRounded';
import AddPersonIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import RecordIcon from '@mui/icons-material/EditCalendarOutlined';
import RunIcon from '@mui/icons-material/PlayCircleOutline';
import ImportIcon from '@mui/icons-material/FileUploadOutlined';
import ReportIcon from '@mui/icons-material/AssessmentOutlined';
import DocIcon from '@mui/icons-material/DescriptionOutlined';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import OnboardIcon from '@mui/icons-material/HowToRegOutlined';
import { useApiData } from '../../api/useApiData.js';
import { HOWO_PICTURE, TRACTOR_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { hasHrPermission } from '../../utils/hrPermissions.js';
import { usePayrollPermissions } from '../../utils/payrollPermissions.js';
import { ICONS as LEAVE_ICONS, guessIcon } from '../leave/LeaveConfig.jsx';
import { TYPE } from '../../theme/typeScale.js';
import {
  Change, Donut, Dot, Empty, FIGURE, Kpi, PanelTitle as Title, Ring, ViewAll, fit, hrCard as card,
} from '../../components/hr/hrUi.jsx';

const C = { primary: '#7c3aed', green: '#16a34a', orange: '#f59e0b', red: '#e11d48', grey: '#94a3b8', driver: '#7c3aed', staff: '#60a5fa', blue: '#2563eb' };
const num = (v) => Number(v || 0);
const money = (v, ccy = 'TZS') => `${ccy} ${Math.round(num(v)).toLocaleString('en-US')}`;
const pctText = (v) => `${num(v).toFixed(1)}%`;

/** A month label for a YYYY-MM code, or `fallback` when the code is anything else. */
export function monthName(code, opts = { month: 'short', year: 'numeric' }, fallback = '') {
  if (!/^\d{4}-\d{2}$/.test(String(code || ''))) return fallback || String(code || '');
  return new Date(`${code}-01T00:00:00`).toLocaleDateString(undefined, opts);
}
const prevMonthName = (code) => {
  if (!/^\d{4}-\d{2}$/.test(String(code || ''))) return null;
  const d = new Date(`${code}-01T00:00:00`);
  d.setMonth(d.getMonth() - 1);
  return d.toLocaleDateString(undefined, { month: 'short' });
};

// The headline cards stay on one line: they share the width and the row
// scrolls sideways on a narrow screen instead of wrapping.
const kpiRow = { display: 'grid', gap: 2, gridAutoFlow: 'column', gridAutoColumns: 'minmax(190px, 1fr)', overflowX: 'auto', pt: '2px', pb: 1, px: 0.5, mx: -0.5, mb: 1 };

export function greeting(date = new Date()) {
  const h = date.getHours();
  return h < 12 ? 'Good Morning' : h < 17 ? 'Good Afternoon' : 'Good Evening';
}

/* ── Banner ─────────────────────────────────────────────────────────────── */

function Hero({ name }) {
  // A convoy, nearest truck last and largest. The far trucks drop out on narrower screens.
  const convoy = [[TRACTOR_PICTURE, 34, 0.55, 'xl'], [HOWO_PICTURE, 42, 0.65, 'xl'], [TRACTOR_PICTURE, 50, 0.75, 'lg'], [HOWO_PICTURE, 60, 0.88, 'md'], [HOWO_PICTURE, 74, 1, 'md']];
  return (
    <Box sx={{
      ...card, position: 'relative', overflow: 'hidden', mb: 2, px: { xs: 2, md: 2.5 }, py: { xs: 1.75, md: 2 }, minHeight: { md: 92 }, display: 'flex', alignItems: 'center',
      background: (t) => (t.palette.mode === 'light'
        ? `linear-gradient(100deg, ${alpha('#ede9fe', 0.95)} 0%, ${alpha('#e0e7ff', 0.85)} 55%, ${alpha('#c7d2fe', 0.9)} 100%)`
        : `linear-gradient(100deg, ${alpha(C.primary, 0.18)}, ${alpha('#312e81', 0.45)})`),
    }}
    >
      <Box component="svg" viewBox="0 0 600 100" preserveAspectRatio="none" aria-hidden sx={{ position: 'absolute', right: 0, bottom: 0, width: { xs: '100%', md: '55%' }, height: '75%', pointerEvents: 'none' }}>
        <path d="M0 100 C 120 90, 220 30, 360 42 S 540 20, 600 10 L 600 100 Z" fill={alpha(C.primary, 0.1)} />
        <path d="M100 100 C 240 92, 330 60, 450 66 S 570 50, 600 44 L 600 100 Z" fill={alpha('#8b5cf6', 0.12)} />
      </Box>
      <Stack aria-hidden direction="row" alignItems="flex-end" spacing={-1} sx={{ position: 'absolute', right: 16, bottom: 4, display: { xs: 'none', md: 'flex' }, pointerEvents: 'none' }}>
        {convoy.map(([src, h, o, from], i) => (
          <Box key={i} component="img" src={src} alt="" sx={{ height: h, opacity: o, display: { xs: 'none', [from]: 'block' }, filter: 'drop-shadow(0 6px 10px rgba(15,23,42,.2))' }} />
        ))}
      </Stack>
      <Stack direction="row" spacing={1.75} alignItems="center" sx={{ position: 'relative', zIndex: 1, maxWidth: { md: '46%', xl: '40%' } }}>
        <Box sx={{ width: 50, height: 50, flexShrink: 0, borderRadius: '14px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.background.paper, 0.9), boxShadow: '0 4px 14px rgba(109,40,217,.15)' }}>
          <PeopleIcon sx={{ fontSize: 26 }} />
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.2 }}>{`${greeting()}${name ? `, ${name}` : ''}`}</Typography>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.lede }}>Here&apos;s what&apos;s happening across People, Attendance, Leave and Payroll.</Typography>
        </Box>
      </Stack>
    </Box>
  );
}

/* ── Cards ──────────────────────────────────────────────────────────────── */

const panel = { ...card, p: 2.25, height: '100%', boxSizing: 'border-box' };

function AttendanceCard({ today, onOpen }) {
  const parts = [
    { key: 'present', label: 'Present', value: today.present, pct: today.presentPct, color: C.green },
    { key: 'absent', label: 'Absent', value: today.absent, pct: today.absentPct, color: C.red },
    { key: 'leave', label: 'On Leave', value: today.onLeave, pct: today.onLeavePct, color: C.orange },
    { key: 'off', label: 'Off Duty', value: today.off, pct: today.offPct, color: C.grey },
  ];
  return (
    <Card sx={panel}>
      <Title icon={AttendanceIcon} title="Attendance Overview" subtitle="Workforce attendance for today." action={<ViewAll label="Today" onClick={onOpen} />} />
      <Stack direction="row" spacing={2.5} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 2 }}>
        <Donut parts={parts} centre={pctText(today.presentPct)} caption="Present" />
        <Stack spacing={0.75} sx={{ flex: 1, minWidth: 170 }}>
          {parts.map((p) => (
            <Stack key={p.key} direction="row" spacing={1} alignItems="center" sx={{ px: 1, py: 0.75, borderRadius: '10px', bgcolor: (t) => alpha(t.palette.text.primary, 0.025) }}>
              <Dot color={p.color} />
              <Typography sx={{ flex: 1, fontSize: TYPE.body, fontWeight: 600, whiteSpace: 'nowrap' }}>{p.label}</Typography>
              <Typography sx={{ fontSize: TYPE.body, fontWeight: 850, fontVariantNumeric: 'tabular-nums' }}>{p.value}</Typography>
              <Typography color="text.secondary" sx={{ fontSize: TYPE.small, minWidth: 46, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{pctText(p.pct)}</Typography>
            </Stack>
          ))}
          {today.notRecorded > 0 && <Typography color="text.secondary" sx={{ fontSize: TYPE.small, px: 1 }}>{`${today.notRecorded} not recorded yet today`}</Typography>}
        </Stack>
      </Stack>
    </Card>
  );
}

function LeaveCard({ leave, icons, onOpen }) {
  const month = monthName(leave.month, { month: 'short', year: 'numeric' }, 'this month');
  const total = leave.byType.reduce((t, x) => t + num(x.count), 0);
  return (
    <Card sx={panel}>
      <Title icon={LeaveIcon} title="Leave Summary" subtitle={`Current month (${month}).`} action={total > 0 && <Typography sx={{ fontSize: TYPE.small, fontWeight: 800, color: 'primary.main', px: 1, py: 0.25, borderRadius: '7px', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), flexShrink: 0 }}>{`${total} in total`}</Typography>} />
      {!leave.byType.length ? <Empty>No leave this month.</Empty> : (
        <Stack spacing={0.75}>
          {leave.byType.map((t) => {
            const other = !t.id;
            const iconKey = other ? null : (icons[t.id] || guessIcon(t.name));
            const Icon = other ? null : (LEAVE_ICONS[iconKey] || LEAVE_ICONS.calendar)[1];
            const color = t.colorHex || (other ? C.grey : C.primary);
            return (
              <ButtonBase key={t.id || 'other'} onClick={onOpen} sx={{ borderRadius: '10px', px: 1, py: 0.75, gap: 1.25, justifyContent: 'flex-start', textAlign: 'left', '&:hover': { bgcolor: 'action.hover' } }}>
                <Box sx={{ width: 32, height: 32, flexShrink: 0, borderRadius: '9px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.12), fontWeight: 900, fontSize: TYPE.small }}>{Icon ? <Icon sx={{ fontSize: 18 }} /> : '•••'}</Box>
                <Typography sx={{ flex: 1, fontSize: TYPE.body, fontWeight: 650 }}>{t.name}</Typography>
                <Typography sx={{ fontSize: TYPE.body, fontWeight: 850 }}>{t.count}</Typography>
                <ChevronIcon sx={{ fontSize: 18 }} color="action" />
              </ButtonBase>
            );
          })}
        </Stack>
      )}
    </Card>
  );
}

function PayrollCard({ summary, onOpen }) {
  const month = monthName(summary.periodCode, { month: 'long', year: 'numeric' }, summary.periodName || 'Latest payroll');
  const prev = summary.change != null ? prevMonthName(summary.periodCode) : null;
  return (
    <Card sx={panel}>
      <Title icon={PayrollIcon} title="Payroll Summary" subtitle={month} action={<ViewAll onClick={onOpen} />} />
      <Box sx={{ p: 1.5, mb: 2.5, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.primary.main, 0.06) }}>
        <Typography color="text.secondary" sx={{ fontSize: TYPE.small, fontWeight: 700 }}>Gross pay</Typography>
        <Typography sx={{ fontSize: FIGURE, fontWeight: 900, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums', wordBreak: 'break-word' }}>{money(summary.gross, summary.currency)}</Typography>
        <Change value={summary.change} suffix={prev ? `vs ${prev}` : null} />
      </Box>
      <Box role="list" aria-label="Payroll stage" sx={{ display: 'grid', gridTemplateColumns: `repeat(${summary.stages.length}, minmax(0, 1fr))`, position: 'relative' }}>
        {summary.stages.map((label, i) => {
          const done = summary.paid || i < summary.stage;
          const current = !summary.paid && i === summary.stage;
          return (
            <Stack key={label} role="listitem" aria-current={current ? 'step' : undefined} alignItems="center" spacing={0.75} sx={{ position: 'relative', minWidth: 0 }}>
              {i > 0 && <Box sx={{ position: 'absolute', top: 13, right: '50%', width: '100%', height: 3, bgcolor: done || current ? C.primary : 'divider', zIndex: 0 }} />}
              <Box sx={{ position: 'relative', zIndex: 1, width: 28, height: 28, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: done ? C.primary : 'background.paper', border: '3px solid', borderColor: done || current ? C.primary : 'divider', color: '#fff' }}>
                {done && <CheckIcon sx={{ fontSize: 16 }} />}
                {current && <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: C.primary }} />}
              </Box>
              <Typography sx={{ fontSize: TYPE.small, fontWeight: done || current ? 800 : 600, textAlign: 'center' }} color={done || current ? 'text.primary' : 'text.secondary'}>{label}</Typography>
            </Stack>
          );
        })}
      </Box>
    </Card>
  );
}

function HeadcountCard({ headcount, departments, onOpen }) {
  const parts = [
    { label: 'Drivers', value: headcount.drivers, color: C.driver },
    { label: 'Staff', value: headcount.staff, color: C.staff },
  ];
  const max = Math.max(1, ...departments.map((d) => d.count));
  return (
    <Card sx={panel}>
      <Title icon={PeopleIcon} title="Headcount & Composition" subtitle="Employees by category and department." />
      <Stack direction="row" spacing={3} sx={{ flexWrap: 'wrap', rowGap: 2.5 }}>
        <Stack direction="row" spacing={2} alignItems="center">
          <Donut parts={parts} centre={headcount.total} caption="Total" size={128} />
          <Stack spacing={1}>
            {parts.map((p) => (
              <ButtonBase key={p.label} onClick={() => onOpen(p.label === 'Drivers' ? 'DRIVER' : 'STAFF')} sx={{ gap: 1, borderRadius: '8px', justifyContent: 'flex-start', px: 0.75, py: 0.5, '&:hover': { bgcolor: 'action.hover' } }}>
                <Dot color={p.color} />
                <Typography sx={{ fontSize: TYPE.body, fontWeight: 650, minWidth: 52, textAlign: 'left' }}>{p.label}</Typography>
                <Typography sx={{ fontSize: TYPE.body, fontWeight: 850, minWidth: 36, textAlign: 'right' }}>{p.value}</Typography>
                <Typography color="text.secondary" sx={{ fontSize: TYPE.small, minWidth: 36, textAlign: 'right' }}>{`${headcount.total ? Math.round((p.value / headcount.total) * 100) : 0}%`}</Typography>
              </ButtonBase>
            ))}
          </Stack>
        </Stack>
        <Box sx={{ flex: 1, minWidth: 220 }}>
          <Typography sx={{ fontSize: TYPE.small, fontWeight: 800, mb: 1, color: 'primary.main', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{`By Department (Top ${Math.min(5, departments.filter((d) => d.id !== null || d.name !== 'Other').length)})`}</Typography>
          <Stack spacing={1}>
            {departments.map((d) => (
              <Stack key={`${d.id}-${d.name}`} direction="row" spacing={1.25} alignItems="center">
                <Typography noWrap sx={{ fontSize: TYPE.body, width: 130, flexShrink: 0 }} title={d.name}>{d.name}</Typography>
                <Box sx={{ flex: 1, height: 8, borderRadius: 4, bgcolor: alpha(C.primary, 0.08), overflow: 'hidden' }}>
                  <Box sx={{ width: `${(d.count / max) * 100}%`, height: '100%', borderRadius: 4, bgcolor: d.name === 'Other' ? alpha(C.primary, 0.35) : C.primary }} />
                </Box>
                <Typography sx={{ fontSize: TYPE.body, fontWeight: 800, minWidth: 32, textAlign: 'right' }}>{d.count}</Typography>
              </Stack>
            ))}
            {!departments.length && <Typography color="text.secondary" sx={{ fontSize: TYPE.body }}>No employees yet.</Typography>}
          </Stack>
        </Box>
      </Stack>
    </Card>
  );
}

function EventsCard({ events, go }) {
  return (
    <Card sx={panel}>
      <Title icon={EventIcon} title="Upcoming Events" action={<ViewAll onClick={() => go('/leave/calendar')} />} />
      {!events.length ? <Empty>Nothing coming up in the next weeks.</Empty> : (
        <Stack spacing={1}>
          {events.slice(0, 4).map((e, i) => {
            const d = new Date(e.date);
            return (
              <ButtonBase key={i} onClick={() => go(e.link)} sx={{ gap: 1.25, borderRadius: '10px', justifyContent: 'flex-start', textAlign: 'left', p: 0.5, '&:hover': { bgcolor: 'action.hover' } }}>
                <Box sx={{ width: 42, py: 0.5, flexShrink: 0, borderRadius: '10px', textAlign: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.08) }}>
                  <Typography sx={{ fontSize: TYPE.tiny, fontWeight: 800, textTransform: 'uppercase', lineHeight: 1.2 }}>{d.toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' })}</Typography>
                  <Typography sx={{ fontSize: TYPE.section, fontWeight: 900, lineHeight: 1.1, color: 'text.primary' }}>{d.toLocaleDateString(undefined, { day: 'numeric', timeZone: 'UTC' })}</Typography>
                </Box>
                <Typography sx={{ flex: 1, minWidth: 0, fontSize: TYPE.body, fontWeight: 650 }}>{e.title}</Typography>
              </ButtonBase>
            );
          })}
        </Stack>
      )}
    </Card>
  );
}

function AlertsCard({ alerts }) {
  return (
    <Card sx={panel}>
      <Title icon={AlertIcon} title="Alerts & Actions" />
      {!alerts.length ? (
        <Stack alignItems="center" spacing={1} sx={{ py: 3, color: 'success.main' }}>
          <CheckIcon />
          <Typography color="text.secondary" sx={{ fontSize: TYPE.body }}>All clear. Nothing needs you right now.</Typography>
        </Stack>
      ) : (
        <Stack spacing={1}>
          {alerts.map((a) => (
            <ButtonBase key={a.text} onClick={a.onClick} sx={{ gap: 1.25, px: 1.25, py: 1, borderRadius: '12px', justifyContent: 'flex-start', textAlign: 'left', border: '1px solid', borderColor: (t) => alpha(t.palette[a.tone].main, 0.28), bgcolor: (t) => alpha(t.palette[a.tone].main, 0.06), color: `${a.tone}.dark` }}>
              <a.icon sx={{ fontSize: 18 }} />
              <Typography sx={{ flex: 1, fontSize: TYPE.body, fontWeight: 700, color: a.tone === 'info' ? 'text.primary' : undefined }}>{a.text}</Typography>
              <ChevronIcon sx={{ fontSize: 18 }} />
            </ButtonBase>
          ))}
        </Stack>
      )}
    </Card>
  );
}

function QuickActions({ actions }) {
  if (!actions.length) return null;
  return (
    <Card sx={{ ...card, p: 2, mt: 2 }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
        <BoltIcon sx={{ color: 'primary.main', fontSize: 20 }} />
        <Typography component="h2" sx={{ fontWeight: 850, fontSize: TYPE.section }}>Quick Actions</Typography>
      </Stack>
      <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
        {actions.map(([label, Icon, onClick]) => (
          <ButtonBase key={label} onClick={onClick} sx={{ gap: 1, px: 1.5, py: 1.25, borderRadius: '12px', border: '1px solid', borderColor: 'divider', fontWeight: 750, fontSize: TYPE.body, bgcolor: 'background.paper', justifyContent: 'flex-start', '&:hover': { borderColor: 'primary.main', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.04) } }}>
            <Box sx={{ width: 30, height: 30, flexShrink: 0, borderRadius: '9px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><Icon sx={{ fontSize: 17 }} /></Box>
            {label}
          </ButtonBase>
        ))}
      </Box>
    </Card>
  );
}

/* ── Page ───────────────────────────────────────────────────────────────── */

export default function HrDashboard() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { can } = usePayrollPermissions();
  const { user } = useAuth();
  const canDocs = hasHrPermission(user, 'hr.employee.documents.view');
  const canApproveLeave = hasHrPermission(user, 'leave.team.approve') || hasHrPermission(user, 'leave.hr.manage');
  const canPayroll = can('payroll.run.review') || can('payroll.run.create');
  const { data: expiringDocs } = useApiData('/hr/documents/expiring', { enabled: canDocs });
  const { data: typeIcons } = useApiData('/leave/type-icons');
  // Read-through cache: a revisit paints the previous snapshot at once and
  // refreshes quietly behind it, so the skeleton is only for a genuine cold load.
  const { data, loading, error } = useApiData('/hr/dashboard');
  useEffect(() => { if (error) toast.error('Could not load HR dashboard'); }, [error]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) {
    return (
      <Box>
        <Skeleton variant="rounded" height={92} sx={{ mb: 2, borderRadius: '16px' }} />
        <Box sx={kpiRow}>{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} variant="rounded" height={104} sx={{ borderRadius: '16px' }} />)}</Box>
        <Box sx={fit(340)}>{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} variant="rounded" height={260} sx={{ borderRadius: '16px' }} />)}</Box>
      </Box>
    );
  }
  if (!data) return null;

  const go = (to) => navigate(to);
  const docs = expiringDocs || [];
  const expired = docs.filter((d) => d.expired).length;
  const headcount = data.headcount || { total: data.total || 0, drivers: data.drivers?.total || 0, staff: 0 };
  const today = data.today || { present: 0, absent: 0, onLeave: 0, off: 0, presentPct: 0, absentPct: 0, onLeavePct: 0, offPct: 0, notRecorded: 0 };
  const payroll = canPayroll ? data.payroll : null;
  const summary = payroll?.summary;

  const alerts = [
    payroll?.discrepancies > 0 && { icon: BadgeIcon, tone: 'error', text: `${payroll.discrepancies} driver/account name discrepanc${payroll.discrepancies === 1 ? 'y' : 'ies'}`, onClick: () => go('/payroll?tab=names') },
    canApproveLeave && data.pendingLeave > 0 && { icon: LeaveIcon, tone: 'warning', text: `${data.pendingLeave} leave request${data.pendingLeave === 1 ? '' : 's'} pending approval`, onClick: () => go('/leave/approvals') },
    payroll?.awaiting > 0 && { icon: InfoIcon, tone: 'info', text: payroll.awaiting === 1 ? 'Payroll run ready for review' : `${payroll.awaiting} payroll runs ready for review`, onClick: () => go(payroll.reviewRunId ? `/payroll/runs/${payroll.reviewRunId}` : '/payroll/runs') },
    canDocs && docs.length > 0 && { icon: DocIcon, tone: expired ? 'error' : 'warning', text: expired ? `${expired} document${expired === 1 ? '' : 's'} expired, ${docs.length - expired} expiring` : `${docs.length} document${docs.length === 1 ? '' : 's'} expiring within 30 days`, onClick: () => go(`/hr/employees/${docs[0].employee.id}?tab=documents`) },
    data.openOnboarding > 0 && { icon: OnboardIcon, tone: 'info', text: `${data.openOnboarding} onboarding in progress`, onClick: () => go('/hr/onboarding') },
  ].filter(Boolean).slice(0, 4);

  const actions = [
    hasHrPermission(user, 'hr.employee.create') && ['Add Employee', AddPersonIcon, () => go('/hr/employees?new=1')],
    ['Record Attendance', RecordIcon, () => go('/attendance/team')],
    ['Manage Leave', LeaveIcon, () => go(canApproveLeave ? '/leave/approvals' : '/leave/my')],
    canPayroll && ['Run Payroll', RunIcon, () => go('/payroll/runs')],
    ['Import Attendance', ImportIcon, () => go('/attendance/dashboard')],
    ['Generate Report', ReportIcon, () => go(can('payroll.report.view') ? '/payroll/reports' : '/leave/reports')],
  ].filter(Boolean);

  const payrollLabel = summary ? `Payroll · ${monthName(summary.periodCode, { month: 'short', year: 'numeric' }, summary.periodName || 'latest')}` : '';

  return (
    <Box>
      <Hero name={user?.firstName} />
      <Box sx={kpiRow} data-testid="hr-kpi-row">
        <Kpi icon={PeopleIcon} color={C.primary} label="Total Employees" value={headcount.total.toLocaleString('en-US')} onClick={() => go('/hr/employees')}>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{`Drivers: ${headcount.drivers} | Staff: ${headcount.staff}`}</Typography>
          {headcount.change != null && <Box sx={{ mt: 0.5 }}><Change value={headcount.change} suffix="vs last month" /></Box>}
        </Kpi>
        <Kpi icon={DutyIcon} color={C.green} label="On Duty Today" value={today.present} ring={<Ring value={today.presentPct} color={C.green} />} onClick={() => go('/attendance/dashboard')} />
        <Kpi icon={LeaveIcon} color={C.orange} label="On Leave" value={today.onLeave} ring={<Ring value={today.onLeavePct} color={C.orange} />} onClick={() => go('/leave/calendar')} />
        <Kpi icon={AbsentIcon} color={C.red} label="Absent" value={today.absent} ring={<Ring value={today.absentPct} color={C.red} />} onClick={() => go('/attendance/dashboard')} />
        {summary && (
          <Kpi icon={PayrollIcon} color={C.blue} label={payrollLabel} value={money(summary.gross, summary.currency)} onClick={() => go('/payroll')}>
            <Change value={summary.change} suffix="vs last month" />
          </Kpi>
        )}
      </Box>
      <Box sx={fit(340)}>
        <AttendanceCard today={today} onOpen={() => go('/attendance/dashboard')} />
        <LeaveCard leave={data.leave || { month: new Date().toISOString().slice(0, 7), byType: [] }} icons={typeIcons || {}} onOpen={() => go(canApproveLeave ? '/leave/reports' : '/leave/my')} />
        {summary && <PayrollCard summary={summary} onOpen={() => go('/payroll')} />}
      </Box>
      <Box sx={{ display: 'grid', gap: 2, mb: 2, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr', xl: '1.5fr 1fr 1fr' }, '& > :first-of-type': { gridColumn: { lg: '1 / -1', xl: 'auto' } } }}>
        <HeadcountCard headcount={headcount} departments={data.byDepartment || []} onOpen={(type) => go(`/hr/employees?staffType=${type}`)} />
        <EventsCard events={data.events || []} go={go} />
        <AlertsCard alerts={alerts} />
      </Box>
      <QuickActions actions={actions} />
    </Box>
  );
}
