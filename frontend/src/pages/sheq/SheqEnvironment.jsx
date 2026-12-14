import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Button, Card, Chip, DialogContent, Grid, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import AddIcon from '@mui/icons-material/AddOutlined';
import WaterDropIcon from '@mui/icons-material/WaterDropOutlined';
import RecyclingIcon from '@mui/icons-material/RecyclingOutlined';
import EnergySavingsLeafIcon from '@mui/icons-material/EnergySavingsLeafOutlined';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { SheqShell, SheqMiniCard, SheqQueueTabs, SheqDeskTable, sheqChipSx, sheqActionBtnSx, sheqDialogTitleSx } from './_ui.jsx';

const ENV_TYPES = ['SPILL', 'LEAK', 'EMISSION', 'WATER_CONTAMINATION', 'SOIL_CONTAMINATION', 'NOISE', 'WASTE_NONCONFORMITY', 'RESOURCE_WASTE', 'OTHER'];
const WASTE_TYPES = ['USED_OIL', 'OIL_FILTER', 'BATTERY', 'TYRE', 'CONTAMINATED_MATERIAL', 'SCRAP_METAL', 'PLASTIC', 'GENERAL', 'HAZARDOUS', 'OTHER'];
const statusChip = (s) => ({ CLOSED: 'success', REMEDIATION_REQUIRED: 'error', AWAITING_VERIFICATION: 'warning' }[s] || 'info');
const sevChip = (s) => ({ CRITICAL: 'error', SERIOUS: 'warning' }[s] || 'default');

