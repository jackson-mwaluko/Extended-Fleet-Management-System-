/*
 * My Leave: a hero, leave balances for a chosen year (one ring card per type),
 * upcoming leave, a month calendar (my leave, public holidays, colleagues'
 * leave), the full history with filters, and a "Request Leave" panel.
 *
 * On wide screens the panel sits beside the page as its own column (the page
 * narrows to make room and every section reflows); on smaller screens it
 * slides in over the page. The panel asks the server how many days a range
 * counts (the same sum the request will use) and uploads the attachment
 * privately before submitting.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Button, ButtonBase, Card, Chip, CircularProgress, Collapse, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Drawer,
  IconButton, InputBase, LinearProgress, MenuItem, Stack, Step, StepLabel, Stepper, Table, TableBody, TableCell, TableHead, TablePagination,
  TableRow, TextField, Tooltip, Typography, useMediaQuery,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/AddRounded';
import CloseIcon from '@mui/icons-material/CloseRounded';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import EyeIcon from '@mui/icons-material/VisibilityOutlined';
import SendIcon from '@mui/icons-material/SendRounded';
import UploadIcon from '@mui/icons-material/CloudUploadOutlined';
import FileIcon from '@mui/icons-material/InsertDriveFileOutlined';
import ClipIcon from '@mui/icons-material/AttachFileRounded';
import EventIcon from '@mui/icons-material/EventOutlined';
import HeroIcon from '@mui/icons-material/CalendarMonthOutlined';
import BalanceIcon from '@mui/icons-material/EventNoteOutlined';
import HistoryIcon from '@mui/icons-material/HistoryRounded';
import CheckIcon from '@mui/icons-material/CheckRounded';
import PendingIcon from '@mui/icons-material/HourglassTopRounded';
import CrossIcon from '@mui/icons-material/CloseRounded';
import BlockIcon from '@mui/icons-material/DoNotDisturbAltRounded';
import ReturnIcon from '@mui/icons-material/UndoRounded';
import PrevIcon from '@mui/icons-material/ChevronLeftRounded';
import NextIcon from '@mui/icons-material/ChevronRightRounded';
import ExpandIcon from '@mui/icons-material/ExpandMoreRounded';
import { api } from '../../api/client.js';
import { todayEat, isPastDay, PAST_LEAVE_MESSAGE } from '../../utils/leaveDates.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { ICONS, guessIcon } from './LeaveConfig.jsx';
import { TYPE } from '../../theme/typeScale.js';

/* ── Look ───────────────────────────────────────────────────────────────── */

const card = {
  borderRadius: '18px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.07), backgroundImage: 'none',
  boxShadow: (t) => (t.palette.mode === 'light' ? '0 1px 2px rgba(16,24,40,.04), 0 8px 24px rgba(16,24,40,.05)' : 'none'),
};
const btn = { borderRadius: '12px', textTransform: 'none', fontWeight: 800, boxShadow: 'none', height: 44, px: 2.25, fontSize: TYPE.body };
const field = { '& .MuiOutlinedInput-root': { borderRadius: '12px' }, '& .MuiInputBase-input': { fontSize: TYPE.body }, '& .MuiInputLabel-root': { fontSize: TYPE.body } };
const fieldLabel = { fontSize: TYPE.body, fontWeight: 750, mb: 0.75 };
const FALLBACK_COLOURS = ['#4f46e5', '#db2777', '#d97706', '#2563eb', '#16a34a', '#0d9488', '#7c3aed', '#dc2626'];
const PANEL_WIDTH = 420;

const PERIODS = [
  { value: 'FULL_DAY', label: 'Full day' },
  { value: 'FIRST_HALF', label: 'First half' },
  { value: 'SECOND_HALF', label: 'Second half' },
];
// [label, colour, icon]
const STATUS_LOOK = {
  APPROVED: ['Approved', '#16a34a', CheckIcon], COMPLETED: ['Completed', '#64748b', CheckIcon], REJECTED: ['Rejected', '#dc2626', CrossIcon],
  CANCELLED: ['Cancelled', '#64748b', BlockIcon], RECALLED: ['Recalled', '#64748b', ReturnIcon], DRAFT: ['Draft', '#64748b', null],
  RETURNED: ['Returned', '#d97706', ReturnIcon], SUBMITTED: ['Pending', '#d97706', PendingIcon], PENDING_MANAGER: ['Pending', '#d97706', PendingIcon],
  PENDING_HR: ['Pending HR', '#d97706', PendingIcon], PENDING_FINAL_APPROVAL: ['Pending', '#d97706', PendingIcon],
};
const STATUS_FILTERS = [['', 'All Statuses'], ['PENDING', 'Pending'], ['APPROVED', 'Approved'], ['COMPLETED', 'Completed'], ['REJECTED', 'Rejected'], ['CANCELLED', 'Cancelled'], ['DRAFT', 'Draft']];
const isPending = (s) => ['SUBMITTED', 'PENDING_MANAGER', 'PENDING_HR', 'PENDING_FINAL_APPROVAL', 'RETURNED'].includes(s);
const NOT_LEAVE = ['CANCELLED', 'REJECTED', 'RECALLED', 'DRAFT'];
const REASON_MAX = 500;
// Why there are no balances, from the server.
export const EMPTY_REASONS = {
  NO_START_DATE: 'Your leave cannot be counted yet: your employee record has no start date. Ask HR to add it, then your days appear here.',
  NO_DAYS_SET: 'HR has not set how many days each leave type gives yet. Once they do, your balances appear here.',
  FUTURE_YEAR: 'Leave for this year has not started to build up yet.',
};
const FILE_MAX = 10 * 1024 * 1024;
const FILE_TYPES = '.pdf,.jpg,.jpeg,.png';

