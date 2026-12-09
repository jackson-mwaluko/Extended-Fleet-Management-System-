import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, CardContent, Grid, Typography, TextField, MenuItem, Button, Table, TableHead, TableRow,
  TableCell, TableBody, Divider, Alert, Chip, CircularProgress, Stack,
} from '@mui/material';
import { api } from '../../api/client.js';
import { PageHeader, StatCard, EmptyState, StatusChip } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';

const money = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function MyAdvances() {
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ amount: '', reason: '', recoveryType: 'MULTIPLE', preferredPeriods: 3 });
  const [preview, setPreview] = useState(null);
  const [previewing, setPreviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    api.get('/advances/mine').then((r) => setRows(r.data?.data || [])).catch(() => setRows([])).finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  // Live preview (debounced) whenever the amount/terms change.
  useEffect(() => {
    if (!form.amount || Number(form.amount) <= 0) { setPreview(null); return undefined; }
    const t = setTimeout(async () => {
      setPreviewing(true);
      try {
        const r = await api.post('/advances/preview', { amount: Number(form.amount), recoveryType: form.recoveryType, preferredPeriods: Number(form.preferredPeriods) });
        setPreview(r.data?.data || null);
      } catch { setPreview(null); } finally { setPreviewing(false); }
    }, 450);
    return () => clearTimeout(t);
  }, [form.amount, form.recoveryType, form.preferredPeriods]);

  const submit = async () => {
    setSubmitting(true);
    try {
      const created = await api.post('/advances', { amount: Number(form.amount), reason: form.reason, recoveryType: form.recoveryType, preferredPeriods: Number(form.preferredPeriods) });
      await api.post(`/advances/${created.data.data.id}/submit`);
      toast.success('Advance request submitted');
      setForm({ amount: '', reason: '', recoveryType: 'MULTIPLE', preferredPeriods: 3 }); setPreview(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not submit request'); } finally { setSubmitting(false); }
  };

  const ctx = preview?.context; const a = preview?.assessment;
  const eligible = a?.eligibility?.eligible;

  return (
    <Box>
      <PageHeader title="Salary Advance" subtitle="Apply for a salary advance and track recovery" />
      <Grid container spacing={2}>
        <Grid item xs={12} md={5}>
          <Card variant="outlined">
            <CardContent>
              <Typography variant="subtitle1" fontWeight={700} gutterBottom>New request</Typography>
              <Stack spacing={2}>
                <TextField label="Requested amount" type="number" size="small" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} fullWidth />
                <TextField label="Recovery type" select size="small" value={form.recoveryType} onChange={(e) => setForm({ ...form, recoveryType: e.target.value })} fullWidth>
                  <MenuItem value="MULTIPLE">Multiple payroll periods</MenuItem>
                  <MenuItem value="ONE_TIME">One-time (next payroll)</MenuItem>
                </TextField>
                {form.recoveryType === 'MULTIPLE' && (
                  <TextField label="Preferred recovery periods" type="number" size="small" value={form.preferredPeriods} onChange={(e) => setForm({ ...form, preferredPeriods: e.target.value })} fullWidth />
                )}
                <TextField label="Reason" size="small" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} fullWidth multiline minRows={2} />
                <Button variant="contained" disabled={!form.amount || submitting || (a && !eligible)} onClick={submit}>
                  {submitting ? 'Submitting…' : 'Submit request'}
                </Button>
              </Stack>
            </CardContent>
          </Card>
        </Grid>

        <Grid item xs={12} md={7}>
          <Card variant="outlined" sx={{ minHeight: 220 }}>
            <CardContent>
              <Typography variant="subtitle1" fontWeight={700} gutterBottom>
                Eligibility & affordability {previewing && <CircularProgress size={14} sx={{ ml: 1 }} />}
              </Typography>
              {!preview && <Typography color="text.secondary">Enter an amount to see your current salary, existing balances and the maximum you can borrow.</Typography>}
              {preview && (
                <>
                  {!eligible && <Alert severity="warning" sx={{ mb: 2 }}>{a.eligibility.reasons.join(' ')}</Alert>}
                  {eligible && a.exceedsMax && <Alert severity="info" sx={{ mb: 2 }}>Requested amount exceeds your maximum; it will be capped at {money(a.maxEligible)}.</Alert>}
                  {eligible && a.requiresGceo && <Alert severity="info" sx={{ mb: 2 }}>This amount requires GCEO approval.</Alert>}
                  <Grid container spacing={1.5}>
                    <Grid item xs={6} sm={4}><StatCard label="Current basic" value={money(ctx.basicSalary)} color="primary" /></Grid>
                    <Grid item xs={6} sm={4}><StatCard label="Estimated net" value={money(ctx.estimatedNet)} color="info" /></Grid>
                    <Grid item xs={6} sm={4}><StatCard label="Max eligible" value={money(a.maxEligible)} color="success" /></Grid>
                    <Grid item xs={6} sm={4}><StatCard label="Existing advances" value={money(ctx.existingOutstanding)} color="warning" /></Grid>
                    <Grid item xs={6} sm={4}><StatCard label="Existing loans" value={money(ctx.outstandingLoans)} color="warning" /></Grid>
                    <Grid item xs={6} sm={4}><StatCard label="Admin fee" value={money(a.adminFee)} color="default" /></Grid>
                  </Grid>
                  <Divider sx={{ my: 2 }} />
                  <Table size="small">
                    <TableBody>
                      <TableRow><TableCell>Net to be disbursed</TableCell><TableCell align="right"><b>{money(a.netDisbursed)}</b></TableCell></TableRow>
                      <TableRow><TableCell>Installment × periods</TableCell><TableCell align="right">{money(a.installment)} × {a.numberOfInstallments}</TableCell></TableRow>
                      <TableRow><TableCell>First → last recovery period</TableCell><TableCell align="right">{a.firstRecoveryPeriod} → {a.lastRecoveryPeriod}</TableCell></TableRow>
                      <TableRow><TableCell>Estimated net after deduction</TableCell><TableCell align="right"><b>{money(a.remainingNet)}</b> {a.affordable ? <Chip size="small" color="success" label="affordable" /> : <Chip size="small" color="error" label="tight" />}</TableCell></TableRow>
                    </TableBody>
                  </Table>
                </>
              )}
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      <Card variant="outlined" sx={{ mt: 2 }}>
        <CardContent>
          <Typography variant="subtitle1" fontWeight={700} gutterBottom>My requests</Typography>
          {loading ? <Typography color="text.secondary">Loading…</Typography>
            : rows.length === 0 ? <EmptyState title="No advance requests yet" subtitle="Submit your first request above." />
              : (
                <Table size="small">
                  <TableHead><TableRow>
                    <TableCell>Reference</TableCell><TableCell align="right">Amount</TableCell><TableCell align="right">Installment</TableCell>
                    <TableCell align="right">Outstanding</TableCell><TableCell>Recovery</TableCell><TableCell>Status</TableCell>
                  </TableRow></TableHead>
                  <TableBody>
                    {rows.map((r) => (
                      <TableRow key={r.id} hover>
                        <TableCell>{r.reference}</TableCell>
                        <TableCell align="right">{money(r.approvedAmount || r.requestedAmount)}</TableCell>
                        <TableCell align="right">{money(r.installment)}</TableCell>
                        <TableCell align="right">{money(r.outstanding)}</TableCell>
                        <TableCell>{r.firstRecoveryPeriod ? `${r.firstRecoveryPeriod} → ${r.lastRecoveryPeriod || ''}` : '—'}</TableCell>
                        <TableCell><StatusChip value={r.status} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
        </CardContent>
      </Card>
    </Box>
  );
}
