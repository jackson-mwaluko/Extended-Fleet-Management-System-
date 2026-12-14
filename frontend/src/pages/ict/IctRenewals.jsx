/*
 * ICT → Renewals & Spend: subscription and licence renewals go to Finance as payment
 * requests (Finance approves, Treasury pays; when paid the subscription renews), and
 * ICT spend — equipment (capitalised), software, internet, supplies — against the ICT
 * budget. API: /api/ict/finance.
 */
import { useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Grid, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import AutorenewIcon from '@mui/icons-material/AutorenewOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import DevicesIcon from '@mui/icons-material/DevicesOutlined';
import HourglassIcon from '@mui/icons-material/HourglassTopOutlined';
import SavingsIcon from '@mui/icons-material/SavingsOutlined';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { day, money } from '../../components/payments/PaymentRequestParts.jsx';
import { PageTitle } from '../../components/dashboard/FigureTile.jsx';
import { KpiCard, ModernTable, Panel } from '../finance/modernUi.jsx';

const BASE = '/ict/finance';
const btn = { textTransform: 'none', fontWeight: 800, borderRadius: '10px' };
const errText = (e, fallback) => e?.response?.data?.message || fallback;
const REQUEST_LOOK = { SUBMITTED: ['In approval', 'warning'], RETURNED: ['Returned', 'warning'], DRAFT: ['Draft', 'default'], PENDING_FINANCE_MANAGER: ['In approval', 'warning'], APPROVED: ['Approved, to pay', 'info'], READY_FOR_PAYMENT: ['Scheduled', 'info'], PARTIALLY_PAID: ['Part paid', 'info'], PAID: ['Paid', 'success'], REJECTED: ['Rejected', 'error'], CANCELLED: ['Cancelled', 'default'] };

/** When it renews, in words a person reads. Exported for the tests. */
export function dueText(daysLeft) {
  if (daysLeft == null) return '—';
  if (daysLeft < 0) return `${-daysLeft} day${daysLeft === -1 ? '' : 's'} overdue`;
  if (daysLeft === 0) return 'Today';
  return `In ${daysLeft} day${daysLeft === 1 ? '' : 's'}`;
}

function RequestDialog({ row, onClose, onDone }) {
  const { toast } = useToast();
  const [f, setF] = useState({ amount: row.cost ?? '', note: '' });
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      const { data } = await api.post(`${BASE}/subscriptions/${row.id}/request-renewal`, { amount: Number(f.amount), note: f.note || null }, { _silent: true });
      toast.success(data.data.created ? `${data.data.request.number} sent to Finance for approval` : `Already requested as ${data.data.request.number}`);
      onDone();
    } catch (e) { toast.error(errText(e, 'Could not request the renewal')); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
      <DialogTitle sx={{ fontWeight: 850 }}>Request renewal payment</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5} sx={{ pt: 1 }}>
          <Typography variant="body2" color="text.secondary">{row.name}{row.vendor ? ` · ${row.vendor}` : ''} · renews {day(row.renewalDate)}. Finance approves it and Treasury pays; once paid, the subscription renews automatically.</Typography>
          <TextField size="small" type="number" label="Amount (TZS)" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
          <TextField size="small" multiline minRows={2} label="Note for Finance (optional)" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={busy || !(Number(f.amount) > 0)} onClick={send} sx={btn}>Send to Finance</Button>
      </DialogActions>
    </Dialog>
  );
}

function DeclineDialog({ row, onClose, onDone }) {
  const { toast } = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      await api.post(`${BASE}/subscriptions/${row.id}/decline`, { reason }, { _silent: true });
      toast.success(`${row.name} will not be renewed`);
      onDone();
    } catch (e) { toast.error(errText(e, 'Could not decline the renewal')); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
      <DialogTitle sx={{ fontWeight: 850 }}>Don't renew {row.name}?</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>The subscription is marked cancelled and any renewal request still in approval is withdrawn.</Typography>
        <TextField autoFocus fullWidth size="small" label="Why" value={reason} onChange={(e) => setReason(e.target.value)} />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Back</Button>
        <Button color="error" variant="contained" disableElevation disabled={busy || reason.trim().length < 3} onClick={send} sx={btn}>Don't renew</Button>
      </DialogActions>
    </Dialog>
  );
}

