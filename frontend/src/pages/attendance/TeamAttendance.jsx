/*
 * Team Attendance: the day board (who is in, late, absent or on leave, with
 * the selfies behind each day), supervisor entry, and the correction and
 * overtime queues to approve.
 *
 * Every text size is a plain number from the shared TYPE scale, so the page
 * follows the person's Text size setting.
 */
import { useEffect, useState, useCallback, useRef } from 'react';
import {
  Box, Card, Tabs, Tab, Table, TableHead, TableRow, TableCell, TableBody, Button, Stack, TextField, DialogContent, MenuItem, Skeleton,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import { Link as RouterLink } from 'react-router-dom';
import TeamIcon from '@mui/icons-material/GroupsOutlined';
import PresentIcon from '@mui/icons-material/EventAvailableOutlined';
import LateIcon from '@mui/icons-material/AlarmOutlined';
import AbsentIcon from '@mui/icons-material/PersonOffOutlined';
import LeaveIcon from '@mui/icons-material/BeachAccessOutlined';
import ApprovalIcon from '@mui/icons-material/HourglassTopOutlined';
import BoardIcon from '@mui/icons-material/CalendarMonthOutlined';
import CorrectionIcon from '@mui/icons-material/EditCalendarOutlined';
import OvertimeIcon from '@mui/icons-material/ScheduleOutlined';
import AddIcon from '@mui/icons-material/AddRounded';
import SetupIcon from '@mui/icons-material/TuneRounded';
import PhotoIcon from '@mui/icons-material/PhotoCameraFrontOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { can, canApproveOvertime } from '../../utils/attendancePermissions.js';
import PunchProofDialog from '../../components/attendance/PunchProofDialog.jsx';
import { StatusPill, TagPill } from '../../components/attendance/attendanceUi.jsx';
import {
  Empty, Foot, HR, HrPageHeader, Kpi, PanelTitle, fit, hrButtonSx, hrCard, hrFieldSx, hrTableSx,
} from '../../components/hr/hrUi.jsx';
import { TYPE } from '../../theme/typeScale.js';

const hrs = (n) => Number(n || 0).toFixed(2);
const tm = (t) => (t ? new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—');
const name = (e) => `${e?.firstName || ''} ${e?.lastName || ''}`.trim() || '—';
const longDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });

const PRESENT = ['PRESENT', 'LATE', 'EARLY_DEPARTURE', 'HALF_DAY', 'FIELD_WORK', 'BUSINESS_TRIP'];
const LEAVE = ['ON_LEAVE', 'SICK'];
const TAB_ICONS = { 'Day board': BoardIcon, Corrections: CorrectionIcon, Overtime: OvertimeIcon };

/** The day's figures from the board's rows. */
export function daySummary(rows = []) {
  return {
    total: rows.length,
    present: rows.filter((r) => PRESENT.includes(r.status)).length,
    late: rows.filter((r) => r.status === 'LATE' || Number(r.lateMinutes) > 0).length,
    absent: rows.filter((r) => r.status === 'ABSENT').length,
    leave: rows.filter((r) => LEAVE.includes(r.status)).length,
  };
}

/** The employee's name, bold, for the first column. */
const Who = ({ employee }) => (
  <Box component="span" sx={{ fontWeight: 750 }}>{name(employee)}</Box>
);

const actionBtn = { ...hrButtonSx, height: 32, px: 1.5, fontSize: TYPE.small };
const dialogText = {
  '& .MuiInputBase-root': { fontSize: TYPE.body }, '& .MuiInputLabel-root': { fontSize: TYPE.body },
  '& .MuiFormHelperText-root': { fontSize: TYPE.small }, '& .MuiOutlinedInput-root': { borderRadius: '10px' },
};

