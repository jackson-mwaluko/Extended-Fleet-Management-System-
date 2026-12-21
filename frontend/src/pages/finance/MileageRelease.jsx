/*
 * Finance → driver mileage to release.
 *
 * A trip marked Loaded cannot leave until Finance releases the driver's
 * outbound mileage. This lists those trips with what each is expected to cost,
 * earn and make, and releases the mileage (the driver and the coordinator are
 * told the journey can start).
 */
import { useEffect, useRef, useState } from 'react';
import {
  Box, Button, Card, Chip, DialogContent, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import WalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { fmt } from './_ui.jsx';
import { cardSx } from './modernUi.jsx';
import PaymentProofFields, { emptyProof, proofBody, proofMissing } from '../../components/fleet/PaymentProofFields.jsx';

export const PAYMENT_METHODS = [
  ['CASH', 'Cash'], ['MOBILE_MONEY', 'Mobile money'], ['BANK', 'Bank transfer'], ['CARD', 'Card'], ['VOUCHER', 'Voucher'], ['COMPANY_ACCOUNT', 'Company account'],
];

function ReleaseDialog({ row, treasury, onClose, onDone }) {
  const toast = useToast()?.toast;
  const [proof, setProof] = useState(emptyProof());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const net = row.net ?? row.amount;
  const direct = !treasury && net > 0;
  const missing = direct ? proofMissing(proof) : null;
  const release = async () => {
    setBusy(true);
    try {
      const r = await api.post(`/finance/mileage/${row.id}/release`, { ...(direct ? proofBody(proof) : {}), note: note.trim() || undefined }, { _silent: true });
      const queued = r.data.data?.sentToTreasury?.length;
      toast?.success(queued
        ? `Mileage approved for ${row.registrationNumber || row.number}: TZS ${fmt(net)} is in the Treasury queue.`
        : `Mileage released for ${row.registrationNumber || row.number}. The driver and the coordinator have been told.`);
      onDone();
    } catch (e) {
      toast?.error(e.response?.data?.message || 'Could not release the mileage');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
      <DialogTitle sx={{ fontWeight: 850 }}>{treasury ? 'Approve mileage' : 'Release mileage'}</DialogTitle>
      <DialogContent>
        <Typography sx={{ mb: row.advanceDeducted > 0 ? 0.5 : 2 }}>
          {treasury ? 'Approve' : 'Pay'} <b>TZS {fmt(net)}</b> to {row.driverName || 'the driver'} for {row.registrationNumber || 'the truck'} · {row.shipmentNumber || row.number}.
        </Typography>
        {row.advanceDeducted > 0 && <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>TZS {fmt(row.amount)} mileage less TZS {fmt(row.advanceDeducted)} already advanced.</Typography>}
        <Stack spacing={1.5}>
          {direct && <PaymentProofFields value={proof} onChange={setProof} />}
          {treasury && <Typography variant="body2" color="text.secondary">Treasury is on: this approval puts it in the Treasury queue, and the truck leaves once Treasury pays.</Typography>}
          <TextField size="small" label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={release} disabled={busy || !!missing} title={missing || ''} sx={{ borderRadius: 99, textTransform: 'none', fontWeight: 800 }}>{treasury ? 'Approve for Treasury' : net > 0 ? 'Release' : 'Settle from advance'}</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Shown when trips wait for mileage, or always when `focus` (opened from a notice). */
export default function MileageRelease({ focus = false }) {
  const { data, refresh } = useApiData('/finance/mileage/pending');
  const [open, setOpen] = useState(null);
  const ref = useRef(null);
  const rows = data?.rows || [];
  useEffect(() => { if (focus && ref.current) ref.current.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); }, [focus, data]);
  if (!rows.length && !focus) return null;

  return (
    <Card ref={ref} sx={{ ...cardSx, p: 2.25, mb: 2.5, borderColor: (t) => alpha(t.palette.warning.main, rows.length ? 0.5 : 0.15) }}>
      <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: rows.length ? 1.5 : 0 }}>
        <WalletIcon sx={{ color: 'warning.main' }} />
        <Box sx={{ flex: 1 }}>
          <Typography fontWeight={850} sx={{ fontSize: 16 }}>Mileage to release</Typography>
          <Typography variant="body2" color="text.secondary">
            {rows.length ? `${rows.length} loaded truck${rows.length === 1 ? '' : 's'} waiting · TZS ${fmt(data.total)} in all. A truck cannot leave until its driver's mileage is released.` : 'No loaded truck is waiting for mileage.'}
          </Typography>
        </Box>
      </Stack>
      <Stack spacing={1}>
        {rows.map((r) => (
          <Stack key={r.id} direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}
            sx={{ p: 1.5, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.warning.main, 0.06) }}>
            <Box sx={{ flex: 1.2, minWidth: 0 }}>
              <Typography fontWeight={850}>{r.registrationNumber || 'Truck'} · {r.shipmentNumber || r.number}</Typography>
              <Typography variant="body2" color="text.secondary" noWrap>
                {[r.driverName, [r.origin, r.destination].filter(Boolean).join(' → '), r.loadedTonnes ? `${fmt(r.loadedTonnes, 1)} t` : null].filter(Boolean).join(' · ')}
              </Typography>
            </Box>
            <Stack direction="row" spacing={2} sx={{ flex: 1.5 }} useFlexGap flexWrap="wrap">
              <Figure label="Expected cost" value={r.expected?.totalCost} />
              <Figure label="Revenue" value={r.expected?.revenue} />
              <Figure label="Profit" value={r.expected?.profit} tone={r.expected?.profit < 0 ? 'error.main' : 'success.main'} extra={r.expected?.marginPct != null ? `${r.expected.marginPct}%` : null} />
            </Stack>
            <Stack direction="row" spacing={1} alignItems="center">
              <Chip label={`TZS ${fmt(r.net ?? r.amount)}`} sx={{ fontWeight: 850 }} title={r.advanceDeducted > 0 ? `TZS ${fmt(r.amount)} less TZS ${fmt(r.advanceDeducted)} advanced` : undefined} />
              {r.withTreasury
                ? <Chip color="info" variant="outlined" label="With Treasury to pay" sx={{ fontWeight: 700 }} />
                : <Button variant="contained" color="warning" disableElevation onClick={() => setOpen(r)} sx={{ borderRadius: 99, textTransform: 'none', fontWeight: 800 }}>{data?.treasury ? 'Approve' : 'Release'}</Button>}
            </Stack>
          </Stack>
        ))}
      </Stack>
      {open && <ReleaseDialog row={open} treasury={!!data?.treasury} onClose={() => setOpen(null)} onDone={() => { setOpen(null); refresh(); }} />}
    </Card>
  );
}

function Figure({ label, value, tone = 'text.primary', extra = null }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography fontWeight={800} color={value == null ? 'text.secondary' : tone} sx={{ fontVariantNumeric: 'tabular-nums' }}>
        {value == null ? 'not known' : fmt(value)}{extra ? ` (${extra})` : ''}
      </Typography>
    </Box>
  );
}
