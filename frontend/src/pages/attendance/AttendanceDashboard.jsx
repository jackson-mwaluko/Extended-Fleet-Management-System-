/*
 * Attendance dashboard: the day's present / absent / overtime / exceptions
 * cards, the status breakdown as a donut, the open exceptions, and (for HR)
 * the import and payroll-sync tools.
 */
import { useState } from 'react';
import {
  Box, Button, InputAdornment, Skeleton, Stack, TextField, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip as RTooltip } from 'recharts';
import EventIcon from '@mui/icons-material/EventAvailableOutlined';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import PersonOffIcon from '@mui/icons-material/PersonOffOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import WarnIcon from '@mui/icons-material/WarningAmberRounded';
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
import {
  Dot, FIGURE, Foot, HR, HrPageHeader, HrPanel, Kpi, Pill, Ring, fit, hrButtonSx, hrFieldSx,
} from '../../components/hr/hrUi.jsx';

const PRESENT = ['PRESENT', 'LATE', 'EARLY_DEPARTURE'];
const BREAKDOWN = [
  ['present', 'Present', '#22c55e'],
  ['absent', 'Absent', '#f43f5e'],
  ['leave', 'On leave', '#f59e0b'],
  ['other', 'Other', '#3b82f6'],
];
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

function StatusDonut({ parts, date }) {
  const theme = useTheme();
  const slices = BREAKDOWN.map(([key, label, color]) => ({ key, label, color, value: parts[key] })).filter((s) => s.value > 0);
  const pct = (n) => (parts.total ? Math.round((n / parts.total) * 100) : 0);
  return (
    <HrPanel icon={ChartIcon} title="Attendance status breakdown" subtitle={`Employee attendance for ${longDate(date)}`}>
      <Stack direction="row" spacing={3} alignItems="center" useFlexGap flexWrap="wrap" sx={{ py: 1, rowGap: 2 }}>
        <Box sx={{ width: 200, height: 200, flexShrink: 0, position: 'relative', mx: 'auto' }}>
          <ResponsiveContainer>
            <PieChart>
              <Pie data={slices.length ? slices : [{ key: 'none', value: 1 }]} dataKey="value" nameKey="label" innerRadius={68} outerRadius={96} paddingAngle={slices.length > 1 ? 2 : 0} stroke="none" isAnimationActive={false}>
                {(slices.length ? slices : [{ key: 'none' }]).map((s) => <Cell key={s.key} fill={slices.length ? s.color : alpha(theme.palette.text.primary, 0.08)} />)}
              </Pie>
              {slices.length > 0 && <RTooltip />}
            </PieChart>
          </ResponsiveContainer>
          <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center', pointerEvents: 'none' }}>
            <Box>
              <Typography sx={{ fontSize: FIGURE + 2, fontWeight: 900, lineHeight: 1.1 }}>{parts.total}</Typography>
              <Typography color="text.secondary" sx={{ fontSize: TYPE.small, fontWeight: 650 }}>Employees</Typography>
            </Box>
          </Box>
        </Box>
        <Stack spacing={0.75} sx={{ flex: 1, minWidth: 220 }}>
          {BREAKDOWN.map(([key, label, color]) => (
            <Stack key={key} direction="row" alignItems="center" spacing={1.25} sx={{ px: 1.25, py: 1, borderRadius: '10px', bgcolor: (t) => alpha(t.palette.text.primary, 0.025) }}>
              <Dot color={color} />
              <Typography sx={{ flex: 1, fontSize: TYPE.body, fontWeight: 650 }}>{label}</Typography>
              <Typography sx={{ fontSize: TYPE.body, fontWeight: 850, fontVariantNumeric: 'tabular-nums' }}>{`${parts[key]} (${pct(parts[key])}%)`}</Typography>
            </Stack>
          ))}
        </Stack>
      </Stack>
    </HrPanel>
  );
}

