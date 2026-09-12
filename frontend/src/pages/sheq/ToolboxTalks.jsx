import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Grid, IconButton, MenuItem, Stack, TextField, Tooltip, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import PersonAddAlt1Icon from '@mui/icons-material/PersonAddAlt1Outlined';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import EventNoteIcon from '@mui/icons-material/EventNoteOutlined';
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
  const [attendee, setAttendee] = useState('');
  const [form, setForm] = useState({ topic: '', category: 'SAFETY', location: '', scheduledFor: '', status: 'PLANNED' });

  const load = useCallback(() => api.get('/sheq/toolbox-talks').then((r) => setRows(r.data.data || [])).catch(() => setRows([])), []);
  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => (filter ? rows.filter((r) => r.status === filter) : rows), [rows, filter]);
  const planned = rows.filter((r) => r.status === 'PLANNED').length;
  const completed = rows.filter((r) => r.status === 'COMPLETED').length;
  const cancelled = rows.filter((r) => r.status === 'CANCELLED').length;
  const attendanceTotal = rows.reduce((sum, r) => sum + Number(r._count?.attendance || 0), 0);

  const save = async () => {
    try { await api.post('/sheq/toolbox-talks', form, { _silent: true }); toast.success('Toolbox talk created'); setOpen(false); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not create'); }
  };
  const add = async () => {
    if (!attendee.trim()) return;
    try { await api.post(`/sheq/toolbox-talks/${attend.id}/attendance`, { attendeeName: attendee }, { _silent: true }); toast.success('Attendance added'); setAttendee(''); setAttend(null); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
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
      action={<Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>New Toolbox Talk</Button>}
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
          headers={['Talk', 'Topic', 'Category', 'Location', 'Scheduled', 'Attendance', 'Status', 'Actions']}
          columnWidths={['10%', '22%', '11%', '14%', '14%', '9%', '10%', '10%']}
          rows={shown}
          emptyMessage="No toolbox talks in this view."
          renderRow={(r) => [
            <Typography key="talk" variant="body2" fontWeight={800} sx={{ fontSize: 12.5 }}>{r.talkNumber}</Typography>,
            <Typography key="topic" variant="body2" sx={{ fontSize: 13 }}>{r.topic}</Typography>,
            <Chip key="cat" size="small" label={pretty(r.category || '—')} sx={sheqChipSx(catColor(r.category))} />,
            <Typography key="loc" variant="body2" sx={{ fontSize: 12.5 }}>{r.location || '—'}</Typography>,
            <Typography key="sched" variant="body2" sx={{ fontSize: 12.5 }}>{r.scheduledFor ? new Date(r.scheduledFor).toLocaleString() : '—'}</Typography>,
            <Chip key="att" size="small" label={r._count?.attendance || 0} sx={sheqChipSx(r._count?.attendance ? 'info' : 'default')} />,
            <Chip key="status" size="small" label={pretty(r.status)} sx={sheqChipSx(statusColor(r.status))} />,
            <Stack key="actions" direction="row" spacing={0.15} justifyContent="flex-end" alignItems="center" flexWrap="nowrap">
              <Tooltip title="Add attendance">
                <IconButton size="small" color="primary" onClick={(e) => { e.stopPropagation(); setAttend(r); }}>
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
            </Stack>,
          ]}
        />
      </Box>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: 3, backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900, py: 1.5 }}>New Toolbox Talk</DialogTitle>
        <DialogContent dividers sx={{ pt: 2 }}>
          <Stack spacing={1.75}>
            <TextField size="small" label="Topic" value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} />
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
        <DialogContent dividers sx={{ pt: 2 }}>
          <TextField autoFocus fullWidth size="small" label="Employee / driver name" value={attendee} onChange={(e) => setAttendee(e.target.value)} />
        </DialogContent>
        <DialogActions sx={{ px: 2.5, py: 1.5 }}>
          <Button onClick={() => setAttend(null)}>Cancel</Button>
          <Button variant="contained" disabled={!attendee.trim()} onClick={add}>Confirm Attendance</Button>
        </DialogActions>
      </Dialog>
    </SheqShell>
  );
}
