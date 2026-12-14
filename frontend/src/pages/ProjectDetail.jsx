import { useEffect, useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  Box, Card, CardContent, Grid, Typography, Stack, Button, IconButton, Chip, DialogContent, TextField, MenuItem, Checkbox, List, ListItem, ListItemText, LinearProgress, Skeleton, Avatar, Tooltip,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../components/common/ModernDialog.jsx';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import FlagIcon from '@mui/icons-material/OutlinedFlag';
import { api } from '../api/client.js';
import { AppDatePicker } from '../components/common/DatePickers.jsx';
import { StatusChip } from '../components/common/ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { IctPageHeader, ictPageSx, ictActionBtnSx } from './ict/_ui.jsx';
import AccountTreeIcon from '@mui/icons-material/AccountTreeOutlined';

const COLUMNS = [
  { key: 'TODO', label: 'To Do' },
  { key: 'IN_PROGRESS', label: 'In Progress' },
  { key: 'REVIEW', label: 'Review' },
  { key: 'DONE', label: 'Done' },
];
const NEXT = { TODO: 'IN_PROGRESS', IN_PROGRESS: 'REVIEW', REVIEW: 'DONE', DONE: 'TODO' };

export default function ProjectDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { hasRole } = useAuth();
  const { toast } = useToast();
  const canManage = hasRole('ICT_TECHNICIAN');
  const canDelete = hasRole('ICT_ADMIN');
  const [confirmDel, setConfirmDel] = useState(false);

  const deleteProject = async () => {
    try { await api.delete(`/projects/${id}`); toast.success('Project deleted'); navigate('/projects'); }
    catch { setConfirmDel(false); }
  };

  const [project, setProject] = useState(null);
  const [loading, setLoading] = useState(true);
  const [users, setUsers] = useState([]);
  const [taskOpen, setTaskOpen] = useState(false);
  const [milestoneOpen, setMilestoneOpen] = useState(false);
  const [task, setTask] = useState({ title: '', assigneeId: '', dueDate: '' });
  const [milestone, setMilestone] = useState({ title: '', dueDate: '' });

  const load = useCallback(async () => {
    const { data } = await api.get(`/projects/${id}`);
    setProject(data.data);
    setLoading(false);
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const openTask = async () => {
    if (!users.length) { const { data } = await api.get('/users', { params: { limit: 100 } }); setUsers(data.data); }
    setTask({ title: '', assigneeId: '', dueDate: '' });
    setTaskOpen(true);
  };

  const addTask = async () => { await api.post(`/projects/${id}/tasks`, { ...task, assigneeId: task.assigneeId || undefined }); setTaskOpen(false); load(); };
  const moveTask = async (t) => { await api.patch(`/tasks/${t.id}`, { status: NEXT[t.status] }); load(); };
  const addMilestone = async () => { await api.post(`/projects/${id}/milestones`, milestone); setMilestoneOpen(false); setMilestone({ title: '', dueDate: '' }); load(); };
  const toggleMilestone = async (m) => { await api.patch(`/milestones/${m.id}`, { completed: !m.completed }); load(); };

  if (loading || !project) return <Skeleton variant="rounded" height={400} />;

  return (
    <Box sx={ictPageSx}>
      <IctPageHeader
        icon={AccountTreeIcon}
        title={project.name}
        subtitle={`${project.code || 'No code'}${project.lead ? ` · Lead: ${project.lead.firstName} ${project.lead.lastName}` : ''}`}
        action={(
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <StatusChip value={project.status} />
            <Button variant="outlined" startIcon={<ArrowBackIcon />} onClick={() => navigate('/projects')} sx={ictActionBtnSx}>All projects</Button>
            {canManage && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={openTask} sx={ictActionBtnSx}>Add Task</Button>}
            {canDelete && <Button color="error" variant="outlined" startIcon={<DeleteIcon />} onClick={() => setConfirmDel(true)} sx={ictActionBtnSx}>Delete</Button>}
          </Stack>
        )}
      />

      <Card sx={{ mb: 2.5 }}>
        <CardContent>
          <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
            <Typography variant="subtitle2">Overall progress</Typography>
            <Typography variant="subtitle2" fontWeight={700}>{project.progress}%</Typography>
          </Stack>
          <LinearProgress variant="determinate" value={project.progress} sx={{ height: 10, borderRadius: 5 }} />
        </CardContent>
      </Card>

      <Grid container spacing={2.5}>
        {/* Kanban board */}
        <Grid item xs={12} md={9}>
          <Grid container spacing={2}>
            {COLUMNS.map((col) => (
              <Grid item xs={12} sm={6} md={3} key={col.key}>
                <Box sx={{ bgcolor: 'action.hover', borderRadius: 2, p: 1.5, minHeight: 360 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                    <Typography variant="subtitle2">{col.label}</Typography>
                    <Chip size="small" label={(project.board[col.key] || []).length} />
                  </Stack>
                  <Stack spacing={1}>
                    {(project.board[col.key] || []).map((t) => (
                      <Card key={t.id} variant="outlined" sx={{ cursor: canManage ? 'pointer' : 'default' }}
                        onClick={() => canManage && moveTask(t)}>
                        <CardContent sx={{ p: 1.5, '&:last-child': { pb: 1.5 } }}>
                          <Typography variant="body2" fontWeight={600}>{t.title}</Typography>
                          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 1 }}>
                            {t.assignee ? (
                              <Tooltip title={`${t.assignee.firstName} ${t.assignee.lastName}`}>
                                <Avatar sx={{ width: 24, height: 24, fontSize: 11, bgcolor: 'primary.main' }}>
                                  {t.assignee.firstName[0]}{t.assignee.lastName[0]}
                                </Avatar>
                              </Tooltip>
                            ) : <Box />}
                            {t.dueDate && <Typography variant="caption" color="text.secondary">{new Date(t.dueDate).toLocaleDateString()}</Typography>}
                          </Stack>
                        </CardContent>
                      </Card>
                    ))}
                  </Stack>
                </Box>
              </Grid>
            ))}
          </Grid>
          {canManage && <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>Tip: click a card to advance it to the next column.</Typography>}
        </Grid>

        {/* Milestones */}
        <Grid item xs={12} md={3}>
          <Card>
            <CardContent>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Typography variant="subtitle2">Milestones</Typography>
                {canManage && <IconButton size="small" onClick={() => setMilestoneOpen(true)}><AddIcon fontSize="small" /></IconButton>}
              </Stack>
              <List dense>
                {project.milestones.length === 0 && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>No milestones yet.</Typography>}
                {project.milestones.map((m) => (
                  <ListItem key={m.id} disableGutters
                    secondaryAction={<Checkbox edge="end" checked={m.completed} disabled={!canManage} onChange={() => toggleMilestone(m)} />}>
                    <FlagIcon fontSize="small" sx={{ mr: 1, color: m.completed ? 'success.main' : 'text.secondary' }} />
                    <ListItemText
                      primary={<Typography variant="body2" sx={{ textDecoration: m.completed ? 'line-through' : 'none' }}>{m.title}</Typography>}
                      secondary={m.dueDate ? new Date(m.dueDate).toLocaleDateString() : null}
                    />
                  </ListItem>
                ))}
              </List>
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      {/* Add task */}
      <Dialog open={taskOpen} onClose={() => setTaskOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Add Task</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Title" value={task.title} onChange={(e) => setTask({ ...task, title: e.target.value })} required />
            <TextField select label="Assignee" value={task.assigneeId} onChange={(e) => setTask({ ...task, assigneeId: e.target.value })}>
              <MenuItem value="">Unassigned</MenuItem>
              {users.map((u) => <MenuItem key={u.id} value={u.id}>{u.firstName} {u.lastName}</MenuItem>)}
            </TextField>
            <AppDatePicker label="Due date" value={task.dueDate} onChange={(v) => setTask({ ...task, dueDate: v })} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setTaskOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={addTask} disabled={!task.title}>Add</Button>
        </DialogActions>
      </Dialog>

      {/* Add milestone */}
      <Dialog open={milestoneOpen} onClose={() => setMilestoneOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Add Milestone</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Title" value={milestone.title} onChange={(e) => setMilestone({ ...milestone, title: e.target.value })} required />
            <AppDatePicker label="Due date" value={milestone.dueDate} onChange={(v) => setMilestone({ ...milestone, dueDate: v })} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setMilestoneOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={addMilestone} disabled={!milestone.title}>Add</Button>
        </DialogActions>
      </Dialog>
      <Dialog open={confirmDel} onClose={() => setConfirmDel(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Delete project?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">This permanently removes <b>{project.name}</b> with all its tasks and milestones. This action is logged.</Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setConfirmDel(false)}>Cancel</Button>
          <Button variant="contained" color="error" onClick={deleteProject}>Delete</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
