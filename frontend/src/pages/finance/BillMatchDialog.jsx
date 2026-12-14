/*
 * Finance → Payables → Verify: the three-way match of a supplier's bill (the
 * purchase order, the goods accepted at inspection, and the bill). A bill that
 * matches is verified; one that does not needs a Finance Manager to verify it
 * with a reason (kept on the bill and in the audit trail).
 * API: GET /finance/bills/:id/match, POST /finance/bills/:id/verify.
 */
import { useEffect, useState } from 'react';
import { Alert, Box, Button, DialogContent, LinearProgress, Stack, TextField, Typography } from '@mui/material';
import { DialogActions } from '../../components/common/ModernDialog.jsx';
import MatchIcon from '@mui/icons-material/RuleOutlined';
import OkIcon from '@mui/icons-material/CheckCircleRounded';
import BadIcon from '@mui/icons-material/ErrorRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { FormShell } from '../../components/common/FormShell.jsx';
import { TYPE } from '../../theme/typeScale.js';

const LABEL = { ORDER: 'Purchase order', RECEIPT: 'Goods accepted' };

export default function BillMatchDialog({ bill, onClose, onDone }) {
  const { toast } = useToast();
  const [match, setMatch] = useState(null);
  const [error, setError] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    api.get(`/finance/bills/${bill.id}/match`, { _silent: true })
      .then((r) => { if (alive) setMatch(r.data.data); })
      .catch((e) => { if (alive) setError(e?.response?.data?.message || 'Could not check the bill'); });
    return () => { alive = false; };
  }, [bill.id]);
  const variance = match?.status === 'VARIANCE';
  const verify = async () => {
    setBusy(true);
    try {
      await api.post(`/finance/bills/${bill.id}/verify`, { goodsReceived: true, ...(variance ? { matchOverrideReason: reason.trim() } : {}) }, { _silent: true });
      toast.success(variance ? 'Bill verified with the variance explained' : 'Bill verified');
      onDone?.();
    } catch (e) { toast.error(e?.response?.data?.message || 'Could not verify the bill'); } finally { setBusy(false); }
  };
  return (
    <FormShell onClose={onClose} maxWidth="sm" icon={MatchIcon} eyebrow={bill.supplierName} title={<>Verify {bill.supplierInvoiceNo || bill.number}</>}
      subtitle={`${bill.currency} ${Number(bill.amount).toLocaleString()}${bill.purchaseOrderRef ? ` · order ${bill.purchaseOrderRef}` : ''}${bill.stockReceiptNo ? ` · ${bill.stockReceiptNo}` : ''}`}>
      <DialogContent>
        {error && <Alert severity="error">{error}</Alert>}
        {!match && !error && <LinearProgress />}
        {match && (
          <Stack spacing={1.5}>
            {match.status === 'NOT_APPLICABLE'
              ? <Alert severity="info" sx={{ borderRadius: '12px' }}>Not a purchase order bill: confirm the goods or services were received before verifying.</Alert>
              : <Alert severity={variance ? 'warning' : 'success'} sx={{ borderRadius: '12px' }}>{variance ? 'The bill does not match the order and the goods accepted.' : 'Three-way match: the bill agrees with the order and the goods accepted.'}</Alert>}
            {match.checks.map((c) => (
              <Stack key={c.key} direction="row" spacing={1.25} alignItems="flex-start" sx={{ p: 1.25, borderRadius: '12px', border: 1, borderColor: c.ok ? 'divider' : 'warning.main' }}>
                {c.ok ? <OkIcon color="success" fontSize="small" sx={{ mt: 0.25 }} /> : <BadIcon color="warning" fontSize="small" sx={{ mt: 0.25 }} />}
                <Box sx={{ flex: 1 }}>
                  <Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }}>{LABEL[c.key] || c.key}</Typography>
                  <Typography sx={{ fontSize: TYPE.body }}>{c.text}</Typography>
                </Box>
              </Stack>
            ))}
            {match.tolerancePct != null && match.status !== 'NOT_APPLICABLE' && <Typography sx={{ fontSize: TYPE.small }} color="text.secondary">{`Differences up to ${match.tolerancePct}% are accepted as rounding.`}</Typography>}
            {variance && (match.canOverride
              ? <TextField multiline minRows={2} size="small" label="Why verify it anyway" required value={reason} onChange={(e) => setReason(e.target.value)} helperText="For example: price increase agreed with Procurement, freight billed on the invoice. Kept on the bill." />
              : <Alert severity="info" sx={{ borderRadius: '12px' }}>Ask the supplier for a corrected bill, or a Finance Manager can verify it with a reason.</Alert>)}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={busy || !match || (variance && (!match.canOverride || reason.trim().length < 5))} onClick={verify}>{variance ? 'Verify anyway' : 'Verify bill'}</Button>
      </DialogActions>
    </FormShell>
  );
}
