import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle,
  Divider, Grid, Stack, TextField, MenuItem, Typography,
} from '@mui/material';
import { api } from '../../../api/client.js';
import { useToast } from '../../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../../utils/fleetPermissions.js';
import ReasonDialog from '../../../components/common/ReasonDialog.jsx';
import CargoStatusChip from './CargoStatusChip.jsx';
import CargoMasterSelect from './CargoMasterSelect.jsx';
import {
  fmtDate, fmtDateInput, money, pretty, formatDirection, formatDays, normalizeMasterText,
} from './_shared.js';

function DetailRow({ label, value }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" fontWeight={700}>{label}</Typography>
      <Typography variant="body2" fontWeight={650}>{value ?? '—'}</Typography>
    </Box>
  );
}

function ReadOnlyShipmentPanel({ trip, loadingRec, offloadRec }) {
  if (!trip) return null;
  const durations = trip.durations || {};
  return (
    <Box sx={{ p: 2, borderRadius: 2, bgcolor: 'action.hover' }}>
      <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 1.5 }}>Shipment information (read-only)</Typography>
      <Grid container spacing={2}>
        <Grid item xs={6} sm={4}><DetailRow label="Shipment" value={trip.shipmentNumber || trip.number} /></Grid>
        <Grid item xs={6} sm={4}><DetailRow label="Project" value={trip.projectNumber} /></Grid>
        <Grid item xs={6} sm={4}><DetailRow label="Direction" value={formatDirection(trip.direction)} /></Grid>
        <Grid item xs={6} sm={4}><DetailRow label="Allocation date" value={fmtDate(trip.allocationDate)} /></Grid>
        <Grid item xs={6} sm={4}><DetailRow label="Loading date" value={fmtDate(loadingRec?.loadedAt)} /></Grid>
        <Grid item xs={6} sm={4}><DetailRow label="Transit start" value={fmtDate(trip.inTransitAt)} /></Grid>
        <Grid item xs={6} sm={4}><DetailRow label="Truck" value={trip.vehicle?.registrationNumber} /></Grid>
        <Grid item xs={6} sm={4}><DetailRow label="Trailer" value={trip.trailer?.registrationNumber} /></Grid>
        <Grid item xs={6} sm={4}><DetailRow label="Driver" value={trip.driver?.displayName} /></Grid>
        <Grid item xs={6} sm={4}><DetailRow label="Driver licence" value={[trip.driver?.licenceNumber, trip.driver?.licenceClass].filter(Boolean).join(' · ') || '—'} /></Grid>
        <Grid item xs={6} sm={4}><DetailRow label="Driver status" value={trip.driver?.opStatus} /></Grid>
        <Grid item xs={6} sm={4}><DetailRow label="Client" value={trip.client?.name} /></Grid>
        <Grid item xs={6} sm={4}><DetailRow label="Cargo" value={trip.cargoType?.name} /></Grid>
        <Grid item xs={6} sm={4}><DetailRow label="Loading point" value={trip.loadingLocation?.name || trip.loadingPoint} /></Grid>
        <Grid item xs={6} sm={4}><DetailRow label="Planned destination" value={trip.destinationLocation?.name || trip.offloadingPoint} /></Grid>
        <Grid item xs={6} sm={4}><DetailRow label="Container" value={`${trip.containerSize || '—'}${trip.containerNumber ? ` · ${trip.containerNumber}` : ''}`} /></Grid>
        <Grid item xs={6} sm={4}><DetailRow label="Loaded tonnage" value={loadingRec?.actualTonnage ?? trip.loadedTonnes ?? '—'} /></Grid>
        <Grid item xs={6} sm={4}><DetailRow label="Rate" value={trip.rate != null ? money(trip.rate, trip.currency || 'USD') : '—'} /></Grid>
        <Grid item xs={6} sm={4}><DetailRow label="Expected revenue" value={money(loadingRec?.expectedRevenue ?? trip.expectedRevenue, trip.currency || 'USD')} /></Grid>
        <Grid item xs={6} sm={4}><DetailRow label="Sub-contractor" value={trip.subContractor} /></Grid>
        {loadingRec?.remarks && <Grid item xs={12}><DetailRow label="Loading remarks" value={loadingRec.remarks} /></Grid>}
        {durations.waitingForLoadingDays != null && (
          <Grid item xs={6} sm={4}><DetailRow label="Allocation → loading" value={formatDays(durations.waitingForLoadingDays)} /></Grid>
        )}
      </Grid>
    </Box>
  );
}

