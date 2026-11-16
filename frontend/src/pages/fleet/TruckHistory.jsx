import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Accordion, AccordionDetails, AccordionSummary, Alert, Autocomplete, Avatar, Box, Button, ButtonBase, Card, Chip, Grid, IconButton, InputAdornment, Pagination, Skeleton, Stack, Tab, Tabs, TextField, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import PersonIcon from '@mui/icons-material/PersonOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import RefreshIcon from '@mui/icons-material/RefreshOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import InventoryIcon from '@mui/icons-material/Inventory2Outlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import SearchIcon from '@mui/icons-material/SearchRounded';
import ArrowBackIcon from '@mui/icons-material/ArrowBackRounded';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import ChevronRightIcon from '@mui/icons-material/ChevronRightRounded';
import EventIcon from '@mui/icons-material/EventOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import WarningAmberIcon from '@mui/icons-material/WarningAmberOutlined';
import BlockIcon from '@mui/icons-material/BlockOutlined';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import AccessDenied from '../../navigation/AccessDenied.jsx';
import { pageSx } from './_ui.jsx';
import { Deck, Glass, StatusPill } from '../../components/dashboard/commandUi.jsx';
import { FigureTile, PageTitle, SoftPill } from '../../components/dashboard/FigureTile.jsx';
import { TRACTOR_PICTURE } from '../../components/dashboard/TruckPicture.jsx';

const CATEGORIES = [
  ['all', 'All history', HistoryIcon, 'primary'], ['trips', 'Trips', RouteIcon, 'primary'],
  ['loading', 'Loading', InventoryIcon, 'info'], ['offloading', 'Offloading', InventoryIcon, 'success'],
  ['maintenance', 'Maintenance', BuildIcon, 'warning'], ['drivers', 'Drivers', PersonIcon, 'secondary'],
  ['updates', 'Driver reports', HistoryIcon, 'info'], ['fines', 'Fines', PaymentsIcon, 'error'],
  ['expenses', 'Expenses', PaymentsIcon, 'warning'], ['revenue', 'Revenue', PaymentsIcon, 'success'],
  ['odometer', 'Odometer', SpeedIcon, 'primary'], ['fuel', 'Fuel', LocalGasStationIcon, 'info'],
];
const number = (v) => v == null ? '—' : Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });
const date = (v) => v ? new Date(v).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Not recorded';
const detailValue = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:[\d.]+Z$/.test(v) ? date(v) : String(v);
const panel = { borderRadius: '18px', border: '1px solid', borderColor: 'divider', boxShadow: 'none', backgroundImage: 'none' };

export function HistoryEntry({ record }) {
  const [, title, Icon, color] = CATEGORIES.find(([key]) => key === record.category) || CATEGORIES[0];
  return <Stack direction="row" spacing={{ xs: 1, sm: 2 }} sx={{ position: 'relative', pb: 1.5 }}>
    <Avatar sx={{ width: 38, height: 38, mt: 1, bgcolor: (t) => alpha(t.palette[color].main, 0.12), color: `${color}.main`, zIndex: 1 }}><Icon fontSize="small" /></Avatar>
    <Accordion disableGutters sx={{ ...panel, flex: 1, minWidth: 0, '&:before': { display: 'none' }, '&.Mui-expanded': { my: 0 } }}>
      <AccordionSummary expandIcon={<ExpandMoreIcon />} sx={{ px: { xs: 1.5, sm: 2 }, '& .MuiAccordionSummary-content': { minWidth: 0, my: 1.5 } }}>
        <Box sx={{ width: '100%', minWidth: 0 }}>
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: .65 }}>
            <Typography variant="caption" color={`${color}.main`} fontWeight={800}>{title}</Typography>
            <Typography variant="caption" color="text.secondary">{date(record.at)}</Typography>
            {record.trip && <Chip size="small" label={record.trip} variant="outlined" sx={{ height: 21, fontSize: 10 }} />}
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={.75}>
            <Typography fontWeight={750} sx={{ fontSize: 14, overflowWrap: 'anywhere' }}>{record.title}</Typography>
            {record.amount != null && <Typography fontWeight={850} color={`${color}.main`} sx={{ whiteSpace: 'nowrap', fontSize: 14 }}>{record.currency} {number(record.amount)}</Typography>}
          </Stack>
          {record.status && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: .5 }}>{record.status}</Typography>}
        </Box>
      </AccordionSummary>
      <AccordionDetails sx={{ borderTop: '1px solid', borderColor: 'divider', pt: 2 }}>
        <Grid container spacing={2}>{record.details.map((field) => <Grid key={field.label} item xs={12} sm={6} md={4}>
          <Typography variant="caption" color="text.secondary">{field.label}</Typography>
          <Typography variant="body2" fontWeight={600} sx={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{detailValue(field.value)}</Typography>
        </Grid>)}</Grid>
        {!record.details.length && <Typography variant="body2" color="text.secondary">No additional details were recorded.</Typography>}
      </AccordionDetails>
    </Accordion>
  </Stack>;
}

