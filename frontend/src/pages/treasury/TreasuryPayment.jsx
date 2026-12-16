/*
 * One Treasury payment (a single payment or a batch): its lines and
 * beneficiaries, the account and funds, the release (maker-checker) and what
 * each person may do now: send for release, release or return, mark as sent
 * to the bank, confirm paid with the bank's reference and proof, fail a line,
 * cancel.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import WarningIcon from '@mui/icons-material/ReportProblemOutlined';
import { api, downloadFile } from '../../api/client.js';
import SendForSignature from '../../components/docCentre/SendForSignature.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Panel, PageHero, TableCard, TonePill, tableSx } from '../../components/design/index.jsx';
import { PAY_PILL } from './TreasuryPayments.jsx';
import WalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import BankIcon from '@mui/icons-material/AccountBalanceOutlined';
import ReleaseIcon from '@mui/icons-material/HowToRegOutlined';
import { DEPARTMENT_LABEL, LINE_STATUS, METHOD_LABEL, SOURCE_LABEL, StatusChip, day, errorText, money } from './_ui.jsx';

const when = (d) => (d ? new Date(d).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

export default function TreasuryPayment() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [p, setP] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState(null); // { kind: 'return'|'cancel'|'fail'|'confirm'|'approve', line? }

  const load = useCallback(() => api.get(`/treasury/payments/${id}`, { _silent: true }).then((r) => setP(r.data.data)).catch((e) => setError(errorText(e, 'Could not open this payment.'))), [id]);
  useEffect(() => { load(); }, [load]);

  const act = async (path, body = {}, okText) => {
    setBusy(true);
    try {
      const r = await api.post(`/treasury/payments/${id}/${path}`, body, { _silent: true, timeout: 180000 });
      setP(r.data.data);
      const failed = (r.data.data.results || []).filter((x) => !x.ok);
      if (failed.length) toast.error(`${failed.length} not paid: ${failed.map((f) => `${f.number}: ${f.error}`).join('; ')}`);
      else if (okText) toast.success(okText);
      return true;
    } catch (e) { toast.error(errorText(e, 'That did not work.')); return false; } finally { setBusy(false); }
  };

  if (error) return <Alert severity="warning" action={<Button onClick={() => navigate('/treasury/payments')}>Back</Button>}>{error}</Alert>;
  if (!p) return <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box>;
  const open = p.lines.filter((l) => l.status === 'PENDING');
  const warnings = p.lines.filter((l) => l.duplicateOf?.length);

  return (
    <Stack spacing={2.25}>
      <PageHero compact icon={WalletIcon} art="card" title={p.name}
        overline={<Button size="small" startIcon={<ArrowBackIcon />} onClick={() => navigate('/treasury/payments')} sx={{ textTransform: 'none', ml: -1, fontWeight: 700 }}>Payments · {p.number} · {p.company?.name}</Button>}
        actions={(
        <>
          {p.me.canSubmit && <Button variant="contained" disableElevation disabled={busy} onClick={() => act('submit', {}, 'Sent for release.')} sx={{ textTransform: 'none', fontWeight: 800 }}>Send for release</Button>}
          {p.me.canDecide && <Button variant="contained" disableElevation color="success" disabled={busy} onClick={() => setDialog({ kind: 'approve' })} sx={{ textTransform: 'none', fontWeight: 800 }}>Release</Button>}
          {p.me.canDecide && <Button color="warning" disabled={busy} onClick={() => setDialog({ kind: 'return' })} sx={{ textTransform: 'none' }}>Return</Button>}
          {p.me.canExecute && p.status === 'APPROVED' && <Button variant="outlined" disabled={busy} onClick={() => act('processing', {}, 'Marked as sent to the bank.')} sx={{ textTransform: 'none' }}>Sent to the bank</Button>}
          {p.me.canExecute && open.length > 0 && <Button variant="contained" disableElevation disabled={busy} onClick={() => setDialog({ kind: 'confirm' })} sx={{ textTransform: 'none', fontWeight: 800 }}>Confirm paid</Button>}
          {p.me.canCancel && <Button color="error" disabled={busy} onClick={() => setDialog({ kind: 'cancel' })} sx={{ textTransform: 'none' }}>Cancel</Button>}
        </>
        )}>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography sx={{ fontWeight: 900, fontSize: 22, mr: 0.5 }}>{money(p.total, p.currency)}</Typography>
          <TonePill style={PAY_PILL[p.status] || { label: p.status, color: 'info' }} />
          {p.priority !== 'NORMAL' && <TonePill style={{ label: p.priority === 'EMERGENCY' ? 'Emergency' : 'Urgent', color: 'error' }} />}
          <TonePill style={{ label: `${p.lines.length} ${p.lines.length === 1 ? 'payment' : 'payments'}`, color: 'primary' }} />
          <TonePill style={{ label: `${METHOD_LABEL[p.method] || p.method} · pay on ${day(p.payOn)}`, color: 'info' }} />
          <Typography variant="caption" color="text.secondary">Prepared by {p.preparedBy || '—'}</Typography>
        </Stack>
      </PageHero>

      <PaymentDocuments p={p} />

      {p.returnedReason && p.status === 'DRAFT' && <Alert severity="warning">Returned: {p.returnedReason}</Alert>}
      {p.cancelReason && <Alert severity="info">Cancelled {when(p.cancelledAt)}{p.cancelledBy ? ` by ${p.cancelledBy}` : ''}: {p.cancelReason}</Alert>}
      {warnings.length > 0 && !['COMPLETED', 'CANCELLED'].includes(p.status) && (
        <Alert severity="warning" icon={<WarningIcon />}>
          Check before releasing: {warnings.map((l) => `${l.sourceNumber} looks like ${l.duplicateOf.map((d) => `${d.sourceNumber} (${d.number}, ${d.status === 'PAID' ? `paid ${day(d.at)}` : 'not yet paid'})`).join(', ')}`).join('; ')}: same beneficiary and amount within 30 days.
        </Alert>
      )}
      {p.funds && !p.funds.enough && !['COMPLETED', 'CANCELLED'].includes(p.status) && (
        <Alert severity="error">Not enough available in {p.account?.name}: {money(p.funds.available, p.currency)} after {money(p.funds.committed, p.currency)} already committed.</Alert>
      )}

      <Grid container spacing={2}>
        <Grid item xs={12} md={8}>
          <TableCard>
            <Box sx={{ overflowX: 'auto', px: 1, pt: 1, pb: 1 }}>
              <Table size="small" sx={tableSx}>
                <TableHead>
                  <TableRow><TableCell>For</TableCell><TableCell>Beneficiary</TableCell><TableCell align="right">Amount</TableCell><TableCell>Status</TableCell><TableCell /></TableRow>
                </TableHead>
                <TableBody>
                  {p.lines.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell>
                        <Button size="small" onClick={() => navigate(l.link)} sx={{ p: 0, textTransform: 'none', fontWeight: 800 }}>{l.sourceNumber}</Button>
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{SOURCE_LABEL[l.sourceType]}{l.department ? ` · ${DEPARTMENT_LABEL[l.department] || l.department}` : ''}{l.dueDate ? ` · due ${day(l.dueDate)}` : ''}</Typography>
                        <Typography variant="caption" sx={{ display: 'block', maxWidth: 280 }} noWrap title={l.description}>{l.description}</Typography>
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2" fontWeight={700}>{l.beneficiaryName}</Typography>
                        {(l.bankName || l.accountNumber) && <Typography variant="caption" color="text.secondary" display="block">{[l.bankName, l.accountNumber].filter(Boolean).join(' · ')}</Typography>}
                        {l.cashRecipientName && <Typography variant="caption" color="text.secondary" display="block">Cash recipient {l.cashRecipientName}</Typography>}
                        {l.paymentControlNumber && <Typography variant="caption" color="text.secondary" display="block">Control number {l.paymentControlNumber}</Typography>}
                        {l.reference && <Typography variant="caption" sx={{ display: 'block' }}>Ref {l.reference}</Typography>}
                      </TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 800 }}>
                        {money(l.amount, l.currency)}
                        {l.duplicateOf?.length > 0 && <Tooltip title="Same beneficiary and amount recently"><WarningIcon color="warning" sx={{ fontSize: 16, ml: 0.5, verticalAlign: 'middle' }} /></Tooltip>}
                      </TableCell>
                      <TableCell>
                        <TonePill style={{ label: LINE_STATUS[l.status] || l.status, color: l.status === 'PAID' ? 'success' : l.status === 'FAILED' ? 'error' : l.status === 'PROCESSING' ? 'warning' : 'info' }} />
                        {l.paidAt && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{day(l.paidAt)}</Typography>}
                        {l.failureReason && <Typography variant="caption" color="error" sx={{ display: 'block' }}>{l.failureReason}</Typography>}
                        {l.reversedAt && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{[day(l.reversedAt), l.reversalReason].filter(Boolean).join(' · ')}</Typography>}
                      </TableCell>
                      <TableCell align="right">
                        {p.me.canExecute && l.status === 'PENDING' && <Button size="small" color="error" onClick={() => setDialog({ kind: 'fail', line: l })} sx={{ textTransform: 'none' }}>Failed</Button>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          </TableCard>
          {p.notes && <Alert severity="info" sx={{ mt: 2 }}>Notes: {p.notes}</Alert>}
        </Grid>
        <Grid item xs={12} md={4}>
          <Stack spacing={2}>
            <Panel icon={BankIcon} title="Paid from">
                {p.account ? (
                  <>
                    <Typography fontWeight={800}>{p.account.name}</Typography>
                    <Typography variant="body2" color="text.secondary">{[p.account.bankName, p.account.accountNumber].filter(Boolean).join(' · ')}</Typography>
                    {p.funds && (
                      <Box sx={{ mt: 1 }}>
                        <Typography variant="body2">Balance {money(p.funds.balance, p.currency)}</Typography>
                        <Typography variant="body2">Committed elsewhere {money(p.funds.committed, p.currency)}</Typography>
                        <Typography variant="body2" fontWeight={800} color={p.funds.enough ? 'success.main' : 'error'}>Available {money(p.funds.available, p.currency)}</Typography>
                      </Box>
                    )}
                  </>
                ) : <Typography variant="body2" color="text.secondary">No account chosen.</Typography>}
            </Panel>
            <Panel icon={ReleaseIcon} title="Release">
                {!p.release.total ? <Typography variant="body2" color="text.secondary">Not sent for release yet. The officer who prepared it can never release it.</Typography> : (
                  <Stack spacing={1}>
                    {p.release.levels.map((lv) => {
                      const a = p.release.approvals.find((x) => x.step === lv.step);
                      return (
                        <Box key={lv.step}>
                          <Typography variant="body2" fontWeight={800}>{lv.step}. {lv.label} {lv.done ? '✓' : ''}</Typography>
                          {a ? <Typography variant="caption" color="text.secondary">{a.by?.name} · {when(a.at)}{a.emergency ? ' · as emergency approver' : ''}{a.note ? ` · “${a.note}”` : ''}</Typography>
                            : p.release.waitingFor?.step === lv.step ? <Typography variant="caption" color="warning.main">Waiting for {p.release.waitingFor.people.map((x) => x.name).join(', ') || lv.label}</Typography> : null}
                        </Box>
                      );
                    })}
                  </Stack>
                )}
            </Panel>
          </Stack>
        </Grid>
      </Grid>

      {dialog?.kind === 'confirm' && <ConfirmDialog p={p} open={open} busy={busy} onClose={() => setDialog(null)} onSave={async (body) => { if (await act('confirm', body, 'Payment confirmed. The departments have been told.')) setDialog(null); }} />}
      {dialog?.kind === 'approve' && <TextDialog title={`Release ${p.number}`} label="Note (optional)" button="Release" onClose={() => setDialog(null)} onSave={async (note) => { if (await act('release/approve', { note }, 'Released.')) setDialog(null); }} />}
      {dialog?.kind === 'return' && <TextDialog title="Return to the preparer" label="What needs to change?" required button="Return" onClose={() => setDialog(null)} onSave={async (reason) => { if (await act('release/return', { reason }, 'Returned.')) setDialog(null); }} />}
      {dialog?.kind === 'cancel' && <TextDialog title={`Cancel ${p.number}`} label="Why?" required button="Cancel payment" onClose={() => setDialog(null)} onSave={async (reason) => { if (await act('cancel', { reason }, 'Cancelled. Its lines are back in the queue.')) setDialog(null); }} />}
      {dialog?.kind === 'fail' && <TextDialog title={`${dialog.line.sourceNumber} failed`} label="What happened (bank's reason)?" required button="Mark failed" onClose={() => setDialog(null)} onSave={async (reason) => { if (await act(`lines/${dialog.line.id}/fail`, { reason }, 'Marked failed. It is back in the queue.')) setDialog(null); }} />}
    </Stack>
  );
}

function TextDialog({ title, label, required, button, onClose, onSave }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>{title}</DialogTitle>
      <DialogContent><TextField autoFocus fullWidth label={label} value={text} onChange={(e) => setText(e.target.value)} multiline minRows={2} sx={{ mt: 1 }} inputProps={{ maxLength: 500 }} /></DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose}>Back</Button>
        <Button variant="contained" disableElevation disabled={busy || (required && text.trim().length < 3)} onClick={async () => { setBusy(true); await onSave(text); setBusy(false); }}>{button}</Button>
      </DialogActions>
    </Dialog>
  );
}

function ConfirmDialog({ p, open, busy, onClose, onSave }) {
  const [paidAt, setPaidAt] = useState(new Date().toISOString().slice(0, 10));
  const [refs, setRefs] = useState({});
  const [charges, setCharges] = useState('');
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const needsRef = ['BANK_TRANSFER', 'MOBILE_MONEY', 'CHEQUE'].includes(p.method);
  const ready = !needsRef || open.every((l) => String(refs[l.id] || '').trim());
  const save = async () => {
    let receipt = {};
    if (file) {
      setUploading(true);
      try {
        const body = new FormData(); body.append('file', file);
        const r = await api.post('/payment-requests/uploads', body, { _silent: true });
        receipt = { receiptKey: r.data.data?.key || null, receiptUrl: r.data.data?.url || null, receiptName: file.name };
      } catch { /* proof is optional */ } finally { setUploading(false); }
    }
    await onSave({ paidAt, references: refs, bankCharges: open.length === 1 && charges ? Number(charges) : 0, ...receipt });
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>Confirm paid</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          <Typography variant="body2">Confirm only what the bank (or mobile money, or the cheque) shows as paid. Each line is posted once, and its department is told.</Typography>
          <TextField size="small" type="date" label="Paid on" InputLabelProps={{ shrink: true }} value={paidAt} onChange={(e) => setPaidAt(e.target.value)} sx={{ maxWidth: 200 }} />
          {open.map((l) => (
            <Stack key={l.id} direction="row" spacing={1} alignItems="center">
              <Typography variant="body2" sx={{ flex: 1 }}><b>{l.sourceNumber}</b> · {l.beneficiaryName} · {money(l.amount, l.currency)}</Typography>
              <TextField size="small" label={needsRef ? 'Bank reference' : 'Reference (optional)'} value={refs[l.id] || ''} onChange={(e) => setRefs({ ...refs, [l.id]: e.target.value })} sx={{ width: 200 }} />
            </Stack>
          ))}
          {open.length === 1 && p.lines.find((l) => l.id === open[0].id)?.sourceType === 'PAYMENT_REQUEST' && (
            <TextField size="small" type="number" label="Bank charges (optional)" value={charges} onChange={(e) => setCharges(e.target.value)} sx={{ maxWidth: 220 }} />
          )}
          <Button component="label" variant="outlined" sx={{ textTransform: 'none', alignSelf: 'flex-start' }}>
            {file ? file.name : 'Attach proof of payment (optional)'}
            <input hidden type="file" accept="application/pdf,image/*" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </Button>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>Back</Button>
        <Button variant="contained" disableElevation disabled={!ready || busy || uploading} onClick={save} startIcon={busy || uploading ? <CircularProgress size={16} color="inherit" /> : null}>Confirm paid</Button>
      </DialogActions>
    </Dialog>
  );
}

