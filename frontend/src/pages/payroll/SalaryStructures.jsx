import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Autocomplete, Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, FormControlLabel, Grid, IconButton, MenuItem, Stack, Switch, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { usePayrollPermissions } from '../../utils/payrollPermissions.js';
import dayjs from 'dayjs';
import { DatePicker } from '@mui/x-date-pickers';
import { money, label, empName, useEmployeeOptions } from './payrollLookups.js';

/** "1000000.5" → "1,000,000.5" while typing; keeps a trailing dot. */
export function withCommas(raw) {
  const clean = String(raw ?? '').replace(/[^\d.]/g, '');
  if (!clean) return '';
  const [whole, ...rest] = clean.split('.');
  const dec = rest.join('').slice(0, 2);
  return `${(whole || '0').replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${clean.includes('.') ? `.${dec}` : ''}`;
}
/** An amount box that shows thousands separators; the value stays plain digits. */
export function MoneyField({ value, onChange, currency = 'TZS', ...props }) {
  return (
    <TextField {...props} value={withCommas(value)} inputProps={{ inputMode: 'decimal', ...(props.inputProps || {}) }}
      onChange={(e) => onChange(withCommas(e.target.value).replace(/,/g, ''))}
      InputProps={{ startAdornment: currency ? <Typography component="span" sx={{ color: 'text.secondary', fontWeight: 700, mr: 1, fontSize: 'inherit' }}>{currency}</Typography> : undefined, ...(props.InputProps || {}) }} />
  );
}
/** A date box that opens the calendar when clicked anywhere; value is 'YYYY-MM-DD'. */
export function PickDate({ label: text, value, onChange, required }) {
  const [open, setOpen] = useState(false);
  return (
    <DatePicker label={text} value={value ? dayjs(value) : null} format="DD/MM/YYYY" open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)}
      onChange={(d) => onChange(d && d.isValid() ? d.format('YYYY-MM-DD') : '')}
      slotProps={{ textField: { fullWidth: true, required, onClick: () => setOpen(true) } }} />
  );
}
const firstOfMonth = () => dayjs().startOf('month').format('YYYY-MM-DD');

