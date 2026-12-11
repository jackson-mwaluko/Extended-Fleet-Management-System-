/*
 * HR dashboard: one view across people, attendance, leave and payroll.
 *
 * Greeting banner; five cards (headcount with drivers / staff, on duty today,
 * on leave, absent, this payroll); then attendance today, leave this month by
 * type, the payroll with its stage; headcount by type and department,
 * upcoming events, alerts; and quick actions. Payroll figures only show for
 * people with payroll access (the server leaves them out for everyone else).
 */
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, ButtonBase, Card, Chip, Skeleton, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { Cell, Pie, PieChart, ResponsiveContainer } from 'recharts';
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
import ArrowIcon from '@mui/icons-material/ArrowForwardRounded';
import UpIcon from '@mui/icons-material/ArrowUpwardRounded';
import DownIcon from '@mui/icons-material/ArrowDownwardRounded';
import CheckIcon from '@mui/icons-material/CheckRounded';
import AddPersonIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import RecordIcon from '@mui/icons-material/EditCalendarOutlined';
import RunIcon from '@mui/icons-material/PlayCircleOutline';
import ImportIcon from '@mui/icons-material/FileUploadOutlined';
import ReportIcon from '@mui/icons-material/BarChartRounded';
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

const card = {
  borderRadius: '18px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.07), backgroundImage: 'none',
  boxShadow: (t) => (t.palette.mode === 'light' ? '0 1px 2px rgba(16,24,40,.04), 0 8px 24px rgba(16,24,40,.05)' : 'none'),
};
const C = { primary: '#6d28d9', green: '#16a34a', orange: '#f59e0b', red: '#ef4444', grey: '#94a3b8', driver: '#6d28d9', staff: '#60a5fa', blue: '#2563eb' };
const num = (v) => Number(v || 0);
const money = (v, ccy = 'TZS') => `${ccy} ${Math.round(num(v)).toLocaleString('en-US')}`;
const pctText = (v) => `${num(v).toFixed(1)}%`;

export function greeting(date = new Date()) {
  const h = date.getHours();
  return h < 12 ? 'Good Morning' : h < 17 ? 'Good Afternoon' : 'Good Evening';
}

/* ── Pieces ─────────────────────────────────────────────────────────────── */

function Change({ value, suffix }) {
  if (value == null || !Number.isFinite(value)) return null;
  const up = value >= 0;
  const tone = value === 0 ? 'info' : up ? 'success' : 'error';
  const Icon = up ? UpIcon : DownIcon;
  return (
    <Stack direction="row" spacing={0.4} alignItems="center" sx={{ display: 'inline-flex', px: 0.9, py: 0.25, borderRadius: '8px', color: `${tone}.dark`, bgcolor: (t) => alpha(t.palette[tone].main, 0.12) }}>
      <Icon sx={{ fontSize: 13 }} />
      <Typography variant="caption" fontWeight={800}>{`${up ? '+' : ''}${value.toFixed(1)}%`}</Typography>
      {suffix && <Typography variant="caption" color="text.secondary" sx={{ ml: 0.25 }}>{suffix}</Typography>}
    </Stack>
  );
}

