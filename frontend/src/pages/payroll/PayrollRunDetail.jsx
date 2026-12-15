import { useEffect, useState, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import { Box, Card, Typography, Button, Stack, Table, TableHead, TableRow, TableCell, TableBody, DialogContent, Divider, Alert, MenuItem, TextField, Tabs, Tab, InputAdornment } from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import RunIcon from '@mui/icons-material/ReceiptLongOutlined';
import GrossIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import NetIcon from '@mui/icons-material/PaymentsOutlined';
import DedIcon from '@mui/icons-material/RemoveCircleOutline';
import CostIcon from '@mui/icons-material/BusinessCenterOutlined';
import StatIcon from '@mui/icons-material/AccountBalanceOutlined';
import SearchIcon from '@mui/icons-material/Search';
import { api, downloadFile, fetchBlobUrl } from '../../api/client.js';
import { Foot, HR, HrPageHeader, HrPanel, Kpi, Empty, Pill, fit, hrButtonSx, hrCard, hrFieldSx, hrTableSx } from '../../components/hr/hrUi.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { AmountRow, SubHead, dialogPaper, dialogTitleSx, tabsSx, toneOf } from './payrollUi.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { usePrompt } from '../../context/ConfirmContext.jsx';
import { usePayrollPermissions } from '../../utils/payrollPermissions.js';
import RunFinance from './RunFinance.jsx';
import RunNotes from './RunNotes.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { NameCell } from './payrollNames.jsx';
import { useApiData } from '../../api/useApiData.js';

const money = (n) => Number(n || 0).toLocaleString();
const SEV_TONE = { INFORMATION: 'info', WARNING: 'warning', HIGH_RISK: 'error', CRITICAL: 'error', BLOCKING: 'error' };
const words = (s) => String(s || '').replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const btn = hrButtonSx;
const RUN_TONE = { APPROVED: 'success', PAID: 'success', COMPLETED: 'success', REVIEW_REQUIRED: 'warning', CANCELLED: 'error', REVERSED: 'error', LOCKED: 'primary', PAYSLIPS_GENERATED: 'primary', PAYMENT_FILE_GENERATED: 'primary' };
const APPROVAL_STAGE = {
  HR_REVIEW: ['HR review', 'payroll.hr.approve'],
  FINANCE_REVIEW: ['Finance review', 'payroll.finance.approve'],
  GENERAL_MANAGER_REVIEW: ['General Manager review', 'payroll.gm.approve'],
  FINAL_APPROVAL: ['Final approval', 'payroll.final.approve'],
  GCFO_FINAL_APPROVAL: ['GCFO approval', 'payroll.final.approve'],
  GCEO_FINAL_APPROVAL: ['GCEO approval', 'payroll.final.approve'],
};

export default function PayrollRunDetail() {
  const { id } = useParams();
  const { toast } = useToast();
  const ask = usePrompt();
  const { can, perms } = usePayrollPermissions();
  const { user } = useAuth() || {};
  const canSlips = perms.includes('payroll.payslip.view.all');
  // Which names show beside each person (payroll, licence/NIDA, account): the company's choice.
  const display = useApiData('/payroll/display-settings');
  const [run, setRun] = useState(null);
  const [approvalWorkflow, setApprovalWorkflow] = useState(null);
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
    api.get(`/payroll/runs/${id}/preview`).then((r) => {
      const d = r.data.data;
      setRun(d.run); setLines(d.lines || []); setExceptions(d.exceptions || []); setApprovalWorkflow(d.approvalWorkflow);
    }).catch(() => {});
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
  const resolveEx = async (exId) => {
    const reason = await ask({ title: 'Override this exception?', label: 'Why is it safe to pay despite it?', required: true, confirmLabel: 'Override', tone: 'danger' });
    if (reason && reason.trim()) act(() => api.post(`/payroll/runs/${id}/exceptions/${exId}/resolve`, { status: 'OVERRIDDEN', reason }), 'Exception overridden');
  };
  const openSlip = async (slipId) => {
    try { const url = await fetchBlobUrl(`/payroll/payslips/${slipId}/pdf`); window.open(url, '_blank', 'noopener'); setTimeout(() => URL.revokeObjectURL(url), 60000); }
    catch { toast.error('Could not open the payslip'); }
  };
  const openLine = (lineId) => api.get(`/payroll/runs/${id}/lines/${lineId}`).then((r) => setLine(r.data.data));

  const shown = q ? lines.filter((l) => `${l.employee?.employeeNo} ${l.employee?.firstName} ${l.employee?.lastName} ${l.names?.registeredName || ''} ${l.names?.accountName || ''}`.toLowerCase().includes(q.toLowerCase())) : lines;
  const otherDed = (l) => Number(l.loanDeduction || 0) + Number(l.advanceDeduction || 0) + Number(l.otherDeductions || 0);

  if (!run) {
    return (
      <Box>
        <HrPageHeader icon={RunIcon} title="Payroll run" subtitle="Loading…" />
      </Box>
    );
  }

  const totals = [['PAYE', run.totalPaye], ['NSSF (EE)', run.totalNssfEmployee], ['NSSF (ER)', run.totalNssfEmployer], ['SDL', run.totalSdl], ['WCF', run.totalWcf]];
  const blocking = exceptions.filter((e) => e.severity === 'BLOCKING' && e.status === 'OPEN').length;
  const canReview = can('payroll.run.review');
  const approvalSteps = approvalWorkflow?.steps ?? [];
  const currentStage = approvalSteps.find((step) => step.eligible && can(APPROVAL_STAGE[step.stage]?.[1]))?.stage;
  const restartApproval = approvalWorkflow?.restartRequired;
  const openDecision = () => {
    setDecision({ stage: currentStage, decision: 'APPROVED', comment: '' });
    setDecideOpen(true);
  };

  const covers = run.employeeIds?.length ? `${run.employeeIds.length} named employee(s)` : run.departmentId ? 'One department' : (run.category ? run.category.replaceAll('_', ' ') : 'Whole company');
  const busyRow = ['LOCKED', 'PAYSLIPS_GENERATED', 'PAYMENT_FILE_GENERATED'].includes(run.status);

  return (
    <Box>
      <HrPageHeader
        icon={RunIcon}
        title={run.reference}
        subtitle={`${covers} · ${run.employeeCount} employees`}
        actions={<Pill tone={RUN_TONE[run.status] || toneOf(run.status)} sx={{ fontSize: TYPE.body, px: 1.5, py: 0.6 }}>{words(run.status)}</Pill>}
      />

      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 2, rowGap: 1 }}>
        {can('payroll.run.calculate') && ['DRAFT', 'CALCULATED', 'REVIEW_REQUIRED', 'CALCULATING'].includes(run.status) && <Button variant="contained" sx={btn} onClick={calculate} disabled={busy}>Calculate</Button>}
        {canReview && (restartApproval || ['CALCULATED', 'REVIEW_REQUIRED'].includes(run.status)) && <Button variant="outlined" sx={btn} onClick={submit} disabled={busy || blocking > 0}>{restartApproval ? 'Restart approval' : 'Submit for review'}</Button>}
        {currentStage && <Button variant="contained" color="success" sx={btn} onClick={openDecision} disabled={busy}>Record {APPROVAL_STAGE[currentStage][0]} decision</Button>}
        {can('payroll.lock') && run.status === 'APPROVED' && !restartApproval && <Button variant="contained" color="primary" sx={btn} onClick={lock} disabled={busy}>Lock</Button>}
        {can('payroll.run.review') && busyRow && <Button variant="outlined" sx={btn} onClick={payslips} disabled={busy}>{run.status === 'LOCKED' ? 'Generate payslips' : 'Regenerate payslips'}</Button>}
        {can('payroll.bankfile.generate') && busyRow && <Button variant="outlined" sx={btn} onClick={bankFile} disabled={busy}>Bank file</Button>}
        {can('payroll.reverse') && busyRow && <Button variant="outlined" color="error" sx={btn} onClick={reverse} disabled={busy}>Reverse</Button>}
      </Stack>

      {restartApproval && <Alert severity="warning" sx={{ mb: 2, borderRadius: '12px', fontSize: TYPE.body }}>Restart approval to apply this company’s final approval requirements to the run.</Alert>}
      {!restartApproval && approvalSteps.length > 0 && !['CALCULATED', 'REVIEW_REQUIRED', 'CANCELLED'].includes(run.status) && (
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" aria-label="Approval progress" sx={{ mb: 2 }}>
          {approvalSteps.map((step) => (
            <Pill key={step.stage} tone={step.pending ? 'warning' : step.decision === 'APPROVED' ? 'success' : 'neutral'}>
              {APPROVAL_STAGE[step.stage]?.[0] || words(step.stage)} · {step.pending ? 'Awaiting decision' : step.decision === 'PENDING' ? 'Upcoming' : words(step.decision)}
            </Pill>
          ))}
        </Stack>
      )}

      {blocking > 0 && <Alert severity="error" sx={{ mb: 2, borderRadius: '12px', fontSize: TYPE.body }}>{blocking} blocking exception(s). Fix the cause (salary structure, statutory rule, deductions) and recalculate before submitting.</Alert>}

      <Box sx={fit(220)}>
        <Kpi icon={GrossIcon} color={HR.green} label="Gross pay" value={money(run.totalGross)}><Foot>{`${run.employeeCount} employees`}</Foot></Kpi>
        <Kpi icon={DedIcon} color={HR.orange} label="Deductions" value={money(run.totalDeductions)}><Foot>Statutory and other</Foot></Kpi>
        <Kpi icon={NetIcon} color={HR.blue} label="Net pay" value={money(run.totalNet)}><Foot>Paid to employees</Foot></Kpi>
        <Kpi icon={CostIcon} color={HR.primary} label="Employer cost" value={money(run.totalEmployerCost)}><Foot>Gross plus employer contributions</Foot></Kpi>
      </Box>
      <HrPanel icon={StatIcon} title="Statutory totals" subtitle="Taken from pay or paid by the employer for this run" sx={{ height: 'auto', mb: 2 }}>
        <Box sx={{ ...fit(140, 1.25), mb: 0 }}>
          {totals.map(([label, val]) => (
            <Box key={label} sx={{ px: 1.5, py: 1.25, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.primary.main, t.palette.mode === 'light' ? 0.05 : 0.12) }}>
              <Typography color="text.secondary" sx={{ fontSize: TYPE.small, fontWeight: 750 }}>{label}</Typography>
              <Typography sx={{ fontSize: TYPE.section, fontWeight: 850, fontVariantNumeric: 'tabular-nums', wordBreak: 'break-word' }}>{money(val)}</Typography>
            </Box>
          ))}
        </Box>
      </HrPanel>

      <Card sx={hrCard}>
        <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="scrollable" scrollButtons="auto" sx={tabsSx}>
          <Tab value="employees" label={`Employees (${lines.length})`} />
          <Tab value="exceptions" label={`Exceptions (${exceptions.length})`} />
          {canSlips && <Tab value="payslips" label={`Payslips (${slips.length})`} />}
          <Tab value="finance" label="Finance" />
          <Tab value="notes" label="HR & Finance notes" />
        </Tabs>
        <Box sx={{ p: 2.25 }}>
          {tab === 'employees' && (
            <>
              <TextField size="small" placeholder="Search employee" value={q} onChange={(e) => setQ(e.target.value)} sx={{ ...hrFieldSx, mb: 1.5, width: { xs: '100%', sm: 300 } }}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small" sx={{ ...hrTableSx, minWidth: 1040 }}>
                  <TableHead><TableRow>
                    <TableCell>Employee</TableCell><TableCell align="right">Basic</TableCell><TableCell align="right">Gross</TableCell><TableCell align="right">NSSF</TableCell>
                    <TableCell align="right">Taxable</TableCell><TableCell align="right">PAYE</TableCell><TableCell align="right">HESLB</TableCell><TableCell align="right">Other ded.</TableCell>
                    <TableCell align="right">Total ded.</TableCell><TableCell align="right">Net</TableCell><TableCell align="right">Employer cost</TableCell>
                  </TableRow></TableHead>
                  <TableBody>
                    {shown.map((l) => (
                      <TableRow key={l.id} hover sx={{ cursor: 'pointer' }} onClick={() => openLine(l.id)}>
                        <TableCell sx={{ minWidth: 220 }}>
                          {l.names ? <NameCell person={{ name: `${l.employee?.firstName || ''} ${l.employee?.lastName || ''}`.trim() }} names={l.names} display={display.data} /> : <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{l.employee?.firstName} {l.employee?.lastName}</Typography>}
                          <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{l.employee?.employeeNo} · {String(l.category || '').replaceAll('_', ' ')}{Number(l.prorationFactor) < 1 ? ` · ${Math.round(Number(l.prorationFactor) * 100)}% of month` : ''}</Typography>
                        </TableCell>
                        <TableCell align="right">{money(l.basicSalary)}</TableCell>
                        <TableCell align="right">{money(l.grossPay)}</TableCell>
                        <TableCell align="right">{money(l.nssfEmployee)}</TableCell>
                        <TableCell align="right">{money(l.taxableIncome)}</TableCell>
                        <TableCell align="right">{money(l.paye)}</TableCell>
                        <TableCell align="right">{money(l.heslb)}</TableCell>
                        <TableCell align="right">{money(otherDed(l))}</TableCell>
                        <TableCell align="right">{money(l.totalDeductions)}</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 850 }}>{money(l.netPay)}</TableCell>
                        <TableCell align="right">{money(l.employerCost)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
              {!shown.length && <Empty>{lines.length ? 'Nobody matches this search.' : 'No employees in this run yet. Calculate it to fill the lines.'}</Empty>}
            </>
          )}
          {tab === 'exceptions' && (
            exceptions.length === 0 ? <Empty>No exceptions.</Empty>
              : (
                <Stack spacing={1}>
                  {exceptions.map((e) => (
                    <Box key={e.id} sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1.5, flexWrap: 'wrap', px: 1.5, py: 1.25, borderRadius: '12px', border: '1px solid', borderColor: (t) => t.palette.divider, bgcolor: (t) => (e.status === 'OPEN' && SEV_TONE[e.severity] === 'error' ? alpha(t.palette.error.main, 0.05) : 'transparent') }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', minWidth: 0, flex: 1 }}>
                        <Pill tone={SEV_TONE[e.severity] || 'info'}>{words(e.severity)}</Pill>
                        <Typography component="span" sx={{ fontSize: TYPE.body }}>{e.message}</Typography>
                      </Box>
                      {canReview && e.status === 'OPEN' && e.severity !== 'BLOCKING' && <Button size="small" variant="outlined" sx={{ ...btn, height: 32, fontSize: TYPE.small }} onClick={() => resolveEx(e.id)}>Override</Button>}
                      {e.status !== 'OPEN' && <Pill tone="info">{words(e.status)}</Pill>}
                    </Box>
                  ))}
                </Stack>
              )
          )}
          {tab === 'finance' && <RunFinance runId={id} status={run.status} />}
          {tab === 'notes' && <RunNotes runId={id} meId={user?.id} />}
          {tab === 'payslips' && (
            slips.length === 0 ? <Empty>No payslips yet. They are generated after the payroll is locked.</Empty>
              : (
                <Box sx={{ overflowX: 'auto' }}>
                  <Table size="small" sx={hrTableSx}>
                    <TableHead><TableRow><TableCell>Number</TableCell><TableCell>Employee</TableCell><TableCell align="right">Net pay</TableCell><TableCell /></TableRow></TableHead>
                    <TableBody>
                      {slips.map((p) => (
                        <TableRow key={p.id} hover>
                          <TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{p.number}</TableCell>
                          <TableCell>{p.data?.payrollName} <Typography component="span" color="text.secondary" sx={{ fontSize: TYPE.small }}>{p.data?.employeeNo}</Typography></TableCell>
                          <TableCell align="right" sx={{ fontWeight: 800 }}>{money(p.netPay)}</TableCell>
                          <TableCell align="right"><Button size="small" sx={{ ...btn, height: 32, fontSize: TYPE.small }} onClick={() => openSlip(p.id)}>Open PDF</Button></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Box>
              )
          )}
        </Box>
      </Card>

      {/* Line detail */}
      <Dialog open={!!line} onClose={() => setLine(null)} fullWidth maxWidth="sm" PaperProps={dialogPaper}>
        {line && <>
          <DialogTitle sx={dialogTitleSx}>{line.employee?.firstName} {line.employee?.lastName} — payslip detail</DialogTitle>
          <DialogContent>
            <SubHead sx={{ mt: 0.5 }}>Earnings</SubHead>
            {line.earnings.map((e) => <AmountRow key={e.id} label={e.name} value={e.amount} />)}
            <Divider sx={{ my: 1 }} />
            <SubHead>Deductions</SubHead>
            {line.deductions.map((d) => <AmountRow key={d.id} label={d.name} value={d.amount} />)}
            <Divider sx={{ my: 1 }} />
            <SubHead>Employer contributions</SubHead>
            {line.employerContributions.map((c) => <AmountRow key={c.id} label={c.name} value={c.amount} />)}
            <Divider sx={{ my: 1 }} />
            <AmountRow label="Taxable income" value={line.taxableIncome} />
            {Number(line.prorationFactor) < 1 && <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>Paid for {Math.round(Number(line.prorationFactor) * 1000) / 10}% of the period{line.inputSnapshot?.unpaidDays ? ` (${line.inputSnapshot.unpaidDays} unpaid day(s))` : ''}.</Typography>}
            <AmountRow label="Net pay" value={line.netPay} strong />
            <AmountRow label="Total employer cost" value={line.employerCost} />
          </DialogContent>
          <DialogActions sx={{ px: 3, py: 2 }}><Button variant="outlined" color="inherit" sx={btn} onClick={() => setLine(null)}>Close</Button></DialogActions>
        </>}
      </Dialog>

      {/* Decision */}
      <Dialog open={decideOpen} onClose={() => setDecideOpen(false)} fullWidth maxWidth="xs" PaperProps={dialogPaper}>
        <DialogTitle sx={dialogTitleSx}>Record approval decision</DialogTitle>
        <DialogContent>
          <Alert severity="info" sx={{ mt: 1, mb: 1, borderRadius: '12px', fontSize: TYPE.body }}>{APPROVAL_STAGE[decision.stage]?.[0]}</Alert>
          <TextField select fullWidth margin="normal" label="Decision" value={decision.decision} onChange={(e) => setDecision({ ...decision, decision: e.target.value })} sx={hrFieldSx}>
            {['APPROVED', 'RETURNED', 'REJECTED'].map((d) => <MenuItem key={d} value={d} sx={{ fontSize: TYPE.body }}>{d}</MenuItem>)}
          </TextField>
          <TextField fullWidth margin="normal" label="Comment" value={decision.comment} onChange={(e) => setDecision({ ...decision, comment: e.target.value })} sx={hrFieldSx} />
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}><Button variant="outlined" color="inherit" sx={btn} onClick={() => setDecideOpen(false)}>Cancel</Button><Button variant="contained" sx={btn} onClick={decide} disabled={busy}>Submit</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
