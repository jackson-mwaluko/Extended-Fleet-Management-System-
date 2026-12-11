/*
 * Attendance dashboard: the day's present / absent / overtime / exceptions
 * cards, the status breakdown as a donut, the open exceptions, and (for HR)
 * the import and payroll-sync tools.
 */
import { useState } from 'react';
import {
  Box, Button, Card, InputAdornment, Skeleton, Stack, TextField, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip as RTooltip } from 'recharts';
import EventIcon from '@mui/icons-material/EventAvailableOutlined';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import PersonOffIcon from '@mui/icons-material/PersonOffOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import WarnIcon from '@mui/icons-material/WarningAmberRounded';
import CheckIcon from '@mui/icons-material/CheckCircleOutline';
import CancelIcon from '@mui/icons-material/CancelOutlined';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import ChartIcon from '@mui/icons-material/BarChartRounded';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import UploadIcon from '@mui/icons-material/FileUploadOutlined';
import SyncIcon from '@mui/icons-material/SyncRounded';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import ChecklistIcon from '@mui/icons-material/AssignmentTurnedInOutlined';
import { api, downloadFile } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { can } from '../../utils/attendancePermissions.js';
import { Link as RouterLink } from 'react-router-dom';
import SetupIcon from '@mui/icons-material/TuneRounded';
import { TYPE } from '../../theme/typeScale.js';

const PRESENT = ['PRESENT', 'LATE', 'EARLY_DEPARTURE'];
const BREAKDOWN = [
  ['present', 'Present', '#22c55e'],
  ['absent', 'Absent', '#f43f5e'],
  ['leave', 'On leave', '#f59e0b'],
  ['other', 'Other', '#3b82f6'],
];
const card = {
  borderRadius: '18px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.07), backgroundImage: 'none',
  boxShadow: (t) => (t.palette.mode === 'light' ? '0 1px 2px rgba(16,24,40,.04), 0 8px 24px rgba(16,24,40,.05)' : 'none'),
};
const today = () => new Date().toISOString().slice(0, 10);
const longDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });

/** Present (incl. late and early departures), absent, on leave and everything else. */
export function breakdown(byStatus = []) {
  const out = { present: 0, absent: 0, leave: 0, other: 0 };
  for (const s of byStatus) {
    if (PRESENT.includes(s.status)) out.present += s.count;
    else if (s.status === 'ABSENT') out.absent += s.count;
    else if (s.status === 'ON_LEAVE') out.leave += s.count;
    else out.other += s.count;
  }
  return { ...out, total: out.present + out.absent + out.leave + out.other };
}

/** A soft wave in the card's colour, bottom right. */
function Wave({ color }) {
  return (
    <Box component="svg" viewBox="0 0 200 80" preserveAspectRatio="none" aria-hidden sx={{ position: 'absolute', right: 0, bottom: 0, width: '65%', height: 64, pointerEvents: 'none' }}>
      <path d="M0 80 C 50 70, 70 20, 120 26 S 180 10, 200 0 L 200 80 Z" fill={alpha(color, 0.16)} />
      <path d="M40 80 C 90 74, 110 40, 150 42 S 190 30, 200 24 L 200 80 Z" fill={alpha(color, 0.12)} />
    </Box>
  );
}