const num = (v) => Number(v || 0);
const fmtNum = (v) => (Number.isInteger(num(v)) ? String(num(v)) : num(v).toFixed(1));
const ymd = (v) => String(v || '').slice(0, 10);
const asDate = (v) => { const [y, m, d] = ymd(v).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const keyOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** "15 Dec 2026" */
const fmtShort = (v) => { if (!v) return ''; const d = asDate(v); return `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
/** "Tue, 15 Dec 2026" */
const fmtDay = (v) => (v ? `${DAYS[asDate(v).getDay()]}, ${fmtShort(v)}` : '');
const days = (n) => `${fmtNum(n)} ${num(n) === 1 ? 'day' : 'days'}`;
/** "10 Nov 2026 – 14 Nov 2026", or one date for a one-day leave. */
const fmtRange = (a, b) => (ymd(a) === ymd(b) ? fmtShort(a) : `${fmtShort(a)} – ${fmtShort(b)}`);

async function downloadBlob(url, filename) {
  const res = await api.get(url, { responseType: 'blob' });
  const href = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = href; a.download = filename; document.body.appendChild(a); a.click();
  a.remove(); URL.revokeObjectURL(href);
}

function TypeBadge({ icon, color, size = 40 }) {
  const Icon = (ICONS[icon] || ICONS.calendar)[1];
  return <Box sx={{ width: size, height: size, flexShrink: 0, borderRadius: '12px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.13) }}><Icon sx={{ fontSize: size * 0.55 }} /></Box>;
}

function StatusPill({ status }) {
  const [label, color, Icon] = STATUS_LOOK[status] || [String(status || '').replace(/_/g, ' '), '#64748b', null];
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1.1, py: 0.35, borderRadius: '8px', fontSize: TYPE.small, fontWeight: 800, whiteSpace: 'nowrap', color, bgcolor: alpha(color, 0.12) }}>
      {Icon && <Icon sx={{ fontSize: 15 }} />}{label}
    </Box>
  );
}

function Ring({ value, color, size = 64 }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <CircularProgress variant="determinate" value={100} size={size} thickness={4.5} sx={{ position: 'absolute', color: alpha(color, 0.14) }} />
      <CircularProgress variant="determinate" value={pct} size={size} thickness={4.5} sx={{ position: 'absolute', color, '& circle': { strokeLinecap: 'round' } }} />
      <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>
        <Typography sx={{ fontSize: size < 50 ? TYPE.tiny : TYPE.small, fontWeight: 850 }}>{Math.round(pct)}%</Typography>
      </Box>
    </Box>
  );
}

function SectionHead({ icon: Icon, title, subtitle, action }) {
  return (
    <Stack direction="row" spacing={1.5} justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
        {Icon && <Icon sx={{ color: 'primary.main', fontSize: 30, flexShrink: 0 }} />}
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h2" sx={{ fontSize: TYPE.section, fontWeight: 850 }}>{title}</Typography>
          {subtitle && <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>{subtitle}</Typography>}
        </Box>
      </Stack>
      {action}
    </Stack>
  );
}

/* ── Hero ───────────────────────────────────────────────────────────────── */

/** A small desk calendar drawn with boxes, for the hero. */
function DeskCalendar() {
  return (
    <Box aria-hidden sx={{ position: 'absolute', right: { md: 36 }, bottom: -6, display: { xs: 'none', md: 'block' }, width: 120, height: 104, transform: 'rotate(-6deg)' }}>
      <Box sx={{ position: 'absolute', inset: '14px 0 0 0', borderRadius: '10px', bgcolor: 'background.paper', boxShadow: '0 12px 26px rgba(79,70,229,.25)', overflow: 'hidden' }}>
        <Box sx={{ height: 22, bgcolor: (t) => alpha(t.palette.primary.main, 0.85) }} />
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '5px', p: '8px' }}>
          {Array.from({ length: 15 }, (_, i) => <Box key={i} sx={{ height: 9, borderRadius: '2px', bgcolor: (t) => alpha(t.palette.primary.main, i === 7 ? 0.7 : 0.14) }} />)}
        </Box>
      </Box>
      <Stack direction="row" justifyContent="space-around" sx={{ position: 'absolute', top: 4, left: 12, right: 12 }}>
        {Array.from({ length: 6 }, (_, i) => <Box key={i} sx={{ width: 6, height: 20, borderRadius: 3, border: '2px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.45) }} />)}
      </Stack>
    </Box>
  );
}

function Hero({ onRequest }) {
  return (
    <Box sx={{
      ...card, position: 'relative', overflow: 'hidden', mb: 2.5, px: { xs: 2, md: 3 }, py: { xs: 2, md: 2.5 }, minHeight: { md: 104 },
      background: (t) => (t.palette.mode === 'light'
        ? `linear-gradient(100deg, ${alpha(t.palette.primary.main, 0.05)} 0%, ${alpha('#ddd6fe', 0.45)} 60%, ${alpha('#c4b5fd', 0.5)} 100%)`
        : `linear-gradient(100deg, ${alpha(t.palette.primary.main, 0.14)}, ${alpha('#4c1d95', 0.35)})`),
    }}
    >
      <Box component="svg" viewBox="0 0 600 120" preserveAspectRatio="none" aria-hidden sx={{ position: 'absolute', right: 0, bottom: 0, width: { xs: '100%', md: '60%' }, height: '100%', pointerEvents: 'none' }}>
        <path d="M0 120 C 120 110, 200 40, 330 50 S 520 20, 600 0 L 600 120 Z" fill={alpha('#7c3aed', 0.08)} />
        <path d="M120 120 C 240 112, 320 70, 430 76 S 560 60, 600 46 L 600 120 Z" fill={alpha('#a855f7', 0.1)} />
      </Box>
      <DeskCalendar />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ position: 'relative', pr: { md: onRequest ? 0 : 18 } }}>
        <Stack direction="row" spacing={2} alignItems="center" sx={{ minWidth: 0 }}>
          <Box sx={{ width: 64, height: 64, flexShrink: 0, borderRadius: '16px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.background.paper, 0.85), boxShadow: '0 4px 14px rgba(79,70,229,.15)' }}>
            <HeroIcon sx={{ fontSize: 34 }} />
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.025em', lineHeight: 1.15 }}>My Leave</Typography>
            <Typography color="text.secondary" sx={{ fontSize: TYPE.lede }}>Manage your leave requests, view balances, and track history.</Typography>
          </Box>
        </Stack>
        {onRequest && <Button variant="contained" startIcon={<AddIcon />} onClick={onRequest} sx={{ ...btn, alignSelf: { xs: 'flex-start', sm: 'center' }, mr: { md: 18 } }}>Request Leave</Button>}
      </Stack>
    </Box>
  );
}

/* ── Calendar ───────────────────────────────────────────────────────────── */

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Every YYYY-MM-DD from start to end, inclusive. */
function eachDay(start, end) {
  const out = [];
  const d = asDate(start); const last = asDate(end);
  for (let i = 0; d <= last && i < 400; i += 1) { out.push(keyOf(d)); d.setDate(d.getDate() + 1); }
  return out;
}

const HOLIDAY = '#a78bfa';
const OTHER = '#94a3b8';

function LeaveCalendar({ month, setMonth, mine, holidays, others }) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const lead = (first.getDay() + 6) % 7; // Monday first
  const inMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: inMonth }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))];
  while (cells.length % 7) cells.push(null);
  const today = todayEat();

  const myDays = new Map();
  mine.forEach((r) => eachDay(r.startDate, r.endDate).forEach((k) => myDays.set(k, r)));
  const holidayOn = new Map();
  holidays.forEach((h) => {
    const k = h.isRecurring ? `${month.getFullYear()}${ymd(h.date).slice(4)}` : ymd(h.date);
    holidayOn.set(k, h.name);
  });
  const otherOn = new Map();
  others.forEach((r) => eachDay(r.startDate, r.endDate).forEach((k) => otherOn.set(k, [...(otherOn.get(k) || []), `${r.employee?.firstName || ''} ${r.employee?.lastName || ''}`.trim()])));

  const step = (n) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  const shift = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return keyOf(x); };
  return (
    <Card sx={{ ...card, p: 2.5, height: '100%' }}>
      <SectionHead
        icon={HeroIcon}
        title="Leave Calendar"
        action={(
          <Stack direction="row" alignItems="center" spacing={0.5}>
            <IconButton size="small" aria-label="Previous month" onClick={() => step(-1)}><PrevIcon /></IconButton>
            <Typography sx={{ fontSize: TYPE.body, fontWeight: 800, minWidth: 84, textAlign: 'center' }}>{MONTHS[month.getMonth()]} {month.getFullYear()}</Typography>
            <IconButton size="small" aria-label="Next month" onClick={() => step(1)}><NextIcon /></IconButton>
          </Stack>
        )}
      />
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', rowGap: 0.75, textAlign: 'center' }}>
        {WEEK.map((w) => <Typography key={w} sx={{ fontSize: TYPE.small, fontWeight: 750, color: 'text.secondary', py: 0.5 }}>{w}</Typography>)}
        {cells.map((d, i) => {
          if (!d) return <Box key={`e${i}`} />;
          const k = keyOf(d);
          const my = myDays.get(k); const hol = holidayOn.get(k); const oth = otherOn.get(k);
          const col = i % 7;
          // My leave reads as one band across the week: round only its two ends.
          const joinLeft = my && col > 0 && myDays.has(shift(d, -1));
          const joinRight = my && col < 6 && myDays.has(shift(d, 1));
          const tip = [my && `My leave: ${my.leaveType?.name || 'Leave'}`, hol && `Holiday: ${hol}`, oth && `On leave: ${oth.join(', ')}`].filter(Boolean).join(' · ');
          const cell = (
            <Box
              data-testid={`day-${k}`}
              data-kind={my ? 'mine' : hol ? 'holiday' : oth ? 'other' : 'none'}
              sx={{
                position: 'relative', height: 36, display: 'grid', placeItems: 'center', fontSize: TYPE.body,
                fontWeight: my || k === today ? 850 : 600,
                color: my ? 'primary.main' : 'text.primary',
                bgcolor: (t) => (my ? alpha(t.palette.primary.main, 0.14) : hol ? alpha(HOLIDAY, 0.22) : 'transparent'),
                borderRadius: my ? `${joinLeft ? 0 : 10}px ${joinRight ? 0 : 10}px ${joinRight ? 0 : 10}px ${joinLeft ? 0 : 10}px` : '10px',
                mx: my ? 0 : 0.25,
                outline: (t) => (k === today && !my ? `2px solid ${alpha(t.palette.primary.main, 0.5)}` : 'none'),
              }}
            >
              {d.getDate()}
              {oth && <Box sx={{ position: 'absolute', bottom: 3, width: 5, height: 5, borderRadius: '50%', bgcolor: OTHER }} />}
            </Box>
          );
          return tip ? <Tooltip key={k} title={tip}>{cell}</Tooltip> : <Box key={k}>{cell}</Box>;
        })}
      </Box>
      <Stack direction="row" spacing={2.5} flexWrap="wrap" useFlexGap sx={{ mt: 2 }}>
        {[['My Leave', 'primary.main'], ['Public Holiday', HOLIDAY], ['Other Leave', OTHER]].map(([l, c]) => (
          <Stack key={l} direction="row" spacing={0.75} alignItems="center">
            <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: c }} />
            <Typography sx={{ fontSize: TYPE.small, fontWeight: 650, color: 'text.secondary' }}>{l}</Typography>
          </Stack>
        ))}
      </Stack>
    </Card>
  );
}

/* ── Request Leave form ─────────────────────────────────────────────────── */

const blank = () => ({ leaveTypeId: '', startDate: '', endDate: '', startPeriod: 'FULL_DAY', endPeriod: 'FULL_DAY', reason: '', handoverNotes: '', actingEmployeeId: '' });

/** The form itself; shown in the side column (wide screens) or a slide-in drawer. */
function RequestForm({ onClose, onDone, types, looks }) {
  const { toast } = useToast();
  const [form, setForm] = useState(blank);
  const [file, setFile] = useState(null); // { name, size, key, token } once uploaded
  const [uploading, setUploading] = useState(false);
  const [drag, setDrag] = useState(false);
  const [preview, setPreview] = useState(null);
  const [more, setMore] = useState(false);
  const [colleagues, setColleagues] = useState([]);
  const [saving, setSaving] = useState(false);
  const input = useRef(null);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  useEffect(() => { api.get('/hr/employees/lookups/managers').then((r) => setColleagues(r.data.data || [])).catch(() => {}); }, []);

  const past = isPastDay(form.startDate);
  const backwards = form.startDate && form.endDate && form.endDate < form.startDate;
  // The day count comes from the server, so it matches what the request will use.
  useEffect(() => {
    if (!form.startDate || !form.endDate || past || backwards) { setPreview(null); return undefined; }
    let live = true;
    const t = setTimeout(async () => {
      try {
        const body = { startDate: form.startDate, endDate: form.endDate, startPeriod: form.startPeriod, endPeriod: form.endPeriod };
        if (form.leaveTypeId) body.leaveTypeId = form.leaveTypeId;
        const r = await api.post('/leave/requests/preview', body, { _silent: true });
        if (live) setPreview(r.data.data);
      } catch { if (live) setPreview(null); }
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [form.leaveTypeId, form.startDate, form.endDate, form.startPeriod, form.endPeriod, past, backwards]);

  const upload = async (f) => {
    if (!f) return;
    if (!/\.(pdf|jpe?g|png)$/i.test(f.name)) { toast.error('Attach a PDF, JPG or PNG file'); return; }
    if (f.size > FILE_MAX) { toast.error('The file is larger than 10 MB'); return; }
    setUploading(true);
    try {
      const fd = new FormData(); fd.append('file', f);
      const r = await api.post('/leave/attachments', fd, { _silent: true });
      setFile(r.data.data);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not upload the file'); }
    finally { setUploading(false); }
  };

  const overBalance = preview?.available != null && preview.totalDays > preview.available;
  const ready = form.leaveTypeId && form.startDate && form.endDate && !past && !backwards && form.reason.trim() && !uploading && !saving;

  const submit = async () => {
    setSaving(true);
    try {
      const payload = { ...form, reason: form.reason.trim(), submit: true };
      Object.keys(payload).forEach((k) => { if (payload[k] === '') delete payload[k]; });
      if (file) Object.assign(payload, { supportingDocName: file.name, supportingDocKey: file.key, supportingDocToken: file.token });
      await api.post('/leave/requests', payload, { _silent: true });
      toast.success('Leave request submitted');
      onDone();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not submit request'); }
    finally { setSaving(false); }
  };

  const look = looks(form.leaveTypeId);
  const dateInput = { flex: 1, minWidth: 0, fontSize: TYPE.body, fontWeight: 650, '& input': { p: 0, py: 0.5 } };
  return (
    <Stack sx={{ height: '100%' }}>
      <Stack direction="row" alignItems="flex-start" justifyContent="space-between" spacing={1.5} sx={{ px: 3, pt: 2.5, pb: 1.75 }}>
        <Stack direction="row" spacing={1.75} alignItems="center" sx={{ minWidth: 0 }}>
          <Box sx={{ width: 46, height: 46, flexShrink: 0, borderRadius: '14px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><HeroIcon sx={{ fontSize: 26 }} /></Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography component="h2" sx={{ fontSize: TYPE.section, fontWeight: 900 }}>Request Leave</Typography>
            <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>Submit a new leave request for approval.</Typography>
          </Box>
        </Stack>
        <IconButton aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
      </Stack>

      <Stack spacing={1.75} sx={{ px: 3, pb: 1.5, flex: 1, overflowY: 'auto' }}>
        <Box>
          <Typography sx={fieldLabel}>Leave Type <Box component="span" sx={{ color: 'error.main' }}>*</Box></Typography>
          <TextField
            select fullWidth size="small" value={form.leaveTypeId} onChange={set('leaveTypeId')} sx={{ ...field, '& .MuiSelect-select': { minHeight: 26, display: 'flex', alignItems: 'center' } }}
            SelectProps={{
              displayEmpty: true,
              inputProps: { 'aria-label': 'Leave Type' },
              renderValue: (v) => {
                const t = types.find((x) => x.id === v);
                if (!t) return <Typography sx={{ fontSize: TYPE.body, color: 'text.secondary' }}>Choose a leave type</Typography>;
                const l = looks(v);
                return <Stack direction="row" spacing={1.25} alignItems="center"><TypeBadge icon={l.icon} color={l.color} size={26} /><span>{t.name}</span></Stack>;
              },
            }}
          >
            {types.map((t) => { const l = looks(t.id); return <MenuItem key={t.id} value={t.id} sx={{ fontSize: TYPE.body }}><Stack direction="row" spacing={1.25} alignItems="center"><TypeBadge icon={l.icon} color={l.color} size={28} /><span>{t.name}</span></Stack></MenuItem>; })}
          </TextField>
        </Box>

        <Box>
          <Typography sx={fieldLabel}>Date Range <Box component="span" sx={{ color: 'error.main' }}>*</Box></Typography>
          <Stack
            direction="row" spacing={1} alignItems="center"
            sx={{ px: 1.5, py: 0.6, borderRadius: '12px', border: '1px solid', borderColor: (t) => (past || backwards ? t.palette.error.main : alpha(t.palette.text.primary, 0.23)), '&:focus-within': { borderColor: 'primary.main', boxShadow: (t) => `0 0 0 1px ${t.palette.primary.main}` } }}
          >
            <EventIcon sx={{ color: 'text.secondary', fontSize: 20, flexShrink: 0 }} />
            <InputBase type="date" value={form.startDate} onChange={set('startDate')} inputProps={{ 'aria-label': 'From', min: todayEat() }} sx={dateInput} />
            <Typography sx={{ fontSize: TYPE.body, color: 'text.secondary' }}>—</Typography>
            <InputBase type="date" value={form.endDate} onChange={set('endDate')} inputProps={{ 'aria-label': 'To', min: form.startDate && !past ? form.startDate : todayEat() }} sx={dateInput} />
            {preview && <Chip size="small" label={days(preview.totalDays)} sx={{ flexShrink: 0, fontWeight: 800, fontSize: TYPE.small, color: look.color, bgcolor: alpha(look.color, 0.12) }} />}
          </Stack>
          {form.startDate && form.endDate && !past && !backwards && (
            <Typography sx={{ fontSize: TYPE.small, mt: 0.75, fontWeight: 650 }}>{fmtDay(form.startDate)} — {fmtDay(form.endDate)}</Typography>
          )}
          {past && <Typography sx={{ fontSize: TYPE.small, color: 'error.main', mt: 0.5 }}>{PAST_LEAVE_MESSAGE}</Typography>}
          {backwards && <Typography sx={{ fontSize: TYPE.small, color: 'error.main', mt: 0.5 }}>The end date is before the start date.</Typography>}
          {preview?.available != null && (
            <Typography sx={{ fontSize: TYPE.small, mt: 0.25, color: overBalance ? 'error.main' : 'text.secondary' }}>
              {overBalance ? `This is more than your ${days(preview.available)} available.` : `${days(preview.available)} available for this leave type.`}
            </Typography>
          )}
          {preview?.holidays?.length > 0 && (
            <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>Not counted: {preview.holidays.map((h) => `${h.name} (${fmtShort(h.date)})`).join(', ')}</Typography>
          )}
        </Box>

        <Box>
          <Typography sx={fieldLabel}>Reason <Box component="span" sx={{ color: 'error.main' }}>*</Box></Typography>
          <Box sx={{ position: 'relative' }}>
            <TextField
              fullWidth multiline minRows={2} maxRows={5} sx={{ ...field, '& .MuiInputBase-root': { pb: 3.5, pt: 1.25 } }} value={form.reason} placeholder="e.g. Family holiday"
              inputProps={{ 'aria-label': 'Reason' }}
              onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value.slice(0, REASON_MAX) }))}
            />
            <Typography sx={{ position: 'absolute', right: 14, bottom: 8, fontSize: TYPE.small, color: 'text.secondary', pointerEvents: 'none' }}>{form.reason.length} / {REASON_MAX}</Typography>
          </Box>
        </Box>

        <Box>
          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 1 }}>
            <ClipIcon sx={{ fontSize: 20, color: 'text.secondary', transform: 'rotate(45deg)' }} />
            <Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }}>Attachment <Box component="span" sx={{ color: 'text.secondary', fontWeight: 500 }}>(Optional)</Box></Typography>
          </Stack>
          <input ref={input} type="file" hidden accept={FILE_TYPES} data-testid="attachment-input" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
          {file ? (
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ p: 1.5, borderRadius: '12px', border: '1px solid', borderColor: 'divider' }}>
              <FileIcon color="primary" />
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }} noWrap>{file.name}</Typography>
                <Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary' }}>{(file.size / 1024 / 1024).toFixed(2)} MB</Typography>
              </Box>
              <IconButton size="small" aria-label="Remove attachment" onClick={() => setFile(null)}><CloseIcon fontSize="small" /></IconButton>
            </Stack>
          ) : (
            <ButtonBase
              onClick={() => input.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); upload(e.dataTransfer.files?.[0]); }}
              sx={{
                width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1.5, px: 2, py: 1.5, borderRadius: '14px', border: '1.5px dashed', textAlign: 'left',
                borderColor: (t) => (drag ? t.palette.primary.main : alpha(t.palette.text.primary, 0.2)),
                bgcolor: (t) => alpha(t.palette.primary.main, drag ? 0.06 : 0.02),
              }}
            >
              <UploadIcon color="primary" sx={{ fontSize: 30, flexShrink: 0 }} />
              <Box>
                <Typography sx={{ fontSize: TYPE.body, fontWeight: 650 }}>Drag &amp; drop files here, or <Box component="span" sx={{ color: 'primary.main', fontWeight: 800 }}>browse</Box></Typography>
                <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>PDF, JPG or PNG · Max 10 MB</Typography>
              </Box>
            </ButtonBase>
          )}
          {uploading && <LinearProgress sx={{ mt: 1, borderRadius: 2 }} />}
        </Box>

        <Box>
          <Button size="small" onClick={() => setMore((m) => !m)} endIcon={<ExpandIcon sx={{ transform: more ? 'rotate(180deg)' : 'none', transition: '.2s' }} />} sx={{ textTransform: 'none', fontWeight: 750, px: 0, fontSize: TYPE.small }}>More options</Button>
          <Collapse in={more}>
            <Stack spacing={2} sx={{ pt: 1.5 }}>
              <Stack direction="row" spacing={1.5}>
                <TextField select fullWidth size="small" label="First day" sx={field} value={form.startPeriod} onChange={set('startPeriod')}>
                  {PERIODS.map((p) => <MenuItem key={p.value} value={p.value} sx={{ fontSize: TYPE.body }}>{p.label}</MenuItem>)}
                </TextField>
                <TextField select fullWidth size="small" label="Last day" sx={field} value={form.endPeriod} onChange={set('endPeriod')}>
                  {PERIODS.map((p) => <MenuItem key={p.value} value={p.value} sx={{ fontSize: TYPE.body }}>{p.label}</MenuItem>)}
                </TextField>
              </Stack>
              <TextField select fullWidth size="small" label="Acting employee" sx={field} value={form.actingEmployeeId} onChange={set('actingEmployeeId')}>
                <MenuItem value="" sx={{ fontSize: TYPE.body }}><em>None</em></MenuItem>
                {colleagues.map((c) => <MenuItem key={c.id} value={c.id} sx={{ fontSize: TYPE.body }}>{c.firstName} {c.lastName}</MenuItem>)}
              </TextField>
              <TextField fullWidth size="small" multiline minRows={2} label="Handover notes" sx={field} value={form.handoverNotes} onChange={set('handoverNotes')} />
            </Stack>
          </Collapse>
        </Box>
      </Stack>

      <Divider sx={{ mx: 3 }} />
      <Stack direction="row" spacing={1.5} justifyContent="flex-end" sx={{ px: 3, py: 1.75 }}>
        <Button variant="outlined" color="inherit" onClick={onClose} sx={{ ...btn, minWidth: 104, borderColor: 'divider' }}>Cancel</Button>
        <Button variant="contained" startIcon={saving ? <CircularProgress size={16} color="inherit" /> : <SendIcon sx={{ transform: 'rotate(-30deg)' }} />} disabled={!ready} onClick={submit} sx={{ ...btn, px: 3 }}>
          {saving ? 'Submitting…' : 'Submit Request'}
        </Button>
      </Stack>
    </Stack>
  );
}

/* ── Page ───────────────────────────────────────────────────────────────── */

export default function MyLeave() {
  const { toast } = useToast();
  const { user } = useAuth();
  const theme = useTheme();
  // Wide enough for the form to sit beside the page without crushing it.
  const wide = useMediaQuery(theme.breakpoints.up('lg'));
  const thisYear = Number(todayEat().slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [balances, setBalances] = useState([]);
  const [emptyReason, setEmptyReason] = useState(null);
  const [requests, setRequests] = useState([]);
  const [types, setTypes] = useState([]);
  const [icons, setIcons] = useState({});
  const [holidays, setHolidays] = useState([]);
  const [others, setOthers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [panel, setPanel] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [detail, setDetail] = useState(null);
  const [month, setMonth] = useState(() => { const d = asDate(todayEat()); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(0);

  const load = useCallback(async () => {
    try {
      const [r, t] = await Promise.all([
        api.get('/leave/requests', { params: { limit: 100, mine: 1 } }), // own requests only (a manager's scope covers the team)
        api.get('/leave/types'),
      ]);
      setRequests((r.data.data || []).filter((x) => x.employee?.userId === user.id));
      setTypes(t.data.data || []);
    } catch { toast.error('Could not load your leave data'); }
    finally { setLoading(false); }
  }, [toast, user.id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    api.get('/leave/type-icons').then((r) => setIcons(r.data.data || {})).catch(() => {});
    api.get('/leave/holidays').then((r) => setHolidays(r.data.data || [])).catch(() => {});
  }, []);
  const loadBalances = useCallback(() => {
    api.get('/leave/balances/me', { params: { year } })
      .then((r) => { setBalances(r.data.data || []); setEmptyReason(r.data.meta?.reason || null); })
      .catch(() => { setBalances([]); setEmptyReason(null); });
  }, [year]);
  useEffect(() => { loadBalances(); }, [loadBalances]);
  useEffect(() => {
    const from = keyOf(month); const to = keyOf(new Date(month.getFullYear(), month.getMonth() + 1, 0));
    api.get('/leave/calendar', { params: { from, to } }).then((r) => setOthers(r.data.data || [])).catch(() => setOthers([]));
  }, [month]);

  const looks = useCallback((typeId) => {
    const i = Math.max(0, types.findIndex((t) => t.id === typeId));
    const t = types[i];
    return { icon: icons[typeId] || guessIcon(t?.name), color: t?.colorHex || FALLBACK_COLOURS[i % FALLBACK_COLOURS.length] };
  }, [types, icons]);

  const today = todayEat();
  const upcoming = useMemo(() => requests
    .filter((r) => !NOT_LEAVE.includes(r.status) && r.status !== 'COMPLETED' && ymd(r.endDate) >= today)
    .sort((a, b) => ymd(a.startDate).localeCompare(ymd(b.startDate))), [requests, today]);
  const mine = useMemo(() => requests.filter((r) => !NOT_LEAVE.includes(r.status)), [requests]);
  const mineIds = useMemo(() => new Set(requests.map((r) => r.id)), [requests]);
  const history = useMemo(() => requests
    .filter((r) => !typeFilter || r.leaveType?.id === typeFilter)
    .filter((r) => !statusFilter || (statusFilter === 'PENDING' ? isPending(r.status) : r.status === statusFilter))
    .sort((a, b) => String(b.createdAt || b.startDate).localeCompare(String(a.createdAt || a.startDate))), [requests, typeFilter, statusFilter]);
  useEffect(() => { setPage(0); }, [typeFilter, statusFilter]);

  const openDetail = async (id) => {
    try { setDetail((await api.get(`/leave/requests/${id}`)).data.data); }
    catch { toast.error('Could not open request'); }
  };
  const refresh = () => { load(); loadBalances(); };
  const cancel = async (id) => {
    try { await api.post(`/leave/requests/${id}/cancel`, { reason: 'Cancelled by employee' }, { _silent: true }); toast.success('Request cancelled'); setDetail(null); refresh(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not cancel'); }
  };
  const submitDraft = async (id) => {
    try { await api.post(`/leave/requests/${id}/submit`, {}, { _silent: true }); toast.success('Submitted'); setDetail(null); refresh(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not submit'); }
  };
  const openPanel = () => { setFormKey((k) => k + 1); setPanel(true); };
  const done = () => { setPanel(false); refresh(); };

  if (loading) return <Box sx={{ display: 'grid', placeItems: 'center', height: 320 }}><CircularProgress /></Box>;

  const PER = 5;
  const side = wide && panel;
  const form = <RequestForm key={formKey} onClose={() => setPanel(false)} onDone={done} types={types} looks={looks} />;

  return (
    <Box sx={{ display: 'grid', gap: 2.5, alignItems: 'start', gridTemplateColumns: side ? `minmax(0, 1fr) ${PANEL_WIDTH}px` : 'minmax(0, 1fr)' }}>
      <Box sx={{ minWidth: 0 }}>
        <Hero onRequest={side ? null : openPanel} />

        {/* Balances */}
        <Card sx={{ ...card, p: 2.5, mb: 2.5 }}>
          <SectionHead
            icon={BalanceIcon}
            title="Leave Balance"
            subtitle={`Your available leave for the current year (Jan – Dec ${year}).`}
            action={(
              <TextField
                select size="small" value={year} onChange={(e) => setYear(Number(e.target.value))} sx={{ ...field, minWidth: 160 }}
                SelectProps={{ inputProps: { 'aria-label': 'Leave year' }, renderValue: (v) => <Stack direction="row" spacing={1} alignItems="center"><EventIcon sx={{ fontSize: 18, color: 'text.secondary' }} /><span>Leave Year: <b>{v}</b></span></Stack> }}
              >
                {[thisYear - 1, thisYear, thisYear + 1].map((y) => <MenuItem key={y} value={y} sx={{ fontSize: TYPE.body }}>{y}</MenuItem>)}
              </TextField>
            )}
          />
          {balances.length ? (
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))' }}>
              {balances.map((b) => {
                const l = looks(b.leaveTypeId || b.leaveType?.id);
                const total = num(b.openingBalance) + num(b.accrued) + num(b.adjustments) + num(b.carriedForward);
                const pct = total > 0 ? (num(b.available) / total) * 100 : 0;
                return (
                  <Box key={b.id} sx={{ px: 2, py: 1.5, borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.07), background: `linear-gradient(135deg, ${alpha(l.color, 0.07)}, ${alpha(l.color, 0.01)} 75%)` }}>
                    <Stack direction="row" spacing={1.25} alignItems="center">
                      <TypeBadge icon={l.icon} color={l.color} size={38} />
                      <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }} noWrap>{b.leaveType?.name || 'Leave'}</Typography>
                        <Typography sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, lineHeight: 1.2 }} noWrap>
                          {fmtNum(b.available)}{' '}
                          <Box component="span" sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{num(b.available) === 1 ? 'day' : 'days'}</Box>
                          {total > 0 && <Box component="span" sx={{ fontSize: TYPE.small, fontWeight: 600, color: 'text.secondary' }}> of {fmtNum(total)}</Box>}
                        </Typography>
                      </Box>
                      <Ring value={pct} color={l.color} size={54} />
                    </Stack>
                    {b.rule?.perYear > 0 && (
                      <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary', mt: 1 }} noWrap>
                        {b.rule.frequency === 'MONTHLY' ? `Earns ${fmtNum(Math.round((b.rule.perYear / 12) * 100) / 100)} a month · ${fmtNum(b.rule.perYear)}/yr`
                          : `${fmtNum(b.rule.perYear)} days in full each year`}
                      </Typography>
                    )}
                  </Box>
                );
              })}
            </Box>
          ) : (
            <Typography sx={{ fontSize: TYPE.body, color: emptyReason ? 'warning.dark' : 'text.secondary' }}>{EMPTY_REASONS[emptyReason] || `No leave balances for ${year} yet. Once HR grants your entitlement, balances appear here.`}</Typography>
          )}
        </Card>

        {/* Upcoming + calendar */}
        <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', mb: 2.5 }}>
          <Card sx={{ ...card, p: 2.5 }}>
            <SectionHead icon={EventIcon} title={`Upcoming Leave (${upcoming.length})`} />
            {upcoming.length ? (
              <Stack spacing={1.25}>
                {upcoming.slice(0, 5).map((r) => {
                  const l = looks(r.leaveType?.id);
                  return (
                    <ButtonBase key={r.id} onClick={() => openDetail(r.id)} sx={{ width: '100%', textAlign: 'left', p: 1.5, borderRadius: '14px', bgcolor: alpha(l.color, 0.06), '&:hover': { bgcolor: alpha(l.color, 0.1) } }}>
                      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ width: '100%' }}>
                        <TypeBadge icon={l.icon} color={l.color} size={44} />
                        <Box sx={{ minWidth: 0, flex: 1 }}>
                          <Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }} noWrap>{r.leaveType?.name || 'Leave'}</Typography>
                          <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>{fmtDay(r.startDate)} – {fmtDay(r.endDate)} ({days(r.totalDays)})</Typography>
                        </Box>
                        <StatusPill status={r.status} />
                        <EventIcon sx={{ color: 'text.secondary', display: { xs: 'none', sm: 'block' } }} />
                      </Stack>
                    </ButtonBase>
                  );
                })}
              </Stack>
            ) : (
              <Stack alignItems="center" spacing={1} sx={{ py: 4, color: 'text.secondary' }}>
                <EventIcon sx={{ fontSize: 40, opacity: 0.5 }} />
                <Typography sx={{ fontSize: TYPE.body }}>No upcoming leave. Plan a break with “Request Leave”.</Typography>
              </Stack>
            )}
          </Card>
          <LeaveCalendar month={month} setMonth={setMonth} mine={mine} holidays={holidays} others={others.filter((r) => !mineIds.has(r.id))} />
        </Box>

        {/* History */}
        <Card sx={{ ...card, p: 2.5 }}>
          <SectionHead
            icon={HistoryIcon}
            title="Leave History"
            action={(
              <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
                <TextField select size="small" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} sx={{ ...field, minWidth: 170 }} SelectProps={{ displayEmpty: true, inputProps: { 'aria-label': 'Leave type filter' } }}>
                  <MenuItem value="" sx={{ fontSize: TYPE.body }}>All Leave Types</MenuItem>
                  {types.map((t) => <MenuItem key={t.id} value={t.id} sx={{ fontSize: TYPE.body }}>{t.name}</MenuItem>)}
                </TextField>
                <TextField select size="small" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} sx={{ ...field, minWidth: 150 }} SelectProps={{ displayEmpty: true, inputProps: { 'aria-label': 'Status filter' } }}>
                  {STATUS_FILTERS.map(([v, l]) => <MenuItem key={v} value={v} sx={{ fontSize: TYPE.body }}>{l}</MenuItem>)}
                </TextField>
              </Stack>
            )}
          />
          {history.length ? (
            <>
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small" sx={{ minWidth: 720, '& th': { fontWeight: 800, fontSize: TYPE.body, color: 'text.primary', bgcolor: (t) => alpha(t.palette.primary.main, 0.04), borderBottom: 'none' }, '& td': { py: 1.25, fontSize: TYPE.body } }}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Request No.</TableCell><TableCell>Leave Type</TableCell><TableCell>Date Range</TableCell><TableCell>Duration</TableCell>
                      <TableCell>Status</TableCell><TableCell>Requested On</TableCell><TableCell align="center">Action</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {history.slice(page * PER, page * PER + PER).map((r) => {
                      const l = looks(r.leaveType?.id);
                      return (
                        <TableRow key={r.id} hover>
                          <TableCell sx={{ fontWeight: 750 }}>{r.number}</TableCell>
                          <TableCell><Stack direction="row" spacing={1} alignItems="center"><TypeBadge icon={l.icon} color={l.color} size={28} /><span>{r.leaveType?.name}</span></Stack></TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtRange(r.startDate, r.endDate)}</TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{days(r.totalDays)}</TableCell>
                          <TableCell><StatusPill status={r.status} /></TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtShort(r.createdAt)}</TableCell>
                          <TableCell align="center">
                            <Tooltip title="View details"><IconButton size="small" aria-label={`View ${r.number}`} onClick={() => openDetail(r.id)}><EyeIcon fontSize="small" /></IconButton></Tooltip>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </Box>
              {history.length > PER && (
                <TablePagination component="div" count={history.length} page={page} onPageChange={(_e, p) => setPage(p)} rowsPerPage={PER} rowsPerPageOptions={[PER]}
                  sx={{ '& .MuiTablePagination-displayedRows': { fontSize: TYPE.small } }} />
              )}
            </>
          ) : (
            <Typography sx={{ fontSize: TYPE.body, color: 'text.secondary', py: 3, textAlign: 'center' }}>
              {requests.length ? 'No requests match these filters.' : 'No leave requests yet. Your requests will be tracked here.'}
            </Typography>
          )}
        </Card>
      </Box>

      {/* Request Leave: its own column beside the page on wide screens… */}
      {side && (
        <Card sx={{ ...card, position: 'sticky', top: 16, maxHeight: 'calc(100vh - 32px)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          {form}
        </Card>
      )}
      {/* …and a slide-in panel on smaller screens. */}
      {!wide && (
        <Drawer anchor="right" open={panel} onClose={() => setPanel(false)} PaperProps={{ sx: { width: { xs: '100%', sm: PANEL_WIDTH }, borderTopLeftRadius: { sm: 20 }, borderBottomLeftRadius: { sm: 20 } } }}>
          {form}
        </Drawer>
      )}

      {/* Detail / tracking */}
      <Dialog open={!!detail} onClose={() => setDetail(null)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
        {detail && (
          <>
            <DialogTitle sx={{ fontSize: TYPE.section, fontWeight: 900 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                <span>{detail.number} · {detail.leaveType?.name}</span>
                <StatusPill status={detail.status} />
              </Stack>
            </DialogTitle>
            <DialogContent dividers>
              <Typography sx={{ fontSize: TYPE.body, color: 'text.secondary', mb: 1 }}>{fmtDay(detail.startDate)} – {fmtDay(detail.endDate)} · {days(detail.totalDays)}</Typography>
              {detail.reason && <Typography sx={{ fontSize: TYPE.body, mb: 1 }}><strong>Reason:</strong> {detail.reason}</Typography>}
              {detail.supportingDocName && (
                <Button size="small" startIcon={<FileIcon />} sx={{ textTransform: 'none', mb: 1, fontSize: TYPE.small }} onClick={() => (detail.supportingDocKey
                  ? downloadBlob(`/leave/requests/${detail.id}/attachment`, detail.supportingDocName).catch(() => toast.error('Could not open the attachment'))
                  : detail.supportingDocUrl && window.open(detail.supportingDocUrl, '_blank', 'noopener'))}
                >{detail.supportingDocName}</Button>
              )}
              {detail.approvals?.length > 0 && (
                <>
                  <Divider sx={{ my: 1 }} />
                  <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 800, mb: 1 }}>Approval progress</Typography>
                  <Stepper activeStep={detail.approvals.findIndex((a) => a.status === 'PENDING')} alternativeLabel>
                    {detail.approvals.map((a) => (
                      <Step key={a.id} completed={a.status === 'APPROVED'}>
                        <StepLabel error={['REJECTED', 'RETURNED'].includes(a.status)}>{a.stage.replace(/_/g, ' ')}<br /><Chip size="small" label={a.status} sx={{ mt: 0.5, fontSize: TYPE.tiny }} /></StepLabel>
                      </Step>
                    ))}
                  </Stepper>
                </>
              )}
            </DialogContent>
            <DialogActions>
              {detail.status === 'APPROVED' && <Button startIcon={<DownloadIcon />} onClick={() => downloadBlob(`/leave/requests/${detail.id}/form.xlsx`, `leave-form-${detail.number}.xlsx`)}>Form</Button>}
              {['DRAFT', 'RETURNED'].includes(detail.status) && <Button variant="contained" onClick={() => submitDraft(detail.id)}>Submit</Button>}
              {!['CANCELLED', 'REJECTED', 'RECALLED', 'COMPLETED'].includes(detail.status) && <Button color="error" onClick={() => cancel(detail.id)}>Cancel request</Button>}
              <Button onClick={() => setDetail(null)}>Close</Button>
            </DialogActions>
          </>
        )}
      </Dialog>
    </Box>
  );
}
