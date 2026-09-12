import { useEffect, useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  Box, Grid, Card, CardContent, Typography, Chip, Stack, Button, Divider, TextField, Dialog, DialogTitle,
  DialogContent, DialogActions, MenuItem, List, ListItem, ListItemText, Stepper, Step, StepLabel,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBackOutlined';
import { api } from '../../api/client.js';
import { PageHeader } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useTreasuryPermissions } from '../../utils/treasuryPermissions.js';
import { money, STATUS_COLOR, PRIORITY_COLOR, pretty } from './_shared.js';

// Visual lifecycle: approval chain → treasury → paid.
const PIPELINE = ['Draft', 'Finance Manager', 'General Manager', 'Final Approval', 'Treasury', 'Paid'];
const STAGE_OF = {
  DRAFT: 0, RETURNED_TO_REQUESTER: 0, RETURNED_FOR_CORRECTION: 0,
  SUBMITTED: 1, PENDING_FINANCE_MANAGER: 1, RETURNED_BY_FINANCE: 1,
  PENDING_GENERAL_MANAGER: 2, RETURNED_BY_GM: 2,
  PENDING_FINAL_APPROVAL: 3, RETURNED_BY_FINAL: 3,
  APPROVED: 4, SENT_TO_TREASURY: 4, IN_TREASURY_REVIEW: 4, PAYMENT_PREPARED: 4, PENDING_TREASURY_VERIFICATION: 4, READY_FOR_PAYMENT: 4, PARTIALLY_PAID: 4, PAYMENT_FAILED: 4,
  PAID: 5, CLOSED: 5,
};
const TERMINAL_BAD = ['REJECTED', 'CANCELLED', 'REVERSED', 'REVERSAL_REQUESTED'];

function PaymentPipeline({ status }) {
  if (TERMINAL_BAD.includes(status)) {
    return <Chip color={status === 'REJECTED' || status === 'CANCELLED' ? 'error' : 'warning'} label={`Payment ${pretty(status)}`} sx={{ fontWeight: 700 }} />;
  }
  const active = STAGE_OF[status] ?? 0;
  return (
    <Stepper activeStep={active} alternativeLabel sx={{ '& .MuiStepLabel-label': { fontSize: 12 } }}>
      {PIPELINE.map((label, i) => (
        <Step key={label} completed={i < active || status === 'PAID'}>
          <StepLabel>{label}</StepLabel>
        </Step>
      ))}
    </Stepper>
  );
}

function Field({ label, value }) {
  return (
    <Grid item xs={6} sm={4}>
      <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: '0.04em' }}>{label}</Typography>
      <Typography variant="body2" fontWeight={600}>{value ?? '—'}</Typography>
    </Grid>
  );
}

