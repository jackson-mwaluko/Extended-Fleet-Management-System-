/*
 * Compliance → money for a document's renewal: ask Finance to pay it (or an
 * additional amount), and follow each request through approval, payment and
 * the renewal itself. Validity and verification stay on the document; the
 * request carries approval and payment.
 */
import { useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Collapse, DialogContent, Divider, FormControlLabel, Grid, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { PendingOwner, RequestBody, RequestStatus, UploadButton, day, money } from './PaymentRequestParts.jsx';

const CURRENCIES = ['TZS', 'USD', 'KES', 'UGX', 'RWF', 'ZMW', 'CDF', 'EUR'];
const OPEN = ['SUBMITTED', 'RETURNED', 'APPROVED', 'READY_FOR_PAYMENT', 'PARTIALLY_PAID'];
const label = (doc) => doc?.displayLabel || String(doc?.typeCode || doc?.kind || 'Document').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

function RequestForm({ document, additional, onDone, onCancel }) {
  const { toast } = useToast();
  const [form, setForm] = useState({
    amount: '', currency: 'TZS', payee: '', dueDate: String(document.expiryDate || '').slice(0, 10),
    justification: '', isEmergency: false,
  });
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = async () => {
    setBusy(true);
    try {
      await api.post(`/fleet/compliance/documents/${document.id}/payment-requests`, {
        ...form, amount: Number(form.amount), additional, dueDate: form.dueDate || undefined,
        documents: files.map((f) => ({ ...f, docType: 'QUOTATION' })),
      }, { _silent: true });
      toast.success('Sent for approval: you will be told at every step');
      onDone();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not send the request'); } finally { setBusy(false); }
  };
  return (
    <Box>
      {additional && <Alert severity="info" sx={{ mb: 1.5 }}>A request is already open for this document. This one asks for an additional amount and goes one approval band higher.</Alert>}
      <Grid container spacing={1.5}>
        <Grid item xs={8} sm={4}><TextField fullWidth size="small" type="number" label="Amount" value={form.amount} onChange={set('amount')} required /></Grid>
        <Grid item xs={4} sm={2}>
          <TextField fullWidth select size="small" label="Currency" value={form.currency} onChange={set('currency')}>
            {CURRENCIES.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
          </TextField>
        </Grid>
        <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Pay to (authority, insurer…)" value={form.payee} onChange={set('payee')} /></Grid>
        <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="date" label="Must be paid by" value={form.dueDate} onChange={set('dueDate')} InputLabelProps={{ shrink: true }} /></Grid>
        <Grid item xs={12} sm={6}>
          <FormControlLabel control={<Checkbox checked={form.isEmergency} onChange={(e) => setForm((f) => ({ ...f, isEmergency: e.target.checked }))} />} label="Emergency (an emergency approver can approve it at once)" />
        </Grid>
        <Grid item xs={12}><TextField fullWidth size="small" multiline minRows={2} label="Why (optional)" value={form.justification} onChange={set('justification')} /></Grid>
        <Grid item xs={12}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <UploadButton label="Attach quotation or invoice" onUploaded={(f) => setFiles((x) => [...x, f])} />
            {files.map((f) => <Typography key={f.fileKey || f.fileName} variant="caption" color="success.main">{f.fileName}</Typography>)}
          </Stack>
        </Grid>
      </Grid>
      <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mt: 2 }}>
        <Button onClick={onCancel} disabled={busy} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={busy || !(Number(form.amount) > 0)} onClick={submit} sx={{ textTransform: 'none', fontWeight: 800 }}>Send for approval</Button>
      </Stack>
    </Box>
  );
}

function RequestRow({ item, canManage, onChanged }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const detail = useApiData(open ? `/payment-requests/${item.id}` : null, { enabled: open });
  const refresh = () => { detail.refresh(); onChanged(); };
  const act = async (path, body, done) => {
    try { await api.post(`/payment-requests/${item.id}/${path}`, body, { _silent: true }); toast.success(done); refresh(); } catch (e) { toast.error(e.response?.data?.message || 'Not allowed'); }
  };
  const paid = ['APPROVED', 'READY_FOR_PAYMENT', 'PARTIALLY_PAID', 'PAID'].includes(item.status);
  return (
    <Box sx={{ p: 1.5, borderRadius: '12px', border: '1px solid', borderColor: 'divider' }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography fontWeight={850}>{`${money(item.amount, item.currency)} · ${item.number}`}</Typography>
          <Typography variant="caption" color="text.secondary" display="block">{`${item.description} · raised ${day(item.createdAt)}${item.paidAmount > 0 ? ` · paid ${money(item.paidAmount, item.currency)}` : ''}`}</Typography>
          <Box sx={{ mt: 0.5 }}><RequestStatus item={item} /></Box>
          <PendingOwner item={item} />
        </Box>
        <Stack direction="row" spacing={0.75}>
          {canManage && paid && !item.renewal && (
            <Button size="small" variant="outlined" onClick={() => act('renewal-started', {}, 'Marked: renewal in progress')} sx={{ textTransform: 'none', fontWeight: 700 }}>Renewal started</Button>
          )}
          <Button size="small" onClick={() => setOpen((v) => !v)} sx={{ textTransform: 'none', fontWeight: 700 }}>{open ? 'Hide' : 'Details'}</Button>
        </Stack>
      </Stack>
      {item.status === 'PAID' && !item.renewal && canManage && (
        <Alert severity="info" sx={{ mt: 1 }}>Paid. Record the renewed document with “Renew” on this requirement; its verification completes the renewal.</Alert>
      )}
      <Collapse in={open} unmountOnExit>
        <Divider sx={{ my: 1.5 }} />
        {detail.error && <Alert severity="error">{detail.error}</Alert>}
        {detail.data && (
          <>
            {detail.data.status === 'RETURNED' && canManage && (
              <Stack direction="row" spacing={1} sx={{ mb: 1.5 }}>
                <Button size="small" variant="contained" disableElevation onClick={() => act('resubmit', {}, 'Sent for approval again')} sx={{ textTransform: 'none', fontWeight: 800 }}>Resubmit</Button>
              </Stack>
            )}
            <RequestBody detail={detail.data} onChanged={refresh} />
          </>
        )}
      </Collapse>
    </Box>
  );
}

/** The dialog Compliance opens from a document: its requests, and a new one. */
export function DocumentPaymentDialog({ document, canManage = true, onClose }) {
  const res = useApiData(`/fleet/compliance/documents/${document.id}/payment-requests`);
  const [asking, setAsking] = useState(false);
  const requests = res.data?.requests || [];
  const hasOpen = requests.some((r) => OPEN.includes(r.status));
  const v = res.data?.document;
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
      <DialogTitle sx={{ fontWeight: 850 }}>
        {`Renewal payment · ${label(document)}`}
        <Typography variant="body2" color="text.secondary">
          {[document.number && `No. ${document.number}`, document.expiryDate && `expires ${day(document.expiryDate)}`, v && `validity: ${String(v.validity || '').toLowerCase()}`, v && `verification: ${String(v.verificationStatus || 'pending').toLowerCase()}`].filter(Boolean).join(' · ')}
        </Typography>
      </DialogTitle>
      <DialogContent>
        {res.error && <Alert severity="error" sx={{ mb: 2 }}>{res.error}</Alert>}
        {v && v.isCurrent === false && <Alert severity="warning" sx={{ mb: 2 }}>This version has been replaced; open the current document to request money.</Alert>}
        <Stack spacing={1.25} sx={{ mb: 2 }}>
          {!res.loading && !requests.length && <Typography variant="body2" color="text.secondary">No payment requested for this document yet.</Typography>}
          {requests.map((r) => <RequestRow key={r.id} item={r} canManage={canManage} onChanged={res.refresh} />)}
        </Stack>
        {canManage && v?.isCurrent !== false && (asking
          ? <RequestForm document={document} additional={hasOpen} onCancel={() => setAsking(false)} onDone={() => { setAsking(false); res.refresh(); }} />
          : <Button variant="outlined" onClick={() => setAsking(true)} sx={{ textTransform: 'none', fontWeight: 800 }}>{hasOpen ? 'Request an additional amount' : 'Request renewal payment'}</Button>)}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={onClose} sx={{ textTransform: 'none' }}>Close</Button></DialogActions>
    </Dialog>
  );
}