function Exceptions({ rows, onExport }) {
  return (
    <HrPanel
      icon={WarnIcon}
      title="Open exceptions"
      subtitle={rows.length ? `${rows.length} to look at` : 'Missing punches and other problems'}
      action={<Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={onExport} sx={{ ...hrButtonSx, height: 34 }}>Export</Button>}
      sx={{ display: 'flex', flexDirection: 'column' }}
    >
      {rows.length === 0 ? (
        <Stack alignItems="center" justifyContent="center" spacing={1.5} sx={{ flex: 1, py: 3 }}>
          <Box sx={{ position: 'relative', width: 84, height: 84, borderRadius: '22px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}>
            <ChecklistIcon sx={{ fontSize: 44 }} />
            <Box sx={{ position: 'absolute', right: -8, bottom: -8, width: 34, height: 34, borderRadius: '50%', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: 'background.paper', border: '3px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.35) }}>
              <ScheduleIcon sx={{ fontSize: 18 }} />
            </Box>
          </Box>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.body, fontWeight: 650 }}>No open exceptions.</Typography>
        </Stack>
      ) : (
        <Stack spacing={1} sx={{ overflowY: 'auto', maxHeight: 320 }}>
          {rows.slice(0, 8).map((e) => (
            <Stack key={e.id} direction="row" spacing={1.25} alignItems="flex-start" sx={{ p: 1.25, borderRadius: '12px', border: '1px solid', borderColor: (t) => alpha(t.palette.warning.main, 0.25), bgcolor: (t) => alpha(t.palette.warning.main, 0.06) }}>
              <WarnIcon sx={{ color: 'warning.main', fontSize: 20, mt: 0.25 }} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontSize: TYPE.body, fontWeight: 800, textTransform: 'capitalize' }}>{String(e.type || '').replace(/_/g, ' ').toLowerCase()}</Typography>
                <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{e.message}</Typography>
              </Box>
              <Pill tone="warning">{new Date(e.workDate).toLocaleDateString()}</Pill>
            </Stack>
          ))}
          {rows.length > 8 && <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{`and ${rows.length - 8} more in the export`}</Typography>}
        </Stack>
      )}
    </HrPanel>
  );
}

