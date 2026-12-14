import { useEffect, useState } from 'react';
import { Alert, Box, Card, Table, TableHead, TableRow, TableCell, TableBody, Button, DialogContent, TextField, MenuItem, Typography } from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import AddIcon from '@mui/icons-material/Add';
import ImportIcon from '@mui/icons-material/LocalShippingOutlined';
import RouteIcon from '@mui/icons-material/AltRouteOutlined';
import PendingIcon from '@mui/icons-material/HourglassTopOutlined';
import ApprovedIcon from '@mui/icons-material/TaskAltOutlined';
import PaidIcon from '@mui/icons-material/PaymentsOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { usePayrollPermissions } from '../../utils/payrollPermissions.js';
import { Foot, HR, HrPageHeader, Kpi, Pill, fit, hrButtonSx, hrFieldSx, hrPanel, hrTableSx } from '../../components/hr/hrUi.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { PayEmpty, dialogPaper, dialogTitleSx } from './payrollUi.jsx';

const money = (n) => Number(n || 0).toLocaleString();
const name = (e, id) => (e ? `${e.firstName} ${e.lastName}` : id);
const sumGross = (list) => list.reduce((t, x) => t + Number(x.grossAmount || 0), 0);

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

  const pending = trips.filter((t) => !t.approved && !t.consumed);
  const approved = trips.filter((t) => t.approved && !t.consumed);
  const paid = trips.filter((t) => t.consumed);
  const field = (key, label, extra = {}) => <TextField fullWidth margin="normal" label={label} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} sx={hrFieldSx} {...extra} />;

  return (
    <Box>
      <HrPageHeader icon={ImportIcon} title="Driver Trips" subtitle="Trip-based earnings for driver payroll"
        actions={can('payroll.driverinput.manage') && (
          <>
            <Button variant="outlined" startIcon={<ImportIcon />} sx={hrButtonSx} onClick={openImport}>Import from fleet</Button>
            <Button variant="contained" startIcon={<AddIcon />} sx={hrButtonSx} onClick={() => setOpen(true)}>Add trip</Button>
          </>
        )} />
      <Box sx={fit(220)}>
        <Kpi icon={PendingIcon} color={HR.orange} label="Awaiting approval" value={pending.length}><Foot>{money(sumGross(pending))}</Foot></Kpi>
        <Kpi icon={ApprovedIcon} color={HR.green} label="Approved, not yet paid" value={approved.length}><Foot>{money(sumGross(approved))}</Foot></Kpi>
        <Kpi icon={PaidIcon} color={HR.primary} label="Paid in payroll" value={paid.length}><Foot>{money(sumGross(paid))}</Foot></Kpi>
      </Box>
      <Card sx={{ ...hrPanel, height: 'auto' }}>
        {trips.length === 0 ? <PayEmpty icon={RouteIcon} title="No trip inputs" subtitle="Add driver trips so they are picked up in the next payroll run." />
          : (
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small" sx={hrTableSx}>
                <TableHead><TableRow><TableCell>Period</TableCell><TableCell>Driver</TableCell><TableCell>Trip</TableCell><TableCell>Route</TableCell><TableCell align="right">Gross</TableCell><TableCell>Status</TableCell><TableCell /></TableRow></TableHead>
                <TableBody>
                  {trips.map((t) => (
                    <TableRow key={t.id} hover>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{t.period}</TableCell>
                      <TableCell sx={{ fontWeight: 650 }}>{name(t.employee, t.employeeId)}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{t.tripNumber}{String(t.sourceRecord || '').startsWith('FLEET_EARNING:') && <Pill tone="info" sx={{ ml: 1 }}>Fleet</Pill>}</TableCell>
                      <TableCell>{t.route || `${t.origin || ''}${t.destination ? `–${t.destination}` : ''}`}</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 750 }}>{money(t.grossAmount)}</TableCell>
                      <TableCell><Pill tone={t.consumed ? 'primary' : t.approved ? 'success' : 'warning'}>{t.consumed ? 'Paid' : t.approved ? 'Approved' : 'Pending'}</Pill></TableCell>
                      <TableCell align="right">{!t.approved && !t.consumed && can('payroll.tripinput.approve') && <Button size="small" variant="outlined" sx={{ ...hrButtonSx, height: 32, fontSize: TYPE.small }} onClick={() => approve(t.id, 'APPROVE')}>Approve</Button>}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          )}
      </Card>

      <Dialog open={importOpen} onClose={() => setImportOpen(false)} fullWidth maxWidth="sm" PaperProps={dialogPaper}>
        <DialogTitle sx={dialogTitleSx}>Import driver earnings from fleet</DialogTitle>
        <DialogContent>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.body, mb: 2 }}>
            Brings in mileage, night-outs and allowances that Finance approved with &quot;pay via payroll&quot;, dated up to the end of the period. Each earning comes in once and is marked paid when the payroll is locked.
          </Typography>
          <TextField select fullWidth label="Payroll period" value={periodId} onChange={(e) => setPeriodId(e.target.value)} sx={hrFieldSx}>
            {periods.map((p) => <MenuItem key={p.id} value={p.id} sx={{ fontSize: TYPE.body }}>{p.name || p.periodCode}</MenuItem>)}
          </TextField>
          {result && (
            <Alert severity={result.skipped.length ? 'warning' : 'success'} sx={{ mt: 2, borderRadius: '12px', fontSize: TYPE.body }}>
              {result.imported} earning(s) into {result.rows} trip row(s).
              {result.skipped.length > 0 && ` ${result.skipped.length} skipped: ${[...new Set(result.skipped.map((x) => x.reason))].join('; ')}.`}
            </Alert>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button variant="outlined" color="inherit" sx={hrButtonSx} onClick={() => setImportOpen(false)}>Close</Button>
          <Button variant="contained" sx={hrButtonSx} disabled={!periodId || importing} onClick={runImport}>Import</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="xs" PaperProps={dialogPaper}>
        <DialogTitle sx={dialogTitleSx}>Add driver trip</DialogTitle>
        <DialogContent>
          {field('employeeId', 'Employee ID')}
          {field('period', 'Period code (e.g. 2026-01)')}
          {field('tripNumber', 'Trip number')}
          {field('route', 'Route')}
          <TextField select fullWidth margin="normal" label="Rate type" value={form.rateType} onChange={(e) => setForm({ ...form, rateType: e.target.value })} sx={hrFieldSx}>{['TRIP', 'DISTANCE', 'DAY', 'NIGHT', 'FIXED'].map((r) => <MenuItem key={r} value={r} sx={{ fontSize: TYPE.body }}>{r}</MenuItem>)}</TextField>
          {field('rate', 'Rate', { type: 'number' })}
          {field('quantity', 'Quantity', { type: 'number' })}
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button variant="outlined" color="inherit" sx={hrButtonSx} onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="contained" sx={hrButtonSx} disabled={!form.employeeId || !form.period} onClick={create}>Add</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
