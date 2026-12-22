/*
 * E-Office tasks: the pills, the "Give a task" dialog and the task side panel,
 * shared by My To-Do and Team Tasks.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  Divider, FormControlLabel, LinearProgress, MenuItem, Slider, Stack, TextField, Typography,
} from '@mui/material';
import FlagIcon from '@mui/icons-material/OutlinedFlag';
import EventIcon from '@mui/icons-material/EventOutlined';
import AttachIcon from '@mui/icons-material/AttachFileRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Facts, SidePanel, TonePill, pillIcon } from '../design/index.jsx';
import { documentDialogSx } from './documentLayout.jsx';
import { errorText } from './docUi.jsx';

export const PRIORITY = {
  LOW: { label: 'Low', color: 'info' }, NORMAL: { label: 'Normal', color: 'primary' },
  HIGH: { label: 'High', color: 'warning' }, URGENT: { label: 'Urgent', color: 'error' },
};
export const TASK_STATUS = {
  TODO: { label: 'To do', color: 'info' }, IN_PROGRESS: { label: 'In progress', color: 'warning' },
  DONE: { label: 'Done', color: 'success' }, CANCELLED: { label: 'Cancelled', color: 'secondary' },
};
export const shortDay = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const stamp = (d) => new Date(d).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export function PriorityPill({ value }) {
  const p = PRIORITY[value] || PRIORITY.NORMAL;
  return <TonePill style={{ ...p, icon: pillIcon(FlagIcon) }} />;
}
export function TaskStatusPill({ task }) {
  if (task.overdue) return <TonePill style={{ label: 'Overdue', color: 'error' }} />;
  return <TonePill style={TASK_STATUS[task.status] || TASK_STATUS.TODO} />;
}
export function DuePill({ task }) {
  if (!task.dueDate) return <Typography variant="body2" color="text.secondary">No due date</Typography>;
  return <TonePill style={{ label: shortDay(task.dueDate), icon: pillIcon(EventIcon), color: task.overdue ? 'error' : 'primary' }} />;
}

/** Give a task to one or more people in the team (or to yourself). */
export function AssignTaskDialog({ open, onClose, onDone, preset = [] }) {
  const { toast } = useToast();
  const [opts, setOpts] = useState(null);
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState([]);
  const [form, setForm] = useState({ title: '', description: '', priority: 'NORMAL', dueDate: '' });
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setForm({ title: '', description: '', priority: 'NORMAL', dueDate: '' }); setFiles([]); setError(''); setChosen(preset);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return undefined;
    const t = setTimeout(() => api.get('/doc-centre/tasks/options', { params: { q: q || undefined }, _silent: true })
      .then((r) => setOpts(r.data.data)).catch((e) => setError(errorText(e, 'Could not load your team.'))), q ? 300 : 0);
    return () => clearTimeout(t);
  }, [open, q]);

  const people = useMemo(() => {
    const seen = new Map((opts?.people || []).map((p) => [p.id, p]));
    for (const p of chosen) if (!seen.has(p.id)) seen.set(p.id, p);
    return [...seen.values()];
  }, [opts, chosen]);
  const team = (opts?.people || []).filter((p) => p.team);
  const wholeTeam = team.length > 0 && team.every((p) => chosen.some((c) => c.id === p.id));

  const save = async () => {
    setBusy(true); setError('');
    try {
      const body = new FormData();
      body.append('title', form.title);
      body.append('description', form.description);
      body.append('priority', form.priority);
      if (form.dueDate) body.append('dueDate', form.dueDate);
      body.append('assigneeIds', JSON.stringify(chosen.map((p) => p.id)));
      files.forEach((f) => body.append('files', f));
      const r = await api.post('/doc-centre/tasks', body, { _silent: true });
      toast.success(r.data.data.count > 1 ? `Task given to ${r.data.data.count} people` : 'Task given');
      onDone?.(r.data.data);
      onClose();
    } catch (e) { setError(errorText(e, 'The task could not be saved.')); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" sx={documentDialogSx}>
      <DialogTitle>Give a task</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 2 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {opts && !opts.canAssign && <Alert severity="info">You have no team yet. People appear here when you are their line manager or manage their department.</Alert>}
          <Autocomplete multiple options={people} value={chosen} onChange={(_e, v) => setChosen(v)}
            getOptionLabel={(p) => p.name} isOptionEqualToValue={(a, b) => a.id === b.id}
            onInputChange={(_e, v, reason) => { if (reason === 'input') setQ(v); }}
            groupBy={(p) => (p.team ? 'My team' : 'Others')} filterOptions={(x) => x}
            renderOption={(props, p) => (
              <li {...props} key={p.id}><Box><Typography fontWeight={700}>{p.name}</Typography><Typography variant="caption" color="text.secondary">{[p.jobTitle, p.department].filter(Boolean).join(' · ') || ' '}</Typography></Box></li>
            )}
            renderInput={(params) => <TextField {...params} label="For" placeholder={opts?.anyone ? 'Your team, or search anyone' : 'Your team'} />} />
          {team.length > 1 && (
            <FormControlLabel control={<Checkbox checked={wholeTeam} onChange={(e) => setChosen(e.target.checked ? [...new Map([...chosen, ...team].map((p) => [p.id, p])).values()] : chosen.filter((c) => !team.some((t) => t.id === c.id)))} />}
              label={`Whole team (${team.length} people) — each gets their own copy`} />
          )}
          <TextField label="Task" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required inputProps={{ maxLength: 200 }} />
          <TextField label="Details" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} multiline minRows={3} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select label="Priority" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} sx={{ flex: 1 }}>
              {Object.entries(PRIORITY).map(([k, p]) => <MenuItem key={k} value={k}>{p.label}</MenuItem>)}
            </TextField>
            <TextField type="date" label="Due" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
          </Stack>
          <Box>
            <Button component="label" startIcon={<AttachIcon />} variant="outlined">Attach files
              <input hidden type="file" multiple onChange={(e) => setFiles([...files, ...Array.from(e.target.files || [])].slice(0, 5))} />
            </Button>
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
              {files.map((f, i) => <Chip key={`${f.name}${i}`} label={f.name} onDelete={() => setFiles(files.filter((_x, j) => j !== i))} size="small" />)}
            </Stack>
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !form.title.trim() || !chosen.length}>{busy ? 'Saving…' : chosen.length > 1 ? `Give to ${chosen.length} people` : 'Give task'}</Button>
      </DialogActions>
    </Dialog>
  );
}

