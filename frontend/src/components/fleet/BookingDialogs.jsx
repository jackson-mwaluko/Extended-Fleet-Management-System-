/*
 * Truck booking dialogs.
 *
 *   NewBookingDialog   pick a client and one or more trucks; each becomes its
 *                      own booking. Its trailer, driver, TC, documents and
 *                      compliance fill in; every truck needs its own ETA (when it
 *                      is free of its current route).
 *   BookingImportDialog  upload the booking sheet, preview every row against
 *                      the fleet, then book the accepted rows.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, CircularProgress, DialogContent, Grid, IconButton, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import CheckCircleIcon from '@mui/icons-material/CheckCircleRounded';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNewRounded';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import DownloadIcon from '@mui/icons-material/DownloadRounded';
import SupportAgentIcon from '@mui/icons-material/SupportAgentOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMoreRounded';
import ExpandLessIcon from '@mui/icons-material/ExpandLessRounded';
import CloseIcon from '@mui/icons-material/CloseRounded';
import EventIcon from '@mui/icons-material/EventNoteOutlined';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import ScaleIcon from '@mui/icons-material/ScaleOutlined';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import AltRouteIcon from '@mui/icons-material/AltRouteRounded';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import AddIcon from '@mui/icons-material/AddRounded';
import CheckIcon from '@mui/icons-material/CheckRounded';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlineRounded';
import GppBadIcon from '@mui/icons-material/GppBadOutlined';
import GppGoodIcon from '@mui/icons-material/GppGoodOutlined';
import { AssetPicture } from './AssetVisuals.jsx';
import { TRACTOR_PICTURE } from '../dashboard/TruckPicture.jsx';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { SearchableTruckSelect } from './SearchableTruckSelect.jsx';

const pretty = (v) => String(v || '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
/** A Date as the value a datetime-local input wants, in the browser's time. */
export const localInput = (d) => { if (!d) return ''; const x = new Date(d); if (Number.isNaN(x.getTime())) return ''; x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };
/** The ETA is a day, not a time: the value a date input wants. */
export const dayInput = (d) => localInput(d).slice(0, 10);
/** A picked day as a timestamp (08:00 local, so it never slips to the day before). */
export const dayToIso = (v) => (v ? new Date(`${v}T08:00:00`).toISOString() : null);
const day = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const OWNER = { VEHICLE: 'Truck', TRAILER: 'Trailer', DRIVER: 'Driver' };

/** Save a blob from the API as a file. */
export async function downloadFrom(url, name, params) {
  const { data } = await api.get(url, { params, responseType: 'blob' });
  const href = URL.createObjectURL(data);
  const a = document.createElement('a'); a.href = href; a.download = name; a.click();
  URL.revokeObjectURL(href);
}

/** The clients list (and a typed new name) for a booking. */
export function useClients(open) {
  const [clients, setClients] = useState([]);
  useEffect(() => {
    if (!open) return;
    api.get('/fleet/cargo/clients', { _silent: true }).then(({ data }) => setClients(data.data || [])).catch(() => setClients([]));
  }, [open]);
  return clients;
}

function ClientField({ clients, value, onChange, required = true, helperText, bare = false }) {
  return (
    <Autocomplete
      freeSolo options={clients} value={value}
      getOptionLabel={(o) => (typeof o === 'string' ? o : o?.name || '')}
      isOptionEqualToValue={(o, v) => (o?.id && v?.id ? o.id === v.id : o?.name === v?.name)}
      onChange={(_e, v) => onChange(typeof v === 'string' ? { name: v } : v)}
      onInputChange={(_e, v, reason) => { if (reason === 'input') onChange(v ? { name: v } : null); }}
      renderInput={(p) => (bare
        ? <TextField {...p} size="small" placeholder="Pick a client or type a new name" inputProps={{ ...p.inputProps, 'aria-label': 'Client' }} sx={{ '& .MuiOutlinedInput-root': { borderRadius: '11px', bgcolor: 'background.paper', minHeight: 44 } }} />
        : <TextField {...p} size="small" label="Client" required={required} helperText={helperText || 'Pick a client or type a new name'} />)}
    />
  );
}

function TripType({ value, onChange }) {
  return (
    <ToggleButtonGroup size="small" exclusive value={value} onChange={(_e, v) => v && onChange(v)} aria-label="Trip type"
      sx={{ '& .MuiToggleButton-root': { textTransform: 'none', fontWeight: 750, px: 2 } }}>
      <ToggleButton value="TRANSIT">Transit</ToggleButton>
      <ToggleButton value="LOCAL">Local</ToggleButton>
    </ToggleButtonGroup>
  );
}

function Fact({ label, value, mono }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography sx={{ fontSize: 11, color: 'text.secondary', fontWeight: 650 }}>{label}</Typography>
      <Typography sx={{ fontSize: 13.5, fontWeight: 800, fontFamily: mono ? 'ui-monospace, monospace' : undefined, color: value ? 'text.primary' : 'text.disabled' }} noWrap>{value || 'Not recorded'}</Typography>
    </Box>
  );
}

