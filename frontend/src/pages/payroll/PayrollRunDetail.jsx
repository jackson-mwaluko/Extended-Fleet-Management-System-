import { useEffect, useState, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import { Box, Grid, Card, CardContent, Typography, Button, Chip, Stack, Table, TableHead, TableRow, TableCell, TableBody, Dialog, DialogTitle, DialogContent, DialogActions, Divider, Alert, MenuItem, TextField, Tabs, Tab } from '@mui/material';
import { api, downloadFile, fetchBlobUrl } from '../../api/client.js';
import { PageHeader } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { usePayrollPermissions } from '../../utils/payrollPermissions.js';
import RunFinance from './RunFinance.jsx';
import RunNotes from './RunNotes.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { NameCell } from './payrollNames.jsx';
import { useApiData } from '../../api/useApiData.js';

const money = (n) => Number(n || 0).toLocaleString();
const SEV_COLOR = { INFORMATION: 'default', WARNING: 'warning', HIGH_RISK: 'error', CRITICAL: 'error', BLOCKING: 'error' };

export default function PayrollRunDetail() {
  const { id } = useParams();
  const { toast } = useToast();
  const { can, perms } = usePayrollPermissions();
  const { user } = useAuth() || {};
  const canSlips = perms.includes('payroll.payslip.view.all');
  // Which names show beside each person (payroll, licence/NIDA, account): the company's choice.
  const display = useApiData('/payroll/display-settings');
  const [run, setRun] = useState(null);
  const [lines, setLines] = useState([]);
  const [exceptions, setExceptions] = useState([]);
  const [slips, setSlips] = useState([]);
  const [q, setQ] = useState('');
  const [tab, setTab] = useState('employees');
  const [line, setLine] = useState(null);
  const [busy, setBusy] = useState(false);
  const [decideOpen, setDecideOpen] = useState(false);
  const [decision, setDecision] = useState({ stage: '', decision: 'APPROVED', comment: '' });

  const load = useCallback(() => {
    api.get(`/payroll/runs/${id}/preview`).then((r) => { const d = r.data.data; setRun(d.run); setLines(d.lines || []); setExceptions(d.exceptions || []); }).catch(() => {});
    if (canSlips) api.get('/payroll/payslips', { params: { payrollRunId: id } }).then((r) => setSlips(r.data?.data || [])).catch(() => setSlips([]));
  }, [id, canSlips]);
  useEffect(load, [load]);

  const act = async (fn, okMsg) => { setBusy(true); try { await fn(); toast.success(okMsg); load(); } catch (e) { toast.error(e.response?.data?.message || 'Action failed'); } finally { setBusy(false); } };
  const calculate = () => act(() => api.post(`/payroll/runs/${id}/calculate`), 'Payroll calculated');
  const submit = () => act(() => api.post(`/payroll/runs/${id}/submit`), 'Submitted for review');
  const lock = () => act(() => api.post(`/payroll/runs/${id}/lock`, { reason: 'Locked from UI' }), 'Payroll locked');
  const reverse = () => act(() => api.post(`/payroll/runs/${id}/reverse`, { reason: 'Reversed from UI' }), 'Payroll reversed');
  const payslips = () => act(() => api.post(`/payroll/runs/${id}/payslips`), 'Payslips generated');
  const bankFile = () => act(async () => { const r = await api.post(`/payroll/runs/${id}/bank-file`, { method: 'BANK_TRANSFER' }); await downloadFile(`/payroll/bank-batches/${r.data.data.id}/download`, `${r.data.data.reference}.csv`); }, 'Bank file generated');
  const decide = () => act(() => api.post(`/payroll/runs/${id}/decide`, decision).then(() => setDecideOpen(false)), 'Decision recorded');
  const resolveEx = (exId) => {
    const reason = window.prompt('Why is it safe to pay despite this exception?');
    if (reason && reason.trim()) act(() => api.post(`/payroll/runs/${id}/exceptions/${exId}/resolve`, { status: 'OVERRIDDEN', reason }), 'Exception overridden');
  };
  const openSlip = async (slipId) => {
    try { const url = await fetchBlobUrl(`/payroll/payslips/${slipId}/pdf`); window.open(url, '_blank', 'noopener'); setTimeout(() => URL.revokeObjectURL(url), 60000); }
    catch { toast.error('Could not open the payslip'); }
  };
  const openLine = (lineId) => api.get(`/payroll/runs/${id}/lines/${lineId}`).then((r) => setLine(r.data.data));

  const shown = q ? lines.filter((l) => `${l.employee?.employeeNo} ${l.employee?.firstName} ${l.employee?.lastName} ${l.names?.registeredName || ''} ${l.names?.accountName || ''}`.toLowerCase().includes(q.toLowerCase())) : lines;
  const otherDed = (l) => Number(l.loanDeduction || 0) + Number(l.advanceDeduction || 0) + Number(l.otherDeductions || 0);

  if (!run) return <Box><PageHeader title="Payroll run" /><Typography color="text.secondary">Loading…</Typography></Box>;

  const totals = [['Gross', run.totalGross], ['PAYE', run.totalPaye], ['NSSF (EE)', run.totalNssfEmployee], ['NSSF (ER)', run.totalNssfEmployer], ['SDL', run.totalSdl], ['WCF', run.totalWcf], ['Deductions', run.totalDeductions], ['Net pay', run.totalNet], ['Employer cost', run.totalEmployerCost]];
  const blocking = exceptions.filter((e) => e.severity === 'BLOCKING' && e.status === 'OPEN').length;
  const canReview = can('payroll.run.review');
  const stageForStatus = {
    PENDING_HR_REVIEW: 'HR_REVIEW',
    PENDING_FINANCE_REVIEW: 'FINANCE_REVIEW',
    PENDING_GENERAL_MANAGER_REVIEW: 'GENERAL_MANAGER_REVIEW',
    PENDING_FINAL_APPROVAL: 'FINAL_APPROVAL',
  };
  const permissionForStage = {
    HR_REVIEW: 'payroll.hr.approve',
    FINANCE_REVIEW: 'payroll.finance.approve',
    GENERAL_MANAGER_REVIEW: 'payroll.gm.approve',
    FINAL_APPROVAL: 'payroll.final.approve',
  };
  const currentStage = stageForStatus[run.status] || '';
  const canDecideCurrentStage = !!currentStage && can(permissionForStage[currentStage]);
  const openDecision = () => {
    setDecision({ stage: currentStage, decision: 'APPROVED', comment: '' });
    setDecideOpen(true);
  };

  return (
    <Box>
      <PageHeader title={run.reference} subtitle={`${run.employeeIds?.length ? `${run.employeeIds.length} named employee(s)` : run.departmentId ? 'One department' : (run.category ? run.category.replaceAll('_', ' ') : 'Whole company')} · ${run.employeeCount} employees`}
        action={<Chip label={run.status.replaceAll('_', ' ')} color={run.status === 'APPROVED' || run.status === 'PAID' ? 'success' : run.status === 'REVIEW_REQUIRED' ? 'warning' : 'default'} />} />

      <Stack direction="row" spacing={1} flexWrap="wrap" sx={{ mb: 2, gap: 1 }}>
        {can('payroll.run.calculate') && ['DRAFT', 'CALCULATED', 'REVIEW_REQUIRED', 'CALCULATING'].includes(run.status) && <Button variant="contained" onClick={calculate} disabled={busy}>Calculate</Button>}
        {canReview && ['CALCULATED', 'REVIEW_REQUIRED'].includes(run.status) && <Button variant="outlined" onClick={submit} disabled={busy || blocking > 0}>Submit for review</Button>}
        {canDecideCurrentStage && <Button variant="contained" color="success" onClick={openDecision} disabled={busy}>Record {currentStage.replaceAll('_', ' ').toLowerCase()} decision</Button>}
        {can('payroll.lock') && run.status === 'APPROVED' && <Button variant="contained" color="primary" onClick={lock} disabled={busy}>Lock</Button>}
        {can('payroll.run.review') && ['LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED'].includes(run.status) && <Button variant="outlined" onClick={payslips} disabled={busy}>{run.status === 'LOCKED' ? 'Generate payslips' : 'Regenerate payslips'}</Button>}
        {can('payroll.bankfile.generate') && ['LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED'].includes(run.status) && <Button variant="outlined" onClick={bankFile} disabled={busy}>Bank file</Button>}
        {can('payroll.reverse') && ['LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED'].includes(run.status) && <Button variant="outlined" color="error" onClick={reverse} disabled={busy}>Reverse</Button>}
      </Stack>

      {blocking > 0 && <Alert severity="error" sx={{ mb: 2 }}>{blocking} blocking exception(s). Fix the cause (salary structure, statutory rule, deductions) and recalculate before submitting.</Alert>}

      <Grid container spacing={2} sx={{ mb: 2 }}>
        {totals.map(([label, val]) => (
          <Grid item xs={6} sm={4} md={2.4} key={label}>
            <Card variant="outlined"><CardContent sx={{ py: 1.5 }}>
              <Typography variant="caption" color="text.secondary">{label}</Typography>
              <Typography variant="h6" fontWeight={700}>{money(val)}</Typography>
            </CardContent></Card>
          </Grid>
        ))}
      </Grid>

      <Card variant="outlined">
        <Tabs value={tab} onChange={(_e, v) => setTab(v)} sx={{ px: 2, borderBottom: (t) => `1px solid ${t.palette.divider}` }}>
          <Tab value="employees" label={`Employees (${lines.length})`} />
          <Tab value="exceptions" label={`Exceptions (${exceptions.length})`} />
          {canSlips && <Tab value="payslips" label={`Payslips (${slips.length})`} />}
          <Tab value="finance" label="Finance" />
          <Tab value="notes" label="HR & Finance notes" />
        </Tabs>
        <CardContent>
          {tab === 'employees' && (
            <>
              <TextField size="small" placeholder="Search employee" value={q} onChange={(e) => setQ(e.target.value)} sx={{ mb: 1.5, width: 260 }} />
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead><TableRow>
                    <TableCell>Employee</TableCell><TableCell align="right">Basic</TableCell><TableCell align="right">Gross</TableCell><TableCell align="right">NSSF</TableCell>
                    <TableCell align="right">Taxable</TableCell><TableCell align="right">PAYE</TableCell><TableCell align="right">HESLB</TableCell><TableCell align="right">Other ded.</TableCell>
                    <TableCell align="right">Total ded.</TableCell><TableCell align="right">Net</TableCell><TableCell align="right">Employer cost</TableCell>
                  </TableRow></TableHead>
                  <TableBody>
                    {shown.map((l) => (
                      <TableRow key={l.id} hover sx={{ cursor: 'pointer' }} onClick={() => openLine(l.id)}>
                        <TableCell sx={{ minWidth: 200 }}>{l.names ? <NameCell person={{ name: `${l.employee?.firstName || ''} ${l.employee?.lastName || ''}`.trim() }} names={l.names} display={display.data} /> : <Typography variant="body2" fontWeight={600}>{l.employee?.firstName} {l.employee?.lastName}</Typography>}<Typography variant="caption" color="text.secondary">{l.employee?.employeeNo} · {String(l.category || '').replaceAll('_', ' ')}{Number(l.prorationFactor) < 1 ? ` · ${Math.round(Number(l.prorationFactor) * 100)}% of month` : ''}</Typography></TableCell>
                        <TableCell align="right">{money(l.basicSalary)}</TableCell>
                        <TableCell align="right">{money(l.grossPay)}</TableCell>
                        <TableCell align="right">{money(l.nssfEmployee)}</TableCell>
                        <TableCell align="right">{money(l.taxableIncome)}</TableCell>
                        <TableCell align="right">{money(l.paye)}</TableCell>
                        <TableCell align="right">{money(l.heslb)}</TableCell>
                        <TableCell align="right">{money(otherDed(l))}</TableCell>
                        <TableCell align="right">{money(l.totalDeductions)}</TableCell>
                        <TableCell align="right"><b>{money(l.netPay)}</b></TableCell>
                        <TableCell align="right">{money(l.employerCost)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            </>
          )}
          {tab === 'exceptions' && (
            exceptions.length === 0 ? <Typography color="text.secondary">No exceptions.</Typography>
              : (
                <Stack spacing={1}>
                  {exceptions.map((e) => (
                    <Box key={e.id} sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', p: 1.25, borderRadius: 2, border: (t) => `1px solid ${t.palette.divider}` }}>
                      <Box><Chip size="small" label={e.severity} color={SEV_COLOR[e.severity]} sx={{ mr: 1 }} /><Typography component="span" variant="body2">{e.message}</Typography></Box>
                      {canReview && e.status === 'OPEN' && e.severity !== 'BLOCKING' && <Button size="small" onClick={() => resolveEx(e.id)}>Override</Button>}
                      {e.status !== 'OPEN' && <Chip size="small" label={e.status} variant="outlined" />}
                    </Box>
                  ))}
                </Stack>
              )
          )}
          {tab === 'finance' && <RunFinance runId={id} status={run.status} />}
          {tab === 'notes' && <RunNotes runId={id} meId={user?.id} />}
          {tab === 'payslips' && (
            slips.length === 0 ? <Typography color="text.secondary">No payslips yet. They are generated after the payroll is locked.</Typography>
              : (
                <Table size="small">
                  <TableHead><TableRow><TableCell>Number</TableCell><TableCell>Employee</TableCell><TableCell align="right">Net pay</TableCell><TableCell /></TableRow></TableHead>
                  <TableBody>
                    {slips.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell>{p.number}</TableCell>
                        <TableCell>{p.data?.payrollName} <Typography component="span" variant="caption" color="text.secondary">{p.data?.employeeNo}</Typography></TableCell>
                        <TableCell align="right">{money(p.netPay)}</TableCell>
                        <TableCell align="right"><Button size="small" onClick={() => openSlip(p.id)}>Open PDF</Button></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )
          )}
        </CardContent>
      </Card>

      {/* Line detail */}
      <Dialog open={!!line} onClose={() => setLine(null)} fullWidth maxWidth="sm">
        {line && <>
          <DialogTitle>{line.employee?.firstName} {line.employee?.lastName} — payslip detail</DialogTitle>
          <DialogContent>
            <Typography variant="subtitle2" sx={{ mt: 1 }}>Earnings</Typography>
            {line.earnings.map((e) => <Row key={e.id} label={e.name} value={e.amount} />)}
            <Divider sx={{ my: 1 }} />
            <Typography variant="subtitle2">Deductions</Typography>
            {line.deductions.map((d) => <Row key={d.id} label={d.name} value={d.amount} />)}
            <Divider sx={{ my: 1 }} />
            <Typography variant="subtitle2">Employer contributions</Typography>
            {line.employerContributions.map((c) => <Row key={c.id} label={c.name} value={c.amount} />)}
            <Divider sx={{ my: 1 }} />
            <Row label="Taxable income" value={line.taxableIncome} />
            {Number(line.prorationFactor) < 1 && <Typography variant="caption" color="text.secondary">Paid for {Math.round(Number(line.prorationFactor) * 1000) / 10}% of the period{line.inputSnapshot?.unpaidDays ? ` (${line.inputSnapshot.unpaidDays} unpaid day(s))` : ''}.</Typography>}
            <Row label="Net pay" value={line.netPay} strong />
            <Row label="Total employer cost" value={line.employerCost} />
          </DialogContent>
          <DialogActions><Button onClick={() => setLine(null)}>Close</Button></DialogActions>
        </>}
      </Dialog>

      {/* Decision */}
      <Dialog open={decideOpen} onClose={() => setDecideOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>Record approval decision</DialogTitle>
        <DialogContent>
          <Alert severity="info" sx={{ mt: 1, mb: 1 }}>
            Current approval stage: <strong>{currentStage ? currentStage.replaceAll('_', ' ') : 'NOT AVAILABLE'}</strong>. FleetOps does not allow users to choose or skip approval stages.
          </Alert>
          <TextField select fullWidth margin="normal" label="Decision" value={decision.decision} onChange={(e) => setDecision({ ...decision, decision: e.target.value })}>
            {['APPROVED', 'RETURNED', 'REJECTED'].map((d) => <MenuItem key={d} value={d}>{d}</MenuItem>)}
          </TextField>
          <TextField fullWidth margin="normal" label="Comment" value={decision.comment} onChange={(e) => setDecision({ ...decision, comment: e.target.value })} />
        </DialogContent>
        <DialogActions><Button onClick={() => setDecideOpen(false)}>Cancel</Button><Button variant="contained" onClick={decide}>Submit</Button></DialogActions>
      </Dialog>
    </Box>
  );
}

function Row({ label, value, strong }) {
  return <Box sx={{ display: 'flex', justifyContent: 'space-between', py: 0.25 }}>
    <Typography variant="body2" fontWeight={strong ? 700 : 400}>{label}</Typography>
    <Typography variant="body2" fontWeight={strong ? 700 : 400}>{Number(value || 0).toLocaleString()}</Typography>
  </Box>;
}