export default function AttendanceDashboard() {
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
    try { const r = await api.post('/attendance/payroll-sync', { period, approve: true }); toast.success(`Approved and synced attendance for ${r.data.data.employees} employee(s) for ${period}`); }
    catch (err) { toast.error(err.response?.data?.message || 'Sync failed'); } finally { setBusy(false); }
  };
  const field = { ...hrFieldSx, '& .MuiOutlinedInput-root': { ...hrFieldSx['& .MuiOutlinedInput-root'], fontWeight: 700, height: 40 } };
  const pct = (n) => (parts.total ? (n / parts.total) * 100 : 0);

  return (
    <Box>
      <HrPageHeader
        icon={EventIcon}
        title="Attendance Dashboard"
        subtitle="Daily status, exceptions and payroll integration"
        actions={(
          <>
            {can(user, 'attendance.shift.manage') && (
              <Button component={RouterLink} to="/attendance/config?tab=locations" variant="outlined" startIcon={<SetupIcon />} sx={{ ...hrButtonSx, bgcolor: 'background.paper' }}>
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
              sx={{ ...field, width: 200 }}
            />
          </>
        )}
      />

      {loading ? (
        <>
          <Box sx={fit(220)}>
            {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} variant="rounded" height={104} sx={{ borderRadius: '16px' }} />)}
          </Box>
          <Box sx={fit(380)}>
            <Skeleton variant="rounded" height={320} sx={{ borderRadius: '16px' }} />
            <Skeleton variant="rounded" height={320} sx={{ borderRadius: '16px' }} />
          </Box>
        </>
      ) : (
        <>
          <Box sx={fit(220)}>
            <Kpi icon={PeopleIcon} color={HR.green} label="Present" value={parts.present} ring={<Ring value={pct(parts.present)} color={HR.green} />}>
              <Foot>Incl. late and early departures</Foot>
            </Kpi>
            <Kpi icon={PersonOffIcon} color={HR.red} label="Absent" value={parts.absent} ring={<Ring value={pct(parts.absent)} color={HR.red} />}>
              <Foot>{`${parts.leave} more on leave`}</Foot>
            </Kpi>
            <Kpi icon={ScheduleIcon} color={HR.orange} label="Overtime hours" value={Number(summary?.overtimeHours || 0).toFixed(1)}>
              <Foot>Worked on this day</Foot>
            </Kpi>
            <Kpi icon={WarnIcon} color={HR.blue} label="Open exceptions" value={summary?.openExceptions || 0}>
              <Foot>{summary?.openExceptions ? 'Waiting to be resolved' : 'All clear'}</Foot>
            </Kpi>
          </Box>

          <Box sx={{ display: 'grid', gap: 2, mb: 2, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1.4fr) minmax(0, 1fr)' } }}>
            <StatusDonut parts={parts} date={date} />
            <Exceptions rows={exceptions} onExport={() => downloadFile(`/attendance/export?from=${period}-01`, 'attendance.xlsx')} />
          </Box>
        </>
      )}

      {isHr && (
        <HrPanel icon={LayersIcon} title="HR tools" subtitle="Bring in punches from a file and send the month's attendance to payroll." sx={{ height: 'auto' }}>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))' }}>
            <Box sx={{ p: 2, borderRadius: '12px', border: '1px solid', borderColor: 'divider' }}>
              <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 800, mb: 0.5 }}>Import attendance</Typography>
              <Typography color="text.secondary" sx={{ fontSize: TYPE.small, mb: 1.5 }}>A CSV or Excel file from a clock or spreadsheet.</Typography>
              <Button variant="outlined" component="label" disabled={busy} startIcon={<UploadIcon />} sx={{ ...hrButtonSx, bgcolor: (t) => alpha(t.palette.primary.main, 0.05) }}>
                Import CSV / XLSX<input type="file" hidden accept=".csv,.xlsx,.xls" onChange={importFile} />
              </Button>
            </Box>
            <Box sx={{ p: 2, borderRadius: '12px', border: '1px solid', borderColor: 'divider' }}>
              <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 800, mb: 0.5 }}>Payroll sync</Typography>
              <Typography color="text.secondary" sx={{ fontSize: TYPE.small, mb: 1.5 }}>Review the month’s attendance before approving it for payroll.</Typography>
              <Stack direction="row" spacing={1.25} alignItems="flex-end" useFlexGap flexWrap="wrap">
                <Box>
                  <Typography color="text.secondary" sx={{ fontSize: TYPE.small, fontWeight: 700, mb: 0.5 }}>Period</Typography>
                  <TextField
                    type="month"
                    size="small"
                    value={period}
                    onChange={(e) => setPeriod(e.target.value || today().slice(0, 7))}
                    inputProps={{ 'aria-label': 'Period' }}
                    InputProps={{ startAdornment: <InputAdornment position="start"><CalendarIcon fontSize="small" /></InputAdornment> }}
                    sx={{ ...field, width: 200 }}
                  />
                </Box>
                <Button variant="contained" disabled={busy || !/^\d{4}-\d{2}$/.test(period)} onClick={runSync} startIcon={<SyncIcon />} sx={hrButtonSx}>Approve and sync</Button>
              </Stack>
            </Box>
          </Box>
          <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mt: 2, px: 1.5, py: 1, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.primary.main, 0.05) }}>
            <InfoIcon sx={{ fontSize: 18, color: 'primary.main', mt: 0.1 }} />
            <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>
              Import expects columns: employeeNo, workDate, clockIn, clockOut. Payroll sync aggregates worked and absent days into the payroll attendance input for the period.
            </Typography>
          </Stack>
        </HrPanel>
      )}
    </Box>
  );
}
