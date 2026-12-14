/*
 * Finance → Payment requests: the one queue of payments every department asks
 * for (Compliance renewals today; Insurance next). Approved requests wait
 * here; Finance checks and schedules them, pays them in one or more payments
 * from a bank, cash or mobile money account, and can reverse a payment. The
 * requester is told at every step and sees the proof of payment.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, DialogContent, Drawer, Grid, IconButton, InputAdornment, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { useSearchParams } from 'react-router-dom';
import CloseIcon from '@mui/icons-material/Close';
import QueueIcon from '@mui/icons-material/PlaylistAddCheckRounded';
import HourglassIcon from '@mui/icons-material/HourglassTopRounded';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import AlarmIcon from '@mui/icons-material/AlarmOutlined';
import DoneIcon from '@mui/icons-material/TaskAltRounded';
import SearchIcon from '@mui/icons-material/SearchRounded';
import ForecastIcon from '@mui/icons-material/EventRepeatOutlined';
import SettingsIcon from '@mui/icons-material/TuneRounded';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import {
  DEPARTMENTS, PendingOwner, RequestBody, RequestStatus, UploadButton, day, money,
} from '../../components/payments/PaymentRequestParts.jsx';
import { CountPills, KpiCard, ModernTable, PageHeader, Panel, SegmentTabs, actionButtonSx } from './modernUi.jsx';

// Same lists as the API (services/finance/constants.js).
const VERIFY_ROLES = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'TREASURY', 'GCFO'];
const RECORD_ROLES = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY'];
const APPROVE_ROLES = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'GCFO', 'GCEO'];
const METHODS = [['BANK_TRANSFER', 'Bank transfer'], ['MOBILE_MONEY', 'Mobile money'], ['CHEQUE', 'Cheque'], ['CASH', 'Cash'], ['INTERNAL_TRANSFER', 'Internal transfer'], ['OTHER', 'Other']];
const today = () => new Date().toISOString().slice(0, 10);
const outstandingText = (o = {}) => Object.entries(o).map(([c, v]) => money(v, c)).join(' + ') || '—';

function ScheduleDialog({ detail, onClose, onDone }) {
  const { toast } = useToast();
  const [payOn, setPayOn] = useState(String(detail.dueDate || today()).slice(0, 10));
  const [method, setMethod] = useState(detail.paymentMethod || 'BANK_TRANSFER');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api.post(`/finance/payment-requests/${detail.id}/schedule`, { payOn, paymentMethod: method, note: note.trim() || undefined }, { _silent: true });
      toast.success('Scheduled: the requester has been told');
      onDone();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not schedule it'); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
      <DialogTitle sx={{ fontWeight: 850 }}>Check and schedule</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5} sx={{ pt: 1 }}>
          <TextField size="small" type="date" label="Pay on" value={payOn} onChange={(e) => setPayOn(e.target.value)} InputLabelProps={{ shrink: true }} />
          <TextField select size="small" label="Payment method" value={method} onChange={(e) => setMethod(e.target.value)}>
            {METHODS.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
          </TextField>
          <TextField size="small" label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={save} disabled={busy} sx={{ textTransform: 'none', fontWeight: 800 }}>Schedule</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Record a payment, whole or part, from one of Finance's accounts, with the proof. */
