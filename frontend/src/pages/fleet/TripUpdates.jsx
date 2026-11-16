import { useEffect, useState, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import {
  Box, Card, CardContent, Button, Stack, TextField, MenuItem, Dialog, DialogTitle, DialogContent, DialogActions,
  Grid, Chip, Typography, Stepper, Step, StepLabel, StepContent, Switch, FormControlLabel, Divider, Avatar, Alert,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import UploadFileIcon from '@mui/icons-material/UploadFileOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import RecordVoiceOverIcon from '@mui/icons-material/RecordVoiceOverOutlined';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useI18n } from '../../context/I18nContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import OperationalThread from '../../components/operations/OperationalThread.jsx';
import TripMilestones from '../../components/fleet/TripMilestones.jsx';
import { fleetDriverCode, fleetDriverText } from '../../i18n/fleetDriverCopy.js';
import { pageSx, PageHero } from './_ui.jsx';

const DAILY_STATUSES = ['PREPARING_DEPARTURE', 'LOADING', 'LOADED', 'STARTED_JOURNEY', 'AT_CHECKPOINT', 'AT_REFUELLING', 'BORDER_ARRIVAL', 'BORDER_EXIT', 'DELAYED', 'BREAKDOWN', 'WAITING_CLIENT', 'ARRIVED', 'ARRIVED_OFFLOADING_SITE', 'OFFLOADING', 'DELIVERY_COMPLETED', 'RETURNING', 'TRIP_COMPLETED'];
const CONDITIONS = ['GOOD', 'ATTENTION', 'CRITICAL'];
const prettyLoad = (v) => String(v || '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const emptyForm = {
  status: 'PREPARING_DEPARTURE', loadState: 'UNKNOWN', loadedTonnes: '', offloadedTonnes: '', currentLocation: '', currentRegion: '', routePoint: '', odometer: '', fuelLevel: '',
  delayStatus: false, delayReason: '', breakdownStatus: false, roadCondition: '', securityConcern: '', remarks: '',
  tyreCondition: 'GOOD', engineCondition: 'GOOD', engineOilLevel: 'GOOD', coolantLevel: 'GOOD', brakeCondition: 'GOOD',
  lightsCondition: 'GOOD', batteryCondition: 'GOOD', mirrorsCondition: 'GOOD', hornCondition: 'GOOD',
  fireExtinguisherPresent: true, warningTrianglePresent: true, firstAidKitPresent: true, checkPassed: true, checkNotes: '',
  photoKey: '', proofOfDeliveryKey: '', photoName: '', podName: '',
};

export default function TripUpdates() {
  const { id: tripId } = useParams();
  const { toast } = useToast();
  const { lang, t, tDaily } = useI18n();
  const L = (text) => fleetDriverText(lang, text);
  const C = (code) => fleetDriverCode(lang, code, prettyLoad(code));
  const { can } = useFleetPermissions();
  const [rows, setRows] = useState([]);
  const [trip, setTrip] = useState(null);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(false);
  const [onBehalf, setOnBehalf] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const canOnBehalf = can('fleet.tc.trip.update_on_behalf') || (can('fleet.trip.update') && !can('fleet.driver.trip.update'));
  const availableStatuses = DAILY_STATUSES;
  const canCloseTrip = ['OFFLOADING', 'OFFLOADED', 'DELIVERED', 'RETURN_JOURNEY'].includes(trip?.status);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [updates, detail] = await Promise.all([api.get(`/fleet/trips/${tripId}/updates`), api.get(`/fleet/trips/${tripId}`).catch(() => ({ data: { data: null } }))]);
      setRows(updates.data.data || []); setTrip(detail.data.data);
    } catch { setRows([]); } finally { setLoading(false); }
  }, [tripId]);
  useEffect(() => { load(); }, [load]);

  const upload = async (file, field, nameField) => {
    if (!file) return;
    setUploading(true);
    try {
      const data = new FormData(); data.append('file', file);
      const response = await api.post('/fleet/uploads', data, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      setForm((current) => ({ ...current, [field]: response.data.data.key, [nameField]: file.name }));
      toast.success(`${file.name} ${L('uploaded')}`);
    } catch (e) { toast.error(e.response?.data?.message || L('Upload failed')); } finally { setUploading(false); }
  };

  const submit = async () => {
    if (onBehalf && !form.onBehalfReason) return toast.error(L('A reason is required when submitting on behalf of a driver'));
    if (form.status === 'STARTED_JOURNEY') {
      const tonnes = Number(form.loadedTonnes);
      if (!Number.isFinite(tonnes) || tonnes <= 0) return toast.error(L('Loaded tonnes is required when starting the journey'));
      if (tonnes > 200) return toast.error(L('Enter the load in tonnes, not kilograms'));
    }
    if (['OFFLOADING', 'DELIVERY_COMPLETED'].includes(form.status)) {
      const tonnes = Number(form.offloadedTonnes || trip?.offloadedTonnes);
      if (!Number.isFinite(tonnes) || tonnes <= 0) return toast.error(L('Offloaded tonnes is required when offloading'));
      if (tonnes > 200) return toast.error(L('Enter the load in tonnes, not kilograms'));
    }
    if (['DELIVERY_COMPLETED', 'TRIP_COMPLETED'].includes(form.status) && !form.proofOfDeliveryKey) return toast.error(L('Upload Proof of Delivery before submitting this status'));
    setSaving(true);
    try {
      const url = onBehalf ? `/fleet/trips/${tripId}/updates/on-behalf` : `/fleet/trips/${tripId}/updates`;
      const payload = { ...form, odometer: form.odometer ? Number(form.odometer) : undefined, fuelLevel: form.fuelLevel ? Number(form.fuelLevel) : undefined, loadedTonnes: form.status === 'STARTED_JOURNEY' ? Number(form.loadedTonnes) : undefined, offloadedTonnes: ['OFFLOADING','DELIVERY_COMPLETED'].includes(form.status) ? Number(form.offloadedTonnes || trip?.offloadedTonnes) : undefined };
      delete payload.photoName; delete payload.podName;
      await api.post(url, payload, { _silent: true });
      toast.success(L('Daily update saved and shared with Fleet, SHEQ and Workshop where applicable'));
      setDialog(false); setForm(emptyForm); setOnBehalf(false); load();
    } catch (e) { toast.error(e.response?.data?.message || t('fleet.msg.error', 'Error')); } finally { setSaving(false); }
  };

  const conditionField = (label, key) => <Grid item xs={12} sm={6} md={4}><TextField select fullWidth size="small" label={label} value={form[key]} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value, checkPassed: e.target.value === 'CRITICAL' ? false : f.checkPassed }))}>{CONDITIONS.map((value) => <MenuItem key={value} value={value}>{C(value)}</MenuItem>)}</TextField></Grid>;

  return <Box sx={{ ...pageSx,  maxWidth: 1000, mx: 'auto' }}>
    <PageHero title={L('Daily Truck Check and Journey Update')} subtitle={trip ? `${trip.number} · ${trip.origin || '—'} → ${trip.destination || '—'}` : L('Driver daily updates')} action={<Button size="large" variant="contained" startIcon={<AddIcon />} onClick={() => { setForm(emptyForm); setOnBehalf(false); setDialog(true); }}>{L('Add update')}</Button>} />
    {canCloseTrip && <Alert severity="info" sx={{ mb: 2 }} action={<Button disabled={saving} onClick={() => {
      const pod = rows.find((r) => r.proofOfDeliveryKey || r.documentKey);
      setForm({ ...emptyForm, status: 'TRIP_COMPLETED', proofOfDeliveryKey: pod?.proofOfDeliveryKey || pod?.documentKey || '', podName: pod ? 'Saved Proof of Delivery' : '' });
      setOnBehalf(canOnBehalf); setDialog(true);
    }}>Close trip</Button>}>After delivery is recorded, close this trip to release the truck for its next assignment. Required post-trip inspection still applies.</Alert>}
    <Card sx={{ mb: 2 }}><CardContent>
      <Typography sx={{ fontSize: 15, fontWeight: 850, mb: 1 }}>{L('Trip dates')}</Typography>
      <TripMilestones tripId={tripId} onChanged={load} />
    </CardContent></Card>
    <Card><CardContent>
      {loading ? <Typography color="text.secondary">{L('Loading…')}</Typography> : !rows.length ? <EmptyState title={L('No updates yet')} subtitle={L('The driver’s check-up and journey timeline will appear here.')} /> : <Stepper orientation="vertical" nonLinear activeStep={-1}>
        {rows.map((update) => <Step key={update.id} active expanded>
          <StepLabel optional={<Typography variant="caption" color="text.secondary">{new Date(update.updateDate).toLocaleString(lang === 'sw' ? 'sw-TZ' : undefined)}</Typography>} StepIconComponent={() => <Avatar sx={{ width: 30, height: 30, bgcolor: update.breakdownStatus || update.checkPassed === false ? 'error.main' : update.delayStatus ? 'warning.main' : 'primary.main' }}><Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: '#fff' }} /></Avatar>}>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap"><Typography fontWeight={700}>{tDaily(update.status)}</Typography>{update.onBehalfOfDriver && <Chip size="small" color="warning" icon={<RecordVoiceOverIcon />} label={L('On behalf')} />}{update.checkPassed === false && <Chip size="small" color="error" label={L('Check failed')} />}{update.proofOfDeliveryKey && <Chip size="small" color="success" label={L('POD uploaded')} />}</Stack>
          </StepLabel>
          <StepContent><Stack spacing={0.4} sx={{ pb: 1 }}>
            {update.currentLocation && <Typography variant="body2">📍 {update.currentLocation}{update.currentRegion ? `, ${update.currentRegion}` : ''}</Typography>}
            {update.routePoint && <Typography variant="body2">{L('Route point')}: {update.routePoint}</Typography>}
            {update.odometer != null && <Typography variant="body2">{L('Odometer')}: {Number(update.odometer).toLocaleString()} km</Typography>}
            {update.fuelLevel != null && <Typography variant="body2">{L('Fuel remaining')}: {update.fuelLevel} L</Typography>}
            {update.loadedTonnes != null && <Typography variant="body2" fontWeight={750}>{L('Loaded tonnes')}: {Number(update.loadedTonnes).toLocaleString()} t</Typography>}
            {update.offloadedTonnes != null && <Typography variant="body2" fontWeight={750}>{L('Offloaded tonnes')}: {Number(update.offloadedTonnes).toLocaleString()} t{trip?.loadedTonnes != null ? ` · ${L('Difference')}: ${(Number(trip.loadedTonnes)-Number(update.offloadedTonnes)).toFixed(2)} t` : ''}</Typography>}
            {update.loadState && update.loadState !== 'UNKNOWN' && <Typography variant="body2">{L('Load state')}: {C(update.loadState)}</Typography>}
            {(update.tyreCondition || update.engineCondition || update.brakeCondition) && <Typography variant="body2">{L('Tyres')}: {C(update.tyreCondition)} · {L('Engine')}: {C(update.engineCondition)} · {L('Brakes')}: {C(update.brakeCondition)} · {L('Oil')}: {C(update.engineOilLevel)}</Typography>}
            {update.delayStatus && <Typography variant="body2" color="warning.main">{L('Delayed')}: {update.delayReason || L('No reason entered')}</Typography>}
            {update.breakdownStatus && <Typography variant="body2" color="error.main">{L('Breakdown reported to Workshop')}</Typography>}
            {(update.checkNotes || update.remarks) && <Typography variant="body2" color="text.secondary">{update.checkNotes || update.remarks}</Typography>}
            <Typography variant="caption" color="text.disabled">{update.onBehalfOfDriver ? <><RecordVoiceOverIcon sx={{ fontSize: 12, verticalAlign: 'middle' }} /> {L('Entered by')} {C(update.enteredByRole)} ({C(update.source)}) — {update.onBehalfReason}</> : <><PersonIcon sx={{ fontSize: 12, verticalAlign: 'middle' }} /> {L('Entered by driver')}</>}</Typography>
          </Stack></StepContent>
        </Step>)}
      </Stepper>}
    </CardContent></Card>

    {trip && <Box sx={{mt:2}}><OperationalThread entityType="TRIP" entityId={trip.id} companyId={trip.companyId} sourceModule="FLEET" title={L('Trip operational conversation')} /></Box>}
    <Dialog open={dialog} onClose={() => setDialog(false)} maxWidth="md" fullWidth>
      <DialogTitle>{L('Daily truck check and journey update')}</DialogTitle>
      <DialogContent dividers>
        {canOnBehalf && <FormControlLabel sx={{ mb: 1 }} control={<Switch checked={onBehalf} onChange={(e) => setOnBehalf(e.target.checked)} />} label={L('Submit on behalf of the driver')} />}
        <Grid container spacing={2}>
          <Grid item xs={12}><TextField select fullWidth label={L('Journey status')} value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value, loadState: e.target.value === 'STARTED_JOURNEY' ? 'LOADED' : f.loadState, loadedTonnes: e.target.value === 'STARTED_JOURNEY' ? (f.loadedTonnes || (trip?.loadedTonnes ? String(trip.loadedTonnes) : '')) : f.loadedTonnes, breakdownStatus: e.target.value === 'BREAKDOWN' ? true : f.breakdownStatus }))}>{availableStatuses.map((status) => <MenuItem key={status} value={status}>{tDaily(status)}</MenuItem>)}</TextField></Grid>
          <Grid item xs={12} sm={4}><TextField select fullWidth label={L('Truck load state')} value={form.loadState} onChange={(e) => setForm((f) => ({ ...f, loadState: e.target.value }))}><MenuItem value="UNKNOWN">{L('Not specified')}</MenuItem><MenuItem value="EMPTY">{L('Empty')}</MenuItem><MenuItem value="LOADED">{L('Loaded')}</MenuItem></TextField></Grid>
          {form.status === 'STARTED_JOURNEY' && <Grid item xs={12} sm={4}><TextField required fullWidth type="number" label={L('Loaded tonnes')} value={form.loadedTonnes} onChange={(e) => setForm((f) => ({ ...f, loadedTonnes: e.target.value, loadState: 'LOADED' }))} inputProps={{ min: 0.01, max: 200, step: 0.01 }} helperText={L('Actual load at journey start; Driver or TC enters this once.')} /></Grid>}
          {['OFFLOADING','DELIVERY_COMPLETED'].includes(form.status) && <Grid item xs={12} sm={4}><TextField required fullWidth type="number" label={L('Offloaded tonnes')} value={form.offloadedTonnes || (trip?.offloadedTonnes ? String(trip.offloadedTonnes) : '')} onChange={(e) => setForm((f) => ({ ...f, offloadedTonnes: e.target.value, loadState: 'EMPTY' }))} inputProps={{ min: 0.01, max: 200, step: 0.01 }} helperText={form.offloadedTonnes && trip?.loadedTonnes ? `${L('Loaded')}: ${Number(trip.loadedTonnes).toFixed(2)} t · ${L('Difference')}: ${(Number(trip.loadedTonnes)-Number(form.offloadedTonnes)).toFixed(2)} t` : L('Actual tonnes delivered/offloaded at destination.')} /></Grid>}
          <Grid item xs={12} sm={4}><TextField fullWidth label={L('Current location')} value={form.currentLocation} onChange={(e) => setForm((f) => ({ ...f, currentLocation: e.target.value }))} /></Grid>
          <Grid item xs={12} sm={4}><TextField fullWidth label={L('Region / country')} value={form.currentRegion} onChange={(e) => setForm((f) => ({ ...f, currentRegion: e.target.value }))} /></Grid>
          <Grid item xs={12} sm={4}><TextField fullWidth label={L('Route / refuelling point')} value={form.routePoint} onChange={(e) => setForm((f) => ({ ...f, routePoint: e.target.value }))} /></Grid>
          <Grid item xs={6} sm={3}><TextField fullWidth type="number" label={L('Odometer km')} value={form.odometer} onChange={(e) => setForm((f) => ({ ...f, odometer: e.target.value }))} /></Grid>
          <Grid item xs={6} sm={3}><TextField fullWidth type="number" label={L('Fuel remaining L')} value={form.fuelLevel} onChange={(e) => setForm((f) => ({ ...f, fuelLevel: e.target.value }))} /></Grid>
          <Grid item xs={6} sm={3}><FormControlLabel control={<Switch checked={form.delayStatus} onChange={(e) => setForm((f) => ({ ...f, delayStatus: e.target.checked }))} />} label={L('Delayed')} /></Grid>
          <Grid item xs={6} sm={3}><FormControlLabel control={<Switch checked={form.breakdownStatus} onChange={(e) => setForm((f) => ({ ...f, breakdownStatus: e.target.checked, checkPassed: e.target.checked ? false : f.checkPassed }))} />} label={L('Breakdown')} /></Grid>
          {form.delayStatus && <Grid item xs={12}><TextField fullWidth label={L('Delay reason')} value={form.delayReason} onChange={(e) => setForm((f) => ({ ...f, delayReason: e.target.value }))} /></Grid>}

          <Grid item xs={12}><Divider><Typography variant="caption">{L('Basic truck safety check')}</Typography></Divider></Grid>
          {conditionField(L('Tyres'), 'tyreCondition')}{conditionField(L('Engine'), 'engineCondition')}{conditionField(L('Engine oil'), 'engineOilLevel')}
          {conditionField(L('Coolant'), 'coolantLevel')}{conditionField(L('Brakes'), 'brakeCondition')}{conditionField(L('Lights'), 'lightsCondition')}
          {conditionField(L('Battery'), 'batteryCondition')}{conditionField(L('Mirrors'), 'mirrorsCondition')}{conditionField(L('Horn'), 'hornCondition')}
          <Grid item xs={12} sm={4}><FormControlLabel control={<Switch checked={form.fireExtinguisherPresent} onChange={(e) => setForm((f) => ({ ...f, fireExtinguisherPresent: e.target.checked, checkPassed: e.target.checked ? f.checkPassed : false }))} />} label={L('Fire extinguisher')} /></Grid>
          <Grid item xs={12} sm={4}><FormControlLabel control={<Switch checked={form.warningTrianglePresent} onChange={(e) => setForm((f) => ({ ...f, warningTrianglePresent: e.target.checked, checkPassed: e.target.checked ? f.checkPassed : false }))} />} label={L('Warning triangle')} /></Grid>
          <Grid item xs={12} sm={4}><FormControlLabel control={<Switch checked={form.firstAidKitPresent} onChange={(e) => setForm((f) => ({ ...f, firstAidKitPresent: e.target.checked, checkPassed: e.target.checked ? f.checkPassed : false }))} />} label={L('First-aid kit')} /></Grid>
          <Grid item xs={12}><FormControlLabel control={<Switch checked={form.checkPassed} onChange={(e) => setForm((f) => ({ ...f, checkPassed: e.target.checked }))} />} label={L('Truck check passed — safe to continue')} /></Grid>
          <Grid item xs={12}><TextField fullWidth multiline minRows={2} label={L('Check findings / defects')} value={form.checkNotes} onChange={(e) => setForm((f) => ({ ...f, checkNotes: e.target.value }))} /></Grid>

          <Grid item xs={12} sm={6}><Button component="label" fullWidth variant="outlined" startIcon={<UploadFileIcon />} disabled={uploading}>{form.photoName || L('Upload truck/check photo')}<input hidden type="file" accept="image/*" onChange={(e) => upload(e.target.files?.[0], 'photoKey', 'photoName')} /></Button></Grid>
          <Grid item xs={12} sm={6}><Button component="label" fullWidth variant={['DELIVERY_COMPLETED', 'TRIP_COMPLETED'].includes(form.status) ? 'contained' : 'outlined'} startIcon={<UploadFileIcon />} disabled={uploading}>{form.podName || L('Upload Proof of Delivery (POD)')}<input hidden type="file" accept="image/*,.pdf,.doc,.docx" onChange={(e) => upload(e.target.files?.[0], 'proofOfDeliveryKey', 'podName')} /></Button></Grid>
          {['DELIVERY_COMPLETED', 'TRIP_COMPLETED'].includes(form.status) && !form.proofOfDeliveryKey && <Grid item xs={12}><Alert severity="warning">{L('Proof of Delivery is compulsory before this update can be submitted.')}</Alert></Grid>}
          <Grid item xs={12}><TextField fullWidth multiline minRows={2} label={L('Journey remarks')} value={form.remarks} onChange={(e) => setForm((f) => ({ ...f, remarks: e.target.value }))} /></Grid>
          {onBehalf && <><Grid item xs={12} sm={6}><TextField select fullWidth label={L('Source')} value={form.source || 'PHONE_CALL'} onChange={(e) => setForm((f) => ({ ...f, source: e.target.value }))}>{['PHONE_CALL', 'RADIO', 'SMS', 'APP'].map((source) => <MenuItem key={source} value={source}>{C(source)}</MenuItem>)}</TextField></Grid><Grid item xs={12} sm={6}><TextField fullWidth label={L('Communication reference')} value={form.communicationRef || ''} onChange={(e) => setForm((f) => ({ ...f, communicationRef: e.target.value }))} /></Grid><Grid item xs={12}><TextField required fullWidth label={L('Reason for submitting on behalf')} value={form.onBehalfReason || ''} onChange={(e) => setForm((f) => ({ ...f, onBehalfReason: e.target.value }))} /></Grid></>}
        </Grid>
      </DialogContent>
      <DialogActions><Button onClick={() => setDialog(false)}>{L('Cancel')}</Button><Button size="large" variant="contained" disabled={saving || uploading} onClick={submit}>{saving ? L('Saving…') : L('Submit update')}</Button></DialogActions>
    </Dialog>
  </Box>;
}
