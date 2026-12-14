import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Autocomplete, Box, Button, Card, DialogContent, Divider, FormControlLabel, Grid, IconButton, InputAdornment, MenuItem, Stack, Switch, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import SalaryIcon from '@mui/icons-material/RequestQuoteOutlined';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import BasicIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import AvgIcon from '@mui/icons-material/EqualizerRounded';
import SearchIcon from '@mui/icons-material/Search';
import { api } from '../../api/client.js';
import { Empty, Foot, HR, HrPageHeader, Kpi, Pill, fit, hrButtonSx, hrFieldSx, hrPanel, hrTableSx } from '../../components/hr/hrUi.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { AmountRow, Note, PayEmpty, Person, SubHead, dayText, dialogPaper, dialogTitleSx, labelProps } from './payrollUi.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { usePayrollPermissions } from '../../utils/payrollPermissions.js';
import dayjs from 'dayjs';
import { money, label, empName, useEmployeeOptions } from './payrollLookups.js';
import { MoneyField } from '../../components/common/MoneyField.jsx';
import { PickDate } from '../../components/common/DatePickers.jsx';

export { withCommas, MoneyField } from '../../components/common/MoneyField.jsx';
export { PickDate } from '../../components/common/DatePickers.jsx';
const firstOfMonth = () => dayjs().startOf('month').format('YYYY-MM-DD');

const CATEGORIES = ['NORMAL_STAFF', 'DRIVER', 'TRANSPORT_COORDINATOR', 'WORKSHOP_STAFF', 'MECHANIC', 'CASUAL_WORKER', 'TEMPORARY_EMPLOYEE', 'CONTRACT_EMPLOYEE', 'INTERN', 'CONSULTANT', 'MANAGEMENT', 'EXECUTIVE'];
const BASES = ['FIXED', 'PERCENT_BASIC', 'PERCENT_GROSS'];
const fieldSx = hrFieldSx;
const small = { ...hrButtonSx, height: 32, px: 1.25, fontSize: TYPE.small };
const actionsSx = { px: 3, py: 2 };

/**
 * New salary structure. `employee` fixes who it is for (no picker), and
 * `current` prefills the basic pay and allowances from their structure in force.
 */
