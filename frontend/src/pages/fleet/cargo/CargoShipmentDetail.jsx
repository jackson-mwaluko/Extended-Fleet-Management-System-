import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, DialogContent, IconButton, ListItemIcon, ListItemText, Menu, Select, Stack, TextField, MenuItem, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../../components/common/ModernDialog.jsx';
import { alpha, useTheme } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/CloseRounded';
import MoreIcon from '@mui/icons-material/MoreHorizRounded';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import PersonIcon from '@mui/icons-material/PersonOutlineRounded';
import InventoryIcon from '@mui/icons-material/Inventory2Outlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import FlagIcon from '@mui/icons-material/FlagOutlined';
import EditIcon from '@mui/icons-material/EditOutlined';
import TimerIcon from '@mui/icons-material/TimerOutlined';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNewRounded';
import DownloadIcon from '@mui/icons-material/DownloadRounded';
import { downloadFile } from '../../../components/fleet/DriverDocumentsCard.jsx';
import RouteDetailsDialog, { needsRouteDetails } from './RouteDetailsDialog.jsx';
import PreTripInspectionDialog from './PreTripInspectionDialog.jsx';
import ShipmentExpenseDialog from './ShipmentExpenseDialog.jsx';
import IssueFuelDialog from '../../../components/fleet/IssueFuelDialog.jsx';
import GasIcon from '@mui/icons-material/LocalGasStationOutlined';
import ReceiptLongIcon from '@mui/icons-material/ReceiptLongOutlined';
import BlockIcon from '@mui/icons-material/BlockOutlined';
import { ShipmentHero, RouteCard, StatCard, InfoCard, Row, ShipmentActivity, ViewLink, OrderNumber, panel } from './ShipmentParts.jsx';
import { TRACTOR_PICTURE } from '../../../components/dashboard/TruckPicture.jsx';
import CheckCircleIcon from '@mui/icons-material/CheckCircleRounded';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import TrendingUpIcon from '@mui/icons-material/TrendingUpRounded';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import HandshakeIcon from '@mui/icons-material/HandshakeOutlined';
import BusinessIcon from '@mui/icons-material/BusinessOutlined';
import ViewInArIcon from '@mui/icons-material/ViewInArOutlined';
import SellIcon from '@mui/icons-material/SellOutlined';
import TagIcon from '@mui/icons-material/TagRounded';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import ExploreIcon from '@mui/icons-material/ExploreOutlined';
import ChatIcon from '@mui/icons-material/ChatBubbleOutlineRounded';
import { api } from '../../../api/client.js';
import { useMileagePrompt } from '../../../components/fleet/MileagePaidDialog.jsx';
import TripMilestones from '../../../components/fleet/TripMilestones.jsx';
import { useToast } from '../../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../../utils/fleetPermissions.js';
import ReasonDialog from '../../../components/common/ReasonDialog.jsx';
import CargoStatusChip from './CargoStatusChip.jsx';
import CargoMasterSelect from './CargoMasterSelect.jsx';
import {
  fmtDate, fmtDateInput, money, pretty, formatDirection, formatDays, normalizeMasterText, cargoStatusColor, CARGO_STATUS_LABELS,
} from './_shared.js';

// Currencies offered for cargo revenue (rate) — the server accepts any ISO code.
const REVENUE_CURRENCIES = ['USD', 'TZS', 'KES', 'UGX', 'RWF', 'BIF', 'CDF', 'ZMW', 'MWK', 'MZN', 'ZAR', 'EUR'];
// Why a delivery earned more or less than expected at loading.
const REVENUE_REASON = {
  MATCH: 'as expected', TONNAGE_SHORTAGE: 'tonnage short', TONNAGE_OVER: 'tonnage over',
  RATE_CHANGE: 'rate changed', NO_RATE: 'no rate — not in revenue', NO_EXPECTED: 'no expected revenue at loading', OTHER: 'other',
};
// Loose cargo is billed per tonne, or as one flat amount for the truck (PER_CONTAINER).
const rateBasisOf = (trip) => trip?.rateBasis || (trip?.containerSize === 'LOOSE' ? 'PER_TON' : 'PER_CONTAINER');
// "10000000" ⇄ "10,000,000" for the rate box.
const withCommas = (v) => {
  if (v === '' || v == null) return '';
  const [whole, dec] = String(v).split('.');
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (dec !== undefined ? `.${dec}` : '');
};
const plainNumber = (v) => String(v).replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1');

const STATUS_LABELS = CARGO_STATUS_LABELS;

const ACTION_TITLES = {
  load: 'Record loading', transit: 'Start journey', arrive: 'Mark as awaiting offload', offload: 'Record offloading', detention: 'Detention',
  close: 'Close shipment', pod: 'Upload POD', patch: 'Edit details',
};

function DetailRow({ label, value }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontWeight: 600 }}>{label}</Typography>
      <Typography sx={{ fontSize: 13.5, fontWeight: 650, overflowWrap: 'anywhere' }}>{value == null || value === '' ? '—' : value}</Typography>
    </Box>
  );
}

function Section({ icon: Icon, title, children }) {
  return (
    <Box sx={{ p: 1.5, borderRadius: '12px', border: '1px solid', borderColor: 'divider' }}>
      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 1.25, color: 'text.secondary' }}>
        <Icon sx={{ fontSize: 17 }} />
        <Typography sx={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase' }}>{title}</Typography>
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0, 1fr))' }, gap: 1.5 }}>
        {children}
      </Box>
    </Box>
  );
}