const CATEGORIES = ['NORMAL_STAFF', 'DRIVER', 'TRANSPORT_COORDINATOR', 'WORKSHOP_STAFF', 'MECHANIC', 'CASUAL_WORKER', 'TEMPORARY_EMPLOYEE', 'CONTRACT_EMPLOYEE', 'INTERN', 'CONSULTANT', 'MANAGEMENT', 'EXECUTIVE'];
const BASES = ['FIXED', 'PERCENT_BASIC', 'PERCENT_GROSS'];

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
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>{employee ? `${current ? 'Change' : 'Set'} salary: ${empName(employee)}` : 'New salary structure'}</DialogTitle>
      <DialogContent sx={{ pt: '10px !important' }}>
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid item xs={12} md={6} sx={{ display: employee ? 'none' : undefined }}>
            <Autocomplete options={employees} value={form.employee} onChange={(_e, v) => setForm({ ...form, employee: v })}
              getOptionLabel={(o) => `${empName(o)} (${o.employeeNo || ''})`} isOptionEqualToValue={(a, b) => a.id === b.id}
              renderInput={(params) => <TextField {...params} label="Employee" />} />
          </Grid>
          <Grid item xs={6} md={employee ? 6 : 3}><MoneyField fullWidth label="Basic salary (monthly)" value={form.basicSalary} onChange={(v) => setForm({ ...form, basicSalary: v })} /></Grid>
          <Grid item xs={6} md={employee ? 6 : 3}><PickDate label="Effective from" value={form.effectiveFrom} onChange={(v) => setForm({ ...form, effectiveFrom: v })} /></Grid>
        </Grid>
        <Typography variant="subtitle2" sx={{ mt: 2 }}>Allowances</Typography>
        {form.components.map((c, i) => (
          <Stack key={i} direction="row" spacing={1} alignItems="center" sx={{ mt: 1 }}>
            <TextField size="small" label="Name" value={c.name} onChange={(e) => setComp(i, 'name', e.target.value)} sx={{ flex: 2 }} />
            <TextField size="small" select label="Basis" value={c.calcBasis} onChange={(e) => setComp(i, 'calcBasis', e.target.value)} sx={{ flex: 1.3 }}>{BASES.map((b) => <MenuItem key={b} value={b}>{label(b)}</MenuItem>)}</TextField>
            {c.calcBasis === 'FIXED'
              ? <MoneyField size="small" currency="" label="Amount" value={c.amount} onChange={(v) => setComp(i, 'amount', v)} sx={{ flex: 1 }} />
              : <TextField size="small" type="number" label="%" value={c.percentage} onChange={(e) => setComp(i, 'percentage', e.target.value)} sx={{ flex: 1 }} />}
            <FormControlLabel control={<Switch size="small" checked={c.isTaxable} onChange={(e) => setComp(i, 'isTaxable', e.target.checked)} />} label="Taxable" />
            <FormControlLabel control={<Switch size="small" checked={c.isPensionable} onChange={(e) => setComp(i, 'isPensionable', e.target.checked)} />} label="NSSF" />
            <IconButton size="small" aria-label="Remove allowance" onClick={() => setForm({ ...form, components: form.components.filter((_x, j) => j !== i) })}><DeleteIcon fontSize="small" /></IconButton>
          </Stack>
        ))}
        <Button size="small" startIcon={<AddIcon />} sx={{ mt: 1 }} onClick={() => setForm({ ...form, components: [...form.components, { name: '', type: 'EARNING', calcBasis: 'FIXED', amount: '', percentage: '', isTaxable: true, isPensionable: false }] })}>Add allowance</Button>
        <Alert severity="info" sx={{ mt: 2 }}>The current structure ends the day before this one starts.</Alert>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" disabled={!form.employee || !form.basicSalary || !form.effectiveFrom} onClick={save}>Save</Button></DialogActions>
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
  const sel = (k, text, opts) => <TextField select fullWidth label={text} value={p?.[k] ?? ''} onChange={set(k)}>{opts.map((o) => <MenuItem key={o} value={o}>{label(o)}</MenuItem>)}</TextField>;
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Payroll profile: {empName(employee)}</DialogTitle>
      <DialogContent>
        {!p ? <Typography color="text.secondary">Loading…</Typography> : (
          <Grid container spacing={2} sx={{ mt: 0 }}>
            <Grid item xs={6}>{sel('category', 'Category', CATEGORIES)}</Grid>
            <Grid item xs={6}>{sel('nssfArrangement', 'NSSF split', ['10_10', '5_15', 'EMPLOYER_FUNDED'])}</Grid>
            <Grid item xs={6}>{sel('taxResidency', 'Tax residency', ['RESIDENT', 'NON_RESIDENT'])}</Grid>
            <Grid item xs={6}>{sel('employmentType', 'Employment', ['PRIMARY', 'SECONDARY'])}</Grid>
            <Grid item xs={6}><TextField fullWidth label="NSSF number" value={p.nssfNumber || ''} onChange={set('nssfNumber')} /></Grid>
            <Grid item xs={6}><TextField fullWidth label="TIN" value={p.tin || ''} onChange={set('tin')} /></Grid>
            <Grid item xs={12}><FormControlLabel control={<Switch checked={!!p.payeExempt} onChange={set('payeExempt')} />} label="PAYE exempt" /></Grid>
            <Grid item xs={12}><Divider /></Grid>
            <Grid item xs={12}><FormControlLabel control={<Switch checked={!!p.heslbApplicable} onChange={set('heslbApplicable')} />} label="HESLB beneficiary" /></Grid>
            {p.heslbApplicable && <>
              <Grid item xs={6}><TextField fullWidth type="number" label="Balance owed" helperText="Deductions stop at zero" value={p.heslbBalance ?? ''} onChange={set('heslbBalance')} /></Grid>
              <Grid item xs={6}><TextField fullWidth type="number" label="Authorised higher rate %" helperText="Blank uses the statutory rate" value={p.heslbRate ?? ''} onChange={set('heslbRate')} /></Grid>
            </>}
            <Grid item xs={12}><FormControlLabel control={<Switch checked={!!p.healthInsuranceApplicable} onChange={set('healthInsuranceApplicable')} />} label="Health insurance through payroll" /></Grid>
            {p.healthInsuranceApplicable && <Grid item xs={6}><TextField fullWidth label="Scheme" helperText="Matches a health rule's variant, e.g. NHIF" value={p.healthInsuranceScheme || ''} onChange={set('healthInsuranceScheme')} /></Grid>}
          </Grid>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" onClick={save} disabled={!p}>Save</Button></DialogActions>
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
  const row = (l, v, strong) => <Stack key={l} direction="row" justifyContent="space-between" sx={{ py: 0.25 }}><Typography variant="body2" fontWeight={strong ? 700 : 400}>{l}</Typography><Typography variant="body2" fontWeight={strong ? 700 : 400}>{money(v)}</Typography></Stack>;
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Pay preview: {empName(employee)}</DialogTitle>
      <DialogContent>
        <TextField select fullWidth size="small" label="Period" value={periodId} onChange={(e) => setPeriodId(e.target.value)} sx={{ mt: 1, mb: 2 }}>
          {periods.map((p) => <MenuItem key={p.id} value={p.id}>{p.name} ({p.periodCode})</MenuItem>)}
        </TextField>
        {error && <Alert severity="error">{error}</Alert>}
        {data?.salaryStructureMissing && <Alert severity="warning">No salary structure in effect for this period.</Alert>}
        {(data?.issues || []).map((i) => <Alert key={i.code} severity="error" sx={{ mb: 1 }}>{i.message}</Alert>)}
        {res && <>
          {data.unpaidDays > 0 && <Alert severity="info" sx={{ mb: 1 }}>{data.unpaidDays} unpaid day(s) prorated.</Alert>}
          <Typography variant="subtitle2">Earnings</Typography>
          {res.earnings.map((e) => row(e.name, e.amount))}
          {row('Gross pay', res.totals.grossPay, true)}
          <Divider sx={{ my: 1 }} />
          <Typography variant="subtitle2">Deductions</Typography>
          {res.deductions.map((d) => row(d.name, d.amount))}
          {row('Total deductions', res.totals.totalDeductions, true)}
          <Divider sx={{ my: 1 }} />
          {row('Taxable income', res.totals.taxableIncome)}
          {row('Net pay', res.totals.netPay, true)}
          <Divider sx={{ my: 1 }} />
          <Typography variant="subtitle2">Employer contributions</Typography>
          {res.employerContributions.map((c) => row(c.name, c.amount))}
          {row('Total employer cost', res.totals.employerCost, true)}
          {res.shortfalls.length > 0 && <Alert severity="warning" sx={{ mt: 1 }}>Not fully deducted: {res.shortfalls.map((s) => s.name).join(', ')}.</Alert>}
        </>}
        <Typography variant="caption" color="text.secondary">Nothing is saved. Approved trips, overtime, leave and deductions are included as they stand now.</Typography>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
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

  return (
    <Box>
      <PageHeader title="Salary structures" subtitle="Confidential. Basic pay and allowances by effective date, and each employee's tax, NSSF, HESLB and health insurance setup"
        action={manage && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>New structure</Button>} />
      <Card variant="outlined"><CardContent>
        <TextField size="small" placeholder="Search employee" value={q} onChange={(e) => setQ(e.target.value)} sx={{ mb: 1.5, width: 260 }} />
        {shown.length === 0 ? <EmptyState title="No salary structures" subtitle="Add one per employee; payroll blocks anyone without a structure." />
          : (
            <Table size="small">
              <TableHead><TableRow><TableCell>Employee</TableCell><TableCell align="right">Basic</TableCell><TableCell>Allowances</TableCell><TableCell>Effective</TableCell><TableCell /></TableRow></TableHead>
              <TableBody>
                {shown.map((s) => (
                  <TableRow key={s.id} sx={{ opacity: s.isActive ? 1 : 0.55 }}>
                    <TableCell><Typography variant="body2" fontWeight={600}>{empName(s.employee) || s.employeeId}</Typography><Typography variant="caption" color="text.secondary">{s.employee?.employeeNo}</Typography></TableCell>
                    <TableCell align="right"><b>{money(s.basicSalary)}</b></TableCell>
                    <TableCell>{(s.components || []).map((c) => <Chip key={c.id} size="small" sx={{ mr: 0.5 }} label={`${c.name} ${c.calcBasis === 'FIXED' ? money(c.amount) : `${Number(c.percentage)}%`}`} />)}</TableCell>
                    <TableCell>{new Date(s.effectiveFrom).toLocaleDateString('en-GB')}{s.effectiveTo ? ` – ${new Date(s.effectiveTo).toLocaleDateString('en-GB')}` : ''}{!s.isActive && ' (ended)'}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {s.isActive && <Button size="small" onClick={() => setPreviewFor({ id: s.employeeId, ...s.employee })}>Preview pay</Button>}
                      {s.isActive && can('payroll.configure') && <Button size="small" onClick={() => setProfileFor({ id: s.employeeId, ...s.employee })}>Tax & statutory</Button>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
      </CardContent></Card>
      <StructureDialog open={open} employees={employees} onClose={() => setOpen(false)} onDone={() => { setOpen(false); load(); }} />
      <ProfileDialog employee={profileFor} onClose={() => setProfileFor(null)} onDone={() => setProfileFor(null)} />
      <PreviewDialog employee={previewFor} onClose={() => setPreviewFor(null)} />
    </Box>
  );
}
