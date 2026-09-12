import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, CardContent, Grid, Typography, Button, Table, TableHead, TableRow, TableCell, TableBody,
  Stack, Chip, Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem, Tabs, Tab,
} from '@mui/material';
import LoginIcon from '@mui/icons-material/LoginOutlined';
import LogoutIcon from '@mui/icons-material/LogoutOutlined';
import FreeBreakfastIcon from '@mui/icons-material/FreeBreakfastOutlined';
import { api } from '../../api/client.js';
import { PageHeader, StatCard, EmptyState, StatusChip } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';

const hrs = (n) => Number(n || 0).toFixed(2);
const tm = (t) => (t ? new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—');
const day = (d) => new Date(d).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

export default function MyAttendance() {
  const { toast } = useToast();
  const [tab, setTab] = useState(0);
  const [rows, setRows] = useState([]);
  const [today, setToday] = useState(null);
  const [ot, setOt] = useState([]);
  const [loading, setLoading] = useState(true);
  const [otDlg, setOtDlg] = useState(null);

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      api.get('/attendance/mine').then((r) => r.data?.data || []).catch(() => []),
      api.get('/attendance/overtime/mine').then((r) => r.data?.data || []).catch(() => []),
    ]).then(([recs, otReqs]) => {
      setRows(recs); setOt(otReqs);
      const t = new Date().toISOString().slice(0, 10);
      setToday(recs.find((x) => new Date(x.workDate).toISOString().slice(0, 10) === t) || null);
    }).finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  const punch = async (type) => {
    let gps = {};
    if (navigator.geolocation) {
      gps = await new Promise((res) => navigator.geolocation.getCurrentPosition(
        (p) => res({ gpsLat: p.coords.latitude, gpsLng: p.coords.longitude }),
        () => res({}), { timeout: 4000 },
      )).catch(() => ({}));
    }
    try { await api.post('/attendance/punch', { type, source: 'WEB', ...gps }); toast.success(`${type.replace('_', ' ').toLowerCase()} recorded`); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not record punch'); }
  };

  const applyOvertime = async () => {
    try {
      await api.post('/attendance/overtime', { workDate: otDlg.workDate, type: otDlg.type, hours: Number(otDlg.hours), reason: otDlg.reason, mode: 'POST_WORK', submit: true });
      toast.success('Overtime submitted for approval'); setOtDlg(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not submit overtime'); }
  };

  const monthOt = rows.reduce((a, r) => a + Number(r.overtimeHours || 0) + Number(r.weekendOvertimeHours || 0) + Number(r.holidayOvertimeHours || 0), 0);
  const present = rows.filter((r) => ['PRESENT', 'LATE', 'EARLY_DEPARTURE'].includes(r.status)).length;

  return (
    <Box>
      <PageHeader title="My Attendance" subtitle="Clock in and out, review your days and request overtime" />

      <Card variant="outlined" sx={{ mb: 2 }}>
        <CardContent>
          <Grid container spacing={2} alignItems="center">
            <Grid item xs={12} md={5}>
              <Typography variant="subtitle2" color="text.secondary">Today · {day(new Date())}</Typography>
              <Typography variant="h6">{today ? <StatusChip value={today.status} /> : 'Not clocked in'}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                In {tm(today?.clockIn)} · Out {tm(today?.clockOut)} · Worked {hrs(today?.workedHours)}h
              </Typography>
            </Grid>
            <Grid item xs={12} md={7}>
              <Stack direction="row" spacing={1} justifyContent={{ md: 'flex-end' }} flexWrap="wrap" useFlexGap>
                <Button variant="contained" startIcon={<LoginIcon />} onClick={() => punch('CLOCK_IN')} disabled={!!today?.clockIn}>Clock in</Button>
                <Button variant="outlined" startIcon={<FreeBreakfastIcon />} onClick={() => punch('BREAK_START')}>Break</Button>
                <Button variant="outlined" startIcon={<FreeBreakfastIcon />} onClick={() => punch('BREAK_END')}>Resume</Button>
                <Button variant="contained" color="secondary" startIcon={<LogoutIcon />} onClick={() => punch('CLOCK_OUT')} disabled={!today?.clockIn}>Clock out</Button>
              </Stack>
            </Grid>
          </Grid>
        </CardContent>
      </Card>

      <Grid container spacing={2} sx={{ mb: 1 }}>
        <Grid item xs={6} md={3}><StatCard label="Days present (recent)" value={present} color="success" /></Grid>
        <Grid item xs={6} md={3}><StatCard label="Overtime hours (recent)" value={hrs(monthOt)} color="warning" /></Grid>
        <Grid item xs={6} md={3}><StatCard label="Open overtime requests" value={ot.filter((o) => !['APPROVED', 'REJECTED', 'CANCELLED'].includes(o.status)).length} color="info" /></Grid>
        <Grid item xs={6} md={3}><StatCard label="Records" value={rows.length} color="primary" /></Grid>
      </Grid>

      <Card variant="outlined">
        <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ borderBottom: 1, borderColor: 'divider' }}>
          <Tab label="Attendance" /><Tab label="Overtime" />
        </Tabs>
        <CardContent>
          {tab === 0 && (loading ? <Typography color="text.secondary">Loading…</Typography>
            : rows.length === 0 ? <EmptyState title="No attendance yet" subtitle="Clock in to record your first day." />
              : (
                <Table size="small">
                  <TableHead><TableRow>
                    <TableCell>Date</TableCell><TableCell>Status</TableCell><TableCell>In</TableCell><TableCell>Out</TableCell>
                    <TableCell align="right">Worked</TableCell><TableCell align="right">Late</TableCell><TableCell align="right">OT</TableCell><TableCell align="right">Night</TableCell>
                  </TableRow></TableHead>
                  <TableBody>
                    {rows.map((r) => (
                      <TableRow key={r.id} hover>
                        <TableCell>{day(r.workDate)}</TableCell>
                        <TableCell><StatusChip value={r.status} /></TableCell>
                        <TableCell>{tm(r.clockIn)}</TableCell><TableCell>{tm(r.clockOut)}</TableCell>
                        <TableCell align="right">{hrs(r.workedHours)}</TableCell>
                        <TableCell align="right">{r.lateMinutes || 0}m</TableCell>
                        <TableCell align="right">{hrs(Number(r.overtimeHours) + Number(r.weekendOvertimeHours) + Number(r.holidayOvertimeHours))}</TableCell>
                        <TableCell align="right">{hrs(r.nightHours)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ))}
          {tab === 1 && (
            <>
              <Button variant="contained" size="small" sx={{ mb: 2 }} onClick={() => setOtDlg({ workDate: new Date().toISOString().slice(0, 10), type: 'NORMAL', hours: '', reason: '' })}>Request overtime</Button>
              {ot.length === 0 ? <EmptyState title="No overtime requests" subtitle="Request overtime for extra hours worked." /> : (
                <Table size="small">
                  <TableHead><TableRow><TableCell>Reference</TableCell><TableCell>Date</TableCell><TableCell>Type</TableCell><TableCell align="right">Hours</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                  <TableBody>{ot.map((o) => (
                    <TableRow key={o.id} hover><TableCell>{o.reference}</TableCell><TableCell>{day(o.workDate)}</TableCell><TableCell><Chip size="small" label={o.type.replace(/_/g, ' ')} /></TableCell><TableCell align="right">{hrs(o.hours)}</TableCell><TableCell><StatusChip value={o.status} /></TableCell></TableRow>
                  ))}</TableBody>
                </Table>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!otDlg} onClose={() => setOtDlg(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Request overtime</DialogTitle>
        <DialogContent>
          {otDlg && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField label="Work date" type="date" size="small" value={otDlg.workDate} onChange={(e) => setOtDlg({ ...otDlg, workDate: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth />
              <TextField label="Type" select size="small" value={otDlg.type} onChange={(e) => setOtDlg({ ...otDlg, type: e.target.value })} fullWidth>
                <MenuItem value="NORMAL">Normal</MenuItem><MenuItem value="WEEKEND">Weekend</MenuItem><MenuItem value="PUBLIC_HOLIDAY">Public holiday</MenuItem><MenuItem value="NIGHT">Night</MenuItem>
              </TextField>
              <TextField label="Hours" type="number" size="small" value={otDlg.hours} onChange={(e) => setOtDlg({ ...otDlg, hours: e.target.value })} fullWidth />
              <TextField label="Reason" size="small" value={otDlg.reason} onChange={(e) => setOtDlg({ ...otDlg, reason: e.target.value })} fullWidth multiline minRows={2} />
            </Stack>
          )}
        </DialogContent>
        <DialogActions><Button onClick={() => setOtDlg(null)}>Cancel</Button><Button variant="contained" disabled={!otDlg?.hours} onClick={applyOvertime}>Submit</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
