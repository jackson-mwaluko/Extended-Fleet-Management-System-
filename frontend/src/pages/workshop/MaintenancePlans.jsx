import { useEffect, useState, useCallback } from 'react';
import {
  Box, Chip, Button, Typography, Stack,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import PlayArrowIcon from '@mui/icons-material/PlayArrowOutlined';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonthOutlined';
import { useAuth } from '../../context/AuthContext.jsx';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { SearchableTruckSelect } from '../../components/fleet/SearchableTruckSelect.jsx';
import { WorkshopShell, WorkshopSection, WorkshopRegisterTable, workshopDialogTitleSx } from './_ui.jsx';

const dueColor = (s) => ({ OK: 'success', DUE_SOON: 'info', DUE: 'warning', OVERDUE: 'error' }[s] || 'default');
const TASK_TYPES = ['OIL', 'BRAKES', 'TYRES', 'FILTER', 'INSPECTION', 'OTHER'];

export default function MaintenancePlans() {
  const { toast } = useToast();
  const { user } = useAuth();
  const canManage = ['SUPER_ADMIN', 'ICT_ADMIN', 'DEPARTMENT_MANAGER', 'WORKSHOP_MANAGER'].includes(user?.role);
  const [rows, setRows] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ taskType: 'OIL' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [plansRes, vehiclesRes] = await Promise.all([
        api.get('/workshop/maintenance/plans'),
        api.get('/fleet/vehicles', { _silent: true }).catch(() => ({ data: { data: [] } })),
      ]);
      setRows(plansRes.data.data || []);
      setVehicles(vehiclesRes.data.data || []);
    } catch { setRows([]); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    if (!form.vehicleId || !form.taskName) { toast.error('Vehicle and task name are required'); return; }
    if (!form.intervalKm && !form.intervalDays) { toast.error('Set an interval in km and/or days'); return; }
    try { await api.post('/workshop/maintenance/plans', form, { _silent: true }); toast.success('Plan created'); setOpen(false); setForm({ taskType: 'OIL' }); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };
  const runScan = async () => {
    try { const { data } = await api.post('/workshop/maintenance/run', {}, { _silent: true }); toast.success(`${data.data.due} due · ${data.data.raised} job card(s) raised`); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };
  const complete = async (id) => {
    try { await api.post(`/workshop/maintenance/plans/${id}/complete`, {}, { _silent: true }); toast.success('Service recorded'); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };

  return (
    <WorkshopShell
      icon={CalendarMonthIcon}
      title="Preventive Maintenance"
      subtitle="Service plans by mileage and time."
      action={canManage && (
        <Stack direction="row" spacing={1}>
          <Button variant="outlined" startIcon={<PlayArrowIcon />} onClick={runScan}>Run due scan</Button>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setForm({ taskType: 'OIL' }); setOpen(true); }}>Add plan</Button>
        </Stack>
      )}
    >
      <WorkshopSection title={`Plans (${rows.length})`} dense>
        {!loading && !rows.length ? (
          <Box sx={{ p: 3 }}><EmptyState title="No maintenance plans" subtitle="Add a service plan for a vehicle." /></Box>
        ) : (
          <WorkshopRegisterTable
            headers={['Vehicle', 'Task', 'Interval', 'Status', 'Detail', 'Action']}
            rows={rows}
            maxHeight={560}
            renderRow={(p) => [
              p.vehicle?.registrationNumber || p.vehicleId,
              p.taskName,
              [p.intervalKm ? `${p.intervalKm.toLocaleString()} km` : null, p.intervalDays ? `${p.intervalDays} d` : null].filter(Boolean).join(' / '),
              <Chip size="small" color={dueColor(p.due?.status)} label={pretty(p.due?.status || 'OK')} />,
              <Typography variant="caption" color="text.secondary">{(p.due?.reasons || []).join('; ') || '—'}</Typography>,
              canManage && <Button size="small" onClick={() => complete(p.id)}>Mark serviced</Button>,
            ]}
          />
        )}
      </WorkshopSection>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
        <DialogTitle sx={workshopDialogTitleSx}>Add maintenance plan</DialogTitle>
        <DialogContent dividers><Stack spacing={2} sx={{ mt: 0.5 }}>
          <SearchableTruckSelect vehicles={vehicles} value={form.vehicleId || ''} onChange={(id) => setForm((s) => ({ ...s, vehicleId: id }))} label="Truck" />
          <TextField label="Task name" placeholder="Engine oil & filter" value={form.taskName || ''} onChange={(e) => setForm((s) => ({ ...s, taskName: e.target.value }))} />
          <TextField select label="Task type" value={form.taskType} onChange={(e) => setForm((s) => ({ ...s, taskType: e.target.value }))}>{TASK_TYPES.map((t) => <MenuItem key={t} value={t}>{pretty(t)}</MenuItem>)}</TextField>
          <Stack direction="row" spacing={2}>
            <TextField fullWidth type="number" label="Interval (km)" value={form.intervalKm || ''} onChange={(e) => setForm((s) => ({ ...s, intervalKm: e.target.value }))} />
            <TextField fullWidth type="number" label="Interval (days)" value={form.intervalDays || ''} onChange={(e) => setForm((s) => ({ ...s, intervalDays: e.target.value }))} />
          </Stack>
          <Stack direction="row" spacing={2}>
            <TextField fullWidth type="number" label="Last service (km)" value={form.lastServiceKm || ''} onChange={(e) => setForm((s) => ({ ...s, lastServiceKm: e.target.value }))} />
            <TextField fullWidth type="date" label="Last service date" InputLabelProps={{ shrink: true }} value={form.lastServiceDate || ''} onChange={(e) => setForm((s) => ({ ...s, lastServiceDate: e.target.value }))} />
          </Stack>
        </Stack></DialogContent>
        <DialogActions><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="contained" onClick={save}>Save</Button></DialogActions>
      </Dialog>
    </WorkshopShell>
  );
}