function DayCard({ label, value, icon: Icon, badge: Badge, color }) {
  return (
    <Card sx={{
      ...card, position: 'relative', overflow: 'hidden', p: 2.25, minHeight: 124, boxSizing: 'border-box',
      background: (t) => `linear-gradient(135deg, ${alpha(color, t.palette.mode === 'light' ? 0.07 : 0.14)}, ${t.palette.background.paper} 70%)`,
    }}
    >
      <Wave color={color} />
      <Stack direction="row" spacing={2} alignItems="flex-start" sx={{ position: 'relative' }}>
        <Box sx={{ width: 52, height: 52, flexShrink: 0, borderRadius: '14px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.13) }}><Icon /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: TYPE.body, fontWeight: 750 }} noWrap>{label}</Typography>
          <Typography sx={{ fontSize: TYPE.figure, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.2, fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
        </Box>
        {Badge && <Box sx={{ width: 36, height: 36, flexShrink: 0, borderRadius: '50%', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.12) }}><Badge fontSize="small" /></Box>}
      </Stack>
    </Card>
  );
}

function Title({ icon: Icon, title, subtitle, action }) {
  return (
    <Stack direction="row" spacing={1.5} alignItems="flex-start" sx={{ mb: 2 }}>
      <Icon sx={{ color: 'primary.main', fontSize: 28, mt: 0.25 }} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontWeight: 850, fontSize: TYPE.section }}>{title}</Typography>
        {subtitle && <Typography variant="body2" color="text.secondary">{subtitle}</Typography>}
      </Box>
      {action}
    </Stack>
  );
}

function StatusDonut({ parts, date }) {
  const theme = useTheme();
  const slices = BREAKDOWN.map(([key, label, color]) => ({ key, label, color, value: parts[key] })).filter((s) => s.value > 0);
  const pct = (n) => (parts.total ? Math.round((n / parts.total) * 100) : 0);
  return (
    <Card sx={{ ...card, p: 2.5, height: '100%', boxSizing: 'border-box' }}>
      <Title icon={ChartIcon} title="Attendance status breakdown" subtitle={`Employee attendance for ${longDate(date)}`} />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={3} alignItems="center" sx={{ py: 1 }}>
        <Box sx={{ width: 220, height: 220, flexShrink: 0, position: 'relative' }}>
          <ResponsiveContainer>
            <PieChart>
              <Pie data={slices.length ? slices : [{ key: 'none', value: 1 }]} dataKey="value" nameKey="label" innerRadius={72} outerRadius={104} paddingAngle={slices.length > 1 ? 2 : 0} stroke="none" isAnimationActive={false}>
                {(slices.length ? slices : [{ key: 'none' }]).map((s) => <Cell key={s.key} fill={slices.length ? s.color : alpha(theme.palette.text.primary, 0.08)} />)}
              </Pie>
              {slices.length > 0 && <RTooltip />}
            </PieChart>
          </ResponsiveContainer>
          <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center', pointerEvents: 'none' }}>
            <Box>
              <Typography sx={{ fontSize: TYPE.figure, fontWeight: 900, lineHeight: 1 }}>{parts.total}</Typography>
              <Typography color="text.secondary" sx={{ fontSize: TYPE.small, fontWeight: 650 }}>Employees</Typography>
            </Box>
          </Box>
        </Box>
        <Stack sx={{ flex: 1, width: '100%', pl: { sm: 3 }, borderLeft: { sm: '1px solid' }, borderColor: { sm: 'divider' } }} divider={<Box sx={{ borderTop: '1px solid', borderColor: 'divider' }} />}>
          {BREAKDOWN.map(([key, label, color]) => (
            <Stack key={key} direction="row" alignItems="center" spacing={1.5} sx={{ py: 1.25 }}>
              <Box sx={{ width: 12, height: 12, borderRadius: '50%', bgcolor: color, flexShrink: 0 }} />
              <Typography sx={{ flex: 1, fontSize: TYPE.body, fontWeight: 650 }}>{label}</Typography>
              <Typography sx={{ fontSize: TYPE.body, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{`${parts[key]} (${pct(parts[key])}%)`}</Typography>
            </Stack>
          ))}
        </Stack>
      </Stack>
    </Card>
  );
}

function Exceptions({ rows, onExport }) {
  return (
    <Card sx={{ ...card, p: 2.5, height: '100%', boxSizing: 'border-box', display: 'flex', flexDirection: 'column' }}>
      <Title
        icon={WarnIcon}
        title="Open exceptions"
        action={<Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={onExport} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>Export</Button>}
      />
      {rows.length === 0 ? (
        <Stack alignItems="center" justifyContent="center" spacing={1.5} sx={{ flex: 1, py: 3 }}>
          <Box sx={{ position: 'relative', width: 96, height: 96, borderRadius: '24px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}>
            <ChecklistIcon sx={{ fontSize: 52 }} />
            <Box sx={{ position: 'absolute', right: -8, bottom: -8, width: 38, height: 38, borderRadius: '50%', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: 'background.paper', border: '3px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.35) }}>
              <ScheduleIcon fontSize="small" />
            </Box>
          </Box>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.body, fontWeight: 650 }}>No open exceptions.</Typography>
        </Stack>
      ) : (
        <Stack spacing={1} sx={{ overflowY: 'auto', maxHeight: 300 }}>
          {rows.slice(0, 8).map((e) => (
            <Stack key={e.id} direction="row" spacing={1.5} alignItems="flex-start" sx={{ p: 1.25, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.warning.main, 0.06) }}>
              <WarnIcon sx={{ color: 'warning.main', fontSize: 20, mt: 0.25 }} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" fontWeight={800} sx={{ textTransform: 'capitalize' }}>{String(e.type || '').replace(/_/g, ' ').toLowerCase()}</Typography>
                <Typography variant="caption" color="text.secondary" display="block">{e.message}</Typography>
              </Box>
              <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{new Date(e.workDate).toLocaleDateString()}</Typography>
            </Stack>
          ))}
          {rows.length > 8 && <Typography variant="caption" color="text.secondary">{`and ${rows.length - 8} more in the export`}</Typography>}
        </Stack>
      )}
    </Card>
  );
}

export default function AttendanceDashboard() {
  const theme = useTheme();
  const { toast } = useToast();
  const { user } = useAuth();
  const isHr = can(user, 'attendance.hr.manage');
  const [date, setDate] = useState(today());
  const [period, setPeriod] = useState(today().slice(0, 7));
  const [busy, setBusy] = useState(false);

  // Read-through cache. The date goes through `params` so every day caches
  // separately and switching back to a day already looked at is instant.
  const summaryQuery = useApiData('/attendance/reports/summary', { params: { date } });
  const exceptionsQuery = useApiData('/attendance/exceptions', { params: { resolved: false } });
  const summary = summaryQuery.data || null;
  const exceptions = exceptionsQuery.data || [];
  const loading = summaryQuery.loading || exceptionsQuery.loading;
  const load = () => { summaryQuery.refresh({ fresh: 1 }); exceptionsQuery.refresh({ fresh: 1 }); };
  const parts = breakdown(summary?.byStatus);

  const importFile = async (e) => {
    const file = e.target.files?.[0]; if (!file) return;
    const fd = new FormData(); fd.append('file', file);
    setBusy(true);
    try { const r = await api.post('/attendance/import', fd, { headers: { 'Content-Type': 'multipart/form-data' } }); toast.success(`Imported ${r.data.data.importedCount} row(s), ${r.data.data.errorCount} error(s)`); load(); }
    catch (err) { toast.error(err.response?.data?.message || 'Import failed'); } finally { setBusy(false); e.target.value = ''; }
  };
  const runSync = async () => {
    setBusy(true);
    try { const r = await api.post('/attendance/payroll-sync', { period }); toast.success(`Synced ${r.data.data.employees} employee(s) to payroll for ${period}`); }
    catch (err) { toast.error(err.response?.data?.message || 'Sync failed'); } finally { setBusy(false); }
  };
  const pill = { '& .MuiOutlinedInput-root': { borderRadius: '12px', bgcolor: 'background.paper', fontWeight: 700 } };
  const btn = { borderRadius: '12px', textTransform: 'none', fontWeight: 800, px: 2.5, height: 44, boxShadow: 'none' };

  return (
    <Box>
      <Box sx={{
        ...card, position: 'relative', overflow: 'hidden', mb: 2.5, px: { xs: 2, md: 3 }, py: { xs: 2, md: 2.5 },
        background: (t) => (t.palette.mode === 'light'
          ? `linear-gradient(100deg, ${alpha(t.palette.primary.main, 0.05)} 0%, ${alpha('#ddd6fe', 0.45)} 60%, ${alpha('#c4b5fd', 0.5)} 100%)`
          : `linear-gradient(100deg, ${alpha(t.palette.primary.main, 0.14)}, ${alpha('#4c1d95', 0.35)})`),
      }}
      >
        <Box component="svg" viewBox="0 0 600 120" preserveAspectRatio="none" aria-hidden sx={{ position: 'absolute', right: 0, bottom: 0, width: { xs: '100%', md: '60%' }, height: '100%', pointerEvents: 'none' }}>
          <path d="M0 120 C 120 110, 200 40, 330 50 S 520 20, 600 0 L 600 120 Z" fill={alpha(theme.palette.primary.main, 0.1)} />
          <path d="M120 120 C 240 112, 320 70, 430 76 S 560 60, 600 46 L 600 120 Z" fill={alpha('#a855f7', 0.12)} />
        </Box>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} sx={{ position: 'relative' }}>
          <Stack direction="row" spacing={2} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
            <Box sx={{ width: 64, height: 64, flexShrink: 0, borderRadius: '16px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.background.paper, 0.85), boxShadow: '0 4px 14px rgba(79,70,229,.15)' }}>
              <EventIcon sx={{ fontSize: 34 }} />
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.025em', lineHeight: 1.15 }}>Attendance Dashboard</Typography>
              <Typography color="text.secondary" sx={{ fontSize: TYPE.lede }}>Daily status, exceptions and payroll integration</Typography>
            </Box>
          </Stack>
          {can(user, 'attendance.shift.manage') && (
            <Button component={RouterLink} to="/attendance/config?tab=locations" variant="outlined" startIcon={<SetupIcon />} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 48, bgcolor: 'background.paper', flexShrink: 0 }}>
              Locations &amp; hours
            </Button>
          )}
          <TextField
            type="date"
            size="small"
            value={date}
            onChange={(e) => setDate(e.target.value || today())}
            inputProps={{ 'aria-label': 'Day' }}
            InputProps={{ startAdornment: <InputAdornment position="start"><CalendarIcon fontSize="small" /></InputAdornment> }}
            sx={{ ...pill, width: { xs: '100%', md: 220 }, '& .MuiInputBase-input': { fontSize: TYPE.body }, '& .MuiOutlinedInput-root': { ...pill['& .MuiOutlinedInput-root'], height: 48, boxShadow: '0 4px 14px rgba(16,24,40,.06)' } }}
          />
        </Stack>
      </Box>

      {loading ? (
        <>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'repeat(2, 1fr)', md: 'repeat(4, 1fr)' }, mb: 2.5 }}>
            {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} variant="rounded" height={124} sx={{ borderRadius: '18px' }} />)}
          </Box>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: '1.55fr 1fr' } }}>
            <Skeleton variant="rounded" height={330} sx={{ borderRadius: '18px' }} />
            <Skeleton variant="rounded" height={330} sx={{ borderRadius: '18px' }} />
          </Box>
        </>
      ) : (
        <>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', md: 'repeat(4, minmax(0, 1fr))' }, mb: 2.5 }}>
            <DayCard label="Present" value={parts.present} icon={PeopleIcon} badge={CheckIcon} color="#16a34a" />
            <DayCard label="Absent" value={parts.absent} icon={PersonOffIcon} badge={CancelIcon} color="#e11d48" />
            <DayCard label="Overtime hours" value={Number(summary?.overtimeHours || 0).toFixed(1)} icon={ScheduleIcon} badge={LayersIcon} color="#f59e0b" />
            <DayCard label="Open exceptions" value={summary?.openExceptions || 0} icon={WarnIcon} color="#3b82f6" />
          </Box>

          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: '1.55fr 1fr' }, mb: 2.5 }}>
            <StatusDonut parts={parts} date={date} />
            <Exceptions rows={exceptions} onExport={() => downloadFile(`/attendance/export?from=${period}-01`, 'attendance.xlsx')} />
          </Box>
        </>
      )}

      {isHr && (
        <Card sx={{ ...card, p: 2.5 }}>
          <Title icon={LayersIcon} title="HR tools" />
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2.5} alignItems={{ md: 'flex-end' }} sx={{ pl: { md: 5 } }}>
            <Button variant="outlined" component="label" disabled={busy} startIcon={<UploadIcon />} sx={{ ...btn, bgcolor: (t) => alpha(t.palette.primary.main, 0.05) }}>
              Import CSV / XLSX<input type="file" hidden accept=".csv,.xlsx,.xls" onChange={importFile} />
            </Button>
            <Box sx={{ display: { xs: 'none', md: 'block' }, alignSelf: 'stretch', borderLeft: '1px solid', borderColor: 'divider' }} />
            <Box>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>Period</Typography>
              <TextField
                type="month"
                size="small"
                value={period}
                onChange={(e) => setPeriod(e.target.value || today().slice(0, 7))}
                inputProps={{ 'aria-label': 'Period' }}
                InputProps={{ startAdornment: <InputAdornment position="start"><CalendarIcon fontSize="small" /></InputAdornment> }}
                sx={{ ...pill, width: 210, '& .MuiInputBase-input': { fontSize: TYPE.body }, '& .MuiOutlinedInput-root': { ...pill['& .MuiOutlinedInput-root'], height: 44 } }}
              />
            </Box>
            <Button variant="contained" disabled={busy || !/^\d{4}-\d{2}$/.test(period)} onClick={runSync} startIcon={<SyncIcon />} sx={btn}>Sync to payroll</Button>
          </Stack>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 2, px: 1.5, py: 1, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.primary.main, 0.04) }}>
            <InfoIcon sx={{ fontSize: 18, color: 'primary.main' }} />
            <Typography variant="caption" color="text.secondary">
              Import expects columns: employeeNo, workDate, clockIn, clockOut. Payroll sync aggregates worked and absent days into the payroll attendance input for the period.
            </Typography>
          </Stack>
        </Card>
      )}
    </Box>
  );
}
