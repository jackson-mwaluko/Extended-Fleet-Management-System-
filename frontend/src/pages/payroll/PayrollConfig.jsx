import { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Card, DialogContent, FormControlLabel, Grid, IconButton, MenuItem, Stack, Switch, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Typography } from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import RulesIcon from '@mui/icons-material/GavelOutlined';
import TaxIcon from '@mui/icons-material/PercentRounded';
import { api } from '../../api/client.js';
import { Empty, HrPageHeader, IconTile, Pill, hrButtonSx, hrCard, hrFieldSx, hrTableSx } from '../../components/hr/hrUi.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { dayText, dialogPaper, dialogTitleSx, labelProps, tabsSx } from './payrollUi.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { usePayrollPermissions } from '../../utils/payrollPermissions.js';
import { money, label } from './payrollLookups.js';

const day = (d) => (d ? dayText(d) : '');
const fieldSx = hrFieldSx;
const small = { ...hrButtonSx, height: 32, px: 1.25, fontSize: TYPE.small };
const actionsSx = { px: 3, py: 2 };
const alertSx = { borderRadius: '12px', fontSize: TYPE.body };
/** A heading with a tinted icon inside the Rates tab. */
const Heading = ({ icon, children }) => <Stack direction="row" spacing={1.25} alignItems="center"><IconTile icon={icon} size={30} /><Typography component="h2" sx={{ fontSize: TYPE.section, fontWeight: 850 }}>{children}</Typography></Stack>;
const today = () => new Date().toISOString().slice(0, 10);
const RULE_TYPES = ['NSSF', 'PSSF', 'SDL', 'WCF', 'HESLB', 'NHIF', 'PAYE', 'UNION', 'WELFARE', 'OTHER'];
const ruleRate = (r) => [Number(r.employeeRate) ? `${Number(r.employeeRate)}% employee` : null, Number(r.employerRate) ? `${Number(r.employerRate)}% employer` : null, Number(r.fixedEmployee) ? `${money(r.fixedEmployee)} fixed` : null].filter(Boolean).join(' · ') || '—';
const live = (r) => new Date(r.effectiveFrom) <= new Date() && (!r.effectiveTo || new Date(r.effectiveTo) >= new Date()) && r.isActive !== false;

