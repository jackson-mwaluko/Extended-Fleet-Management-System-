import { useCallback, useEffect, useMemo, useState } from 'react';
import { Autocomplete, Box, Button, Chip, DialogContent, Grid, IconButton, MenuItem, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import AddIcon from '@mui/icons-material/Add';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import PersonAddAlt1Icon from '@mui/icons-material/PersonAddAlt1Outlined';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import EventNoteIcon from '@mui/icons-material/EventNoteOutlined';
import EmojiEventsIcon from '@mui/icons-material/EmojiEventsOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { SheqShell, SheqQueueTabs, SheqStatStrip, SheqDeskTable, sheqChipSx } from './_ui.jsx';

const CATEGORIES = ['SAFETY', 'HEALTH', 'ENVIRONMENT', 'QUALITY', 'FLEET', 'WORKSHOP'];
const catColor = (c) => ({ SAFETY: 'error', HEALTH: 'success', ENVIRONMENT: 'info', QUALITY: 'secondary', FLEET: 'warning', WORKSHOP: 'default' }[c] || 'default');
const statusColor = (s) => (s === 'COMPLETED' ? 'success' : s === 'CANCELLED' ? 'default' : 'info');

export default function ToolboxTalks() {
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState(false);
  const [attend, setAttend] = useState(null);
  const [attendee, setAttendee] = useState({ employeeId: '', driverId: '' });
  const [speakerUserIds, setSpeakerUserIds] = useState([]);
  const [invitees, setInvitees] = useState({ employeeIds: [], driverIds: [] });
  const [people, setPeople] = useState({ employees: [], drivers: [] });
  const [form, setForm] = useState({ topic: '', category: 'SAFETY', location: '', scheduledFor: '', speakerName: '', status: 'PLANNED' });

  const load = useCallback(() => Promise.all([
    api.get('/sheq/toolbox-talks').then((r) => setRows(r.data.data || [])).catch(() => setRows([])),
    api.get('/sheq/training-people').then((r) => setPeople(r.data.data || { employees: [], drivers: [] })).catch(() => setPeople({ employees: [], drivers: [] })),
  ]), []);
  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => (filter ? rows.filter((r) => r.status === filter) : rows), [rows, filter]);
  const planned = rows.filter((r) => r.status === 'PLANNED').length;
  const completed = rows.filter((r) => r.status === 'COMPLETED').length;
  const cancelled = rows.filter((r) => r.status === 'CANCELLED').length;
  const attendanceTotal = rows.reduce((sum, r) => sum + Number(r._count?.attendance || 0), 0);

  const save = async () => {
    const selectedNames = people.employees.filter((p) => speakerUserIds.includes(p.userId)).map((p) => p.name);
    const speakerName = [...selectedNames, form.speakerName.trim()].filter(Boolean).join(', ');
    // datetime-local has no zone: send it as an instant so the day-before reminder lands on the right day.
    const scheduledFor = form.scheduledFor ? new Date(form.scheduledFor).toISOString() : '';
    try {
      await api.post('/sheq/toolbox-talks', { ...form, scheduledFor, speakerName, speakerUserIds, inviteeEmployeeIds: invitees.employeeIds, inviteeDriverIds: invitees.driverIds }, { _silent: true });
      const invited = invitees.employeeIds.length + invitees.driverIds.length;
      toast.success(invited ? `Toolbox talk created; speakers and ${invited} invitees were notified` : 'Toolbox talk created; selected employee speakers were notified');
      setOpen(false); setSpeakerUserIds([]); setInvitees({ employeeIds: [], driverIds: [] }); load();
    }
    catch (e) { toast.error(e.response?.data?.message || 'Could not create'); }
  };
  const add = async () => {
    if (!attendee.employeeId && !attendee.driverId) return;
    try { await api.post(`/sheq/toolbox-talks/${attend.id}/attendance`, attendee, { _silent: true }); toast.success('Attendance added'); setAttendee({ employeeId: '', driverId: '' }); setAttend(null); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };
  const recognize = async (r) => {
    try { const result = await api.post(`/sheq/toolbox-talks/${r.id}/recognize`, {}, { _silent: true }); toast.success(`Thank-you notification sent to ${result.data.data.notified} attendee(s)`); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not recognize attendees'); }
  };
  const complete = async (r) => {
    try { await api.post(`/sheq/toolbox-talks/${r.id}/complete`, {}, { _silent: true }); toast.success('Toolbox talk completed'); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };

  return (
    <SheqShell
      icon={GroupsIcon}
      title="Toolbox Talks"
      subtitle="Plan safety briefings, record attendance for staff and drivers, and keep evidence that operational safety communication actually happened."
      action={<Button variant="contained" startIcon={<AddIcon />} onClick={() => { setSpeakerUserIds([]); setInvitees({ employeeIds: [], driverIds: [] }); setForm({ topic: '', category: 'SAFETY', location: '', scheduledFor: '', speakerName: '', status: 'PLANNED' }); setOpen(true); }}>New Toolbox Talk</Button>}
    >
      <SheqStatStrip
        items={[
          { label: 'All talks', value: rows.length, icon: GroupsIcon, color: 'primary' },
          { label: 'Planned', value: planned, icon: EventNoteIcon, color: 'info' },
          { label: 'Completed', value: completed, icon: TaskAltIcon, color: 'success' },
          { label: 'Attendance recorded', value: attendanceTotal, icon: PersonAddAlt1Icon, color: 'secondary' },
        ]}
      />

      <Box sx={{ borderRadius: 2, overflow: 'hidden', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
        <SheqQueueTabs
          tabs={[
            { key: '', label: 'All', count: rows.length },
            { key: 'PLANNED', label: 'Planned', count: planned },
            { key: 'COMPLETED', label: 'Completed', count: completed },
            { key: 'CANCELLED', label: 'Cancelled', count: cancelled },
          ]}
          value={filter}
          onChange={setFilter}
        />
        <SheqDeskTable
          headers={['Talk', 'Topic / speaker', 'Category', 'Location', 'Scheduled', 'Attendance', 'Status', 'Actions']}
          columnWidths={['10%', '22%', '11%', '14%', '14%', '9%', '10%', '10%']}
          rows={shown}
          emptyMessage="No toolbox talks in this view."
          renderRow={(r) => [
            <Typography key="talk" variant="body2" fontWeight={800} sx={{ fontSize: 12.5 }}>{r.talkNumber}</Typography>,
            <Box key="topic"><Typography variant="body2" sx={{ fontSize: 13 }}>{r.topic}</Typography>{r.speakerName && <Typography variant="caption" color="text.secondary">Speaker: {r.speakerName}</Typography>}</Box>,
            <Chip key="cat" size="small" label={pretty(r.category || '—')} sx={sheqChipSx(catColor(r.category))} />,
            <Typography key="loc" variant="body2" sx={{ fontSize: 12.5 }}>{r.location || '—'}</Typography>,
            <Typography key="sched" variant="body2" sx={{ fontSize: 12.5 }}>{r.scheduledFor ? new Date(r.scheduledFor).toLocaleString() : '—'}</Typography>,
            <Chip key="att" size="small" label={r._count?.attendance || 0} sx={sheqChipSx(r._count?.attendance ? 'info' : 'default')} />,
            <Chip key="status" size="small" label={pretty(r.status)} sx={sheqChipSx(statusColor(r.status))} />,
            <Stack key="actions" direction="row" spacing={0.15} justifyContent="flex-end" alignItems="center" flexWrap="nowrap">
              <Tooltip title="Add attendance">
                <IconButton size="small" color="primary" onClick={(e) => { e.stopPropagation(); setAttendee({ employeeId: '', driverId: '' }); setAttend(r); }}>
                  <PersonAddAlt1Icon sx={{ fontSize: 17 }} />
                </IconButton>
              </Tooltip>
              {r.status !== 'COMPLETED' && (
                <Tooltip title="Mark completed">
                  <IconButton size="small" color="success" onClick={(e) => { e.stopPropagation(); complete(r); }}>
                    <TaskAltIcon sx={{ fontSize: 17 }} />
                  </IconButton>
                </Tooltip>
              )}
              {r.status === 'COMPLETED' && r.attendance?.some((a) => !a.recognitionSentAt) && <Tooltip title="Send thank-you and recognition to attendees"><IconButton size="small" color="secondary" onClick={(e) => { e.stopPropagation(); recognize(r); }}><EmojiEventsIcon sx={{ fontSize: 17 }} /></IconButton></Tooltip>}
            </Stack>,
          ]}
        />
      </Box>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: 3, backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900, py: 1.5 }}>New Toolbox Talk</DialogTitle>
        <DialogContent dividers sx={{ pt: 2 }}>
          <Stack spacing={1.75}>
            <TextField size="small" label="Topic" value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} />
            <Autocomplete multiple options={people.employees} value={people.employees.filter((p) => speakerUserIds.includes(p.userId))} onChange={(_e, users) => setSpeakerUserIds(users.map((p) => p.userId))} getOptionLabel={(p) => p.employeeNo ? `${p.name} (${p.employeeNo})` : p.name} isOptionEqualToValue={(a, b) => a.userId === b.userId} filterOptions={(opts, { inputValue }) => opts.filter((p) => `${p.name} ${p.employeeNo}`.toLowerCase().includes(inputValue.toLowerCase()))} renderInput={(params) => <TextField {...params} size="small" label="Employee speaker(s)" placeholder="Search by name or employee ID" helperText="Selected employee speakers receive an in-app and mobile notification when the talk is created." />} />
            <TextField size="small" label="External speaker(s) (optional)" value={form.speakerName} onChange={(e) => setForm({ ...form, speakerName: e.target.value })} placeholder="Name external presenter(s)" />
            <Autocomplete multiple options={people.employees} value={people.employees.filter((p) => invitees.employeeIds.includes(p.id))} onChange={(_e, list) => setInvitees((v) => ({ ...v, employeeIds: list.map((p) => p.id) }))} getOptionLabel={(p) => p.employeeNo ? `${p.name} (${p.employeeNo})` : p.name} isOptionEqualToValue={(a, b) => a.id === b.id} filterOptions={(opts, { inputValue }) => opts.filter((p) => `${p.name} ${p.employeeNo}`.toLowerCase().includes(inputValue.toLowerCase()))} renderInput={(params) => <TextField {...params} size="small" label="Invite employees" placeholder="Search by name or employee ID" />} />
            <Autocomplete multiple options={people.drivers} value={people.drivers.filter((p) => invitees.driverIds.includes(p.id))} onChange={(_e, list) => setInvitees((v) => ({ ...v, driverIds: list.map((p) => p.id) }))} getOptionLabel={(p) => `${p.name}${p.truck ? ` · ${p.truck}` : ''}`} isOptionEqualToValue={(a, b) => a.id === b.id} filterOptions={(opts, { inputValue }) => opts.filter((p) => `${p.name} ${p.truck || ''}`.toLowerCase().includes(inputValue.toLowerCase()))} renderInput={(params) => <TextField {...params} size="small" label="Invite drivers" placeholder="Search driver name or truck" helperText="Invitees are notified now and reminded the day before. Mark them present with Add attendance." />} />
            <Grid container spacing={1.25}>
              <Grid item xs={12} sm={6}>
                <TextField select fullWidth size="small" label="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                  {CATEGORIES.map((v) => <MenuItem key={v} value={v}>{pretty(v)}</MenuItem>)}
                </TextField>
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField fullWidth size="small" label="Location" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
              </Grid>
            </Grid>
            <TextField size="small" type="datetime-local" InputLabelProps={{ shrink: true }} label="Scheduled for" value={form.scheduledFor} onChange={(e) => setForm({ ...form, scheduledFor: e.target.value })} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 2.5, py: 1.5 }}>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="contained" disabled={!form.topic} onClick={save}>Create</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!attend} onClose={() => setAttend(null)} fullWidth maxWidth="xs" PaperProps={{ sx: { borderRadius: 3, backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900, py: 1.5 }}>Add attendance · {attend?.talkNumber}</DialogTitle>
        <DialogContent dividers sx={{ pt: 2 }}><Stack spacing={1.5}>
          <Autocomplete options={people.employees} value={people.employees.find((p) => p.id === attendee.employeeId) || null} onChange={(_e, p) => setAttendee({ employeeId: p?.id || '', driverId: '' })} getOptionLabel={(p) => p.employeeNo ? `${p.name} (${p.employeeNo})` : p.name} isOptionEqualToValue={(a, b) => a.id === b.id} filterOptions={(opts, { inputValue }) => opts.filter((p) => `${p.name} ${p.employeeNo}`.toLowerCase().includes(inputValue.toLowerCase()))} renderInput={(params) => <TextField {...params} autoFocus label="Employee" placeholder="Search name or employee ID" />}/>
          <Autocomplete options={people.drivers} value={people.drivers.find((p) => p.id === attendee.driverId) || null} onChange={(_e, p) => setAttendee({ employeeId: '', driverId: p?.id || '' })} getOptionLabel={(p) => `${p.name}${p.truck ? ` · ${p.truck}` : ''}`} isOptionEqualToValue={(a, b) => a.id === b.id} filterOptions={(opts, { inputValue }) => opts.filter((p) => `${p.name} ${p.truck}`.toLowerCase().includes(inputValue.toLowerCase()))} renderInput={(params) => <TextField {...params} label="Driver" placeholder="Search name or truck number" />}/>
          <Typography variant="caption" color="text.secondary">Select a system user so they can receive attendance recognition.</Typography>
        </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 2.5, py: 1.5 }}>
          <Button onClick={() => setAttend(null)}>Cancel</Button>
          <Button variant="contained" disabled={!attendee.employeeId && !attendee.driverId} onClick={add}>Confirm Attendance</Button>
        </DialogActions>
      </Dialog>
    </SheqShell>
  );
}
