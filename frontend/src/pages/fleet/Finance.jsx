import { useEffect, useState, useCallback } from 'react';
import { Box, Card, Checkbox, FormControlLabel, Tabs, Tab, Button, Stack, TextField, MenuItem, DialogContent, Grid, Chip, Table, TableHead, TableRow, TableCell, TableBody, Typography } from '@mui/material';
import { isModuleEnabled } from '../../utils/moduleAccess.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import AddIcon from '@mui/icons-material/Add';
import { api } from '../../api/client.js';

import { useToast } from '../../context/ToastContext.jsx';
import { usePrompt } from '../../context/ConfirmContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { pretty, money, approvalColor, nextApproval, EARNING_KINDS, EXPENSE_CATEGORIES } from './_shared.js';
import { pageSx, PageHero } from './_ui.jsx';
import { ApprovalButtons, stamp } from '../../components/approvals/ApprovalChain.jsx';
import PaymentProofFields, { emptyProof, proofBody, proofMissing } from '../../components/fleet/PaymentProofFields.jsx';

export default function Finance() {
  // With the Treasury module on, Treasury pays approved trip expenses and allowances from its queue.
  const treasuryPays = isModuleEnabled(useAuth().moduleVisibility, 'treasury');
  const { toast } = useToast();
  const ask = usePrompt();
  const { can } = useFleetPermissions();
  const [tab, setTab] = useState(0);
  const [earnings, setEarnings] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [dialog, setDialog] = useState(null); // 'earning' | 'expense'
  const [form, setForm] = useState({});
  const [categories, setCategories] = useState([]);
  const [trips, setTrips] = useState([]);
  const [uploading, setUploading] = useState(false);
  // Receipts are required for most categories before a trip can be reconciled.
  const attachReceipt = async (file) => {
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const { data } = await api.post('/fleet/uploads', fd, { _silent: true });
      setForm((f) => ({ ...f, receiptKey: data.data.key, receiptName: data.data.fileName }));
      toast.success('Receipt attached');
    } catch (e) { toast.error(e.response?.data?.message || 'Could not upload the receipt'); } finally { setUploading(false); }
  };

  const load = useCallback(async () => {
    try {
      const [e, x] = await Promise.all([api.get('/fleet/earnings').catch(() => ({ data: { data: [] } })), api.get('/fleet/expenses').catch(() => ({ data: { data: [] } }))]);
      setEarnings(e.data.data || []); setExpenses(x.data.data || []);
    } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    load();
    api.get('/fleet/drivers', { params: { includeFormer: 1 } }).then((r) => setDrivers(r.data.data || [])).catch(() => {});
    // Configurable categories (Finance settings); falls back to the fixed list.
    api.get('/fleet/expense-categories', { _silent: true }).then((r) => setCategories(r.data.data || [])).catch(() => {});
    api.get('/fleet/trips', { params: { limit: 200 }, _silent: true }).then((r) => setTrips(Array.isArray(r.data.data) ? r.data.data : (r.data.data?.rows || r.data.data?.items || []))).catch(() => {});
  }, [load]);
  const categoryLabel = (r) => categories.find((c) => c.code === (r.categoryCode || r.category))?.label || pretty(r.categoryCode || r.category);
  const EDITABLE = ['DRAFT', 'SUBMITTED', 'RETURNED'];

  const openEarning = () => { setForm({ driverId: '', kind: 'ONGOING_MILEAGE', distanceKm: '', rate: '', amount: '', payVia: 'TREASURY' }); setDialog('earning'); };
  const openExpense = () => { setForm({ categoryCode: 'TOLL', category: 'TOLL', amount: '', description: '', tripId: '', expenseDate: new Date().toISOString().slice(0, 10), payee: '', paymentMethod: 'CASH', notes: '' }); setDialog('expense'); };
  const editExpense = (r) => { setForm({ id: r.id, receiptKey: r.receiptKey || '', categoryCode: r.categoryCode || r.category, category: r.category, amount: Number(r.amount), description: r.description || '', tripId: r.tripId || '', expenseDate: String(r.expenseDate || r.createdAt || '').slice(0, 10), payee: r.payee || '', paymentMethod: r.paymentMethod || '', notes: r.notes || '' }); setDialog('expense'); };

  const save = async () => {
    try {
      if (dialog === 'earning') { await api.post('/fleet/earnings', { ...form, amount: Number(form.amount), distanceKm: form.distanceKm ? Number(form.distanceKm) : undefined, rate: form.rate ? Number(form.rate) : undefined }, { _silent: true }); toast.success('Earning created'); }
      else {
        const body = { ...form, amount: Number(form.amount), ...(categories.length ? {} : { categoryCode: undefined }) };
        if (form.id) { await api.patch(`/fleet/expenses/${form.id}`, body, { _silent: true }); toast.success('Expense updated'); }
        else { await api.post('/fleet/expenses', body, { _silent: true }); toast.success('Expense created'); }
      }
      setDialog(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save'); }
  };

  const transition = async (kind, id, to) => {
    let reason;
    if (['REJECTED', 'RETURNED'].includes(to)) {
      reason = await ask({ title: to === 'REJECTED' ? 'Reject this request?' : 'Return this request?', label: to === 'REJECTED' ? 'Reason for rejecting' : 'Reason for returning (optional)', required: to === 'REJECTED', confirmLabel: to === 'REJECTED' ? 'Reject' : 'Return', tone: to === 'REJECTED' ? 'danger' : 'primary' });
      if (reason === null) return;
    }
    try { await api.post(`/fleet/${kind}/${id}/transition`, { to, reason }); toast.success(pretty(to)); load(); } catch (e) { toast.error(e.response?.data?.message || 'Not allowed'); }
  };
  // A direct payment (Treasury off) is recorded with its reference and proof.
  const [paying, setPaying] = useState(null);
  const pay = (kind, id) => { const row = (kind === 'earnings' ? earnings : expenses).find((r) => r.id === id); setPaying({ kind, row, proof: emptyProof() }); };
  const confirmPay = async () => {
    try { await api.post(`/fleet/${paying.kind}/${paying.row.id}/pay`, proofBody(paying.proof), { _silent: true }); toast.success('Payment recorded'); setPaying(null); load(); } catch (e) { toast.error(e.response?.data?.message || 'Could not record the payment'); }
  };

  const ApprovalActions = ({ kind, row }) => (
    <Stack direction="row" spacing={0.5} justifyContent="flex-end" flexWrap="wrap">
      {/* Trip expenses follow their approval chain: only the level it waits for (or an emergency approver) sees the buttons. */}
      {kind === 'expenses' && row.chain && <ApprovalButtons item={{ ...row.chain, id: row.id }} onDone={load} />}
      {kind === 'earnings' && (can('fleet.mileage.review') || can('fleet.mileage.approve')) && nextApproval(row.status).map((s) => <Button key={s} size="small" color={s === 'REJECTED' ? 'error' : 'inherit'} onClick={() => transition(kind, row.id, s)}>{pretty(s)}</Button>)}
      {can(`fleet.${kind === 'earnings' ? 'mileage' : 'expense'}.approve`) && row.status === 'APPROVED' && !row.paymentRequestId && !treasuryPays && <Button size="small" variant="contained" onClick={() => pay(kind, row.id)}>Pay</Button>}
      {row.status === 'APPROVED' && treasuryPays && (kind !== 'earnings' || row.payVia !== 'PAYROLL') && <Chip size="small" variant="outlined" label="Treasury pays" />}
      {row.paymentRequestId && <Chip size="small" color="success" label="In Treasury" />}
      {kind === 'expenses' && EDITABLE.includes(row.status) && can('fleet.expense.submit') && <Button size="small" onClick={() => editExpense(row)}>Edit</Button>}
    </Stack>
  );

  return (
    <Box sx={pageSx}>
      <PageHero title="Mileage & Expenses" subtitle="Driver earnings and trip expenses. Approved items are pushed to Treasury (or exported to Payroll) exactly once."
        action={tab === 0
          ? (can('fleet.mileage.request') && <Button variant="contained" startIcon={<AddIcon />} onClick={openEarning}>New earning</Button>)
          : (can('fleet.expense.submit') && <Button variant="contained" startIcon={<AddIcon />} onClick={openExpense}>New expense</Button>)} />

      <Card sx={{ mb: 2 }}><Tabs value={tab} onChange={(_e, v) => setTab(v)}><Tab label={`Earnings (${earnings.length})`} /><Tab label={`Expenses (${expenses.length})`} /></Tabs></Card>

      <Card>
        <Table size="small">
          {tab === 0 ? (
            <>
              <TableHead><TableRow><TableCell>Driver</TableCell><TableCell>Kind</TableCell><TableCell>Amount</TableCell><TableCell>Advanced on trip</TableCell><TableCell>To pay</TableCell><TableCell>Pay via</TableCell><TableCell>Status</TableCell><TableCell align="right">Actions</TableCell></TableRow></TableHead>
              <TableBody>
                {earnings.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>{drivers.find((d) => d.id === r.driverId)?.displayName || '—'}</TableCell>
                    <TableCell>
                      {pretty(r.kind)}
                      {r.automatic && <Chip size="small" variant="outlined" label="From trip" sx={{ ml: 0.75, height: 20, fontSize: 11 }} title={r.notes || 'Recorded automatically from the trip mileage allowance'} />}
                    </TableCell>
                    <TableCell>{money(r.amount, r.currency)}</TableCell>
                    <TableCell>{Number(r.advanceDeducted) > 0 ? money(r.advanceDeducted, r.currency) : '—'}</TableCell>
                    <TableCell sx={{ fontWeight: 800 }}>{money(r.netPayable ?? r.amount, r.currency)}</TableCell>
                    <TableCell>{pretty(r.payVia)}</TableCell>
                    <TableCell><Chip size="small" color={approvalColor(r.status)} label={pretty(r.status)} /></TableCell>
                    <TableCell align="right"><ApprovalActions kind="earnings" row={r} /></TableCell>
                  </TableRow>
                ))}
                {!earnings.length && <TableRow><TableCell colSpan={8}><Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>No earnings yet.</Typography></TableCell></TableRow>}
              </TableBody>
            </>
          ) : (
            <>
              <TableHead><TableRow><TableCell>Date</TableCell><TableCell>Category</TableCell><TableCell>Description</TableCell><TableCell>Trip</TableCell><TableCell>Amount</TableCell><TableCell>Status</TableCell><TableCell align="right">Actions</TableCell></TableRow></TableHead>
              <TableBody>
                {expenses.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>{String(r.expenseDate || r.createdAt || '').slice(0, 10)}</TableCell>
                    <TableCell>{categoryLabel(r)}</TableCell>
                    <TableCell>{r.description || '—'}{r.payee ? <Typography variant="caption" display="block" color="text.secondary">to {r.payee}{r.paymentMethod ? ` · ${pretty(r.paymentMethod)}` : ''}</Typography> : null}{r.rejectionReason ? <Typography variant="caption" display="block" color="error.main">{r.rejectionReason}</Typography> : null}</TableCell>
                    <TableCell>{trips.find((t) => t.id === r.tripId)?.number || (r.tripId ? 'Linked' : '—')}</TableCell>
                    <TableCell>
                      {money(r.amount, r.currency)}
                      {r.isEmergency && <Chip size="small" color="error" label="Emergency" sx={{ ml: 0.75, height: 20, fontSize: 11, fontWeight: 800 }} />}
                      {r.plannedAmount != null && <Typography variant="caption" display="block" color={Number(r.amount) > Number(r.plannedAmount) ? 'error.main' : 'text.secondary'}>{`Plan left ${money(r.plannedAmount, r.currency)}`}</Typography>}
                    </TableCell>
                    <TableCell>
                      <Chip size="small" color={approvalColor(r.status)} label={r.chain ? `Level ${Math.min(r.chain.done + 1, r.chain.total)} of ${r.chain.total}` : pretty(r.status)} />
                      {r.chain?.approvals?.map((a) => <Typography key={a.step} variant="caption" display="block" color="text.secondary">{`✓ ${a.level}: ${a.by?.name || '—'} · ${stamp(a.at)}`}</Typography>)}
                      {r.chain?.waitingFor && <Typography variant="caption" display="block" color="warning.dark" fontWeight={700}>{`Waiting for ${(r.chain.waitingFor.people || []).map((p) => p.name).join(', ') || r.chain.waitingFor.label} (${r.chain.waitingFor.label})`}</Typography>}
                    </TableCell>
                    <TableCell align="right"><ApprovalActions kind="expenses" row={r} /></TableCell>
                  </TableRow>
                ))}
                {!expenses.length && <TableRow><TableCell colSpan={7}><Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>No expenses yet.</Typography></TableCell></TableRow>}
              </TableBody>
            </>
          )}
        </Table>
      </Card>

      <Dialog open={!!dialog} onClose={() => setDialog(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{dialog === 'earning' ? 'New driver earning' : form.id ? 'Edit trip expense' : 'New trip expense'}</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2} sx={{ mt: 0 }}>
            {dialog === 'earning' ? (
              <>
                <Grid item xs={12}><TextField select fullWidth size="small" label="Driver" value={form.driverId} onChange={(e) => setForm((f) => ({ ...f, driverId: e.target.value }))}>{drivers.map((d) => <MenuItem key={d.id} value={d.id}>{d.displayName || d.externalName || d.id}</MenuItem>)}</TextField></Grid>
                <Grid item xs={6}><TextField select fullWidth size="small" label="Kind" value={form.kind} onChange={(e) => setForm((f) => ({ ...f, kind: e.target.value }))}>{EARNING_KINDS.map((k) => <MenuItem key={k} value={k}>{pretty(k)}</MenuItem>)}</TextField></Grid>
                <Grid item xs={6}><TextField select fullWidth size="small" label="Pay via" value={form.payVia} onChange={(e) => setForm((f) => ({ ...f, payVia: e.target.value }))}>{['TREASURY', 'PAYROLL', 'OFFCYCLE_PAYROLL', 'REIMBURSEMENT', 'TRIP_ADVANCE', 'CASH_ADVANCE'].map((k) => <MenuItem key={k} value={k}>{pretty(k)}</MenuItem>)}</TextField></Grid>
                <Grid item xs={4}><TextField fullWidth size="small" type="number" label="Distance km" value={form.distanceKm} onChange={(e) => setForm((f) => ({ ...f, distanceKm: e.target.value }))} /></Grid>
                <Grid item xs={4}><TextField fullWidth size="small" type="number" label="Rate" value={form.rate} onChange={(e) => setForm((f) => ({ ...f, rate: e.target.value }))} /></Grid>
                <Grid item xs={4}><TextField fullWidth size="small" type="number" label="Amount" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} /></Grid>
              </>
            ) : (
              <>
                <Grid item xs={12}>
                  <TextField select fullWidth size="small" label="Trip" value={form.tripId || ''} onChange={(e) => setForm((f) => ({ ...f, tripId: e.target.value }))} disabled={!!form.id} helperText="Trip-related expenses are linked to the trip, its truck, driver and route">
                    <MenuItem value="">Not trip-related</MenuItem>
                    {trips.map((t) => <MenuItem key={t.id} value={t.id}>{t.number}{t.shipmentNumber ? ` · ${t.shipmentNumber}` : ''}</MenuItem>)}
                  </TextField>
                </Grid>
                <Grid item xs={6}>
                  {categories.length ? (
                    <TextField select fullWidth size="small" label="Category" value={form.categoryCode || ''} onChange={(e) => setForm((f) => ({ ...f, categoryCode: e.target.value }))}>{categories.map((c) => <MenuItem key={c.code} value={c.code}>{c.label}</MenuItem>)}</TextField>
                  ) : (
                    <TextField select fullWidth size="small" label="Category" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}>{EXPENSE_CATEGORIES.map((k) => <MenuItem key={k} value={k}>{pretty(k)}</MenuItem>)}</TextField>
                  )}
                </Grid>
                <Grid item xs={3}><TextField fullWidth size="small" type="number" label="Amount" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} /></Grid>
                <Grid item xs={3}><TextField fullWidth size="small" type="date" label="Date" value={form.expenseDate || ''} onChange={(e) => setForm((f) => ({ ...f, expenseDate: e.target.value }))} InputLabelProps={{ shrink: true }} /></Grid>
                <Grid item xs={12}><TextField fullWidth size="small" label="Description" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} /></Grid>
                <Grid item xs={6}><TextField fullWidth size="small" label="Paid to (supplier / recipient)" value={form.payee || ''} onChange={(e) => setForm((f) => ({ ...f, payee: e.target.value }))} /></Grid>
                <Grid item xs={6}><TextField select fullWidth size="small" label="Payment method" value={form.paymentMethod || ''} onChange={(e) => setForm((f) => ({ ...f, paymentMethod: e.target.value }))}>{['CASH', 'CARD', 'MOBILE_MONEY', 'BANK', 'VOUCHER', 'COMPANY_ACCOUNT'].map((m) => <MenuItem key={m} value={m}>{pretty(m)}</MenuItem>)}</TextField></Grid>
                <Grid item xs={12}><TextField fullWidth size="small" multiline minRows={2} label="Notes" value={form.notes || ''} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} /></Grid>
                {!form.id && (
                  <Grid item xs={12}>
                    <FormControlLabel
                      control={<Checkbox checked={!!form.isEmergency} onChange={(e) => setForm((f) => ({ ...f, isEmergency: e.target.checked }))} color="error" />}
                      label={<Box><Typography fontWeight={700} fontSize={14}>Emergency</Typography><Typography variant="caption" color="text.secondary">Goes straight to the emergency approvers as well; one of them can approve it at once.</Typography></Box>}
                    />
                  </Grid>
                )}
                <Grid item xs={12}>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Button component="label" size="small" variant="outlined" disabled={uploading}>
                      {uploading ? 'Uploading…' : form.receiptKey ? 'Replace receipt' : 'Attach receipt'}
                      <input hidden type="file" accept="image/*,.pdf" onChange={(e) => attachReceipt(e.target.files?.[0])} />
                    </Button>
                    <Typography variant="caption" color={form.receiptKey ? 'success.main' : 'text.secondary'}>{form.receiptKey ? (form.receiptName || 'Receipt attached') : 'Photo or PDF of the receipt'}</Typography>
                  </Stack>
                </Grid>
              </>
            )}
          </Grid>
        </DialogContent>
        <DialogActions><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" disabled={!form.amount || (dialog === 'earning' && !form.driverId)} onClick={save}>{form.id ? 'Save' : 'Create'}</Button></DialogActions>
      </Dialog>
      {paying && (() => {
        const r = paying.row || {};
        const due = Math.max(0, Number(r.amount || 0) - Number(r.advanceDeducted || 0));
        const missing = proofMissing(paying.proof);
        return (
          <Dialog open onClose={() => setPaying(null)} maxWidth="xs" fullWidth>
            <DialogTitle>Record payment</DialogTitle>
            <DialogContent>
              <Typography sx={{ mb: 1.5 }}>Pay <b>{money(due, r.currency || 'TZS')}</b>{Number(r.advanceDeducted) > 0 ? ` (${money(r.amount, r.currency || 'TZS')} less ${money(r.advanceDeducted, r.currency || 'TZS')} advanced)` : ''}.</Typography>
              <PaymentProofFields value={paying.proof} onChange={(proof) => setPaying((p) => ({ ...p, proof }))} uploadUrl="/fleet/uploads/payment-proof" currency={r.currency || null} />
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setPaying(null)}>Cancel</Button>
              <Button variant="contained" onClick={confirmPay} disabled={!!missing} title={missing || ''}>Record payment</Button>
            </DialogActions>
          </Dialog>
        );
      })()}
    </Box>
  );
}
