/*
 * Salary Advance: how many requests and where they stand, a new-request form,
 * eligibility with salary figures hidden until the PIN or app password is
 * given, and the employee's requests with recovery progress.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Card, CircularProgress, Divider, Drawer, IconButton, InputAdornment, LinearProgress, Menu, MenuItem, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import CoinsIcon from '@mui/icons-material/SavingsOutlined';
import SendIcon from '@mui/icons-material/SendOutlined';
import CheckIcon from '@mui/icons-material/CheckRounded';
import ClockIcon from '@mui/icons-material/ScheduleRounded';
import CrossIcon from '@mui/icons-material/CloseRounded';
import AddIcon from '@mui/icons-material/AddRounded';
import ChartIcon from '@mui/icons-material/BarChartRounded';
import WalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import PieIcon from '@mui/icons-material/PieChartOutlineRounded';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import DocIcon from '@mui/icons-material/DescriptionOutlined';
import SearchIcon from '@mui/icons-material/Search';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import ViewIcon from '@mui/icons-material/VisibilityOutlined';
import MoreIcon from '@mui/icons-material/MoreVertRounded';
import LockIcon from '@mui/icons-material/LockOutlined';
import { api } from '../../api/client.js';
import { termOptions, fitTerm, termLabel } from '../../utils/repaymentTerms.js';
import { useToast } from '../../context/ToastContext.jsx';
import { TYPE } from '../../theme/typeScale.js';
import {
  card, btn, field, labelSx, money, fmtDate, monthText, inWindow, WINDOWS, Pill, Hero, Figure, Tile, SectionTitle,
  useSalaryReveal, RevealButton, Secret, revealHeaders,
} from '../../components/advance/advanceUi.jsx';

const REASON_MAX = 250;
const CURRENCY = 'TZS';

/** Where a request stands, grouped the way the cards and filter count it. */
export const ADVANCE_GROUPS = {
  PENDING: { label: 'Pending', color: '#d97706', icon: ClockIcon, statuses: ['SUBMITTED', 'RETURNED', 'PENDING_MANAGER', 'PENDING_HR', 'PENDING_FINANCE', 'PENDING_FINAL_APPROVAL'] },
  APPROVED: { label: 'Approved', color: '#16a34a', icon: CheckIcon, statuses: ['APPROVED', 'DISBURSED', 'PARTIALLY_RECOVERED', 'FULLY_RECOVERED'] },
  REJECTED: { label: 'Rejected', color: '#dc2626', icon: CrossIcon, statuses: ['REJECTED'] },
  CLOSED: { label: 'Cancelled', color: '#64748b', icon: null, statuses: ['CANCELLED', 'WRITTEN_OFF', 'DRAFT'] },
};
export const groupOf = (status) => Object.keys(ADVANCE_GROUPS).find((k) => ADVANCE_GROUPS[k].statuses.includes(status)) || 'CLOSED';
const STATUS_LABEL = {
  RETURNED: 'Returned', PENDING_MANAGER: 'With manager', PENDING_HR: 'With HR', PENDING_FINANCE: 'With finance', PENDING_FINAL_APPROVAL: 'Final approval',
  DISBURSED: 'Disbursed', PARTIALLY_RECOVERED: 'Recovering', FULLY_RECOVERED: 'Recovered', WRITTEN_OFF: 'Written off', DRAFT: 'Draft',
};
const SELF_CANCELLABLE = ['DRAFT', 'SUBMITTED', 'RETURNED', 'PENDING_MANAGER', 'PENDING_HR', 'PENDING_FINANCE', 'PENDING_FINAL_APPROVAL'];
const words = (s) => String(s || '').replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

function StatusPill({ status }) {
  const g = ADVANCE_GROUPS[groupOf(status)];
  return <Pill label={g.label === 'Cancelled' ? (STATUS_LABEL[status] || 'Cancelled') : g.label} color={g.color} icon={g.icon} title={STATUS_LABEL[status] || words(status)} />;
}

