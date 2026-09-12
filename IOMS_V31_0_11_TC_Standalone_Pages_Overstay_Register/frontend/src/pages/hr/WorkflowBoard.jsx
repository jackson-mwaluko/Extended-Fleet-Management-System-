import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, CardContent, Grid, Typography, Button, Stack, Dialog, DialogTitle,
  DialogContent, DialogActions, TextField, MenuItem, Checkbox, List, ListItem,
  ListItemText, ListItemIcon, LinearProgress, Chip, CircularProgress, Divider,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import { api } from '../../api/client.js';
import { PageHeader, StatusChip, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';

/**
 * Generic workflow board used by both Onboarding and Offboarding.
 * `kind` is the API segment ('onboarding' | 'offboarding').
 */
export default function WorkflowBoard({ kind, title, subtitle, extraCreateFields = null, buildCreatePayload }) {
  const { toast } = useToast();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState(null); // selected workflow (with tasks)
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({});
  const [managers, setManagers] = useState([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { setItems((await api.get(`/hr/${kind}`)).data.data); }
    finally { setLoading(false); }
  }, [kind]);
  useEffect(() => { load(); }, [load]);

  const openWorkflow = async (id) => {
    try { setActive((await api.get(`/hr/${kind}/${id}`)).data.data); }
    catch { toast.error('Could not open workflow'); }
  };

  const openCreate = async () => {
    setForm({ employeeId: '' });
    setCreateOpen(true);
    if (!managers.length) {
      try { setManagers((await api.get('/hr/employees/lookups/managers')).data.data); } catch { /* ignore */ }
    }
  };

  const create = async () => {
    setSaving(true);
    try {
      const payload = buildCreatePayload ? buildCreatePayload(form) : { employeeId: form.employeeId, notes: form.notes };
      await api.post(`/hr/${kind}`, payload, { _silent: true });
      toast.success('Workflow started');
      setCreateOpen(false); load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not start workflow');
    } finally { setSaving(false); }
  };

  const toggleTask = async (task) => {
    const next = task.status === 'COMPLETED' ? 'PENDING' : 'COMPLETED';
    try {
      const { data } = await api.patch(`/hr/${kind}/${active.id}/tasks/${task.id}`, { status: next }, { _silent: true });
      setActive(data.data);
      setItems((list) => list.map((w) => (w.id === data.data.id ? data.data : w)));
    } catch { toast.error('Could not update task'); }
  };

  const progress = (wf) => {
    const done = wf.tasks?.filter((t) => t.status === 'COMPLETED' || t.status === 'SKIPPED').length || 0;
    const total = wf.tasks?.length || 0;
    return total ? Math.round((done / total) * 100) : 0;
  };

  const empName = (e) => (e ? `${e.firstName} ${e.lastName}` : 'Employee');

  return (
    <Box>
      <PageHeader title={title} subtitle={subtitle} action={<Button variant="contained" startIcon={<AddIcon />} onClick={openCreate}>Start {kind}</Button>} />

      <Grid container spacing={2}>
        <Grid item xs={12} md={active ? 5 : 12}>
          <Card>
            <CardContent>
              {loading ? <Box sx={{ display: 'grid', placeItems: 'center', height: 200 }}><CircularProgress /></Box>
                : items.length ? (
                  <List>
                    {items.map((wf) => (
                      <ListItem key={wf.id} button divider selected={active?.id === wf.id} onClick={() => openWorkflow(wf.id)}
                        sx={{ borderRadius: 1 }}>
                        <ListItemText
                          primary={<Stack direction="row" spacing={1} alignItems="center"><span>{empName(wf.employee)}</span><StatusChip value={wf.status} /></Stack>}
                          secondary={<Box sx={{ mt: 0.5 }}><LinearProgress variant="determinate" value={progress(wf)} sx={{ height: 6, borderRadius: 3 }} /><Typography variant="caption" color="text.secondary">{progress(wf)}% complete</Typography></Box>}
                        />
                      </ListItem>
                    ))}
                  </List>
                ) : <EmptyState title={`No ${kind} workflows`} subtitle={`Start a ${kind} workflow to generate its checklist.`} />}
            </CardContent>
          </Card>
        </Grid>

        {active && (
          <Grid item xs={12} md={7}>
            <Card>
              <CardContent>
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <Typography variant="h6">{empName(active.employee)}</Typography>
                  <StatusChip value={active.status} />
                </Stack>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{active.employee?.employeeNo}</Typography>
                <LinearProgress variant="determinate" value={progress(active)} sx={{ height: 8, borderRadius: 4, mb: 2 }} />
                <Divider sx={{ mb: 1 }} />
                <List dense>
                  {active.tasks?.map((t) => (
                    <ListItem key={t.id} disableGutters>
                      <ListItemIcon sx={{ minWidth: 40 }}>
                        <Checkbox edge="start" checked={t.status === 'COMPLETED'} onChange={() => toggleTask(t)} />
                      </ListItemIcon>
                      <ListItemText
                        primary={t.title}
                        secondary={t.status !== 'PENDING' && t.status !== 'COMPLETED' ? t.status : null}
                        sx={{ textDecoration: t.status === 'COMPLETED' ? 'line-through' : 'none', color: t.status === 'COMPLETED' ? 'text.secondary' : 'text.primary' }}
                      />
                    </ListItem>
                  ))}
                </List>
              </CardContent>
            </Card>
          </Grid>
        )}
      </Grid>

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Start {kind} workflow</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField select label="Employee" size="small" value={form.employeeId || ''} onChange={(e) => setForm((f) => ({ ...f, employeeId: e.target.value }))}>
              <MenuItem value=""><em>Select…</em></MenuItem>
              {managers.map((m) => <MenuItem key={m.id} value={m.id}>{m.firstName} {m.lastName} ({m.employeeNo})</MenuItem>)}
            </TextField>
            {extraCreateFields && extraCreateFields(form, setForm)}
            <TextField label="Notes" size="small" multiline minRows={2} value={form.notes || ''} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={create} disabled={saving || !form.employeeId}>{saving ? 'Starting…' : 'Start'}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