export default function PaymentDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { toast } = useToast();
  const { can } = useTreasuryPermissions();
  const [pr, setPr] = useState(null);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(null); // { action, title, fields }
  const [form, setForm] = useState({});

  const load = useCallback(() => {
    setLoading(true);
    api.get(`/treasury/payments/${id}`).then((r) => setPr(r.data?.data || null)).catch(() => setPr(null)).finally(() => setLoading(false));
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const act = async (path, body, successMsg) => {
    try {
      await api.post(`/treasury/payments/${id}/${path}`, body || {});
      toast.success(successMsg || 'Done');
      setDialog(null); setForm({});
      load();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Action failed');
    }
  };

  if (loading) return <Box><PageHeader title="Payment" /><Typography color="text.secondary">Loading…</Typography></Box>;
  if (!pr) return <Box><PageHeader title="Payment" /><Typography color="text.secondary">Not found or no access.</Typography></Box>;

  const s = pr.status;
  const openDialog = (action, title, fields = []) => { setForm({}); setDialog({ action, title, fields }); };

  // Which actions are available given status + permissions.
  const actions = [];
  const editable = ['DRAFT', 'RETURNED_BY_FINANCE', 'RETURNED_BY_GM', 'RETURNED_BY_FINAL_APPROVER', 'RETURNED'];
  if (editable.includes(s) && can('treasury.payment.submit')) actions.push({ label: 'Submit for approval', color: 'primary', run: () => act('submit', {}, 'Submitted') });
  if (s === 'PENDING_FINANCE_MANAGER' && can('treasury.payment.finance.review')) actions.push({ label: 'Finance review', color: 'success', run: () => openDialog('finance-review', 'Finance Manager review', ['decision', 'comment']) });
  if (s === 'PENDING_GENERAL_MANAGER' && can('treasury.payment.gm.approve')) actions.push({ label: 'GM decision', color: 'success', run: () => openDialog('gm-approve', 'General Manager approval', ['decision', 'comment']) });
  if (s === 'PENDING_FINAL_APPROVAL' && can('treasury.payment.final.approve')) actions.push({ label: 'Final approval', color: 'success', run: () => openDialog('final-approve', 'Final approval (GCFO / GCEO)', ['decision', 'comment']) });
  if (['SUBMITTED', 'PENDING_FINANCE_MANAGER', 'PENDING_GENERAL_MANAGER', 'PENDING_FINAL_APPROVAL', 'APPROVED'].includes(s) && can('treasury.payment.emergency.approve')) actions.push({ label: 'Emergency approve', color: 'warning', run: () => openDialog('emergency-approve', 'Emergency fast-track approval', ['reason']) });
  if (['SENT_TO_TREASURY', 'IN_TREASURY_REVIEW'].includes(s) && can('treasury.payment.prepare')) actions.push({ label: 'Prepare payment', color: 'primary', run: () => openDialog('prepare', 'Prepare payment', ['comment']) });
  if (['PAYMENT_PREPARED', 'PENDING_TREASURY_VERIFICATION'].includes(s) && can('treasury.payment.verify')) actions.push({ label: 'Verify', color: 'success', run: () => openDialog('verify', 'Treasury verification', ['verifyDecision', 'comment']) });
  if (['READY_FOR_PAYMENT', 'PARTIALLY_PAID', 'PAYMENT_FAILED'].includes(s) && (can('treasury.payment.execute') || can('treasury.payment.markpaid'))) actions.push({ label: 'Execute payment', color: 'primary', run: () => openDialog('execute', 'Record payment', ['paidAmount', 'bankReference', 'execStatus', 'comment']) });
  if (['PAID', 'PARTIALLY_PAID'].includes(s) && can('treasury.payment.reverse')) actions.push({ label: 'Request reversal', color: 'error', run: () => openDialog('reversals', 'Request reversal', ['reason']) });
  if (!['PAID', 'REVERSED', 'CLOSED', 'CANCELLED'].includes(s) && can('treasury.payment.cancel')) actions.push({ label: 'Cancel', color: 'inherit', run: () => openDialog('cancel', 'Cancel payment', ['comment']) });

  const runDialog = () => {
    const body = {};
    if (dialog.fields.includes('decision')) body.decision = form.decision || 'APPROVED';
    if (dialog.fields.includes('verifyDecision')) body.decision = form.decision || 'APPROVE';
    if (dialog.fields.includes('comment')) body.comment = form.comment;
    if (dialog.fields.includes('reason')) body.reason = form.reason;
    if (dialog.fields.includes('paidAmount')) { body.paidAmount = Number(form.paidAmount || 0); body.status = form.execStatus || 'SUCCESS'; }
    if (dialog.fields.includes('bankReference')) body.bankReference = form.bankReference;
    act(dialog.action, body, 'Done');
  };

  return (
    <Box>
      <Button startIcon={<ArrowBackIcon />} onClick={() => nav(-1)} sx={{ mb: 1 }}>Back</Button>
      <PageHeader title={pr.number} subtitle={pr.description}
        action={<Stack direction="row" spacing={1}>{actions.map((a) => <Button key={a.label} variant={a.color === 'inherit' ? 'outlined' : 'contained'} color={a.color === 'inherit' ? 'inherit' : a.color} onClick={a.run}>{a.label}</Button>)}</Stack>} />

      <Card variant="outlined" sx={{ mb: 2 }}><CardContent sx={{ py: 2.5 }}><PaymentPipeline status={s} /></CardContent></Card>

      <Grid container spacing={2}>
        <Grid item xs={12} md={8}>
          <Card variant="outlined"><CardContent>
            <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
              <Chip label={pretty(s)} color={STATUS_COLOR[s] || 'default'} />
              <Chip label={pretty(pr.priority)} color={PRIORITY_COLOR[pr.priority] || 'default'} variant="outlined" />
              <Chip label={pretty(pr.sourceModule)} variant="outlined" />
            </Stack>
            <Grid container spacing={2}>
              <Field label="Total amount" value={money(pr.totalAmount, pr.currency)} />
              <Field label="Paid" value={money(pr.paidAmount, pr.currency)} />
              <Field label="Outstanding" value={money(pr.outstandingAmount, pr.currency)} />
              <Field label="Beneficiary" value={pr.beneficiary?.name} />
              <Field label="Category" value={pr.category?.name} />
              <Field label="Method" value={pretty(pr.paymentMethod)} />
              <Field label="Pay-from account" value={pr.bankAccount ? `${pr.bankAccount.accountName} · ${pr.bankAccount.accountNumber}` : '—'} />
              <Field label="Invoice" value={pr.invoiceNumber} />
              <Field label="Due date" value={pr.dueDate ? new Date(pr.dueDate).toLocaleDateString() : '—'} />
              <Field label="Document status" value={pretty(pr.documentStatus)} />
            </Grid>
          </CardContent></Card>

          <Card variant="outlined" sx={{ mt: 2 }}><CardContent>
            <Typography variant="h6" fontWeight={700} gutterBottom>Approval trail</Typography>
            <List dense>
              {(pr.approvals || []).map((a) => (
                <ListItem key={a.id} disableGutters>
                  <ListItemText
                    primary={<Stack direction="row" spacing={1} alignItems="center"><Typography fontWeight={700}>{pretty(a.stage)}</Typography><Chip size="small" label={pretty(a.decision)} color={a.decision === 'APPROVED' ? 'success' : a.decision === 'REJECTED' ? 'error' : a.decision === 'RETURNED' ? 'secondary' : 'default'} /><Chip size="small" variant="outlined" label={pretty(a.mode)} /></Stack>}
                    secondary={a.decidedAt ? `${a.decidedByRole || ''} · ${new Date(a.decidedAt).toLocaleString()}${a.comment ? ` · ${a.comment}` : ''}` : 'Pending'} />
                </ListItem>
              ))}
              {!(pr.approvals || []).length && <Typography color="text.secondary" variant="body2">Not yet submitted for approval.</Typography>}
            </List>
          </CardContent></Card>

          <Card variant="outlined" sx={{ mt: 2 }}><CardContent>
            <Typography variant="h6" fontWeight={700} gutterBottom>Status history</Typography>
            <List dense>
              {(pr.statusHistory || []).map((h) => (
                <ListItem key={h.id} disableGutters>
                  <ListItemText primary={`${h.action} → ${pretty(h.newStatus)}`} secondary={`${new Date(h.createdAt).toLocaleString()}${h.userRole ? ` · ${h.userRole}` : ''}${h.comment ? ` · ${h.comment}` : ''}`} />
                </ListItem>
              ))}
            </List>
          </CardContent></Card>
        </Grid>

        <Grid item xs={12} md={4}>
          <Card variant="outlined"><CardContent>
            <Typography variant="h6" fontWeight={700} gutterBottom>Payments recorded</Typography>
            {(pr.executions || []).length ? (pr.executions).map((e) => (
              <Box key={e.id} sx={{ mb: 1.5 }}>
                <Typography variant="body2" fontWeight={700}>{money(e.paidAmount, pr.currency)} · {e.status}</Typography>
                <Typography variant="caption" color="text.secondary">{new Date(e.paymentDate).toLocaleDateString()} · {e.bankReference || e.transactionReference || 'no ref'}</Typography>
              </Box>
            )) : <Typography color="text.secondary" variant="body2">No payments recorded yet.</Typography>}
            <Divider sx={{ my: 2 }} />
            <Typography variant="h6" fontWeight={700} gutterBottom>Supporting documents</Typography>
            {(pr.documents || []).length ? (pr.documents).map((d) => (
              <Chip key={d.id} size="small" sx={{ mr: 0.5, mb: 0.5 }} label={`${d.docType}: ${pretty(d.status)}`} color={d.status === 'VERIFIED' ? 'success' : d.status === 'REJECTED' ? 'error' : 'default'} />
            )) : <Typography color="text.secondary" variant="body2">None uploaded.</Typography>}
            {(pr.reversals || []).length > 0 && <>
              <Divider sx={{ my: 2 }} />
              <Typography variant="h6" fontWeight={700} gutterBottom>Reversals</Typography>
              {pr.reversals.map((rv) => (
                <Box key={rv.id} sx={{ mb: 1 }}>
                  <Typography variant="body2" fontWeight={700}>{rv.number} · {money(rv.amountToReverse, pr.currency)}</Typography>
                  <Typography variant="caption" color="text.secondary">{pretty(rv.status)} · {rv.reason}</Typography>
                </Box>
              ))}
            </>}
          </CardContent></Card>
        </Grid>
      </Grid>

      <Dialog open={!!dialog} onClose={() => setDialog(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{dialog?.title}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            {dialog?.fields.includes('decision') && (
              <TextField select label="Decision" value={form.decision || 'APPROVED'} onChange={(e) => setForm({ ...form, decision: e.target.value })}>
                <MenuItem value="APPROVED">Approve</MenuItem>
                <MenuItem value="RETURNED">Return for correction</MenuItem>
                <MenuItem value="REJECTED">Reject</MenuItem>
              </TextField>
            )}
            {dialog?.fields.includes('verifyDecision') && (
              <TextField select label="Decision" value={form.decision || 'APPROVE'} onChange={(e) => setForm({ ...form, decision: e.target.value })}>
                <MenuItem value="APPROVE">Verify (ready for payment)</MenuItem>
                <MenuItem value="RETURN">Return to officer</MenuItem>
              </TextField>
            )}
            {dialog?.fields.includes('paidAmount') && <TextField label="Paid amount" type="number" value={form.paidAmount || ''} onChange={(e) => setForm({ ...form, paidAmount: e.target.value })} helperText={`Outstanding: ${money(pr.outstandingAmount, pr.currency)} — partial payments allowed`} />}
            {dialog?.fields.includes('execStatus') && (
              <TextField select label="Result" value={form.execStatus || 'SUCCESS'} onChange={(e) => setForm({ ...form, execStatus: e.target.value })}>
                <MenuItem value="SUCCESS">Success</MenuItem>
                <MenuItem value="FAILED">Failed</MenuItem>
              </TextField>
            )}
            {dialog?.fields.includes('bankReference') && <TextField label="Bank / transaction reference" value={form.bankReference || ''} onChange={(e) => setForm({ ...form, bankReference: e.target.value })} />}
            {dialog?.fields.includes('reason') && <TextField label="Reason (required)" multiline minRows={2} value={form.reason || ''} onChange={(e) => setForm({ ...form, reason: e.target.value })} />}
            {dialog?.fields.includes('comment') && <TextField label="Comment" multiline minRows={2} value={form.comment || ''} onChange={(e) => setForm({ ...form, comment: e.target.value })} helperText="Required when returning, rejecting or cancelling" />}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialog(null)}>Cancel</Button>
          <Button variant="contained" onClick={runDialog}>Confirm</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
