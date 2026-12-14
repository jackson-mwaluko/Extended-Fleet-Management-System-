/*
 * Reserve-pool requests: what the reserve-pool button does for this person
 * (usePoolMode), and the list where a TM, OM or Driver Pool officer approves or
 * rejects TCs' requests — and where a TC sees and cancels their own.
 */
import { useCallback, useEffect, useState } from 'react';
import { Avatar, Box, Button, Chip, CircularProgress, DialogContent, IconButton, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { Dialog } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/CloseRounded';
import CheckIcon from '@mui/icons-material/CheckRounded';
import BlockIcon from '@mui/icons-material/BlockRounded';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import { api } from '../../api/client.js';

/** Button words for each action. Exported for the tests. */
export const POOL_ACTION = {
  ALLOCATE: { short: 'Allocate', title: 'Allocate from the reserve pool', submit: 'Allocate to', tip: 'Allocate to a truck' },
  PICK: { short: 'Pick', title: 'Pick for your truck', submit: 'Pick for', tip: 'Pick this driver for one of your trucks' },
  REQUEST: { short: 'Request', title: 'Request this driver', submit: 'Send request for', tip: 'Request this driver for one of your trucks (a manager approves)' },
};

/** { mode: PICK|REQUEST, canApprove, action: ALLOCATE|PICK|REQUEST|NONE } for the signed-in person. */
export function usePoolMode() {
  const [state, setState] = useState({ mode: 'PICK', canApprove: false, action: 'NONE', loaded: false });
  useEffect(() => {
    let alive = true;
    api.get('/fleet/reserve-pool/mode', { _silent: true })
      .then((r) => { if (alive) setState({ ...(r.data?.data || {}), loaded: true }); })
      .catch(() => { if (alive) setState((s) => ({ ...s, loaded: true })); });
    return () => { alive = false; };
  }, []);
  return state;
}

/** Pending / decided requests, for the badge and the list. */
export function usePoolRequests(enabled = true) {
  const [rows, setRows] = useState([]);
  const load = useCallback(async () => {
    if (!enabled) return;
    try { const { data } = await api.get('/fleet/pool-requests', { _silent: true }); setRows(Array.isArray(data?.data) ? data.data : []); } catch { setRows([]); }
  }, [enabled]);
  useEffect(() => { load(); }, [load]);
  return { rows, reload: load };
}

const ago = (d) => {
  const m = Math.round((Date.now() - new Date(d)) / 60000);
  if (m < 60) return `${Math.max(1, m)} min ago`;
  const h = Math.round(m / 60); if (h < 48) return `${h} h ago`;
  return new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
};
const STATUS = { PENDING: ['Waiting', 'warning'], APPROVED: ['Approved', 'success'], REJECTED: ['Rejected', 'error'], CANCELLED: ['Cancelled', 'default'] };

function RequestCard({ r, canApprove, mine, onChanged }) {
  const [note, setNote] = useState('');
  const [mode, setMode] = useState(null); // 'approve' | 'reject'
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const act = async (what) => {
    setBusy(true); setError('');
    try { await api.post(`/fleet/pool-requests/${r.id}/${what}`, { note }, { _silent: true }); onChanged(what); }
    catch (e) { setError(e.response?.data?.message || 'Could not save'); }
    finally { setBusy(false); }
  };
  const [label, color] = STATUS[r.status] || [r.status, 'default'];
  return (
    <Box sx={{ p: 1.75, borderRadius: '16px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
      <Stack direction="row" spacing={1.5} alignItems="center">
        <Avatar src={r.driver?.photoUrl || undefined} sx={{ width: 42, height: 42 }} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: 14.5, fontWeight: 900 }} noWrap>{r.driver?.name || 'Driver'} → {r.vehicle?.registrationNumber || 'truck'}</Typography>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }} noWrap>Asked by {r.requestedBy || 'a TC'} · {ago(r.createdAt)}{r.driver?.driverCode ? ` · ${r.driver.driverCode}` : ''}</Typography>
        </Box>
        <Chip size="small" color={color} label={label} sx={{ fontWeight: 800 }} />
      </Stack>
      {(r.reason || r.note) && (
        <Stack spacing={0.4} sx={{ mt: 1.25, pl: 7 }}>
          {r.reason && <Typography sx={{ fontSize: 12.5 }}><b>Current driver comes off:</b> {r.reason}</Typography>}
          {r.note && <Typography sx={{ fontSize: 12.5 }}><b>Note:</b> {r.note}</Typography>}
        </Stack>
      )}
      {r.status !== 'PENDING' && r.decisionNote && <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 1, pl: 7 }}>{r.decidedBy ? `${r.decidedBy}: ` : ''}{r.decisionNote}</Typography>}
      {r.status === 'PENDING' && r.driver && !r.driver.stillInPool && <Typography sx={{ fontSize: 12.5, color: 'warning.dark', fontWeight: 700, mt: 1, pl: 7 }}>This driver is no longer in the reserve pool.</Typography>}
      {r.status === 'PENDING' && (canApprove && !mine ? (
        <Box sx={{ mt: 1.5, pl: { sm: 7 } }}>
          {mode && <TextField fullWidth size="small" multiline minRows={1} label={mode === 'reject' ? 'Why is it rejected? (the TC sees this)' : 'Note (optional)'} value={note} onChange={(e) => setNote(e.target.value)} sx={{ mb: 1, '& .MuiOutlinedInput-root': { borderRadius: '12px' } }} />}
          <Stack direction="row" spacing={1} justifyContent="flex-end">
            {mode && <Button size="small" onClick={() => { setMode(null); setNote(''); }} sx={{ textTransform: 'none', fontWeight: 800 }}>Back</Button>}
            {mode !== 'approve' && <Button size="small" color="error" variant={mode === 'reject' ? 'contained' : 'outlined'} disableElevation startIcon={<BlockIcon />} disabled={busy || (mode === 'reject' && note.trim().length < 5)} onClick={() => (mode === 'reject' ? act('reject') : setMode('reject'))} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>{mode === 'reject' ? 'Reject request' : 'Reject'}</Button>}
            {mode !== 'reject' && <Button size="small" color="success" variant="contained" disableElevation startIcon={busy ? <CircularProgress size={14} color="inherit" /> : <CheckIcon />} disabled={busy} onClick={() => (mode === 'approve' ? act('approve') : setMode('approve'))} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>{mode === 'approve' ? `Approve: put on ${r.vehicle?.registrationNumber || 'truck'}` : 'Approve'}</Button>}
          </Stack>
        </Box>
      ) : mine && (
        <Stack direction="row" justifyContent="flex-end" sx={{ mt: 1 }}>
          <Button size="small" disabled={busy} onClick={() => act('cancel')} sx={{ textTransform: 'none', fontWeight: 800 }}>Cancel my request</Button>
        </Stack>
      ))}
      {error && <Typography sx={{ fontSize: 12.5, color: 'error.main', mt: 1, textAlign: 'right' }}>{error}</Typography>}
    </Box>
  );
}

