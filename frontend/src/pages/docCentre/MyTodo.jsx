/*
 * My To-Do: tasks given to me (E-Office tasks) and my own to-dos (Notes,
 * type TODO), in one place. Tap a task to update progress, mark it done or
 * comment; tick an own to-do to finish it.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import TeamIcon from '@mui/icons-material/GroupsOutlined';
import {
  Alert, Box, Checkbox, CircularProgress, Grid, IconButton, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import TodoIcon from '@mui/icons-material/ChecklistRounded';
import OpenIcon from '@mui/icons-material/PendingActionsOutlined';
import LateIcon from '@mui/icons-material/AlarmOutlined';
import DoneIcon from '@mui/icons-material/TaskAltRounded';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { api } from '../../api/client.js';
import { ActionButton, PageHero, Paging, PillTabs, Picker, SearchField, StatCard, TableCard, TableScroll } from '../../components/design/index.jsx';
import { DocumentEmpty } from '../../components/docCentre/documentLayout.jsx';
import { errorText } from '../../components/docCentre/docUi.jsx';
import { DuePill, PriorityPill, TaskPanel, TaskStatusPill } from '../../components/docCentre/officeTasks.jsx';

const PAGE = 25;
const STATUS_FILTER = { OPEN: 'Open', OVERDUE: 'Overdue', DONE: 'Done', CANCELLED: 'Cancelled', '': 'All' };

export default function MyTodo() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'tasks';
  const openId = params.get('open');
  const [status, setStatus] = useState('OPEN');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [todos, setTodos] = useState(null);
  const [newTodo, setNewTodo] = useState({ title: '', reminderAt: '' });
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api.get('/doc-centre/tasks', { params: { box: 'mine', status: status || undefined, q: q || undefined, page, pageSize: PAGE }, _silent: true })
      .then((r) => setData(r.data.data)).catch((e) => { setData({ rows: [], total: 0, counts: {} }); setError(errorText(e, 'Could not load your tasks.')); });
  }, [status, q, page]);
  const loadTodos = useCallback(() => {
    api.get('/notes', { params: { type: 'TODO' }, _silent: true }).then((r) => setTodos(r.data.data)).catch(() => setTodos([]));
  }, []);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);
  useEffect(() => { loadTodos(); }, [loadTodos]);

  const setOpen = (id) => { const next = new URLSearchParams(params); if (id) next.set('open', id); else next.delete('open'); setParams(next, { replace: true }); };
  const setTab = (t) => setParams({ tab: t }, { replace: true });

  const addTodo = async () => {
    if (!newTodo.title.trim()) return;
    try {
      await api.post('/notes', { type: 'TODO', title: newTodo.title.trim(), reminderAt: newTodo.reminderAt ? new Date(newTodo.reminderAt).toISOString() : null }, { _silent: true });
      setNewTodo({ title: '', reminderAt: '' }); loadTodos();
    } catch (e) { setError(errorText(e, 'Could not add the to-do.')); }
  };
  const toggleTodo = (n) => api.patch(`/notes/${n.id}`, { isDone: !n.isDone }, { _silent: true }).then(loadTodos).catch((e) => setError(errorText(e, 'Could not update the to-do.')));
  const removeTodo = (n) => api.delete(`/notes/${n.id}`, { _silent: true }).then(loadTodos).catch((e) => setError(errorText(e, 'Could not delete the to-do.')));

  const counts = data?.counts || {};
  const ownOpen = (todos || []).filter((n) => !n.isDone).length;

  return (
    <Stack spacing={2.5}>
      <PageHero icon={TodoIcon} title="My To-Do" subtitle="Tasks given to you and your own to-dos, in one list." art="document"
        actions={<ActionButton startIcon={<TeamIcon />} onClick={() => navigate('/doc-centre/team-tasks')}>Team tasks</ActionButton>} />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={12} sm={4}><StatCard icon={OpenIcon} label="Open tasks" value={counts.open ?? '—'} onClick={() => { setTab('tasks'); setStatus('OPEN'); setPage(1); }} /></Grid>
        <Grid item xs={12} sm={4}><StatCard icon={LateIcon} tone="error" label="Overdue" value={counts.overdue ?? '—'} onClick={() => { setTab('tasks'); setStatus('OVERDUE'); setPage(1); }} /></Grid>
        <Grid item xs={12} sm={4}><StatCard icon={DoneIcon} tone="success" label="Done in 30 days" value={counts.doneLast30Days ?? '—'} onClick={() => { setTab('tasks'); setStatus('DONE'); setPage(1); }} /></Grid>
      </Grid>
      <PillTabs value={tab} onChange={setTab} tabs={[
        { key: 'tasks', label: 'Given to me', count: counts.open ?? null },
        { key: 'own', label: 'My own to-dos', count: todos ? ownOpen : null },
      ]} />

      {tab === 'tasks' ? (
        <TableCard>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ p: 2, pb: 1 }}>
            <SearchField value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search tasks" />
            <Picker label="Status" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={STATUS_FILTER} />
          </Stack>
          {!data ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : !data.rows.length ? (
            <DocumentEmpty icon={TodoIcon} title={status === 'OPEN' ? 'Nothing waiting for you' : 'No tasks here'}>Tasks your manager gives you appear here straight away.</DocumentEmpty>
          ) : (
            <>
              <TableScroll>
                <Table size="small">
                  <TableHead><TableRow><TableCell>Task</TableCell><TableCell>From</TableCell><TableCell>Priority</TableCell><TableCell>Due</TableCell><TableCell>Progress</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                  <TableBody>
                    {data.rows.map((t) => (
                      <TableRow key={t.id} hover onClick={() => setOpen(t.id)} sx={{ cursor: 'pointer' }}>
                        <TableCell sx={{ maxWidth: 340 }}><Typography fontWeight={800} noWrap>{t.title}</Typography><Typography variant="caption" color="text.secondary">{t.number}</Typography></TableCell>
                        <TableCell>{t.assignedBy?.id === t.assignee?.id ? 'Me' : t.assignedBy?.name}</TableCell>
                        <TableCell><PriorityPill value={t.priority} /></TableCell>
                        <TableCell><DuePill task={t} /></TableCell>
                        <TableCell>{t.progress}%</TableCell>
                        <TableCell><TaskStatusPill task={t} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableScroll>
              <Paging page={page} total={data.total} pageSize={PAGE} onChange={setPage} noun="task" />
            </>
          )}
        </TableCard>
      ) : (
        <TableCard sx={{ p: 2 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }}>
            <TextField size="small" fullWidth placeholder="Add a to-do" value={newTodo.title} onChange={(e) => setNewTodo({ ...newTodo, title: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') addTodo(); }} inputProps={{ maxLength: 200 }} />
            <TextField size="small" type="datetime-local" label="Remind me" value={newTodo.reminderAt} onChange={(e) => setNewTodo({ ...newTodo, reminderAt: e.target.value })} InputLabelProps={{ shrink: true }} sx={{ minWidth: 220 }} />
            <ActionButton onClick={addTodo} disabled={!newTodo.title.trim()}>Add</ActionButton>
          </Stack>
          {!todos ? <Box sx={{ py: 4, textAlign: 'center' }}><CircularProgress /></Box> : !todos.length ? (
            <DocumentEmpty icon={TodoIcon} title="No to-dos of your own">Add things you want to remember. Only you see them.</DocumentEmpty>
          ) : (
            <Stack divider={<Box sx={{ borderTop: 1, borderColor: 'divider' }} />}>
              {[...todos].sort((a, b) => Number(a.isDone) - Number(b.isDone)).map((n) => (
                <Stack key={n.id} direction="row" alignItems="center" spacing={1} sx={{ py: 0.5 }}>
                  <Checkbox checked={n.isDone} onChange={() => toggleTodo(n)} inputProps={{ 'aria-label': `Done: ${n.title}` }} />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography fontWeight={700} sx={{ textDecoration: n.isDone ? 'line-through' : 'none', color: n.isDone ? 'text.secondary' : 'text.primary', overflowWrap: 'anywhere' }}>{n.title}</Typography>
                    {n.reminderAt && <Typography variant="caption" color="text.secondary">Reminder {new Date(n.reminderAt).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</Typography>}
                  </Box>
                  <IconButton aria-label="Delete" onClick={() => removeTodo(n)}><DeleteIcon fontSize="small" /></IconButton>
                </Stack>
              ))}
            </Stack>
          )}
        </TableCard>
      )}
      <TaskPanel id={openId} onClose={() => setOpen(null)} onChanged={load} />
    </Stack>
  );
}
