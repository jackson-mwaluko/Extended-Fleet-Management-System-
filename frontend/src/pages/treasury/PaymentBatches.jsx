import { useEffect, useState } from 'react';
import { Box, Grid, Card, CardContent, Typography, Stack, Button, Chip, Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem, Table, TableHead, TableRow, TableCell, TableBody, Checkbox, Divider } from '@mui/material';
import AddIcon from '@mui/icons-material/AddOutlined';
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { money, pretty } from './_shared.js';

const BATCH_COLOR = { DRAFT: 'default', PENDING_APPROVAL: 'warning', APPROVED: 'info', FILE_GENERATED: 'secondary', SUBMITTED: 'primary', COMPLETED: 'success', CANCELLED: 'error' };

export default function PaymentBatches() {
  const { toast } = useToast();
  const [batches, setBatches] = useState([]);
  const [detail, setDetail] = useState(null);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [payable, setPayable] = useState([]);
  const [checked, setChecked] = useState({});
  const [name, setName] = useState('');

  const load = () => { setLoading(true); api.get('/treasury/batches').then((r) => setBatches(r.data?.data || [])).catch(() => setBatches([])).finally(() => setLoading(false)); };
  useEffect(() => { load(); }, []);
  const open = (id) => { setSelected(id); api.get(`/treasury/batches/${id}`).then((r) => setDetail(r.data?.data || null)).catch(() => setDetail(null)); };

  const openCreate = () => { setCreateOpen(true); setChecked({}); setName(''); api.get('/treasury/batches-payable').then((r) => setPayable(r.data?.data || [])).catch(() => setPayable([])); };
  const chosen = payable.filter((p) => checked[p.id]);
  const chosenTotal = chosen.reduce((a, p) => a + Number(p.outstandingAmount > 0 ? p.outstandingAmount : p.totalAmount), 0);

  const create = async () => {
    try {
      const companyId = chosen[0]?.companyId;
      const { data } = await api.post('/treasury/batches', { companyId, name: name || undefined, paymentRequestIds: chosen.map((p) => p.id) });
      toast.success(`Batch ${data.data.number} created`); setCreateOpen(false); load(); open(data.data.id);
    } catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };
  const approve = async () => { try { await api.post(`/treasury/batches/${selected}/approve`); toast.success('Approved'); open(selected); load(); } catch (e) { toast.error(e.response?.data?.message || 'Failed'); } };
  const submitted = async () => { try { await api.post(`/treasury/batches/${selected}/submitted`); toast.success('Marked submitted'); open(selected); load(); } catch (e) { toast.error(e.response?.data?.message || 'Failed'); } };
  const genFile = async (format) => {
    try {
      const { data } = await api.post(`/treasury/batches/${selected}/bank-file`, { format });
      const f = data.data;
      const blob = new Blob([f.content], { type: f.contentType || 'text/csv' });
      const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = f.fileName; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
      toast.success(`Generated ${f.fileName}`); open(selected); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };

  return (
    <Box>
      <PageHeader title="Payment Batches" subtitle="Group approved payments, generate a bank file, and track submission to the bank"
        action={<Button variant="contained" startIcon={<AddIcon />} onClick={openCreate}>New batch</Button>} />

      <Grid container spacing={2}>
        <Grid item xs={12} md={4}>
          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle2" fontWeight={800} gutterBottom>Batches</Typography>
            {loading ? <Typography color="text.secondary" variant="body2">Loading…</Typography>
              : !batches.length ? <EmptyState icon={LayersIcon} title="No batches yet" subtitle="Create one from payable requests." />
                : batches.map((b) => (
                  <Box key={b.id} onClick={() => open(b.id)} sx={{ p: 1.2, borderRadius: 2, cursor: 'pointer', bgcolor: selected === b.id ? 'action.selected' : 'transparent', '&:hover': { bgcolor: 'action.hover' }, mb: 0.5 }}>
                    <Stack direction="row" justifyContent="space-between"><Typography variant="body2" fontWeight={700}>{b.number}</Typography><Chip size="small" label={pretty(b.status)} color={BATCH_COLOR[b.status] || 'default'} /></Stack>
                    <Typography variant="caption" color="text.secondary">{b.count} payments · {money(b.totalAmount, b.currency)}</Typography>
                  </Box>
                ))}
          </CardContent></Card>
        </Grid>

        <Grid item xs={12} md={8}>
          {!detail ? <Card variant="outlined"><CardContent><EmptyState icon={LayersIcon} title="Select a batch" subtitle="See its items and generate the bank file." /></CardContent></Card>
            : (
              <Card variant="outlined"><CardContent>
                <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ mb: 1 }}>
                  <Box>
                    <Stack direction="row" spacing={1} alignItems="center"><Typography variant="h6" fontWeight={800}>{detail.number}</Typography><Chip size="small" label={pretty(detail.status)} color={BATCH_COLOR[detail.status] || 'default'} /></Stack>
                    <Typography variant="body2" color="text.secondary">{detail.name} · {detail.count} payments · {money(detail.totalAmount, detail.currency)}</Typography>
                  </Box>
                  <Stack direction="row" spacing={1}>
                    {['DRAFT', 'PENDING_APPROVAL'].includes(detail.status) && <Button size="small" variant="contained" onClick={approve}>Approve</Button>}
                    {['APPROVED', 'FILE_GENERATED'].includes(detail.status) && <Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={() => genFile('CSV')}>CSV</Button>}
                    {['APPROVED', 'FILE_GENERATED'].includes(detail.status) && <Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={() => genFile('TZ_EFT')}>EFT</Button>}
                    {detail.status === 'FILE_GENERATED' && <Button size="small" variant="contained" color="success" onClick={submitted}>Mark submitted</Button>}
                  </Stack>
                </Stack>
                {detail.fileName && <Typography variant="caption" color="text.secondary">Last file: {detail.fileName}</Typography>}
                <Divider sx={{ my: 1 }} />
                <Box sx={{ overflowX: 'auto' }}>
                  <Table size="small">
                    <TableHead><TableRow><TableCell>#</TableCell><TableCell>Beneficiary</TableCell><TableCell>Bank</TableCell><TableCell>Account</TableCell><TableCell>Reference</TableCell><TableCell align="right">Amount</TableCell></TableRow></TableHead>
                    <TableBody>
                      {detail.items.map((it) => (
                        <TableRow key={it.id} hover>
                          <TableCell>{it.sequence}</TableCell>
                          <TableCell>{it.beneficiaryName || '—'}</TableCell>
                          <TableCell>{it.bankName || '—'}</TableCell>
                          <TableCell>{it.accountNumber || '—'}</TableCell>
                          <TableCell>{it.reference}</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 700 }}>{money(it.amount, detail.currency)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Box>
              </CardContent></Card>
            )}
        </Grid>
      </Grid>

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>New payment batch</DialogTitle>
        <DialogContent>
          <TextField fullWidth margin="normal" label="Batch name (optional)" value={name} onChange={(e) => setName(e.target.value)} />
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Select payable requests (single company & currency per batch):</Typography>
          {!payable.length ? <EmptyState title="Nothing ready to pay" subtitle="Requests must reach a payable stage first." />
            : (
              <Box sx={{ overflowX: 'auto', mt: 1 }}>
                <Table size="small">
                  <TableHead><TableRow><TableCell padding="checkbox" /><TableCell>Number</TableCell><TableCell>Beneficiary</TableCell><TableCell>Description</TableCell><TableCell>Status</TableCell><TableCell align="right">Amount</TableCell></TableRow></TableHead>
                  <TableBody>
                    {payable.map((p) => (
                      <TableRow key={p.id} hover selected={!!checked[p.id]}>
                        <TableCell padding="checkbox"><Checkbox checked={!!checked[p.id]} onChange={(e) => setChecked({ ...checked, [p.id]: e.target.checked })} /></TableCell>
                        <TableCell>{p.number}</TableCell>
                        <TableCell>{p.beneficiaryName || '—'}</TableCell>
                        <TableCell sx={{ maxWidth: 200, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.description}</TableCell>
                        <TableCell><Chip size="small" label={pretty(p.status)} /></TableCell>
                        <TableCell align="right">{money(p.outstandingAmount > 0 ? p.outstandingAmount : p.totalAmount, p.currency)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            )}
        </DialogContent>
        <DialogActions>
          <Typography variant="body2" sx={{ mr: 'auto', ml: 2, fontWeight: 700 }}>{chosen.length} selected · {money(chosenTotal)}</Typography>
          <Button onClick={() => setCreateOpen(false)}>Cancel</Button>
          <Button variant="contained" disabled={!chosen.length} onClick={create}>Create batch</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
