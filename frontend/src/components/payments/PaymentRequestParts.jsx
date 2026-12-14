/*
 * Payment requests: the pieces every side shows (Finance's queue, the
 * department's record, the approvals page): the status, who acts next, the
 * approval chain, the timeline with comments, the documents and payments.
 */
import { useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Divider, Grid, Link, Stack, TextField, Typography, alpha,
} from '@mui/material';
import AttachIcon from '@mui/icons-material/AttachFileRounded';
import BoltIcon from '@mui/icons-material/Bolt';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { ChainTrail, stamp } from '../approvals/ApprovalChain.jsx';

export const money = (v, c) => `${c || 'TZS'} ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
export const day = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export const DEPARTMENTS = { COMPLIANCE: 'Compliance', INSURANCE: 'Insurance', GENERAL: 'General' };

const TONE = {
  SUBMITTED: 'warning', RETURNED: 'warning', REJECTED: 'error', CANCELLED: 'default',
  APPROVED: 'info', READY_FOR_PAYMENT: 'info', PARTIALLY_PAID: 'secondary', PAID: 'success',
  RENEWAL_IN_PROGRESS: 'info', PENDING_VERIFICATION: 'warning', DOCUMENT_REJECTED: 'error', RENEWED: 'success',
};

/** The one status to show (the renewal stage once the money is sorted). */
export function RequestStatus({ item, size = 'small' }) {
  const code = item.display?.code || item.status;
  return (
    <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap>
      <Chip size={size} color={TONE[code] || 'default'} variant={code === 'PAID' || code === 'RENEWED' ? 'filled' : 'outlined'} label={item.display?.label || code} sx={{ fontWeight: 800, borderRadius: '8px' }} />
      {item.isEmergency && <Chip size={size} color="error" icon={<BoltIcon />} label="Emergency" sx={{ fontWeight: 800, borderRadius: '8px' }} />}
      {item.additional && <Chip size={size} variant="outlined" label="Additional" sx={{ fontWeight: 700, borderRadius: '8px' }} />}
      {item.overdue && <Chip size={size} color="error" variant="outlined" label="Overdue" sx={{ fontWeight: 800, borderRadius: '8px' }} />}
    </Stack>
  );
}

/** Who has to act next, in one line. */
export function PendingOwner({ item }) {
  const o = item.pendingOwner;
  if (!o) return null;
  const people = (o.people || []).map((p) => p.name).filter(Boolean);
  return (
    <Typography variant="caption" color="warning.dark" fontWeight={700} display="block">
      {`Next: ${people.length ? people.join(', ') : o.who} to ${o.action}`}
    </Typography>
  );
}

const STEP_TEXT = {
  CREATE: 'Raised', SUBMIT: 'Sent for approval', APPROVE_STEP: 'Approved a level', APPROVE_EMERGENCY: 'Approved as emergency approver',
  APPROVED: 'Fully approved: with Finance for payment', RETURN: 'Returned for changes', REJECT: 'Rejected', CANCEL: 'Cancelled',
  SCHEDULE: 'Checked and scheduled by Finance', PAYMENT: 'Payment recorded', PAYMENT_REVERSED: 'Payment reversed', ESCALATED: 'Escalated: approval overdue',
  RENEWAL_STARTED: 'Renewal started with the authority', RENEWAL_RECORDED: 'Renewed document recorded', RENEWAL_VERIFIED: 'Renewed document verified',
  RENEWAL_DOCUMENT_REJECTED: 'Renewed document rejected at verification',
};

/** Every step and comment, oldest first. */
export function Timeline({ items = [] }) {
  if (!items.length) return <Typography variant="body2" color="text.secondary">Nothing yet.</Typography>;
  return (
    <Stack spacing={1.25}>
      {items.map((t, i) => {
        const comment = t.type === 'COMMENT';
        return (
          <Box key={i} sx={{ pl: 1.5, borderLeft: '3px solid', borderColor: (th) => (comment ? alpha(th.palette.info.main, 0.6) : th.palette.divider) }}>
            <Typography variant="body2" fontWeight={comment ? 600 : 750}>{comment ? `“${t.text}”` : STEP_TEXT[t.action] || t.action}</Typography>
            {!comment && t.text && <Typography variant="body2" color="text.secondary">{t.text}</Typography>}
            <Typography variant="caption" color="text.secondary">{[t.by || 'System', t.role && String(t.role).replace(/_/g, ' ').toLowerCase(), stamp(t.at)].filter(Boolean).join(' · ')}</Typography>
          </Box>
        );
      })}
    </Stack>
  );
}

/** Upload a file for a payment request; returns { fileKey, fileUrl, fileName }. */
export async function uploadRequestFile(file) {
  const fd = new FormData();
  fd.append('file', file);
  const r = await api.post('/payment-requests/uploads', fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
  return { fileKey: r.data.data.key, fileUrl: r.data.data.url, fileName: r.data.data.fileName };
}

/** A file button that uploads and hands back the stored file. */
export function UploadButton({ label = 'Attach file', onUploaded, disabled }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Button component="label" size="small" variant="outlined" startIcon={busy ? <CircularProgress size={14} /> : <AttachIcon />} disabled={disabled || busy} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: '10px' }}>
      {busy ? 'Uploading…' : label}
      <input
        hidden type="file" accept="image/*,application/pdf"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          setBusy(true);
          try { onUploaded(await uploadRequestFile(f)); } catch (err) { toast.error(err.response?.data?.message || 'Upload failed'); } finally { setBusy(false); }
        }}
      />
    </Button>
  );
}

const DOC_LABEL = { QUOTATION: 'Quotation', INVOICE: 'Invoice', PROOF_OF_PAYMENT: 'Proof of payment', SUPPORTING: 'Supporting document', RENEWED_DOCUMENT: 'Renewed document' };

/** The request's files, with an upload for more. */
export function Documents({ detail, onChanged, canAdd = true }) {
  const { toast } = useToast();
  const add = async (f) => {
    try {
      await api.post(`/payment-requests/${detail.id}/documents`, { ...f, docType: 'SUPPORTING' }, { _silent: true });
      toast.success('Document added');
      onChanged?.();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not add the document'); }
  };
  return (
    <Stack spacing={0.75}>
      {!(detail.documents || []).length && <Typography variant="body2" color="text.secondary">No documents.</Typography>}
      {(detail.documents || []).map((d) => (
        <Stack key={d.id || d.fileKey} direction="row" spacing={1} alignItems="center">
          <AttachIcon fontSize="small" color="action" />
          {d.fileUrl ? <Link href={d.fileUrl} target="_blank" rel="noreferrer" variant="body2" fontWeight={700}>{d.fileName}</Link> : <Typography variant="body2" fontWeight={700}>{d.fileName}</Typography>}
          <Typography variant="caption" color="text.secondary">{DOC_LABEL[d.docType] || d.docType}</Typography>
        </Stack>
      ))}
      {canAdd && <Box><UploadButton label="Add document" onUploaded={add} /></Box>}
    </Stack>
  );
}

/** Internal comments between the department and Finance (everyone on the request is told). */
export function CommentBox({ requestId, onSent }) {
  const { toast } = useToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      await api.post(`/payment-requests/${requestId}/comments`, { body: text.trim() }, { _silent: true });
      setText('');
      onSent?.();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not send the comment'); } finally { setBusy(false); }
  };
  return (
    <Stack direction="row" spacing={1} alignItems="flex-start">
      <TextField size="small" fullWidth multiline maxRows={4} placeholder="Write a comment (Finance and the requester are told)" value={text} onChange={(e) => setText(e.target.value)} inputProps={{ 'aria-label': 'Comment' }} />
      <Button variant="contained" disableElevation disabled={busy || !text.trim()} onClick={send} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>Send</Button>
    </Stack>
  );
}

function Fact({ label, value, hint }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" fontWeight={800} sx={{ textTransform: 'uppercase', letterSpacing: '0.04em' }}>{label}</Typography>
      <Typography variant="body2" fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>{value}</Typography>
      {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
    </Box>
  );
}

/** Payments made on the request (Finance may pass `actions` to reverse one). */
export function Payments({ detail, renderAction }) {
  const rows = detail.payments || [];
  if (!rows.length) return <Typography variant="body2" color="text.secondary">No payments yet.</Typography>;
  return (
    <Stack spacing={1}>
      {rows.map((p) => (
        <Stack key={p.id} direction="row" spacing={1.5} alignItems="center" sx={{ p: 1, borderRadius: '10px', bgcolor: (t) => alpha(p.status === 'SUCCESS' ? t.palette.success.main : t.palette.text.primary, 0.05) }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="body2" fontWeight={800} sx={{ textDecoration: p.status === 'REVERSED' ? 'line-through' : 'none' }}>{money(p.amount, detail.currency)}</Typography>
            <Typography variant="caption" color="text.secondary">
              {[day(p.date), p.account, String(p.method || '').replace(/_/g, ' ').toLowerCase(), p.reference && `ref ${p.reference}`, p.charges ? `charges ${money(p.charges, detail.currency)}` : null, p.status === 'REVERSED' && 'reversed'].filter(Boolean).join(' · ')}
            </Typography>
          </Box>
          {p.receiptUrl && <Link href={p.receiptUrl} target="_blank" rel="noreferrer" variant="caption" fontWeight={700}>Proof</Link>}
          {renderAction?.(p)}
        </Stack>
      ))}
    </Stack>
  );
}

/** Everything about one request: facts, chain, payments, documents, timeline and comments. */
export function RequestBody({ detail, onChanged, renderPaymentAction }) {
  const levels = detail.levels || [];
  return (
    <Stack spacing={2.25}>
      <Box>
        <Stack direction="row" spacing={1} alignItems="baseline" flexWrap="wrap" useFlexGap>
          <Typography sx={{ fontSize: 22, fontWeight: 900 }}>{money(detail.amount, detail.currency)}</Typography>
          <Typography color="text.secondary" fontWeight={700}>{detail.number}</Typography>
        </Stack>
        <Typography>{detail.description}</Typography>
        <Box sx={{ mt: 0.75 }}><RequestStatus item={detail} /></Box>
        <PendingOwner item={detail} />
      </Box>
      {detail.status === 'RETURNED' && <Alert severity="warning">Returned to the requester for changes. They can fix and resubmit it.</Alert>}
      <Grid container spacing={1.5}>
        <Grid item xs={6}><Fact label="Department" value={DEPARTMENTS[detail.department] || detail.department || '—'} hint={detail.source?.label} /></Grid>
        <Grid item xs={6}><Fact label="Pay to" value={detail.payee || '—'} /></Grid>
        <Grid item xs={6}><Fact label="Pay by" value={day(detail.dueDate)} hint={detail.paymentMethod ? String(detail.paymentMethod).replace(/_/g, ' ').toLowerCase() : null} /></Grid>
        <Grid item xs={6}><Fact label="Paid / outstanding" value={`${money(detail.paidAmount, detail.currency)} / ${money(detail.outstandingAmount, detail.currency)}`} /></Grid>
        <Grid item xs={6}><Fact label="Requested by" value={detail.createdBy?.name || '—'} hint={stamp(detail.createdAt)} /></Grid>
        {detail.renewedDocument && <Grid item xs={6}><Fact label="Renewed document" value={detail.renewedDocument.number || 'Recorded'} hint={`expires ${day(detail.renewedDocument.expiryDate)} · ${String(detail.renewedDocument.verificationStatus || '').toLowerCase()}`} /></Grid>}
        {detail.justification && <Grid item xs={12}><Fact label="Why" value={detail.justification} /></Grid>}
      </Grid>
      {levels.length > 0 && (
        <Box>
          <Typography fontWeight={850} sx={{ mb: 1 }}>Approval chain</Typography>
          <ChainTrail item={detail} dense />
        </Box>
      )}
      <Box>
        <Typography fontWeight={850} sx={{ mb: 1 }}>Payments</Typography>
        <Payments detail={detail} renderAction={renderPaymentAction} />
      </Box>
      <Box>
        <Typography fontWeight={850} sx={{ mb: 1 }}>Documents</Typography>
        <Documents detail={detail} onChanged={onChanged} />
      </Box>
      <Divider />
      <Box>
        <Typography fontWeight={850} sx={{ mb: 1 }}>Timeline and comments</Typography>
        <Timeline items={detail.timeline} />
        <Box sx={{ mt: 1.5 }}><CommentBox requestId={detail.id} onSent={onChanged} /></Box>
      </Box>
    </Stack>
  );
}
