/*
 * Team Tasks: a manager gives tasks to their team and follows them — each
 * person's load (open, overdue, done), then every task as a board (To do,
 * In progress, Done) or a list. Tap a task to see its progress and comments.
 */
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Avatar, Box, Card, CircularProgress, Grid, LinearProgress, Stack, Table, TableBody, TableCell, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import TeamIcon from '@mui/icons-material/Groups2Outlined';
import AddIcon from '@mui/icons-material/AddRounded';
import BoardIcon from '@mui/icons-material/ViewKanbanOutlined';
import ListIcon from '@mui/icons-material/ViewListOutlined';
import { api } from '../../api/client.js';
import { ActionButton, PageHero, PillTabs, Picker, SearchField, TableCard, TableScroll } from '../../components/design/index.jsx';
import { DocumentEmpty } from '../../components/docCentre/documentLayout.jsx';
import { errorText } from '../../components/docCentre/docUi.jsx';
import { AssignTaskDialog, DuePill, PriorityPill, TaskPanel, TaskStatusPill } from '../../components/docCentre/officeTasks.jsx';

const initials = (n) => String(n || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
const COLUMNS = [['TODO', 'To do'], ['IN_PROGRESS', 'In progress'], ['DONE', 'Done']];

function TaskCard({ t, onOpen }) {
  return (
    <Card variant="outlined" onClick={() => onOpen(t.id)} sx={{ p: 1.5, borderRadius: '14px', cursor: 'pointer', '&:hover': { borderColor: 'primary.main' } }}>
      <Typography fontWeight={800} sx={{ overflowWrap: 'anywhere' }}>{t.title}</Typography>
      <Stack direction="row" alignItems="center" spacing={0.75} sx={{ mt: 0.75 }}>
        <Avatar sx={{ width: 22, height: 22, fontSize: 11 }}>{initials(t.assignee?.name)}</Avatar>
        <Typography variant="caption" color="text.secondary" noWrap>{t.assignee?.name}</Typography>
      </Stack>
      <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
        <PriorityPill value={t.priority} /><DuePill task={t} />
      </Stack>
      {t.status === 'IN_PROGRESS' && <LinearProgress variant="determinate" value={t.progress} sx={{ mt: 1, height: 6, borderRadius: 3 }} />}
    </Card>
  );
}

export default function TeamTasks() {
  const [params, setParams] = useSearchParams();
  const openId = params.get('open');
  const [view, setView] = useState('board');
  const [box, setBox] = useState('team');
  const [person, setPerson] = useState('');
  const [q, setQ] = useState('');
  const [load, setLoad] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [assigning, setAssigning] = useState(params.get('new') === '1');

  const refresh = useCallback(() => {
    api.get('/doc-centre/tasks/team-load', { _silent: true }).then((r) => setLoad(r.data.data)).catch(() => setLoad([]));
    api.get('/doc-centre/tasks', { params: { box, assigneeId: person || undefined, q: q || undefined, pageSize: 200 }, _silent: true })
      .then((r) => setData(r.data.data)).catch((e) => { setData({ rows: [], counts: {} }); setError(errorText(e, 'Could not load the team tasks.')); });
  }, [box, person, q]);
  useEffect(() => { const t = setTimeout(refresh, q ? 300 : 0); return () => clearTimeout(t); }, [refresh, q]);
  const setOpen = (id) => { const next = new URLSearchParams(params); if (id) next.set('open', id); else next.delete('open'); setParams(next, { replace: true }); };

  const rows = (data?.rows || []).filter((t) => t.status !== 'CANCELLED' || view === 'list');
  const people = Object.fromEntries([['', 'Everyone'], ...(load || []).map((r) => [r.person.id, r.person.name])]);

  return (
    <Stack spacing={2.5}>
      <PageHero icon={TeamIcon} title="Team Tasks" subtitle="Give work to your team and see where every task stands." art="chart"
        actions={<ActionButton startIcon={<AddIcon />} onClick={() => setAssigning(true)}>Give a task</ActionButton>} />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}

      {load === null ? null : load.length ? (
        <Grid container spacing={1.5}>
          {load.map((r) => (
            <Grid item xs={12} sm={6} md={4} lg={3} key={r.person.id}>
              <Card variant="outlined" onClick={() => setPerson(person === r.person.id ? '' : r.person.id)}
                sx={(theme) => ({ p: 1.5, borderRadius: '16px', cursor: 'pointer', borderColor: person === r.person.id ? 'primary.main' : 'divider', bgcolor: person === r.person.id ? alpha(theme.palette.primary.main, 0.06) : 'background.paper' })}>
                <Stack direction="row" spacing={1.25} alignItems="center">
                  <Avatar sx={{ width: 36, height: 36, fontSize: 14 }}>{initials(r.person.name)}</Avatar>
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography fontWeight={800} noWrap>{r.person.name}</Typography>
                    <Typography variant="caption" color="text.secondary" noWrap display="block">{r.person.jobTitle || r.person.department || ' '}</Typography>
                  </Box>
                </Stack>
                <Stack direction="row" spacing={2} sx={{ mt: 1 }}>
                  <Typography variant="body2"><b>{r.open}</b> open</Typography>
                  <Typography variant="body2" color={r.overdue ? 'error.main' : 'text.secondary'}><b>{r.overdue}</b> overdue</Typography>
                  <Typography variant="body2" color="text.secondary"><b>{r.doneLast30Days}</b> done</Typography>
                </Stack>
              </Card>
            </Grid>
          ))}
        </Grid>
      ) : (
        <Alert severity="info">Your team is the people you are line manager of, the staff of departments you manage, and the officers, assistants and interns of your department. Nobody is linked to you yet: HR sets line managers on each employee.</Alert>
      )}

      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
        <PillTabs value={box} onChange={setBox} tabs={[{ key: 'team', label: 'My team', count: data && box === 'team' ? data.counts.open : null }, { key: 'assigned', label: 'Given by me' }]} />
        <Box sx={{ flex: 1 }} />
        <SearchField value={q} onChange={setQ} placeholder="Search tasks" sx={{ maxWidth: 320 }} />
        <Picker label="Person" value={person} onChange={setPerson} options={people} />
        <ToggleButtonGroup size="small" exclusive value={view} onChange={(_e, v) => v && setView(v)}>
          <ToggleButton value="board" aria-label="Board"><BoardIcon fontSize="small" /></ToggleButton>
          <ToggleButton value="list" aria-label="List"><ListIcon fontSize="small" /></ToggleButton>
        </ToggleButtonGroup>
      </Stack>

      {!data ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : !rows.length ? (
        <TableCard><DocumentEmpty icon={TeamIcon} title="No tasks yet">Give a task and it appears in that person’s My To-Do at once.</DocumentEmpty></TableCard>
      ) : view === 'board' ? (
        <Grid container spacing={2}>
          {COLUMNS.map(([key, label]) => {
            const col = rows.filter((t) => t.status === key);
            return (
              <Grid item xs={12} md={4} key={key}>
                <Box sx={{ p: 1.5, borderRadius: '18px', bgcolor: 'action.hover', minHeight: 160 }}>
                  <Typography fontWeight={900} sx={{ mb: 1.25 }}>{label} <Typography component="span" color="text.secondary" fontWeight={700}>{col.length}</Typography></Typography>
                  <Stack spacing={1}>{col.map((t) => <TaskCard key={t.id} t={t} onOpen={setOpen} />)}</Stack>
                </Box>
              </Grid>
            );
          })}
        </Grid>
      ) : (
        <TableCard>
          <TableScroll>
            <Table size="small">
              <TableHead><TableRow><TableCell>Task</TableCell><TableCell>For</TableCell><TableCell>Priority</TableCell><TableCell>Due</TableCell><TableCell>Progress</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
              <TableBody>
                {rows.map((t) => (
                  <TableRow key={t.id} hover onClick={() => setOpen(t.id)} sx={{ cursor: 'pointer' }}>
                    <TableCell sx={{ maxWidth: 320 }}><Typography fontWeight={800} noWrap>{t.title}</Typography><Typography variant="caption" color="text.secondary">{t.number}</Typography></TableCell>
                    <TableCell>{t.assignee?.name}</TableCell>
                    <TableCell><PriorityPill value={t.priority} /></TableCell>
                    <TableCell><DuePill task={t} /></TableCell>
                    <TableCell>{t.progress}%</TableCell>
                    <TableCell><TaskStatusPill task={t} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableScroll>
        </TableCard>
      )}
      <TaskPanel id={openId} onClose={() => setOpen(null)} onChanged={refresh} />
      <AssignTaskDialog open={assigning} onClose={() => setAssigning(false)} onDone={refresh} />
    </Stack>
  );
}