function Ring({ value, color, size = 66 }) {
  const r = size / 2 - 6;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, num(value)));
  return (
    <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={alpha(color, 0.15)} strokeWidth={6} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={6} strokeLinecap="round" strokeDasharray={`${(v / 100) * c} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      <Typography sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontWeight: 850, fontSize: TYPE.body }}>{pctText(v)}</Typography>
    </Box>
  );
}

function Kpi({ icon: Icon, color, label, value, children, ring, onClick }) {
  return (
    <Card
      component={onClick ? ButtonBase : 'div'}
      onClick={onClick}
      sx={{
        ...card, p: 2, textAlign: 'left', display: 'flex', alignItems: 'center', gap: 1.5, width: '100%', boxSizing: 'border-box', minHeight: 112,
        background: (t) => `radial-gradient(120% 90% at 100% 100%, ${alpha(color, t.palette.mode === 'light' ? 0.12 : 0.2)} 0%, transparent 60%), ${t.palette.background.paper}`,
      }}
    >
      <Box sx={{ width: 46, height: 46, flexShrink: 0, borderRadius: '14px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.12) }}><Icon /></Box>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography variant="body2" fontWeight={750} noWrap>{label}</Typography>
        <Typography sx={{ fontSize: TYPE.figure, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.2, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{value}</Typography>
        {children && <Box sx={{ mt: 0.5 }}>{children}</Box>}
      </Box>
      {ring}
    </Card>
  );
}

function Title({ icon: Icon, title, subtitle, action }) {
  return (
    <Stack direction="row" spacing={1.25} alignItems="flex-start" sx={{ mb: 1.5 }}>
      <Icon sx={{ color: 'primary.main', mt: 0.25 }} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography component="h2" sx={{ fontWeight: 850, fontSize: TYPE.section }}>{title}</Typography>
        {subtitle && <Typography variant="body2" color="text.secondary">{subtitle}</Typography>}
      </Box>
      {action}
    </Stack>
  );
}

const ViewAll = ({ onClick }) => (
  <ButtonBase onClick={onClick} sx={{ gap: 0.4, color: 'primary.main', fontWeight: 800, fontSize: TYPE.lede, borderRadius: '6px', px: 0.5 }}>View All <ArrowIcon sx={{ fontSize: 16 }} /></ButtonBase>
);

function Donut({ parts, centre, caption, size = 170 }) {
  const data = parts.filter((p) => p.value > 0);
  return (
    <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={data.length ? data : [{ value: 1, color: alpha(C.grey, 0.25) }]} dataKey="value" innerRadius="70%" outerRadius="100%" startAngle={90} endAngle={-270} stroke="none" paddingAngle={data.length > 1 ? 2 : 0} isAnimationActive={false}>
            {(data.length ? data : [{ color: alpha(C.grey, 0.25) }]).map((p, i) => <Cell key={i} fill={p.color} />)}
          </Pie>
        </PieChart>
      </ResponsiveContainer>
      <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>
        <Box>
          <Typography sx={{ fontSize: TYPE.figure, fontWeight: 900, lineHeight: 1.1 }}>{centre}</Typography>
          <Typography variant="body2" fontWeight={650}>{caption}</Typography>
        </Box>
      </Box>
    </Box>
  );
}

const Dot = ({ color }) => <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: color, flexShrink: 0 }} />;

/* ── Banner ─────────────────────────────────────────────────────────────── */

function Hero({ name }) {
  // A convoy, nearest truck last and largest.
  const convoy = [[TRACTOR_PICTURE, 44, 0.55], [HOWO_PICTURE, 52, 0.65], [TRACTOR_PICTURE, 62, 0.75], [HOWO_PICTURE, 74, 0.88], [HOWO_PICTURE, 92, 1]];
  return (
    <Box sx={{
      ...card, position: 'relative', overflow: 'hidden', mb: 2, px: { xs: 2, md: 3 }, py: { xs: 2, md: 2.25 }, minHeight: { md: 100 },
      background: (t) => (t.palette.mode === 'light'
        ? `linear-gradient(100deg, ${alpha('#ede9fe', 0.9)} 0%, ${alpha('#e0e7ff', 0.8)} 50%, ${alpha('#c7d2fe', 0.9)} 100%)`
        : `linear-gradient(100deg, ${alpha(C.primary, 0.18)}, ${alpha('#312e81', 0.45)})`),
    }}
    >
      <Box component="svg" viewBox="0 0 600 100" preserveAspectRatio="none" aria-hidden sx={{ position: 'absolute', right: 0, bottom: 0, width: { xs: '100%', md: '65%' }, height: '75%', pointerEvents: 'none' }}>
        <path d="M0 100 C 120 90, 220 30, 360 42 S 540 20, 600 10 L 600 100 Z" fill={alpha(C.primary, 0.1)} />
        <path d="M100 100 C 240 92, 330 60, 450 66 S 570 50, 600 44 L 600 100 Z" fill={alpha('#8b5cf6', 0.12)} />
      </Box>
      <Stack aria-hidden direction="row" alignItems="flex-end" spacing={-1.5} sx={{ position: 'absolute', right: { md: 12, lg: 20 }, bottom: 4, display: { xs: 'none', md: 'flex' }, pointerEvents: 'none' }}>
        {convoy.map(([src, h, o], i) => (
          <Box key={i} component="img" src={src} alt="" sx={{ height: h, opacity: o, filter: 'drop-shadow(0 6px 10px rgba(15,23,42,.22))' }} />
        ))}
      </Stack>
      <Stack direction="row" spacing={2} alignItems="center" sx={{ position: 'relative', maxWidth: { md: '55%' } }}>
        <Box sx={{ width: 60, height: 60, flexShrink: 0, borderRadius: '50%', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.background.paper, 0.85), boxShadow: '0 4px 14px rgba(109,40,217,.15)' }}>
          <PeopleIcon sx={{ fontSize: 30 }} />
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.025em', lineHeight: 1.15 }}>{`${greeting()}${name ? `, ${name}` : ''}`}</Typography>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.lede }}>Here&apos;s what&apos;s happening across People, Attendance, Leave and Payroll.</Typography>
        </Box>
      </Stack>
    </Box>
  );
}

/* ── Cards ──────────────────────────────────────────────────────────────── */

function AttendanceCard({ today, onOpen }) {
  const parts = [
    { key: 'present', label: 'Present', value: today.present, pct: today.presentPct, color: C.green },
    { key: 'absent', label: 'Absent', value: today.absent, pct: today.absentPct, color: C.red },
    { key: 'leave', label: 'On Leave', value: today.onLeave, pct: today.onLeavePct, color: C.orange },
    { key: 'off', label: 'Off Duty', value: today.off, pct: today.offPct, color: C.grey },
  ];
  return (
    <Card sx={{ ...card, p: 2.5, height: '100%', boxSizing: 'border-box' }}>
      <Title icon={AttendanceIcon} title="Attendance Overview" subtitle="Workforce attendance for today." action={<Chip label="Today" size="small" variant="outlined" onClick={onOpen} sx={{ fontWeight: 700, borderRadius: '10px' }} />} />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={3} alignItems="center">
        <Donut parts={parts} centre={pctText(today.presentPct)} caption="Present" />
        <Stack spacing={1.25} sx={{ flex: 1, width: '100%' }}>
          {parts.map((p) => (
            <Stack key={p.key} direction="row" spacing={1.25} alignItems="center" sx={{ pb: 1, borderBottom: '1px solid', borderColor: 'divider', '&:last-of-type': { borderBottom: 0 } }}>
              <Dot color={p.color} />
              <Typography sx={{ flex: 1 }} fontWeight={600}>{p.label}</Typography>
              <Typography fontWeight={850} sx={{ fontVariantNumeric: 'tabular-nums' }}>{p.value}</Typography>
              <Typography color="text.secondary" sx={{ width: 64, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{`(${pctText(p.pct)})`}</Typography>
            </Stack>
          ))}
          {today.notRecorded > 0 && <Typography variant="caption" color="text.secondary">{`${today.notRecorded} not recorded yet today`}</Typography>}
        </Stack>
      </Stack>
    </Card>
  );
}

function LeaveCard({ leave, icons, onOpen }) {
  const month = new Date(`${leave.month}-01T00:00:00`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  return (
    <Card sx={{ ...card, p: 2.5, height: '100%', boxSizing: 'border-box' }}>
      <Title icon={LeaveIcon} title="Leave Summary" subtitle={`Current month (${month}).`} />
      {!leave.byType.length ? (
        <Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>No leave this month.</Typography>
      ) : (
        <Stack spacing={1}>
          {leave.byType.map((t) => {
            const other = !t.id;
            const iconKey = other ? null : (icons[t.id] || guessIcon(t.name));
            const Icon = other ? null : (LEAVE_ICONS[iconKey] || LEAVE_ICONS.calendar)[1];
            const color = t.colorHex || (other ? C.grey : C.primary);
            return (
              <ButtonBase key={t.id || 'other'} onClick={onOpen} sx={{ borderRadius: '12px', px: 1, py: 0.9, gap: 1.5, justifyContent: 'flex-start', textAlign: 'left', '&:hover': { bgcolor: 'action.hover' } }}>
                <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.12), fontWeight: 900 }}>{Icon ? <Icon fontSize="small" /> : '•••'}</Box>
                <Typography sx={{ flex: 1 }} fontWeight={650}>{t.name}</Typography>
                <Typography fontWeight={850}>{t.count}</Typography>
                <ChevronIcon fontSize="small" color="action" />
              </ButtonBase>
            );
          })}
        </Stack>
      )}
    </Card>
  );
}

function PayrollCard({ summary, onOpen }) {
  const month = new Date(`${summary.periodCode}-01T00:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const prev = summary.change != null ? new Date(`${summary.periodCode}-01T00:00:00`) : null;
  if (prev) prev.setMonth(prev.getMonth() - 1);
  return (
    <Card sx={{ ...card, p: 2.5, height: '100%', boxSizing: 'border-box' }}>
      <Title icon={PayrollIcon} title="Payroll Summary" subtitle={month} action={<ViewAll onClick={onOpen} />} />
      <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" sx={{ rowGap: 1, mb: 3 }}>
        <Typography sx={{ fontSize: TYPE.figure, fontWeight: 900, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>{money(summary.gross, summary.currency)}</Typography>
        <Change value={summary.change} suffix={prev ? `vs ${prev.toLocaleDateString(undefined, { month: 'short' })}` : null} />
      </Stack>
      <Box role="list" aria-label="Payroll stage" sx={{ display: 'grid', gridTemplateColumns: `repeat(${summary.stages.length}, 1fr)`, position: 'relative' }}>
        {summary.stages.map((label, i) => {
          const done = summary.paid || i < summary.stage;
          const current = !summary.paid && i === summary.stage;
          return (
            <Stack key={label} role="listitem" aria-current={current ? 'step' : undefined} alignItems="center" spacing={1} sx={{ position: 'relative' }}>
              {i > 0 && <Box sx={{ position: 'absolute', top: 15, right: '50%', width: '100%', height: 3, bgcolor: done || current ? C.primary : 'divider', zIndex: 0 }} />}
              <Box sx={{ position: 'relative', zIndex: 1, width: 32, height: 32, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: done ? C.primary : 'background.paper', border: '3px solid', borderColor: done || current ? C.primary : 'divider', color: '#fff' }}>
                {done && <CheckIcon sx={{ fontSize: 18 }} />}
                {current && <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: C.primary }} />}
              </Box>
              <Typography variant="body2" fontWeight={done || current ? 800 : 600} color={done || current ? 'text.primary' : 'text.secondary'}>{label}</Typography>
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
    <Card sx={{ ...card, p: 2.5, height: '100%', boxSizing: 'border-box' }}>
      <Title icon={PeopleIcon} title="Headcount & Composition" subtitle="Employees by category and department." />
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={3} alignItems={{ md: 'center' }}>
        <Stack direction="row" spacing={2.5} alignItems="center">
          <Donut parts={parts} centre={headcount.total} caption="Total" size={150} />
          <Stack spacing={1.5}>
            {parts.map((p) => (
              <ButtonBase key={p.label} onClick={() => onOpen(p.label === 'Drivers' ? 'DRIVER' : 'STAFF')} sx={{ gap: 1.25, borderRadius: '8px', justifyContent: 'flex-start' }}>
                <Dot color={p.color} />
                <Typography fontWeight={650} sx={{ width: 56, textAlign: 'left' }}>{p.label}</Typography>
                <Typography fontWeight={850} sx={{ width: 40, textAlign: 'right' }}>{p.value}</Typography>
                <Typography color="text.secondary" sx={{ width: 40, textAlign: 'right' }}>{`${headcount.total ? Math.round((p.value / headcount.total) * 100) : 0}%`}</Typography>
              </ButtonBase>
            ))}
          </Stack>
        </Stack>
        <Box sx={{ flex: 1, minWidth: 0, pl: { md: 3 }, borderLeft: { md: '1px solid' }, borderColor: { md: 'divider' } }}>
          <Typography variant="body2" fontWeight={750} sx={{ mb: 1 }}>{`By Department (Top ${Math.min(5, departments.filter((d) => d.id !== null || d.name !== 'Other').length)})`}</Typography>
          <Stack spacing={1}>
            {departments.map((d) => (
              <Stack key={`${d.id}-${d.name}`} direction="row" spacing={1.5} alignItems="center">
                <Typography variant="body2" noWrap sx={{ width: 130, flexShrink: 0 }} title={d.name}>{d.name}</Typography>
                <Box sx={{ flex: 1, height: 10, borderRadius: 5, bgcolor: alpha(C.primary, 0.08), overflow: 'hidden' }}>
                  <Box sx={{ width: `${(d.count / max) * 100}%`, height: '100%', borderRadius: 5, bgcolor: d.name === 'Other' ? alpha(C.primary, 0.35) : C.primary }} />
                </Box>
                <Typography variant="body2" fontWeight={800} sx={{ width: 36, textAlign: 'right' }}>{d.count}</Typography>
              </Stack>
            ))}
            {!departments.length && <Typography variant="body2" color="text.secondary">No employees yet.</Typography>}
          </Stack>
        </Box>
      </Stack>
    </Card>
  );
}

function EventsCard({ events, go }) {
  return (
    <Card sx={{ ...card, p: 2.5, height: '100%', boxSizing: 'border-box' }}>
      <Title icon={EventIcon} title="Upcoming Events" action={<ViewAll onClick={() => go('/leave/calendar')} />} />
      {!events.length ? <Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>Nothing coming up in the next weeks.</Typography> : (
        <Stack spacing={1.25}>
          {events.slice(0, 4).map((e, i) => {
            const d = new Date(e.date);
            return (
              <ButtonBase key={i} onClick={() => go(e.link)} sx={{ gap: 1.5, borderRadius: '10px', justifyContent: 'flex-start', textAlign: 'left', p: 0.5, '&:hover': { bgcolor: 'action.hover' } }}>
                <Box sx={{ width: 44, py: 0.5, flexShrink: 0, borderRadius: '10px', textAlign: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.08) }}>
                  <Typography sx={{ fontSize: TYPE.tiny, fontWeight: 800, textTransform: 'uppercase', lineHeight: 1.2 }}>{d.toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' })}</Typography>
                  <Typography sx={{ fontSize: TYPE.section, fontWeight: 900, lineHeight: 1.1 }}>{d.toLocaleDateString(undefined, { day: 'numeric', timeZone: 'UTC' })}</Typography>
                </Box>
                <Typography fontWeight={650} sx={{ flex: 1, minWidth: 0 }}>{e.title}</Typography>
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
    <Card sx={{ ...card, p: 2.5, height: '100%', boxSizing: 'border-box' }}>
      <Title icon={AlertIcon} title="Alerts & Actions" />
      {!alerts.length ? (
        <Stack alignItems="center" spacing={1} sx={{ py: 3, color: 'success.main' }}>
          <CheckIcon />
          <Typography color="text.secondary">All clear. Nothing needs you right now.</Typography>
        </Stack>
      ) : (
        <Stack spacing={1.25}>
          {alerts.map((a) => (
            <ButtonBase key={a.text} onClick={a.onClick} sx={{ gap: 1.25, px: 1.5, py: 1.25, borderRadius: '12px', justifyContent: 'flex-start', textAlign: 'left', border: '1px solid', borderColor: (t) => alpha(t.palette[a.tone].main, 0.3), bgcolor: (t) => alpha(t.palette[a.tone].main, 0.06), color: `${a.tone}.dark` }}>
              <a.icon fontSize="small" />
              <Typography variant="body2" fontWeight={700} sx={{ flex: 1, color: a.tone === 'info' ? 'text.primary' : undefined }}>{a.text}</Typography>
              <ChevronIcon fontSize="small" />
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
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ flexShrink: 0, pr: 1 }}>
          <BoltIcon sx={{ color: 'primary.main' }} />
          <Typography component="h2" sx={{ fontWeight: 850, fontSize: TYPE.section }}>Quick Actions</Typography>
        </Stack>
        <Box sx={{ display: 'grid', gap: 1.25, flex: 1, gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(3, 1fr)', lg: `repeat(${actions.length}, 1fr)` } }}>
          {actions.map(([label, Icon, onClick]) => (
            <ButtonBase key={label} onClick={onClick} sx={{ gap: 1, px: 1.5, py: 1.25, borderRadius: '14px', border: '1px solid', borderColor: 'divider', fontWeight: 750, fontSize: TYPE.body, bgcolor: 'background.paper', '&:hover': { borderColor: 'primary.main', color: 'primary.main' } }}>
              <Icon sx={{ color: 'primary.main' }} fontSize="small" />{label}
            </ButtonBase>
          ))}
        </Box>
      </Stack>
    </Card>
  );
}

/* ── Page ───────────────────────────────────────────────────────────────── */

const grid = (cols) => ({ display: 'grid', gap: 2, mb: 2, gridTemplateColumns: { xs: '1fr', lg: cols } });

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
        <Skeleton variant="rounded" height={100} sx={{ mb: 2, borderRadius: '18px' }} />
        <Box sx={{ display: 'grid', gap: 2, mb: 2, gridTemplateColumns: { xs: 'repeat(2, 1fr)', lg: 'repeat(5, 1fr)' } }}>{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} variant="rounded" height={112} sx={{ borderRadius: '18px' }} />)}</Box>
        <Box sx={grid('repeat(3, 1fr)')}>{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} variant="rounded" height={260} sx={{ borderRadius: '18px' }} />)}</Box>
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

  const kpis = (
    <Box sx={{ display: 'grid', gap: 2, mb: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: `repeat(${summary ? 5 : 4}, minmax(0, 1fr))` } }}>
      <Kpi icon={PeopleIcon} color={C.primary} label="Total Employees" value={headcount.total.toLocaleString('en-US')} onClick={() => go('/hr/employees')}
        ring={<Stack alignItems="flex-end" sx={{ alignSelf: 'flex-start' }}><Change value={headcount.change} /><Typography variant="caption" color="text.secondary" sx={{ mt: 0.25 }}>vs last month</Typography></Stack>}
      >
        <Typography variant="body2" color="text.secondary">{`Drivers: ${headcount.drivers} | Staff: ${headcount.staff}`}</Typography>
      </Kpi>
      <Kpi icon={DutyIcon} color={C.green} label="On Duty Today" value={today.present} ring={<Ring value={today.presentPct} color={C.green} />} onClick={() => go('/attendance/dashboard')} />
      <Kpi icon={LeaveIcon} color={C.orange} label="On Leave" value={today.onLeave} ring={<Ring value={today.onLeavePct} color={C.orange} />} onClick={() => go('/leave/calendar')} />
      <Kpi icon={AbsentIcon} color={C.red} label="Absent" value={today.absent} ring={<Ring value={today.absentPct} color={C.red} />} onClick={() => go('/attendance/dashboard')} />
      {summary && (
        <Kpi icon={PayrollIcon} color={C.blue} label={`Payroll (${new Date(`${summary.periodCode}-01T00:00:00`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })})`} value={money(summary.gross, summary.currency)} onClick={() => go('/payroll')}>
          <Change value={summary.change} suffix="vs last month" />
        </Kpi>
      )}
    </Box>
  );

  return (
    <Box>
      <Hero name={user?.firstName} />
      {kpis}
      <Box sx={grid(summary ? '1.15fr 1fr 1.1fr' : '1.2fr 1fr')}>
        <AttendanceCard today={today} onOpen={() => go('/attendance/dashboard')} />
        <LeaveCard leave={data.leave || { month: new Date().toISOString().slice(0, 7), byType: [] }} icons={typeIcons || {}} onOpen={() => go(canApproveLeave ? '/leave/reports' : '/leave/my')} />
        {summary && <PayrollCard summary={summary} onOpen={() => go('/payroll')} />}
      </Box>
      <Box sx={grid('1.6fr 1fr 1fr')}>
        <HeadcountCard headcount={headcount} departments={data.byDepartment || []} onOpen={(type) => go(`/hr/employees?staffType=${type}`)} />
        <EventsCard events={data.events || []} go={go} />
        <AlertsCard alerts={alerts} />
      </Box>
      <QuickActions actions={actions} />
    </Box>
  );
}