function Card({ icon: Icon, title, colour, children }) {
  return (
    <Box sx={{ p: 1.5, borderRadius: '14px', border: '1px solid', borderColor: alpha(colour, 0.25), bgcolor: alpha(colour, 0.03), height: '100%' }}>
      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 1 }}>
        <Icon sx={{ fontSize: 18, color: colour }} />
        <Typography sx={{ fontSize: 12, fontWeight: 900, letterSpacing: '.06em', textTransform: 'uppercase', color: colour }}>{title}</Typography>
      </Stack>
      <Stack spacing={0.9}>{children}</Stack>
    </Box>
  );
}

function DocLink({ label, doc }) {
  const has = doc?.fileUrl;
  return (
    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ py: 0.25 }}>
      <DescriptionIcon sx={{ fontSize: 16, color: has ? 'primary.main' : 'text.disabled' }} />
      <Typography sx={{ fontSize: 12.5, fontWeight: 700, flex: 1, minWidth: 0 }} noWrap>
        {label}{doc?.number ? ` · ${doc.number}` : ''}{doc?.expiryDate ? ` · exp ${day(doc.expiryDate)}` : ''}
      </Typography>
      {has
        ? <Tooltip title="Open"><IconButton size="small" aria-label={`Open ${label}`} onClick={() => window.open(doc.fileUrl, '_blank', 'noopener')}><OpenInNewIcon sx={{ fontSize: 16 }} /></IconButton></Tooltip>
        : <Typography sx={{ fontSize: 11.5, color: 'text.disabled' }}>No file</Typography>}
    </Stack>
  );
}

/** Truck, trailer and driver with their compliance and documents. Exported for the tests. */
export function TruckFacts({ facts }) {
  const c = facts.compliance || {};
  const driverDoc = (type) => facts.documents?.driver?.find((d) => d.type === type);
  return (
    <Stack spacing={1.25}>
      {facts.onTrip && (
        <Alert severity="info" sx={{ borderRadius: '12px', py: 0.25 }}>
          On trip {facts.onTrip.number} ({pretty(facts.onTrip.status)}){facts.onTrip.destination ? ` to ${facts.onTrip.destination}` : ''} — expected free {day(facts.onTrip.expectedArrival)}.
        </Alert>
      )}
      <Grid container spacing={1.25}>
        <Grid item xs={12} md={4}>
          <Card icon={LocalShippingIcon} title="Truck" colour="#4f46e5">
            <Fact label="Horse reg" value={facts.vehicle?.registrationNumber} />
            <Fact label="Transporter" value={facts.transporter} />
            <Stack direction="row" spacing={1.5}>
              <Fact label="Transport Coordinator (TC)" value={facts.coordinator?.name || 'No TC assigned'} />
              {facts.coordinator?.phone && <Fact label="TC phone" value={facts.coordinator.phone} />}
            </Stack>
            <Fact label="Status" value={pretty(facts.vehicle?.status)} />
            <DocLink label="Registration card" doc={facts.documents?.truckCard} />
          </Card>
        </Grid>
        <Grid item xs={12} md={4}>
          <Card icon={RvHookupIcon} title="Trailer" colour="#0891b2">
            <Fact label="Trailer" value={facts.trailer?.registrationNumber} />
            <Fact label="Type of trailer" value={pretty(facts.trailer?.trailerType)} />
            <Fact label="Status" value={pretty(facts.trailer?.status)} />
            <DocLink label="Registration card" doc={facts.documents?.trailerCard} />
          </Card>
        </Grid>
        <Grid item xs={12} md={4}>
          <Card icon={PersonIcon} title="Driver" colour="#7c3aed">
            <Fact label="Driver name" value={facts.driver?.name} />
            <Fact label="Phone number" value={facts.driver?.phone} />
            <Stack direction="row" spacing={1.5}><Fact label="Driving licence" value={facts.driver?.licenceNumber} mono /><Fact label="Passport no." value={facts.driver?.passportNumber} mono /></Stack>
            <DocLink label="Licence" doc={driverDoc('DRIVING_LICENCE')} />
            <DocLink label="Passport" doc={driverDoc('PASSPORT')} />
          </Card>
        </Grid>
      </Grid>
      {!facts.trailer && <Alert severity="warning" sx={{ borderRadius: '12px', py: 0.25 }}>No trailer is hooked to this truck.</Alert>}
      {!facts.driver && <Alert severity="warning" sx={{ borderRadius: '12px', py: 0.25 }}>No driver is assigned to this truck.</Alert>}
      <Box sx={{ p: 1.5, borderRadius: '14px', border: '1px solid', borderColor: c.ready === false ? alpha('#dc2626', 0.35) : alpha('#16a34a', 0.35), bgcolor: c.ready === false ? alpha('#dc2626', 0.03) : alpha('#16a34a', 0.03) }}>
        <Stack direction="row" spacing={0.75} alignItems="center">
          {c.ready === false ? <WarningIcon sx={{ color: '#dc2626', fontSize: 20 }} /> : <CheckCircleIcon sx={{ color: '#16a34a', fontSize: 20 }} />}
          <Typography sx={{ fontWeight: 900, fontSize: 14 }}>
            {c.checked === false ? 'Compliance could not be checked' : c.ready === false ? `Compliance: ${c.blockers.length} issue${c.blockers.length === 1 ? '' : 's'}` : 'Compliance: all documents valid'}
          </Typography>
        </Stack>
        {(c.blockers || []).length > 0 && (
          <Stack spacing={0.4} sx={{ mt: 0.75 }}>
            {c.blockers.map((b, i) => (
              <Typography key={i} sx={{ fontSize: 12.5, color: '#b91c1c' }}>• {OWNER[b.ownerType] || pretty(b.ownerType)}: {b.message || `${pretty(b.kind)} ${pretty(b.reason)}`}</Typography>
            ))}
          </Stack>
        )}
        {(c.items || []).length > 0 && (
          <Stack direction="row" flexWrap="wrap" useFlexGap spacing={0.6} sx={{ mt: 1 }}>
            {c.items.map((it, i) => (
              <Chip key={i} size="small" label={`${OWNER[it.ownerType] || ''} ${pretty(it.kind)}${it.expiryDate ? ` · ${day(it.expiryDate)}` : ''}`}
                sx={{ fontWeight: 700, fontSize: 11, bgcolor: it.status === 'OK' ? alpha('#16a34a', 0.1) : alpha('#dc2626', 0.1), color: it.status === 'OK' ? '#15803d' : '#b91c1c' }} />
            ))}
          </Stack>
        )}
      </Box>
    </Stack>
  );
}