export default function TeamAttendance() {
  const { toast } = useToast();
  const { user } = useAuth();
  const canManage = can(user, 'attendance.team.manage') || can(user, 'attendance.hr.manage');
  const canOt = canApproveOvertime(user);
  const canReviewHr = canOt && can(user, 'attendance.hr.manage');
  const tabs = ['Day board', ...(canManage ? ['Corrections'] : []), ...(canOt ? ['Overtime'] : [])];
  const [tab, setTab] = useState(0);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [rows, setRows] = useState([]);
  const [corrections, setCorrections] = useState([]);
  const [overtime, setOvertime] = useState([]);
  const [overtimeStage, setOvertimeStage] = useState('MANAGER');
  const overtimeLoad = useRef(0);
  const [seen, setSeen] = useState({}); // which queues have been loaded, for the approvals figure
  const [loading, setLoading] = useState(true);
  const [entry, setEntry] = useState(null);
  const [review, setReview] = useState(null);
  const [savingOvertime, setSavingOvertime] = useState(false);
  const [proof, setProof] = useState(null); // the record whose selfies are open

  const label = tabs[tab];

  const load = useCallback(() => {
    setLoading(true);
    if (label === 'Day board') api.get(`/attendance/day?date=${date}`).then((r) => setRows(r.data?.data || [])).catch(() => setRows([])).finally(() => setLoading(false));
    else if (label === 'Corrections') api.get('/attendance/corrections/queue?stage=SUPERVISOR').then((r) => setCorrections(r.data?.data || [])).catch(() => setCorrections([])).finally(() => { setSeen((s) => ({ ...s, corrections: true })); setLoading(false); });
    else if (label === 'Overtime') {
      const request = ++overtimeLoad.current;
      api.get(`/attendance/overtime/queue?stage=${overtimeStage}`)
        .then((r) => { if (request === overtimeLoad.current) setOvertime(r.data?.data || []); })
        .catch(() => { if (request === overtimeLoad.current) setOvertime([]); })
        .finally(() => {
          if (request !== overtimeLoad.current) return;
          setSeen((s) => ({ ...s, overtime: true }));
          setLoading(false);
        });
    }
    else setLoading(false);
  }, [label, date, overtimeStage]);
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
    try { await api.post(`/attendance/corrections/${id}/decide`, { stage: 'SUPERVISOR', decision }); toast.success(`Correction ${decision.toLowerCase()}`); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Action failed'); }
  };
  const openOvertime = (item, decision) => {
    const pending = item.approvals?.filter((step) => step.decision === 'PENDING');
    setReview({ item, decision, stage: overtimeStage, needsRate: decision === 'APPROVED' && pending?.length === 1, rate: item.hourlyRate ?? '' });
  };
  const decideOvertime = async () => {
    setSavingOvertime(true);
    try {
      const { item, decision, stage, needsRate, rate } = review;
      const r = await api.post(`/attendance/overtime/${item.id}/decide`, { stage, decision, ...(needsRate && { hourlyRate: Number(rate) }) });
      toast.success(r.data?.data?.status === 'PENDING_HR' ? 'Overtime sent to HR for review' : `Overtime ${decision.toLowerCase()}`);
      setReview(null);
      load();
    }
    catch (e) { toast.error(e.response?.data?.message || 'Action failed'); }
    finally { setSavingOvertime(false); }
  };

  const day = daySummary(rows);
  const share = (n) => (day.total ? `${Math.round((n / day.total) * 100)}% of ${day.total} recorded` : 'Nothing recorded yet');
  const queues = [canManage && 'corrections', canOt && 'overtime'].filter(Boolean);
  const queuesSeen = queues.filter((q) => seen[q]);
  const queueNote = queues.map((q) => (seen[q] ? `${q === 'corrections' ? corrections.length : overtime.length} ${q}` : `${q} not opened yet`)).join(' · ');
  const waiting = (seen.corrections ? corrections.length : 0) + (seen.overtime ? overtime.length : 0);
  const openQueue = () => { const i = tabs.indexOf(canManage ? 'Corrections' : 'Overtime'); if (i >= 0) setTab(i); };

  const loadingRows = (
    <Stack spacing={1}>{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} variant="rounded" height={40} sx={{ borderRadius: '10px' }} />)}</Stack>
  );
  const approveReject = (onReject, onApprove) => (
    <Stack direction="row" spacing={0.75} justifyContent="flex-end">
      <Button size="small" variant="outlined" color="error" onClick={onReject} sx={actionBtn}>Reject</Button>
      <Button size="small" variant="contained" onClick={onApprove} sx={actionBtn}>Approve</Button>
    </Stack>
  );

  return (
    <Box>
      <HrPageHeader
        icon={TeamIcon}
        title="Team Attendance"
        subtitle="Daily board, supervisor entry, corrections and overtime approvals"
        actions={can(user, 'attendance.shift.manage') ? <Button component={RouterLink} to="/attendance/config?tab=locations" variant="outlined" startIcon={<SetupIcon />} sx={{ ...hrButtonSx, bgcolor: 'background.paper' }}>Locations &amp; hours</Button> : null}
      />

      <Box sx={fit(200)}>
        <Kpi icon={PresentIcon} color={HR.green} label="Present" value={day.present}><Foot>{share(day.present)}</Foot></Kpi>
        <Kpi icon={LateIcon} color={HR.orange} label="Late" value={day.late}><Foot>{day.late ? 'Arrived after the late allowance' : 'Nobody late'}</Foot></Kpi>
        <Kpi icon={AbsentIcon} color={HR.red} label="Absent" value={day.absent}><Foot>{share(day.absent)}</Foot></Kpi>
        <Kpi icon={LeaveIcon} color={HR.blue} label="On Leave" value={day.leave}><Foot>On leave or sick</Foot></Kpi>
        {queues.length > 0 && (
          <Kpi icon={ApprovalIcon} color={HR.primary} label="Needing Approval" value={queuesSeen.length ? waiting : '—'} onClick={openQueue} ariaLabel="Open approvals">
            <Foot>{queueNote}</Foot>
          </Kpi>
        )}
      </Box>

      <Card sx={{ ...hrCard, p: 0, overflow: 'hidden' }}>
        <Tabs
          value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" allowScrollButtonsMobile
          sx={{ px: 1.5, borderBottom: 1, borderColor: 'divider', '& .MuiTab-root': { fontSize: TYPE.body, fontWeight: 800, minHeight: 50 } }}
        >
          {tabs.map((t) => { const Icon = TAB_ICONS[t]; return <Tab key={t} label={t} icon={<Icon fontSize="small" />} iconPosition="start" />; })}
        </Tabs>
        <Box sx={{ p: { xs: 2, md: 2.5 } }}>
          {label === 'Day board' && (
            <>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
                <PanelTitle icon={BoardIcon} title="Day board" subtitle={longDate(date)} />
                <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                  <TextField type="date" size="small" value={date} onChange={(e) => setDate(e.target.value)} InputLabelProps={{ shrink: true }} inputProps={{ 'aria-label': 'Day' }} sx={{ ...hrFieldSx, width: 180 }} />
                  {canManage && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEntry({ employeeId: '', status: 'PRESENT', clockIn: '', clockOut: '', remarks: '' })} sx={hrButtonSx}>Manual entry</Button>}
                </Stack>
              </Stack>
              {loading ? loadingRows
                : rows.length === 0 ? <Empty>No records for this day. Use manual entry or wait for punches to sync.</Empty>
                  : (
                    <Box sx={{ overflowX: 'auto' }}>
                      <Table size="small" sx={{ minWidth: 760, ...hrTableSx }}>
                        <TableHead><TableRow><TableCell>Employee</TableCell><TableCell>Status</TableCell><TableCell>In</TableCell><TableCell>Out</TableCell><TableCell align="right">Worked</TableCell><TableCell align="right">Late</TableCell><TableCell align="right">OT</TableCell><TableCell align="right">Proof</TableCell></TableRow></TableHead>
                        <TableBody>
                          {rows.map((r) => (
                            <TableRow key={r.id} hover>
                              <TableCell><Who employee={r.employee} /></TableCell>
                              <TableCell><StatusPill status={r.status} /></TableCell>
                              <TableCell>{tm(r.clockIn)}</TableCell><TableCell>{tm(r.clockOut)}</TableCell>
                              <TableCell align="right">{hrs(r.workedHours)}</TableCell>
                              <TableCell align="right" sx={{ color: r.lateMinutes ? 'warning.dark' : undefined, fontWeight: r.lateMinutes ? 750 : undefined }}>{r.lateMinutes || 0}m</TableCell>
                              <TableCell align="right">{hrs(Number(r.overtimeHours) + Number(r.weekendOvertimeHours) + Number(r.holidayOvertimeHours))}</TableCell>
                              <TableCell align="right"><Button size="small" startIcon={<PhotoIcon />} onClick={() => setProof(r)} sx={{ ...actionBtn, bgcolor: (t) => alpha(t.palette.primary.main, 0.06) }}>Selfies</Button></TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </Box>
                  )}
            </>
          )}

          {label === 'Corrections' && (
            <>
              <PanelTitle icon={CorrectionIcon} title="Corrections" subtitle="Changes to clock times that staff asked for, waiting for you." />
              {loading ? loadingRows
                : corrections.length === 0 ? <Empty>No pending corrections.</Empty>
                  : (
                    <Box sx={{ overflowX: 'auto' }}>
                      <Table size="small" sx={{ minWidth: 640, ...hrTableSx }}>
                        <TableHead><TableRow><TableCell>Employee</TableCell><TableCell>Reason</TableCell><TableCell>Requested</TableCell><TableCell align="right">Action</TableCell></TableRow></TableHead>
                        <TableBody>{corrections.map((c) => (
                          <TableRow key={c.id} hover>
                            <TableCell><Who employee={c.employee} /></TableCell>
                            <TableCell sx={{ maxWidth: 320 }}>{c.reason}</TableCell>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>{c.requestedClockIn ? tm(c.requestedClockIn) : '—'} → {c.requestedClockOut ? tm(c.requestedClockOut) : '—'}</TableCell>
                            <TableCell align="right">{approveReject(() => decideCorrection(c.id, 'REJECTED'), () => decideCorrection(c.id, 'APPROVED'))}</TableCell>
                          </TableRow>
                        ))}</TableBody>
                      </Table>
                    </Box>
                  )}
            </>
          )}

          {label === 'Overtime' && (
            <>
              <PanelTitle icon={OvertimeIcon} title="Overtime" subtitle="Overtime requests waiting for your approval." />
              {canReviewHr && (
                <TextField select label="Approval stage" value={overtimeStage} size="small" onChange={(event) => {
                  ++overtimeLoad.current;
                  setOvertime([]);
                  setLoading(true);
                  setOvertimeStage(event.target.value);
                }} sx={{ ...hrFieldSx, minWidth: 190, mb: 2 }}>
                  <MenuItem value="MANAGER">Manager review</MenuItem>
                  <MenuItem value="HR">HR review</MenuItem>
                </TextField>
              )}
              {loading ? loadingRows
                : overtime.length === 0 ? <Empty>No pending overtime.</Empty>
                  : (
                    <Box sx={{ overflowX: 'auto' }}>
                      <Table size="small" sx={{ minWidth: 640, ...hrTableSx }}>
                        <TableHead><TableRow><TableCell>Reference</TableCell><TableCell>Employee</TableCell><TableCell>Type</TableCell><TableCell align="right">Hours</TableCell><TableCell align="right">Action</TableCell></TableRow></TableHead>
                        <TableBody>{overtime.map((o) => (
                          <TableRow key={o.id} hover>
                            <TableCell sx={{ fontWeight: 750 }}>{o.reference}</TableCell>
                            <TableCell><Who employee={o.employee} /></TableCell>
                            <TableCell><TagPill tone="primary">{String(o.type || '').replace(/_/g, ' ')}</TagPill></TableCell>
                            <TableCell align="right">{hrs(o.hours)}</TableCell>
                            <TableCell align="right">{approveReject(() => openOvertime(o, 'REJECTED'), () => openOvertime(o, 'APPROVED'))}</TableCell>
                          </TableRow>
                        ))}</TableBody>
                      </Table>
                    </Box>
                  )}
            </>
          )}
        </Box>
      </Card>

      <Dialog open={!!entry} onClose={() => setEntry(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
        <DialogTitle sx={{ fontSize: TYPE.section, fontWeight: 850 }}>Manual attendance entry · {date}</DialogTitle>
        <DialogContent sx={dialogText}>
          {entry && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField label="Employee ID" size="small" value={entry.employeeId} onChange={(e) => setEntry({ ...entry, employeeId: e.target.value })} helperText="Employee record ID" fullWidth />
              <TextField label="Status" select size="small" value={entry.status} onChange={(e) => setEntry({ ...entry, status: e.target.value })} fullWidth>
                {['PRESENT', 'ABSENT', 'FIELD_WORK', 'BUSINESS_TRIP', 'SICK', 'HOLIDAY', 'OFF_DAY'].map((s) => <MenuItem key={s} value={s} sx={{ fontSize: TYPE.body }}>{s.replace(/_/g, ' ')}</MenuItem>)}
              </TextField>
              <TextField label="Clock in" type="time" size="small" value={entry.clockIn} onChange={(e) => setEntry({ ...entry, clockIn: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth />
              <TextField label="Clock out" type="time" size="small" value={entry.clockOut} onChange={(e) => setEntry({ ...entry, clockOut: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth />
              <TextField label="Remarks" size="small" value={entry.remarks} onChange={(e) => setEntry({ ...entry, remarks: e.target.value })} fullWidth />
            </Stack>
          )}
        </DialogContent>
        <DialogActions><Button onClick={() => setEntry(null)} sx={hrButtonSx}>Cancel</Button><Button variant="contained" disabled={!entry?.employeeId} onClick={saveEntry} sx={hrButtonSx}>Save</Button></DialogActions>
      </Dialog>
      <Dialog open={!!review} onClose={() => { if (!savingOvertime) setReview(null); }} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontSize: TYPE.section, fontWeight: 850 }}>{review?.decision === 'REJECTED' ? 'Reject overtime' : 'Approve overtime'}</DialogTitle>
        <DialogContent sx={dialogText}>
          {review && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Box>{name(review.item.employee)} · {hrs(review.item.hours)} hours</Box>
              {review.needsRate && (
                <TextField autoFocus fullWidth required label="Base hourly rate" type="number" size="small" value={review.rate}
                  inputProps={{ min: 0.01, step: 0.01 }}
                  onChange={(event) => setReview({ ...review, rate: event.target.value })}
                  helperText={`Use the payroll currency. The ${Number(review.item.multiplier)}× overtime multiplier is applied automatically.`} />
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReview(null)} disabled={savingOvertime} sx={hrButtonSx}>Cancel</Button>
          <Button variant="contained" color={review?.decision === 'REJECTED' ? 'error' : 'primary'} onClick={decideOvertime}
            disabled={savingOvertime || (review?.needsRate && !(Number(review.rate) >= 0.01))} sx={hrButtonSx}>
            {review?.decision === 'REJECTED' ? 'Reject' : 'Approve'}
          </Button>
        </DialogActions>
      </Dialog>
      <PunchProofDialog record={proof} onClose={() => setProof(null)} />
    </Box>
  );
}