function HistoryLoading() {
  return <Stack spacing={1.5} role="status" aria-label="Loading truck history" aria-busy="true">
    <Skeleton animation="wave" variant="rounded" height={105} />
    {[1, 2, 3].map((key) => <Skeleton key={key} animation="wave" variant="rounded" height={88} />)}
  </Stack>;
}

// Vehicle states map onto the reserved status tones; every chip also carries its label.
const STATUS_TONE = {
  AVAILABLE: 'success', ASSIGNED: 'info', INSPECTION_PENDING: 'info', LOADING: 'info', LOADED: 'info', IN_TRANSIT: 'info', OFFLOADING: 'info',
  UNDER_MAINTENANCE: 'warning', BREAKDOWN: 'error', ACCIDENT: 'error', SUSPENDED: 'warning', OUT_OF_SERVICE: 'error', RETIRED: 'default',
};
const TONE_COLOUR = { success: '#16a34a', info: '#0891b2', warning: '#f59e0b', error: '#dc2626', default: '#64748b' };
const GROUP_LOOK = { all: [LocalShippingIcon, '#4f46e5'], available: [CheckCircleIcon, '#16a34a'], working: [RouteIcon, '#0891b2'], attention: [WarningAmberIcon, '#dc2626'], retired: [BlockIcon, '#64748b'] };
const ON_THE_MOVE = ['ASSIGNED', 'INSPECTION_PENDING', 'LOADING', 'LOADED', 'IN_TRANSIT', 'OFFLOADING'];
const STATUS_GROUPS = [
  ['all', 'All trucks', () => true],
  ['available', 'Available', (s) => s === 'AVAILABLE'],
  ['working', 'On the move', (s) => ON_THE_MOVE.includes(s)],
  ['attention', 'Needs attention', (s) => ['UNDER_MAINTENANCE', 'BREAKDOWN', 'ACCIDENT', 'SUSPENDED', 'OUT_OF_SERVICE'].includes(s)],
  ['retired', 'Retired', (s) => s === 'RETIRED'],
];
const PAGE_SIZE = 24;
const pretty = (v) => String(v || '').replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const truckLabel = (t) => [t.registrationNumber, t.make, t.model].filter(Boolean).join(' · ');

function StatusChip({ status }) {
  return <SoftPill label={pretty(status) || 'Unknown'} color={TONE_COLOUR[STATUS_TONE[status] || 'default']} />;
}

/** The truck's own photo when it has one, the fleet tractor otherwise. */
function TruckAvatar({ truck, size = 56 }) {
  if (truck.primaryPhotoUrl) {
    return <Avatar variant="rounded" src={truck.primaryPhotoUrl} alt={truck.registrationNumber} sx={{ width: size, height: size, borderRadius: '12px' }} />;
  }
  return <Box sx={{ width: size, height: size, borderRadius: '12px', flexShrink: 0, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.06) }}>
    <Box component="img" src={TRACTOR_PICTURE} alt="" aria-hidden sx={{ width: '86%', height: '70%', objectFit: 'contain' }} />
  </Box>;
}

function CardLine({ icon: Icon, value, empty }) {
  return <Stack direction="row" spacing={1} alignItems="center">
    <Icon sx={{ fontSize: 16 }} color="action" />
    <Typography variant="caption" color={value ? 'text.primary' : 'text.secondary'} fontWeight={value ? 650 : 400} noWrap>{value || empty}</Typography>
  </Stack>;
}