const TRAILER_TYPES = ['FLATBED', 'SKELETAL', 'LOWBED', 'TANKER', 'TIPPER', 'CURTAIN_SIDE', 'BOX', 'REEFER', 'CONTAINER', 'SIDE_TIPPER'];
const fmtKg = (n) => Number(n || 0).toLocaleString('en-US');

/** A small soft icon tile in front of a field, as on the booking screen. */
function FieldIcon({ icon: Icon }) {
  return (
    <Box sx={{ width: 44, height: 44, flexShrink: 0, borderRadius: '12px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.08) }}>
      <Icon sx={{ fontSize: 21 }} />
    </Box>
  );
}

/** A label above a field, bold, with a red star when required. */
function FieldLabel({ children, required }) {
  return (
    <Typography sx={{ fontSize: 12.5, fontWeight: 800, mb: 0.5 }}>
      {children}{required && <Box component="span" sx={{ color: 'error.main' }}> *</Box>}
    </Typography>
  );
}

function Tag({ icon: Icon, label, tone }) {
  return (
    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ px: 1, py: 0.35, borderRadius: 99, bgcolor: alpha(tone, 0.12), color: tone, flexShrink: 0 }}>
      {Icon && <Icon sx={{ fontSize: 15 }} />}
      <Typography sx={{ fontSize: 12, fontWeight: 850, whiteSpace: 'nowrap' }}>{label}</Typography>
    </Stack>
  );
}

const fieldSx = { '& .MuiOutlinedInput-root': { borderRadius: '11px', bgcolor: 'background.paper' } };

