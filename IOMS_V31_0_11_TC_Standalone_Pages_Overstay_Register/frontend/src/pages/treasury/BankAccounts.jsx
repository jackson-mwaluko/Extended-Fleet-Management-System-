import { useEffect, useState } from 'react';
import { Box, Card, CardContent, Grid, Typography, Chip, Stack, Button, Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem } from '@mui/material';
import AddIcon from '@mui/icons-material/AddOutlined';
import AccountBalanceIcon from '@mui/icons-material/AccountBalanceOutlined';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useTreasuryPermissions } from '../../utils/treasuryPermissions.js';
import { money, pretty } from './_shared.js';

const TYPES = ['CURRENT', 'SAVINGS', 'PAYROLL', 'PETTY_CASH', 'COLLECTION', 'FOREIGN_CURRENCY', 'MOBILE_MONEY'];

export default function BankAccounts() {
  const { toast } = useToast();
  const { can } = useTreasuryPermissions();
  const [rows, setRows] = useState([]);
  const [banks, setBanks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ bankId: '', accountName: '', accountNumber: '', accountType: 'CURRENT', currency: 'TZS', currentBalance: '' });

  const load = () => {
    setLoading(true);
    Promise.all([
      api.get('/treasury/bank-accounts').catch(() => ({ data: { data: [] } })),
      api.get('/treasury/banks').catch(() => ({ data: { data: [] } })),
    ]).then(([a, b]) => { setRows(a.data.data); setBanks(b.data.data); }).finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, []);

  const create = async () => {
    try { await api.post('/treasury/bank-accounts', { ...form, currentBalance: Number(form.currentBalance || 0) }); toast.success('Account added'); setOpen(false); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };

  return (
    <Box>
      <PageHeader title="Bank Accounts" subtitle="Company operating and payroll accounts. Balances and full account numbers are visible only with the right access."
        action={can('treasury.bankaccount.manage') && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>New Account</Button>} />
      {loading ? <Typography color="text.secondary">Loading…</Typography>
        : !rows.length ? <Card variant="outlined"><CardContent><EmptyState title="No bank accounts" subtitle="Add a company bank account to pay from." /></CardContent></Card>
          : (
            <Grid container spacing={2}>
              {rows.map((a) => (
                <Grid item xs={12} sm={6} md={4} key={a.id}>
                  <Card variant="outlined" sx={{ height: '100%' }}><CardContent>
                    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1 }}>
                      <Box sx={{ width: 40, height: 40, borderRadius: 2, display: 'grid', placeItems: 'center', bgcolor: 'primary.main', color: '#fff' }}><AccountBalanceIcon fontSize="small" /></Box>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography fontWeight={800} noWrap>{a.accountName}</Typography>
                        <Typography variant="caption" color="text.secondary">{a.bank?.name} · {pretty(a.accountType)}</Typography>
                      </Box>
                    </Stack>
                    <Typography variant="body2" sx={{ fontFamily: 'monospace', mb: 1 }}>{a.accountNumber}{a.masked ? '  (masked)' : ''}</Typography>
                    {a.balanceHidden ? <Chip size="small" label="Balance hidden" />
                      : <Stack spacing={0.3}>
                          <Typography variant="h6" fontWeight={800}>{money(a.availableBalance, a.currency)}</Typography>
                          <Typography variant="caption" color="text.secondary">available · ledger {money(a.ledgerBalance, a.currency)}</Typography>
                        </Stack>}
                  </CardContent></Card>
                </Grid>
              ))}
            </Grid>
          )}

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>New bank account</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2} sx={{ mt: 0 }}>
            <Grid item xs={12}><TextField label="Bank" select fullWidth value={form.bankId} onChange={(e) => setForm({ ...form, bankId: e.target.value })}>{banks.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}</TextField></Grid>
            <Grid item xs={12}><TextField label="Account name" fullWidth value={form.accountName} onChange={(e) => setForm({ ...form, accountName: e.target.value })} /></Grid>
            <Grid item xs={7}><TextField label="Account number" fullWidth value={form.accountNumber} onChange={(e) => setForm({ ...form, accountNumber: e.target.value })} /></Grid>
            <Grid item xs={5}><TextField label="Type" select fullWidth value={form.accountType} onChange={(e) => setForm({ ...form, accountType: e.target.value })}>{TYPES.map((t) => <MenuItem key={t} value={t}>{pretty(t)}</MenuItem>)}</TextField></Grid>
            <Grid item xs={6}><TextField label="Currency" fullWidth value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })} /></Grid>
            <Grid item xs={6}><TextField label="Opening balance" type="number" fullWidth value={form.currentBalance} onChange={(e) => setForm({ ...form, currentBalance: e.target.value })} /></Grid>
          </Grid>
        </DialogContent>
        <DialogActions><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="contained" disabled={!form.bankId || !form.accountName || !form.accountNumber} onClick={create}>Create</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