export function StructureDialog({ open, employees = [], employee = null, current = null, onClose, onDone }) {
  const { toast } = useToast();
  const blank = useMemo(() => ({
    employee, basicSalary: current ? String(Number(current.basicSalary)) : '', effectiveFrom: current ? dayjs().add(1, 'month').startOf('month').format('YYYY-MM-DD') : firstOfMonth(),
    components: (current?.components || []).map((c) => ({ name: c.name, type: c.type || 'EARNING', calcBasis: c.calcBasis || 'FIXED', amount: c.calcBasis === 'FIXED' ? String(Number(c.amount)) : '', percentage: c.calcBasis === 'FIXED' ? '' : String(Number(c.percentage)), isTaxable: c.isTaxable !== false, isPensionable: !!c.isPensionable })),
  }), [employee, current]);
  const [form, setForm] = useState(blank);
  useEffect(() => { if (open) setForm(blank); }, [open, blank]);
  const setComp = (i, k, v) => setForm({ ...form, components: form.components.map((c, j) => (j === i ? { ...c, [k]: v } : c)) });
  const save = async () => {
    try {
      await api.post('/payroll/salary-structures', {
        employeeId: form.employee.id, basicSalary: Number(form.basicSalary), effectiveFrom: form.effectiveFrom,
        components: form.components.filter((c) => c.name).map((c) => ({ ...c, amount: Number(c.amount || 0), percentage: Number(c.percentage || 0) })),
      });
      toast.success('Salary structure saved'); setForm(blank); onDone();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save'); }
  };
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md" PaperProps={dialogPaper}>
      <DialogTitle sx={dialogTitleSx}>{employee ? `${current ? 'Change' : 'Set'} salary: ${empName(employee)}` : 'New salary structure'}</DialogTitle>
      <DialogContent sx={{ pt: '10px !important' }}>
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid item xs={12} md={6} sx={{ display: employee ? 'none' : undefined }}>
            <Autocomplete options={employees} value={form.employee} onChange={(_e, v) => setForm({ ...form, employee: v })}
              getOptionLabel={(o) => `${empName(o)} (${o.employeeNo || ''})`} isOptionEqualToValue={(a, b) => a.id === b.id}
              renderInput={(params) => <TextField {...params} label="Employee" sx={fieldSx} />} />
          </Grid>
          <Grid item xs={12} sm={6} md={employee ? 6 : 3}><MoneyField fullWidth label="Basic salary (monthly)" value={form.basicSalary} onChange={(v) => setForm({ ...form, basicSalary: v })} sx={fieldSx} /></Grid>
          <Grid item xs={12} sm={6} md={employee ? 6 : 3}><PickDate label="Effective from" value={form.effectiveFrom} onChange={(v) => setForm({ ...form, effectiveFrom: v })} /></Grid>
        </Grid>
        <SubHead sx={{ mt: 2.5 }}>Allowances</SubHead>
        {form.components.map((c, i) => (
          <Stack key={i} direction="row" spacing={1} alignItems="center" useFlexGap sx={{ mt: 1, flexWrap: { xs: 'wrap', md: 'nowrap' }, rowGap: 1 }}>
            <TextField size="small" label="Name" value={c.name} onChange={(e) => setComp(i, 'name', e.target.value)} sx={{ ...fieldSx, flex: 2 }} />
            <TextField size="small" select label="Basis" value={c.calcBasis} onChange={(e) => setComp(i, 'calcBasis', e.target.value)} sx={{ ...fieldSx, flex: 1.3 }}>{BASES.map((b) => <MenuItem sx={{ fontSize: TYPE.body }} key={b} value={b}>{label(b)}</MenuItem>)}</TextField>
            {c.calcBasis === 'FIXED'
              ? <MoneyField size="small" currency="" label="Amount" value={c.amount} onChange={(v) => setComp(i, 'amount', v)} sx={{ ...fieldSx, flex: 1, minWidth: 120 }} />
              : <TextField size="small" type="number" label="%" value={c.percentage} onChange={(e) => setComp(i, 'percentage', e.target.value)} sx={{ ...fieldSx, flex: 1 }} />}
            <FormControlLabel slotProps={labelProps} control={<Switch size="small" checked={c.isTaxable} onChange={(e) => setComp(i, 'isTaxable', e.target.checked)} />} label="Taxable" />
            <FormControlLabel slotProps={labelProps} control={<Switch size="small" checked={c.isPensionable} onChange={(e) => setComp(i, 'isPensionable', e.target.checked)} />} label="NSSF" />
            <IconButton size="small" aria-label="Remove allowance" onClick={() => setForm({ ...form, components: form.components.filter((_x, j) => j !== i) })}><DeleteIcon fontSize="small" /></IconButton>
          </Stack>
        ))}
        <Button size="small" startIcon={<AddIcon />} sx={{ ...small, mt: 1 }} onClick={() => setForm({ ...form, components: [...form.components, { name: '', type: 'EARNING', calcBasis: 'FIXED', amount: '', percentage: '', isTaxable: true, isPensionable: false }] })}>Add allowance</Button>
        <Alert severity="info" sx={{ mt: 2, borderRadius: '12px', fontSize: TYPE.body }}>The current structure ends the day before this one starts.</Alert>
      </DialogContent>
      <DialogActions sx={actionsSx}><Button variant="outlined" color="inherit" sx={hrButtonSx} onClick={onClose}>Cancel</Button><Button variant="contained" sx={hrButtonSx} disabled={!form.employee || !form.basicSalary || !form.effectiveFrom} onClick={save}>Save</Button></DialogActions>
    </Dialog>
  );
}

