/*
 * Driver mileage: Finance's one approval. Finance pays it now with a reference
 * and proof (Treasury off) or approves it into the Treasury queue (Treasury
 * on). Everyone else sees whether it waits for Finance or Treasury. Amounts are
 * net of the driver's advances on the trip.
 */
import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, DialogContent, Stack, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import WalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import PaymentProofFields, { emptyProof, proofBody, proofMissing } from './PaymentProofFields.jsx';

const fmt = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });

/** The leg's state for people: paid, with Treasury, waiting for Finance, not yet recorded. */
export function legState(l) {
  if (l.state === 'PAID') return [l.paidVia === 'ADVANCE' ? 'Covered by advance' : 'Paid', 'success'];
  if (l.status === 'APPROVED') return ['With Treasury to pay', 'info'];
  if (l.state === 'OWED') return ['Waiting for Finance', 'warning'];
  return ['Not released yet', 'default'];
}
const toPay = (l) => (l.net != null ? l.net : l.amount);
const payable = (l) => l.amount > 0 && l.state !== 'PAID' && l.status !== 'APPROVED';

export default function MileagePaidDialog({ open, tripId, prompt = false, onClose, onDone }) {
  const toast = useToast()?.toast;
  const [data, setData] = useState(null);
  const [picked, setPicked] = useState({});
  const [proof, setProof] = useState(emptyProof());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !tripId) return undefined;
    let live = true;
    setData(null); setProof(emptyProof());
    api.get(`/fleet/trips/${tripId}/mileage`, { _silent: true })
      .then((r) => {
        if (!live) return;
        const d = r.data.data;
        const open_ = (d.legs || []).filter(payable);
        // Asked on its own when a trip starts: only Finance pays, and only when something is due.
        if (prompt && (!open_.length || !d.hasDriver || !d.canPay)) { onClose?.(); return; }
        setData(d);
        setPicked(Object.fromEntries(open_.map((l) => [l.kind, l.kind === 'ONGOING_MILEAGE' || open_.length === 1])));
      })
      .catch(() => { if (live) { if (prompt) onClose?.(); else setData({ legs: [], error: true }); } });
    return () => { live = false; };
  }, [open, tripId]); // eslint-disable-line react-hooks/exhaustive-deps

  const legs = (data?.legs || []).filter((l) => l.amount > 0);
  const kinds = Object.entries(picked).filter(([, on]) => on).map(([k]) => k);
  const total = legs.filter((l) => kinds.includes(l.kind)).reduce((s, l) => s + toPay(l), 0);
  const canPay = !!data?.canPay;
  const treasury = !!data?.treasury;
  const direct = canPay && !treasury && total > 0;
  const missing = direct ? proofMissing(proof) : null;

  const pay = async () => {
    setSaving(true);
    try {
      const r = await api.post(`/fleet/trips/${tripId}/mileage/pay`, { kinds, ...(direct ? proofBody(proof) : {}) }, { _silent: true });
      const d = r.data.data || {};
      if (d.sentToTreasury?.length) toast?.success(`Mileage approved: TZS ${fmt(total)} is in the Treasury queue to pay`);
      else toast?.success(`Mileage paid: TZS ${fmt(total)}`);
      onDone?.();
      onClose?.();
    } catch (e) {
      toast?.error(e.response?.data?.message || 'Could not release the mileage');
    } finally { setSaving(false); }
  };
  const notYet = () => {
    if (prompt) toast?.info?.('The mileage stays waiting for Finance. Release it from the trip page.');
    onClose?.();
  };
  const action = treasury ? `Approve TZS ${fmt(total)} for Treasury` : total > 0 ? `Paid TZS ${fmt(total)}` : 'Settle from advance';

  return (
    <Dialog open={open && !!data} onClose={() => !saving && notYet()} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
      {data && (<>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1.25, pb: 1 }}>
          <Box sx={{ width: 38, height: 38, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'success.main', bgcolor: (t) => alpha(t.palette.success.main, 0.12) }}><WalletIcon /></Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontWeight: 850, fontSize: 17 }}>{prompt ? 'Release the driver\'s mileage?' : 'Driver mileage'}</Typography>
            <Typography variant="caption" color="text.secondary">{[data.number, data.driver].filter(Boolean).join(' · ')}</Typography>
          </Box>
        </DialogTitle>
        <DialogContent>
          {data.error && <Alert severity="error" sx={{ borderRadius: '10px' }}>Could not load the trip&apos;s mileage.</Alert>}
          {!data.error && !legs.length && <Alert severity="info" sx={{ borderRadius: '10px' }}>This trip has no mileage allowance. Set it on the route&apos;s legs or the trip plan.</Alert>}
          <Stack spacing={1} sx={{ mt: 0.5 }}>
            {legs.map((l) => {
              const open_ = payable(l);
              const [label, tone] = legState(l);
              return (
                <Stack key={l.kind} direction="row" alignItems="center" spacing={1}
                  sx={{ p: 1, borderRadius: '10px', border: '1px solid', borderColor: (t) => (picked[l.kind] && open_ ? t.palette.success.main : t.palette.divider), bgcolor: (t) => (picked[l.kind] && open_ ? alpha(t.palette.success.main, 0.06) : 'transparent') }}>
                  {canPay && <Checkbox size="small" checked={!open_ || !!picked[l.kind]} disabled={!open_} onChange={(e) => setPicked((p) => ({ ...p, [l.kind]: e.target.checked }))} inputProps={{ 'aria-label': l.label }} />}
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography fontWeight={800} fontSize={14}>{l.label}</Typography>
                    <Chip size="small" color={tone} variant={l.state === 'PAID' ? 'filled' : 'outlined'} label={label} sx={{ height: 20, fontSize: 11, fontWeight: 700 }} />
                    {l.advanceDeducted > 0 && <Typography variant="caption" color="text.secondary" display="block">TZS {fmt(l.amount)} less TZS {fmt(l.advanceDeducted)} advanced</Typography>}
                  </Box>
                  <Typography fontWeight={900} sx={{ whiteSpace: 'nowrap' }}>TZS {fmt(toPay(l))}</Typography>
                </Stack>
              );
            })}
          </Stack>
          {direct && kinds.length > 0 && <Box sx={{ mt: 1.75 }}><PaymentProofFields value={proof} onChange={setProof} /></Box>}
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.25 }}>
            {!canPay ? 'Finance approves and pays driver mileage. The truck leaves once the outbound mileage is released.'
              : treasury ? 'This is the mileage\'s one approval. Treasury pays it from its queue.'
                : 'This is the mileage\'s one approval. Record the payment with its reference and proof.'}
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
          <Button color="inherit" onClick={notYet} disabled={saving} sx={{ textTransform: 'none', fontWeight: 700 }}>{prompt ? 'Not yet' : 'Close'}</Button>
          {canPay && legs.some(payable) && (
            <Button variant="contained" color="success" disableElevation onClick={pay} disabled={saving || !kinds.length || !!missing} title={missing || ''} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>
              {saving ? <CircularProgress size={16} color="inherit" /> : action}
            </Button>
          )}
        </DialogActions>
      </>)}
    </Dialog>
  );
}

