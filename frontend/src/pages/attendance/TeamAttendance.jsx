import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, CardContent, Tabs, Tab, Table, TableHead, TableRow, TableCell, TableBody, Button, Stack,
  TextField, Dialog, DialogTitle, DialogContent, DialogActions, Typography, MenuItem, Chip,
} from '@mui/material';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState, StatusChip } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { Link as RouterLink } from 'react-router-dom';
import { can, canApproveOvertime } from '../../utils/attendancePermissions.js';
import PunchProofDialog from '../../components/attendance/PunchProofDialog.jsx';

const hrs = (n) => Number(n || 0).toFixed(2);
const tm = (t) => (t ? new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—');

export default function TeamAttendance() {
  const { toast } = useToast();
  const { user } = useAuth();
  const canManage = can(user, 'attendance.team.manage') || can(user, 'attendance.hr.manage');
  const canOt = canApproveOvertime(user);
  const tabs = ['Day board', ...(canManage ? ['Corrections'] : []), ...(canOt ? ['Overtime'] : [])];
  const [tab, setTab] = useState(0);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [rows, setRows] = useState([]);
  const [corrections, setCorrections] = useState([]);
  const [overtime, setOvertime] = useState([]);
  const [loading, setLoading] = useState(true);
  const [entry, setEntry] = useState(null);
  const [review, setReview] = useState(null); // { kind:'correction'|'overtime', item }
  const [proof, setProof] = useState(null); // the record whose selfies are open

  const label = tabs[tab];

  const load = useCallback(() => {
    setLoading(true);
    if (label === 'Day board') api.get(`/attendance/day?date=${date}`).then((r) => setRows(r.data?.data || [])).catch(() => setRows([])).finally(() => setLoading(false));
    else if (label === 'Corrections') api.get('/attendance/corrections/queue?stage=SUPERVISOR').then((r) => setCorrections(r.data?.data || [])).catch(() => setCorrections([])).finally(() => setLoading(false));
    else if (label === 'Overtime') api.get('/attendance/overtime/queue?stage=MANAGER').then((r) => setOvertime(r.data?.data || [])).catch(() => setOvertime([])).finally(() => setLoading(false));
    else setLoading(false);
  }, [label, date]);
  useEffect(load, [load]);

  const saveEntry = async () => {
    try {
      await api.post('/attendance/entry', {
        employeeId: entry.employeeId, workDate: date, clockIn: entry.clockIn ? `${date}T${entry.clockIn}` : null,
        clockOut: entry.clockOut ? `${date}T${entry.clockOut}` : null, status: entry.status, remarks: entry.remarks,
      });
      toast.success('Attendance recorded'); setEntry(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save'); }
  };

  const decideCorrection = async (id, decision) => {
    try { await api.post(`/attendance/corrections/${id}/decide`, { stage: 'SUPERVISOR', decision }); toast.success(`Correction ${decision.toLowerCase()}`); setReview(null); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Action failed'); }
  };
  const decideOvertime = async (id, decision) => {
    try { await api.post(`/attendance/overtime/${id}/decide`, { stage: 'MANAGER', decision }); toast.success(`Overtime ${decision.toLowerCase()}`); setReview(null); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Action failed'); }
  };

  return (
    <Box>
      <PageHeader title="Team Attendance" subtitle="Daily board, supervisor entry, corrections and overtime approvals" action={can(user, 'attendance.shift.manage') ? <Button component={RouterLink} to="/attendance/config?tab=locations" variant="outlined" sx={{ textTransform: 'none', fontWeight: 800 }}>Locations &amp; hours</Button> : null} />
      <Card variant="outlined">
        <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ borderBottom: 1, borderColor: 'divider' }}>{tabs.map((t) => <Tab key={t} label={t} />)}</Tabs>
        <CardContent>
          {label === 'Day board' && (
            <>
              <Stack direction="row" spacing={1} sx={{ mb: 2 }} alignItems="center">
                <TextField type="date" size="small" value={date} onChange={(e) => setDate(e.target.value)} InputLabelProps={{ shrink: true }} />
                {canManage && <Button variant="contained" size="small" onClick={() => setEntry({ employeeId: '', status: 'PRESENT', clockIn: '', clockOut: '', remarks: '' })}>Manual entry</Button>}
              </Stack>
              {loading ? <Typography color="text.secondary">Loading…</Typography>
                : rows.length === 0 ? <EmptyState title="No records for this day" subtitle="Use manual entry or wait for punches to sync." />
                  : (
                    <Table size="small">
                      <TableHead><TableRow><TableCell>Employee</TableCell><TableCell>Status</TableCell><TableCell>In</TableCell><TableCell>Out</TableCell><TableCell align="right">Worked</TableCell><TableCell align="right">Late</TableCell><TableCell align="right">OT</TableCell><TableCell align="right">Proof</TableCell></TableRow></TableHead>
                      <TableBody>
                        {rows.map((r) => (
                          <TableRow key={r.id} hover>
                            <TableCell>{r.employee?.firstName} {r.employee?.lastName}</TableCell>
                            <TableCell><StatusChip value={r.status} /></TableCell>
                            <TableCell>{tm(r.clockIn)}</TableCell><TableCell>{tm(r.clockOut)}</TableCell>
                            <TableCell align="right">{hrs(r.workedHours)}</TableCell><TableCell align="right">{r.lateMinutes || 0}m</TableCell>
                            <TableCell align="right">{hrs(Number(r.overtimeHours) + Number(r.weekendOvertimeHours) + Number(r.holidayOvertimeHours))}</TableCell>
                            <TableCell align="right"><Button size="small" onClick={() => setProof(r)}>Selfies</Button></TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
            </>
          )}

          {label === 'Corrections' && (loading ? <Typography color="text.secondary">Loading…</Typography>
            : corrections.length === 0 ? <EmptyState title="No pending corrections" />
              : (
                <Table size="small">
                  <TableHead><TableRow><TableCell>Employee</TableCell><TableCell>Reason</TableCell><TableCell>Requested</TableCell><TableCell align="right">Action</TableCell></TableRow></TableHead>
                  <TableBody>{corrections.map((c) => (
                    <TableRow key={c.id} hover>
                      <TableCell>{c.employee?.firstName} {c.employee?.lastName}</TableCell>
                      <TableCell>{c.reason}</TableCell>
                      <TableCell>{c.requestedClockIn ? tm(c.requestedClockIn) : '—'} → {c.requestedClockOut ? tm(c.requestedClockOut) : '—'}</TableCell>
                      <TableCell align="right"><Stack direction="row" spacing={0.5} justifyContent="flex-end"><Button size="small" color="error" onClick={() => decideCorrection(c.id, 'REJECTED')}>Reject</Button><Button size="small" variant="contained" onClick={() => decideCorrection(c.id, 'APPROVED')}>Approve</Button></Stack></TableCell>
                    </TableRow>
                  ))}</TableBody>
                </Table>
              ))}

          {label === 'Overtime' && (loading ? <Typography color="text.secondary">Loading…</Typography>
            : overtime.length === 0 ? <EmptyState title="No pending overtime" />
              : (
                <Table size="small">
                  <TableHead><TableRow><TableCell>Reference</TableCell><TableCell>Employee</TableCell><TableCell>Type</TableCell><TableCell align="right">Hours</TableCell><TableCell align="right">Action</TableCell></TableRow></TableHead>
                  <TableBody>{overtime.map((o) => (
                    <TableRow key={o.id} hover>
                      <TableCell>{o.reference}</TableCell>
                      <TableCell>{o.employee?.firstName} {o.employee?.lastName}</TableCell>
                      <TableCell><Chip size="small" label={o.type.replace(/_/g, ' ')} /></TableCell>
                      <TableCell align="right">{hrs(o.hours)}</TableCell>
                      <TableCell align="right"><Stack direction="row" spacing={0.5} justifyContent="flex-end"><Button size="small" color="error" onClick={() => decideOvertime(o.id, 'REJECTED')}>Reject</Button><Button size="small" variant="contained" onClick={() => decideOvertime(o.id, 'APPROVED')}>Approve</Button></Stack></TableCell>
                    </TableRow>
                  ))}</TableBody>
                </Table>
              ))}
        </CardContent>
      </Card>

      <Dialog open={!!entry} onClose={() => setEntry(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Manual attendance entry · {date}</DialogTitle>
        <DialogContent>
          {entry && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField label="Employee ID" size="small" value={entry.employeeId} onChange={(e) => setEntry({ ...entry, employeeId: e.target.value })} helperText="Employee record ID" fullWidth />
              <TextField label="Status" select size="small" value={entry.status} onChange={(e) => setEntry({ ...entry, status: e.target.value })} fullWidth>
                {['PRESENT', 'ABSENT', 'FIELD_WORK', 'BUSINESS_TRIP', 'SICK', 'HOLIDAY', 'OFF_DAY'].map((s) => <MenuItem key={s} value={s}>{s.replace(/_/g, ' ')}</MenuItem>)}
              </TextField>
              <TextField label="Clock in" type="time" size="small" value={entry.clockIn} onChange={(e) => setEntry({ ...entry, clockIn: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth />
              <TextField label="Clock out" type="time" size="small" value={entry.clockOut} onChange={(e) => setEntry({ ...entry, clockOut: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth />
              <TextField label="Remarks" size="small" value={entry.remarks} onChange={(e) => setEntry({ ...entry, remarks: e.target.value })} fullWidth />
            </Stack>
          )}
        </DialogContent>
        <DialogActions><Button onClick={() => setEntry(null)}>Cancel</Button><Button variant="contained" disabled={!entry?.employeeId} onClick={saveEntry}>Save</Button></DialogActions>
      </Dialog>
      <PunchProofDialog record={proof} onClose={() => setProof(null)} />
    </Box>
  );
}
