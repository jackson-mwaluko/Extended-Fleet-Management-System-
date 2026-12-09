import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, CardContent, Tabs, Tab, Table, TableHead, TableRow, TableCell, TableBody, Button, Stack,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, Switch, FormControlLabel, Typography, MenuItem, Chip,
} from '@mui/material';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';

const TABS = ['Shifts', 'Schedules', 'Assignments', 'Policies'];

export default function ShiftConfig() {
  const { toast } = useToast();
  const [tab, setTab] = useState(0);
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dlg, setDlg] = useState(null);

  const endpoint = ['/attendance/shifts', '/attendance/schedules', '/attendance/assignments', '/attendance/policies'][tab];
  const load = useCallback(() => { setLoading(true); api.get(endpoint).then((r) => setData(r.data?.data || [])).catch(() => setData([])).finally(() => setLoading(false)); }, [endpoint]);
  useEffect(load, [load]);

  const save = async () => {
    try {
      if (dlg.id) await api.patch(`${endpoint}/${dlg.id}`, dlg);
      else await api.post(endpoint, dlg);
      toast.success('Saved'); setDlg(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Save failed'); }
  };

  const blankFor = () => {
    if (tab === 0) return { code: '', name: '', startTime: '08:00', endTime: '17:00', breakMinutes: 60, crossesMidnight: false, isNight: false, graceInMinutes: 10, graceOutMinutes: 10 };
    if (tab === 1) return { name: '', type: 'FIXED', workType: 'OFFICE', dailyHours: 8, weeklyHours: 40, breakMinutes: 60 };
    if (tab === 2) return { employeeId: '', shiftId: '', startDate: new Date().toISOString().slice(0, 10) };
    return { name: '', graceInMinutes: 10, minHoursHalfDay: 4, overtimeThresholdDailyHours: 8, weekendOvertimeMultiplier: 2, holidayOvertimeMultiplier: 2, nightShiftMultiplier: 1.25, autoCalcOvertime: true, requireCorrectionHr: true, requireOvertimeHr: false };
  };

  return (
    <Box>
      <PageHeader title="Shift & Attendance Configuration" subtitle="Shifts, schedules, employee assignments and attendance policies"
        action={<Button variant="contained" onClick={() => setDlg(blankFor())}>New {TABS[tab].slice(0, -1)}</Button>} />
      <Card variant="outlined">
        <Tabs value={tab} onChange={(_, v) => { setTab(v); setData([]); }} sx={{ borderBottom: 1, borderColor: 'divider' }}>{TABS.map((t) => <Tab key={t} label={t} />)}</Tabs>
        <CardContent>
          {loading ? <Typography color="text.secondary">Loading…</Typography> : data.length === 0 ? <EmptyState title={`No ${TABS[tab].toLowerCase()} yet`} /> : (
            <Table size="small">
              {tab === 0 && <><TableHead><TableRow><TableCell>Code</TableCell><TableCell>Name</TableCell><TableCell>Start</TableCell><TableCell>End</TableCell><TableCell>Night</TableCell><TableCell align="right" /></TableRow></TableHead>
                <TableBody>{data.map((s) => <TableRow key={s.id} hover><TableCell>{s.code}</TableCell><TableCell>{s.name}</TableCell><TableCell>{s.startTime}</TableCell><TableCell>{s.endTime}{s.crossesMidnight && <Chip size="small" label="+1" sx={{ ml: 0.5 }} />}</TableCell><TableCell>{s.isNight ? 'Yes' : '—'}</TableCell><TableCell align="right"><Button size="small" onClick={() => setDlg({ ...s })}>Edit</Button></TableCell></TableRow>)}</TableBody></>}
              {tab === 1 && <><TableHead><TableRow><TableCell>Name</TableCell><TableCell>Type</TableCell><TableCell>Work type</TableCell><TableCell align="right">Daily h</TableCell><TableCell align="right" /></TableRow></TableHead>
                <TableBody>{data.map((s) => <TableRow key={s.id} hover><TableCell>{s.name}</TableCell><TableCell>{s.type}</TableCell><TableCell>{s.workType}</TableCell><TableCell align="right">{s.dailyHours}</TableCell><TableCell align="right"><Button size="small" onClick={() => setDlg({ ...s })}>Edit</Button></TableCell></TableRow>)}</TableBody></>}
              {tab === 2 && <><TableHead><TableRow><TableCell>Employee</TableCell><TableCell>Shift</TableCell><TableCell>From</TableCell><TableCell>To</TableCell><TableCell align="right" /></TableRow></TableHead>
                <TableBody>{data.map((a) => <TableRow key={a.id} hover><TableCell>{a.employee?.firstName} {a.employee?.lastName}</TableCell><TableCell>{a.shift?.name}</TableCell><TableCell>{new Date(a.startDate).toLocaleDateString()}</TableCell><TableCell>{a.endDate ? new Date(a.endDate).toLocaleDateString() : '—'}</TableCell><TableCell align="right"><Button size="small" color="error" onClick={async () => { await api.delete(`/attendance/assignments/${a.id}`); load(); }}>End</Button></TableCell></TableRow>)}</TableBody></>}
              {tab === 3 && <><TableHead><TableRow><TableCell>Name</TableCell><TableCell align="right">Grace</TableCell><TableCell align="right">OT threshold</TableCell><TableCell align="right">Wknd ×</TableCell><TableCell align="right" /></TableRow></TableHead>
                <TableBody>{data.map((p) => <TableRow key={p.id} hover><TableCell>{p.name}{p.companyId ? '' : ' (global)'}</TableCell><TableCell align="right">{p.graceInMinutes}m</TableCell><TableCell align="right">{p.overtimeThresholdDailyHours}h</TableCell><TableCell align="right">{p.weekendOvertimeMultiplier}</TableCell><TableCell align="right"><Button size="small" onClick={() => setDlg({ ...p })}>Edit</Button></TableCell></TableRow>)}</TableBody></>}
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!dlg} onClose={() => setDlg(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{dlg?.id ? 'Edit' : 'New'} {TABS[tab].slice(0, -1).toLowerCase()}</DialogTitle>
        <DialogContent dividers>
          {dlg && tab === 0 && <Stack spacing={2} sx={{ mt: 0.5 }}>
            <Stack direction="row" spacing={2}><TextField label="Code" size="small" value={dlg.code} onChange={(e) => setDlg({ ...dlg, code: e.target.value })} fullWidth /><TextField label="Name" size="small" value={dlg.name} onChange={(e) => setDlg({ ...dlg, name: e.target.value })} fullWidth /></Stack>
            <Stack direction="row" spacing={2}><TextField label="Start" type="time" size="small" value={dlg.startTime} onChange={(e) => setDlg({ ...dlg, startTime: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth /><TextField label="End" type="time" size="small" value={dlg.endTime} onChange={(e) => setDlg({ ...dlg, endTime: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth /></Stack>
            <TextField label="Break minutes" type="number" size="small" value={dlg.breakMinutes} onChange={(e) => setDlg({ ...dlg, breakMinutes: Number(e.target.value) })} fullWidth />
            <Stack direction="row" spacing={2}><FormControlLabel control={<Switch checked={!!dlg.crossesMidnight} onChange={(e) => setDlg({ ...dlg, crossesMidnight: e.target.checked })} />} label="Crosses midnight" /><FormControlLabel control={<Switch checked={!!dlg.isNight} onChange={(e) => setDlg({ ...dlg, isNight: e.target.checked })} />} label="Night shift" /></Stack>
          </Stack>}
          {dlg && tab === 1 && <Stack spacing={2} sx={{ mt: 0.5 }}>
            <TextField label="Name" size="small" value={dlg.name} onChange={(e) => setDlg({ ...dlg, name: e.target.value })} fullWidth />
            <Stack direction="row" spacing={2}>
              <TextField label="Type" select size="small" value={dlg.type} onChange={(e) => setDlg({ ...dlg, type: e.target.value })} fullWidth>{['FIXED', 'FLEXIBLE', 'ROTATING', 'WEEKEND'].map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}</TextField>
              <TextField label="Work type" select size="small" value={dlg.workType} onChange={(e) => setDlg({ ...dlg, workType: e.target.value })} fullWidth>{['OFFICE', 'WORKSHOP', 'DRIVER', 'FIELD'].map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}</TextField>
            </Stack>
            <Stack direction="row" spacing={2}><TextField label="Daily hours" type="number" size="small" value={dlg.dailyHours} onChange={(e) => setDlg({ ...dlg, dailyHours: Number(e.target.value) })} fullWidth /><TextField label="Break minutes" type="number" size="small" value={dlg.breakMinutes} onChange={(e) => setDlg({ ...dlg, breakMinutes: Number(e.target.value) })} fullWidth /></Stack>
          </Stack>}
          {dlg && tab === 2 && <Stack spacing={2} sx={{ mt: 0.5 }}>
            <TextField label="Employee ID" size="small" value={dlg.employeeId} onChange={(e) => setDlg({ ...dlg, employeeId: e.target.value })} fullWidth />
            <TextField label="Shift ID" size="small" value={dlg.shiftId} onChange={(e) => setDlg({ ...dlg, shiftId: e.target.value })} fullWidth />
            <TextField label="Start date" type="date" size="small" value={dlg.startDate} onChange={(e) => setDlg({ ...dlg, startDate: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth />
          </Stack>}
          {dlg && tab === 3 && <Stack spacing={2} sx={{ mt: 0.5 }}>
            <TextField label="Name" size="small" value={dlg.name} onChange={(e) => setDlg({ ...dlg, name: e.target.value })} fullWidth />
            <Stack direction="row" spacing={2}><TextField label="Grace in (min)" type="number" size="small" value={dlg.graceInMinutes} onChange={(e) => setDlg({ ...dlg, graceInMinutes: Number(e.target.value) })} fullWidth /><TextField label="OT threshold (h)" type="number" size="small" value={dlg.overtimeThresholdDailyHours} onChange={(e) => setDlg({ ...dlg, overtimeThresholdDailyHours: Number(e.target.value) })} fullWidth /></Stack>
            <Stack direction="row" spacing={2}><TextField label="Weekend ×" type="number" size="small" value={dlg.weekendOvertimeMultiplier} onChange={(e) => setDlg({ ...dlg, weekendOvertimeMultiplier: Number(e.target.value) })} fullWidth /><TextField label="Holiday ×" type="number" size="small" value={dlg.holidayOvertimeMultiplier} onChange={(e) => setDlg({ ...dlg, holidayOvertimeMultiplier: Number(e.target.value) })} fullWidth /><TextField label="Night ×" type="number" size="small" value={dlg.nightShiftMultiplier} onChange={(e) => setDlg({ ...dlg, nightShiftMultiplier: Number(e.target.value) })} fullWidth /></Stack>
            <Stack direction="row" spacing={2} flexWrap="wrap"><FormControlLabel control={<Switch checked={!!dlg.autoCalcOvertime} onChange={(e) => setDlg({ ...dlg, autoCalcOvertime: e.target.checked })} />} label="Auto-calc OT" /><FormControlLabel control={<Switch checked={!!dlg.requireCorrectionHr} onChange={(e) => setDlg({ ...dlg, requireCorrectionHr: e.target.checked })} />} label="HR corrections" /><FormControlLabel control={<Switch checked={!!dlg.requireOvertimeHr} onChange={(e) => setDlg({ ...dlg, requireOvertimeHr: e.target.checked })} />} label="HR overtime" /></Stack>
          </Stack>}
        </DialogContent>
        <DialogActions><Button onClick={() => setDlg(null)}>Cancel</Button><Button variant="contained" onClick={save}>Save</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
