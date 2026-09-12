import { useEffect, useState } from 'react';
import { Box, Grid, Card, CardContent, Typography, Stack, Button, Chip, LinearProgress, Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem, Table, TableHead, TableRow, TableCell, TableBody, Divider } from '@mui/material';
import AddIcon from '@mui/icons-material/AddOutlined';
import SavingsIcon from '@mui/icons-material/SavingsOutlined';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { money, pretty } from './_shared.js';

const TXN_TYPES = ['EXPENSE', 'REPLENISHMENT', 'RETURN', 'ADJUSTMENT'];
const TYPE_COLOR = { EXPENSE: 'error', REPLENISHMENT: 'success', RETURN: 'info', ADJUSTMENT: 'warning' };

export default function PettyCash() {
  const { toast } = useToast();
  const [funds, setFunds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [newFund, setNewFund] = useState(false);
  const [fundForm, setFundForm] = useState({ name: '', floatAmount: '', lowBalanceThreshold: '' });
  const [txnOpen, setTxnOpen] = useState(false);
  const [txn, setTxn] = useState({ type: 'EXPENSE', amount: '', description: '', category: '', reference: '' });

  const load = () => { setLoading(true); api.get('/treasury/petty-cash').then((r) => setFunds(r.data?.data || [])).catch(() => setFunds([])).finally(() => setLoading(false)); };
  useEffect(() => { load(); }, []);
  const openFund = (id) => { setSelected(id); api.get(`/treasury/petty-cash/${id}`).then((r) => setDetail(r.data?.data || null)).catch(() => setDetail(null)); };

  const createFund = async () => {
    try { await api.post('/treasury/petty-cash', { name: fundForm.name, floatAmount: Number(fundForm.floatAmount || 0), currentBalance: Number(fundForm.floatAmount || 0), lowBalanceThreshold: Number(fundForm.lowBalanceThreshold || 0) }); toast.success('Fund created'); setNewFund(false); setFundForm({ name: '', floatAmount: '', lowBalanceThreshold: '' }); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };
  const recordTxn = async () => {
    try { await api.post(`/treasury/petty-cash/${selected}/transactions`, { ...txn, amount: Number(txn.amount || 0) }); toast.success('Recorded'); setTxnOpen(false); setTxn({ type: 'EXPENSE', amount: '', description: '', category: '', reference: '' }); openFund(selected); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };

  return (
    <Box>
      <PageHeader title="Petty Cash" subtitle="Custodian floats, expenses and replenishments with a running balance"
        action={<Button variant="contained" startIcon={<AddIcon />} onClick={() => setNewFund(true)}>New Fund</Button>} />

      {loading ? <Typography color="text.secondary">Loading…</Typography>
        : !funds.length ? <Card variant="outlined"><CardContent><EmptyState icon={SavingsIcon} title="No petty cash funds" subtitle="Create a fund and start recording expenses against its float." /></CardContent></Card>
          : (
            <Grid container spacing={2}>
              {funds.map((f) => {
                const pct = f.floatAmount > 0 ? Math.max(0, Math.min(100, (Number(f.currentBalance) / Number(f.floatAmount)) * 100)) : 0;
                return (
                  <Grid item xs={12} sm={6} md={4} key={f.id}>
                    <Card variant="outlined" sx={{ height: '100%', cursor: 'pointer', borderColor: selected === f.id ? 'primary.main' : undefined }} onClick={() => openFund(f.id)}>
                      <CardContent>
                        <Stack direction="row" justifyContent="space-between" alignItems="center">
                          <Typography fontWeight={800}>{f.name}</Typography>
                          {f.low && <Chip size="small" color="warning" label="Low" />}
                        </Stack>
                        <Typography variant="h5" fontWeight={800} sx={{ mt: 1 }}>{money(f.currentBalance, f.currency)}</Typography>
                        <Typography variant="caption" color="text.secondary">float {money(f.floatAmount, f.currency)}</Typography>
                        <LinearProgress variant="determinate" value={pct} color={f.low ? 'warning' : 'primary'} sx={{ mt: 1.5, height: 8, borderRadius: 4 }} />
                      </CardContent>
                    </Card>
                  </Grid>
                );
              })}
            </Grid>
          )}

      {detail && (
        <Card variant="outlined" sx={{ mt: 3 }}>
          <CardContent>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
              <Box>
                <Typography variant="h6" fontWeight={800}>{detail.name}</Typography>
                <Typography variant="body2" color="text.secondary">Balance {money(detail.currentBalance, detail.currency)} of {money(detail.floatAmount, detail.currency)}</Typography>
              </Box>
              <Button variant="contained" size="small" startIcon={<AddIcon />} onClick={() => setTxnOpen(true)}>Record transaction</Button>
            </Stack>
            <Divider sx={{ mb: 1 }} />
            {!detail.transactions?.length ? <EmptyState title="No transactions yet" />
              : (
                <Box sx={{ overflowX: 'auto' }}>
                  <Table size="small">
                    <TableHead><TableRow><TableCell>Date</TableCell><TableCell>Type</TableCell><TableCell>Description</TableCell><TableCell>Category</TableCell><TableCell align="right">Amount</TableCell><TableCell align="right">Balance</TableCell></TableRow></TableHead>
                    <TableBody>
                      {detail.transactions.map((t) => (
                        <TableRow key={t.id} hover>
                          <TableCell>{new Date(t.txnDate).toLocaleDateString()}</TableCell>
                          <TableCell><Chip size="small" label={pretty(t.type)} color={TYPE_COLOR[t.type] || 'default'} /></TableCell>
                          <TableCell>{t.description}</TableCell>
                          <TableCell>{t.category || '—'}</TableCell>
                          <TableCell align="right" sx={{ color: t.type === 'EXPENSE' ? 'error.main' : 'success.main', fontWeight: 700 }}>{t.type === 'EXPENSE' ? '−' : '+'}{money(t.amount, detail.currency)}</TableCell>
                          <TableCell align="right">{money(t.balanceAfter, detail.currency)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Box>
              )}
          </CardContent>
        </Card>
      )}

      <Dialog open={newFund} onClose={() => setNewFund(false)} maxWidth="xs" fullWidth>
        <DialogTitle>New petty cash fund</DialogTitle>
        <DialogContent>
          <TextField fullWidth margin="normal" label="Name" value={fundForm.name} onChange={(e) => setFundForm({ ...fundForm, name: e.target.value })} />
          <TextField fullWidth margin="normal" label="Float amount" type="number" value={fundForm.floatAmount} onChange={(e) => setFundForm({ ...fundForm, floatAmount: e.target.value })} />
          <TextField fullWidth margin="normal" label="Low-balance threshold" type="number" value={fundForm.lowBalanceThreshold} onChange={(e) => setFundForm({ ...fundForm, lowBalanceThreshold: e.target.value })} />
        </DialogContent>
        <DialogActions><Button onClick={() => setNewFund(false)}>Cancel</Button><Button variant="contained" disabled={!fundForm.name} onClick={createFund}>Create</Button></DialogActions>
      </Dialog>

      <Dialog open={txnOpen} onClose={() => setTxnOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Record transaction</DialogTitle>
        <DialogContent>
          <TextField select fullWidth margin="normal" label="Type" value={txn.type} onChange={(e) => setTxn({ ...txn, type: e.target.value })}>{TXN_TYPES.map((t) => <MenuItem key={t} value={t}>{pretty(t)}</MenuItem>)}</TextField>
          <TextField fullWidth margin="normal" label="Amount" type="number" value={txn.amount} onChange={(e) => setTxn({ ...txn, amount: e.target.value })} />
          <TextField fullWidth margin="normal" label="Description" value={txn.description} onChange={(e) => setTxn({ ...txn, description: e.target.value })} />
          <TextField fullWidth margin="normal" label="Category" value={txn.category} onChange={(e) => setTxn({ ...txn, category: e.target.value })} />
          <TextField fullWidth margin="normal" label="Reference" value={txn.reference} onChange={(e) => setTxn({ ...txn, reference: e.target.value })} />
        </DialogContent>
        <DialogActions><Button onClick={() => setTxnOpen(false)}>Cancel</Button><Button variant="contained" disabled={!txn.amount || !txn.description} onClick={recordTxn}>Record</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