function RouteEnd({ icon: Icon, label, place, when, tone }) {
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0, flex: 1 }}>
      <Box sx={{ width: 32, height: 32, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, color: `${tone}.main`, bgcolor: (t) => alpha(t.palette[tone].main, 0.12) }}>
        <Icon sx={{ fontSize: 18 }} />
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontWeight: 600 }}>{label}</Typography>
        <Typography sx={{ fontSize: 14, fontWeight: 750 }} noWrap>{place}</Typography>
        <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{when}</Typography>
      </Box>
    </Stack>
  );
}

/** A dashed "pick a file" box: image or PDF, shows the chosen name. */
function FilePick({ file, onPick, label, hint }) {
  return (
    <Button component="label" variant="outlined" startIcon={<UploadIcon />} fullWidth
      sx={{ justifyContent: 'flex-start', textAlign: 'left', borderRadius: '12px', py: 1.25, px: 2, borderStyle: 'dashed', borderWidth: '1.5px', textTransform: 'none', '&:hover': { borderStyle: 'dashed', borderWidth: '1.5px' } }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 14, fontWeight: 800 }} noWrap>{file ? file.name : label}</Typography>
        <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>{file ? 'Tap to choose another file' : hint}</Typography>
      </Box>
      <input hidden type="file" accept="image/*,application/pdf" onChange={(e) => onPick(e.target.files?.[0] || null)} />
    </Button>
  );
}

function RouteStrip({ trip, loadingRec, offloadRec }) {
  const loadedAt = loadingRec?.loadedAt || trip.durations?.loadingDate;
  const offloadedAt = offloadRec?.offloadedDate || trip.durations?.offloadedDate;
  return (
    <Stack direction="row" alignItems="center" spacing={1.5} sx={{ p: 1.5, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.primary.main, 0.05) }}>
      <RouteEnd icon={PlaceIcon} tone="warning" label="Loading point" place={trip.loadingLocation?.name || trip.loadingPoint || '—'} when={loadedAt ? `Loaded ${fmtDate(loadedAt)}` : 'Not loaded yet'} />
      <Box sx={{ flex: '0 0 48px', height: 2, borderRadius: '8px', bgcolor: 'divider', display: { xs: 'none', sm: 'block' } }} />
      <RouteEnd icon={FlagIcon} tone="success" label="Destination" place={trip.destinationLocation?.name || trip.offloadingPoint || '—'} when={offloadedAt ? `Offloaded ${fmtDate(offloadedAt)}` : 'Not delivered yet'} />
    </Stack>
  );
}

function KeyFigures({ items }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: `repeat(${items.length}, minmax(0, 1fr))` }, border: '1px solid', borderColor: 'divider', borderRadius: '12px', overflow: 'hidden' }}>
      {items.map((it, i) => (
        <Box key={it.label} sx={{ px: 1.5, py: 1.1, borderLeft: { xs: 0, sm: i ? '1px solid' : 0 }, borderColor: 'divider' }}>
          <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontWeight: 600 }} noWrap>{it.label}</Typography>
          <Typography sx={{ fontSize: 15, fontWeight: 750, fontVariantNumeric: 'tabular-nums' }} noWrap>{it.value ?? '—'}</Typography>
        </Box>
      ))}
    </Box>
  );
}

/** Compact summary shown above the offloading form. */
function ReadOnlyShipmentPanel({ trip, loadingRec, offloadRec }) {
  if (!trip) return null;
  return (
    <Stack spacing={1.25}>
      <RouteStrip trip={trip} loadingRec={loadingRec} offloadRec={offloadRec} />
      <KeyFigures items={[
        { label: 'Truck', value: trip.vehicle?.registrationNumber },
        { label: 'Client', value: trip.client?.name },
        { label: 'Container', value: trip.containerSize },
        { label: 'Loaded (MT)', value: loadingRec?.actualTonnage ?? trip.loadedTonnes },
      ]}
      />
    </Stack>
  );
}

/**
 * The one main button: the shipment's next step, in order — the same step the
 * board offers. Skipping ahead (offloading straight from loaded) stays possible
 * from the status menu; the main button never suggests it.
 */
export function nextCargoAction(status, can, trip = {}) {
  if (status === 'ALLOCATED' && can('fleet.cargo.loading.all')) return ['load', 'Record loading', 'primary'];
  if (status === 'LOADED') {
    if (can('fleet.cargo.transit')) return ['transit', 'Start journey', 'warning'];
    if (can('fleet.cargo.offloading.all')) return ['offload', 'Record offloading', 'success'];
  }
  if (status === 'IN_TRANSIT' && (can('fleet.cargo.transit') || can('fleet.cargo.offloading.all'))) {
    if (trip.crossBorder && !trip.borderArrivalAt) return ['border', 'Border in', 'primary', 'BORDER_IN'];
    if (trip.crossBorder && !trip.borderExitAt) return ['border', 'Border out', 'primary', 'BORDER_OUT'];
    return ['arrive', 'Mark arrived', 'primary'];
  }
  if (status === 'ARRIVED' && can('fleet.cargo.offloading.all')) return ['offload', 'Record offloading', 'success'];
  if (status === 'OFFLOADED' && can('fleet.cargo.close')) return ['close', 'Close shipment', 'primary'];
  return null;
}

