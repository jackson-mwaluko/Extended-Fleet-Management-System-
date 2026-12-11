/*
 * My Attendance: a greeting, today's card with the clock buttons, four month
 * figures, the month's days (with overtime and my correction requests in
 * their own tabs) and today's timeline. Staff can ask to correct a day and
 * download the month as a spreadsheet.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Button, ButtonBase, Card, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, MenuItem, Pagination,
  Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ClockInIcon from '@mui/icons-material/LoginRounded';
import ClockOutIcon from '@mui/icons-material/LogoutRounded';
import BreakIcon from '@mui/icons-material/FreeBreakfastOutlined';
import ResumeIcon from '@mui/icons-material/PlayArrowOutlined';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import PresentIcon from '@mui/icons-material/EventAvailableOutlined';
import OvertimeIcon from '@mui/icons-material/ScheduleOutlined';
import PendingIcon from '@mui/icons-material/HourglassTopOutlined';
import RecordsIcon from '@mui/icons-material/LayersOutlined';
import RequestsIcon from '@mui/icons-material/ArticleOutlined';
import ExportIcon from '@mui/icons-material/FileDownloadOutlined';
import EditIcon from '@mui/icons-material/EditCalendarOutlined';
import AddIcon from '@mui/icons-material/AddRounded';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import ClockDialog from '../../components/attendance/ClockDialog.jsx';
import { TYPE } from '../../theme/typeScale.js';

/* ── Look ───────────────────────────────────────────────────────────────── */

const card = {
  borderRadius: '18px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.07), backgroundImage: 'none',
  boxShadow: (t) => (t.palette.mode === 'light' ? '0 1px 2px rgba(16,24,40,.04), 0 8px 24px rgba(16,24,40,.05)' : 'none'),
};
const btn = { borderRadius: '12px', textTransform: 'none', fontWeight: 800, boxShadow: 'none', height: 46, px: 2.5 };
const field = { '& .MuiOutlinedInput-root': { borderRadius: '12px' }, '& .MuiInputBase-input': { fontSize: TYPE.body }, '& .MuiInputLabel-root': { fontSize: TYPE.body } };

const STATUS = {
  PRESENT: ['Present', 'success'], LATE: ['Late', 'warning'], EARLY_DEPARTURE: ['Left early', 'warning'], ABSENT: ['Absent', 'error'],
  HALF_DAY: ['Half day', 'warning'], ON_LEAVE: ['On leave', 'info'], SICK: ['Sick', 'info'], HOLIDAY: ['Holiday', 'secondary'],
  WEEKEND: ['Weekend', 'grey'], OFF_DAY: ['Off day', 'grey'], FIELD_WORK: ['Field work', 'primary'], BUSINESS_TRIP: ['Business trip', 'primary'],
  NOT_IN: ['Not Clocked In', 'grey'],
  // Overtime and correction requests
  DRAFT: ['Draft', 'grey'], SUBMITTED: ['Pending', 'warning'], PENDING_SUPERVISOR: ['Pending supervisor', 'warning'], PENDING_HR: ['Pending HR', 'warning'],
  PENDING_MANAGER: ['Pending manager', 'warning'], APPROVED: ['Approved', 'success'], REJECTED: ['Rejected', 'error'], CANCELLED: ['Cancelled', 'grey'],
};
const CLOSED = ['APPROVED', 'REJECTED', 'CANCELLED'];
const PRESENT = ['PRESENT', 'LATE', 'EARLY_DEPARTURE', 'HALF_DAY', 'FIELD_WORK', 'BUSINESS_TRIP'];
const OT_TYPES = [['NORMAL', 'Normal'], ['WEEKEND', 'Weekend'], ['PUBLIC_HOLIDAY', 'Public holiday'], ['NIGHT', 'Night']];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const PER = 10;

