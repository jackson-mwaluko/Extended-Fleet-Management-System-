import { useCallback, useEffect, useState } from 'react';
import { Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Grid, MenuItem, Stack, TextField, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/AddOutlined';
import AutorenewIcon from '@mui/icons-material/AutorenewOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { SheqShell, SheqQueueTabs, SheqDeskTable, sheqChipSx, sheqDialogTitleSx } from './_ui.jsx';

export default function SheqInspections() {
  const { toast } = useToast();
  const [tab, setTab] = useState('schedules');
  const [schedules, setSchedules] = useState([]);
  const [inspections, setInspections] = useState([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', inspectionType: 'Workshop safety inspection', frequency: 'WEEKLY', nextDueAt: '', location: '' });

  const load = useCallback(() => Promise.all([
    api.get('/sheq/inspection-schedules').then((a) => setSchedules(a.data.data || [])).catch(() => setSchedules([])),
    api.get('/sheq/inspections').then((b) => setInspections(b.data.data || [])).catch(() => setInspections([])),
  ]), []);

  useEffect(() => { load(); }, [load]);

  const save = async () => {
    try { await api.post('/sheq/inspection-schedules', form, { _silent: true }); toast.success('Schedule created'); setOpen(false); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not save schedule'); }
  };

  const run = async () => {
    try { const r = await api.post('/sheq/inspection-schedules/run', {}, { _silent: true }); toast.success(`${r.data.data.generated} generated`); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Run failed'); }
  };

  const tabs = [
    { key: 'schedules', label: 'Schedules', count: schedules.length },
    { key: 'records', label: 'Records', count: inspections.length },
  ];

  return (
    <SheqShell
      icon={FactCheckIcon}
      title="Inspections"
      action={(
        <Stack direction="row" spacing={0.75}>
          <Button size="small" variant="outlined" startIcon={<AutorenewIcon />} onClick={run}>Generate Due</Button>
          <Button size="small" variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setOpen(true)}>New Schedule</Button>
        </Stack>
      )}
    >
      <Card sx={{ overflow: 'hidden', borderRadius: 2 }}>
        <SheqQueueTabs tabs={tabs} value={tab} onChange={setTab} />

        {tab === 'schedules' && (
          !schedules.length ? <Box sx={{ p: 3 }}><EmptyState title="No schedules" subtitle="" /></Box> : (
            <SheqDeskTable
              headers={['Schedule', 'Type', 'Location', 'Frequency', 'Next Due', 'Status']}
              columnWidths={['22%', '18%', '16%', '12%', '18%', '10%']}
              rows={schedules}
              maxHeight={560}
              renderRow={(s) => [
                <Typography variant="body2" fontWeight={800} noWrap sx={{ fontSize: 13 }}>{s.name}</Typography>,
                <Typography variant="caption">{s.inspectionType}</Typography>,
                <Typography variant="caption" noWrap display="block">{s.location || '—'}</Typography>,
                <Typography variant="caption">{pretty(s.frequency)}</Typography>,
                <Typography variant="caption" fontWeight={700} color={new Date(s.nextDueAt) < new Date() ? 'error.main' : 'text.secondary'}>{new Date(s.nextDueAt).toLocaleString()}</Typography>,
                <Chip size="small" label={s.isActive ? 'Active' : 'Inactive'} sx={sheqChipSx(s.isActive ? 'success' : 'default')} />,
              ]}
            />
          )
        )}

        {tab === 'records' && (
          !inspections.length ? <Box sx={{ p: 3 }}><EmptyState title="No records" subtitle="" /></Box> : (
            <SheqDeskTable
              headers={['Number', 'Type', 'Location', 'Scheduled', 'Score', 'Failed', 'Status']}
              columnWidths={['12%', '16%', '14%', '14%', '10%', '10%', '12%']}
              rows={inspections}
              maxHeight={560}
              renderRow={(i) => [
                <Typography variant="body2" fontWeight={800} sx={{ fontSize: 13 }}>{i.inspectionNumber}</Typography>,
                <Typography variant="caption">{i.inspectionType}</Typography>,
                <Typography variant="caption" noWrap display="block">{i.location || '—'}</Typography>,
                <Typography variant="caption">{i.scheduledFor ? new Date(i.scheduledFor).toLocaleDateString() : '—'}</Typography>,
                <Typography variant="body2" fontWeight={700}>{i.score == null ? '—' : `${i.score}%`}</Typography>,
                <Chip size="small" label={i.failCount || 0} sx={sheqChipSx(i.failCount ? 'error' : 'default')} />,
                <Chip size="small" label={pretty(i.status)} sx={sheqChipSx('default')} />,
              ]}
            />
          )
        )}
      </Card>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: 2 } }}>
        <DialogTitle sx={sheqDialogTitleSx}>New Schedule</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2} sx={{ pt: 0.5 }}>
            <Grid item xs={12}><TextField fullWidth size="small" label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Type" value={form.inspectionType} onChange={(e) => setForm({ ...form, inspectionType: e.target.value })} /></Grid>
            <Grid item xs={12} sm={6}><TextField select fullWidth size="small" label="Frequency" value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })}>{['DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'SEMI_ANNUAL', 'ANNUAL'].map((v) => <MenuItem key={v} value={v}>{pretty(v)}</MenuItem>)}</TextField></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="datetime-local" InputLabelProps={{ shrink: true }} label="Next due" value={form.nextDueAt} onChange={(e) => setForm({ ...form, nextDueAt: e.target.value })} /></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Location" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></Grid>
          </Grid>
        </DialogContent>
        <DialogActions sx={{ px: 2, py: 1 }}><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="contained" disableElevation onClick={save} disabled={!form.name || !form.inspectionType || !form.nextDueAt}>Create</Button></DialogActions>
      </Dialog>
    </SheqShell>
  );
}