const RELEASED = ['APPROVED', 'SUBMITTED', 'COMPLETED'];

/** The voucher (any stage), and once released the bank instruction, the bank file and signing in the Document Centre. */
function PaymentDocuments({ p }) {
  const { toast } = useToast();
  const released = RELEASED.includes(p.status);
  const bankLines = p.lines.filter((line) => !['REMOVED', 'FAILED', 'REVERSED'].includes(line.status));
  const canExport = released && p.method !== 'CASH' && bankLines.length > 0;
  const hasControlOnly = bankLines.some((line) => line.paymentControlNumber && !line.accountNumber);
  const get = (path, fallback) => downloadFile(`/treasury/payments/${p.id}/${path}`, fallback).catch(() => toast.error('Could not download it.'));
  return (
    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
      <Typography variant="caption" fontWeight={800} color="text.secondary" sx={{ mr: 0.5 }}>DOCUMENTS</Typography>
      <Button size="small" variant="outlined" onClick={() => get('voucher.pdf', `${p.number}-voucher.pdf`)} sx={{ textTransform: 'none' }}>Payment voucher</Button>
      {canExport && <Button size="small" variant="outlined" onClick={() => get('bank-instruction.pdf', `${p.number}-bank-instruction.pdf`)} sx={{ textTransform: 'none' }}>Bank instruction</Button>}
      {canExport && !hasControlOnly && <Button size="small" variant="outlined" onClick={() => get('bank-file.csv', `${p.number}-bank-file.csv`)} sx={{ textTransform: 'none' }}>Bank file (CSV)</Button>}
      {canExport && <SendForSignature size="small" source="TREASURY_BANK_INSTRUCTION" id={p.id} />}
      {canExport && hasControlOnly && <Typography variant="caption" color="text.secondary">Use the control number in the bank or payment portal.</Typography>}
      {released && p.method !== 'CASH' && !canExport && <Typography variant="caption" color="text.secondary">This payment has no lines eligible for bank documents.</Typography>}
      {!released && p.method !== 'CASH' && <Typography variant="caption" color="text.secondary">Bank documents are available after release.</Typography>}
    </Stack>
  );
}