function Calculation({ canEdit }) {
  const { toast } = useToast();
  const [config, setConfig] = useState(null);
  useEffect(() => {
    api.get('/payroll/configuration').then((r) => setConfig({ prorationMethod: 'CALENDAR_DAYS', approvalMode: 'ANY_ONE', requireHrReview: true, requireFinanceReview: true, requireGeneralManagerReview: true, sdlEmployeeThreshold: 10, sdlExempt: false, wcfExempt: false, roundingMode: 'ROUND_2', maxDeductionPercent: '', insufficientNetRule: 'DEDUCT_PARTIAL', ...(r.data?.data || {}) })).catch(() => setConfig({}));
  }, []);
  if (!config) return <Empty>Loading…</Empty>;
  const set = (k) => (e) => setConfig({ ...config, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const save = async () => {
    try {
      await api.put('/payroll/configuration', { ...config, sdlEmployeeThreshold: Number(config.sdlEmployeeThreshold), maxDeductionPercent: config.maxDeductionPercent === '' || config.maxDeductionPercent == null ? null : Number(config.maxDeductionPercent) });
      toast.success('Settings saved');
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save'); }
  };
  const sel = (k, text, opts) => (
    <TextField select fullWidth label={text} value={config[k] ?? ''} onChange={set(k)} disabled={!canEdit} sx={fieldSx}>
      {opts.map((m) => <MenuItem sx={{ fontSize: TYPE.body }} key={m} value={m}>{label(m)}</MenuItem>)}
    </TextField>
  );
  const sw = (k, text, def = false) => <FormControlLabel slotProps={labelProps} control={<Switch checked={config[k] ?? def} onChange={set(k)} disabled={!canEdit} />} label={text} />;
  return (
    <>
      <Grid container spacing={2}>
        <Grid item xs={12} sm={6} md={4}>{sel('prorationMethod', 'Proration method', ['CALENDAR_DAYS', 'FIXED_30', 'WORKING_DAYS', 'SCHEDULED_DAYS', 'ATTENDANCE_DAYS'])}</Grid>
        <Grid item xs={12} sm={6} md={4}>{sel('roundingMode', 'Rounding', ['ROUND_2', 'ROUND_0'])}</Grid>
        <Grid item xs={12} sm={6} md={4}><TextField fullWidth type="number" label="Cap on voluntary deductions (% of gross)" helperText="Loans, advances and assigned deductions. Blank means no cap." value={config.maxDeductionPercent ?? ''} onChange={set('maxDeductionPercent')} disabled={!canEdit} sx={fieldSx} /></Grid>
        <Grid item xs={12} sm={6} md={4}>{sel('insufficientNetRule', 'When net pay cannot cover a deduction', ['DEDUCT_PARTIAL', 'CARRY_FORWARD', 'RAISE_EXCEPTION', 'REQUIRE_APPROVAL', 'PREVENT_FINALIZATION'])}</Grid>
        <Grid item xs={12} sm={6} md={4}>{sel('approvalMode', 'Final approval mode', ['ANY_ONE', 'GCFO_ONLY', 'GCEO_ONLY', 'GCFO_THEN_GCEO', 'BOTH_REQUIRED'])}</Grid>
        <Grid item xs={12} sm={6} md={4}><TextField fullWidth type="number" label="SDL headcount threshold" helperText="Used when the SDL rule sets none" value={config.sdlEmployeeThreshold ?? 10} onChange={set('sdlEmployeeThreshold')} disabled={!canEdit} sx={fieldSx} /></Grid>
        <Grid item xs={12} sm={6} md={4}>{sw('requireHrReview', 'HR review', true)}</Grid>
        <Grid item xs={12} sm={6} md={4}>{sw('requireFinanceReview', 'Finance review', true)}</Grid>
        <Grid item xs={12} sm={6} md={4}>{sw('requireGeneralManagerReview', 'General Manager review', true)}</Grid>
        <Grid item xs={12} sm={6} md={4}>{sw('sdlExempt', 'SDL exempt')}</Grid>
        <Grid item xs={12} sm={6} md={4}>{sw('wcfExempt', 'WCF exempt')}</Grid>
        <Grid item xs={12}><TextField fullWidth label="Payslip footer note" value={config.payslipFooterNote || ''} onChange={set('payslipFooterNote')} disabled={!canEdit} sx={fieldSx} /></Grid>
      </Grid>
      {canEdit && <Button variant="contained" sx={{ ...hrButtonSx, mt: 2 }} onClick={save}>Save settings</Button>}
    </>
  );
}

function BandsEditor({ bands, onChange }) {
  const setBand = (i, k, v) => onChange(bands.map((b, j) => (j === i ? { ...b, [k]: v } : b)));
  return (
    <Table size="small" sx={hrTableSx}>
      <TableHead><TableRow><TableCell>From</TableCell><TableCell>To</TableCell><TableCell>Rate %</TableCell><TableCell>Tax at "From"</TableCell><TableCell /></TableRow></TableHead>
      <TableBody>
        {bands.map((b, i) => (
          <TableRow key={i}>
            {['lowerBound', 'upperBound', 'rate', 'baseTax'].map((k) => (
              <TableCell key={k}><TextField size="small" type="number" value={b[k] ?? ''} placeholder={k === 'upperBound' ? 'No limit' : ''} onChange={(e) => setBand(i, k, e.target.value)} sx={fieldSx} /></TableCell>
            ))}
            <TableCell><IconButton size="small" aria-label="Remove band" onClick={() => onChange(bands.filter((_x, j) => j !== i))}><DeleteIcon fontSize="small" /></IconButton></TableCell>
          </TableRow>
        ))}
        <TableRow><TableCell colSpan={5}><Button size="small" startIcon={<AddIcon />} sx={small} onClick={() => onChange([...bands, { lowerBound: bands.at(-1)?.upperBound ?? 0, upperBound: '', rate: '', baseTax: '' }])}>Add band</Button></TableCell></TableRow>
      </TableBody>
    </Table>
  );
}

function SupersedeDialog({ target, onClose, onDone }) {
  const { toast } = useToast();
  const isTax = target?.kind === 'tax';
  const [form, setForm] = useState({});
  useEffect(() => {
    if (!target) return;
    const r = target.rule;
    setForm(isTax
      ? { effectiveFrom: today(), name: r.name, sourceReference: '', bands: (r.bands || []).map((b) => ({ lowerBound: Number(b.lowerBound), upperBound: b.upperBound == null ? '' : Number(b.upperBound), rate: Number(b.rate), baseTax: Number(b.baseTax) })) }
      : { effectiveFrom: today(), ruleName: r.ruleName, employeeRate: Number(r.employeeRate), employerRate: Number(r.employerRate), fixedEmployee: Number(r.fixedEmployee), maxAmount: r.maxAmount == null ? '' : Number(r.maxAmount), threshold: r.threshold == null ? '' : Number(r.threshold), calculationBasis: r.calculationBasis, sourceReference: '' });
  }, [target, isTax]);
  if (!target) return null;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const save = async () => {
    const body = { ...form };
    if (!isTax) for (const k of ['employeeRate', 'employerRate', 'fixedEmployee']) body[k] = Number(body[k] || 0);
    if (!isTax) for (const k of ['maxAmount', 'threshold']) body[k] = body[k] === '' ? null : Number(body[k]);
    if (isTax) body.bands = form.bands.map((b) => ({ ...b, upperBound: b.upperBound === '' ? null : b.upperBound }));
    try {
      await api.post(`/payroll/${isTax ? 'tax-rules' : 'statutory-rules'}/${target.rule.id}/supersede`, body);
      toast.success(`New version from ${day(form.effectiveFrom)}`);
      onDone();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save'); }
  };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth={isTax ? 'md' : 'sm'} PaperProps={dialogPaper}>
      <DialogTitle sx={dialogTitleSx}>New version of {isTax ? target.rule.name : target.rule.ruleName}</DialogTitle>
      <DialogContent>
        <Alert severity="info" sx={{ ...alertSx, mb: 2 }}>
          {target.rule.companyId ? 'The current version ends the day before. ' : 'The shared template stays as it is; this becomes your company\'s own version. '}
          Payrolls already calculated keep the rates they used.
        </Alert>
        <Grid container spacing={2}>
          <Grid item xs={12} sm={6}><TextField fullWidth type="date" label="Effective from" InputLabelProps={{ shrink: true }} value={form.effectiveFrom || ''} onChange={set('effectiveFrom')} sx={fieldSx} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth label="Source (Finance Act, circular…)" value={form.sourceReference || ''} onChange={set('sourceReference')} sx={fieldSx} /></Grid>
          {!isTax && <>
            <Grid item xs={12} sm={6} md={4}><TextField fullWidth type="number" label="Employee %" value={form.employeeRate ?? ''} onChange={set('employeeRate')} sx={fieldSx} /></Grid>
            <Grid item xs={12} sm={6} md={4}><TextField fullWidth type="number" label="Employer %" value={form.employerRate ?? ''} onChange={set('employerRate')} sx={fieldSx} /></Grid>
            <Grid item xs={12} sm={6} md={4}><TextField fullWidth type="number" label="Fixed (employee)" value={form.fixedEmployee ?? ''} onChange={set('fixedEmployee')} sx={fieldSx} /></Grid>
            <Grid item xs={12} sm={6} md={4}><TextField fullWidth select label="Calculated on" value={form.calculationBasis || 'GROSS'} onChange={set('calculationBasis')} sx={fieldSx}>{['GROSS', 'BASIC', 'TAXABLE'].map((b) => <MenuItem sx={{ fontSize: TYPE.body }} key={b} value={b}>{label(b)}</MenuItem>)}</TextField></Grid>
            <Grid item xs={12} sm={6} md={4}><TextField fullWidth type="number" label="Maximum" value={form.maxAmount ?? ''} onChange={set('maxAmount')} sx={fieldSx} /></Grid>
            <Grid item xs={12} sm={6} md={4}><TextField fullWidth type="number" label="Threshold" value={form.threshold ?? ''} onChange={set('threshold')} sx={fieldSx} /></Grid>
          </>}
          {isTax && <Grid item xs={12}><BandsEditor bands={form.bands || []} onChange={(bands) => setForm({ ...form, bands })} /></Grid>}
        </Grid>
      </DialogContent>
      <DialogActions sx={actionsSx}><Button variant="outlined" color="inherit" sx={hrButtonSx} onClick={onClose}>Cancel</Button><Button variant="contained" sx={hrButtonSx} onClick={save} disabled={!form.effectiveFrom}>Save version</Button></DialogActions>
    </Dialog>
  );
}

function NewRuleDialog({ open, onClose, onDone }) {
  const { toast } = useToast();
  const blank = { type: 'NHIF', variant: '', ruleName: '', calculationBasis: 'BASIC', employeeRate: '', employerRate: '', effectiveFrom: today(), sourceReference: '' };
  const [form, setForm] = useState(blank);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const save = async () => {
    try {
      await api.post('/payroll/statutory-rules', { ...form, variant: form.variant || null, employeeRate: Number(form.employeeRate || 0), employerRate: Number(form.employerRate || 0), isEmployerCost: ['SDL', 'WCF'].includes(form.type) });
      toast.success('Rule added'); setForm(blank); onDone();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not add the rule'); }
  };
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" PaperProps={dialogPaper}>
      <DialogTitle sx={dialogTitleSx}>Add a statutory rule</DialogTitle>
      <DialogContent>
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid item xs={12} sm={6}><TextField select fullWidth label="Type" value={form.type} onChange={set('type')} sx={fieldSx}>{RULE_TYPES.map((t) => <MenuItem sx={{ fontSize: TYPE.body }} key={t} value={t}>{t}</MenuItem>)}</TextField></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth label="Variant / scheme" helperText="e.g. NHIF, or NON_RESIDENT for PAYE" value={form.variant} onChange={set('variant')} sx={fieldSx} /></Grid>
          <Grid item xs={12}><TextField fullWidth label="Name" value={form.ruleName} onChange={set('ruleName')} sx={fieldSx} /></Grid>
          <Grid item xs={12} sm={4}><TextField fullWidth type="number" label="Employee %" value={form.employeeRate} onChange={set('employeeRate')} sx={fieldSx} /></Grid>
          <Grid item xs={12} sm={4}><TextField fullWidth type="number" label="Employer %" value={form.employerRate} onChange={set('employerRate')} sx={fieldSx} /></Grid>
          <Grid item xs={12} sm={4}><TextField select fullWidth label="On" value={form.calculationBasis} onChange={set('calculationBasis')} sx={fieldSx}>{['GROSS', 'BASIC', 'TAXABLE'].map((b) => <MenuItem sx={{ fontSize: TYPE.body }} key={b} value={b}>{label(b)}</MenuItem>)}</TextField></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth type="date" label="Effective from" InputLabelProps={{ shrink: true }} value={form.effectiveFrom} onChange={set('effectiveFrom')} sx={fieldSx} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth label="Source" value={form.sourceReference} onChange={set('sourceReference')} sx={fieldSx} /></Grid>
        </Grid>
      </DialogContent>
      <DialogActions sx={actionsSx}><Button variant="outlined" color="inherit" sx={hrButtonSx} onClick={onClose}>Cancel</Button><Button variant="contained" sx={hrButtonSx} onClick={save} disabled={!form.ruleName || !form.effectiveFrom}>Add</Button></DialogActions>
    </Dialog>
  );
}

function Rules({ canEdit }) {
  const [rules, setRules] = useState([]);
  const [taxRules, setTaxRules] = useState([]);
  const [target, setTarget] = useState(null);
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => {
    api.get('/payroll/statutory-rules').then((r) => setRules(r.data?.data || [])).catch(() => setRules([]));
    api.get('/payroll/tax-rules').then((r) => setTaxRules(r.data?.data || [])).catch(() => setTaxRules([]));
  }, []);
  useEffect(load, [load]);
  const done = () => { setTarget(null); setAdding(false); load(); };
  const chips = (r) => (
    <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
      {!r.companyId && <Pill tone="primary">Shared template</Pill>}
      {live(r) ? <Pill tone="success">In effect</Pill> : new Date(r.effectiveFrom) > new Date() ? <Pill tone="info">Future</Pill> : <Pill tone="warning">Ended</Pill>}
    </Stack>
  );
  return (
    <>
      <Box sx={{ mb: 1.5 }}><Heading icon={TaxIcon}>PAYE bands</Heading></Box>
      {taxRules.length === 0 && <Alert severity="warning" sx={alertSx}>No PAYE rule. Payroll runs will block until one exists.</Alert>}
      {taxRules.map((tr) => (
        <Box key={tr.id} sx={{ mb: 2.5, p: 1.75, borderRadius: '12px', border: '1px solid', borderColor: 'divider' }}>
          <Stack direction="row" spacing={1} alignItems="center" useFlexGap sx={{ mb: 1, flexWrap: 'wrap', rowGap: 0.75 }}>
            <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 800 }}>{tr.name}</Typography>{chips(tr)}
            <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{day(tr.effectiveFrom)}{tr.effectiveTo ? ` – ${day(tr.effectiveTo)}` : ' onwards'}</Typography>
            {canEdit && live(tr) && <Button size="small" variant="outlined" sx={{ ...small, ml: 'auto' }} onClick={() => setTarget({ kind: 'tax', rule: tr })}>New version</Button>}
          </Stack>
          <Box sx={{ overflowX: 'auto' }}>
          <Table size="small" sx={hrTableSx}>
            <TableHead><TableRow><TableCell>From</TableCell><TableCell>To</TableCell><TableCell align="right">Rate %</TableCell><TableCell align="right">Tax at "From"</TableCell></TableRow></TableHead>
            <TableBody>{(tr.bands || []).map((b) => <TableRow key={b.id}><TableCell>{money(b.lowerBound)}</TableCell><TableCell>{b.upperBound ? money(b.upperBound) : 'No limit'}</TableCell><TableCell align="right">{Number(b.rate)}</TableCell><TableCell align="right">{money(b.baseTax)}</TableCell></TableRow>)}</TableBody>
          </Table>
          </Box>
        </Box>
      ))}
      <Stack direction="row" justifyContent="space-between" alignItems="center" useFlexGap sx={{ mt: 3, mb: 1.5, flexWrap: 'wrap', rowGap: 1 }}>
        <Heading icon={RulesIcon}>Statutory rates</Heading>
        {canEdit && <Button size="small" variant="outlined" startIcon={<AddIcon />} sx={small} onClick={() => setAdding(true)}>Add rule</Button>}
      </Stack>
      <Box sx={{ overflowX: 'auto' }}>
      <Table size="small" sx={hrTableSx}>
        <TableHead><TableRow><TableCell>Rule</TableCell><TableCell>Rate</TableCell><TableCell>On</TableCell><TableCell>Dates</TableCell><TableCell>Status</TableCell><TableCell /></TableRow></TableHead>
        <TableBody>
          {rules.map((r) => (
            <TableRow key={r.id}>
              <TableCell><Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{r.ruleName}</Typography><Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{r.type}{r.variant ? ` · ${r.variant}` : ''}{r.sourceReference ? ` · ${r.sourceReference}` : ''}</Typography></TableCell>
              <TableCell>{ruleRate(r)}</TableCell>
              <TableCell>{label(r.calculationBasis)}</TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{day(r.effectiveFrom)}{r.effectiveTo ? ` – ${day(r.effectiveTo)}` : ' onwards'}</TableCell>
              <TableCell>{chips(r)}</TableCell>
              <TableCell align="right">{canEdit && live(r) && <Button size="small" variant="outlined" sx={small} onClick={() => setTarget({ kind: 'rule', rule: r })}>New version</Button>}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      </Box>
      <SupersedeDialog target={target} onClose={() => setTarget(null)} onDone={done} />
      <NewRuleDialog open={adding} onClose={() => setAdding(false)} onDone={done} />
    </>
  );
}

function History() {
  const [rows, setRows] = useState(null);
  useEffect(() => { api.get('/payroll/settings-history').then((r) => setRows(r.data?.data || [])).catch(() => setRows([])); }, []);
  if (!rows) return <Empty>Loading…</Empty>;
  if (!rows.length) return <Empty>No changes recorded yet.</Empty>;
  const describe = (m) => {
    const ch = m?.changes || m?.values || {};
    const parts = Object.entries(ch).map(([k, v]) => `${label(k)}: ${v.from ?? '—'} → ${v.to ?? '—'}`);
    if (m?.bands) parts.push('PAYE bands changed');
    if (m?.supersedes) parts.unshift(`New version from ${day(m.effectiveFrom)}`);
    return parts.join('; ') || '—';
  };
  return (
    <Box sx={{ overflowX: 'auto' }}>
    <Table size="small" sx={hrTableSx}>
      <TableHead><TableRow><TableCell>When</TableCell><TableCell>Who</TableCell><TableCell>What</TableCell><TableCell>Change</TableCell></TableRow></TableHead>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.id}>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{Number.isNaN(new Date(r.at).getTime()) ? '—' : new Date(r.at).toLocaleString('en-GB')}</TableCell>
            <TableCell>{r.by || '—'}</TableCell>
            <TableCell>{label(r.action)} {r.entity.replace('Payroll', '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()}</TableCell>
            <TableCell>{describe(r.metadata)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
    </Box>
  );
}

export default function PayrollConfig() {
  const { can } = usePayrollPermissions();
  const [tab, setTab] = useState(0);
  return (
    <Box>
      <HrPageHeader icon={RulesIcon} title="Statutory settings" subtitle="PAYE, NSSF, SDL, WCF, HESLB and health insurance rates by effective date, and how payroll is calculated" />
      <Card sx={hrCard}>
        <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="scrollable" scrollButtons="auto" sx={tabsSx}>
          <Tab label="Rates" /><Tab label="Calculation" /><Tab label="Change history" />
        </Tabs>
        <Box sx={{ p: 2.25 }}>
          {tab === 0 && <Rules canEdit={can('payroll.statutory.configure')} />}
          {tab === 1 && <Calculation canEdit={can('payroll.configure')} />}
          {tab === 2 && <History />}
        </Box>
      </Card>
    </Box>
  );
}