/** One chosen truck in a new booking: who and what comes with it, and its own ETA. */
function TruckLine({ item, index, places, onChange, onRemove }) {
  const f = item.facts;
  const c = f?.compliance || {};
  const missingEta = !item.eta;
  const reg = f?.vehicle?.registrationNumber || item.label;
  return (
    <Box sx={{ borderRadius: '18px', border: '1.5px solid', borderColor: missingEta ? alpha('#d97706', 0.6) : 'divider', bgcolor: 'background.paper', boxShadow: '0 14px 30px -28px rgba(15,23,42,.6)' }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ p: 1.5 }}>
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ width: 40, height: 40, flexShrink: 0, borderRadius: '12px', display: 'grid', placeItems: 'center', fontWeight: 900, fontSize: 16, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}>{index + 1}</Box>
          <AssetPicture kind="TRUCK" photoUrl={f?.vehicle?.photoUrl} height={58} sx={{ width: 96, borderRadius: '12px', flexShrink: 0, display: { xs: 'none', sm: 'grid' } }} />
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: 18, fontWeight: 900, lineHeight: 1.2 }} noWrap>
              {reg}
              {f?.trailer && <Box component="span" sx={{ fontWeight: 700, color: 'text.secondary', fontSize: 14.5 }}> · {f.trailer.registrationNumber}</Box>}
            </Typography>
            {item.loading ? <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.5 }}>Filling in the trailer, driver, TC and compliance…</Typography> : f && (
              <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.6 }}>
                <Tag icon={SupportAgentIcon} label={f.coordinator?.name ? `TC ${f.coordinator.name}` : 'No TC assigned'} tone={f.coordinator ? '#0e7490' : '#b45309'} />
                {f.driver ? <Typography sx={{ fontSize: 12.5, fontWeight: 700, color: 'text.secondary', px: 0.5 }} noWrap>{f.driver.name}</Typography> : <Tag icon={WarningIcon} label="No Driver" tone="#c2410c" />}
                {c.ready === false
                  ? <Tooltip title={(c.blockers || []).map((b) => b.message).filter(Boolean).join(' · ')}><span><Tag icon={GppBadIcon} label={`${c.blockers.length} Compliance Issue${c.blockers.length === 1 ? '' : 's'}`} tone="#dc2626" /></span></Tooltip>
                  : <Tag icon={GppGoodIcon} label={c.checked === false ? 'Not checked' : 'Docs valid'} tone="#16a34a" />}
                {f.onTrip && <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>On {f.onTrip.number}</Typography>}
              </Stack>
            )}
          </Box>
        </Stack>
        <Box sx={{ width: { xs: '100%', md: 280 }, flexShrink: 0 }}>
          <FieldLabel required>ETA (free on current route)</FieldLabel>
          <TextField fullWidth size="small" type="date" value={item.eta} error={missingEta} sx={fieldSx}
            helperText={missingEta ? 'Enter when this truck is free' : f?.onTrip ? 'From its current trip — change if needed' : undefined}
            onChange={(e) => onChange({ eta: e.target.value })}
            inputProps={{ 'aria-label': `ETA for ${reg}` }} />
        </Box>
        <Stack direction="row" spacing={1} sx={{ alignSelf: { xs: 'flex-end', md: 'center' } }}>
          <Tooltip title={item.open ? 'Hide details' : 'Truck, trailer, driver and documents'}>
            <IconButton aria-label={`Details of ${reg}`} onClick={() => onChange({ open: !item.open })}>{item.open ? <ExpandLessIcon /> : <ExpandMoreIcon />}</IconButton>
          </Tooltip>
          <Tooltip title="Remove this truck">
            <IconButton aria-label={`Remove ${reg}`} onClick={onRemove} sx={{ borderRadius: '12px', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.08) }}><DeleteOutlineIcon /></IconButton>
          </Tooltip>
        </Stack>
      </Stack>
      {f && (
        <Box sx={{ px: 1.5, pb: 1.5 }}>
          <Box sx={{ borderTop: '1px solid', borderColor: 'divider', pt: 1.5, display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr 0.8fr' } }}>
            <Stack direction="row" spacing={1.25} alignItems="flex-end">
              <FieldIcon icon={PlaceIcon} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <FieldLabel>Current Location</FieldLabel>
                <Autocomplete freeSolo size="small" options={places} value={item.currentLocation || ''}
                  onChange={(_e, v) => onChange({ currentLocation: v || '' })} onInputChange={(_e, v, reason) => { if (reason === 'input') onChange({ currentLocation: v }); }}
                  renderInput={(p) => <TextField {...p} placeholder="Select location" sx={fieldSx} inputProps={{ ...p.inputProps, 'aria-label': `Current location of ${reg}` }} />} />
              </Box>
            </Stack>
            <Stack direction="row" spacing={1.25} alignItems="flex-end">
              <FieldIcon icon={LocalShippingIcon} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <FieldLabel>Type of Trailer</FieldLabel>
                <Autocomplete freeSolo size="small" options={TRAILER_TYPES} getOptionLabel={(o) => pretty(o)} value={item.trailerType || ''}
                  onChange={(_e, v) => onChange({ trailerType: v || '' })} onInputChange={(_e, v, reason) => { if (reason === 'input') onChange({ trailerType: v.toUpperCase().replace(/\s+/g, '_') }); }}
                  renderInput={(p) => <TextField {...p} placeholder="Select trailer type" sx={fieldSx} inputProps={{ ...p.inputProps, 'aria-label': `Type of trailer of ${reg}` }} />} />
              </Box>
            </Stack>
            <Stack direction="row" spacing={1.25} alignItems="flex-end">
              <FieldIcon icon={ScaleIcon} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <FieldLabel>Weight (KG)</FieldLabel>
                <TextField fullWidth size="small" type="number" value={item.weightKg} onChange={(e) => onChange({ weightKg: e.target.value })} sx={fieldSx} inputProps={{ 'aria-label': `Weight of ${reg}`, min: 0 }} />
              </Box>
            </Stack>
          </Box>
          {item.open && <Box sx={{ mt: 1.5 }}><TruckFacts facts={f} /></Box>}
        </Box>
      )}
    </Box>
  );
}

/**
 * Create Booking: one client, one or more trucks. Each truck becomes its own
 * booking (one truck per booking) with its own ETA, place and weight.
 */