function TruckCard({ truck, onOpen }) {
  return <ButtonBase onClick={() => onOpen(truck)} aria-label={`Open history for ${truck.registrationNumber}`}
    sx={{ width: '100%', height: '100%', display: 'block', textAlign: 'left', p: 1.5, borderRadius: '16px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper',
      transition: 'transform .15s, box-shadow .15s, border-color .15s',
      '&:hover': { transform: 'translateY(-2px)', borderColor: (t) => alpha(t.palette.primary.main, 0.5), boxShadow: (t) => `0 12px 24px -16px ${alpha(t.palette.primary.main, 0.6)}` } }}>
    <Stack direction="row" spacing={1.25} alignItems="center">
      <TruckAvatar truck={truck} size={48} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: 15, fontWeight: 850, letterSpacing: '-.01em', lineHeight: 1.25 }} noWrap>{truck.registrationNumber}</Typography>
        <Typography sx={{ fontSize: 11.5, color: 'text.secondary', lineHeight: 1.3 }} noWrap>{[truck.make, truck.model, truck.year].filter(Boolean).join(' · ') || 'Truck'}</Typography>
      </Box>
      <StatusChip status={truck.status} />
    </Stack>
    <Stack spacing={.5} sx={{ mt: 1.1, pt: 1.1, borderTop: '1px dashed', borderColor: 'divider' }}>
      <CardLine icon={PersonIcon} value={truck.assignedDriver?.name} empty="No driver assigned" />
      <CardLine icon={RvHookupIcon} value={truck.hookedTrailer?.registrationNumber} empty="No trailer hooked" />
      {truck.currentOdometer != null && <CardLine icon={SpeedIcon} value={`${number(truck.currentOdometer)} km`} />}
    </Stack>
  </ButtonBase>;
}

function FleetOverview({ trucks, loading, onOpen }) {
  const [group, setGroup] = useState('all');
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(PAGE_SIZE);
  const list = useMemo(() => (Array.isArray(trucks) ? trucks : []), [trucks]);
  const counts = useMemo(() => Object.fromEntries(STATUS_GROUPS.map(([key, , test]) => [key, list.filter((t) => test(t.status)).length])), [list]);
  const filtered = useMemo(() => {
    const test = STATUS_GROUPS.find(([key]) => key === group)?.[2] || (() => true);
    const q = query.trim().toLowerCase();
    return list.filter((t) => test(t.status) && (!q || [t.registrationNumber, t.make, t.model, t.assignedDriver?.name, t.hookedTrailer?.registrationNumber]
      .some((v) => String(v || '').toLowerCase().includes(q))));
  }, [list, group, query]);
  const pickGroup = (key) => () => { setGroup((g) => (g === key && key !== 'all' ? 'all' : key)); setShown(PAGE_SIZE); };
  return <Box>
    <Box sx={{ display: 'grid', gap: 1.25, mb: 1.75, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0, 1fr))', lg: 'repeat(5, minmax(0, 1fr))' } }}>
      {STATUS_GROUPS.map(([key, label]) => {
        const [Icon, color] = GROUP_LOOK[key];
        return <FigureTile key={key} icon={Icon} color={color} value={loading && !list.length ? null : counts[key] || 0} label={label} active={group === key} onClick={pickGroup(key)} />;
      })}
    </Box>
    <Glass sx={{ p: { xs: 1.5, sm: 2 } }}>
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ mb: 1.75 }}>
      <Box>
        <Typography sx={{ fontWeight: 850, fontSize: 15 }}>Choose a truck to explore its history</Typography>
        <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Showing {Math.min(shown, filtered.length)} of {filtered.length} trucks · open one for its trips, loading, maintenance and costs.</Typography>
      </Box>
      <TextField size="small" placeholder="Filter trucks, drivers, trailers" value={query} onChange={(e) => { setQuery(e.target.value); setShown(PAGE_SIZE); }}
        sx={{ minWidth: { md: 300 } }}
        InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px' } }} inputProps={{ 'aria-label': 'Filter trucks' }} />
    </Stack>
    {loading && !list.length ? <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: 'repeat(3, 1fr)', lg: 'repeat(4, 1fr)' } }}>{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} animation="wave" variant="rounded" height={128} sx={{ borderRadius: '16px' }} />)}</Box>
    : !filtered.length ? <Box sx={{ p: 5, textAlign: 'center' }}>
      <LocalShippingIcon sx={{ fontSize: 56, color: 'primary.main', opacity: .45 }} />
      <Typography fontWeight={800} sx={{ mt: 1 }}>{list.length ? 'No trucks match this filter' : 'No trucks available to you yet'}</Typography>
      <Typography color="text.secondary" variant="body2" sx={{ mt: .5 }}>{list.length ? 'Try another status or clear the search.' : 'Trucks you have access to will appear here.'}</Typography>
    </Box> : <>
      <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: 'repeat(3, minmax(0, 1fr))', lg: 'repeat(4, minmax(0, 1fr))' } }}>{filtered.slice(0, shown).map((truck) => <TruckCard key={truck.id} truck={truck} onOpen={onOpen} />)}</Box>
      {filtered.length > shown && <Stack alignItems="center" sx={{ mt: 2 }}>
        <Button variant="outlined" onClick={() => setShown((n) => n + PAGE_SIZE)} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 750 }}>Show more ({filtered.length - shown} remaining)</Button>
      </Stack>}
    </>}
    </Glass>
  </Box>;
}

