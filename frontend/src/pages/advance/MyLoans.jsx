import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, CardContent, Grid, Typography, TextField, MenuItem, Button, Table, TableHead, TableRow,
  TableCell, TableBody, Dialog, DialogTitle, DialogContent, DialogActions, Divider, Stack, Chip, Tabs, Tab,
} from '@mui/material';
import { api } from '../../api/client.js';
import { PageHeader, StatCard, EmptyState, StatusChip } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { can, canManageLoans } from '../../utils/advancePermissions.js';

const money = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function MyLoans() {
  const { toast } = useToast();
  const { user } = useAuth();
  const manage = canManageLoans(user);
  const [tab, setTab] = useState(0);
  const [rows, setRows] = useState([]);
  const [types, setTypes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ principal: '', interestMethod: 'INTEREST_FREE', interestRate: 0, numberOfInstallments: 12, processingFee: 0, reason: '' });
  const [quote, setQuote] = useState(null);
  const [schedule, setSchedule] = useState(null);

  const mine = tab === 0 || !manage;
  const load = useCallback(() => {
    setLoading(true);
    api.get(mine ? '/loans/mine' : '/loans').then((r) => setRows(r.data?.data || [])).catch(() => setRows([])).finally(() => setLoading(false));
  }, [mine]);
  useEffect(load, [load]);
  useEffect(() => { api.get('/loans/types').then((r) => setTypes(r.data?.data || [])).catch(() => setTypes([])); }, []);

  useEffect(() => {
    if (!form.principal || Number(form.principal) <= 0) { setQuote(null); return undefined; }
    const t = setTimeout(async () => {
      try {
        const r = await api.post('/loans/quote', { principal: Number(form.principal), interestMethod: form.interestMethod, interestRate: Number(form.interestRate), numberOfInstallments: Number(form.numberOfInstallments), processingFee: Number(form.processingFee) });
        setQuote(r.data?.data || null);
      } catch { setQuote(null); }
    }, 450);
    return () => clearTimeout(t);
  }, [form.principal, form.interestMethod, form.interestRate, form.numberOfInstallments, form.processingFee]);

  const apply = async () => {
    try {
      const created = await api.post('/loans', { principal: Number(form.principal), interestMethod: form.interestMethod, interestRate: Number(form.interestRate), numberOfInstallments: Number(form.numberOfInstallments), processingFee: Number(form.processingFee), reason: form.reason });
      await api.post(`/loans/${created.data.data.id}/submit`);
      toast.success('Loan request submitted'); setForm({ ...form, principal: '', reason: '' }); setQuote(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not submit loan'); }
  };

  const act = async (loan, action, body) => {
    try { await api.post(`/loans/${loan.id}/${action}`, body || {}); toast.success(`Loan ${action}`); load(); }
    catch (e) { toast.error(e.response?.data?.message || `${action} failed`); }
  };
  const viewSchedule = async (loan) => {
    try { const r = await api.get(`/loans/${loan.id}/schedule`); setSchedule({ loan, rows: r.data?.data || [] }); }
    catch { toast.error('Could not load schedule'); }
  };

  const actionsFor = (l) => {
    const out = [];
    if (l.status === 'PENDING_APPROVAL' && can(user, 'loan.approve')) out.push(<Button key="a" size="small" onClick={() => act(l, 'decide', { stage: 'FINAL', decision: 'APPROVED' })}>Approve</Button>);
    if (l.status === 'APPROVED' && can(user, 'loan.disburse')) out.push(<Button key="d" size="small" variant="contained" onClick={() => act(l, 'disburse')}>Disburse</Button>);
    if (['ACTIVE', 'PARTIALLY_REPAID', 'RESCHEDULED', 'DISBURSED'].includes(l.status) && can(user, 'loan.repayment.manage')) {
      out.push(<Button key="r" size="small" onClick={() => { const amt = prompt('Repayment amount'); if (amt) act(l, 'repay', { amount: Number(amt) }); }}>Repay</Button>);
    }
    if (['ACTIVE', 'PARTIALLY_REPAID'].includes(l.status) && can(user, 'loan.manage')) {
      out.push(<Button key="s" size="small" color="warning" onClick={() => act(l, 'settle')}>Settle</Button>);
      out.push(<Button key="w" size="small" color="error" onClick={() => { const reason = prompt('Write-off reason'); if (reason) act(l, 'write-off', { reason }); }}>Write-off</Button>);
    }
    return out;
  };

  return (
    <Box>
      <PageHeader title="Employee Loans" subtitle="Apply for a loan, view your amortization schedule and balance" />
      {manage && (
        <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
          <Tab label="My loans" /><Tab label="All loans (manage)" />
        </Tabs>
      )}

      {mine && (
        <Grid container spacing={2}>
          <Grid item xs={12} md={5}>
            <Card variant="outlined"><CardContent>
              <Typography variant="subtitle1" fontWeight={700} gutterBottom>Apply for a loan</Typography>
              <Stack spacing={2}>
                <TextField label="Principal" type="number" size="small" value={form.principal} onChange={(e) => setForm({ ...form, principal: e.target.value })} fullWidth />
                {types.length > 0 && (
                  <TextField label="Loan type" select size="small" value={form.loanTypeId || ''} onChange={(e) => { const t = types.find((x) => x.id === e.target.value); setForm({ ...form, loanTypeId: e.target.value, interestMethod: t?.interestMethod || form.interestMethod, interestRate: t?.defaultInterestRate ?? form.interestRate }); }} fullWidth>
                    <MenuItem value="">— none —</MenuItem>
                    {types.map((t) => <MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>)}
                  </TextField>
                )}
                <TextField label="Interest method" select size="small" value={form.interestMethod} onChange={(e) => setForm({ ...form, interestMethod: e.target.value })} fullWidth>
                  <MenuItem value="INTEREST_FREE">No interest</MenuItem>
                  <MenuItem value="FLAT_RATE">Flat rate</MenuItem>
                  <MenuItem value="REDUCING_BALANCE">Reducing balance</MenuItem>
                </TextField>
                {form.interestMethod !== 'INTEREST_FREE' && <TextField label="Interest rate (annual %)" type="number" size="small" value={form.interestRate} onChange={(e) => setForm({ ...form, interestRate: e.target.value })} fullWidth />}
                <TextField label="Number of installments" type="number" size="small" value={form.numberOfInstallments} onChange={(e) => setForm({ ...form, numberOfInstallments: e.target.value })} fullWidth />
                <TextField label="Processing fee" type="number" size="small" value={form.processingFee} onChange={(e) => setForm({ ...form, processingFee: e.target.value })} fullWidth />
                <TextField label="Reason" size="small" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} fullWidth multiline minRows={2} />
                <Button variant="contained" disabled={!form.principal} onClick={apply}>Submit loan request</Button>
              </Stack>
            </CardContent></Card>
          </Grid>
          <Grid item xs={12} md={7}>
            <Card variant="outlined" sx={{ minHeight: 220 }}><CardContent>
              <Typography variant="subtitle1" fontWeight={700} gutterBottom>Amortization preview</Typography>
              {!quote ? <Typography color="text.secondary">Enter a principal to preview the repayment schedule.</Typography> : (
                <>
                  <Grid container spacing={1.5} sx={{ mb: 1 }}>
                    <Grid item xs={4}><StatCard label="Installment" value={money(quote.installment)} color="primary" /></Grid>
                    <Grid item xs={4}><StatCard label="Total interest" value={money(quote.totalInterest)} color="warning" /></Grid>
                    <Grid item xs={4}><StatCard label="Net disbursed" value={money(quote.netDisbursed)} color="success" /></Grid>
                  </Grid>
                  <Box sx={{ maxHeight: 260, overflow: 'auto' }}>
                    <Table size="small" stickyHeader>
                      <TableHead><TableRow><TableCell>#</TableCell><TableCell>Period</TableCell><TableCell align="right">Principal</TableCell><TableCell align="right">Interest</TableCell><TableCell align="right">Total</TableCell><TableCell align="right">Balance</TableCell></TableRow></TableHead>
                      <TableBody>{quote.rows.map((r) => (
                        <TableRow key={r.sequence}><TableCell>{r.sequence}</TableCell><TableCell>{r.period}</TableCell><TableCell align="right">{money(r.principalDue)}</TableCell><TableCell align="right">{money(r.interestDue)}</TableCell><TableCell align="right">{money(r.totalDue)}</TableCell><TableCell align="right">{money(r.closingBalance)}</TableCell></TableRow>
                      ))}</TableBody>
                    </Table>
                  </Box>
                </>
              )}
            </CardContent></Card>
          </Grid>
        </Grid>
      )}

      <Card variant="outlined" sx={{ mt: 2 }}><CardContent>
        <Typography variant="subtitle1" fontWeight={700} gutterBottom>{mine ? 'My loans' : 'All loans'}</Typography>
        {loading ? <Typography color="text.secondary">Loading…</Typography>
          : rows.length === 0 ? <EmptyState title="No loans" subtitle={mine ? 'Apply for a loan above.' : 'No loans in scope.'} />
            : (
              <Table size="small">
                <TableHead><TableRow>
                  <TableCell>Reference</TableCell>{!mine && <TableCell>Employee</TableCell>}<TableCell>Method</TableCell>
                  <TableCell align="right">Principal</TableCell><TableCell align="right">Installment</TableCell><TableCell align="right">Outstanding</TableCell>
                  <TableCell>Status</TableCell><TableCell align="right">Actions</TableCell>
                </TableRow></TableHead>
                <TableBody>
                  {rows.map((l) => (
                    <TableRow key={l.id} hover>
                      <TableCell>{l.reference}</TableCell>
                      {!mine && <TableCell>{l.employee?.firstName} {l.employee?.lastName}</TableCell>}
                      <TableCell><Chip size="small" label={(l.type || '').replace(/_/g, ' ')} /></TableCell>
                      <TableCell align="right">{money(l.principal)}</TableCell>
                      <TableCell align="right">{money(l.installment)}</TableCell>
                      <TableCell align="right">{money(l.outstanding)}</TableCell>
                      <TableCell><StatusChip value={l.status} /></TableCell>
                      <TableCell align="right"><Stack direction="row" spacing={0.5} justifyContent="flex-end" flexWrap="wrap"><Button size="small" onClick={() => viewSchedule(l)}>Schedule</Button>{actionsFor(l)}</Stack></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
      </CardContent></Card>

      <Dialog open={!!schedule} onClose={() => setSchedule(null)} maxWidth="md" fullWidth>
        <DialogTitle>Repayment schedule — {schedule?.loan?.reference}</DialogTitle>
        <DialogContent dividers>
          {schedule?.rows?.length ? (
            <Table size="small"><TableHead><TableRow><TableCell>#</TableCell><TableCell>Period</TableCell><TableCell align="right">Principal</TableCell><TableCell align="right">Interest</TableCell><TableCell align="right">Total</TableCell><TableCell align="right">Balance</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
              <TableBody>{schedule.rows.map((r) => (
                <TableRow key={r.id}><TableCell>{r.sequence}</TableCell><TableCell>{r.period}</TableCell><TableCell align="right">{money(r.principalDue)}</TableCell><TableCell align="right">{money(r.interestDue)}</TableCell><TableCell align="right">{money(r.totalDue)}</TableCell><TableCell align="right">{money(r.closingBalance)}</TableCell><TableCell><StatusChip value={r.status} /></TableCell></TableRow>
              ))}</TableBody></Table>
          ) : <Typography color="text.secondary">No schedule yet — it is generated at disbursement.</Typography>}
        </DialogContent>
        <DialogActions><Button onClick={() => setSchedule(null)}>Close</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
