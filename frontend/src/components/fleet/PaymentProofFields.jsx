/*
 * Proof of a payment made outside Treasury: how it was paid, when, the
 * reference (receipt, transfer or mobile money number), a scan or screenshot,
 * and the cash or bank account it left. The server refuses a direct payment
 * without the reference and the proof.
 */
import { useEffect, useRef, useState } from 'react';
import { Box, Button, CircularProgress, MenuItem, Stack, TextField, Typography } from '@mui/material';
import AttachIcon from '@mui/icons-material/AttachFileOutlined';
import DoneIcon from '@mui/icons-material/CheckCircleOutline';
import { api } from '../../api/client.js';

export const PROOF_METHODS = [['CASH', 'Cash'], ['MOBILE_MONEY', 'Mobile money'], ['BANK', 'Bank transfer'], ['CARD', 'Card'], ['VOUCHER', 'Voucher'], ['COMPANY_ACCOUNT', 'Company account']];
const today = () => new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10);

export const emptyProof = (method = 'MOBILE_MONEY') => ({ paymentMethod: method, paidOn: today(), reference: '', evidenceKey: '', evidenceName: '', accountId: '' });

/** What is still missing before the payment can be recorded, or null. */
export function proofMissing(p) {
  if (String(p.reference || '').trim().length < 3) return 'Enter the payment reference';
  if (!p.evidenceKey) return 'Attach the receipt or payment screenshot';
  return null;
}

/** The body the server expects. */
export const proofBody = (p) => ({
  paymentMethod: p.paymentMethod, paidOn: p.paidOn, reference: String(p.reference || '').trim(),
  evidenceKey: p.evidenceKey, ...(p.accountId ? { accountId: p.accountId } : {}),
});

export default function PaymentProofFields({ value, onChange, uploadUrl = '/finance/payments/proof', accounts: given = null, currency = null }) {
  const [accounts, setAccounts] = useState(given || []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const file = useRef(null);
  const set = (patch) => onChange({ ...value, ...patch });

  useEffect(() => {
    if (given) return undefined;
    let live = true;
    api.get('/finance/accounts', { _silent: true }).then((r) => { if (live) setAccounts(r.data.data || []); }).catch(() => {});
    return () => { live = false; };
  }, [given]);
  const shown = accounts.filter((a) => a.isActive !== false && (!currency || !a.currency || a.currency === currency));

  const upload = async (f) => {
    if (!f) return;
    setBusy(true); setError('');
    try {
      const fd = new FormData();
      fd.append('file', f);
      const r = await api.post(uploadUrl, fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      set({ evidenceKey: r.data.data.key, evidenceName: f.name });
    } catch (e) {
      setError(e.response?.data?.message || 'Could not upload the file');
    } finally { setBusy(false); }
  };

  return (
    <Stack spacing={1.25}>
      <Stack direction="row" spacing={1}>
        <TextField select size="small" label="Paid by" value={value.paymentMethod} onChange={(e) => set({ paymentMethod: e.target.value })} sx={{ flex: 1 }}>
          {PROOF_METHODS.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
        </TextField>
        <TextField size="small" type="date" label="Paid on" value={value.paidOn} onChange={(e) => set({ paidOn: e.target.value })} InputLabelProps={{ shrink: true }} inputProps={{ max: today() }} sx={{ flex: 1 }} />
      </Stack>
      <TextField size="small" label="Payment reference" required placeholder="Receipt, transfer or mobile money number" value={value.reference} onChange={(e) => set({ reference: e.target.value })} />
      {shown.length > 0 && (
        <TextField select size="small" label="Paid from account" value={value.accountId} onChange={(e) => set({ accountId: e.target.value })} helperText="The cash or bank account the money left">
          <MenuItem value=""><em>Not recorded</em></MenuItem>
          {shown.map((a) => <MenuItem key={a.id} value={a.id}>{a.name}{a.currency ? ` · ${a.currency}` : ''}</MenuItem>)}
        </TextField>
      )}
      <Box>
        <input ref={file} type="file" hidden accept="image/*,application/pdf" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} data-testid="proof-file" />
        <Button size="small" variant="outlined" color={value.evidenceKey ? 'success' : 'primary'} disabled={busy} onClick={() => file.current?.click()}
          startIcon={busy ? <CircularProgress size={14} /> : value.evidenceKey ? <DoneIcon /> : <AttachIcon />} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 700 }}>
          {value.evidenceKey ? (value.evidenceName || 'Proof attached') : 'Attach receipt or screenshot'}
        </Button>
        {error && <Typography variant="caption" color="error" display="block" sx={{ mt: 0.5 }}>{error}</Typography>}
      </Box>
    </Stack>
  );
}
