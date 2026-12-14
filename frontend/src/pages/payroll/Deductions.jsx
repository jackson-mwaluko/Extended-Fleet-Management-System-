import { useCallback, useEffect, useState } from 'react';
import { Autocomplete, Box, Button, DialogContent, FormControlLabel, Grid, LinearProgress, MenuItem, Switch, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import AddIcon from '@mui/icons-material/Add';
import DedIcon from '@mui/icons-material/RemoveCircleOutline';
import ListIcon from '@mui/icons-material/PlaylistAddCheckOutlined';
import RepeatIcon from '@mui/icons-material/EventRepeatOutlined';
import BalanceIcon from '@mui/icons-material/HourglassBottomOutlined';
import FineIcon from '@mui/icons-material/GavelOutlined';
import { api } from '../../api/client.js';
import { Foot, HR, HrPageHeader, HrPanel, Kpi, Pill, fit, hrButtonSx, hrFieldSx, hrTableSx } from '../../components/hr/hrUi.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { Note, PayEmpty, Person, dialogPaper, dialogTitleSx, labelProps } from './payrollUi.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useConfirm } from '../../context/ConfirmContext.jsx';
import { usePayrollPermissions } from '../../utils/payrollPermissions.js';
import { money, label, empName, useEmployeeOptions } from './payrollLookups.js';
import { dayText } from './payrollUi.jsx';

