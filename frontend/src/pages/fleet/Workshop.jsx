import { useEffect, useState, useCallback } from 'react';
import { Box, Card, Tabs, Tab, Button, DialogContent, Grid, TextField, MenuItem, Chip, Table, TableHead, TableRow, TableCell, TableBody, Stack, Typography } from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import AddIcon from '@mui/icons-material/Add';
import { api } from '../../api/client.js';
import { SearchableTruckSelect } from '../../components/fleet/SearchableTruckSelect.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty, money } from './_shared.js';
import { pageSx, PageHero } from './_ui.jsx';

const JOB_FLOW = ['REPORTED', 'REVIEWED', 'ASSIGNED', 'DIAGNOSIS', 'AWAITING_APPROVAL', 'WAITING_FOR_PARTS', 'UNDER_REPAIR', 'TESTING', 'COMPLETED', 'RELEASED'];
const sev = (s) => ({ LOW: 'default', MEDIUM: 'info', HIGH: 'warning', CRITICAL: 'error' }[s] || 'default');

export default function Workshop() {
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const [tab, setTab] = useState(0);
  const [issues, setIssues] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [dialog, setDialog] = useState(null); // 'issue' | 'part'
  const [form, setForm] = useState({});
  const [partJob, setPartJob] = useState(null);

  const load = useCallback(async () => {
    try {
      const [i, j] = await Promise.all([api.get('/fleet/workshop/issues').catch(() => ({ data: { data: [] } })), api.get('/fleet/workshop/jobs').catch(() => ({ data: { data: [] } }))]);
      setIssues(i.data.data || []); setJobs(j.data.data || []);
    } catch { /* ignore */ }
  }, []);
  useEffect(() => { load(); api.get('/fleet/vehicles').then((r) => setVehicles(r.data.data || [])).catch(() => {}); }, [load]);

  const createIssue = async () => { try { await api.post('/fleet/workshop/issues', form, { _silent: true }); toast.success('Issue reported'); setDialog(null); load(); } catch (e) { toast.error(e.response?.data?.message || 'Failed'); } };
  const convert = async (id) => { try { await api.post(`/fleet/workshop/issues/${id}/convert`, {}); toast.success('Converted to job'); load(); } catch (e) { toast.error(e.response?.data?.message || 'Failed'); } };
  const updateJob = async (id, body) => { try { await api.patch(`/fleet/workshop/jobs/${id}`, body); toast.success('Updated'); load(); } catch (e) { toast.error(e.response?.data?.message || 'Failed'); } };
  const release = async (id, payVendor) => { try { const { data } = await api.post(`/fleet/workshop/jobs/${id}/release`, { payVendor }); toast.success(data.data?.payment?.status === 'PAID' ? 'Released + supplier marked paid' : 'Released'); load(); } catch (e) { toast.error(e.response?.data?.message || 'Failed'); } };
  const addPart = async () => { try { await api.post(`/fleet/workshop/jobs/${partJob.id}/parts`, { ...form, quantity: Number(form.quantity), unitCost: Number(form.unitCost || 0) }, { _silent: true }); toast.success('Part added'); setDialog(null); setPartJob(null); load(); } catch (e) { toast.error(e.response?.data?.message || 'Failed'); } };

  return (
    <Box sx={pageSx}>
      <PageHero title="Workshop" subtitle="Defect reports become jobs; parts issued from stock decrement Inventory; approved supplier repairs are marked paid in Fleet Finance."
        action={tab === 0 && can('fleet.workshop.issue.create') && <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setForm({ vehicleId: '', title: '', description: '', severity: 'MEDIUM' }); setDialog('issue'); }}>Report issue</Button>} />

      <Card sx={{ mb: 2 }}><Tabs value={tab} onChange={(_e, v) => setTab(v)}><Tab label={`Issues (${issues.length})`} /><Tab label={`Jobs (${jobs.length})`} /></Tabs></Card>

      {tab === 0 ? (
        <Card><Table size="small">
          <TableHead><TableRow><TableCell>Vehicle</TableCell><TableCell>Title</TableCell><TableCell>Severity</TableCell><TableCell>Status</TableCell><TableCell align="right">Actions</TableCell></TableRow></TableHead>
          <TableBody>
            {issues.map((r) => (
              <TableRow key={r.id}>
                <TableCell>{vehicles.find((v) => v.id === r.vehicleId)?.registrationNumber || '—'}</TableCell>
                <TableCell>{r.title}</TableCell>
                <TableCell><Chip size="small" color={sev(r.severity)} label={pretty(r.severity)} /></TableCell>
                <TableCell><Chip size="small" label={pretty(r.status)} /></TableCell>
                <TableCell align="right">{r.status === 'REPORTED' && can('fleet.workshop.job.manage') && <Button size="small" onClick={() => convert(r.id)}>Convert to job</Button>}</TableCell>
              </TableRow>
            ))}
            {!issues.length && <TableRow><TableCell colSpan={5}><Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>No issues reported.</Typography></TableCell></TableRow>}
          </TableBody>
        </Table></Card>
      ) : (
        <Card><Table size="small">
          <TableHead><TableRow><TableCell>Job #</TableCell><TableCell>Vehicle</TableCell><TableCell>Status</TableCell><TableCell>Total cost</TableCell><TableCell align="right">Actions</TableCell></TableRow></TableHead>
          <TableBody>
            {jobs.map((r) => {
              const idx = JOB_FLOW.indexOf(r.status); const next = idx >= 0 && idx < JOB_FLOW.length - 1 ? JOB_FLOW[idx + 1] : null;
              return (
                <TableRow key={r.id}>
                  <TableCell>{r.jobNumber}</TableCell>
                  <TableCell>{vehicles.find((v) => v.id === r.vehicleId)?.registrationNumber || '—'}</TableCell>
                  <TableCell><Chip size="small" label={pretty(r.status)} />{r.approvalStatus === 'PAID' && <Chip size="small" color="success" label="Paid" sx={{ ml: 0.5 }} />}</TableCell>
                  <TableCell>{money(r.totalCost, r.currency)}</TableCell>
                  <TableCell align="right">
                    <Stack direction="row" spacing={0.5} justifyContent="flex-end" flexWrap="wrap">
                      {can('fleet.workshop.job.manage') && <Button size="small" onClick={() => { setForm({ name: '', quantity: 1, unitCost: '', issuedFromStock: false }); setPartJob(r); setDialog('part'); }}>Add part</Button>}
                      {next && next !== 'RELEASED' && can('fleet.workshop.job.manage') && <Button size="small" onClick={() => updateJob(r.id, { status: next })}>{pretty(next)}</Button>}
                      {r.status === 'AWAITING_APPROVAL' && can('fleet.workshop.job.manage') && <Button size="small" color="primary" onClick={() => updateJob(r.id, { approvalStatus: 'APPROVED' })}>Approve cost</Button>}
                      {r.status === 'COMPLETED' && can('fleet.workshop.release') && <><Button size="small" color="success" variant="contained" onClick={() => release(r.id, false)}>Release</Button>{r.vendorId && <Button size="small" color="success" onClick={() => release(r.id, true)}>Release + pay</Button>}</>}
                    </Stack>
                  </TableCell>
                </TableRow>
              );
            })}
            {!jobs.length && <TableRow><TableCell colSpan={5}><Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>No workshop jobs.</Typography></TableCell></TableRow>}
          </TableBody>
        </Table></Card>
      )}

      <Dialog open={dialog === 'issue'} onClose={() => setDialog(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Report vehicle issue</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2} sx={{ mt: 0 }}>
            <Grid item xs={6}><SearchableTruckSelect vehicles={vehicles} value={form.vehicleId || ''} onChange={(id) => setForm((f) => ({ ...f, vehicleId: id }))} label="Vehicle" /></Grid>
            <Grid item xs={6}><TextField select fullWidth size="small" label="Severity" value={form.severity || 'MEDIUM'} onChange={(e) => setForm((f) => ({ ...f, severity: e.target.value }))}>{['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((s) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}</TextField></Grid>
            <Grid item xs={12}><TextField fullWidth size="small" label="Title" value={form.title || ''} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} /></Grid>
            <Grid item xs={12}><TextField fullWidth size="small" label="Description" multiline minRows={2} value={form.description || ''} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} /></Grid>
          </Grid>
        </DialogContent>
        <DialogActions><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" disabled={!form.vehicleId || !form.title} onClick={createIssue}>Report</Button></DialogActions>
      </Dialog>

      <Dialog open={dialog === 'part'} onClose={() => setDialog(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Add part to {partJob?.jobNumber}</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2} sx={{ mt: 0 }}>
            <Grid item xs={12}><TextField fullWidth size="small" label="Part name" value={form.name || ''} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></Grid>
            <Grid item xs={6}><TextField fullWidth size="small" type="number" label="Quantity" value={form.quantity || ''} onChange={(e) => setForm((f) => ({ ...f, quantity: e.target.value }))} /></Grid>
            <Grid item xs={6}><TextField fullWidth size="small" type="number" label="Unit cost" value={form.unitCost || ''} onChange={(e) => setForm((f) => ({ ...f, unitCost: e.target.value }))} /></Grid>
            <Grid item xs={12}><TextField select fullWidth size="small" label="Issue from stock?" value={String(form.issuedFromStock || false)} onChange={(e) => setForm((f) => ({ ...f, issuedFromStock: e.target.value === 'true' }))} helperText="Issuing from stock decrements Inventory"><MenuItem value="false">No (external purchase)</MenuItem><MenuItem value="true">Yes — from Inventory</MenuItem></TextField></Grid>
            {form.issuedFromStock === true && <Grid item xs={12}><TextField fullWidth size="small" label="Inventory item ID" value={form.inventoryItemId || ''} onChange={(e) => setForm((f) => ({ ...f, inventoryItemId: e.target.value }))} /></Grid>}
          </Grid>
        </DialogContent>
        <DialogActions><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" disabled={!form.name || !form.quantity} onClick={addPart}>Add</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