function NextStepButton({ trip, can, onLoad, onOffload, onForm, onMilestone, onRoute }) {
  if (needsRouteDetails(trip)) {
    return can('fleet.cargo.allocate') ? <Button variant="contained" color="warning" disableElevation onClick={onRoute} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>Add route details</Button> : null;
  }
  const step = trip ? nextCargoAction(trip.status, can, trip) : null;
  if (!step) return null;
  const [kind, label, color, milestone] = step;
  const run = kind === 'load' ? onLoad : kind === 'offload' ? onOffload : kind === 'border' ? () => onMilestone(milestone, label) : () => onForm(kind);
  return <Button variant="contained" color={color} disableElevation onClick={run} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>{label}</Button>;
}

/** Status dropdown: shows the current status and the next steps the user may take. */
function StatusDropdown({ trip, can, onPick }) {
  const t = useTheme();
  const color = cargoStatusColor(trip.status);
  const main = color !== 'default' ? t.palette[color].main : t.palette.text.secondary;
  const next = [];
  if (trip.status === 'ALLOCATED' && can('fleet.cargo.loading.all') && !needsRouteDetails(trip)) next.push(['load', 'Loaded']);
  if (trip.status === 'LOADED' && can('fleet.cargo.transit')) next.push(['transit', 'In transit']);
  if (['LOADED', 'IN_TRANSIT'].includes(trip.status) && (can('fleet.cargo.transit') || can('fleet.cargo.offloading.all'))) next.push(['arrive', 'Awaiting offload']);
  if (['LOADED', 'IN_TRANSIT', 'ARRIVED'].includes(trip.status) && can('fleet.cargo.offloading.all')) next.push(['offload', 'Offloaded']);
  if (trip.status === 'OFFLOADED' && can('fleet.cargo.close')) next.push(['close', 'Closed']);
  if (!next.length) return <CargoStatusChip status={trip.status} />;
  return (
    <Select
      size="small"
      value="current"
      onChange={(e) => { if (e.target.value !== 'current') onPick(e.target.value); }}
      inputProps={{ 'aria-label': 'Change status' }}
      sx={{
        height: 30, fontSize: 13, fontWeight: 700, color: main, bgcolor: alpha(main, 0.1), borderRadius: '10px',
        '& .MuiOutlinedInput-notchedOutline': { border: 0 }, '& .MuiSelect-icon': { color: main },
      }}
    >
      <MenuItem value="current" sx={{ fontSize: 13, fontWeight: 700 }}>{STATUS_LABELS[trip.status] || pretty(trip.status)}</MenuItem>
      {next.map(([value, label]) => <MenuItem key={value} value={value} sx={{ fontSize: 13 }}>Mark as {label}…</MenuItem>)}
    </Select>
  );
}