export default function PoolRequestsDialog({ open, onClose, rows, canApprove, myUserId, onChanged }) {
  const [tab, setTab] = useState('PENDING');
  const shown = rows.filter((r) => (tab === 'PENDING' ? r.status === 'PENDING' : r.status !== 'PENDING'));
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '22px', overflow: 'hidden' } }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ px: 3, py: 2.25, color: '#fff', background: (t) => `linear-gradient(135deg, ${t.palette.primary.main}, ${t.palette.primary.dark})` }}>
        <Box sx={{ width: 42, height: 42, borderRadius: '12px', display: 'grid', placeItems: 'center', bgcolor: 'rgba(255,255,255,.18)' }}><InboxIcon /></Box>
        <Box sx={{ flex: 1 }}>
          <Typography sx={{ fontSize: 18, fontWeight: 900 }}>Reserve driver requests</Typography>
          <Typography sx={{ fontSize: 12.5, opacity: 0.85 }}>{canApprove ? 'Approve to put the driver on the truck now, or reject with a reason.' : 'Your requests and their answers.'}</Typography>
        </Box>
        <IconButton onClick={onClose} aria-label="Close" sx={{ color: '#fff' }}><CloseIcon /></IconButton>
      </Stack>
      <DialogContent sx={{ bgcolor: (t) => alpha(t.palette.primary.main, 0.02) }}>
        <Tabs value={tab} onChange={(_e, v) => setTab(v)} sx={{ mb: 1.5, minHeight: 0, '& .MuiTab-root': { minHeight: 0, py: 0.9, textTransform: 'none', fontWeight: 800 } }}>
          <Tab value="PENDING" label={`Waiting · ${rows.filter((r) => r.status === 'PENDING').length}`} />
          <Tab value="DONE" label="Answered" />
        </Tabs>
        <Stack spacing={1.25}>
          {shown.map((r) => <RequestCard key={r.id} r={r} canApprove={canApprove} mine={r.requestedById === myUserId} onChanged={onChanged} />)}
          {!shown.length && <Typography sx={{ fontSize: 13, color: 'text.secondary', textAlign: 'center', py: 4 }}>{tab === 'PENDING' ? 'No requests waiting.' : 'Nothing answered yet.'}</Typography>}
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