const amountOf = (r) => Number(r.approvedAmount || r.requestedAmount || 0);
const termsOf = (r) => r.numberOfInstallments || r.preferredRecoveryPeriods || 1;

/** "2 / 3 (40%)" — instalments recovered, and the share of the amount paid back. */
export function recoveryOf(r) {
  if (groupOf(r.status) !== 'APPROVED') return null;
  const total = amountOf(r);
  const paid = (r.recoveries || []).filter((x) => Number(x.amount) > 0).length;
  const pct = total > 0 ? Math.min(100, Math.round((Number(r.recovered || 0) / total) * 100)) : 0;
  return { paid: Math.min(paid, termsOf(r)), of: termsOf(r), pct: r.status === 'FULLY_RECOVERED' ? 100 : pct };
}

/* ── Details ────────────────────────────────────────────────────────────── */

function Details({ request: r, onClose }) {
  const rec = r ? recoveryOf(r) : null;
  const row = (k, v) => (
    <Stack direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.9 }}>
      <Typography sx={{ fontSize: TYPE.body, color: 'text.secondary' }}>{k}</Typography>
      <Typography sx={{ fontSize: TYPE.body, fontWeight: 750, textAlign: 'right' }}>{v}</Typography>
    </Stack>
  );
  return (
    <Drawer anchor="right" open={!!r} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 440 }, p: 3 } }}>
      {r && (
        <>
          <Stack direction="row" justifyContent="space-between" alignItems="flex-start" sx={{ mb: 2 }}>
            <Box>
              <Typography sx={{ fontSize: TYPE.section, fontWeight: 900 }}>{CURRENCY} {money(amountOf(r))}</Typography>
              <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>{r.reference} · {fmtDate(r.createdAt)}</Typography>
            </Box>
            <StatusPill status={r.status} />
          </Stack>
          <Divider />
          {row('Requested', `${CURRENCY} ${money(r.requestedAmount)}`)}
          {r.approvedAmount != null && row('Approved', `${CURRENCY} ${money(r.approvedAmount)}`)}
          {row('Repayment', `${termLabel(termsOf(r))}${Number(r.installment) > 0 ? ` · ${CURRENCY} ${money(r.installment)} each` : ''}`)}
          {r.firstRecoveryPeriod && row('Recovered from', `${monthText(r.firstRecoveryPeriod)}${r.lastRecoveryPeriod ? ` → ${monthText(r.lastRecoveryPeriod)}` : ''}`)}
          {Number(r.adminFee) > 0 && row('Admin fee', `${CURRENCY} ${money(r.adminFee)}`)}
          {rec && row('Paid back', `${CURRENCY} ${money(r.recovered)} (${rec.pct}%)`)}
          {Number(r.outstanding) > 0 && row('Still to pay', `${CURRENCY} ${money(r.outstanding)}`)}
          {r.reason && row('Reason', r.reason)}

          {(r.approvals || []).length > 0 && (
            <>
              <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 850, mt: 2.5, mb: 1 }}>Approvals</Typography>
              {r.approvals.map((a) => (
                <Stack key={a.id} direction="row" justifyContent="space-between" sx={{ py: 0.75, borderBottom: '1px dashed', borderColor: 'divider' }}>
                  <Box>
                    <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{words(a.stage)}</Typography>
                    {a.comment && <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>{a.comment}</Typography>}
                  </Box>
                  <Box sx={{ textAlign: 'right' }}>
                    <Typography sx={{ fontSize: TYPE.small, fontWeight: 800, color: a.decision === 'APPROVED' ? 'success.main' : a.decision === 'REJECTED' ? 'error.main' : 'text.secondary' }}>{words(a.decision)}</Typography>
                    {a.decidedAt && <Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary' }}>{fmtDate(a.decidedAt)}</Typography>}
                  </Box>
                </Stack>
              ))}
            </>
          )}

          {(r.recoveries || []).length > 0 && (
            <>
              <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 850, mt: 2.5, mb: 1 }}>Recoveries</Typography>
              {r.recoveries.map((x) => (
                <Stack key={x.id} direction="row" justifyContent="space-between" sx={{ py: 0.6 }}>
                  <Typography sx={{ fontSize: TYPE.body }}>{monthText(x.period)}{x.source === 'MANUAL' ? ' · manual' : ''}</Typography>
                  <Typography sx={{ fontSize: TYPE.body, fontWeight: 750 }}>{CURRENCY} {money(x.amount)}</Typography>
                </Stack>
              ))}
            </>
          )}
        </>
      )}
    </Drawer>
  );
}

