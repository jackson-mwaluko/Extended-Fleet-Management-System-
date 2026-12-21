/*
 * Customer rate approval, shared by the Cargo rates page and Finance.
 *
 * A new rate (or a change to an approved one) waits for the Finance Manager,
 * Group CFO or Super Admin, and prices no trip until approved; an approved
 * rate keeps pricing while its change waits. Every step is in the history.
 * GET /fleet/cargo/rates?status=PENDING_APPROVAL · POST /fleet/cargo/rates/:id/decide · GET /fleet/cargo/rates/:id/history
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Card, Chip, CircularProgress, DialogContent, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import RateIcon from '@mui/icons-material/RequestQuoteOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';

export const BASIS_LABEL = { PER_TON: 'per tonne', PER_CONTAINER: 'per container', PER_TRIP: 'per trip', PER_KM: 'per km' };
export const RATE_BASIS_OPTIONS = [['PER_TON', 'Per tonne'], ['PER_CONTAINER', 'Per container'], ['PER_TRIP', 'Per trip'], ['PER_KM', 'Per km']];
const STATUS = { PENDING_APPROVAL: ['Waiting for approval', 'warning'], APPROVED: ['Approved', 'success'], REJECTED: ['Rejected', 'error'] };
const ACTION = {
  CREATED: 'Set', EDITED: 'Changed', APPROVED: 'Approved', REJECTED: 'Rejected', CHANGE_PROPOSED: 'Change proposed', REPLACED: 'Replaced by a new version', RETIRED: 'Taken out of use',
};
const FIELD = { rate: 'Rate', rateBasis: 'Basis', currency: 'Currency', minimumCharge: 'Minimum charge', effectiveFrom: 'From', effectiveTo: 'Until', priority: 'Priority', containerSize: 'Container' };
const n = (v) => Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const day = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const val = (k, v) => (v == null || v === '' ? '—' : ['effectiveFrom', 'effectiveTo'].includes(k) ? day(v) : k === 'rateBasis' ? BASIS_LABEL[v] || v : String(v));

/** "USD 45 per tonne · minimum USD 1,500" */
export const rateText = (r) => `${r.currency} ${n(r.rate)} ${BASIS_LABEL[r.rateBasis] || ''}${Number(r.minimumCharge) > 0 ? ` · minimum ${r.currency} ${n(r.minimumCharge)}` : ''}`.trim();
const lane = (r) => [r.client?.name, r.cargoType?.name, `${r.loadingLocation?.name || '?'} → ${r.destinationLocation?.name || '?'}`, r.containerSize].filter(Boolean).join(' · ');

export function RateStatusChip({ row }) {
  const [label, tone] = STATUS[row.status] || STATUS.APPROVED;
  const ending = row.status === 'APPROVED' && row.expiresInDays != null && row.expiresInDays <= 14 && row.expiresInDays >= 0;
  return (
    <Stack direction="row" spacing={0.5}>
      <Chip size="small" color={tone} variant={row.status === 'APPROVED' ? 'outlined' : 'filled'} label={label} sx={{ fontWeight: 700 }} />
      {ending && <Chip size="small" color="warning" variant="outlined" label={`Ends in ${row.expiresInDays} d`} />}
      {row.supersedesId && row.status === 'PENDING_APPROVAL' && <Chip size="small" variant="outlined" label="New version" />}
    </Stack>
  );
}

