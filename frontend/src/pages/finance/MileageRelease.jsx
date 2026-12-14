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
  Box, Button, Card, Chip, DialogContent, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import WalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { fmt } from './_ui.jsx';
import { cardSx } from './modernUi.jsx';

export const PAYMENT_METHODS = [
  ['CASH', 'Cash'], ['MOBILE_MONEY', 'Mobile money'], ['BANK', 'Bank transfer'], ['CARD', 'Card'], ['VOUCHER', 'Voucher'], ['COMPANY_ACCOUNT', 'Company account'],
];

function ReleaseDialog({ row, onClose, onDone }) {
  const { toast } = useToast();
  const [method, setMethod] = useState('MOBILE_MONEY');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const release = async () => {
    setBusy(true);
    try {
      await api.post(`/finance/mileage/${row.id}/release`, { paymentMethod: method, note: note.trim() || undefined }, { _silent: true });
      toast.success(`Mileage released for ${row.registrationNumber || row.number}. The driver and the coordinator have been told.`);
      onDone();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not release the mileage');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
      <DialogTitle sx={{ fontWeight: 850 }}>Release mileage</DialogTitle>
      <DialogContent>
        <Typography sx={{ mb: 2 }}>
          Pay <b>TZS {fmt(row.amount)}</b> to {row.driverName || 'the driver'} for {row.registrationNumber || 'the truck'} · {row.shipmentNumber || row.number}.
        </Typography>
        <Stack spacing={1.5}>
          <TextField select size="small" label="Paid by" value={method} onChange={(e) => setMethod(e.target.value)}>
            {PAYMENT_METHODS.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
          </TextField>
          <TextField size="small" label="Reference or note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={release} disabled={busy} sx={{ borderRadius: 99, textTransform: 'none', fontWeight: 800 }}>Release</Button>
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
              <Chip label={`TZS ${fmt(r.amount)}`} sx={{ fontWeight: 850 }} />
              <Button variant="contained" color="warning" disableElevation onClick={() => setOpen(r)} sx={{ borderRadius: 99, textTransform: 'none', fontWeight: 800 }}>Release</Button>
            </Stack>
          </Stack>
        ))}
      </Stack>
      {open && <ReleaseDialog row={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); refresh(); }} />}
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