/** Ask about mileage right after a trip starts: `ask(tripId)`, and render `prompt`. */
export function useMileagePrompt(onDone) {
  const [tripId, setTripId] = useState(null);
  return {
    ask: (id) => setTripId(id || null),
    prompt: <MileagePaidDialog open={!!tripId} tripId={tripId} prompt onClose={() => setTripId(null)} onDone={onDone} />,
  };
}

/** Card on the trip page: each mileage leg, where it stands, and (Finance) "Release". */
export function TripMileageCard({ tripId, canPay = true, version = 0, onChanged }) {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(false);
  const load = () => api.get(`/fleet/trips/${tripId}/mileage`, { _silent: true }).then((r) => setData(r.data.data)).catch(() => setData(null));
  useEffect(() => { if (tripId) load(); }, [tripId, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const legs = (data?.legs || []).filter((l) => l.amount > 0);
  if (!data || !legs.length) return null;
  const unpaid = legs.filter(payable);
  return (
    <Box sx={{ p: 2, mb: 2, borderRadius: '14px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
      <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.25 }}>
        <Box sx={{ width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'success.main', bgcolor: (t) => alpha(t.palette.success.main, 0.12) }}><WalletIcon fontSize="small" /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography fontWeight={850}>Driver mileage</Typography>
          <Typography variant="caption" color="text.secondary">{data.driver || 'Driver'} · approved and paid by Finance, net of advances</Typography>
        </Box>
        {canPay && data.canPay && unpaid.length > 0 && (
          <Button variant="contained" color="success" disableElevation onClick={() => setOpen(true)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>Release</Button>
        )}
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        {legs.map((l) => {
          const [label, tone] = legState(l);
          return (
            <Box key={l.kind} sx={{ flex: 1, p: 1.25, borderRadius: '10px', border: '1px solid', borderColor: 'divider' }}>
              <Typography variant="caption" color="text.secondary" fontWeight={700}>{l.label}</Typography>
              <Typography fontWeight={900}>TZS {fmt(toPay(l))}</Typography>
              <Chip size="small" color={tone} variant={l.state === 'PAID' ? 'filled' : 'outlined'} label={l.state === 'PAID' && l.paidAt ? `Paid ${new Date(l.paidAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : label} sx={{ mt: 0.5, height: 20, fontSize: 11, fontWeight: 700 }} />
              {l.advanceDeducted > 0 && <Typography variant="caption" color="text.secondary" display="block">TZS {fmt(l.amount)} less TZS {fmt(l.advanceDeducted)} advanced</Typography>}
              {l.paymentReference && <Typography variant="caption" color="text.secondary" display="block">Ref {l.paymentReference}</Typography>}
            </Box>
          );
        })}
      </Stack>
      <MileagePaidDialog open={open} tripId={tripId} onClose={() => setOpen(false)} onDone={() => { load(); onChanged?.(); }} />
    </Box>
  );
}
