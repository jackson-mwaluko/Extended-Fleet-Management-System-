/*
 * "Booked for ACME — load on 27 Nov" on the truck and driver pages: the truck's
 * current booking, the trip it became, and the documents to sort out before
 * loading. Hidden when the truck has no booking.
 */
import { useCallback, useEffect, useState } from 'react';
import { Box, Button, Stack, Tooltip, Typography } from '@mui/material';
import BlockIcon from '@mui/icons-material/BlockOutlined';
import ReasonDialog from '../common/ReasonDialog.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { alpha } from '@mui/material/styles';
import EventAvailableIcon from '@mui/icons-material/EventAvailableOutlined';
import GppBadIcon from '@mui/icons-material/GppBadOutlined';
import { api } from '../../api/client.js';

const day = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'not set');

/** The words for a booking. Exported for the tests. */
export function bookingLine(b) {
  if (!b) return null;
  if (b.status === 'ALLOCATED') return `Booked for ${b.clientName || 'a client'} (${b.number}) — now on ${b.tripNumber || 'a trip'}`;
  return `Booked for ${b.clientName || 'a client'} (${b.number}) — expected to load on ${day(b.eta)}${b.currentLocation ? ` at ${b.currentLocation}` : ''}`;
}

export default function TruckBookingBanner({ vehicleId, driverId, sx }) {
  const { toast } = useToast();
  const [b, setB] = useState(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    if (!vehicleId && !driverId) return undefined;
    let live = true;
    Promise.resolve(api.get('/fleet/bookings/for', { params: vehicleId ? { vehicleId } : { driverId }, _silent: true }))
      .then((r) => { if (live) setB(r?.data?.data || null); })
      .catch(() => { if (live) setB(null); });
    return () => { live = false; };
  }, [vehicleId, driverId]);
  useEffect(() => load(), [load]);
  const cancel = async (reason) => {
    setBusy(true);
    try {
      const { data } = await api.post(`/fleet/bookings/${b.id}/cancel`, { reason }, { _silent: true });
      toast.success(`${b.number} cancelled${data?.data?.shipmentCancelled ? ` — shipment ${data.data.shipmentCancelled} cancelled too` : ''}`);
      setAsking(false);
      setB(null);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not cancel the booking'); }
    finally { setBusy(false); }
  };
  if (!b) return null;
  const issues = b.compliance?.issues || [];
  const tone = issues.length ? '#dc2626' : b.status === 'ALLOCATED' ? '#0891b2' : '#7c3aed';
  return (
    <Box sx={{ p: 1.5, borderRadius: '16px', border: '1px solid', borderColor: alpha(tone, 0.3), bgcolor: alpha(tone, 0.05), ...sx }}>
      <Stack direction="row" spacing={1.25} alignItems="center">
        <Box sx={{ width: 40, height: 40, borderRadius: '12px', display: 'grid', placeItems: 'center', flexShrink: 0, color: tone, bgcolor: alpha(tone, 0.12) }}><EventAvailableIcon /></Box>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography sx={{ fontSize: 14, fontWeight: 900 }}>{bookingLine(b)}</Typography>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>
            {[b.horseReg, b.trailerReg && `Trailer ${b.trailerReg}`, b.driverName && `Driver ${b.driverName}`, b.tcName && `TC ${b.tcName}`].filter(Boolean).join(' · ')}
          </Typography>
        </Box>
        {b.canCancel && (
          <Button size="small" variant="outlined" color="error" startIcon={<BlockIcon />} onClick={() => setAsking(true)} sx={{ flexShrink: 0, borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>
            Cancel booking
          </Button>
        )}
      </Stack>
      {issues.length > 0 && (
        <Tooltip title="Compliance, the TC, TM / OM and the driver have been told.">
          <Stack direction="row" spacing={0.75} alignItems="flex-start" sx={{ mt: 1, p: 1, borderRadius: '12px', bgcolor: alpha('#dc2626', 0.07) }}>
            <GppBadIcon sx={{ fontSize: 18, color: '#dc2626', mt: 0.1 }} />
            <Typography sx={{ fontSize: 12.5, color: '#b91c1c', fontWeight: 700 }}>Before loading: {issues.join(' · ')}</Typography>
          </Stack>
        </Tooltip>
      )}
      <ReasonDialog open={asking} title={`Cancel ${b.number}?`} loading={busy}
        description={`${b.horseReg} will no longer be booked for ${b.clientName || 'the client'}.${b.status === 'ALLOCATED' && b.tripNumber ? ` Its shipment ${b.tripNumber} is cancelled too (before loading only).` : ''} The driver, whoever booked it and TM / OM are told.`}
        label="Why is it cancelled?" minLength={5} confirmLabel="Cancel booking" onConfirm={cancel} onCancel={() => setAsking(false)} />
    </Box>
  );
}