const thisMonth = () => new Date().toISOString().slice(0, 7);
const small = { ...hrButtonSx, height: 32, fontSize: TYPE.small };
const fieldSx = hrFieldSx;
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
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" PaperProps={dialogPaper}>
      <DialogTitle sx={dialogTitleSx}>Assign a deduction</DialogTitle>
      <DialogContent>
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid item xs={12}>
            <Autocomplete options={employees} value={f.employee} onChange={(_e, v) => setF({ ...f, employee: v })}
              getOptionLabel={(o) => `${empName(o)} (${o.employeeNo || ''})`} isOptionEqualToValue={(a, b) => a.id === b.id}
              renderInput={(params) => <TextField {...params} label="Employee" sx={fieldSx} />} />
          </Grid>
          <Grid item xs={12} sm={4}><TextField fullWidth label="Code" placeholder="UNION" value={f.code} onChange={set('code')} sx={fieldSx} /></Grid>
          <Grid item xs={12} sm={8}><TextField fullWidth label="Name on payslip" placeholder="Union dues" value={f.name} onChange={set('name')} sx={fieldSx} /></Grid>
          <Grid item xs={12} sm={6}><TextField select fullWidth label="Amount is" value={f.method} onChange={set('method')} sx={fieldSx}>
            <MenuItem sx={{ fontSize: TYPE.body }} value="FIXED">A fixed amount</MenuItem><MenuItem sx={{ fontSize: TYPE.body }} value="PERCENT_BASIC">A % of basic</MenuItem><MenuItem sx={{ fontSize: TYPE.body }} value="PERCENT_GROSS">A % of gross</MenuItem>
          </TextField></Grid>
          <Grid item xs={12} sm={6}>{f.method === 'FIXED'
            ? <TextField fullWidth type="number" label="Amount per period" value={f.amount} onChange={set('amount')} sx={fieldSx} />
            : <TextField fullWidth type="number" label="Percentage" value={f.percentage} onChange={set('percentage')} sx={fieldSx} />}</Grid>
          <Grid item xs={12} sm={6}><TextField select fullWidth label="Frequency" value={f.frequency} onChange={set('frequency')} sx={fieldSx}>
            <MenuItem sx={{ fontSize: TYPE.body }} value="RECURRING">Every period</MenuItem><MenuItem sx={{ fontSize: TYPE.body }} value="ONE_TIME">Once</MenuItem><MenuItem sx={{ fontSize: TYPE.body }} value="INSTALMENT">Instalments up to a total</MenuItem>
          </TextField></Grid>
          <Grid item xs={12} sm={6}>{f.frequency === 'INSTALMENT' && <TextField fullWidth type="number" label="Total to recover" value={f.totalAmount} onChange={set('totalAmount')} sx={fieldSx} />}</Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth type="month" label="From" InputLabelProps={{ shrink: true }} value={f.startPeriod} onChange={set('startPeriod')} sx={fieldSx} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth type="month" label="Until (optional)" InputLabelProps={{ shrink: true }} value={f.endPeriod} onChange={set('endPeriod')} sx={fieldSx} /></Grid>
          <Grid item xs={12}><TextField fullWidth label="Reason / authority" value={f.reason} onChange={set('reason')} sx={fieldSx} /></Grid>
        </Grid>
        <Note sx={{ mt: 2 }}>Taken after PAYE, never below zero net pay, and within the company's deduction cap.</Note>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}><Button variant="outlined" color="inherit" sx={hrButtonSx} onClick={onClose}>Cancel</Button><Button variant="contained" sx={hrButtonSx} onClick={save} disabled={!f.employee || !f.code || !f.name}>Assign</Button></DialogActions>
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
    <HrPanel icon={FineIcon} title="Driver fines" subtitle="Fines the driver is responsible for. None is taken from pay unless you raise a recovery plan for it here." sx={{ mt: 2, height: 'auto' }}>
      <Box sx={{ overflowX: 'auto' }}>
      <Table size="small" sx={hrTableSx}>
        <TableHead><TableRow><TableCell>Driver</TableCell><TableCell>Fine</TableCell><TableCell>Date</TableCell><TableCell align="right">Amount</TableCell><TableCell>Recovery</TableCell><TableCell /></TableRow></TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id}>
              <TableCell sx={{ fontWeight: 650 }}>{r.employee ? empName(r.employee) : <Typography color="text.secondary" sx={{ fontSize: TYPE.body }}>Not linked to an employee</Typography>}</TableCell>
              <TableCell>{label(r.category)}{r.reference ? ` · ${r.reference}` : ''}</TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{dayText(r.fineDate)}</TableCell>
              <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 750 }}>{r.currency} {money(r.amount)}</TableCell>
              <TableCell>{r.plan ? <Pill tone={r.plan.isActive ? 'warning' : 'success'}>{r.plan.isActive ? `Recovering · ${money(r.plan.recovered)}` : 'Recovered'}</Pill> : '—'}</TableCell>
              <TableCell align="right">{manage && !r.plan && r.employeeId && <Button size="small" variant="outlined" sx={small} onClick={() => { setF({ instalments: 1, startPeriod: thisMonth() }); setTarget(r); }}>Recover from pay</Button>}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      </Box>
      <Dialog open={!!target} onClose={() => setTarget(null)} fullWidth maxWidth="xs" PaperProps={dialogPaper}>
        <DialogTitle sx={dialogTitleSx}>Recover fine from pay</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: TYPE.body, fontWeight: 650, mb: 1 }}>{target && `${empName(target.employee)} · ${target.currency} ${money(target.amount)}`}</Typography>
          <TextField fullWidth margin="normal" type="number" label="Number of monthly instalments" inputProps={{ min: 1, max: 24 }} value={f.instalments} onChange={(e) => setF({ ...f, instalments: e.target.value })} sx={fieldSx} />
          <TextField fullWidth margin="normal" type="month" label="First month" InputLabelProps={{ shrink: true }} value={f.startPeriod} onChange={(e) => setF({ ...f, startPeriod: e.target.value })} sx={fieldSx} />
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}><Button variant="outlined" color="inherit" sx={hrButtonSx} onClick={() => setTarget(null)}>Cancel</Button><Button variant="contained" sx={hrButtonSx} onClick={raise}>Raise plan</Button></DialogActions>
      </Dialog>
    </HrPanel>
  );
}

