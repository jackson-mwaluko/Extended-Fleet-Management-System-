import { useCallback, useEffect, useState } from 'react';
import { Autocomplete, Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, LinearProgress, MenuItem, Switch, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { usePayrollPermissions } from '../../utils/payrollPermissions.js';
import { money, label, empName, useEmployeeOptions } from './payrollLookups.js';

const thisMonth = () => new Date().toISOString().slice(0, 7);
const amountText = (d) => (d.method === 'FIXED' ? money(d.amount) : `${Number(d.percentage)}% of ${d.method === 'PERCENT_BASIC' ? 'basic' : 'gross'}`);

function AssignDialog({ open, employees, onClose, onDone }) {
  const { toast } = useToast();
  const blank = { employee: null, code: '', name: '', method: 'FIXED', amount: '', percentage: '', frequency: 'RECURRING', totalAmount: '', startPeriod: thisMonth(), endPeriod: '', reason: '' };
  const [f, setF] = useState(blank);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    try {
      const { employee, ...rest } = f;
      await api.post('/payroll/deductions', { ...rest, employeeId: employee.id, endPeriod: f.endPeriod || null, totalAmount: f.frequency === 'INSTALMENT' ? Number(f.totalAmount) : null, amount: Number(f.amount || 0), percentage: Number(f.percentage || 0) });
      toast.success('Deduction assigned'); setF(blank); onDone();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not assign'); }
  };
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Assign a deduction</DialogTitle>
      <DialogContent>
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid item xs={12}>
            <Autocomplete options={employees} value={f.employee} onChange={(_e, v) => setF({ ...f, employee: v })}
              getOptionLabel={(o) => `${empName(o)} (${o.employeeNo || ''})`} isOptionEqualToValue={(a, b) => a.id === b.id}
              renderInput={(params) => <TextField {...params} label="Employee" />} />
          </Grid>
          <Grid item xs={4}><TextField fullWidth label="Code" placeholder="UNION" value={f.code} onChange={set('code')} /></Grid>
          <Grid item xs={8}><TextField fullWidth label="Name on payslip" placeholder="Union dues" value={f.name} onChange={set('name')} /></Grid>
          <Grid item xs={6}><TextField select fullWidth label="Amount is" value={f.method} onChange={set('method')}>
            <MenuItem value="FIXED">A fixed amount</MenuItem><MenuItem value="PERCENT_BASIC">A % of basic</MenuItem><MenuItem value="PERCENT_GROSS">A % of gross</MenuItem>
          </TextField></Grid>
          <Grid item xs={6}>{f.method === 'FIXED'
            ? <TextField fullWidth type="number" label="Amount per period" value={f.amount} onChange={set('amount')} />
            : <TextField fullWidth type="number" label="Percentage" value={f.percentage} onChange={set('percentage')} />}</Grid>
          <Grid item xs={6}><TextField select fullWidth label="Frequency" value={f.frequency} onChange={set('frequency')}>
            <MenuItem value="RECURRING">Every period</MenuItem><MenuItem value="ONE_TIME">Once</MenuItem><MenuItem value="INSTALMENT">Instalments up to a total</MenuItem>
          </TextField></Grid>
          <Grid item xs={6}>{f.frequency === 'INSTALMENT' && <TextField fullWidth type="number" label="Total to recover" value={f.totalAmount} onChange={set('totalAmount')} />}</Grid>
          <Grid item xs={6}><TextField fullWidth type="month" label="From" InputLabelProps={{ shrink: true }} value={f.startPeriod} onChange={set('startPeriod')} /></Grid>
          <Grid item xs={6}><TextField fullWidth type="month" label="Until (optional)" InputLabelProps={{ shrink: true }} value={f.endPeriod} onChange={set('endPeriod')} /></Grid>
          <Grid item xs={12}><TextField fullWidth label="Reason / authority" value={f.reason} onChange={set('reason')} /></Grid>
        </Grid>
        <Typography variant="caption" color="text.secondary">Taken after PAYE, never below zero net pay, and within the company's deduction cap.</Typography>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" onClick={save} disabled={!f.employee || !f.code || !f.name}>Assign</Button></DialogActions>
    </Dialog>
  );
}