export function NewBookingDialog({ open, onClose, onSaved }) {
  const { toast } = useToast();
  const clients = useClients(open);
  const [trucks, setTrucks] = useState([]);
  const [places, setPlaces] = useState([]);
  const [client, setClient] = useState(null);
  const [operation, setOperation] = useState('TRANSIT');
  const [items, setItems] = useState([]);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    setClient(null); setItems([]); setOperation('TRANSIT'); setNotes('');
    api.get('/fleet/bookings/trucks', { _silent: true }).then(({ data }) => setTrucks(data.data || [])).catch(() => setTrucks([]));
    api.get('/fleet/cargo/locations', { _silent: true }).then(({ data }) => setPlaces([...new Set((data.data || []).map((l) => l.name).filter(Boolean))])).catch(() => setPlaces([]));
  }, [open]);

  const patch = (vehicleId, change) => setItems((list) => list.map((x) => (x.vehicleId === vehicleId ? { ...x, ...change } : x)));

  const fetchFacts = async (vehicleId, op, keepTyped) => {
    try {
      const { data } = await api.get(`/fleet/bookings/truck/${vehicleId}`, { params: { operation: op }, _silent: true });
      const f = data.data;
      setItems((list) => list.map((x) => (x.vehicleId !== vehicleId ? x : keepTyped ? { ...x, facts: f, loading: false } : {
        ...x, facts: f, loading: false,
        // ETA comes from the current trip; an idle truck's ETA must be entered.
        eta: f.onTrip?.expectedArrival ? dayInput(f.onTrip.expectedArrival) : '',
        currentLocation: f.suggested?.currentLocation || '', trailerType: f.suggested?.trailerType || '', weightKg: String(f.suggested?.weightKg ?? 32000),
      })));
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not load the truck');
      setItems((list) => list.filter((x) => x.vehicleId !== vehicleId));
    }
  };

  const addTruck = (vehicleId) => {
    setPickerOpen(false);
    if (!vehicleId || items.some((x) => x.vehicleId === vehicleId)) return;
    const t = trucks.find((x) => x.id === vehicleId);
    setItems((list) => [...list, { vehicleId, label: t?.registrationNumber || 'Truck', loading: true, open: false, eta: '', currentLocation: '', trailerType: '', weightKg: '32000' }]);
    fetchFacts(vehicleId, operation, false);
  };

  // Compliance depends on the trip type: check every chosen truck again.
  const changeOperation = (op) => {
    if (op === operation) return;
    setOperation(op);
    items.forEach((x) => { patch(x.vehicleId, { loading: true }); fetchFacts(x.vehicleId, op, true); });
  };

  const chosen = new Set(items.map((x) => x.vehicleId));
  const missingEta = items.filter((x) => !x.eta);
  const ready = items.length > 0 && items.every((x) => x.facts && !x.loading);
  const totalKg = items.reduce((n, x) => n + (Number(x.weightKg) || 0), 0);

  const save = async () => {
    if (!client?.id && !client?.name?.trim()) return toast.error('Pick the client');
    if (!items.length) return toast.error('Add at least one truck');
    if (missingEta.length) return toast.error(`Enter the ETA for ${missingEta.map((x) => x.facts?.vehicle?.registrationNumber || x.label).join(', ')}`);
    setSaving(true);
    const done = [];
    const failed = [];
    for (const x of items) {
      try {
        const { data } = await api.post('/fleet/bookings', {
          vehicleId: x.vehicleId, operation, clientId: client?.id || undefined, clientName: client?.id ? undefined : client?.name?.trim(),
          eta: dayToIso(x.eta), currentLocation: x.currentLocation, trailerType: x.trailerType, weightKg: x.weightKg, notes,
        }, { _silent: true });
        done.push({ ...data.data, vehicleId: x.vehicleId });
      } catch (e) {
        failed.push(`${x.facts?.vehicle?.registrationNumber || x.label}: ${e.response?.data?.message || 'could not book'}`);
      }
    }
    setSaving(false);
    if (done.length) {
      const told = done.reduce((n, b) => n + (b.notified || 0), 0);
      toast.success(done.length === 1
        ? `Booked ${done[0].number}${told ? ` — ${told === 1 ? 'TC or driver' : 'TC and driver'} told` : ''}`
        : `${done.length} trucks booked (${done.map((b) => b.number).join(', ')}) — TCs and drivers told`);
      onSaved?.(done);
      const opened = done.filter((b) => b.shipment);
      const waits = done.filter((b) => !b.shipment && b.waitingFor);
      if ((opened.length || waits.length) && toast.info) {
        toast.info([
          opened.length ? `Allocated: ${opened.map((b) => `${b.horseReg || b.number} → ${b.shipment.number}`).join(', ')} — the TC adds the route.` : '',
          waits.length ? `Allocated when the current trip closes: ${waits.map((b) => `${b.horseReg || b.number} (after ${b.waitingFor})`).join(', ')}.` : '',
        ].filter(Boolean).join(' '));
      }
      const flagged = done.filter((b) => b.complianceIssues?.length);
      if (flagged.length && toast.warning) {
        toast.warning(`Compliance, TC, TM/OM and drivers told — documents to sort out before loading: ${flagged.map((b) => `${b.horseReg || b.number} (${b.complianceIssues.join(', ')})`).join('; ')}`);
      }
    }
    if (failed.length) {
      toast.error(failed.join(' · '));
      // Keep only the trucks that were not booked, so they can be fixed and tried again.
      const booked = new Set(done.map((b) => b.vehicleId));
      setItems((list) => list.filter((x) => !booked.has(x.vehicleId)));
      return;
    }
    onClose();
  };

  const tripBtn = (value, label, Icon) => {
    const on = operation === value;
    return (
      <Button key={value} onClick={() => changeOperation(value)} aria-pressed={on} startIcon={<Icon />} disableElevation variant={on ? 'contained' : 'outlined'}
        sx={{ flex: 1, height: 46, borderRadius: '12px', textTransform: 'none', fontWeight: 850, fontSize: 15, ...(on
          ? { background: (t) => `linear-gradient(135deg, ${t.palette.primary.main}, ${t.palette.primary.dark})`, color: '#fff' }
          : { color: 'text.primary', borderColor: (t) => alpha(t.palette.primary.main, 0.25), bgcolor: (t) => alpha(t.palette.primary.main, 0.05) }) }}>
        {label}
      </Button>
    );
  };

  return (
    <Dialog open={open} onClose={() => !saving && onClose()} fullWidth maxWidth="lg" PaperProps={{ sx: { m: { xs: 1.5, sm: 4 }, maxWidth: 1080, borderRadius: '26px', overflow: 'hidden', bgcolor: (t) => (t.palette.mode === 'light' ? '#fbfbfe' : 'background.paper') } }}>
      {/* Header: brand gradient, the truck on the right */}
      <Box sx={{ position: 'relative', overflow: 'hidden', px: { xs: 2.5, sm: 3.5 }, py: 2.75, color: '#fff', background: (t) => `linear-gradient(115deg, ${t.palette.primary.dark} 0%, ${t.palette.primary.main} 75%)` }}>
        <Box sx={{ position: 'absolute', right: -80, bottom: -120, width: 420, height: 220, borderRadius: '50%', bgcolor: 'rgba(255,255,255,.08)' }} />
        <Box component="img" src={TRACTOR_PICTURE} alt="" aria-hidden sx={{ position: 'absolute', right: { sm: 70, md: 90 }, bottom: -6, height: 118, display: { xs: 'none', sm: 'block' }, pointerEvents: 'none', filter: 'drop-shadow(0 14px 18px rgba(0,0,0,.35))' }} />
        <Stack direction="row" spacing={2} alignItems="center" sx={{ position: 'relative' }}>
          <Box sx={{ width: 58, height: 58, borderRadius: '16px', display: 'grid', placeItems: 'center', bgcolor: 'rgba(255,255,255,.16)', flexShrink: 0 }}><EventIcon sx={{ fontSize: 30 }} /></Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: { xs: 22, sm: 27 }, fontWeight: 900, lineHeight: 1.15 }}>Create Booking</Typography>
            <Typography sx={{ fontSize: 14.5, opacity: 0.9 }}>Book one or more trucks for a client trip</Typography>
          </Box>
          <IconButton aria-label="Close" onClick={() => !saving && onClose()} sx={{ color: '#fff', zIndex: 2, alignSelf: 'flex-start', bgcolor: 'rgba(255,255,255,.1)', '&:hover': { bgcolor: 'rgba(255,255,255,.2)' } }}><CloseIcon /></IconButton>
        </Stack>
      </Box>

      <DialogContent sx={{ px: { xs: 2, sm: 3 }, py: 2.5 }}>
        <Stack spacing={2.25}>
          {/* Client and trip type */}
          <Box sx={{ p: 1.75, borderRadius: '18px', border: '1px solid', borderColor: 'divider', bgcolor: (t) => alpha(t.palette.primary.main, 0.025), display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: 'minmax(0,1.6fr) minmax(0,1fr)' }, alignItems: 'end' }}>
            <Stack direction="row" spacing={1.5} alignItems="flex-end">
              <FieldIcon icon={PeopleIcon} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <FieldLabel required>Client</FieldLabel>
                <ClientField clients={clients} value={client} onChange={setClient} bare />
              </Box>
            </Stack>
            <Box>
              <FieldLabel required>Trip Type</FieldLabel>
              <Stack direction="row" spacing={1.25} role="group" aria-label="Trip type">
                {tripBtn('TRANSIT', 'Transit', AltRouteIcon)}
                {tripBtn('LOCAL', 'Local', PlaceIcon)}
              </Stack>
            </Box>
          </Box>

          {/* Add trucks */}
          <Box>
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1.25 }}>
              <LocalShippingIcon sx={{ fontSize: 30, color: 'primary.main' }} />
              <Box>
                <Typography sx={{ fontSize: 17, fontWeight: 900 }}>Add Trucks to Booking</Typography>
                <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Search and select trucks, trailers or drivers to add to this booking. Each truck becomes its own booking with its own ETA.</Typography>
              </Box>
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <SearchableTruckSelect key={items.length}
                  label="" placeholder="Search by truck number, trailer, driver or TC…"
                  vehicles={trucks.filter((t) => !chosen.has(t.id))} value="" onChange={addTruck}
                  open={pickerOpen} onOpen={() => setPickerOpen(true)} onClose={() => setPickerOpen(false)}
                  getNotReady={(t) => (t.booking ? [`Booked on ${t.booking.number}${t.booking.clientName ? ` for ${t.booking.clientName}` : ''}`] : null)}
                  getSecondaryText={(t) => [t.assignedTrailerRegistration && `Trailer ${t.assignedTrailerRegistration}`, t.assignedDriverName, t.coordinatorName && `TC ${t.coordinatorName}`, t.onTrip && `On a trip${t.freeAt ? ` · free ${day(t.freeAt)}` : ''}`].filter(Boolean).join(' · ') || null}
                  searchFields={['assignedTrailerRegistration', 'assignedDriverName', 'coordinatorName']}
                  sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px', bgcolor: 'background.paper', minHeight: 46 } }}
                  inputLabel="Search trucks to add"
                />
              </Box>
              <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setPickerOpen(true)}
                sx={{ height: 46, px: 2.5, borderRadius: '12px', textTransform: 'none', fontWeight: 850, fontSize: 15, flexShrink: 0, background: (t) => `linear-gradient(135deg, ${t.palette.primary.main}, ${t.palette.primary.dark})` }}>
                Add Truck
              </Button>
            </Stack>
          </Box>

          {/* Selected trucks */}
          <Box sx={{ p: 1.5, borderRadius: '20px', bgcolor: (t) => alpha(t.palette.primary.main, 0.04) }}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: items.length ? 1.25 : 0, px: 0.5 }}>
              <LocalShippingIcon sx={{ color: 'primary.main', fontSize: 22 }} />
              <Typography sx={{ fontSize: 16.5, fontWeight: 900 }}>Selected Trucks ({items.length})</Typography>
              {missingEta.length > 0 && <Chip size="small" label={`${missingEta.length} without an ETA`} sx={{ fontWeight: 800, bgcolor: alpha('#d97706', 0.14), color: '#b45309' }} />}
            </Stack>
            {!items.length ? (
              <Stack alignItems="center" spacing={0.75} sx={{ py: 3.5, mt: 1.25, borderRadius: '16px', border: '1.5px dashed', borderColor: 'divider', bgcolor: 'background.paper', textAlign: 'center' }}>
                <LocalShippingIcon sx={{ fontSize: 34, color: 'text.disabled' }} />
                <Typography sx={{ fontWeight: 850 }}>No trucks yet</Typography>
                <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Add trucks above. Their trailer, driver, TC and compliance fill in.</Typography>
              </Stack>
            ) : (
              <Stack spacing={1.25}>
                {items.map((x, i) => <TruckLine key={x.vehicleId} item={x} index={i} places={places} onChange={(c) => patch(x.vehicleId, c)} onRemove={() => setItems((list) => list.filter((y) => y.vehicleId !== x.vehicleId))} />)}
                <TextField size="small" label="Note for all these bookings (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} sx={fieldSx} />
              </Stack>
            )}
          </Box>
        </Stack>
      </DialogContent>

      {/* Booking summary */}
      <Box sx={{ px: { xs: 2, sm: 3 }, pb: 2.5 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ p: 1.5, borderRadius: '18px', bgcolor: (t) => alpha(t.palette.primary.main, 0.07) }}>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
            <Box sx={{ width: 48, height: 48, borderRadius: '50%', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: 'background.paper', flexShrink: 0 }}><LayersIcon /></Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 16.5, fontWeight: 900 }}>Booking Summary</Typography>
              <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }} noWrap>
                {items.length} Truck{items.length === 1 ? '' : 's'}
                <Box component="span" sx={{ mx: 1, color: 'divider' }}>|</Box>
                Total Weight: {fmtKg(totalKg)} KG
                {client?.name && <><Box component="span" sx={{ mx: 1, color: 'divider' }}>|</Box>{client.name}</>}
              </Typography>
              <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>Each truck's TC and driver are told when you book.</Typography>
            </Box>
          </Stack>
          <Stack direction="row" spacing={1.25} justifyContent="flex-end">
            <Button variant="outlined" onClick={onClose} disabled={saving} sx={{ height: 46, px: 3, borderRadius: '12px', textTransform: 'none', fontWeight: 850, fontSize: 15, color: 'text.primary', borderColor: 'divider', bgcolor: 'background.paper' }}>Cancel</Button>
            <Button variant="contained" disableElevation onClick={save} disabled={saving || !ready} startIcon={<CheckIcon />}
              sx={{ height: 46, px: 3, borderRadius: '12px', textTransform: 'none', fontWeight: 850, fontSize: 15, background: (t) => (saving || !ready ? undefined : `linear-gradient(135deg, ${t.palette.primary.main}, ${t.palette.primary.dark})`) }}>
              {saving ? 'Booking…' : items.length > 1 ? `Book ${items.length} Trucks` : 'Book Truck'}
            </Button>
          </Stack>
        </Stack>
      </Box>
    </Dialog>
  );
}