export default function Deductions() {
  const { toast } = useToast();
  const confirmBox = useConfirm();
  const { can } = usePayrollPermissions();
  const employees = useEmployeeOptions();
  const [rows, setRows] = useState([]);
  const [activeOnly, setActiveOnly] = useState(true);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => { api.get('/payroll/deductions', { params: { active: activeOnly ? 1 : undefined } }).then((r) => setRows(r.data?.data || [])).catch(() => setRows([])); }, [activeOnly]);
  useEffect(load, [load]);
  const stop = async (d) => {
    if (!(await confirmBox({ title: `Stop ${d.name} for ${empName(d.employee)}?`, message: 'It is no longer taken from their pay.', confirmLabel: 'Stop deduction', tone: 'danger' }))) return;
    try { await api.delete(`/payroll/deductions/${d.id}`); toast.success('Deduction stopped'); load(); } catch (e) { toast.error(e.response?.data?.message || 'Could not stop it'); }
  };
  const manage = can('payroll.salary.manage');
  const live = rows.filter((d) => d.isActive);
  const fixedEach = live.filter((d) => d.method === 'FIXED' && d.frequency !== 'ONE_TIME').reduce((t, d) => t + Number(d.amount || 0), 0);
  const instalments = live.filter((d) => d.frequency === 'INSTALMENT');
  const left = instalments.reduce((t, d) => t + Math.max(0, Number(d.totalAmount || 0) - Number(d.recovered || 0)), 0);
  const people = new Set(live.map((d) => d.employeeId || d.employee?.employeeNo)).size;
  return (
    <Box>
      <HrPageHeader icon={DedIcon} title="Deductions" subtitle="Union dues, welfare, SACCO and other non-statutory deductions per employee"
        actions={manage && <Button variant="contained" startIcon={<AddIcon />} sx={hrButtonSx} onClick={() => setOpen(true)}>Assign deduction</Button>} />
      <Box sx={fit(220)}>
        <Kpi icon={ListIcon} color={HR.primary} label="Active deductions" value={live.length}><Foot>{`${people} employee${people === 1 ? '' : 's'}`}</Foot></Kpi>
        <Kpi icon={RepeatIcon} color={HR.blue} label="Fixed amounts each period" value={money(fixedEach)}><Foot>Percentage deductions not included</Foot></Kpi>
        <Kpi icon={BalanceIcon} color={HR.orange} label="Left to recover" value={money(left)}><Foot>{`${instalments.length} instalment plan${instalments.length === 1 ? '' : 's'}`}</Foot></Kpi>
      </Box>
      <HrPanel icon={DedIcon} title="Assigned deductions" subtitle="Taken after PAYE, never below zero net pay" sx={{ height: 'auto' }}
        action={<FormControlLabel slotProps={labelProps} control={<Switch checked={activeOnly} onChange={(e) => setActiveOnly(e.target.checked)} />} label="Active only" sx={{ mr: 0 }} />}>
        {rows.length === 0 ? <PayEmpty icon={DedIcon} title="No deductions" subtitle="Statutory deductions (PAYE, NSSF, HESLB, health) are worked out by payroll; assign the others here." />
          : (
            <Box sx={{ overflowX: 'auto' }}>
            <Table size="small" sx={hrTableSx}>
              <TableHead><TableRow><TableCell>Employee</TableCell><TableCell>Deduction</TableCell><TableCell>Amount</TableCell><TableCell>Frequency</TableCell><TableCell>Periods</TableCell><TableCell>Recovered</TableCell><TableCell /></TableRow></TableHead>
              <TableBody>
                {rows.map((d) => {
                  const total = Number(d.totalAmount || 0);
                  const done = Number(d.recovered || 0);
                  return (
                    <TableRow key={d.id} sx={{ opacity: d.isActive ? 1 : 0.55 }}>
                      <TableCell><Person name={empName(d.employee)} sub={d.employee?.employeeNo} /></TableCell>
                      <TableCell>{d.name} <Pill tone="primary" sx={{ ml: 0.5 }}>{d.code}</Pill></TableCell>
                      <TableCell>{amountText(d)}</TableCell>
                      <TableCell>{label(d.frequency)}</TableCell>
                      <TableCell>{d.startPeriod}{d.endPeriod ? ` – ${d.endPeriod}` : ' onwards'}</TableCell>
                      <TableCell sx={{ minWidth: 140 }}>
                        {d.frequency === 'INSTALMENT' ? <>
                          <Typography sx={{ fontSize: TYPE.small, fontWeight: 650 }}>{money(done)} of {money(total)}</Typography>
                          <LinearProgress variant="determinate" value={total ? Math.min(100, (done / total) * 100) : 0} sx={{ height: 6, borderRadius: 3, mt: 0.5 }} />
                        </> : money(done)}
                      </TableCell>
                      <TableCell align="right">{manage && d.isActive && <Button size="small" color="error" sx={small} onClick={() => stop(d)}>Stop</Button>}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            </Box>
          )}
      </HrPanel>
      <DriverFines manage={manage} onRaised={load} />
      <AssignDialog open={open} employees={employees} onClose={() => setOpen(false)} onDone={() => { setOpen(false); load(); }} />
    </Box>
  );
}