function MoreActions({ items }) {
  const [anchor, setAnchor] = useState(null);
  const visible = items.filter((i) => i.show);
  if (!visible.length) return <span />;
  return (
    <>
      <Button startIcon={<MoreIcon />} onClick={(e) => setAnchor(e.currentTarget)} sx={{ textTransform: 'none', fontWeight: 700, color: 'text.secondary' }}>More actions</Button>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'top', horizontal: 'left' }} transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
        {visible.map(({ key, label, icon: Icon, danger, run }) => (
          <MenuItem key={key} onClick={() => { setAnchor(null); run(); }} sx={{ color: danger ? 'error.main' : undefined }}>
            <ListItemIcon sx={{ color: 'inherit' }}><Icon fontSize="small" /></ListItemIcon>
            <ListItemText primaryTypographyProps={{ fontSize: 13.5, fontWeight: 600 }}>{label}</ListItemText>
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

export default function CargoShipmentDetail({
  open, shipmentId, onClose, onUpdated, locations = [], clients = [], defaultAction = null,
}) {
  const { toast } = useToast();
  const { can } = useFleetPermissions();
  // Starting the journey: ask whether the driver has been paid mileage.
  const mileage = useMileagePrompt();
  const [trip, setTrip] = useState(null);
  const [loading, setLoading] = useState(false);
  const [action, setAction] = useState(null);
  const [saving, setSaving] = useState(false);
  const [cancelAsk, setCancelAsk] = useState(false);
  const [form, setForm] = useState({});
  const [podFile, setPodFile] = useState(null);
  const [routeOpen, setRouteOpen] = useState(false);
  const [activityVersion, setActivityVersion] = useState(0);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [fuelOpen, setFuelOpen] = useState(false);
  const [inspectionOpen, setInspectionOpen] = useState(false);
  // The shipment number, typed to match the company's other system.
  const saveShipmentNumber = async (value) => {
    try {
      await api.patch(`/fleet/cargo/shipments/${trip.id}`, { shipmentNumber: value }, { _silent: true });
      toast.success(`Shipment No. ${value} saved`);
      refresh();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save the shipment number'); throw e; }
  };
  // The client's shipment order number (Trip.referenceNumber): typed by the TC, searchable on Trips.
  const saveOrderNumber = async (value) => {
    try {
      await api.patch(`/fleet/cargo/shipments/${trip.id}`, { referenceNumber: value }, { _silent: true });
      toast.success(value ? `Order No. ${value} saved` : 'Order No. removed');
      refresh();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save the order number'); throw e; }
  };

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
    else { setTrip(null); setAction(null); setForm({}); setPodFile(null); setInspectionOpen(false); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, shipmentId]);

  useEffect(() => {
    if (trip && defaultAction && open && !action) {
      if (defaultAction === 'offload' && ['LOADED', 'IN_TRANSIT', 'ARRIVED'].includes(trip.status)) openAction('offload');
      if (defaultAction === 'load' && trip.status === 'ALLOCATED' && !needsRouteDetails(trip)) openAction('load');
      if (defaultAction === 'route' || (defaultAction === 'load' && needsRouteDetails(trip))) setRouteOpen(true);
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
    const rate = form.rate !== '' && form.rate != null ? Number(form.rate) : (trip.rate != null ? Number(trip.rate) : null);
    const perTon = trip.containerSize === 'LOOSE' && (form.rateBasis || rateBasisOf(trip)) === 'PER_TON';
    const actualRevenue = rate == null ? null : (perTon ? rate * delivered : rate);
    const expectedRevenue = loadingRec?.expectedRevenue ?? trip.expectedRevenue;
    const revenueDiff = actualRevenue != null && expectedRevenue != null ? actualRevenue - Number(expectedRevenue) : null;
    return { loaded, delivered, variance, variancePct, actualRevenue, expectedRevenue, revenueDiff };
  }, [trip, action, form.deliveredTonnage, form.rate, form.rateBasis, loadingRec]);

  // Rate + currency on loading/offloading. An unpriced shipment can be priced
  // by whoever records it; changing an agreed rate needs the override right.
  const rateValue = form.rate === '' || form.rate == null ? null : Number(form.rate);
  const isLoose = trip?.containerSize === 'LOOSE';
  const basis = form.rateBasis || rateBasisOf(trip);
  const perTon = isLoose && basis === 'PER_TON';
  const basisChanged = trip?.rate != null && basis !== rateBasisOf(trip);
  const rateChanged = trip?.rate != null && ((rateValue != null && rateValue !== Number(trip.rate)) || basisChanged);
  const canEditRate = trip?.rate == null || can('fleet.cargo.rate.override');
  // Revenue for a tonnage at the rate in the form: rate × tonnes, or the flat amount.
  const revenueFor = (tonnes) => (rateValue == null ? null : perTon ? (tonnes ? rateValue * Number(tonnes) : null) : rateValue);
  const ratePayload = () => ({
    rate: rateValue != null && (trip?.rate == null || rateChanged) ? rateValue : undefined,
    rateBasis: isLoose && basis !== rateBasisOf(trip) ? basis : undefined,
    currency: form.currency && form.currency !== trip?.currency ? form.currency : undefined,
    rateOverrideReason: rateChanged ? (form.rateOverrideReason || undefined) : undefined,
  });
  const rateFields = (
    <Stack spacing={1.5}>
      {isLoose && (
        <ToggleButtonGroup exclusive fullWidth size="small" color="primary" value={basis} disabled={!canEditRate}
          onChange={(_, v) => v && setForm({ ...form, rateBasis: v })}>
          <ToggleButton value="PER_TON" sx={{ textTransform: 'none', fontWeight: 700 }}>Per tonne</ToggleButton>
          <ToggleButton value="PER_CONTAINER" sx={{ textTransform: 'none', fontWeight: 700 }}>Flat — whole truck</ToggleButton>
        </ToggleButtonGroup>
      )}
      <Stack direction="row" spacing={1.5}>
        <TextField label={trip?.rate == null ? 'Rate (not set yet)' : 'Rate'} value={withCommas(form.rate ?? '')} disabled={!canEditRate}
          onChange={(e) => setForm({ ...form, rate: plainNumber(e.target.value) })} fullWidth
          inputProps={{ inputMode: 'decimal' }}
          helperText={!isLoose ? 'Per container' : perTon ? 'Per tonne — multiplied by tonnes delivered' : 'Total for the truck — not multiplied by tonnes'} />
        <TextField select label="Currency" value={form.currency || ''} onChange={(e) => setForm({ ...form, currency: e.target.value })} sx={{ minWidth: 120 }}>
          {REVENUE_CURRENCIES.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
        </TextField>
      </Stack>
      {rateChanged && <TextField label="Why is the rate changing?" value={form.rateOverrideReason || ''} onChange={(e) => setForm({ ...form, rateOverrideReason: e.target.value })} fullWidth required />}
    </Stack>
  );

  const openAction = (kind) => {
    setAction(kind);
    setPodFile(null);
    const priced = { rate: trip?.rate != null ? String(Number(trip.rate)) : '', rateBasis: rateBasisOf(trip), currency: trip?.currency || 'USD', rateOverrideReason: '' };
    if (kind === 'load') setForm({ loadingDate: fmtDateInput(new Date()), actualTonnage: '', sealNumber: '', remarks: '', ...priced });
    if (kind === 'offload') {
      setForm({
        offloadedDate: fmtDateInput(new Date()),
        deliveredTonnage: '',
        offloadingLocationId: trip?.destinationLocationId || '',
        sealNumber: '',
        remarks: '',
        ...priced,
      });
    }
    if (kind === 'detention') setForm({ detentionDays: '', ratePerDay: '', discountPercent: '0', remarks: '' });
    if (kind === 'patch') setForm({ projectNumber: trip?.projectNumber || '', subContractor: trip?.subContractor || '', comment: trip?.comment || '', reason: '' });
  };

  const uploadOne = async (file) => {
    const body = new FormData();
    body.append('file', file);
    const { data: up } = await api.post('/fleet/uploads', body, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
    return up.data.key;
  };

  const submitAction = async () => {
    if (!trip) return;
    if (action === 'load' && !(Number(form.actualTonnage) > 0)) return toast.error('Enter the tonnage loaded');
    if (action === 'offload' && !(Number(form.deliveredTonnage) > 0)) return toast.error('Enter the tonnage delivered');
    if ((action === 'load' && Number(form.actualTonnage) > 200) || (action === 'offload' && Number(form.deliveredTonnage) > 200)) {
      return toast.error('Enter the weight in tonnes, not kilograms');
    }
    setSaving(true);
    try {
      if (action === 'load') {
        const loadingDocKey = podFile ? await uploadOne(podFile) : undefined;
        await api.post(`/fleet/cargo/shipments/${trip.id}/load`, {
          loadingDate: form.loadingDate ? new Date(form.loadingDate).toISOString() : undefined,
          actualTonnage: Number(form.actualTonnage),
          loadingDocKey,
          remarks: form.remarks || undefined,
        }, { _silent: true });
        toast.success('Loading recorded');
      } else if (action === 'transit') {
        await api.post(`/fleet/cargo/shipments/${trip.id}/start-transit`, { reason: form.reason || undefined }, { _silent: true });
        toast.success('Shipment in transit');
        mileage.ask(trip.id);
      } else if (action === 'arrive') {
        await api.post(`/fleet/cargo/shipments/${trip.id}/arrive`, { reason: form.reason || undefined }, { _silent: true });
        toast.success('Shipment is awaiting offload');
      } else if (action === 'offload') {
        const podKey = podFile ? await uploadOne(podFile) : undefined;
        await api.post(`/fleet/cargo/shipments/${trip.id}/offload`, {
          offloadedDate: form.offloadedDate ? new Date(form.offloadedDate).toISOString() : undefined,
          deliveredTonnage: Number(form.deliveredTonnage),
          offloadingLocationId: form.offloadingLocationId || undefined,
          podKey,
          remarks: form.remarks || undefined,
          ...ratePayload(),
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
      <Dialog open={open} onClose={() => !saving && onClose?.()} maxWidth="lg" fullWidth PaperProps={{ sx: { borderRadius: '24px', backgroundImage: 'none', overflow: 'hidden', maxWidth: 1180, bgcolor: (t) => (t.palette.mode === 'light' ? '#fbfbfe' : 'background.paper') } }}>
        <ShipmentHero
          trip={trip} onClose={onClose} closeDisabled={saving}
          statusChip={trip && <StatusDropdown trip={trip} can={can} onPick={(next) => { if (['transit', 'arrive', 'close'].includes(next)) { setAction(next); setForm({ reason: '' }); } else openAction(next); }} />}
          canEditOrder={Boolean(trip) && !closed && !cancelled && can('fleet.cargo.allocate')}
          onSaveOrder={saveOrderNumber}
          onSaveNumber={saveShipmentNumber}
          onCopied={() => toast.success('Shipment number copied')}
        />
        <DialogContent sx={{ px: { xs: 2, sm: 3 }, py: 2.25 }}>
          {loading && !trip && <Typography color="text.secondary">Loading…</Typography>}
          {trip && (
            <Stack spacing={1.75}>
              {needsRouteDetails(trip) && (
                <Alert severity="warning" sx={{ borderRadius: '14px' }}
                  action={can('fleet.cargo.allocate') && <Button color="warning" variant="contained" disableElevation size="small" onClick={() => setRouteOpen(true)} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '9px', whiteSpace: 'nowrap' }}>Add route details</Button>}>
                  <strong>Booked truck — route details needed.</strong> {trip.vehicle?.registrationNumber || 'The truck'} is allocated to {trip.client?.name || 'the client'}{trip.expectedLoadingAt ? ` to load on ${new Date(trip.expectedLoadingAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}` : ''}. Add the route, loading point, destination and cargo type — no need to create another trip.
                </Alert>
              )}
              {trip.reviewRequired && <Alert severity="warning" sx={{ borderRadius: '14px' }}>Review required: {trip.reviewReason || 'Variance threshold exceeded'}</Alert>}

              <RouteCard trip={trip} needsRoute={needsRouteDetails(trip)} loadedAt={loadingRec?.loadedAt || trip.loadedAt} arrivedAt={offloadRec?.offloadedAt || offloadRec?.offloadedDate || trip.offloadedAt} />

              <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0,1fr))' } }}>
                <StatCard icon={LocalShippingIcon} tone="#4f46e5" label="Loaded" value={(loadingRec?.actualTonnage ?? trip.loadedTonnes) != null ? `${Number(loadingRec?.actualTonnage ?? trip.loadedTonnes).toLocaleString('en-US')} MT` : '—'} />
                <StatCard icon={CheckCircleIcon} tone="#16a34a" label="Delivered" value={(offloadRec?.offloadedTonnes ?? trip.offloadedTonnes) != null ? `${Number(offloadRec?.offloadedTonnes ?? trip.offloadedTonnes).toLocaleString('en-US')} MT` : '—'} />
                <StatCard icon={PaidIcon} tone="#7c3aed" label="Expected Revenue" value={money(loadingRec?.expectedRevenue ?? trip.expectedRevenue, loadingRec?.currency || trip.currency || 'USD')} />
                <StatCard icon={TrendingUpIcon} tone="#0d9488" label="Actual Revenue" value={money(trip.actualRevenue, offloadRec?.currency || trip.currency || 'USD')} />
              </Box>
              {(offloadRec?.revenueVariance != null || offloadRec?.revenueVarianceReason) && (
                <Alert severity="info" sx={{ borderRadius: '14px', py: 0.25 }}>
                  Difference: {offloadRec?.revenueVariance != null ? `${Number(offloadRec.revenueVariance) > 0 ? '+' : ''}${money(offloadRec.revenueVariance, offloadRec.currency || trip.currency || 'USD')} · ` : ''}{REVENUE_REASON[offloadRec.revenueVarianceReason] || pretty(offloadRec.revenueVarianceReason)}
                </Alert>
              )}

              <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: 'minmax(0,1fr) minmax(0,1fr)' } }}>
                <InfoCard icon={LocalShippingIcon} title="Truck & Driver"
                  action={trip.vehicleId && <ViewLink onClick={() => window.location.assign(`/fleet/vehicles/${trip.vehicleId}/360`)} />}
                  picture={<Box component="img" src={trip.vehicle?.primaryPhotoUrl || TRACTOR_PICTURE} alt="" sx={{ width: { xs: '100%', sm: 170 }, height: 130, objectFit: trip.vehicle?.primaryPhotoUrl ? 'cover' : 'contain', borderRadius: '14px', p: trip.vehicle?.primaryPhotoUrl ? 0 : 1, bgcolor: (t) => alpha(t.palette.primary.main, 0.06), flexShrink: 0 }} />}>
                  <Row icon={LocalShippingIcon} label="Truck" value={trip.vehicle?.registrationNumber} />
                  <Row icon={RvHookupIcon} label="Trailer" value={trip.trailer?.registrationNumber} />
                  <Row icon={PersonIcon} label="Driver" value={trip.driver?.displayName} />
                  <Row icon={BadgeIcon} label="Driver Licence" value={[trip.driver?.licenceNumber, trip.driver?.licenceClass].filter(Boolean).join(' · ')} />
                  <Row icon={InfoIcon} label="Status">
                    <Chip size="small" label={trip.driver?.opStatus ? pretty(trip.driver.opStatus) : '—'} sx={{ fontWeight: 800, color: '#15803d', bgcolor: alpha('#16a34a', 0.12) }} />
                  </Row>
                  {trip.subContractor && <Row icon={HandshakeIcon} label="Sub-contractor" value={trip.subContractor} />}
                </InfoCard>
                <InfoCard icon={InventoryIcon} title="Cargo & Billing">
                  <Row icon={BusinessIcon} label="Client" value={trip.client?.name} />
                  <Row icon={InventoryIcon} label="Cargo" value={trip.cargoType?.name} />
                  <Row icon={ViewInArIcon} label="Container No." value={`${trip.containerSize || '—'}${trip.containerNumber ? ` · ${trip.containerNumber}` : ''}`} />
                  <Row icon={SellIcon} label="Rate" value={trip.rate != null ? `${money(trip.rate, trip.currency || 'USD')}${trip.containerSize === 'LOOSE' ? (rateBasisOf(trip) === 'PER_TON' ? ' / MT' : ' flat per truck') : ''}` : null} />
                  <Row icon={TagIcon} label="Order No."><OrderNumber value={trip.referenceNumber} canEdit={!closed && !cancelled && can('fleet.cargo.allocate')} onSave={saveOrderNumber} /></Row>
                  <Row icon={LayersIcon} label="Project" value={trip.projectNumber} />
                  <Row icon={ExploreIcon} label="Direction" value={formatDirection(trip.direction)} />
                </InfoCard>
              </Box>

              <Box sx={panel}>
                <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1 }}>
                  <Box sx={{ width: 44, height: 44, borderRadius: '50%', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}><ScheduleIcon /></Box>
                  <Box>
                    <Typography sx={{ fontSize: 17, fontWeight: 900 }}>Trip Timeline</Typography>
                    <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Journey progress and milestones</Typography>
                  </Box>
                </Stack>
                <TripMilestones tripId={trip.id} compact onChanged={() => { load(); onUpdated?.(); setActivityVersion((n) => n + 1); }} />
              </Box>

              <ShipmentActivity
                tripId={trip.id}
                version={activityVersion}
                action={can('fleet.expense.submit') && trip.status !== 'CANCELLED' ? (
                  <Button size="small" variant="contained" disableElevation startIcon={<ReceiptLongIcon />} onClick={() => setExpenseOpen(true)} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px', whiteSpace: 'nowrap' }}>
                    Add expense
                  </Button>
                ) : null}
              />

              {trip.documents?.length > 0 && (
                <Box sx={panel}>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}><DescriptionIcon sx={{ color: 'primary.main' }} /><Typography sx={{ fontSize: 17, fontWeight: 900 }}>Documents</Typography></Stack>
                  {trip.documents.map((d) => (
                    <Stack key={d.kind} direction="row" alignItems="center" spacing={1} sx={{ py: 0.5 }}>
                      <DescriptionIcon sx={{ fontSize: 18, color: 'primary.main' }} />
                      <Typography sx={{ fontSize: 13.5, fontWeight: 750, flex: 1, minWidth: 0 }} noWrap>{d.label}</Typography>
                      <IconButton size="small" aria-label={`Open ${d.label}`} onClick={() => window.open(d.url, '_blank', 'noopener')}><OpenInNewIcon fontSize="small" /></IconButton>
                      <IconButton size="small" aria-label={`Download ${d.label}`} onClick={() => downloadFile(d.url, `${trip.shipmentNumber || 'shipment'}-${d.kind.toLowerCase()}${(String(d.key).match(/\.[a-z0-9]{2,5}$/i) || [''])[0]}`)}><DownloadIcon fontSize="small" /></IconButton>
                    </Stack>
                  ))}
                </Box>
              )}
              {['ALLOCATED', 'LOADED'].includes(trip.status) && !trip.safetyCleared && (
                <Alert severity={trip.status === 'LOADED' ? 'warning' : 'info'}
                  action={can('fleet.safety.inspect')
                    ? <Button color="inherit" onClick={() => setInspectionOpen(true)}>Pre-trip inspection</Button>
                    : <Button color="inherit" onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(new URL(`/sheq/fleet-safety/shipments/${trip.id}`, window.location.origin).href);
                        toast.success('Inspection link copied');
                      } catch {
                        toast.error('Could not copy the inspection link');
                      }
                    }}>Copy inspection link</Button>}>
                  A safety inspector must clear the pre-trip checklist before departure.
                </Alert>
              )}

              {(loadingRec?.remarks || offloadRec?.remarks || trip.comment) && (
                <Stack direction="row" spacing={1.5} alignItems="flex-start" sx={{ ...panel, bgcolor: (t) => alpha(t.palette.primary.main, 0.04) }}>
                  <Box sx={{ width: 44, height: 44, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}><ChatIcon /></Box>
                  <Stack spacing={0.75} sx={{ minWidth: 0 }}>
                    {trip.comment && <Box><Typography sx={{ fontSize: 14, fontWeight: 900 }}>Comment</Typography><Typography sx={{ fontSize: 13.5 }}>{trip.comment}</Typography></Box>}
                    {loadingRec?.remarks && <Box><Typography sx={{ fontSize: 13, fontWeight: 800 }}>Loading remarks</Typography><Typography sx={{ fontSize: 13.5 }}>{loadingRec.remarks}</Typography></Box>}
                    {offloadRec?.remarks && <Box><Typography sx={{ fontSize: 13, fontWeight: 800 }}>Offloading remarks</Typography><Typography sx={{ fontSize: 13.5 }}>{offloadRec.remarks}</Typography></Box>}
                  </Stack>
                </Stack>
              )}
              {trip.detention && (
                <Alert severity="info" icon={<TimerIcon />} sx={{ borderRadius: '14px' }}>
                  Detention: {trip.detention.detentionDays} days × {money(trip.detention.ratePerDay, trip.detention.currency)} = <strong>{money(trip.detention.amountAfterDiscount, trip.detention.currency)}</strong>
                </Alert>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ px: { xs: 2, sm: 3 }, py: 1.75, justifyContent: 'space-between', borderTop: '1px solid', borderColor: 'divider' }}>
          {trip && !cancelled ? (
            <MoreActions
              items={[
                { key: 'patch', label: 'Edit details', icon: EditIcon, show: closed ? can('fleet.cargo.edit.closed') : can('fleet.cargo.allocate'), run: () => openAction('patch') },
                { key: 'fuel', label: 'Issue fuel', icon: GasIcon, show: can('fleet.fuel.issue') && !['CANCELLED', 'CLOSED'].includes(trip.status), run: () => setFuelOpen(true) },
                { key: 'expense', label: 'Add trip expenses', icon: ReceiptLongIcon, show: can('fleet.expense.submit') && trip.status !== 'CANCELLED', run: () => setExpenseOpen(true) },
                { key: 'detention', label: 'Detention', icon: TimerIcon, show: !closed && can('fleet.cargo.detention') && ['LOADED', 'IN_TRANSIT', 'ARRIVED', 'OFFLOADED'].includes(trip.status), run: () => openAction('detention') },
                { key: 'pod', label: 'Upload POD', icon: UploadIcon, show: can('fleet.cargo.pod') && trip.podStatus !== 'UPLOADED' && ['OFFLOADED', 'CLOSED'].includes(trip.status), run: () => { setAction('pod'); setPodFile(null); } },
                { key: 'cancel', label: 'Cancel shipment', icon: BlockIcon, danger: true, show: ['ALLOCATED', 'LOADED'].includes(trip.status) && can('fleet.cargo.cancel'), run: () => setCancelAsk(true) },
              ]}
            />
          ) : <span />}
          <Stack direction="row" spacing={1}>
            <Button variant="outlined" onClick={onClose} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '11px', px: 2.5, color: 'text.primary', borderColor: 'divider' }}>Close</Button>
            <NextStepButton trip={trip} can={can} onRoute={() => setRouteOpen(true)} onLoad={() => openAction('load')} onOffload={() => openAction('offload')} onForm={(kind) => { setAction(kind); setForm({ reason: '' }); }}
              onMilestone={async (milestone, label) => {
                try { await api.patch(`/fleet/trips/${trip.id}/milestones`, { milestone, at: new Date().toISOString() }, { _silent: true }); toast.success(`${label} recorded`); refresh(); }
                catch (e) { toast.error(e.response?.data?.message || `Could not record ${label}`); }
              }} />
          </Stack>
        </DialogActions>
      </Dialog>

      <Dialog open={!!action} onClose={() => !saving && setAction(null)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
        <DialogTitle sx={{ fontWeight: 800 }}>{ACTION_TITLES[action] || pretty(action)}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ pt: 0.5 }}>
            {action === 'offload' && trip && <ReadOnlyShipmentPanel trip={trip} loadingRec={loadingRec} offloadRec={offloadRec} />}

            {action === 'load' && (
              <>
                <TextField label="Loading date/time" type="datetime-local" value={form.loadingDate} onChange={(e) => setForm({ ...form, loadingDate: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth />
                <TextField label="Tonnage loaded (MT)" type="number" value={form.actualTonnage} onChange={(e) => setForm({ ...form, actualTonnage: e.target.value })} fullWidth required inputProps={{ min: 0, step: 'any', inputMode: 'decimal' }} />
                <FilePick file={podFile} onPick={setPodFile} label="Loading document (optional)" hint="Delivery note, weighbridge ticket or a photo — image or PDF" />
                <TextField label="Remarks" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} fullWidth multiline rows={2} />
              </>
            )}
            {['transit', 'arrive'].includes(action) && <TextField label="Note (optional)" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} fullWidth multiline rows={2} />}
            {action === 'offload' && (
              <>
                <Typography variant="subtitle2" fontWeight={800}>Delivery information</Typography>
                <TextField label="Offloaded date/time" type="datetime-local" value={form.offloadedDate} onChange={(e) => setForm({ ...form, offloadedDate: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth required />
                <TextField label="Tonnage delivered (MT)" type="number" value={form.deliveredTonnage} onChange={(e) => setForm({ ...form, deliveredTonnage: e.target.value })} fullWidth required inputProps={{ min: 0, step: 'any', inputMode: 'decimal' }} />
                <CargoMasterSelect
                  label="Actual offloading point"
                  options={offloadingPoints}
                  value={form.offloadingLocationId}
                  onChange={(id) => setForm({ ...form, offloadingLocationId: id })}
                  getOptionSecondary={(l) => (l.id === trip?.destinationLocationId ? 'Planned destination' : l.country)}
                  searchFields={['country']}
                />
                <TextField label="Receiving / seal info" value={form.sealNumber} onChange={(e) => setForm({ ...form, sealNumber: e.target.value })} fullWidth />
                <FilePick file={podFile} onPick={setPodFile} label="Proof of delivery — POD (optional)" hint="Signed delivery note or a photo — image or PDF" />
                {rateFields}
                <TextField label="Offloading remarks" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} fullWidth multiline rows={2} />
                {offloadPreview?.delivered != null && (
                  <Alert severity={offloadPreview.variance > 0.5 || offloadPreview.variancePct > 2 || (offloadPreview.revenueDiff ?? 0) < 0 ? 'warning' : 'info'}>
                    Loaded {offloadPreview.loaded} MT → Delivered {offloadPreview.delivered} MT
                    · Variance {offloadPreview.variance.toFixed(2)} MT ({offloadPreview.variancePct.toFixed(2)}%)
                    <br />
                    Expected revenue {offloadPreview.expectedRevenue != null ? money(offloadPreview.expectedRevenue, form.currency || trip.currency || 'USD') : '—'}
                    {' → '}Actual {offloadPreview.actualRevenue != null ? money(offloadPreview.actualRevenue, form.currency || trip.currency || 'USD') : 'no rate'}
                    {offloadPreview.revenueDiff != null && ` · Difference ${offloadPreview.revenueDiff > 0 ? '+' : ''}${money(offloadPreview.revenueDiff, form.currency || trip.currency || 'USD')}`}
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

      <RouteDetailsDialog open={routeOpen} trip={trip} locations={locations} onClose={() => setRouteOpen(false)} onSaved={() => { load(); onUpdated?.(); }} />
      {trip && inspectionOpen && <PreTripInspectionDialog key={trip.id} trip={trip} onClose={() => setInspectionOpen(false)} onSaved={(status) => {
        if (status === 'PASSED') {
          setInspectionOpen(false);
          toast.success('Pre-trip inspection passed');
        }
        refresh();
      }} />}
      {trip && <IssueFuelDialog open={fuelOpen} trip={trip} truckLabel={trip.vehicle?.registrationNumber || ''} onClose={() => setFuelOpen(false)} onSaved={() => { setActivityVersion((n) => n + 1); onUpdated?.(); }} />}
      {trip && <ShipmentExpenseDialog open={expenseOpen} trip={trip} onClose={() => setExpenseOpen(false)} onSaved={() => { setActivityVersion((n) => n + 1); onUpdated?.(); }} />}
      <ReasonDialog
        open={cancelAsk}
        title="Cancel shipment"
        description="This cannot be undone. The truck, trailer and driver will become available again."
        confirmLabel="Cancel shipment"
        onCancel={() => setCancelAsk(false)}
        onConfirm={confirmCancel}
        loading={saving}
      />
      {mileage.prompt}
    </>
  );
}