export default function SheqEnvironment() {
  const { toast } = useToast();
  const [tab, setTab] = useState('events');
  const [events, setEvents] = useState([]);
  const [waste, setWaste] = useState([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ type: 'SPILL', severity: 'MODERATE', location: '', occurredAt: '', substance: '', estimatedQuantity: '', quantityUnit: 'litres', immediateContainment: '', environmentalImpact: '' });

  const load = useCallback(async () => {
    const [e, w] = await Promise.all([
      api.get('/sheq/environment/events').catch(() => ({ data: { data: [] } })),
      api.get('/sheq/environment/waste').catch(() => ({ data: { data: [] } })),
    ]);
    setEvents(e.data.data || []);
    setWaste(w.data.data || []);
  }, []);
  useEffect(() => { load(); }, [load]);

  const k = useMemo(() => ({
    open: events.filter((x) => x.status !== 'CLOSED').length,
    critical: events.filter((x) => ['SERIOUS', 'CRITICAL'].includes(x.severity) && x.status !== 'CLOSED').length,
    waste: waste.length,
    usedOil: waste.filter((x) => x.wasteType === 'USED_OIL').reduce((a, b) => a + Number(b.quantity || 0), 0),
  }), [events, waste]);

  const saveEvent = async () => {
    try { await api.post('/sheq/environment/events', form, { _silent: true }); toast.success('Event recorded'); setOpen(false); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not save'); }
  };
  const saveWaste = async () => {
    try { await api.post('/sheq/environment/waste', form, { _silent: true }); toast.success('Waste recorded'); setOpen(false); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not save'); }
  };
  const update = async (r, status) => {
    try { await api.patch(`/sheq/environment/events/${r.id}`, { status }, { _silent: true }); toast.success(`${r.eventNumber} → ${pretty(status)}`); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Update failed'); }
  };

  const tabs = [
    { key: 'events', label: 'Events', count: events.length },
    { key: 'waste', label: 'Waste Register', count: waste.length },
  ];

  const eventActions = (r) => (
    <Stack direction="row" spacing={0.35} justifyContent="flex-end" flexWrap="nowrap">
      {r.status === 'REPORTED' && <Button size="small" variant="outlined" onClick={() => update(r, 'CONTAINED')} sx={sheqActionBtnSx}>Contained</Button>}
      {r.status !== 'CLOSED' && <Button size="small" variant="outlined" onClick={() => update(r, 'AWAITING_VERIFICATION')} sx={sheqActionBtnSx}>Verify</Button>}
      {r.status === 'AWAITING_VERIFICATION' && <Button size="small" variant="contained" disableElevation color="success" onClick={() => update(r, 'CLOSED')} sx={sheqActionBtnSx}>Close</Button>}
    </Stack>
  );

  return (
    <SheqShell
      icon={EnergySavingsLeafIcon}
      title="Environment"
      action={<Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setOpen(true)}>{tab === 'events' ? 'New Event' : 'New Waste'}</Button>}
    >
      <Grid container spacing={1.25} sx={{ mb: 1.5 }}>
        <Grid item xs={6} md={3}><SheqMiniCard label="Open Events" value={k.open} icon={WaterDropIcon} color={k.open ? 'warning' : 'success'} alert={!!k.open} /></Grid>
        <Grid item xs={6} md={3}><SheqMiniCard label="Serious / Critical" value={k.critical} icon={WaterDropIcon} color="error" alert={!!k.critical} /></Grid>
        <Grid item xs={6} md={3}><SheqMiniCard label="Waste Movements" value={k.waste} icon={RecyclingIcon} color="success" /></Grid>
        <Grid item xs={6} md={3}><SheqMiniCard label="Used Oil" value={`${k.usedOil.toLocaleString()}`} icon={RecyclingIcon} color="info" sub="kg/L" /></Grid>
      </Grid>

      <Card sx={{ overflow: 'hidden', borderRadius: 2 }}>
        <SheqQueueTabs tabs={tabs} value={tab} onChange={setTab} />

        {tab === 'events' && (
          !events.length ? <Box sx={{ p: 3 }}><EmptyState title="No events" subtitle="" /></Box> : (
            <SheqDeskTable
              headers={['Event', 'Type', 'Severity', 'Location', 'Substance', 'Containment', 'Status', 'Actions']}
              columnWidths={['11%', '9%', '9%', '11%', '12%', '18%', '10%', '14%']}
              rows={events}
              maxHeight={560}
              renderRow={(r) => [
                <Box sx={{ minWidth: 0 }}><Typography variant="body2" fontWeight={800} noWrap sx={{ fontSize: 13 }}>{r.eventNumber}</Typography><Typography variant="caption" color="text.secondary" noWrap display="block">{r.occurredAt ? new Date(r.occurredAt).toLocaleString() : '—'}</Typography></Box>,
                <Typography variant="caption">{pretty(r.type)}</Typography>,
                <Chip size="small" label={r.severity} sx={sheqChipSx(sevChip(r.severity))} />,
                <Typography variant="caption" noWrap display="block">{r.location || '—'}</Typography>,
                <Typography variant="caption" noWrap display="block">{r.substance || '—'}{r.estimatedQuantity != null ? ` · ${r.estimatedQuantity} ${r.quantityUnit || ''}` : ''}</Typography>,
                <Typography variant="caption" noWrap display="block">{r.immediateContainment || '—'}</Typography>,
                <Chip size="small" label={pretty(r.status)} sx={sheqChipSx(statusChip(r.status))} />,
                eventActions(r),
              ]}
            />
          )
        )}

        {tab === 'waste' && (
          !waste.length ? <Box sx={{ p: 3 }}><EmptyState title="No waste records" subtitle="" /></Box> : (
            <SheqDeskTable
              headers={['Movement', 'Type', 'Qty', 'Source', 'Storage', 'Disposal', 'Manifest', 'Date']}
              columnWidths={['11%', '12%', '9%', '12%', '12%', '14%', '12%', '10%']}
              rows={waste}
              maxHeight={560}
              renderRow={(r) => [
                <Typography variant="body2" fontWeight={800} sx={{ fontSize: 13 }}>{r.movementNumber}</Typography>,
                <Typography variant="caption">{pretty(r.wasteType)}</Typography>,
                <Typography variant="caption">{r.quantity} {r.unit}</Typography>,
                <Typography variant="caption" noWrap display="block">{r.sourceLocation || '—'}</Typography>,
                <Typography variant="caption" noWrap display="block">{r.storageLocation || '—'}</Typography>,
                <Typography variant="caption" noWrap display="block">{r.disposalMethod || r.receiver || '—'}</Typography>,
                <Typography variant="caption">{r.manifestRef || '—'}</Typography>,
                <Typography variant="caption">{r.disposalDate ? new Date(r.disposalDate).toLocaleDateString() : '—'}</Typography>,
              ]}
            />
          )
        )}
      </Card>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="md" PaperProps={{ sx: { borderRadius: 2 } }}>
        <DialogTitle sx={sheqDialogTitleSx}>{tab === 'events' ? 'New Event' : 'New Waste Movement'}</DialogTitle>
        <DialogContent dividers>
          {tab === 'events' ? (
            <Grid container spacing={2} sx={{ pt: 0.5 }}>
              <Grid item xs={12} sm={4}><TextField select fullWidth size="small" label="Type" value={form.type || 'SPILL'} onChange={(e) => setForm({ ...form, type: e.target.value })}>{ENV_TYPES.map((v) => <MenuItem key={v} value={v}>{pretty(v)}</MenuItem>)}</TextField></Grid>
              <Grid item xs={12} sm={4}><TextField select fullWidth size="small" label="Severity" value={form.severity || 'MODERATE'} onChange={(e) => setForm({ ...form, severity: e.target.value })}>{['MINOR', 'MODERATE', 'SERIOUS', 'CRITICAL'].map((v) => <MenuItem key={v} value={v}>{v}</MenuItem>)}</TextField></Grid>
              <Grid item xs={12} sm={4}><TextField fullWidth size="small" type="datetime-local" InputLabelProps={{ shrink: true }} label="Occurred" value={form.occurredAt || ''} onChange={(e) => setForm({ ...form, occurredAt: e.target.value })} /></Grid>
              <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Location" value={form.location || ''} onChange={(e) => setForm({ ...form, location: e.target.value })} /></Grid>
              <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Substance" value={form.substance || ''} onChange={(e) => setForm({ ...form, substance: e.target.value })} /></Grid>
              <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="number" label="Quantity" value={form.estimatedQuantity || ''} onChange={(e) => setForm({ ...form, estimatedQuantity: e.target.value })} /></Grid>
              <Grid item xs={6} sm={3}><TextField fullWidth size="small" label="Unit" value={form.quantityUnit || ''} onChange={(e) => setForm({ ...form, quantityUnit: e.target.value })} /></Grid>
              <Grid item xs={12} sm={6}><TextField fullWidth size="small" multiline minRows={2} label="Containment" value={form.immediateContainment || ''} onChange={(e) => setForm({ ...form, immediateContainment: e.target.value })} /></Grid>
              <Grid item xs={12}><TextField fullWidth size="small" multiline minRows={2} label="Impact" value={form.environmentalImpact || ''} onChange={(e) => setForm({ ...form, environmentalImpact: e.target.value })} /></Grid>
            </Grid>
          ) : (
            <Grid container spacing={2} sx={{ pt: 0.5 }}>
              <Grid item xs={12} sm={4}><TextField select fullWidth size="small" label="Waste type" value={form.wasteType || 'USED_OIL'} onChange={(e) => setForm({ ...form, wasteType: e.target.value })}>{WASTE_TYPES.map((v) => <MenuItem key={v} value={v}>{pretty(v)}</MenuItem>)}</TextField></Grid>
              <Grid item xs={6} sm={4}><TextField fullWidth size="small" type="number" label="Quantity" value={form.quantity || ''} onChange={(e) => setForm({ ...form, quantity: e.target.value })} /></Grid>
              <Grid item xs={6} sm={4}><TextField fullWidth size="small" label="Unit" value={form.unit || 'kg'} onChange={(e) => setForm({ ...form, unit: e.target.value })} /></Grid>
              <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Source" value={form.sourceLocation || ''} onChange={(e) => setForm({ ...form, sourceLocation: e.target.value })} /></Grid>
              <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Storage" value={form.storageLocation || ''} onChange={(e) => setForm({ ...form, storageLocation: e.target.value })} /></Grid>
              <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Disposal / receiver" value={form.disposalMethod || ''} onChange={(e) => setForm({ ...form, disposalMethod: e.target.value })} /></Grid>
              <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Manifest ref" value={form.manifestRef || ''} onChange={(e) => setForm({ ...form, manifestRef: e.target.value })} /></Grid>
              <Grid item xs={12} sm={6}><TextField fullWidth size="small" type="date" InputLabelProps={{ shrink: true }} label="Disposal date" value={form.disposalDate || ''} onChange={(e) => setForm({ ...form, disposalDate: e.target.value })} /></Grid>
              <Grid item xs={12}><TextField fullWidth size="small" multiline minRows={2} label="Description" value={form.description || ''} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Grid>
            </Grid>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 2, py: 1 }}><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="contained" disableElevation onClick={tab === 'events' ? saveEvent : saveWaste}>Save</Button></DialogActions>
      </Dialog>
    </SheqShell>
  );
}
