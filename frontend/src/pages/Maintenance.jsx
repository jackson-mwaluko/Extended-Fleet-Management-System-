import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, Button, Stack, DialogContent, TextField, MenuItem, Grid,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../components/common/ModernDialog.jsx';
import { DataGrid } from '@mui/x-data-grid';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/EditOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { IconButton, Tooltip, Typography } from '@mui/material';
import EventRepeatIcon from '@mui/icons-material/EventRepeat';
import { api } from '../api/client.js';
import { AppDatePicker } from '../components/common/DatePickers.jsx';
import { StatusChip } from '../components/common/ui.jsx';
import { IctPageHeader, ictPageSx } from './ict/_ui.jsx';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

const FREQS = ['ONE_TIME', 'DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'SEMI_ANNUAL', 'ANNUAL'];

export default function Maintenance() {
  const { hasRole } = useAuth();
  const { toast } = useToast();
  const canManage = hasRole('ICT_TECHNICIAN');
  const canDelete = hasRole('ICT_ADMIN');
  const [confirmDel, setConfirmDel] = useState(null);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [completeItem, setCompleteItem] = useState(null);
  const [form, setForm] = useState({});
  const [outcome, setOutcome] = useState({ outcome: 'Completed', notes: '' });
  const [assets, setAssets] = useState([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/maintenance', { params: { status: statusFilter || undefined } });
      setRows(data.data);
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);
  useEffect(() => { load(); }, [load]);

  const runCheck = async () => { await api.post('/maintenance/run-check'); load(); };

  const openCreate = async () => {
    const { data } = await api.get('/assets', { params: { limit: 100 } });
    setAssets(data.data);
    setForm({ title: '', description: '', assetId: '', frequency: 'MONTHLY', scheduledDate: new Date().toISOString().slice(0, 10) });
    setCreateOpen(true);
  };
  const openEdit = async (row) => {
    const { data } = await api.get('/assets', { params: { limit: 100 } });
    setAssets(data.data);
    setForm({ id: row.id, title: row.title, description: row.description || '', assetId: row.assetId || '', frequency: row.frequency, scheduledDate: new Date(row.scheduledDate).toISOString().slice(0, 10) });
    setCreateOpen(true);
  };
  const create = async () => {
    setSaving(true);
    try {
      if (form.id) {
        const { id, ...payload } = form;
        await api.patch(`/maintenance/${id}`, { ...payload, assetId: payload.assetId || null }, { _silent: true });
        toast.success('Task updated');
      } else {
        await api.post('/maintenance', { ...form, assetId: form.assetId || undefined }, { _silent: true });
        toast.success('Maintenance scheduled');
      }
      setCreateOpen(false); load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save task');
    } finally { setSaving(false); }
  };
  const doDelete = async () => {
    try { await api.delete(`/maintenance/${confirmDel.id}`); toast.success('Task deleted'); setConfirmDel(null); load(); }
    catch { setConfirmDel(null); }
  };

  const complete = async () => {
    setSaving(true);
    try { await api.post(`/maintenance/${completeItem.id}/complete`, outcome); setCompleteItem(null); load(); }
    finally { setSaving(false); }
  };

  const columns = [
    { field: 'title', headerName: 'Task', flex: 1, minWidth: 200 },
    { field: 'asset', headerName: 'Asset', width: 160, valueGetter: (v) => v?.name || '—' },
    { field: 'frequency', headerName: 'Frequency', width: 130, renderCell: (p) => <StatusChip value={p.value} /> },
    { field: 'scheduledDate', headerName: 'Scheduled', width: 130, valueFormatter: (v) => new Date(v).toLocaleDateString() },
    { field: 'status', headerName: 'Status', width: 140, renderCell: (p) => <StatusChip value={p.value} /> },
    ...(canManage ? [{
      field: 'actions', headerName: '', width: 190, sortable: false,
      renderCell: (p) => (
        <Stack direction="row" alignItems="center">
          {(p.row.status !== 'COMPLETED' && p.row.status !== 'CANCELLED') &&
            <Button size="small" onClick={() => { setOutcome({ outcome: 'Completed', notes: '' }); setCompleteItem(p.row); }}>Complete</Button>}
          <Tooltip title="Edit"><IconButton size="small" onClick={() => openEdit(p.row)}><EditIcon fontSize="small" /></IconButton></Tooltip>
          {canDelete && <Tooltip title="Delete"><IconButton size="small" color="error" onClick={() => setConfirmDel(p.row)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>}
        </Stack>
      ),
    }] : []),
  ];

  return (
    <Box sx={ictPageSx}>
      <IctPageHeader
        icon={BuildIcon}
        title="Preventive Maintenance"
        subtitle="Recurring maintenance with reminders: completing a recurring task schedules the next one"
        action={canManage && (
          <Stack direction="row" spacing={1}>
            <Button variant="outlined" startIcon={<EventRepeatIcon />} onClick={runCheck}>Run reminder check</Button>
            <Button variant="contained" startIcon={<AddIcon />} onClick={openCreate}>Schedule</Button>
          </Stack>
        )}
      />

      <Card sx={{ p: 2, mb: 2 }}>
        <TextField select size="small" label="Status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} sx={{ minWidth: 200 }}>
          <MenuItem value="">All</MenuItem>
          {['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'OVERDUE', 'CANCELLED'].map((s) => <MenuItem key={s} value={s}>{s.replace('_', ' ')}</MenuItem>)}
        </TextField>
      </Card>

      <Card sx={{ height: 600 }}>
        <DataGrid rows={rows} columns={columns} loading={loading} disableRowSelectionOnClick
          pageSizeOptions={[10, 25, 50]} initialState={{ pagination: { paginationModel: { pageSize: 25 } } }} sx={{ border: 0 }} />
      </Card>

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{form.id ? `Edit — ${form.title}` : 'Schedule Maintenance'}</DialogTitle>
        <DialogContent>
          <Grid container spacing={2} sx={{ mt: 0 }}>
            <Grid item xs={12}><TextField label="Title" fullWidth value={form.title || ''} onChange={(e) => setForm({ ...form, title: e.target.value })} required /></Grid>
            <Grid item xs={12}><TextField label="Description" fullWidth multiline rows={2} value={form.description || ''} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Grid>
            <Grid item xs={6}>
              <TextField select label="Asset (optional)" fullWidth value={form.assetId || ''} onChange={(e) => setForm({ ...form, assetId: e.target.value })}>
                <MenuItem value="">None</MenuItem>
                {assets.map((a) => <MenuItem key={a.id} value={a.id}>{a.serialNumber} · {a.name}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid item xs={6}>
              <TextField select label="Frequency" fullWidth value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })}>
                {FREQS.map((f) => <MenuItem key={f} value={f}>{f.replace('_', ' ')}</MenuItem>)}
              </TextField>
            </Grid>
            <Grid item xs={6}><AppDatePicker label="Scheduled date" value={form.scheduledDate} onChange={(v) => setForm({ ...form, scheduledDate: v })} /></Grid>
          </Grid>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setCreateOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={create} disabled={saving || !form.title}>{form.id ? 'Save' : 'Schedule'}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!completeItem} onClose={() => setCompleteItem(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Complete — {completeItem?.title}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Outcome" value={outcome.outcome} onChange={(e) => setOutcome({ ...outcome, outcome: e.target.value })} />
            <TextField label="Notes" multiline rows={3} value={outcome.notes} onChange={(e) => setOutcome({ ...outcome, notes: e.target.value })} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setCompleteItem(null)}>Cancel</Button>
          <Button variant="contained" onClick={complete} disabled={saving}>Mark complete</Button>
        </DialogActions>
      </Dialog>
      <Dialog open={!!confirmDel} onClose={() => setConfirmDel(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Delete task?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">This permanently removes <b>{confirmDel?.title}</b> and its logs. This action is logged.</Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setConfirmDel(null)}>Cancel</Button>
          <Button variant="contained" color="error" onClick={doDelete}>Delete</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
