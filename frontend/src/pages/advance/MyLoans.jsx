/*
 * Employee Loans: counts and balance, an application form with a live
 * amortization preview, and the loans with repayment progress. Loan managers
 * also get an "All loans" tab with approve, disburse, repay, settle and
 * write-off.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { isModuleEnabled } from '../../utils/moduleAccess.js';
import {
  Box, Button, Card, CircularProgress, DialogContent, IconButton, InputAdornment, LinearProgress, Menu, MenuItem, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import LoanIcon from '@mui/icons-material/AccountBalanceOutlined';
import ListIcon from '@mui/icons-material/ListAltRounded';
import ActiveIcon from '@mui/icons-material/TrendingUpRounded';
import BalanceIcon from '@mui/icons-material/LayersOutlined';
import ClockIcon from '@mui/icons-material/ScheduleRounded';
import CheckIcon from '@mui/icons-material/CheckRounded';
import CrossIcon from '@mui/icons-material/CloseRounded';
import AddIcon from '@mui/icons-material/AddRounded';
import SendIcon from '@mui/icons-material/SendOutlined';
import ChartIcon from '@mui/icons-material/BarChartRounded';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import PercentIcon from '@mui/icons-material/PercentRounded';
import WalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import DocIcon from '@mui/icons-material/DescriptionOutlined';
import SearchIcon from '@mui/icons-material/Search';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import ViewIcon from '@mui/icons-material/VisibilityOutlined';
import MoreIcon from '@mui/icons-material/MoreVertRounded';
import { api } from '../../api/client.js';
import { termOptions, fitTerm, termLabel } from '../../utils/repaymentTerms.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { can, canManageLoans } from '../../utils/advancePermissions.js';
import { TYPE } from '../../theme/typeScale.js';
import { fit, hrTableSx } from '../../components/hr/hrUi.jsx';
import { card, btn, field, labelSx, money, fmtDate, monthText, inWindow, WINDOWS, Pill, Hero, Figure, Tile, SectionTitle } from '../../components/advance/advanceUi.jsx';

const CURRENCY = 'TZS';
const REASON_MAX = 250;

export const LOAN_GROUPS = {
  PENDING: { label: 'Pending', color: '#d97706', icon: ClockIcon, statuses: ['SUBMITTED', 'PENDING_APPROVAL', 'RETURNED'] },
  APPROVED: { label: 'Approved', color: '#4f46e5', icon: CheckIcon, statuses: ['APPROVED'] },
  ACTIVE: { label: 'Active', color: '#2563eb', icon: ActiveIcon, statuses: ['DISBURSED', 'ACTIVE', 'PARTIALLY_REPAID', 'RESCHEDULED'] },
  SETTLED: { label: 'Settled', color: '#16a34a', icon: CheckIcon, statuses: ['SETTLED'] },
  REJECTED: { label: 'Rejected', color: '#dc2626', icon: CrossIcon, statuses: ['REJECTED'] },
  CLOSED: { label: 'Closed', color: '#64748b', icon: null, statuses: ['CANCELLED', 'WRITTEN_OFF', 'DRAFT'] },
};
export const loanGroup = (status) => Object.keys(LOAN_GROUPS).find((k) => LOAN_GROUPS[k].statuses.includes(status)) || 'CLOSED';
const STATUS_LABEL = { PARTIALLY_REPAID: 'Repaying', RESCHEDULED: 'Rescheduled', WRITTEN_OFF: 'Written off', CANCELLED: 'Cancelled', DRAFT: 'Draft', RETURNED: 'Returned', DISBURSED: 'Disbursed' };
const METHOD = { INTEREST_FREE: 'No interest', FLAT_RATE: 'Flat rate', REDUCING_BALANCE: 'Reducing balance' };
const words = (s) => String(s || '').replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

function StatusPill({ status }) {
  const g = LOAN_GROUPS[loanGroup(status)];
  return <Pill label={STATUS_LABEL[status] || g.label} color={g.color} icon={g.icon} title={words(status)} />;
}

/** Instalments paid, and the share of what is owed that has been paid back. */
export function repaidOf(l) {
  const g = loanGroup(l.status);
  if (g !== 'ACTIVE' && g !== 'SETTLED') return null;
  const total = Number(l.totalPayable || 0) || Number(l.principal || 0);
  const pct = g === 'SETTLED' ? 100 : total > 0 ? Math.max(0, Math.min(100, Math.round(((total - Number(l.outstanding || 0)) / total) * 100))) : 0;
  const paid = (l.schedule || []).filter((s) => s.status === 'PAID').length;
  return { paid, of: l.numberOfInstallments || (l.schedule || []).length || 1, pct };
}