const FINANCE_TILES = [['revenue', 'Recorded revenue', 'success'], ['expenses', 'Trip expenses', 'warning'], ['maintenance', 'Maintenance', 'warning'], ['fines', 'Fines', 'error'], ['fuel', 'Fuel', 'info']];

export default function TruckHistory() {
  const { user } = useAuth();
  const { can, loading: permissionsLoading } = useFleetPermissions(user);
  const allowed = user?.role !== 'DRIVER' && (can('fleet.myfleet.view') || can('fleet.report.view'));
  const [params, setParams] = useSearchParams();
  const truckId = params.get('truck') || '';
  const [category, setCategory] = useState('all');
  const [page, setPage] = useState(1);
  const [draftDates, setDraftDates] = useState({ from: '', to: '' });
  const [dates, setDates] = useState({ from: '', to: '' });
  const invalidDates = draftDates.from && draftDates.to && draftDates.from > draftDates.to;
  const { data: trucks, loading: trucksLoading, error: trucksError, refresh: refreshTrucks } = useApiData('/fleet/truck-history/vehicles', { enabled: allowed });
  const { data, loading, refreshing, error, refresh } = useApiData(`/fleet/vehicles/${truckId}/history`, {
    enabled: allowed && Boolean(truckId), params: { category, page, ...dates },
  });
  if (permissionsLoading) return <Box sx={pageSx}><HistoryLoading /></Box>;
  if (!allowed) return <AccessDenied />;
  // Prevent a previous truck's response from flashing while the cache key changes.
  const history = data?.vehicle?.id === truckId ? data : null;
  const vehicle = history?.vehicle;
  const truckList = Array.isArray(trucks) ? trucks : [];
  const listed = truckList.find((t) => t.id === truckId);
  const heroTruck = vehicle || listed;
  const chooseTruck = (_event, truck) => {
    setParams(truck ? { truck: truck.id } : {});
    setPage(1);
    setCategory('all');
    window.scrollTo?.({ top: 0, behavior: 'smooth' });
  };
  const counts = history?.counts || {};
  const totalCount = Object.values(counts).reduce((sum, value) => sum + value, 0);
  const filtersActive = Boolean(dates.from || dates.to);
  const clearDates = () => { setDates({ from: '', to: '' }); setDraftDates({ from: '', to: '' }); setPage(1); };

  const attention = truckList.filter((t) => ['UNDER_MAINTENANCE', 'BREAKDOWN', 'ACCIDENT', 'SUSPENDED', 'OUT_OF_SERVICE'].includes(t.status)).length;
  const quiet = !trucksLoading && attention === 0;

  return <Box sx={pageSx}>
    <Deck label="Truck History">
    <PageTitle icon={HistoryIcon} title="Truck History" lede={truckId ? 'Trips, loading, offloading, maintenance and costs for this truck.' : 'Pick a truck to see its trips, loading, maintenance and costs.'}>
      {!trucksLoading && <StatusPill label={quiet ? 'All clear' : `${attention} need${attention === 1 ? 's' : ''} attention`} tone={quiet ? 'success' : 'warning'} pulse={!quiet} />}
      <Autocomplete options={truckList} loading={trucksLoading} size="small"
        value={listed || vehicle || null} isOptionEqualToValue={(a, b) => a.id === b.id}
        getOptionLabel={truckLabel} onChange={chooseTruck} sx={{ width: { xs: '100%', sm: 300 } }}
        renderOption={({ key, ...props }, t) => <Box component="li" key={key} {...props}>
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ width: '100%' }}>
            <TruckAvatar truck={t} size={34} />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="body2" fontWeight={750}>{t.registrationNumber}</Typography>
              <Typography variant="caption" color="text.secondary">{[t.make, t.model].filter(Boolean).join(' · ')}</Typography>
            </Box>
            <StatusChip status={t.status} />
          </Stack>
        </Box>}
        renderInput={(input) => <TextField {...input} label="Find a truck" placeholder="Registration, make or model"
          InputProps={{ ...input.InputProps, startAdornment: <><InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>{input.InputProps.startAdornment}</>, sx: { borderRadius: '12px' } }} />}
      />
      <Tooltip title="Refresh"><span><IconButton aria-label="Refresh truck history" onClick={() => { refreshTrucks(); if (truckId) refresh(); }} disabled={Boolean(trucksLoading || refreshing)} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '12px', width: 38, height: 38 }}><RefreshIcon sx={{ fontSize: 18 }} /></IconButton></span></Tooltip>
      {truckId && <Button variant="outlined" startIcon={<ArrowBackIcon />} onClick={(e) => chooseTruck(e, null)} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 750, height: 38 }}>All trucks</Button>}
    </PageTitle>

    {trucksError && <Alert severity="warning" action={<Button onClick={() => refreshTrucks()}>Retry</Button>} sx={{ mb: 2 }}>{trucksError}</Alert>}

    {!truckId ? <FleetOverview trucks={trucks} loading={trucksLoading} onOpen={(truck) => chooseTruck(null, truck)} /> : <>
      {/* Selected truck summary + date filters */}
      <Card sx={{ ...panel, p: { xs: 2, md: 2.5 }, mb: 2, position: 'relative', overflow: 'hidden' }}>
        <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2} alignItems={{ lg: 'center' }} justifyContent="space-between">
          {heroTruck ? <Stack direction="row" spacing={1.75} alignItems="center" sx={{ minWidth: 0 }}>
            <TruckAvatar truck={heroTruck} size={64} />
            <Box sx={{ minWidth: 0 }}>
              <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                <Typography variant="h5" fontWeight={850}>{heroTruck.registrationNumber}</Typography>
                <StatusChip status={heroTruck.status} />
              </Stack>
              <Typography variant="body2" color="text.secondary">{[heroTruck.make, heroTruck.model, heroTruck.year].filter(Boolean).join(' · ')}</Typography>
              {listed && <Typography variant="caption" color="text.secondary">
                {listed.assignedDriver?.name ? `Driver: ${listed.assignedDriver.name}` : 'No driver assigned'}{listed.hookedTrailer ? ` · Trailer ${listed.hookedTrailer.registrationNumber}` : ''}
              </Typography>}
            </Box>
          </Stack> : <Skeleton width={260} height={64} />}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
            <Stack direction="row" spacing={1}>
              <TextField size="small" type="date" label="From" value={draftDates.from} onChange={(e) => setDraftDates({ ...draftDates, from: e.target.value })} InputLabelProps={{ shrink: true }} sx={{ width: { xs: '50%', sm: 160 } }} />
              <TextField size="small" type="date" label="To" value={draftDates.to} onChange={(e) => setDraftDates({ ...draftDates, to: e.target.value })} InputLabelProps={{ shrink: true }} error={Boolean(invalidDates)} sx={{ width: { xs: '50%', sm: 160 } }} />
            </Stack>
            <Stack direction="row" spacing={1} alignItems="center">
              <Button variant="contained" disableElevation startIcon={<EventIcon />} disabled={Boolean(invalidDates)} onClick={() => { setDates(draftDates); setPage(1); }} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 750 }}>Apply</Button>
              <Button disabled={!filtersActive && !draftDates.from && !draftDates.to} onClick={clearDates} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>All time</Button>
              <Tooltip title="Refresh history"><span><IconButton aria-label="Refresh history" disabled={refreshing} onClick={() => refresh()}><RefreshIcon /></IconButton></span></Tooltip>
            </Stack>
          </Stack>
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>Dates filter when records were entered (UTC); actual loading, offloading and service dates appear inside each record.</Typography>
      </Card>

      {error && <Alert severity="error" action={<Button onClick={() => refresh()}>Retry</Button>} sx={{ mb: 2 }}>{error}</Alert>}
      {loading || (!history && !error) ? <HistoryLoading /> : history && <>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 1.5 }}>
          <FigureTile icon={RouteIcon} color="#4f46e5" value={counts.trips || 0} label="Trips" active={category === 'trips'} onClick={() => { setCategory('trips'); setPage(1); }} />
          <FigureTile icon={BuildIcon} color="#f59e0b" value={counts.maintenance || 0} label="Workshop jobs" active={category === 'maintenance'} onClick={() => { setCategory('maintenance'); setPage(1); }} />
          <FigureTile icon={PersonIcon} color="#0891b2" value={counts.drivers || 0} label="Driver assignments" active={category === 'drivers'} onClick={() => { setCategory('drivers'); setPage(1); }} />
          <FigureTile icon={SpeedIcon} color="#7c3aed" value={`${number(vehicle.currentOdometer)} km`} label="Current odometer" active={category === 'odometer'} onClick={() => { setCategory('odometer'); setPage(1); }} />
        </Box>
        <Card sx={{ ...panel, p: 2.5, mb: 2.5 }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
            <PaymentsIcon color="primary" fontSize="small" />
            <Typography fontWeight={800}>Financial record</Typography>
            {filtersActive && <Chip size="small" label={`${dates.from || '…'} → ${dates.to || 'today'}`} sx={{ ml: 1 }} />}
          </Stack>
          <Grid container spacing={1.5}>{FINANCE_TILES.map(([key, title, tone]) => <Grid key={key} item xs={6} md={2.4}>
            <Box sx={{ p: 1.5, height: '100%', borderRadius: '14px', bgcolor: (t) => alpha(t.palette[tone].main, 0.07), border: '1px solid', borderColor: (t) => alpha(t.palette[tone].main, 0.18) }}>
              <Typography variant="caption" color="text.secondary" fontWeight={700}>{title}</Typography>
              {(history.finances[key] || []).length
                ? history.finances[key].map((row) => <Typography key={row.currency} fontWeight={850} color={key === 'revenue' ? 'success.main' : 'text.primary'} sx={{ fontSize: 15, mt: .5, fontVariantNumeric: 'tabular-nums' }}>{row.currency} {number(row.amount)}</Typography>)
                : <Typography sx={{ mt: .5, fontSize: 14 }} color="text.secondary">Not recorded</Typography>}
            </Box>
          </Grid>)}</Grid>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>Recorded totals for the selected dates, including pending, rejected or cancelled entries where present. Categories are separate and may overlap; these are not paid totals or profit.</Typography>
        </Card>
        <Tabs value={category} onChange={(_e, value) => { setCategory(value); setPage(1); }} variant="scrollable" scrollButtons="auto" sx={{ mb: 2, borderBottom: '1px solid', borderColor: 'divider', '& .MuiTab-root': { textTransform: 'none', minHeight: 48, fontWeight: 700 } }}>
          {CATEGORIES.map(([key, title]) => <Tab key={key} value={key} label={`${title} (${key === 'all' ? totalCount : counts[key] || 0})`} />)}
        </Tabs>
        <Stack direction="row" justifyContent="space-between" sx={{ mb: 2 }}><Typography variant="body2" fontWeight={700}>{number(history.total)} records</Typography><Typography variant="caption" color="text.secondary">Newest first · Expand any record for details</Typography></Stack>
        {!history.records.length
          ? <Card sx={{ ...panel, p: 5, textAlign: 'center' }}><HistoryIcon color="disabled" sx={{ fontSize: 44 }} /><Typography fontWeight={750} sx={{ mt: 1 }}>No records in this view</Typography><Typography color="text.secondary" variant="body2">Try another category or a wider date range.</Typography></Card>
          : <Box sx={{ position: 'relative', '&:before': { content: '""', position: 'absolute', left: 18, top: 20, bottom: 30, width: 2, bgcolor: (t) => alpha(t.palette.primary.main, 0.18) } }}>{history.records.map((record) => <HistoryEntry key={record.id} record={record} />)}</Box>}
        {history.total > history.limit && <Stack alignItems="center" sx={{ mt: 2 }}><Pagination page={page} count={Math.ceil(history.total / history.limit)} onChange={(_e, value) => setPage(value)} color="primary" /></Stack>}
      </>}
    </>}
    </Deck>
  </Box>;
}
