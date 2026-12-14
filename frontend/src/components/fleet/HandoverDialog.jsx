/*
 * Create a temporary truck handover: one form, used wherever a TC starts one
 * (My Handovers, My Transport Desk) so nobody is sent to another page for it.
 *
 * It loads who can receive the trucks and which of my trucks can go, then
 * sends POST /fleet/handovers. Nothing is reassigned for good: the other TC
 * gets day-to-day control only after accepting, until the end date.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Autocomplete, Avatar, Box, Button, ButtonBase, CircularProgress, DialogContent, IconButton, InputAdornment, Skeleton, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import SwapHorizIcon from '@mui/icons-material/SwapHorizOutlined';
import CloseIcon from '@mui/icons-material/Close';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import CheckIcon from '@mui/icons-material/CheckRounded';
import SearchIcon from '@mui/icons-material/Search';
import BeachAccessIcon from '@mui/icons-material/BeachAccessOutlined';
import NightsStayIcon from '@mui/icons-material/NightsStayOutlined';
import SchoolIcon from '@mui/icons-material/SchoolOutlined';
import EmergencyIcon from '@mui/icons-material/EmergencyOutlined';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useBrand } from '../../theme/brand.js';

const REASONS = [
  ['LEAVE', 'Leave', BeachAccessIcon], ['OFF_DUTY', 'Off duty', NightsStayIcon], ['TRAINING', 'Training', SchoolIcon],
  ['EMERGENCY', 'Emergency', EmergencyIcon], ['OTHER', 'Other', MoreHorizIcon],
];
const isoDay = (offset = 0) => { const d = new Date(Date.now() + offset * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const emptyForm = () => ({ recipientCoordinatorId: '', vehicleIds: [], reasonType: 'LEAVE', reason: '', startDate: isoDay(0), endDate: isoDay(7) });
const fieldSx = { '& .MuiOutlinedInput-root': { borderRadius: '12px' } };
const initials = (n) => String(n || '?').split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

/** A coordinator's room for handover trucks, in words and colour. Exported for the tests. */
export function roomLook(h) {
  if (!h || h.limit == null) return { label: 'Limit not set', color: '#64748b', pct: 0, full: false };
  const used = h.reserved || 0;
  const left = Math.max(0, h.limit - used);
  return {
    label: left ? `${left} of ${h.limit} left` : `Full · ${h.limit} of ${h.limit} used`,
    color: !left ? '#dc2626' : left <= Math.max(1, Math.round(h.limit * 0.25)) ? '#d97706' : '#16a34a',
    pct: h.limit ? Math.min(100, Math.round((used / h.limit) * 100)) : 0,
    full: !left,
    left,
  };
}

function RoomBar({ handover, compact }) {
  const r = roomLook(handover);
  return (
    <Box sx={{ minWidth: compact ? 120 : 0 }}>
      <Typography sx={{ fontSize: compact ? 12 : 12.5, fontWeight: 800, color: r.color, textAlign: compact ? 'right' : 'left' }}>{r.label}</Typography>
      {handover?.limit != null && (
        <Box sx={{ mt: 0.4, height: 6, borderRadius: 99, bgcolor: alpha(r.color, 0.15), overflow: 'hidden' }}>
          <Box sx={{ width: `${r.pct}%`, height: '100%', borderRadius: 99, bgcolor: r.color }} />
        </Box>
      )}
    </Box>
  );
}

/** Whole days covered, counting both ends. Exported for the tests. */
export const coverDays = (start, end) => (start && end && end >= start ? Math.round((new Date(end) - new Date(start)) / 864e5) + 1 : 0);