export function PayDialog({ detail, onClose, onDone }) {
  const { toast } = useToast();
  const accounts = useApiData('/finance/accounts');
  // Paid from an account in the request's currency (the cash movement is in that currency).
  const list = (Array.isArray(accounts.data) ? accounts.data : []).filter((a) => a.isActive !== false && (!a.currency || a.currency === detail.currency));
  const [form, setForm] = useState({ amount: String(detail.outstandingAmount || ''), accountId: '', paymentDate: today(), method: detail.paymentMethod || 'BANK_TRANSFER', reference: '', bankCharges: '', note: '' });
  const [proof, setProof] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const amount = Number(form.amount || 0);
  const part = amount > 0 && amount < Number(detail.outstandingAmount) - 0.005;
  const save = async () => {
    setBusy(true);
    try {
      await api.post(`/finance/payment-requests/${detail.id}/pay`, {
        ...form, amount, bankCharges: Number(form.bankCharges || 0),
        receiptKey: proof?.fileKey, receiptUrl: proof?.fileUrl, receiptName: proof?.fileName,
      }, { _silent: true });
      toast.success(part ? 'Part payment recorded: the requester has been told' : 'Paid in full: the requester has been told');
      onDone();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not record the payment'); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
      <DialogTitle sx={{ fontWeight: 850 }}>{`Record payment · ${detail.number}`}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {`${money(detail.outstandingAmount, detail.currency)} outstanding of ${money(detail.amount, detail.currency)}${detail.payee ? ` · to ${detail.payee}` : ''}. Pay part now and the rest later if needed.`}
        </Typography>
        <Grid container spacing={1.5}>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="number" label={`Amount (${detail.currency})`} value={form.amount} onChange={set('amount')} helperText={part ? 'Part payment' : ' '} /></Grid>
          <Grid item xs={12} sm={6}>
            <TextField fullWidth select size="small" label="Paid from" value={form.accountId} onChange={set('accountId')} helperText={accounts.loading ? 'Loading accounts…' : list.length ? ' ' : `No ${detail.currency} account: add one in Cash & Bank`}>
              {list.map((a) => <MenuItem key={a.id} value={a.id}>{`${a.name}${a.currency ? ` (${a.currency})` : ''}`}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="date" label="Paid on" value={form.paymentDate} onChange={set('paymentDate')} InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={12} sm={6}>
            <TextField fullWidth select size="small" label="Method" value={form.method} onChange={set('method')}>
              {METHODS.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Reference" value={form.reference} onChange={set('reference')} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="number" label="Bank charges (optional)" value={form.bankCharges} onChange={set('bankCharges')} /></Grid>
          <Grid item xs={12}><TextField fullWidth size="small" label="Note (optional)" value={form.note} onChange={set('note')} /></Grid>
          <Grid item xs={12}>
            <Stack direction="row" spacing={1} alignItems="center">
              <UploadButton label={proof ? 'Replace proof' : 'Attach proof of payment'} onUploaded={setProof} />
              <Typography variant="caption" color={proof ? 'success.main' : 'text.secondary'}>{proof ? proof.fileName : 'Sent to the requester with the confirmation'}</Typography>
            </Stack>
          </Grid>
        </Grid>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={save} disabled={busy || !(amount > 0) || !form.accountId} sx={{ textTransform: 'none', fontWeight: 800 }}>Record payment</Button>
      </DialogActions>
    </Dialog>
  );
}

function ReasonPrompt({ title, label, confirm, onClose, onConfirm }) {
  const [text, setText] = useState('');
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
      <DialogTitle sx={{ fontWeight: 850 }}>{title}</DialogTitle>
      <DialogContent><TextField autoFocus fullWidth multiline minRows={2} size="small" label={label} value={text} onChange={(e) => setText(e.target.value)} sx={{ mt: 1 }} /></DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Back</Button>
        <Button color="error" variant="contained" disableElevation disabled={text.trim().length < 3} onClick={() => onConfirm(text.trim())} sx={{ textTransform: 'none', fontWeight: 800 }}>{confirm}</Button>
      </DialogActions>
    </Dialog>
  );
}

function RequestDrawer({ id, onClose, onChanged }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const res = useApiData(id ? `/finance/payment-requests/${id}` : null, { enabled: !!id });
  const [dialog, setDialog] = useState(null);
  const d = res.data;
  const refresh = () => { res.refresh(); onChanged?.(); };
  const role = user?.role;
  const awaiting = d && ['APPROVED', 'READY_FOR_PAYMENT', 'PARTIALLY_PAID'].includes(d.status);
  const reverse = async (paymentId, reason) => {
    try {
      await api.post(`/finance/payment-requests/executions/${paymentId}/reverse`, { reason }, { _silent: true });
      toast.success('Payment reversed: the money is back on the account');
      setDialog(null); refresh();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not reverse it'); }
  };
  const cancel = async (reason) => {
    try {
      await api.post(`/payment-requests/${d.id}/cancel`, { reason }, { _silent: true });
      toast.success('Request cancelled');
      setDialog(null); refresh();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not cancel it'); }
  };
  return (
    <Drawer anchor="right" open={!!id} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 520 }, p: 2.5 } }}>
      <Stack direction="row" alignItems="center" sx={{ mb: 1.5 }}>
        <Typography sx={{ flex: 1, fontWeight: 850 }}>Payment request</Typography>
        <IconButton aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
      </Stack>
      {res.error && <Alert severity="error">{res.error}</Alert>}
      {!d && !res.error && <Typography color="text.secondary">Loading…</Typography>}
      {d && (
        <>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
            {['APPROVED', 'READY_FOR_PAYMENT'].includes(d.status) && VERIFY_ROLES.includes(role) && (
              <Button variant="outlined" onClick={() => setDialog({ kind: 'schedule' })} sx={actionButtonSx}>{d.status === 'READY_FOR_PAYMENT' ? 'Reschedule' : 'Check & schedule'}</Button>
            )}
            {awaiting && RECORD_ROLES.includes(role) && (
              <Button variant="contained" disableElevation onClick={() => setDialog({ kind: 'pay' })} sx={actionButtonSx}>Record payment</Button>
            )}
            {['SUBMITTED', 'RETURNED', 'APPROVED', 'READY_FOR_PAYMENT'].includes(d.status) && !(d.paidAmount > 0) && APPROVE_ROLES.includes(role) && (
              <Button color="error" onClick={() => setDialog({ kind: 'cancel' })} sx={actionButtonSx}>Cancel request</Button>
            )}
          </Stack>
          <RequestBody
            detail={d} onChanged={refresh}
            renderPaymentAction={(p) => (p.status === 'SUCCESS' && APPROVE_ROLES.includes(role)
              ? <Button size="small" color="error" onClick={() => setDialog({ kind: 'reverse', payment: p })} sx={{ textTransform: 'none', fontWeight: 700 }}>Reverse</Button>
              : null)}
          />
          {dialog?.kind === 'schedule' && <ScheduleDialog detail={d} onClose={() => setDialog(null)} onDone={() => { setDialog(null); refresh(); }} />}
          {dialog?.kind === 'pay' && <PayDialog detail={d} onClose={() => setDialog(null)} onDone={() => { setDialog(null); refresh(); }} />}
          {dialog?.kind === 'reverse' && <ReasonPrompt title={`Reverse ${money(dialog.payment.amount, d.currency)}`} label="Why is it reversed?" confirm="Reverse payment" onClose={() => setDialog(null)} onConfirm={(r) => reverse(dialog.payment.id, r)} />}
          {dialog?.kind === 'cancel' && <ReasonPrompt title={`Cancel ${d.number}`} label="Why is it cancelled?" confirm="Cancel request" onClose={() => setDialog(null)} onConfirm={cancel} />}
        </>
      )}
    </Drawer>
  );
}

/** Every month with renewals, approved unpaid requests or unpaid payroll, in order (pure). */
export function forecastMonths(f) {
  const byMonth = new Map((f?.months || []).map((m) => [m.month, { ...m }]));
  const monthRow = (month) => byMonth.get(month) || { month, documents: 0, estimated: {}, unpriced: 0 };
  for (const c of f?.committed || []) {
    const m = monthRow(c.month);
    m.committed = c.outstanding;
    m.committedCount = c.requests || 0;
    byMonth.set(c.month, m);
  }
  for (const p of f?.payroll || []) {
    const m = monthRow(p.month);
    m.payroll = p.total;
    byMonth.set(p.month, m);
  }
  return [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
}

const STATUTORY_LABEL = { PAYE: 'PAYE', SDL: 'SDL', NSSF: 'NSSF', WCF: 'WCF', HESLB: 'HESLB', NHIF: 'Health insurance', PSSF: 'PSSF' };
const monthName = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

/** Unpaid net salaries and statutory amounts by due month (company totals only). */
function PayrollForecast({ months }) {
  if (!months?.length) return null;
  return (
    <Panel icon={PaymentsIcon} title="Payroll to pay" hint="Locked payroll not yet paid: net salaries on the pay date, and statutory amounts on their remittance due dates.">
      <ModernTable
        rows={months} rowKey="month" noun="months" empty="No unpaid payroll in this window."
        columns={[
          { key: 'month', label: 'Month', render: (r) => <Typography variant="body2" fontWeight={750}>{monthName(r.month)}</Typography> },
          { key: 'net', label: 'Net salaries', align: 'right', render: (r) => outstandingText(r.netPay) },
          { key: 'statutory', label: 'Statutory', align: 'right', render: (r) => outstandingText(r.statutory) },
          { key: 'types', label: 'Owed to', render: (r) => <Typography variant="caption" color="text.secondary">{Object.entries(r.byType || {}).map(([t, v]) => `${STATUTORY_LABEL[t] || t} ${money(v, Object.keys(r.statutory || {})[0] || 'TZS')}`).join(' · ') || '—'}</Typography> },
          { key: 'total', label: 'Total', align: 'right', render: (r) => <Typography variant="body2" fontWeight={800}>{outstandingText(r.total)}</Typography> },
        ]}
      />
    </Panel>
  );
}

/** Documents due for renewal, what they are expected to cost, and what is already committed. */
function Forecast() {
  const [days, setDays] = useState(120);
  const res = useApiData('/finance/payment-requests/forecast', { params: { days } });
  const f = res.data;
  const basis = { REQUESTED: 'Requested', AVERAGE: 'Average paid last year', NO_HISTORY: 'No price yet' };
  return (
    <Stack spacing={2}>
      <Panel
        icon={ForecastIcon} title="Upcoming renewals" hint="Compliance documents expiring, priced at the amount requested, else the average paid for that document type over the last year."
        action={(
          <TextField select size="small" value={days} onChange={(e) => setDays(Number(e.target.value))} sx={{ minWidth: 140 }} inputProps={{ 'aria-label': 'Forecast window' }}>
            {[30, 60, 90, 120, 180, 365].map((n) => <MenuItem key={n} value={n}>{`Next ${n} days`}</MenuItem>)}
          </TextField>
        )}
      >
        {res.error && <Alert severity="error">{res.error}</Alert>}
        <Grid container spacing={1.5} sx={{ mb: 2 }}>
          {forecastMonths(f).map((m) => (
            <Grid item xs={6} md={3} key={m.month}>
              <Box sx={{ p: 1.5, borderRadius: '12px', bgcolor: 'action.hover' }}>
                <Typography variant="caption" color="text.secondary" fontWeight={800}>{monthName(m.month)}</Typography>
                {m.documents > 0 ? (
                  <>
                    <Typography fontWeight={850}>{outstandingText(m.estimated)}</Typography>
                    <Typography variant="caption" color="text.secondary">{`${m.documents} renewal${m.documents === 1 ? '' : 's'}${m.unpriced ? ` · ${m.unpriced} not priced` : ''}`}</Typography>
                  </>
                ) : <Typography variant="caption" color="text.secondary" display="block">No renewals</Typography>}
                {m.committed && (
                  <Typography variant="caption" color="info.main" display="block" fontWeight={700}>{`Approved, unpaid: ${outstandingText(m.committed)}`}</Typography>
                )}
                {m.payroll && (
                  <Typography variant="caption" color="warning.main" display="block" fontWeight={700}>{`Payroll: ${outstandingText(m.payroll)}`}</Typography>
                )}
              </Box>
            </Grid>
          ))}
        </Grid>
        <ModernTable
          loading={res.loading} rows={f?.rows || []} rowKey="documentId" noun="documents" empty="Nothing expiring in this window."
          columns={[
            { key: 'owner', label: 'Vehicle / driver', render: (r) => <Box><Typography variant="body2" fontWeight={750}>{r.owner || '—'}</Typography><Typography variant="caption" color="text.secondary">{String(r.typeCode || '').replace(/_/g, ' ')}</Typography></Box> },
            { key: 'expiry', label: 'Expires', render: (r) => <Typography variant="body2" color={r.expired ? 'error.main' : 'text.primary'} fontWeight={r.expired ? 800 : 500}>{r.expired ? `Expired ${day(r.expiryDate)}` : day(r.expiryDate)}</Typography> },
            { key: 'estimate', label: 'Expected cost', align: 'right', render: (r) => (r.estimate == null ? '—' : money(r.estimate, r.currency)) },
            { key: 'basis', label: 'Based on', render: (r) => <Box><Typography variant="caption">{basis[r.basis]}</Typography>{r.requests.map((q) => <Typography key={q.number} variant="caption" color="text.secondary" display="block">{`${q.number} · ${q.status.replace(/_/g, ' ').toLowerCase()}`}</Typography>)}</Box> },
          ]}
        />
      </Panel>
      <PayrollForecast months={f?.payroll} />
    </Stack>
  );
}

const SIDE_LABEL = {
  plain: { debit: 'Cost (debit)', credit: 'Payable (credit)' },
  prepaidCategory: { debit: 'Owed to insurer', credit: 'Payable on approval', prepaid: 'Prepaid account', expense: 'Expense (monthly)' },
  claim: { repair: 'Accident repairs', excess: 'Excess (company share)', receivable: 'Owed by insurer', recovery: 'Recoveries' },
};
const sidesOf = (c) => c.sides || (c.prepaid ? ['debit', 'credit', 'prepaid', 'expense'] : ['debit', 'credit']);
const labelsOf = (c) => (c.code === 'INSURANCE_CLAIM' ? SIDE_LABEL.claim : c.prepaid ? SIDE_LABEL.prepaidCategory : SIDE_LABEL.plain);

/** Which accounts each kind of payment request posts to (Finance management). */
function PostingDialog({ onClose }) {
  const { toast } = useToast();
  const res = useApiData('/finance/payment-posting');
  const [posting, setPosting] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (res.data?.posting) setPosting(res.data.posting); }, [res.data]);
  const save = async () => {
    setBusy(true);
    try {
      await api.put('/finance/payment-posting', { companyId: res.data.companyId, posting }, { _silent: true });
      toast.success('Posting accounts saved: new approvals and payments use them');
      onClose();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save'); } finally { setBusy(false); }
  };
  const accounts = res.data?.accounts || [];
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
      <DialogTitle sx={{ fontWeight: 850 }}>Posting accounts</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          On approval a request posts Dr the cost account, Cr the payable. Each payment posts Dr the payable, Cr the bank or cash account it was paid from. An insurance policy’s premium is booked to the prepaid account when the policy goes live (owed to the insurer) and spread monthly to the expense account. Insurance claims: the repairer’s bill for an insured repair goes to accident repairs (its excess part to the excess account), the compensation the insurer approves is owed by the insurer against recoveries, and the insurer’s payment clears it into the bank.
        </Typography>
        {res.error && <Alert severity="error">{res.error}</Alert>}
        {posting && (res.data?.categories || []).map((c) => (
          <Grid container spacing={1.5} key={c.code} sx={{ mb: 1.5 }} alignItems="center">
            <Grid item xs={12} md={4}><Typography fontWeight={750}>{c.label}</Typography></Grid>
            {sidesOf(c).map((side) => (
              <Grid item xs={12} sm={6} md={sidesOf(c).length > 2 ? 2 : 4} key={side}>
                <TextField
                  select fullWidth size="small" label={labelsOf(c)[side] || side}
                  value={posting[c.code]?.[side] || ''}
                  onChange={(e) => setPosting((p) => ({ ...p, [c.code]: { ...p[c.code], [side]: e.target.value } }))}
                >
                  {accounts.map((a) => <MenuItem key={a.key} value={a.key}>{a.label}</MenuItem>)}
                </TextField>
              </Grid>
            ))}
          </Grid>
        ))}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Close</Button>
        <Button variant="contained" disableElevation disabled={!posting || busy} onClick={save} sx={{ textTransform: 'none', fontWeight: 800 }}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

export default function PaymentRequests() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState(params.get('view') === 'forecast' ? 'forecast' : 'queue');
  const [queue, setQueue] = useState('topay');
  const [department, setDepartment] = useState('');
  const [q, setQ] = useState('');
  const [posting, setPosting] = useState(false);
  const summary = useApiData('/finance/payment-requests/summary');
  const list = useApiData('/finance/payment-requests', { params: { queue, ...(department ? { department } : {}) }, enabled: view === 'queue' });
  const openId = params.get('id');
  const setOpen = (id) => { const p = new URLSearchParams(params); if (id) p.set('id', id); else p.delete('id'); setParams(p, { replace: true }); };
  const s = summary.data || {};
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (list.data || []).filter((x) => !needle || [x.number, x.description, x.payee, x.source?.label, x.createdBy?.name].filter(Boolean).join(' ').toLowerCase().includes(needle));
  }, [list.data, q]);
  const changed = () => { list.refresh(); summary.refresh(); };

  return (
    <>
      <PageHeader
        icon={QueueIcon}
        title="Payment requests"
        subtitle="Payments departments ask for. Approved requests wait here to be checked, scheduled and paid; the requester is told at every step."
        fx={false}
        actions={APPROVE_ROLES.includes(user?.role) && (
          <Button variant="outlined" startIcon={<SettingsIcon />} onClick={() => setPosting(true)} sx={{ ...actionButtonSx, bgcolor: 'background.paper' }}>Posting accounts</Button>
        )}
      />
      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        <Grid item xs={6} md={3}><KpiCard icon={PaymentsIcon} color="#2563eb" label="To pay" value={String(s.topay?.count ?? '—')} loading={summary.loading} foot={<Typography variant="caption" color="text.secondary">{outstandingText(s.topay?.outstanding)}</Typography>} onClick={() => { setView('queue'); setQueue('topay'); }} /></Grid>
        <Grid item xs={6} md={3}><KpiCard icon={AlarmIcon} color="#e11d48" label="Overdue" value={String(s.overdue ?? '—')} loading={summary.loading} foot={<Typography variant="caption" color={s.overdue ? 'error.main' : 'text.secondary'}>{s.overdue ? 'past the date they must be paid by' : 'nothing late'}</Typography>} onClick={() => { setView('queue'); setQueue('topay'); }} /></Grid>
        <Grid item xs={6} md={3}><KpiCard icon={HourglassIcon} color="#d97706" label="Awaiting approval" value={String(s.approval?.count ?? '—')} loading={summary.loading} foot={<Typography variant="caption" color="text.secondary">{outstandingText(s.approval?.outstanding)}</Typography>} onClick={() => { setView('queue'); setQueue('approval'); }} /></Grid>
        <Grid item xs={6} md={3}><KpiCard icon={DoneIcon} color="#059669" label="Paid" value={String(s.paid?.count ?? '—')} loading={summary.loading} foot={<Typography variant="caption" color="text.secondary">all time</Typography>} onClick={() => { setView('queue'); setQueue('paid'); }} /></Grid>
      </Grid>
      <Box sx={{ mb: 2 }}>
        <SegmentTabs tabs={[['queue', 'Queue', QueueIcon], ['forecast', 'Forecast', ForecastIcon]]} value={view} onChange={setView} />
      </Box>
      {view === 'forecast' ? <Forecast /> : (
        <Panel
          icon={QueueIcon} title="Requests"
          action={(
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              <TextField select size="small" value={department} onChange={(e) => setDepartment(e.target.value)} SelectProps={{ displayEmpty: true }} sx={{ minWidth: 160 }} inputProps={{ 'aria-label': 'Department' }}>
                <MenuItem value="">All departments</MenuItem>
                {Object.entries(DEPARTMENTS).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
              </TextField>
              <TextField
                size="small" placeholder="Search number, payee, vehicle" value={q} onChange={(e) => setQ(e.target.value)}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
                inputProps={{ 'aria-label': 'Search payment requests' }} sx={{ minWidth: 240 }}
              />
            </Stack>
          )}
        >
          <Box sx={{ mb: 1.5 }}>
            <CountPills
              value={queue} onChange={setQueue}
              items={[
                ['topay', 'To pay', 'primary', s.topay?.count], ['scheduled', 'Scheduled', 'info', s.scheduled?.count], ['approval', 'In approval', 'warning', s.approval?.count],
                ['returned', 'Returned', 'warning', s.returned?.count], ['paid', 'Paid', 'success', s.paid?.count], ['closed', 'Rejected / cancelled', 'error', null], ['all', 'All', 'primary', null],
              ]}
            />
          </Box>
          {list.error && <Alert severity="error" sx={{ mb: 1.5 }}>{list.error}</Alert>}
          <ModernTable
            loading={list.loading} rows={rows} noun="requests" onRowClick={(x) => setOpen(x.id)}
            empty={queue === 'topay' ? 'Nothing waiting to be paid.' : 'No requests here.'}
            columns={[
              { key: 'number', label: 'Request', render: (x) => <Box><Typography variant="body2" fontWeight={800}>{x.number}</Typography><Typography variant="caption" color="text.secondary">{x.description}</Typography></Box> },
              { key: 'source', label: 'From', render: (x) => <Box><Typography variant="body2" fontWeight={700}>{DEPARTMENTS[x.department] || x.department || '—'}</Typography><Typography variant="caption" color="text.secondary">{x.source?.label || ''}</Typography></Box> },
              { key: 'payee', label: 'Pay to', render: (x) => x.payee || '—' },
              { key: 'amount', label: 'Amount', align: 'right', render: (x) => <Box><Typography variant="body2" fontWeight={800}>{money(x.amount, x.currency)}</Typography>{x.paidAmount > 0 && <Typography variant="caption" color="text.secondary">{`${money(x.outstandingAmount, x.currency)} left`}</Typography>}</Box> },
              { key: 'due', label: 'Pay by', render: (x) => <Typography variant="body2" color={x.overdue ? 'error.main' : 'text.primary'} fontWeight={x.overdue ? 800 : 500}>{day(x.dueDate)}</Typography> },
              { key: 'status', label: 'Status', render: (x) => <Box><RequestStatus item={x} /><PendingOwner item={x} /></Box> },
            ]}
          />
        </Panel>
      )}
      <RequestDrawer id={openId} onClose={() => setOpen(null)} onChanged={changed} />
      {posting && <PostingDialog onClose={() => setPosting(false)} />}
    </>
  );
}