export function ProfileDialog({ employee, onClose, onDone }) {
  const { toast } = useToast();
  const [p, setP] = useState(null);
  useEffect(() => {
    if (!employee) return;
    api.get('/payroll/profiles', { params: { employeeId: employee.id } })
      .then((r) => setP({ category: 'NORMAL_STAFF', nssfArrangement: '10_10', taxResidency: 'RESIDENT', employmentType: 'PRIMARY', payeExempt: false, heslbApplicable: false, heslbBalance: 0, heslbRate: '', healthInsuranceApplicable: false, healthInsuranceScheme: 'NHIF', isActive: true, ...(r.data?.data?.[0] || {}) }))
      .catch(() => setP({}));
  }, [employee]);
  if (!employee) return null;
  const set = (k) => (e) => setP({ ...p, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const save = async () => {
    try {
      await api.put('/payroll/profiles', {
        employeeId: employee.id, category: p.category, nssfArrangement: p.nssfArrangement, taxResidency: p.taxResidency, employmentType: p.employmentType,
        payeExempt: !!p.payeExempt, heslbApplicable: !!p.heslbApplicable, heslbBalance: Number(p.heslbBalance || 0), heslbRate: p.heslbRate === '' || p.heslbRate == null ? null : Number(p.heslbRate),
        healthInsuranceApplicable: !!p.healthInsuranceApplicable, healthInsuranceScheme: p.healthInsuranceScheme || null, nssfNumber: p.nssfNumber || null, tin: p.tin || null, isActive: p.isActive !== false,
      });
      toast.success('Payroll profile saved'); onDone();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save'); }
  };
  const sel = (k, text, opts) => <TextField select fullWidth label={text} value={p?.[k] ?? ''} onChange={set(k)} sx={fieldSx}>{opts.map((o) => <MenuItem sx={{ fontSize: TYPE.body }} key={o} value={o}>{label(o)}</MenuItem>)}</TextField>;
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" PaperProps={dialogPaper}>
      <DialogTitle sx={dialogTitleSx}>Payroll profile: {empName(employee)}</DialogTitle>
      <DialogContent>
        {!p ? <Empty>Loading…</Empty> : (
          <Grid container spacing={2} sx={{ mt: 0 }}>
            <Grid item xs={12} sm={6}>{sel('category', 'Category', CATEGORIES)}</Grid>
            <Grid item xs={12} sm={6}>{sel('nssfArrangement', 'NSSF split', ['10_10', '5_15', 'EMPLOYER_FUNDED'])}</Grid>
            <Grid item xs={12} sm={6}>{sel('taxResidency', 'Tax residency', ['RESIDENT', 'NON_RESIDENT'])}</Grid>
            <Grid item xs={12} sm={6}>{sel('employmentType', 'Employment', ['PRIMARY', 'SECONDARY'])}</Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth label="NSSF number" value={p.nssfNumber || ''} onChange={set('nssfNumber')} sx={fieldSx} /></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth label="TIN" value={p.tin || ''} onChange={set('tin')} sx={fieldSx} /></Grid>
            <Grid item xs={12}><FormControlLabel slotProps={labelProps} control={<Switch checked={!!p.payeExempt} onChange={set('payeExempt')} />} label="PAYE exempt" /></Grid>
            <Grid item xs={12}><Divider /></Grid>
            <Grid item xs={12}><FormControlLabel slotProps={labelProps} control={<Switch checked={!!p.heslbApplicable} onChange={set('heslbApplicable')} />} label="HESLB beneficiary" /></Grid>
            {p.heslbApplicable && <>
              <Grid item xs={12} sm={6}><TextField fullWidth type="number" label="Balance owed" helperText="Deductions stop at zero" value={p.heslbBalance ?? ''} onChange={set('heslbBalance')} sx={fieldSx} /></Grid>
              <Grid item xs={12} sm={6}><TextField fullWidth type="number" label="Authorised higher rate %" helperText="Blank uses the statutory rate" value={p.heslbRate ?? ''} onChange={set('heslbRate')} sx={fieldSx} /></Grid>
            </>}
            <Grid item xs={12}><FormControlLabel slotProps={labelProps} control={<Switch checked={!!p.healthInsuranceApplicable} onChange={set('healthInsuranceApplicable')} />} label="Health insurance through payroll" /></Grid>
            {p.healthInsuranceApplicable && <Grid item xs={12} sm={6}><TextField fullWidth label="Scheme" helperText="Matches a health rule's variant, e.g. NHIF" value={p.healthInsuranceScheme || ''} onChange={set('healthInsuranceScheme')} sx={fieldSx} /></Grid>}
          </Grid>
        )}
      </DialogContent>
      <DialogActions sx={actionsSx}><Button variant="outlined" color="inherit" sx={hrButtonSx} onClick={onClose}>Cancel</Button><Button variant="contained" sx={hrButtonSx} onClick={save} disabled={!p}>Save</Button></DialogActions>
    </Dialog>
  );
}

export function PreviewDialog({ employee, onClose }) {
  const [periods, setPeriods] = useState([]);
  const [periodId, setPeriodId] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { if (employee) api.get('/payroll/periods').then((r) => { const list = r.data?.data || []; setPeriods(list); setPeriodId(list[0]?.id || ''); }).catch(() => {}); }, [employee]);
  useEffect(() => {
    if (!employee || !periodId) return;
    setData(null); setError('');
    api.post('/payroll/preview-employee', { employeeId: employee.id, periodId }, { _silent: true }).then((r) => setData(r.data.data)).catch((e) => setError(e.response?.data?.message || 'Could not calculate'));
  }, [employee, periodId]);
  if (!employee) return null;
  const res = data?.result;
  const row = (l, v, strong) => <AmountRow key={l} label={l} value={v} strong={strong} format={money} />;
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" PaperProps={dialogPaper}>
      <DialogTitle sx={dialogTitleSx}>Pay preview: {empName(employee)}</DialogTitle>
      <DialogContent>
        <TextField select fullWidth size="small" label="Period" value={periodId} onChange={(e) => setPeriodId(e.target.value)} sx={{ ...fieldSx, mt: 1, mb: 2 }}>
          {periods.map((p) => <MenuItem sx={{ fontSize: TYPE.body }} key={p.id} value={p.id}>{p.name} ({p.periodCode})</MenuItem>)}
        </TextField>
        {error && <Alert severity="error" sx={{ borderRadius: '12px', fontSize: TYPE.body }}>{error}</Alert>}
        {data?.salaryStructureMissing && <Alert severity="warning" sx={{ borderRadius: '12px', fontSize: TYPE.body }}>No salary structure in effect for this period.</Alert>}
        {(data?.issues || []).map((i) => <Alert key={i.code} severity="error" sx={{ mb: 1, borderRadius: '12px', fontSize: TYPE.body }}>{i.message}</Alert>)}
        {res && <>
          {data.unpaidDays > 0 && <Alert severity="info" sx={{ mb: 1, borderRadius: '12px', fontSize: TYPE.body }}>{data.unpaidDays} unpaid day(s) prorated.</Alert>}
          <SubHead sx={{ mt: 0.5 }}>Earnings</SubHead>
          {res.earnings.map((e) => row(e.name, e.amount))}
          {row('Gross pay', res.totals.grossPay, true)}
          <Divider sx={{ my: 1 }} />
          <SubHead>Deductions</SubHead>
          {res.deductions.map((d) => row(d.name, d.amount))}
          {row('Total deductions', res.totals.totalDeductions, true)}
          <Divider sx={{ my: 1 }} />
          {row('Taxable income', res.totals.taxableIncome)}
          {row('Net pay', res.totals.netPay, true)}
          <Divider sx={{ my: 1 }} />
          <SubHead>Employer contributions</SubHead>
          {res.employerContributions.map((c) => row(c.name, c.amount))}
          {row('Total employer cost', res.totals.employerCost, true)}
          {res.shortfalls.length > 0 && <Alert severity="warning" sx={{ mt: 1, borderRadius: '12px', fontSize: TYPE.body }}>Not fully deducted: {res.shortfalls.map((s) => s.name).join(', ')}.</Alert>}
        </>}
        <Note sx={{ mt: 1.5 }}>Nothing is saved. Approved trips, overtime, leave and deductions are included as they stand now.</Note>
      </DialogContent>
      <DialogActions sx={actionsSx}><Button variant="outlined" color="inherit" sx={hrButtonSx} onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

export default function SalaryStructures() {
  const { can } = usePayrollPermissions();
  const employees = useEmployeeOptions();
  const [structures, setStructures] = useState([]);
  const [open, setOpen] = useState(false);
  const [profileFor, setProfileFor] = useState(null);
  const [previewFor, setPreviewFor] = useState(null);
  const [q, setQ] = useState('');

  const load = useCallback(() => { api.get('/payroll/salary-structures').then((r) => setStructures(r.data?.data || [])).catch(() => setStructures([])); }, []);
  useEffect(load, [load]);
  const shown = useMemo(() => (q ? structures.filter((s) => `${s.employee?.employeeNo} ${empName(s.employee)}`.toLowerCase().includes(q.toLowerCase())) : structures), [structures, q]);
  const manage = can('payroll.salary.manage');

  const active = structures.filter((x) => x.isActive);
  const basicTotal = active.reduce((t, x) => t + Number(x.basicSalary || 0), 0);
  const people = new Set(active.map((x) => x.employeeId)).size;

  return (
    <Box>
      <HrPageHeader icon={SalaryIcon} title="Salary structures" subtitle="Confidential. Basic pay and allowances by effective date, and each employee's tax, NSSF, HESLB and health insurance setup"
        actions={manage && <Button variant="contained" startIcon={<AddIcon />} sx={hrButtonSx} onClick={() => setOpen(true)}>New structure</Button>} />
      <Box sx={fit(220)}>
        <Kpi icon={PeopleIcon} color={HR.primary} label="Employees with a structure" value={people}><Foot>{`${structures.length - active.length} ended structure${structures.length - active.length === 1 ? '' : 's'} kept`}</Foot></Kpi>
        <Kpi icon={BasicIcon} color={HR.green} label="Basic pay per month" value={money(basicTotal)}><Foot>All structures in force</Foot></Kpi>
        <Kpi icon={AvgIcon} color={HR.blue} label="Average basic" value={money(active.length ? basicTotal / active.length : 0)}><Foot>Allowances not included</Foot></Kpi>
      </Box>
      <Card sx={{ ...hrPanel, height: 'auto' }}>
        <TextField size="small" placeholder="Search employee" value={q} onChange={(e) => setQ(e.target.value)} sx={{ ...fieldSx, mb: 1.5, width: { xs: '100%', sm: 300 } }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
        {shown.length === 0 ? <PayEmpty icon={SalaryIcon} title="No salary structures" subtitle="Add one per employee; payroll blocks anyone without a structure." />
          : (
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small" sx={hrTableSx}>
                <TableHead><TableRow><TableCell>Employee</TableCell><TableCell align="right">Basic</TableCell><TableCell>Allowances</TableCell><TableCell>Effective</TableCell><TableCell /></TableRow></TableHead>
                <TableBody>
                  {shown.map((x) => (
                    <TableRow key={x.id} hover sx={{ opacity: x.isActive ? 1 : 0.55 }}>
                      <TableCell><Person name={empName(x.employee) || x.employeeId} sub={x.employee?.employeeNo} /></TableCell>
                      <TableCell align="right" sx={{ fontWeight: 850, whiteSpace: 'nowrap' }}>{money(x.basicSalary)}</TableCell>
                      <TableCell>
                        <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
                          {(x.components || []).map((c) => <Pill key={c.id} tone="primary">{`${c.name} ${c.calcBasis === 'FIXED' ? money(c.amount) : `${Number(c.percentage)}%`}`}</Pill>)}
                          {!(x.components || []).length && <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>None</Typography>}
                        </Stack>
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{dayText(x.effectiveFrom)}{x.effectiveTo ? ` – ${dayText(x.effectiveTo)}` : ''}{!x.isActive && ' (ended)'}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        {x.isActive && <Button size="small" sx={small} onClick={() => setPreviewFor({ id: x.employeeId, ...x.employee })}>Preview pay</Button>}
                        {x.isActive && can('payroll.configure') && <Button size="small" sx={small} onClick={() => setProfileFor({ id: x.employeeId, ...x.employee })}>Tax & statutory</Button>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          )}
      </Card>
      <StructureDialog open={open} employees={employees} onClose={() => setOpen(false)} onDone={() => { setOpen(false); load(); }} />
      <ProfileDialog employee={profileFor} onClose={() => setProfileFor(null)} onDone={() => setProfileFor(null)} />
      <PreviewDialog employee={previewFor} onClose={() => setPreviewFor(null)} />
    </Box>
  );
}
