import { useEffect, useState } from 'react';
import { Alert, Button, DialogContent, Grid, MenuItem, TextField, Typography } from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';

const SIDE_LABEL = {
  plain: { debit: 'Cost (debit)', credit: 'Payable (credit)' },
  prepaidCategory: { debit: 'Owed to insurer', credit: 'Payable on approval', prepaid: 'Prepaid account', expense: 'Expense (monthly)' },
  claim: { repair: 'Accident repairs', excess: 'Excess (company share)', receivable: 'Owed by insurer', recovery: 'Recoveries' },
};
const sidesOf = (c) => c.sides || (c.prepaid ? ['debit', 'credit', 'prepaid', 'expense'] : ['debit', 'credit']);
const labelsOf = (c) => (c.code === 'INSURANCE_CLAIM' ? SIDE_LABEL.claim : c.prepaid ? SIDE_LABEL.prepaidCategory : SIDE_LABEL.plain);

/** Which accounts each kind of payment request posts to (Finance management). */
export default function PaymentPostingDialog({ onClose, canEdit }) {
  const { toast } = useToast();
  const res = useApiData('/finance/payment-posting');
  const [posting, setPosting] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (res.data?.posting) setPosting(res.data.posting); }, [res.data]);
  const save = async () => {
    setBusy(true);
    try {
      await api.put('/finance/payment-posting', { companyId: res.data.companyId, posting }, { _silent: true });
      toast.success('Posting accounts saved');
      onClose();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save'); } finally { setBusy(false); }
  };
  const accounts = res.data?.accounts || [];
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
      <DialogTitle sx={{ fontWeight: 850 }}>Posting accounts</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          On approval a request posts Dr the cost account, Cr the payable. Each payment posts Dr the payable, Cr the bank or cash account it was paid from. An insurance policy’s premium is booked to the prepaid account when the policy goes live (owed to the insurer) and spread monthly to the expense account. Insurance claims: the repairer’s bill for an insured repair goes to accident repairs (its excess part to the excess account), the compensation the insurer approves is owed by the insurer against recoveries, and the insurer’s payment clears it into the bank.
        </Typography>
        {res.error && <Alert severity="error">{res.error}</Alert>}
        {posting && (res.data?.categories || []).map((c) => (
          <Grid container spacing={1.5} key={c.code} sx={{ mb: 1.5 }} alignItems="center">
            <Grid item xs={12} md={4}><Typography fontWeight={750}>{c.label}</Typography></Grid>
            {sidesOf(c).map((side) => (
              <Grid item xs={12} sm={6} md={sidesOf(c).length > 2 ? 2 : 4} key={side}>
                <TextField
                  select fullWidth disabled={!canEdit || busy} size="small" label={labelsOf(c)[side] || side}
                  value={posting[c.code]?.[side] || ''}
                  onChange={(e) => setPosting((p) => ({ ...p, [c.code]: { ...p[c.code], [side]: e.target.value } }))}
                >
                  {accounts.map((a) => <MenuItem key={a.key} value={a.key}>{a.label}</MenuItem>)}
                </TextField>
              </Grid>
            ))}
          </Grid>
        ))}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button disabled={busy} onClick={onClose} sx={{ textTransform: 'none' }}>Close</Button>
        {canEdit && <Button variant="contained" disableElevation disabled={!posting || busy} onClick={save} sx={{ textTransform: 'none', fontWeight: 800 }}>Save</Button>}
      </DialogActions>
    </Dialog>
  );
}