export function RateHistoryDialog({ rate, onClose }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    if (!rate) return undefined;
    let live = true;
    setRows(null);
    Promise.resolve(api.get(`/fleet/cargo/rates/${rate.id}/history`, { _silent: true }))
      .then((r) => { if (live) setRows(r?.data?.data || []); })
      .catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [rate]);
  return (
    <Dialog open={!!rate} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 850 }}>Rate history</DialogTitle>
      <DialogContent>
        {rate && <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{lane(rate)}</Typography>}
        {!rows ? <CircularProgress size={22} /> : !rows.length ? <Typography color="text.secondary">No history recorded.</Typography> : (
          <Stack spacing={1.25}>
            {rows.map((h) => (
              <Box key={h.id} sx={{ pl: 1.5, borderLeft: 3, borderColor: h.action === 'REJECTED' ? 'error.main' : h.action === 'APPROVED' ? 'success.main' : 'divider' }}>
                <Typography fontWeight={800} fontSize={14}>{ACTION[h.action] || h.action}</Typography>
                <Typography variant="caption" color="text.secondary">{[day(h.createdAt), h.actorName].filter(Boolean).join(' · ')}</Typography>
                {Object.entries(h.changes || {}).filter(([k]) => FIELD[k]).map(([k, [a, b]]) => (
                  <Typography key={k} variant="body2">{FIELD[k]}: {val(k, a)} → <b>{val(k, b)}</b></Typography>
                ))}
                {h.note && <Typography variant="body2" color="text.secondary">“{h.note}”</Typography>}
              </Box>
            ))}
          </Stack>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

/** Approve, or reject with a reason. Calls onDone after a decision. */
export function useRateDecision(onDone) {
  const toast = useToast()?.toast;
  const [rejecting, setRejecting] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const decide = useCallback(async (rate, approve, text = '') => {
    setBusy(true);
    try {
      const r = await api.post(`/fleet/cargo/rates/${rate.id}/decide`, { approve, note: text || undefined }, { _silent: true });
      const priced = r?.data?.data?.priced || 0;
      toast?.success(approve ? `Rate approved${priced ? `: ${priced} waiting trip${priced === 1 ? '' : 's'} priced` : ''}` : 'Rate rejected');
      setRejecting(null); setNote('');
      onDone?.();
    } catch (e) { toast?.error(e?.response?.data?.message || 'Could not record the decision'); } finally { setBusy(false); }
  }, [onDone, toast]);
  const dialog = (
    <Dialog open={!!rejecting} onClose={() => !busy && setRejecting(null)} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontWeight: 850 }}>Reject the rate</DialogTitle>
      <DialogContent>
        {rejecting && <Typography variant="body2" sx={{ mb: 1.5 }}>{rateText(rejecting)} · {lane(rejecting)}</Typography>}
        <TextField autoFocus fullWidth multiline minRows={2} label="Why it is rejected" value={note} onChange={(e) => setNote(e.target.value)} />
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setRejecting(null)} disabled={busy}>Cancel</Button>
        <Button color="error" variant="contained" disabled={busy || note.trim().length < 5} onClick={() => decide(rejecting, false, note.trim())}>Reject</Button>
      </DialogActions>
    </Dialog>
  );
  return { approve: (r) => decide(r, true), reject: (r) => { setNote(''); setRejecting(r); }, busy, dialog };
}

/** Finance's card: the customer rates waiting for approval. Hidden when none wait. */
export function RatesToApprove({ always = false }) {
  const [rows, setRows] = useState(null);
  const [history, setHistory] = useState(null);
  const load = useCallback(() => {
    Promise.resolve(api.get('/fleet/cargo/rates', { params: { status: 'PENDING_APPROVAL' }, _silent: true }))
      .then((r) => setRows(r?.data?.data || []))
      .catch(() => setRows([]));
  }, []);
  useEffect(() => { load(); }, [load]);
  const { approve, reject, busy, dialog } = useRateDecision(load);
  if (!rows || (!rows.length && !always)) return null;
  return (
    <Card sx={{ p: 2.25, mb: 2.5, borderRadius: '18px', border: 1, borderColor: (t) => alpha(t.palette.warning.main, rows.length ? 0.5 : 0.15), boxShadow: 'none' }}>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: rows.length ? 1.5 : 0 }}>
        <RateIcon sx={{ color: 'warning.main' }} />
        <Box sx={{ flex: 1 }}>
          <Typography fontWeight={850} fontSize={16}>Customer rates to approve</Typography>
          <Typography variant="body2" color="text.secondary">
            {rows.length ? `${rows.length} waiting. A rate prices no trip until it is approved; trips waiting for it are priced when you approve.` : 'No rate is waiting for approval.'}
          </Typography>
        </Box>
      </Stack>
      <Stack spacing={1}>
        {rows.map((r) => (
          <Stack key={r.id} direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }} sx={{ p: 1.5, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.warning.main, 0.06) }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography fontWeight={850}>{rateText(r)}</Typography>
              <Typography variant="body2" color="text.secondary" noWrap>{lane(r)} · from {day(r.effectiveFrom)}{r.effectiveTo ? ` to ${day(r.effectiveTo)}` : ''}</Typography>
              {r.changeReason && <Typography variant="caption" color="text.secondary">“{r.changeReason}”</Typography>}
            </Box>
            <RateStatusChip row={r} />
            <Button size="small" onClick={() => setHistory(r)}>History</Button>
            {r.canDecide ? (<>
              <Button size="small" color="error" disabled={busy} onClick={() => reject(r)}>Reject</Button>
              <Button size="small" variant="contained" color="success" disableElevation disabled={busy} onClick={() => approve(r)}>Approve</Button>
            </>) : <Typography variant="caption" color="text.secondary">{r.status === 'PENDING_APPROVAL' ? 'Another approver decides' : ''}</Typography>}
          </Stack>
        ))}
      </Stack>
      {dialog}
      <RateHistoryDialog rate={history} onClose={() => setHistory(null)} />
    </Card>
  );
}

export function RateNotice() {
  return <Alert severity="info" sx={{ mb: 1.5, borderRadius: '12px' }}>New rates and changes to approved rates wait for Finance&apos;s approval. An approved rate keeps pricing trips until its change is approved.</Alert>;
}
