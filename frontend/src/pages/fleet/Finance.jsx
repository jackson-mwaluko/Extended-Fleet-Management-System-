import { useEffect, useState, useCallback } from 'react';
import { Box, Card, Tabs, Tab, Button, Stack, TextField, MenuItem, Dialog, DialogTitle, DialogContent, DialogActions, Grid, Chip, Table, TableHead, TableRow, TableCell, TableBody, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import { api } from '../../api/client.js';

import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { pretty, money, approvalColor, nextApproval, EARNING_KINDS, EXPENSE_CATEGORIES } from './_shared.js';
import { pageSx, PageHero } from './_ui.jsx';

export default function Finance() {
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const [tab, setTab] = useState(0);
  const [earnings, setEarnings] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [dialog, setDialog] = useState(null); // 'earning' | 'expense'
  const [form, setForm] = useState({});

  const load = useCallback(async () => {
    try {
      const [e, x] = await Promise.all([api.get('/fleet/earnings').catch(() => ({ data: { data: [] } })), api.get('/fleet/expenses').catch(() => ({ data: { data: [] } }))]);
      setEarnings(e.data.data || []); setExpenses(x.data.data || []);
    } catch { /* ignore */ }
  }, []);
  useEffect(() => { load(); api.get('/fleet/drivers', { params: { includeFormer: 1 } }).then((r) => setDrivers(r.data.data || [])).catch(() => {}); }, [load]);

  const openEarning = () => { setForm({ driverId: '', kind: 'ONGOING_MILEAGE', distanceKm: '', rate: '', amount: '', payVia: 'TREASURY' }); setDialog('earning'); };
  const openExpense = () => { setForm({ category: 'TOLL', amount: '', description: '', tripId: '' }); setDialog('expense'); };

  const save = async () => {
    try {
      if (dialog === 'earning') { await api.post('/fleet/earnings', { ...form, amount: Number(form.amount), distanceKm: form.distanceKm ? Number(form.distanceKm) : undefined, rate: form.rate ? Number(form.rate) : undefined }, { _silent: true }); toast.success('Earning created'); }
      else { await api.post('/fleet/expenses', { ...form, amount: Number(form.amount) }, { _silent: true }); toast.success('Expense created'); }
      setDialog(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save'); }
  };

  const transition = async (kind, id, to) => {
    try { await api.post(`/fleet/${kind}/${id}/transition`, { to }); toast.success(pretty(to)); load(); } catch (e) { toast.error(e.response?.data?.message || 'Not allowed'); }
  };
  const pay = async (kind, id) => { try { await api.post(`/fleet/${kind}/${id}/pay`, {}); toast.success('Marked as paid'); load(); } catch (e) { toast.error(e.response?.data?.message || 'Failed'); } };

  const ApprovalActions = ({ kind, row }) => (
    <Stack direction="row" spacing={0.5} justifyContent="flex-end" flexWrap="wrap">
      {(can(`fleet.${kind === 'earnings' ? 'mileage' : 'expense'}.review`) || can(`fleet.${kind === 'earnings' ? 'mileage' : 'expense'}.approve`)) && nextApproval(row.status).map((s) => <Button key={s} size="small" color={s === 'REJECTED' ? 'error' : 'inherit'} onClick={() => transition(kind, row.id, s)}>{pretty(s)}</Button>)}
      {can(`fleet.${kind === 'earnings' ? 'mileage' : 'expense'}.approve`) && row.status === 'APPROVED' && !row.paymentRequestId && <Button size="small" variant="contained" onClick={() => pay(kind, row.id)}>Pay</Button>}
      {row.paymentRequestId && <Chip size="small" color="success" label="In Treasury" />}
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
              <TableHead><TableRow><TableCell>Driver</TableCell><TableCell>Kind</TableCell><TableCell>Amount</TableCell><TableCell>Pay via</TableCell><TableCell>Status</TableCell><TableCell align="right">Actions</TableCell></TableRow></TableHead>
              <TableBody>
                {earnings.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>{drivers.find((d) => d.id === r.driverId)?.displayName || '—'}</TableCell>
                    <TableCell>{pretty(r.kind)}</TableCell>
                    <TableCell>{money(r.amount, r.currency)}</TableCell>
                    <TableCell>{pretty(r.payVia)}</TableCell>
                    <TableCell><Chip size="small" color={approvalColor(r.status)} label={pretty(r.status)} /></TableCell>
                    <TableCell align="right"><ApprovalActions kind="earnings" row={r} /></TableCell>
                  </TableRow>
                ))}
                {!earnings.length && <TableRow><TableCell colSpan={6}><Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>No earnings yet.</Typography></TableCell></TableRow>}
              </TableBody>
            </>
          ) : (
            <>
              <TableHead><TableRow><TableCell>Category</TableCell><TableCell>Description</TableCell><TableCell>Amount</TableCell><TableCell>Status</TableCell><TableCell align="right">Actions</TableCell></TableRow></TableHead>
              <TableBody>
                {expenses.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>{pretty(r.category)}</TableCell>
                    <TableCell>{r.description || '—'}</TableCell>
                    <TableCell>{money(r.amount, r.currency)}</TableCell>
                    <TableCell><Chip size="small" color={approvalColor(r.status)} label={pretty(r.status)} /></TableCell>
                    <TableCell align="right"><ApprovalActions kind="expenses" row={r} /></TableCell>
                  </TableRow>
                ))}
                {!expenses.length && <TableRow><TableCell colSpan={5}><Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>No expenses yet.</Typography></TableCell></TableRow>}
              </TableBody>
            </>
          )}
        </Table>
      </Card>

      <Dialog open={!!dialog} onClose={() => setDialog(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{dialog === 'earning' ? 'New driver earning' : 'New trip expense'}</DialogTitle>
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
                <Grid item xs={6}><TextField select fullWidth size="small" label="Category" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}>{EXPENSE_CATEGORIES.map((k) => <MenuItem key={k} value={k}>{pretty(k)}</MenuItem>)}</TextField></Grid>
                <Grid item xs={6}><TextField fullWidth size="small" type="number" label="Amount" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} /></Grid>
                <Grid item xs={12}><TextField fullWidth size="small" label="Description" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} /></Grid>
              </>
            )}
          </Grid>
        </DialogContent>
        <DialogActions><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" disabled={!form.amount || (dialog === 'earning' && !form.driverId)} onClick={save}>Create</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