/* ── Page ───────────────────────────────────────────────────────────────── */

export default function MyAdvances() {
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ amount: '', reason: '', preferredPeriods: 3 });
  const [preview, setPreview] = useState(null);
  const [previewing, setPreviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [win, setWin] = useState('');
  const [menu, setMenu] = useState(null);
  const [viewing, setViewing] = useState(null);
  const { revealed, hide, ask, dialog } = useSalaryReveal();

  const load = useCallback(() => {
    setLoading(true);
    api.get('/advances/mine', { headers: revealHeaders(), _silent: true }).then((r) => setRows(r.data?.data || [])).catch(() => setRows([])).finally(() => setLoading(false));
  }, []);
  useEffect(load, [load, revealed]);

  // Eligibility shows straight away; with an amount it also works out the plan.
  const amount = Number(form.amount) || 0;
  useEffect(() => {
    const t = setTimeout(async () => {
      setPreviewing(true);
      try {
        const r = await api.post('/advances/preview', { amount, recoveryType: form.preferredPeriods === 1 ? 'ONE_TIME' : 'MULTIPLE', preferredPeriods: Number(form.preferredPeriods) }, { headers: revealHeaders(), _silent: true });
        setPreview(r.data?.data || null);
      } catch { setPreview(null); } finally { setPreviewing(false); }
    }, amount ? 450 : 0);
    return () => clearTimeout(t);
  }, [amount, form.preferredPeriods, revealed]);

  const ctx = preview?.context;
  const a = preview?.assessment;
  const terms = termOptions(ctx?.policy?.maxRecoveryPeriods || 6);
  const term = fitTerm(form.preferredPeriods, terms);
  const eligible = a?.eligibility?.eligible !== false;
  const existing = Number(ctx?.existingOutstanding || 0);
  const maxBorrow = a?.maxEligible;
  const share = revealed && maxBorrow > 0 ? Math.min(100, Math.round((amount / Number(maxBorrow)) * 100)) : 0;

  const submit = async () => {
    setSubmitting(true);
    try {
      const body = { amount, reason: form.reason.trim(), recoveryType: term === 1 ? 'ONE_TIME' : 'MULTIPLE', preferredPeriods: term };
      const created = await api.post('/advances', body, { _silent: true });
      await api.post(`/advances/${created.data.data.id}/submit`, {}, { _silent: true });
      toast.success('Advance request submitted');
      setForm({ amount: '', reason: '', preferredPeriods: 3 });
      load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not submit request'); } finally { setSubmitting(false); }
  };

  const cancel = async (r) => {
    setMenu(null);
    try {
      await api.post(`/advances/${r.id}/cancel`, {}, { _silent: true });
      toast.success('Request cancelled'); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not cancel'); }
  };

  const counts = useMemo(() => {
    const c = { ALL: 0, PENDING: 0, APPROVED: 0, REJECTED: 0 };
    rows.forEach((r) => { if (r.status !== 'DRAFT') c.ALL += 1; const g = groupOf(r.status); if (g in c) c[g] += 1; });
    return c;
  }, [rows]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (status && groupOf(r.status) !== status) return false;
      if (!inWindow(r.createdAt, win)) return false;
      if (!q) return true;
      return [money(amountOf(r)), String(amountOf(r)), r.reason, r.reference, ADVANCE_GROUPS[groupOf(r.status)].label, STATUS_LABEL[r.status]].join(' ').toLowerCase().includes(q);
    });
  }, [rows, search, status, win]);

  const ready = amount > 0 && form.reason.trim() && !submitting && eligible;

  return (
    <Box>
      <Hero icon={CoinsIcon} title="Salary Advance" lede="Apply for a salary advance and track recovery">
        <RevealButton revealed={revealed} ask={ask} hide={hide} />
      </Hero>

      <Box sx={{ display: 'grid', gap: 2, mb: 2.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: 'repeat(4, 1fr)' } }}>
        <Figure icon={SendIcon} color="#4f46e5" label="My Requests" value={counts.ALL} />
        <Figure icon={CheckIcon} color="#16a34a" label="Approved" value={counts.APPROVED} />
        <Figure icon={ClockIcon} color="#d97706" label="Pending" value={counts.PENDING} />
        <Figure icon={CrossIcon} color="#dc2626" label="Rejected" value={counts.REJECTED} />
      </Box>

      <Box sx={{ display: 'grid', gap: 2.5, mb: 2.5, gridTemplateColumns: { xs: '1fr', lg: '5fr 7fr' } }}>
        {/* New request */}
        <Card sx={{ ...card, p: 2.5 }}>
          <SectionTitle icon={AddIcon} title="New Request" />
          <Stack spacing={2}>
            <Box>
              <Typography sx={{ fontSize: TYPE.body, fontWeight: 650, mb: 0.75 }}>Requested Amount <Box component="span" sx={{ color: 'error.main' }}>*</Box></Typography>
              <TextField fullWidth type="number" placeholder="Enter amount" value={form.amount} sx={field}
                inputProps={{ min: 0, 'aria-label': 'Requested amount' }}
                InputProps={{ startAdornment: <InputAdornment position="start"><Typography sx={{ fontSize: TYPE.body, fontWeight: 750 }}>{CURRENCY}</Typography></InputAdornment> }}
                onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            </Box>
            <Box>
              <Typography sx={{ fontSize: TYPE.body, fontWeight: 650, mb: 0.75 }}>Repayment Period <Box component="span" sx={{ color: 'error.main' }}>*</Box></Typography>
              <TextField select fullWidth value={term} sx={field} inputProps={{ 'aria-label': 'Repayment period' }}
                InputProps={{ startAdornment: <InputAdornment position="start"><CalendarIcon fontSize="small" /></InputAdornment> }}
                onChange={(e) => setForm({ ...form, preferredPeriods: Number(e.target.value) })}>
                {terms.map((t) => <MenuItem key={t.months} value={t.months} sx={{ fontSize: TYPE.body }}>{t.label}</MenuItem>)}
              </TextField>
            </Box>
            <Box>
              <Typography sx={{ fontSize: TYPE.body, fontWeight: 650, mb: 0.75 }}>Reason <Box component="span" sx={{ color: 'error.main' }}>*</Box></Typography>
              <TextField fullWidth multiline minRows={3} placeholder="e.g. Medical expenses, school fees, emergency…" value={form.reason} sx={field}
                inputProps={{ maxLength: REASON_MAX, 'aria-label': 'Reason' }}
                onChange={(e) => setForm({ ...form, reason: e.target.value.slice(0, REASON_MAX) })}
                helperText={`${form.reason.length} / ${REASON_MAX}`} FormHelperTextProps={{ sx: { textAlign: 'right', fontSize: TYPE.small, mr: 0 } }} />
            </Box>
            <Button variant="contained" size="large" startIcon={submitting ? <CircularProgress size={16} color="inherit" /> : <SendIcon />} disabled={!ready} onClick={submit}
              sx={{ ...btn, height: 48, background: 'linear-gradient(90deg, #6d28d9, #7c3aed)' }}>
              {submitting ? 'Submitting…' : 'Submit Request'}
            </Button>
          </Stack>
        </Card>

        {/* Eligibility */}
        <Card sx={{ ...card, p: 2.5 }}>
          <SectionTitle icon={ChartIcon} title={<>Eligibility &amp; Affordability {previewing && <CircularProgress size={14} sx={{ ml: 1 }} />}</>} />
          <Typography sx={{ fontSize: TYPE.body, color: 'text.secondary', mb: 2 }}>
            Enter an amount to see your current salary, existing balances and the maximum you can borrow.
          </Typography>
          {a && !eligible && <Alert severity="warning" sx={{ mb: 2, fontSize: TYPE.small }}>{a.eligibility.reasons.join(' ')}</Alert>}
          {a && eligible && amount > 0 && a.exceedsMax && (
            <Alert severity="info" sx={{ mb: 2, fontSize: TYPE.small }}>
              This is more than you can borrow; it will be cut to {revealed ? `${CURRENCY} ${money(maxBorrow)}` : 'your maximum'}.
            </Alert>
          )}
          {a && eligible && amount > 0 && a.requiresGceo && <Alert severity="info" sx={{ mb: 2, fontSize: TYPE.small }}>This amount also needs GCEO approval.</Alert>}

          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, 1fr)' }, mb: 2 }}>
            <Tile icon={WalletIcon} label="Current Salary" value={<Secret revealed={revealed} value={ctx?.basicSalary} ask={ask} />} />
            <Tile icon={LayersIcon} label="Existing Balance" value={`${CURRENCY} ${money(existing)}`} hint={Number(ctx?.outstandingLoans) > 0 ? `Loans: ${CURRENCY} ${money(ctx.outstandingLoans)}` : null} />
            <Tile icon={PieIcon} label="Max. You Can Borrow" value={<Secret revealed={revealed} value={maxBorrow} ask={ask} />} />
          </Box>

          <Box sx={{ p: 2, borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.08) }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.25 }}>
              <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 850 }}>Salary Advance Limit</Typography>
              <Typography sx={{ fontSize: TYPE.body, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                {revealed ? `${CURRENCY} ${money(amount)} / ${money(maxBorrow)}` : <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, color: 'text.secondary' }}><LockIcon sx={{ fontSize: 16 }} />Hidden</Box>}
              </Typography>
            </Stack>
            <LinearProgress variant="determinate" value={share} aria-label="Share of your limit"
              sx={{ height: 10, borderRadius: 5, bgcolor: (t) => alpha(t.palette.primary.main, 0.12), '& .MuiLinearProgress-bar': { borderRadius: 5, background: share > 100 ? '#dc2626' : 'linear-gradient(90deg, #4f46e5, #7c3aed)' } }} />
            <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 1.25 }}>
              <InfoIcon sx={{ fontSize: 17, color: 'text.secondary' }} />
              <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>
                {ctx?.limitPercent != null ? `You can request up to ${ctx.limitPercent}% of your current salary.` : 'Your limit comes from the advance policy.'}
                {ctx?.employeeLimit ? ' HR set this limit for you.' : ''}
              </Typography>
            </Stack>
          </Box>

          {a && amount > 0 && (
            <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)' }, mt: 2 }}>
              <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>You receive <b>{CURRENCY} {money(a.netDisbursed)}</b>{Number(a.adminFee) > 0 ? ` (fee ${money(a.adminFee)})` : ''}</Typography>
              <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>Cut from pay: <b>{CURRENCY} {money(a.installment)}</b> × {a.numberOfInstallments}</Typography>
              <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>From {monthText(a.firstRecoveryPeriod)} to {monthText(a.lastRecoveryPeriod)}</Typography>
              <Typography sx={{ fontSize: TYPE.small, color: a.affordable ? 'success.main' : 'error.main', fontWeight: 700 }}>
                {a.affordable ? 'Affordable from your pay' : 'Tight: little pay left after the cut'}
                {revealed && a.remainingNet != null ? ` · ${CURRENCY} ${money(a.remainingNet)} left` : ''}
              </Typography>
            </Box>
          )}
        </Card>
      </Box>

      {/* My requests */}
      <Card sx={{ ...card, p: 2.5 }}>
        <SectionTitle icon={DocIcon} title="My Requests">
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25}>
            <TextField size="small" placeholder="Search by amount, reason or status…" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ ...field, minWidth: { sm: 280 } }}
              inputProps={{ 'aria-label': 'Search requests' }} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
            <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ ...field, minWidth: 150 }} InputLabelProps={{ sx: labelSx }}>
              <MenuItem value="" sx={{ fontSize: TYPE.body }}>All</MenuItem>
              {Object.entries(ADVANCE_GROUPS).map(([k, g]) => <MenuItem key={k} value={k} sx={{ fontSize: TYPE.body }}>{g.label}</MenuItem>)}
            </TextField>
            <TextField select size="small" label="Period" value={win} onChange={(e) => setWin(e.target.value)} sx={{ ...field, minWidth: 160 }} InputLabelProps={{ sx: labelSx, shrink: true }}
              SelectProps={{ displayEmpty: true }}>
              {WINDOWS.map(([v, t]) => <MenuItem key={v} value={v} sx={{ fontSize: TYPE.body }}>{t}</MenuItem>)}
            </TextField>
          </Stack>
        </SectionTitle>

        <TableContainer>
          <Table size="small" sx={{ minWidth: 860, '& td, & th': { fontSize: TYPE.body, py: 1.25 } }}>
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 800, bgcolor: (t) => alpha(t.palette.primary.main, 0.04) } }}>
                <TableCell>Request Date</TableCell><TableCell>Amount</TableCell><TableCell>Repayment Period</TableCell><TableCell>Reason</TableCell>
                <TableCell>Status</TableCell><TableCell>Recovery (Paid)</TableCell><TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {loading && <TableRow><TableCell colSpan={7} align="center" sx={{ py: 4 }}><CircularProgress size={22} /></TableCell></TableRow>}
              {!loading && shown.length === 0 && (
                <TableRow><TableCell colSpan={7} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                  {rows.length ? 'No request matches these filters.' : 'No advance requests yet. Submit your first request above.'}
                </TableCell></TableRow>
              )}
              {!loading && shown.map((r) => {
                const rec = recoveryOf(r);
                return (
                  <TableRow key={r.id} hover>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(r.submittedAt || r.createdAt)}</TableCell>
                    <TableCell sx={{ fontWeight: 800, whiteSpace: 'nowrap' }}>{CURRENCY} {money(amountOf(r))}</TableCell>
                    <TableCell>{termLabel(termsOf(r))}</TableCell>
                    <TableCell sx={{ maxWidth: 220 }}><Typography noWrap sx={{ fontSize: TYPE.body }} title={r.reason || ''}>{r.reason || '—'}</Typography></TableCell>
                    <TableCell><StatusPill status={r.status} /></TableCell>
                    <TableCell sx={{ minWidth: 200 }}>
                      {rec ? (
                        <Stack direction="row" spacing={1.25} alignItems="center">
                          <Typography sx={{ fontSize: TYPE.body, whiteSpace: 'nowrap' }}>{rec.paid} / {rec.of} ({rec.pct}%)</Typography>
                          <LinearProgress variant="determinate" value={rec.pct} sx={{ flex: 1, minWidth: 70, height: 6, borderRadius: 3 }} />
                        </Stack>
                      ) : '—'}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      <Tooltip title="View"><IconButton size="small" aria-label={`View ${r.reference}`} onClick={() => setViewing(r)}><ViewIcon fontSize="small" /></IconButton></Tooltip>
                      <IconButton size="small" aria-label={`More for ${r.reference}`} onClick={(e) => setMenu({ anchor: e.currentTarget, row: r })}><MoreIcon fontSize="small" /></IconButton>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </Card>

      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={() => setMenu(null)}>
        <MenuItem sx={{ fontSize: TYPE.body }} onClick={() => { setViewing(menu.row); setMenu(null); }}>View details</MenuItem>
        {menu && SELF_CANCELLABLE.includes(menu.row.status) && <MenuItem sx={{ fontSize: TYPE.body, color: 'error.main' }} onClick={() => cancel(menu.row)}>Cancel request</MenuItem>}
      </Menu>

      <Details request={viewing} onClose={() => setViewing(null)} />
      {dialog}
    </Box>
  );
}