function DriverFines({ manage, onRaised }) {
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [target, setTarget] = useState(null);
  const [f, setF] = useState({ instalments: 1, startPeriod: thisMonth() });
  const load = useCallback(() => { api.get('/payroll/fines', { _silent: true }).then((r) => setRows(r.data?.data || [])).catch(() => setRows([])); }, []);
  useEffect(load, [load]);
  const raise = async () => {
    try { await api.post(`/payroll/fines/${target.id}/recover`, f); toast.success('Recovery plan raised'); setTarget(null); load(); onRaised(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not raise the plan'); }
  };
  if (!rows.length) return null;
  return (
    <Card variant="outlined" sx={{ mt: 2 }}><CardContent>
      <Typography variant="subtitle1" fontWeight={700}>Driver fines</Typography>
      <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1 }}>Fines the driver is responsible for. None is taken from pay unless you raise a recovery plan for it here.</Typography>
      <Table size="small">
        <TableHead><TableRow><TableCell>Driver</TableCell><TableCell>Fine</TableCell><TableCell>Date</TableCell><TableCell align="right">Amount</TableCell><TableCell>Recovery</TableCell><TableCell /></TableRow></TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id}>
              <TableCell>{r.employee ? empName(r.employee) : <Typography variant="body2" color="text.secondary">Not linked to an employee</Typography>}</TableCell>
              <TableCell>{label(r.category)}{r.reference ? ` · ${r.reference}` : ''}</TableCell>
              <TableCell>{r.fineDate ? new Date(r.fineDate).toLocaleDateString() : '—'}</TableCell>
              <TableCell align="right">{r.currency} {money(r.amount)}</TableCell>
              <TableCell>{r.plan ? <Chip size="small" color={r.plan.isActive ? 'warning' : 'success'} label={r.plan.isActive ? `Recovering · ${money(r.plan.recovered)}` : 'Recovered'} /> : '—'}</TableCell>
              <TableCell align="right">{manage && !r.plan && r.employeeId && <Button size="small" onClick={() => { setF({ instalments: 1, startPeriod: thisMonth() }); setTarget(r); }}>Recover from pay</Button>}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Dialog open={!!target} onClose={() => setTarget(null)} fullWidth maxWidth="xs">
        <DialogTitle>Recover fine from pay</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 1 }}>{target && `${empName(target.employee)} · ${target.currency} ${money(target.amount)}`}</Typography>
          <TextField fullWidth margin="normal" type="number" label="Number of monthly instalments" inputProps={{ min: 1, max: 24 }} value={f.instalments} onChange={(e) => setF({ ...f, instalments: e.target.value })} />
          <TextField fullWidth margin="normal" type="month" label="First month" InputLabelProps={{ shrink: true }} value={f.startPeriod} onChange={(e) => setF({ ...f, startPeriod: e.target.value })} />
        </DialogContent>
        <DialogActions><Button onClick={() => setTarget(null)}>Cancel</Button><Button variant="contained" onClick={raise}>Raise plan</Button></DialogActions>
      </Dialog>
    </CardContent></Card>
  );
}

export default function Deductions() {
  const { toast } = useToast();
  const { can } = usePayrollPermissions();
  const employees = useEmployeeOptions();
  const [rows, setRows] = useState([]);
  const [activeOnly, setActiveOnly] = useState(true);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => { api.get('/payroll/deductions', { params: { active: activeOnly ? 1 : undefined } }).then((r) => setRows(r.data?.data || [])).catch(() => setRows([])); }, [activeOnly]);
  useEffect(load, [load]);
  const stop = async (d) => {
    if (!window.confirm(`Stop ${d.name} for ${empName(d.employee)}?`)) return;
    try { await api.delete(`/payroll/deductions/${d.id}`); toast.success('Deduction stopped'); load(); } catch (e) { toast.error(e.response?.data?.message || 'Could not stop it'); }
  };
  const manage = can('payroll.salary.manage');
  return (
    <Box>
      <PageHeader title="Deductions" subtitle="Union dues, welfare, SACCO and other non-statutory deductions per employee"
        action={manage && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>Assign deduction</Button>} />
      <Card variant="outlined"><CardContent>
        <FormControlLabel control={<Switch checked={activeOnly} onChange={(e) => setActiveOnly(e.target.checked)} />} label="Active only" />
        {rows.length === 0 ? <EmptyState title="No deductions" subtitle="Statutory deductions (PAYE, NSSF, HESLB, health) are worked out by payroll; assign the others here." />
          : (
            <Table size="small">
              <TableHead><TableRow><TableCell>Employee</TableCell><TableCell>Deduction</TableCell><TableCell>Amount</TableCell><TableCell>Frequency</TableCell><TableCell>Periods</TableCell><TableCell>Recovered</TableCell><TableCell /></TableRow></TableHead>
              <TableBody>
                {rows.map((d) => {
                  const total = Number(d.totalAmount || 0);
                  const done = Number(d.recovered || 0);
                  return (
                    <TableRow key={d.id} sx={{ opacity: d.isActive ? 1 : 0.55 }}>
                      <TableCell><Typography variant="body2" fontWeight={600}>{empName(d.employee)}</Typography><Typography variant="caption" color="text.secondary">{d.employee?.employeeNo}</Typography></TableCell>
                      <TableCell>{d.name} <Chip size="small" variant="outlined" label={d.code} /></TableCell>
                      <TableCell>{amountText(d)}</TableCell>
                      <TableCell>{label(d.frequency)}</TableCell>
                      <TableCell>{d.startPeriod}{d.endPeriod ? ` – ${d.endPeriod}` : ' onwards'}</TableCell>
                      <TableCell sx={{ minWidth: 140 }}>
                        {d.frequency === 'INSTALMENT' ? <>
                          <Typography variant="caption">{money(done)} of {money(total)}</Typography>
                          <LinearProgress variant="determinate" value={total ? Math.min(100, (done / total) * 100) : 0} />
                        </> : money(done)}
                      </TableCell>
                      <TableCell align="right">{manage && d.isActive && <Button size="small" color="error" onClick={() => stop(d)}>Stop</Button>}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
      </CardContent></Card>
      <DriverFines manage={manage} onRaised={load} />
      <AssignDialog open={open} employees={employees} onClose={() => setOpen(false)} onDone={() => { setOpen(false); load(); }} />
    </Box>
  );
}