const ROW_TONE = { OK: ['Ready', '#16a34a'], WARN: ['Check', '#d97706'], ERROR: ['Skipped', '#dc2626'] };

export function BookingImportDialog({ open, onClose, onDone }) {
  const { toast } = useToast();
  const clients = useClients(open);
  const [client, setClient] = useState(null);
  const [operation, setOperation] = useState('TRANSIT');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => { if (open) { setClient(null); setPreview(null); setResult(null); setOperation('TRANSIT'); } }, [open]);
  const accepted = useMemo(() => (preview?.rows || []).filter((r) => r.status !== 'ERROR'), [preview]);
  const rowsWithoutClient = accepted.filter((r) => !r.values?.client).length;

  const choose = async (file) => {
    if (!file) return;
    setBusy(true); setResult(null);
    try {
      const body = new FormData(); body.append('file', file);
      const { data } = await api.post('/fleet/bookings/import/preview', body, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      setPreview(data.data);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not read the sheet'); }
    finally { setBusy(false); }
  };

  const commit = async () => {
    if (rowsWithoutClient && !client?.id && !client?.name?.trim()) return toast.error('Pick the client for the rows without one');
    setBusy(true);
    try {
      const { data } = await api.post('/fleet/bookings/import', { rows: accepted, operation, clientId: client?.id, clientName: client?.id ? undefined : client?.name }, { _silent: true });
      setResult(data.data);
      if (data.data.created.length) { toast.success(`${data.data.created.length} truck${data.data.created.length === 1 ? '' : 's'} booked`); onDone?.(); }
    } catch (e) { toast.error(e.response?.data?.message || 'Could not import'); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={() => !busy && onClose()} fullWidth maxWidth="lg" PaperProps={{ sx: { borderRadius: '20px' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>Bulk upload bookings</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            Use the booking sheet: Transporter, Horse Reg, Trailer, Driver Name, Phone Number, Driving Licence, Passport No., Type of Trailer, Weight (KG), ETA, Current Location — and Client if each row has its own. One row per truck.
          </Typography>
          <Grid container spacing={1.5} alignItems="center">
            <Grid item xs={12} sm={6}><ClientField clients={clients} value={client} onChange={setClient} required={false} helperText="For rows without a Client column" /></Grid>
            <Grid item xs={12} sm={3}><TripType value={operation} onChange={setOperation} /></Grid>
            <Grid item xs={12} sm={3}><Button fullWidth startIcon={<DownloadIcon />} onClick={() => downloadFrom('/fleet/bookings/import/template', 'truck-bookings-template.xlsx').catch(() => toast.error('Could not download'))} sx={{ textTransform: 'none', fontWeight: 750 }}>Template</Button></Grid>
          </Grid>
          <Button component="label" variant="outlined" startIcon={busy ? <CircularProgress size={16} /> : <UploadIcon />} disabled={busy}
            sx={{ borderRadius: '14px', py: 1.5, borderStyle: 'dashed', borderWidth: '1.5px', textTransform: 'none', fontWeight: 750, '&:hover': { borderStyle: 'dashed', borderWidth: '1.5px' } }}>
            {preview ? 'Choose another sheet' : 'Choose the booking sheet (.xlsx or .csv)'}
            <input hidden type="file" accept=".xlsx,.csv" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ''; }} />
          </Button>
          {(preview?.errors || []).length > 0 && <Alert severity="warning" sx={{ borderRadius: '12px' }}>{preview.errors.slice(0, 5).join(' · ')}</Alert>}
          {preview && (
            <>
              <Stack direction="row" spacing={1}>
                <Chip label={`${preview.counts.ok} ready`} sx={{ fontWeight: 800, bgcolor: alpha('#16a34a', 0.12), color: '#15803d' }} />
                <Chip label={`${preview.counts.warn} to check`} sx={{ fontWeight: 800, bgcolor: alpha('#d97706', 0.12), color: '#b45309' }} />
                <Chip label={`${preview.counts.error} skipped`} sx={{ fontWeight: 800, bgcolor: alpha('#dc2626', 0.12), color: '#b91c1c' }} />
              </Stack>
              <Box sx={{ overflowX: 'auto', border: '1px solid', borderColor: 'divider', borderRadius: '12px' }}>
                <Box component="table" sx={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5, '& th': { bgcolor: '#ef4444', color: '#fff', fontWeight: 800, p: 0.75, whiteSpace: 'nowrap', textAlign: 'left' }, '& td': { p: 0.75, borderTop: '1px solid', borderColor: 'divider', whiteSpace: 'nowrap' } }}>
                  <thead><tr><th>Row</th><th>Horse Reg</th><th>Trailer</th><th>Driver Name</th><th>Phone</th><th>Licence</th><th>Passport</th><th>Type</th><th>Weight</th><th>ETA</th><th>Location</th><th>Client</th><th>Result</th></tr></thead>
                  <tbody>
                    {preview.rows.map((r) => {
                      const [label, hex] = ROW_TONE[r.status];
                      return (
                        <tr key={r.row}>
                          <td>{r.row}</td><td><b>{r.horseReg}</b></td><td>{r.values.trailerReg || '—'}</td><td>{r.values.driverName || '—'}</td><td>{r.values.driverPhone || '—'}</td>
                          <td>{r.values.licenceNumber || '—'}</td><td>{r.values.passportNumber || '—'}</td><td>{r.values.trailerType || '—'}</td>
                          <td>{r.values.weightKg ? `${Number(r.values.weightKg).toLocaleString()}kg` : '—'}</td><td>{day(r.values.eta)}</td><td>{r.values.currentLocation || '—'}</td><td>{r.values.client || (client?.name || '—')}</td>
                          <td><Tooltip title={r.messages.join(' · ')}><Box component="span" sx={{ px: 0.8, py: 0.2, borderRadius: 99, fontWeight: 800, fontSize: 11.5, color: hex, bgcolor: alpha(hex, 0.12) }}>{label}</Box></Tooltip>{r.messages.length > 0 && <Typography component="span" sx={{ ml: 0.75, fontSize: 11.5, color: 'text.secondary' }}>{r.messages[0]}</Typography>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </Box>
              </Box>
            </>
          )}
          {result && (
            <Alert severity={result.skipped.length ? 'warning' : 'success'} sx={{ borderRadius: '12px' }}>
              {result.created.length} booked{result.created.length ? ` (${result.created.map((c) => c.number).join(', ')})` : ''}.
              {result.skipped.length > 0 && ` ${result.skipped.length} skipped: ${result.skipped.slice(0, 3).map((s) => `${s.horseReg} — ${s.reason}`).join('; ')}`}
            </Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 2.5, py: 1.5 }}>
        <Button onClick={onClose} disabled={busy} sx={{ textTransform: 'none' }}>{result ? 'Close' : 'Cancel'}</Button>
        {!result && <Button variant="contained" disableElevation onClick={commit} disabled={busy || !accepted.length} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>Book {accepted.length} truck{accepted.length === 1 ? '' : 's'}</Button>}
      </DialogActions>
    </Dialog>
  );
}
