/*
 * Allocate a reserve-pool driver to a truck. A TC sees only their own trucks
 * (the truck list the page loads is already theirs). When the truck has a
 * driver now, that driver comes off it, and a clear reason is required — it
 * goes into the truck's driver history and the driver exchange history.
 */
import { useState } from 'react';
import { Alert, Avatar, Box, Button, DialogContent, Stack, TextField, Typography } from '@mui/material';
import { Dialog, DialogActions } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import { api } from '../../api/client.js';
import { SearchableTruckSelect } from './SearchableTruckSelect.jsx';
import { truckWarnings } from './NewDriverTruck.jsx';
import { POOL_ACTION } from './PoolRequests.jsx';

export const MIN_REASON = 10;

/** Why Allocate can't be pressed yet, or null. Exported for the tests. */
export function allocateProblem(truck, reason) {
  if (!truck) return 'Pick one of your trucks';
  if (truck.assignedDriver && String(reason || '').trim().length < MIN_REASON) return `Say clearly why ${truck.assignedDriver.name || 'the current driver'} is coming off (at least ${MIN_REASON} characters)`;
  return null;
}

export default function AllocateDriverDialog({ open, driver, vehicles, isTc, action = 'ALLOCATE', onClose, onDone }) {
  const words = POOL_ACTION[action] || POOL_ACTION.ALLOCATE;
  const requesting = action === 'REQUEST';
  const [note, setNote] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const truck = vehicles.find((v) => v.id === vehicleId) || null;
  const problem = allocateProblem(truck, reason);
  const name = driver?.displayName || driver?.externalName || 'this driver';
  const close = () => { setVehicleId(''); setReason(''); setNote(''); setError(''); onClose(); };

  const save = async () => {
    setSaving(true); setError('');
    try {
      if (requesting) {
        await api.post('/fleet/pool-requests', { driverId: driver.id, vehicleId: truck.id, reason: truck.assignedDriver ? reason.trim() : null, note: note.trim() || null }, { _silent: true });
        onDone(`Request sent for ${name} on ${truck.registrationNumber}. A manager will approve or reject it.`);
      } else {
        await api.post(`/fleet/vehicles/${truck.id}/assign-driver`, { driverId: driver.id, reason: truck.assignedDriver ? reason.trim() : 'Picked from the reserve pool' }, { _silent: true });
        onDone(`${name} is now on ${truck.registrationNumber}`);
      }
      close();
    } catch (e) { setError(e.response?.data?.message || (requesting ? 'Could not send the request' : 'Could not allocate the driver')); }
    finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onClose={close} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '22px', overflow: 'hidden' } }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ px: 3, py: 2.25, color: '#fff', background: (t) => `linear-gradient(135deg, ${t.palette.primary.main}, ${t.palette.primary.dark})` }}>
        <Avatar src={driver?.profilePhotoUrl || undefined} sx={{ width: 46, height: 46, border: '2px solid rgba(255,255,255,.7)' }} />
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 12, fontWeight: 800, opacity: 0.85, textTransform: 'uppercase', letterSpacing: 0.6 }}>{words.title}</Typography>
          <Typography sx={{ fontSize: 18, fontWeight: 900 }} noWrap>{name}</Typography>
        </Box>
      </Stack>
      <DialogContent sx={{ pt: 2.5 }}>
        <Stack spacing={2} sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px' } }}>
          <SearchableTruckSelect vehicles={vehicles} value={vehicleId} onChange={(id) => { setVehicleId(id); setReason(''); }}
            label={isTc ? 'Your truck' : 'Truck'} placeholder="Search registration, driver, trailer…"
            helperText={isTc ? 'Only your trucks are listed.' : ' '}
            getSecondaryText={(v) => [v.assignedDriver ? `Driver: ${v.assignedDriver.name}` : 'No driver', v.hookedTrailer ? `Trailer: ${v.hookedTrailer.registrationNumber}` : null, String(v.status || '').replace(/_/g, ' ').toLowerCase()].filter(Boolean).join(' · ')} />
          {truckWarnings(truck, null, vehicles).map((w) => <Alert key={w.text} severity={w.severity} sx={{ borderRadius: '12px', py: 0.25 }}>{w.text}</Alert>)}
          {truck && !truck.assignedDriver && (
            <Stack direction="row" spacing={1.25} alignItems="center" sx={{ p: 1.5, borderRadius: '14px', bgcolor: (t) => alpha(t.palette.success.main, 0.07), border: '1px solid', borderColor: (t) => alpha(t.palette.success.main, 0.3) }}>
              <LocalShippingIcon sx={{ color: 'success.main' }} />
              <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>{truck.registrationNumber} has no driver: {requesting ? `once approved, ${name} goes on and works under you.` : `${name} goes straight on${isTc ? ' and works under you' : ''}.`}</Typography>
            </Stack>
          )}
          {truck?.assignedDriver && (
            <>
              <Alert severity="warning" sx={{ borderRadius: '12px', py: 0.25 }}>{truck.assignedDriver.name || 'The current driver'} drives {truck.registrationNumber} now and will come off it.</Alert>
              <TextField fullWidth multiline minRows={2} required label={`Why is ${truck.assignedDriver.name || 'the current driver'} coming off ${truck.registrationNumber}?`}
                value={reason} onChange={(e) => setReason(e.target.value)}
                helperText={`A clear reason, at least ${MIN_REASON} characters. Kept in the truck's driver history and the exchange history.`}
                error={!!reason && reason.trim().length < MIN_REASON} />
            </>
          )}
          {requesting && truck && <TextField fullWidth size="small" label="Note for the approver (optional)" value={note} onChange={(e) => setNote(e.target.value)} />}
          {requesting && <Alert severity="info" sx={{ borderRadius: '12px', py: 0.25 }}>A Transport Manager, Operations Manager or Driver Pool officer approves. Once approved, the driver goes on the truck straight away and you are told.</Alert>}
          {error && <Alert severity="error" sx={{ borderRadius: '12px' }}>{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.75 }}>
        <Typography sx={{ flex: 1, fontSize: 12.5, color: 'text.secondary' }}>{truck ? problem || '' : ''}</Typography>
        <Button onClick={close} sx={{ textTransform: 'none', fontWeight: 800 }}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={saving || !!problem} onClick={save} sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 850, px: 2.5 }}>{saving ? (requesting ? 'Sending…' : 'Saving…') : truck ? `${words.submit} ${truck.registrationNumber}` : words.short}</Button>
      </DialogActions>
    </Dialog>
  );
}
