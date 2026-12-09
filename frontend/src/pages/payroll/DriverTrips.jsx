import { useEffect, useState } from 'react';
import { Alert, Stack, Typography, Box, Card, CardContent, Table, TableHead, TableRow, TableCell, TableBody, Button, Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem, Chip } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ImportIcon from '@mui/icons-material/LocalShippingOutlined';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { usePayrollPermissions } from '../../utils/payrollPermissions.js';

const money = (n) => Number(n || 0).toLocaleString();
const name = (e, id) => (e ? `${e.firstName} ${e.lastName}` : id);

export default function DriverTrips() {
  const { toast } = useToast();
  const { can } = usePayrollPermissions();
  const [trips, setTrips] = useState([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ employeeId: '', period: '', tripNumber: '', route: '', rateType: 'TRIP', rate: '', quantity: 1 });

  const [importOpen, setImportOpen] = useState(false);
  const [periods, setPeriods] = useState([]);
  const [periodId, setPeriodId] = useState('');
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState(null);
  const openImport = () => {
    setResult(null);
    setImportOpen(true);
    api.get('/payroll/periods').then((r) => { const open = (r.data?.data || []).filter((p) => !p.isClosed); setPeriods(open); if (open[0]) setPeriodId(open[0].id); }).catch(() => setPeriods([]));
  };
  const runImport = async () => {
    setImporting(true);
    try { const r = await api.post('/payroll/trip-inputs/import-fleet', { periodId }); setResult(r.data.data); toast.success(`${r.data.data.imported} fleet earning(s) imported`); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Import failed'); }
    finally { setImporting(false); }
  };

  const load = () => api.get('/payroll/trip-inputs').then((r) => setTrips(r.data?.data || [])).catch(() => setTrips([]));
  useEffect(load, []);

  const create = async () => {
    try { await api.post('/payroll/trip-inputs', form); toast.success('Trip input added'); setOpen(false); setForm({ employeeId: '', period: '', tripNumber: '', route: '', rateType: 'TRIP', rate: '', quantity: 1 }); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };
  const approve = async (tripId, decision) => { try { await api.post(`/payroll/trip-inputs/${tripId}/approve`, { decision }); toast.success('Updated'); load(); } catch (e) { toast.error(e.response?.data?.message || 'Failed'); } };

  return (
    <Box>
      <PageHeader title="Driver Trips" subtitle="Trip-based earnings for driver payroll"
        action={can('payroll.driverinput.manage') && (
          <Stack direction="row" spacing={1}>
            <Button variant="outlined" startIcon={<ImportIcon />} onClick={openImport}>Import from fleet</Button>
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>Add trip</Button>
          </Stack>
        )} />
      <Card variant="outlined"><CardContent>
        {trips.length === 0 ? <EmptyState title="No trip inputs" subtitle="Add driver trips so they are picked up in the next payroll run." />
          : (
            <Table size="small">
              <TableHead><TableRow><TableCell>Period</TableCell><TableCell>Driver</TableCell><TableCell>Trip</TableCell><TableCell>Route</TableCell><TableCell align="right">Gross</TableCell><TableCell>Status</TableCell><TableCell /></TableRow></TableHead>
              <TableBody>
                {trips.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell>{t.period}</TableCell>
                    <TableCell>{name(t.employee, t.employeeId)}</TableCell>
                    <TableCell>{t.tripNumber}{String(t.sourceRecord || '').startsWith('FLEET_EARNING:') && <Chip size="small" variant="outlined" label="Fleet" sx={{ ml: 1 }} />}</TableCell>
                    <TableCell>{t.route || `${t.origin || ''}${t.destination ? `–${t.destination}` : ''}`}</TableCell>
                    <TableCell align="right">{money(t.grossAmount)}</TableCell>
                    <TableCell><Chip size="small" color={t.consumed ? 'primary' : t.approved ? 'success' : 'default'} label={t.consumed ? 'Paid' : t.approved ? 'Approved' : 'Pending'} /></TableCell>
                    <TableCell align="right">{!t.approved && !t.consumed && can('payroll.tripinput.approve') && <Button size="small" onClick={() => approve(t.id, 'APPROVE')}>Approve</Button>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
      </CardContent></Card>

      <Dialog open={importOpen} onClose={() => setImportOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Import driver earnings from fleet</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Brings in mileage, night-outs and allowances that Finance approved with "pay via payroll", dated up to the end of the period. Each earning comes in once and is marked paid when the payroll is locked.
          </Typography>
          <TextField select fullWidth label="Payroll period" value={periodId} onChange={(e) => setPeriodId(e.target.value)}>
            {periods.map((p) => <MenuItem key={p.id} value={p.id}>{p.name || p.periodCode}</MenuItem>)}
          </TextField>
          {result && (
            <Alert severity={result.skipped.length ? 'warning' : 'success'} sx={{ mt: 2 }}>
              {result.imported} earning(s) into {result.rows} trip row(s).
              {result.skipped.length > 0 && ` ${result.skipped.length} skipped: ${[...new Set(result.skipped.map((x) => x.reason))].join('; ')}.`}
            </Alert>
          )}
        </DialogContent>
        <DialogActions><Button onClick={() => setImportOpen(false)}>Close</Button><Button variant="contained" disabled={!periodId || importing} onClick={runImport}>Import</Button></DialogActions>
      </Dialog>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>Add driver trip</DialogTitle>
        <DialogContent>
          <TextField fullWidth margin="normal" label="Employee ID" value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })} />
          <TextField fullWidth margin="normal" label="Period code (e.g. 2026-01)" value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value })} />
          <TextField fullWidth margin="normal" label="Trip number" value={form.tripNumber} onChange={(e) => setForm({ ...form, tripNumber: e.target.value })} />
          <TextField fullWidth margin="normal" label="Route" value={form.route} onChange={(e) => setForm({ ...form, route: e.target.value })} />
          <TextField select fullWidth margin="normal" label="Rate type" value={form.rateType} onChange={(e) => setForm({ ...form, rateType: e.target.value })}>{['TRIP', 'DISTANCE', 'DAY', 'NIGHT', 'FIXED'].map((r) => <MenuItem key={r} value={r}>{r}</MenuItem>)}</TextField>
          <TextField fullWidth margin="normal" type="number" label="Rate" value={form.rate} onChange={(e) => setForm({ ...form, rate: e.target.value })} />
          <TextField fullWidth margin="normal" type="number" label="Quantity" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} />
        </DialogContent>
        <DialogActions><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="contained" disabled={!form.employeeId || !form.period} onClick={create}>Add</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