export default function CargoShipmentDetail({
  open, shipmentId, onClose, onUpdated, locations = [], clients = [], defaultAction = null,
}) {
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  const [trip, setTrip] = useState(null);
  const [loading, setLoading] = useState(false);
  const [action, setAction] = useState(null);
  const [saving, setSaving] = useState(false);
  const [cancelAsk, setCancelAsk] = useState(false);
  const [form, setForm] = useState({});
  const [podFile, setPodFile] = useState(null);

  const load = async () => {
    if (!shipmentId) return;
    setLoading(true);
    try {
      const { data } = await api.get(`/fleet/cargo/shipments/${shipmentId}`);
      setTrip(data.data);
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not load shipment');
      onClose?.();
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && shipmentId) load();
    else { setTrip(null); setAction(null); setForm({}); setPodFile(null); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, shipmentId]);

  useEffect(() => {
    if (trip && defaultAction && open && !action) {
      if (defaultAction === 'offload' && ['LOADED', 'IN_TRANSIT'].includes(trip.status)) openAction('offload');
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip, defaultAction, open]);

  const refresh = () => { load(); onUpdated?.(); };

  const loadingRec = trip?.loadingRecords?.[0];
  const offloadRec = trip?.offloadingRecords?.[0];

  const offloadPreview = useMemo(() => {
    if (!trip || action !== 'offload') return null;
    const loaded = Number(loadingRec?.actualTonnage ?? trip.loadedTonnes ?? 0);
    const delivered = form.deliveredTonnage ? Number(form.deliveredTonnage) : null;
    if (!Number.isFinite(delivered)) return { loaded };
    const variance = loaded - delivered;
    const variancePct = loaded > 0 ? Math.abs(variance / loaded) * 100 : 0;
    const rate = Number(trip.rate || 0);
    const actualRevenue = trip.containerSize === 'LOOSE' ? rate * delivered : rate;
    return { loaded, delivered, variance, variancePct, actualRevenue };
  }, [trip, action, form.deliveredTonnage, loadingRec]);

  const openAction = (kind) => {
    setAction(kind);
    if (kind === 'load') setForm({ loadingDate: fmtDateInput(new Date()), actualTonnage: '', sealNumber: '', remarks: '' });
    if (kind === 'offload') {
      setForm({
        offloadedDate: fmtDateInput(new Date()),
        deliveredTonnage: '',
        offloadingLocationId: trip?.destinationLocationId || '',
        sealNumber: '',
        remarks: '',
      });
    }
    if (kind === 'detention') setForm({ detentionDays: '', ratePerDay: '', discountPercent: '0', remarks: '' });
    if (kind === 'patch') setForm({ projectNumber: trip?.projectNumber || '', subContractor: trip?.subContractor || '', comment: trip?.comment || '', reason: '' });
  };

  const submitAction = async () => {
    if (!trip) return;
    setSaving(true);
    try {
      if (action === 'load') {
        await api.post(`/fleet/cargo/shipments/${trip.id}/load`, {
          loadingDate: form.loadingDate ? new Date(form.loadingDate).toISOString() : undefined,
          actualTonnage: form.actualTonnage ? Number(form.actualTonnage) : undefined,
          sealNumber: form.sealNumber || undefined,
          remarks: form.remarks || undefined,
        }, { _silent: true });
        toast.success('Loading recorded');
      } else if (action === 'transit') {
        await api.post(`/fleet/cargo/shipments/${trip.id}/start-transit`, { reason: form.reason || undefined }, { _silent: true });
        toast.success('Shipment in transit');
      } else if (action === 'offload') {
        let podKey;
        if (podFile) {
          const body = new FormData();
          body.append('file', podFile);
          const { data: up } = await api.post('/fleet/uploads', body, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
          podKey = up.data.key;
        }
        await api.post(`/fleet/cargo/shipments/${trip.id}/offload`, {
          offloadedDate: form.offloadedDate ? new Date(form.offloadedDate).toISOString() : undefined,
          deliveredTonnage: form.deliveredTonnage ? Number(form.deliveredTonnage) : undefined,
          offloadingLocationId: form.offloadingLocationId || undefined,
          podKey,
          remarks: form.remarks || undefined,
        }, { _silent: true });
        toast.success('Offloading recorded');
      } else if (action === 'detention') {
        await api.post(`/fleet/cargo/shipments/${trip.id}/detention`, {
          detentionDays: Number(form.detentionDays),
          ratePerDay: Number(form.ratePerDay),
          discountPercent: Number(form.discountPercent || 0),
          remarks: form.remarks || undefined,
        }, { _silent: true });
        toast.success('Detention saved');
      } else if (action === 'close') {
        await api.post(`/fleet/cargo/shipments/${trip.id}/close`, { reason: form.reason || undefined }, { _silent: true });
        toast.success('Shipment closed');
      } else if (action === 'pod') {
        if (!podFile) throw new Error('Select a POD file');
        const body = new FormData();
        body.append('file', podFile);
        const { data: up } = await api.post('/fleet/uploads', body, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
        await api.post(`/fleet/cargo/shipments/${trip.id}/pod`, { podKey: up.data.key }, { _silent: true });
        toast.success('POD uploaded');
      } else if (action === 'patch') {
        await api.patch(`/fleet/cargo/shipments/${trip.id}`, {
          projectNumber: form.projectNumber || null,
          subContractor: form.subContractor ? normalizeMasterText(form.subContractor) : null,
          comment: form.comment || null,
          reason: trip.status === 'CLOSED' ? form.reason : undefined,
        }, { _silent: true });
        toast.success('Shipment updated');
      }
      setAction(null);
      setPodFile(null);
      refresh();
    } catch (e) {
      toast.error(e.response?.data?.message || e.message || 'Action failed');
    } finally {
      setSaving(false);
    }
  };

  const confirmCancel = async (reason) => {
    setSaving(true);
    try {
      await api.post(`/fleet/cargo/shipments/${trip.id}/cancel`, { reason }, { _silent: true });
      toast.success('Shipment cancelled');
      setCancelAsk(false);
      refresh();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not cancel');
    } finally {
      setSaving(false);
    }
  };

  const closed = trip?.status === 'CLOSED';
  const cancelled = trip?.status === 'CANCELLED';
  const offloadingPoints = locations.filter((l) => l.isActive !== false && ['OFFLOADING_POINT', 'BOTH'].includes(l.type || 'BOTH'));

  return (
    <>
      <Dialog open={open} onClose={() => !saving && onClose?.()} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>
          {trip ? (trip.shipmentNumber || trip.number) : 'Shipment'}
          {trip && <Box component="span" sx={{ ml: 1.5 }}><CargoStatusChip status={trip.status} /></Box>}
        </DialogTitle>
        <DialogContent dividers>
          {loading && !trip && <Typography color="text.secondary">Loading…</Typography>}
          {trip && (
            <Stack spacing={2}>
              {trip.reviewRequired && <Alert severity="warning">Review required: {trip.reviewReason || 'Variance threshold exceeded'}</Alert>}
              <ReadOnlyShipmentPanel trip={trip} loadingRec={loadingRec} offloadRec={offloadRec} />

              {trip.durations && (
                <Grid container spacing={2}>
                  {trip.durations.loadingToOffloadingDays != null && (
                    <Grid item xs={6} sm={4}><DetailRow label="Loading → offloading" value={formatDays(trip.durations.loadingToOffloadingDays)} /></Grid>
                  )}
                  {trip.durations.transitDays != null && (
                    <Grid item xs={6} sm={4}><DetailRow label="Transit duration" value={formatDays(trip.durations.transitDays)} /></Grid>
                  )}
                  <Grid item xs={6} sm={4}><DetailRow label="Actual revenue" value={money(trip.actualRevenue, trip.currency || 'USD')} /></Grid>
                  <Grid item xs={6} sm={4}><DetailRow label="Delivered tonnage" value={offloadRec?.offloadedTonnes ?? trip.offloadedTonnes ?? '—'} /></Grid>
                  <Grid item xs={6} sm={4}><DetailRow label="POD" value={pretty(trip.podStatus) || '—'} /></Grid>
                </Grid>
              )}

              {trip.detention && (
                <>
                  <Divider />
                  <Typography variant="subtitle2" fontWeight={800}>Detention</Typography>
                  <Typography variant="body2">
                    {trip.detention.detentionDays} days × {money(trip.detention.ratePerDay, trip.detention.currency)} = {money(trip.detention.amountAfterDiscount, trip.detention.currency)}
                  </Typography>
                </>
              )}

              {!cancelled && !closed && (
                <>
                  <Divider />
                  <Stack direction="row" flexWrap="wrap" gap={1}>
                    {trip.status === 'ALLOCATED' && can('fleet.cargo.loading.all') && <Button size="small" variant="contained" onClick={() => openAction('load')}>Record loading</Button>}
                    {trip.status === 'LOADED' && can('fleet.cargo.transit') && <Button size="small" variant="contained" onClick={() => { setAction('transit'); setForm({ reason: '' }); }}>Start transit</Button>}
                    {['LOADED', 'IN_TRANSIT'].includes(trip.status) && can('fleet.cargo.offloading.all') && <Button size="small" variant="contained" color="success" onClick={() => openAction('offload')}>Record offloading</Button>}
                    {can('fleet.cargo.detention') && ['LOADED', 'IN_TRANSIT', 'OFFLOADED'].includes(trip.status) && <Button size="small" variant="outlined" onClick={() => openAction('detention')}>Detention</Button>}
                    {trip.status === 'OFFLOADED' && can('fleet.cargo.close') && <Button size="small" variant="contained" onClick={() => { setAction('close'); setForm({ reason: '' }); }}>Close shipment</Button>}
                    {['ALLOCATED', 'LOADED'].includes(trip.status) && can('fleet.cargo.cancel') && <Button size="small" color="error" onClick={() => setCancelAsk(true)}>Cancel</Button>}
                    {can('fleet.cargo.pod') && trip.podStatus !== 'UPLOADED' && ['OFFLOADED', 'CLOSED'].includes(trip.status) && <Button size="small" variant="outlined" onClick={() => { setAction('pod'); setPodFile(null); }}>Upload POD</Button>}
                    {(can('fleet.cargo.allocate') || (closed && can('fleet.cargo.edit.closed'))) && (
                      <Button size="small" variant="text" onClick={() => openAction('patch')}>Edit details</Button>
                    )}
                  </Stack>
                </>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
      </Dialog>

      <Dialog open={!!action} onClose={() => !saving && setAction(null)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
        <DialogTitle sx={{ fontWeight: 850 }}>{pretty(action)}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ pt: 0.5 }}>
            {action === 'offload' && trip && <ReadOnlyShipmentPanel trip={trip} loadingRec={loadingRec} offloadRec={offloadRec} />}

            {action === 'load' && (
              <>
                <TextField label="Loading date/time" type="datetime-local" value={form.loadingDate} onChange={(e) => setForm({ ...form, loadingDate: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth />
                {trip?.containerSize === 'LOOSE' && <TextField label="Actual tonnage (MT)" type="number" value={form.actualTonnage} onChange={(e) => setForm({ ...form, actualTonnage: e.target.value })} fullWidth required />}
                <TextField label="Seal number" value={form.sealNumber} onChange={(e) => setForm({ ...form, sealNumber: e.target.value })} fullWidth />
                <TextField label="Remarks" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} fullWidth multiline rows={2} />
              </>
            )}
            {action === 'transit' && <TextField label="Note (optional)" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} fullWidth multiline rows={2} />}
            {action === 'offload' && (
              <>
                <Typography variant="subtitle2" fontWeight={800}>Delivery information</Typography>
                <TextField label="Offloaded date/time" type="datetime-local" value={form.offloadedDate} onChange={(e) => setForm({ ...form, offloadedDate: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth required />
                {trip?.containerSize === 'LOOSE' && <TextField label="Delivered tonnage (MT)" type="number" value={form.deliveredTonnage} onChange={(e) => setForm({ ...form, deliveredTonnage: e.target.value })} fullWidth required />}
                <CargoMasterSelect
                  label="Actual offloading point"
                  options={offloadingPoints}
                  value={form.offloadingLocationId}
                  onChange={(id) => setForm({ ...form, offloadingLocationId: id })}
                  getOptionSecondary={(l) => (l.id === trip?.destinationLocationId ? 'Planned destination' : l.country)}
                  searchFields={['country']}
                />
                <TextField label="Receiving / seal info" value={form.sealNumber} onChange={(e) => setForm({ ...form, sealNumber: e.target.value })} fullWidth />
                <Button variant="outlined" component="label">{podFile ? podFile.name : 'Attach POD (optional)'}<input hidden type="file" accept="image/*,application/pdf" onChange={(e) => setPodFile(e.target.files?.[0] || null)} /></Button>
                <TextField label="Offloading remarks" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} fullWidth multiline rows={2} />
                {offloadPreview?.delivered != null && (
                  <Alert severity={offloadPreview.variance > 0.5 || offloadPreview.variancePct > 2 ? 'warning' : 'info'}>
                    Loaded {offloadPreview.loaded} MT → Delivered {offloadPreview.delivered} MT
                    · Variance {offloadPreview.variance.toFixed(2)} MT ({offloadPreview.variancePct.toFixed(2)}%)
                    · Actual revenue {money(offloadPreview.actualRevenue, trip.currency || 'USD')}
                  </Alert>
                )}
              </>
            )}
            {action === 'detention' && (
              <>
                <TextField label="Detention days" type="number" value={form.detentionDays} onChange={(e) => setForm({ ...form, detentionDays: e.target.value })} fullWidth required />
                <TextField label="Rate per day" type="number" value={form.ratePerDay} onChange={(e) => setForm({ ...form, ratePerDay: e.target.value })} fullWidth required />
                <TextField label="Discount %" type="number" value={form.discountPercent} onChange={(e) => setForm({ ...form, discountPercent: e.target.value })} fullWidth />
                <TextField label="Remarks" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} fullWidth multiline rows={2} />
              </>
            )}
            {action === 'close' && <TextField label="Closing note (optional)" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} fullWidth multiline rows={2} />}
            {action === 'pod' && <Button variant="outlined" component="label">{podFile ? podFile.name : 'Select POD file'}<input hidden type="file" accept="image/*,application/pdf" onChange={(e) => setPodFile(e.target.files?.[0] || null)} /></Button>}
            {action === 'patch' && (
              <>
                <TextField label="Project number" value={form.projectNumber} onChange={(e) => setForm({ ...form, projectNumber: e.target.value })} fullWidth />
                <TextField label="Sub-contractor" value={form.subContractor} onChange={(e) => setForm({ ...form, subContractor: e.target.value })} onBlur={(e) => setForm({ ...form, subContractor: normalizeMasterText(e.target.value) })} fullWidth />
                <TextField label="Comment" value={form.comment} onChange={(e) => setForm({ ...form, comment: e.target.value })} fullWidth multiline rows={2} />
                {trip?.status === 'CLOSED' && <TextField label="Reason for edit" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} fullWidth required />}
              </>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAction(null)} disabled={saving}>Cancel</Button>
          <Button variant="contained" onClick={submitAction} disabled={saving}>{saving ? 'Saving…' : 'Confirm'}</Button>
        </DialogActions>
      </Dialog>

      <ReasonDialog
        open={cancelAsk}
        title="Cancel shipment"
        description="This cannot be undone. The truck, trailer and driver will become available again."
        confirmLabel="Cancel shipment"
        onCancel={() => setCancelAsk(false)}
        onConfirm={confirmCancel}
        loading={saving}
      />
    </>
  );
}