export default function HandoverDialog({ open, onClose, onDone, myEmployeeId: knownId }) {
  const B = useBrand();
  const { toast } = useToast();
  const [form, setForm] = useState(emptyForm);
  const [myId, setMyId] = useState(knownId || null);
  const [recipients, setRecipients] = useState([]);
  const [vehicles, setVehicles] = useState(null);
  const [busy, setBusy] = useState(false);
  const [truckQuery, setTruckQuery] = useState('');

  // Every time it opens: fresh form, and who/what can be handed over right now.
  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    setForm(emptyForm()); setVehicles(null); setTruckQuery('');
    (async () => {
      try {
        let sourceId = knownId;
        if (!sourceId) { const h = await api.get('/fleet/handovers', { _silent: true }); sourceId = h.data?.meta?.myEmployeeId; }
        if (!sourceId) throw new Error('Your Transport Coordinator employee profile is not linked');
        const [r, v] = await Promise.all([
          api.get('/fleet/handovers/recipients', { _silent: true }),
          api.get('/fleet/handovers/source-vehicles', { params: { sourceCoordinatorId: sourceId }, _silent: true }),
        ]);
        if (!alive) return;
        setMyId(sourceId); setRecipients(r.data?.data || []); setVehicles(v.data?.data || []);
      } catch (e) {
        if (!alive) return;
        setVehicles([]);
        toast.error(e.response?.data?.message || e.message || 'Could not prepare the handover');
      }
    })();
    return () => { alive = false; };
  }, [open, knownId]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const toggleTruck = (id) => setForm((f) => ({ ...f, vehicleIds: f.vehicleIds.includes(id) ? f.vehicleIds.filter((x) => x !== id) : [...f.vehicleIds, id] }));
  const shownTrucks = useMemo(() => {
    const q = truckQuery.trim().toLowerCase().replace(/\s+/g, '');
    return (vehicles || []).filter((v) => !q || String(v.registrationNumber || '').toLowerCase().replace(/\s+/g, '').includes(q));
  }, [vehicles, truckQuery]);
  const allShownPicked = shownTrucks.length > 0 && shownTrucks.every((v) => form.vehicleIds.includes(v.id));
  const recipient = recipients.find((r) => r.id === form.recipientCoordinatorId) || null;
  const days = coverDays(form.startDate, form.endDate);
  const room = roomLook(recipient?.handover);
  const overLimit = recipient?.handover?.limit != null && form.vehicleIds.length > room.left;
  const problem = !form.recipientCoordinatorId ? 'Pick who covers your trucks'
    : room.full ? `${recipient.name} has no room for more handover trucks`
      : !form.vehicleIds.length ? 'Pick at least one truck'
        : overLimit ? `${recipient.name} can only take ${room.left} more truck${room.left === 1 ? '' : 's'}: untick ${form.vehicleIds.length - room.left}`
          : !days ? 'The end date must be on or after the start date' : '';

  const submit = async () => {
    if (problem) return toast.error(problem);
    setBusy(true);
    try {
      await api.post('/fleet/handovers', {
        sourceCoordinatorId: myId,
        reasonType: form.reasonType, reason: form.reason, startDate: form.startDate, endDate: form.endDate,
        invites: [{ recipientCoordinatorId: form.recipientCoordinatorId, vehicleIds: form.vehicleIds }],
      }, { _silent: true });
      toast.success(`Handover sent to ${recipient?.name || 'the coordinator'}`);
      onClose?.();
      onDone?.();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not create the handover'); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={() => !busy && onClose?.()} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: '24px', overflow: 'hidden' } }}>
      <Box sx={{ position: 'relative', px: 3, py: 2.25, color: '#fff', background: B.banner }}>
        <IconButton aria-label="Close" onClick={onClose} disabled={busy} sx={{ position: 'absolute', top: 12, right: 12, color: '#fff' }}><CloseIcon /></IconButton>
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ pr: 5 }}>
          <Box sx={{ width: 50, height: 50, borderRadius: '15px', display: 'grid', placeItems: 'center', bgcolor: 'rgba(255,255,255,.18)', flexShrink: 0 }}><SwapHorizIcon /></Box>
          <Box>
            <Typography sx={{ fontSize: 21, fontWeight: 900 }}>Hand over trucks</Typography>
            <Typography sx={{ fontSize: 13.5, opacity: 0.88 }}>Another coordinator looks after them for a while. They come back to you on the end date.</Typography>
          </Box>
        </Stack>
      </Box>

      <DialogContent sx={{ p: { xs: 2, md: 3 } }}>
        <Stack spacing={2.5}>
          {/* Who */}
          <Box>
            <Typography sx={{ fontSize: 14, fontWeight: 850, mb: 1 }}>Who covers your trucks?</Typography>
            <Autocomplete
              options={recipients} value={recipient} onChange={(_e, r) => set({ recipientCoordinatorId: r?.id || '' })}
              getOptionLabel={(r) => r?.name || ''} isOptionEqualToValue={(a, b) => a.id === b.id}
              getOptionDisabled={(r) => roomLook(r.handover).full}
              renderOption={(props, r) => (
                <li {...props} key={r.id}>
                  <Stack direction="row" spacing={1.25} alignItems="center" sx={{ width: '100%' }}>
                    <Avatar sx={{ width: 30, height: 30, fontSize: 12.5, fontWeight: 900, bgcolor: alpha(B.main, 0.12), color: B.main }}>{initials(r.name)}</Avatar>
                    <Box sx={{ flex: 1, minWidth: 0 }}><Typography sx={{ fontWeight: 800, fontSize: 14 }} noWrap>{r.name}</Typography>{r.employeeNo && <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{r.employeeNo}</Typography>}</Box>
                    <RoomBar handover={r.handover} compact />
                  </Stack>
                </li>
              )}
              noOptionsText="No other coordinator found"
              renderInput={(params) => <TextField {...params} label="Transport Coordinator" placeholder="Type a name" sx={fieldSx} />}
            />
            {recipient && (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ mt: 1.25, p: 1.25, borderRadius: '14px', bgcolor: alpha(room.color, 0.07), border: '1px solid', borderColor: alpha(room.color, 0.25) }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontSize: 13.5, fontWeight: 850 }}>
                    {recipient.handover?.limit == null ? `${recipient.name} has no handover limit set` : room.full ? `${recipient.name} cannot take any more trucks` : `${recipient.name} can take ${room.left} more truck${room.left === 1 ? '' : 's'}`}
                  </Typography>
                  {recipient.handover?.limit != null && (
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
                      {recipient.handover.reserved} of {recipient.handover.limit} handover trucks already held or waiting{form.vehicleIds.length ? ` · after this: ${recipient.handover.reserved + form.vehicleIds.length} of ${recipient.handover.limit}` : ''}
                    </Typography>
                  )}
                </Box>
                <Box sx={{ width: { sm: 180 } }}><RoomBar handover={recipient.handover} /></Box>
              </Stack>
            )}
          </Box>

          {/* When and why */}
          <Box>
            <Typography sx={{ fontSize: 14, fontWeight: 850, mb: 1 }}>For how long, and why?</Typography>
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', sm: '1fr 1fr auto' }, alignItems: 'center' }}>
              <TextField type="date" label="From" InputLabelProps={{ shrink: true }} value={form.startDate} onChange={(e) => set({ startDate: e.target.value })} sx={fieldSx} />
              <TextField type="date" label="Until" InputLabelProps={{ shrink: true }} value={form.endDate} inputProps={{ min: form.startDate }} onChange={(e) => set({ endDate: e.target.value })} sx={fieldSx} />
              <Box sx={{ gridColumn: { xs: '1 / -1', sm: 'auto' }, px: 1.5, py: 1, borderRadius: '12px', textAlign: 'center', bgcolor: alpha(B.main, 0.07) }}>
                <Typography sx={{ fontSize: 20, fontWeight: 900, color: B.main, lineHeight: 1.1 }}>{days || '—'}</Typography>
                <Typography sx={{ fontSize: 11.5, fontWeight: 750, color: 'text.secondary' }}>day{days === 1 ? '' : 's'}</Typography>
              </Box>
            </Box>
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }} role="radiogroup" aria-label="Reason">
              {REASONS.map(([k, label, Icon]) => {
                const on = form.reasonType === k;
                return (
                  <ButtonBase key={k} role="radio" aria-checked={on} onClick={() => set({ reasonType: k })}
                    sx={{ gap: 0.6, px: 1.4, height: 38, borderRadius: '12px', fontSize: 13, fontWeight: 800, border: '1.5px solid', borderColor: on ? B.main : 'divider', color: on ? B.main : 'text.primary', bgcolor: on ? alpha(B.main, 0.07) : 'transparent' }}>
                    <Icon sx={{ fontSize: 18 }} />{label}
                  </ButtonBase>
                );
              })}
            </Stack>
            <TextField fullWidth label="Note for the coordinator (optional)" value={form.reason} onChange={(e) => set({ reason: e.target.value })} placeholder="e.g. Annual leave; T101EPN is loading at Mbagala on Tuesday" sx={{ ...fieldSx, mt: 1.5 }} />
          </Box>

          {/* Which trucks */}
          <Box>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }} sx={{ mb: 1 }}>
              <Typography sx={{ fontSize: 14, fontWeight: 850 }}>Which trucks? <Box component="span" sx={{ color: B.main }}>{form.vehicleIds.length ? `${form.vehicleIds.length} picked` : ''}</Box></Typography>
              <Stack direction="row" spacing={1} alignItems="center">
                {(vehicles || []).length > 6 && (
                  <TextField size="small" placeholder="Find a truck" value={truckQuery} onChange={(e) => setTruckQuery(e.target.value)} sx={{ width: 170 }}
                    inputProps={{ 'aria-label': 'Find a truck' }} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '10px', height: 36 } }} />
                )}
                {shownTrucks.length > 1 && (
                  <Button size="small" onClick={() => setForm((f) => ({ ...f, vehicleIds: allShownPicked ? f.vehicleIds.filter((id) => !shownTrucks.some((v) => v.id === id)) : [...new Set([...f.vehicleIds, ...shownTrucks.map((v) => v.id)])] }))} sx={{ textTransform: 'none', fontWeight: 800, color: B.main, whiteSpace: 'nowrap' }}>
                    {allShownPicked ? 'Clear' : 'Pick all'}
                  </Button>
                )}
              </Stack>
            </Stack>
            {vehicles === null ? (
              <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, minmax(0,1fr))' } }}>{[0, 1, 2, 3].map((k) => <Skeleton key={k} variant="rounded" height={46} sx={{ borderRadius: '12px' }} />)}</Box>
            ) : !vehicles.length ? (
              <Typography sx={{ fontSize: 13, color: 'text.secondary', p: 2, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }}>No truck of yours can be handed over right now. Trucks already in a handover for these dates are left out.</Typography>
            ) : (
              <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0,1fr))', md: 'repeat(4, minmax(0,1fr))' }, maxHeight: 260, overflowY: 'auto', p: 0.25 }}>
                {shownTrucks.map((v) => {
                  const on = form.vehicleIds.includes(v.id);
                  return (
                    <ButtonBase key={v.id} role="checkbox" aria-checked={on} onClick={() => toggleTruck(v.id)}
                      sx={{ justifyContent: 'flex-start', gap: 1, px: 1.25, height: 46, borderRadius: '12px', fontSize: 13.5, fontWeight: 850, border: '1.5px solid', borderColor: on ? B.main : 'divider', bgcolor: on ? alpha(B.main, 0.08) : 'background.paper', color: on ? B.main : 'text.primary', transition: 'border-color .12s, background-color .12s' }}>
                      <Box sx={{ width: 22, height: 22, borderRadius: '7px', display: 'grid', placeItems: 'center', flexShrink: 0, border: '1.5px solid', borderColor: on ? B.main : 'divider', bgcolor: on ? B.main : 'transparent', color: '#fff' }}>{on ? <CheckIcon sx={{ fontSize: 16 }} /> : <LocalShippingIcon sx={{ fontSize: 13, color: 'text.disabled' }} />}</Box>
                      {v.registrationNumber}
                    </ButtonBase>
                  );
                })}
                {!shownTrucks.length && <Typography sx={{ fontSize: 13, color: 'text.secondary', gridColumn: '1 / -1' }}>No truck matches.</Typography>}
              </Box>
            )}
          </Box>

          <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ p: 1.25, borderRadius: '12px', bgcolor: alpha(B.main, 0.05) }}>
            <InfoIcon sx={{ fontSize: 19, color: B.main, mt: 0.1 }} />
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Your trucks stay yours. The other coordinator gets day-to-day control only after accepting, and only until the end date. Each coordinator can hold a limited number of handover trucks at once, set in Fleet Settings.</Typography>
          </Stack>
        </Stack>
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 1.75, borderTop: '1px solid', borderColor: 'divider', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
        <Typography sx={{ fontSize: 13, color: overLimit || room.full ? 'error.main' : problem ? 'text.secondary' : 'text.primary', fontWeight: problem && !overLimit ? 500 : 750 }}>
          {problem || `${form.vehicleIds.length} truck${form.vehicleIds.length === 1 ? '' : 's'} to ${recipient?.name} for ${days} day${days === 1 ? '' : 's'}`}
        </Typography>
        <Stack direction="row" spacing={1}>
          <Button onClick={onClose} disabled={busy} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
          <Button variant="contained" disableElevation onClick={submit} disabled={busy || !!problem} startIcon={busy ? <CircularProgress size={14} color="inherit" /> : <SwapHorizIcon />}
            sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 800, bgcolor: B.main, '&:hover': { bgcolor: B.dark } }}>
            {busy ? 'Sending…' : 'Send handover request'}
          </Button>
        </Stack>
      </DialogActions>
    </Dialog>
  );
}