const num = (v) => Number(v || 0);
const pad = (n) => String(n).padStart(2, '0');
/** A work date (stored as a UTC midnight) → its calendar day. */
const ymd = (v) => String(v || '').slice(0, 10);
const dateOf = (v) => { const [y, m, d] = ymd(v).split('-').map(Number); return new Date(y, m - 1, d); };
const dayLabel = (v) => { const d = dateOf(v); return `${DAYS[d.getDay()]}, ${pad(d.getDate())} ${MONTHS[d.getMonth()]}`; };
const longDay = (d) => `${DAYS[d.getDay()]} ${pad(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
const clock = (t) => { if (!t) return '—'; const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const hm = (hours) => { const m = Math.max(0, Math.round(num(hours) * 60)); return `${Math.floor(m / 60)}h ${pad(m % 60)}m`; };
const otOf = (r) => num(r?.overtimeHours) + num(r?.weekendOvertimeHours) + num(r?.holidayOvertimeHours);
/** The server files a punch under today's UTC date. */
const todayKey = () => new Date().toISOString().slice(0, 10);
const monthKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const monthLabel = (m) => { const [y, mo] = m.split('-').map(Number); return `${MONTHS[mo - 1]} ${y}`; };
const lastDay = (m) => { const [y, mo] = m.split('-').map(Number); return `${m}-${pad(new Date(y, mo, 0).getDate())}`; };
const initials = (user) => (`${user?.firstName?.[0] || ''}${user?.lastName?.[0] || ''}` || (user?.name || user?.email || '?').slice(0, 2)).toUpperCase();

/** Where today stands, from today's record. */
function stateOf(rec) {
  if (!rec?.clockIn) return 'OUT_OF_DAY';
  if (rec.clockOut) return 'DONE';
  if (rec.breakStart && !rec.breakEnd) return 'ON_BREAK';
  return 'WORKING';
}
const STATE_LABEL = { OUT_OF_DAY: 'Not Clocked In', WORKING: 'Clocked In', ON_BREAK: 'On Break', DONE: 'Clocked Out' };

/** Hours worked so far today (the server's figure once the day is closed). */
function workedSoFar(rec, now) {
  if (!rec?.clockIn) return 0;
  if (rec.clockOut) return num(rec.workedHours);
  const end = rec.breakStart && !rec.breakEnd ? new Date(rec.breakStart) : now;
  let ms = end - new Date(rec.clockIn);
  if (rec.breakStart && rec.breakEnd) ms -= new Date(rec.breakEnd) - new Date(rec.breakStart);
  return Math.max(0, ms / 3600000);
}

async function downloadBlob(url, params, filename) {
  const res = await api.get(url, { params, responseType: 'blob' });
  const href = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = href; a.download = filename; document.body.appendChild(a); a.click();
  a.remove(); URL.revokeObjectURL(href);
}

function Pill({ status }) {
  const [label, tone] = STATUS[status] || [String(status || '').replace(/_/g, ' '), 'grey'];
  return (
    <Box component="span" sx={{
      display: 'inline-block', px: 1.25, py: 0.4, borderRadius: '8px', fontSize: TYPE.small, fontWeight: 800, whiteSpace: 'nowrap',
      color: (t) => (tone === 'grey' ? t.palette.text.secondary : t.palette[tone].dark),
      bgcolor: (t) => alpha(tone === 'grey' ? t.palette.text.primary : t.palette[tone].main, tone === 'grey' ? 0.07 : 0.13),
    }}
    >{label}</Box>
  );
}

function Ring({ value, color = '#16a34a', size = 56 }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <CircularProgress variant="determinate" value={100} size={size} thickness={5} sx={{ position: 'absolute', color: alpha(color, 0.15) }} />
      <CircularProgress variant="determinate" value={pct} size={size} thickness={5} sx={{ position: 'absolute', color, '& circle': { strokeLinecap: 'round' } }} />
      <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}><Typography sx={{ fontSize: TYPE.lede, fontWeight: 850 }}>{Math.round(pct)}%</Typography></Box>
    </Box>
  );
}

function Stat({ icon: Icon, color, label, value, hint, ring }) {
  return (
    <Card sx={{ ...card, p: 2.25, background: (t) => (t.palette.mode === 'light' ? `linear-gradient(135deg, ${alpha(color, 0.07)}, ${t.palette.background.paper} 70%)` : undefined) }}>
      <Stack direction="row" spacing={1.75} alignItems="flex-start">
        <Box sx={{ width: 48, height: 48, flexShrink: 0, borderRadius: '14px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.14) }}><Icon /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="body2" fontWeight={750}>{label}</Typography>
          <Typography sx={{ fontSize: TYPE.figure, fontWeight: 900, lineHeight: 1.2 }}>{value}</Typography>
          <Typography variant="body2" color="text.secondary">{hint}</Typography>
        </Box>
        {ring != null && <Ring value={ring} color={color} />}
      </Stack>
    </Card>
  );
}

function Hero({ user }) {
  const h = new Date().getHours();
  const greeting = h < 12 ? 'Good Morning' : h < 17 ? 'Good Afternoon' : 'Good Evening';
  const name = user?.firstName || (user?.name || '').split(' ')[0];
  return (
    <Box sx={{
      ...card, position: 'relative', overflow: 'hidden', mb: 2, px: { xs: 2, md: 3 }, py: { xs: 2, md: 2.5 },
      background: (t) => (t.palette.mode === 'light'
        ? `linear-gradient(100deg, ${alpha(t.palette.primary.main, 0.05)} 0%, ${alpha('#ddd6fe', 0.45)} 60%, ${alpha('#c4b5fd', 0.5)} 100%)`
        : `linear-gradient(100deg, ${alpha(t.palette.primary.main, 0.14)}, ${alpha('#4c1d95', 0.35)})`),
    }}
    >
      <Box component="svg" viewBox="0 0 600 120" preserveAspectRatio="none" aria-hidden sx={{ position: 'absolute', right: 0, bottom: 0, width: { xs: '100%', md: '60%' }, height: '100%', pointerEvents: 'none' }}>
        <path d="M0 120 C 120 110, 200 40, 330 50 S 520 20, 600 0 L 600 120 Z" fill={alpha('#7c3aed', 0.08)} />
        <path d="M120 120 C 240 112, 320 70, 430 76 S 560 60, 600 46 L 600 120 Z" fill={alpha('#a855f7', 0.1)} />
      </Box>
      <Stack aria-hidden direction="row" spacing={-1} sx={{ position: 'absolute', right: { md: 32 }, bottom: 6, display: { xs: 'none', md: 'flex' }, color: (t) => alpha(t.palette.primary.main, 0.55) }}>
        {[44, 52, 60, 70].map((s) => <TruckIcon key={s} sx={{ fontSize: s }} />)}
      </Stack>
      <Stack direction="row" spacing={2} alignItems="center" sx={{ position: 'relative' }}>
        <Box sx={{ width: 64, height: 64, flexShrink: 0, borderRadius: '16px', display: 'grid', placeItems: 'center', fontSize: 22, fontWeight: 900, color: 'primary.main', bgcolor: (t) => alpha(t.palette.background.paper, 0.85), boxShadow: '0 4px 14px rgba(79,70,229,.15)' }}>{initials(user)}</Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.025em', lineHeight: 1.15 }}>{greeting}{name ? `, ${name}` : ''} <span aria-hidden>👋</span></Typography>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.lede }}>Clock in and out with a selfie at an approved location, review your attendance and request overtime.</Typography>
        </Box>
      </Stack>
    </Box>
  );
}

function Timeline({ rec }) {
  const steps = [
    rec?.clockIn
      ? { icon: ClockInIcon, title: `Clocked In at ${clock(rec.clockIn)}`, sub: rec.lateMinutes ? `${rec.lateMinutes} min late` : 'On time', done: true }
      : { icon: OvertimeIcon, title: 'Not Clocked In', sub: 'You haven’t clocked in yet.', active: true },
    rec?.breakStart
      ? { icon: BreakIcon, title: rec.breakEnd ? 'Break Taken' : 'On Break', sub: rec.breakEnd ? `${clock(rec.breakStart)} – ${clock(rec.breakEnd)}` : `Since ${clock(rec.breakStart)}`, done: !!rec.breakEnd, active: !rec.breakEnd }
      : { icon: BreakIcon, title: 'No Break Taken', sub: '—' },
    rec?.clockOut
      ? { icon: ClockOutIcon, title: `Clocked Out at ${clock(rec.clockOut)}`, sub: `Worked ${hm(rec.workedHours)}`, done: true }
      : { icon: ClockOutIcon, title: 'No Clock Out', sub: '—' },
  ];
  return (
    <Card sx={{ ...card, p: 2.5, height: '100%' }}>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 2 }}>
        <CalendarIcon color="primary" />
        <Typography component="h2" sx={{ fontSize: TYPE.section, fontWeight: 850 }}>Today’s Timeline</Typography>
      </Stack>
      <Stack spacing={1.5}>
        {steps.map((s, i) => (
          <Stack key={i} direction="row" spacing={1.5} alignItems="stretch">
            <Stack alignItems="center" sx={{ width: 14, pt: 2.25 }}>
              <Box sx={{ width: 12, height: 12, borderRadius: '50%', flexShrink: 0, bgcolor: (t) => (s.done ? t.palette.success.main : s.active ? t.palette.primary.main : alpha(t.palette.text.primary, 0.15)) }} />
              {i < steps.length - 1 && <Box sx={{ flex: 1, width: 2, mt: 0.5, mb: -2, bgcolor: (t) => alpha(t.palette.text.primary, 0.1) }} />}
            </Stack>
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{
              flex: 1, p: 1.75, borderRadius: '14px', border: '1px solid',
              borderColor: (t) => (s.active ? alpha(t.palette.primary.main, 0.25) : alpha(t.palette.text.primary, 0.07)),
              bgcolor: (t) => (s.active ? alpha(t.palette.primary.main, 0.06) : 'transparent'),
            }}
            >
              <Box sx={{ width: 40, height: 40, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center', color: s.done ? 'success.main' : s.active ? 'primary.main' : 'text.secondary', bgcolor: 'background.paper', boxShadow: '0 1px 4px rgba(16,24,40,.08)' }}><s.icon fontSize="small" /></Box>
              <Box>
                <Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }} color={s.active ? 'primary.main' : 'text.primary'}>{s.title}</Typography>
                <Typography variant="body2" color="text.secondary">{s.sub}</Typography>
              </Box>
            </Stack>
          </Stack>
        ))}
      </Stack>
    </Card>
  );
}

/* ── Page ───────────────────────────────────────────────────────────────── */

export default function MyAttendance() {
  const { toast } = useToast();
  const { user } = useAuth();
  const [month, setMonth] = useState(monthKey());
  const [rows, setRows] = useState([]);
  const [today, setToday] = useState(null);
  const [ot, setOt] = useState([]);
  const [corrections, setCorrections] = useState([]);
  const [workingDays, setWorkingDays] = useState(null);
  const [perms, setPerms] = useState({});
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('attendance');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState('');
  const [now, setNow] = useState(() => new Date());
  const [otDlg, setOtDlg] = useState(null);
  const [fixDlg, setFixDlg] = useState(null);
  const [clockType, setClockType] = useState(null); // CLOCK_IN / CLOCK_OUT window

  const loadMonth = useCallback(async () => {
    const [recs, summary] = await Promise.all([
      api.get('/attendance/mine', { params: { from: `${month}-01`, to: lastDay(month) } }).then((r) => r.data?.data || []).catch(() => []),
      api.get('/attendance/mine/summary', { params: { month } }).then((r) => r.data?.data).catch(() => null),
    ]);
    setRows(recs);
    setWorkingDays(summary?.workingDays ?? null);
  }, [month]);
  const loadToday = useCallback(async () => {
    const t = todayKey();
    const recs = await api.get('/attendance/mine', { params: { from: t, to: t } }).then((r) => r.data?.data || []).catch(() => []);
    setToday(recs.find((x) => ymd(x.workDate) === t) || null);
  }, []);
  const loadRequests = useCallback(async () => {
    const [o, c] = await Promise.all([
      api.get('/attendance/overtime/mine').then((r) => r.data?.data || []).catch(() => []),
      api.get('/attendance/corrections/mine').then((r) => r.data?.data || []).catch(() => []),
    ]);
    setOt(o); setCorrections(c);
  }, []);

  useEffect(() => { loadMonth().finally(() => setLoading(false)); setPage(1); }, [loadMonth]);
  useEffect(() => {
    loadToday(); loadRequests();
    api.get('/attendance/permissions/me').then((r) => setPerms(r.data?.data || {})).catch(() => {});
  }, [loadToday, loadRequests]);
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(t); }, []);

  const refreshAll = () => Promise.all([loadToday(), loadMonth(), loadRequests()]);
  // Breaks are recorded straight away; clock in / out go through the selfie and location window.
  const punch = async (type) => {
    if (type === 'CLOCK_IN' || type === 'CLOCK_OUT') { setClockType(type); return; }
    setBusy(type);
    try {
      await api.post('/attendance/punch', { type, source: 'WEB' }, { _silent: true });
      toast.success(type === 'BREAK_START' ? 'Break started' : 'Back at work');
      await refreshAll();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not record punch'); }
    finally { setBusy(''); }
  };
  const clocked = (result) => {
    const where = result?.location?.name ? ` at ${result.location.name}` : '';
    toast.success(`${clockType === 'CLOCK_OUT' ? 'Clocked out' : 'Clocked in'}${where}`);
    setClockType(null);
    refreshAll();
  };

  const applyOvertime = async () => {
    try {
      await api.post('/attendance/overtime', { workDate: otDlg.workDate, type: otDlg.type, hours: Number(otDlg.hours), reason: otDlg.reason, mode: 'POST_WORK', submit: true }, { _silent: true });
      toast.success('Overtime submitted for approval'); setOtDlg(null); loadRequests();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not submit overtime'); }
  };

  const askCorrection = async () => {
    const at = (time) => (time ? `${ymd(fixDlg.record.workDate)}T${time}:00+03:00` : undefined);
    try {
      await api.post(`/attendance/${fixDlg.record.id}/corrections`, { clockIn: at(fixDlg.clockIn), clockOut: at(fixDlg.clockOut), reason: fixDlg.reason.trim() }, { _silent: true });
      toast.success('Correction sent for approval'); setFixDlg(null); setTab('requests'); loadRequests();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not send the correction'); }
  };

  const exportMonth = async () => {
    try { await downloadBlob('/attendance/mine/export', { month }, `my-attendance-${month}.xlsx`); }
    catch { toast.error('Could not export your attendance'); }
  };

  const state = stateOf(today);
  const isThisMonth = month === monthKey();
  const tableRows = useMemo(() => {
    const list = [...rows].sort((a, b) => ymd(b.workDate).localeCompare(ymd(a.workDate)));
    if (isThisMonth && !list.some((r) => ymd(r.workDate) === todayKey())) list.unshift({ id: 'today', workDate: todayKey(), status: 'NOT_IN', placeholder: true });
    return list;
  }, [rows, isThisMonth]);
  const present = rows.filter((r) => PRESENT.includes(r.status)).length;
  const monthOt = rows.reduce((a, r) => a + otOf(r), 0);
  const openOt = ot.filter((o) => !CLOSED.includes(o.status)).length;
  const months = useMemo(() => Array.from({ length: 12 }, (_, i) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i); return monthKey(d); }), []);

  if (loading) return <Box sx={{ display: 'grid', placeItems: 'center', height: 320 }}><CircularProgress /></Box>;

  const TABS = [['attendance', 'Attendance', CalendarIcon], ['overtime', 'Overtime', OvertimeIcon], ['requests', 'My Requests', RequestsIcon]];
  const shown = tab === 'attendance' ? tableRows : tab === 'overtime' ? ot : corrections;
  const pages = Math.max(1, Math.ceil(shown.length / PER));
  const slice = shown.slice((page - 1) * PER, page * PER);
  const th = { '& th': { fontWeight: 800, color: 'text.secondary', bgcolor: (t) => alpha(t.palette.text.primary, 0.03), borderBottom: 'none', whiteSpace: 'nowrap' }, '& td': { py: 1.4, whiteSpace: 'nowrap' } };

  return (
    <Box>
      <Hero user={user} />

      {/* Today */}
      <Card sx={{ ...card, p: { xs: 2, md: 2.5 }, mb: 2 }}>
        <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2} alignItems={{ lg: 'center' }} justifyContent="space-between">
          <Stack direction="row" spacing={2} alignItems="center">
            <Box sx={{ width: 56, height: 56, borderRadius: '14px', flexShrink: 0, display: 'grid', placeItems: 'center', color: 'text.secondary', bgcolor: (t) => alpha(t.palette.text.primary, 0.05) }}><CalendarIcon /></Box>
            <Box>
              <Typography variant="body2" color="text.secondary" fontWeight={650}>Today, {longDay(now)}</Typography>
              <Typography sx={{ fontSize: TYPE.figure, fontWeight: 900, lineHeight: 1.25 }} data-testid="today-state">{STATE_LABEL[state]}</Typography>
              <Typography variant="body2" color="text.secondary">
                In {clock(today?.clockIn)}&nbsp;&nbsp;·&nbsp;&nbsp;Out {clock(today?.clockOut)}&nbsp;&nbsp;·&nbsp;&nbsp;Worked {hm(workedSoFar(today, now))}
              </Typography>
            </Box>
          </Stack>
          <Stack direction="row" spacing={1.25} flexWrap="wrap" useFlexGap>
            <Button variant="contained" startIcon={<ClockInIcon />} sx={btn} disabled={!!busy || state !== 'OUT_OF_DAY'} onClick={() => punch('CLOCK_IN')}>Clock In</Button>
            <Button variant="outlined" startIcon={<BreakIcon />} sx={btn} disabled={!!busy || state !== 'WORKING'} onClick={() => punch('BREAK_START')}>Break</Button>
            <Button variant="outlined" startIcon={<ResumeIcon />} sx={btn} disabled={!!busy || state !== 'ON_BREAK'} onClick={() => punch('BREAK_END')}>Resume</Button>
            <Button variant="contained" color="secondary" startIcon={<ClockOutIcon />} sx={btn} disabled={!!busy || state !== 'WORKING'} onClick={() => punch('CLOCK_OUT')}>Clock Out</Button>
          </Stack>
        </Stack>
      </Card>

      {/* Figures */}
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: 'repeat(4, 1fr)' }, mb: 2 }}>
        <Stat icon={PresentIcon} color="#16a34a" label={`Days Present (${isThisMonth ? 'This Month' : monthLabel(month)})`} value={present}
          hint={workingDays != null ? `of ${workingDays} working days` : 'days present'} ring={workingDays ? (present / workingDays) * 100 : null} />
        <Stat icon={OvertimeIcon} color="#ea580c" label="Overtime Hours" value={`${monthOt.toFixed(2)} h`} hint={isThisMonth ? 'This month' : monthLabel(month)} />
        <Stat icon={PendingIcon} color="#2563eb" label="Open OT Requests" value={openOt} hint="Pending approval" />
        <Stat icon={RecordsIcon} color="#7c3aed" label="Attendance Records" value={rows.length} hint="Total this period" />
      </Box>

      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) 360px' } }}>
        <Card sx={{ ...card, p: 2.5, minWidth: 0 }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap role="tablist">
              {TABS.map(([k, l, Icon]) => (
                <ButtonBase key={k} role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setPage(1); }} sx={{
                  px: 2, height: 42, borderRadius: '12px', gap: 1, fontWeight: 800, fontSize: TYPE.body,
                  color: tab === k ? '#fff' : 'text.primary', bgcolor: (t) => (tab === k ? t.palette.primary.main : alpha(t.palette.text.primary, 0.04)),
                }}
                ><Icon fontSize="small" />{l}</ButtonBase>
              ))}
            </Stack>
            <Stack direction="row" spacing={1}>
              {tab === 'attendance' && (
                <>
                  <TextField select size="small" value={month} onChange={(e) => setMonth(e.target.value)} sx={{ ...field, minWidth: 140 }} SelectProps={{ inputProps: { 'aria-label': 'Month' } }}>
                    {months.map((m) => <MenuItem key={m} value={m}>{monthLabel(m)}</MenuItem>)}
                  </TextField>
                  <Button variant="outlined" startIcon={<ExportIcon />} onClick={exportMonth} sx={{ ...btn, height: 40 }}>Export</Button>
                </>
              )}
              {tab === 'overtime' && <Button variant="contained" startIcon={<AddIcon />} sx={{ ...btn, height: 40 }} onClick={() => setOtDlg({ workDate: todayKey(), type: 'NORMAL', hours: '', reason: '' })}>Request Overtime</Button>}
            </Stack>
          </Stack>

          <Box sx={{ overflowX: 'auto' }}>
            {tab === 'attendance' && (
              <Table size="small" sx={{ minWidth: 820, ...th }}>
                <TableHead><TableRow>
                  <TableCell>Date</TableCell><TableCell>Day</TableCell><TableCell>Clock In</TableCell><TableCell>Break Out</TableCell><TableCell>Break In</TableCell>
                  <TableCell>Clock Out</TableCell><TableCell>Worked</TableCell><TableCell>Overtime</TableCell><TableCell>Status</TableCell>{perms['attendance.self.correct'] && <TableCell />}
                </TableRow></TableHead>
                <TableBody>
                  {slice.map((r) => (
                    <TableRow key={r.id} hover>
                      <TableCell sx={{ fontWeight: 700 }}>{dayLabel(r.workDate)}</TableCell>
                      <TableCell>{DAYS[dateOf(r.workDate).getDay()]}</TableCell>
                      <TableCell>{clock(r.clockIn)}</TableCell><TableCell>{clock(r.breakStart)}</TableCell><TableCell>{clock(r.breakEnd)}</TableCell><TableCell>{clock(r.clockOut)}</TableCell>
                      <TableCell>{hm(r.workedHours)}</TableCell><TableCell>{hm(otOf(r))}</TableCell>
                      <TableCell><Pill status={r.status} /></TableCell>
                      {perms['attendance.self.correct'] && (
                        <TableCell align="right">
                          {!r.placeholder && !r.isLocked && (
                            <Tooltip title="Ask to correct this day">
                              <IconButton size="small" aria-label={`Correct ${dayLabel(r.workDate)}`} onClick={() => setFixDlg({ record: r, clockIn: r.clockIn ? clock(r.clockIn) : '', clockOut: r.clockOut ? clock(r.clockOut) : '', reason: '' })}><EditIcon fontSize="small" /></IconButton>
                            </Tooltip>
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {tab === 'overtime' && (ot.length ? (
              <Table size="small" sx={{ minWidth: 640, ...th }}>
                <TableHead><TableRow><TableCell>Reference</TableCell><TableCell>Date</TableCell><TableCell>Type</TableCell><TableCell>Hours</TableCell><TableCell>Reason</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                <TableBody>{slice.map((o) => (
                  <TableRow key={o.id} hover>
                    <TableCell sx={{ fontWeight: 700 }}>{o.reference}</TableCell><TableCell>{dayLabel(o.workDate)}</TableCell>
                    <TableCell>{(OT_TYPES.find(([v]) => v === o.type) || [0, String(o.type || '').replace(/_/g, ' ')])[1]}</TableCell>
                    <TableCell>{hm(o.hours)}</TableCell>
                    <TableCell sx={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis' }}>{o.reason || '—'}</TableCell>
                    <TableCell><Pill status={o.status} /></TableCell>
                  </TableRow>
                ))}</TableBody>
              </Table>
            ) : <Typography color="text.secondary" sx={{ py: 4, textAlign: 'center', fontSize: TYPE.body }}>No overtime requests. Use “Request Overtime” for extra hours you worked.</Typography>)}
            {tab === 'requests' && (corrections.length ? (
              <Table size="small" sx={{ minWidth: 700, ...th }}>
                <TableHead><TableRow><TableCell>Day</TableCell><TableCell>Was</TableCell><TableCell>Asked For</TableCell><TableCell>Reason</TableCell><TableCell>Sent On</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                <TableBody>{slice.map((c) => (
                  <TableRow key={c.id} hover>
                    <TableCell sx={{ fontWeight: 700 }}>{c.record?.workDate ? dayLabel(c.record.workDate) : '—'}</TableCell>
                    <TableCell>{clock(c.originalClockIn)} – {clock(c.originalClockOut)}</TableCell>
                    <TableCell>{clock(c.requestedClockIn)} – {clock(c.requestedClockOut)}</TableCell>
                    <TableCell sx={{ maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.reason}</TableCell>
                    <TableCell>{c.createdAt ? dayLabel(c.createdAt) : '—'}</TableCell>
                    <TableCell><Pill status={c.status} /></TableCell>
                  </TableRow>
                ))}</TableBody>
              </Table>
            ) : <Typography color="text.secondary" sx={{ py: 4, textAlign: 'center', fontSize: TYPE.body }}>No correction requests. If a day is wrong, use the pencil on that day in Attendance.</Typography>)}
          </Box>

          {shown.length > 0 && (
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 2 }}>
              <Typography variant="body2" color="text.secondary">Showing {(page - 1) * PER + 1} – {Math.min(page * PER, shown.length)} of {shown.length} records</Typography>
              <Pagination count={pages} page={page} onChange={(_e, p) => setPage(p)} shape="rounded" color="primary" />
            </Stack>
          )}
        </Card>

        <Timeline rec={today} />
      </Box>

      <ClockDialog open={!!clockType} type={clockType || 'CLOCK_IN'} onClose={() => setClockType(null)} onDone={clocked} />

      <Dialog open={!!otDlg} onClose={() => setOtDlg(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
        <DialogTitle sx={{ fontWeight: 850 }}>Request Overtime</DialogTitle>
        <DialogContent>
          {otDlg && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField label="Work date" type="date" size="small" sx={field} value={otDlg.workDate} onChange={(e) => setOtDlg({ ...otDlg, workDate: e.target.value })} InputLabelProps={{ shrink: true }} inputProps={{ max: todayKey() }} fullWidth />
              <TextField label="Type" select size="small" sx={field} value={otDlg.type} onChange={(e) => setOtDlg({ ...otDlg, type: e.target.value })} fullWidth>
                {OT_TYPES.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
              </TextField>
              <TextField label="Hours" type="number" size="small" sx={field} value={otDlg.hours} onChange={(e) => setOtDlg({ ...otDlg, hours: e.target.value })} inputProps={{ min: 0.25, step: 0.25 }} fullWidth />
              <TextField label="Reason" size="small" sx={field} value={otDlg.reason} onChange={(e) => setOtDlg({ ...otDlg, reason: e.target.value })} fullWidth multiline minRows={2} />
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={() => setOtDlg(null)}>Cancel</Button><Button variant="contained" disabled={!(num(otDlg?.hours) > 0)} onClick={applyOvertime} sx={{ ...btn, height: 40 }}>Submit</Button></DialogActions>
      </Dialog>

      <Dialog open={!!fixDlg} onClose={() => setFixDlg(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
        <DialogTitle sx={{ fontWeight: 850 }}>Correct {fixDlg ? dayLabel(fixDlg.record.workDate) : ''}</DialogTitle>
        <DialogContent>
          {fixDlg && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Typography variant="body2" color="text.secondary">Recorded: in {clock(fixDlg.record.clockIn)}, out {clock(fixDlg.record.clockOut)}. Your supervisor and HR approve the change.</Typography>
              <Stack direction="row" spacing={1.5}>
                <TextField label="Clock in" type="time" size="small" sx={field} fullWidth InputLabelProps={{ shrink: true }} value={fixDlg.clockIn} onChange={(e) => setFixDlg({ ...fixDlg, clockIn: e.target.value })} />
                <TextField label="Clock out" type="time" size="small" sx={field} fullWidth InputLabelProps={{ shrink: true }} value={fixDlg.clockOut} onChange={(e) => setFixDlg({ ...fixDlg, clockOut: e.target.value })} />
              </Stack>
              <TextField label="Reason" required size="small" sx={field} fullWidth multiline minRows={2} value={fixDlg.reason} onChange={(e) => setFixDlg({ ...fixDlg, reason: e.target.value })} />
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={() => setFixDlg(null)}>Cancel</Button><Button variant="contained" disabled={!fixDlg?.reason.trim()} onClick={askCorrection} sx={{ ...btn, height: 40 }}>Send</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
