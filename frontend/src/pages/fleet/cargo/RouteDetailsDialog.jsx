/*
 * "Add route details": a booked truck's shipment opens with the client, truck,
 * trailer and driver; the TC completes it here — route, loading point,
 * destination, cargo type and size — instead of creating another trip.
 * PATCH /fleet/cargo/shipments/:id/route-details.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Button, DialogContent, Grid, MenuItem, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../../components/common/ModernDialog.jsx';
import { api } from '../../../api/client.js';
import { useToast } from '../../../context/ToastContext.jsx';
import { CONTAINER_SIZES, DIRECTIONS, DIRECTION_LABELS } from './_shared.js';
import { isAutoShipmentNumber } from './ShipmentParts.jsx';

const SIZE_LABEL = { C20: '20 ft container', C40: '40 ft container', LOOSE: 'Loose (no container)' };

/** Does a shipment still need its route details? Exported for the tests. */
export const needsRouteDetails = (trip) => Boolean(trip) && trip.status === 'ALLOCATED' && (!trip.loadingLocationId || !trip.destinationLocationId || !trip.cargoTypeId);

export default function RouteDetailsDialog({ open, trip, locations: given = [], onClose, onSaved }) {
  const { toast } = useToast();
  const [routes, setRoutes] = useState([]);
  const [types, setTypes] = useState([]);
  const [places, setPlaces] = useState(given);
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm({
      // A booked truck got a temporary SHP- number: the TC types the real one.
      shipmentNumber: trip?.shipmentNumber && !isAutoShipmentNumber(trip.shipmentNumber) ? trip.shipmentNumber : '',
      routeId: trip?.routeId || '', loadingLocationId: trip?.loadingLocationId || '', destinationLocationId: trip?.destinationLocationId || '',
      cargoTypeId: trip?.cargoTypeId || '', containerSize: trip?.containerSize || 'LOOSE', containerNumber: trip?.containerNumber || '', direction: trip?.direction || '',
    });
    api.get('/fleet/routes', { _silent: true }).then(({ data }) => setRoutes((data.data || []).filter((r) => r.isActive !== false))).catch(() => setRoutes([]));
    api.get('/fleet/cargo/cargo-types', { _silent: true }).then(({ data }) => setTypes(data.data || [])).catch(() => setTypes([]));
    if (!given.length) api.get('/fleet/cargo/locations', { _silent: true }).then(({ data }) => setPlaces(data.data || [])).catch(() => setPlaces([]));
    else setPlaces(given);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = places.filter((l) => l.isActive !== false);
  const loadingPoints = useMemo(() => active.filter((l) => ['LOADING_POINT', 'BOTH'].includes(l.type || 'BOTH')), [active]);
  const destinations = useMemo(() => active.filter((l) => ['OFFLOADING_POINT', 'BOTH'].includes(l.type || 'BOTH')), [active]);
  const placeFor = (id, name, list) => (id && list.some((l) => l.id === id) ? id
    : list.find((l) => name && String(l.name).trim().toLowerCase() === String(name).split(',')[0].trim().toLowerCase())?.id || '');
  const pickRoute = (route) => setForm((f) => (route ? {
    ...f, routeId: route.id,
    loadingLocationId: placeFor(route.originLocationId, route.origin, loadingPoints) || f.loadingLocationId,
    destinationLocationId: placeFor(route.destinationLocationId, route.destination, destinations) || f.destinationLocationId,
  } : { ...f, routeId: '' }));

  const save = async () => {
    if (!String(form.shipmentNumber || '').trim()) return toast.error('Enter the shipment number');
    if (!form.loadingLocationId || !form.destinationLocationId) return toast.error('Pick the loading point and the destination');
    if (!form.cargoTypeId) return toast.error('Pick the cargo type');
    if (form.containerSize !== 'LOOSE' && !form.containerNumber.trim()) return toast.error('Enter the container number');
    setSaving(true);
    try {
      await api.patch(`/fleet/cargo/shipments/${trip.id}/route-details`, {
        routeId: form.routeId || undefined, loadingLocationId: form.loadingLocationId, destinationLocationId: form.destinationLocationId,
        cargoTypeId: form.cargoTypeId, containerSize: form.containerSize, containerNumber: form.containerSize === 'LOOSE' ? undefined : form.containerNumber.trim(),
        direction: form.direction || undefined, shipmentNumber: form.shipmentNumber.trim(),
      }, { _silent: true });
      toast.success(`${form.shipmentNumber.trim().toUpperCase()}: route details added`);
      onSaved?.();
      onClose();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save the route details'); }
    finally { setSaving(false); }
  };

  const route = routes.find((r) => r.id === form.routeId) || null;
  const byId = (list, id) => list.find((x) => x.id === id) || null;
  return (
    <Dialog open={open} onClose={() => !saving && onClose()} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: '20px' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>Add route details · {trip?.shipmentNumber}</DialogTitle>
      <DialogContent dividers>
        <Alert severity="info" sx={{ borderRadius: '12px', mb: 2 }}>
          {trip?.vehicle?.registrationNumber || 'The truck'} is already allocated to <strong>{trip?.client?.name || 'the client'}</strong> from a booking. Add where it loads and goes — no need to create another trip.
        </Alert>
        <Grid container spacing={1.5}>
          <Grid item xs={12}>
            <TextField fullWidth size="small" required label="Shipment No." placeholder="e.g. SHP-2611-0042" value={form.shipmentNumber || ''} onChange={(e) => setForm((f) => ({ ...f, shipmentNumber: e.target.value.toUpperCase() }))}
              helperText={`The number in your other system${isAutoShipmentNumber(trip?.shipmentNumber) ? ` — replaces the temporary ${trip.shipmentNumber}` : ''}`} />
          </Grid>
          <Grid item xs={12}>
            <Autocomplete options={routes} value={route} onChange={(_e, v) => pickRoute(v)} getOptionLabel={(r) => r?.name || ''} isOptionEqualToValue={(a, b) => a.id === b.id}
              renderInput={(p) => <TextField {...p} size="small" label="Route (fills the places)" />} />
          </Grid>
          <Grid item xs={12} sm={6}>
            <Autocomplete options={loadingPoints} value={byId(loadingPoints, form.loadingLocationId)} onChange={(_e, v) => setForm((f) => ({ ...f, loadingLocationId: v?.id || '' }))}
              getOptionLabel={(l) => [l?.name, l?.country].filter(Boolean).join(', ')} isOptionEqualToValue={(a, b) => a.id === b.id}
              renderInput={(p) => <TextField {...p} size="small" label="Loading point" required />} />
          </Grid>
          <Grid item xs={12} sm={6}>
            <Autocomplete options={destinations} value={byId(destinations, form.destinationLocationId)} onChange={(_e, v) => setForm((f) => ({ ...f, destinationLocationId: v?.id || '' }))}
              getOptionLabel={(l) => [l?.name, l?.country].filter(Boolean).join(', ')} isOptionEqualToValue={(a, b) => a.id === b.id}
              renderInput={(p) => <TextField {...p} size="small" label="Destination" required />} />
          </Grid>
          <Grid item xs={12} sm={6}>
            <Autocomplete options={types} value={byId(types, form.cargoTypeId)} onChange={(_e, v) => setForm((f) => ({ ...f, cargoTypeId: v?.id || '' }))}
              getOptionLabel={(t) => t?.name || ''} isOptionEqualToValue={(a, b) => a.id === b.id}
              renderInput={(p) => <TextField {...p} size="small" label="Cargo type" required />} />
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth size="small" label="Cargo is" value={form.containerSize || 'LOOSE'} onChange={(e) => setForm((f) => ({ ...f, containerSize: e.target.value }))}>
              {CONTAINER_SIZES.map((z) => <MenuItem key={z} value={z}>{SIZE_LABEL[z] || z}</MenuItem>)}
            </TextField>
          </Grid>
          {form.containerSize && form.containerSize !== 'LOOSE' && (
            <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Container number" required value={form.containerNumber || ''} onChange={(e) => setForm((f) => ({ ...f, containerNumber: e.target.value }))} /></Grid>
          )}
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth size="small" label="Direction" value={form.direction || ''} onChange={(e) => setForm((f) => ({ ...f, direction: e.target.value }))}>
              <MenuItem value="">—</MenuItem>
              {DIRECTIONS.map((d) => <MenuItem key={d} value={d}>{DIRECTION_LABELS[d] || d}</MenuItem>)}
            </TextField>
          </Grid>
        </Grid>
        <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 1.5 }}>The rate is taken from Trip Setup → Rates once the route is known; no rate is fine.</Typography>
      </DialogContent>
      <DialogActions sx={{ px: 2.5, py: 1.5 }}>
        <Button onClick={onClose} disabled={saving} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={save} disabled={saving} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>{saving ? 'Saving…' : 'Save route details'}</Button>
      </DialogActions>
    </Dialog>
  );
}