function BudgetDialog({ current, months, onClose, onSaved }) {
  const { toast } = useToast();
  const [f, setF] = useState({ monthly: current?.monthly ?? '', months: Object.fromEntries(months.map((m) => [m, current?.months?.[m] ?? ''])) });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api.put(`${BASE}/budget`, { currency: 'TZS', monthly: f.monthly, months: { ...(current?.months || {}), ...f.months } }, { _silent: true });
      toast.success('ICT budget saved'); onSaved();
    } catch (e) { toast.error(errText(e, 'Could not save the budget')); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
      <DialogTitle sx={{ fontWeight: 850 }}>ICT budget</DialogTitle>
      <DialogContent>
        <Stack spacing={1.25} sx={{ pt: 1 }}>
          <TextField size="small" type="number" label="Every month (TZS)" value={f.monthly} onChange={(e) => setF({ ...f, monthly: e.target.value })} helperText="Used for any month without its own figure" />
          {months.map((m) => <TextField key={m} size="small" type="number" label={`${m} (optional)`} value={f.months[m]} onChange={(e) => setF({ ...f, months: { ...f.months, [m]: e.target.value } })} />)}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={busy} onClick={save} sx={btn}>Save budget</Button>
      </DialogActions>
    </Dialog>
  );
}

export default function IctRenewals() {
  const renewals = useApiData(`${BASE}/renewals`);
  const spend = useApiData(`${BASE}/spend`);
  const budgetMeta = useApiData(`${BASE}/budget`);
  const [dialog, setDialog] = useState(null);
  const rows = renewals.data?.rows || [];
  const canAct = !!renewals.data?.canAct;
  const s = spend.data?.summary || {};
  const months = (spend.data?.budget?.rows || []).map((r) => r.month);
  const refresh = () => { renewals.refresh?.(); spend.refresh?.(); budgetMeta.refresh?.(); };

  return (
    <Box>
      <PageTitle icon={AutorenewIcon} title="ICT Renewals & Spend" lede="Subscriptions and licences renew through Finance; ICT spend this year against the budget." />
      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        <Grid item xs={12} sm={6} lg={3}><KpiCard icon={PaidIcon} color="#4f46e5" label="ICT spend this year" value={money(s.spent)} loading={spend.loading} /></Grid>
        <Grid item xs={12} sm={6} lg={3}><KpiCard icon={DevicesIcon} color="#0891b2" label="Equipment capitalised" value={money(s.capitalised)} loading={spend.loading} /></Grid>
        <Grid item xs={12} sm={6} lg={3}><KpiCard icon={HourglassIcon} color="#d97706" label="Committed (on order + to pay)" value={money((s.onOrder || 0) + (s.renewalsToPay || 0))} loading={spend.loading} /></Grid>
        <Grid item xs={12} sm={6} lg={3}><KpiCard icon={AutorenewIcon} color="#dc2626" label="Renewals due in 90 days (not yet approved)" value={money(s.renewalsDue90)} loading={spend.loading} /></Grid>
      </Grid>

      <Stack spacing={2}>
        <Panel icon={AutorenewIcon} title="Renewals due" hint="Next 90 days and overdue. Auto-renewing subscriptions are requested automatically when their reminder window opens.">
          <ModernTable loading={renewals.loading} rows={rows} noun="renewals" empty="No renewals due in the next 90 days." columns={[
            { key: 'name', label: 'Subscription', render: (r) => <Box><Typography variant="body2" fontWeight={800}>{r.name}</Typography><Typography variant="caption" color="text.secondary">{[r.vendor || r.provider, r.seats && `${r.seats} seats`, r.billingCycle && String(r.billingCycle).toLowerCase(), r.autoRenew && 'auto-renew'].filter(Boolean).join(' · ')}</Typography></Box> },
            { key: 'renewalDate', label: 'Renews', render: (r) => <Box><Typography variant="body2">{day(r.renewalDate)}</Typography><Typography variant="caption" color={r.daysLeft != null && r.daysLeft < 0 ? 'error.main' : 'text.secondary'}>{dueText(r.daysLeft)}</Typography></Box> },
            { key: 'cost', label: 'Cost', align: 'right', render: (r) => (r.cost != null ? money(r.cost) : '—') },
            { key: 'request', label: 'Payment', render: (r) => (r.request ? <Chip size="small" color={(REQUEST_LOOK[r.request.status] || [])[1] || 'default'} variant="outlined" label={`${r.request.number} · ${(REQUEST_LOOK[r.request.status] || [r.request.status])[0]}`} /> : <Typography variant="body2" color="text.secondary">Not requested</Typography>) },
            { key: 'actions', label: '', align: 'right', render: (r) => (canAct ? (
              <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                {(!r.request || ['REJECTED', 'CANCELLED'].includes(r.request.status)) && <Button size="small" variant="contained" disableElevation onClick={() => setDialog({ type: 'request', row: r })} sx={btn}>Request payment</Button>}
                <Button size="small" color="inherit" onClick={() => setDialog({ type: 'decline', row: r })} sx={{ textTransform: 'none' }}>Don't renew</Button>
              </Stack>
            ) : null) },
          ]} />
        </Panel>

        <Grid container spacing={2}>
          <Grid item xs={12} md={5}>
            <Panel icon={PaidIcon} title="Spend by account" hint="Equipment and services received on ICT purchase orders, and renewals paid">
              {(spend.data?.byAccount || []).length ? (
                <Table size="small"><TableBody>
                  {spend.data.byAccount.map((a) => <TableRow key={a.key}><TableCell>{a.label}</TableCell><TableCell align="right">{money(a.amount)}</TableCell></TableRow>)}
                </TableBody></Table>
              ) : <Typography variant="body2" color="text.secondary">No ICT spend yet this year.</Typography>}
              {s.inApproval > 0 && <Alert severity="info" sx={{ mt: 1.5 }}>{money(s.inApproval)} of ICT purchases and renewals are waiting for approval.</Alert>}
            </Panel>
          </Grid>
          <Grid item xs={12} md={7}>
            <Panel icon={SavingsIcon} title="Budget vs actual" action={budgetMeta.data?.canEdit && <Button size="small" variant="outlined" onClick={() => setDialog({ type: 'budget' })} sx={btn}>{spend.data?.budget?.setting ? 'Change budget' : 'Set a budget'}</Button>}>
              {!spend.data?.budget?.setting && <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>No ICT budget is set yet.</Typography>}
              <Table size="small" aria-label="ICT budget vs actual">
                <TableHead><TableRow>{['Month', 'Budget', 'Actual', 'Variance'].map((h, i) => <TableCell key={h} align={i ? 'right' : 'left'} sx={{ fontWeight: 800 }}>{h}</TableCell>)}</TableRow></TableHead>
                <TableBody>
                  {(spend.data?.budget?.rows || []).map((r) => (
                    <TableRow key={r.month}>
                      <TableCell>{r.month}</TableCell>
                      <TableCell align="right">{r.budget == null ? '—' : money(r.budget)}</TableCell>
                      <TableCell align="right">{money(r.actual)}</TableCell>
                      <TableCell align="right" sx={{ color: r.variance > 0 ? 'error.main' : 'success.main', fontWeight: 700 }}>{r.variance == null ? '—' : `${r.variance > 0 ? '+' : ''}${money(r.variance)}`}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Panel>
          </Grid>
        </Grid>
      </Stack>

      {dialog?.type === 'request' && <RequestDialog row={dialog.row} onClose={() => setDialog(null)} onDone={() => { setDialog(null); refresh(); }} />}
      {dialog?.type === 'decline' && <DeclineDialog row={dialog.row} onClose={() => setDialog(null)} onDone={() => { setDialog(null); refresh(); }} />}
      {dialog?.type === 'budget' && <BudgetDialog current={spend.data?.budget?.setting} months={months} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); refresh(); }} />}
    </Box>
  );
}