async function openFile(id, f) {
  const r = await api.get(`/doc-centre/tasks/${id}/files/${f.index}`, { responseType: 'blob', _silent: true });
  const url = URL.createObjectURL(r.data);
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/** The task drawer: facts, progress, actions, files and the comment trail. */
export function TaskPanel({ id, onClose, onChanged }) {
  const { toast } = useToast();
  const [task, setTask] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [comment, setComment] = useState('');
  const [progress, setProgress] = useState(0);
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState(null);

  useEffect(() => {
    setTask(null); setError(''); setComment(''); setNote(''); setEditing(null);
    if (!id) return;
    api.get(`/doc-centre/tasks/${id}`, { _silent: true }).then((r) => { setTask(r.data.data); setProgress(r.data.data.progress); })
      .catch((e) => setError(errorText(e, 'Could not open the task.')));
  }, [id]);

  const run = async (fn, done) => {
    setBusy(true); setError('');
    try { const r = await fn(); setTask(r.data.data); setProgress(r.data.data.progress); onChanged?.(); if (done) toast.success(done); setNote(''); return true; }
    catch (e) { setError(errorText(e, 'That did not work.')); return false; } finally { setBusy(false); }
  };
  const status = (s, extra = {}, done) => run(() => api.post(`/doc-centre/tasks/${id}/status`, { status: s, note: note || undefined, ...extra }, { _silent: true }), done);
  const addFiles = (list) => {
    const body = new FormData();
    Array.from(list).slice(0, 5).forEach((f) => body.append('files', f));
    run(() => api.post(`/doc-centre/tasks/${id}/files`, body, { _silent: true }), 'Files added');
  };

  const can = task?.can || {};
  return (
    <SidePanel open={!!id} onClose={onClose} title={task ? task.number : 'Task'} width={520}
      actions={task && (can.work || can.cancel || can.reopen) ? (
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ width: '100%' }}>
          {can.work && task.status === 'TODO' && <Button variant="outlined" disabled={busy} onClick={() => status('IN_PROGRESS', { progress: Math.max(progress, 10) }, 'Started')}>Start</Button>}
          {can.work && task.status === 'IN_PROGRESS' && progress !== task.progress && <Button variant="outlined" disabled={busy} onClick={() => status('IN_PROGRESS', { progress }, 'Progress saved')}>Save progress</Button>}
          {can.work && <Button variant="contained" color="success" disabled={busy} onClick={() => status('DONE', {}, 'Marked done')}>Mark done</Button>}
          {can.cancel && <Button color="error" disabled={busy} onClick={() => status('CANCELLED', {}, 'Task cancelled')}>Cancel task</Button>}
          {can.reopen && <Button variant="outlined" disabled={busy} onClick={() => status('TODO', {}, 'Reopened')}>Reopen</Button>}
        </Stack>
      ) : null}>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {!task && !error && <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box>}
      {task && (
        <Stack spacing={2}>
          {editing ? (
            <Stack spacing={1.5}>
              <TextField label="Task" value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
              <TextField label="Details" value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} multiline minRows={3} />
              <Stack direction="row" spacing={1.5}>
                <TextField select label="Priority" value={editing.priority} onChange={(e) => setEditing({ ...editing, priority: e.target.value })} sx={{ flex: 1 }}>
                  {Object.entries(PRIORITY).map(([k, p]) => <MenuItem key={k} value={k}>{p.label}</MenuItem>)}
                </TextField>
                <TextField type="date" label="Due" value={editing.dueDate} onChange={(e) => setEditing({ ...editing, dueDate: e.target.value })} InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
              </Stack>
              <Stack direction="row" spacing={1}>
                <Button variant="contained" disabled={busy} onClick={() => run(() => api.patch(`/doc-centre/tasks/${id}`, { ...editing, dueDate: editing.dueDate || null }, { _silent: true }), 'Task changed').then((ok) => ok && setEditing(null))}>Save</Button>
                <Button onClick={() => setEditing(null)}>Cancel</Button>
              </Stack>
            </Stack>
          ) : (
            <Box>
              <Typography sx={{ fontWeight: 900, fontSize: 19, overflowWrap: 'anywhere' }}>{task.title}</Typography>
              <Stack direction="row" spacing={0.75} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
                <TaskStatusPill task={task} /><PriorityPill value={task.priority} /><DuePill task={task} />
              </Stack>
              {task.description && <Typography variant="body2" sx={{ mt: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{task.description}</Typography>}
              {can.edit && <Button size="small" sx={{ mt: 1, px: 0 }} onClick={() => setEditing({ title: task.title, description: task.description || '', priority: task.priority, dueDate: task.dueDate ? new Date(task.dueDate).toISOString().slice(0, 10) : '' })}>Edit task</Button>}
            </Box>
          )}
          <Facts rows={[
            ['For', task.assignee?.name], ['Given by', task.assignedBy?.name], ['Given on', shortDay(task.createdAt)],
            task.completedAt && ['Done on', shortDay(task.completedAt)], task.completedNote && ['Done note', task.completedNote],
          ]} />
          <Box>
            <Stack direction="row" justifyContent="space-between"><Typography variant="body2" fontWeight={800}>Progress</Typography><Typography variant="body2" fontWeight={800}>{can.work ? progress : task.progress}%</Typography></Stack>
            {can.work && task.status !== 'DONE'
              ? <Slider value={progress} step={5} min={0} max={100} onChange={(_e, v) => setProgress(v)} aria-label="Progress" />
              : <LinearProgress variant="determinate" value={task.progress} sx={{ height: 8, borderRadius: 4, mt: 1 }} />}
            {(can.work || can.cancel || can.reopen) && <TextField size="small" fullWidth placeholder="Note with your update (optional)" value={note} onChange={(e) => setNote(e.target.value)} sx={{ mt: 1 }} />}
          </Box>
          <Box>
            <Stack direction="row" alignItems="center" justifyContent="space-between">
              <Typography variant="body2" fontWeight={800}>Files</Typography>
              {(task.assignee?.id && (can.work || can.edit)) && <Button size="small" component="label" startIcon={<AttachIcon />}>Add<input hidden type="file" multiple onChange={(e) => addFiles(e.target.files || [])} /></Button>}
            </Stack>
            {task.attachments.length ? task.attachments.map((f) => (
              <Button key={f.index} size="small" onClick={() => openFile(id, f).catch(() => setError('Could not open the file.'))} sx={{ display: 'block', textAlign: 'left', px: 0.5 }}>{f.name}</Button>
            )) : <Typography variant="body2" color="text.secondary">None</Typography>}
          </Box>
          <Divider />
          <Box>
            <Typography variant="body2" fontWeight={800} sx={{ mb: 1 }}>Activity</Typography>
            <Stack spacing={1.25}>
              {task.comments.map((c) => (
                <Box key={c.id} sx={{ pl: 1.5, borderLeft: 3, borderColor: c.kind === 'COMMENT' ? 'primary.main' : 'divider' }}>
                  <Typography variant="caption" color="text.secondary">{c.by?.name || 'Someone'} · {stamp(c.at)}</Typography>
                  <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontStyle: c.kind === 'COMMENT' ? 'normal' : 'italic' }}>{c.body}</Typography>
                </Box>
              ))}
            </Stack>
            <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
              <TextField size="small" fullWidth placeholder="Write a comment" value={comment} onChange={(e) => setComment(e.target.value)} multiline maxRows={4} />
              <Button variant="outlined" disabled={busy || !comment.trim()} onClick={() => run(() => api.post(`/doc-centre/tasks/${id}/comments`, { body: comment }, { _silent: true })).then((ok) => ok && setComment(''))}>Send</Button>
            </Stack>
          </Box>
        </Stack>
      )}
    </SidePanel>
  );
}
