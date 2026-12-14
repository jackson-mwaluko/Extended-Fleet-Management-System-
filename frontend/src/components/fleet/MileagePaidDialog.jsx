/*
 * Driver mileage paid at the start of the journey. When a trip starts, the TC
 * is asked whether the driver has been paid the trip's mileage. "Yes" posts it
 * as paid (it was agreed when the trip was allocated, so no approval); "Not
 * yet" leaves it owed to the driver, to post as paid later from the trip.
 */
import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, DialogContent, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import WalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';

const METHODS = [['CASH', 'Cash'], ['MOBILE_MONEY', 'Mobile money'], ['BANK', 'Bank transfer'], ['CARD', 'Card']];
const today = () => new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10);
const fmt = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const STATE = { PAID: ['Paid', 'success'], OWED: ['Owed to driver', 'warning'], NOT_RECORDED: ['Not paid yet', 'default'] };

export default function MileagePaidDialog({ open, tripId, prompt = false, onClose, onDone }) {
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [picked, setPicked] = useState({});
  const [method, setMethod] = useState('CASH');
  const [paidOn, setPaidOn] = useState(today());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !tripId) return undefined;
    let live = true;
    setData(null); setMethod('CASH'); setPaidOn(today());
    api.get(`/fleet/trips/${tripId}/mileage`, { _silent: true })
      .then((r) => {
        if (!live) return;
        const d = r.data.data;
        const payable = (d.legs || []).filter((l) => l.amount > 0 && l.state !== 'PAID');
        // Asked on its own when a trip starts: nothing to ask about, so stay out of the way.
        if (prompt && (!payable.length || !d.hasDriver)) { onClose?.(); return; }
        setData(d);
        setPicked(Object.fromEntries(payable.map((l) => [l.kind, l.kind === 'ONGOING_MILEAGE' || payable.length === 1])));
      })
      .catch(() => { if (live) { if (prompt) onClose?.(); else setData({ legs: [], error: true }); } });
    return () => { live = false; };
  }, [open, tripId]); // eslint-disable-line react-hooks/exhaustive-deps

  const legs = (data?.legs || []).filter((l) => l.amount > 0);
  const kinds = Object.entries(picked).filter(([, on]) => on).map(([k]) => k);
  const total = legs.filter((l) => kinds.includes(l.kind)).reduce((s, l) => s + l.amount, 0);

  const pay = async () => {
    setSaving(true);
    try {
      await api.post(`/fleet/trips/${tripId}/mileage/pay`, { kinds, paymentMethod: method, paidOn }, { _silent: true });
      toast.success(`Mileage posted as paid: TZS ${fmt(total)}`);
      onDone?.();
      onClose?.();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not post the mileage');
    } finally { setSaving(false); }
  };
  const notYet = () => {
    if (prompt) toast.info?.('Mileage stays owed to the driver. Post it as paid from the trip page once paid.');
    onClose?.();
  };

  return (
    <Dialog open={open && !!data} onClose={() => !saving && notYet()} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
      {data && (<>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1.25, pb: 1 }}>
          <Box sx={{ width: 38, height: 38, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'success.main', bgcolor: (t) => alpha(t.palette.success.main, 0.12) }}><WalletIcon /></Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontWeight: 850, fontSize: 17 }}>{prompt ? 'Has the driver been paid mileage?' : 'Driver mileage'}</Typography>
            <Typography variant="caption" color="text.secondary">{[data.number, data.driver].filter(Boolean).join(' · ')}</Typography>
          </Box>
        </DialogTitle>
        <DialogContent>
          {data.error && <Alert severity="error" sx={{ borderRadius: '10px' }}>Could not load the trip&apos;s mileage.</Alert>}
          {!data.error && !legs.length && <Alert severity="info" sx={{ borderRadius: '10px' }}>This trip has no mileage allowance. Set it on the route&apos;s legs or the trip plan.</Alert>}
          <Stack spacing={1} sx={{ mt: 0.5 }}>
            {legs.map((l) => {
              const paid = l.state === 'PAID';
              const [label, tone] = STATE[l.state] || STATE.NOT_RECORDED;
              return (
                <Stack key={l.kind} direction="row" alignItems="center" spacing={1}
                  sx={{ p: 1, borderRadius: '10px', border: '1px solid', borderColor: (t) => (picked[l.kind] && !paid ? t.palette.success.main : t.palette.divider), bgcolor: (t) => (picked[l.kind] && !paid ? alpha(t.palette.success.main, 0.06) : 'transparent') }}>
                  <Checkbox size="small" checked={paid || !!picked[l.kind]} disabled={paid} onChange={(e) => setPicked((p) => ({ ...p, [l.kind]: e.target.checked }))} inputProps={{ 'aria-label': l.label }} />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography fontWeight={800} fontSize={14}>{l.label}</Typography>
                    <Chip size="small" color={tone} variant={paid ? 'filled' : 'outlined'} label={label} sx={{ height: 20, fontSize: 11, fontWeight: 700 }} />
                  </Box>
                  <Typography fontWeight={900} sx={{ whiteSpace: 'nowrap' }}>TZS {fmt(l.amount)}</Typography>
                </Stack>
              );
            })}
          </Stack>
          {kinds.length > 0 && (
            <Stack direction="row" spacing={1} sx={{ mt: 1.75 }}>
              <TextField select size="small" label="Paid by" value={method} onChange={(e) => setMethod(e.target.value)} sx={{ flex: 1 }}>
                {METHODS.map(([v, lbl]) => <MenuItem key={v} value={v}>{lbl}</MenuItem>)}
              </TextField>
              <TextField size="small" type="date" label="Paid on" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} InputLabelProps={{ shrink: true }} inputProps={{ max: today() }} sx={{ flex: 1 }} />
            </Stack>
          )}
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.25 }}>
            The mileage was agreed when the trip was allocated, so it posts straight to the trip&apos;s costs as paid: no approval needed.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
          <Button color="inherit" onClick={notYet} disabled={saving} sx={{ textTransform: 'none', fontWeight: 700 }}>{prompt ? 'Not yet' : 'Close'}</Button>
          {legs.some((l) => l.state !== 'PAID') && (
            <Button variant="contained" color="success" disableElevation onClick={pay} disabled={saving || !kinds.length} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>
              {saving ? <CircularProgress size={16} color="inherit" /> : `Yes, paid TZS ${fmt(total)}`}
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

/** Card on the trip page: each mileage leg, owed or paid, and "Post as paid". */
export function TripMileageCard({ tripId, canPay = true, version = 0, onChanged }) {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(false);
  const load = () => api.get(`/fleet/trips/${tripId}/mileage`, { _silent: true }).then((r) => setData(r.data.data)).catch(() => setData(null));
  useEffect(() => { if (tripId) load(); }, [tripId, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const legs = (data?.legs || []).filter((l) => l.amount > 0);
  if (!data || !legs.length) return null;
  const unpaid = legs.filter((l) => l.state !== 'PAID');
  return (
    <Box sx={{ p: 2, mb: 2, borderRadius: '14px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
      <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.25 }}>
        <Box sx={{ width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'success.main', bgcolor: (t) => alpha(t.palette.success.main, 0.12) }}><WalletIcon fontSize="small" /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography fontWeight={850}>Driver mileage</Typography>
          <Typography variant="caption" color="text.secondary">{data.driver || 'Driver'} · agreed with the trip, posted as paid when confirmed</Typography>
        </Box>
        {canPay && unpaid.length > 0 && (
          <Button variant="contained" color="success" disableElevation onClick={() => setOpen(true)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>Post as paid</Button>
        )}
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        {legs.map((l) => {
          const [label, tone] = STATE[l.state] || STATE.NOT_RECORDED;
          return (
            <Box key={l.kind} sx={{ flex: 1, p: 1.25, borderRadius: '10px', border: '1px solid', borderColor: 'divider' }}>
              <Typography variant="caption" color="text.secondary" fontWeight={700}>{l.label}</Typography>
              <Typography fontWeight={900}>TZS {fmt(l.amount)}</Typography>
              <Chip size="small" color={tone} variant={l.state === 'PAID' ? 'filled' : 'outlined'} label={l.state === 'PAID' && l.paidAt ? `Paid ${new Date(l.paidAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : label} sx={{ mt: 0.5, height: 20, fontSize: 11, fontWeight: 700 }} />
              {l.state === 'OWED' && l.advanceDeducted > 0 && <Typography variant="caption" color="text.secondary" display="block">TZS {fmt(l.advanceDeducted)} advanced · TZS {fmt(l.amount - l.advanceDeducted)} to pay</Typography>}
            </Box>
          );
        })}
      </Stack>
      <MileagePaidDialog open={open} tripId={tripId} onClose={() => setOpen(false)} onDone={() => { load(); onChanged?.(); }} />
    </Box>
  );
}
