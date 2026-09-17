import { useState } from 'react';
import {
  Box, Card, CardContent, Grid, Typography, Skeleton, Button, Stack, TextField, Table, TableHead, TableRow, TableCell, TableBody,
} from '@mui/material';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import CancelIcon from '@mui/icons-material/CancelOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import ReportProblemIcon from '@mui/icons-material/ReportProblemOutlined';
import { BarChart, Bar, XAxis, YAxis, Tooltip as RTooltip, ResponsiveContainer, CartesianGrid, Cell } from 'recharts';
import { api, downloadFile } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { PageHeader, StatCard, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { can } from '../../utils/attendancePermissions.js';

const COLORS = { PRESENT: '#16a34a', LATE: '#f59e0b', ABSENT: '#dc2626', ON_LEAVE: '#2563eb', HOLIDAY: '#7c3aed', WEEKEND: '#64748b', HALF_DAY: '#0891b2', EARLY_DEPARTURE: '#ea580c' };

export default function AttendanceDashboard() {
  const { toast } = useToast();
  const { user } = useAuth();
  const isHr = can(user, 'attendance.hr.manage');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [busy, setBusy] = useState(false);

  // Read-through cache. The date goes through `params` so every day caches
  // separately and switching back to a day already looked at is instant.
  const summaryQuery = useApiData('/attendance/reports/summary', { params: { date } });
  const exceptionsQuery = useApiData('/attendance/exceptions', { params: { resolved: false } });
  const summary = summaryQuery.data || null;
  const exceptions = exceptionsQuery.data || [];
  const loading = summaryQuery.loading || exceptionsQuery.loading;
  const load = () => { summaryQuery.refresh({ fresh: 1 }); exceptionsQuery.refresh({ fresh: 1 }); };

  const byStatusMap = Object.fromEntries((summary?.byStatus || []).map((s) => [s.status, s.count]));
  const chart = (summary?.byStatus || []).map((s) => ({ name: s.status.replace(/_/g, ' '), value: s.count, key: s.status })).sort((a, b) => b.value - a.value);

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

  if (loading) return <Box>
    <Skeleton variant="text" width={240} height={38} />
    <Skeleton variant="text" width={340} height={22} sx={{ mb: 2 }} />
    <Grid container spacing={2} sx={{ mb: 1 }}>
      {Array.from({ length: 4 }).map((_, i) => <Grid item xs={6} md={3} key={i}><Skeleton variant="rounded" height={100} /></Grid>)}
    </Grid>
    <Grid container spacing={2}>
      <Grid item xs={12} md={7}><Skeleton variant="rounded" height={330} /></Grid>
      <Grid item xs={12} md={5}><Skeleton variant="rounded" height={330} /></Grid>
    </Grid>
  </Box>;

  return (
    <Box>
      <PageHeader title="Attendance Dashboard" subtitle="Daily status, exceptions and payroll integration"
        action={<TextField type="date" size="small" value={date} onChange={(e) => setDate(e.target.value)} InputLabelProps={{ shrink: true }} />} />

      <Grid container spacing={2} sx={{ mb: 1 }}>
        <Grid item xs={6} md={3}><StatCard label="Present" value={(byStatusMap.PRESENT || 0) + (byStatusMap.LATE || 0) + (byStatusMap.EARLY_DEPARTURE || 0)} icon={CheckCircleIcon} color="success" /></Grid>
        <Grid item xs={6} md={3}><StatCard label="Absent" value={byStatusMap.ABSENT || 0} icon={CancelIcon} color="error" /></Grid>
        <Grid item xs={6} md={3}><StatCard label="Overtime hours" value={Number(summary?.overtimeHours || 0).toFixed(1)} icon={ScheduleIcon} color="warning" /></Grid>
        <Grid item xs={6} md={3}><StatCard label="Open exceptions" value={summary?.openExceptions || 0} icon={ReportProblemIcon} color="info" /></Grid>
      </Grid>

      <Grid container spacing={2}>
        <Grid item xs={12} md={7}>
          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle1" fontWeight={700} gutterBottom>Status breakdown · {date}</Typography>
            {chart.length === 0 ? <EmptyState title="No attendance for this day" /> : (
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={chart}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0} angle={-20} textAnchor="end" height={70} /><YAxis allowDecimals={false} /><RTooltip /><Bar dataKey="value" radius={[4, 4, 0, 0]}>{chart.map((c) => <Cell key={c.key} fill={COLORS[c.key] || '#4F46E5'} />)}</Bar></BarChart>
              </ResponsiveContainer>
            )}
          </CardContent></Card>
        </Grid>
        <Grid item xs={12} md={5}>
          <Card variant="outlined"><CardContent>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
              <Typography variant="subtitle1" fontWeight={700}>Open exceptions</Typography>
              <Button size="small" onClick={() => downloadFile(`/attendance/export?from=${period}-01`, 'attendance.xlsx')}>Export</Button>
            </Stack>
            {exceptions.length === 0 ? <Typography color="text.secondary">No open exceptions.</Typography> : (
              <Table size="small"><TableBody>
                {exceptions.slice(0, 8).map((e) => (
                  <TableRow key={e.id}><TableCell>{e.type.replace(/_/g, ' ')}</TableCell><TableCell>{new Date(e.workDate).toLocaleDateString()}</TableCell><TableCell>{e.message}</TableCell></TableRow>
                ))}
              </TableBody></Table>
            )}
          </CardContent></Card>
        </Grid>

        {isHr && (
          <Grid item xs={12}>
            <Card variant="outlined"><CardContent>
              <Typography variant="subtitle1" fontWeight={700} gutterBottom>HR tools</Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
                <Button variant="outlined" component="label" disabled={busy}>Import CSV / XLSX<input type="file" hidden accept=".csv,.xlsx,.xls" onChange={importFile} /></Button>
                <Stack direction="row" spacing={1} alignItems="center">
                  <TextField label="Period" size="small" value={period} onChange={(e) => setPeriod(e.target.value)} placeholder="YYYY-MM" sx={{ width: 140 }} />
                  <Button variant="contained" disabled={busy} onClick={runSync}>Sync to payroll</Button>
                </Stack>
              </Stack>
              <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
                Import expects columns: employeeNo, workDate, clockIn, clockOut. Payroll sync aggregates worked/absent days into the payroll attendance input for the period.
              </Typography>
            </CardContent></Card>
          </Grid>
        )}
      </Grid>
    </Box>
  );
}