function ScheduleTable({ rows, withStatus }) {
  return (
    <Table size="small" stickyHeader sx={{ '& td, & th': { fontSize: TYPE.small } }}>
      <TableHead><TableRow sx={{ '& th': { fontWeight: 800 } }}>
        <TableCell>#</TableCell><TableCell>Month</TableCell><TableCell align="right">Principal</TableCell><TableCell align="right">Interest</TableCell>
        <TableCell align="right">Total</TableCell><TableCell align="right">Balance</TableCell>{withStatus && <TableCell>Status</TableCell>}
      </TableRow></TableHead>
      <TableBody>{rows.map((r) => (
        <TableRow key={r.id || r.sequence}>
          <TableCell>{r.sequence}</TableCell><TableCell>{monthText(r.period)}</TableCell>
          <TableCell align="right">{money(r.principalDue)}</TableCell><TableCell align="right">{money(r.interestDue)}</TableCell>
          <TableCell align="right" sx={{ fontWeight: 750 }}>{money(r.totalDue)}</TableCell><TableCell align="right">{money(r.closingBalance)}</TableCell>
          {withStatus && <TableCell>{words(r.status)}</TableCell>}
        </TableRow>
      ))}</TableBody>
    </Table>
  );
}

export default function MyLoans() {
  const { toast } = useToast();
  const { user, moduleVisibility } = useAuth();
  // With the Treasury module on, Treasury pays out approved loans (they wait in its queue).
  const treasuryPays = isModuleEnabled(moduleVisibility, 'treasury');
  const manage = canManageLoans(user);
  const [tab, setTab] = useState('mine');
  const mine = tab === 'mine' || !manage;
  const [rows, setRows] = useState([]);
  const [types, setTypes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ principal: '', loanTypeId: '', interestMethod: 'INTEREST_FREE', interestRate: 0, numberOfInstallments: 12, processingFee: 0, reason: '' });
  const [quote, setQuote] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [schedule, setSchedule] = useState(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [win, setWin] = useState('');
  const [menu, setMenu] = useState(null);
  const [ask, setAsk] = useState(null); // { loan, action, label, field }
  const [askValue, setAskValue] = useState('');

  const type = types.find((t) => t.id === form.loanTypeId);
  const terms = termOptions(type?.maxInstallments);
  const term = fitTerm(form.numberOfInstallments, terms);

  const load = useCallback(() => {
    setLoading(true);
    api.get(mine ? '/loans/mine' : '/loans', { _silent: true }).then((r) => setRows(r.data?.data || [])).catch(() => setRows([])).finally(() => setLoading(false));
  }, [mine]);
  useEffect(load, [load]);
  useEffect(() => { api.get('/loans/types', { _silent: true }).then((r) => setTypes(r.data?.data || [])).catch(() => setTypes([])); }, []);

  const principal = Number(form.principal) || 0;
  const loanBody = () => ({ principal, loanTypeId: form.loanTypeId || undefined, interestMethod: form.interestMethod, interestRate: Number(form.interestRate) || 0, numberOfInstallments: term, processingFee: Number(form.processingFee) || 0 });
  useEffect(() => {
    if (principal <= 0) { setQuote(null); return undefined; }
    const t = setTimeout(async () => {
      try { const r = await api.post('/loans/quote', loanBody(), { _silent: true }); setQuote(r.data?.data || null); } catch { setQuote(null); }
    }, 450);
    return () => clearTimeout(t);
  }, [principal, form.interestMethod, form.interestRate, term, form.processingFee, form.loanTypeId]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = async () => {
    setSubmitting(true);
    try {
      const created = await api.post('/loans', { ...loanBody(), reason: form.reason.trim() }, { _silent: true });
      await api.post(`/loans/${created.data.data.id}/submit`, {}, { _silent: true });
      toast.success('Loan request submitted');
      setForm({ ...form, principal: '', reason: '' }); setQuote(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not submit loan'); } finally { setSubmitting(false); }
  };

  const act = async (loan, action, body, done) => {
    try { await api.post(`/loans/${loan.id}/${action}`, body || {}, { _silent: true }); toast.success(done); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'That did not work'); }
  };
  const viewSchedule = async (loan) => {
    if (loan.schedule?.length) { setSchedule({ loan, rows: loan.schedule }); return; }
    try { const r = await api.get(`/loans/${loan.id}/schedule`, { _silent: true }); setSchedule({ loan, rows: r.data?.data || [] }); }
    catch { toast.error('Could not load schedule'); }
  };

  const actionsFor = (l) => {
    const out = [];
    if (l.status === 'PENDING_APPROVAL' && can(user, 'loan.approve')) {
      out.push(['Approve', () => act(l, 'decide', { stage: 'FINAL', decision: 'APPROVED' }, 'Loan approved')]);
      out.push(['Reject', () => { setAskValue(''); setAsk({ loan: l, action: 'decide', label: 'Reject loan', field: 'Reason', body: (v) => ({ stage: 'FINAL', decision: 'REJECTED', comment: v }), done: 'Loan rejected' }); }]);
    }
    if (l.status === 'APPROVED' && can(user, 'loan.disburse') && !treasuryPays) out.push(['Disburse', () => act(l, 'disburse', {}, 'Loan disbursed')]);
    if (['ACTIVE', 'PARTIALLY_REPAID', 'RESCHEDULED', 'DISBURSED'].includes(l.status) && can(user, 'loan.repayment.manage')) {
      out.push(['Record repayment', () => { setAskValue(''); setAsk({ loan: l, action: 'repay', label: 'Record repayment', field: `Amount (${CURRENCY})`, number: true, body: (v) => ({ amount: Number(v) }), done: 'Repayment recorded' }); }]);
    }
    if (['ACTIVE', 'PARTIALLY_REPAID'].includes(l.status) && can(user, 'loan.manage')) {
      out.push(['Settle', () => act(l, 'settle', {}, 'Loan settled')]);
      out.push(['Write off', () => { setAskValue(''); setAsk({ loan: l, action: 'write-off', label: 'Write off loan', field: 'Reason', danger: true, body: (v) => ({ reason: v }), done: 'Loan written off' }); }]);
    }
    return out;
  };

  const counts = useMemo(() => {
    const c = { ALL: 0, ACTIVE: 0, PENDING: 0, outstanding: 0 };
    rows.forEach((l) => {
      if (l.status !== 'DRAFT') c.ALL += 1;
      const g = loanGroup(l.status);
      if (g === 'ACTIVE') { c.ACTIVE += 1; c.outstanding += Number(l.outstanding || 0); }
      if (g === 'PENDING' || g === 'APPROVED') c.PENDING += 1;
    });
    return c;
  }, [rows]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((l) => {
      if (status && loanGroup(l.status) !== status) return false;
      if (!inWindow(l.createdAt, win)) return false;
      if (!q) return true;
      const who = l.employee ? `${l.employee.firstName || ''} ${l.employee.lastName || ''} ${l.employee.employeeNo || ''}` : '';
      return [l.reference, who, money(l.principal), String(Number(l.principal || 0)), l.reason, l.loanType?.name, METHOD[l.type], LOAN_GROUPS[loanGroup(l.status)].label, STATUS_LABEL[l.status]].join(' ').toLowerCase().includes(q);
    });
  }, [rows, search, status, win]);

  const menuActions = menu ? actionsFor(menu.row) : [];
  const cols = mine ? 8 : 9;

  return (
    <Box>
      <Hero icon={LoanIcon} title="Employee Loans" lede="Apply for a loan, view your repayment schedule and balance" />

      <Box sx={{ ...fit(220), mb: 2.5 }}>
        <Figure icon={ListIcon} color="#4f46e5" label={mine ? 'My Loans' : 'All Loans'} value={counts.ALL} />
        <Figure icon={ActiveIcon} color="#2563eb" label="Active" value={counts.ACTIVE} />
        <Figure icon={BalanceIcon} color="#dc2626" label="Outstanding" value={`${CURRENCY} ${money(counts.outstanding)}`} />
        <Figure icon={ClockIcon} color="#d97706" label="Pending" value={counts.PENDING} hint="Waiting for approval or payout" />
      </Box>

      {manage && (
        <Tabs value={tab} onChange={(_e, v) => { setTab(v); setStatus(''); setSearch(''); }} sx={{ mb: 2 }}>
          <Tab value="mine" label="My loans" sx={{ textTransform: 'none', fontWeight: 800, fontSize: TYPE.body }} />
          <Tab value="all" label="All loans (manage)" sx={{ textTransform: 'none', fontWeight: 800, fontSize: TYPE.body }} />
        </Tabs>
      )}

      {mine && (
        <Box sx={{ display: 'grid', gap: 2.5, mb: 2.5, gridTemplateColumns: { xs: '1fr', lg: '5fr 7fr' } }}>
          <Card sx={{ ...card, p: 2.5 }}>
            <SectionTitle icon={AddIcon} title="Apply for a Loan" />
            <Stack spacing={2}>
              <TextField fullWidth type="number" label="Amount *" value={form.principal} sx={field} InputLabelProps={{ sx: labelSx }} inputProps={{ min: 0 }}
                InputProps={{ startAdornment: <InputAdornment position="start"><Typography sx={{ fontSize: TYPE.body, fontWeight: 750 }}>{CURRENCY}</Typography></InputAdornment> }}
                onChange={(e) => setForm({ ...form, principal: e.target.value })} />
              {types.length > 0 && (
                <TextField select fullWidth label="Loan type" value={form.loanTypeId} sx={field} InputLabelProps={{ sx: labelSx }}
                  onChange={(e) => { const t = types.find((x) => x.id === e.target.value); setForm({ ...form, loanTypeId: e.target.value, interestMethod: t?.interestMethod || form.interestMethod, interestRate: t?.defaultInterestRate ?? form.interestRate }); }}>
                  <MenuItem value="" sx={{ fontSize: TYPE.body }}>None</MenuItem>
                  {types.map((t) => <MenuItem key={t.id} value={t.id} sx={{ fontSize: TYPE.body }}>{t.name}</MenuItem>)}
                </TextField>
              )}
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField select fullWidth label="Interest" value={form.interestMethod} sx={field} InputLabelProps={{ sx: labelSx }} onChange={(e) => setForm({ ...form, interestMethod: e.target.value })}>
                  {Object.entries(METHOD).map(([k, v]) => <MenuItem key={k} value={k} sx={{ fontSize: TYPE.body }}>{v}</MenuItem>)}
                </TextField>
                {form.interestMethod !== 'INTEREST_FREE' && (
                  <TextField fullWidth type="number" label="Rate (% a year)" value={form.interestRate} sx={field} InputLabelProps={{ sx: labelSx }} onChange={(e) => setForm({ ...form, interestRate: e.target.value })} />
                )}
              </Stack>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField select fullWidth label="Repay over *" value={term} sx={field} InputLabelProps={{ sx: labelSx }}
                  InputProps={{ startAdornment: <InputAdornment position="start"><CalendarIcon fontSize="small" /></InputAdornment> }}
                  onChange={(e) => setForm({ ...form, numberOfInstallments: Number(e.target.value) })}>
                  {terms.map((t) => <MenuItem key={t.months} value={t.months} sx={{ fontSize: TYPE.body }}>{t.label}</MenuItem>)}
                </TextField>
                <TextField fullWidth type="number" label="Processing fee" value={form.processingFee} sx={field} InputLabelProps={{ sx: labelSx }} onChange={(e) => setForm({ ...form, processingFee: e.target.value })} />
              </Stack>
              <TextField fullWidth multiline minRows={3} label="Reason" placeholder="e.g. School fees, building, emergency…" value={form.reason} sx={field} InputLabelProps={{ sx: labelSx }}
                inputProps={{ maxLength: REASON_MAX }} onChange={(e) => setForm({ ...form, reason: e.target.value.slice(0, REASON_MAX) })}
                helperText={`${form.reason.length} / ${REASON_MAX}`} FormHelperTextProps={{ sx: { textAlign: 'right', fontSize: TYPE.small, mr: 0 } }} />
              <Button variant="contained" size="large" disabled={principal <= 0 || submitting} onClick={apply}
                startIcon={submitting ? <CircularProgress size={16} color="inherit" /> : <SendIcon />}
                sx={{ ...btn, height: 48, background: 'linear-gradient(90deg, #6d28d9, #7c3aed)' }}>
                {submitting ? 'Submitting…' : 'Submit Loan Request'}
              </Button>
            </Stack>
          </Card>

          <Card sx={{ ...card, p: 2.5 }}>
            <SectionTitle icon={ChartIcon} title="Repayment Preview" />
            {!quote ? (
              <Typography sx={{ fontSize: TYPE.body, color: 'text.secondary' }}>Enter an amount to see each month's repayment and the full schedule.</Typography>
            ) : (
              <>
                <Box sx={fit(170, 1.5)}>
                  <Tile icon={PaymentsIcon} label="Each Month" value={`${CURRENCY} ${money(quote.installment)}`} hint={termLabel(term)} />
                  <Tile icon={PercentIcon} label="Total Interest" value={`${CURRENCY} ${money(quote.totalInterest)}`} color="#d97706" />
                  <Tile icon={WalletIcon} label="You Receive" value={`${CURRENCY} ${money(quote.netDisbursed)}`} color="#16a34a" />
                </Box>
                <Box sx={{ maxHeight: 280, overflow: 'auto', borderRadius: '12px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.08) }}>
                  <ScheduleTable rows={quote.rows || []} />
                </Box>
              </>
            )}
          </Card>
        </Box>
      )}

      <Card sx={{ ...card, p: 2.5 }}>
        <SectionTitle icon={DocIcon} title={mine ? 'My Loans' : 'All Loans'}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25}>
            <TextField size="small" placeholder={mine ? 'Search by amount, reason or status…' : 'Search by employee, reference or status…'} value={search} onChange={(e) => setSearch(e.target.value)} sx={{ ...field, minWidth: { sm: 280 } }}
              inputProps={{ 'aria-label': 'Search loans' }} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
            <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ ...field, minWidth: 150 }} InputLabelProps={{ sx: labelSx }}>
              <MenuItem value="" sx={{ fontSize: TYPE.body }}>All</MenuItem>
              {Object.entries(LOAN_GROUPS).map(([k, g]) => <MenuItem key={k} value={k} sx={{ fontSize: TYPE.body }}>{g.label}</MenuItem>)}
            </TextField>
            <TextField select size="small" label="Period" value={win} onChange={(e) => setWin(e.target.value)} sx={{ ...field, minWidth: 160 }} InputLabelProps={{ sx: labelSx, shrink: true }} SelectProps={{ displayEmpty: true }}>
              {WINDOWS.map(([v, t]) => <MenuItem key={v} value={v} sx={{ fontSize: TYPE.body }}>{t}</MenuItem>)}
            </TextField>
          </Stack>
        </SectionTitle>

        <TableContainer>
          <Table size="small" sx={{ ...hrTableSx, minWidth: 900, '& td': { ...hrTableSx['& td'], py: 1.25 } }}>
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 800, bgcolor: (t) => alpha(t.palette.primary.main, 0.04) } }}>
                <TableCell>Date</TableCell>{!mine && <TableCell>Employee</TableCell>}<TableCell>Amount</TableCell><TableCell>Repayment</TableCell>
                <TableCell>Each Month</TableCell><TableCell>Outstanding</TableCell><TableCell>Status</TableCell><TableCell>Repaid</TableCell><TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {loading && <TableRow><TableCell colSpan={cols} align="center" sx={{ py: 4 }}><CircularProgress size={22} /></TableCell></TableRow>}
              {!loading && shown.length === 0 && (
                <TableRow><TableCell colSpan={cols} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                  {rows.length ? 'No loan matches these filters.' : mine ? 'No loans yet. Apply for a loan above.' : 'No loans in scope.'}
                </TableCell></TableRow>
              )}
              {!loading && shown.map((l) => {
                const rep = repaidOf(l);
                return (
                  <TableRow key={l.id} hover>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(l.createdAt)}</TableCell>
                    {!mine && <TableCell sx={{ whiteSpace: 'nowrap' }}>{`${l.employee?.firstName || ''} ${l.employee?.lastName || ''}`.trim() || '—'}</TableCell>}
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      <Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }}>{CURRENCY} {money(l.principal)}</Typography>
                      <Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary' }}>{l.loanType?.name || METHOD[l.type] || words(l.type)}</Typography>
                    </TableCell>
                    <TableCell>{termLabel(l.numberOfInstallments)}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{CURRENCY} {money(l.installment)}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{CURRENCY} {money(l.outstanding)}</TableCell>
                    <TableCell><StatusPill status={l.status} /></TableCell>
                    <TableCell sx={{ minWidth: 190 }}>
                      {rep ? (
                        <Stack direction="row" spacing={1.25} alignItems="center">
                          <Typography sx={{ fontSize: TYPE.body, whiteSpace: 'nowrap' }}>{rep.paid} / {rep.of} ({rep.pct}%)</Typography>
                          <LinearProgress variant="determinate" value={rep.pct} sx={{ flex: 1, minWidth: 60, height: 6, borderRadius: 3 }} />
                        </Stack>
                      ) : '—'}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      <Tooltip title="Repayment schedule"><IconButton size="small" aria-label={`Schedule for ${l.reference}`} onClick={() => viewSchedule(l)}><ViewIcon fontSize="small" /></IconButton></Tooltip>
                      {actionsFor(l).length > 0 && <IconButton size="small" aria-label={`More for ${l.reference}`} onClick={(e) => setMenu({ anchor: e.currentTarget, row: l })}><MoreIcon fontSize="small" /></IconButton>}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </Card>

      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={() => setMenu(null)}>
        {menuActions.map(([label, run]) => (
          <MenuItem key={label} sx={{ fontSize: TYPE.body, color: ['Reject', 'Write off'].includes(label) ? 'error.main' : undefined }} onClick={() => { setMenu(null); run(); }}>{label}</MenuItem>
        ))}
      </Menu>

      <Dialog open={!!ask} onClose={() => setAsk(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
        <DialogTitle sx={{ fontSize: TYPE.section, fontWeight: 900 }}>{ask?.label} · {ask?.loan?.reference}</DialogTitle>
        <DialogContent>
          <TextField autoFocus fullWidth sx={{ ...field, mt: 1 }} label={ask?.field} type={ask?.number ? 'number' : 'text'} multiline={!ask?.number} minRows={ask?.number ? undefined : 2}
            value={askValue} onChange={(e) => setAskValue(e.target.value)} InputLabelProps={{ sx: labelSx }} />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={() => setAsk(null)} sx={{ ...btn, height: 40 }}>Cancel</Button>
          <Button variant="contained" color={ask?.danger || ask?.label === 'Reject loan' ? 'error' : 'primary'} sx={{ ...btn, height: 40 }}
            disabled={ask?.number ? !(Number(askValue) > 0) : !askValue.trim()}
            onClick={() => { const a = ask; setAsk(null); act(a.loan, a.action, a.body(askValue.trim()), a.done); }}>
            {ask?.label}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!schedule} onClose={() => setSchedule(null)} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
        <DialogTitle sx={{ fontSize: TYPE.section, fontWeight: 900 }}>Repayment schedule · {schedule?.loan?.reference}</DialogTitle>
        <DialogContent dividers>
          {schedule?.rows?.length ? <ScheduleTable rows={schedule.rows} withStatus />
            : <Typography sx={{ fontSize: TYPE.body, color: 'text.secondary' }}>No schedule yet. It is made when the loan is paid out.</Typography>}
        </DialogContent>
        <DialogActions><Button onClick={() => setSchedule(null)} sx={{ ...btn, height: 40 }}>Close</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
