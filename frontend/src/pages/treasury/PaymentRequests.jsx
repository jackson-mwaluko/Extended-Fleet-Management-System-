import { useEffect, useState, useCallback } from 'react';
import { Box, Button, Card, CardContent, Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem, Grid, Stack } from '@mui/material';
import AddIcon from '@mui/icons-material/AddOutlined';
import { api } from '../../api/client.js';
import { PageHeader } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useTreasuryPermissions } from '../../utils/treasuryPermissions.js';
import BulkTools from '../../components/common/BulkTools.jsx';
import PaymentTable from './PaymentTable.jsx';

const METHODS = ['BANK_TRANSFER', 'MOBILE_MONEY', 'CHEQUE', 'CASH', 'INTERNAL_TRANSFER', 'INTERNATIONAL_TRANSFER'];
const PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT', 'CRITICAL'];

export default function PaymentRequests() {
  const { toast } = useToast();
  const { can } = useTreasuryPermissions();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [refs, setRefs] = useState({ beneficiaries: [], categories: [], accounts: [] });
  const [form, setForm] = useState({ description: '', amountBeforeTax: '', taxAmount: '0', currency: 'TZS', priority: 'NORMAL', paymentMethod: 'BANK_TRANSFER', beneficiaryId: '', categoryId: '', bankAccountId: '', dueDate: '', invoiceNumber: '' });

  const load = useCallback(() => {
    setLoading(true);
    api.get('/treasury/payments').then((r) => setRows(r.data?.data || [])).catch(() => setRows([])).finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  const openCreate = async () => {
    setOpen(true);
    try {
      const [b, c] = await Promise.all([
        api.get('/treasury/beneficiaries').catch(() => ({ data: { data: [] } })),
        api.get('/treasury/permissions/me'),
      ]);
      let accounts = [];
      if ((c.data?.data?.permissions || []).includes('treasury.bankaccount.view')) {
        accounts = (await api.get('/treasury/bank-accounts').catch(() => ({ data: { data: [] } }))).data.data;
      }
      setRefs({ beneficiaries: b.data.data, categories: [], accounts });
      const cats = await api.get('/treasury/payments', { params: {} }).catch(() => null); // categories endpoint optional
      void cats;
    } catch { /* ignore */ }
  };

  const submit = async () => {
    try {
      const payload = { ...form, amountBeforeTax: Number(form.amountBeforeTax || 0), taxAmount: Number(form.taxAmount || 0) };
      const { data } = await api.post('/treasury/payments', payload);
      toast.success(`Created ${data.data.number}`);
      setOpen(false);
      setForm({ description: '', amountBeforeTax: '', taxAmount: '0', currency: 'TZS', priority: 'NORMAL', paymentMethod: 'BANK_TRANSFER', beneficiaryId: '', categoryId: '', bankAccountId: '', dueDate: '', invoiceNumber: '' });
      load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Failed to create payment');
    }
  };

  return (
    <Box>
      <PageHeader title="Payment Requests" subtitle="Create, submit and track payment requests through the approval chain"
        action={
          <Stack direction="row" spacing={1}>
            <BulkTools label="payments" exportUrl="/treasury/payments/export.xlsx" canImport={false} />
            {can('treasury.payment.create') && <Button variant="contained" startIcon={<AddIcon />} onClick={openCreate}>New Payment</Button>}
          </Stack>
        } />
      <Card variant="outlined"><CardContent><PaymentTable rows={rows} loading={loading} emptyTitle="No payment requests yet" emptySubtitle="Create a payment request to start the approval workflow." /></CardContent></Card>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>New payment request</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2} sx={{ mt: 0 }}>
            <Grid item xs={12}><TextField label="Description" fullWidth required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Grid>
            <Grid item xs={6}><TextField label="Amount before tax" type="number" fullWidth required value={form.amountBeforeTax} onChange={(e) => setForm({ ...form, amountBeforeTax: e.target.value })} /></Grid>
            <Grid item xs={6}><TextField label="Tax amount" type="number" fullWidth value={form.taxAmount} onChange={(e) => setForm({ ...form, taxAmount: e.target.value })} /></Grid>
            <Grid item xs={6}><TextField label="Currency" fullWidth value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })} /></Grid>
            <Grid item xs={6}><TextField label="Priority" select fullWidth value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>{PRIORITIES.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}</TextField></Grid>
            <Grid item xs={6}><TextField label="Method" select fullWidth value={form.paymentMethod} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })}>{METHODS.map((m) => <MenuItem key={m} value={m}>{m.replace(/_/g, ' ')}</MenuItem>)}</TextField></Grid>
            <Grid item xs={6}><TextField label="Due date" type="date" fullWidth InputLabelProps={{ shrink: true }} value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} /></Grid>
            <Grid item xs={12}><TextField label="Beneficiary" select fullWidth value={form.beneficiaryId} onChange={(e) => setForm({ ...form, beneficiaryId: e.target.value })}><MenuItem value="">—</MenuItem>{refs.beneficiaries.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}</TextField></Grid>
            {refs.accounts.length > 0 && <Grid item xs={12}><TextField label="Pay from account" select fullWidth value={form.bankAccountId} onChange={(e) => setForm({ ...form, bankAccountId: e.target.value })}><MenuItem value="">—</MenuItem>{refs.accounts.map((a) => <MenuItem key={a.id} value={a.id}>{a.accountName} · {a.accountNumber}</MenuItem>)}</TextField></Grid>}
            <Grid item xs={12}><TextField label="Invoice number" fullWidth value={form.invoiceNumber} onChange={(e) => setForm({ ...form, invoiceNumber: e.target.value })} /></Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={submit} disabled={!form.description || !form.amountBeforeTax}>Create</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
