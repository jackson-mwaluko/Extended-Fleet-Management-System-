import { useEffect, useState } from 'react';
import { Box, Card, CardContent, Table, TableHead, TableRow, TableCell, TableBody, Chip, Typography, Button, Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem, Grid, Stack } from '@mui/material';
import AddIcon from '@mui/icons-material/AddOutlined';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useTreasuryPermissions } from '../../utils/treasuryPermissions.js';
import BulkTools from '../../components/common/BulkTools.jsx';
import { pretty } from './_shared.js';

const TYPES = ['SUPPLIER', 'EMPLOYEE', 'GOVERNMENT_AUTHORITY', 'BANK', 'INSURANCE_COMPANY', 'INTERCOMPANY', 'CONTRACTOR', 'CONSULTANT', 'OTHER'];
const V_COLOR = { VERIFIED: 'success', PENDING: 'warning', UNVERIFIED: 'default', REJECTED: 'error' };

export default function Beneficiaries() {
  const { toast } = useToast();
  const { can } = useTreasuryPermissions();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', type: 'SUPPLIER', tin: '', email: '', phone: '', bankName: '', accountName: '', accountNumber: '' });

  const load = () => { setLoading(true); api.get('/treasury/beneficiaries').then((r) => setRows(r.data?.data || [])).catch(() => setRows([])).finally(() => setLoading(false)); };
  useEffect(() => { load(); }, []);

  const create = async () => {
    try {
      const body = { name: form.name, type: form.type, tin: form.tin, email: form.email, phone: form.phone };
      if (form.accountNumber) body.bankAccounts = [{ bankName: form.bankName, accountName: form.accountName || form.name, accountNumber: form.accountNumber, isPrimary: true }];
      await api.post('/treasury/beneficiaries', body);
      toast.success('Beneficiary added'); setOpen(false);
      setForm({ name: '', type: 'SUPPLIER', tin: '', email: '', phone: '', bankName: '', accountName: '', accountNumber: '' });
      load();
    } catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };

  const verify = async (id) => { try { await api.post(`/treasury/beneficiaries/${id}/verify`, { status: 'VERIFIED' }); toast.success('Verified'); load(); } catch (e) { toast.error(e.response?.data?.message || 'Failed'); } };

  return (
    <Box>
      <PageHeader title="Beneficiaries" subtitle="Suppliers, authorities and payees. Bank account numbers are masked unless you hold beneficiary-manage access."
        action={
          <Stack direction="row" spacing={1}>
            <BulkTools
              label="beneficiaries"
              exportUrl="/treasury/beneficiaries/export.xlsx"
              templateUrl={can('treasury.beneficiary.manage') ? '/treasury/beneficiaries/import-template.xlsx' : undefined}
              importUrl="/treasury/beneficiaries/import"
              canExport={can('treasury.beneficiary.view')}
              canImport={can('treasury.beneficiary.manage')}
              onDone={load}
            />
            {can('treasury.beneficiary.manage') && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>New Beneficiary</Button>}
          </Stack>
        } />
      <Card variant="outlined"><CardContent>
        {loading ? <Typography color="text.secondary">Loading…</Typography>
          : !rows.length ? <EmptyState title="No beneficiaries yet" />
            : (
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead><TableRow><TableCell>Name</TableCell><TableCell>Type</TableCell><TableCell>TIN</TableCell><TableCell>Primary account</TableCell><TableCell>Verification</TableCell><TableCell /></TableRow></TableHead>
                  <TableBody>
                    {rows.map((b) => {
                      const acct = (b.bankAccounts || []).find((a) => a.isPrimary) || (b.bankAccounts || [])[0];
                      return (
                        <TableRow key={b.id} hover>
                          <TableCell><Typography variant="body2" fontWeight={700}>{b.name}</Typography></TableCell>
                          <TableCell><Chip size="small" variant="outlined" label={pretty(b.type)} /></TableCell>
                          <TableCell>{b.tin || '—'}</TableCell>
                          <TableCell>{acct ? `${acct.bankName || ''} ${acct.accountNumber || acct.mobileNumber || ''}`.trim() : '—'}</TableCell>
                          <TableCell><Chip size="small" label={pretty(b.verificationStatus)} color={V_COLOR[b.verificationStatus] || 'default'} /></TableCell>
                          <TableCell align="right">{can('treasury.beneficiary.manage') && b.verificationStatus !== 'VERIFIED' && <Button size="small" onClick={() => verify(b.id)}>Verify</Button>}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </Box>
            )}
      </CardContent></Card>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>New beneficiary</DialogTitle>
        <DialogContent dividers>
          <Grid container spacing={2} sx={{ mt: 0 }}>
            <Grid item xs={12} sm={7}><TextField label="Name" fullWidth required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Grid>
            <Grid item xs={12} sm={5}><TextField label="Type" select fullWidth value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>{TYPES.map((t) => <MenuItem key={t} value={t}>{pretty(t)}</MenuItem>)}</TextField></Grid>
            <Grid item xs={6}><TextField label="TIN" fullWidth value={form.tin} onChange={(e) => setForm({ ...form, tin: e.target.value })} /></Grid>
            <Grid item xs={6}><TextField label="Phone" fullWidth value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Grid>
            <Grid item xs={12}><TextField label="Email" fullWidth value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Grid>
            <Grid item xs={12}><Typography variant="caption" color="text.secondary">Primary bank account (optional — starts unverified)</Typography></Grid>
            <Grid item xs={6}><TextField label="Bank" fullWidth value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} /></Grid>
            <Grid item xs={6}><TextField label="Account number" fullWidth value={form.accountNumber} onChange={(e) => setForm({ ...form, accountNumber: e.target.value })} /></Grid>
          </Grid>
        </DialogContent>
        <DialogActions><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="contained" disabled={!form.name} onClick={create}>Create</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
